import {stepLabels,stateLabels,workflowStatus,stepMember,activeStep} from "./workflow-state.js";

function add(parent,tag,cls,text) {
  const e=document.createElement(tag);
  if(cls)e.className=cls;
  if(text)e.textContent=text;
  parent.append(e);
  return e;
}
function action(parent,icon,name,text,run,cls) {
  const e=add(parent,"button",cls);
  e.type="button";
  if(name)e.append(icon(name));
  if(text)add(e,"span","",text);
  e.onclick=run;
  return e;
}
function dependencies(parent,items,name,selected,change,locked=false) {
  if(!items.length)return;
  const box=add(parent,"details","flow-deps");
  const summary=add(box,"summary");
  const choices=add(box,"div","flow-choices");
  const labels=[];
  const count=()=>{
    const waiting=labels.filter(row=>row.checkbox.checked).map(row=>row.name);
    summary.textContent=waiting.length?"等待 "+waiting.join("、"):"设置前置成员";
    summary.title=summary.textContent;
  };
  for(const item of items){
    const label=add(choices,"label");
    const checkbox=add(label,"input");
    checkbox.type="checkbox";
    checkbox.disabled=locked;
    checkbox.checked=selected(item);
    const member=name(item);
    checkbox.setAttribute("aria-label","等待 "+member);
    labels.push({checkbox,name:member});
    add(label,"span","",member);
    checkbox.onchange=()=>{
      if(!change(item,checkbox.checked))checkbox.checked=!checkbox.checked;
      count();
    };
  }
  count();
}
export function dependencyChoices(parent,b,roster,change) {
  dependencies(parent,roster.filter(m=>m!==b),m=>m.name,m=>b.after?.includes(m.slotId),change);
}
function approval(root,g,opts) {
  const {icon,badge}=opts;
  const head=add(root,"div","flow-plan-head");
  const text=add(head,"div");
  const mark=add(head,"div","flow-plan-mark");
  mark.append(icon("workflow"));
  head.prepend(mark);
  add(text,"h2","","确认成员分工");
  add(text,"small","",g.bots[0].name+" 拟定的计划 · "+(g.bots.length-1)+" 名执行成员");
  add(root,"p","flow-goal",g.title);
  if(g.workflow.manualPlan) {
    add(root,"p","flow-alert","未能解析协调者的分工。以下按原职责预填，请编辑后确认。");
    const plan=g.workflow.steps.find(s=>s.kind==="plan");
    if (plan?.report) {
      const original=add(root,"details","flow-report flow-original");
      add(original,"summary","","查看协调者原文");
      add(original,"p","",plan.report);
    }
  }
  const steps=g.workflow.steps.filter(s=>s.kind==="worker");
  const cards=add(root,"div","flow-assignments");
  const edits=[];
  for(const s of steps) {
    const member=stepMember(g,s);
    const card=add(cards,"div","flow-assignment");
    card.dataset.step=s.id;
    const top=add(card,"div","flow-member");
    badge(top,member);
    add(top,"strong","",member.name);
    add(top,"small","",({codex:"Codex",claude:"Claude Code",opencode:"OpenCode",gemini:"Gemini CLI"})[member.agent]||member.agent);
    const input=add(card,"textarea");
    edits.push(input);
    input.rows=3;input.maxLength=32000;input.disabled=opts.locked;
    input.value=member.assignment || "";
    input.placeholder="职责、交付物和验收标准";
    input.setAttribute("aria-label",member.name+" 的分工");
    input.oninput=()=>{
      if (!g.approval || !input.isConnected || opts.locked) return;
      member.assignment=input.value;opts.edit();
      accept.disabled=opts.locked || edits.some(e=>!e.value.trim());
    };
    dependencies(card,steps.filter(x=>x!==s),x=>stepMember(g,x).name,x=>s.needs.includes(x.id),
      (x,checked)=>opts.change(s,x,checked),opts.locked);
  }
  const foot=add(root,"div","flow-plan-foot");
  add(foot,"small","",g.isolate?"每位成员有独立工作树，改动需手动带回。":"共用当前目录，成员可同时修改项目文件。");
  const controls=add(foot,"div","flow-actions");
  action(controls,icon,null,"结束协作",opts.end).disabled=opts.locked;
  const accept=action(controls,icon,"play","确认并执行",opts.approve,"primary flow-approve");
  accept.disabled=opts.locked || edits.some(e=>!e.value.trim());
}
function receipt(parent,icon,id) {
  if (!id) return;
  const button=action(parent,icon,"copy","任务 "+id.slice(0,8),async()=>{
    try {
      await navigator.clipboard.writeText(id);
      button.replaceChildren(icon("check"),"已复制");
      setTimeout(()=>button.replaceChildren(icon("copy"),"任务 "+id.slice(0,8)),1600);
    } catch {
      const code=add(parent,"code","flow-task-id",id);
      button.remove();
      const range=document.createRange();
      range.selectNodeContents(code);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    }
  },"flow-copy");
  button.title="复制任务编号 "+id;
  button.setAttribute("aria-label",button.title);
}
function details(host,g,opts) {
  const {icon}=opts;
  const d=add(document.body,"dialog","flow-panel");
  d.setAttribute("aria-label","协作详情");
  function draw() {
  const scroll=d.scrollTop;
  const expanded=new Set([...d.querySelectorAll("details[open]")].map(el=>
    el.closest(".flow-detail").dataset.step+":"+el.className));
  const focus=[...d.querySelectorAll("button,summary")].indexOf(document.activeElement);
  d.replaceChildren();
  const head=add(d,"div","flow-plan-head");
  add(head,"h2","","协作详情");
  action(head,icon,"x",null,()=>d.close()).setAttribute("aria-label","关闭协作详情");
  add(d,"p","flow-goal",g.title);
  const list=add(d,"div","flow-steps");
  for(const step of g.workflow.steps) {
    const member=stepMember(g,step);
    const line=add(list,"div","flow-detail");
    line.dataset.step=step.id;
    const h=add(line,"div","flow-member");
    opts.badge(h,member);
    add(h,"strong","",member.name+" · "+stepLabels[step.kind]);
    const tag=add(h,"small","",stateLabels[step.state]);
    tag.dataset.state=step.state;
    if(step.needs.length) add(line,"small","","前置步骤 · "+step.needs.map(
      id=>g.workflow.steps.find(s=>s.id===id)).filter(Boolean).map(s=>stepMember(g,s).name+" "+stepLabels[s.kind]).join("、"));
    const elapsed=step.finished && step.started ? Math.max(0,step.finished-step.started) : null;
    const meta=[member.work?.branch,
      member.work?.base && "基线 "+member.work.base.slice(0,10),
      elapsed!==null && (elapsed<1000?"不足 1 秒":Math.round(elapsed/1000)+" 秒"),
      Number.isInteger(step.exitCode) && "退出码 "+step.exitCode].filter(Boolean);
    if(meta.length || step.taskId) {
      const row=add(line,"div","flow-meta");
      receipt(row,icon,step.taskId);
      if(meta.length)add(row,"small","",meta.join(" · "));
    }
    if(step.attempts?.length) {
      const history=add(line,"details","flow-report flow-attempts");
      add(history,"summary","","此前 "+step.attempts.length+" 次尝试");
      for(const [i,item] of step.attempts.entries()) {
        const info=[(i+1)+". "+stateLabels[item.state],
          Number.isInteger(item.exitCode) && "退出码 "+item.exitCode,item.error].filter(Boolean);
        const row=add(history,"div","flow-meta");
        receipt(row,icon,item.taskId);
        add(row,"small","",info.join(" · "));
      }
    }
    if(step.error)add(line,"p","flow-alert",step.error);
    if(step.report){
      const report=add(line,"details","flow-report");
      add(report,"summary","","查看报告");
      add(report,"p","",step.report);
    }
    const actions=add(line,"div","flow-actions");
    action(actions,icon,"message-circle","成员对话",()=>{d.close();opts.focus(member);});
    if(member.work)action(actions,icon,"git-compare","审查差异",()=>{d.close();opts.review(member);});
  }
  for (const el of d.querySelectorAll("details"))
    el.open=expanded.has(el.closest(".flow-detail").dataset.step+":"+el.className);
  d.scrollTop=scroll;
  if(focus>=0)d.querySelectorAll("button,summary")[focus]?.focus({preventScroll:true});
  }
  draw();
  d.onclose=()=>d.remove();
  d.showModal();
  const parent=host.parentNode;
  const observer=new MutationObserver(()=>{
    if(!d.open || host.isConnected)return;
    const replacement=[...parent.children].find(node=>node.dataset.workflowId===g.id);
    if (!replacement) {observer.disconnect();d.close();return;}
    host=replacement;
    draw();
  });
  observer.observe(parent,{childList:true});
  d.addEventListener("close",()=>observer.disconnect());
}
export function workflowPanel(parent,g,opts) {
  const {icon,locked}=opts;
  const flow=g.workflow;
  const root=add(parent,"div",g.approval?"flow-plan":"flow-card");
  root.dataset.workflowId=g.id;
  root.setAttribute("role","region");
  root.setAttribute("aria-label",g.approval?"确认成员分工":"协作进度");
  if(flow.invalid) {
    add(root,"div","flow-alert","需检查流程 · "+flow.invalid);
    add(root,"small","flow-note","已暂停执行。请核对历史任务和工作目录，原会话记录已保留。");
    return;
  }
  if(g.approval) return approval(root,g,opts);
  const status=workflowStatus(g);
  const complete=!status;
  const {total,done,label,ready,running,unknown,failed}=status||{
    total:flow.steps.length,done:flow.steps.filter(s=>s.state==="done").length,
    label:flow.abandoned?"流程已结束":"等待验收",running:[],ready:[]};
  const bar=add(root,"div","flow-top");
  const name={lead:"协调分工",parallel:"并行协作",relay:"顺序接力"}[g.mode];
  const detail=action(bar,icon,"workflow",name,()=>details(root,g,opts),"flow-heading");
  detail.title="协作详情 · 查看每一步的报告和执行记录";
  add(detail,"small","",done+" / "+total);
  detail.append(icon("chevron-right"));
  const state=add(bar,"small","flow-state",g.closed?"已验收":flow.paused && running.length?"当前步骤完成后暂停":label);
  state.setAttribute("role","status");
  if(unknown||failed)state.classList.add("attention");
  if(running.length && locked && !flow.paused)
    action(bar,icon,"pause","暂停后续",opts.pause,"flow-pause");
  if(!complete && !locked && !running.length){
    if(ready.length)action(bar,icon,"play",ready[0].kind==="summary"?"继续汇总":g.mode==="relay"?"继续接力":"继续执行",()=>opts.continue(),"primary flow-continue");
    if(!unknown)action(bar,icon,null,"结束协作",opts.end,"flow-end");
  }
  const strip=add(root,"div","flow-members");
  for(const step of flow.steps) {
    const b=stepMember(g,step);
    const button=action(strip,icon,step.state==="done"?"check":activeStep(step)?"loader-circle":
      ["failed","unknown"].includes(step.state)?"circle-alert":"circle-dashed",
      b.name+(step.kind==="plan"?" · 规划":step.kind==="summary"?" · 汇总":""),()=>opts.focus(b));
    button.dataset.state=step.state;
    button.dataset.step=step.id;
    const focused=b.id===opts.focused && (step.kind!=="plan" ||
      !flow.steps.some(s=>s.kind==="summary" && s.state!=="pending"));
    button.setAttribute("aria-current",String(focused && (step.kind!=="summary" || step.state!=="pending")));
    button.title=b.name+" · "+stepLabels[step.kind]+" · "+stateLabels[step.state];
    button.setAttribute("aria-label",button.title);
    if(!complete && (step.state==="unknown" || step.state==="failed" || step.state==="cancelled")){
      const check=step.state==="unknown";
      const resolve=action(strip,icon,check?"circle-help":"rotate-cw",check?"核对":"重试",
        ()=>check?opts.check(step):opts.continue(step),"flow-resolve");
      resolve.disabled=locked || !!running.length || (!check && !!unknown);
      resolve.dataset.step=step.id;
      resolve.setAttribute("aria-label",(check?"核对 ":"重试 ")+b.name+" 的"+stepLabels[step.kind]);
    }
  }
  if (opts.focused!=="all")action(strip,icon,"panels-top-left","全部成员",opts.all,"flow-all");
  if(status && !locked && !running.length && (unknown || failed)) {
    const member=stepMember(g,unknown || failed);
    add(root,"small","flow-note",unknown?member.name+" 的执行结果尚未确认。先核对原任务，避免重复执行。":
      member.name+" 的步骤未完成。重试会保留已完成的工作。");
  }
}
