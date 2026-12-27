// A workflow belongs to one immutable collaboration group. Steps and
// receipts are checkpointed in the same IndexedDB record as the transcript.
const kinds=new Set(["plan","worker","relay","summary"]);
export const stepLabels={plan:"拟定分工",worker:"执行",relay:"接力",summary:"汇总"};
export const stateLabels={
  pending:"待执行",preparing:"准备工作区",running:"进行中",done:"已完成",
  failed:"失败",unknown:"待核对",cancelled:"已停止",
};
export function createWorkflow(g) {
  if (!["lead","relay","parallel"].includes(g.mode)) return;
  if (!Array.isArray(g.bots) || g.bots.length<(g.mode==="lead"?2:1) || g.bots.length>6 ||
      g.bots.some(b=>!b || typeof b.id!=="string" || !b.id) ||
      new Set(g.bots.map(b=>b.id)).size!==g.bots.length) throw Error("协作成员不完整或重复");
  const steps=[];
  const add=(kind,b,needs=[])=>{
    const id=kind+"-"+b.id;
    steps.push({id,kind,botId:b.id,needs,state:"pending"});
    return id;
  };
  const [leader,...workers]=g.bots;
  if (g.mode==="lead") {
    const plan=add("plan",leader);
    const members=workers.map(b=>add("worker",b,[plan]));
    add("summary",leader,members);
  } else if (g.mode==="relay") {
    let prior;
    for(const b of g.bots)prior=add("relay",b,prior?[prior]:[]);
  } else {
    const slots=g.bots.filter(b=>b.slotId!=null);
    const ids=new Map(slots.map(b=>[b.slotId,"worker-"+b.id]));
    if (ids.size!==slots.length) throw Error("协作成员重复，请重新选择");
    for(const b of g.bots) {
      if (b.after!==undefined && !Array.isArray(b.after)) throw Error("前置步骤已变化，请重新确认");
      const deps=(b.after||[]).map(id=>ids.get(id));
      add("worker",b,deps);
    }
  }
  validateSteps(steps);
  return {mode:g.mode,version:1,steps};
}

export function validateSteps(steps) {
  if (!Array.isArray(steps) || steps.some(s=>!s || typeof s.id!=="string" || !s.id))
    throw Error("协作步骤不完整");
  const map=new Map(steps.map(s=>[s.id,s]));
  const visiting=new Set(),done=new Set();
  if(!steps.length || steps.length>7 || map.size!==steps.length)throw Error("协作步骤不完整");
  function visit(id){
    if(done.has(id))return;
    if(visiting.has(id))throw Error("不能互相等待，请取消其中一个前置步骤");
    const item=map.get(id);
    if (!item || !kinds.has(item.kind) || !Array.isArray(item.needs) ||
        new Set(item.needs).size!==item.needs.length)throw Error("前置步骤已变化，请重新确认");
    visiting.add(id);
    for(const dep of item.needs)visit(dep);
    visiting.delete(id);done.add(id);
  }
  for (const item of steps)visit(item.id);
}

// A saved graph is authoritative only if it still describes the original
// members and mode. Variable worker dependencies are allowed. Removing a
// coordinator approval gate or shortening a relay is not.
function validateWorkflow(g) {
  const {steps,mode,version}=g.workflow;
  if (version!==1 || mode!==g.mode) throw Error("流程版本或协作模式不匹配");
  validateSteps(steps);
  const expected=createWorkflow(g);
  if (!expected || expected.steps.length!==steps.length) throw Error("协作步骤缺失");
  const index=new Map(steps.map(s=>[s.id,s]));
  for (const item of expected.steps) {
    const step=index.get(item.id);
    if (!step || step.kind!==item.kind || step.botId!==item.botId || !Object.hasOwn(stateLabels,step.state) ||
        item.needs.some(id=>!step.needs.includes(id)) ||
        (step.kind!=="worker" && step.needs.length!==item.needs.length) ||
        (step.state!=="pending" && step.needs.some(id=>index.get(id)?.state!=="done")))
      throw Error("流程成员、状态或前置步骤已变化");
    if ((activeStep(step) || step.state==="unknown") &&
        (typeof step.requestId!=="string" || !/^[\w.-]+$/.test(step.requestId)))
      throw Error("缺少原始执行编号");
    if (step.attempts!==undefined && (!Array.isArray(step.attempts) || step.attempts.some(item=>
      !item || !["failed","cancelled"].includes(item.state) ||
      (item.taskId!==undefined && typeof item.taskId!=="string")))) throw Error("重试记录无法读取");
    if ((step.taskId!==undefined && typeof step.taskId!=="string") ||
        (step.report!==undefined && typeof step.report!=="string")) throw Error("执行记录无法读取");
  }
  if (g.approval && (mode!=="lead" || steps.some(s=>s.kind==="plan"?s.state!=="done":s.state!=="pending")))
    throw Error("分工确认记录不匹配");
}

export function changeDependency(steps,step,prior,checked) {
  if (step===prior || step.kind!=="worker" || prior.kind!=="worker" ||
      !steps.includes(step) || !steps.includes(prior) ||
      step.state!=="pending" || prior.state!=="pending")throw Error("只能调整未开始的成员分工");
  const before=step.needs;
  step.needs=checked?[...new Set([...before,prior.id])]:before.filter(id=>id!==prior.id);
  try{validateSteps(steps);}
  catch(e){step.needs=before;throw e;}
}
export const stepFor=(g,b,kind)=>!g.workflow?.invalid && g.workflow?.steps.find(s=>s.botId===b.id && s.kind===kind);
export const activeStep=s=>s.state==="preparing" || s.state==="running";
export const currentStep=(g,b)=>!g.workflow?.invalid && g.workflow?.steps.find(s=>s.botId===b.id && (activeStep(s)||s.state==="unknown"));
export const hasWorkflow=g=>!!(g?.workflow && !g.workflow.abandoned &&
  (g.workflow.invalid || !g.workflow.steps.every(s=>s.state==="done")));
export const stepMember=(g,s)=>g.bots.find(b=>b.id===s.botId);
export function readySteps(g) {
  if (!hasWorkflow(g) || g.approval || g.workflow.invalid || g.workflow.steps.some(s=>s.state==="unknown")) return [];
  if (requiresApproval(g)) return [];
  const done=new Set(g.workflow.steps.filter(s=>s.state==="done").map(s=>s.id));
  return g.workflow.steps.filter(s=>s.state==="pending" && s.needs.every(id=>done.has(id)));
}
function requiresApproval(g) {
  return g.mode==="lead" && !g.workflow.approvedAt &&
    g.workflow.steps.every(s=>s.kind==="plan"?s.state==="done":s.state==="pending");
}
export function recoverWorkflow(g) {
  const flow=g.workflow;
  if (!flow || flow.invalid) return false;
  try {validateWorkflow(g);}
  catch (error) {
    g.workflow={...(typeof flow==="object"?flow:{}),invalid:error.message};
    g.approval=false;
    return true;
  }
  if (flow.abandoned) return false;
  let changed=false;
  if (!g.approval && requiresApproval(g)) {
    // Old records may have been interrupted while confirming the plan.
    // Explicit confirmation is required before sending any new assignments.
    g.approval=true;
    changed=true;
  }
  for (const step of flow.steps) {
    if (!activeStep(step))continue;
    const b=stepMember(g,step);
    // Preparing precedes every provider call. A failed or interrupted
    // worktree may need inspection, but no prompt has been admitted yet.
    const preparing=step.state==="preparing";
    step.state=preparing?"cancelled":"unknown";
    b.state=preparing?"已停止":"状态未知";
    changed=true;
  }
  return changed;
}

export function approvePlan(g,time) {
  if (!g.approval || g.mode!=="lead" || !hasWorkflow(g) || g.workflow.invalid)
    throw Error("分工不在待确认状态");
  validateWorkflow(g);
  if (g.bots.slice(1).some(b=>typeof b.assignment!=="string" || !b.assignment.trim() || b.assignment.length>32000))
    throw Error("每位成员需要明确的分工，最多 32000 个字符");
  g.workflow.approvedAt=time;
  g.workflow.paused=false;
  g.approval=false;
}

export function retryWorkflowStep(g,step) {
  if (!hasWorkflow(g) || g.approval || g.workflow.invalid || !g.workflow.steps.includes(step) ||
      !["failed","cancelled"].includes(step.state) ||
      g.workflow.steps.some(s=>activeStep(s) || s.state==="unknown"))
    throw Error("只能重试已确认失败或停止的步骤");
  validateWorkflow(g);
  const {requestId,taskId,state,started,finished,exitCode,error}=step;
  (step.attempts ||= []).push({requestId,taskId,state,started,finished,exitCode,error});
  step.state="pending";
}

// The service key is already scoped by group + member. Use a stable suffix
// for this attempt even if two renderers are reacting to the same snapshot.
export function stepRequestId(step) {
  return "workflow-"+step.kind+"-"+((step.attempts?.length||0)+1);
}
export function beginStep(g,step,requestId,time) {
  if(!readySteps(g).includes(step))throw Error("请先完成前置步骤");
  if (typeof requestId!=="string" || !/^[\w.-]+$/.test(requestId) ||
      step.attempts?.some(attempt=>attempt.requestId===requestId)) throw Error("执行编号无效或已使用");
  const b=stepMember(g,step);
  Object.assign(step,{state:"preparing",requestId,started:time});
  delete step.taskId;
  delete step.finished;
  delete step.report;
  delete step.error;
  delete step.exitCode;
  b.state="准备工作区";
  delete b.taskId;
  b.eventCursor=0;
}
export function finishStep(g,step,result,time) {
  if(!step || !hasWorkflow(g) || g.workflow.invalid || !g.workflow.steps.includes(step) ||
      (!activeStep(step) && step.state!=="unknown"))return;
  const b=stepMember(g,step);
  const success=result==="success";
  step.state=success?"done":result==="cancelled"?"cancelled":result==="unknown"?"unknown":"failed";
  if (step.state!=="unknown")step.finished=time;
  const start=b.log.findLastIndex(m=>m.kind==="user");
  const response=b.log.slice(start+1).filter(m=>m.kind==="reply").map(m=>m.body).join("\n");
  b.state=stateLabels[step.state];
  if(step.state==="unknown")b.state="状态未知";
  if(!success) {
    step.error=b.log.slice(start+1).findLast(m=>m.kind==="error")?.body?.slice(0,1000);
    return;
  }
  // Keep the exact successful output for downstream handoff even if the
  // transcript later receives unrelated follow-up messages.
  delete step.error;
  step.report=response.slice(-10000).toWellFormed();
  if(step.kind==="plan") {
    const workers=g.bots.slice(1);
    let assignments;
    try {
      assignments=JSON.parse(response.slice(response.indexOf("["),response.lastIndexOf("]")+1));
      if (!Array.isArray(assignments) || assignments.length!==workers.length ||
          !assignments.every(s=>typeof s==="string" && s.trim() && s.length<=32000)) assignments=null;
    } catch {assignments=null;}
    workers.forEach((member,i)=>member.assignment=assignments?.[i]?.trim()||member.role||"");
    g.workflow.manualPlan=!assignments;
    g.approval=true;
  }
}

export function verifyStepReceipt(step,b,scope,receipt) {
  if (!receipt || receipt.requestKey!==scope.requestKey) throw Error("回执身份不匹配，未重新执行");
  const task=receipt.task;
  const user=b.log.findLast(m=>m.kind==="user");
  if (user?.workflowRequestId && user.workflowRequestId!==step.requestId)
    throw Error("原始消息与当前步骤不匹配，已暂停协作");
  const ids=[b.taskId,step.taskId,user?.taskId].filter(Boolean);
  if (task===null) {
    if (ids.length) throw Error("任务已有编号，缺少对应回执，无法继续");
    return null;
  }
  if (!task || typeof task.id!=="string" || !task.id || task.botId!==scope.botId ||
      task.sessionId!==scope.sessionId || task.target || task.origin!=="desktop" ||
      task.root!==scope.root || ids.some(id=>id!==task.id))
    throw Error("任务与成员不匹配，已暂停协作");
  return task;
}
export function stepPrompt(g,step) {
  const b=stepMember(g,step);
  const reports=step.needs.map(id=>g.workflow.steps.find(item=>item.id===id))
    .filter(s=>s.kind!=="plan").map(s=>{
      const member=stepMember(g,s);
      return member.name+" ["+(member.work?.branch || "共享目录")+"]\n"+(s.report||"未返回文字报告");
    }).join("\n\n");
  if(step.kind==="plan")return "仅做规划，不修改文件。为以下每位成员各分配一个不重叠的任务，包含验收标准。只返回 JSON 字符串数组，按成员顺序，每人一个字符串。\n"+
    g.bots.slice(1).map(x=>x.name+"："+x.role).join("\n");
  if(step.kind==="summary")return "仅根据以下成员报告汇总交付物、冲突风险、验证情况及未完成事项，不修改代码。\n"+reports;
  if(step.kind==="relay")return reports?"接续上一位成员的工作，完成自己的职责。\n"+reports:g.title;
  return [b.assignment||g.title,reports && "已完成的前置工作（供参考，独立工作树不会自动合并）：\n"+reports].filter(Boolean).join("\n\n");
}
export function workflowStatus(g) {
  if (!hasWorkflow(g)) return;
  if (g.workflow.invalid) return {done:0,total:0,label:"需检查流程",failed:true,ready:[],running:[]};
  const steps=g.workflow.steps, done=steps.filter(s=>s.state==="done").length;
  const unknown=steps.find(s=>s.state==="unknown");
  const failed=steps.find(s=>s.state==="failed"||s.state==="cancelled");
  const running=steps.filter(activeStep);
  const ready=readySteps(g);
  const first=unknown||running[0]||failed||ready[0];
  const names=running.map(s=>stepMember(g,s).name).join("、");
  let label=g.mode==="relay"?"继续接力":"继续协作";
  if (g.approval) label="待确认分工";
  else if(running.length)label="进行中";
  else if(unknown)label="待核对";
  else if(failed)label=failed.state==="failed"?"执行失败":"已停止";
  else if(ready[0]?.kind==="summary") label="待汇总";
  else if(ready[0]?.kind==="plan") label="待规划";
  return {done,total:steps.length,label,unknown,failed,ready,running,first,names};
}
