import { rule, label, dateString, zone } from "./schedule-rule.mjs";

export function scheduleGuide(now = new Date()) {
  return [
    "本机日期 " + dateString(now) + " 周" + "日一二三四五六"[now.getDay()] + " " +
      now.toTimeString().slice(0,5) + "，时区 " + zone() + "。",
    "用户明确要求定时执行且信息充分时，在回复结尾、uwa-activities 之前仅提供一个 uwa-schedule 代码块。只提议，必须等用户在界面确认，禁止代为安排或声称已经创建。先问清不明确的时间。频率可用 once（需 date，YYYY-MM-DD）、daily、weekdays（周一到周五）、weekly（需 weekday，0 为周日，1 为周一）。time 为本机 24 小时制。body 必须能独立执行，不包含凭据。",
    '\x60\x60\x60uwa-schedule\n{"name":"工作日报告","body":"汇总上一工作日的进展，列出需要我处理的事。","frequency":"weekdays","time":"09:00"}\n\x60\x60\x60',
  ].join("\n");
}

// Treat assistant data as untrusted suggestions. No target, privileges, enabled
// flag, or id may come from the model. A valid proposal has no side effects.
export function readSchedule(body, makeId) {
  const fence = "\x60\x60\x60uwa-schedule";
  if (typeof body !== "string") return;
  const start = body.indexOf(fence);
  if (start < 0 || (start && body[start-1] !== "\n") ||
      body.lastIndexOf(fence) !== start || body.length - start > 68000) return;
  const m = /^\x60\x60\x60uwa-schedule\r?\n([\s\S]+?)\r?\n\x60\x60\x60\s*$/.exec(body.slice(start));
  if (!m) return;
  try {
    const data = JSON.parse(m[1]);
    const spec = rule(data);
    if (Object.keys(data).some(k=>k!=="name" && k!=="body" && !Object.hasOwn(spec,k)) ||
        typeof data.name!=="string" || !data.name.trim() || data.name.length>100 ||
        typeof data.body!=="string" || !data.body.trim() || data.body.length>32000 ||
        /[\u0000-\u001f\u007f]/.test(data.name) ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(data.name+data.body)) return;
    return {body:body.slice(0,start).trimEnd(), schedule:{
      name:data.name.trim(),body:data.body.trim(),...spec,key:makeId(),
    }};
  } catch {}
}
export const executionLabels = {
  cancelled:"已停止", failed:"失败", completed:"已完成", unknown:"待核对",
  running:"执行中", cancelling:"正在停止", queued:"排队中",
};
export function scheduledActivity(item, group, now) {
  const running = ["running","cancelling"].includes(item.lastStatus);
  const attention = item.lastStatus==="unknown" || (!item.enabled && !!item.reason &&
    !["已暂停","执行已停止","单次任务已触发"].includes(item.reason));
  const waiting = !running && (item.manualAt || item.enabled && item.nextAt<=now);
  if (!running && !attention && !waiting && !item.lastTaskId) return;
  if (!running && !attention && !waiting && ["cancelled","failed"].includes(item.lastStatus)) return;
  return {group,scheduleId:item.id,title:item.name,updated:item.lastUpdated || item.updated,
    category:attention?"attention":running?"running":waiting?"queued":"done",
    note:attention?item.reason:"定时任务",label:attention?"需核对":running?executionLabels[item.lastStatus]:waiting?"等待执行":"已完成"};
}

export function scheduleCard(parent, proposal, icon, open, disabled) {
  const card=document.createElement("div");
  card.className="schedule-card";
  const info=document.createElement("div");
  const title=document.createElement("strong");
  title.textContent=proposal.name;
  const text=document.createElement("small");
  text.textContent=label(proposal)+(proposal.createdId?" · 已创建":" · 等你确认");
  info.append(title,text);
  const button=document.createElement("button");
  button.type="button";
  button.textContent=proposal.createdId?"查看任务":"查看并确认";
  button.disabled=disabled;
  button.onclick=open;
  card.append(icon("calendar-clock"),info,button);
  const actions=parent.querySelector(":scope > .replyActions");
  parent.insertBefore(card,actions);
}
