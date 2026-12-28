// Real remote provider execution + authoritative state history. Advance only
// leases in the disposable DB to exercise actual expiry/recovery transitions.
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{DatabaseSync}=require("node:sqlite");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs");
module.exports=async ({a,b,owner,wait,dir,aProof,bProof})=>{
  const call=(side,op,extra={})=>backend.request({op,target:side.ssh,root:side.binding.root,binding:side.binding,
    serverRequired:true,...(["remotePrimaryView","remoteTaskStateHistory"].includes(op)?{expectedServer:side===a?aProof:bProof}:{}),...extra});
  const start=name=>call(a,"remoteTaskCreate",{primaryId:a.primaryId,botId:a.botId,requestKey:"history-session-"+name});
  const view=session=>call(a,"remotePrimaryView",{primaryId:session.id,botId:a.botId});
  const read=(session,taskId,extra={})=>call(a,"remoteTaskStateHistory",{sessionId:session.id,botId:a.botId,taskId,before:null,...extra});
  const run=async(name,session)=>{
    const enrolled=await call(a,"remotePrimaryEnqueue",{primaryId:session.id,botId:a.botId,requestKey:"history-send-"+name,body:"HISTORY_"+name});
    const task=await wait(async()=>{const v=await view(session);return v.turns.find(t=>t.body==="HISTORY_"+name)});
    return {enrolled,task};
  };
  const p={id:a.primaryId};
  const historyState=path.join(dir,"a",".uwa","service","state.sqlite"),historyTrace=path.join(a.binding.root,"provider-session-trace.jsonl");
  const readTask=(sessionId,taskId)=>{const db=new DatabaseSync(historyState,{readOnly:true});try{db.exec("PRAGMA busy_timeout=3000");return taskId?
    db.prepare("SELECT state,providerSession,agent FROM tasks WHERE sessionId=? AND id=?").get(sessionId,taskId):
    db.prepare("SELECT state,providerSession,agent FROM tasks WHERE sessionId=? ORDER BY rowid DESC LIMIT 1").get(sessionId);}finally{db.close()}};
  const trace=fixture=>{const rows=fs.readFileSync(historyTrace,"utf8").trim().split("\n").map(JSON.parse).filter(r=>r.fixture===fixture);assert.equal(rows.length,1);return rows[0];};
  const previous=readTask(p.id),expected=previous&&["completed","cancelled"].includes(previous.state)&&previous.agent==="opencode"&&
    typeof previous.providerSession==="string"&&/^[\w-]{1,160}$/.test(previous.providerSession)?previous.providerSession:null;
  const done=await run("COMPLETE",p);
  console.log("history fixture: complete admitted");
  await wait(async()=>{
    const observed=await read(p,done.task.id);
    if(observed.currentState==="unknown"){
      const db=new DatabaseSync(path.join(dir,"a",".uwa","service","state.sqlite"),{readOnly:true});
      try{
        db.exec("PRAGMA busy_timeout=3000");
        const rows=db.prepare("SELECT origin,state,providerSession FROM tasks WHERE sessionId=? ORDER BY rowid DESC LIMIT 2").all(p.id);
        const events=db.prepare("SELECT event FROM task_events WHERE taskId=? ORDER BY seq").all(done.task.id).map(r=>JSON.parse(r.event));
        console.error("HISTORY_PROVIDER_ID_DIAGNOSTIC",JSON.stringify({rows,conflict:events.some(e=>e.providerSessionConflict),terminal:events.at(-1)?.state}));
        throw Error("Fixture returned contradictory provider session; terminal unknown");
      }finally{db.close();}
    }
    return observed.currentState==="completed";
  });
  const completed=await read(p,done.task.id);
  const completeTrace=trace("history-COMPLETE");assert.equal(completeTrace.requested,expected);assert.equal(completeTrace.reported,expected||"history-COMPLETE");
  assert.equal(readTask(p.id,done.task.id).providerSession,completeTrace.reported);
  assert.deepEqual(completed.events.map(e=>e.state),["running","completed"]);
  assert(completed.completeHistory&&completed.available&&!completed.hasEarlier);
  assert(!JSON.stringify(completed).includes("HISTORY_REPLY"));
  console.log("history fixture: complete observed");
  const cancel=await start("CANCEL"),running=await run("CANCEL",cancel);
  await wait(()=>fs.existsSync(path.join(a.binding.root,"history-starts"))&&fs.readFileSync(path.join(a.binding.root,"history-starts"),"utf8").includes("CANCEL"));
  await call(a,"remotePrimaryStop",{primaryId:cancel.id,botId:a.botId,queueId:running.enrolled.id});
  await wait(async()=> (await read(cancel,running.task.id)).currentState==="cancelled");
  const cancelled=await read(cancel,running.task.id);
  assert.deepEqual(trace("history-CANCEL"),{fixture:"history-CANCEL",requested:null,reported:"history-CANCEL"});
  assert.equal(readTask(cancel.id,running.task.id).providerSession,"history-CANCEL");
  assert.deepEqual(cancelled.events.map(e=>e.state),["running","cancelling","cancelled"]);
  console.log("history fixture: cancellation observed");
  const recover=await start("RECOVER"),runUnknown=await run("RECOVER",recover),id=runUnknown.task.id;
  await wait(()=>fs.readFileSync(path.join(a.binding.root,"history-starts"),"utf8").includes("RECOVER"));
  const db=new DatabaseSync(path.join(dir,"a",".uwa","service","state.sqlite"));
  db.exec("PRAGMA busy_timeout=3000");
  try{
    console.log("history fixture: resident recover provider started");
    // No synthetic state write: actual service expiry + resident heartbeat
    // recover the same running provider. Repeat to exercise the 20-row cap.
    for(let i=0,attempt=0;i<11;i++){
      assert(++attempt<=33,"fixture lease race did not converge");
      db.prepare("UPDATE tasks SET updated=0 WHERE id=? AND state='running'").run(id);
      const observed=await read(recover,id);
      try{await wait(()=>db.prepare("SELECT state FROM tasks WHERE id=?").get(id).state==="running");}
      catch(e){throw Error("Recover heartbeat did not restore running: "+JSON.stringify(await read(recover,id)));}
      const n=db.prepare("SELECT COUNT(*) n FROM task_state_events WHERE taskId=? AND state='unknown'").get(id).n;
      if(n<i+1){i--;continue;}
      console.log("history fixture: stale lease "+n+" restored; observed "+observed.currentState);
    }
    fs.writeFileSync(path.join(a.binding.root,"history-release-RECOVER"),"go");
    try{await wait(async()=> (await read(recover,id)).currentState==="completed");}
    catch(e){throw Error("Released fixture provider did not complete: "+JSON.stringify(await read(recover,id)));}
    const latest=await read(recover,id);
    assert.deepEqual(trace("history-RECOVER"),{fixture:"history-RECOVER",requested:null,reported:"history-RECOVER"});
    assert.equal(readTask(recover.id,id).providerSession,"history-RECOVER");
    assert.equal(latest.events.length,20);assert(latest.hasEarlier);
    const older=await read(recover,id,{before:latest.nextBefore});
    const all=[...older.events,...latest.events];
    const expected=db.prepare("SELECT seq,fromState,state,observedAt FROM task_state_events WHERE taskId=? ORDER BY seq").all(id);
    assert.deepEqual(all,JSON.parse(JSON.stringify(expected)));
    assert.deepEqual(all.map(e=>e.state),["running",...Array.from({length:11},()=>["unknown","running"]).flat(),"completed"]);
    assert(!older.hasEarlier);assert.deepEqual(await read(recover,id),latest);
  }finally{db.close();fs.writeFileSync(path.join(a.binding.root,"history-release-RECOVER"),"go");}
  const frames=channel.stats.requests;
  for(const extra of [{expectedServer:{...aProof,created:aProof.created-1}},{expectedServer:null},{before:0},{before:"20"}])
    await assert.rejects(read(recover,id,extra),/Expected current Server|valid cursor/);
  assert.equal(channel.stats.requests,frames);
  await assert.rejects(read(p,id),/scope mismatch/);
  await assert.rejects(read(recover,id,{botId:b.botId}),/identity mismatch/);
  await assert.rejects(read(recover,id,{binding:{...a.binding,base:"0".repeat(40)}}),/base or branch changed/);
  await assert.rejects(read(recover,id,{binding:{...a.binding,branch:"wrong-branch"}}),/base or branch changed/);
  await assert.rejects(read(recover,id,{binding:{...a.binding,repoRoot:dir}}),/Git worktree root changed/);
  await assert.rejects(call(b,"remoteTaskStateHistory",{sessionId:b.primaryId,botId:b.botId,taskId:id,before:null}),/Task not found/);
  const otherRoot=path.join(dir,"a","other-repo");fs.mkdirSync(otherRoot);
  await assert.rejects(read(recover,id,{root:otherRoot,binding:{...a.binding,root:otherRoot}}),/identity|workspace/);
  assert.equal(fs.readFileSync(path.join(a.binding.root,"history-starts"),"utf8"),"COMPLETE\nCANCEL\nRECOVER\n");
  console.log("PASS actual pinned remote completed/cancelled and same-execution stale lease recovery, bounded cursor exact SQLite rows, wrong pins/nodes/workspaces/Bots/sessions denied, provider starts 3 only");
  return {completed:done.task.id,cancelSession:cancel.id,cancelled:running.task.id,recoverSession:recover.id,recovered:id};
};
