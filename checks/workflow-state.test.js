import assert from "node:assert/strict";
import test from "node:test";
import {createWorkflow,validateSteps,changeDependency,stepMember,readySteps,stepPrompt,beginStep,
  finishStep,workflowStatus,hasWorkflow,recoverWorkflow,approvePlan,retryWorkflowStep,
  stepRequestId,verifyStepReceipt} from "../workflow-state.js";
import {queueRequestKey} from "../chat-queue.js";
import {activityRows} from "../activity-center.js";

function team(mode="lead",count=3) {
  const g={id:"group",mode,title:"发布桌面版",p:{root:"/project"},time:1,bots:Array.from({length:count},(_,i)=>({
    id:"bot"+i,slotId:"slot"+i,name:["Theo","Luna","Mira"][i]||"Bot "+i,
    role:"工作 "+i,log:[],after:[],
  }))};
  g.workflow=createWorkflow(g);
  return g;
}
let clock=0;
const begin=(g,s)=>beginStep(g,s,"req"+(++clock),clock);
function finish(g,step,text,result="success") {
  const member=stepMember(g,step);
  member.log.push({kind:"user",body:step.kind},{kind:result==="success"?"reply":"error",body:text});
  finishStep(g,step,result,++clock);
}
function run(g,step,text,result) {
  begin(g,step);
  finish(g,step,text,result);
}
const ready=g=>readySteps(g).map(s=>s.id);
const activities=g=>[...activityRows([g],{archived:()=>false,busy:()=>false,primaryTasks:[]})];

test("a coordinator cannot dispatch until approval, dependencies gate summary and reports are immutable",()=>{
  const g=team();
  const [plan,a,b,summary]=g.workflow.steps;
  assert.deepEqual(ready(g),[plan.id]);
  assert.throws(()=>begin(g,a),/前置/);
  assert.throws(()=>approvePlan(g,1));
  run(g,plan,'分工\n["编写发布说明","检查截图"]');
  assert.equal(g.approval,true);
  assert.deepEqual(ready(g),[]);
  assert.equal(activities(g)[0].label,"待确认分工");
  assert.equal(g.bots[1].assignment,"编写发布说明");
  g.bots[2].assignment="    ";
  assert.throws(()=>approvePlan(g,++clock),/分工/);
  g.bots[2].assignment="核对新版截图";
  changeDependency(g.workflow.steps,b,a,true);
  assert.deepEqual(b.needs,[plan.id,a.id]);
  assert.throws(()=>changeDependency(g.workflow.steps,a,b,true),/互相等待/);
  assert.deepEqual(a.needs,[plan.id]);
  g.workflow.paused=true;
  approvePlan(g,++clock);
  assert.throws(()=>approvePlan(g,++clock));
  assert.equal(g.workflow.paused,false);
  assert.deepEqual(ready(g),[a.id]);
  assert.match(stepPrompt(g,a),/编写发布说明/);
  run(g,a,"发布说明已更新");
  assert.throws(()=>changeDependency(g.workflow.steps,b,a,false));
  g.bots[1].log.push({kind:"reply",body:"新消息不能覆盖前置任务"});
  assert.deepEqual(ready(g),[b.id]);
  assert.match(stepPrompt(g,b),/核对新版截图/);
  assert.match(stepPrompt(g,b),/发布说明已更新/);
  assert.doesNotMatch(stepPrompt(g,b),/新消息不能/);
  run(g,b,"截图已检查");
  assert.deepEqual(ready(g),[summary.id]);
  assert.match(stepPrompt(g,summary),/截图已检查/);
  run(g,summary,"全部完成");
  assert.equal(hasWorkflow(g),false);
  assert.deepEqual(ready(g),[]);
  assert.equal(workflowStatus(g),undefined);
  assert.throws(()=>begin(g,summary));
  assert.throws(()=>retryWorkflowStep(g,summary));
  finish(g,summary,"late failure","failed");
  assert.equal(summary.report,"全部完成");
});

test("malformed coordinator output requires manual review and missing assignments cannot be approved",()=>{
  for (const response of ["invalid",'[1,"text"]','["A",""]','["A"]',JSON.stringify(["x".repeat(32001),"B"])]) {
    const g=team();
    g.bots[2].role="";
    run(g,g.workflow.steps[0],response);
    assert.equal(g.workflow.manualPlan,true);
    assert.equal(g.approval,true);
    assert.equal(g.bots[1].assignment,g.bots[1].role);
    assert.throws(()=>approvePlan(g,++clock));
    assert.equal(readySteps(g).length,0);
  }
});

test("parallel failures leave independent successors ready, retry preserves receipts and cannot repeat successes",()=>{
  const g=team("parallel");
  g.bots[2].after=["slot0"];
  g.workflow=createWorkflow(g);
  const [a,b,c]=g.workflow.steps;
  assert.deepEqual(ready(g),[a.id,b.id]);
  begin(g,a);begin(g,b);
  assert.throws(()=>begin(g,b));
  b.taskId="attempt-1";b.exitCode=7;
  finish(g,b,"build failed","failed");
  assert.deepEqual(ready(g),[]);
  finish(g,a,"A complete");
  assert.deepEqual(ready(g),[c.id]);
  run(g,c,"C complete");
  assert.equal(workflowStatus(g).done,2);
  assert.equal(activities(g)[0].category,"attention");
  const prior=b.requestId;
  retryWorkflowStep(g,b);
  assert.throws(()=>retryWorkflowStep(g,b));
  assert.deepEqual(ready(g),[b.id]);
  begin(g,b);
  assert.notEqual(b.requestId,prior);
  assert.equal(b.error,undefined);
  assert.equal(b.attempts[0].taskId,"attempt-1");
  assert.equal(b.attempts[0].exitCode,7);
  assert.throws(()=>retryWorkflowStep(g,b));
  finish(g,b,"B complete");
  assert.equal(hasWorkflow(g),false);
  assert.equal(a.report,"A complete");
  assert.equal(c.report,"C complete");
});

test("relay uses only the preceding successful report and stops at a failed step",()=>{
  const g=team("relay");
  const [a,b,c]=g.workflow.steps;
  run(g,a,"first report");
  assert.match(stepPrompt(g,b),/first report/);
  run(g,b,"interrupted","cancelled");
  assert.deepEqual(ready(g),[]);
  assert.equal(workflowStatus(g).label,"已停止");
  retryWorkflowStep(g,b);
  run(g,b,"second report");
  assert.match(stepPrompt(g,c),/second report/);
  assert.doesNotMatch(stepPrompt(g,c),/first report/);
  run(g,c,"done");
  assert.equal(hasWorkflow(g),false);
});

test("attempt identity is durable across independent reloads and changes only on a confirmed retry",()=>{
  const g=team("lead"),step=g.workflow.steps[0];
  const key=stepRequestId(step);
  const snapshot=structuredClone(g);
  const fromCopy=stepRequestId(snapshot.workflow.steps[0]);
  assert.equal(key,fromCopy);
  assert.notEqual(key,stepRequestId(g.workflow.steps.at(-1)));
  assert.match(queueRequestKey(g,g.bots[0],key),/^chat-queue:group:bot0:[\w.-]+$/);
  assert.throws(()=>beginStep(g,step,"",++clock));
  beginStep(g,step,key,++clock);
  finish(g,step,"outage","failed");
  retryWorkflowStep(g,step);
  assert.notEqual(stepRequestId(step),key);
  assert.throws(()=>beginStep(g,step,key,++clock),/已使用/);
  beginStep(g,step,stepRequestId(step),++clock);
  finish(g,step,'["A","B"]');
  g.approval=false;
  assert.deepEqual(ready(g),[]);
  assert.equal(recoverWorkflow(g),true);
  assert.equal(g.approval,true);
  approvePlan(g,++clock);
  assert.equal(ready(g).length,2);
});

test("deterministic six-member dependency schedules preserve readiness after every restart",()=>{
  for(let seed=0;seed<64;seed++){
    const g=team("parallel",6);
    for(const [i,member] of g.bots.entries())
      member.after=g.bots.slice(0,i).filter((_,j)=>((seed>>(i+j)%6)&1)).map(b=>b.slotId);
    g.workflow=createWorkflow(g);
    const work=new Set();
    while(hasWorkflow(g)) {
      const batch=readySteps(g);
      assert.ok(batch.length);
      for(const s of batch) {
        assert.ok(s.needs.every(dep=>work.has(dep)));
        assert.equal(work.has(s.id),false);
        run(g,s,s.id);
        work.add(s.id);
      }
      const restored=structuredClone(g);
      assert.equal(recoverWorkflow(restored),false);
      assert.deepEqual(ready(g),ready(restored));
    }
    assert.equal(work.size,6);
  }
});

test("recovery distinguishes preparation from admitted work and never auto-retries an ambiguous execution",()=>{
  const g=team("parallel");
  const [a,b,c]=g.workflow.steps;
  begin(g,a);begin(g,b);
  b.state="running";b.taskId="running-id";g.bots[1].taskId=b.taskId;
  g.bots[1].eventCursor=31;
  const restored=structuredClone(g);
  assert.equal(recoverWorkflow(restored),true);
  const [preparing,running]=restored.workflow.steps;
  assert.equal(preparing.state,"cancelled");
  assert.equal(running.state,"unknown");
  assert.equal(restored.bots[1].state,"状态未知");
  assert.equal(restored.bots[1].eventCursor,31);
  assert.equal(workflowStatus(restored).label,"待核对");
  assert.deepEqual(ready(restored),[]);
  assert.equal(recoverWorkflow(restored),false);
  assert.throws(()=>retryWorkflowStep(restored,running));
  assert.throws(()=>retryWorkflowStep(restored,preparing));
  finish(restored,running,"receipt replay");
  assert.deepEqual(ready(restored),[c.id]);
  retryWorkflowStep(restored,preparing);
  assert.deepEqual(ready(restored),[a.id,c.id]);
});

test("invalid or cyclic records block only their own workflow, missing graph never authorizes changed work",()=>{
  const bad=team("parallel");
  for(const mutate of [
    g=>g.workflow.steps[1].needs.push("missing"),
    g=>g.workflow.steps[0].needs.push(g.workflow.steps[0].id),
    g=>g.workflow.steps[0].botId="different",
    g=>g.workflow.steps[0].state="unrecognized",
    g=>g.workflow.steps.pop(),
    g=>g.workflow.steps=null,
    g=>g.workflow.version=99,
  ]) {
    const g=structuredClone(bad);mutate(g);
    assert.doesNotThrow(()=>recoverWorkflow(g));
    assert.ok(g.workflow.invalid);
    assert.deepEqual(ready(g),[]);
    assert.equal(workflowStatus(g).label,"需检查流程");
    assert.throws(()=>begin(g,bad.workflow.steps[0]));
  }
  const invalid=team("parallel");
  invalid.bots[1].slotId=invalid.bots[0].slotId;
  assert.throws(()=>createWorkflow(invalid));
  const lead=team();
  lead.workflow.steps[1].needs=[];
  recoverWorkflow(lead);
  assert.ok(lead.workflow.invalid);
  assert.deepEqual(ready(lead),[]);
  assert.throws(()=>validateSteps([]));
  assert.throws(()=>createWorkflow({...bad,bots:[]}));
  assert.throws(()=>createWorkflow({...bad,bots:bad.bots.slice(0,1),mode:"lead"}));
  assert.equal(createWorkflow({...bad,mode:"solo"}),undefined);
  assert.equal(createWorkflow({...bad,mode:"room"}),undefined);
  assert.equal(recoverWorkflow({mode:"room",bots:[]}),false);
});

test("receipt checks bind local request, task, session, member and original transcript before replay",()=>{
  const g=team("relay"),step=g.workflow.steps[0],b=g.bots[0];
  begin(g,step);step.state="running";
  const scope={requestKey:"chat-queue:group:bot0:"+step.requestId,botId:null,sessionId:"group:bot0",root:"/project"};
  const row={id:"T1",botId:null,sessionId:scope.sessionId,root:scope.root,origin:"desktop",state:"completed"};
  const receipt={requestKey:scope.requestKey,task:row};
  b.log.push({kind:"user",body:"start",workflowRequestId:step.requestId,taskId:row.id});
  step.taskId=b.taskId=row.id;
  recoverWorkflow(g);
  assert.equal(verifyStepReceipt(step,b,scope,receipt),row);
  for(const update of [{id:"T2"},{origin:"bot-inbox"},{target:"foreign"},{botId:"B"},
    {sessionId:"other"},{root:"/other"}]) {
    assert.throws(()=>verifyStepReceipt(step,b,scope,{...receipt,task:{...row,...update}}));
  }
  assert.throws(()=>verifyStepReceipt(step,b,scope,{...receipt,requestKey:"other"}));
  assert.throws(()=>verifyStepReceipt(step,b,scope,{...receipt,task:null}));
  delete step.taskId;delete b.taskId;
  assert.throws(()=>verifyStepReceipt(step,b,scope,{...receipt,task:null}));
  delete b.log[0].taskId;
  assert.equal(verifyStepReceipt(step,b,scope,{...receipt,task:null}),null);
});
