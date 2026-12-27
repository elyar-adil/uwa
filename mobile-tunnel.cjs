// Optional desktop-only connector. Nothing here starts up at module load.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const spec = require("./mobile/tunnel.json");
const target = process.platform + "-" + process.arch;
const asset = spec.assets[target];
const binary = process.platform === "win32" ? "cloudflared.exe" : "cloudflared";

function component(dir) {
  const bundled = path.join(__dirname, "tunnel", binary);
  const cached = path.join(dir, spec.version, binary);
  const filename = fs.existsSync(bundled) ? bundled : cached;
  return { filename, available: !!asset && fs.existsSync(filename),
    canInstall: !!asset && !asset.binary, version: spec.version,
    bytes: asset?.size || 0, bundled: filename === bundled };
}

async function verify(filename) {
  const info = await fsp.lstat(filename);
  if (!info.isFile() || info.isSymbolicLink() ||
      (asset.binary ? info.size > 120_000_000 : info.size !== asset.size))
    throw Error("连接组件大小不匹配，请重新安装");
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  if (hash.digest("hex") !== (asset.binary || asset.sha256))
    throw Error("连接组件校验失败，请重新安装");
}

// Only an explicit desktop action may install a connector. macOS gets the
// signed native binary from the release packager, never an extracted download.
async function install(dir, signal) {
  const {filename, canInstall, bundled} = component(dir);
  if (!canInstall || bundled) throw Error("请通过 Uwa 安装包更新连接组件");
  const folder = path.dirname(filename);
  await fsp.mkdir(folder, {recursive:true, mode:0o700});
  if (!(await fsp.lstat(folder)).isDirectory()) throw Error("组件目录不可用");
  const part = path.join(folder, crypto.randomUUID() + ".part");
  try {
    const timeout = AbortSignal.timeout(150_000);
    const response = await fetch("https://github.com/cloudflare/cloudflared/releases/download/" +
      spec.version + "/" + asset.file, {signal:AbortSignal.any([signal,timeout])});
    const url = new URL(response.url);
    if (!response.ok || url.protocol !== "https:" ||
        !["github.com","release-assets.githubusercontent.com","objects.githubusercontent.com"].includes(url.hostname))
      throw Error("无法从官方发行页下载连接组件");
    let size = 0;
    const bound = new Transform({transform(chunk, _, done) {
      size += chunk.length;
      done(size > asset.size ? Error("连接组件超出预期大小") : null, chunk);
    }});
    await pipeline(Readable.fromWeb(response.body), bound,
      fs.createWriteStream(part, {flags:"wx",mode:0o700}), {signal});
    await verify(part);
    signal.throwIfAborted();
    await fsp.rename(part, filename);
  } finally { await fsp.unlink(part).catch(()=>{}); }
}

async function localPort() {
  const server = net.createServer();
  await new Promise((resolve,reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const {port} = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

function metric(port, resource, signal) {
  return new Promise((resolve,reject) => {
    const request = http.get({hostname:"127.0.0.1", port, path:resource, signal,
      timeout:1200, agent:false}, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("error",reject);
      response.on("data",chunk=>{
        body += chunk;
        if (body.length > 4096) response.destroy(Error("连接状态过长"));
      });
      response.on("end",()=>{
        try { resolve(response.statusCode === 200 ? JSON.parse(body) : null); }
        catch (error) { reject(error); }
      });
    });
    request.on("timeout",()=>request.destroy(Error("读取连接状态超时")));
    request.on("error",reject);
  });
}

// A printed URL precedes the connector's first usable connection. Verify both
// fields via the loopback metrics protocol of the pinned connector.
async function waitReady(port, signal, timeout=55_000) {
  const until = Date.now()+timeout;
  while (Date.now()<until) {
    signal.throwIfAborted();
    const status = await metric(port,"/ready", signal).catch(()=>null);
    if (status?.readyConnections >= 1) {
      const result = await metric(port,"/quicktunnel",signal).catch(()=>null);
      if (/^[a-z0-9][a-z0-9-]{0,62}\.trycloudflare\.com$/.test(result?.hostname || ""))
        return "https://" + result.hostname;
    }
    await delay(350,undefined,{signal});
  }
  throw Error("等待穿透超时，请检查网络是否允许出站连接 7844 端口");
}

async function quick({port,dir,signal,onExit}) {
  const {filename,available} = component(dir);
  if (!available) throw Error("请先安装连接组件，或使用固定 HTTPS 地址");
  await verify(filename);
  const metrics = await localPort();
  signal.throwIfAborted();
  const config = path.join(dir,"connector-" + crypto.randomUUID() + ".yml");
  await fsp.writeFile(config,"{}\n",{flag:"wx",mode:0o600});
  const env = {HOME:dir, USERPROFILE:dir, NO_AUTOUPDATE:"1"};
  for (const key of ["SystemRoot","WINDIR","TMP","TEMP","TMPDIR","LANG","LC_ALL"])
    if (process.env[key]) env[key] = process.env[key];
  let child;
  try {
    signal.throwIfAborted();
    child = spawn(filename, ["tunnel","--config",config,"--no-autoupdate",
      "--metrics","127.0.0.1:"+metrics,"--url","http://127.0.0.1:"+port],
      {cwd:dir, env, stdio:"ignore", windowsHide:true});
  } catch (error) {
    await fsp.unlink(config).catch(()=>{});
    throw error;
  }
  const gone = new AbortController();
  function terminate() {
    if (!gone.signal.aborted) {
      child.kill();
      const deadline = setTimeout(() => { if (!gone.signal.aborted) child.kill("SIGKILL"); }, 2500);
      deadline.unref();
    }
  }
  function exited() {
    if (gone.signal.aborted) return;
    gone.abort();
    signal.removeEventListener("abort",terminate);
    void fsp.unlink(config).catch(()=>{});
    if (!signal.aborted) onExit();
  }
  child.once("error",exited);
  child.once("exit",exited);
  signal.addEventListener("abort",terminate,{once:true});
  try { return await waitReady(metrics,AbortSignal.any([signal,gone.signal])); }
  catch (error) {
    terminate();
    if (gone.signal.aborted) throw Error("穿透进程已退出，请检查网络或连接组件");
    throw error;
  }
}

module.exports = {component, quick, install, waitReady};
