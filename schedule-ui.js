import {confirmOwner} from "./confirm-owner.js";
import {zone, dateString, nextAt, rule} from "./schedule-rule.mjs";
import {executionLabels} from "./schedule-proposals.js";

const pad=n=>String(n).padStart(2,"0");
const stamp=value=>{
  const d=new Date(value),today=new Date(), tomorrow=new Date();
  tomorrow.setDate(tomorrow.getDate()+1);
  const day=dateString(d)===dateString(today)?"今天":dateString(d)===dateString(tomorrow)?"明天":
    (today.getFullYear()===d.getFullYear()?"":d.getFullYear()+" 年 ")+(d.getMonth()+1)+" 月 "+d.getDate()+" 日";
  return day+" "+pad(d.getHours())+":"+pad(d.getMinutes());
};
const running=row=>["running","cancelling"].includes(row.lastStatus);
const waiting=row=>!running(row) && (row.manualAt || (row.enabled && row.nextAt<=Date.now()));
const state=row=>row.lastStatus==="unknown"?"待核对":running(row)?executionLabels[row.lastStatus]:
  waiting(row)?"等待执行":row.enabled?"已启用":row.reason==="单次任务已触发" && row.lastStatus==="completed"?"已完成":"已暂停";
const subsequent=row=>row.manualAt?"将在 Bot 空闲时执行":row.enabled && row.nextAt<=Date.now()?"已到运行时间，正在等待":
  row.enabled?"下次 "+stamp(row.nextAt):row.reason==="单次任务已触发"?"单次任务":row.reason||"已暂停";
const errorText=e=>String(e?.message || e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,"");
const add=(parent,tag,cls="",text="")=>{
  const n=document.createElement(tag);
  if (cls) n.className=cls;
  if (text) n.textContent=text;
  parent.append(n);
  return n;
};

export function openSchedules({p,workspace,project,people,engines,service,icon,notice,openChat,openBot,
  botId,focusId,proposal,onCreated,onChange,newTask}) {
  if (document.querySelector(".schedules[open]")) return;
  const root=p.root;
  const dialog=add(document.body,"dialog","schedules");
  dialog.setAttribute("aria-labelledby","schedule-heading");
  const button=(target,symbol,title,action,cls="",onlyIcon=false)=>{
    const b=add(target,"button",cls);
    b.type="button";
    if(symbol)b.append(icon(symbol));
    if (onlyIcon) {b.title=title;b.setAttribute("aria-label",title);}
    else b.append(title);
    b.onclick=action;
    return b;
  };
  const makeSelect=(target,label,choices,value)=>{
    const el=add(target,"select");
    el.setAttribute("aria-label",label);
    for (const [key,caption] of choices) el.add(new Option(caption,key));
    el.value=value;
    return el;
  };
  let filter=botId||"", query="", items=[], page="list", detailId, signature, dirty=false, mutating=false, suspended=false, version=0;
  const valid=()=>dialog.open && p===project();
  const profiles=()=>people().filter(person=>!person.remote);
  const profile=id=>profiles().find(b=>b.id===id);
  const available=id=>p.agents.includes(profile(id)?.agent);
  const wsName=workspace(p);
  const header=add(dialog,"div","sch-head");
  const back=button(header,"arrow-left","返回任务列表",backToList,"sch-icon",true);
  const headings=add(header,"div","sch-titles");
  const title=add(headings,"h2","","定时任务");
  title.id="schedule-heading";
  const subtitle=add(headings,"small");
  subtitle.title=root;
  const actions=add(header,"div","sch-actions");
  const close=button(header,"x","关闭定时任务",closePage,"sch-icon",true);
  const warning=add(dialog,"div","sch-warning");
  warning.setAttribute("role","alert");
  const toolbar=add(dialog,"div","sch-toolbar");
  const area=add(dialog,"div","sch-content");
  const footer=add(dialog,"div","sch-foot");
  const message=txt=>{warning.textContent=txt || "";};
  function configure(mode,heading,sub) {
    page=mode; version++; signature=null;
    title.textContent=heading;subtitle.textContent=sub;
    back.hidden=mode==="list";
    message();
    actions.replaceChildren();toolbar.replaceChildren();area.replaceChildren();footer.replaceChildren();
    area.scrollTop=0;
    dialog.dataset.page=mode;
  }
  async function discard(){
    if (mutating || suspended) return false;
    if (!dirty) return true;
    suspended=true;
    try {return await confirmOwner("放弃对定时任务的修改？\n未保存的内容会丢失。");}
    finally {suspended=false;}
  }
  async function closePage(){if(await discard())dialog.close();}
  async function backToList(){
    if (!await discard() || !valid()) return;
    dirty=false;
    if (page==="edit" && detailId) return showDetail(detailId);
    showList(detailId);
    await load(true);
  }
  dialog.oncancel=e=>{e.preventDefault();void closePage();};
  dialog.onclose=()=>{version++;clearInterval(timer);dialog.remove();};
  function lock(value) {
    mutating=value;
    dialog.setAttribute("aria-busy",String(value));
    for (const node of [header,area,toolbar,footer]) node.inert=value;
  }

  // An edit is a snapshot. A later refresh never overwrites it and each
  // operation carries the revision that was actually shown on screen.
  async function update(method,row,extra={},question) {
    if (mutating || suspended || !valid()) return;
    suspended=true;
    try {if (question && !await confirmOwner(question))return;}
    finally {suspended=false;}
    if (!valid()) return;
    lock(true);message();version++;
    const original=page;
    try {
      const scope={id:row?.id,revision:row?.revision,root};
      const next=method==="stop"?await service("task.stop",{id:row.lastTaskId}):
        await service("schedule."+method,{...scope,...extra});
      dirty=false;
      if (method==="create" && onCreated && proposal?.key && extra.key===proposal.key && !proposal.createdId) {
        const created=onCreated;
        onCreated=null;
        await created(next);
      }
      onChange();
      if (!valid()) return;
      if (method==="delete") {
        items=items.filter(t=>t.id!==row.id); showList();
      } else if (method==="create" || method==="update") {
        items=[next,...items.filter(t=>t.id!==next.id)];
        if (filter && filter!==next.botId)filter=next.botId;
        query="";
        if (detailId && original==="edit") return await showDetail(next.id);
        showList(next.id);
      }
      await load(true);
    } catch(e) {
      if(valid()){
        if(page!=="edit") await load(true);
        message(errorText(e));
      }
    } finally {lock(false);}
  }
  function scheduleButtons(parent,row,full=false) {
    const unknown=row.lastStatus==="unknown";
    const who=profile(row.botId)?.name||"Bot";
    const editable=!unknown && !row.manualAt;
    if(unknown) {
      button(parent,"circle-help","核对",()=>update("reconcile",row,{taskId:row.lastTaskId},
        "已确认这次执行结束？\n只关闭中断的执行记录，保留已产生的改动。任务将继续暂停，恢复前请先检查结果。"));
    } else if(running(row)) {
      const stopping=row.lastStatus==="cancelling";
      button(parent,"square",stopping?"正在停止":"停止",()=>update("stop",row,{},
        "停止当前执行？\n已执行的操作不会撤销，此计划也会暂停。"),"",!full).disabled=stopping;
    } else if (!waiting(row)) {
      button(parent,"play","立即运行",()=>update("run",row,{},
        "现在让 "+who+" 执行「"+row.name+"」？\n将使用已保存的任务说明。此次执行不改变原定时间，可能产生费用。"),"",!full).disabled=!available(row.botId);
    }
    if (!unknown && (row.enabled || row.manualAt)) {
      button(parent,"pause",row.manualAt?"取消等待并暂停":"暂停",()=>update("pause",row,{},running(row)?
        "暂停之后的执行？\n本次任务仍会继续运行。":null),"",!full);
    } else if(!unknown && !running(row) && !(row.frequency==="once" && !nextAt(row,Date.now()))) {
      button(parent,"circle-play","恢复",()=>update("resume",row,{},
        "恢复「"+row.name+"」？\n"+row.label+" 按电脑当前时区运行。"),"",!full).disabled=!available(row.botId);
    }
    if (editable) button(parent,"pencil","编辑",()=>edit(row),"",!full);
    if (full) button(parent,"trash-2","删除",()=>update("delete",row,{},
      "删除「"+row.name+"」？\n删除后将不再运行。主会话中的历史结果会保留。"),"sch-delete").disabled=running(row)||unknown;
  }

  function showList(focus) {
    detailId=undefined;
    configure("list","定时任务",wsName+" · "+zone());
    const options=profiles();
    if (options.length) button(actions,"plus","新建",()=>edit(),"primary");
    const entry=add(toolbar,"div","sch-search");
    entry.append(icon("search"));
    const search=add(entry,"input");
    search.type="search";search.placeholder="搜索任务";search.value=query;
    search.setAttribute("aria-label","搜索定时任务");
    if (filter && !profile(filter))filter="";
    const choice=makeSelect(toolbar,"筛选 Bot",[["","所有 Bot"],...options.map(b=>[b.id,b.name])],filter);
    choice.onchange=()=>{filter=choice.value;drawList();};
    search.oninput=()=>{query=search.value;drawList();};
    button(toolbar,"refresh-cw","刷新",()=>void load(true),"sch-icon",true);
    footer.append(icon("info"));
    add(footer,"small","","电脑和本机服务需在线。休眠期间错过多次，只在恢复后补跑一次。");
    drawList(focus);
  }
  function drawList(focus) {
    const needle=query.toLowerCase().trim();
    const result=items.filter(row=>(!filter || filter===row.botId) && (!needle ||
      [row.name,row.body,row.label,profile(row.botId)?.name].some(s=>s?.toLowerCase().includes(needle))));
    toolbar.hidden=!items.length && !needle;
    actions.hidden=!items.length;
    const scroll=area.scrollTop,active=document.activeElement;
    const restore=active?.closest(".sch-row")?.dataset.id;
    const child=restore && active.getAttribute("aria-label");
    area.replaceChildren();
    if (!result.length) {
      const empty=add(area,"div","sch-empty");
      const mark=add(empty,"div","sch-empty-mark");
      mark.append(icon(items.length?"search":"calendar-clock"));
      const noBots=!profiles().length;
      add(empty,"h3","",items.length?"没有匹配的任务":noBots?"先选择一位助手":"让 Bot 按时跟进");
      add(empty,"p","",items.length?"试试其他关键词或切换 Bot。":noBots?"创建 Bot 后，就可以交给它定期执行的工作。":
        "例如，工作日早上整理项目进展，或每周五汇总待办。结果会发回主会话。");
      if (!items.length) button(empty,"plus",noBots?"新建 Bot":"新建定时任务",()=>{
        if (noBots){dialog.close();openBot();}else edit();
      },"primary");
      else button(empty,null,"清除筛选",()=>{query="";filter="";showList();});
      return;
    }
    let target;
    for(const row of result) {
      const line=add(area,"div","sch-row");
      line.dataset.id=row.id;
      line.dataset.state=row.lastStatus||"";
      const open=button(line,null,"",()=>showDetail(row.id),"sch-open");
      open.setAttribute("aria-label","查看 "+row.name);
      const mark=add(open,"div","sch-mark");
      mark.append(icon(row.enabled?"calendar-clock":row.lastStatus==="unknown"?"circle-alert":"calendar-days"));
      const info=add(open,"div","sch-info");
      const top=add(info,"div","sch-name");
      add(top,"strong","",row.name).title=row.name;
      const status=add(top,"small","sch-state",state(row));
      status.dataset.active=row.enabled||running(row)?"true":"false";
      add(info,"small","sch-meta",[profile(row.botId)?.name||"已移除",row.label].join(" · "));
      add(info,"small","sch-next",subsequent(row));
      const controls=add(line,"div","sch-controls");
      scheduleButtons(controls,row);
      button(controls,"chevron-right","运行记录",()=>showDetail(row.id),"",true);
      if ((focus||restore)===row.id) target=child?[...line.querySelectorAll("button")].find(n=>n.ariaLabel===child)||open:open;
    }
    area.scrollTop=scroll;
    if (target) {
      if(focus) target.scrollIntoView({block:"nearest"});
      if(restore||focus) requestAnimationFrame(()=>target.isConnected && target.focus({preventScroll:true}));
    }
  }
  async function showDetail(id) {
    detailId=id;
    const row=items.find(i=>i.id===id);
    if(!row){showList();message("该任务已删除或不在当前工作区。");return;}
    configure("history",row.name,[profile(row.botId)?.name,wsName,row.label].join(" · "));
    await load(true);
  }
  function drawDetail(row,history) {
    const scroll=area.scrollTop;
    const expanded=new Set([...area.querySelectorAll("details[open]")].map(d=>d.dataset.id));
    const first=!area.childElementCount;
    area.replaceChildren();footer.replaceChildren();
    subtitle.textContent=[profile(row.botId)?.name,wsName,row.label].join(" · ");
    title.textContent=row.name;
    const preview=add(area,"div","sch-overview");
    const next=add(preview,"div","sch-summary");
    next.append(icon("calendar-clock"));
    add(next,"strong","",subsequent(row));
    add(next,"small","",state(row));
    add(preview,"p","",row.body);
    const controls=add(area,"div","sch-controls");
    scheduleButtons(controls,row,true);
    add(area,"h3","sch-history-title","运行记录");
    if (!history.length) add(area,"p","sch-history-empty",waiting(row)?"正在等待 Bot 空闲。":"第一次执行后，结果会出现在这里。");
    for (const [i,item] of history.entries()) {
      const details=add(area,"details","sch-run");
      details.dataset.id=item.id;details.dataset.state=item.state;
      details.open=expanded.has(item.id) || (first && !i);
      const summary=add(details,"summary");
      summary.append(icon("chevron-right"));
      add(summary,"strong","",stamp(item.started)).title=new Date(item.started).toLocaleString();
      add(summary,"small","",item.manual?"手动运行":"定时运行");
      add(summary,"small","sch-run-state",executionLabels[item.state]||item.state);
      if (item.result) add(details,"p","",item.result);
      if (item.error) add(details,"p","sch-error",item.error);
      if (!item.result && !item.error) add(details,"p","","暂无输出");
      button(details,"message-circle","在主会话查看",()=>goToChat(row,item.id));
    }
    add(footer,"small","",row.zone+" · 最近 50 次执行");
    button(footer,"message-circle","打开主会话",()=>goToChat(row,row.lastTaskId));
    area.scrollTop=scroll;
  }
  function goToChat(row,id) {
    if(!valid())return;
    dialog.close();
    Promise.resolve(openChat(row,id)).catch(notice);
  }

  function edit(row,seed) {
    const data=row||seed||{};
    const enabled=row?.enabled!==false;
    const createKey=seed?.key||crypto.randomUUID();
    configure("edit",row?"编辑定时任务":"新建定时任务",wsName+" · "+zone());
    const candidates=profiles();
    const form=add(area,"form","sch-form");
    form.id="schedule-editor";
    const field=(parent,caption,kind="input")=>{
      const label=add(parent,"label","sch-field",caption);
      if (!kind) return label;
      const node=add(label,kind);
      node.setAttribute("aria-label",caption);
      node.required=true;
      return node;
    };
    const identity=add(form,"div","sch-identity");
    const name=field(identity,"任务名称");
    name.value=data.name||"";name.maxLength=100;name.placeholder="例如，每周工作回顾";
    const bot=makeSelect(field(identity,"执行 Bot",null),"执行 Bot",candidates.map(b=>[b.id,b.name+" · "+(engines[b.agent]||b.agent)]),
      row?.botId||filter||candidates.find(b=>available(b.id))?.id||candidates[0]?.id);
    bot.required=true;bot.disabled=!!row;
    const body=field(form,"任务说明","textarea");
    body.value=data.body||"";body.rows=4;body.maxLength=32000;
    body.placeholder="告诉 Bot 要做什么，以及希望收到怎样的结果…";
    const pattern=add(form,"div","sch-pattern");
    const frequency=makeSelect(field(pattern,"重复方式",null),"重复方式",
      [["once","仅一次"],["daily","每天"],["weekdays","工作日"],["weekly","每周"]],data.frequency||"weekdays");
    const date=field(pattern,"日期");
    date.type="date";date.min=dateString(new Date());
    date.value=data.date||dateString(new Date(Date.now()+86400000));
    const weekday=makeSelect(field(pattern,"星期",null),"星期",[1,2,3,4,5,6,0].map(i=>[i,"周"+"日一二三四五六"[i]]),data.weekday??1);
    const time=field(pattern,"执行时间");
    time.type="time";time.value=data.time||"09:00";time.step=60;
    const next=add(form,"div","sch-summary sch-upcoming");
    next.append(icon("clock"));
    const when=add(next,"strong");
    when.setAttribute("aria-live","polite");
    const toggle=add(form,"label","sch-enable");
    const enabledInput=add(toggle,"input");enabledInput.type="checkbox";enabledInput.checked=enabled;
    toggle.append("保存后启用");toggle.hidden=!row;
    const note=add(form,"small","sch-note","任务在本机工作区执行，使用该 Bot 的配置和权限，可能产生费用。电脑和本机服务需在线。");
    note.title=root;
    const path=add(form,"div","sch-path");
    path.append(icon("folder"));add(path,"small","",root).title=root;
    button(footer,null,"取消",backToList);
    const save=button(footer,null,"",null,"primary");
    save.type="submit";save.setAttribute("form",form.id);
    const spec=()=>rule({frequency:frequency.value,date:date.value,time:time.value,weekday:Number(weekday.value)});
    function updatePreview(){
      const active=enabledInput.checked;
      date.disabled=date.parentElement.hidden=frequency.value!=="once";
      weekday.disabled=weekday.parentElement.hidden=frequency.value!=="weekly";
      pattern.classList.toggle("has-day",!date.disabled||!weekday.disabled);
      save.textContent=row?active&&!enabled?"保存并启用":"保存修改":"确认创建";
      save.disabled=active && !available(bot.value);
      next.classList.toggle("sch-error",save.disabled);
      if (save.disabled) {when.textContent="需要先在此工作区配置所选 Bot 的引擎";return;}
      try {
        const due=nextAt(spec(),Date.now());
        if (!due && active)throw Error("请选择未来的执行时间");
        when.textContent=!active?"保存后保持暂停":(row?"下次运行 · ":"首次运行 · ")+stamp(due);
      } catch(e) {
        when.textContent=errorText(e);next.classList.add("sch-error");save.disabled=true;
      }
    }
    form.oninput=e=>{dirty=true;message();if(e.target!==name && e.target!==body)updatePreview();};
    form.onchange=updatePreview;
    form.onsubmit=e=>{
      e.preventDefault();
      if (!valid() || suspended || mutating) return;
      updatePreview();
      if (save.disabled) return;
      if (!name.value.trim() || !body.value.trim()) {
        message("请填写名称和任务说明");(!name.value.trim()?name:body).focus();return;
      }
      void update(row?"update":"create",row,{
        name:name.value.trim(),body:body.value.trim(),botId:bot.value,...spec(),
        ...(row?{enabled:enabledInput.checked}:{key:createKey}),
      });
    };
    form.onkeydown=e=>{
      if (e.key==="Enter" && (e.metaKey||e.ctrlKey) && !e.isComposing){e.preventDefault();form.requestSubmit();}
      else if (e.key==="Enter" && e.target===name && !e.isComposing){e.preventDefault();body.focus();}
    };
    updatePreview();
    name.focus({preventScroll:true});
  }

  async function load(force=false) {
    if (!valid() || page==="edit" || suspended) return;
    const token=++version;
    try {
      const current=await service("schedule.list",{root});
      if(!valid() || token!==version) return;
      if(!Array.isArray(current)) throw Error("未能读取定时任务");
      const row=current.find(t=>t.id===detailId);
      if (detailId && !row) {items=current;showList();message("当前任务已删除");return;}
      const nextSignature=JSON.stringify([current.map(t=>[t.id,t.revision,t.lastUpdated,t.lastStatus]),
        Math.floor(Date.now()/60000)]);
      if (!force && nextSignature===signature)return;
      items=current;
      if (page==="list") drawList();
      else if (page==="history") {
        const history=await service("schedule.history",{root,id:row.id});
        if (!valid() || token!==version) return;
        drawDetail(row,history);
      }
      signature=nextSignature;
    } catch(e) {if(valid() && token===version)message(errorText(e));}
  }
  const timer=setInterval(()=>{if(!mutating && !document.hidden)void load();},4000);
  dialog.showModal();
  if ((proposal || newTask) && profiles().length && !focusId) {
    edit(null,proposal);
  } else {
    showList();
    if(!items.length) {
      area.replaceChildren();
      add(area,"div","sch-loading","正在读取任务…");
    }
    void load(true).then(()=>{
      if(!valid() || page!=="list" || !focusId) return;
      if(items.some(t=>t.id===focusId))showDetail(focusId);
      else if(!warning.textContent)message("当前工作区中找不到此任务，可能已被删除");
    });
  }
}
