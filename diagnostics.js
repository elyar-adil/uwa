import "./diagnostics.css";

const request = (name, data) => window.uwa.request({op:"service",method:"diagnostics."+name,data});
function node(parent,tag,className,text) {
  const element=document.createElement(tag);
  if (className) element.className=className;
  if (text!==undefined) element.textContent=text;
  parent.append(element);
  return element;
}
function icon(parent,name) {
  const i=node(parent,"i");
  i.dataset.lucide=name;
  i.setAttribute("aria-hidden","true");
}
function button(parent,title,action,glyph,compact=false) {
  const b=node(parent,"button");
  b.type="button";
  b.onclick=action;
  b.setAttribute("aria-label",title);
  if (glyph) icon(b,glyph);
  if (compact) b.title=title;
  else node(b,"span",null,title);
  return b;
}

const agentNames={codex:"Codex",claude:"Claude Code",gemini:"Gemini CLI",opencode:"OpenCode",other:"其他引擎"};
const origins={desktop:"桌面任务",schedule:"定时任务",cli:"命令行",delegation:"委派任务","bot-inbox":"自动收件"};
const healthNames={online:"服务在线",offline:"服务未启动",unavailable:"服务未响应",outdated:"服务待更新"};
const issues={
  unconfirmed:["结果待核对","先在活动中心核对原任务和工作区。避免重复提交可能已经产生效果的操作。"],
  engine:["未找到执行命令","检查引擎 CLI 是否已安装并加入 PATH，然后重启 Uwa 和后台服务。"],
  account:["需要检查登录状态","在本机终端确认对应引擎的登录状态与账户权限。"],
  limit:["额度或请求频率受限","检查引擎的配额和用量限制，等待限制解除后再继续。"],
  permission:["权限不足","检查项目目录和命令执行权限，确认引擎已获准访问所需文件。"],
  network:["连接中断或超时","检查本机网络、代理和引擎服务状态，再核对原任务是否已执行。"],
  context:["任务内容过长","精简输入和启用的技能，或拆分任务后继续。"],
  interrupted:["后台执行中断","在活动中心检查最近一次输出，并确认工作区是否已有修改。"],
  failed:["执行失败","在活动中心查看原任务、工作区和最后一条输出，再决定如何继续。"],
};
const format=value=>value==null?"—":value.toLocaleString("zh-CN");
function compact(value) {
  if (value==null) return "—";
  const n=value>=1e8?1e8:value>=1e5?1e4:0;
  return n ? Number((value/n).toFixed(1))+(n===1e8?" 亿":" 万") : format(value);
}
function duration(row) {
  if (!row.timed) return "—";
  const seconds=row.durationMs/row.timed/1000;
  if (seconds<1) return "< 1 秒";
  if (seconds<60) return Math.round(seconds)+" 秒";
  const m=Math.floor(seconds/60);
  return m>=60 ? Math.floor(m/60)+" 时 "+m%60+" 分" : m+" 分 "+Math.floor(seconds%60)+" 秒";
}
function briefDate(now,clock=false) {
  return new Date(now).toLocaleString("zh-CN",{month:"numeric",day:"numeric",...(clock?{hour:"2-digit",minute:"2-digit"}:{})});
}
const dateLabel=key=>key.split("-").slice(1).map(Number).join("/");
function disclosure(parent,title,cls) {
  const row=node(parent,"details",cls);
  const label=node(row,"summary");
  if (title) node(label,"span",null,title);
  icon(label,"chevron-right");
  return {row,label};
}
function safeSummary(data) {
  // This allowlist is deliberately independent of the rendered page.
  // Do not copy file names, workspace labels, IDs, model names or errors.
  const t=data.totals;
  const reasonCount=new Map();
  for(const row of data.issues){
    const key=issues[row.reason]?.[0] || "执行失败";
    reasonCount.set(key,(reasonCount.get(key)||0)+1);
  }
  return ["Uwa 本机诊断 · 近 "+data.days+" 天 · 当前工作区",
    "任务 "+format(t.total)+"，完成 "+format(t.completed)+"，失败 "+format(t.failed)+"，已取消 "+format(t.cancelled)+
    "，待核对 "+format(t.unknown)+"，进行中 "+format(t.running+t.cancelling),
    "平均耗时 "+duration(t)+"，共 "+format(t.timed)+" 次已结束任务",
    "已上报输入 "+format(t.input)+" tokens（"+t.withInput+" 次），输出 "+format(t.output)+" tokens（"+t.withOutput+" 次）",
    data.limited?"用量仅统计最近部分记录":"",
    healthNames[data.health?.state] || "服务状态未知",
    ...data.byAgent.filter(row=>row.agent!=="other").map(row=>
      (agentNames[row.agent]||"其他引擎")+" · "+(row.installed==null?"未检测":row.installed?"已找到":"未找到")+
      " · "+format(row.total)+" 次任务，"+format(row.failed)+" 次失败"),
    ...[...reasonCount].map(([kind,n])=>"近期问题 · "+kind+" "+n+" 次"),
  ].filter(Boolean).join("\n");
}
function kpis(parent,totals) {
  const set=node(parent,"div","diag-metrics");
  for (const [title,value,hint] of [
    ["任务数",format(totals.total),format(totals.completed)+" 次完成"],
    ["失败",format(totals.failed),format(totals.unknown)+" 次待核对"],
    ["平均耗时",duration(totals),format(totals.timed)+" 次已结束"],
  ]){
    const metric=node(set,"div","diag-metric");
    node(metric,"small",null,title);
    node(metric,"strong",null,value);
    node(metric,"small",null,hint);
  }
}
function chart(parent,{trend,totals}) {
  const section=node(parent,"div","diag-chart");
  const head=node(section,"div","diag-chart-head");
  node(head,"h4",null,"任务趋势");
  const legend=node(head,"div","diag-legend");
  for (const [key,text] of [["completed","完成"],["failed","失败"],["rest","其他"]]) {
    const marker=node(legend,"small","diag-"+key,text);
    if(key==="rest") marker.title="包括已取消、进行中和结果待核对的任务";
  }
  const bars=node(section,"div","diag-bars");
  bars.setAttribute("role","group");
  bars.setAttribute("aria-label","每日任务趋势，使用左右方向键切换日期");
  const max=Math.max(...trend.map(d=>d.total),1);
  const tip=node(section,"div","diag-tooltip");
  tip.hidden=true;
  const list=[];
  function hide() {tip.hidden=true; legend.hidden=false;}
  for(const [index,day] of trend.entries()){
    const other=day.total-day.completed-day.failed;
    const info=dateLabel(day.date)+" · 完成 "+day.completed+"，失败 "+day.failed+"，其他 "+other;
    const bar=node(bars,"button","diag-day");
    bar.type="button";
    bar.setAttribute("aria-label",info);
    bar.tabIndex=index===trend.length-1 ? 0 : -1;
    list.push(bar);
    const column=node(bar,"div","diag-column");
    const stack=node(column,"div","diag-stack");
    stack.style.height=day.total?Math.max(4,100*day.total/max)+"%":"2px";
    for(const [key,n] of [["rest",other],["failed",day.failed],["completed",day.completed]]){
      if(!n) continue;
      node(stack,"div","diag-"+key).style.flex=String(n);
    }
    if(trend.length===7 || [0,7,14,21,29].includes(index))
      node(bar,"small","diag-date",dateLabel(day.date));
    bar.onfocus=bar.onmouseenter=()=>{
      tip.textContent=info;
      tip.hidden=false;
      legend.hidden=true;
    };
    bar.onblur=bar.onmouseleave=hide;
    bar.onkeydown=event=>{
      if (event.key==="Escape" && !tip.hidden) {
        event.preventDefault(); event.stopPropagation(); hide(); return;
      }
      const next=event.key==="Home"?0:event.key==="End"?list.length-1:
        event.key==="ArrowRight"?index+1:event.key==="ArrowLeft"?index-1:null;
      if (next==null) return;
      event.preventDefault();
      if (!list[next]) return;
      for (const el of list) el.tabIndex=el===list[next]?0:-1;
      list[next].focus();
    };
  }
  if (!totals.total) {
    const empty=node(section,"div","diag-empty");
    icon(empty,"chart-no-axes-column");
    node(empty,"small",null,"这段时间还没有本地任务");
  }
}
function usage(parent,data) {
  const t=data.totals;
  const {row,label}=disclosure(parent,null,"diag-usage");
  const partial=data.limited || t.withInput<t.total || t.withOutput<t.total;
  const title=node(label,"span",null,"Token 用量");
  if (partial) node(title,"small","diag-partial","部分");
  title.title=partial?"仅统计已上报的 Token 数量，展开查看覆盖范围":"展开查看 Token 用量";
  label.prepend(title);
  const numbers=node(label,"div","diag-usage-numbers");
  for (const [name,value] of [["输入",t.input],["输出",t.output]]) {
    const chip=node(numbers,"span");
    node(chip,"small",null,name);
    node(chip,"em",null,compact(value));
  }
  label.append(label.querySelector("i"));
  const copy=node(row,"div","diag-detail");
  node(copy,"div",null,"已知输入 "+format(t.input)+"（"+t.withInput+" 次任务），输出 "+format(t.output)+"（"+t.withOutput+" 次任务）。");
  node(copy,"div",null,(data.limited?"用量统计覆盖最近 "+data.sampled+" 次任务中的部分记录。":"")+
    "仅统计引擎上报的 Token，缺失项显示为 —。缓存和推理口径因引擎而异，不估算费用。");
}
function renderHealth(parent,data,reload) {
  const {state,active,pending}=data.health || {};
  const {row,label}=disclosure(parent,null,"diag-health");
  label.prepend(node(label,"span","diag-health-state diag-"+(state||"unknown"),healthNames[state]||"服务状态未知"));
  const text=state==="online" ? "本机后台服务正在运行。全部工作区共 "+format(active)+" 个活动任务"+
    (pending!=null?"，其中 "+pending+" 个等待写入。":"。") :
    state==="offline" ? "当前没有运行中的本机服务。开始任务时通常会自动启动。也可在终端运行 uwa service start。" :
    state==="outdated" ? active>0 || pending>0 ?
      "后台服务还有 "+format(active)+" 个活动任务。请等任务和结果保存完成，下次开始任务时将自动切换版本。" :
      "下次开始任务时会自动更新空闲的本机服务。也可以现在更新，正在执行的任务会保留。" :
    "请在本机终端运行 uwa service status，检查后台服务是否可用。";
  const detail=node(row,"div","diag-detail",text);
  if(state==="outdated" && active===0 && !pending) {
    const action=button(detail,"更新本机服务",async()=>{
      action.disabled=true;
      message.textContent="正在核对任务和服务版本…";
      try {
        await window.uwa.request({op:"service",method:"daemon.refresh"});
        if(row.isConnected) await reload();
      } catch(error) {
        message.textContent=String(error?.message || "更新失败，请稍后重试。").replace(/^Error invoking remote method '[^']+': (?:Error: )?/,"");
        action.disabled=false;
      }
    },"refresh-cw");
    const message=node(detail,"div");
    message.setAttribute("role","status");
  }
}
function renderEngines(parent,data) {
  for (const row of data.byAgent) {
    const {row:box,label}=disclosure(parent,null,"diag-engine");
    const lead=node(label,"div","diag-engine-name");
    node(lead,"span",null,agentNames[row.agent] || "其他引擎");
    node(lead,"small",null,format(row.total)+" 次任务 · "+format(row.failed)+" 次失败");
    node(label,"small",row.installed?"diag-found":"",row.installed==null?"未检测":row.installed?"已找到":"未找到");
    label.append(label.querySelector("i"));
    const info=node(box,"div","diag-detail");
    node(info,"div",null,"平均耗时 "+duration(row)+" · 输入 "+format(row.input)+" · 输出 "+format(row.output)+" tokens");
    if (row.installed===false)
      node(info,"div",null,"未在本机 PATH 中找到该引擎命令。安装后请重新启动 Uwa 和后台服务。");
  }
  node(parent,"small","diag-footnote","仅检查本机命令是否可用，不启动引擎或检查账户登录。");
}
function renderIssues(parent,data,{paint,root,days,openActivity,dialog}) {
  if (!data.issues.length) {
    const ok=node(parent,"div","diag-ok");
    icon(ok,"circle-check");
    node(ok,"small",null,"没有失败或待核对的记录");
    return;
  }
  function append(issue) {
    const [title,advice]=issues[issue.reason]||issues.failed;
    const {row,label}=disclosure(parent,null,"diag-issue");
    const lead=node(label,"div","diag-engine-name");
    node(lead,"span",null,title);
    node(lead,"small",null,(agentNames[issue.agent]||"其他引擎")+" · "+origins[issue.origin]);
    node(label,"small",null,briefDate(issue.time,true));
    label.append(label.querySelector("i"));
    const help=node(row,"div","diag-detail");
    node(help,"div",null,advice);
    const line=node(help,"div","diag-detail-row");
    node(line,"small",null,"任务 "+issue.id.slice(0,8)+(issue.exitCode==null?"":" · 退出码 "+issue.exitCode));
    if (openActivity) button(line,"打开活动中心",()=>{dialog.close(); openActivity(issue.id);},"external-link");
  }
  for (const issue of data.issues) append(issue);
  if (!data.nextBefore) return;
  let before=data.nextBefore;
  const more=button(parent,"查看更多",async()=>{
    more.disabled=true;
    try {
      const next=await request("read",{root,days,before,limit:10});
      if (!parent.isConnected || !dialog.open) return;
      const old=parent.querySelectorAll("details").length;
      for(const issue of next.issues) append(issue);
      before=next.nextBefore;
      if (before) parent.append(more);
      else more.remove();
      paint();
      parent.querySelectorAll("summary")[old]?.focus({preventScroll:true});
    } catch {more.querySelector("span").textContent="读取失败，点击重试";}
    finally {more.disabled=false;}
  },"chevron-down");
  more.className="diag-more";
}

let reveal;
export function openDiagnostics() { reveal?.(); }
export function installDiagnosticsSettings({project,paint,openActivity}) {
  const dialog=document.querySelector("dialog.preferences");
  const nav=dialog.querySelector("nav");
  const page=node(dialog,"div","diag-settings");
  page.id="diagnostics-settings";
  page.hidden=true;
  const tab=button(nav,"用量与诊断",openDiagnostics,"activity");
  tab.setAttribute("aria-controls",page.id);
  tab.setAttribute("aria-pressed","false");
  nav.querySelector('[aria-controls="update-settings"]')?.before(tab);
  const header=node(page,"div","diag-heading");
  node(header,"h3",null,"用量与诊断");
  const ranges=node(header,"div","diag-ranges");
  ranges.setAttribute("role","group");
  ranges.setAttribute("aria-label","时间范围");
  const rangeButtons=[7,30].map(value=>button(ranges,value+" 天",()=>{
    if (days===value) return;
    days=value; void load();
  }));
  const refresh=button(header,"刷新诊断",()=>load(),"refresh-cw",true);
  const content=node(page,"div","diag-content");
  let sequence=0, days=7;
  function draw(data,root,p) {
    const scope=node(content,"div","diag-scope");
    icon(scope,"folder");
    const name=node(scope,"u",null,p?.defaultWorkspace ? "默认工作区" : root.split(/[\\/]/).filter(Boolean).at(-1) || root);
    name.title=root;
    node(scope,"small",null,briefDate(data.since)+" – "+briefDate(data.now));
    kpis(content,data.totals);
    chart(content,data);
    usage(content,data);
    const health=node(content,"div","diag-section");
    renderHealth(health,data,load);
    const copy=button(health,"复制脱敏摘要",async()=>{
      const text=safeSummary(data);
      try {
        await navigator.clipboard.writeText(text);
        copy.querySelector("span").textContent="摘要已复制";
        copy.classList.add("diag-copied");
        copy.setAttribute("aria-label","摘要已复制");
        setTimeout(()=>{
          copy.querySelector("span").textContent="复制脱敏摘要";
          copy.setAttribute("aria-label","复制脱敏摘要");
          copy.classList.remove("diag-copied");
        },2200);
      } catch {
        let fallback=content.querySelector(".diag-copy-fallback");
        if (!fallback) {
          fallback=node(content,"textarea","diag-copy-fallback");
          fallback.readOnly=true;
          fallback.rows=5;
          fallback.setAttribute("aria-label","脱敏摘要，请手动复制");
          health.after(fallback);
        }
        fallback.value=text;
        fallback.focus();
        fallback.select();
        fallback.scrollTop=0;
        copy.querySelector("span").textContent="请手动复制";
      }
    },"copy");
    copy.className="diag-copy";
    copy.title="仅复制汇总数字、引擎状态和问题分类，不含项目、路径、Bot 名称或任务内容";
    const problems=node(content,"div","diag-group");
    node(problems,"h4",null,"最近问题");
    renderIssues(problems,data,{paint,root,days,openActivity,dialog});
    const engines=node(content,"div","diag-group");
    node(engines,"h4",null,"本机引擎");
    renderEngines(engines,data);
  }
  async function load() {
    const seq=++sequence, p=project();
    refresh.disabled=true;
    for(const [index,item] of rangeButtons.entries())
      item.setAttribute("aria-pressed",String([7,30][index]===days));
    page.setAttribute("aria-busy","true");
    content.replaceChildren();
    node(content,"small","diag-notice","正在读取本地记录…");
    try {
      if (p?.target) throw Error("请切换到本地工作区查看用量与诊断。");
      const root=p?.root || await window.uwa.workspace();
      const data=await request("summary",{root,days});
      if (seq!==sequence || page.hidden || !dialog.open) return;
      if (!data?.totals) throw Error("当前本地服务不支持诊断");
      content.replaceChildren();
      draw(data,root,p);
    } catch (error) {
      if (seq!==sequence) return;
      content.replaceChildren();
      const failed=node(content,"div","diag-notice diag-error");
      icon(failed,"circle-alert");
      node(failed,"div",null,String(error?.message || "读取失败，请刷新")).setAttribute("role","alert");
      if (!p?.target) button(failed,"重试",()=>load(),"refresh-cw");
    } finally {
      if (seq===sequence) {
        refresh.disabled=false;
        page.removeAttribute("aria-busy");
        paint();
      }
    }
  }
  reveal=()=>{
    if (!dialog.open) document.querySelector("#settings").click();
    for (const item of nav.children) {
      item.setAttribute("aria-pressed",String(item===tab));
      dialog.querySelector("#"+item.getAttribute("aria-controls")).hidden=item!==tab;
    }
    tab.focus({preventScroll:true});
    page.scrollTop=0;
    void load();
  };
  document.querySelector("#settings").addEventListener("click",()=>{
    if (!page.hidden) void load();
  });
  paint();
}
