const assert=require("node:assert/strict"),test=require("node:test"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {spawnSync}=require("node:child_process");
const {DatabaseSync}=require("node:sqlite");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function wait(fn){for(let i=0;i<350;i++){const value=fn();if(value)return value;await sleep(40);}throw Error("Fixture evidence did not arrive");}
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
  const aux=(id,kind)=>{const db=new DatabaseSync(path.join(dir,"state.sqlite"),{readOnly:true});
    try{return db.prepare("SELECT * FROM managed_auxiliary_groups WHERE taskId=? AND kind=?").get(id,kind);}finally{db.close();}};
  const absent=pid=>{try{process.kill(-pid,0);return false;}catch(e){return e.code==="ESRCH";}};
  const releases=[release];
  let daemonStarted=false;
  const ownerCli=(...args)=>{
    const r=spawnSync(process.execPath,[path.join(__dirname,"..","cli.cjs"),...args],{encoding:"utf8",timeout:12000});
    assert.equal(r.status,0,r.stderr+r.stdout);return JSON.parse(r.stdout);
  };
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
    // Real local OpenCode explicit-effort version command has its own
    // group lease distinct from the actual provider run.
    const openCode=path.join(temp,"opencode");
    fs.writeFileSync(openCode,'#!/usr/bin/env node\n'+`
      const {spawn}=require("node:child_process");
      if(process.argv.includes("--version")){
        const c=spawn(process.execPath,["-e",${JSON.stringify(descendant)}],{stdio:"ignore"});c.unref();
        if(process.env.FIXTURE_PROBE_HOLD==="1")setInterval(()=>{},1000);
        else console.log("2.0.0");
      }else{
        process.stdin.resume();process.stdin.on("end",()=>console.log(JSON.stringify({type:"text",part:{text:"worker fixture"}})));
      }`,{mode:0o700});
    const openBot=service("bot.create",{name:"Probe",agent:"opencode"});
    function probePaths(name){
      const held=path.join(temp,name+"-held"),release=path.join(temp,name+"-release");releases.push(release);
      process.env.FIXTURE_HELD=held;process.env.FIXTURE_RELEASE=release;return {held,release};
    }
    const runProbe=()=>trackedRun({root:temp,botId:openBot.id,agent:"opencode",model:"fixture/model",effort:"high",prompt:"test probe"},()=>{},runBot);
    const version=probePaths("version"),probe=runProbe();
    await wait(()=>fs.existsSync(version.held)&&probe.committed);
    const probeRow=aux(probe.id,"version-probe");
    assert.equal(probeRow.leaderClosed,1);assert.equal(probeRow.drained,0);assert.equal(lease(probe.id).drained,1);
    assert.equal(check().blockers.managedProviderGroups,1);
    fs.writeFileSync(version.release,"go");await wait(()=>absent(probeRow.pid));
    assert.equal(check().blockers.managedProviderGroups,0);

    const cancelled=probePaths("cancel");process.env.FIXTURE_PROBE_HOLD="1";
    const cancelledProbe=runProbe();await wait(()=>fs.existsSync(cancelled.held));
    cancelledProbe.kill();await wait(()=>cancelledProbe.committed&&aux(cancelledProbe.id,"version-probe")?.leaderClosed);
    const cancelRow=aux(cancelledProbe.id,"version-probe");assert.equal(cancelRow.drained,0);assert.equal(lease(cancelledProbe.id),undefined,"cancelled probe never launched provider");
    assert.equal(check().blockers.managedProviderGroups,1);
    fs.writeFileSync(cancelled.release,"go");await wait(()=>absent(cancelRow.pid));assert.equal(check().blockers.managedProviderGroups,0);
    delete process.env.FIXTURE_PROBE_HOLD;

    // Full tracked local delegation using owner-approved argv and actual
    // native subprocess. Its check returns zero while a same-group child
    // remains. The delegated diff logic and parent task must still settle.
    const repo=path.join(temp,"repo");fs.mkdirSync(repo);
    for(const args of [["init","-q"],["-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base"]]){
      const r=spawnSync("git",args,{cwd:repo,encoding:"utf8"});assert.equal(r.status,0,r.stderr);
    }
    const vHeld=path.join(temp,"verify-held"),vRelease=path.join(temp,"verify-release");releases.push(vRelease);
    const verifierChild=`const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(vHeld)},String(process.pid));const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(vRelease)})){clearInterval(timer);process.exit(0);}},20);`;
    const verifyArgv=[process.execPath,"-e",`const c=require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(verifierChild)}],{stdio:"ignore"});c.unref();`];
    fs.writeFileSync(exe,'#!/usr/bin/env node\n'+`
      const {execFileSync}=require("node:child_process");
      process.stdin.resume();process.stdin.on("end",()=>{
        const cli=(...args)=>JSON.parse(execFileSync("uwa",args,{encoding:"utf8",timeout:15000}));
        const made=cli("delegate","create",${JSON.stringify(openBot.id)},"--body","Worker test","--key","verify-fixture","--check-json",${JSON.stringify(JSON.stringify(verifyArgv))});
        const done=cli("delegate","wait",made.id);
        if(done.state!=="completed" || done.result?.checkExitCode!==0)process.exit(2);
        console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"verified fixture"}}));
      });`,{mode:0o700});
    const delegated=trackedRun({root:repo,botId:bot.id,agent:"codex",prompt:"Delegate actual verification",allowDelegation:true,delegationCheck:verifyArgv},()=>{},runBot);
    await wait(()=>fs.existsSync(vHeld)&&delegated.committed);
    const verified=aux(delegated.id,"verification-command");
    assert.equal(verified.leaderClosed,1);assert.equal(verified.drained,0);
    assert.equal(status().blockers.tasks,0);assert.equal(status().blockers.delegations,0);
    assert.equal(check().blockers.managedProviderGroups,1);
    assert.throws(()=>service("maintenance.seal",{...scope,key:"verify-blocked"},admin),/managedProviderGroups/);
    fs.writeFileSync(vRelease,"go");await wait(()=>absent(verified.pid));
    assert.equal(check().blockers.managedProviderGroups,0);
    console.log("Actual version probe normal/cancelled and verification group leases retained through logical completion; no provider run after cancelled probe.");
    // Exercise the actual resident worker.start path, not a mocked record.
    const remoteHeld=path.join(temp,"remote-verify-held"),remoteRelease=path.join(temp,"remote-verify-release");releases.push(remoteRelease);
    const remoteChild=`const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(remoteHeld)},String(process.pid));const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(remoteRelease)})){clearInterval(timer);process.exit(0);}},20);`;
    const remoteCheck=[process.execPath,"-e",`const c=require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(remoteChild)}],{stdio:"ignore"});c.unref();`];
    const base=spawnSync("git",["rev-parse","HEAD"],{cwd:repo,encoding:"utf8"}).stdout.trim();assert.match(base,/^[a-f0-9]{40}$/);
    ownerCli("service","start");daemonStarted=true;const job=ownerCli("worker","start","--job-json",JSON.stringify({id:"verification-remote-fixture",recipientId:openBot.id,root:repo,base,body:"Remote worker fixture",checkArgv:remoteCheck}));
    assert.equal(job.id,"verification-remote-fixture");
    const finished=await wait(()=>{const job=service("worker.get",{id:"verification-remote-fixture"});return job.state==="completed"&&job;});
    assert.equal(finished.result.checkExitCode,0);await wait(()=>fs.existsSync(remoteHeld));
    const remoteLease=aux(finished.childTaskId,"remote-verification-command");
    assert.equal(remoteLease.operationId,job.id);assert.equal(remoteLease.leaderClosed,1);assert.equal(remoteLease.drained,0);
    assert.equal(status().blockers.workers,0);assert.equal(check().blockers.managedProviderGroups,1);
    assert.throws(()=>service("maintenance.seal",{...scope,key:"remote-verify-blocked"},admin),/managedProviderGroups/);
    fs.writeFileSync(remoteRelease,"go");await wait(()=>absent(remoteLease.pid));assert.equal(check().blockers.managedProviderGroups,0);
    ownerCli("service","stop");daemonStarted=false;
    const seal=service("maintenance.seal",{...scope,key:"clear"},admin);
    assert.equal(seal.admissionSealed,true);assert.equal(seal.quiescenceVerified,false);assert.equal(seal.upgradeSupported,false);
    assert.throws(()=>check(),/Release exact maintenance epoch/);
    service("maintenance.release",{...scope,id:seal.epoch.id},admin);
    console.log("Actual Linux provider group blocked seal after leader terminal; owner recheck retired only after real absence.");
  }finally{
    for(const marker of releases)fs.writeFileSync(marker,"go");await sleep(150);
    if(daemonStarted){try{ownerCli("service","stop");}catch{}}
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
if(process.argv.includes("--fixture"))exercise().catch(e=>{console.error(e);process.exitCode=1;});
else test("actual managed Linux provider group admission evidence",{skip:process.platform!=="linux",timeout:55000},()=>{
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
  const r=spawnSync("python3",["-c",py,process.execPath,__filename,"--fixture"],{encoding:"utf8",timeout:50000});
  assert.equal(r.status,0,String(r.error||"")+"\n"+r.stdout+"\n"+r.stderr);
  assert.match(r.stdout,/Actual Linux provider group blocked seal/);
});
