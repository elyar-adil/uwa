// Owner projection only: link durable execution receipts, never match on names
// or infer local executions from task IDs issued by a different node.
const labels = {
  queued: "排队中", running: "运行中", cancelling: "取消中", completed: "已完成",
  failed: "失败", cancelled: "已取消", rejected: "已拒绝", unknown: "待核对",
};
const origins = { delegation: "委派执行", "bot-inbox": "Bot 来信", desktop: "桌面", cli: "CLI",schedule:"定时任务" };
const stateLabel = state => labels[state] || state || "未确认";
export function executionTree(tasks, delegations, names, query = "") {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const children = new Set();
  const parents = new Map(tasks.map(task => [task.id, { id: task.id, task, children: [] }]));
  for (const receipt of delegations) {
    let parent = parents.get(receipt.parentTaskId);
    if (!parent) {
      parent = { id: receipt.parentTaskId, task: null, children: [] };
      parents.set(parent.id, parent);
    }
    const task = !receipt.remoteBinding && receipt.childTaskId ? byId.get(receipt.childTaskId) : null;
    // The stored relationship is authoritative. A missing execution is not a
    // failure; queued work and remote jobs may have no local execution row.
    const child = task && task.botId === receipt.recipientId && task.origin === "delegation" &&
      task.id !== parent.id ? task : null;
    if (child) children.add(child.id);
    parent.children.push({ receipt, task: child });
  }
  const needle = query.trim().toLowerCase();
  const text = value => String(value ?? "").toLowerCase();
  const matches = values => values.some(value => text(value).includes(needle));
  const taskMatches = task => task && matches([task.id, task.botId, names.get(task.botId),
    task.agent, task.root, task.target, task.state, stateLabel(task.state), task.origin,
    origins[task.origin], task.sessionId]);
  const receiptMatches = r => matches([r.id, r.parentTaskId, r.childTaskId, r.retryOf,
    r.recipientId, names.get(r.recipientId), r.senderId, names.get(r.senderId), r.body,
    r.state, stateLabel(r.state), r.remoteBinding?.nodeId, r.remoteBinding?.root,
    r.remoteBinding?.botId, r.result?.childTaskId, r.error]);
  const attention = parent => ["running", "cancelling", "unknown"].includes(parent.task?.state) ||
    parent.children.some(c => ["queued", "running", "cancelling", "unknown"].includes(c.receipt.state));
  return [...parents.values()].filter(parent =>
    // Workers cannot delegate in the current service; retain a parent if a
    // future service records children of its own, rather than lose evidence.
    (!children.has(parent.id) || parent.children.length) &&
    (!needle || taskMatches(parent.task) || parent.children.some(c => receiptMatches(c.receipt) || taskMatches(c.task))))
    .sort((a, b) => Number(attention(b)) - Number(attention(a)));
}
function el(parent, tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  if (cls) node.className = cls;
  parent.append(node);
  return node;
}
function status(parent, state) {
  const node = el(parent, "span", stateLabel(state), "execution-state");
  node.dataset.state = state || "unknown";
}
function field(parent, label, value) {
  if (value == null || value === "") return;
  const line = el(parent, "div", null, "execution-field");
  el(line, "span", label);
  el(line, "span", value);
}
function toggle(parent, id, open, title, { defaultOpen = false, technical = false } = {}) {
  const details = el(parent, "details", null, technical ? "execution-technical" : "execution-disclosure");
  details.open = open.has(id) ? open.get(id) : defaultOpen;
  details.ontoggle = () => {
    if (details.isConnected) open.set(id, details.open);
  };
  const summary = el(details, "summary", null, technical ? "execution-detail-toggle" : "execution-summary");
  summary.dataset.executionFocus = id;
  el(summary, "span", title, "execution-title");
  return { details, summary };
}
function action(parent, id, label, onClick) {
  const button = el(parent, "button", label, "execution-action");
  button.dataset.executionFocus = `${id}:action`;
  button.type = "button";
  button.onclick = async () => {
    if (button.getAttribute("aria-disabled") === "true") return;
    button.setAttribute("aria-disabled", "true");
    try { await onClick(); } finally { if (button.isConnected) button.removeAttribute("aria-disabled"); }
  };
}
function metadata(parent, id, open) {
  const { details } = toggle(parent, `${id}:details`, open, "详细信息", { technical: true });
  return el(details, "div", null, "execution-info execution-technical-fields");
}
function workspaceName(root) {
  return String(root || "").split(/[\\/]/).filter(Boolean).at(-1) || "";
}
function stateHistory(info, task, open, readHistory, historyPages) {
  if (!task || task.target || typeof readHistory !== "function") return;
  const id = `history:${task.id}`;
  const { details, summary } = toggle(info, id, open, "执行状态记录", { technical: true });
  details.classList.add("execution-history");
  details.dataset.taskStateHistory = task.id;
  const content = el(details, "div", null, "execution-history-content");
  let loading = false, loaded = false;
  const ancestors=[];
  for(let parent=details.parentElement?.closest("details");parent;parent=parent.parentElement?.closest("details"))ancestors.push(parent);
  const visible=()=>details.isConnected&&details.open&&ancestors.every(parent=>parent.open);
  const button=(host, key, label, fn)=>{
    const node=el(host,"button",label,"execution-history-button");
    node.type="button";node.dataset.executionFocus=`${id}:${key}`;node.onclick=fn;
    return node;
  };
  async function load(before=historyPages.get(task.id)??null) {
    if(loading||!visible())return;
    loading=true;
    const focused=content.contains(document.activeElement)?document.activeElement.dataset.executionFocus:null;
    content.replaceChildren();el(content,"small","读取中…");
    try {
      const receipt=await readHistory(task,before);
      if(!details.isConnected)return;
      if(receipt?.taskId!==task.id||!Array.isArray(receipt.events))throw Error("Task history identity mismatch");
      historyPages.set(task.id,before);loaded=true;
      content.replaceChildren();
      el(content,"small","仅记录 Uwa 观察到的执行状态，不验证外部副作用。", "execution-history-note");
      if(!receipt.available)el(content,"small","此运行环境尚无状态记录。");
      else if(!receipt.completeHistory)el(content,"small","早期记录可能缺失，不推断未记录的状态。");
      if(!receipt.events.length)el(content,"small","此页没有状态变化记录。");
      for(const observed of receipt.events){
        const row=el(content,"div",null,"execution-history-row");
        row.dataset.sequence=String(observed.seq);
        row.dataset.state=observed.state;
        const label=observed.fromState===null?`已接收 · ${stateLabel(observed.state)}`:
          `${stateLabel(observed.fromState)} → ${stateLabel(observed.state)}`;
        el(row,"span",label,"execution-history-label");
        const at=new Date(observed.observedAt);
        if(!Number.isNaN(at.getTime())){
          const time=el(row,"time",at.toLocaleString());time.dateTime=at.toISOString();
        }
      }
      const controls=el(content,"div",null,"execution-history-controls");
      if(receipt.hasEarlier)button(controls,"earlier","更早",()=>void load(receipt.nextBefore));
      button(controls,"latest",before===null?"刷新":"最新",()=>void load(null));
    }catch(error){
      if(!details.isConnected)return;
      content.replaceChildren();el(content,"small","状态记录暂不可用。");
      button(content,"latest","重试读取",()=>void load(before));
    }finally{
      loading=false;
      if(focused&&details.isConnected&&(document.activeElement===document.body||content.contains(document.activeElement))){
        const target=[...content.querySelectorAll("[data-execution-focus]")].find(node=>node.dataset.executionFocus===focused);
        (target||summary).focus({preventScroll:true});
      }
    }
  }
  const maybeLoad=()=>{if(visible()&&!loaded)void load();};
  const onToggle=details.ontoggle;
  details.ontoggle=()=>{onToggle();if(details.open&&visible())void load();};
  for(const parent of ancestors)parent.addEventListener("toggle",maybeLoad);
  // Restoring an open disclosure on a live tree refresh only reads its page.
  queueMicrotask(maybeLoad);
}
function preserveFocus(host, render) {
  const previous = document.activeElement;
  const key = host.contains(previous) ? previous.dataset.executionFocus : null;
  const fallback = key && previous.closest(".execution-technical,.execution-disclosure")
    ?.querySelector(":scope > summary")?.dataset.executionFocus;
  render();
  if (key) {
    const controls = [...host.querySelectorAll("[data-execution-focus]")];
    const usable = node => !node.disabled && node.getClientRects().length;
    (controls.find(node => node.dataset.executionFocus === key && usable(node)) ||
      controls.find(node => node.dataset.executionFocus === fallback && usable(node)))?.focus({preventScroll: true});
  }
}
export function renderExecutionTree(host, roots, names, open, { stop, cancel, readHistory, historyPages = new Map(), locate }) {
  preserveFocus(host, () => {
    host.replaceChildren();
    const name = id => names.get(id) || id;
    const count = roots.reduce((n, parent) => n + parent.children.length, 0);
    const header = el(host, "div", null, "execution-header");
    el(header, "h3", "执行记录");
    el(header, "span", `${roots.length} 个根任务 · ${count} 次委派`, "execution-count");
    if (!roots.length) el(host, "small", "没有匹配的执行记录");
    let firstWithChildren = true;
    for (const parent of roots.slice(0, 100)) {
      const task = parent.task;
      const id = `task:${parent.id}`;
      const pending = parent.children.filter(c => c.receipt.state === "queued").length;
      const liveChildren = parent.children.some(c => ["queued", "running", "cancelling", "unknown"].includes(c.receipt.state));
      const defaultOpen = !!parent.children.length && (firstWithChildren || liveChildren ||
        ["running", "cancelling", "unknown"].includes(task?.state));
      if (parent.children.length) firstWithChildren = false;
      const { details, summary } = toggle(host, id, open,
        task ? name(task.botId) || task.agent : "父任务记录不可用", { defaultOpen });
      details.dataset.taskId = parent.id;
      const workspace = workspaceName(task?.root);
      const location = task && [workspace,origins[task.origin]].filter(Boolean).join(" · ");
      if (location) el(summary, "span", location, "execution-preview").title=task.root || location;
      if(task?.started) {
        const start=new Date(task.started);
        if(!Number.isNaN(start.getTime())){
          const time=el(summary,"time",start.toLocaleString("zh-CN",{
            month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",
          }),"execution-time");
          time.dateTime=start.toISOString();
          time.title=start.toLocaleString();
        }
      }
      if (parent.children.length) el(summary, "span", `${parent.children.length} 次委派${pending ? ` · ${pending} 排队` : ""}`, "execution-count");
      status(summary, task?.state);
      if (parent.children.length) {
        const branch = el(details, "div", null, "execution-children");
        for (const { receipt: r, task: child } of parent.children) {
          const childId = `delegation:${r.id}`;
          const { details: entry, summary: head } = toggle(branch, childId, open, name(r.recipientId));
          entry.dataset.delegationId = r.id;
          el(head, "span", r.body, "execution-preview");
          el(head, "span", r.remoteBinding ? "SSH" : "本机", "execution-count");
          status(head, r.state);
          const body = el(entry, "div", null, "execution-info execution-body");
          field(body, "输入", r.body);
          field(body, "结果", r.result?.workerReply);
          field(body, "错误", r.error);
          if (["cancelled", "failed"].includes(r.state)) el(body, "small", "重试只能由原父任务发起。");
          if (r.state === "unknown") el(body, "small", "执行结果未确认，先核对再重试。");
          const controls = el(body, "div", null, "execution-controls");
          const info = metadata(controls, childId, open);
          field(info, "委派来源", name(r.senderId));
          field(info, "委派 ID", r.id);
          field(info, "父任务 ID", r.parentTaskId);
          field(info, "子任务 ID", r.childTaskId || r.result?.childTaskId || "尚无确认的运行 ID");
          if (r.remoteBinding) {
            field(info, "节点 ID", r.remoteBinding.nodeId);
            field(info, "远端 Bot ID", r.remoteBinding.botId);
            field(info, "远端工作区", r.remoteBinding.root);
            field(info, "远端 Job ID", r.id);
          } else if (child) {
            field(info, "子任务状态", stateLabel(child.state));
            field(info, "独立工作区", child.root);
          }
          field(info, "重试自", r.retryOf);
          field(info, "验证命令", JSON.stringify(r.checkArgv));
          if (r.result) {
            field(info, "验证输出", r.result.checkOutput);
            field(info, "执行退出码", r.result.workerExitCode);
            field(info, "验证退出码", r.result.checkExitCode);
            field(info, "基线 SHA", r.result.base);
            field(info, "结果 SHA", r.result.head);
            field(info, "Diff SHA-256", r.result.diffSha256);
          }
          if(child&&!r.remoteBinding)stateHistory(info,child,open,readHistory,historyPages);
          if (["queued", "running"].includes(r.state)) action(controls, childId, "取消委派", () => cancel(r));
        }
      }
      const controls = el(details, "div", null, "execution-controls execution-parent-controls");
      const info = metadata(controls, id, open);
      field(info, "任务 ID", parent.id);
      if (task) {
        field(info, "来源", origins[task.origin] || task.origin);
        field(info, "执行位置", task.target || "本机");
        field(info, "工作区", task.root);
        field(info, "会话 ID", task.sessionId);
        field(info, "退出码", task.exitCode);
        field(info, "错误", task.error);
        stateHistory(info,task,open,readHistory,historyPages);
        const jump=locate?.(task);
        if(jump) {
          const node=el(controls,"button","定位会话","history-jump");
          node.type="button";
          node.dataset.executionFocus=id+":locate";
          node.onclick=jump;
        }
        if (task.state === "running") action(controls, id, "停止任务", () => stop(task));
      }
    }
    if (roots.length > 100) el(host, "small", "最多显示 100 个根任务，待处理任务优先，可搜索其余记录。");
  });
}
