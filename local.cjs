const fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto");
const exec = require("node:util").promisify(
  require("node:child_process").execFile,
);
const hash = (b) => crypto.createHash("sha256").update(b).digest("hex");
const skip = [".git", "node_modules", "__pycache__"];
const agents = ["codex", "gemini", "claude", "opencode"];
// A workspace file with an engine's name is not an installed CLI. Windows
// where.exe searches cwd too. Workers may expose Path with mixed casing.
async function findExecutable(name) {
  const win=process.platform==="win32";
  const key=win ? Object.keys(process.env).find(key=>key.toUpperCase()==="PATH") : "PATH";
  const paths=new Set((process.env[key] || "").split(path.delimiter).filter(dir=>path.isAbsolute(dir)));
  for(const dir of paths) {
    for(const ext of win?[".exe",".cmd",".bat",".com",".ps1"]:[""]){
      const file=path.join(dir,name+ext);
      try {
        if (!(await fs.stat(file)).isFile()) continue;
        await fs.access(file,fs.constants.X_OK);
        return file;
      } catch {}
    }
  }
}
// Re-read the receipt at launch time. Long-lived daemons can predate an
// installation, and only this executable should take precedence over PATH.
function managedOpenCode() {
  const sync=require("node:fs"), home=require("node:os").homedir();
  const dir=path.join(home,".uwa","bin"), marker=path.join(dir,".opencode.json");
  const file=path.join(dir,process.platform==="win32"?"opencode.exe":"opencode");
  try {
    for(const item of [path.dirname(dir),dir,marker,file]){
      const stat=sync.lstatSync(item);
      if(stat.isSymbolicLink() || (item===marker||item===file ? !stat.isFile() : !stat.isDirectory()) ||
          (process.platform!=="win32" && (stat.uid!==process.getuid() || (stat.mode&0o022))) ||
          (item===marker && stat.size>4096))return;
    }
    const meta=JSON.parse(sync.readFileSync(marker,"utf8"));
    if(!/^opencode-/.test(meta.package) || meta.size!==sync.statSync(file).size ||
        !/^[a-f0-9]{64}$/.test(meta.sha256))return;
    sync.accessSync(file,sync.constants.X_OK);
    return file;
  } catch {}
}
const {O_RDONLY,O_RDWR,O_NOFOLLOW=0,O_NONBLOCK=0} = require("node:fs").constants;
const {setImmediate:yieldLoop} = require("node:timers/promises");
const skippedSearch = new Set([...skip,"dist",".venv",".uwa-outputs"]);
const MAX_FILE=2_000_000, MAX_FILES=50_000, MAX_INDEX=6_000_000, MAX_HITS=100;
const writes=new Map(), searches=new Map();
const utf8=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});
const conflict=()=>Error("文件已在外部修改，请先比较改动");
const moved=()=>Error("文件已删除或移动，请检查原路径，未保存的编辑仍保留");
const oversized=()=>Error("仅支持 2 MB 以内的文本文件");
const invalid=()=>Error("文件不是有效的 UTF-8 文本，无法无损编辑");
const identity=st=>st.dev+":"+st.ino+":"+st.birthtimeNs;
const sameFile=(a,b)=>a.dev===b.dev && a.ino===b.ino && a.birthtimeNs===b.birthtimeNs;
const sameRevision=(a,b)=>sameFile(a,b) && a.size===b.size && a.mtimeNs===b.mtimeNs &&
  a.ctimeNs===b.ctimeNs;
const revision=(st,bytes)=>crypto.createHash("sha256").update(identity(st)+"\0").update(bytes).digest("hex");
const within=(root,file)=>{
  const rel=path.relative(root,file);
  if (rel===".." || rel.startsWith(".."+path.sep) || path.isAbsolute(rel)) throw Error("路径超出项目范围");
};
const missing=error=>["ENOENT","ENOTDIR","ELOOP","ESTALE"].includes(error?.code);
function decode(bytes) {
  if (bytes.includes(0)) throw Error("无法打开二进制文件");
  try {return utf8.decode(bytes);} catch {throw invalid();}
}
function encode(body) {
  if (typeof body!=="string" || body.includes("\0") || !body.isWellFormed()) throw invalid();
  if (Buffer.byteLength(body)>MAX_FILE) throw oversized();
  return Buffer.from(body);
}

// A file may grow, be replaced or be deleted while a handle is open. Bound
// every read independently of the earlier pathname stat. No _create_ flag or
// rename is used on save: user symlinks, hard links, modes and ACLs survive.
async function bytesOf(handle,stat) {
  if (!stat.isFile() || stat.size>BigInt(MAX_FILE)) throw oversized();
  const data=Buffer.allocUnsafe(Number(stat.size));
  let offset=0;
  while (offset<data.length) {
    const {bytesRead}=await handle.read(data,offset,data.length-offset,offset);
    if (!bytesRead) throw conflict();
    offset+=bytesRead;
  }
  return data;
}

async function store(handle,data) {
  let offset=0;
  while (offset<data.length) {
    const {bytesWritten}=await handle.write(data,offset,data.length-offset,offset);
    if (!bytesWritten) throw Error("无法写入文件");
    offset+=bytesWritten;
  }
  await handle.truncate(data.length);
  await handle.sync();
}

async function updateBytes(handle,original,data) {
  if (data.equals(original)) return;
  try {
    await store(handle,data);
  } catch (error) {
    // Recover a short write (e.g. ENOSPC) only while this descriptor still
    // contains our prefix and the old suffix. Never overwrite another edit.
    try {
      const partial=await bytesOf(handle,await handle.stat({bigint:true}));
      let prefix=0;
      while (prefix<partial.length && prefix<data.length && partial[prefix]===data[prefix]) prefix++;
      if (!partial.equals(original) && (partial.equals(data) ||
          (partial.length===Math.max(original.length,prefix) &&
           partial.subarray(prefix).equals(original.subarray(prefix))))) {
        await store(handle,original);
      }
    } catch {
      throw Error("写入未完成，无法确认磁盘内容。请保留编辑并检查文件");
    }
    throw error;
  }
}

async function textFile(root,file,q) {
  const save=q.op==="save", data=save ? encode(q.body) : null;
  try {
    const target=await fs.realpath(file);
    within(root,target);
    const expected=await fs.lstat(target,{bigint:true});
    if (!expected.isFile() || expected.size>BigInt(MAX_FILE)) throw oversized();
    const key=identity(expected);
    const current=async()=>{
      if (await fs.realpath(file)!==target) throw moved();
      const stat=await fs.lstat(target,{bigint:true});
      if (!stat.isFile() || !sameFile(expected,stat)) throw moved();
      return stat;
    };
    const operate=async()=>{
      await current();
      const handle=await fs.open(target,(save?O_RDWR:O_RDONLY)|O_NONBLOCK|O_NOFOLLOW);
      try {
        const before=await handle.stat({bigint:true});
        if (!sameFile(expected,before)) throw moved();
        const original=await bytesOf(handle,before);
        const body=decode(original);
        const version=revision(before,original);
        if (!sameRevision(before,await current())) throw conflict();
        if (!save) return {body,version};
        if (version!==q.version) throw conflict();
        await updateBytes(handle,original,data);
        const written=await handle.stat({bigint:true});
        if (written.size!==BigInt(data.length) ||
            !(await bytesOf(handle,written)).equals(data) || !sameRevision(written,await current())) throw conflict();
        return revision(written,data);
      } finally {await handle.close();}
    };
    // Aliased paths through different links share one save/read sequence.
    const action=(writes.get(key)||Promise.resolve()).catch(()=>{}).then(operate);
    writes.set(key,action);
    try {return await action;}
    finally {if (writes.get(key)===action) writes.delete(key);}
  } catch (error) {
    if (save && missing(error)) throw moved();
    throw error;
  }
}

// Register synchronously, before realpath or directory I/O. Two overlapping
// requests on one channel cannot overtake one another during setup.
function queryKey(request) {
  if (!request.channel) return null;
  const root=path.resolve(request.root);
  return JSON.stringify([process.platform==="win32"?root.toLowerCase():root,request.channel]);
}
const searchWorkers=24;
let openReaders=0;
const waiting=[];
async function withReader(stale,callback) {
  if (openReaders>=searchWorkers) await new Promise(resolve=>waiting.push(resolve));
  else openReaders++;
  try {return stale()?[]:await callback();}
  finally {
    const next=waiting.shift();
    if (next) next(); else openReaders--;
  }
}

function findMatches(relative,data,needle) {
  if (data.includes(0)) return [];
  const body=utf8.decode(data);
  // Avoid allocating a line array for every file. Stop at the visible limit
  // even for inputs with hundreds of thousands of short lines.
  if (!body.toLowerCase().includes(needle)) return [];
  const hits=[];
  let start=0,line=1;
  while (start<body.length) {
    let end=body.indexOf("\n",start);
    if (end<0) end=body.length;
    const text=body.slice(start,end);
    if (text.toLowerCase().includes(needle)) {
      const snippet=text.trim().slice(0,160);
      hits.push([relative,line,snippet.isWellFormed()?snippet:snippet.slice(0,-1)]);
      if (hits.length===MAX_HITS) break;
    }
    start=end+1;line++;
  }
  return hits;
}

// Use the same file descriptor for identity, size and the bounded read. A
// directory discovered earlier may have become a link while it was queued.
async function inspectFile(root,relative,needle,stale,directories) {
  const file=path.join(root,relative);
  try {
    const before=await fs.lstat(file,{bigint:true});
    if (!before.isFile() || before.size===0n || before.size>BigInt(MAX_FILE) || stale()) return [];
    const handle=await fs.open(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
    try {
      const stat=await handle.stat({bigint:true});
      if (!sameRevision(stat,before) || stale()) return [];
      const dir=path.dirname(file);
      let verified=directories.get(dir);
      if (!verified) {
        verified=fs.realpath(dir).finally(()=>directories.delete(dir));
        directories.set(dir,verified);
      }
      if (await verified!==dir) return [];
      if (stale()) return [];
      const data=await bytesOf(handle,stat);
      return stale()?[]:findMatches(relative,data,needle);
    } finally {await handle.close();}
  } catch {return [];}
}

function indexSize(name) {
  return /["\\\x00-\x1f]/.test(name) ? Buffer.byteLength(JSON.stringify(name))+1 :
    Buffer.byteLength(name)+3;
}
async function directoryEntries(dir,stale,budget) {
  const dirs=[],names=[];
  let bytes=0,truncated=false;
  try {
    if (stale() || await fs.realpath(dir)!==dir) return null;
    const stream=await fs.opendir(dir,{bufferSize:1024,encoding:process.platform==="win32"?"utf8":"buffer"});
    let tick=0;
    for await (const entry of stream) {
      if (stale()) return null;
      if (++tick%1024===0) await yieldLoop();
      if (entry.isSymbolicLink()) continue;
      let name=entry.name;
      if (typeof name!=="string") {
        try {name=utf8.decode(name);} catch {continue;}
      }
      if (entry.isDirectory()) {
        if (!skippedSearch.has(name)) dirs.push(name);
      } else if (entry.isFile()) {
        if (budget && (names.length===MAX_FILES || (bytes+=indexSize(name))>MAX_INDEX)) {
          truncated=true;break;
        }
        names.push(name);
      }
    }
    if (stale() || await fs.realpath(dir)!==dir) return null;
    return {names:names.sort(),dirs:dirs.sort(),truncated};
  } catch {return null;}
}
async function workspaceFiles(q) {
  const listing=q.op==="fileIndex";
  const needle=!listing && String(q.query || "").toLowerCase();
  const key=queryKey(q), token={};
  if (key) searches.set(key,token);
  const stale=()=>key && searches.get(key)!==token;
  const empty=()=>listing ? {files:[],truncated:false} : [];
  try {
    if (!listing && !needle) return [];
    const root=await fs.realpath(q.root);
    if (stale()) return empty();
    const output=[],pending=[{base:""}],directories=new Map();
    let bytes=0,batch=[],ended=false,readAhead=0;
    const done=()=>ended || stale();
    const flush=async()=>{
      const results=await Promise.all(batch.map(rel=>withReader(stale,()=>inspectFile(root,rel,needle,stale,directories))));
      batch=[];
      for (const rows of results) {
        output.push(...rows.slice(0,MAX_HITS-output.length));
        if (output.length===MAX_HITS) break;
      }
    };
    try {while (pending.length) {
      if (stale()) return empty();
      // Read ahead only a few directories. Consume in deterministic depth-first
      // order even when slow filesystems complete these reads out of order.
      for (let i=pending.length-1;i>=Math.max(0,pending.length-6);i--) {
        const item=pending[i];
        if (!item.entries && readAhead<6) {
          item.entries=directoryEntries(path.resolve(root,item.base),done,listing);
          readAhead++;
        }
      }
      const {base,entries}=pending.pop();
      readAhead--;
      const result=await entries;
      if (!result) continue;
      const {names,dirs,truncated}=result;
      if (listing) {
        for (const name of names) {
          const rel=base+name;
          if (output.length===MAX_FILES || (bytes+=indexSize(rel))>MAX_INDEX)
            return {files:output,truncated:true};
          output.push(rel);
        }
        if (truncated) return {files:output,truncated:true};
      } else {
        for (const name of names) {
          if (stale()) return empty();
          batch.push(base+name);
          if (batch.length===12) await flush();
          if (output.length===MAX_HITS) return stale()?empty():output;
        }
      }
      for (let i=dirs.length-1;i>=0;i--) pending.push({base:base+dirs[i]+"/"});
    }} finally {ended=true;}
    if (batch.length && !stale()) await flush();
    return stale()?empty():listing ? {files:output,truncated:false} : output;
  } finally {if (key && !stale()) searches.delete(key);}
}


// Worktree operations always begin in the selected source project. Directory
// names and Git administrative paths are derived from that repository, never
// from a renderer-provided worktree root.
const worktreeId=value=>typeof value==="string" && /^[a-f0-9]{12}$/.test(value);
const hashId=value=>typeof value==="string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const treeError=()=>Error("工作树路径或仓库身份已变化，请重新核对");
const treeLimit=16;
const treeEnv=()=>{
  const env={...process.env,GIT_OPTIONAL_LOCKS:"0",GIT_TERMINAL_PROMPT:"0"};
  for (const key of Object.keys(env)) {
    if (/^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CONFIG(?:_COUNT|_PARAMETERS|_KEY_\d+|_VALUE_\d+)?|PREFIX|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|QUARANTINE_PATH)$/.test(key))
      delete env[key];
  }
  return env;
};
async function treeGit(cwd,...args) {
  const {stdout}=await exec("git",["-c","core.fsmonitor=false",...args],{
    cwd,env:treeEnv(),encoding:"buffer",windowsHide:true,timeout:20000,maxBuffer:8_000_000,
  });
  try {return utf8.decode(stdout).replace(/\r?\n$/,"");}
  catch {throw Error("工作树信息含非 UTF-8 文本，无法无损显示");}
}
async function realDirectory(dir) {
  if (await fs.realpath(dir)!==dir || !(await fs.lstat(dir)).isDirectory()) throw treeError();
}
async function optionalStat(file) {
  try {return await fs.lstat(file);} catch (error) {if (error.code!=="ENOENT") throw error;}
}
async function smallText(file) {
  const st=await fs.lstat(file);
  if (!st.isFile() || st.size>32768 || st.nlink!==1 || await fs.realpath(file)!==file) throw treeError();
  const handle=await fs.open(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
  try {
    const info=await handle.stat();
    if (st.dev!==info.dev || st.ino!==info.ino || st.size!==info.size) throw treeError();
    const data=Buffer.alloc(st.size);
    if ((await handle.read(data,0,st.size,0)).bytesRead!==st.size) throw treeError();
    return utf8.decode(data).replace(/\r?\n$/,"");
  } finally {await handle.close();}
}
function treeLocations(ctx,id,prefix) {
  if (!worktreeId(id) || !["uwa","orbit"].includes(prefix)) throw Error("工作树编号无效");
  const dir=path.join(path.dirname(ctx.repo),"."+prefix+"-worktrees",id);
  return {id,prefix,dir,root:path.join(dir,path.relative(ctx.repo,ctx.root)),branch:prefix+"/"+id};
}
async function treeContext(root) {
  const lines=(await treeGit(root,"rev-parse","--show-toplevel","--git-common-dir")).split(/\r?\n/);
  if (lines.length!==2 || !path.isAbsolute(lines[0])) throw treeError();
  const repo=path.resolve(lines[0]),common=path.resolve(root,lines[1]);
  within(repo,root);
  await realDirectory(repo);await realDirectory(common);
  const records=await treeGit(root,"worktree","list","--porcelain","-z");
  const trees=new Map();
  for (const record of records.split("\0\0")) {
    const lines=record.split("\0");
    const loc=lines[0]?.match(/^worktree (.*)$/)?.[1];
    if (!loc || !path.isAbsolute(loc)) continue;
    const dir=path.resolve(loc),id=path.basename(dir);
    if (!worktreeId(id) || dir===repo) continue;
    for (const prefix of ["uwa","orbit"]) {
      const meta=treeLocations({repo,root},id,prefix);
      if (meta.dir!==dir) continue;
      const head=lines.find(x=>x.startsWith("HEAD "))?.slice(5);
      const branch=lines.find(x=>x.startsWith("branch refs/heads/"))?.slice(18) || "";
      const locked=lines.some(x=>/^locked(?: |$)/.test(x));
      trees.set(meta.branch,{...meta,head,current:branch,locked,registered:true});
    }
  }
  return {root,repo,common,trees};
}
async function treeAdmin(ctx,tree) {
  await realDirectory(tree.dir);await realDirectory(tree.root);
  const pointer=path.join(tree.dir,".git");
  const label=await smallText(pointer);
  if (!label.startsWith("gitdir: ")) throw treeError();
  const admin=path.resolve(tree.dir,label.slice(8));
  if (path.dirname(admin)!==path.join(ctx.common,"worktrees")) throw treeError();
  await realDirectory(admin);
  const [target,common]=await Promise.all([smallText(path.join(admin,"gitdir")),smallText(path.join(admin,"commondir"))]);
  if (path.resolve(admin,target)!==pointer || path.resolve(admin,common)!==ctx.common) throw treeError();
  return path.join(admin,"uwa-origin.json");
}
const treeRecord=(ctx,tree,base)=>({v:1,id:tree.id,branch:tree.branch,base,source:ctx.root,
  repo:ctx.repo,common:ctx.common,root:tree.root,checkout:tree.dir});
async function treeCheckout(ctx,tree) {
  const actual=(await treeGit(tree.dir,"rev-parse","--show-toplevel","--git-common-dir","HEAD",
    "--symbolic-full-name","HEAD")).split(/\r?\n/);
  if (actual.length!==4 || path.resolve(actual[0])!==tree.dir ||
      path.resolve(tree.dir,actual[1])!==ctx.common || actual[2]!==tree.head ||
      actual[3]!=="refs/heads/"+tree.branch) throw treeError();
}
async function verifyTree(ctx,tree,known) {
  if (!tree.registered || !hashId(tree.head)) throw treeError();
  const marker=await treeAdmin(ctx,tree);
  const present=await optionalStat(marker);
  const record=present ? JSON.parse(await smallText(marker)) : null;
  const expected=treeRecord(ctx,tree,record?.base);
  if (present && (!record || Object.keys(expected).some(key=>record[key]!==expected[key]) || !hashId(record.base)))
    throw treeError();
  if (known && (known.root!==tree.root || known.branch!==tree.branch || !hashId(known.base) ||
      (record && known.base!==record.base))) throw treeError();
  if (tree.current!==tree.branch) throw Error("工作树分支已改变，请核对当前检出状态");
  await treeCheckout(ctx,tree);
  const base=record?.base || known?.base || null;
  if (base && base!==tree.head) {
    try {await treeGit(tree.dir,"merge-base","--is-ancestor",base,tree.head);}
    catch {throw Error("当前工作树不再沿用创建时的基线");}
  }
  return {base,recorded:!!record};
}
async function treeStatus(tree,base) {
  const raw=await treeGit(tree.dir,"status","--porcelain=v1","-z","--untracked-files=all",
    "--ignored=matching","--ignore-submodules=none");
  let tracked=0,untracked=0,ignored=0,conflicts=0;
  const lines=raw.split("\0");
  for (let i=0;i<lines.length;i++) {
    const code=lines[i].slice(0,2);
    if (!code) continue;
    if (code==="??") untracked++;
    else if (code==="!!") ignored++;
    else {
      tracked++;
      if (code.includes("U") || code==="AA" || code==="DD") conflicts++;
      if (/[RC]/.test(code)) i++;
    }
  }
  const changes=base ? (await treeGit(tree.dir,"diff","--name-only","-z","--no-ext-diff",
    "--no-textconv",base,"--")).split("\0").filter(Boolean).length : tracked;
  return {changes,tracked,untracked,ignored,conflicts};
}
function knownWork(q,tree) {
  return Array.isArray(q.known) ? q.known.find(k=>k?.id===tree.id && k.branch===tree.branch) : q.known;
}
async function treeRow(ctx,tree,known) {
  const {id,prefix,branch,current,head,root,locked}=tree;
  const row={id,prefix,branch,current,head,root,locked,base:known?.base||null};
  try {
    if (!await optionalStat(tree.dir)) return {...row,state:"missing",reason:"工作树目录已移除或不在原路径"};
    const verified=await verifyTree(ctx,tree,known);
    const stats=await treeStatus(tree,verified.base);
    return {...row,...verified,...stats,state:"ready"};
  } catch (error) {
    return {...row,state:"blocked",reason:/^[\u3400-\u9fff]/.test(error.message) ?
      error.message : "无法确认目录、Git 登记或来源，请保留并手动核对"};
  }
}

// A choice is an immutable commit together with its observed local repository.
const baselineRef=ref=>ref==="HEAD"||typeof ref==="string"&&/^refs\/(heads|remotes)\//.test(ref)&&ref.length<=1024;
function worktreeBaseScope(ctx){return {root:ctx.root,repoRoot:ctx.repo,commonDir:ctx.common,nodeId:null};}
function sameBaselineScope(ctx,choice){
  const scope=worktreeBaseScope(ctx);
  return choice&&Object.keys(scope).every(k=>choice[k]===scope[k])&&hashId(choice.sha)&&
    (choice.ref===null||baselineRef(choice.ref));
}
async function listWorktreeBaselines(ctx){
  const scope=worktreeBaseScope(ctx),head=await treeGit(ctx.root,"rev-parse","--verify","HEAD");
  if(!hashId(head))throw Error("需要先提交项目基线");
  const choices=[{...scope,ref:"HEAD",sha:head}];
  const refs=await treeGit(ctx.root,"for-each-ref","--count=33","--sort=-committerdate","--format=%(objectname)%09%(refname)%09%(symref)","refs/heads","refs/remotes");
  const rows=refs?refs.split("\n"):[];
  for(const line of rows.slice(0,32)){
    const [sha,ref,sym]=line.split("\t");
    if(!sym&&hashId(sha)&&baselineRef(ref))choices.push({...scope,ref,sha});
  }
  const history=await treeGit(ctx.root,"log","--max-count=17","--format=%H","HEAD");
  const commits=history?history.split("\n"):[];
  for(const sha of commits.slice(1,16))if(hashId(sha))choices.push({...scope,ref:null,sha});
  return {choices,truncated:rows.length>32||commits.length>16};
}
async function selectedWorktreeBase(ctx,choice){
  if(choice===undefined)return treeGit(ctx.root,"rev-parse","--verify","HEAD");
  if(!sameBaselineScope(ctx,choice))throw Error("选定的基线工作区已变化，请重新选择");
  const {sha,ref}=choice;
  if(ref!==null){
    if(ref!=="HEAD")await treeGit(ctx.root,"check-ref-format",ref);
    if(await treeGit(ctx.root,"rev-parse","--verify",ref+"^{commit}")!==sha)
      throw Error("选定分支的提交已变化，请重新选择");
  }else{
    try{await treeGit(ctx.root,"merge-base","--is-ancestor",sha,"HEAD");}
    catch{throw Error("选定历史提交已不在当前 HEAD 历史中，请重新选择");}
  }
  if(await treeGit(ctx.root,"cat-file","-t",sha)!=="commit")throw Error("选定基线不是提交");
  const nested=path.relative(ctx.repo,ctx.root).split(path.sep).join("/");
  if(nested&&await treeGit(ctx.root,"cat-file","-t",sha+":"+nested)!=="tree")throw Error("选定基线不包含项目目录");
  return sha;
}

// On-demand, metadata-only snapshot of one verified managed checkout. Count
// regular unique file inodes, not directory entries or the shared Git store.
// Bounds apply between I/O operations; no file bodies are opened.
const usageIdentity=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.isDirectory()&&b.isDirectory();
async function scanCheckoutUsage(root,{maxEntries=50000,maxMs=5000,maxDepth=64}={}){
  const rootInfo=await fs.lstat(root,{bigint:true});
  if(!rootInfo.isDirectory()||await fs.realpath(root)!==root)throw treeError();
  const started=performance.now(),reasons=new Set(),inodes=new Set();
  let entries=0,files=0,dirs=0,hardlinkAliases=0,links=0,special=0,mounts=0,errors=0,logical=0n,allocated=0n;
  let blocksAvailable=process.platform!=="win32",stopped=false;
  // Linux: use an opened no-follow directory descriptor for descendant
  // metadata lookup. On other desktop OSes recheck path/inode around reads;
  // results are best-effort, never permission or deletion evidence.
  const anchored=process.platform==="linux"&&!!fs.constants.O_DIRECTORY&&!!O_NOFOLLOW&&await optionalStat("/proc/self/fd");
  function error(reason){errors++;reasons.add(reason);}
  function budget(){
    if(performance.now()-started>=maxMs){reasons.add("time");stopped=true;}
    return !stopped;
  }
  async function walk(input,canonical,expected,depth){
    if(!budget())return;
    if(depth>maxDepth){reasons.add("depth");return;}
    let handle,dir;
    try{
      let lookup=input;
      if(anchored){
        handle=await fs.open(input,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|O_NOFOLLOW);
        if(!usageIdentity(await handle.stat({bigint:true}),expected)){error("changed");return;}
        lookup="/proc/self/fd/"+handle.fd;
      }else if(!usageIdentity(await fs.lstat(input,{bigint:true}),expected)||await fs.realpath(input)!==canonical){error("changed");return;}
      dir=await fs.opendir(lookup,anchored?{encoding:"buffer"}:undefined);
      if(!anchored&&(!usageIdentity(await fs.lstat(input,{bigint:true}),expected)||await fs.realpath(input)!==canonical)){error("changed");return;}
      dirs++;
      for(;;){
        if(!budget())break;
        const entry=await dir.read();if(!entry)break;
        if(depth===0&&(anchored?entry.name.equals(Buffer.from(".git")):entry.name===".git"))continue;
        if(entries>=maxEntries){reasons.add("entries");stopped=true;break;}
        entries++;
        if(!anchored&&(!usageIdentity(await fs.lstat(input,{bigint:true}),expected)||await fs.realpath(input)!==canonical)){error("changed");break;}
        // Linux names are raw bytes. Decoding two distinct names to the
        // replacement character would otherwise count the wrong file.
        if(!anchored&&entry.name.includes("\uFFFD")){error("read");continue;}
        const child=anchored?Buffer.concat([Buffer.from(lookup+"/"),entry.name]):path.join(lookup,entry.name),
          childCanonical=anchored?canonical:path.join(canonical,entry.name);
        let st;try{st=await fs.lstat(child,{bigint:true});}catch{error("read");continue;}
        if(st.isSymbolicLink()){links++;continue;}
        if(st.dev!==rootInfo.dev){mounts++;continue;}
        if(st.isDirectory()){await walk(child,childCanonical,st,depth+1);continue;}
        if(!st.isFile()){special++;continue;}
        if(st.nlink>1n&&st.ino>0n){
          const id=st.dev+":"+st.ino;
          if(inodes.has(id)){hardlinkAliases++;continue;}
          inodes.add(id);
        }
        files++;logical+=st.size;
        if(typeof st.blocks!=="bigint"||st.blocks<0n)blocksAvailable=false;
        else allocated+=st.blocks*512n;
      }
      if(!anchored&&(!usageIdentity(await fs.lstat(input,{bigint:true}),expected)||await fs.realpath(input)!==canonical))error("changed");
    }catch{error("read");}
    finally{if(dir)await dir.close().catch(()=>{});if(handle)await handle.close().catch(()=>{});}
  }
  await walk(root,root,rootInfo,0);
  if(!usageIdentity(await fs.lstat(root,{bigint:true}),rootInfo)||await fs.realpath(root)!==root)throw treeError();
  return {logicalBytes:String(logical),allocatedBytes:blocksAvailable?String(allocated):null,
    entries,files,dirs,hardlinkAliases,links,special,mounts,errors,complete:reasons.size===0,
    reasons:[...reasons],sampledAt:Date.now(),limits:{entries:maxEntries,ms:maxMs,depth:maxDepth}};
}
async function worktrees(root,q) {
  const ctx=await treeContext(root);
  if(q.op==="worktreeBaselines")return listWorktreeBaselines(ctx);
  if (q.op==="worktrees") {
    const list=new Map(ctx.trees);
    for (const entry of (Array.isArray(q.known)?q.known:[])) {
      if (!worktreeId(entry?.id)) continue;
      const prefix=entry.branch==="orbit/"+entry.id?"orbit":"uwa";
      const tree=treeLocations(ctx,entry.id,prefix);
      if (!list.has(tree.branch)) list.set(tree.branch,tree);
    }
    const page=Number.isSafeInteger(q.page) && q.page>=0 ? q.page : 0;
    const selected=[...list.values()].sort((a,b)=>a.branch.localeCompare(b.branch))
      .slice(page*treeLimit,(page+1)*treeLimit);
    const items=[];
    for (let i=0;i<selected.length;i+=3)
      items.push(...await Promise.all(selected.slice(i,i+3).map(tree=>treeRow(ctx,tree,knownWork(q,tree)))));
    return {items,total:list.size,page,pageSize:treeLimit};
  }
  const loc=treeLocations(ctx,q.id,q.prefix||"uwa");
  if (q.op==="worktree") {
    if (loc.prefix!=="uwa") throw treeError();
    const parent=path.dirname(loc.dir);
    if (await optionalStat(parent)) await realDirectory(parent);
    if (ctx.trees.has(loc.branch) || await optionalStat(loc.dir)) throw Error("工作树已存在，请先核对来源");
    const base=await selectedWorktreeBase(ctx,q.selection);
    if (!hashId(base)) throw Error("需要先提交项目基线");
    await treeGit(root,"worktree","add","-b",loc.branch,loc.dir,base);
    const marker=await treeAdmin(ctx,loc);
    await fs.writeFile(marker,JSON.stringify(treeRecord(ctx,loc,base)),{flag:"wx",mode:0o600,flush:true});
    return {root:loc.root,branch:loc.branch,base};
  }
  const tree=ctx.trees.get(loc.branch);
  if (!tree) throw treeError();
  if(q.op==="worktreeUsage"){
    if(!hashId(q.head)||q.head!==tree.head)throw treeError();
    const receipt=await verifyTree(ctx,tree,knownWork(q,tree));
    if(!receipt.base)throw Error("工作树来源未确认，不能读取占用");
    const usage=await scanCheckoutUsage(tree.dir);
    const again=await verifyTree(ctx,tree,knownWork(q,tree));
    if(again.base!==receipt.base)throw treeError();
    return {id:tree.id,branch:tree.branch,root:tree.root,head:tree.head,base:receipt.base,...usage};
  }
  const result=await treeRow(ctx,tree,knownWork(q,tree));
  if (result.state!=="ready") throw Error(result.reason);
  const {base}=result;
  const workspace={root:tree.root,branch:tree.branch,base};
  if (q.op==="worktreeRecover") {
    if (tree.prefix!=="uwa" || !result.recorded || !base || base!==tree.head || result.locked ||
        result.tracked || result.untracked || result.ignored || result.conflicts ||
        (q.selection!==undefined?(!sameBaselineScope(ctx,q.selection)||base!==q.selection.sha):base!==await treeGit(root,"rev-parse","--verify","HEAD")))
      throw Error("工作树已存在且状态无法安全找回，请在工作树管理中查看");
    await treeCheckout(ctx,tree);
    return workspace;
  }
  if (q.op!=="worktreeInspect" || (q.head && q.head!==tree.head)) throw treeError();
  if (q.mode==="open") {
    await treeCheckout(ctx,tree);
    return {workspace};
  }
  if (q.mode!=="diff") return result;
  const diff=await treeGit(tree.dir,"diff","--no-color","--no-ext-diff","--no-textconv",base||tree.head,"--");
  if (Buffer.byteLength(diff)>2_000_000) throw Error("差异超过 2 MB，请打开工作树分批审查");
  await treeCheckout(ctx,tree);
  return {diff,base,head:tree.head,untracked:result.untracked};
}

async function local(q) {
  if (q.op==="cancelSearch") {searches.delete(queryKey(q));return true;}
  if (q.op==="fileIndex" || q.op==="search") return workspaceFiles(q);
  const root=await fs.realpath(q.root), file=path.resolve(root,q.path || ".");
  within(root,file);
  if (q.op==="read" || q.op==="save") return textFile(root,file,q);
  const resolved=await fs.realpath(q.op==="create" ? path.dirname(file) : file);
  within(root,resolved);
  const run = async (bin, ...args) =>
    (
      await exec(bin, args, {
        cwd: root,
        windowsHide: true,
        timeout: 25000,
        maxBuffer: 16000000,
      })
    ).stdout;
  const git = (...args) => run("git", ...args);
  switch (q.op) {
    case "worktree":
    case "worktreeBaselines":
    case "worktrees":
    case "worktreeRecover":
    case "worktreeUsage":
    case "worktreeInspect":
      return worktrees(root,q);
    case "integrate": {
      if (!worktreeId(q.id) || !hashId(q.base))
        throw Error("工作树参数无效");
      const ctx=await treeContext(root), {repo}=ctx;
      const candidates=["uwa","orbit"].map(prefix=>ctx.trees.get(prefix+"/"+q.id)).filter(Boolean);
      if (candidates.length!==1) throw treeError();
      const [tree]=candidates;
      await verifyTree(ctx,tree,{root:tree.root,branch:tree.branch,base:q.base});
      // Keep the exact bytes we previewed through both apply passes. A
      // lossy UTF-8 conversion can silently change a newly added text file.
      const { stdout: patch } = await exec("git",
        ["-C", tree.dir, "diff", "--binary", "--no-color", "--no-textconv", "--no-ext-diff", q.base, "--"],
        { cwd: root, env:treeEnv(), windowsHide: true, timeout: 25000, maxBuffer: 16000000, encoding: "buffer" });
      await treeCheckout(ctx,tree);
      if (!patch.length)
        throw Error("暂无可带回的改动，新文件需先在工作树暂存");
      if (patch.length > 2000000) throw Error("补丁过大，请在终端处理");
      let preview;
      try { preview = new TextDecoder("utf-8", { fatal: true }).decode(patch); }
      catch { throw Error("补丁含非 UTF-8 文本，无法无损预览，请在终端处理"); }
      const fingerprint = hash(patch);
      if (q.hash !== fingerprint) return { hash: fingerprint, patch: preview };
      const apply = (flag) =>
        new Promise((ok, fail) => {
          const proc = require("child_process").execFile(
            "git",
            ["apply", ...flag, "-"],
            { cwd: repo, env:treeEnv(), windowsHide: true, timeout:25000 },
            (e) => (e ? fail(e) : ok()),
          );
          proc.stdin.on("error", () => {});
          proc.stdin.end(patch);
        });
      await apply(["--check"]);
      await apply([]);
      return { applied: true };
    }
    case "review": {
      if (!/^[a-f0-9]{40,64}$/.test(q.base)) throw Error("无效版本");
      return (
        (await git("status", "--short")) +
        "\n" +
        (await git("diff", "--no-color", q.base))
      );
    }
    case "info": {
      if (!(await fs.stat(root)).isDirectory()) throw Error("请选择文件夹");
      const available = await Promise.all(
        agents.map(async a=>((a==="opencode" && managedOpenCode()) || await findExecutable(a)) ? a : null),
      );
      return {
        root,
        agents: available.filter(Boolean),
        head: (
          await git("rev-parse", "--verify", "HEAD").catch(() => "")
        ).trim(),
        repository:
          (
            await git("rev-parse", "--is-inside-work-tree").catch(() => "")
          ).trim() === "true",
        branch: (await git("branch", "--show-current").catch(() => "")).trim(),
      };
    }
    case "list":
      return (await fs.readdir(resolved, { withFileTypes: true }))
        .filter((e) => !skip.includes(e.name))
        .map((e) => [e.name, e.isDirectory()])
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    case "create": {
      const target=path.join(resolved,path.basename(file));
      return q.folder ? fs.mkdir(target) : fs.writeFile(target, "", { flag: "wx" });
    }
    case "status":
      return (
        await Promise.all([
          git("status", "--short"),
          git("diff", "--no-color"),
          git("diff", "--cached", "--no-color"),
        ])
      ).join("\n");
    case "stage":
      return git("add", "-A", "--", ".");
    case "commit":
      return git("commit", "-m", q.message);
    case "log":
      return git("log", "-30", "--oneline", "--decorate");
    default:
      throw Error("未知操作");
  }
}
module.exports = { local, agents, managedOpenCode, findExecutable, scanCheckoutUsage };
