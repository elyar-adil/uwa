import { createElement as svg, Smartphone, QrCode, Link2, Check, Unplug, RefreshCw,
  Copy, Download, ShieldCheck, Trash2, CircleAlert } from "lucide";
import { createProjection } from "./mobile-projection.js";
import { confirmOwner } from "./confirm-owner.js";
import "./mobile.css";

function add(parent,tag,cls="",value="") {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  node.textContent=value;
  parent.append(node);
  return node;
}
function glyph(source) {
  return svg(source,{"aria-hidden":"true",width:"16",height:"16",class:"lucide"});
}
function button(parent,icon,label,fn,cls="") {
  const node=add(parent,"button",cls);
  node.type="button";
  if (icon) node.append(glyph(icon));
  node.append(label);
  node.onclick=fn;
  return node;
}
const readable = error => String(error?.message||error)
  .replace(/^Error invoking remote method '[^']+': Error: /,"")
  .replace(/^Error: /,"").slice(0,220);
const same = (a,b) => a?.key && a.key===b?.key;
const deviceDate = t => new Date(t).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});

// Register after the base settings dialog exists. Desktop-only, no timers,
// network requests or IPC subscriptions while the feature is switched off.
export function installMobile(options) {
  if (typeof window.uwa.mobile!=="function") return;
  const dialog=document.querySelector("dialog.preferences");
  const nav=dialog?.querySelector("nav");
  if (!nav || dialog.querySelector("#mobile-settings")) return;
  const rpc=(method,data={})=>window.uwa.mobile(method,data);
  const statusHost=document.querySelector("#runCount");
  const indicator=button(statusHost?.parentElement || document.body,Smartphone,"手机连接中",()=>{
    if(!dialog.open)document.querySelector("#settings").click();
    tab.click();
  },"phone-indicator");
  statusHost?.after(indicator);
  indicator.hidden=true;
  const project=createProjection(options);
  const page=add(dialog,"div");
  page.hidden=true;
  page.id="mobile-settings";
  const tab=button(nav,Smartphone,"手机连接",()=>{
    for (const item of nav.querySelectorAll("button[aria-controls]")) {
      const selected=item===tab;
      item.setAttribute("aria-pressed",String(selected));
      const panel=document.getElementById(item.getAttribute("aria-controls"));
      if (panel) panel.hidden=!selected;
    }
    page.scrollTop=0;
  });
  tab.setAttribute("aria-controls",page.id);
  tab.setAttribute("aria-pressed","false");
  nav.querySelector("[aria-controls=update-settings]")?.before(tab);

  let status=null, ticket=null, loading=false, rendering=false, requestVersion=0;
  let activeInstance, settingsTimer, qrVersion=0, signature, lastMessage="";
  const visible=()=>dialog.open && !page.hidden;
  const top=add(page,"section");
  const title=add(top,"div","phone-row");
  add(title,"h3","","手机连接");
  const badge=add(title,"small","phone-state","已关闭");
  const heading=add(top,"p","phone-desc");
  const address=add(top,"div","phone-address");
  address.hidden=true;
  const error=add(top,"div","phone-error");
  error.setAttribute("role","alert");
  const setup=add(top,"div","phone-setup");
  const mode=add(setup,"div","phone-mode");
  let quick=true;
  const dynamic=button(mode,RefreshCw,"临时穿透",()=>choose(true));
  const permanent=button(mode,Link2,"固定地址",()=>choose(false));
  const fixed=add(setup,"div","phone-fixed");
  const hostLabel=add(fixed,"label","","HTTPS 地址");
  const host=add(hostLabel,"input");host.type="url";host.placeholder="https://uwa.example.com";
  host.autocomplete="off";host.spellcheck=false;
  const portLabel=add(fixed,"label","","回环端口");
  const port=add(portLabel,"input");port.type="number";port.min="1024";port.max="65535";port.value="8651";
  const copy=add(setup,"p","phone-desc");
  const permission=add(setup,"label","phone-perm");
  const write=add(permission,"input");write.type="checkbox";write.checked=false;
  const perm=add(permission,"div");
  add(perm,"div","","允许发送消息、附件和停止执行");
  add(perm,"small","","可触发本地 Bot 操作项目及产生费用。群聊仅供查看。");
  const actions=add(top,"div","phone-actions");
  const install=button(actions,Download,"安装连接组件",()=>submit("install"));
  const start=button(actions,Smartphone,"开启连接",async()=>{
    const workspace=options.workspace();
    if (!workspace) return warning("请先打开本地工作区");
    const values={quick,workspace,write:write.checked};
    if(quick) {
      if(!await confirmOwner("开启临时公网穿透？\n将通过 Cloudflare 为「"+workspace.name+"」建立临时 HTTPS 地址。配对后手机可"+
        (values.write?"查看会话、发送消息和停止执行":"查看会话和附件")+"。\n如果公司或所在网络不允许穿透，请取消。退出 Uwa 后自动关闭。"))return;
      if(!visible() || !same(options.workspace(),workspace) || !quick || values.write!==write.checked)return;
      values.allowTunnel=true;
    }
    if (!quick) Object.assign(values,{origin:host.value.trim(),port:Number(port.value)});
    return submit("start",values);
  },"primary");
  const stop=button(actions,Unplug,"关闭连接",()=>submit("stop"),"danger");
  const refresh=button(actions,QrCode,"生成配对码",()=>refreshPair());
  const running=add(page,"section","phone-pair");
  const pane=add(running,"div","phone-pair-body");
  const canvas=add(pane,"canvas");canvas.width=canvas.height=420;
  canvas.setAttribute("aria-label","扫描二维码连接 Uwa");canvas.setAttribute("role","img");
  const detail=add(pane,"div","phone-instructions");
  const qrTitle=add(detail,"h3","","用手机相机扫码");
  const countdown=add(detail,"div","phone-countdown");
  const code=add(detail,"div","phone-code");
  const links=add(detail,"div","phone-actions");
  const copyLink=button(links,Copy,"复制链接",async()=>{
    if (!ticket || ticket.expires<=Date.now()) return;
    try {
      await navigator.clipboard.writeText(ticket.url);
      copyLink.replaceChildren(glyph(Check),"已复制");
      setTimeout(()=>copyLink.replaceChildren(glyph(Copy),"复制链接"),2200);
    } catch {
      linkField.hidden=false;
      linkField.value=ticket.url;
      linkField.select();
    }
  });
  const linkField=add(detail,"input","phone-url");
  linkField.type="text";linkField.readOnly=true;linkField.hidden=true;
  linkField.setAttribute("aria-label","一次性配对链接");
  const renew=button(links,RefreshCw,"刷新",()=>refreshPair());
  add(detail,"p","phone-desc","仅供本人使用。已添加到主屏幕时，也可在手机上输入配对码。");
  const access=add(page,"section","phone-devices");
  const deviceTitle=add(access,"h3","","已配对设备");
  const list=add(access,"div","phone-device-list");
  const footer=add(page,"section","phone-foot");
  footer.append(glyph(ShieldCheck));
  add(footer,"p","phone-desc","手机连接默认关闭。仅共享当前授权工作区的会话、附件、活动和定时任务。切换项目会暂停访问，退出 Uwa 后须手动重开。");
  function warning(message="") { lastMessage=message; error.textContent=message; }
  function choose(value) {
    quick=value;
    fixed.hidden=value;
    dynamic.setAttribute("aria-pressed",String(value));
    permanent.setAttribute("aria-pressed",String(!value));
    warning();
    draw();
  }
  function clearPair() {
    ticket=null;
    qrVersion++;
    canvas.getContext("2d").clearRect(0,0,canvas.width,canvas.height);
    code.textContent="";linkField.value="";linkField.hidden=true;running.hidden=true;
  }
  function cancelPair() {
    if (!ticket && !rendering) return;
    const instance=status?.instance;
    clearPair();
    if (instance) void rpc("cancelPair",{instance}).catch(()=>{});
  }
  function tick() {
    const ttl=ticket ? Math.max(0,Math.ceil((ticket.expires-Date.now())/1000)) : 0;
    if (ticket && !ttl) clearPair();
    running.hidden=!ticket;
    refresh.hidden=!status?.ready || !!ticket;
    if (ticket) countdown.textContent="单次有效 · "+Math.floor(ttl/60)+":"+String(ttl%60).padStart(2,"0");
  }
  async function refreshPair() {
    if (!status?.ready || !visible() || loading || rendering) return;
    const instance=status.instance, seq=++qrVersion;
    requestVersion++;
    rendering=true;
    renew.disabled=refresh.disabled=true;
    try {
      const [result,lib]=await Promise.all([rpc("pair",{instance}),import("qrcode")]);
      if (seq!==qrVersion || !visible() || instance!==status?.instance) return;
      const qr=lib.default||lib;
      // qrcode sets inline CSS dimensions to the bitmap size. Draw offscreen
      // so the visible canvas keeps its responsive size and cannot flash a
      // stale QR if the settings dialog closes while the import is in flight.
      const bitmap=await qr.toCanvas(result.url,{width:420,margin:4,errorCorrectionLevel:"M"});
      if (seq!==qrVersion || !visible() || instance!==status?.instance) return;
      canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
      ticket=result;
      status.expires=result.expires;
      code.textContent=result.code.slice(0,5)+" "+result.code.slice(5);
      qrTitle.textContent="用手机相机扫码";
      linkField.value="";linkField.hidden=true;
      warning();tick();
    } catch (err) {
      if (seq===qrVersion) {cancelPair();warning("无法生成配对码，请重试。"+readable(err));}
    } finally {rendering=false; renew.disabled=refresh.disabled=false;}
  }
  function draw() {
    if (!status) return;
    const {active,ready,component,devices,policy}=status;
    const disabled=policy==="off", fixedOnly=policy==="fixed-only";
    if(fixedOnly && quick){quick=false;fixed.hidden=false;permanent.setAttribute("aria-pressed","true");}
    mode.hidden=fixedOnly;
    indicator.hidden=!active;
    if(active) {
      const label=ready?(status.quick?"穿透已开启":"连接已开启")+(status.write?" · 可互动":" · 只读"):"正在开启手机连接";
      if(indicator.textContent!==label)indicator.replaceChildren(glyph(Smartphone),label);
      indicator.title="管理手机连接 · "+(status.workspace||"工作区");
    }
    const current=options.workspace();
    setup.hidden=!!active || disabled;
    actions.hidden=disabled;
    const state=ready ? same(current,status) ? "已开启" : "已暂停" :
      active ? "正在连接" : status.installing ? "下载中" : "已关闭";
    badge.textContent=state;
    badge.dataset.active=String(!!ready);
    address.hidden=!ready;
    address.textContent=ready ? status.origin : "";
    tab.dataset.connected=String(!!ready);
    if(disabled) {
      badge.textContent="已禁用";
      heading.textContent="当前环境的策略已禁用手机连接。";
    } else if (ready && same(current,status)) {
      heading.textContent=status.workspace+" · "+(status.write?"允许互动":"仅查看")+" · "+
        (status.quick?"临时地址，关闭连接后须重新扫码":"固定地址，已配对设备可再次连接");
      heading.title=status.origin;
    } else if (ready) heading.textContent="切回「"+status.workspace+"」才能继续访问，其他工作区不会共享。";
    else if (active) heading.textContent="正在建立加密通道，通常需要几秒钟。";
    else heading.textContent=current ? "默认关闭。开启后，用手机浏览器扫码查看「"+current.name+"」。" :
      "请先打开本地工作区。SSH 项目暂不支持手机连接。";
    if (quick) {
      copy.textContent=component.available ?
        "通过 Cloudflare 临时 HTTPS 地址连接。流量经 Cloudflare 中转，关闭后地址失效。" :
        component.canInstall ?
          "首次使用需从 GitHub 下载官方 cloudflared "+component.version+"（约 "+
            Math.ceil(component.bytes/1048576)+" MB）。流量经 Cloudflare 中转，关闭后地址失效。" :
          "此版本未包含连接组件，请使用带组件的安装包或配置固定地址。";
    } else copy.textContent=(fixedOnly?"当前环境禁止临时穿透。":"")+"将专用 HTTPS 域名反向代理到 http://127.0.0.1:"+(port.value||"端口")+
      "，保留 Host 和 X-Forwarded-Proto: https。适合添加到主屏幕。";
    if (loading && !active && !status.installing) badge.textContent="处理中";
    if (!lastMessage) error.textContent=status.notice || "";
    start.disabled=loading || !current || (quick && !component.available);
    start.hidden=active || status.installing || (quick && !component.available);
    stop.hidden=!active && !status.installing;
    stop.disabled=false;
    install.hidden=active || status.installing || !quick || component.available || !component.canInstall;
    install.disabled=loading;
    for (const node of [host,port,write,permanent,dynamic]) node.disabled=loading || !!status.installing;
    if (ticket && (!ready || status.expires!==ticket.expires)) clearPair();
    refresh.disabled=rendering || !same(current,status);
    if (ticket && !same(current,status)) cancelPair();
    tick();
    const next=JSON.stringify(devices.map(d=>[d.id,d.active,Math.floor(d.last/60000),d.write]));
    access.hidden=!devices.length && !!ready;
    if (next===signature) return;
    signature=next;
    list.replaceChildren();
    deviceTitle.textContent="已配对设备"+(devices.length ? " · "+devices.length : "");
    if (!devices.length) add(list,"p","phone-desc","配对后可在此移除设备。");
    for (const item of devices) {
      const row=add(list,"div","phone-device");
      row.append(glyph(Smartphone));
      const text=add(row,"div");
      add(text,"div","",item.name+" · "+item.workspace);
      add(text,"small","",(item.active?"上次访问 ":"已暂停 · ")+deviceDate(item.last)+" · "+
        (item.write ? "可互动":"仅查看"));
      row.title=item.origin;
      const discard=button(row,Trash2,"移除",async()=>{
        if (!await confirmOwner("移除「"+item.name+"」的访问权限？再次连接时需要重新扫码。")) return;
        await submit("revoke",{id:item.id});
      },"danger");
      discard.setAttribute("aria-label","移除 "+item.name+" · "+item.workspace);
    }
  }
  async function poll(instance) {
    if (activeInstance===instance) return;
    activeInstance=instance;
    while (activeInstance===instance) {
      let job;
      try {
        job=await rpc("poll",{instance});
        if (!job || activeInstance!==instance) break;
        if (job.idle) continue;
        let answer;
        try {
          answer={ok:true,value:await project(job,()=>rpc("claim",{instance,id:job.id}))};
        } catch (error) {
          const message=readable(error);
          answer={ok:false,message:/^[\u3400-\u9fff]/.test(message) && !/[\\/]/.test(message) ?
            message : "请在电脑上核对会话后重试"};
        }
        await rpc("answer",{instance,id:job.id,...answer});
      } catch {
        if (instance!==activeInstance) return;
        try {
          const result=await rpc("status");
          if (!result.ready || result.instance!==instance) break;
        } catch { break; }
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
    }
    if (activeInstance===instance) {
      activeInstance=null;
      tab.dataset.connected="false";
      indicator.hidden=true;
      write.checked=false;
      if (visible()) sync();
    }
  }
  function update(value) {
    status=value;
    if (value.ready) void poll(value.instance);
    else activeInstance=null;
    draw();
  }
  async function sync(force=false) {
    if (!visible() && !force) return;
    const seq=++requestVersion;
    try {
      const result=await rpc("status");
      if (requestVersion===seq && (visible() || force)) update(result);
    } catch (err) { if (requestVersion===seq) warning(readable(err)); }
  }
  let pending=0;
  async function submit(method,data) {
    if (loading && method!=="stop") return;
    const id=++pending;
    loading=true;requestVersion++;warning();
    if (method==="stop") { clearPair();write.checked=false; }
    if (method==="start") status={...status,active:true};
    if (method==="install") status={...status,installing:true};
    draw();
    try {
      const result=await rpc(method,data);
      if (pending!==id) return;
      update(result);
    } catch (error) {
      if (pending!==id) return;
      warning(readable(error));
      await sync(true);
    } finally {
      if (id===pending) {
        loading=false;
        draw();
      }
    }
    if (id===pending && method==="start" && status.ready && same(status,options.workspace())) await refreshPair();
  }
  function changed() {
    clearInterval(settingsTimer);
    if (visible()) {
      sync();
      settingsTimer=setInterval(()=>{tick(); if (!loading && !rendering) sync();},1000);
    } else cancelPair();
  }
  const observer=new MutationObserver(changed);
  observer.observe(dialog,{attributes:true,attributeFilter:["open"]});
  observer.observe(page,{attributes:true,attributeFilter:["hidden"]});
  window.addEventListener("pagehide",()=>{
    if(status?.active || status?.installing)void rpc("stop").catch(()=>{});
  });
  port.oninput=draw;
  choose(true);
  setup.hidden=start.hidden=stop.hidden=install.hidden=refresh.hidden=running.hidden=true;
}
