const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const http = require("node:http");
const net = require("node:net");
const { randomUUID, randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");
const localhost = "127.0.0.1";

function deviceViewport(id,rotated=false) {
  if (!id) return null;
  const sizes=new Map([["phone",[390,844]],["tablet",[768,1024]],["laptop",[1366,768]]]);
  if (!sizes.has(id)) throw Error("预览设备尺寸无效");
  const [width,height]=sizes.get(id);
  return rotated===true?{width:height,height:width}:{width,height};
}

function port(value, automatic=false) {
  if (automatic && (value==null || value==="" || value===0)) return 0;
  if ((typeof value!=="string" && typeof value!=="number") ||
      !/^[1-9]\d{0,4}$/.test(String(value)) || Number(value)>65535)
    throw Error("端口应为 1 到 65535 之间的整数");
  return Number(value);
}
function projectKey(p) {
  return JSON.stringify([p.target||null,p.target&&p.port?String(p.port):null,p.root,p.binding?.nodeId||null]);
}
function projects() {
  const accepted=new Map();
  return {
    remember(q,info) {
      if (q?.op!=="info" || !info?.root || typeof info.root!=="string") return;
      const p={root:info.root};
      if (q.target) {
        if (typeof q.target!=="string" || !/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(q.target) || q.target.startsWith("-")) return;
        p.target=q.target;
        if (q.port) p.port=port(q.port);
        if (info.binding?.nodeId) p.binding={nodeId:info.binding.nodeId};
      } else {
        if (!path.isAbsolute(p.root) || typeof q.root!=="string" || !path.isAbsolute(q.root)) return;
        p.real=fs.realpathSync.native(p.root);
        if (fs.realpathSync.native(q.root)!==p.real) return;
      }
      accepted.set(projectKey(p),p);
    },
    resolve(q) {
      const p=q&&accepted.get(projectKey(q));
      if (!p) throw Error("项目尚未连接，请重新打开工作区");
      return p;
    },
    clear(){accepted.clear();},
  };
}
function address(raw) {
  if (typeof raw!=="string" || !raw.trim() || raw.length>8192 || /[\x00-\x1f\x7f\\]/.test(raw))
    throw Error("请输入有效的网址");
  const input=raw.trim();
  const local=/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?=[:/?#]|$)/i.test(input);
  if (/^https?:\/{3,}/i.test(input)) throw Error("请输入有效的网址");
  const value=/^https?:\/\//i.test(input)?input:(local?"http://":"https://")+input;
  if (!local && !/^https?:\/\//i.test(input) && (/^[\w+.-]+:(?!\d+(?:[/?#]|$))/.test(input) || input.startsWith("/")))
    throw Error("仅支持 HTTP 和 HTTPS 网址");
  let url;
  try { url=new URL(value); }
  catch { throw Error("请输入有效的网址"); }
  if (!["http:","https:"].includes(url.protocol) || !url.host || url.username || url.password)
    throw Error("仅支持不带账号密码的 HTTP 和 HTTPS 网址");
  return url.href;
}
const {rangeFor}=require("./attachments.cjs");
const {pipeline}=require("node:stream/promises");
const {EventEmitter}=require("node:events");
const contentTypes={
  html:"text/html; charset=utf-8",htm:"text/html; charset=utf-8",css:"text/css; charset=utf-8",
  js:"text/javascript; charset=utf-8",mjs:"text/javascript; charset=utf-8",json:"application/json",
  webmanifest:"application/manifest+json",wasm:"application/wasm",xml:"application/xml",
  png:"image/png",apng:"image/apng",jpg:"image/jpeg",jpeg:"image/jpeg",ico:"image/x-icon",
  avif:"image/avif",svg:"image/svg+xml",webp:"image/webp",gif:"image/gif",bmp:"image/bmp",
  mp4:"video/mp4",webm:"video/webm",ogv:"video/ogg",mp3:"audio/mpeg",wav:"audio/wav",
  m4a:"audio/mp4",ogg:"audio/ogg",flac:"audio/flac",vtt:"text/vtt",woff:"font/woff",
  woff2:"font/woff2",eot:"application/vnd.ms-fontobject",otf:"font/otf",ttf:"font/ttf",
};
function webType(name) {
  const ext=path.extname(name).slice(1).toLowerCase();
  return Object.hasOwn(contentTypes,ext) && contentTypes[ext];
}
const denied=()=>Error("请选择项目内的普通网页文件或含 index.html 的目录");
function segments(value) {
  if (typeof value!=="string" || value.length>2048 || value.startsWith("/") ||
      /[\\:?"*<>|\x00-\x1f\x7f]/.test(value)) throw denied();
  const parts=value.replace(/\/$/,"").split("/").filter(Boolean);
  if (parts.length>48) throw denied();
  for (const part of parts) {
    if (part.length>255 || /^[.\s]|[. ]$/.test(part) ||
        /^(?:node_modules|vendor|private|__pycache__|__tests__|target|coverage|keys?|credentials?|secrets?|certs?|[a-z]*config|package(?:-lock)?|composer|id_rsa|id_ed25519|npm-shrinkwrap|yarn\.lock|con|prn|nul|aux|lpt[1-9]|com[1-9])(?:[._-]|$)/i.test(part) ||
        /(?:^|[._-])(?:token|secret|password|passwd|credential|auth|access-key|api-key|private|secrets|credentials|env)(?:[._-]|$)/i.test(part)) throw denied();
  }
  return parts;
}
async function regular(root,parts) {
  // Inspect every component. No link in the selected document root or in
  // a subsequent asset path may redirect a preview to another tree.
  let file=root,stat=await fsp.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw denied();
  for (const part of parts) {
    if (!stat.isDirectory()) throw denied();
    file=path.join(file,part);
    stat=await fsp.lstat(file);
    if (stat.isSymbolicLink()) throw denied();
  }
  if ((!stat.isDirectory() && (!stat.isFile() || stat.nlink!==1)) ||
      await fsp.realpath(file)!==file) throw denied();
  return {file,stat};
}
async function documentRoot(project,input="") {
  if (project.target || !project.real) throw denied();
  try {
    if (await fsp.realpath(project.root)!==project.real) throw denied();
    const parts=segments(input.trim().replace(/\\/g,"/").replace(/^\.\/|^\.$/,""));
    let {file,stat}=await regular(project.real,parts);
    if (stat.isDirectory()) {
      parts.push("index.html");
      ({file,stat}=await regular(project.real,parts));
    }
    if (!stat.isFile() || !/\.html?$/i.test(file)) throw denied();
    return {folder:path.dirname(file),start:"/"+encodeURIComponent(path.basename(file)),path:parts.join("/")};
  } catch { throw denied(); }
}
function sourceWatcher(onChange) {
  const watchers=new Map();
  let pending;
  function refresh() {
    clearTimeout(pending);
    pending=setTimeout(onChange,140);
    pending.unref?.();
  }
  return {
    watch(file) {
      const dir=path.dirname(file);
      let item=watchers.get(dir);
      if (!item) {
        if (watchers.size>=96) return;
        const names=new Set();
        try {
          const observer=fs.watch(dir,{persistent:false},(_event,name)=>{
            if (!name || names.has(String(name))) refresh();
          });
          observer.on("error",()=>{observer.close();watchers.delete(dir);});
          item={observer,names};
          watchers.set(dir,item);
        } catch {return;}
      }
      if (item.names.size<1024) item.names.add(path.basename(file));
    },
    close(){clearTimeout(pending);for (const entry of watchers.values()) entry.observer.close();watchers.clear();},
  };
}
function serveStatic(doc,onChange) {
  const watcher=sourceWatcher(onChange);
  const grant=randomBytes(24).toString("hex");
  const gate="preview-"+randomBytes(16).toString("hex")+".localhost";
  let stopped=false;
  const server=http.createServer({headersTimeout:12000,requestTimeout:20000},async(req,res)=>{
    let handle;
    function end(status,line="") {
      res.writeHead(status,{"Content-Type":"text/plain; charset=utf-8"});
      res.end(line);
    }
    try {
      res.setHeader("Cache-Control","no-store");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Referrer-Policy","no-referrer");
      res.setHeader("Cross-Origin-Resource-Policy","same-origin");
      res.setHeader("X-Frame-Options","SAMEORIGIN");
      if (!["HEAD","GET"].includes(req.method)) {res.setHeader("Allow","GET, HEAD");return end(405);}
      const active=server.address();
      if (stopped || !active || !req.url.startsWith("/") || req.url.startsWith("//"))
        return end(403,"仅允许从本机打开");
      const pathname=req.url.split("?")[0];
      const internal=req.headers.host===localhost+":"+active.port && req.headers["x-uwa-preview"]===grant;
      const external=req.headers.host===gate+":"+active.port;
      if ((!internal && !external) ||
          req.headers["sec-fetch-site"]==="cross-site" ||
          req.headers.origin && req.headers.origin!=="http://"+req.headers.host)
        return end(403,"请从 Uwa 的 Live View 打开此预览");
      const raw=decodeURIComponent(pathname.slice(1));
      const parts=segments(raw);
      if (!raw || raw.endsWith("/")) parts.push("index.html");
      const type=webType(parts.at(-1));
      if (!type) return end(404,"找不到该网页资源");
      const {file,stat}=await regular(doc.folder,parts);
      if (!stat.isFile()) throw denied();
      handle=await fsp.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
      const current=await handle.stat();
      if (!current.isFile() || current.nlink!==1 || stat.dev!==current.dev || stat.ino!==current.ino ||
          stopped || await fsp.realpath(file)!==file) throw denied();
      const size=current.size,range=rangeFor(req.headers.range,size);
      res.setHeader("Accept-Ranges","bytes");
      if (!range) {
        res.setHeader("Content-Range","bytes */"+size);
        return end(416);
      }
      const {start,end:last,status}=range;
      res.setHeader("Content-Type",type);
      res.setHeader("Content-Length",String(last-start+1));
      if (status===206) res.setHeader("Content-Range","bytes "+start+"-"+last+"/"+size);
      watcher.watch(file);
      res.writeHead(status);
      if (req.method==="HEAD" || !size) return res.end();
      await pipeline(handle.createReadStream({start,end:last,autoClose:false}),res);
    } catch {
      if (!res.headersSent && !res.destroyed) end(404,"找不到该网页资源");
      else if (!res.writableEnded) res.destroy();
    } finally {await handle?.close().catch(()=>{});}
  });
  server.maxConnections=48;
  return {server,gate,grant,start:doc.start,close(){stopped=true;watcher.close();server.closeAllConnections();}};
}

function sshArgs(project,remote) {
  if (!project.target || !/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(project.target) || project.target.startsWith("-"))
    throw Error("请选择已连接的 SSH 工作区");
  return [
    ...(process.env.UWA_SSH_CONFIG?["-F",process.env.UWA_SSH_CONFIG]:[]),
    "-T","-oBatchMode=yes","-oStrictHostKeyChecking=yes","-oClearAllForwardings=yes",
    "-oControlMaster=no","-oControlPath=none","-oExitOnForwardFailure=yes",
    "-oForwardAgent=no","-oForwardX11=no","-oPermitLocalCommand=no",
    "-oConnectTimeout=10","-oServerAliveInterval=20","-oServerAliveCountMax=3",
    ...(project.port?["-p",String(port(project.port))]:[]),
    "-W",localhost+":"+port(remote),"--",project.target,
  ];
}
function sshRelay(project,remote,spawnSSH,change) {
  // A direct stdio channel keeps both endpoints loopback-only. ssh -W with
  // ClearAllForwardings ignores any unrelated forwards in the user's config.
  // Connections are lazy: no scanning or probing of the remote host.
  const args=sshArgs(project,remote);
  const clients=new Map();
  const active=new Set();
  let stopped=false;
  const status=error=>{if(!stopped)change(active.size,clients.size-active.size,error||"");};
  const server=net.createServer(socket=>{
    if (stopped || clients.size>=16) return socket.destroy();
    let child;
    try {child=spawnSSH("ssh",args,{windowsHide:true,stdio:["pipe","pipe","ignore"]});}
    catch {socket.destroy();status("无法启动本机 SSH 客户端");return;}
    clients.set(socket,child);
    status();
    let finished=false;
    function end(error="") {
      if (finished) return;
      finished=true;
      clients.delete(socket);
      active.delete(socket);
      socket.unpipe();
      child.stdout.unpipe();
      if (!socket.destroyed) error?socket.destroy():socket.end();
      if (!child.killed && child.exitCode==null) child.kill();
      status(error);
    }
    socket.on("error",()=>end());
    socket.on("close",()=>end());
    child.on("error",()=>end("无法启动本机 SSH 客户端"));
    child.stdin.on("error",()=>{});
    child.stdout.once("data",()=>{
      if (!finished) {active.add(socket);status();}
    });
    child.stdout.on("error",()=>end("SSH 通道已关闭"));
    child.on("close",code=>end(code?"无法建立 SSH 通道，请检查远端服务和 SSH 连接":""));
    socket.pipe(child.stdin);
    child.stdout.pipe(socket,{end:false});
  });
  server.maxConnections=16;
  return {server,close(){stopped=true;for(const [socket,child] of clients){socket.destroy();child.kill();}clients.clear();active.clear();}};
}

function listen(server,local) {
  return new Promise((resolve,reject)=>{
    const fail=error=>reject(Error(error.code==="EADDRINUSE"?"本机端口已被占用，请更换或留空自动分配":"无法在本机监听该端口"));
    server.once("error",fail);
    server.listen({port:local,host:localhost,exclusive:true},()=>{
      server.off("error",fail);
      resolve(server.address().port);
    });
  });
}
function createServices({spawnSSH=spawn}={}) {
  const events=new EventEmitter(),running=new Map();
  let generation=0;
  const publicItem=entry=>({...entry.info});
  const snapshot=()=>[...running.values()].map(publicItem);
  const changed=()=>events.emit("change",snapshot());
  function stop(id) {
    const entry=running.get(id);
    if (!entry) return false;
    running.delete(id);
    entry.server.close();
    entry.close();
    changed();
    return true;
  }
  async function start(project,request) {
    if (running.size>=12) throw Error("请先关闭部分预览服务");
    const epoch=generation;
    const id=randomUUID();
    const local=port(request.local,true);
    const info={id,project:projectKey(project),state:"listening",connections:0};
    let service;
    if (request.mode==="live") {
      const doc=await documentRoot(project,request.path||"");
      Object.assign(info,{mode:"live",path:doc.path});
      service=serveStatic(doc,()=>{if(running.has(id))events.emit("reload",publicItem({info}));});
    } else if (request.mode==="ssh") {
      const remote=port(request.remote);
      Object.assign(info,{mode:"ssh",remote,target:project.target});
      service=sshRelay(project,remote,spawnSSH,(count,connecting,error)=>{
        if (!running.has(id)) return;
        Object.assign(info,{connections:count,connecting,state:error?"error":count?"connected":connecting?"connecting":"listening",error});
        changed();
      });
    } else throw Error("请选择预览类型");
    try {
      info.local=await listen(service.server,local);
      if (generation!==epoch || running.size>=12) throw Error("操作已取消，请重新打开预览");
      info.url="http://"+localhost+":"+info.local+"/";
      service.server.on("error",()=>stop(id));
      running.set(id,{...service,info});
      changed();
      return publicItem({info});
    } catch(error) {
      service.server.close();
      service.close();
      throw error;
    }
  }
  return {
    events,start,stop,snapshot,
    visit(id,external=false) {
      const entry=running.get(id);
      if (!entry) throw Error("服务已停止，请重新启动");
      const url=new URL(entry.start||"/",entry.info.url);
      if (external && entry.gate) url.hostname=entry.gate;
      return url.href;
    },
    grant(id,url) {
      const entry=running.get(id);
      return entry?.grant && new URL(url).origin===new URL(entry.info.url).origin?entry.grant:null;
    },
    stopAll(){generation++;for (const id of [...running.keys()]) stop(id);},
  };
}

module.exports={projects,projectKey,address,port,documentRoot,sshArgs,createServices,deviceViewport};
