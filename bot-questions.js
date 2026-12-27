import MarkdownIt from "markdown-it";

// Replies can propose a choice. Only an explicit answer is queued as ordinary
// user text. A provider never decides the destination, receipt ID or action.
export const questionGuide = [
  "只有必要的决定才打断用户。需要用户选择时，输出一个独立的 uwa-question 代码块，放在 uwa-activities 之前。直接介绍要做的决定，不要提及代码块或协议名。给 2–8 个简短、不同的选项，简述取舍，至多推荐一个。等待明确回复，不要代选。选项仅是文字，不代表工具授权。",
  '```uwa-question\n{"question":"采用哪种布局？","multiple":false,"allowText":true,"options":[{"label":"紧凑","description":"适合小屏","recommended":true},{"label":"宽松","description":"方便阅读"}]}\n```',
].join("\n");

function validText(value, limit) {
  return typeof value === "string" && value.length <= limit && value.trim() &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value);
}
// Markdown decides which fences are actual top-level blocks. Prose after
// the block is common, and a quoted or nested example must stay literal.
let parser;
export function readQuestion(body, id, time) {
  if (typeof body!=="string" || !body.includes("uwa-question")) return;
  parser ||= new MarkdownIt("commonmark",{html:false});
  const fences=parser.parse(body,{}).filter(token=>token.type==="fence" &&
    token.level===0 && token.info.trim()==="uwa-question");
  if (fences.length!==1) return;
  const [fence]=fences;
  const [start,end]=fence.map;
  const lines=body.split(/\r\n?|\n/);
  const closing=lines[end-1];
  if (fence.content.length>10000 || end-start<3 || !/^ {0,3}(?:\x60{3,}|~{3,})[ \t]*$/.test(closing) ||
      !closing.trim().startsWith(fence.markup)) return;
  let data;
  try { data = JSON.parse(fence.content); } catch { return; }
  if (!validText(data?.question, 400) || !Array.isArray(data.options) ||
      data.options.length < 2 || data.options.length > 8 ||
      ["multiple","allowText"].some(k => k in data && typeof data[k] !== "boolean")) return;
  const options = [];
  for (let item of data.options) {
    if (typeof item === "string") item = {label:item};
    if (!validText(item?.label, 120) ||
        (item.description !== undefined && !validText(item.description, 400)) ||
        (item.recommended !== undefined && typeof item.recommended !== "boolean")) return;
    options.push({label:item.label.trim(), description:item.description?.trim() || "", recommended:!!item.recommended});
  }
  if (new Set(options.map(o=>o.label.normalize("NFKC").toLowerCase())).size !== options.length ||
      options.filter(o=>o.recommended).length > 1) return;
  const before=lines.slice(0,start).join("\n").trimEnd();
  const after=lines.slice(end).join("\n").replace(/^(?:[ \t]*\n)+/,"").trimEnd();
  return {
    body:[before,after].filter(Boolean).join("\n\n"),
    ...(after ? {questionBreak:before.length}:{}),
    decision:{id:id(), time, question:data.question.trim(), multiple:!!data.multiple,
      allowText:data.allowText !== false, options},
  };
}

export function attachQuestion(bot, reply, id, time) {
  if (reply?.kind!=="reply" || reply.decision) return false;
  const parsed=readQuestion(reply.body,id,time);
  if(!parsed)return false;
  const decisions=bot.decisions ||= [];
  const prior=decisions.find(q=>q.id===parsed.decision.id);
  if(prior)parsed.decision=prior;
  else decisions.push(parsed.decision);
  Object.assign(reply,parsed);
  return true;
}

export function recoverQuestion(group,id) {
  if(group.mode!=="solo" || group.p?.target || group.profile?.remote || group.bots.length!==1)return false;
  const [bot]=group.bots;
  if(bot.state!=="已完成" || bot.pendingRun || !bot.log?.length)return false;
  // Never turn past examples, intermediate output, or text followed by
  // another user message into new pending decisions on application upgrade.
  const reply=bot.log.findLast(m=>["reply","user","error"].includes(m.kind));
  return attachQuestion(bot,reply,id,reply?.time ?? group.time);
}

// A primary turn may have been started by the CLI or another desktop.
// Keep the service history immutable so an unchanged poll never redraws it.
const projected=new WeakMap();
function projectedCard(turn) {
  if (!turn || turn.state!=="completed" || !["desktop","cli"].includes(turn.origin) ||
      typeof turn.id!=="string" || !/^[\w-]{1,160}$/.test(turn.id) ||
      !turn.result?.includes("uwa-question")) return;
  if (!projected.has(turn))
    projected.set(turn,readQuestion(turn.result,()=>"turn-"+turn.id,turn.updated));
  return projected.get(turn);
}
export function registerLatestQuestion(group,turns) {
  const bot=group.bots[0],turn=turns?.at(-1);
  if (!group.primary || group.mode!=="solo" || group.p.target || group.profile.remote ||
      group.closed || !turn || bot.pendingRun || bot.taskId===turn.id) return false;
  const card=projectedCard(turn);
  if (!card || bot.decisions?.some(item=>item.id===card.decision.id)) return false;
  const recent=bot.log.findLast(m=>["user","reply","error"].includes(m.kind));
  if (recent && (!Number.isFinite(recent.time) || recent.time>=turn.started)) return false;
  (bot.decisions ||= []).push({...card.decision,taskId:turn.id});
  return true;
}
export function projectedReply(bot,turn,fallback) {
  const card=projectedCard(turn);
  const decision=card && bot.decisions?.find(item=>item.taskId===turn.id && item.id===card.decision.id);
  return decision ? {...card,decision} : {body:turn.result||fallback};
}

export function choiceText(decision, answer) {
  if (!decision || answer?.id !== decision.id || !Array.isArray(answer.selected) ||
      new Set(answer.selected).size !== answer.selected.length ||
      (!decision.multiple && answer.selected.length > 1) ||
      answer.selected.some(i => !Number.isInteger(i) || !decision.options[i]) ||
      typeof answer.text !== "string" || answer.text.length > 2000 || answer.text.includes("\0") ||
      (!decision.allowText && answer.text) || (!answer.selected.length && !answer.text.trim()))
    throw Error("请重新核对选项或补充说明");
  const labels = answer.selected.map(i=>decision.options[i].label);
  return ["关于「" + decision.question + "」", labels.length && "我选择 " + labels.join("、"), answer.text.trim()].filter(Boolean).join("\n");
}

// Queue removal or withdrawal reopens the original question. Keep the submitted
// answer in the existing transcript so the receipt and response are atomic.
export function questionState(bot, decision) {
  const queued = bot.messageQueue?.find(e => e.decisionId === decision.id);
  if (queued) return {text:queued.text, label:queued.state === "pending" ? "已加入队列" : queued.state === "unknown" ? "待核对" : "发送中"};
  const sent = bot.log.findLast(m => m.kind === "user" && m.decisionId === decision.id);
  if (sent) return {text:sent.body, label:"已回答"};
}
export const unanswered = bot => (bot.decisions || []).filter(q => !questionState(bot,q));
const edits = new WeakMap();
export function renderQuestion(parent, decision, state, {answer, defer, icon, disabled}) {
  const make = (root, tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    root.append(node);
    return node;
  };
  const card = make(parent,"div","decision-card");
  parent.querySelector(":scope > .question-followup, :scope > .replyActions")?.before(card);
  card.dataset.decision = decision.id;
  card.tabIndex = -1;
  const head = make(card,"div","decision-head");
  head.append(icon(state ? "circle-check" : "circle-help"));
  make(head,"small","",state?.label || (decision.deferred ? "稍后回答" : "等你选择"));
  if (!state && !decision.deferred) make(head,"small","",decision.multiple ? "可多选" : "单选");
  const title = make(card,"h3","",decision.question);
  title.id = "question-" + decision.id;
  card.setAttribute("aria-labelledby",title.id);
  if (state || disabled || decision.deferred) {
    card.classList.add("compact");
    if (state) make(card,"div","decision-answer",state.text.split("\n").slice(1).join("\n") || state.text);
    else if (!disabled) make(card,"button","", "现在回答").onclick = () => defer(false);
    return;
  }
  const draft = edits.get(decision) || {id:decision.id, selected:[], text:""};
  edits.set(decision,draft);
  const choices = make(card,"div","decision-choices");
  choices.setAttribute("role",decision.multiple ? "group" : "radiogroup");
  choices.setAttribute("aria-labelledby",title.id);
  const inputs = decision.options.map((option, index) => {
    const label = make(choices,"label");
    const field = make(label,"input");
    field.type = decision.multiple ? "checkbox" : "radio";
    field.name = title.id;
    field.checked = draft.selected.includes(index);
    const info = make(label,"div");
    const name = make(info,"div","decision-label",option.label);
    if (option.recommended) make(name,"small","decision-rec","推荐");
    if (option.description) make(info,"small","",option.description);
    field.onchange = () => {
      draft.selected = inputs.flatMap((el,i)=>el.checked ? [i] : []);
      update();
    };
    return field;
  });
  let note;
  if (decision.allowText) {
    note = make(card,"textarea");
    note.maxLength = 2000;
    note.rows = 1;
    note.placeholder = "也可以直接填写，或补充说明…";
    note.setAttribute("aria-label","其他回答或补充说明");
    note.value = draft.text;
    note.oninput = () => { draft.text = note.value; update(); };
  }
  const actions = make(card,"div","decision-actions");
  const later = make(actions,"button","","稍后回答");
  later.onclick = () => defer(true);
  const send = make(actions,"button","primary","提交回答");
  const error = make(card,"div","decision-error");
  error.setAttribute("role","alert");
  let pending = false;
  function update() {
    error.textContent = "";
    send.disabled = pending || (!draft.selected.length && !draft.text.trim());
    later.disabled = pending;
    for (const field of inputs) field.disabled = pending;
    if (note) note.disabled = pending;
  }
  send.onclick = async () => {
    if (pending || send.disabled) return;
    pending = true;
    update();
    try { await answer({...draft,selected:[...draft.selected]}); edits.delete(decision); }
    catch(e) { pending = false; update(); error.textContent = e.message; }
  };
  update();
}
