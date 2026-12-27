// Offline registry and --version fixtures. Never run a downloaded file,
// a real engine, npm, or the user's shell in this suite.
const {test,beforeEach,afterEach}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const zlib=require("node:zlib");
const crypto=require("node:crypto");
const cp=require("node:child_process");
const {promisify}=require("node:util");
const original={home:os.homedir,fetch:global.fetch,exec:cp.execFile};
const name=process.platform==="win32"?"opencode.exe":"opencode";
const registry="https://registry.npmjs.org/";
const platformName="opencode-"+(process.platform==="win32"?"windows":process.platform)+"-"+process.arch+
  (process.arch==="x64"?"-baseline":"")+
  (process.platform==="linux"&&!process.report.getReport().header.glibcVersionRuntime?"-musl":"");
let home,installer,calls,runs,version,archive,meta,manifest,badProbe;

function member(filename,bytes,type="0",prefix="") {
  const data=Buffer.from(bytes),block=Buffer.alloc(512);
  block.write(filename);
  block.write(data.length.toString(8).padStart(11,"0"),124);
  block.fill(" ",148,156);
  block.write(type,156);
  block.write("ustar\0",257);
  if (prefix) block.write(prefix,345);
  block.write(block.reduce((n,c)=>n+c,0).toString(8).padStart(6,"0")+"\0 ",148);
  return Buffer.concat([block,data,Buffer.alloc((512-data.length%512)%512)]);
}
function fixture(v="1.2.3",alter={}) {
  version=v;
  const packageInfo={name:platformName,version,os:[process.platform],cpu:[process.arch]};
  const text=JSON.stringify({...packageInfo,...alter.package});
  const body="BIN:"+version;
  archive=zlib.gzipSync(Buffer.concat([
    member("package/package.json",text),
    member(alter.file||"package/bin/"+name,body,alter.type,alter.prefix),
    ...(alter.extra?[member("package/bin/"+name,body)]:[]),
    Buffer.alloc(alter.truncated?512:1024),
  ]));
  const integrity="sha512-"+crypto.createHash("sha512").update(archive).digest("base64");
  meta={...packageInfo,dist:{fileCount:2,integrity,unpackedSize:text.length+body.length,
    tarball:registry+platformName+"/-/"+platformName+"-"+version+".tgz",...alter.dist}};
  manifest={name:"opencode-ai",version,optionalDependencies:{[platformName]:version}};
}
beforeEach(()=>{
  home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-opencode-test-")));
  os.homedir=()=>home;
  calls=[];runs=[];badProbe=false;
  fixture();
  global.fetch=async(url,options)=>{
    assert.equal(options.redirect,"error");
    assert.equal(options.credentials,"omit");
    assert.ok(url.startsWith(registry));
    calls.push(url);
    if (url===registry+"opencode-ai/latest" || url===registry+"opencode-ai/"+version) return Response.json(manifest);
    if (url===registry+platformName+"/"+version) return Response.json(meta);
    assert.equal(url,meta.dist.tarball);
    if (options.method==="HEAD") return new Response(null,{status:206,headers:{"Content-Range":"bytes 0-0/"+archive.length}});
    return new Response(archive,{headers:{"Content-Length":String(archive.length)}});
  };
  cp.execFile=()=>{throw Error("Unexpected real process");};
  cp.execFile[promisify.custom]=async(file,args,options)=>{
    assert.deepEqual(args,["--version"]);
    assert.ok(file.startsWith(home+path.sep));
    assert.ok(options.cwd.startsWith(home+path.sep));
    assert.equal(options.env.HOME,options.cwd);
    assert.equal(options.env.UWA_BOT_TOKEN,undefined);
    assert.ok(options.windowsHide);
    runs.push(file);
    return {stdout:badProbe && file===installer.executable()?"0.0.1":fs.readFileSync(file,"utf8").slice(4)};
  };
  delete require.cache[require.resolve("../open-code-install.cjs")];
  installer=require("../open-code-install.cjs");
});
afterEach(()=>{
  os.homedir=original.home;
  global.fetch=original.fetch;
  cp.execFile=original.exec;
  delete require.cache[require.resolve("../open-code-install.cjs")];
  fs.rmSync(home,{recursive:true,force:true,maxRetries:5});
});
const entries=()=>fs.readdirSync(installer.binDir()).sort();
test("version, size and installation use only the pinned platform release and two isolated probes",async()=>{
  assert.equal(await installer.installed(),null);
  assert.equal(await installer.latest(),version);
  assert.deepEqual(await installer.estimate(),{version,package:platformName,downloadBytes:archive.length,
    installedBytes:meta.dist.unpackedSize});
  const events=[];
  assert.deepEqual(await installer.install({version,onProgress:e=>events.push(e)}),
    {version,package:platformName,path:path.join(home,".uwa","bin",name)});
  assert.deepEqual([...new Set(events.map(e=>e.stage))],["resolve","download","verify","extract","install","done"]);
  assert.ok(events.every(e=>e.version===version && e.received<=e.total));
  assert.equal(events.at(-1).received,archive.length);
  assert.equal(runs.length,2);
  assert.equal(await installer.installed(),version);
  assert.deepEqual(entries(),[".opencode.json",name]);
  fixture("1.3.0");
  await installer.install();
  assert.equal(await installer.installed(),version);
  assert.deepEqual(entries(),[".opencode.json",name]);
});
test("bad digest, origin, version, links, malformed entries and extra files never run",async()=>{
  for (const value of ["latest","1.2.3-rc","1.2.3/../../file",true,{}])
    await assert.rejects(installer.install({version:value}));
  assert.equal(calls.length,0);
  for (const alter of [
    {dist:{integrity:"sha512-"+"x".repeat(86)+"=="}},
    {dist:{tarball:"https://example.invalid/untrusted.tgz"}},
    {package:{name:"other"}},{package:{version:"1.0.0"}},{package:{cpu:["other"]}},
    {file:"package/bin/../outside"},{type:"1"},{type:"2"},{prefix:"elsewhere"},{extra:true},
    {truncated:true},{dist:{fileCount:3}},{dist:{unpackedSize:1}},
  ]) {
    fixture("1.2.3",alter);
    await assert.rejects(installer.install(),/校验失败/);
    assert.deepEqual(entries(),[]);
  }
  fixture();
  manifest.optionalDependencies[platformName]="1.1.0";
  await assert.rejects(installer.install(),/校验失败/);
  assert.equal(runs.length,0);
  assert.ok(!calls.some(url=>url.includes("example.invalid")));
});
test("failed post-install probe restores both the previous file and the management receipt",async()=>{
  await installer.install();
  const old=await installer.installed();
  const marker=path.join(installer.binDir(),".opencode.json");
  const previous=fs.readFileSync(marker);
  fixture("1.2.4");
  badProbe=true;
  await assert.rejects(installer.install(),/校验失败/);
  badProbe=false;
  assert.equal(await installer.installed(),old);
  assert.deepEqual(fs.readFileSync(marker),previous);
  assert.deepEqual(entries(),[".opencode.json",name]);
  fs.writeFileSync(installer.executable(),"BAD:"+old);
  const probes=runs.length;
  assert.equal(await installer.installed(),null);
  assert.equal(runs.length,probes);
  await assert.rejects(installer.install(),/未受管理/);
  assert.equal(fs.readFileSync(installer.executable(),"utf8"),"BAD:"+old);
});
test("only typed receipt fields and the matching registry distribution are accepted",async()=>{
  const valid=meta.dist;
  for(const invalid of [null,[],{...valid,integrity:[valid.integrity]}]) {
    meta.dist=invalid;
    await assert.rejects(installer.install(),/校验失败/);
  }
  meta.dist=valid;
  await installer.install();
  const file=path.join(installer.binDir(),".opencode.json");
  const receipt=JSON.parse(fs.readFileSync(file,"utf8"));
  for(const key of ["version","sha256","size"]) {
    fs.writeFileSync(file,JSON.stringify({...receipt,[key]:[receipt[key]]}));
    assert.equal(await installer.installed(),null);
    await assert.rejects(installer.install(),/未受管理/);
  }
  assert.equal(runs.length,2);
});
test("installation never overwrites an existing unmanaged file, and cancellation clears temporary data",async()=>{
  const dir=installer.binDir();
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  fs.writeFileSync(installer.executable(),"untouched");
  await assert.rejects(installer.install(),/未受管理/);
  assert.equal(calls.length,0);
  assert.equal(fs.readFileSync(installer.executable(),"utf8"),"untouched");
  fs.unlinkSync(installer.executable());
  for (const stage of ["download","extract","install"]) {
    const controller=new AbortController();
    await assert.rejects(installer.install({signal:controller.signal,onProgress:e=>{
      if (e.stage===stage) controller.abort();
    }}),/已取消/);
    assert.deepEqual(entries(),[]);
  }
  const lock=path.join(dir,".opencode-install");
  fs.mkdirSync(lock);
  await assert.rejects(installer.install(),/进行中/);
  assert.ok(fs.existsSync(lock));
});
