// Activities are a projection of one Bot's primary conversation. Metadata may
// describe work, but can never enqueue a message, run a command or grant access.
export const activityStates = {
  waiting: "待你处理", open: "待继续", review: "待核对", done: "已完成",
};
const titleOf = text => text.trim().replace(/\s+/g, " ").slice(0, 64);

export function activityGuide(items = [], message = "") {
  const priority = a => message.includes("「" + a.title + "」") ? 2 : Number(a.state !== "done");
  const recent = [...items].sort((a,b) => priority(b)-priority(a) || b.updated-a.updated).slice(0, 32);
  return [
    "你管理这个主会话的活动。用户交办多件事时，按独立目标拆分并在本轮实际处理。连续交办和追问时合并同一目标，复用已有 id。闲聊和简单问答无需记录。",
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

export function finishActivities(group, user, reply, success, uid, now) {
  const parsed = success && reply && report(reply.body);
  const updates = parsed?.items || beginActivities(user.body).map(title => ({
    title, state:"review", note:success ? "请核对本轮回复中的进展" : "本轮未正常结束，请核对执行结果",
  }));
  if (!updates.length) return;
  const items = group.activities ||= [];
  const ids = new Set();
  for (const update of updates) {
    const title = titleOf(update.title);
    const prior = items.find(a => a.id === update.id) || items.find(a => a.title === title);
    const item = prior || {id:uid()};
    if (!prior) items.push(item);
    Object.assign(item, {title, state:update.state, note:update.note.trim(), updated:now});
    ids.add(item.id);
  }
  user.activityIds = [...ids];
  if (parsed) {
    reply.body = parsed.body || updates.map(x => x.title + " · " + (x.note || activityStates[x.state])).join("\n");
  }
}
