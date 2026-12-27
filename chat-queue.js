import { memberEffort, resolveEffort } from "./effort.js";

// Persist this state with its conversation. Each non-room Bot owns its FIFO;
// room messages own a turn-level FIFO, so shared context has stable ordering.
export const waitingOnActivity = "主会话正在处理这项活动，完成后自动发送";
export const waitingForBot = reason => String(reason).startsWith("Bot 正在处理收件箱") ||
  reason==="Bot 正在执行其他任务，完成后自动发送" || reason===waitingOnActivity;
export const queueRequestKey = (g, b, entryId) => "chat-queue:"+g.id+":"+b.id+":"+entryId;
// Preserve the selected model for retained recipients, including "" (engine
// default). A newly addressed member uses the selection at edit confirmation.
export function queueModels(members, previous) {
  return Object.fromEntries(members.map(b => [b.id, previous?.[b.id] ?? b.model ?? ""]));
}
export function queueEfforts(members,previous) {
  return Object.fromEntries(members.map(b=>[b.id,previous?.[b.id] ?? memberEffort(b)]));
}
export function queuedEffort(entry,b) {
  // Missing on pre-effort queues means the original engine default.
  return resolveEffort(b.agent,entry.models?.[b.id] ?? b.model,entry.efforts?.[b.id]);
}
export const queue = (g, b) => b
  ? (b.messageQueue ||= [])
  : (g.roomQueue ||= []);
export const queueOwners = (g) => g.mode === "room"
  ? [{ g, b: null }]
  : g.bots.map((b) => ({ g, b }));
export function queueRows(g) {
  return queueOwners(g).flatMap(({g,b}) =>
    queue(g,b).map((entry) => ({g,b,entry}))
  ); // Each lane is already in its authoritative FIFO order.
}
// A pending item can move only within its contiguous unstarted lane segment.
// Running/unknown entries remain immovable barriers, including after reload.
export function pendingRange(items,entry) {
  const index=items.indexOf(entry);
  if(index<0||entry.state!=="pending")return null;
  let first=index,last=index;
  while(first>0&&items[first-1].state==="pending")first--;
  while(last+1<items.length&&items[last+1].state==="pending")last++;
  return {index,first,last};
}
export function movePending(items,entry,to) {
  const range=pendingRange(items,entry);
  if(!range||!Number.isInteger(to)||to<range.first||to>range.last||to===range.index)return false;
  items.splice(range.index,1);items.splice(to,0,entry);return true;
}
export function recoverQueues(g, uid) {
  let changed = false;
  for(const b of g.bots) {
    if(typeof b.queued === "string" && b.queued.trim()) {
      queue(g,b).push({id:uid(),text:b.queued,created:g.time||Date.now(),state:"pending"});
      changed=true;
    }
    if(Object.hasOwn(b,"queued")){delete b.queued;changed=true;}
  }
  for(const {b} of queueOwners(g)) {
    const items=queue(g,b);
    if(!items.length)continue;
    const owner=b||g;
    if(!owner.queuePaused||waitingForBot(owner.queuePaused))
      owner.queuePaused="重新打开应用，确认后继续";
    for(const item of items) if(item.state==="sending") item.state="unknown";
    changed=true;
  }
  return changed;
}
export function finishQueuedRun(g,b,result) {
  const active=b.pendingRun;
  if(!active)return;
  const owner=active.room?g:b;
  const items=queue(g,active.room?null:b);
  const item=items.find(x=>x.id===active.id);
  if(!item){delete b.pendingRun;return;}
  if(result!=="unknown")delete b.pendingRun;
  if(active.room) {
    item.results ||= {};
    item.results[b.id]=result;
    // Reveal a missing receipt even while other recipients are still running.
    // The turn is a FIFO barrier until every member has a terminal outcome.
    if(result==="unknown") item.state="unknown";
    else if(item.recipients.every(id=>["success","failed","cancelled"].includes(item.results[id])))
      items.splice(items.indexOf(item),1);
  } else if(result==="unknown") item.state="unknown";
  else items.splice(items.indexOf(item),1);
  if(!items.length)delete owner.queuePaused;
  else if(result!=="success")owner.queuePaused=result==="unknown"?"发送状态未知，先核对运行结果":result==="cancelled"?"已停止当前回复":"上一条消息失败";
}
