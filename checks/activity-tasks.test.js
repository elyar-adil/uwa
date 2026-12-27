import test from "node:test";
import assert from "node:assert/strict";
import {
  activityGuide, activityTaskGuide, activityView, createActivityChat, runningActivities,
  finishActivities, recordActivityResult, serviceActivityItems,
} from "../bot-activities.js";
import {activityRows} from "../activity-center.js";
import {combineHistory} from "../primary-history.js";
import {queueRequestKey, recoverQueues} from "../chat-queue.js";

const report = (...rows) => ({body: "回复\n```uwa-activities\n" + JSON.stringify(rows) + "\n```"});
function fixture() {
  let counter = 0;
  const uid = () => String(++counter);
  const primary = {
    id:"main", primary:true, mode:"solo", profile:{id:"bot"}, p:{root:"/demo"},
    bots:[{id:"main", profileId:"bot", name:"Milo", role:"tester", memory:"short",
      agent:"opencode", model:"demo", log:[{body:"unrelated"}], session:"private"}],
  };
  finishActivities(primary, {body:"request"}, report(
    {title:"A", state:"open", note:"A1", task:"fake"},
    {title:"B", state:"waiting", note:"B1"},
  ), true, uid, 1);
  const create = (i=0) => {
    const task=createActivityChat(primary,primary.activities[i],uid,2);
    const b=task.bots[0];
    assert.deepEqual(b.messageQueue,[]);
    b.messageQueue.push({id:uid(),text:"work",state:"pending",created:2,models:{[b.id]:b.model}});
    return task;
  };
  return {primary, create, uid};
}

test("owner handoffs preserve public activity, queue rows, distinct sources and explicit completion",()=>{
  const {primary}=fixture();
  const turn={id:"one",origin:"cli",state:"running",body:"移交工作",started:10,updated:11,
    progressHistory:[{text:"第一步",time:10},{text:"第二步",time:11}],result:""};
  const items=()=>serviceActivityItems(primary,[turn]);
  assert.equal(items()[0].note,"第二步");
  const page={turns:[turn],messages:[]};
  const before=combineHistory(null,page,false,new Set());
  assert.equal(combineHistory(before,structuredClone(page),false,new Set()),before);
  primary.bots[0].messageQueue=[{id:"q",state:"pending",text:"追加任务",created:3}];
  const rows=[...activityRows([primary],{busy:()=>false,archived:()=>false,
    primaryTasks:[{...turn,sessionId:primary.id}],serviceItems:items})];
  assert.equal(rows.filter(row=>row.category==="running").length,1);
  assert.ok(rows.some(row=>row.entryId==="q"));
  turn.state="completed";
  turn.result="答复";
  assert.equal(items()[0].state,"replied");
  turn.result=report({title:"修正问题",state:"done",note:"已核实",id:"forged"},
    {title:"后续",state:"waiting",note:"选择环境"}).body;
  assert.deepEqual(items().map(i=>i.state),["done","waiting"]);
  assert.ok(items().every(i=>i.id!=="forged" && i.sourceTaskId==="one"));
  turn.state="failed";
  assert.equal(items()[0].state,"review");
  primary.dismissedActivities=[items()[0].id];
  assert.deepEqual(items(),[]);
  assert.deepEqual(serviceActivityItems(primary,[{...turn,id:"two",origin:"schedule"}]),[]);
  assert.deepEqual(serviceActivityItems(primary,[{id:"three",state:"completed",origin:"cli",result:"问答"}]),[]);
  assert.deepEqual(serviceActivityItems({...primary,p:{target:"elsewhere"}},[turn]),[]);
});

test("running activities become independent conversations without submitting a prompt",()=>{
  const {primary,uid}=fixture();
  const user={body:"1. 补齐测试\n2. 对比截图",time:1};
  const items=runningActivities(user,"检查中",uid);
  assert.deepEqual(items.map(a=>a.title),["补齐测试","对比截图"]);
  const task=createActivityChat(primary,items[0],uid,2);
  assert.deepEqual(task.bots[0].messageQueue,[]);
  assert.equal(task.bots[0].session,undefined);
  assert.deepEqual(runningActivities(user,"检查中",uid),items);
  finishActivities(primary,user,report({title:"添加回归测试",state:"done",note:"已验收"},
    {title:"对比截图",state:"waiting",note:"需要新图片"}),true,uid,3);
  assert.equal(activityView(primary,[task]).find(a=>a.task)?.title,"添加回归测试");
  assert.equal(user.pendingActivityIds,undefined);
  const service=serviceActivityItems(primary,[{id:"via-cli",origin:"cli",body:"交接",state:"running"}]);
  const chat=createActivityChat(primary,service[0],uid,4);
  assert.equal(activityView(primary,[chat],service).at(-1).task,chat);
  assert.equal(activityView(primary,[{...chat,p:{root:"elsewhere"}}],service).at(-1).task,undefined);
});

test("reordered reports reserve exact matches and never guess between multiple renamed goals",()=>{
  const {primary,uid}=fixture();
  const user={body:"1. 查日志\n2. 写文档\n3. 跑测试",time:1};
  const [logs,docs,tests]=runningActivities(user,"",uid);
  const row=title=>({title,state:"done",note:title});
  finishActivities(primary,user,report(row("跑测试"),row("分析日志"),row("写文档")),true,uid,3);
  assert.deepEqual(user.activityIds,[tests.id,logs.id,docs.id]);
  const another={body:"1. 甲\n2. 乙",time:4};
  const pending=runningActivities(another,"",uid);
  finishActivities(primary,another,report(row("Z"),row("Y")),true,uid,5);
  assert.ok(pending.every(goal=>!another.activityIds.includes(goal.id)));
});

test("Activity tasks have one stable key per goal and private provider sessions", () => {
  const {primary, create} = fixture();
  assert.ok(!primary.activities[0].task);
  const first = create(), second = create(1);
  assert.equal(first.id, create().id);
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.bots[0].id, second.bots[0].id);
  const b = first.bots[0];
  assert.deepEqual(b.log, []);
  assert.equal(b.session, undefined);
  assert.deepEqual([b.profileId,b.role,b.memory,b.agent], ["bot","tester","short","opencode"]);
  assert.equal(b.messageQueue[0].models[b.id], "demo");
  assert.equal(b.messageQueue[0].text, "work");
  assert.doesNotMatch(activityTaskGuide(first), /unrelated|private|B1/);
  assert.match(activityTaskGuide(first), /"id":"1"/);
  assert.deepEqual(activityView(primary,[first,second]).map(i=>i.state), ["running","running"]);
  assert.equal(activityView(primary,[{...first,p:{root:"/elsewhere"}}])[0].task, undefined);
  assert.equal(activityView(primary,[{...first,profile:{id:"other"}}])[0].task, undefined);
  primary.p.target = "remote";
  assert.throws(create);
});

test("Independent result must explicitly name the exact activity, later primary follow-ups win", () => {
  const {primary, create, uid} = fixture();
  const task = create();
  task.bots[0].messageQueue = [];
  const view = () => activityView(primary, [structuredClone(task)]);
  const complete = {id:"1",title:"A",state:"done",note:"A2"};
  for (const reply of [undefined, {body:"ok"}, report({...complete,id:"2"}), report(complete,complete)]) {
    recordActivityResult(task, reply, true, 3);
    assert.equal(view()[0].state, "review");
    assert.equal(view()[1].state, "waiting");
  }
  recordActivityResult(task, report(complete), false, 4);
  assert.equal(view()[0].state, "review");
  const reply = report(complete);
  recordActivityResult(task, reply, true, 5);
  assert.equal(reply.body, "回复");
  assert.equal(view()[0].state, "done");
  assert.match(activityGuide(view()), /A2/);
  finishActivities(primary, {body:"follow-up"}, report({...complete,state:"open",note:"A3"}), true, uid, 6);
  assert.equal(view()[0].note, "A3");
  assert.equal(view()[0].task.id, task.id);
});

test("Reload pauses unstarted activity and holds an ambiguous admission for its original receipt", () => {
  const {primary,create,uid} = fixture();
  for (const sent of [true,false]) {
    const task = create();
    const b = task.bots[0], entry = b.messageQueue[0];
    const key = queueRequestKey(task,b,entry.id);
    if (sent) {
      entry.state = "sending";
      b.pendingRun = {id:entry.id, room:false};
      b.state = "状态未知";
    }
    assert.ok(recoverQueues(task,uid));
    assert.ok(b.queuePaused);
    assert.equal(entry.state, sent ? "unknown" : "pending");
    assert.equal(queueRequestKey(task,b,entry.id), key);
    assert.equal(activityView(primary,[task])[0].state, "review");
  }
});
