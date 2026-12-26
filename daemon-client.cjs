const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { service, serviceDir } = require("./service.cjs");
const descriptor = () => path.join(serviceDir(), "daemon.json");
function credentials() {
  const file = descriptor();
  const st = fs.lstatSync(file);
  if (
    !st.isFile() ||
    (process.platform !== "win32" &&
      (st.uid !== process.getuid() || st.mode & 0o077))
  )
    throw Error("Invalid daemon descriptor permissions");
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  if (
    d.version !== 1 ||
    !Number.isInteger(d.port) ||
    d.port <= 0 ||
    d.port > 65535 ||
    !/^[a-f0-9]{64}$/.test(d.token)
  )
    throw Error("Unsupported daemon descriptor");
  return d;
}
function request(method, data = {}) {
  return new Promise((resolve, reject) => {
    let d;
    try {
      d = credentials();
    } catch (error) {
      reject(error);
      return;
    }
    const socket = net.createConnection({ host: "127.0.0.1", port: d.port });
    let output = "";
    socket.setTimeout(5000, () =>
      socket.destroy(Error("Daemon request timed out")),
    );
    socket.on("error", reject);
    socket.on("close", () =>
      reject(Error("Daemon connection closed before confirmation")),
    );
    socket.setEncoding("utf8");
    socket.on("connect", () =>
      socket.write(JSON.stringify({ token: d.token, method, data }) + "\n"),
    );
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
function compatible(status) {
  if (status?.runtime !== require("./remote-daemon.cjs").runtimeFingerprint())
    throw Error("Local daemon runtime version changed. Reconcile active tasks, then use uwa service stop/start before new runs; no process was restarted.");
  return status;
}
async function ensure() {
  service("bot.list");
  let status;
  try { status=await request("status"); } catch {}
  // Never silently use a running pre-upgrade daemon that ignores new memory
  // policy or executes a different runtime. Existing subscriptions are still
  // readable; the owner stops/restarts only after active tasks reconcile.
  if(status)return compatible(status);
  // Only the daemon can reclaim a verified stale local lock under serialization.
  let spawnError;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };
  delete env.UWA_BOT_TOKEN;
  const log = fs.openSync(path.join(serviceDir(), "daemon.log"), "a", 0o600);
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
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 100));
    let status;
    try { status=await request("status"); } catch {}
    if(status)return compatible(status);
    if(spawnError)throw Error("无法启动后台服务：" + spawnError.message);
  }
  throw Error(
    "无法连接后台服务。请检查 " + path.join(serviceDir(), "daemon.log") + "。未强制停止进程或重发消息。",
  );
}
async function start(data) {
  await ensure();
  try {
    return await request("start", data);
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
    terminalPolls = 0;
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
