import {createElement as svg,ArrowLeft, ArrowRight, RotateCw, X, ExternalLink, Globe,
  LockKeyhole, Network, Monitor, FileCode, FolderOpen, CircleAlert, ChevronRight,
  Play, Square, ArrowUpRight, CircleCheck, Cable, ShieldCheck, Copy, Check,
  Smartphone,Tablet,Laptop,MonitorSmartphone,RotateCwSquare,MessageSquareDashed} from "lucide";
import {annotatePreview} from "./preview-annotation.js";

const $=s=>document.querySelector(s);
function node(parent,tag,cls,text) {
  const el=document.createElement(tag);
  if (cls) el.className=cls;
  if (text) el.textContent=text;
  parent?.append(el);
  return el;
}
const icon=glyph=>svg(glyph,{"aria-hidden":"true"});
function button(parent,className,glyph,label,run,text) {
  const el=node(parent,"button",className);
  el.type="button";
  el.title=label;
  el.setAttribute("aria-label",label);
  if (glyph) el.append(icon(glyph));
  if (text) el.append(text);
  el.onclick=run;
  return el;
}
function projectData(p) {
  return {root:p.root,target:p.target,port:p.port,binding:p.binding?{nodeId:p.binding.nodeId}:null};
}
function projectKey(p) {
  return JSON.stringify([p.target||null,p.target&&p.port?String(p.port):null,p.root,p.binding?.nodeId||null]);
}
function field(form,label,placeholder,name,value="") {
  const box=node(form,"label","preview-field");
  node(box,"span",null,label);
  const input=node(box,"input");
  input.name=name;
  input.autocomplete="off";
  input.spellcheck=false;
  input.placeholder=placeholder;
  input.value=value;
  if (name!=="path") {
    input.inputMode="numeric";
    input.maxLength=5;
    input.pattern="[1-9][0-9]{0,4}";
  }
  return input;
}
function readable(error) {
  const raw=String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,"");
  return /^[\u3400-\u9fff]/.test(raw)?raw:"预览暂时不可用，请重试";
}
function overlap(r,b) {
  return b.width>0 && b.height>0 && b.left<r.right && b.right>r.left && b.top<r.bottom && b.bottom>r.top;
}

export function createPreviewUI({project,active,task,notice,redraw,bridge,plugin,draftTargets,appendDraft}) {
  const tabs=new Map();
  const request=(op,info={})=>bridge.request({op,...info});
  let services=[],manager,previous="",scheduled=false,started=false,annotation;
  function fail(error) {notice(new Error(readable(error)));}
  // A native view is above the DOM. Send only geometry changes and remove
  // the view before painting a modal, popover or floating workbench menu.
  function layout() {
    scheduled=false;
    const tab=active()?.preview;
    annotation?.check();
    let rect;
    if (tab?.state.url && !tab.state.error && !tab.task.node.hidden && !document.hidden &&
        !$("dialog[open],:popover-open,#project-menu[open],#newMenu[open]")) {
      const r=tab.stage.getBoundingClientRect();
      let right=r.right,bottom=r.bottom;
      const files=$("body:not(.rightOff)>article");
      const toast=$("#toast:not([hidden])");
      if (files && overlap(r,files.getBoundingClientRect())) right=files.getBoundingClientRect().left;
      if (toast && overlap(r,toast.getBoundingClientRect())) bottom=toast.getBoundingClientRect().top-4;
      if (r.width && r.height && right>r.left && bottom>r.top) {
        rect={x:r.left,y:r.top,width:right-r.left,height:bottom-r.top};
        if (tab.device) {
          const size=tab.devices[tab.device];
          const [w,h]=tab.rotated?[size.height,size.width]:[size.width,size.height];
          const scale=Math.min(1,(rect.width-34)/w,(rect.height-34)/h);
          if (scale<=0) rect=null;
          else {
            rect={x:r.left+(rect.width-w*scale)/2,y:r.top+(rect.height-h*scale)/2,
              width:w*scale,height:h*scale,device:tab.device,rotated:tab.rotated};
            Object.assign(tab.frame.style,{left:rect.x-r.left+"px",top:rect.y-r.top+"px",
              width:rect.width+"px",height:rect.height+"px"});
            tab.size.textContent=w+" × "+h+" · "+Math.round(scale*100)+"%";
          }
        }
      }
    }
    const data={id:tab?.id||null,rect};
    const value=JSON.stringify(data);
    if (value===previous) return;
    previous=value;
    void request("layout",data).catch(()=>{previous="";});
  }
  function sync() {
    if (scheduled || !started) return;
    scheduled=true;
    queueMicrotask(layout);
  }
  const resize=new ResizeObserver(sync);
  const mutations=new MutationObserver(sync);
  function start() {
    if (started) return;
    started=true;
    // Keep observers narrow. Reply token updates in hidden chats do not
    // cause measurements, and no layout observer lives beyond the last tab.
    mutations.observe(document.body,{attributes:true,attributeFilter:["class"],childList:true});
    mutations.observe($("#panes"),{attributes:true,attributeFilter:["hidden"],subtree:true});
    for (const el of [$("#project-menu"),$("#newMenu"),$("#toast")]) if(el)
      mutations.observe(el,{attributes:true,attributeFilter:["open","hidden"]});
    window.addEventListener("resize",sync);
    document.addEventListener("visibilitychange",sync);
    document.addEventListener("toggle",sync,true);
    document.addEventListener("beforetoggle",beforeToggle,true);
    document.addEventListener("keydown",shortcuts,true);
  }
  function beforeToggle(e) {
    const tab=active()?.preview;
    if (!tab || e.newState!=="open" || !e.target.matches("dialog,[popover],#project-menu,#newMenu")) return;
    previous="";
    void request("layout",{id:tab.id}).catch(()=>{});
  }
  function stop() {
    previous="";
    started=false;
    mutations.disconnect();
    resize.disconnect();
    window.removeEventListener("resize",sync);
    document.removeEventListener("visibilitychange",sync);
    document.removeEventListener("toggle",sync,true);
    document.removeEventListener("beforetoggle",beforeToggle,true);
    document.removeEventListener("keydown",shortcuts,true);
  }
  function shortcuts(e) {
    const tab=active()?.preview;
    if (!tab || e.isComposing || $("dialog[open],:popover-open")) return;
    const key=e.key.toLowerCase();
    const action=(e.ctrlKey||e.metaKey)?{l:"address",r:"reload"}[key]:
      e.altKey?{arrowleft:"back",arrowright:"forward"}[key]:
      key==="f5"?"reload":key==="escape"&&tab.state.loading?"stop":null;
    if (action) {e.preventDefault();e.stopPropagation();tab.run(action);}
  }
  function showSaved(items) {
    services=items;
    $("#forward").classList.toggle("preview-active",services.length>0);
    manager?.draw();
    for (const tab of tabs.values()) tab.updateServices();
  }
  bridge.onState(data=>{
    if (data.type==="services") return showSaved(data.items);
    const tab=tabs.get(data.id);
    if (!tab) return;
    if (data.type==="action" && active()===tab.task) tab.run(data.action);
    if (data.type==="tab") tab.update(data);
  });
  async function open(target) {
    const id=crypto.randomUUID();
    const p=project();
    const devices=await request("create",{id,project:projectData(p)});
    if (project()!==p) {await request("close",{id});return;}
    const t=task("浏览器","globe");
    t.bar.hidden=true;
    const box=t.surface;
    box.classList.add("preview-browser");
    const tools=node(box,"div","preview-tools");
    tools.setAttribute("role","toolbar");
    tools.setAttribute("aria-label","浏览器导航");
    const back=button(tools,"",ArrowLeft,"后退",()=>run("back"));
    const forward=button(tools,"",ArrowRight,"前进",()=>run("forward"));
    const refresh=button(tools,"preview-refresh",RotateCw,"刷新",()=>run(tab.state.loading?"stop":"reload"));
    const form=node(tools,"form","preview-location");
    const scheme=node(form,"div","preview-scheme");
    const input=node(form,"input");
    input.type="text";
    input.placeholder="输入网址或 localhost:端口";
    input.setAttribute("aria-label","浏览器地址");
    input.autocomplete="off";
    input.spellcheck=false;
    const go=button(form,"preview-go",ArrowRight,"前往",null);
    go.type="submit";
    const outside=button(tools,"preview-external",ExternalLink,"在系统浏览器中打开",()=>run("external"));
    const viewports=button(tools,"preview-device-toggle",MonitorSmartphone,"预览设备尺寸",()=>deviceBar.hidden?selectDevice("phone"):selectDevice(""));
    viewports.setAttribute("aria-expanded","false");
    const annotate=button(tools,"preview-annotate",MessageSquareDashed,"截图批注到聊天",()=>void capture());
    annotate.setAttribute("aria-haspopup","dialog");
    const canAnnotate=!p.target && !!draftTargets && !!appendDraft && !!window.uwa.attachments;
    if (!canAnnotate) annotate.title="仅支持本地工作区的聊天草稿";
    const ports=button(tools,"preview-open-manager",Network,"Live View 和端口转发",()=>manage());
    ports.setAttribute("aria-haspopup","dialog");
    const deviceBar=node(box,"div","preview-devices");
    deviceBar.hidden=true;
    deviceBar.setAttribute("role","group");
    deviceBar.setAttribute("aria-label","响应式预览");
    for (const [key,glyph,title] of [["phone",Smartphone,"手机"],["tablet",Tablet,"平板"],["laptop",Laptop,"电脑"]]) {
      const control=button(deviceBar,"preview-device",glyph,title,()=>selectDevice(key),title);
      control.dataset.device=key;
      control.title=title+" · "+devices[key].width+" × "+devices[key].height;
    }
    const size=node(deviceBar,"small","preview-dimensions");
    size.setAttribute("aria-live","polite");
    button(deviceBar,"preview-rotate",RotateCwSquare,"旋转预览方向",()=>selectDevice(tab.device,!tab.rotated));
    button(deviceBar,"preview-reset",X,"恢复自适应尺寸",()=>selectDevice(""));
    const stage=node(box,"div","preview-stage");
    const frame=node(stage,"div","preview-frame");
    frame.hidden=true;
    const page=node(stage,"div","preview-placeholder");
    const symbol=node(page,"div","preview-mark");
    const heading=node(page,"h2");
    const message=node(page,"p");
    const actions=node(page,"div","preview-actions");
    const retry=button(actions,"preview-retry",RotateCw,"重新加载",()=>run("reload"),"重新加载");
    const startService=button(actions,"preview-setup",p.target?Cable:FileCode,p.target?"转发 SSH 端口":"启动 Live View",
      ()=>manage(),p.target?"转发 SSH 端口":"启动 Live View");
    startService.append(icon(ChevronRight));
    const info=node(box,"div","preview-info");
    const status=node(info,"div","preview-status");
    const meta=node(info,"small","preview-security");
    meta.append(icon(ShieldCheck),"隔离会话");
    meta.title="页面无法访问工作台。关闭标签后清除该网页会话。";
    const tab={id,task:t,stage,run,update,updateServices,state:{url:""},devices,frame,size};
    t.preview=tab;
    tabs.set(id,tab);
    function note(text,error=false) {
      status.textContent=text;
      status.classList.toggle("invalid",error);
      status.title=text;
    }
    function selectDevice(device,rotated=false) {
      tab.device=device;
      tab.rotated=rotated;
      viewports.classList.toggle("preview-active",!!device);
      viewports.setAttribute("aria-expanded",String(!!device));
      deviceBar.hidden=!device;
      for (const control of deviceBar.querySelectorAll(".preview-device"))
        control.setAttribute("aria-pressed",String(control.dataset.device===device));
      frame.hidden=!device || !page.hidden;
      stage.classList.toggle("preview-scaled",!frame.hidden);
      sync();
    }
    let capturing=false;
    async function capture() {
      if (!canAnnotate || capturing || annotation?.active() || active()!==t || project()!==p ||
          !tab.state.url || tab.state.error || tab.state.loading || $("dialog[open],:popover-open")) return;
      capturing=true;
      annotate.disabled=true;
      try {
        const context=projectData(p);
        const same=()=>tabs.has(id) && active()===t && project()===p && tab.state.url && !tab.state.error;
        const targets=()=>same()?draftTargets(p):[];
        const list=targets();
        const shot=list.length?await request("capture",{id,project:context}):null;
        const cancel=()=>{if(shot)void request("cancel-capture",{id,token:shot.token}).catch(()=>{});};
        if (!same() || $("dialog[open],:popover-open")) {cancel();return;}
        const current=annotatePreview({
          shot,list,same,targets,
          save:bytes=>request("save-capture",{id,project:context,token:shot.token,bytes}),
          discard:item=>window.uwa.attachments.request({op:"discard",scope:{root:p.root},id:item.id}),
          append:(target,payload)=>appendDraft(p,target,payload),
          close(){cancel();if (annotation===current) annotation=null;sync();},
        });
        annotation=current;
      } catch (error) {note(readable(error),true);}
      finally {
        capturing=false;
        annotate.disabled=!canAnnotate || !tab.state.url || !!tab.state.error || !!tab.state.loading;
      }
    }
    let editing=false;
    function update(data) {
      const prev=tab.state;
      tab.state=data;
      if (!editing) {
        input.value=data.url||"";
        editing=false;
      }
      const url=data.url && new URL(data.url);
      const title=data.title && data.title!==data.url?data.title:url?.host||"浏览器";
      if (t.label!==title) {
        t.label=title;
        if (project()===p) redraw();
      }
      const loading=!!data.loading;
      box.classList.toggle("loading",loading);
      box.classList.toggle("preview-failed",!!data.error);
      back.disabled=!data.back;
      forward.disabled=!data.forward;
      refresh.disabled=!data.url;
      if (loading!==!!prev.loading) {
        refresh.replaceChildren(icon(loading?X:RotateCw));
        refresh.title=loading?"停止加载":"刷新";
        refresh.setAttribute("aria-label",refresh.title);
      }
      outside.disabled=!data.url || data.error==="预览服务已停止";
      annotate.disabled=!canAnnotate || !data.url || !!data.error || loading || capturing;
      viewports.disabled=!data.url || !!data.error && !tab.device;
      const secure=url?.protocol==="https:";
      scheme.replaceChildren(icon(secure?LockKeyhole:Globe));
      scheme.title=secure?"HTTPS 连接":url?"HTTP 连接":"输入网址";
      page.hidden=!!data.url && !data.error;
      frame.hidden=!tab.device || !page.hidden;
      stage.classList.toggle("preview-scaled",!frame.hidden);
      if (!page.hidden) {
        symbol.replaceChildren(icon(data.error?CircleAlert:Globe));
        const stopped=data.error==="预览服务已停止";
        heading.textContent=stopped?"预览已停止":data.error?"网页无法打开":"内置浏览器";
        message.textContent=stopped?"重新启动服务，或在上方输入其他网址。":data.error || "在上方输入网址，或在这里预览项目。";
        retry.hidden=!data.error || stopped;
        if (stopped) refresh.disabled=true;
      }
      updateServices();
      sync();
    }
    function updateServices() {
      const data=tab.state;
      const item=services.find(x=>x.id===data.service);
      if (data.error) note(data.error,true);
      else if (data.loading) note("正在载入…");
      else if (item) note(item.mode==="live"?"Live View · 保存后自动刷新":item.error||("SSH · "+item.target+":"+item.remote),!!item.error);
      else note(data.url?new URL(data.url).origin:"HTTP / HTTPS");
      ports.classList.toggle("preview-active",services.some(item=>item.project===projectKey(p)));
    }
    async function run(action,value) {
      if (!tabs.has(id)) return;
      if (action==="address") {input.focus();input.select();return;}
      if (action==="close") {await t.close();return;}
      if (action==="reload" && (!tab.state.url || refresh.disabled)) return;
      try {
        if (["back","forward","reload"].includes(action)) editing=false;
        if (action==="go") {
          editing=false;
          input.blur();
          await request("go",{id,...(typeof value==="string"?{url:value}:{service:value?.id})});
        } else await request(action,{id});
      } catch(error) {
        note(readable(error),true);
        if (action==="go") {input.focus();input.select();}
      }
    }
    form.onsubmit=e=>{e.preventDefault();void run("go",input.value);};
    input.onfocus=()=>input.select();
    input.oninput=()=>{editing=true;};
    input.onkeydown=e=>{
      if(e.key==="Escape") {
        editing=false;
        input.value=tab.state.url||"";
        input.blur();
        updateServices();
      }
    };
    t.dispose=()=>{
      tabs.delete(id);
      annotation?.check();
      resize.unobserve(stage);
      if (!tabs.size) stop();
      void request("close",{id}).catch(()=>{});
    };
    t.focus=()=>{sync();if (!tab.state.url) run("address");};
    start();
    resize.observe(stage);
    update({url:""});
    if (target) await run("go",target);else t.focus();
  }

  async function manage() {
    if (manager?.dialog.open || !project()) return;
    const p=project();
    const dialog=node(document.body,"dialog","preview-manager");
    dialog.setAttribute("aria-label","Live View 和端口转发");
    const head=node(dialog,"div","preview-manager-head");
    head.append(icon(Network));
    node(head,"h2",null,"Live View 和端口转发");
    button(head,"",X,"关闭预览设置",()=>dialog.close());
    const body=node(dialog,"div","preview-manager-main");
    const status=node(dialog,"div","preview-validation");
    status.setAttribute("role","status");
    const list=node(dialog,"div","preview-services");
    let busy=false;
    const rows=new Map();
    const listTitle=node(list,"h3");
    function error(value) {
      status.textContent=value?readable(value):"";
      status.hidden=!value;
    }
    async function visit(item) {
      if (project()!==p) return;
      dialog.close();
      try {await open(item);} catch (e) {fail(e);}
    }
    function serviceRow(item) {
      const row=node(list,"div","preview-service");
      row.dataset.service=item.id;
      row.append(icon(item.mode==="live"?FileCode:Cable));
      const text=node(row,"div","preview-route");
      const label=node(text,"strong",null,item.mode==="live"?item.path:item.target+":"+item.remote);
      label.title=label.textContent;
      node(text,"small",null,"127.0.0.1:"+item.local);
      const indicator=node(row,"small","preview-indicator");
      indicator.setAttribute("role","status");
      const copy=button(row,"",Copy,"复制访问地址",async()=>{
        try {
          await request("copy",{id:item.id});
          copy.replaceChildren(icon(Check));
          copy.title="已复制";
          setTimeout(()=>{copy.replaceChildren(icon(Copy));copy.title="复制访问地址";},1400);
        } catch (err) {error(err);}
      });
      if(item.project===projectKey(p))
        button(row,"",ArrowUpRight,"打开预览",()=>visit(item));
      else {
        const alternate=node(text,"small",null,"其他工作区");
        alternate.title=JSON.parse(item.project)[2];
      }
      const close=button(row,"",Square,"停止服务",async()=>{
        close.disabled=true;
        try {await request("end",{id:item.id});} catch (err) {error(err);close.disabled=false;}
      });
      rows.set(item.id,{row,indicator});
    }
    function draw() {
      if (manager?.dialog!==dialog) return;
      list.hidden=!services.length;
      for (const [id,value] of rows) {
        if (services.some(item=>item.id===id)) continue;
        value.row.remove();
        rows.delete(id);
      }
      if (!services.length) return;
      const others=services.some(item=>item.project!==projectKey(p));
      listTitle.textContent=(others?"所有工作区":"当前项目")+" · "+services.length+" 个服务";
      for (const item of services) {
        if (!rows.has(item.id)) serviceRow(item);
        const {row,indicator}=rows.get(item.id);
        row.dataset.state=item.state;
        indicator.textContent=item.error|| (item.mode==="live"?"自动刷新":item.connections?item.connections+" 个连接":item.connecting?"正在连接":"正在监听");
      }
    }
    function formContent() {
      error(null);
      body.replaceChildren();
      const lead=node(body,"div","preview-lead");
      lead.append(icon(p.target?Monitor:FolderOpen));
      const location=node(lead,"div");
      node(location,"strong",null,p.target?"SSH · "+p.target:"本地工作区");
      node(location,"small",null,p.root).title=p.root;
      if (!plugin.enabled) {
        node(body,"p",null,"启用后可预览本地网页，或将已连接的 SSH 项目端口转发到本机。服务只在本机监听。");
        button(body,"primary preview-enable",CircleCheck,"启用插件",()=>{
          plugin.setEnabled(true);
          formContent();
        },"启用插件");
        return;
      }
      const form=node(body,"form","preview-start");
      const activeFile=active()?.path;
      const initial=activeFile && /\.html?$/i.test(activeFile)?activeFile:"";
      const input=p.target?
        field(form,"远端端口","例如 3000","remote",""):
        field(form,"页面或目录","index.html","path",initial);
      input.required=!!p.target;
      if (!p.target) {
        const control=node(input.parentElement,"div","preview-path");
        control.append(input);
        const pick=button(control,"",FolderOpen,"选择项目网页",async e=>{
          e.preventDefault();
          pick.disabled=true;
          try {
            const selected=await request("pick",{project:projectData(p)});
            if (selected && project()===p && dialog.open) {
              input.value=selected;
              error(null);
              input.focus();
            }
          } catch (err) {error(err);}
          finally {pick.disabled=false;}
        });
      }
      const local=field(form,"本机端口","自动分配","local");
      const hint=node(body,"p");
      hint.textContent=p.target?
        "仅转发到该主机的 127.0.0.1。首次访问时建立 SSH 连接，关闭转发即可断开。":
        "选择页面或填写项目内路径。留空预览根目录的 index.html，保存后自动刷新。";
      const submit=button(form,"primary",Play,p.target?"启动转发":"启动预览",null,p.target?"启动转发":"启动预览");
      submit.type="submit";
      form.onsubmit=async e=>{
        e.preventDefault();
        if (busy || !plugin.enabled || project()!==p) return;
        submit.disabled=busy=true;
        error(null);
        try {
          const item=await request("start",{project:projectData(p),mode:p.target?"ssh":"live",
            [p.target?"remote":"path"]:input.value.trim(),local:local.value.trim()});
          if (!dialog.open || project()!==p || !plugin.enabled) {
            await request("end",{id:item.id});
            return;
          }
          if (!p.target) await visit(item);
          else {local.value="";input.value="";input.focus();}
        } catch (err) {error(err);}
        finally {submit.disabled=busy=false;}
      };
      if (dialog.open) input.focus();
    }
    manager={dialog,draw};
    dialog.onclose=()=>{if(manager?.dialog===dialog)manager=null;dialog.remove();sync();};
    dialog.onpointerdown=e=>{
      if(e.target!==dialog) return;
      const r=dialog.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dialog.close();
    };
    formContent();
    draw();
    dialog.showModal();
    dialog.querySelector("input,.preview-enable")?.focus();
    sync();
    try {showSaved(await request("services"));} catch (err) {error(err);}
  }
  function disable() {
    manager?.dialog.close();
    void request("disable").catch(fail);
  }
  return {open,manage,sync,disable};
}
