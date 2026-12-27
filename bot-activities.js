// Activities are a projection of one Bot's primary conversation. Metadata may
// describe work, but can never enqueue a message, run a command or grant access.
export const activityStates = {
  running: "进行中", waiting: "待你处理", open: "待继续", review: "待核对", replied:"已回复", done: "已完成",
};
const titleOf = text => text.trim().replace(/\s+/g, " ").slice(0, 64);

export function activityGuide(items = [], message = "") {
  const priority = a => message.includes("「" + a.title + "」") ? 2 : Number(!["done","replied"].includes(a.state));
  const recent = [...items].sort((a,b) => priority(b)-priority(a) || b.updated-a.updated).slice(0, 32);
  return [
    "你管理这个主会话的活动。请记录有实际执行步骤的工作，即使只有一个目标。用户交办多件事时，按独立目标拆分并在本轮实际处理。连续交办和追问时合并同一目标，复用已有 id。已有活动中 running 表示正在独立任务中执行，请勿重复执行。闲聊和简单问答无需记录。",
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

// During a run only show explicit lists. A model may group them differently.
export function beginActivities(message) {
  if (message.includes("```")) return [];
  const marker = /^(?:[-*•]\s+|\d+[.、)）](?!\d)\s*)/;
  const lines = message.split(/\r?\n|；|[，。](?=再|然后|顺便|另外|最后|并且)|\s+(?=\d+[.、)）](?!\d))/)
    .map(s => s.trim()).filter(s => s && !/[：:]$/.test(s));
  const marked = lines.filter(s => marker.test(s));
  const requests = marked.length >= 2 ? marked : lines.filter(s =>
    /^(请|帮|先|再|然后|顺便|另外|最后|并且|检查|修|写|整理|更新|添加|实现|测试|跑|分析|设计|改)/.test(s));
  const rows = [...new Set(requests.slice(0,32).map(s => titleOf(s.replace(marker,""))).filter(Boolean))];
  return rows.length >= 2 ? rows : [];
}

// Keep an opened thread stable when the primary report replaces a provisional
// title. A pending goal belongs to the local request, never to a provider ID.
export function runningActivities(user, progress, uid) {
  if(!user)return [];
  const list=beginActivities(user.body);
  if(!list.length && !user.usedTool && !user.progressHistory?.length)return [];
  const titles=list.length ? list : [titleOf(user.body)||"主会话任务"];
  const ids=user.pendingActivityIds ||= titles.map(()=>uid());
  return titles.map((title,index)=>({id:ids[index],title,note:progress||"",state:"running",
    pending:true,shared:titles.length>1,updated:user.time,progressHistory:user.progressHistory}));
}

export function finishActivities(group, user, reply, success, uid, now) {
  const parsed = success && reply && report(reply.body);
  const requested=beginActivities(user.body);
  const updates = parsed?.items || requested.map(title => ({
    title, state:"review", note:success ? "请核对本轮回复中的进展" : "本轮未正常结束，请核对执行结果",
  }));
  if(!updates.length && (user.progressHistory?.length || user.usedTool) && !reply?.body?.includes("```uwa-question")) {
    updates.push({title:titleOf(user.body)||"主会话任务",state:success?"replied":"review",
      note:success ? executionSummary(user) : "本轮未正常结束，请核对执行结果"});
  }
  const pending=user.pendingActivityIds||[];
  delete user.pendingActivityIds;
  if(!success && pending.length)user.activityFailed=true;
  if (!updates.length) return;
  const items = group.activities ||= [];
  // Reports can reorder goals. Reserve the exact matches before considering
  // a rename, and only infer a rename when one unambiguous pair remains.
  const titles=updates.map(update=>titleOf(update.title));
  const available=new Map(pending.map((id,i)=>[requested[i]||titleOf(user.body),id]));
  const matched=titles.map(title=>{
    const id=available.get(title);
    available.delete(title);
    return id;
  });
  if(available.size===1 && matched.filter(id=>!id).length===1)
    matched[matched.indexOf(undefined)]=available.values().next().value;
  const ids = new Set();
  for (const [index,update] of updates.entries()) {
    const title = titles[index];
    const prior = (parsed || update.state!=="replied") && (items.find(a => a.id === update.id) || items.find(a => a.title === title));
    const item = prior || {id:matched[index] || uid()};
    if (!prior) items.push(item);
    Object.assign(item, {title, state:update.state, note:update.note.trim(), updated:now});
    ids.add(item.id);
  }
  user.activityIds = [...ids];
  if (parsed) {
    reply.body = parsed.body || updates.map(x => x.title + " · " + (x.note || activityStates[x.state])).join("\n");
  }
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
    "正常回复后，在末尾单独汇报这一项活动，复用以下 id。state 只能是 done（已完成）、waiting（需要用户输入）或 open（仍有工作）。note 写实际结果或具体阻碍。",
    '```uwa-activities\n' + JSON.stringify([{id, title:task.title, state:"open", note:"进展"}]) + '\n```',
  ].join("\n");
}

// Keep the receipt with the child's log and cursor in one write. A successful
// provider exit by itself says nothing about completion of the user's goal.
export function recordActivityResult(task, reply, success, now) {
  const parsed = success && reply && report(reply.body);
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
  const rows=[...(primary.activities||[]),...extra];
  return rows.map(item => {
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

// Only project local owner turns with evidence of work. A model-supplied id
// must never select another turn, a child task or a navigation destination.
export function serviceActivityItems(primary, turns = []) {
  if (!primary?.primary || primary.p?.target || primary.profile?.remote || primary.closed) return [];
  const dismissed=new Set(primary.dismissedActivities);
  const rows=[];
  for(const turn of turns) {
    if(!["cli","desktop"].includes(turn.origin) || !/^[\w-]{1,160}$/.test(turn.id || ""))continue;
    const running=["running","cancelling"].includes(turn.state);
    const parsed=turn.state==="completed" && report(turn.result||"");
    const history=turn.progressHistory || [];
    if(!running && !parsed && !history.length && !turn.progress && !turn.lastTool)continue;
    const first=(turn.body||"").trim().split("\n",1)[0];
    const title=titleOf(first)||"主会话任务";
    const issue=executionIssue(turn);
    const summary=executionSummary(turn);
    const note=issue || (running ? turn.progress || history.at(-1)?.text || turn.lastTool :
      summary || titleOf(turn.result||"")) || "";
    const updates=parsed?.items || [{title,state:running?"running":turn.state==="completed"?"replied":"review",note}];
    updates.forEach((update,index)=>{
      const id="service-"+turn.id+"-"+index;
      if(!running && dismissed.has(id))return;
      rows.push({id, sourceTaskId:turn.id, service:true, title:titleOf(update.title),state:update.state,
        note:update.note.trim(),updated:turn.updated||turn.started,progressHistory:history,summary,shared:updates.length>1});
    });
  }
  return rows;
}
