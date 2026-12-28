import { combineWorkspaces, workspaceName } from "./workspace-activities.js";
import "./workspace-plan.css";

export function reviewWorkspacePlan({rows,spaces,current,description,existing,send,ordinary,icon}) {
  const d=document.createElement("dialog");
  d.className="workspace-plan";
  d.setAttribute("aria-labelledby","workspacePlanTitle");
  d.innerHTML=`
    <h2 id="workspacePlanTitle">分配活动</h2>
    <p class="plan-owner"></p>
    <p>同一项目的相关工作会一起跟进。Bot 会根据目标整理活动。</p>
    <div class="plan-rows"></div>
    <button class="plan-add">添加独立活动</button>
    <p class="plan-feedback" role="status"></p>
    <div class="plan-actions">
      <button class="plan-ordinary">原文发到当前主会话</button>
      <button class="plan-cancel">取消</button>
      <button class="primary"></button>
    </div>`;
  const get=s=>d.querySelector(s), list=get(".plan-rows"), add=get(".plan-add");
  const submit=get(".primary"), feedback=get(".plan-feedback"), normal=get(".plan-ordinary");
  const local=spaces.filter(p=>!p.target);
  const counts=new Map();
  for(const p of local)counts.set(workspaceName(p),1+(counts.get(workspaceName(p))||0));
  get(".plan-owner").textContent=description;
  add.prepend(icon("plus"));
  normal.hidden=!ordinary;
  normal.title="在 "+current.root+" 发送原始草稿，忽略此处的编辑";
  let saving=false;
  function update() {
    const valid=rows.every(row=>row.workspace && row.text.trim());
    const count=combineWorkspaces(rows).length;
    submit.textContent="确认分配"+(valid?" · "+count+" 条请求":"");
    submit.disabled=!valid || saving;
    feedback.textContent=!valid?"请补全要求并选择本地目录。SSH 工作空间需单独打开。":
      count<rows.length?"发往同一活动的要求会合并。":
      new Set(rows.map(r=>r.workspace)).size<rows.length?"同一目录内的独立活动可能同时修改文件，请留意冲突。":"";
  }
  function draw() {
    list.replaceChildren();
    for(const [index,row] of rows.entries()) {
      const card=document.createElement("section");
      card.innerHTML='<div><strong></strong><button></button></div><textarea rows="2" maxlength="100000" placeholder="要完成什么？"></textarea><select></select><small></small>';
      const title="活动 "+(index+1);
      const heading=card.querySelector("strong");
      const route=document.createElement("select");
      route.className="plan-route";
      route.setAttribute("aria-label",title+"的对话");
      const describe=()=>{
        const p=row.workspace;
        const options=p ? existing(p) : [];
        route.replaceChildren();
        for(const option of options)
          route.add(new Option("继续 · "+option.title+" · "+option.model,option.task.id));
        route.add(new Option("新建独立对话",""));
        route.hidden=!options.length;
        if(!Object.hasOwn(row,"previous"))row.previous=row.separate ? null : options[0]?.task;
        route.value=row.previous?.id || "";
        heading.textContent=p?(row.previous?"继续 · ":"新建 · ")+workspaceName(p):"选择目录";
      };
      route.onchange=()=>{
        row.previous=existing(row.workspace).find(x=>x.task.id===route.value)?.task || null;
        row.separate=!row.previous;
        describe();
        update();
      };
      describe();
      const remove=card.querySelector("button");
      remove.append(icon("x"));
      remove.setAttribute("aria-label","移除"+title);
      remove.hidden=rows.length===1;
      remove.onclick=()=>{rows.splice(index,1);draw();};
      const text=card.querySelector("textarea");
      text.setAttribute("aria-label",title+"的目标");
      text.value=row.text;
      text.oninput=()=>{row.text=text.value;update();};
      const select=card.querySelector("select");
      select.setAttribute("aria-label",title+"的工作空间");
      select.add(new Option("选择本地工作空间",""));
      for(const [i,p] of local.entries())
        select.add(new Option(workspaceName(p)+(p===current?"（当前）":"")+(counts.get(workspaceName(p))>1?"  ·  "+p.root:""),String(i)));
      select.value=row.workspace?String(local.indexOf(row.workspace)):"";
      const root=card.querySelector("small");
      root.before(route);
      root.textContent=row.workspace?.root || "";
      select.onchange=()=>{
        row.workspace=local[select.value] || null;
        delete row.previous;
        root.textContent=row.workspace?.root || "";
        describe();
        update();
      };
      list.append(card);
    }
    update();
  }
  add.onclick=()=>{
    rows.push({text:"",workspace:null,separate:true});
    draw();
    list.lastElementChild.querySelector("textarea").focus();
  };
  get(".plan-cancel").onclick=()=>d.close();
  d.oncancel=e=>{if(saving)e.preventDefault();};
  d.onclose=()=>d.remove();
  async function accept(action) {
    if(saving || !d.open)return;
    saving=true;
    for(const control of d.querySelectorAll("button,textarea,select"))control.disabled=true;
    feedback.textContent="正在核对工作空间和 Bot 身份…";
    try{
      await action();
      d.close();
    }catch(error){
      saving=false;
      for(const control of d.querySelectorAll("button,textarea,select"))control.disabled=false;
      update();
      feedback.textContent=error.message||String(error);
    }
  }
  submit.onclick=()=>accept(()=>send(combineWorkspaces(rows)));
  normal.onclick=()=>accept(ordinary);
  draw();
  document.body.append(d);
  d.showModal();
  list.querySelector("textarea").focus({preventScroll:true});
}
