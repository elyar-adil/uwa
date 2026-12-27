const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {DatabaseSync}=require("node:sqlite");
const {rule,nextAt}=require("../schedules.cjs");
const {service,trackedRun,nextDaemonWork}=require("../service.cjs");
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"uwa-scheduled-"));
  const before=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=path.join(root,"service");
  let now = new Date(2028,0,4,9,59,30).getTime();
  t.mock.method(Date,"now",()=>now);
  t.after(()=>{
    if(before===undefined)delete process.env.UWA_STATE_DIR;
    else process.env.UWA_STATE_DIR=before;
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  const bot = service("bot.create",{name:"Bot",agent:"codex"});
  const data={botId:bot.id,root,key:"fixture",name:"每日报告",body:"仅测试",frequency:"daily",time:"10:00"};
  return {bot,data,root,tick(seconds){now+=seconds*1000;},get now(){return now;},
    get row(){return service("schedule.list",{root})[0];},
    get work(){return nextDaemonWork().work;}};
}
test("local recurrence crosses month, week, leap day and strict local date validation",()=>{
  const after=+new Date(2028,1,28,10,0,0);
  assert.equal(nextAt(rule({frequency:"daily",time:"10:00"}),after),+new Date(2028,1,29,10));
  assert.equal(nextAt(rule({frequency:"weekly",time:"10:00",weekday:1}),after),+new Date(2028,2,6,10));
  assert.equal(nextAt(rule({frequency:"weekdays",time:"08:15"}),+new Date(2028,2,3,12)),+new Date(2028,2,6,8,15));
  assert.equal(nextAt(rule({frequency:"once",date:"2028-02-29",time:"07:42"}),after),+new Date(2028,1,29,7,42));
  assert.throws(()=>rule({frequency:"weekly",weekday:7,time:"10:00"}));
  assert.throws(()=>rule({frequency:"once",date:"2027-02-29",time:"10:00"}));
  assert.throws(()=>rule({frequency:"daily",time:"24:30"}));
});
test("one admission per occurrence, missed days coalesced, durable task history and owner-only administration",t=>{
  const f=fixture(t);
  const created=service("schedule.create",f.data);
  assert.deepEqual(service("schedule.create",f.data),created);
  assert.throws(()=>service("schedule.create",{...f.data,body:"other"}));
  assert.equal(created.nextAt,f.now+30000);
  assert.equal(f.work,null);
  f.tick(3*86400+40);
  const q=f.work;
  assert.equal(q.scheduleId,created.id);
  assert.equal(q.queuedAt,created.nextAt);
  let send,starts=0;
  const handle=trackedRun(q,()=>{},(params,cb)=>{
    starts++;send=cb;
    const actor={credential:params.serviceCredential};
    assert.throws(()=>service("schedule.list",{root:f.root},actor),/owner/);
    assert.match(params.prompt,/仅测试/);
    return {};
  });
  assert.equal(f.work,null);
  assert.equal(trackedRun(q,()=>{},()=>{starts++;}).reused,true);
  assert.equal(starts,1);
  assert.ok(f.row.nextAt>f.now);
  assert.equal(f.row.lastTaskId,handle.id);
  send({text:"测试完成"});send({done:true,exitCode:0});
  assert.equal(f.row.lastStatus,"completed");
  const history=service("schedule.history",f.row);
  assert.equal(history[0].result,"测试完成");
  assert.equal(history[0].due,created.nextAt);
  const primary=service("primary.read",{root:f.root,botId:f.bot.id});
  assert.equal(primary.turns[0].origin,"schedule");
  assert.equal(primary.turns[0].result,"测试完成");
  assert.equal(f.work,null);
  assert.throws(()=>service("schedule.pause",created),/更新/);
  const paused=service("schedule.pause",f.row);
  assert.equal(paused.enabled,false);
  assert.equal(service("schedule.active"),false);
  f.tick(86400);
  assert.equal(f.work,null);
  const edited=service("schedule.update",{...paused,time:"10:06"});
  assert.equal(edited.enabled,false);
  assert.ok(service("schedule.resume",edited).nextAt>f.now);
  service("schedule.delete",f.row);
  assert.equal(f.row,undefined);
});
test("a stale candidate cannot claim a changed task, manual run keeps cadence, failures pause",t=>{
  const f=fixture(t);
  service("schedule.create",f.data);
  const original=f.row.nextAt;
  service("schedule.run",f.row);
  const stale=f.work;
  service("schedule.pause",f.row);
  assert.throws(()=>trackedRun(stale,()=>{},()=>{}),/变化/);
  service("schedule.resume",f.row);
  service("schedule.run",f.row);
  assert.equal(f.work.manual,true);
  const run=trackedRun(f.work,()=>{},(_,cb)=>{cb({done:true});return {};});
  assert.equal(f.row.nextAt,original);
  f.tick(45);
  const task=f.work;
  assert.throws(()=>trackedRun({...task,prompt:"wrong"},()=>{},()=>{}),/变化/);
  assert.equal(service("task.list").length,1);
  trackedRun(task,()=>{},(_,cb)=>{cb({done:true,error:"fail"});return {};});
  assert.equal(f.row.enabled,false);
  assert.equal(f.row.lastStatus,"failed");
  assert.notEqual(f.row.lastTaskId,run.id);
  assert.equal(f.work,null);
  service("bot.delete",{id:f.bot.id});
  assert.equal(f.row,undefined);
});
test("a busy Bot defers a one-off run, an interrupted receipt blocks future work",t=>{
  const f=fixture(t);
  service("schedule.create",{...f.data,frequency:"once",date:"2028-01-04"});
  let done;
  trackedRun({root:f.root,agent:"codex",botId:f.bot.id,prompt:"busy"},()=>{},(_,cb)=>{done=cb;return {};});
  f.tick(30);
  assert.equal(f.work,null);
  done({done:true});
  const q=f.work;
  let finish;
  const task=trackedRun(q,()=>{},(_,cb)=>{finish=cb;return {};});
  try {
    assert.equal(f.row.enabled,false);
    assert.equal(f.row.nextAt,null);
    f.tick(32);
    assert.equal(f.row.lastStatus,"unknown");
    assert.throws(()=>service("schedule.run",f.row));
    assert.throws(()=>service("schedule.reconcile",{...f.row,taskId:task.id}));
    assert.equal(f.work,null);
    const db = new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"));
    try{db.prepare("DELETE FROM local_chat_runners WHERE taskId=?").run(task.id);}finally{db.close();}
    service("schedule.reconcile",{...f.row,taskId:task.id});
    assert.equal(f.row.lastStatus,"failed");
    assert.equal(f.work,null);
  } finally {finish({done:true,error:"stopped"});}
});
