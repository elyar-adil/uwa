// The untrusted document always lives in an isolated native view. It never
// inherits the shell's preload, file origin, permissions or persistent session.
const {app,WebContentsView,shell,session,clipboard,dialog,nativeImage}=require("electron");
const path=require("node:path");
const {Readable}=require("node:stream");
const {setTimeout:pause}=require("node:timers/promises");
const {randomUUID}=require("node:crypto");
const {projects,projectKey,createServices,address,documentRoot,deviceViewport}=require("./preview.cjs");
const library=require("./attachments.cjs");
const registry=projects();
function rememberProject(q,result) {
  try {registry.remember(q,result);} catch {}
}
function validURL(raw) {
  try {
    const url=new URL(raw);
    return ["http:","https:"].includes(url.protocol) && !url.username && !url.password;
  } catch {return false;}
}
function readable(code) {
  if ([-102,-104,-109].includes(code)) return "无法连接，请检查服务是否已启动";
  if (code===-105) return "未找到该网站，请核对网址";
  if (code===-106) return "网络已断开，请检查网络连接";
  if (code<=-200 && code>=-299) return "无法验证网站证书";
  if (code===-7 || code===-118) return "连接超时，请稍后重试";
  return "暂时无法打开网页，请检查网址和连接";
}
function install({handle,window,spawnSSH}) {
  const views=new Map(), services=createServices({spawnSSH});
  let owner,disposed=false,selected;
  function emit(data) {
    if (!owner || owner.isDestroyed() || owner.webContents.isDestroyed() || disposed) return;
    owner.webContents.send("preview:state",data);
  }
  function state(tab) {
    if (!views.has(tab.id) || tab.wc.isDestroyed()) return;
    const {wc,id}=tab,history=wc.navigationHistory;
    const title=wc.getTitle().replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,"").trim().slice(0,150);
    const data={type:"tab",id,url:tab.url,title:tab.error?"":title,loading:!tab.error&&wc.isLoadingMainFrame(),
      back:history.canGoBack(),forward:history.canGoForward(),error:tab.error,service:tab.service};
    const signature=JSON.stringify(data);
    if (tab.signature!==signature) {
      tab.signature=signature;
      emit(data);
    }
  }
  function hide(tab) {
    if (tab?.visible) {
      tab.view.setVisible(false);
      tab.visible=false;
    }
  }
  function close(id) {
    const tab=views.get(id);
    if (!tab) return;
    views.delete(id);
    if (selected===id) selected=null;
    if (!owner?.isDestroyed()) {
      try {owner.contentView.removeChildView(tab.view);} catch {}
    }
    if (!tab.wc.isDestroyed()) tab.wc.close({waitForBeforeUnload:false});
    tab.storage.webRequest.onBeforeSendHeaders(null);
    tab.storage.webRequest.onBeforeRequest(null);
    void tab.storage.closeAllConnections().catch(()=>{});
    void tab.storage.clearStorageData().catch(()=>{});
  }
  function reset() {
    disposed=true;
    for (const id of [...views.keys()]) close(id);
    services.stopAll();
    registry.clear();
    selected=null;
  }
  function bind(win) {
    if (owner!==win) {
      if (owner) reset();
      owner=win;
      owner.once("closed",()=>{if(owner===win){reset();owner=null;}});
      owner.webContents.on("render-process-gone",()=>{if(owner===win)reset();});
      owner.webContents.on("did-start-navigation",event=>{
        if (owner===win && event.isMainFrame && !event.isSameDocument) reset();
      });
    }
    disposed=false;
  }
  app.on("will-quit",reset);
  services.events.on("change",items=>{
    const alive=new Set(items.map(x=>x.id));
    for (const tab of views.values()) {
      for (const [origin,id] of tab.access) if(!alive.has(id)) tab.access.delete(origin);
      if (!tab.service || alive.has(tab.service)) continue;
      tab.service=null;
      tab.error="预览服务已停止";
      hide(tab);
      tab.wc.stop();
      state(tab);
    }
    emit({type:"services",items});
  });
  services.events.on("reload",item=>{
    for (const tab of views.values()) {
      if (tab.service!==item.id || tab.wc.isDestroyed() || !services.grant(item.id,tab.url)) continue;
      if (tab.visible) tab.wc.reloadIgnoringCache();
      else tab.waiting=true;
    }
  });
  function makeTab(id,project) {
    if (typeof id!=="string" || !/^[\w-]{8,90}$/.test(id) || views.has(id)) throw Error("无效的浏览器标签");
    if (views.size>=16) throw Error("请先关闭部分浏览器标签");
    const storage=session.fromPartition("uwa-view-"+randomUUID(),{cache:false});
    storage.setPermissionCheckHandler(()=>false);
    storage.setPermissionRequestHandler((_wc,_permission,callback)=>callback(false));
    storage.setDisplayMediaRequestHandler((_request,callback)=>callback({}));
    storage.setDevicePermissionHandler(()=>false);
    storage.on("will-download",event=>event.preventDefault());
    storage.webRequest.onBeforeRequest((details,done)=>{
      const url=details.url;
      const safeResource=!["mainFrame","subFrame"].includes(details.resourceType) &&
        /^(?:data:|blob:https?:|wss?:)/i.test(url);
      done({cancel:!safeResource && !validURL(url)});
    });
    const view=new WebContentsView({webPreferences:{
      session:storage,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:false,
      nodeIntegrationInWorker:false,webSecurity:true,allowRunningInsecureContent:false,webviewTag:false,
      plugins:false,devTools:false,disableDialogs:true,spellcheck:false,navigateOnDragDrop:false,
    }});
    const wc=view.webContents;
    const tab={id,view,wc,storage,visible:false,url:"",error:"",service:null,access:new Map(),
      project:project && projectKey(project),revision:0};
    views.set(id,tab);
    view.setVisible(false);
    owner.contentView.addChildView(view);
    storage.webRequest.onBeforeSendHeaders((details,done)=>{
      const headers=details.requestHeaders;
      for (const name of Object.keys(headers)) if (name.toLowerCase()==="x-uwa-preview") delete headers[name];
      if (tab.service && validURL(details.url) && services.grant(tab.service,tab.url)) {
        const grant=services.grant(tab.service,details.url);
        if (grant) headers["X-Uwa-Preview"]=grant;
      }
      done({requestHeaders:headers});
    });
    wc.setWindowOpenHandler(()=>({action:"deny"}));
    wc.on("will-attach-webview",event=>event.preventDefault());
    wc.on("will-frame-navigate",event=>{if(!validURL(event.url))event.preventDefault();});
    wc.on("will-redirect",event=>{if(!validURL(event.url))event.preventDefault();});
    wc.on("login",(event,_details,_info,respond)=>{event.preventDefault();respond();});
    wc.on("select-bluetooth-device",(event,_list,callback)=>{event.preventDefault();callback("");});
    wc.on("before-input-event",(event,input)=>{
      if (input.type!=="keyDown" || !tab.visible) return;
      const key=input.key.toLowerCase(),mod=process.platform==="darwin"?input.meta:input.control;
      let action;
      if (mod && ["l","r","w"].includes(key)) action={l:"address",r:"reload",w:"close"}[key];
      if (input.alt && ["arrowleft","arrowright"].includes(key)) action=key==="arrowleft"?"back":"forward";
      if (key==="f5") action="reload";
      if (key==="escape" && wc.isLoadingMainFrame()) action="stop";
      if (!action) return;
      event.preventDefault();
      owner.webContents.focus();
      emit({type:"action",id,action});
    });
    const navigation=event=>{
      if (!event.isMainFrame || !validURL(event.url)) return;
      tab.revision++;
      tab.capture=null;
      tab.url=event.url;
      tab.service=tab.access.get(new URL(tab.url).origin)||null;
      tab.waiting=false;
      tab.error="";
      state(tab);
    };
    wc.on("did-start-navigation",navigation);
    wc.on("did-redirect-navigation",navigation);
    const update=()=>{
      if (!views.has(id)) return;
      const current=wc.getURL();
      if (!tab.error && !wc.isLoadingMainFrame() && validURL(current)) {
        tab.url=current;
        tab.service=tab.access.get(new URL(current).origin)||null;
      }
      state(tab);
    };
    for (const name of ["did-navigate","did-navigate-in-page","did-stop-loading","page-title-updated"]) wc.on(name,update);
    wc.on("did-fail-load",(_event,code,_desc,url,main)=>{
      if (!main || code===-3) return;
      if (validURL(url)) tab.url=url;
      tab.error=readable(code);
      hide(tab);
      state(tab);
    });
    wc.on("render-process-gone",()=>{
      tab.error="页面进程已退出，请重新加载";
      hide(tab);
      state(tab);
    });
    return tab;
  }
  function navigate(tab,url,service) {
    tab.url=url;
    const origin=new URL(url).origin;
    if (service) tab.access.set(origin,service);
    tab.service=tab.access.get(origin)||null;
    tab.error="";
    tab.waiting=false;
    void tab.wc.loadURL(url).catch(error=>{
      if (!views.has(tab.id) || tab.url!==url || error.errno===-3 || error.code==="ERR_ABORTED") return;
      tab.error=readable(error.errno);
      hide(tab);
      state(tab);
    });
    state(tab);
  }
  function layout(win,id,rect) {
    if (selected!==id) hide(views.get(selected));
    selected=id;
    const tab=views.get(id);
    if (!tab) return;
    if (!rect || tab.error || !tab.url) return hide(tab);
    if (![rect.x,rect.y,rect.width,rect.height].every(Number.isFinite)) throw Error("预览区域无效");
    const z=win.webContents.getZoomFactor();
    const [width,height]=win.getContentSize();
    const x=Math.max(0,Math.round(rect.x*z)), y=Math.max(0,Math.round(rect.y*z));
    const w=Math.min(width-x,Math.round((rect.x+rect.width)*z)-x);
    const h=Math.min(height-y,Math.round((rect.y+rect.height)*z)-y);
    if (w<40 || h<40 || y<48*z) return hide(tab);
    tab.view.setBounds({x,y,width:w,height:h});
    const device=deviceViewport(rect.device,rect.rotated);
    const scale=device?Math.min(w/device.width,h/device.height):0;
    const metric=device && JSON.stringify([device,scale]);
    if (tab.metric!==metric) {
      if (device) tab.wc.enableDeviceEmulation({
        screenPosition:"desktop",screenSize:device,viewSize:device,viewPosition:{x:0,y:0},deviceScaleFactor:0,scale,
      });
      else if (tab.metric) tab.wc.disableDeviceEmulation();
      tab.metric=metric;
      tab.device=device;
      tab.paintAfter=Date.now()+200;
    }
    if (!tab.visible) {
      tab.visible=true;
      tab.view.setVisible(true);
      tab.paintAfter=Date.now()+200;
      if (tab.waiting) {tab.waiting=false;tab.wc.reloadIgnoringCache();}
    }
  }
  // Capture only this visible child view. No desktop, clipboard, URL or page
  // content is sent to the composer. The image stays in memory until accepted.
  const expired=()=>Error("预览已变化或截图已过期，请重新截取");
  function checkSource(tab,project,revision) {
    const p=registry.resolve(project);
    if (!p.real || p.target || tab.project!==projectKey(p) || tab.revision!==revision ||
        !views.has(tab.id) || selected!==tab.id || tab.wc.isDestroyed() || tab.error ||
        tab.wc.isLoadingMainFrame() || !validURL(tab.wc.getURL())) throw expired();
    return {root:p.real};
  }
  async function capture(tab,q) {
    const revision=tab.revision;
    checkSource(tab,q.project,revision);
    if (!tab.visible || tab.capturing) throw expired();
    tab.capturing=true;
    tab.capture=null;
    try {
      // Device emulation changes innerWidth before the compositor replaces
      // its old frame. Do not capture that previous size during a transition.
      const after=tab.paintAfter;
      if (after>Date.now()) await pause(after-Date.now());
      checkSource(tab,q.project,revision);
      if (!tab.visible || tab.paintAfter!==after) throw expired();
      const {width,height}=tab.device || tab.view.getBounds();
      const image=await tab.wc.capturePage();
      checkSource(tab,q.project,revision);
      if (!tab.visible || image.isEmpty() || tab.paintAfter!==after) throw expired();
      let bytes=image.toPNG();
      const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
      const scale=Math.min(1,3200/Math.max(w,h),Math.sqrt(3000000/(w*h)));
      if (scale<1) bytes=nativeImage.createFromBuffer(bytes).resize({
        width:Math.max(1,Math.floor(w*scale)),height:Math.max(1,Math.floor(h*scale)),quality:"best",
      }).toPNG();
      const token=randomUUID();
      tab.capture={token,revision,expires:Date.now()+180000,
        width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)};
      return {bytes,token,width,height};
    } finally {tab.capturing=false;}
  }
  async function saveCapture(tab,q) {
    const shot=tab.capture;
    if (!shot || shot.token!==q.token || shot.expires<=Date.now() || shot.busy) throw expired();
    const scope=checkSource(tab,q.project,shot.revision);
    if (!(q.bytes instanceof Uint8Array) || q.bytes.length<24 || q.bytes.length>16*1024*1024)
      throw Error("截图无效或过大，请缩小窗口再试");
    const bytes=Buffer.from(q.bytes.buffer,q.bytes.byteOffset,q.bytes.byteLength);
    if (!bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")) ||
        bytes.toString("latin1",12,16)!=="IHDR" ||
        bytes.readUInt32BE(16)!==shot.width || bytes.readUInt32BE(20)!==shot.height) throw expired();
    shot.busy=true;
    try {
      const name="网页批注-"+new Date().toISOString().replace(/\D/g,"").slice(0,14)+".png";
      const item=await library.importStream(scope,{name,size:bytes.length,stream:Readable.from([bytes]),source:"screenshot"});
      try {
        checkSource(tab,q.project,shot.revision);
        if (tab.capture!==shot || shot.expires<=Date.now()) throw expired();
        return item;
      } catch (err) {
        await library.discardDraft(scope,item.id).catch(()=>{});
        throw err;
      }
    } finally {shot.busy=false;}
  }
  handle("preview",async q=>{
    const win=window();
    if (!win || win.isDestroyed()) throw Error("窗口已关闭");
    bind(win);
    const id=q?.id;
    switch (q?.op) {
      case "create":
        makeTab(id,q.project);
        return Object.fromEntries(["phone","tablet","laptop"].map(id=>[id,deviceViewport(id)]));
      case "close":return close(id);
      case "layout":return layout(win,id,q.rect);
      case "services":return services.snapshot();
      case "pick":{
        const p=registry.resolve(q.project);
        if(!p.real || p.target)throw Error("请选择本地工作区");
        const selection=await dialog.showOpenDialog(win,{
          title:"选择项目网页",buttonLabel:"选择页面",properties:["openFile"],
          defaultPath:p.real,filters:[{name:"HTML 页面",extensions:["html","htm"]}],
        });
        if(selection.canceled || !selection.filePaths[0])return;
        const relative=path.relative(p.real,selection.filePaths[0]);
        if(path.isAbsolute(relative) || relative===".." || relative.startsWith(".."+path.sep))
          throw Error("请选择当前项目内的网页");
        return (await documentRoot(p,relative)).path;
      }
      case "start":return services.start(registry.resolve(q.project),q);
      case "copy":return clipboard.writeText(services.visit(id,true));
      case "end":return services.stop(id);
      case "disable":return services.stopAll();
    }
    const tab=views.get(id);
    if (!tab || tab.wc.isDestroyed()) throw Error("该浏览器标签已关闭");
    const wc=tab.wc;
    switch(q.op) {
      case "capture":return capture(tab,q);
      case "save-capture":return saveCapture(tab,q);
      case "cancel-capture":
        if (tab.capture?.token===q.token) tab.capture=null;
        return;
      case "go":return navigate(tab,q.service?services.visit(q.service):address(q.url),q.service);
      case "back":if(wc.navigationHistory.canGoBack())wc.navigationHistory.goBack();return;
      case "forward":if(wc.navigationHistory.canGoForward())wc.navigationHistory.goForward();return;
      case "reload":
        if (!tab.url) return;
        if (tab.error) return navigate(tab,tab.service?services.visit(tab.service):tab.url,tab.service);
        wc.reloadIgnoringCache();return;
      case "stop":
        if (!validURL(wc.getURL()) && !tab.error && tab.url && wc.isLoadingMainFrame()) {
          tab.error="已停止加载";
          hide(tab);
        }
        wc.stop();
        state(tab);
        return;
      case "external":{
        let url=tab.url;
        if (tab.service && services.grant(tab.service,url)) {
          const target=new URL(url);
          target.hostname=new URL(services.visit(tab.service,true)).hostname;
          url=target.href;
        }
        if (!validURL(url)) throw Error("当前没有可以打开的网页");
        return shell.openExternal(url);
      }
      default:throw Error("未知的预览操作");
    }
  });
}
module.exports={rememberProject,install};
