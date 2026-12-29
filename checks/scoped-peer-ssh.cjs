// Actual typed persistent Server RPC and resident source delivery.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const dir=process.argv[2],cliPath=path.resolve(__dirname,"../cli.cjs");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs");
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[cliPath,...args],{encoding:"utf8",timeout:60000}));
const owner=(side,...args)=>JSON.parse(execFileSync(process.execPath,[path.join(dir,side,".uwa","remote-runtime","cli.cjs"),...args],{
  env:{...process.env,HOME:path.join(dir,side),UWA_STATE_DIR:path.join(dir,side,".uwa","service"),
    ...(side==="a"?{UWA_SSH_CONFIG:path.join(dir,"source-config"),UWA_PEER_FIXTURE:dir,PATH:path.join(dir,"source-ssh")+":"+process.env.PATH}:{})},
  encoding:"utf8",timeout:60000
}));
const git=(root,...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function wait(fn,ms=30000){
  const until=Date.now()+ms;
  while(Date.now()<until){const out=await fn();if(out)return out;await pause(200);}
  throw Error("Timed out waiting for durable peer state");
}
const events=()=>fs.existsSync(path.join(dir,"source-transport.jsonl"))?
  fs.readFileSync(path.join(dir,"source-transport.jsonl"),"utf8").trim().split("\n").filter(Boolean).map(x=>JSON.parse(x).type):[];
const touch=name=>fs.writeFileSync(path.join(dir,name),"1");
const rm=name=>fs.unlinkSync(path.join(dir,name));
const assertCliFails=(fn,re)=>assert.throws(fn,e=>re.test(e.stdout?.toString()||"")||re.test(String(e)));
(async()=>{
  const address={};
  for(const side of ["a","b"]){
    const ssh="desktop-"+side,root=path.join(dir,side,"repo");
    cli("service","start","--ssh",ssh);
    const bot=cli("bot","create","--name","Fixture-"+side,"--engine","opencode","--inbox-root",root,"--ssh",ssh);
    const nodeId=bot.nodeId,botId=bot.result.id;
    const session=cli("session","primary",botId,"--root",root,"--ssh",ssh,"--node",nodeId).result;
    const key=owner(side,"server","key");assert.equal(key.nodeId,nodeId);
    cli("server","trust","--ssh",ssh,"--node",nodeId,"--fingerprint",key.fingerprint);
    address[side]={ssh,key,binding:{nodeId,root,repoRoot:root,base:git(root,"rev-parse","HEAD"),branch:"main"},botId,primaryId:session.id};
  }
  const {a,b}=address;assert.notEqual(a.binding.nodeId,b.binding.nodeId);
  if(process.env.UWA_MAINTENANCE_FENCE==="1")await require("./maintenance-fence.cjs")({a,owner,cli,wait,dir});
  if(process.env.UWA_CANDIDATE_STAGE==="1")await require("./candidate-stage.cjs")({a,b,owner,cli,dir});
  if(process.env.UWA_TRANSFER_STAGE==="1")await require("./enrolled-transfer-ssh.cjs")({a,b,owner,cli,dir});
  const call=(side,method,extra={})=>backend.request({op:"remotePeer"+method,target:side.ssh,root:side.binding.root,binding:side.binding,...extra});
  const proof=async side=>{
    const status=await backend.request({op:"remoteServerStatus",target:side.ssh,root:side.binding.root,binding:side.binding,serverRequired:true});
    assert.equal(status.state,"ready");return {...status.pin,runtime:status.status.runtime};
  };
  const aProof=await proof(a),bProof=await proof(b);
  // Independent remote sessions on the actual current Server. Only their
  // own durable execution rows can be inspected by an exact current owner.
  const historyFixture=await require("./remote-history-ssh.cjs")({a,b,owner,wait,dir,aProof,bProof});
  const outbox=(side,routeId,extra={})=>call(side,"Outbox",{routeId,before:"latest",expectedServer:side===a?aProof:bProof,...extra});

  // An unpinned endpoint is never eligible for compatibility fallback, even
  // though the renderer normally persists a separate required flag.
  await assert.rejects(backend.request({op:"remotePeerRoutes",target:"never-pinned",root:a.binding.root,binding:a.binding}),/legacy transport disabled/);
  const route={source:{...a.binding,botId:a.botId,primaryId:a.primaryId},destination:{...b.binding,botId:b.botId,primaryId:b.primaryId},target:"source-owned-b"};
  const offer={route,key:"scoped-fixture-offer"};
  // Desktop pins are not accepted as source-owned approval.
  await assert.rejects(call(a,"Offer",offer),/independently pin/);
  owner("a","server","trust","--ssh","source-owned-b","--node",b.binding.nodeId,"--fingerprint",b.key.fingerprint);
  touch("only-persistent");
  fs.writeFileSync(path.join(dir,"source-transport.jsonl"),"");
  const d=await call(a,"Offer",offer);
  assert.equal(d.activated,false);assert.equal(d.enabled,true);
  assert(!JSON.stringify(d).includes("PRIVATE KEY"));assert(!JSON.stringify(d).includes("source-owned-b"));
  assert.deepEqual(await call(a,"Offer",offer),d);
  await assert.rejects(call(b,"Offer",offer),/Exact source workspace/);
  await assert.rejects(call(a,"Authorize",{route:d}),/does not match/);
  const approval=await call(b,"Authorize",{route:d});
  assert.deepEqual(await call(b,"Authorize",{route:d}),approval);
  const fingerprint=owner("b","peer","routes").find(r=>r.id===d.id).recipientKeyFingerprint;
  await assert.rejects(call(a,"Activate",{route:approval,fingerprint:"0".repeat(64)}),/fingerprint required/);
  assert((await call(a,"Activate",{route:approval,fingerprint})).activated);
  assertCliFails(()=>cli("server","call","--ssh",a.ssh,"--node",a.binding.nodeId,"--method","peer.send","--data-json","{}"),/Unknown typed/);
  const listed=await call(a,"Routes");assert.equal(listed[0].id,d.id);
  touch("offline");
  cli("bot","start",a.botId,"--root",a.binding.root,"--prompt","SCOPED_SEND_FIRST","--background","--key","scoped-first-task","--ssh",a.ssh,"--node",a.binding.nodeId);
  const sentPath=path.join(a.binding.root,"sent-FIRST.json");
  const first=await wait(()=>fs.existsSync(sentPath)&&JSON.parse(fs.readFileSync(sentPath)));
  await wait(()=>events().includes("offline"));
  assert.equal((await call(a,"Get",{id:first.id})).state,"pending");
  const discovered=await outbox(a,d.id);
  assert.equal(discovered.rows.length,1);assert.equal(discovered.rows[0].id,first.id);
  assert.equal(discovered.rows[0].state,"pending");assert(!discovered.rows[0].hasReceipt);
  assert(!JSON.stringify(discovered).includes("SCOPED_PEER_BODY_FIRST"));
  await assert.rejects(outbox(b,d.id),/outgoing route not found/);
  await assert.rejects(outbox(a,"not-a-route"),/not found in this workspace/);
  const beforeDenied=channel.stats.requests;
  await assert.rejects(outbox(a,d.id,{expectedServer:{...aProof,created:aProof.created-1}}),/Expected current Server/);
  await assert.rejects(call(a,"Outbox",{routeId:d.id,before:"latest"}),/Verified current Server/);
  await assert.rejects(outbox(a,d.id,{before:"0"}),/valid peer outbox cursor/);
  assert.equal(channel.stats.requests,beforeDenied,"invalid local pin or cursor must not emit application frames");
  await assert.rejects(outbox(a,d.id,{binding:{...a.binding,base:"0".repeat(40)}}),/Git base or branch changed/);
  assert(!fs.existsSync(path.join(b.binding.root,"received-order")));
  if(process.env.UWA_MAINTENANCE_FENCE==="1"){
    const exact=["--node",b.binding.nodeId,"--runtime",require("../remote-daemon.cjs").runtimeFingerprint()];
    const seal=owner("b","maintenance","seal",...exact,"--key","peer-receiver-seal");
    assert(seal.admissionSealed);
    const priorFrames=events().filter(x=>x==="encrypted-frame").length;
    rm("offline");
    await wait(()=>events().filter(x=>x==="encrypted-frame").length>priorFrames);
    await pause(500);
    assert(!fs.existsSync(path.join(b.binding.root,"received-order")));
    assert.equal(owner("b","peer","receipt",first.id,"--route-id",d.id),null,"sealed receiver did not admit peer message");
    assert((await call(a,"Get",{id:first.id})).state==="pending");
    // Keep the source temporarily offline while explicitly releasing, then
    // run the original encrypted reply-loss recovery deterministically.
    touch("offline");
    owner("b","maintenance","release",seal.epoch.id,...exact);
  }
  const peerHold=await backend.request({op:"remotePrimaryEnqueue",target:b.ssh,root:b.binding.root,binding:b.binding,
    serverRequired:true,primaryId:b.primaryId,botId:b.botId,requestKey:"incoming-peer-hold",body:"INCOMING_HOLD_PEER"});
  await wait(async()=>{
    const v=await backend.request({op:"remotePrimaryView",target:b.ssh,root:b.binding.root,binding:b.binding,
      serverRequired:true,expectedServer:bProof,primaryId:b.primaryId,botId:b.botId});
    const turn=v.turns.find(t=>t.body==="INCOMING_HOLD_PEER");
    if(turn&&["failed","cancelled","unknown"].includes(turn.state))throw Error("Actual peer holder ended "+turn.state);
    return fs.existsSync(path.join(b.binding.root,"incoming-hold-starts"))&&turn?.state==="running";
  });
  const rankScope={target:b.ssh,root:b.binding.root,binding:b.binding,serverRequired:true,primaryId:b.primaryId,botId:b.botId};
  const rankA=await backend.request({...rankScope,op:"remotePrimaryEnqueue",requestKey:"peer-fair-a",body:"PEER_FAIR_OWNER_A"});
  touch("drop-reply");
  rm("offline");
  const peerPending=await wait(async()=>{
    const v=await backend.request({op:"remotePrimaryView",target:b.ssh,root:b.binding.root,binding:b.binding,
      serverRequired:true,expectedServer:bProof,primaryId:b.primaryId,botId:b.botId});
    return v.incomingQueue.rows.find(x=>x.id===first.id)&&v;
  });
  assert.equal(peerPending.incomingQueue.total,1);
  assert.equal(peerPending.incomingQueue.rows[0].sourceKind,"peer");
  assert.equal(peerPending.incomingQueue.rows[0].delivery,"queued");
  assert.equal(peerPending.incomingQueue.rows[0].reasonCode,"recipient-busy");
  assert(!JSON.stringify(peerPending.incomingQueue).includes("SCOPED_PEER_BODY"));
  assert(!fs.existsSync(path.join(b.binding.root,"received-order")));
  console.log("PASS actual signed peer incoming pending, recipient busy and unstarted");
  await pause(20);
  const rankC=await backend.request({...rankScope,op:"remotePrimaryEnqueue",requestKey:"peer-fair-c",body:"PEER_FAIR_OWNER_C"});
  const rankView=await backend.request({...rankScope,op:"remotePrimaryView",expectedServer:bProof});
  assert(rankC.created>peerPending.incomingQueue.rows[0].created);
  const rankReceipt=await backend.request({...rankScope,op:"remotePrimaryQueueMove",expectedServer:bProof,
    requestKey:"ssh-order:remote-peer-fairness",expectedRevision:rankView.queueRevision,queueId:rankC.id,anchorId:rankA.id,position:"before"});
  assert.deepEqual(rankReceipt.orderIds,[peerHold.id,rankC.id,rankA.id]);
  const edited=await backend.request({...rankScope,op:"remotePrimaryQueueEdit",expectedServer:bProof,
    requestKey:"ssh-change:peer-fair-edit",action:"edit",expectedRevision:rankReceipt.resultRevision,queueId:rankC.id,body:"PEER_FAIR_OWNER_D"});
  assert.deepEqual(edited.orderIds,[peerHold.id,edited.replacementId,rankA.id]);
  fs.writeFileSync(path.join(b.binding.root,"incoming-release-PEER"),"go");

  channel.closeAll();
  // No desktop RPC while waiting for independently resident peer execution.
  await wait(()=>fs.existsSync(path.join(b.binding.root,"received-order")));
  // Simulate closing the desktop connection after sending; no open controller
  // is required for the source daemon to relay and query its receipt.
  channel.closeAll();
  const completed=await wait(async()=>{const r=await call(a,"Get",{id:first.id});return r.state==="completed"&&r;});
  assert.equal(completed.receipt.primarySessionId,b.primaryId);
  assert.equal(completed.receipt.result,"REPLY_SCOPED_PEER_BODY_FIRST");
  const fairFile=path.join(b.binding.root,"rank-peer-fair-order");
  await wait(()=>fs.existsSync(fairFile)&&fs.readFileSync(fairFile,"utf8").trim().split("\n").length===3);
  assert.deepEqual(fs.readFileSync(fairFile,"utf8").trim().split("\n"),["SCOPED_PEER_BODY_FIRST","PEER_FAIR_OWNER_D","PEER_FAIR_OWNER_A"]);
  console.log("PASS actual signed remote older inbound priority preserved against edited owner replacement at changed rank");
  const inboxAudit=await backend.request({op:"remoteTaskStateHistory",target:b.ssh,root:b.binding.root,binding:b.binding,
    serverRequired:true,expectedServer:bProof,sessionId:b.primaryId,botId:b.botId,taskId:completed.receipt.taskId,before:null});
  assert.deepEqual(inboxAudit.events.map(e=>e.state),["running","completed"]);
  const conversation=await backend.request({op:"remotePrimaryHistory",target:b.ssh,root:b.binding.root,binding:b.binding,
    serverRequired:true,expectedServer:bProof,sessionId:b.primaryId,botId:b.botId,kind:"primary",before:null});
  const incoming=conversation.messages.find(row=>row.id===first.id);
  assert(incoming&&incoming.source==="peer"&&incoming.body==="SCOPED_PEER_BODY_FIRST"&&incoming.result==="REPLY_SCOPED_PEER_BODY_FIRST");
  assert(incoming.senderName.includes(a.binding.nodeId.slice(0,8)));
  assert(!conversation.turns.some(row=>row.id===completed.receipt.taskId));
  console.log("PASS actual cross-node Bot message shown only in original signed conversation history");
  const finishedPage=await outbox(a,d.id);
  assert.equal(finishedPage.rows[0].id,first.id);assert.equal(finishedPage.rows[0].state,"completed");
  assert.equal(finishedPage.rows[0].receiverTaskId,completed.receipt.taskId);
  assert(finishedPage.rows[0].hasReceipt);
  assert(!JSON.stringify(finishedPage).includes("REPLY_SCOPED_PEER_BODY_FIRST"));
  assert(events().includes("encrypted-frame"));
  assert(events().includes("lost-reply"),"lost a real encrypted receipt after actual submission");
  assert(!events().some(t=>["legacy","forbidden-legacy","plaintext","bad-greeting"].includes(t)));
  if(process.env.UWA_MAINTENANCE_FENCE==="1"){
    const runtime=require("../remote-daemon.cjs").runtimeFingerprint();
    const exactA=["--node",a.binding.nodeId,"--runtime",runtime],exactB=["--node",b.binding.nodeId,"--runtime",runtime];
    const sa=await wait(()=>{const st=owner("a","maintenance","status");return Object.values(st.blockers).every(n=>n===0)&&st});
    const sb=await wait(()=>{const st=owner("b","maintenance","status");return Object.values(st.blockers).every(n=>n===0)&&st});
    assert(!sa.admissionSealed&&!sb.admissionSealed);
    const sealA=owner("a","maintenance","seal",...exactA,"--key","peer-source-seal");
    const sealB=owner("b","maintenance","seal",...exactB,"--key","peer-completed-seal");
    assert.equal((await call(a,"Offer",offer)).id,d.id,"same-key route replay read-only");
    await assert.rejects(call(a,"Offer",{...offer,key:"sealed-new-offer"}),/REMOTE_UNCONFIRMED:.*admission sealed/);
    await assert.rejects(call(a,"Revoke",{id:d.id}),/REMOTE_UNCONFIRMED:.*admission sealed/);
    assert.equal((await call(a,"Get",{id:first.id})).state,"completed");
    assert.equal((await outbox(a,d.id)).rows[0].state,"completed");
    assert.equal(owner("b","peer","receipt",first.id,"--route-id",d.id).state,"completed","completed receipt readable while sealed");
    const stateFile=path.join(dir,"b",".uwa","service","state.sqlite");
    const hash=()=>require("node:crypto").createHash("sha256").update(fs.readFileSync(stateFile)).digest("hex");
    const sealedHash=hash();
    assert.deepEqual(await backend.request({op:"remoteTaskStateHistory",target:b.ssh,root:b.binding.root,binding:b.binding,
      serverRequired:true,expectedServer:bProof,sessionId:b.primaryId,botId:b.botId,taskId:completed.receipt.taskId,before:null}),inboxAudit);
    assert.equal(hash(),sealedHash,"sealed remote history leaves the actual SQLite file unchanged");
    const sealedIncoming=await backend.request({op:"remotePrimaryView",target:b.ssh,root:b.binding.root,binding:b.binding,
      serverRequired:true,expectedServer:bProof,primaryId:b.primaryId,botId:b.botId});
    assert.deepEqual(sealedIncoming.incomingQueue,{total:0,limit:20,rows:[]});
    assert.equal(hash(),sealedHash,"sealed incoming summary leaves the actual SQLite file unchanged");


    owner("a","maintenance","release",sealA.epoch.id,...exactA);
    owner("b","maintenance","release",sealB.epoch.id,...exactB);
    console.log("PASS sealed actual peer delivery rejected, completed receipt and same-key offer retained, new offer/revoke fenced");
  }
  owner("a","server","unpin","--ssh","source-owned-b","--node",b.binding.nodeId);
  const priorEvents=events().length;
  cli("bot","start",a.botId,"--root",a.binding.root,"--prompt","SCOPED_SEND_SECOND","--background","--key","scoped-second-task","--ssh",a.ssh,"--node",a.binding.nodeId);
  const secondPath=path.join(a.binding.root,"sent-SECOND.json");
  const second=await wait(()=>fs.existsSync(secondPath)&&JSON.parse(fs.readFileSync(secondPath)));
  const pending=await wait(async()=>{const r=await call(a,"Get",{id:second.id});return r.error&&r;});
  assert.equal(pending.state,"pending");assert.match(pending.error,/unconfirmed/);
  assert.equal(events().length,priorEvents,"no source transport with missing pin");
  assert.equal(fs.readFileSync(path.join(b.binding.root,"received-order"),"utf8"),"SCOPED_PEER_BODY_FIRST\n");
  assert((await call(a,"Revoke",{id:d.id})).revoked);
  assert.equal((await call(a,"Offer",offer)).enabled,false);
  assert((await call(b,"Revoke",{id:d.id})).revoked);
  // Restoring the exact Server pin after revoke cannot revive a previously
  // attempted stale route. Receipt-only reconciliation may run, but no send.
  rm("only-persistent");
  owner("a","server","trust","--ssh","source-owned-b","--node",b.binding.nodeId,"--fingerprint",b.key.fingerprint);
  touch("only-persistent");
  await wait(async()=>(await call(a,"Get",{id:second.id})).state==="reconcile");
  assert.equal(fs.readFileSync(path.join(b.binding.root,"received-order"),"utf8"),"SCOPED_PEER_BODY_FIRST\n");
  assert.equal((await call(a,"Get",{id:first.id})).state,"completed");
  const revokedPage=await outbox(a,d.id);
  assert.deepEqual(revokedPage.rows.map(x=>[x.id,x.state]),[[second.id,"reconcile"],[first.id,"completed"]]);
  assert.equal(revokedPage.rows[0].receiverTaskId,null);
  assert.equal(revokedPage.rows[1].receiverTaskId,completed.receipt.taskId);
  assert.equal(revokedPage.nextBefore,null);
  const incomingFixture=await require("./incoming-queue-ssh.cjs")({a,b,owner,wait,dir,aProof,bProof});
  const overviewFixture=process.env.UWA_REMOTE_OVERVIEW_GUI==="1"?await require("./remote-overview-ssh.cjs")({a,b,owner,wait,dir,aProof,bProof}):null;
  fs.writeFileSync(path.join(dir,"desktop-fixture.json"),JSON.stringify({dir,address,historyFixture,incomingFixture,overviewFixture}));
  console.log("PASS actual dual OpenSSH typed owner routes, independent source-account pin, no owner send, durable offline/reconnect receipt, no missing-pin fallback, revocation and offer tombstone");
})().catch(e=>{console.error(e.message,e.stdout?.toString());process.exitCode=1}).finally(()=>channel.closeAll());
