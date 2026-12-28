// Production signed v2 transfer across the two real disposable SSH listeners
// from scoped-peer-ssh-ci.sh. Independent client process and explicit scope.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{fork,execFileSync}=require("node:child_process"),crypto=require("node:crypto");
const {fixtureDbTransaction}=require("./fixture-db-transaction.cjs");
const channel=require("../remote-channel.cjs"),remote=require("../remote-daemon.cjs"),identity=require("../server-identity.cjs"),service=require("../service.cjs").service;
const SHA=b=>crypto.createHash("sha256").update(b).digest("hex"),CHUNK=32768;
module.exports=async ({a,b,owner,cli,dir,localShim=false})=>{
  const pin=service("server.lookup",{target:a.ssh,nodeId:a.binding.nodeId}),otherPin=service("server.lookup",{target:b.ssh,nodeId:b.binding.nodeId}),runtime=remote.runtimeFingerprint(),generation=crypto.randomBytes(32).toString("hex"),exact=["--node",pin.nodeId,"--runtime",runtime];
  const root=path.join(dir,"a",".uwa"),active=path.join(root,"remote-runtime"),dbFile=path.join(root,"service","state.sqlite"),snapshot=()=>Object.fromEntries(fs.readdirSync(active).map(n=>[n,SHA(fs.readFileSync(path.join(active,n)))]));
  const before=snapshot(),pid=cli("service","status","--ssh",a.ssh).pid,remoteKey=owner("a","server","key").fingerprint;
  // Prove cross-protocol admission without starting a provider. Preserve the
  // fixture's previous pause, enqueue/order two genuine owner rows, lose the
  // rank ACK, and withdraw both before explicitly sealing the transfer epoch.
  const rankScope={binding:a.binding,id:a.primaryId,botId:a.botId},req=(method,data)=>channel.request(pin,method,data);
  const priorPause=fixtureDbTransaction(dbFile,db=>{
    const prior=db.prepare("SELECT reason FROM primary_queue_pause WHERE sessionId=?").get(a.primaryId);
    db.prepare("INSERT INTO primary_queue_pause VALUES(?,?) ON CONFLICT(sessionId) DO UPDATE SET reason=excluded.reason").run(a.primaryId,"combined transfer fixture pause");
    return prior;
  });
  const qa=await req("primary.queueEnqueue",{...rankScope,key:"transfer-cross-a",body:"INERT_ORDER_A"}),qb=await req("primary.queueEnqueue",{...rankScope,key:"transfer-cross-b",body:"INERT_ORDER_B"});
  const rankView=await req("primary.desktopView",rankScope);
  const order={...rankScope,key:"ssh-order:transfer-cross",expectedRevision:rankView.queueRevision,queueId:qb.id,anchorId:qa.id,position:"before"};
  const rankDrop=fork(path.join(__dirname,"maintenance-channel-client.cjs"),[],{stdio:["ignore","ignore","ignore","ipc"]});
  const droppedRank=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>{rankDrop.kill();reject(Error("Combined rank ACK timeout"));},30000);rankDrop.once("message",r=>{clearTimeout(timer);resolve(r);});rankDrop.send({id:crypto.randomUUID(),pin,method:"primary.queueMove",data:order,drop:true});});
  rankDrop.send({stop:true});assert(droppedRank.dropped===true,"accepted queue rank acknowledgement deliberately discarded");
  const rankReceipt=await req("primary.queueMutationReceipt",order);assert.deepEqual(rankReceipt.orderIds,[qb.id,qa.id]);
  const editBody="INERT_REPLACEMENT_A",edit={...rankScope,action:"edit",key:"ssh-change:transfer-edit",expectedRevision:rankReceipt.resultRevision,queueId:qa.id,body:editBody,bodyDigest:SHA(editBody)};
  const editReceipt=await req("primary.queueEdit",edit),{body:ignoredBody,...editRead}=edit;
  assert.deepEqual(editReceipt.orderIds,[qb.id,editReceipt.replacementId]);
  const del={...rankScope,action:"delete",key:"ssh-change:transfer-delete",expectedRevision:editReceipt.resultRevision,queueId:qb.id};
  const delReceipt=await req("primary.queueDelete",del);assert.deepEqual(delReceipt.orderIds,[editReceipt.replacementId]);
  assert.throws(()=>owner("a","maintenance","seal",...exact,"--key","transfer-must-not-seal-pending"),e=>/Maintenance admission busy/.test(e.stdout?.toString()||""));
  await req("primary.queueWithdraw",{...rankScope,queueId:editReceipt.replacementId});
  fixtureDbTransaction(dbFile,db=>{
    if(priorPause)db.prepare("UPDATE primary_queue_pause SET reason=? WHERE sessionId=?").run(priorPause.reason,a.primaryId);
    else db.prepare("DELETE FROM primary_queue_pause WHERE sessionId=?").run(a.primaryId);
  });
  const seal=owner("a","maintenance","seal",...exact,"--key","transfer-fixture-epoch"),scope={nodeId:pin.nodeId,runtime,serverFingerprint:pin.fingerprint,generation,epochId:seal.epoch.id},caps=identity.TRANSFER_CAPABILITIES;
  assert.deepEqual(await req("primary.queueMutationReceipt",order),rankReceipt,"old rank receipt remains readable under the sealed epoch");
  await assert.rejects(req("primary.queueMove",{...order,key:"ssh-order:transfer-denied-new"}),/admission sealed/);
  assert.deepEqual(await req("primary.queueMutationReceipt",editRead),editReceipt);
  assert.deepEqual(await req("primary.queueMutationReceipt",del),delReceipt);
  await assert.rejects(req("primary.queueEdit",{...edit,key:"ssh-change:transfer-denied-edit"}),/admission sealed/);
  await assert.rejects(req("primary.queueDelete",{...del,key:"ssh-change:transfer-denied-delete"}),/admission sealed/);
  const conflict={...rankScope,key:"ssh-conflict:transfer-denied-close",expectedRevision:delReceipt.resultRevision,queueId:qb.id,taskId:"fixture-not-a-terminated-provider",terminalSeq:1,acknowledgedUnknown:true};
  await assert.rejects(req("primary.queueConflictClose",conflict),/admission sealed/);
  assert.equal(await req("primary.queueConflictReceipt",conflict),null);
  const names=Object.keys(remote.runtimeManifest()).sort(),bytes=Object.fromEntries(names.map(n=>[n,fs.readFileSync(path.join(__dirname,"..",n))]));
  const sentinel=path.join(dir,"a","transfer-sentinel");
  bytes["nodes.cjs"]=Buffer.concat([bytes["nodes.cjs"],Buffer.from("\nrequire('node:fs').writeFileSync("+JSON.stringify(sentinel)+",'executed');\n/*"+"x".repeat(65536)+"*/\n")]);
  const total=Object.values(bytes).reduce((n,b)=>n+b.length,0);assert(total>350*1024&&total<1024*1024);
  assert(Object.values(before).length===16);
  const files=Object.fromEntries(names.map(n=>{const b=bytes[n],chunks=[];for(let o=0;o<b.length;o+=CHUNK)chunks.push(SHA(b.subarray(o,o+CHUNK)));return [n,{size:b.length,sha256:SHA(b),chunks}]}));
  const intent={key:"ssh-transfer-intent",sourceRevision:"b".repeat(40),candidateRuntime:remote.runtimeFingerprint(Object.fromEntries(names.map(n=>[n,files[n].sha256]))),files};
  const frames=channel.stats.requests;
  assert.throws(()=>channel.openTransfer(otherPin,scope),/identity/);
  await assert.rejects(channel.request(pin,caps[0],intent),/typed operation/);
  await assert.rejects(channel.requestKnownPredecessor(pin,caps[0],intent),/old primary/);
  const missing=channel.openTransfer(pin,scope);await assert.rejects(missing.request(caps[0],intent),/enrollment|No such file|handshake/i);missing.close();
  assert.equal(channel.stats.requests,frames);
  owner("a","server","transfer-enroll",...exact,"--fingerprint",pin.fingerprint,"--generation",generation,"--epoch",scope.epochId);
  for(const change of [{generation:"f".repeat(64)},{epochId:crypto.randomUUID()}]){
    const wrong=channel.openTransfer(pin,{...scope,...change});await assert.rejects(wrong.request(caps[0],intent),/generation mismatch|sealed transfer epoch/);wrong.close();
  }
  assert.throws(()=>channel.openTransfer({...pin,created:pin.created-1},scope),/pin changed/);
  assert.equal(channel.stats.requests,frames,"bad proof/scope sends no application data");
  const drop=(method,payload)=>new Promise((resolve,reject)=>{
    const child=fork(path.join(__dirname,"transfer-channel-client.cjs"),[],{stdio:["ignore","ignore","ignore","ipc"]});
    const timer=setTimeout(()=>{child.kill();reject(Error("Dropped ACK fixture timeout"));},30000);
    child.once("message",r=>{clearTimeout(timer);r.accepted?resolve():reject(Error(r.error));});child.send({pin,scope,method,payload});
  });
  // Deliberately lost begin response; same intent on a fresh client recovers.
  await drop(caps[0],intent);
  const first=channel.openTransfer(pin,scope),second=channel.openTransfer(pin,scope);
  try{
    const begin=await first.request(caps[0],intent),envelope={nonce:begin.nonce,intentDigest:begin.intentDigest};
    assert.deepEqual(await second.request(caps[0],intent),begin);
    const beforeCross=channel.stats.requests;
    await assert.rejects(first.request("primary.queueMove",order),/typed transfer operation/);
    await assert.rejects(second.request("primary.queueMutationReceipt",order),/typed transfer operation/);
    await assert.rejects(first.request("primary.queueEdit",edit),/typed transfer operation/);
    await assert.rejects(second.request("primary.queueDelete",del),/typed transfer operation/);
    await assert.rejects(first.request("primary.queueConflictClose",conflict),/typed transfer operation/);
    await assert.rejects(second.request("primary.queueConflictReceipt",conflict),/typed transfer operation/);
    assert.equal(channel.stats.requests,beforeCross,"v2 never exposes ordinary owner queue capabilities");
    assert.deepEqual(await req("primary.queueMutationReceipt",order),rankReceipt);
    assert.deepEqual(await req("primary.queueMutationReceipt",editRead),editReceipt);
    assert.deepEqual(await req("primary.queueMutationReceipt",del),delReceipt);
    console.log("PASS combined ordinary rank lost ACK, edit/delete receipts read-only under sealed v2; v2 cannot invoke queue mutations");
    const lock=path.join(root,"maintenance-enrollment-v2","admission.lock");
    const exclusive=()=>{try{execFileSync("python3",["-c","import sys,fcntl; f=open(sys.argv[1],'rb');fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)",lock],{stdio:"ignore"});return true;}catch{return false;}};
    assert(!exclusive(),"two independent signed channels hold shared leases");
    const stage=path.join(root,"maintenance-transfers-v1",scope.epochId),chunks=names.flatMap((n,index)=>files[n].chunks.map((digest,part)=>({index,offset:part*CHUNK,digest,bytes:bytes[n].subarray(part*CHUNK,(part+1)*CHUNK).toString("base64")})));
    const firstChunk={...envelope,...chunks[0]};
    // A fixture orphan credential added after the signed handshake must
    // block even read/status + all three mutations under the same DB lock.
    const credential="e".repeat(64);
    fixtureDbTransaction(dbFile,db=>{
      // Fixture-only rows represent unknown work; no provider launches.
      db.prepare("INSERT INTO tasks(id,agent,origin,root,state,started,updated) VALUES(?,?,?,?,?,?,?)").run("fixture-orphan","opencode","fixture",a.binding.root,"unknown",Date.now(),Date.now());
      db.prepare("INSERT INTO task_credentials(digest,taskId) VALUES(?,?)").run(credential,"fixture-orphan");
    });
    for(const [method,payload] of [[caps[0],intent],[caps[1],firstChunk],[caps[2],envelope],[caps[3],envelope]])
      await assert.rejects(second.request(method,payload),/unresolved application work/);
    assert.deepEqual(fs.readdirSync(stage),["intent.json"]);
    fixtureDbTransaction(dbFile,db=>{
      db.prepare("DELETE FROM task_credentials WHERE digest=?").run(credential);
      db.prepare("DELETE FROM task_events WHERE taskId=?").run("fixture-orphan");
      db.prepare("DELETE FROM tasks WHERE id=?").run("fixture-orphan");
    },{foreignKeys:false});
    const dbBefore=SHA(fs.readFileSync(dbFile));
    await drop(caps[1],firstChunk);
    assert.deepEqual(await first.request(caps[1],firstChunk),await second.request(caps[1],firstChunk));
    // Exact on-disk crash remnant retained and reconciled via real signed
    // transport; no production injection or arbitrary overwrite.
    const c=chunks[1],pending=path.join(stage,`f${c.index}-p${c.offset/CHUNK}.chunk.pending`),fd=fs.openSync(pending,"wx",0o600);
    fs.writeFileSync(fd,Buffer.from(c.bytes,"base64"));fs.fsyncSync(fd);fs.closeSync(fd);
    fs.linkSync(pending,pending.slice(0,-8));
    assert.equal((await first.request(caps[3],envelope)).state,"unconfirmed");
    await second.request(caps[1],{...envelope,...c});assert(!fs.existsSync(pending));
    for(const chunk of chunks)await first.request(caps[1],{...envelope,...chunk});
    await drop(caps[2],envelope);
    const result=await second.request(caps[3],envelope);
    assert.equal(result.state,"verified-inactive");assert(!result.executed&&!result.upgradeSupported&&!result.quiescenceVerified);
    assert.deepEqual(await second.request(caps[2],envelope),result);
    for(const n of names)assert(fs.readFileSync(path.join(stage,"inactive",n)).equals(bytes[n]));
    assert(!fs.existsSync(sentinel));assert.equal(SHA(fs.readFileSync(dbFile)),dbBefore);
    first.close();assert(!exclusive());second.close();
    const restart=channel.openTransfer(pin,scope);assert.deepEqual(await restart.request(caps[3],envelope),result);restart.close();
    const deadline=Date.now()+4000;while(!exclusive()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,30));
    assert(exclusive(),"closed leased channels release lock");
    assert.deepEqual(snapshot(),before);assert.equal(cli("service","status","--ssh",a.ssh).pid,pid);
    assert.equal(owner("a","server","key").fingerprint,remoteKey);
    owner("a","maintenance","release",scope.epochId,...exact);
    const stale=channel.openTransfer(pin,scope);await assert.rejects(stale.request(caps[3],envelope),/sealed transfer epoch/);stale.close();
    assert(!fs.existsSync(sentinel));console.log("PASS two enrolled signed "+(localShim?"local streaming command shims":"real SSH channels")+", inactive",total,"bytes, legacy unchanged, lost begin/chunk/finish ACK, blocker recheck and inert exact receipt");
  }finally{first.close();second.close();}
};
