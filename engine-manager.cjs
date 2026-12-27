// Owner desktop only. Changes are bound to the exact host, workspace,
// executable and version shown by an earlier, short-lived update check.
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const crypto=require("node:crypto");
const cp=require("node:child_process");
const installer=require("./open-code-install.cjs");
const packages=Object.freeze({codex:"@openai/codex",claude:"@anthropic-ai/claude-code",
  gemini:"@google/gemini-cli",opencode:"opencode-ai"});
const win=process.platform==="win32", registry="https://registry.npmjs.org/";
const stable=/^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
const valid=v=>typeof v==="string" && stable.test(v);
function newer(next,old) {
  if(!valid(next) || (old!==null && !valid(old)))return false;
  if(old===null)return true;
  const b=old.split(".").map(Number);
  for(const [i,n] of next.split(".").map(Number).entries())if(n!==b[i])return n>b[i];
  return false;
}
const {findExecutable:locate}=require("./local.cjs");
function capture(file,args,timeout=15000,cleanNpm=false) {
  const env={...process.env,NO_COLOR:"1",OPENCODE_DISABLE_AUTOUPDATE:"1",DISABLE_AUTOUPDATER:"1",
    OPENCODE_DISABLE_MODELS_FETCH:"1",NPM_CONFIG_UPDATE_NOTIFIER:"false"};
  for(const key of Object.keys(env))if(/^(?:UWA_|ELECTRON_RUN_AS_NODE)/i.test(key) ||
    (cleanNpm && /^NPM_CONFIG_/i.test(key)))delete env[key];
  if(win && /\.(?:cmd|bat|ps1)$/i.test(file)){
    const cmd="& "+[file,...args].map(a=>"'"+a.replaceAll("'","''")+"'").join(" ")+"; exit $LASTEXITCODE";
    file=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
    args=["-NoLogo","-NoProfile","-NonInteractive","-EncodedCommand",
      Buffer.from("[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); "+cmd,"utf16le").toString("base64")];
  }
  return new Promise((resolve,reject)=>{
    const child=cp.execFile(file,args,{env,timeout,cwd:os.homedir(),windowsHide:true,maxBuffer:512*1024},(err,out)=>{
      if(err)reject(Error(err.killed?"操作超时，请重新检测版本后再决定是否重试":"命令执行失败，请检查网络、执行权限与安装来源"));
      else resolve(out.trim());
    });
    child.stdin?.end();
  });
}
const samePath=(a,b)=>!!a && !!b && path.relative(a,b)==="";
function real(file){try{return fs.realpathSync(file);}catch{return null;}}
async function sourceFor(agent,file,version){
  const actual=real(file);
  if(!actual)return "manual";
  if(/[/\\](?:Cellar|Caskroom)[/\\]/.test(actual))return "brew";
  const home=os.homedir(), claude=path.join(home,".local","share","claude","versions");
  if(agent==="claude" && version && samePath(file,path.join(home,".local","bin",win?"claude.exe":"claude")) &&
      samePath(actual,path.join(claude,version+(win?".exe":""))))return "claude";
  if(agent==="opencode" && samePath(actual,path.join(home,".opencode","bin",win?"opencode.exe":"opencode")))return "opencode";
  const npm=await locate("npm");
  if(!npm)return "manual";
  try{
    const base=await capture(npm,["root","-g"]);
    if(!path.isAbsolute(base) || !samePath(real(path.dirname(file)),real(path.resolve(base,win?"..":"../../bin"))))return "manual";
    if(path.basename(base)!=="node_modules" || !win && path.basename(path.dirname(base))!=="lib")return "manual";
    const dir=path.join(base,packages[agent]), manifest=path.join(dir,"package.json");
    const stat=await fs.promises.lstat(manifest);
    if(!stat.isFile() || stat.size>256*1024 || !samePath(real(dir),path.join(real(base),packages[agent])))return "manual";
    const pkg=JSON.parse(await fs.promises.readFile(manifest,"utf8"));
    if(pkg.name!==packages[agent] || !version || pkg.version!==version)return "manual";
    const url=registry+pkg.name+"/-/"+pkg.name.split("/").at(-1)+"-"+version+".tgz";
    if(["_resolved","resolved"].some(k=>Object.hasOwn(pkg,k)&&pkg[k]!==url))return "manual";
    const bin=typeof pkg.bin==="string"?pkg.bin:pkg.bin?.[agent];
    if(typeof bin!=="string" || !bin || path.isAbsolute(bin))return "manual";
    const entry=path.resolve(dir,bin);
    if(path.relative(dir,entry).startsWith("..") || !real(entry) ||
       path.relative(real(dir),real(entry)).startsWith(".."))return "manual";
    if(!win)return samePath(actual,real(entry))?"npm":"manual";
    if(!/\.(cmd|ps1)$/i.test(file)||(await fs.promises.stat(file)).size>32768)return "manual";
    const shim=(await fs.promises.readFile(file,"utf8")).replaceAll("\\","/");
    if(shim.includes(path.relative(path.dirname(file),entry).replaceAll("\\","/")))return "npm";
  }catch{}
  return "manual";
}
async function inspect(agent){
  const managed=agent==="opencode" && require("./local.cjs").managedOpenCode();
  const file=managed||await locate(agent);
  if(!file)return {agent,version:null,path:null,source:"missing"};
  let version=null;
  try{
    const out=managed?await installer.installed():await capture(file,["--version"]);
    const v=out?.match(/(?:^|\s)v?(\d+\.\d+\.\d+)(?=\s|$)/)?.[1];
    if(valid(v))version=v;
  }catch{}
  const source=managed?"uwa":await sourceFor(agent,file,version);
  return {agent,path:file,version,source};
}
async function latest(agent){
  const name=packages[agent];
  try{
    const res=await fetch(registry+name+"/latest",{signal:AbortSignal.timeout(15000),redirect:"error"});
    if(!res.ok)throw Error();
    const data=await res.json();
    if(data.name===name && valid(data.version))return data.version;
  }catch{}
  throw Error("无法从 npm 官方源读取版本，请检查网络后重试");
}
const installable=r=>r.agent==="opencode" && ["missing","uwa"].includes(r.source);
function allowed(r){
  return (r.source==="missing" || valid(r.version)) && newer(r.latest,r.version) &&
    (installable(r) || r.source==="npm" || (r.source===r.agent && ["claude","opencode"].includes(r.agent)));
}
async function local({action,agent,expected},progress){
  const row=await inspect(agent);
  if(action==="inspect")return row;
  if(action==="check"){
    if(installable(row)){
      const size=await installer.estimate();
      return {...row,latest:size.version,destination:installer.executable(),downloadBytes:size.downloadBytes,installedBytes:size.installedBytes};
    }
    if(row.path)row.latest=await latest(agent);
    return row;
  }
  if(["path","version","source"].some(k=>row[k]!==expected[k])||!allowed({...row,latest:expected.latest}))
    throw Error("引擎版本或安装路径已变化，请重新检查");
  const version=expected.latest;
  if(installable(row)){
    await installer.install({version,onProgress:progress});
  }else{
    progress({stage:"install",version});
    if(row.source==="npm"){
      const prefix=path.resolve(path.dirname(row.path),win?".":"..");
      const tmp=await fs.promises.mkdtemp(path.join(os.tmpdir(),"uwa-npm-"));
      try{
        const config=path.join(tmp,"user.npmrc"),globalConfig=path.join(tmp,"global.npmrc");
        await Promise.all([config,globalConfig].map(f=>fs.promises.writeFile(f,"",{mode:0o600,flag:"wx"})));
        await capture(await locate("npm"),["install","-g","--prefix",prefix,"--userconfig",config,
          "--globalconfig",globalConfig,packages[agent]+"@"+version,"--registry="+registry,
          "--no-fund","--no-audit","--no-update-notifier"],300000,true);
      }finally{await fs.promises.rm(tmp,{recursive:true,force:true});}
    }
    else if(row.source==="claude")await capture(row.path,["install",version],300000);
    else if(row.source==="opencode")await capture(row.path,["upgrade",version,"--method","curl"],300000);
    else throw Error("请使用原安装方式更新");
  }
  progress({stage:"recheck",version});
  return inspect(agent);
}
// Send only bundled code over the same verified SSH connection as the
// workspace check. Request fields stay in JSON, outside both shell commands.
const bootstrap=[
  "import json,sys",
  "try:",
  " d=json.loads(sys.stdin.buffer.read())",
  " def load(k):",
  "  scope=dict(__name__=k)",
  "  exec(compile(d[k],k,'exec'),scope)",
  "  return scope",
  " load('worker.py')['workspace'](d['workspace'])",
  " def progress(event):print('UWA_PROGRESS '+json.dumps(event),file=sys.stderr,flush=True)",
  " result=load('engine-worker.py')['engine_request'](d['request'],load('open-code-install.py'),progress)",
  " print(json.dumps(result))",
  "except Exception as e:",
  " print('UWA_ERROR '+json.dumps(str(e)),file=sys.stderr)",
  " sys.exit(1)"
].join("\n");
const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";
function remote(q,command,request,progress){
  const [bin,args]=command(q);
  args[args.length-1]="sh -lc "+quote("python3 -c "+quote(bootstrap));
  const data={workspace:{root:q.root,binding:q.binding},request};
  for(const name of ["worker.py","engine-worker.py","open-code-install.py"])
    data[name]=fs.readFileSync(path.join(__dirname,name),"utf8");
  return new Promise((resolve,reject)=>{
    let pending="",failure="";
    const proc=cp.execFile(bin,args,{windowsHide:true,timeout:request.action==="apply"?480000:90000,
        maxBuffer:4*1024*1024},(err,out)=>{
      if(err)return reject(Error(failure || "SSH 操作未确认，请核对服务器连接并重新检测版本"));
      try{resolve(JSON.parse(out));}catch{reject(Error("无法读取 SSH 引擎信息，请检查远程 shell 输出"));}
    });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data",chunk=>{
      const lines=(pending+chunk).split("\n");
      pending=lines.pop().slice(-8192);
      for(const line of lines)try{
        if(line.startsWith("UWA_PROGRESS "))progress(JSON.parse(line.slice(13)));
        if(line.startsWith("UWA_ERROR "))failure=String(JSON.parse(line.slice(10))).slice(0,300);
      }catch{}
    });
    proc.stdin.on("error",()=>{});
    proc.stdin.end(JSON.stringify(data));
  });
}
const offers=new Map(), jobs=new Map();
const ttl=10*60*1000;
function clean(records){
  for(const [id,entry] of records)if(entry.expires<Date.now())records.delete(id);
}
async function request(q,command){
  if(process.env.UWA_EXPECTED_NODE || process.env.UWA_EXPECTED_RUNTIME || process.env.UWA_BOT_TOKEN)
    throw Error("引擎管理仅供桌面端使用");
  const agent=q.agent, action=q.op.slice(7);
  if(!Object.hasOwn(packages,agent)||!["inspect","check","apply","progress"].includes(action))throw Error("未知引擎或操作");
  const host=JSON.stringify([q.target||null,String(q.port||""),q.binding?.nodeId]);
  const scope=JSON.stringify([host,q.root,q.binding,agent]);
  const execute=(body,progress=()=>{})=>q.target?remote(q,command,body,progress):local(body,progress);
  clean(offers);clean(jobs);
  if(action==="progress"){
    const job=jobs.get(q.job);
    if(job?.scope!==scope)throw Error("安装记录已过期，请重新检测");
    return job.status;
  }
  if(action==="apply"){
    const offer=offers.get(q.ticket);
    if(offer?.scope!==scope || q.confirm!==true)throw Error("请重新检查并确认版本和安装位置");
    if([...jobs.values()].some(j=>j.host===host&&!j.status.done))throw Error("此主机正在安装或更新引擎，请稍候");
    offers.delete(q.ticket);
    const job=crypto.randomUUID(), record={host,scope,expires:Infinity,status:{stage:"resolve"}};
    jobs.set(job,record);
    const {expected}=offer;
    const progress=({stage,received,total})=>{record.status={stage,received,total};};
    Promise.resolve().then(()=>execute({action,agent,expected},progress)).then(result=>{
      if(result?.agent!==agent || result.version!==expected.latest || !result.path || result.path!==offer.destination ||
          result.source!==(expected.source==="missing"?"uwa":expected.source))throw Error("无法确认目标版本，请重新检测引擎");
      record.status={done:true,result};
    }).catch(err=>{record.status={done:true,error:err.message||"安装失败，请重新检测"};})
      .finally(()=>{record.expires=Date.now()+ttl;});
    return {job};
  }
  const result=await execute({action,agent});
  if(result?.agent!==agent || !["missing","manual","npm","uwa","opencode","claude","brew"].includes(result.source))
    throw Error("无法识别引擎信息");
  if(action==="check" && allowed(result)){
    const {path,version,source,latest}=result;
    const ticket=crypto.randomUUID();
    if(offers.size>=128)offers.delete(offers.keys().next().value);
    offers.set(ticket,{scope,expected:{path,version,source,latest},destination:result.destination||path,expires:Date.now()+ttl});
    return {...result,ticket};
  }
  return result;
}
module.exports={request};
