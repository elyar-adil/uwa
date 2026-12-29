// Called before the normal scoped-peer scenario, using its actual disposable
// node A. No actual maintenance runtime exchange, third-party host or real Bot.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{fork}=require("node:child_process"),{randomUUID,createHash}=require("node:crypto");
module.exports=async function fixture({a,owner,cli,wait,dir}){
  const runtime=require("../remote-daemon.cjs").runtimeFingerprint(),nodeId=a.binding.nodeId;
  const pin=require("../service.cjs").service("server.lookup",{target:a.ssh,nodeId});
  const clients=[0,1].map(()=>fork(path.join(__dirname,"maintenance-channel-client.cjs"),[],{stdio:["ignore","ignore","ignore","ipc"]}));
  function req(client,method,data={},drop=false){
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      const timer=setTimeout(()=>{client.off("message",read);reject(Error("Fixture channel timeout"))},30000);
      function read(r){if(r.id!==id)return;clearTimeout(timer);client.off("message",read);resolve(r);}
      client.on("message",read);client.send({id,pin,method,data,drop});
    });
  }
  const admin=(...args)=>owner("a","maintenance",...args);
  const exact=["--node",nodeId,"--runtime",runtime];
  const payload={binding:a.binding,id:a.primaryId,botId:a.botId};
  const fail=(fn,re)=>assert.throws(fn,e=>re.test(e.stdout?.toString()||"")||re.test(String(e)));
  let epoch;
  try{
    const before=await Promise.all(clients.map(c=>req(c,"server.status")));
    assert(before.every(r=>r.proofs===1&&r.value.admissionSealed===false));
    // Real queue accepted before seal; worker holds pending/running state.
    const first=await req(clients[0],"primary.queueEnqueue",{...payload,key:"maintenance-before",body:"MAINT_HOLD"});
    assert(first.value.id);
    await wait(()=>fs.existsSync(path.join(a.binding.root,"maintenance-hold")));
    fail(()=>admin("seal",...exact,"--key","busy-seal"),/Maintenance admission busy/);
    const stopping=await req(clients[1],"primary.queueStop",{...payload,queueId:first.value.id});
    assert(["cancelling","cancelled"].includes(stopping.value.state));
    await wait(()=>{const s=admin("status");return Object.values(s.blockers).every(n=>n===0)&&s});
    assert((await req(clients[0],"primary.queueResume",payload)).value.resumed);
    const lingering=await req(clients[0],"primary.queueEnqueue",{...payload,key:"maintenance-group",body:"MAINT_GROUP"});
    assert(lingering.value.id);
    await wait(()=>fs.existsSync(path.join(a.binding.root,"group-held")));
    await wait(()=>{const s=admin("status");return s.blockers.tasks===0&&s.blockers.managedProviderGroups===1;});
    fail(()=>admin("seal",...exact,"--key","group-blocks-seal"),/managedProviderGroups/);
    const groupScope={nodeId,runtime};
    const beforeGroup=(await req(clients[1],"maintenance.providerGroupRecheck",groupScope)).value;
    assert.equal(beforeGroup.blockers.managedProviderGroups,1);
    // Real Server restart does not forget its terminal task's live group.
    const beforeGroupRestart=cli("service","status","--ssh",a.ssh);
    assert(cli("service","stop","--ssh",a.ssh).stopped);
    await wait(()=>!fs.existsSync(path.join(dir,"a",".uwa","service","daemon.json")));
    const fresh=cli("service","start","--ssh",a.ssh);assert.notEqual(beforeGroupRestart.pid,fresh.pid);
    assert.equal((await req(clients[0],"maintenance.providerGroupRecheck",groupScope)).value.blockers.managedProviderGroups,1);
    fs.writeFileSync(path.join(a.binding.root,"group-release"),"1");
    await wait(()=>admin("provider-recheck",...exact).blockers.managedProviderGroups===0);
    assert.equal((await req(clients[1],"maintenance.providerGroupRecheck",groupScope)).value.blockers.managedProviderGroups,0);
    // Explicit-effort OpenCode version probe is a separate actual process
    // group on the installed remote node; its successful provider task does
    // not erase the probe's lingering descendant.
    const aHome=path.join(dir,"a"),probeHeld=path.join(aHome,"probe-held"),probeRelease=path.join(aHome,"probe-release");
    fs.writeFileSync(path.join(aHome,"probe-enable"),"1");
    const probed=owner("a","bot","start",a.botId,"--root",a.binding.root,"--prompt","MAINT_PROBE",
      "--model","fixture/model","--effort","high","--background","--key","maintenance-version-probe");
    assert(probed.id);
    await wait(()=>{
      const state=owner("a","task","get",probed.id).state;
      if(["failed","cancelled","unknown"].includes(state))throw Error("Actual probe fixture provider did not complete: "+state);
      return fs.existsSync(probeHeld)&&state==="completed"&&admin("status").blockers.tasks===0&&admin("status").blockers.managedProviderGroups===1;
    });
    assert.equal((await req(clients[1],"maintenance.providerGroupRecheck",groupScope)).value.blockers.managedProviderGroups,1);
    fs.writeFileSync(probeRelease,"1");await wait(()=>admin("provider-recheck",...exact).blockers.managedProviderGroups===0);
    assert.equal((await req(clients[0],"maintenance.providerGroupRecheck",groupScope)).value.blockers.managedProviderGroups,0);
    fs.unlinkSync(path.join(aHome,"probe-enable"));console.log("PASS actual installed SSH version probe and signed owner group retirement");

    // Actual installed remote worker job completes its approved check while
    // that check's group remains active, retaining the authenticated blocker.
    const verifyHeld=path.join(aHome,"verification-held"),verifyRelease=path.join(aHome,"verification-release");
    const verifyChild=`const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(verifyHeld)},String(process.pid));
      const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(verifyRelease)})){clearInterval(timer);process.exit(0);}},20);`;
    const argv=["node","-e",`require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(verifyChild)}],{stdio:"ignore"}).unref();`];
    const job=owner("a","worker","start","--job-json",JSON.stringify({id:"maintenance-remote-check",recipientId:a.botId,
      root:a.binding.root,base:a.binding.base,body:"MAINT_VERIFY",checkArgv:argv}));
    assert.equal(job.id,"maintenance-remote-check");
    await wait(()=>{
      const current=owner("a","worker","get",job.id);
      if(["failed","cancelled","unknown"].includes(current.state))throw Error("Remote verification fixture job did not complete: "+JSON.stringify({state:current.state,error:current.error,result:current.result?.checkExitCode}));
      return fs.existsSync(verifyHeld)&&current.state==="completed"&&admin("status").blockers.managedProviderGroups===1;
    });
    assert.equal((await req(clients[1],"maintenance.providerGroupRecheck",groupScope)).value.blockers.managedProviderGroups,1);
    fs.writeFileSync(verifyRelease,"1");await wait(()=>admin("provider-recheck",...exact).blockers.managedProviderGroups===0);
    assert.equal((await req(clients[0],"maintenance.providerGroupRecheck",groupScope)).value.blockers.managedProviderGroups,0);
    console.log("PASS actual installed SSH version probe and remote verification group lifetime, signed owner rechecks before/after real exit");
    // The first accepted create reply is intentionally dropped AFTER actual
    // remote acceptance. A different previously authenticated client can
    // recover the same request key while sealed, without mutation.
    const make={...payload,key:"maintenance-lost-create"};
    const dropped=await req(clients[0],"primary.desktopTaskCreate",make,true);
    assert(dropped.dropped&&dropped.proofs===1);
    const observed=(await req(clients[1],"primary.desktopCatalog",{binding:a.binding})).value;
    const prior=observed.bots.find(b=>b.id===a.botId).tasks;
    assert.equal(prior.length,1);
    const s=admin("seal",...exact,"--key","maintenance-seal-one");epoch=s.epoch.id;
    assert(s.admissionSealed&&!s.quiescenceVerified&&!s.upgradeSupported);
    const stateFile=path.join(dir,"a",".uwa","service","state.sqlite");
    const digest=()=>createHash("sha256").update(fs.readFileSync(stateFile)).digest("hex");
    const sealedHash=digest();
    assert.equal(admin("seal",...exact,"--key","maintenance-seal-one").epoch.id,epoch);
    const during=await Promise.all(clients.map(c=>req(c,"server.status")));
    assert(during.every(r=>r.proofs===1&&r.value.admissionSealed===true&&r.value.maintenanceEpoch===epoch));
    const recovered=await req(clients[1],"primary.desktopTaskCreate",make);
    assert.equal(recovered.value.id,prior[0].id);assert.equal(recovered.proofs,1);
    // The same completed/cancelled enqueue key can be reconciled via its
    // existing durable row; it cannot create a second provider execution.
    const old=await req(clients[0],"primary.queueEnqueue",{...payload,key:"maintenance-before",body:"MAINT_HOLD"});
    assert.equal(old.value.id,first.value.id);assert.equal(old.value.state,"cancelled");
    const rejected=await Promise.all([
      req(clients[0],"primary.queueEnqueue",{...payload,key:"maintenance-denied",body:"NEVER_EXECUTE"}),
      req(clients[1],"primary.desktopTaskCreate",{...payload,key:"maintenance-new-create"})
    ]);
    assert(rejected.every(r=>r.proofs===1&&r.uncertain&&/admission sealed/.test(r.error)));
    fail(()=>owner("a","bot","create","--name","FenceDenied","--engine","opencode"),/admission sealed/);
    fail(()=>owner("a","bot","start",a.botId,"--root",a.binding.root,"--prompt","NEVER_EXECUTE","--background","--key","fence-denied-cli"),/admission sealed/);
    fail(()=>admin("release",randomUUID(),...exact),/Exact maintenance epoch/);
    assert(admin("status").admissionSealed);
    const afterRead=(await req(clients[0],"primary.desktopCatalog",{binding:a.binding})).value;
    assert.deepEqual(afterRead,observed);
    const beforeRestart=cli("service","status","--ssh",a.ssh);
    assert(cli("service","stop","--ssh",a.ssh).stopped);
    await wait(()=>!fs.existsSync(path.join(dir,"a",".uwa","service","daemon.json")));
    const afterRestart=cli("service","start","--ssh",a.ssh);
    assert.notEqual(beforeRestart.pid,afterRestart.pid);
    assert.equal(admin("status").epoch.id,epoch,"same durable epoch survives explicit daemon restart");
    const restarted=await req(clients[0],"server.status");
    assert(restarted.value.admissionSealed&&restarted.value.maintenanceEpoch===epoch);
    const stillDenied=await req(clients[1],"primary.desktopTaskCreate",{...payload,key:"post-restart-denied"});
    assert(stillDenied.uncertain&&/admission sealed/.test(stillDenied.error));
    assert.equal(digest(),sealedHash,"all queries, exact replays and rejected mutations leave sealed SQLite bytes unchanged");
    const released=admin("release",epoch,...exact);assert(!released.admissionSealed);
    assert(!admin("seal",...exact,"--key","maintenance-seal-one").admissionSealed,"stale seal key never creates new epoch");
    const second=admin("seal",...exact,"--key","maintenance-seal-two");
    assert(second.admissionSealed&&second.epoch.id!==epoch);
    admin("release",epoch,...exact);
    assert.equal(admin("status").epoch.id,second.epoch.id,"old release never thaws newer epoch");
    admin("release",second.epoch.id,...exact);
    epoch=null;
    const again=await req(clients[1],"primary.desktopTaskCreate",{...payload,key:"maintenance-new-create"});
    assert(again.value.id&&again.value.id!==recovered.value.id&&again.proofs===1);
    assert(!admin("status").admissionSealed);
    // Idempotent explicit resume before returning to the normal peer fixture.
    assert((await req(clients[0],"primary.queueResume",payload)).value.resumed);
    console.log("PASS real preauthenticated dual SSH + direct owner admission fence, busy refusal, lost accepted IPC recovery, exact epoch release, daemon restart durability and stale-key/tombstone safety");
  }finally{
    // No silent release on a failure. Fixture cleanup may stop its own
    // disposable daemon; never thaw uncertain state on a real host.
    for(const client of clients)if(client.connected)client.send({stop:true});
  }
};
