const assert=require("node:assert/strict"),test=require("node:test"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const {DatabaseSync}=require("node:sqlite");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){for(let i=0;i<150;i++){const value=fn();if(value)return value;await sleep(40);}throw Error("Fixture evidence did not arrive");}
async function exercise(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-provider-group-"));
  const dir=path.join(temp,"state"),release=path.join(temp,"release"),held=path.join(temp,"held");
  process.env.HOME=temp;process.env.UWA_STATE_DIR=dir;
  process.env.PATH=temp+path.delimiter+process.env.PATH;
  process.env.FIXTURE_RELEASE=release;process.env.FIXTURE_HELD=held;
  const exe=path.join(temp,"codex");
  const descendant=String.raw`const fs=require("node:fs");
    fs.writeFileSync(process.env.FIXTURE_HELD,String(process.pid));
    const timer=setInterval(()=>{if(fs.existsSync(process.env.FIXTURE_RELEASE)){clearInterval(timer);process.exit(0);}},20);`;
  fs.writeFileSync(exe, '#!/usr/bin/env node\n'+`
    const {spawn}=require("node:child_process");
    let input="";process.stdin.on("data",b=>input+=b);
    process.stdin.on("end",()=>{
      if(input.includes("HOLD_GROUP")){
        const c=spawn(process.execPath,["-e",${JSON.stringify(descendant)}],{stdio:"ignore"});c.unref();
      }
      console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"fixture"}}));
    });`,{mode:0o700});
  const {service,trackedRun}=require("../service.cjs"),{runBot}=require("../bots.cjs");
  const admin={maintenanceOwner:true},status=()=>service("maintenance.status",{},admin);
  const {nodeId,runtime}=status(),scope={nodeId,runtime};
  const check=()=>service("maintenance.providerGroupRecheck",scope,admin);
  const bot=service("bot.create",{name:"Fixture",agent:"codex"});
  const run=prompt=>trackedRun({root:temp,botId:bot.id,agent:"codex",prompt},()=>{},runBot);
  const lease=id=>{const db=new DatabaseSync(path.join(dir,"state.sqlite"),{readOnly:true});
    try{return db.prepare("SELECT * FROM managed_provider_groups WHERE taskId=?").get(id);}finally{db.close();}};
  try{
    const quick=run("CLEAN_GROUP");
    await wait(()=>quick.committed);
    assert.equal(lease(quick.id).leaderClosed,1);assert.equal(lease(quick.id).drained,1);
    const handle=run("HOLD_GROUP");const observed=lease(handle.id);assert.equal(observed.drained,0);assert.match(observed.startTicks,/^\d+$/);
    await wait(()=>fs.existsSync(held)&&handle.committed);
    assert.equal(lease(handle.id).leaderClosed,1);assert.equal(status().blockers.tasks,0);
    assert.equal(status().blockers.managedProviderGroups,1);
    assert.throws(()=>service("maintenance.seal",{...scope,key:"blocked"},admin),/Maintenance admission busy/);
    assert.throws(()=>service("maintenance.providerGroupRecheck",scope,{}),/Explicit local owner/);
    assert.throws(()=>service("maintenance.providerGroupRecheck",scope,{...admin,credential:"fixture"}),/Bot credential/);
    assert.throws(()=>service("maintenance.providerGroupRecheck",{...scope,nodeId:"different"},admin),/Exact maintenance node/);
    assert.equal(check().blockers.managedProviderGroups,1);
    fs.writeFileSync(release,"go");
    await wait(()=>{try{process.kill(-observed.pid,0);return false;}catch(e){return e.code==="ESRCH";}});
    assert.equal(status().blockers.managedProviderGroups,1,"absence alone is not a committed recheck");
    const alter=(field,value)=>{
      assert(["bootId","scope","leaderClosed"].includes(field));
      const db=new DatabaseSync(path.join(dir,"state.sqlite"));
      try{db.prepare("UPDATE managed_provider_groups SET "+field+"=? WHERE taskId=?").run(value,handle.id);}
      finally{db.close();}
    };
    alter("bootId","different-boot");assert.equal(check().blockers.managedProviderGroups,1);alter("bootId",observed.bootId);
    alter("scope","different-process-namespace");assert.equal(check().blockers.managedProviderGroups,1);alter("scope",observed.scope);
    alter("leaderClosed",0);assert.equal(check().blockers.managedProviderGroups,1);alter("leaderClosed",1);
    assert.equal(check().blockers.managedProviderGroups,0);assert.equal(check().blockers.managedProviderGroups,0);
    // A new owner CLI process reads the durable retirement rather than
    // a process-local in-memory flag, and exact scope is mandatory.
    const cli=spawnSync(process.execPath,[path.join(__dirname,"..","cli.cjs"),"maintenance","provider-recheck","--node",nodeId,"--runtime",runtime],{encoding:"utf8"});
    assert.equal(cli.status,0,cli.stderr);assert.equal(JSON.parse(cli.stdout).blockers.managedProviderGroups,0);
    // Actual async ENOENT error+close with no PID is closed, not mistaken
    // for a spawned group. PATH is limited to this disposable directory.
    const priorPath=process.env.PATH;
    fs.unlinkSync(exe);process.env.PATH=temp;
    try{
      const missing=run("MISSING_EXE");await wait(()=>missing.committed);
      const row=lease(missing.id);assert.equal(row.pid,null);assert.equal(row.leaderClosed,1);assert.equal(row.drained,1);
    }finally{process.env.PATH=priorPath;}
    const seal=service("maintenance.seal",{...scope,key:"clear"},admin);
    assert.equal(seal.admissionSealed,true);assert.equal(seal.quiescenceVerified,false);assert.equal(seal.upgradeSupported,false);
    assert.throws(()=>check(),/Release exact maintenance epoch/);
    service("maintenance.release",{...scope,id:seal.epoch.id},admin);
    console.log("Actual Linux provider group blocked seal after leader terminal; owner recheck retired only after real absence.");
  }finally{
    fs.writeFileSync(release,"go");await sleep(100);
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
if(process.argv.includes("--fixture"))exercise().catch(e=>{console.error(e);process.exitCode=1;});
else test("actual managed Linux provider group admission evidence",{skip:process.platform!=="linux",timeout:20000},()=>{
  // A disposable subreaper reaps only its own descendant fixture. Container
  // PID 1 may otherwise retain dead orphans indefinitely.
  const py=String.raw`
import ctypes, os, subprocess, sys, time
if ctypes.CDLL(None).prctl(36,1,0,0,0)!=0: raise RuntimeError("subreaper unavailable")
p=subprocess.Popen(sys.argv[1:])
while True:
  status=p.poll()
  if status is not None: break
  try:
    while True:
      pid,st=os.waitpid(-1,os.WNOHANG)
      if pid==0: break
      if pid==p.pid: p.returncode=os.waitstatus_to_exitcode(st);break
  except ChildProcessError: pass
  time.sleep(.01)
sys.exit(p.returncode)
`;
  const r=spawnSync("python3",["-c",py,process.execPath,__filename,"--fixture"],{encoding:"utf8",timeout:16000});
  assert.equal(r.status,0,String(r.error||"")+"\n"+r.stdout+"\n"+r.stderr);
  assert.match(r.stdout,/Actual Linux provider group blocked seal/);
});
