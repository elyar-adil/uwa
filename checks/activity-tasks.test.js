import test from "node:test";
import assert from "node:assert/strict";
import {
  activityGuide, activityTaskGuide, activityView, createActivityChat, declareActivity, runningActivities,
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
  assert.deepEqual(items(),[]);
  turn.activityPlan=[{title:"修正问题"}];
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
  assert.equal(items()[0].state,"open");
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
  assert.deepEqual(runningActivities(user,"检查中"),[]);
  for(const title of ["补齐测试","对比截图"])assert.ok(declareActivity(user,{title},[],uid));
  const items=runningActivities(user,"检查中");
  assert.deepEqual(items.map(a=>a.title),["补齐测试","对比截图"]);
  const task=createActivityChat(primary,items[0],uid,2);
  assert.deepEqual(task.bots[0].messageQueue,[]);
  assert.equal(task.bots[0].session,undefined);
  assert.deepEqual(runningActivities(user,"检查中"),items);
  finishActivities(primary,user,report({id:items[0].id,title:"添加回归测试",state:"done",note:"已验收"},
    {title:"对比截图",state:"waiting",note:"需要新图片"}),true,uid,3);
  assert.equal(activityView(primary,[task]).find(a=>a.task)?.title,"添加回归测试");
  assert.equal(user.activityPlan,undefined);
  const service=serviceActivityItems(primary,[{id:"via-cli",origin:"cli",body:"交接",state:"running",activityPlan:[{title:"交接"}]}]);
  const chat=createActivityChat(primary,service[0],uid,4);
  assert.equal(activityView(primary,[chat],service).at(-1).task,chat);
  assert.equal(activityView(primary,[{...chat,p:{root:"elsewhere"}}],service).at(-1).task,undefined);
});

test("only explicit goals survive across reports, independent of user lists and ordering",()=>{
  const {primary,uid}=fixture();
  const user={body:"1. 查日志\n2. 写文档\n3. 跑测试",time:1};
  for(const title of ["查日志","写文档","跑测试"])declareActivity(user,{title},[],uid);
  const [logs,docs,tests]=runningActivities(user,"");
  const row=title=>({title,state:"done",note:title});
  finishActivities(primary,user,report(row("跑测试"),row("查日志"),row("写文档")),true,uid,3);
  assert.deepEqual(user.activityIds,[tests.id,logs.id,docs.id]);
  const another={body:"1. 甲\n2. 乙",time:4};
  assert.deepEqual(runningActivities(another,""),[]);
  finishActivities(primary,another,report(row("Z")),true,uid,5);
  assert.equal(another.activityIds.length,1);
});

test("ordinary messages, progress, failures and tools never manufacture activities",()=>{
  const {primary,uid}=fixture();
  primary.activities=[];
  for(const success of [true,false]){
    for(const body of ["1. 补齐测试\n2. 对比截图","先修复，再测试","改小点","继续"]){
      const user={body,progressHistory:[{text:"查看文件"}],usedTool:true};
      assert.deepEqual(runningActivities(user,"检查中"),[]);
      finishActivities(primary,user,{body:"普通回复"},success,uid,2);
      assert.equal(user.activityIds,undefined);
      assert.deepEqual(primary.activities,[]);
      const turn={id:"one",body,origin:"cli",progress:"检查中",lastTool:"read",progressHistory:user.progressHistory};
      for(const state of ["running","cancelled","failed","completed"])
        assert.deepEqual(serviceActivityItems(primary,[{...turn,state}]),[]);
    }
  }
  primary.activities=[{id:"old",state:"replied",title:"继续"},{id:"auto",state:"review",note:"请核对本轮回复中的进展"},
    {id:"real",state:"waiting",title:"安装入口",note:"确认位置"}];
  assert.deepEqual(activityView(primary,[]).map(a=>a.id),["real"]);
  assert.equal(primary.activities.length,3);
  const conversation={...primary,activities:[],bots:[{name:"Luna",log:[{kind:"user",body:"再小点"}],
    retry:{message:"再小点"},state:"已完成"}]};
  const rows=working=>[...activityRows([conversation],{archived:()=>false,busy:()=>working,primaryTasks:[]})];
  assert.deepEqual(rows(false),[]);
  assert.deepEqual(rows(true).map(r=>[r.title,r.activityId]),[["主会话",undefined]]);
});

test("one goal keeps its identity through CLI and desktop amendments and reopening",()=>{
  const {primary,uid}=fixture();
  primary.activities=[];
  const first={id:"one",origin:"cli",state:"completed",updated:1,
    result:report({title:"引擎安装入口",state:"done",note:"已添加"}).body};
  const [goal]=serviceActivityItems(primary,[first]);
  const chat=createActivityChat(primary,goal,uid,2);
  const next={id:"two",origin:"cli",state:"running",updated:3,activityPlan:[{id:goal.id,title:"调整安装入口"}]};
  const view=()=>activityView(primary,[chat],serviceActivityItems(primary,[first,next]));
  assert.equal(view().length,1);
  assert.equal(view()[0].state,"running");
  next.state="completed";
  next.result=report({id:goal.id,title:"调整安装入口",state:"open",note:"已移动"}).body;
  assert.equal(view()[0].task,chat);
  assert.equal(view()[0].sourceTaskId,"two");
  const user={body:"图标再小一点",time:4};
  assert.equal(declareActivity(user,{title:"调整安装入口",id:goal.id},view(),uid),true);
  assert.equal(declareActivity(user,{title:"调整安装入口",id:goal.id},view(),uid),false);
  assert.equal(activityView(primary,[chat],[...serviceActivityItems(primary,[first,next]),...runningActivities(user)]).length,1);
  finishActivities(primary,user,report({id:goal.id,title:"调整安装入口",state:"done",note:"已缩小"}),true,uid,5,view());
  assert.deepEqual(user.activityIds,[goal.id]);
  assert.equal(view().length,1);
  assert.equal(view()[0].task,chat);
  assert.equal(view()[0].note,"已缩小");
  primary.dismissedActivities=[goal.id];
  assert.deepEqual(view(),[]);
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
  for (const reply of [undefined, {body:"ok"}]) {
    recordActivityResult(task,reply,true,3);
    assert.equal(view()[0].state,"open");
  }
  for (const reply of [report({...complete,id:"2"}), report(complete,complete)]) {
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
