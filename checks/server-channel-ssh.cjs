// Real disposable SSH fixture; no actual model provider or user host is used.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync,spawnSync}=require("node:child_process");
const {performance}=require("node:perf_hooks"),{DatabaseSync}=require("node:sqlite");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),{service}=require("../service.cjs");
const f=JSON.parse(fs.readFileSync(process.argv[2])),dir=f.dir,config={target:"uwa-ci",root:f.root,binding:f.binding};
const endpoint={target:"uwa-ci",port:"",nodeId:f.binding.nodeId},expectedKey=JSON.parse(fs.readFileSync(path.join(dir,"receiver-key.json")));
const caseName=name=>{process.env.UWA_CHANNEL_CASE=name;};
const events=()=>fs.existsSync(path.join(dir,"channel-events.jsonl"))?fs.readFileSync(path.join(dir,"channel-events.jsonl"),"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
const count=(scenario,type)=>events().filter(x=>x.scenario===scenario&&x.type===type).length;
const call=(op,extra={})=>backend.request({...config,op,...extra});
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[path.resolve(__dirname,"../cli.cjs"),...args],{encoding:"utf8",timeout:60000}));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(fn,limit=25000){
  const until=Date.now()+limit;
  while(Date.now()<until){const value=await fn();if(value)return value;await pause(200);}
  throw Error("Timed out waiting for actual remote state");
}
const nothingSent=scenario=>{
  assert(count(scenario,"greeting")>=1,scenario+" no attempted handshake");
  assert.equal(count(scenario,"frame"),0,scenario+" sent data before verification");
  assert.equal(count(scenario,"legacy"),0,scenario+" unsafe legacy downgrade");
};
(async()=>{
  caseName("legacy");
  const before=performance.now();
  for(let i=0;i<4;i++)assert((await call("remotePrimaryCatalog")).bots.some(b=>b.primaryId===f.primaryId));
  const legacyMs=Math.round(performance.now()-before);
  assert.equal(count("legacy","legacy"),4);
  caseName("setup");
  assert.equal((await call("remoteServerStatus")).state,"setup");
  await assert.rejects(call("remoteServerInstall",{authorized:false}),/authorization/);
  const startedAgain=await call("remoteServerInstall",{authorized:true});
  assert.equal(startedAgain.installed,false);
  const wrongBinding={...config,binding:{...f.binding,nodeId:f.node2}};
  await assert.rejects(backend.request({...wrongBinding,op:"remoteServerInstall",authorized:true}),/node changed before installation/);
  const unbound={...config,binding:null};
  await assert.rejects(backend.request({...unbound,op:"remoteServerInstall",authorized:true}),/node changed before installation/);
  caseName("trust");
  await assert.rejects(call("remoteServerTrust",{fingerprint:"0".repeat(64)}),/fingerprint required/);
  assert.equal(service("server.lookup",endpoint),null);
  const enrolled=await call("remoteServerTrust",{fingerprint:expectedKey.fingerprint});
  assert.equal(enrolled.state,"ready");assert.equal(enrolled.pin.fingerprint,expectedKey.fingerprint);
  assert.equal(enrolled.status.daemon,"running");assert.equal(enrolled.protocol,1);
  const pin=service("server.lookup",endpoint);
  assert.equal(pin.publicKey,expectedKey.publicKey);
  await assert.rejects(call("remoteServerInstall",{authorized:true}),/paired servers/);
  // Local read recovery guard is shared by Electron/Tauri backend. Refuse
  // stale owner pin, runtime or a mutation before any SSH connection/frame.
  const expectedServer={...enrolled.pin,runtime:enrolled.status.runtime},guard={serverRequired:true,expectedServer};
  channel.closeAll();caseName("stale-recovery");
  for(const bad of [{...expectedServer,fingerprint:"0".repeat(64)},{...expectedServer,created:expectedServer.created-1},{...expectedServer,runtime:"0".repeat(64)}]){
    await assert.rejects(call("remoteServerStatus",{...guard,expectedServer:bad}),/Expected current Server/);
    await assert.rejects(call("remotePrimaryCatalog",{...guard,expectedServer:bad}),/Expected current Server/);
    await assert.rejects(call("remotePrimaryView",{...guard,expectedServer:bad,primaryId:f.primaryId,botId:f.botId}),/Expected current Server/);
  }
  assert.throws(()=>call("remotePrimaryEnqueue",{...guard,primaryId:f.primaryId,botId:f.botId,requestKey:"must-not-send",body:"MUST_NOT_LEAVE"}),/restricted to recovery reads/);
  assert.equal(events().filter(e=>e.scenario==="stale-recovery").length,0);
  caseName("scoped-recovery");
  assert.equal((await call("remoteServerStatus",guard)).state,"ready");
  assert((await call("remotePrimaryCatalog",guard)).bots.some(b=>b.primaryId===f.primaryId));
  assert.equal((await call("remotePrimaryView",{...guard,primaryId:f.primaryId,botId:f.botId})).id,f.primaryId);
  await assert.rejects(backend.request({...config,binding:{...f.binding,base:"0".repeat(40)},op:"remotePrimaryView",...guard,primaryId:f.primaryId,botId:f.botId}),/SSH_RECOVERY_STOP:.*Git base or branch changed/);
  assert.equal(count("scoped-recovery","proof"),1);
  assert.equal(count("scoped-recovery","frame"),4);
  console.log("PASS exact pin/runtime recovery guard rejects stale pin before transport; existing exact scoped reads and Git rejection");
  channel.closeAll();
  caseName("persistent");
  const started=performance.now();
  for(let i=0;i<4;i++)assert((await call("remotePrimaryCatalog")).bots.some(b=>b.primaryId===f.primaryId));
  const persistentMs=Math.round(performance.now()-started);
  const multiplex=await Promise.all(Array.from({length:4},()=>call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId})));
  assert(multiplex.every(v=>v.id===f.primaryId));
  assert.equal(count("persistent","greeting"),1);assert.equal(count("persistent","proof"),1);
  assert.equal(count("persistent","frame"),8);assert.equal(count("persistent","legacy"),0);
  console.log("LOOPBACK BENCHMARK "+JSON.stringify({operations:4,legacyConnections:4,persistentConnections:1,legacyMs,persistentMs,multiplexedReads:4}));
  caseName("cli-batch");
  const batch=cli("server","batch","--requests-json",JSON.stringify([{method:"server.status",data:{}},{method:"primary.desktopCatalog",data:{binding:f.binding}}]),"--ssh","uwa-ci","--node",f.binding.nodeId);
  assert.equal(batch.connections,1);assert.equal(batch.authenticated,1);
  assert.equal(batch.results[0].daemon,"running");assert(batch.results[1].bots.some(b=>b.primaryId===f.primaryId));
  assert.equal(count("cli-batch","greeting"),1);assert.equal(count("cli-batch","frame"),2);
  caseName("unknown");
  channel.closeAll();
  fs.writeFileSync(path.join(dir,"channel-drop-unknown"),"drop");
  const send={primaryId:f.primaryId,botId:f.botId,body:"SERVER_HOLD",requestKey:"server-durable"};
  await assert.rejects(call("remotePrimaryEnqueue",send),/REMOTE_UNCONFIRMED/);
  assert.equal(count("unknown","greeting"),1);assert.equal(count("unknown","frame"),1);assert.equal(count("unknown","drop"),1);
  caseName("reconcile");
  const found=await wait(async()=>{
    const v=await call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId});
    return v.queue.find(q=>q.requestKey==="server-durable"&&q.state==="running"&&q.taskId);
  });
  const accepted=await call("remotePrimaryEnqueue",send);
  assert.equal(accepted.id,found.id);assert.equal(accepted.taskId,found.taskId);
  await wait(()=>fs.existsSync(path.join(f.root,"server-order"))&&fs.readFileSync(path.join(f.root,"server-order"),"utf8")==="start\n");
  // Three real pending requests belong to the same primary while the held
  // provider prevents dispatch. Independent encrypted channels race one CAS.
  caseName("rank-setup");
  const rankScope={binding:f.binding,id:f.primaryId,botId:f.botId};
  const rankRows=[];
  for(const marker of ["A","B","C"])rankRows.push(await call("remotePrimaryEnqueue",{primaryId:f.primaryId,botId:f.botId,body:"RANK_FIXTURE_"+marker,requestKey:"rank-fixture-"+marker}));
  const [ra,rb,rc]=rankRows;
  const rankView=()=>call("remotePrimaryView",{...guard,primaryId:f.primaryId,botId:f.botId});
  const rv=await rankView();assert(Number.isSafeInteger(rv.queueRevision));
  channel.closeAll();caseName("rank-race");
  const rq1=channel.createRequester(31),rq2=channel.createRequester(33),intent=(key,queueId,anchorId,expectedRevision,position="before")=>({...rankScope,key,queueId,anchorId,expectedRevision,position});
  const ia=intent("ssh-order:race-a",rc.id,ra.id,rv.queueRevision),ib=intent("ssh-order:race-b",rb.id,ra.id,rv.queueRevision);
  const race=await Promise.allSettled([rq1.request(pin,"primary.queueMove",ia),rq2.request(pin,"primary.queueMove",ib)]);
  assert.equal(race.filter(r=>r.status==="fulfilled").length,1);assert.equal(race.filter(r=>r.status==="rejected").length,1);
  assert.match(race.find(r=>r.status==="rejected").reason.message,/changed/);
  assert.equal(count("rank-race","proof"),2);assert.equal(count("rank-race","frame"),2);
  const winner=await rankView();assert.equal(winner.queueRevision,rv.queueRevision+1);
  assert.equal(winner.queue[0].id,found.id); // running item never moves
  const pending=winner.queue.filter(r=>r.state==="pending");
  const lost=intent("ssh-order:lost",pending.at(-1).id,pending[0].id,winner.queueRevision);
  const lostArgs={...guard,primaryId:f.primaryId,botId:f.botId,requestKey:lost.key,queueId:lost.queueId,anchorId:lost.anchorId,expectedRevision:lost.expectedRevision,position:lost.position};
  channel.closeAll();caseName("rank-lost");fs.writeFileSync(path.join(dir,"channel-drop-rank-lost"),"drop");
  await assert.rejects(call("remotePrimaryQueueMove",lostArgs),/REMOTE_UNCONFIRMED/);
  assert.equal(count("rank-lost","frame"),1);assert.equal(count("rank-lost","drop"),1);
  channel.closeAll();caseName("rank-receipt");
  const rankReceipt=await call("remotePrimaryQueueMutationReceipt",lostArgs);
  assert.equal(rankReceipt.resultRevision,winner.queueRevision+1);
  const projected=(await rankView()).queue;assert.deepEqual(projected.map(r=>r.id),rankReceipt.orderIds);
  const expectedOrder=projected.filter(r=>r.state==="pending").map(r=>r.body);
  assert.deepEqual(projected.filter(r=>r.state==="pending").map(r=>[r.id,r.requestKey,r.body,r.created]).sort(),rankRows.map(r=>[r.id,r.requestKey,r.body,r.created]).sort());
  await assert.rejects(call("remotePrimaryQueueMutationReceipt",{...lostArgs,position:"after"}),/key reused/);
  assert.equal(await call("remotePrimaryQueueMutationReceipt",{...lostArgs,requestKey:"ssh-order:missing"}),null);
  console.log("PASS two independently proved SSH owner channels: exactly one queue CAS, immutable rows, dropped-ACK read-only reconciliation");
  // The same real held provider isolates concurrent Edit/Delete CAS and lost
  // mutation ACKs from scheduling. Only the edited replacement may execute.
  caseName("change-setup");
  const put=marker=>call("remotePrimaryEnqueue",{primaryId:f.primaryId,botId:f.botId,body:"CHANGE_FIXTURE_"+marker,requestKey:"change-fixture-"+marker});
  const raceRow=await put("RACE"),editRow=await put("OLD"),deleteRow=await put("DELETE"),cv=await rankView();assert.equal(cv.queueChanges,true);
  const H=v=>require("node:crypto").createHash("sha256").update(v).digest("hex"),body="CHANGE_FIXTURE_EDITED";
  const mutation=(action,key,queueId,expectedRevision,body)=>({...rankScope,action,key,queueId,expectedRevision,...(action==="edit"?{body,bodyDigest:H(body)}:{})});
  channel.closeAll();caseName("change-race");
  const ce=mutation("edit","ssh-change:race-edit",raceRow.id,cv.queueRevision,"CHANGE_FIXTURE_RACE_EDIT"),cd=mutation("delete","ssh-change:race-delete",raceRow.id,cv.queueRevision);
  const changes=await Promise.allSettled([rq1.request(pin,"primary.queueEdit",ce),rq2.request(pin,"primary.queueDelete",cd)]);
  assert.equal(changes.filter(r=>r.status==="fulfilled").length,1);assert.match(changes.find(r=>r.status==="rejected").reason.message,/changed/);
  assert.equal(count("change-race","proof"),2);assert.equal(count("change-race","frame"),2);
  const won=changes.find(r=>r.status==="fulfilled").value;
  const args=(action,key,queueId,expectedRevision,body)=>({...guard,primaryId:f.primaryId,botId:f.botId,action,requestKey:key,queueId,expectedRevision,...(action==="edit"?{body}:{})});
  if(won.replacementId){const latest=await rankView();await call("remotePrimaryQueueDelete",args("delete","ssh-change:clean-race",won.replacementId,latest.queueRevision));}
  const ev=await rankView(),editArgs=args("edit","ssh-change:lost-edit",editRow.id,ev.queueRevision,body);
  channel.closeAll();caseName("edit-lost");fs.writeFileSync(path.join(dir,"channel-drop-edit-lost"),"drop");
  await assert.rejects(call("remotePrimaryQueueEdit",editArgs),/REMOTE_UNCONFIRMED/);assert.equal(count("edit-lost","frame"),1);assert.equal(count("edit-lost","drop"),1);
  channel.closeAll();caseName("edit-receipt");const editReceipt=await call("remotePrimaryQueueMutationReceipt",editArgs);
  assert.equal(editReceipt.resultRevision,ev.queueRevision+2);assert.equal(editReceipt.replacementKey,"ssh-replacement:lost-edit");assert(!Object.hasOwn(editReceipt,"body"));
  assert.deepEqual(editReceipt.orderIds,ev.queue.map(r=>r.id===editRow.id?editReceipt.replacementId:r.id));
  const oldEdit=await put("OLD");assert.deepEqual([oldEdit.id,oldEdit.body,oldEdit.requestKey,oldEdit.created,oldEdit.state],[editRow.id,editRow.body,editRow.requestKey,editRow.created,"withdrawn"]);
  await assert.rejects(call("remotePrimaryQueueMutationReceipt",{...editArgs,body:"MISMATCH"}),/key reused/);
  await assert.rejects(call("remotePrimaryQueueDelete",{...editArgs,action:"delete"}),/key reused/);
  const dv=await rankView(),delArgs=args("delete","ssh-change:lost-delete",deleteRow.id,dv.queueRevision);
  channel.closeAll();caseName("delete-lost");fs.writeFileSync(path.join(dir,"channel-drop-delete-lost"),"drop");
  await assert.rejects(call("remotePrimaryQueueDelete",delArgs),/REMOTE_UNCONFIRMED/);assert.equal(count("delete-lost","frame"),1);assert.equal(count("delete-lost","drop"),1);
  channel.closeAll();caseName("delete-receipt");const deleteReceipt=await call("remotePrimaryQueueMutationReceipt",delArgs);
  assert.equal(deleteReceipt.resultRevision,dv.queueRevision+1);assert.deepEqual(deleteReceipt.orderIds,dv.queue.map(r=>r.id).filter(id=>id!==deleteRow.id));
  const oldDelete=await put("DELETE");assert.deepEqual([oldDelete.id,oldDelete.body,oldDelete.requestKey,oldDelete.created,oldDelete.state],[deleteRow.id,deleteRow.body,deleteRow.requestKey,deleteRow.created,"withdrawn"]);
  console.log("PASS actual two SSH owner channels edit/delete CAS, immutable tombstones, exact lost-ACK bodyless reads");
  // Disconnect the authenticated transport entirely, not the resident
  // remote daemon. No query or GUI is necessary for task completion.
  channel.closeAll();
  fs.writeFileSync(path.join(f.root,"release-server"),"go");
  await wait(()=>fs.readFileSync(path.join(f.root,"server-order"),"utf8")==="start\ndone\n");
  await wait(()=>fs.existsSync(path.join(f.root,"rank-order"))&&fs.readFileSync(path.join(f.root,"rank-order"),"utf8").trim().split("\n").length===3);
  assert.deepEqual(fs.readFileSync(path.join(f.root,"rank-order"),"utf8").trim().split("\n"),expectedOrder);
  console.log("PASS ordered rank messages executed exactly three times in acknowledged order");
  caseName("after-disconnect");
  const finished=await wait(async()=>{
    const v=await call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId});
    return v.turns.find(t=>t.id===found.taskId&&t.state==="completed"&&t.result==="SERVER_REPLY");
  });
  assert.equal(finished.id,found.taskId);
  assert.equal(fs.readFileSync(path.join(f.root,"server-order"),"utf8"),"start\ndone\n");
  await wait(async()=>!(await rankView()).queue.length);
  assert.equal(fs.readFileSync(path.join(f.root,"change-order"),"utf8"),"CHANGE_FIXTURE_EDITED\n");
  channel.closeAll();caseName("rank-daemon-restart");
  const oldPid=cli("service","status","--ssh","uwa-ci").pid;assert(oldPid);
  cli("service","stop","--ssh","uwa-ci");
  const restarted=cli("service","start","--ssh","uwa-ci");assert(restarted.pid&&restarted.pid!==oldPid);
  caseName("rank-after-restart");
  assert.deepEqual(await call("remotePrimaryQueueMutationReceipt",lostArgs),rankReceipt);
  assert.equal(count("rank-after-restart","frame"),1);
  channel.closeAll();caseName("change-after-restart");
  assert.deepEqual(await call("remotePrimaryQueueMutationReceipt",editArgs),editReceipt);
  assert.deepEqual(await call("remotePrimaryQueueMutationReceipt",delArgs),deleteReceipt);
  assert.equal(count("change-after-restart","frame"),2);
  assert.equal(fs.readFileSync(path.join(f.root,"change-order"),"utf8"),"CHANGE_FIXTURE_EDITED\n");
  console.log("PASS actual remote daemon restart retains edit and delete receipts; only replacement provider launched once");
  assert.deepEqual(fs.readFileSync(path.join(f.root,"rank-order"),"utf8").trim().split("\n"),expectedOrder);
  console.log("PASS exact rank receipt survives actual SSH daemon restart, no repeated provider launch");
  channel.closeAll();
  caseName("read-reconnect");fs.writeFileSync(path.join(dir,"channel-drop-read-reconnect"),"drop");
  const read=await call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId});
  assert(read.turns.some(t=>t.id===found.taskId));
  assert.equal(count("read-reconnect","greeting"),2);assert.equal(count("read-reconnect","drop"),1);
  assert.equal(count("read-reconnect","frame"),2);
  channel.closeAll();
  // Use a smaller internal client budget only for the disposable test. The
  // real SSH bridge, crypto, independently pinned key and server cap are unchanged.
  const limited=channel.createRequester(3),taskData=key=>({binding:f.binding,id:f.primaryId,botId:f.botId,key});
  const taskCount=key=>{
    const db=new DatabaseSync(path.join(dir,"home",".uwa","service","state.sqlite"),{readOnly:true});
    try{db.exec("PRAGMA busy_timeout=3000");return db.prepare("SELECT COUNT(*) n FROM remote_task_sessions WHERE requestKey=?").get(key).n;}finally{db.close();}
  };
  caseName("budget-rollover");
  await limited.request(pin,"server.status",{});
  const hold=path.join(dir,"channel-hold-budget-rollover");fs.writeFileSync(hold,"3");
  // Two concurrent old reads reserve the last two frames. A concurrent new
  // mutation, not a replay, must wait for all old replies before rollover.
  const middle=limited.request(pin,"server.status",{});middle.catch(()=>{});
  const last=limited.request(pin,"server.status",{});last.catch(()=>{});
  const created=limited.request(pin,"primary.desktopTaskCreate",taskData("rollover-created"));created.catch(()=>{});
  await wait(()=>count("budget-rollover","hold")===1);
  await pause(150);
  assert.equal(count("budget-rollover","greeting"),1);assert.equal(count("budget-rollover","frame"),3);
  assert.equal(taskCount("rollover-created"),0);
  fs.unlinkSync(hold);
  assert.equal((await middle).nodeId,pin.nodeId);assert.equal((await last).nodeId,pin.nodeId);
  const newTask=await created;assert.equal(newTask.state,"created");assert.equal(taskCount("rollover-created"),1);
  assert.equal(count("budget-rollover","greeting"),2);assert.equal(count("budget-rollover","proof"),2);
  assert.equal(count("budget-rollover","frame"),4);assert.equal(count("budget-rollover","legacy"),0);
  channel.closeAll();
  caseName("budget-timeout");const blocked=channel.createRequester(2);
  await blocked.request(pin,"server.status",{});
  const blockedHold=path.join(dir,"channel-hold-budget-timeout");fs.writeFileSync(blockedHold,"2");
  const originalMutation=blocked.request(pin,"primary.desktopTaskCreate",taskData("rollover-old-unknown"));originalMutation.catch(()=>{});
  await wait(()=>count("budget-timeout","hold")===1);
  assert.equal(taskCount("rollover-old-unknown"),1);
  // Old mutation really committed but its reply is withheld until the actual
  // REQUEST_MS timer. New mutation must return known-not-submitted, not replay.
  const waiting=blocked.request(pin,"primary.desktopTaskCreate",taskData("rollover-never-submitted"));waiting.catch(()=>{});
  await pause(150);assert.equal(count("budget-timeout","greeting"),1);assert.equal(count("budget-timeout","frame"),2);
  const outcomes=await Promise.allSettled([originalMutation,waiting]);fs.unlinkSync(blockedHold);
  assert.equal(outcomes[0].status,"rejected");assert.equal(outcomes[0].reason.uncertain,true);
  assert.equal(outcomes[1].status,"rejected");assert.equal(outcomes[1].reason.notSubmitted,true);assert(!outcomes[1].reason.uncertain);
  assert.match(outcomes[1].reason.message,/new request was not submitted/);
  assert.equal(count("budget-timeout","greeting"),1);assert.equal(count("budget-timeout","frame"),2);
  assert.equal(taskCount("rollover-old-unknown"),1);assert.equal(taskCount("rollover-never-submitted"),0);
  caseName("after-budget-timeout");assert.equal((await blocked.request(pin,"server.status",{})).nodeId,pin.nodeId);
  assert.equal(count("after-budget-timeout","proof"),1);assert.equal(count("after-budget-timeout","frame"),1);
  assert.equal(taskCount("rollover-old-unknown"),1);assert.equal(taskCount("rollover-never-submitted"),0);
  console.log("PASS real SSH pre-submission frame rollover drains old response, independently proves fresh same pin, commits new mutation once; actual lost old mutation reply stays unknown and waiting mutation never sent");
  channel.closeAll();
  // A real, independently trusted SSH endpoint exposes the same Git path
  // and Bot ID. Changing the alias must not downgrade to one-shot RPC.
  const originalConfig=process.env.UWA_SSH_CONFIG;
  process.env.UWA_SSH_CONFIG=path.join(dir,"rebound-client");
  caseName("wrong-node");
  const forbidden={...send,body:"MUST_NOT_LEAVE",requestKey:"wrong-node"};
  await assert.rejects(call("remotePrimaryEnqueue",forbidden),/REMOTE_REJECTED/);
  nothingSent("wrong-node");
  channel.closeAll();
  caseName("wrong-node-status");
  const degraded=await call("remoteServerStatus");
  assert.equal(degraded.state,"degraded");assert.equal(degraded.required,true);
  nothingSent("wrong-node-status");
  channel.closeAll();
  process.env.UWA_SSH_CONFIG=originalConfig;
  const foreign=cli("session","primary",f.botId,"--root",f.root,"--ssh","uwa-ci-2","--node",f.node2);
  assert.equal(foreign.result.turns.length,0);assert.equal(foreign.result.messages.length,0);
  // A fixture wrong node even clones the public node ID; it still lacks
  // the independently pinned private signing key. Never send a body.
  const otherDb=new DatabaseSync(path.join(dir,"home2",".uwa","service","state.sqlite"));
  try{
    // This disposable node's actual daemon is still polling SQLite. Let its
    // short transaction finish, then change the two fixture identity records
    // atomically; never partially clone the public node ID. The signed
    // wrong-key refusal and no-application-frame assertions remain unchanged.
    otherDb.exec("PRAGMA busy_timeout=3000; BEGIN IMMEDIATE");
    otherDb.prepare("DELETE FROM server_identity").run();
    otherDb.prepare("UPDATE service_meta SET value=? WHERE key='nodeId'").run(f.binding.nodeId);
    otherDb.exec("COMMIT");
  }catch(error){try{otherDb.exec("ROLLBACK");}catch{}throw error;}
  finally{otherDb.close();}
  const otherKey=JSON.parse(execFileSync(process.execPath,[path.resolve(__dirname,"../cli.cjs"),"server","key"],{
    env:{...process.env,HOME:path.join(dir,"home2"),UWA_STATE_DIR:path.join(dir,"home2",".uwa","service")},encoding:"utf8"}));
  assert.notEqual(otherKey.fingerprint,pin.fingerprint);
  process.env.UWA_SSH_CONFIG=path.join(dir,"rebound-client");caseName("wrong-key");
  await assert.rejects(call("remotePrimaryEnqueue",{...forbidden,requestKey:"wrong-key"}),/signature|key/);
  nothingSent("wrong-key");
  process.env.UWA_SSH_CONFIG=originalConfig;channel.closeAll();
  // The actual installed runtime manifest is mandatory for a new channel.
  const runtimeFile=path.join(dir,"home",".uwa","remote-runtime","server-identity.cjs"),original=fs.readFileSync(runtimeFile);
  caseName("live-runtime");
  await call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId});
  try{
    fs.appendFileSync(runtimeFile,"\n");
    await assert.rejects(call("remotePrimaryEnqueue",{...forbidden,requestKey:"changed-live-runtime"}),/runtime changed/);
    channel.closeAll();
    caseName("wrong-runtime");
    await assert.rejects(call("remotePrimaryEnqueue",{...forbidden,requestKey:"wrong-runtime"}),/runtime|integrity|version/);
    nothingSent("wrong-runtime");
  }finally{fs.writeFileSync(runtimeFile,original);}
  channel.closeAll();
  caseName("restored");
  assert((await call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId})).turns.some(t=>t.id===found.taskId));
  assert.equal(fs.readFileSync(path.join(f.root,"server-order"),"utf8"),"start\ndone\n");
  channel.closeAll();
  caseName("removed-pin");
  assert(service("server.unpin",endpoint).removed);
  assert.equal((await call("remoteServerStatus")).state,"repair");
  await assert.rejects(call("remotePrimaryCatalog"),/legacy transport disabled/);
  await assert.rejects(call("remoteServerInstall",{authorized:true}),/paired servers/);
  assert.equal(count("removed-pin","legacy"),0);assert.equal(count("removed-pin","greeting"),0);
  caseName("reverify");
  const replaced=await call("remoteServerTrust",{fingerprint:expectedKey.fingerprint});
  assert.equal(replaced.state,"ready");assert.notEqual(replaced.pin.created,expectedServer.created);
  channel.closeAll();caseName("replaced-recovery-pin");
  await assert.rejects(call("remotePrimaryCatalog",guard),/Expected current Server/);
  assert.equal(events().filter(e=>e.scenario==="replaced-recovery-pin").length,0);
  caseName("reverify-current");
  assert.equal((await call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId})).id,f.primaryId);
  assert.equal(events().filter(e=>e.type==="plaintext").length,0);
  // Real signed owner admission on the installed remote daemon. Deliberately
  // disagree with the already established provider session, not the Uwa ID.
  channel.closeAll();caseName("provider-continuity-conflict");
  const conflicting={primaryId:f.primaryId,botId:f.botId,body:"PROVIDER_CONFLICT_HOLD",requestKey:"provider-conflict-first"};
  const conflictRow=await call("remotePrimaryEnqueue",conflicting);
  const conflictView=()=>call("remotePrimaryView",{primaryId:f.primaryId,botId:f.botId});
  const observed=await wait(async()=>{const v=await conflictView();return v.queue.find(r=>r.id===conflictRow.id&&r.state==="running"&&r.taskId);});
  const launchFile=path.join(f.root,"provider-conflict-order");
  const launch=await wait(()=>fs.existsSync(launchFile)&&JSON.parse(fs.readFileSync(launchFile,"utf8").trim()));
  assert.equal(launch.resume,"server-receiver");
  const waitingConflict=await call("remotePrimaryEnqueue",{...conflicting,body:"PROVIDER_CONFLICT_LATER",requestKey:"provider-conflict-later"});
  fs.writeFileSync(path.join(f.root,"release-provider-conflict"),"go");
  const conflicted=await wait(async()=>{const v=await conflictView();return v.queue.find(r=>r.id===conflictRow.id&&r.state==="unknown")&&v;});
  assert(conflicted.queuePaused);assert.equal(conflicted.queue.find(r=>r.id===waitingConflict.id).state,"pending");
  assert.throws(()=>process.kill(launch.pid,0),{code:"ESRCH"});
  assert(!JSON.stringify(conflicted).includes("wrong-remote-session"));assert(!JSON.stringify(conflicted).includes("wrong remote output"));
  const exact=await call("remotePrimaryEnqueue",conflicting);assert.equal(exact.id,conflictRow.id);assert.equal(exact.taskId,observed.taskId);
  await assert.rejects(call("remotePrimaryResume",{primaryId:f.primaryId,botId:f.botId}),/unknown|blocked|unconfirmed/i);
  const remoteState=new DatabaseSync(path.join(dir,"home",".uwa","service","state.sqlite"),{readOnly:true});
  try{
    const task=remoteState.prepare("SELECT state,providerSession FROM tasks WHERE id=?").get(observed.taskId);
    assert.equal(task.state,"unknown");assert.equal(task.providerSession,"server-receiver");
    assert.equal(remoteState.prepare("SELECT COUNT(*) n FROM task_credentials WHERE taskId=?").get(observed.taskId).n,0);
    const logs=remoteState.prepare("SELECT event FROM task_events WHERE taskId=? ORDER BY seq").all(observed.taskId).map(r=>JSON.parse(r.event));
    assert(logs.some(e=>e.providerSessionConflict===true));assert(!JSON.stringify(logs).includes("wrong remote output"));
  }finally{remoteState.close();}
  await pause(300);assert.deepEqual(fs.readFileSync(launchFile,"utf8").trim().split("\n").map(JSON.parse),[launch]);
  console.log("PASS real signed SSH owner observed provider-session mismatch, original ID retained, unknown and later queue blocked, exact key not replayed");
  channel.closeAll();caseName("conflict-close-preflight");
  const closurePin=service("server.lookup",endpoint),closureScope={binding:f.binding,id:f.primaryId,botId:f.botId};
  const closureView=()=>channel.request(closurePin,"primary.desktopView",closureScope);
  const eligible=await closureView(),evidence=eligible.queue.find(r=>r.id===conflictRow.id)?.providerConflict;
  assert(eligible.queueConflictClosure);assert.equal(evidence.taskId,observed.taskId);assert(Number.isSafeInteger(evidence.terminalSeq));
  const closure={...closureScope,key:"ssh-conflict:actual-owner-closure",expectedRevision:eligible.queueRevision,queueId:conflictRow.id,...evidence,acknowledgedUnknown:true};
  await assert.rejects(channel.request(closurePin,"primary.queueConflictClose",{...closure,acknowledgedUnknown:false}),/explicit|typed/i);
  await assert.rejects(channel.request(closurePin,"primary.queueConflictClose",{...closure,terminalSeq:evidence.terminalSeq+1}),/terminated provider identity conflict/);
  await assert.rejects(channel.request(closurePin,"primary.queueConflictClose",{...closure,taskId:waitingConflict.id}),/terminated provider identity conflict/);
  await assert.rejects(channel.request(closurePin,"primary.queueConflictClose",{...closure,expectedRevision:eligible.queueRevision-1}),/queue changed/);
  await assert.rejects(channel.request(closurePin,"primary.queueConflictClose",{...closure,binding:{...f.binding,base:"0".repeat(40)}}),/Git base|branch changed/);
  assert.equal(await channel.request(closurePin,"primary.queueConflictReceipt",closure),null);
  channel.closeAll();caseName("conflict-close-lost");fs.writeFileSync(path.join(dir,"channel-drop-conflict-close-lost"),"drop");
  await assert.rejects(channel.request(closurePin,"primary.queueConflictClose",closure),e=>e.uncertain===true);
  assert.equal(count("conflict-close-lost","drop"),1);
  channel.closeAll();caseName("conflict-close-receipt");
  const result=await channel.request(closurePin,"primary.queueConflictReceipt",closure);
  assert.equal(result.taskId,observed.taskId);assert.equal(result.terminalSeq,evidence.terminalSeq);assert.equal(result.resultRevision,closure.expectedRevision+2);
  assert.equal(result.originalResult,"unknown");assert.equal(result.state,"failed");assert.equal(result.paused,true);
  assert(!Object.hasOwn(result,"body")&&!Object.hasOwn(result,"providerSession"));
  assert.equal(count("conflict-close-receipt","frame"),1);
  const independent=channel.createRequester(29);
  await assert.rejects(independent.request(closurePin,"primary.queueConflictClose",{...closure,key:"ssh-conflict:stale-other-owner"}),/queue changed/);
  assert.equal(await independent.request(closurePin,"primary.queueConflictReceipt",{...closure,key:"ssh-conflict:stale-other-owner"}),null);
  assert.deepEqual(await channel.request(closurePin,"primary.queueConflictClose",closure),result);
  const afterClosure=await closureView();assert(afterClosure.queuePaused);assert.equal(afterClosure.queue.find(q=>q.id===waitingConflict.id).state,"pending");
  assert(!afterClosure.queue.some(q=>q.id===conflictRow.id));assert.equal((await call("remotePrimaryEnqueue",conflicting)).state,"failed");
  const closureHistory=afterClosure.turns.find(t=>t.id===observed.taskId);assert.equal(closureHistory.providerConflictClosed,true);assert.equal(closureHistory.originalResult,"unknown");
  assert(!Object.hasOwn(closureHistory,"providerSession"));
  const closedDb=new DatabaseSync(path.join(dir,"home",".uwa","service","state.sqlite"),{readOnly:true});
  try{
    const task=closedDb.prepare("SELECT state,providerSession FROM tasks WHERE id=?").get(observed.taskId);
    assert.equal(task.state,"failed");assert.equal(task.providerSession,"server-receiver");
    const logs=closedDb.prepare("SELECT event FROM task_events WHERE taskId=? ORDER BY seq").all(observed.taskId).map(r=>JSON.parse(r.event));
    assert.equal(logs.filter(e=>e.done).length,1);assert.equal(logs.find(e=>e.done).state,"unknown");assert.equal(logs.filter(e=>e.ownerReconciledProviderConflict).length,1);
    assert.equal(closedDb.prepare("SELECT count(*) n FROM primary_queue_mutations WHERE requestKey=?").get(closure.key).n,1);
  }finally{closedDb.close();}
  await pause(500);assert.deepEqual(fs.readFileSync(launchFile,"utf8").trim().split("\n").map(JSON.parse),[launch]);
  channel.closeAll();caseName("conflict-close-restart");
  const closureOldPid=cli("service","status","--ssh","uwa-ci").pid;
  cli("service","stop","--ssh","uwa-ci");
  const closureNewPid=cli("service","start","--ssh","uwa-ci").pid;assert(closureOldPid&&closureNewPid&&closureOldPid!==closureNewPid);
  caseName("conflict-close-restart-receipt");
  assert.deepEqual(await channel.request(closurePin,"primary.queueConflictReceipt",closure),result);
  assert.equal(count("conflict-close-restart-receipt","frame"),1);
  const restartedClosure=await closureView();assert(restartedClosure.queuePaused);assert.equal(restartedClosure.queue.find(r=>r.id===waitingConflict.id).state,"pending");
  assert.deepEqual(fs.readFileSync(launchFile,"utf8").trim().split("\n").map(JSON.parse),[launch]);
  // An entirely separate explicit Resume grants new queue admission. The
  // closed unknown session is never represented as success or resumed.
  await call("remotePrimaryResume",{primaryId:f.primaryId,botId:f.botId});
  const afterResume=await wait(async()=>{const v=await closureView();return v.turns.find(t=>t.body==="PROVIDER_CONFLICT_LATER"&&t.state==="completed");});assert(afterResume);
  const launches=fs.readFileSync(launchFile,"utf8").trim().split("\n").map(JSON.parse);
  assert.equal(launches.length,2);assert.equal(launches[1].marker,"PROVIDER_CONFLICT_LATER");assert.equal(launches[1].resume,null);
  // Administrative closure must not forever block later maintenance, but
  // neither may it fabricate a successful/failed execution terminal event.
  // Only the exact complete durable evidence permits the existing logical
  // idle gate; no OS/process quiescence or upgrade is claimed.
  const idle=await channel.request(closurePin,"maintenance.status",{});
  assert(Object.values(idle.blockers).every(n=>n===0),JSON.stringify(idle.blockers));
  const maintenance={nodeId:idle.nodeId,runtime:idle.runtime};
  const sealed=await channel.request(closurePin,"maintenance.seal",{...maintenance,key:"provider-closure-idle-seal",expectedLastEpoch:idle.lastEpochId});
  assert(sealed.admissionSealed);assert.equal(sealed.quiescenceVerified,false);assert.equal(sealed.upgradeSupported,false);
  assert.deepEqual(await channel.request(closurePin,"primary.queueConflictReceipt",closure),result);
  await assert.rejects(channel.request(closurePin,"primary.queueConflictClose",{...closure,key:"ssh-conflict:sealed-no-new-close"}),/admission sealed/);
  const released=await channel.request(closurePin,"maintenance.release",{...maintenance,id:sealed.epoch.id});assert(!released.admissionSealed);
  console.log("PASS actual signed owner closes only exact terminated provider conflict, dropped ACK exact receipt, stale owner rejection, original unknown history retained, queue paused until separate explicit Resume; complete closure evidence permits later idle seal/read/release, no upgrade");
  console.log("PASS actual persistent server handshake/AEAD, one channel multiplexed reads, no-payload wrong node/key/version refusal, lost mutation exact-key reconciliation, idempotent read reconnect and detached daemon autonomy");
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>channel.closeAll());
