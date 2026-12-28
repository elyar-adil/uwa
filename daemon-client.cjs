const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { service, serviceDir, daemonLaunchGeneration, allowDaemonRefresh } = require("./service.cjs");
const { setTimeout: wait } = require("node:timers/promises");
function metadata(dir, name) {
  const file = path.join(dir, name);
  const st = fs.lstatSync(file);
  if (
    !st.isFile() || st.size > 1024 ||
    (process.platform !== "win32" &&
      (st.uid !== process.getuid() || st.mode & 0o077))
  )
    throw Error("Invalid daemon descriptor permissions");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function credentials(dir) {
  const d = metadata(dir, "daemon.json");
  if (
    d.version !== 1 ||
    !Number.isInteger(d.port) ||
    d.port <= 0 ||
    d.port > 65535 ||
    typeof d.token !== "string" || !/^[a-f0-9]{64}$/.test(d.token)
  )
    throw Error("Unsupported daemon descriptor");
  return d;
}
async function request(method, data = {}) {
  return sendTo(credentials(serviceDir()), method, data);
}
function sendTo(d, method, data, deadlineMs) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ token: d.token, method, data }) + "\n";
    if (Buffer.byteLength(body) > 512 * 1024) {
      reject(Object.assign(Error("后台服务请求过大，请缩短任务或减少附件"),{known:true}));
      return;
    }
    const socket = net.createConnection({ host: "127.0.0.1", port: d.port });
    let output = "";
    const expire = () => socket.destroy(Error("Daemon request timed out"));
    if (deadlineMs) {
      const timeout = setTimeout(expire, deadlineMs);
      socket.once("close", () => clearTimeout(timeout));
    } else socket.setTimeout(5000, expire);
    socket.on("error", reject);
    socket.on("close", () =>
      reject(Error("Daemon connection closed before confirmation")),
    );
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(body));
    socket.on("data", (chunk) => {
      output += chunk;
      if (output.length > 1024 * 1024)
        socket.destroy(Error("Daemon reply too large"));
    });
    socket.on("end", () => {
      try {
        const r = JSON.parse(output);
        if (r.error) {
          const error = Error(r.error);
          error.known = true;
          const denial=r.localQueueAdmissionDenied;
          if(method==="start"&&denial&&typeof data.requestKey==="string"&&/^chat-queue:[a-zA-Z0-9_.:-]{1,149}$/.test(data.requestKey)&&
             (!data.origin||data.origin==="desktop")&&denial.requestKey===data.requestKey&&denial.botId===data.botId&&
             denial.sessionId===data.sessionId&&["running","cancelling","unknown"].includes(denial.state)&&!data.target){
            // A valid pre-admission error is bound to this exact original
            // request, not merely an error message containing busy text.
            try{if(denial.root===fs.realpathSync(data.root))error.localQueueAdmissionDenied=denial;}catch{}
          }
          reject(error);
        } else resolve(r.value);
      } catch (error) {
        reject(error);
      }
    });
  });
}
async function probe(dir, timeout) {
  try {
    const endpoint = credentials(dir);
    const status = await sendTo(endpoint, "status", {}, timeout);
    if (status) return { endpoint, status };
  } catch {}
  return null;
}
const changed = () => Error("后台服务已切换版本，请关闭其他版本的 Uwa 后重试。");
const busy = () => Error("后台服务正在处理任务或保存结果。请等任务结束后重试，Uwa 会自动更新服务。");
function sameEndpoint(a, b) {
  return a.pid === b.pid && a.port === b.port && a.token === b.token;
}
async function retireIdle(dir, {endpoint, status}, localOwner) {
  const invalid = () => Object.assign(Error("无法核实旧版服务，请在「用量与诊断」中查看状态。"),
    {name:"Local daemon runtime version changed"});
  if (!localOwner || status.version !== 1 ||
      !Number.isInteger(status.pid) || status.pid <= 0 || status.pid > 0x7fffffff ||
      status.pid !== endpoint.pid || typeof status.runtime !== "string" ||
      !/^[a-f0-9]{64}$/.test(status.runtime)) throw invalid();
  // v1 originally omitted pendingResults. Later versions include it in
  // active too. An explicit malformed value is never evidence of idleness.
  if (status.active !== 0 || ("pendingResults" in status && status.pendingResults !== 0))
    throw busy();
  if (!allowDaemonRefresh(dir))
    throw Error("后台服务有待核对的任务，或由远程节点管理。请检查活动中心和维护状态，原服务已保留。");
  let current, owner;
  try {
    current = credentials(dir);
    owner = metadata(dir, "daemon.lock");
  } catch (error) {
    if (error.code !== "ENOENT") throw invalid();
  }
  if (current && sameEndpoint(current, endpoint)) {
    if (owner?.pid !== status.pid || owner.token !== endpoint.token) throw invalid();
    // Bind both requests to the original socket address and credential.
    // Another client may already have replaced the file since the probe.
    let result;
    try {
      result = await sendTo(endpoint, "stop", {runtime:status.runtime,pid:status.pid,refresh:true}, 3000);
    } catch (error) {
      if (error.known) throw busy();
      // A peer may have closed this socket first. Observe only, never resend.
    }
    if (result && result.stopped !== true) throw invalid();
  }
  // The acknowledgement precedes server.close() and removal of both files.
  // Never remove another process's lock or signal it on a timeout.
  const deadline = performance.now() + 6000;
  do {
    if (!fs.existsSync(path.join(dir,"daemon.json")) && !fs.existsSync(path.join(dir,"daemon.lock"))) return null;
    try {
      if (!sameEndpoint(credentials(dir), endpoint)) {
        const replacement = await probe(dir, 500);
        if (replacement) return replacement;
      }
    } catch {}
    await wait(60);
  } while (performance.now() < deadline);
  throw Error("旧版后台服务尚未退出，请稍后重试。没有强制停止进程。");
}
// Coalesce only concurrent readiness checks. Never cache a PID, a failure
// or the result of a mutating request across separate invocations.
const startingDaemons = new Map();
function ready() {
  const dir = path.resolve(serviceDir());
  const localOwner = !["UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME","UWA_BOT_TOKEN"].some(key=>Object.hasOwn(process.env,key));
  const key = JSON.stringify([dir, process.env.UWA_EXPECTED_NODE, process.env.UWA_EXPECTED_RUNTIME, localOwner]);
  if (!startingDaemons.has(key)) {
    const pending = ensureAt(dir,localOwner).finally(() => startingDaemons.delete(key));
    startingDaemons.set(key, pending);
  }
  return startingDaemons.get(key);
}
async function ensure() {
  return (await ready()).status;
}
async function ensureAt(dir,localOwner) {
  service("bot.list");
  const launchGeneration = daemonLaunchGeneration();
  const env = { ...process.env, UWA_STATE_DIR: dir, ELECTRON_RUN_AS_NODE: "1", UWA_DAEMON_LAUNCH_GENERATION: launchGeneration };
  delete env.UWA_BOT_TOKEN;
  const expected = require("./remote-daemon.cjs").runtimeFingerprint();
  const check = live => {
    if (live.status.runtime !== expected) throw changed();
    return live;
  };
  let live = await probe(dir,1000);
  if (live && live.status.runtime !== expected)
    live = await retireIdle(dir,live,localOwner);
  if (live) return check(live);
  // Only the daemon can reclaim a verified stale local lock under serialization.
  let spawnError;
  const log = fs.openSync(path.join(dir, "daemon.log"), "a", 0o600);
  try {
    const child = spawn(
      process.execPath,
      [path.join(__dirname, "daemon.cjs")],
      { env, detached: true, stdio: ["ignore", log, log], windowsHide: true },
    );
    child.on("error", error => { spawnError = error; });
    child.unref();
  } finally {
    fs.closeSync(log);
  }
  const deadline = performance.now() + 10000;
  for (let delay = 40; performance.now() < deadline; delay = Math.min(250, delay * 2)) {
    await new Promise(resolve => setTimeout(resolve, Math.min(delay, deadline - performance.now())));
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) break;
    live = await probe(dir, Math.min(1000, remaining));
    if(live)return check(live);
    if(spawnError)throw Error("无法启动后台服务：" + spawnError.message);
  }
  throw Error(
    "无法连接后台服务。请检查 " + path.join(dir, "daemon.log") + "。未强制停止进程或重发消息。",
  );
}
async function start(data) {
  const {endpoint} = await ready();
  try {
    return await sendTo(endpoint, "start", data);
  } catch (error) {
    if (!error.known) error.uncertain = true;
    throw error;
  }
}
module.exports = { request, ensure, start };

// Desktop subscriptions are disposable views of the persistent executor.
// Detaching a renderer never requests cancellation.
function subscription(id, cursor, emit, starting) {
  let taskId = id,
    after = cursor || 0,
    timer,
    detached = false,
    pendingStop = false,
    terminalPolls = 0,
    readFailures = 0;
  const handle = {
    trackedTask: true,
    kill() {
      pendingStop = true;
      if (taskId)
        try {
          service("task.stop", { id: taskId });
        } catch (error) {
          if (!detached) emit({ error: error.message });
        }
    },
    detach() {
      detached = true;
      clearTimeout(timer);
    },
  };
  function send(event) {
    if (!detached) emit(event);
  }
  function poll() {
    if (detached || !taskId) return;
    try {
      const page = service("task.events", { id: taskId, after });
      readFailures = 0;
      for (const row of page.events) {
        after = row.seq;
        send({ ...row.event, seq: row.seq, taskId });
        if (row.event.done) {
          handle.detach();
          return;
        }
      }
      if (
        !["running", "cancelling"].includes(page.task.state) &&
        !page.hasMore
      ) {
        if (++terminalPolls >= 2) {
          send({
            taskId,
            done: true,
            state: page.task.state,
            error:
              page.task.error ||
              (page.task.state === "unknown" ? "Execution unconfirmed" : ""),
          });
          handle.detach();
          return;
        }
      } else terminalPolls = 0;
      timer = setTimeout(poll, page.hasMore ? 0 : 150);
    } catch (error) {
      // Retry only a failed read at the last confirmed cursor. The provider
      // lives in a separate process. Never resend a start on transport errors.
      if (error.code==="ERR_SQLITE_ERROR" && [5,6,10].includes(error.errcode & 255) &&
          readFailures<4 && !detached) {
        timer = setTimeout(poll,150*2**readFailures++);
        return;
      }
      send({ taskId, done: true, state: "unknown", error: error.message });
      handle.detach();
    }
  }
  if (starting)
    starting.then(
      (r) => {
        taskId = r.id;
        send({ taskId });
        if (pendingStop) handle.kill();
        poll();
      },
      (error) => {
        send({
          done: true,
          error: error.message,
          state: error.uncertain ? "unknown" : "failed",
          ...(error.known&&!error.uncertain&&error.localQueueAdmissionDenied?{localQueueAdmissionDenied:error.localQueueAdmissionDenied}:{}),
        });
        handle.detach();
      },
    );
  else queueMicrotask(poll);
  return handle;
}
function open(data, emit) {
  return subscription(null, 0, emit, start(data));
}
function attach(id, cursor, emit) {
  return subscription(id, cursor, emit);
}
module.exports.open = open;
module.exports.attach = attach;
