// Genuine two-listener fixture: owner-only signed metadata on current runtime,
// with actual held provider plus durable pending/unknown records. No accounts.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),service=require("../service.cjs").service;
module.exports=async function fixture({a,b,owner,wait,dir,aProof,bProof}){
  const fixtureName="Overview twin";
  function create(side,x){
    const bot=owner(side,"bot","create","--name",fixtureName,"--engine","opencode");
    const primary=owner(side,"session","primary",bot.id,"--root",x.binding.root);
    return {botId:bot.id,primaryId:primary.id};
  }
  const ai=create("a",a),bi=create("b",b);assert.notEqual(ai.botId,bi.botId);
  const pinA=service("server.lookup",{target:a.ssh,nodeId:a.binding.nodeId}),pinB=service("server.lookup",{target:b.ssh,nodeId:b.binding.nodeId});
  const ac={binding:a.binding,id:ai.primaryId,botId:ai.botId},bc={binding:b.binding,id:bi.primaryId,botId:bi.botId};
  const current=(x,proof,extra={})=>backend.request({op:"remotePrimaryOverview",target:x.ssh,root:x.binding.root,binding:x.binding,serverRequired:true,expectedServer:proof,...extra});
  const held=await channel.request(pinA,"primary.queueEnqueue",{...ac,key:"overview-hold",body:"OVERVIEW_HOLD"});
  await wait(()=>fs.existsSync(path.join(a.binding.root,"overview-held")));
  const pending=await channel.request(pinA,"primary.queueEnqueue",{...ac,key:"overview-pending",body:"OVERVIEW_PENDING_PRIVATE"});
  const task=await channel.request(pinB,"primary.desktopTaskCreate",{...bc,key:"overview-independent"});assert(task.id);
  // Actual durable admission without a provider launch, process exits and
  // fixture ages the lease. Production observation must say unknown, never
  // run it. This is a deliberately simulated stale lease, not a model crash.
  const runtime=path.join(dir,"b",".uwa","remote-runtime","service.cjs");
  const state=path.join(dir,"b",".uwa","service");
  const fixtureDb=path.resolve(__dirname,"fixture-db-transaction.cjs");
  const orphan=execFileSync(process.execPath,["-e",`const {trackedRun}=require(${JSON.stringify(runtime)});
    const r=trackedRun({botId:${JSON.stringify(bi.botId)},root:${JSON.stringify(b.binding.root)},agent:"opencode",prompt:"PRIVATE_ORPHAN_INPUT",primary:true,sessionId:${JSON.stringify(bi.primaryId)},origin:"desktop"},()=>{},()=>({kill(){}}));
    const db=require(${JSON.stringify(fixtureDb)}).fixtureDbTransaction;
    db(${JSON.stringify(path.join(state,"state.sqlite"))},c=>c.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(r.id));console.log(r.id);process.exit(0);`],
    {env:{...process.env,HOME:path.join(dir,"b"),UWA_STATE_DIR:state},encoding:"utf8"}).trim();
  assert(/^[a-f0-9-]{36}$/.test(orphan));
  const one=await current(a,aProof),two=await current(b,bProof);
  const first=one.bots.find(x=>x.id===ai.botId),second=two.bots.find(x=>x.id===bi.botId);
  assert(first&&second&&first.name===second.name);
  assert.equal(first.sessions[0].id,ai.primaryId);assert.equal(first.sessions[0].taskCounts.running,1);
  assert.equal(first.sessions[0].queueCounts.pending,1);
  assert.equal(second.sessions[0].taskCounts.unknown,1);assert(second.sessions.some(s=>s.id===task.id&&s.kind==="task"));
  const all=JSON.stringify({one,two});assert(!all.includes("OVERVIEW_PENDING_PRIVATE")&&!all.includes("PRIVATE_ORPHAN_INPUT"));
  assert(!one.bots.some(x=>x.id===bi.botId)&&!two.bots.some(x=>x.id===ai.botId));
  await assert.rejects(current(a,{...aProof,fingerprint:"f".repeat(64)}),/Expected current Server/);
  await assert.rejects(current(a,bProof),/Expected current Server/);
  await assert.rejects(current(a,aProof,{binding:{...a.binding,base:"f".repeat(40)}}),/base or branch changed/);
  await assert.rejects(current(a,aProof,{expectedServer:undefined}),/Expected current Server/);
  assert(!fs.existsSync(path.join(a.binding.root,"overview-unexpected")));
  console.log("PASS actual signed two-node same-name owner overview, active/queued/orphan-unknown, metadata-only and wrong-proof/base refusal");
  return {a:ai,b:bi,held:held.id,pending:pending.id,independent:task.id,orphan};
};
