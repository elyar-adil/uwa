import "./engine-ui.css";
import {resetModelCatalog} from "./model-catalog.js";
import {accountUnknown, installStatus} from "./engine-capabilities.js";

const labels={codex:"Codex",claude:"Claude Code",gemini:"Gemini CLI",opencode:"OpenCode"};
const sources={npm:"npm 全局安装",uwa:"Uwa 专用",claude:"官方安装器",opencode:"官方安装器",brew:"Homebrew",manual:"手动安装"};
const stages={resolve:"正在确认版本",download:"正在下载",verify:"正在校验下载文件",extract:"正在解压",
  install:"正在安装",done:"正在验证版本",recheck:"正在验证版本"};
const glyphs={codex:"square-terminal",claude:"messages-square",gemini:"shell",opencode:"code",auto:"sliders-horizontal"};
const machine=p=>p?.target ? p.target+(p.port?":"+p.port:"") : "本机";
const size=n=>n>0?(n/1048576).toFixed(1)+" MB":"";
const errorText=e=>String(e?.message||e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,"").slice(0,220);
function node(parent,tag,cls="",text=""){
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  n.textContent=text;
  parent.append(n);
  return n;
}
function dialog(title,cls){
  const d=node(document.body,"dialog",cls);
  d.setAttribute("aria-label",title);
  d.addEventListener("close",()=>d.remove(),{once:true});
  d.showModal();
  return d;
}

export function engineControls({project,api,icon,changed,notice,busy}){
  const names=Object.keys(labels), updates=new Map();
  function button(parent,glyph,text,fn,cls=""){
    const b=node(parent,"button",cls);
    b.type="button";
    if(glyph)b.append(icon(glyph));
    b.append(text);
    b.onclick=fn;
    return b;
  }
  const resolve=async p=>p || {root:await window.uwa.workspace()};
  const stamp=(p,id)=>JSON.stringify([machine(p),p.binding?.nodeId,id]);
  function use(select,id){
    if(!select?.isConnected || select.disabled)return;
    const item=[...select.options].find(o=>o.value===id);
    if(!item || item.disabled)return;
    select.value=id;
    select.dispatchEvent(new Event("input",{bubbles:true}));
    select.dispatchEvent(new Event("change",{bubbles:true}));
  }
  function host(el,p){
    const tag=node(el,"div","engine-host",machine(p));
    tag.prepend(icon(p?.target?"monitor":"house"));
    tag.title=machine(p);
  }
  async function detected(p,select,agent,visible=()=>true){
    const info=await api(p,"info");
    if(!visible())return;
    if(!Array.isArray(info?.agents)||agent && !info.agents.includes(agent))throw Error("安装完成，但工作区尚未识别该引擎，请重新检测");
    if(p.binding && ["nodeId","root","repoRoot","branch","base"].some(k=>info.binding?.[k]!==p.binding[k]))
      throw Error("工作区已变化，请重新连接后检测引擎");
    const before=p.agents;
    p.agents=info.agents;
    resetModelCatalog();
    select?.updateEngines?.(info.agents);
    if(agent && select?.isConnected && !select.disabled)use(select,agent);
    changed(p,before);
  }
  function offer(parent,p,select){
    const entry=node(parent,"div","engine-offer");
    const text=node(entry,"div");
    node(text,"div","engine-offer-title","OpenCode");
    node(text,"small","","无需预装 Node.js · "+machine(p));
    button(entry,"download","下载",()=>review(p,"opencode",select),"engine-download")
      .setAttribute("aria-label","下载 OpenCode");
    return entry;
  }
  async function review(project,agent,select,checked,refresh){
    const d=dialog("安装与更新","engine-review");
    const head=node(d,"div","engine-review-head");
    const symbol=node(head,"div","engine-mark");
    symbol.append(icon(glyphs[agent]));
    const name=node(head,"div");
    const title=node(name,"h3","",labels[agent]);
    host(name,project);
    const body=node(d,"div","engine-review-body");
    const status=node(d,"div","engine-notice");
    status.setAttribute("role","status");
    const bar=node(d,"progress");bar.hidden=true;bar.max=1;
    bar.setAttribute("aria-label","安装进度");
    const actions=node(d,"div","engine-actions");
    const cancel=button(actions,null,"取消",()=>d.close());
    const go=button(actions,null,"","", "primary");
    let locked=false, p;
    d.oncancel=e=>{if(locked)e.preventDefault();};
    d.onclose=()=>{if(select?.isConnected)select.focus({preventScroll:true});};
    function setBusy(text){
      go.hidden=true;status.textContent=text;status.classList.remove("failed");
      bar.hidden=false;bar.removeAttribute("value");
    }
    function fail(error){
      locked=false;cancel.disabled=false;bar.hidden=true;
      status.textContent=errorText(error);status.classList.add("failed");
      go.textContent="重新检查";go.hidden=false;go.onclick=()=>check();
    }
    function detail(list,key,value){
      if(!value)return;
      node(list,"dt","",key);
      node(list,"dd","",value).title=value;
    }
    async function check(item){
      setBusy("正在读取版本和安装信息…");
      body.replaceChildren();
      try{
        p=await resolve(project);
        const r=item || await api(p,"engine.check",{agent});
        if(!d.open)return;
        const download=r.source==="missing", managed=download || r.source==="uwa";
        title.textContent=(download?"下载 ":"更新 ")+labels[agent];
        const facts=node(body,"dl");
        detail(facts,"版本",r.version?r.version+(r.latest&&r.version!==r.latest?"  →  "+r.latest:""):r.latest);
        detail(facts,"来源",managed?"npm 官方源 · OpenCode 原生程序":sources[r.source]);
        detail(facts,"下载大小",size(r.downloadBytes));
        detail(facts,"安装后约",size(r.installedBytes));
        detail(facts,"安装位置",r.destination || r.path);
        bar.hidden=true;
        status.textContent=managed?"仅安装到当前用户目录。Uwa 优先使用此版本，不修改系统 PATH。":
          "将更新这台机器上现有的安装，其他使用它的应用也会受到影响。";
        if(!r.ticket){
          title.textContent=labels[agent];
          status.textContent=r.latest===r.version && r.version?"当前已是最新版本。":"此来源需使用原安装工具更新。";
          cancel.textContent="关闭";return;
        }
        go.hidden=false;go.textContent=download?"下载并安装":"确认更新";
        go.onclick=()=>apply(r);
      }catch(e){fail(e);}
    }
    async function apply(r){
      if(locked)return;
      if(busy(p,agent))return fail("此引擎有任务正在执行，请等待任务结束后重新检查。");
      locked=true;cancel.disabled=true;setBusy("正在准备安装…");
      try{
        const {job}=await api(p,"engine.apply",{agent,ticket:r.ticket,confirm:true});
        let result;
        for(;;){
          const item=await api(p,"engine.progress",{agent,job});
          if(item.error)throw Error(item.error);
          if(item.done){result=item.result;break;}
          const hasBytes=item.stage==="download" && item.total>0;
          if(hasBytes)bar.value=Math.min(1,item.received/item.total);
          else bar.removeAttribute("value");
          status.textContent=(stages[item.stage]||"正在处理")+(hasBytes?" · "+size(item.received)+" / "+size(item.total):"…");
          await new Promise(done=>setTimeout(done,350));
        }
        updates.set(stamp(p,agent),{version:result.version,time:Date.now(),installed:r.source==="missing"});
        await detected(p,select,r.source==="missing"?agent:null);
        locked=false;
        title.textContent=labels[agent]+" 已"+(r.source==="missing"?"安装":"更新");
        bar.hidden=true;
        symbol.replaceChildren(icon("circle-check"));
        status.textContent="已验证版本 "+result.version+"。"+(r.source==="missing"?"可选择模型，部分服务需要登录或配置密钥。":"下次运行将使用新版本。");
        cancel.hidden=true;
        go.hidden=false;go.textContent="完成";go.onclick=()=>d.close();go.focus();
        refresh?.();
      }catch(e){fail(e);}
    }
    cancel.focus();
    await check(checked);
  }
  function bind(select,p,{harness=false,hint}={}){
    let agents=p?.agents;
    const original=[...select.options].map(o=>labels[o.value]||o.text);
    select.updateEngines=values=>{
      agents=values;
      for(const [i,opt] of [...select.options].entries()){
        const absent=agents && opt.value!=="auto" && !agents.includes(opt.value);
        opt.textContent=original[i]+(absent && harness?" · 未检测到":"");
        if(harness)opt.disabled=!!absent;
      }
      select.closest(".harness")?.classList.toggle("missing",!agents?.includes(select.value));
      if(hint){
        hint.replaceChildren();
        if(agents && !agents.length)offer(hint,p,select);
        hint.hidden=!hint.childElementCount;
      }
    };
    select.updateEngines(agents);
    if(!p)resolve().then(local=>api(local,"info")).then(info=>{
      if(select.isConnected && Array.isArray(info.agents))select.updateEngines(info.agents);
    }).catch(()=>{});
    select.openEngineMenu=()=>{
      const rect=select.getBoundingClientRect();
      const d=dialog("选择引擎","engine-menu");
      const head=node(d,"div","engine-menu-head");
      node(head,"div","",harness?"切换引擎":"选择引擎");
      host(head,p);
      if(harness)node(d,"div","engine-note","仅影响当前会话，保留近期对话");
      let focused;
      for(const opt of select.options){
        if(opt.hidden)continue;
        const id=opt.value,absent=agents && id!=="auto" && !agents.includes(id);
        const line=node(d,"div","engine-option");
        const pick=button(line,glyphs[id],labels[id]||opt.text,()=>{
          d.close();if(!opt.selected)use(select,id);
        },"engine-pick");
        pick.disabled=opt.disabled;
        pick.setAttribute("aria-pressed",String(opt.selected));
        pick.setAttribute("aria-label",labels[id]||opt.text);
        if(opt.selected && !opt.disabled && !absent){pick.append(icon("check"));focused=pick;}
        if(absent && id==="opencode"){
          const install=button(line,"download","下载",()=>{
            d.close();review(p,id,select);
          },"engine-download");
          install.setAttribute("aria-label","下载 OpenCode");
          if(!agents.length)focused=install;
        }else if(absent)node(line,"small","","未安装");
      }
      const tail=node(d,"div","engine-menu-foot");
      button(tail,"settings-2","管理引擎与更新",()=>{d.close();manage(p,select);});
      d.onpointerdown=e=>{
        const box=d.getBoundingClientRect();
        if(e.target===d && (e.clientX<box.left || e.clientX>box.right || e.clientY<box.top || e.clientY>box.bottom))d.close();
      };
      d.onclose=()=>{if(select.isConnected && !document.querySelector(".engine-review[open],.engine-manager[open]"))select.focus({preventScroll:true});};
      d.onkeydown=e=>{
        if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key))return;
        e.preventDefault();
        const items=[...d.querySelectorAll("button:enabled")];
        const i=items.indexOf(document.activeElement);
        items[e.key==="Home"?0:e.key==="End"?items.length-1:(i+items.length+(e.key==="ArrowUp"?-1:1))%items.length]?.focus();
      };
      d.style.left=Math.max(8,Math.min(innerWidth-d.offsetWidth-8,rect.left))+"px";
      d.style.top=Math.max(8,Math.min(innerHeight-d.offsetHeight-8,
        rect.bottom+d.offsetHeight+12<=innerHeight?rect.bottom+6:rect.top-d.offsetHeight-6))+"px";
      focused?.focus({preventScroll:true});
    };
    return select;
  }
  function panel(root,project,select){
    root.replaceChildren();
    const top=node(root,"div","engine-panel-head");
    const title=node(top,"div");
    node(title,"h3","","引擎管理");
    host(title,project);
    const check=button(top,"refresh-cw","检查更新",()=>load(true),"engine-check");
    const rows=node(root,"div","engine-list");
    const message=node(root,"div","engine-note","按安装来源更新。检测程序不代表已登录，也不验证模型权限；Uwa 不主动调用登录状态命令。只有点击「检查更新」或「下载」后才会访问官方源。");
    message.setAttribute("role","status");
    let seq=0;
    async function load(online=false){
      const turn=++seq;
      rows.replaceChildren();check.disabled=true;
      const visible=()=>turn===seq && top.isConnected && !root.hidden && !!root.closest("dialog[open]");
      try{
        const p=await resolve(project);
        if(!visible())return;
        await Promise.all(names.map(async agent=>{
          const line=node(rows,"div","engine-line");
          const mark=node(line,"div","engine-mark");mark.append(icon(glyphs[agent]));
          const info=node(line,"div","engine-line-info");
          node(info,"div","",labels[agent]);
          const state=node(info,"small","",online?"正在检查…":"正在检测…");
          try{
            const r=await api(p,online?"engine.check":"engine.inspect",{agent});
            if(!visible())return;
            const status=installStatus(r);
            if(status==="unknown"){state.textContent="安装状态未确认";return;}
            if(status==="missing"){
              state.textContent=agent==="opencode"?"未安装 · 无需预装 Node.js":"未安装";
              if(agent==="opencode")button(line,"download","下载",()=>review(p,agent,select,r.ticket?r:null,load),"engine-download")
                .setAttribute("aria-label","下载 OpenCode");
              return;
            }
            const updated=updates.get(stamp(p,agent));
            state.textContent=[r.version||"已找到程序，版本未确认",sources[r.source],r.ticket?"可更新至 "+r.latest:
              r.latest===r.version && r.version?"已是最新版本":r.latest?"最新 "+r.latest:
              updated?.version===r.version && Date.now()-updated.time<60000?(updated.installed?"刚刚安装":"刚刚更新"):""
            ].filter(Boolean).join(" · ");
            info.title=r.path;
            node(info,"small","engine-account",accountUnknown+" · 模型权限未确认");
            if(r.ticket)button(line,"download","更新",()=>review(p,agent,select,r,load),"engine-download")
              .setAttribute("aria-label","更新 "+labels[agent]);
            else if(r.source==="manual" || r.source==="brew")
              node(info,"small","","请通过"+(r.source==="brew"?" Homebrew ":"原安装工具")+"更新");
          }catch(e){if(visible()){state.textContent="检测失败，状态未知 · "+errorText(e);state.className="failed";}}
        }));
        if(!visible())return;
        await detected(p,select,null,visible);
        if(!visible())return;
        if(online)message.textContent="检查完成 · "+new Date().toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit"})+" · 只会更新你确认的引擎。";
      }catch(e){message.textContent=errorText(e);}
      finally{if(turn===seq)check.disabled=false;}
    }
    void load();
  }
  function manage(p=project(),select){
    const d=dialog("引擎管理","engine-manager");
    const close=button(d,"x","",()=>d.close(),"engine-close");
    close.setAttribute("aria-label","关闭引擎管理");
    panel(node(d,"div"),p,select);
  }
  const settings=document.querySelector("dialog.preferences"), nav=settings.querySelector("nav");
  const page=node(settings,"div");page.hidden=true;page.id="engine-settings";
  const tab=button(nav,"cpu","引擎管理",()=>{
    for(const item of nav.querySelectorAll("[aria-controls]")){
      item.setAttribute("aria-pressed",String(item===tab));
      document.getElementById(item.getAttribute("aria-controls")).hidden=item!==tab;
    }
    panel(page,project());
  });
  tab.setAttribute("aria-controls",page.id);tab.setAttribute("aria-pressed","false");
  nav.querySelector("[aria-controls=general-settings]").after(tab);
  document.querySelector("#settings").addEventListener("click",()=>{if(!page.hidden)panel(page,project());});
  return {bind,manage,offer};
}
