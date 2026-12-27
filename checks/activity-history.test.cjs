const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {DatabaseSync}=require("node:sqlite");
const {service,trackedRun}=require("../service.cjs");

function fixture(t) {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-history-")));
  const state=path.join(root,"state");
  const old=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=state;
  t.after(()=>{
    if(old===undefined) delete process.env.UWA_STATE_DIR;
    else process.env.UWA_STATE_DIR=old;
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  const luna=service("bot.create",{name:"Luna",agent:"codex"});
  const milo=service("bot.create",{name:"Milo",agent:"claude"});
  const primary=service("primary.ensure",{root,botId:luna.id});
  const db=new DatabaseSync(path.join(state,"state.sqlite"));
  try{
    db.exec("BEGIN");
    const task=db.prepare(`INSERT INTO tasks(id,botId,agent,root,sessionId,origin,state,started,updated)
      VALUES(?,?,'codex',?,?,?,'completed',?,?)`);
    const delegation=db.prepare(`INSERT INTO delegations VALUES(?,?,?,?,?,?,'[]','completed',?,'{}',NULL,1,1)`);
    const remote=db.prepare("INSERT INTO delegation_remote VALUES(?,?)");
    const note=db.prepare("INSERT INTO messages VALUES(?,?,?,?,?,'completed',1,1,NULL)");
    const route=db.prepare("INSERT INTO message_routes VALUES(?,?,?,?,1,?,?,NULL)");
    const primaryMessage=db.prepare("INSERT INTO primary_messages VALUES(?,?)");
    for(let i=0;i<123;i++){
      const id=String(i).padStart(3,"0");
      const parent="parent-"+id;
      const child="child-"+id;
      task.run(parent,luna.id,root,primary.id,"bot-inbox",i,i);
      task.run(child,milo.id,root,primary.id,"delegation",500-i,500-i);
      delegation.run("delegation-"+id,parent,luna.id,milo.id,id,"子任务 "+id,child);
      note.run("message-"+id,milo.id,luna.id,id,"收到 "+id);
      primaryMessage.run("message-"+id,primary.id);
      route.run("message-"+id,"sender-"+id,root,primary.nodeId,parent,"结果 "+id);
    }
    // A remote child sharing a local ID is still distinct.
    task.run("remote-collision",milo.id,root,null,"delegation",900,900);
    delegation.run("remote","parent-000",luna.id,milo.id,"other","remote check","remote-collision");
    remote.run("remote",JSON.stringify({nodeId:"another-node",root:"/remote"}));
    db.exec("COMMIT");
  } finally {db.close();}
  return {root,luna,primary};
}

test("activity root pagination never splits local children, and cannot join remote IDs",t=>{
  fixture(t);
  const options={activity:true,limit:7};
  let before;
  const roots=new Set(),children=new Set(),receipts=new Set();
  do {
    const page=service("task.list",{...options,before});
    assert.ok(page.tasks.length<=7);
    for(const parent of page.tasks){
      assert.ok(!roots.has(parent.id));
      roots.add(parent.id);
      if(parent.id.startsWith("parent-")) assert.equal(parent.messageId,"message-"+parent.id.slice(-3));
    }
    for(const r of page.delegations){
      assert.ok(page.tasks.some(task=>task.id===r.parentTaskId));
      assert.equal(page.childTasks.some(task=>task.id===r.childTaskId),!r.remoteBinding);
      assert.ok(!receipts.has(r.id));
      receipts.add(r.id);
    }
    for(const task of page.childTasks) children.add(task.id);
    assert.notEqual(page.nextBefore,before);
    before=page.nextBefore;
  } while(before);
  assert.equal(roots.size,124);
  assert.ok(roots.has("remote-collision"));
  assert.equal(children.size,123);
  assert.equal(receipts.size,124);
  assert.equal(service("task.list").length,247);
  assert.equal(service("task.list",{limit:1}).delegations,undefined);
  for(const q of ["CHILD-002","delegation-002","子任务 002","parent-002"])
    assert.deepEqual(service("task.list",{...options,query:q}).tasks.map(r=>r.id),["parent-002"]);
  assert.deepEqual(service("task.list",{...options,query:"another-node"}).tasks.map(r=>r.id),["parent-000"]);
  assert.equal(service("task.list",{...options,query:"已完成"}).tasks.length,7);
  assert.equal(service("task.list",{...options,query:"MILO"}).tasks.length,7);
  for(const query of ["收到 001","结果 001","message-001","sender-001","parent-001"])
    assert.deepEqual(service("message.list",{...options,query}).messages.map(m=>m.id),["message-001"]);
  const page=service("message.list",{...options,query:"milo"});
  assert.equal(page.messages.at(-1).id,"message-122");
  const older=service("message.list",{...options,query:"milo",before:page.nextBefore});
  assert.equal(older.messages.at(-1).id,"message-115");
});

test("activity queries require a paged local owner request",t=>{
  const {root,luna,primary}=fixture(t);
  let actor,done;
  trackedRun({root,agent:"codex",botId:luna.id},()=>{},(q,emit)=>{
    actor={credential:q.serviceCredential};done=emit;
  });
  try{
    for(const method of ["task.list","message.list"]){
      const data={activity:true,limit:20};
      assert.throws(()=>service(method,data,actor),/本地所有者/);
      assert.throws(()=>service(method,data,{expectedNode:primary.nodeId}),/本地所有者/);
      assert.throws(()=>service(method,{...data,sidebar:true}),/分页/);
      assert.throws(()=>service(method,{activity:true}),/分页/);
      assert.throws(()=>service(method,{...data,query:"x".repeat(257)}),/256/);
      assert.throws(()=>service(method,{...data,before:"invalid"}),/cursor/);
      assert.equal(service(method,{...data,query:"%_"}).hasEarlier,false);
    }
  } finally {done({done:true});}
});
