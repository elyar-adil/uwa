// Isolated user paths, fixed registry fixtures, fake npm. No SSH or provider is invoked.
const {test,beforeEach,afterEach}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os"),cp=require("node:child_process");
const {setTimeout:pause}=require("node:timers/promises");
const {request,command}=require("../backend.cjs");
const installer=require("../open-code-install.cjs");
const win=process.platform==="win32",oldPath=process.env.PATH,python=win?"python":"python3";
const pythonPath=cp.spawnSync(python,["-c","import sys;print(sys.executable)"],{encoding:"utf8",windowsHide:true}).stdout?.trim();
let root;
const op=(action,extra={})=>request({op:"engine."+action,agent:"opencode",root,...extra});
const write=(file,data)=>{fs.mkdirSync(path.dirname(file),{mode:0o700,recursive:true});fs.writeFileSync(file,data,{mode:0o700});};
async function done(job,agent="opencode"){
  for(let i=0;i<200;i++){
    const status=await op("progress",{job,agent});
    if(status.done)return status;
    await pause(20);
  }
  throw Error("progress timeout");
}
beforeEach(t=>{
  root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-engine-")));
  process.env.PATH=root;
  t.mock.method(os,"homedir",()=>root);
  t.mock.method(global,"fetch",async()=>{throw Error("Unexpected network access");});
});
afterEach(()=>{
  process.env.PATH=oldPath;
  fs.rmSync(root,{recursive:true,force:true,maxRetries:4});
});
test("workspace and relative PATH entries are never treated as installed engines",async()=>{
  const project=path.join(root,"project");
  write(path.join(project,win?"codex.cmd":"codex"),"should never run");
  process.env.PATH=[".", "project",root].join(path.delimiter);
  assert.deepEqual((await request({op:"info",root:project})).agents,[]);
  assert.equal((await op("inspect",{root:project,agent:"codex"})).source,"missing");
  process.env.PATH=project;
  assert.deepEqual((await request({op:"info",root:project})).agents,["codex"]);
});
test("managed OpenCode requires an exact confirmed host and workspace, runs once, and is found by a live backend",async t=>{
  let installed=false;
  const download=Promise.withResolvers(), resume=Promise.withResolvers();
  t.after(()=>resume.resolve());
  t.mock.method(installer,"estimate",async()=>({version:"1.10.0",downloadBytes:5555,installedBytes:7777}));
  t.mock.method(installer,"install",async({version,onProgress})=>{
    assert.equal(version,"1.10.0");
    onProgress({stage:"download",received:123,total:5555});
    download.resolve();
    await resume.promise;
    write(installer.executable(),"fixture");
    write(path.join(installer.binDir(),".opencode.json"),JSON.stringify({
      size:7,version,sha256:"a".repeat(64),package:"opencode-fixture"}));
    installed=version;
  });
  t.mock.method(installer,"installed",async()=>installed);
  const row=await op("check");
  assert.equal(row.source,"missing");
  assert.equal(row.downloadBytes,5555);
  assert.ok(row.ticket);
  const confirm={ticket:row.ticket,confirm:true};
  for(const override of [{confirm:false},{root:root+"/other"},{agent:"codex"},{target:"server"},{port:2222}]){
    await assert.rejects(op("apply",{...confirm,...override}),/重新检查/);
  }
  await assert.rejects(op("check",{agent:"toString"}),/未知引擎/);
  assert.equal(installed,false);
  const {job}=await op("apply",{...confirm,version:"8.0.0",path:"ignored",source:"npm"});
  await assert.rejects(op("apply",confirm),/重新检查/);
  await assert.rejects(op("progress",{job,root:"other"}),/过期/);
  await download.promise;
  assert.deepEqual(await op("progress",{job}),{stage:"download",received:123,total:5555});
  resume.resolve();
  const {result}=await done(job);
  assert.equal(result.version,"1.10.0");assert.equal(result.source,"uwa");
  assert.deepEqual((await request({op:"info",root})).agents,["opencode"]);
  const [bin,args]=command({root},true,["opencode","models"]);
  if(win)assert.ok(Buffer.from(args.at(-1),"base64").toString("utf16le").includes(installer.executable()));
  else assert.equal(bin,installer.executable());
  assert.equal((await op("check")).ticket,undefined);
});
test("npm packages use stable versions and existing global prefix only, detect changes and verify the exact result",async t=>{
  const prefix=path.join(root,"tools");
  const modules=path.join(prefix,win?"":"lib","node_modules");
  const folder=path.join(modules,"@openai","codex");
  const bin=win?prefix:path.join(prefix,"bin");
  const file=path.join(bin,win?"codex.cmd":"codex");
  const manifest=path.join(folder,"package.json");
  const js=path.join(folder,"bin","codex.js");
  process.env.PATH=bin;
  let version="1.9.0",next="1.10.0",updates=0;
  const updateManifest=()=>write(manifest,JSON.stringify({name:"@openai/codex",version,bin:{codex:"bin/codex.js"}}));
  write(js,"fixture");updateManifest();
  write(path.join(bin,win?"npm.cmd":"npm"),"fixture");
  if(win)write(file,'"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js"');
  else fs.symlinkSync(js,file);
  t.mock.method(global,"fetch",async url=>{
    assert.equal(url,"https://registry.npmjs.org/@openai/codex/latest");
    return Response.json({name:"@openai/codex",version:next});
  });
  t.mock.method(cp,"execFile",(file,args,opts,cb)=>{
    const cmd=win?Buffer.from(args.at(-1),"base64").toString("utf16le"):[file,...args].join(" ");
    assert.equal(opts.cwd,root);assert.equal(opts.windowsHide,true);
    if(cmd.includes("--version"))cb(null,"codex-cli "+version);
    else if(cmd.includes("root"))cb(null,modules);
    else{
      assert.ok(cmd.includes("--prefix")&&cmd.includes(prefix)&&cmd.includes("@openai/codex@1.10.0"));
      assert.ok(cmd.includes("https://registry.npmjs.org/"));
      assert.equal(opts.env.UWA_BOT_TOKEN,undefined);
      updates++;version="1.10.0";updateManifest();cb(null,"");
    }
    return {};
  });
  const agent="codex", check=()=>op("check",{agent});
  const row=await check();
  assert.equal(row.source,"npm");assert.ok(row.ticket);
  version="1.9.1";updateManifest();
  const rejected=await op("apply",{agent,ticket:row.ticket,confirm:true});
  assert.match((await done(rejected.job,agent)).error,/变化/);
  const fresh=await check();
  const accepted=await op("apply",{agent,ticket:fresh.ticket,confirm:true});
  assert.equal((await done(accepted.job,agent)).result.version,"1.10.0");
  assert.equal(updates,1);
  next="1.8.0";assert.equal((await check()).ticket,undefined);
  next="1.11.0";fs.unlinkSync(manifest);
  assert.equal((await check()).source,"manual");
  assert.equal((await check()).ticket,undefined);
});
test("bundled SSH worker executes over stdin after host policy and binding checks, without renderer code",{skip:!pythonPath},async t=>{
  let calls=0;
  const exec=cp.execFile;
  t.mock.method(cp,"execFile",(file,args,opts,cb)=>{
    calls++;
    assert.equal(file,"ssh");
    assert.ok(args.includes("-oStrictHostKeyChecking=yes"));
    assert.ok(args.includes("-oClearAllForwardings=yes"));
    assert.ok(args.join(" ").length<10000);
    const unquote=s=>s.slice(1,-1).replaceAll("'\\''","'");
    const run=unquote(args.at(-1).slice("sh -lc ".length));
    const source=unquote(run.slice("python3 -c ".length));
    return exec(pythonPath,["-c",source],{...opts,cwd:root,env:{...process.env,USERPROFILE:root,
      HOME:root,PATH:root,PYTHONUTF8:"1",PYTHONNOUSERSITE:"1"}},cb);
  });
  const target="fake@localhost";
  const result=await op("inspect",{target,"worker.py":"raise Exception('bad code')",argv:["fake"]});
  assert.deepEqual(result,{agent:"opencode",source:"missing",version:null,path:null});
  await assert.rejects(op("inspect",{target,binding:{nodeId:"mismatch",root}}),/node identity mismatch/);
  await assert.rejects(op("inspect",{target:"-invalid"}),/SSH/);
  assert.equal(calls,2);
});
