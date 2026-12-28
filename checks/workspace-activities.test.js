import test from "node:test";
import assert from "node:assert/strict";
import {workspacePlan,checkAssignments,assignedActivity,projectActivities,combineWorkspaces,continueActivity} from "../workspace-activities.js";
import {activityView,recordActivityResult,activityGuide} from "../bot-activities.js";
import {activityRows} from "../activity-center.js";
import {recoverQueues,queueRequestKey} from "../chat-queue.js";

const here={root:"/src/uwa"}, site={root:"/src/website"}, remote={target:"build",root:"/src/tools"};
const spaces=[here,site,remote];

test("workspace suggestions split named goals and retain their restrictions",()=>{
  const plan=workspacePlan("帮我优化 Uwa 的侧边栏，顺便看看 website 登录失败，不要提交。再检查服务器磁盘空间",spaces,here);
  assert.deepEqual(plan.map(row=>row.workspace),[here,site,null]);
  assert.equal(plan[1].text,"顺便看看 website 登录失败，不要提交");
  assert.throws(()=>checkAssignments(plan,spaces),/选择/);
  assert.deepEqual(workspacePlan("@uwa：检查入口\n@website: fix login",spaces,here).map(r=>r.text),["检查入口","fix login"]);
  assert.equal(workspacePlan("去 website 更新登录页",[...spaces,{root:"/backup/website"}],here)[0].workspace,null);
  assert.equal(workspacePlan("去 website 更新登录页",[...spaces,{root:"/backup/website",target:"host"}],here)[0].workspace,null);
  for(const text of ["同步 uwa 和 website","检查 tools","不要使用 website","SSH 连接 website"])
    assert.equal(workspacePlan(text,spaces,here)[0].workspace,null);
  for(const text of ["继续","1. 检查入口\n2. 写文档","修改 uwa","website.md","abc-website","foo@website.net",
      "/website","\x60\x60\x60\nwebsite\n\x60\x60\x60","在 src/website 下面"])
    assert.equal(workspacePlan(text,spaces,here),undefined,text);
  assert.equal(workspacePlan("",spaces,here,true)[0].workspace,here);
  const row={workspace:site,text:"fix"};
  for(const rows of [[row,row],[{...row,text:" "}],[{...row,workspace:remote}],[{...row,workspace:{...site}}]])
    assert.throws(()=>checkAssignments(rows,spaces));
});

test("one project keeps implementation, validation and follow-ups together",()=>{
  const rows=workspacePlan("@uwa: 改侧栏，顺便更新文档\n1. 跑测试\n2. 看下截图\n@website: 修复登录\n@uwa: 再检查窄屏",spaces,here);
  assert.deepEqual(rows.map(r=>r.workspace),[here,site]);
  assert.equal(rows[0].text,"改侧栏，顺便更新文档\n1. 跑测试\n2. 看下截图\n再检查窄屏");
  assert.equal(workspacePlan("1. 改入口\n2. 跑测试",spaces,here,true).length,1);
  assert.equal(workspacePlan("跟进 uwa",spaces,here,false,[],true)[0].workspace,here);
  assert.equal(workspacePlan("@website: 你好",spaces,here,false,[{name:"website"}]),undefined);
  assert.equal(workspacePlan("服务器是什么",spaces,here),undefined);
  assert.equal(workspacePlan("@missing: 检查",spaces,here)[0].workspace,null);
  assert.equal(combineWorkspaces([{workspace:site,text:"登录"},{workspace:site,text:"测试"}])[0].text,"登录\n测试");
  assert.equal(combineWorkspaces([{workspace:site,text:"登录"},{workspace:site,text:"独立事故",separate:true}]).length,2);
});

test("one owner confirmation creates separate queued activities with scoped histories and stable restart keys",()=>{
  let counter=0;
  const uid=()=>String(++counter);
  const primary=(id,p)=>({id,p,primary:true,primaryNode:"node",mode:"solo",profile:{id:"bot"},
    bots:[{id,profileId:"bot",name:"Luna",agent:"codex",model:"demo",efforts:{codex:"high"},
      session:"private",log:[{kind:"user",body:"private"}]}]});
  const a=primary("a",here),b=primary("b",site);
  b.bots[0].agent="opencode";
  const make=(parent,space)=>assignedActivity(a,parent,space,"fix","batch",uid,1);
  const first=make(a,here),second=make(b,site);
  assert.throws(()=>make(a,site));
  assert.throws(()=>make({...b,primaryNode:"foreign"},site));
  assert.throws(()=>make({...b,profile:{id:"other"}},site));
  assert.throws(()=>make(b,remote));
  assert.notEqual(first.id,second.id);
  assert.equal(activityView(a,[first,second])[0].task,first);
  assert.equal(activityView(b,[first,second])[0].task,second);
  const worker=second.bots[0],entry=worker.messageQueue[0];
  assert.equal(second.title,"website");
  const match=()=>[...projectActivities(a,[a,b,first,second]).values()].flat();
  assert.deepEqual(match(),[first,second]);
  assert.equal(activityView(b,[second])[0].state,"queued");
  assert.doesNotMatch(activityGuide(activityView(b,[second])),/website/);
  assert.equal(continueActivity(second,b,a,"test","new",uid,2,0).entry.text,"test");
  assert.equal(worker.messageQueue.length,1);
  assert.equal(worker.agent,"codex");
  assert.equal(worker.session,undefined);
  assert.deepEqual(worker.log,[]);
  assert.equal(entry.efforts[worker.id],"high");
  assert.equal(entry.models[worker.id],"demo");
  assert.equal(b.activities,undefined);
  const center=()=>[...activityRows([a,b,first,second],{archived:()=>false,busy:()=>false,primaryTasks:[]})];
  assert.deepEqual(center().map(row=>row.category),["queued","queued"]);
  const key=queueRequestKey(second,worker,entry.id);
  recoverQueues(second,uid);
  assert.ok(worker.queuePaused);
  assert.throws(()=>continueActivity(second,b,a,"again","other",uid,2,0));
  assert.equal(queueRequestKey(second,worker,entry.id),key);
  worker.messageQueue=[];
  recordActivityResult(second,{body:"ordinary reply"},true,2);
  assert.equal(activityView(b,[second])[0].state,"review");
  b.dismissedActivities=[second.activityOrigin.activityId];
  assert.equal(activityView(b,[second]).length,0);
  assert.deepEqual(match(),[first]);
});

test("Bot-defined goals share a workspace but own stable local identities and no automatic sends",()=>{
  let i=0;
  const uid=()=>"local"+(++i);
  const parent={id:"p",primary:true,primaryNode:"node",mode:"solo",p:here,profile:{id:"one"},
    bots:[{id:"p",profileId:"one",name:"Luna",agent:"codex",log:[]}]};
  const task=assignedActivity(parent,parent,here,"改版和线上故障","batch",uid,1);
  const id=task.activityOrigin.activityId;
  task.bots[0].messageQueue=[];
  const view=()=>activityView(parent,[task]);
  const save=(...rows)=>recordActivityResult(task,{body:"回复\n\x60\x60\x60uwa-activities\n"+JSON.stringify(rows)+"\n\x60\x60\x60"},true,3,uid);
  const ui={id,title:"改版",state:"open",note:"已实现并测试"};
  const incident={title:"线上故障",state:"waiting",note:"核实时间"};
  save(ui,incident);
  const goal=view().find(i=>i.title==="线上故障");
  assert.ok(goal.id.startsWith("local"));
  assert.equal(goal.task,undefined);
  assert.equal(view().length,2);
  save(ui,{...incident,id:goal.id,title:"恢复服务",state:"done"});
  assert.equal(view().find(i=>i.id===goal.id).title,"恢复服务");
  save(ui,{...incident,id:"foreign"});
  assert.equal(view().find(i=>i.id===id).state,"review");
  assert.equal(view().length,2);
  assert.deepEqual(task.bots[0].messageQueue,[]);
  assert.equal(parent.activities,undefined);
  parent.dismissedActivities=[goal.id];
  assert.deepEqual(view().map(i=>i.id),[id]);
});
