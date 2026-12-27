// One isolated, frameless overlay per display. Only a confirmed crop ever
// reaches attachment storage. The chat renderer never receives the desktop.
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const entry=path.join(__dirname,"capture-overlay.html");
const preload=path.join(__dirname,"capture-preload.cjs");
const url=pathToFileURL(entry).href;
const captureError="未能截取屏幕，请检查系统的屏幕录制权限，或粘贴系统截图";

function cropRect(rect,size) {
  const {x,y,width,height}=rect || {};
  if (![x,y,width,height].every(Number.isSafeInteger) || width<1 || height<1 ||
      x<0 || y<0 || x+width>size.width || y+height>size.height)
    throw Error("请在屏幕内选择截图范围");
  return {x,y,width,height};
}

function sizeOf(display) {
  const scale=display.scaleFactor || 1;
  // Fractional scale can turn a 2560 px display into 1707 DIP.
  const pixels=n=>Number.isInteger(scale)?Math.round(n*scale):2*Math.round(n*scale/2);
  return {width:pixels(display.bounds.width),height:pixels(display.bounds.height)};
}
function pairScreens(displays,sources) {
  const pairs=displays.map(display=>{
    const source=sources.find(s=>s.display_id===String(display.id)) ||
      (displays.length===1 && sources.length===1 && !sources[0].display_id ? sources[0]:null);
    if(!source || source.thumbnail.isEmpty()) return null;
    return {display,thumbnail:source.thumbnail};
  }).filter(Boolean);
  if(!pairs.length) throw Error(captureError);
  return pairs;
}
function normalized(image,display,nativeImage) {
  // The renderer receives the precise pixel dimensions of the image, not a
  // display scale estimate. Normalize retina representations before cropping.
  const scale=Math.max(...image.getScaleFactors());
  if(scale!==1 || image.getScaleFactors().length!==1){
    const png=image.toPNG({scaleFactor:scale});
    image=nativeImage.createFromBuffer(png,{scaleFactor:1});
  }
  const expected=sizeOf(display), actual=image.getSize();
  if(actual.width>expected.width+1 && actual.height>expected.height+1)
    image=image.resize({...expected,quality:"best"});
  return image;
}

function desktopCapture(owner,signal) {
  const {BrowserWindow,desktopCapturer,nativeImage,screen}=require("electron");
  if(signal.aborted || owner.isDestroyed()) return Promise.resolve(null);
  const hidden=owner.isVisible() && !owner.isMinimized();
  const windows=new Set();
  return new Promise((resolve,reject)=>{
    let settled=false, selected, delay;
    const deadline=setTimeout(()=>finish(null,Error("截图已超时，请重新截取")),180000);
    const cancel=()=>finish(null);
    const changed=()=>finish(null,Error("显示器配置已更改，请重新截屏"));
    const changes=["display-removed","display-added","display-metrics-changed"];
    function finish(png,error,restore=true){
      if(settled) return;
      settled=true;
      clearTimeout(delay);
      clearTimeout(deadline);
      signal.removeEventListener("abort",cancel);
      owner.removeListener("close",closing);
      owner.removeListener("closed",closing);
      if(!owner.isDestroyed()) owner.webContents.removeListener("will-prevent-unload",cancel);
      for(const event of changes) screen.removeListener(event,changed);
      for(const view of windows){
        view.image=null;
        if(!view.win.isDestroyed()) view.win.destroy();
      }
      windows.clear();
      if(restore && hidden && !owner.isDestroyed()){
        owner.show();
        owner.focus();
      }
      if(error) reject(error);
      else resolve(png);
    }
    function closing(){ finish(null,null,false); }
    function failed(){ finish(null,Error(captureError)); }
    function reveal(){
      if(settled || ![...windows].every(view=>view.ready)) return;
      const cursor=screen.getCursorScreenPoint();
      const current=[...windows].find(({display:{bounds:r}})=>cursor.x>=r.x && cursor.y>=r.y &&
        cursor.x<r.x+r.width && cursor.y<r.y+r.height) || windows.values().next().value;
      for(const {win} of windows) win.showInactive();
      current.win.focus();
    }
    function overlay({display,thumbnail}) {
      const image=normalized(thumbnail,display,nativeImage);
      const size=image.getSize();
      if(!size.width || !size.height) throw Error();
      const win=new BrowserWindow({
        ...display.bounds,show:false,frame:false,transparent:false,backgroundColor:"#14181d",
        title:"Uwa · 截取屏幕",alwaysOnTop:true,skipTaskbar:true,resizable:false,movable:false,
        minimizable:false,maximizable:false,fullscreenable:false,hasShadow:false,roundedCorners:false,
        enableLargerThanScreen:true,autoHideMenuBar:true,acceptFirstMouse:true,
        webPreferences:{preload,contextIsolation:true,nodeIntegration:false,sandbox:true,
          devTools:false,backgroundThrottling:false,partition:"uwa-capture",spellcheck:false},
      });
      const view={win,image,display,ready:false};
      windows.add(view);
      win.setMenu(null);
      win.setAlwaysOnTop(true,"screen-saver");
      if(process.platform==="darwin") win.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true});
      win.setBounds(display.bounds,false);
      win.once("closed",cancel);
      const c=win.webContents;
      c.setIgnoreMenuShortcuts(true);
      c.setWindowOpenHandler(()=>({action:"deny"}));
      c.on("will-navigate",event=>event.preventDefault());
      c.on("will-attach-webview",event=>event.preventDefault());
      c.once("render-process-gone",failed);
      c.on("before-input-event",(event,input)=>{
        if(input.type==="keyDown" && (input.key==="Escape" ||
            ((input.meta || input.control) && input.key.toLowerCase()==="w"))){
          event.preventDefault();
          cancel();
        }
      });
      c.ipc.on("capture:action",(event,action,rect)=>{
        if(settled || event.sender!==c || event.senderFrame!==c.mainFrame || c.getURL()!==url) return;
        if(action==="cancel") return cancel();
        if(action==="error") return failed();
        if(action==="ready" && !view.ready){
          view.ready=true;
          reveal();
          return;
        }
        if(!view.ready) return;
        if(action==="select"){
          if(selected!==view) {
            selected=view;
            for(const other of windows) if(other!==view) other.win.webContents.send("capture:reset");
          }
          if(!win.isFocused()) win.focus();
        }
        if(action==="confirm" && selected===view) {
          try {
            const png=view.image.crop(cropRect(rect,size)).toPNG();
            if(!png.length) throw Error();
            finish(png);
          } catch {failed();}
        }
      });
      win.loadFile(entry).then(()=>{
        if(settled || win.isDestroyed() || c.getURL()!==url) return;
        // Avoid encoding a full 4K image on the main thread. Chromium's
        // native bitmap format on the supported platforms is little-endian BGRA.
        const pixels=view.image.toBitmap();
        if(pixels.length!==size.width*size.height*4) throw Error();
        c.send("capture:frame",size,pixels);
      }).catch(failed);
    }
    async function begin(){
      const displays=screen.getAllDisplays().filter(d=>d.bounds.width>0 && d.bounds.height>0);
      if(!displays.length) return failed();
      const sizes=displays.map(sizeOf);
      const thumbnailSize={width:Math.max(...sizes.map(s=>s.width)),height:Math.max(...sizes.map(s=>s.height))};
      const sources=await desktopCapturer.getSources({types:["screen"],thumbnailSize,fetchWindowIcons:false});
      if(settled) return;
      for(const pair of pairScreens(displays,sources)) overlay(pair);
    }
    signal.addEventListener("abort",cancel,{once:true});
    owner.once("close",closing);
    owner.once("closed",closing);
    // If another unsaved tab prevents reload, the owner's confirmation must
    // never be covered by the always-on-top screenshot windows.
    owner.webContents.once("will-prevent-unload",cancel);
    for(const event of changes) screen.on(event,changed);
    try {
      if(hidden) owner.hide();
      // Let the compositor remove Uwa before requesting a single still frame.
      delay=setTimeout(()=>begin().catch(failed),hidden?145:0);
    } catch {failed();}
  });
}
module.exports={desktopCapture,cropRect,sizeOf,pairScreens};
