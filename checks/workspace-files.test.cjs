// Disposable workspace only. No provider, host repository or real SSH.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),fsp=require("node:fs/promises");
const path=require("node:path"),os=require("node:os");
const {local}=require("../local.cjs");

function fixture(t) {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-files-test-"));
  const root=path.join(base,"workspace");
  const outside=path.join(base,"outside");
  fs.mkdirSync(root);fs.mkdirSync(outside);
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:8,retryDelay:90}));
  const file=name=>path.join(root,name);
  const write=(name,data)=>{
    fs.mkdirSync(path.dirname(file(name)),{recursive:true});
    fs.writeFileSync(file(name),data);
  };
  const query=(op,extra={})=>local({root,op,...extra});
  const read=name=>query("read",{path:name});
  const save=(name,body,version)=>query("save",{path:name,body,version});
  return {root,base,outside,file,write,query,read,save};
}

test("UTF-8 (including a BOM), mixed line endings, byte limits and empty replacements round-trip",async t=>{
  const {file,write,read,save}=fixture(t);
  const contents="\uFEFF项目\r\n内容\n☀️😀";
  write("note.txt",contents);
  const original=await read("note.txt");
  assert.equal(original.body,contents);
  assert.match(original.version,/^[a-f0-9]{64}$/);
  const exact="好".repeat(666666)+"xx";
  const version=await save("note.txt",exact,original.version);
  assert.equal(fs.statSync(file("note.txt")).size,2_000_000);
  assert.deepEqual(await read("note.txt"),{body:exact,version});
  await assert.rejects(save("note.txt",exact+"a",version),/2 MB/);
  const empty=await save("note.txt","",version);
  assert.deepEqual(await read("note.txt"),{body:"",version:empty});
  assert.equal(fs.statSync(file("note.txt")).size,0);
  assert.equal(await save("note.txt","",empty),empty);
});

test("binary, malformed UTF-8, unpaired Unicode and non-regular inputs never get overwritten",async t=>{
  const {file,write,read,save}=fixture(t);
  write("original","retained");
  const {version}=await read("original");
  for (const body of ["abc\0def","\ud800","\udfff",null,123]) {
    await assert.rejects(save("original",body,version),/UTF-8/);
    assert.equal(fs.readFileSync(file("original"),"utf8"),"retained");
  }
  for (const [data,reason] of [[Buffer.from([0xff]),/UTF-8/],[Buffer.from([0,1]),/二进制/],[Buffer.alloc(2_000_001),/2 MB/]]) {
    write("bad",data);
    await assert.rejects(read("bad"),reason);
    await assert.rejects(save("bad","overwrite",version),reason);
    assert.deepEqual(fs.readFileSync(file("bad")),data);
  }
  await assert.rejects(read("."),/2 MB/);
});

test("concurrent save across hard-link aliases admits exactly one writer, preserving the inode and permissions",async t=>{
  const {file,write,read,save}=fixture(t);
  write("document.txt","original");
  fs.linkSync(file("document.txt"),file("other.txt"));
  if (process.platform!=="win32") fs.chmodSync(file("other.txt"),0o740);
  const original=fs.statSync(file("document.txt"),{bigint:true});
  const version=(await read("document.txt")).version;
  const candidates=Array.from({length:18},(_,i)=>"contents "+i+" 🌌 ".repeat(4500+i));
  const outcomes=await Promise.allSettled(candidates.map((text,index)=>save(index%2?"other.txt":"document.txt",text,version)));
  const winners=outcomes.flatMap((result,i)=>result.status==="fulfilled"?[i]:[]);
  assert.equal(winners.length,1);
  assert.equal(outcomes.filter(r=>r.reason?.message?.includes("外部修改")).length,candidates.length-1);
  const first=await read("document.txt");
  assert.equal(first.body,candidates[winners[0]]);
  assert.equal(first.version,outcomes[winners[0]].value);
  assert.deepEqual(await read("other.txt"),first);
  const stat=fs.statSync(file("other.txt"),{bigint:true});
  assert.equal(stat.ino,original.ino);
  assert.equal(stat.mode,original.mode);
  await save("other.txt","next",first.version);
  assert.equal((await read("document.txt")).body,"next");
});

test("removed, moved and same-byte replacement files cannot receive an old tab's save",async t=>{
  const {file,write,read,save}=fixture(t);
  write("old","unchanged");
  const {version}=await read("old");
  fs.renameSync(file("old"),file("prior"));
  await assert.rejects(save("old","ignored",version),/删除或移动/);
  assert(!fs.existsSync(file("old")));
  write("old","unchanged");
  await assert.rejects(save("old","ignored",version),/外部修改|删除或移动/);
  assert.equal((await read("old")).body,"unchanged");
  fs.unlinkSync(file("old"));
  await assert.rejects(save("old","ignored",version),/删除或移动/);
  assert(!fs.existsSync(file("old")));
  write("old","restored and changed");
  const fresh=await read("old");
  write("old","external edit");
  await assert.rejects(save("old","ignored",fresh.version),/外部修改/);
  assert.equal((await read("old")).body,"external edit");
});

test("directory aliases inside the root remain writable, external links are excluded and cannot escape",async t=>{
  const {outside,file,write,query,read,save}=fixture(t);
  const kind=process.platform==="win32"?"junction":"dir";
  write("nested/a.txt","marker");
  fs.writeFileSync(path.join(outside,"private.txt"),"outside marker");
  fs.symlinkSync(outside,file("outside"),kind);
  fs.symlinkSync(file("nested"),file("alias"),kind);
  fs.symlinkSync(file("nested"),file("nested/loop"),kind);
  const readAlias=await read("alias/a.txt");
  await save("alias/a.txt","updated marker",readAlias.version);
  assert(fs.lstatSync(file("alias")).isSymbolicLink());
  assert.equal((await read("nested/a.txt")).body,"updated marker");
  for (const op of ["read","save","create","list"]) {
    const location=op==="list"?"outside":"outside/private.txt";
    await assert.rejects(query(op,{path:location,version:readAlias.version,body:"changed"}),/项目范围/);
    await assert.rejects(query(op,{path:"../outside/private.txt",version:readAlias.version,body:"changed"}),/项目范围/);
  }
  assert.equal(fs.readFileSync(path.join(outside,"private.txt"),"utf8"),"outside marker");
  assert.deepEqual(await query("fileIndex"),{files:["nested/a.txt"],truncated:false});
  assert.deepEqual(await query("search",{query:"marker"}),[["nested/a.txt",1,"updated marker"]]);
});

test("direct file symlinks are retained but never enumerated by search",async t=>{
  const {file,write,read,save,query,outside}=fixture(t);
  write("file","old");
  try {fs.symlinkSync("file",file("inside"));}
  catch (error) {
    if (process.platform==="win32" && error.code==="EPERM") return t.skip("File symlinks unavailable");
    throw error;
  }
  fs.writeFileSync(path.join(outside,"other"),"outside");
  fs.symlinkSync(path.join(outside,"other"),file("external"));
  const {version}=await read("inside");
  await save("inside","updated",version);
  assert(fs.lstatSync(file("inside")).isSymbolicLink());
  assert.equal((await read("file")).body,"updated");
  await assert.rejects(read("external"),/项目范围/);
  await assert.rejects(save("external","ignored",version),/项目范围/);
  assert.deepEqual((await query("fileIndex")).files,["file"]);
  assert.deepEqual(await query("search",{query:"updated"}),[["file",1,"updated"]]);
});

test("short-write error restores original bytes and allows retry",async t=>{
  const {file,write,read,save}=fixture(t);
  const target="original.txt";
  write(target,"abcdefgh");
  const {version}=await read(target);
  const originalOpen=fsp.open;
  let injected=false;
  t.mock.method(fsp,"open",async function(...args){
    const handle=await originalOpen(...args);
    if (injected || !(args[1]&fs.constants.O_RDWR)) return handle;
    injected=true;
    const write=handle.write.bind(handle);
    let step=0;
    handle.write=async (buffer,offset,size,position)=>{
      if (step++===0) return write(buffer,offset,3,position);
      if (step===2) throw Object.assign(Error("injected short write"),{code:"ENOSPC"});
      return write(buffer,offset,size,position);
    };
    return handle;
  });
  await assert.rejects(save(target,"NEW DATA LONGER",version),/short write/);
  assert.equal(fs.readFileSync(file(target),"utf8"),"abcdefgh");
  assert(injected);
  await save(target,"retry",version);
  assert.equal((await read(target)).body,"retry");
});

test("rename while waiting on an open handle never reports a successful save",async t=>{
  const {file,write,read,save}=fixture(t);
  write("before","first");
  const {version}=await read("before");
  const originalOpen=fsp.open;
  let changed=false;
  t.mock.method(fsp,"open",async function(...args){
    const handle=await originalOpen(...args);
    if (!changed && (args[1]&fs.constants.O_RDWR)) {
      changed=true;
      await fsp.rename(file("before"),file("moved"));
      write("before","replacement");
    }
    return handle;
  });
  await assert.rejects(save("before","never overwrite",version),/删除或移动|外部修改/);
  assert(changed);
  assert.equal(fs.readFileSync(file("before"),"utf8"),"replacement");
  assert.equal(fs.readFileSync(file("moved"),"utf8"),"first");
});

test("the search reader rejects a queued directory that was redirected out of scope",async t=>{
  const {file,write,query,outside}=fixture(t);
  write("src/file.txt","safe");
  fs.writeFileSync(path.join(outside,"file.txt"),"unshared marker");
  const lstat=fsp.lstat;
  let changed=false;
  t.mock.method(fsp,"lstat",async function(filename,options){
    if (!changed && path.basename(filename)==="file.txt") {
      changed=true;
      fs.renameSync(file("src"),file("old"));
      fs.symlinkSync(outside,file("src"),process.platform==="win32"?"junction":"dir");
    }
    return lstat(filename,options);
  });
  assert.deepEqual(await query("search",{query:"marker"}),[]);
  assert(changed);
});

test("search skips generated trees, rejects binary and malformed text, returns bounded valid snippets in order",async t=>{
  const {write,query}=fixture(t);
  for (const folder of [".git","node_modules","dist","__pycache__",".venv",".uwa-outputs"]) {
    write(folder+"/ignored.txt","target");
  }
  write("z.txt","\uFEFFhello\r\nTARGET 🌌\n");
  write("broken",Buffer.from([116,97,114,103,101,116,255]));
  write("nul","target\0");
  write("large","target".padEnd(2_000_001,"x"));
  write("nested/sample.md","target"+"x".repeat(153)+"🌄\r\n");
  write("nested/other.md","nothing");
  assert.deepEqual(await query("fileIndex"),{
    files:["broken","large","nul","z.txt","nested/other.md","nested/sample.md"],truncated:false,
  });
  const hits=await query("search",{query:"tArGeT"});
  assert.equal(hits.length,2);
  assert.deepEqual(hits[0],["z.txt",2,"TARGET 🌌"]);
  assert.equal(hits[1][2].length,159);
  assert(hits[1][2].isWellFormed());
  write("0.txt","target\n".repeat(3000));
  const limited=await query("search",{query:"target"});
  assert.equal(limited.length,100);
  assert.deepEqual(limited.at(-1),["0.txt",100,"target"]);
});

test("same-channel cancellation starts before realpath and cannot cancel another project",async t=>{
  const a=fixture(t), b=fixture(t);
  a.write("old","old\nnew");
  b.write("new","new");
  const channel="editor";
  const one=a.query("search",{channel,query:"old"});
  const independent=b.query("search",{channel,query:"new"});
  const two=a.query("search",{channel,query:"new"});
  const index=a.query("fileIndex",{channel:"palette"});
  await a.query("cancelSearch",{channel:"palette"});
  assert.deepEqual(await index,{files:[],truncated:false});
  assert.deepEqual(await one,[]);
  assert.deepEqual(await independent,[["new",1,"new"]]);
  assert.deepEqual(await two,[["old",2,"new"]]);
  const three=a.query("search",{channel,query:"old"});
  await a.query("cancelSearch",{channel});
  assert.deepEqual(await three,[]);
  assert.deepEqual(await a.query("search",{channel,query:"new"}),[["old",2,"new"]]);
});

test("a canceled in-flight read does not publish, newer searches continue, and open handles stay bounded",async t=>{
  const {write,query}=fixture(t);
  for (let i=0;i<120;i++) write("src/"+i+".txt","old new");
  let count=0,peak=0,release,triggered;
  const gate=new Promise(resolve=>release=resolve);
  const first=new Promise(resolve=>triggered=resolve);
  const open=fsp.open;
  t.mock.method(fsp,"open",async function(...args){
    const handle=await open(...args);
    count++;
    peak=Math.max(peak,count);
    const close=handle.close.bind(handle);
    handle.close=async()=>{try{return await close();}finally{count--;}};
    triggered();
    await gate;
    return handle;
  });
  const old=query("search",{query:"old",channel:"one"});
  await first;
  const others=["one","two","three","four"].map(channel=>query("search",{query:"new",channel}));
  release();
  assert.deepEqual(await old,[]);
  const responses=await Promise.all(others);
  for (const hits of responses) assert.equal(hits.length,100);
  assert(peak<=24);
  assert.equal(count,0);
});

test("very large indexes obey count and byte caps without needing a 50k-file checkout",async t=>{
  const {query}=fixture(t);
  let bytes=false,closed=0;
  t.mock.method(fsp,"opendir",async function(){
    return (async function*(){
      try {
        for(let i=0;i<80000;i++) yield {
          name:String(i).padStart(6,"0")+(bytes?"界".repeat(65):"")+".ts",
          isDirectory:()=>false,isFile:()=>true,isSymbolicLink:()=>false,
        };
      } finally {closed++;}
    })();
  });
  const many=await query("fileIndex");
  assert.equal(many.files.length,50000);
  assert.equal(many.truncated,true);
  bytes=true;
  const long=await query("fileIndex");
  assert(long.files.length<50000);
  assert(long.files.length>20000);
  assert.equal(long.truncated,true);
  assert(Buffer.byteLength(JSON.stringify(long.files))<=6_000_001);
  assert.equal(closed,2);
});
