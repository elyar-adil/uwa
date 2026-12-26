// A detached local executor; no network listener outside loopback and no boot autostart.
const net = require("node:net");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { service, trackedRun, serviceDir, withDaemonStartup } = require("./service.cjs");
const { runBot } = require("./bots.cjs");
const dir = serviceDir(),
  descriptor = path.join(dir, "daemon.json"),
  lock = path.join(dir, "daemon.lock");
const token = randomBytes(32).toString("hex");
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
  inboxTimer;
const privateWrite = (p, data, flag = "w") =>
  fs.writeFileSync(p, JSON.stringify(data), { mode: 0o600, flag });
function cleanup() {
  if (!ownsLock) return;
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
  try {
    // Bound dispatch work per tick, independent recipients can run concurrently.
    for (let i = 0; i < 4; i++) {
      const inbox=service("inbox.next"),owner=service("primary.queueNext");
      const q=!inbox?owner:!owner?inbox:inbox.queuedAt<=owner.queuedAt?inbox:owner;
      if (!q) return;
      const handle = trackedRun(q, event => {
        if (event.done) handles.delete(event.taskId);
      }, runBot);
      if (!handle.reused) handles.set(handle.id, handle);
    }
  } catch (error) {
    // A concurrent user run or config edit may win the claim. No task was
    // inserted in that case; a later tick re-reads authoritative state.
    console.error("Inbox dispatch reconciliation:", error.message);
  }
}
function action(method, data) {
  if (method === "status")
    return {
      pid: process.pid,
      version: 1,
      active: handles.size + workerJobs.size,
      runtime,
    };
  if (method === "stop") {
    if (data?.runtime && data.runtime !== runtime)
      throw Error("Daemon runtime version mismatch");
    if (handles.size || workerJobs.size)
      throw Error("Daemon has active tasks; stop those explicitly first");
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
    if (!handle.reused) handles.set(handle.id, handle);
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
async function main() {
  service("bot.list"); // Creates/validates the private state directory.
  withDaemonStartup(claimLock);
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
      if (stopping)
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
  server.listen(0, "127.0.0.1", () => {
    const tmp = descriptor + "." + process.pid;
    privateWrite(
      tmp,
      { pid: process.pid, port: server.address().port, token, version: 1 },
      "wx",
    );
    fs.renameSync(tmp, descriptor);
    inboxTimer = setInterval(()=>{kickInbox();void kickPeer();}, 500);
    kickInbox();void kickPeer();
  });
  // Unsolicited signals stop accepting new work; existing operations become unknown
  // if this process exits before confirmation. Never silently re-run them.
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => {
      stopping = true;
      clearInterval(inboxTimer);
      for (const handle of handles.values()) handle.kill();
      for (const job of workerJobs.values()) job.cancel();
      server.close();
      setTimeout(() => {
        cleanup();
        process.exit(0);
      }, 7000);
    });
  process.on("exit", cleanup);
}
main().catch((error) => {
  console.error(error.message);
  cleanup();
  process.exitCode = 1;
});
