import { activityStates, activityView } from "./bot-activities.js";
import { waitingForBot } from "./chat-queue.js";
import { unanswered } from "./bot-questions.js";
import { workflowStatus, stepMember } from "./workflow-state.js";
import { executionTree, renderExecutionTree } from "./task-tree.js";

const filters = {
  all:"全部", attention:"需处理", running:"进行中", queued:"排队中", open:"待继续", done:"已完成",
};
const order = Object.keys(filters);
const needsReview = member => ["失败", "已中断", "状态未知"].includes(member.state);
const paused = owner => owner.queuePaused && !waitingForBot(owner.queuePaused);

// One projection drives both the badge and the dialog. Resolve a child by
// identity in activityView, then suppress only that exact standalone row.
export function* activityRows(groups, { archived, busy, primaryTasks, serviceItems, runFor }) {
  const children = new Map(), linked = new Set();
  const projected = new Set(), hasActivities = new Set(), liveGoals = new Set();
  const executions = new Map(primaryTasks.map(t => [t.sessionId, t]));
  for (const g of groups) {
    const id = g.activityOrigin?.primaryId;
    if (!id) continue;
    if (!children.has(id)) children.set(id, []);
    children.get(id).push(g);
  }
  for (const group of groups) {
    if (!group.primary || archived(group)) continue;
    const service = serviceItems?.(group) || [];
    if (!group.activities?.length && !service.length) continue;
    hasActivities.add(group);
    for (const item of activityView(group, children.get(group.id) || [],service)) {
      if(item.sourceTaskId)projected.add(item.sourceTaskId);
      if(item.pending)liveGoals.add(group);
      const task = item.task;
      const member = task?.bots[0];
      if (task) linked.add(task);
      const queued = member?.messageQueue?.find(e => e.state === "pending");
      const waiting = queued && !busy(member) && !paused(member) && !needsReview(member);
      const state = waiting ? "queued" : item.state;
      yield {
        group:task || group, activityId:item.id, sourceTaskId:item.sourceTaskId, title:item.title,
        note:(member && runFor?.(member)?.progress)||item.note,
        label:activityStates[state] || filters[state], updated:item.updated,
        category:["waiting","review"].includes(state) ? "attention" : state==="replied"?"done":state,
      };
    }
  }
  for (const group of groups) {
    let questions = false;
    if (!group.closed && group.mode === "solo" && group.bots[0]?.decisions?.length && !archived(group)) {
      for (const q of unanswered(group.bots[0])) {
        questions = true;
        yield {group, member:group.bots[0], decisionId:q.id, title:q.question, updated:q.time,
          category:"attention", label:"待回答", note:q.multiple ? "可多选" : "单选"};
      }
    }
    if (linked.has(group)) continue;
    const bots = group.bots;
    const active = group.primary && executions.get(group.id);
    const execution = active && !projected.has(active.id) && active;
    const working = bots.find(busy);
    const problem = bots.find(b => !b.leftRoom && needsReview(b));
    const row = {group, title:group.title || group.teamName || bots[0].name, updated:group.time};
    if (group.closed || archived(group)) {
      yield {...row, category:"done", label:group.closed ? "已验收" : "已归档"};
      continue;
    }
    let pending = false, unknown = false;
    for (const owner of group.mode === "room" ? [group] : bots) {
      for (const entry of (owner === group ? group.roomQueue : owner.messageQueue) || []) {
        if (entry.state === "sending") continue;
        const lost = entry.state === "unknown";
        unknown ||= lost;
        pending = true;
        const recipients = owner === group
          ? entry.recipients.map(id => bots.find(b => b.id === id)?.name || "已移除").join("、")
          : owner.name;
        yield {
          group, entryId:entry.id, member:owner === group ? null : owner,
          title:entry.text, updated:entry.created,
          category:lost || paused(owner) ? "attention" : "queued",
          label:lost ? "待核对" : paused(owner) ? "已暂停" : "待发送",
          note:[recipients, owner.queuePaused].filter(Boolean).join(" · "),
        };
      }
    }
    const flow=workflowStatus(group);
    if (group.approval) {
      yield {...row, category:"attention", label:"待确认分工"};
    } else if (!liveGoals.has(group) && (working || (execution && execution.state !== "unknown"))) {
      yield {...row, category:"running", label:"进行中", member:working,
        title:flow ? row.title : working?.retry?.message || row.title,
        note:(working && runFor?.(working)?.progress) || bots.filter(busy).map(b=>b.name).join("、")};
    } else if (flow) {
      const member=flow.first && stepMember(group,flow.first);
      yield {...row,category:flow.unknown||flow.failed?"attention":"open",label:flow.label,member,
        note:[member?.name,flow.done+" / "+flow.total+" 步"].filter(Boolean).join(" · ")};
    } else if (!unknown && (problem || execution?.state === "unknown")) {
      yield {...row, category:"attention", label:problem?.state === "失败" ? "执行失败" : "待核对",
        member:problem, note:problem?.name};
    } else if (!questions && !pending && !hasActivities.has(group)) {
      const participants = bots.filter(b => !b.leftRoom && b.log.length);
      if (!participants.length) continue;
      if (group.mode === "room" || group.primary) {
        const replied = participants.every(b => b.state === "已完成");
        yield {...row, category:replied ? "done" : "open",
          label:replied ? "已回复" : participants.some(b => b.state === "已停止") ? "已停止" : "待继续"};
      } else if (bots.every(b => b.state === "已完成")) {
        yield {...row, category:"attention", label:"待验收"};
      } else {
        yield {...row, category:"open", label:"待继续"};
      }
    }
  }
}

export function mountActivityCenter(host, { rows, workspace, open, icon }) {
  const make = (parent, tag, text, cls) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    parent.append(node);
    return node;
  };
  const bar = make(host,"div","","activity-filters");
  bar.setAttribute("role","group");
  bar.setAttribute("aria-label","按活动状态筛选");
  const list = make(host,"div","","activity-results");
  const more = make(host,"button","显示更多","activity-more");
  const size = 10;
  let filter = "all", query = "", limit = size, lastSignature;
  const tabs = order.map(key => {
    const tab = make(bar,"button",filters[key]);
    tab.dataset.filter = key;
    const count = make(tab,"small");
    tab.onclick = () => { filter = key; limit = size; draw(query); };
    return {tab, count, key};
  });
  more.onclick = () => { limit += size; draw(query); };
  function draw(value) {
    if (query !== value) limit = size;
    query = value;
    const needle = query.trim().toLowerCase();
    const matches = [];
    const counts = Object.fromEntries(order.map(k => [k,0]));
    for (const row of rows()) {
      const g = row.group;
      const label = [workspace(g.p), g.teamName || g.profile?.name || g.bots[0].name].join(" · ");
      if (needle && ![label,g.p.root,g.p.target,g.p.binding?.nodeId,g.title,row.title,row.note,row.label,
        ...g.bots.map(b=>b.name)].some(text => text?.toLowerCase().includes(needle))) continue;
      counts.all++;
      counts[row.category]++;
      if (filter !== "all" && filter !== row.category) continue;
      matches.push({...row, caption:label, id:JSON.stringify([g.id,row.entryId,row.activityId,row.decisionId,row.scheduleId])});
    }
    for (const {tab,count,key} of tabs) {
      tab.setAttribute("aria-pressed", String(filter === key));
      count.textContent = counts[key];
    }
    matches.sort((a,b) => order.indexOf(a.category)-order.indexOf(b.category) || b.updated-a.updated);
    const page = matches.slice(0,limit);
    const signature = JSON.stringify([!!query || filter !== "all",
      page.map(r=>[r.id,r.member?.id,r.caption,r.title.slice(0,500),r.label,r.note])]);
    const focus = list.contains(document.activeElement) ? document.activeElement.dataset.row : null;
    const moreFocused = more === document.activeElement;
    more.hidden = matches.length <= limit;
    if (lastSignature === signature) {
      if (moreFocused && more.hidden) tabs.find(t=>t.key === filter).tab.focus({preventScroll:true});
      return;
    }
    lastSignature = signature;
    list.replaceChildren();
    if (!page.length) make(list,"p",query || filter !== "all" ? "没有匹配的活动" : "暂时没有活动");
    for (const row of page) {
      const item = make(list,"button");
      item.dataset.row = row.id;
      item.dataset.category = row.category;
      const symbol = row.scheduleId ? "calendar-clock" : row.decisionId ? "circle-help" : row.entryId ? "clock" : row.activityId ? "list-checks" :
        row.group.mode === "room" ? "users" : "messages-square";
      item.append(icon(symbol));
      const info = make(item,"div");
      make(info,"strong",row.title.slice(0,150));
      const subtitle = [row.caption,row.note].filter(Boolean).join(" · ");
      make(info,"small",subtitle);
      item.title = row.title.slice(0,500) + "\n" + subtitle;
      make(item,"small",row.label,"activity-status");
      item.onclick = () => open(row);
    }
    if (focus || moreFocused) {
      const target = [...list.children].find(node => node.dataset.row === focus) ||
        (moreFocused ? list.children[limit-size] : null) || tabs.find(t=>t.key === filter).tab;
      target.focus({preventScroll:true});
    }
  }
  return draw;
}

const deliveryLabels = {
  queued:"排队", running:"正在执行", received:"手动确认", completed:"已执行", failed:"失败",
  unknown:"执行结果待确认", blocked:"等待核对", unreachable:"不可达", manual:"仅手动接收", dismissed:"已关闭",
};
const create=(parent,tag,cls,text)=>{
  const el=document.createElement(tag);
  if(cls) el.className=cls;
  if(text!=null) el.textContent=text;
  parent.append(el);
  return el;
};
function control(parent,label,run,cls,icon) {
  const b=create(parent,"button",cls);
  b.type="button";
  if(icon) b.append(icon);
  b.append(label);
  b.onclick=run;
  return b;
}

// Preserve the screen position of the first visible history row across
// live inserts. Scrollable message bodies use their own independent offsets.
function reading(dialog) {
  const bounds=dialog.getBoundingClientRect();
  const top=dialog.scrollTop;
  if(top<8) return null;
  for(const row of dialog.querySelectorAll(".bot-message-receipt,.execution-tree > [data-task-id]")){
    const rect=row.getBoundingClientRect();
    if(rect.top>=bounds.bottom) break;
    if(rect.top>=bounds.top+20 || rect.bottom<=bounds.top) continue;
    return {message:row.dataset.message,task:row.dataset.taskId,offset:rect.top-bounds.top};
  }
  return null;
}
function restore(dialog,anchor) {
  if(!anchor || !dialog.open) return;
  const selector=anchor.message?".bot-message-receipt":".execution-tree > [data-task-id]";
  const target=[...dialog.querySelectorAll(selector)].find(row=>anchor.message
    ? row.dataset.message===anchor.message : row.dataset.taskId===anchor.task);
  if(target) dialog.scrollTop+=target.getBoundingClientRect().top-dialog.getBoundingClientRect().top-anchor.offset;
}
function historySection(dialog,{kind,title,search,load,render,limit}) {
  const section=create(dialog,"div","activity-history history-"+kind);
  const host=create(section,"div",kind==="tasks"?"execution-tree":"history-messages");
  const status=create(section,"div","history-status");
  status.setAttribute("role","status");
  const nav=create(section,"div","history-pages");
  const newer=control(nav,"较新记录",()=>navigate(false));
  const page=create(nav,"small");
  const older=control(nav,"更早记录",()=>navigate(true));
  newer.setAttribute("aria-label","较新的"+title);
  older.setAttribute("aria-label","更早的"+title);
  nav.hidden=true;
  let version=0, query, cursors=[null], next=null, loading=false, pageChange=false;
  const needle=()=>search.value.trim().toLowerCase();
  function navigate(back){
    if(pageChange || query!==needle()) return;
    if(back && !next || !back && cursors.length<=1) return;
    const trail=back?[...cursors,next]:cursors.slice(0,-1);
    void read(trail,true);
  }
  async function read(trail=cursors,manual=false,force=false){
    if(!dialog.open) return;
    const term=needle();
    if(query!==term){
      query=term;
      trail=cursors=[null];
      next=null;
      nav.hidden=true;
      host.replaceChildren();
      pageChange=loading=false;
    } else if(loading && !manual && !force) return;
    const seq=++version;
    const live=()=>dialog.open && seq===version && term===needle();
    loading=true;
    pageChange=manual;
    section.setAttribute("aria-busy","true");
    if(manual || !host.childElementCount) {
      status.hidden=false;
      status.textContent="正在读取"+title+"…";
    }
    if(manual) newer.disabled=older.disabled=true;
    try{
      const result=await load({activity:true,limit,query:term,before:trail.at(-1)});
      if(!live()) return;
      const cursor=result.hasEarlier ? result.nextBefore:null;
      if(result.hasEarlier && (typeof cursor!=="string" || !cursor || trail.includes(cursor)))
        throw Error("invalid cursor");
      const anchor=manual?null:reading(dialog);
      render(host,result,term);
      next=cursor;
      cursors=trail;
      status.hidden=true;
      nav.hidden=!next && trail.length===1;
      newer.disabled=trail.length===1;
      older.disabled=!next;
      page.textContent="第 "+trail.length+" 页";
      if(manual){
        const target=host.querySelector("summary") || host;
        if(target===host) target.tabIndex=-1;
        target.focus({preventScroll:true});
        section.scrollIntoView({block:"start"});
      } else restore(dialog,anchor);
    } catch {
      if(!live()) return;
      status.hidden=false;
      status.textContent=title+(host.childElementCount?"暂未更新，已保留上次记录。":"暂时不可用。");
      control(status,"重试",()=>void read(trail,manual,true),"history-retry");
      newer.disabled=cursors.length===1;
      older.disabled=!next;
    } finally {
      if(seq===version){
        loading=pageChange=false;
        section.removeAttribute("aria-busy");
      }
    }
  }
  dialog.addEventListener("close",()=>version++,{once:true});
  return {draw:()=>read(),update:()=>read(cursors,false,true)};
}

export function mountServiceHistory(dialog,{search,serviceRequest,profiles,current,groups,editBot,icon,notice,confirmOwner,openRecord}) {
  const expanded=new Map(),historyPages=new Map(),openMessages=new Set();
  const messagePositions=new Map();
  const recordLink=info=>{
    const {root,sessionId,botId,messageId,taskId}=info;
    const p=current();
    if(!openRecord || !p || p.target || !root || !botId || !sessionId || p.root!==root) return null;
    const found=groups(p).find(g=>{
      if(g.p.target || g.p.root!==root) return false;
      if(g.primary) return g.id===sessionId && g.profile?.id===botId;
      if(messageId || !taskId) return false;
      return g.bots.some(b=>(b.profileId || g.profile?.id)===botId && g.id+":"+b.id===sessionId &&
        (b.taskId===taskId || b.log.some(entry=>entry.taskId===taskId)));
    });
    if(!found) return null;
    return async()=>{
      if(!dialog.open || current()!==p || !recordLink(info)) return notice("原会话已变更，请刷新活动中心");
      dialog.close();
      try{await openRecord({...info,sessionId:found.id});}catch(error){notice(error);}
    };
  };
  const taskJump=task=>!task.target && !["desktop-remote-task","desktop-remote-primary","delegation"].includes(task.origin)
    && (task.origin!=="bot-inbox" || task.messageId)
    ? recordLink({root:task.root,sessionId:task.sessionId,botId:task.botId,taskId:task.id,
      ...(task.origin==="bot-inbox"?{messageId:task.messageId,section:"receipt"}:{})}) : null;
  const ask=async(text,method,id,history)=>{
    try {
      if(!await confirmOwner(text) || !dialog.open) return;
      await serviceRequest(method,{id});
      await history.update();
    } catch(error){notice(error);}
  };
  const names=()=>new Map(profiles().map(p=>[p.id,p.name]));
  let treeSignature;
  const tasks=historySection(dialog,{kind:"tasks",title:"执行记录",search,limit:20,
    async load(data) {
      const result=await serviceRequest("task.list",data);
      if(Array.isArray(result)) {
        // Older services return a plain array and a separate relationship list.
        const rows=await serviceRequest("delegate.list");
        return {tasks:result,delegations:Array.isArray(rows)?rows:rows.delegations,legacy:true};
      }
      return result;
    },
    render(host,result,query) {
      const people=names();
      const roots=executionTree([...result.tasks,...(result.childTasks||[])],result.delegations||[],people,result.legacy?query:"");
      const signature=JSON.stringify([roots.map(({id,task,children})=>[id,task?.state,task?.updated,task?.exitCode,
        task?.error,!!(task && taskJump(task)),children.map(({receipt:r,task:c})=>[r.id,r.updated,r.state,r.childTaskId,c?.state,c?.root])]),
        [...people]]);
      if(host.childElementCount && signature===treeSignature) return;
      renderExecutionTree(host,roots,people,expanded,{
        historyPages,locate:taskJump,
        readHistory:(task,before)=>serviceRequest("task.stateHistory",{id:task.id,botId:task.botId,
          sessionId:task.sessionId,root:task.root,before}),
        stop:task=>ask("停止此任务？","task.stop",task.id,tasks),
        cancel:receipt=>ask("取消此委派任务？","delegate.cancel",receipt.id,tasks),
      });
      treeSignature=signature;
    },
  });

  const messages=historySection(dialog,{kind:"messages",title:"Bot 消息",search,limit:15,
    async load(data){
      const result=await serviceRequest("message.list",data);
      return Array.isArray(result)?{messages:result,legacy:true}:result;
    },
    render(host,result,query){
      const people=profiles(),byId=names();
      const botName=id=>byId.get(id)||id;
      const rows=result.legacy && query ? result.messages.filter(m=>[m.id,botName(m.senderId),botName(m.recipientId),
        m.root,m.state,m.delivery,m.body,m.result].join(" ").toLowerCase().includes(query)):result.messages;
      const shown=rows.slice(-100).reverse();
      const header=host.querySelector(".history-header") || create(host,"div","history-header");
      if(!header.childElementCount){
        create(header,"h3","","Bot 消息");
        create(header,"small");
      }
      const count=header.querySelector("small");
      const text=shown.length+" 条"+(result.hasEarlier?" · 还有更早记录":"");
      if(count.textContent!==text) count.textContent=text;
      let empty=host.querySelector(".history-empty");
      if(!shown.length){
        empty??=create(host,"small","history-empty");
        empty.textContent=query?"没有匹配的 Bot 消息":"暂无 Bot 消息";
      } else empty?.remove();
      const previous=new Map([...host.querySelectorAll(".bot-message-receipt")].map(el=>[el.dataset.message,el]));
      const active=document.activeElement;
      const selected=host.contains(active)?active.closest(".bot-message-receipt")?.dataset.message:null;
      const action=selected && active.dataset.action;
      let last=header;
      for(const m of shown){
        const profile=people.find(p=>p.id===m.recipientId && !p.remote);
        const from=m.peerSource?.name?m.peerSource.name+" · 跨节点":botName(m.senderId);
        const to=botName(m.recipientId);
        const jump=recordLink({root:m.root,sessionId:m.primarySessionId,botId:m.recipientId,messageId:m.id,taskId:m.taskId});
        const signature=JSON.stringify([from,to,m.state,m.updated,m.delivery,m.reason,m.error,!!jump,!!profile,m.result?.length]);
        let row=previous.get(m.id);
        previous.delete(m.id);
        if(!row || row.signature!==signature){
          const old=row;
          row=document.createElement("div");
          row.signature=signature;
          row.className="bot-message-receipt";
          row.dataset.message=m.id;
          row.dataset.state=m.state;
          const head=create(row,"div","history-message-head");
          const lead=create(head,"small","history-sender",from+" → "+to+" · "+(deliveryLabels[m.delivery || m.state] || m.state));
          lead.title=lead.textContent;
          if(m.created) {
            const date=new Date(m.created);
            const time=create(head,"time","",date.toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}));
            time.title=date.toLocaleString();
          }
          const body=create(row,"details","");
          body.open=openMessages.has(m.id);
          create(body,"summary","",String(m.body || "").slice(0,100) || "查看消息");
          const content=create(body,"div","history-body");
          create(content,"pre","",m.body || "");
          if(m.result) {
            create(content,"small","","执行报告");
            create(content,"pre","",m.result);
          }
          if(m.root) create(content,"small","history-path",m.root);
          content.onscroll=()=>{if(content.isConnected && body.open) messagePositions.set(m.id,content.scrollTop);};
          body.ontoggle=()=>{
            if(!body.isConnected) return;
            if(body.open){
              openMessages.add(m.id);
              content.scrollTop=messagePositions.get(m.id)||0;
            } else openMessages.delete(m.id);
          };
          if(m.reason || m.error) create(row,"small","history-reason",m.reason || m.error);
          if(!m.root && m.state==="pending") create(row,"small","history-reason","此旧消息缺少工作区来源，请让发送 Bot 在当前会话重新发送并使用新的消息 ID。");
          const bar=create(row,"div","history-actions");
          if(jump) control(bar,"定位会话",jump,"history-jump",icon("message-circle")).dataset.action="locate";
          if(["manual","unreachable"].includes(m.delivery) && profile && current())
            control(bar,"Bot 设置",()=>{dialog.close();editBot(profile);},"",icon("settings-2")).dataset.action="settings";
          if(m.state==="pending") control(bar,"关闭待处理消息",()=>ask("关闭此消息？保留记录，不执行任务。","message.dismiss",m.id,messages),
            "history-dismiss",icon("x")).dataset.action="dismiss";
          if(!bar.childElementCount) bar.remove();
          old?.replaceWith(row);
        }
        if(last.nextElementSibling!==row) last.after(row);
        const content=row.querySelector(".history-body");
        if(openMessages.has(m.id) && messagePositions.has(m.id)) content.scrollTop=messagePositions.get(m.id);
        last=row;
      }
      for(const row of previous.values()) row.remove();
      if(selected && !active.isConnected){
        const row=[...host.querySelectorAll(".bot-message-receipt")].find(el=>el.dataset.message===selected);
        const fallback=row?.querySelector("summary");
        ([...(row?.querySelectorAll("button") || [])].find(el=>el.dataset.action===action) || fallback)?.focus({preventScroll:true});
      }
    },
  });
  return ()=>Promise.all([tasks.draw(),messages.draw()]);
}
