// A detached local executor; no network listener outside loopback and no boot autostart.
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { managedWorkerVerificationLifecycle, service, trackedRun, serviceDir, withDaemonStartup, invalidateDaemonLaunches, allowDaemonRefresh, nextDaemonWork } = require("./service.cjs");
const { runBot } = require("./bots.cjs");
const dir = serviceDir(),
  descriptor = path.join(dir, "daemon.json"),
  lock = path.join(dir, "daemon.lock");
const token = randomBytes(32).toString("hex");
const launchGeneration = process.env.UWA_DAEMON_LAUNCH_GENERATION;
delete process.env.UWA_DAEMON_LAUNCH_GENERATION;
let launchesInvalidated = false;
// Fingerprint the actual running code at boot, not the files found by a later client.
const runtime = require("./remote-daemon.cjs").runtimeFingerprint();
const handles = new Map();
const workerJobs = new Map();
let peerRelaying = false;
// A staged remote runtime may start only for health verification until the
// private upgrade journal is atomically removed. No work is admitted.
const maintenance=()=>fs.existsSync(path.join(path.dirname(dir),"remote-upgrade.json"));
let ownsLock = false,
  stopping = false,
  pendingDescriptor,
  inboxTimer;
const privateWrite = (p, data, flag = "w") =>
  fs.writeFileSync(p, JSON.stringify(data), { mode: 0o600, flag });
function cleanup() {
  if (!ownsLock) return;
  if (pendingDescriptor) {
    try { fs.unlinkSync(pendingDescriptor); } catch {}
  }
  try {
    if (JSON.parse(fs.readFileSync(descriptor, "utf8")).token === token)
      fs.unlinkSync(descriptor);
  } catch {}
  try {
    if (JSON.parse(fs.readFileSync(lock, "utf8")).token === token)
      fs.unlinkSync(lock);
  } catch {}
}
function authorized(value) {
  return (
    typeof value === "string" &&
    value.length === token.length &&
    timingSafeEqual(Buffer.from(value), Buffer.from(token))
  );
}
// Durable local inbox consumer. A recipient is claimed transactionally with
// its task; polling is a reconciliation fallback even after a lost wake.
// At most one network operation in flight. Every retry uses the same signed
// packet or a receipt-only query. No transport exception is a delivery ACK.
async function kickPeer(){
  if(stopping||peerRelaying||maintenance())return;
  peerRelaying=true;
  let row;
  try{
    row=service("peer.next");
    if(!row)return;
    let result;
    if(row.serverFingerprint){
      // New remote owner routes are explicitly bound to the SOURCE
      // machine's destination Server pin. Loss of trust/connection stays
      // unconfirmed; no fallback to legacy SSH or desktop credentials.
      const pin=service("server.lookup",{target:row.target,port:row.port,nodeId:row.nodeId});
      if(!pin||pin.fingerprint!==row.serverFingerprint)throw Error("Peer Server pin unavailable or changed");
      const value=await require("./remote-channel.cjs").request(pin,row.dispatch?"peer.delivery":"peer.deliveryReceipt",
        row.dispatch?{packet:row.packet}:{id:row.id,routeId:row.routeId});
      result={nodeId:pin.nodeId,result:value};
    }else{
      const args=row.dispatch?["peer","deliver","--packet-json="+JSON.stringify(row.packet)]:
        ["peer","receipt",row.id,"--route-id="+row.routeId];
      result=await require("./remote-daemon.cjs").remoteRpc(row.target,row.port,args,row.nodeId);
    }
    if(result.nodeId!==row.nodeId)throw Error("Peer receipt node identity mismatch");
    service("peer.record",{id:row.id,receipt:result.result});
  }catch{
    // Do not log the packet, route key or transport arguments.
    if(row)try{service("peer.record",{id:row.id});}catch{}
  }finally{peerRelaying=false;}
}
function kickInbox() {
  if (stopping||maintenance()) return;
  let peerDue = false;
  try {
    // Bound dispatch work per tick, independent recipients can run concurrently.
    for (let i = 0; i < 4; i++) {
      const {work:q, peerDue:due} = nextDaemonWork(i===0 && !peerRelaying);
      peerDue ||= due;
      if (!q) return;
      const handle = trackedRun(q, event => {
        if (event.done) handles.delete(event.taskId);
      }, runBot);
      if (!handle.reused && !handle.committed) handles.set(handle.id, handle);
    }
  } catch (error) {
    // A concurrent user run or config edit may win the claim. No task was
    // inserted in that case; a later tick re-reads authoritative state.
    console.error("Inbox dispatch reconciliation:", error.message);
    peerDue = true;
  } finally {
    if (peerDue) void kickPeer();
  }
}
function action(method, data) {
  if (method === "status")
    return {
      pid: process.pid,
      version: 1,
      active: handles.size + workerJobs.size,
      pendingResults: [...handles.values()].filter(run=>run.pendingResult).length,
      runtime,
    };
  if (method === "stop") {
    if (data?.runtime && data.runtime !== runtime)
      throw Error("Daemon runtime version mismatch");
    if (data?.refresh && (data.runtime !== runtime || data.pid !== process.pid ||
        peerRelaying || handles.size || workerJobs.size || !allowDaemonRefresh(dir)))
      throw Error("后台服务仍有待完成的工作或处于维护中，已保留原进程。");
    for (const run of handles.values()) if (run.pendingResult) run.flush();
    if (handles.size && [...handles.values()].every(run=>run.pendingResult) && !workerJobs.size)
      throw Error("Daemon is saving pending task results. Retry stop after persistence completes.");
    if (handles.size || workerJobs.size)
      throw Error("Daemon has active tasks; stop those explicitly first");
    // A successful ordinary Stop cancels older readiness attempts before
    // the acknowledgement and before the owner lock can disappear. Internal
    // idle runtime refresh must still let the already-authorized replacement
    // clients converge, and rejected Stops must not alter the fence.
    if (!data?.refresh && !launchesInvalidated) {
      invalidateDaemonLaunches();
      launchesInvalidated = true;
    }
    stopping = true;
    clearInterval(inboxTimer);
    return { stopped: true };
  }
  if(maintenance())throw Error("Remote runtime in maintenance; no task admission");
  if (method === "worker.start") {
    if (stopping) throw Error("Daemon is stopping");
    const q = { ...data };
    if (typeof q.root !== "string" || fs.realpathSync(q.root) !== q.root)
      throw Error(
        "Remote workspace path changed; reconcile the pinned worktree",
      );
    const reservation = service("worker.reserve", q);
    if (reservation.fresh) {
      const entry = reservation.job;
      const run = require("./delegations.cjs").execute(
        {
          id: entry.id,
          recipientId: q.recipientId,
          body: q.body,
          checkArgv: q.checkArgv,
        },
        { root: q.root, base: q.base },
        {
          getBot: (id) => service("bot.get", { id }),
          start: (data, output) => trackedRun(data, output, runBot),
          verificationLifecycle:childTaskId=>managedWorkerVerificationLifecycle(entry.id,childTaskId),
          record: (id, result, error, childTaskId, terminalState) =>
            service("worker.record", {
              id,
              result,
              error,
              childTaskId,
              terminalState,
            }),
        },
      );
      workerJobs.set(entry.id, run);
      const heartbeat = setInterval(() => {
        try {
          if (
            service("worker.heartbeat", { id: entry.id }).state === "cancelling"
          )
            run.cancel();
        } catch (error) {
          console.error("Remote worker heartbeat failed", error.message);
        }
      }, 1000);
      run.done
        .catch((error) =>
          console.error(
            "Remote worker result persistence failed",
            error.message,
          ),
        )
        .finally(() => {
          clearInterval(heartbeat);
          workerJobs.delete(entry.id);
        });
    }
    // Return an acknowledgement only; full result is paged through the owner
    // CLI/SSH read, not the daemon's small command response.
    return { id: reservation.job.id, state: reservation.job.state };
  }
  if (method === "worker.cancel") {
    const row = service("worker.cancel", { id: data.id });
    workerJobs.get(row.id)?.cancel();
    return { id: row.id, state: row.state };
  }
  if (method === "start") {
    if (stopping) throw Error("Daemon is stopping");
    const q = { ...data };
    if (q.target)
      throw Error("Background daemon preview supports local tasks only");
    q.root = fs.realpathSync(q.root);
    if (!fs.statSync(q.root).isDirectory())
      throw Error("Workspace is not a directory");
    if (q.botId) service("bot.get", { id: q.botId });
    const handle = trackedRun(
      q,
      (event) => {
        if (event.done) handles.delete(event.taskId);
      },
      runBot,
    );
    if (!handle.reused && !handle.committed) handles.set(handle.id, handle);
    return { id: handle.id, reused: handle.reused === true };
  }
  throw Error("Unknown daemon method");
}
function staleLocalLock() {
  if (process.env.UWA_EXPECTED_RUNTIME || process.env.UWA_EXPECTED_NODE || maintenance()) return false;
  function read(file) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 1024 || (process.platform !== "win32" &&
        (stat.uid !== process.getuid() || stat.mode & 0o077))) throw Error("Invalid daemon metadata");
    return JSON.parse(fs.readFileSync(file, "utf8"));
  }
  try {
    if (!fs.lstatSync(dir).isDirectory()) return false;
    const owner = read(lock), info = read(descriptor);
    if (!Number.isInteger(owner.pid) || owner.pid <= 0 || owner.pid > 0x7fffffff ||
        owner.pid !== info.pid || info.version !== 1 || !Number.isInteger(info.port) ||
        info.port < 1 || info.port > 65535 || typeof owner.token !== "string" ||
        !/^[a-f0-9]{64}$/.test(owner.token) || owner.token !== info.token) return false;
    try { process.kill(owner.pid, 0); }
    catch (error) { return error.code === "ESRCH"; }
  } catch {}
  return false;
}
function claimLock() {
  const claim = () => privateWrite(lock, { pid: process.pid, token }, "wx");
  try { claim(); }
  catch (error) {
    if (error.code !== "EEXIST" || !staleLocalLock()) throw error;
    fs.unlinkSync(lock);
    claim();
  }
  ownsLock = true;
}
// On Windows a concurrent status read can briefly prevent replacing the old
// descriptor. Keep the lock, the socket and the original descriptor intact
// until a single atomic rename succeeds. No task runs before publication.
async function publishDescriptor(port) {
  const tmp = descriptor + "." + process.pid + "." + randomBytes(8).toString("hex");
  privateWrite(tmp, { pid: process.pid, port, token, version: 1 }, "wx");
  pendingDescriptor = tmp;
  for (let attempt = 0; !stopping; attempt++) {
    try {
      fs.renameSync(tmp, descriptor);
      pendingDescriptor = undefined;
      return true;
    } catch (error) {
      if (attempt >= 8 || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.min(10 * 2 ** attempt, 200)));
    }
  }
  return false;
}
async function main() {
  service("bot.list"); // Creates/validates the private state directory.
  withDaemonStartup(launchGeneration, claimLock);
  const server = net.createServer((socket) => {
    let buffer = "";
    socket.setEncoding("utf8");
    socket.setTimeout(5000, () => socket.destroy());
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 512 * 1024) {
        socket.destroy();
        return;
      }
      const i = buffer.indexOf("\n");
      if (i < 0) return;
      socket.removeAllListeners("data");
      let result;
      try {
        const request = JSON.parse(buffer.slice(0, i));
        if (!authorized(request.token))
          throw Error("Daemon authentication denied");
        result = { value: action(request.method, request.data) };
      } catch (error) {
        result = { error: error.message };
        if(error.localQueueAdmissionDenied)result.localQueueAdmissionDenied=error.localQueueAdmissionDenied;
      }
      socket.end(JSON.stringify(result) + "\n");
      if (result.value?.stopped === true)
        server.close(() => {
          cleanup();
          process.exit(0);
        });
    });
  });
  server.on("error", (error) => {
    console.error(error.message);
    cleanup();
    process.exit(1);
  });
  server.listen(0, "127.0.0.1", async () => {
    try {
      if (!await publishDescriptor(server.address().port) || stopping) return;
      inboxTimer = setInterval(kickInbox, 500);
      kickInbox();
    } catch (error) {
      console.error("Daemon descriptor publication failed:", error.message);
      process.exit(1);
    }
  });
  // Unsolicited signals stop accepting new work; existing operations become unknown
  // if this process exits before confirmation. Never silently re-run them.
  function shutdown() {
      if (stopping) return;
      stopping = true;
      clearInterval(inboxTimer);
      for (const handle of handles.values()) {
        try { handle.kill(); } catch {}
      }
      for (const job of workerJobs.values()) {
        try { job.cancel(); } catch {}
      }
      const deadline = Date.now()+7000;
      let closed = false;
      server.close(()=>{closed=true;});
      const drain = setInterval(() => {
        if (Date.now()<deadline && (!closed || handles.size || workerJobs.size || peerRelaying)) return;
        clearInterval(drain);
        for (const handle of handles.values()) {
          if (!handle.pendingResult) continue;
          handle.flush();
          handle.checkpoint();
        }
        cleanup();
        process.exit(0);
      }, 100);
  }
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal,shutdown);
  process.on("exit", cleanup);
}
main().catch((error) => {
  console.error(error.message);
  cleanup();
  process.exitCode = 1;
});
