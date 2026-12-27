// Install the official native OpenCode executable without npm, a shell or
// package lifecycle scripts. Registry locations are never supplied by IPC.
const os=require("node:os");
const path=require("node:path");
const fs=require("node:fs");
const fsp=require("node:fs/promises");
const {createHash}=require("node:crypto");
const {execFile}=require("node:child_process");
const {pipeline}=require("node:stream/promises");
const {Transform,Readable}=require("node:stream");
const {createGunzip}=require("node:zlib");
const {promisify}=require("node:util");
const registry="https://registry.npmjs.org/";
const binDir=()=>path.join(os.homedir(),".uwa","bin");
const nativeName=process.platform==="win32"?"opencode.exe":"opencode";
const executable=()=>path.join(binDir(),nativeName);
const semver=/^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;
const MAX_META=256*1024, MAX_ARCHIVE=192*1024*1024, MAX_BINARY=480*1024*1024;
const bad=()=>Error("OpenCode 官方安装包校验失败，已停止安装");
const unmanaged=()=>Error("Uwa 安装目录中存在未受管理的 OpenCode 文件，请先检查该目录");
const marker=()=>path.join(binDir(),".opencode.json");
const execute=promisify(execFile);
function platformPackage() {
  const {platform,arch}=process;
  if (!["darwin","win32","linux"].includes(platform) || !["x64","arm64"].includes(arch))
    throw Error("此系统或处理器暂不支持自动安装 OpenCode");
  const musl=platform==="linux" && !process.report.getReport().header.glibcVersionRuntime;
  // The baseline x64 build works on older processors without AVX2 as well.
  return "opencode-"+(platform==="win32"?"windows":platform)+"-"+arch+
    (arch==="x64"?"-baseline":"")+(musl?"-musl":"");
}
function versionOf(value) {
  if (typeof value!=="string" || !semver.test(value)) throw bad();
  return value;
}
async function request(url,signal,timeout) {
  const deadline=AbortSignal.timeout(timeout);
  const response=await fetch(url,{signal:signal?AbortSignal.any([signal,deadline]):deadline,
    redirect:"error",credentials:"omit",cache:"no-store",headers:{"Accept-Encoding":"identity"}})
    .catch(()=>{signal?.throwIfAborted();throw Error("无法连接 npm 官方源，请检查网络后重试");});
  if (!response.ok || response.status!==200 || !response.body || response.redirected ||
      response.url && response.url!==url) {
    await response.body?.cancel().catch(()=>{});
    throw Error("无法从 npm 官方源获取 OpenCode，请检查网络后重试");
  }
  return response;
}
async function metadata(name,version,signal) {
  const response=await request(registry+name+"/"+version,signal,20000);
  let length=0;
  const chunks=[];
  for await (const chunk of response.body) {
    length+=chunk.length;
    if (length>MAX_META) throw bad();
    chunks.push(chunk);
  }
  let data;
  try {data=JSON.parse(Buffer.concat(chunks).toString("utf8"));} catch {throw bad();}
  if (data?.name!==name || (version!=="latest" && data.version!==version)) throw bad();
  versionOf(data.version);
  return data;
}
async function latest() {
  const name=platformPackage(),info=await metadata("opencode-ai","latest");
  if (info.optionalDependencies?.[name]!==info.version) throw bad();
  return info.version;
}
async function resolve(version,signal) {
  const name=platformPackage();
  const info=await metadata("opencode-ai",version==null?"latest":versionOf(version),signal);
  version=info.version;
  if (info.optionalDependencies?.[name]!==version) throw bad();
  const release=await metadata(name,version,signal);
  const url=registry+name+"/-/"+name+"-"+version+".tgz";
  const {integrity,tarball,unpackedSize,fileCount}=release.dist||{};
  if (tarball!==url || typeof integrity!=="string" || !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(integrity) || fileCount!==2 ||
      !Number.isSafeInteger(unpackedSize) || unpackedSize<1 || unpackedSize>MAX_BINARY+MAX_META ||
      !matchesPlatform(release)) throw bad();
  return {name,version,url,integrity,unpackedSize};
}
async function estimate(version) {
  const info=await resolve(version);
  let downloadBytes=null;
  try {
    const response=await fetch(info.url,{method:"HEAD",redirect:"error",credentials:"omit",
      signal:AbortSignal.timeout(10000),headers:{"Accept-Encoding":"identity",Range:"bytes=0-0"}});
    const size=Number(response.status===206?
      /^bytes 0-0\/(\d+)$/.exec(response.headers.get("content-range"))?.[1]:response.headers.get("content-length"));
    if ([200,206].includes(response.status) && !response.redirected && Number.isSafeInteger(size) && size>0 && size<=MAX_ARCHIVE)
      downloadBytes=size;
  } catch {}
  return {version:info.version,package:info.name,downloadBytes,installedBytes:info.unpackedSize};
}
function matchesPlatform(data) {
  return Array.isArray(data.os) && data.os.length===1 && data.os[0]===process.platform &&
    Array.isArray(data.cpu) && data.cpu.length===1 && data.cpu[0]===process.arch;
}
async function download(info,archive,signal,progress) {
  const response=await request(info.url,signal,300000);
  const length=response.headers.get("content-length");
  const total=length===null?0:Number(length);
  if (!Number.isSafeInteger(total) || total<0 || total>MAX_ARCHIVE || (length!==null && !total)) {
    await response.body.cancel().catch(()=>{});
    throw bad();
  }
  const hash=createHash("sha512");
  let received=0,last=0;
  progress("download",0,total);
  const meter=new Transform({
    transform(chunk,_encoding,cb) {
      received+=chunk.length;
      if (received>MAX_ARCHIVE || total && received>total) return cb(bad());
      hash.update(chunk);
      const now=Date.now();
      if (now-last>=100) {progress("download",received,total);last=now;}
      cb(null,chunk);
    },
  });
  await pipeline(Readable.fromWeb(response.body),meter,fs.createWriteStream(archive,{flags:"wx",mode:0o600}),{signal});
  progress("verify",received,total||received);
  if (!received || (total && total!==received) || "sha512-"+hash.digest("base64")!==info.integrity) throw bad();
  return received;
}
function octal(field) {
  const value=field.toString("latin1").replace(/[\x00 ]+$/,"");
  if (!/^[0-7]+$/.test(value)) throw bad();
  return parseInt(value,8);
}
function parseHeader(block) {
  const checksum=octal(block.subarray(148,156));
  const sum=block.reduce((sum,value,i)=>sum+(i>=148 && i<156?32:value),0);
  if (sum!==checksum || block.toString("latin1",257,263)!=="ustar\0" ||
      ![0,48].includes(block[156]) || block.subarray(157,257).some(Boolean) ||
      block.subarray(345,500).some(Boolean)) throw bad();
  const name=block.toString("latin1",0,100).replace(/\x00+$/,"");
  const size=octal(block.subarray(124,136));
  const binary=name==="package/bin/"+nativeName;
  if ((!binary && name!=="package/package.json") || !size || size>(binary?MAX_BINARY:MAX_META)) throw bad();
  return {binary,size};
}
// The official platform tarball contains exactly two plain files. Parse
// bounded ustar records and stream the one native file to our own fixed
// destination. No archive-provided name is used as a filesystem path.
async function extract(info,archive,dest,signal) {
  const digest=createHash("sha256");
  async function* binaryOnly(source) {
    const block=Buffer.alloc(512),seen=new Set(),manifest=[];
    let used=0,left=0,padding=0,end=0,body=0,binary=false;
    for await (const chunk of source) {
      let pos=0;
      while (pos<chunk.length) {
        if (left) {
          const n=Math.min(left,chunk.length-pos),part=chunk.subarray(pos,pos+n);
          if (binary) {digest.update(part);yield part;} else manifest.push(part);
          left-=n;
          pos+=n;
        } else if (padding) {
          const n=Math.min(padding,chunk.length-pos);
          if (chunk.subarray(pos,pos+n).some(Boolean)) throw bad();
          padding-=n;
          pos+=n;
        } else {
          const n=Math.min(512-used,chunk.length-pos);
          chunk.copy(block,used,pos,pos+n);
          used+=n;
          pos+=n;
          if (used<512) continue;
          used=0;
          if (!block.some(Boolean)) {
            if (++end>40) throw bad();
            continue;
          }
          if (end) throw bad();
          const header=parseHeader(block);
          binary=header.binary;
          if (seen.has(binary)) throw bad();
          seen.add(binary);
          left=header.size;
          body+=left;
          padding=(512-left%512)%512;
        }
      }
    }
    if (used || left || padding || end<2 || seen.size!==2 || info.unpackedSize!==body) throw bad();
    let data;
    try {data=JSON.parse(Buffer.concat(manifest).toString("utf8"));} catch {throw bad();}
    if (data?.name!==info.name || data.version!==info.version || !matchesPlatform(data)) throw bad();
  }
  await pipeline(fs.createReadStream(archive),createGunzip({chunkSize:256*1024}),binaryOnly,
    fs.createWriteStream(dest,{flags:"wx",mode:0o700}),{signal});
  return digest.digest("hex");
}
async function statOrNull(file) {
  try {return await fsp.lstat(file);}
  catch (e) {if (e.code!=="ENOENT") throw e;return null;}
}
function privatePath(st,folder=false) {
  if (st.isSymbolicLink() || !(folder?st.isDirectory():st.isFile() && st.nlink===1) ||
      process.platform!=="win32" && (st.uid!==process.getuid() || st.mode&0o022)) throw unmanaged();
}
async function ensureBase(create) {
  for (const dir of [path.dirname(binDir()),binDir()]) {
    if (create) {
      try {await fsp.mkdir(dir,{mode:0o700});}
      catch (error) {if (error.code!=="EEXIST") throw error;}
    }
    privatePath(await fsp.lstat(dir),true);
  }
}
async function current(checkHash=false) {
  const [binary,record]=await Promise.all([statOrNull(executable()),statOrNull(marker())]);
  if (!binary && !record) return null;
  if (!binary || !record || record.size>4096) throw unmanaged();
  privatePath(binary);
  privatePath(record);
  let old;
  try {old=JSON.parse(await fsp.readFile(marker(),"utf8"));} catch {throw unmanaged();}
  if (old?.package!==platformPackage() || typeof old.version!=="string" || !semver.test(old.version) ||
      old.size!==binary.size || typeof old.sha256!=="string" || !/^[a-f0-9]{64}$/.test(old.sha256)) throw unmanaged();
  if (checkHash) {
    const hash=createHash("sha256");
    for await (const chunk of fs.createReadStream(executable())) hash.update(chunk);
    if (hash.digest("hex")!==old.sha256) throw unmanaged();
  }
  return {...old,ino:binary.ino,dev:binary.dev,mtime:binary.mtimeMs};
}
async function probe(file,signal) {
  const home=await fsp.mkdtemp(path.join(binDir(),".opencode-check-"));
  try {
    const env={HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,
      XDG_CONFIG_HOME:home,XDG_DATA_HOME:home,XDG_CACHE_HOME:home,XDG_STATE_HOME:home,
      TEMP:home,TMP:home,TMPDIR:home,NO_COLOR:"1",OPENCODE_DISABLE_AUTOUPDATE:"1",
      OPENCODE_DISABLE_MODELS_FETCH:"1",OPENCODE_DISABLE_DEFAULT_PLUGINS:"1",
      OPENCODE_CONFIG_CONTENT:"{}",PATH:"/usr/bin:/bin"};
    if (process.platform==="win32") {
      env.SystemRoot=process.env.SystemRoot;
      env.PATH=path.join(env.SystemRoot,"System32");
    }
    const {stdout}=await execute(file,["--version"],{cwd:home,env,windowsHide:true,timeout:20000,maxBuffer:65536,signal});
    return versionOf(stdout.trim().replace(/^v/,""));
  } catch {
    signal?.throwIfAborted();
    throw Error("OpenCode 版本验证失败，请检查系统兼容性和执行权限");
  } finally {await fsp.rm(home,{recursive:true,force:true,maxRetries:3}).catch(()=>{});}
}
async function installed() {
  try {
    await ensureBase(false);
    const old=await current(true);
    return old && await probe(executable())===old.version?old.version:null;
  }
  catch {return null;}
}
async function install({version,signal,onProgress}={}) {
  const progress=(stage,received=0,total=0)=>{
    try {onProgress?.({stage,received,total,version});} catch {}
  };
  if (version!=null) versionOf(version);
  signal?.throwIfAborted();
  progress("resolve");
  await ensureBase(true);
  const lock=path.join(binDir(),".opencode-install");
  try {await fsp.mkdir(lock,{mode:0o700});}
  catch (e) {
    if (e.code!=="EEXIST") throw e;
    throw Error("OpenCode 安装已在进行中，若上次异常中断请先检查 Uwa 的安装目录");
  }
  const dest=executable(),meta=marker(),next=path.join(lock,nativeName);
  const archive=path.join(lock,"release.tgz"),receipt=path.join(lock,"receipt.json");
  const backup=path.join(lock,"previous"),prior=path.join(lock,"previous.json");
  let preserve=false;
  try {
    const old=await current(true);
    const info=await resolve(version,signal);
    version=info.version;
    const size=await download(info,archive,signal,progress);
    progress("extract",size,size);
    const sha256=await extract(info,archive,next,signal);
    if (await probe(next,signal)!==version) throw bad();
    signal?.throwIfAborted();
    const data={package:info.name,version,sha256,integrity:info.integrity,size:(await fsp.stat(next)).size};
    await fsp.writeFile(receipt,JSON.stringify(data),{flag:"wx",mode:0o600});
    if (JSON.stringify(await current())!==JSON.stringify(old)) throw unmanaged();
    progress("install",size,size);
    if (old) {
      await fsp.link(dest,backup);
      await fsp.link(meta,prior);
    }
    signal?.throwIfAborted();
    let activated=false,recorded=false;
    try {
      await fsp.rename(next,dest);
      activated=true;
      await fsp.rename(receipt,meta);
      recorded=true;
      if (await probe(dest,signal)!==version) throw bad();
    } catch (err) {
      try {
        if (activated) old?await fsp.rename(backup,dest):await fsp.unlink(dest);
        if (recorded) old?await fsp.rename(prior,meta):await fsp.unlink(meta);
      } catch {
        preserve=true;
        throw Error("OpenCode 恢复失败，已保留安装目录中的备份，请勿删除");
      }
      throw err;
    }
    progress("done",size,size);
    return {version,path:dest,package:info.name};
  } catch (e) {
    if (signal?.aborted) throw Error("已取消安装 OpenCode");
    if (e.code==="ENOSPC") throw Error("磁盘空间不足，请释放空间后重试");
    if (["EPERM","EACCES","EBUSY","ETXTBSY"].includes(e.code))
      throw Error("无法替换 OpenCode，请关闭正在运行的引擎并检查目录权限");
    if (/^[\u3400-\u9fff]|^OpenCode|^Uwa/.test(e.message)) throw e;
    throw Error("OpenCode 安装未完成，请检查网络和磁盘空间后重试");
  } finally {
    if (!preserve) await fsp.rm(lock,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
  }
}
module.exports={binDir,executable,latest,estimate,installed,install};
