// Desktop-only phone bridge. The HTTP server has no general-purpose service,
// shell, file, profile or IPC endpoint. Sessions never outlive the desktop.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { pipeline } = require("node:stream/promises");
const { randomBytes, randomInt, createHash, timingSafeEqual } = require("node:crypto");
const tunnel = require("./mobile-tunnel.cjs");

const lifetime = 30 * 86_400_000;
const maxFile = 64 * 1024 * 1024, maxBatch = maxFile * 2;
const cookie = "__Host-uwaMobile";
const createId = () => randomBytes(16).toString("hex");
const secret = () => randomBytes(32).toString("base64url");
const digest = value => createHash("sha256").update(value).digest("hex");
const id = value => typeof value === "string" && /^[\w.:-]{1,170}$/.test(value);
const opaque = value => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const exact = (obj, keys) => !!obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).every(k=>keys.includes(k));
const text = (s,n) => typeof s === "string" && !s.includes("\0") && s.length <= n;
const failure = (status,message) => Object.assign(Error(message),{status});
const expired = () => failure(401,"连接已失效，请在电脑上重新生成二维码");
const unavailable = () => failure(503,"暂时无法连接电脑，请保持 Uwa 开启");
const uncertain = () => failure(504,"暂未收到回执，请先查看会话，避免重复操作");
const rejected = () => failure(400,"请求格式不正确");
const assetRoot = path.join(__dirname,"mobile");
const mime = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",
  ".css":"text/css; charset=utf-8",".webmanifest":"application/manifest+json",
  ".txt":"text/plain; charset=utf-8",".png":"image/png",".webp":"image/webp"};
const assets = new Set(["index.html","phone.css","phone.js","connect.js","manifest.webmanifest",
  "icon-180.png","icon-192.png","icon-512.png","avatars.webp","vendor/jsQR.js","vendor/jsQR-LICENSE.txt"]);
const csp = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; " +
  "img-src 'self' blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; " +
  "frame-src 'none'; frame-ancestors 'none'; form-action 'none'";
const local = {hostname:"127.0.0.1"};
const security = {
  "Content-Security-Policy":csp, "X-Frame-Options":"DENY", "Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff", "Cross-Origin-Resource-Policy":"same-origin",
  "Cross-Origin-Opener-Policy":"same-origin", "Permissions-Policy":"camera=(self), microphone=(), geolocation=()",
  "Cache-Control":"private, no-store", "X-Robots-Tag":"noindex, nofollow",
};

function validOrigin(value, quick=false) {
  let url;
  try { url = new URL(value); } catch {}
  if (!url || url.protocol !== "https:" || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash || !url.hostname.includes(".") ||
      (quick && (url.port || !/^[a-z0-9][a-z0-9-]{0,62}\.trycloudflare\.com$/.test(url.hostname))))
    throw Error("请输入独立的 HTTPS 域名，不含路径、账号或参数");
  return url.origin;
}
function checkPrivate(file,dir=false) {
  const st = fs.lstatSync(file);
  if (!(dir ? st.isDirectory() : st.isFile() && st.nlink === 1 && st.size <= 65_536) ||
      (process.platform !== "win32" && (st.uid !== process.getuid() || st.mode & 0o077)))
    throw Error("手机连接目录权限异常，已停止访问");
}
function createRegistry(root,now) {
  const dir = path.join(root,"mobile"), file = path.join(dir,"devices.json");
  const prepare = () => {
    for (const folder of [root,dir]) {
      fs.mkdirSync(folder,{recursive:true,mode:0o700});
      checkPrivate(folder,true);
    }
  };
  function read() {
    if (!fs.existsSync(file)) return [];
    checkPrivate(root,true);
    checkPrivate(dir,true);
    checkPrivate(file);
    const list = JSON.parse(fs.readFileSync(file,"utf8"));
    if (!Array.isArray(list) || list.length > 64 || list.some(d => !d ||
        !opaque(d.id) || !/^[a-f0-9]{64}$/.test(d.key) || !/^[a-f0-9]{64}$/.test(d.scope) ||
        !text(d.name,64) || !text(d.workspace,100) || !text(d.origin,300) ||
        typeof d.write !== "boolean" || !Number.isSafeInteger(d.expires) ||
        !Number.isSafeInteger(d.created) || !Number.isSafeInteger(d.last)))
      throw Error("已连接设备记录损坏，请检查手机设置");
    return list.filter(d=>d.expires>now());
  }
  function write(devices) {
    if (devices.length>64) throw Error("设备已达上限，请先移除旧设备");
    prepare();
    const tmp = path.join(dir,createId()+".tmp");
    try {
      fs.writeFileSync(tmp,JSON.stringify(devices),{flag:"wx",mode:0o600,flush:true});
      fs.renameSync(tmp,file);
    } finally { try { fs.unlinkSync(tmp); } catch {} }
  }
  return {read,write,prepare,dir};
}

function getCookie(req) {
  const parts = (req.headers.cookie || "").split(";").map(s=>s.trim()).filter(s=>s.startsWith(cookie+"="));
  const value = parts.length===1 && parts[0].slice(cookie.length+1);
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? digest(value) : "";
}
function setCookie(res,value) {
  res.setHeader("Set-Cookie",cookie+"="+value+"; Path=/; Max-Age="+
    (value ? lifetime/1000 : 0)+"; Secure; HttpOnly; SameSite=Strict");
}
async function readJson(req) {
  if (req.headers["content-type"]?.split(";")[0].toLowerCase() !== "application/json") throw rejected();
  const length = Number(req.headers["content-length"]);
  if (length>100_000) throw failure(413,"内容过长");
  const parts = [];
  let bytes = 0;
  for await (const part of req) {
    bytes += part.length;
    if (bytes > 100_000) throw failure(413,"内容过长");
    parts.push(part);
  }
  try {
    const data=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(parts)));
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {}
  throw rejected();
}

function writeJson(res,status,data) {
  const body = JSON.stringify(data);
  if (res.headersSent || res.destroyed) return;
  res.writeHead(status,{"Content-Type":"application/json; charset=utf-8"});
  res.end(body);
}
function validate(action,data) {
  if (action==="home") {
    if (!exact(data,["page","search","view"]) || !["sessions","activities","schedules"].includes(data.view) ||
        !Number.isSafeInteger(data.page) || data.page<0 || data.page>9999 ||
        !text(data.search,100)) throw rejected();
  } else if (action==="chat") {
    if (!exact(data,["id","before"]) || !id(data.id) || (data.before != null &&
        (!Number.isSafeInteger(data.before) || data.before < 0))) throw rejected();
  } else if (action==="stop" || action==="send") {
    if (!id(data.id) || !opaque(data.requestId)) throw rejected();
    if (action==="stop") {
      if (!exact(data,["id","run","requestId"]) || !opaque(data.run)) throw rejected();
    } else {
      const {choice,attachments}=data;
      if (!exact(data,["id","text","attachments","requestId","choice"]) ||
          !text(data.text,20000) || !Array.isArray(attachments) || attachments.length>4 ||
          new Set(attachments).size !== attachments.length || !attachments.every(opaque) ||
          (!data.text.trim() && !attachments.length && !choice)) throw rejected();
      if (choice!=null && (!exact(choice,["id","selected","text"]) || !id(choice.id) ||
          !Array.isArray(choice.selected) || choice.selected.length>8 ||
          !choice.selected.every(i=>Number.isInteger(i) && i>=0 && i<8) ||
          new Set(choice.selected).size!==choice.selected.length || !text(choice.text,2000) ||
          attachments.length || data.text)) throw rejected();
    }
  } else throw rejected();
}

// The renderer is the owner of the live transcripts. Keep a single suspended
// IPC request while idle. Only validated operations may cross this boundary.
function operations(session,publish) {
  const jobs = new Map();
  let waiter;
  function deliver() {
    if (!waiter) return;
    for (const job of jobs.values()) {
      if (job.delivered) continue;
      job.delivered = true;
      waiter({id:job.id, action:job.action, data:job.data, key:session.key,
        write:session.write && job.device.write, expires:job.expires});
      return;
    }
  }
  function poll() {
    if (waiter) throw Error("已有桌面连接");
    return new Promise(resolve=>{
      const timer = setTimeout(()=>waiter?.({idle:true}),18_000);
      waiter = message=>{clearTimeout(timer); waiter=null; resolve(message);};
      deliver();
    });
  }
  function run(device,action,data) {
    if (jobs.size>=24) throw failure(429,"请求较多，请稍后再试");
    return new Promise((resolve,reject)=>{
      const id=createId(), expires=Date.now()+14_000;
      const timer = setTimeout(()=>job.finish(null,job.delivered &&
        ["send","stop"].includes(action) ? uncertain() : unavailable()),14_000);
      const job = {id, action, device, data, expires, finish(value,error) {
        clearTimeout(timer); jobs.delete(id);
        if (error) reject(error); else resolve(value);
      }};
      jobs.set(id,job);
      deliver();
    });
  }
  return {
    run,poll,
    async claim(id) {
      const job=jobs.get(id);
      if (!job?.delivered || job.claimed || job.claiming || !["send","stop"].includes(job.action) ||
          !job.device.write || !session.write || !session.devices.includes(job.device)) return false;
      // Both shells must retain the exact verified uploads before admitting
      // them to their durable queue. Tauri need not expose a general file API.
      job.claiming=true;
      try {
        for (const item of job.data.attachments||[]) {
          if (!jobs.has(id)) return false;
          await publish(job.device,job.data.id,item);
        }
      } catch {
        if (jobs.has(id)) job.finish(null,failure(409,"附件已失效，请移除后重新添加"));
        return false;
      }
      if (!jobs.has(id) || Date.now()>=job.expires) return false;
      job.claimed=true;
      return true;
    },
    cancel(device) {
      if (!device) waiter?.(null);
      for (const job of jobs.values()) if (!device || job.device===device) job.finish(null,expired());
    },
    answer({id,ok,value,message}) {
      const job=jobs.get(id);
      if (!job?.delivered || (ok && ["send","stop"].includes(job.action) && !job.claimed)) return false;
      job.finish(value,ok===true ? null : failure(409,text(message,250) && message ? message : "请在电脑上核对操作"));
      return true;
    },
  };
}

function createMobile({stateDir=process.env.UWA_STATE_DIR || path.join(os.homedir(),".uwa","service"),
    policy=process.env.UWA_MOBILE_POLICY || "ask",
    connector=tunnel, now=Date.now, files=()=>require("./attachments.cjs")}={}) {
  // This is a launch-time desktop policy, never controlled by a renderer,
  // saved workspace, paired phone or an incoming request. Fail closed on typos.
  policy=["ask","fixed-only"].includes(policy)?policy:"off";
  const registry=createRegistry(path.resolve(stateDir),now);
  let live=null, installing=null, notice="";
  function allDevices() {
    const recorded=registry.read();
    return live?.quick ? [...live.devices,...recorded] : recorded;
  }
  function status() {
    const {available,canInstall,version,bytes,bundled}=policy==="ask"?connector.component(registry.dir):{available:false,canInstall:false};
    const s=live, pair=s?.pair;
    return {
      active:!!s, ready:!!s?.origin, installing:!!installing, notice,policy,
      component:{available,canInstall,version,bytes,bundled},
      instance:s?.instance, workspace:s?.name, quick:s?.quick, key:s?.key, origin:s?.origin,
      port:s?.port, write:s?.write, expires:pair && pair.expires>now() ? pair.expires : 0,
      devices:allDevices().filter(d=>d.expires>now()).map(({id,name,workspace,origin,created,expires,write,last})=>({
        id,name,workspace,origin,created,expires,write,last:live?.devices.find(d=>d.id===id)?.last || last,
        active:!!s?.devices.some(d=>d.id===id),
      })),
    };
  }
  function persist(s,devices) {
    if (s.quick) return;
    const rest=registry.read().filter(d=>d.scope!==s.scope || d.origin!==s.origin);
    registry.write([...rest,...devices.filter(d=>d.expires>now())]);
  }
  function cleanupUploads(s,device) {
    for (const [id,pending] of s.uploads) {
      if (device ? pending.owner!==device.id : pending.expires>now()) continue;
      if (pending.sending) continue;
      s.uploads.delete(id);
      void files().discard(s.workspace,id).catch(()=>{});
    }
  }
  function disconnect(s,device) {
    s.jobs.cancel(device);
    s.recent.delete(device.id);
    for (const request of s.clients) if (request.device===device) request.controller.abort();
    cleanupUploads(s,device);
  }
  function revoke(id) {
    if (!opaque(id)) throw rejected();
    const s=live, d=s?.devices.find(x=>x.id===id);
    if (!d || !s.quick) registry.write(registry.read().filter(x=>x.id!==id));
    if (d) {
      s.devices=s.devices.filter(x=>x!==d);
      disconnect(s,d);
    }
  }
  function stop(message="") {
    const s=live;
    notice=message;
    if (!s) return;
    live=null;
    clearInterval(s.sweep);
    s.jobs.cancel();
    for (const d of s.devices) disconnect(s,d);
    s.controller.abort();
    s.server.close();
    s.server.closeAllConnections();
  }
  function shutdown() { installing?.abort(); stop(); }

  function newPair(s) {
    if (!s?.origin || live!==s) throw unavailable();
    const token = secret();
    // A separate code lets previously installed home-screen apps reconnect
    // without ever copying a session cookie between browser profiles.
    const code=String(randomInt(0,10_000_000_000)).padStart(10,"0");
    s.pair={token:digest(token),code:digest(code),attempts:0,expires:now()+120_000};
    return {url:s.origin+"/#uwa="+token,code,expires:s.pair.expires};
  }
  function pair(s,req,res,data) {
    const ticket=s.pair;
    if (!ticket || ticket.expires<=now()) throw failure(401,"二维码已使用或过期，请在电脑上刷新");
    const supplied = data.token;
    if (!exact(data,["token"]) || typeof supplied!=="string" ||
        !/^([A-Za-z0-9_-]{43}|\d{10})$/.test(supplied)) throw rejected();
    const actual=Buffer.from(digest(supplied));
    if (!timingSafeEqual(actual,Buffer.from(supplied.length===10 ? ticket.code : ticket.token))) {
      if (supplied.length===10 && ++ticket.attempts>=6) ticket.code=digest(secret());
      throw failure(401,"配对码不正确或尝试过多，请重新扫码");
    }
    s.pair=null;
    const old=getCookie(req);
    const devices=s.devices.filter(d=>d.key!==old && d.expires>now());
    if (devices.length>=12) throw failure(409,"已连接设备过多，请在电脑上先移除旧设备");
    const ua=req.headers["user-agent"] || "";
    const name=/iPhone/.test(ua) ? "iPhone" : /iPad|Macintosh.*Mobile/.test(ua) ? "iPad" :
      /Android/.test(ua) ? "Android" : "浏览器";
    const value=secret();
    const device={id:createId(),key:digest(value),name,scope:s.scope,workspace:s.name,origin:s.origin,
      write:s.write,created:now(),last:now(),expires:now()+lifetime};
    devices.push(device);
    persist(s,devices);
    for (const prior of s.devices) if (!devices.includes(prior)) disconnect(s,prior);
    s.devices=devices;
    setCookie(res,value);
    writeJson(res,200,{paired:true});
  }
  function assertLive(s,d) {
    if (live!==s || !s.devices.includes(d) || d.expires<=now()) throw expired();
  }
  function assertWrite(s,d) {
    assertLive(s,d);
    if (!s.write || !d.write) throw failure(403,"当前设备只有查看权限");
  }
  async function readAttachment(s,d,req,res,group,file,signal) {
    if (!id(group) || !opaque(file)) throw rejected();
    // Resolve against current transcript membership on every range or download.
    const result=await s.jobs.run(d,"file",{id:group,file});
    if (result?.allowed!==true) throw failure(404,"附件不可用");
    assertLive(s,d);
    let metadata,part;
    try {
      metadata=await files().metadata(s.workspace,file);
      part=await files().openStream(s.workspace,file,{range:req.headers.range,method:req.method});
    } catch { throw failure(404,"附件不可用"); }
    try {
      assertLive(s,d);
      signal.throwIfAborted();
      if (metadata.type==="application/octet-stream") {
        part.headers["Content-Disposition"]="attachment; filename*=UTF-8''"+
          encodeURIComponent(metadata.name).replace(/[!'()*]/g,c=>"%"+c.charCodeAt(0).toString(16));
      }
      res.writeHead(part.status,part.headers);
      if (part.body) await pipeline(part.body,res,{signal});
      else res.end();
    } finally { part.body?.destroy(); }
  }
  async function upload(s,d,req,res,signal) {
    assertWrite(s,d);
    const size=Number(req.headers["content-length"]);
    if (!Number.isSafeInteger(size) || size<=0 || size>maxFile) throw failure(413,"文件须大于 0 且不超过 64 MB");
    const group=req.headers["x-uwa-group"];
    let name;
    try { name=decodeURIComponent(req.headers["x-uwa-name"] || ""); } catch { throw rejected(); }
    if (!id(group) || !text(name,255) || !name || /[\\/:*?"<>|\x00-\x1f]/.test(name)) throw rejected();
    if (s.uploading.has(d.id)) throw failure(409,"请等待上一个文件上传完毕");
    const current=[...s.uploads.values()].filter(x=>x.owner===d.id);
    if (current.length>=8 || current.reduce((n,f)=>n+f.size,size)>maxBatch)
      throw failure(413,"待发送附件合计最多 128 MB，请先发送或移除已有附件");
    s.uploading.add(d.id);
    try {
      const result=await s.jobs.run(d,"canUpload",{id:group});
      assertWrite(s,d);
      if (!result?.allowed) throw failure(403,"此会话不可发送附件");
      let item;
      try {
        item=await files().importStream(s.workspace,{name,size,source:"mobile",stream:req,signal});
      } catch { throw failure(400,"上传失败，请检查文件名和文件大小"); }
      try {
        assertWrite(s,d);
        signal.throwIfAborted();
        s.uploads.set(item.id,{owner:d.id,group,size,receipt:{...item},expires:now()+30*60_000});
        writeJson(res,200,item);
      } catch (error) {
        await files().discard(s.workspace,item.id);
        throw error;
      }
    } finally { s.uploading.delete(d.id); }
  }
  const sameFile=(a,b)=>a?.source==="mobile" && b?.source==="mobile" &&
    ["id","name","size","type"].every(k=>a[k]===b[k]);
  async function publish(s,d,group,item) {
    assertWrite(s,d);
    const upload=s.uploads.get(item.id);
    if (!upload?.sending || upload.owner!==d.id || upload.group!==group || upload.expires<=now() ||
        !sameFile(item,upload.receipt)) throw rejected();
    const retained=await files().publish(s.workspace,item.id);
    assertWrite(s,d);
    if (!sameFile(item,retained)) throw rejected();
  }
  async function mutate(s,d,action,data) {
    assertWrite(s,d);
    const key=d.id+"."+data.requestId;
    const fingerprint=digest(JSON.stringify([action,data]));
    const prior=s.receipts.get(key);
    if (prior) {
      if (prior.fingerprint!==fingerprint) throw failure(409,"请求内容已变化，请重新核对");
      return prior.result;
    }
    if (s.receipts.size>=512) {
      const first=[...s.receipts].find(([,entry])=>entry.finished);
      if (!first) throw failure(429,"请求过多");
      s.receipts.delete(first[0]);
    }
    const entry={fingerprint};
    s.receipts.set(key,entry);
    entry.result=(async()=>{
      const selected=(data.attachments||[]).map(file=>{
        const stored=s.uploads.get(file);
        if (!stored || stored.owner!==d.id || stored.group!==data.id || stored.expires<=now() || stored.sending)
          throw failure(409,"附件已过期，请重新添加");
        return {file,stored};
      });
      for (const {stored} of selected) stored.sending=true;
      let retain=false;
      try {
        const message={...data,requestId:digest(key).slice(0,32)};
        if (action==="send") {
          message.attachments=[];
          for (const {file,stored} of selected) {
            assertWrite(s,d);
            const item=await files().metadata(s.workspace,file);
            if (!sameFile(item,stored.receipt)) throw failure(409,"附件信息已变更，请重新添加");
            message.attachments.push(item);
          }
        }
        assertWrite(s,d);
        const result=await s.jobs.run(d,action,message);
        retain=true;
        return action==="send" ? {queued:result?.queued===true} : {stopped:result?.stopped===true};
      } finally {
        for (const {file,stored} of selected) {
          stored.sending=false;
          if (retain || live!==s || !s.devices.includes(d)) {
            s.uploads.delete(file);
            if (!retain) void files().discard(s.workspace,file).catch(()=>{});
          }
        }
      }
    })().catch(error=>{
      // A known rejection (e.g. workspace temporarily switched) may be
      // retried. Preserve ambiguous timeouts to avoid a duplicate execution.
      if (error?.status===409 || error?.status===429 || error?.status===503) s.receipts.delete(key);
      throw error;
    }).finally(()=>{entry.finished=true;});
    return entry.result;
  }
  async function request(s,req,res) {
    for (const [name,value] of Object.entries(security)) res.setHeader(name,value);
    if (live!==s || !s.origin) throw unavailable();
    const host=new URL(s.origin).host;
    if (req.headers.host?.toLowerCase()!==host || req.headers["x-forwarded-proto"]!=="https" ||
        !req.url.startsWith("/") || req.url.startsWith("//") || req.url.length>1000)
      throw failure(403,"请使用电脑上显示的 HTTPS 地址");
    const resource=req.url.split("?")[0].slice(1) || "index.html";
    const read=req.method==="GET" || req.method==="HEAD";
    if (read && assets.has(resource)) {
      const file=path.join(assetRoot,resource);
      const body=await fs.promises.readFile(file);
      res.writeHead(200,{"Content-Type":mime[path.extname(resource)],"Content-Length":body.length});
      return res.end(req.method==="HEAD" ? undefined : body);
    }
    if (resource==="api/health" && read) return writeJson(res,200,{uwa:"mobile/1"});
    const match=/^api\/file\/([\w.:-]{1,170})\/([a-f0-9]{32})$/.exec(resource);
    if (read && !match) throw failure(404,"未找到此内容");
    if (!read && (req.method!=="POST" || req.headers.origin!==s.origin ||
        req.headers["x-uwa-mobile"]!=="1")) throw failure(403,"仅允许同源请求");
    if (req.headers["sec-fetch-site"] && !["same-origin","none"].includes(req.headers["sec-fetch-site"]))
      throw failure(403,"请从 Uwa 打开此内容");
    const action=resource.startsWith("api/") ? resource.slice(4) : "";
    if (action==="pair") {
      const data=await readJson(req);
      if (s!==live) throw expired();
      return pair(s,req,res,data);
    }
    const key=getCookie(req);
    const d=key && s.devices.find(device=>device.key===key);
    if (!d) throw expired();
    assertLive(s,d);
    const recent=(s.recent.get(d.id)||[]).filter(t=>t>now()-10_000);
    if (recent.length>=100 || s.clients.size>=36) throw failure(429,"请求较多，请稍后再试");
    recent.push(now()); s.recent.set(d.id,recent);
    d.last=now();
    const client={device:d,controller:new AbortController()};
    s.clients.add(client);
    const {signal}=client.controller;
    const closed=()=>client.controller.abort();
    res.on("close",closed);
    try {
      if (match) return await readAttachment(s,d,req,res,match[1],match[2],signal);
      if (action==="upload") return await upload(s,d,req,res,signal);
      const body=await readJson(req);
      assertLive(s,d);
      if (action==="logout") {
        revoke(d.id);
        setCookie(res,"");
        return writeJson(res,200,{ok:true});
      }
      if (action==="discard") {
        assertWrite(s,d);
        const stored=s.uploads.get(body.file);
        if (opaque(body.file) && stored?.owner===d.id && !stored.sending) {
          s.uploads.delete(body.file);
          await files().discard(s.workspace,body.file);
        }
        return writeJson(res,200,{ok:true});
      }
      validate(action,body);
      if (action==="home" || action==="chat") {
        const data=await s.jobs.run(d,action,body);
        assertLive(s,d);
        const snapshot={...data,device:d.id,workspace:s.name,write:s.write&&d.write,temporary:s.quick};
        const serialized=JSON.stringify(snapshot);
        if (Buffer.byteLength(serialized)>2*1024*1024) throw failure(413,"内容过多，请在电脑上查看");
        const etag='"'+digest(serialized)+'"';
        res.setHeader("ETag",etag);
        if (req.headers["if-none-match"]===etag) {
          res.writeHead(204); return res.end();
        }
        res.writeHead(200,{"Content-Type":"application/json; charset=utf-8"});
        return res.end(serialized);
      }
      const receipt=await mutate(s,d,action,body);
      assertLive(s,d);
      writeJson(res,200,receipt);
    } finally { res.off("close",closed); s.clients.delete(client); }
  }
  async function start({workspace,quick,allowTunnel,origin,port,write=false}) {
    if(policy==="off")throw Error("当前环境已禁用手机连接");
    if(typeof quick!=="boolean")throw Error("请明确选择手机连接方式");
    if(quick && policy!=="ask")throw Error("当前环境已禁用公网穿透");
    if(quick && allowTunnel!==true)throw Error("请先在电脑上确认本次公网穿透");
    if (live || installing) throw Error("已有手机连接正在启动或使用中");
    if (!workspace || workspace.target || !text(workspace.key,4096) || !workspace.key ||
        !text(workspace.name,260) || !workspace.name || !path.isAbsolute(workspace.root) ||
        !fs.statSync(workspace.root).isDirectory()) throw Error("请先打开本地工作区");
    if (typeof quick!=="boolean" || typeof write!=="boolean") throw rejected();
    const base=quick ? null : validOrigin(origin);
    if (!quick && (!Number.isInteger(port) || port<1024 || port>65535))
      throw Error("请输入 1024 到 65535 之间的端口");
    registry.prepare();
    const s={name:workspace.name.slice(0,100),key:workspace.key,workspace:{root:workspace.root},
      instance:createId(), scope:digest(workspace.key), quick, write, devices:[],
      controller:new AbortController(), clients:new Set(), uploads:new Map(),
      uploading:new Set(),receipts:new Map(),recent:new Map()};
    live=s; notice="";
    s.jobs=operations(s,(device,group,item)=>publish(s,device,group,item));
    s.server=http.createServer({requestTimeout:135_000,headersTimeout:10_000,
      maxHeaderSize:12_288,keepAliveTimeout:5000},(req,res)=>{
      request(s,req,res).catch(error=>{
        if (res.headersSent) return res.destroy();
        const status=Number.isSafeInteger(error?.status) ? error.status : 500;
        writeJson(res,status,{error:status===500 ? "请求未完成，请在电脑上检查连接" : error.message});
      });
    });
    s.server.maxConnections=64;
    try {
      await new Promise((resolve,reject)=>{
        // On a synchronous stop, Node may cancel a pending listen without an
        // error or listening event. Settle the outstanding IPC in that case.
        const cancelled=()=>reject(unavailable());
        s.server.once("close",cancelled);
        s.server.once("error",reject);
        s.server.listen({host:local.hostname,port:quick ? 0 : port,exclusive:true},()=>{
          s.server.off("close",cancelled);
          s.server.off("error",reject);
          resolve();
        });
      });
      if (s!==live) throw unavailable();
      s.port=s.server.address().port;
      s.server.on("error",()=>{if (live===s) stop("本机连接意外中断");});
      const address=quick ? await connector.quick({
        dir:registry.dir, port:s.port, signal:s.controller.signal,
        onExit:()=>{if (live===s) stop("临时连接已断开，请重新开启并扫码");},
      }) : base;
      if (live!==s) throw unavailable();
      s.origin=validOrigin(address,quick);
      if (!quick) s.devices=registry.read().filter(d=>d.scope===s.scope && d.origin===base);
      s.sweep=setInterval(()=>{
        cleanupUploads(s);
        for (const d of s.devices) if (d.expires<=now()) disconnect(s,d);
        s.devices=s.devices.filter(d=>d.expires>now());
      },30_000);
      s.sweep.unref();
      return status();
    } catch (error) {
      if (s===live) stop();
      if (error.code==="EADDRINUSE") throw Error("本机端口已占用，请更换端口并同步更新反向代理");
      throw error;
    }
  }
  async function desktop(method,data={}) {
    if (method==="status") return status();
    if (method==="start") return start(data);
    if (method==="stop") { shutdown(); return status(); }
    if (method==="install") {
      if(policy!=="ask")throw Error("当前环境已禁用公网穿透组件");
      if (live || installing) throw Error("请先关闭手机连接");
      registry.prepare();
      installing=new AbortController();
      try { await connector.install(registry.dir,installing.signal); }
      finally { installing=null; }
      return status();
    }
    if (method==="revoke") { revoke(data.id); return status(); }
    if (!live?.origin || data?.instance!==live.instance) {
      if (method==="poll") return null;
      if (method==="answer") return false;
      throw Error("请先开启手机连接");
    }
    if (method==="pair") return newPair(live);
    if (method==="cancelPair") { live.pair=null; return true; }
    if (method==="claim") return live.jobs.claim(data.id);
    if (method==="poll") return live.jobs.poll();
    if (method==="answer") return live.jobs.answer(data);
    throw Error("不支持的手机连接操作");
  }
  return {desktop,shutdown};
}

const singleton=createMobile();
module.exports={createMobile, ...singleton};
