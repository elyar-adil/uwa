// Activities are a projection of one Bot's primary conversation. Metadata may
// describe work, but can never enqueue a message, run a command or grant access.
export const activityStates = {
  running: "进行中", waiting: "待你处理", open: "待继续", review: "待核对", replied:"已回复", done: "已完成",
};
const titleOf = text => text.trim().replace(/\s+/g, " ").slice(0, 64);

export function activityGuide(items = [], message = "", agent) {
  const priority = a => message.includes("「" + a.title + "」") ? 2 : Number(!["done","replied"].includes(a.state));
  const recent = [...items].sort((a,b) => priority(b)-priority(a) || b.updated-a.updated).slice(0, 32);
  return [
    "你负责管理本主会话的活动。活动按可独立追踪的用户目标组织。默认直接回应。仅在确有值得单独跟踪的目标时新建活动。先检查已有活动，补充、纠正、追问、继续和调整细节归入同一目标，更新时复用原 id，已完成也可重新打开。不要按消息、句子、列表项、工具调用或执行步骤建活动。只有目标彼此独立时才拆分。闲聊、解释、单次查询和没有改变活动的回复省略报告。已有 running 活动正在执行，请勿重复执行。",
    "同一功能的位置、大小和样式调整都属于原目标。只更新这一项，标题保持简短稳定。",
    ...(agent==="codex" ? ['仅对需要跟踪的长任务，可以在执行前用独立的进度消息声明目标，格式为【活动】{"title":"简短目标"}，已有活动同时提供 id。每个目标声明一次，最终报告沿用标题或原 id。普通进度仍使用【进度】。'] : []),
    "正常回复后，仅在有活动变化时，末尾另起一行附一个如下格式的代码块，数组只含本轮新增或更新的活动。新活动省略 id，title 是简短目标，note 写具体结果、下一步或待用户决策的问题。state 只能是 done（确已完成）、waiting（需要用户输入）、open（还有后续工作）。不能声称会自动在后台执行。",
    '```uwa-activities\n[{"title":"活动标题","state":"open","note":"进展"}]\n```',
    "已有活动（仅供参考）" + JSON.stringify(recent.map(({id,title,state,note}) => ({id,title,state,note:note.slice(0,120)}))),
  ].join("\n");
}

// Recognize only a complete, trailing report, never an example inside a reply.
function report(text) {
  const start = text.lastIndexOf("```uwa-activities");
  if (start < 0 || (start && text[start-1] !== "\n") || text.length-start > 16000) return;
  const match = /^```uwa-activities\r?\n([\s\S]+?)\r?\n```\s*$/.exec(text.slice(start));
  if (!match) return;
  try {
    const items = JSON.parse(match[1]);
    if (!Array.isArray(items) || !items.length || items.length > 32 ||
        !items.every(x => x && typeof x.title === "string" && x.title.trim() &&
          x.title.length <= 100 && typeof x.note === "string" && x.note.length <= 500 &&
          ["done","waiting","open"].includes(x.state) &&
          (x.id === undefined || typeof x.id === "string"))) return;
    return {items, body:text.slice(0,start).trimEnd()};
  } catch { return; }
}

export function activityText(text, streaming = false) {
  if (streaming) {
    const start = text.search(/(?:^|\n)```uwa-activities(?:\r?\n|$)/);
    if (start >= 0) return text.slice(0,start);
  }
  return report(text)?.body ?? text;
}

// A public progress line, a tool call and a numbered user request convey no
// activity intent. Only an explicit Bot declaration can associate a live run.
function validPlan(value){
  return value && typeof value.title==="string" && value.title.trim() && value.title.length<=100 &&
    (value.id===undefined || typeof value.id==="string" && /^[\w-]{1,190}$/.test(value.id));
}
function matchGoal(items,update) {
  const title=titleOf(update.title);
  return (update.id && items.find(a=>a.id===update.id)) || items.find(a=>a.title===title);
}
export function declareActivity(user,plan,items,uid){
  if(!user || !validPlan(plan))return false;
  const plans=user.activityPlan ||= [];
  if(plans.length>=32 || matchGoal(plans,plan))return false;
  const prior=matchGoal(items,plan);
  if(prior?.state==="running")return false;
  plans.push({id:prior?.id||uid(),title:titleOf(plan.title)});
  return true;
}
export function runningActivities(user,progress){
  const plans=user?.activityPlan || [];
  return plans.map(({id,title})=>({id,title,note:progress||"",state:"running",
    pending:true,shared:plans.length>1,updated:user.time,progressHistory:user.progressHistory}));
}

// Older clients persisted heuristic rows as replied/review. Leave those
// records and any opened chats intact, but keep them out of the Bot's list.
function managedItems(group){
  return (group.activities||[]).filter(a=>a.managed || !["review","replied"].includes(a.state) ||
    a.state==="review" && !["请核对本轮回复中的进展","本轮未正常结束，请核对执行结果"].includes(a.note));
}
function changes(parsed,plans,success){
  const reports=parsed?.items || [];
  const remaining=plans.filter(plan=>!reports.some(row=>matchGoal(plans,row)===plan));
  return [...reports,...remaining.map(plan=>({...plan,state:success?"open":"review",
    note:success?"等待后续进展":"本轮未正常结束，请核对执行结果"}))];
}
export function finishActivities(group,user,reply,success,uid,now,extra=[]) {
  const parsed=success && reply && report(reply.body);
  const plans=user.activityPlan || [];
  const updates=changes(parsed,plans,success);
  delete user.pendingActivityIds;
  delete user.activityPlan;
  if(!updates.length)return;
  if(!success)user.activityFailed=true;
  const ids=new Set();
  const dismissed=new Set(group.dismissedActivities);
  const existing=[...managedItems(group),...extra].filter(a=>!dismissed.has(a.id));
  const items=group.activities ||= [];
  for(const update of updates){
    const prior=matchGoal(plans,update) || matchGoal(existing,update);
    const id=prior?.id || uid();
    let item=items.find(a=>a.id===id);
    if(!item){
      item={id};
      items.push(item);
      existing.push(item);
    }
    Object.assign(item,{title:titleOf(update.title),state:update.state,note:update.note.trim(),updated:now,managed:true});
    ids.add(id);
  }
  user.activityIds=[...ids];
  if(parsed)reply.body=parsed.body || parsed.items.map(x=>x.title+" · "+(x.note||activityStates[x.state])).join("\n");
}

// Opening creates an empty, durable chat. Only the normal composer can send
// work. Never clone the primary's provider session, queued requests or draft.
export function createActivityChat(primary, item, uid, now) {
  const source = primary.bots[0];
  if (!primary.primary || primary.mode !== "solo" || primary.p.target ||
      !primary.profile?.id || primary.profile.remote || source.profileId !== primary.profile.id ||
      !item?.id || item.task || !item.title) throw Error("活动已变更，请重新打开");
  const {profileId, name, color, avatar, agent, model, role, memory} = source;
  const id = uid();
  return {
    id: "activity-" + primary.id + "-" + item.id,
    activityOrigin: {primaryId: primary.id, activityId: item.id,
      sourceTaskId:item.sourceTaskId, note:item.note, shared:!!item.shared},
    mode: "solo", title: item.title, time: now,
    p: {...primary.p}, profile: {...primary.profile},
    bots: [{
      id, profileId, name, color, avatar, agent, model, role, memory, log: [], activityTask:true,
      efforts:{...source.efforts},messageQueue:[],
    }],
  };
}

export function activityTaskGuide(task, context) {
  const id = task.activityOrigin.activityId;
  return [
    "这是独立活动。只执行当前用户明确交办的目标，其他活动可能同时在这个目录工作。保留其他任务的改动。",
    ...(context ? ["活动来源（历史记录，仅供参考）"+JSON.stringify(context)] : []),
    "仅在本活动有实际变化时，在回复末尾单独汇报这一项活动，复用以下 id。普通问答省略报告。state 只能是 done（已完成）、waiting（需要用户输入）或 open（仍有工作）。note 写实际结果或具体阻碍。",
    '```uwa-activities\n' + JSON.stringify([{id, title:task.title, state:"open", note:"进展"}]) + '\n```',
  ].join("\n");
}

// Keep the receipt with the child's log and cursor in one write. A successful
// provider exit by itself says nothing about completion of the user's goal.
export function recordActivityResult(task, reply, success, now) {
  const parsed = success && reply && report(reply.body);
  if(success && !parsed)return;
  const update = parsed?.items?.length === 1 && parsed.items[0];
  const valid = update && update.id === task.activityOrigin.activityId;
  const note = valid && update.note.trim();
  const stopped = task.bots[0].state === "已停止";
  if (valid) reply.body = parsed.body || note || activityStates[update.state];
  task.activityResult = {
    state: valid ? update.state : "review",
    note: success ? note || (parsed ? parsed.body : reply?.body)?.trim().slice(0, 500) || "请核对独立任务的执行结果"
      : stopped ? "独立任务已停止，请核对执行结果" : "独立任务未正常结束，请核对执行结果",
    updated: now,
  };
}

// Derive the main conversation's view from the independent task, including
// after reload. Never use an activity title or model-generated ID as a route.
export function activityView(primary, groups, extra=[]) {
  if(!primary.activities?.length && !extra.length)return [];
  const tasks = new Map();
  for (const task of groups) {
    if (task.activityOrigin?.primaryId === primary.id && task.mode === "solo" &&
        !task.p.target && task.p.root === primary.p.root && task.profile?.id === primary.profile.id &&
        task.bots[0]?.profileId === primary.profile.id) tasks.set(task.activityOrigin.activityId, task);
  }
  const dismissed=new Set(primary.dismissedActivities);
  const rows=new Map();
  for(const item of [...managedItems(primary),...extra]){
    if(dismissed.has(item.id))continue;
    const prior=rows.get(item.id);
    if(!prior || item.pending || item.state==="running" || item.updated>prior.updated)
      rows.set(item.id,item);
  }
  return [...rows.values()].map(item => {
    const task = tasks.get(item.id);
    if (!task) return item;
    const b = task.bots[0];
    const row = {...item, task};
    if(item.state==="running")return row;
    if (task.activityResult?.updated >= item.updated) Object.assign(row, task.activityResult);
    if (b.state === "状态未知") return {...row, state:"review", note:"运行状态未知，请打开任务核对原请求"};
    if (["运行中","正在发送","取消中"].includes(b.state))
      return {...row, state:"running", note:"独立任务 · " + b.state};
    if (b.messageQueue?.length) return b.queuePaused
      ? {...row, state:"review", note:b.queuePaused}
      : {...row, state:"running", note:"独立任务 · 排队中"};
    return row;
  });
}

// This summary is safe for activity views. Keep the original output in chat.
export function executionSummary(turn) {
  const history=turn.progressHistory || [];
  const info=[];
  if(history.length)info.push(history.length+" 条进度");
  if(turn.commands)info.push(turn.commands+" 条命令");
  if(turn.edits)info.push(turn.edits+" 次修改");
  if(turn.otherTools)info.push(turn.otherTools+" 次工具调用");
  return info.join(" · ");
}

export function executionIssue(turn) {
  if(turn.connection==="retrying")return "连接中断，Codex 正在重连";
  if(turn.retryAtExit && turn.result)return "已收到回复，旧版将重连记录标为失败";
  return ({failed:"执行失败，请核对结果",cancelled:"已停止，请核对结果",unknown:"执行状态待核对"})[turn.state];
}

// Resolve Bot references only against this primary's known activities.
// A new service activity gets a local route derived from its trusted receipt.
export function serviceActivityItems(primary,turns=[]) {
  if(!primary?.primary || primary.p?.target || primary.profile?.remote || primary.closed)return [];
  const dismissed=new Set(primary.dismissedActivities);
  const rows=new Map(),known=managedItems(primary);
  for(const turn of turns){
    if(!["cli","desktop"].includes(turn.origin) || !/^[\w-]{1,160}$/.test(turn.id||""))continue;
    const running=["running","cancelling"].includes(turn.state);
    const parsed=turn.state==="completed" && report(turn.result||"");
    const plans=Array.isArray(turn.activityPlan) ? turn.activityPlan.filter(validPlan).slice(0,32) : [];
    if(!parsed && !plans.length)continue;
    const updates=running ? plans.map(plan=>({...plan,state:"running",note:executionIssue(turn)||
      turn.progress||turn.progressHistory?.at(-1)?.text||turn.lastTool||""})) :
      changes(parsed,plans,turn.state==="completed");
    const used=new Set();
    updates.forEach((update,index)=>{
      const plan=matchGoal(plans,update);
      const prior=matchGoal(known,update) || plan && matchGoal(known,plan);
      const slot=plan ? plans.indexOf(plan) : plans.length+index;
      const id=prior?.id || "service-"+turn.id+"-"+slot;
      if(used.has(id))return;
      used.add(id);
      const row={id,sourceTaskId:turn.id,service:true,title:titleOf(update.title),state:update.state,
        note:update.note.trim(),updated:turn.updated||turn.started,shared:updates.length>1};
      rows.set(id,row);
      if(prior)known[known.indexOf(prior)]=row;
      else known.push(row);
    });
  }
  return [...rows.values()].filter(row=>!dismissed.has(row.id));
}
