// npm run build && node checks/preview-desktop.cjs
// Test the real Electron workbench, its BrowserWindow, child WebContentsViews,
// native permissions and IPC against disposable, loopback-only fixture pages.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const http=require("node:http");
const net=require("node:net");
const {spawnSync}=require("node:child_process");
const {once}=require("node:events");
const {EventEmitter}=require("node:events");
const {PassThrough}=require("node:stream");
const {setTimeout:pause}=require("node:timers/promises");

if (process.versions.electron) desktop();
else {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-preview-"));
  const data=path.join(root,"ui");
  try {
    fs.mkdirSync(data);
    const env={...process.env,UWA_PREVIEW_TEST:root,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
      XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root,UWA_STATE_DIR:path.join(root,"state")};
    for (const key of ["ELECTRON_RUN_AS_NODE","UWA_EXPECTED_RUNTIME","UWA_EXPECTED_NODE","UWA_BOT_TOKEN"])delete env[key];
    const result=spawnSync(require("electron"),[__filename,"--user-data-dir="+data],{env,windowsHide:true,encoding:"utf8",timeout:100000});
    if (result.error) {console.error(result.stderr,result.stdout);throw result.error;}
    assert.equal(result.status,0,result.stderr+result.stdout);
    assert.match(result.stdout,/PASS preview/);
    console.log(result.stdout.trim());
  } finally {fs.rmSync(root,{recursive:true,force:true,maxRetries:12,retryDelay:100});}
}

function desktop() {
  const {app,shell,webContents,clipboard,dialog}=require("electron");
  const root=process.env.UWA_PREVIEW_TEST;
  if (!root || process.env.UWA_STATE_DIR!==path.join(root,"state")) throw Error("Run the isolated test through Node");
  app.setPath("home",root);app.setPath("appData",root);app.setPath("userData",path.join(root,"ui"));
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-features","CalculateNativeWinOcclusion");
  app.disableHardwareAcceleration();
  const workspace=path.join(root,".uwa","workspace");
  const dir=path.join(workspace,"site");
  fs.mkdirSync(dir,{recursive:true});
  const page=(title,heading)=>'<!doctype html><html lang="zh"><meta charset="utf-8"><title>'+title+'</title>'+
    '<link rel="stylesheet" href="/demo.css"><body><main><div>STUDIO / WEB PREVIEW</div><h1>'+heading+'</h1>'+
    '<p>本地网页 · 前端预览</p><a href="/detail">查看详情 →</a></main></body></html>';
  const style='body{font:16px system-ui;margin:0;background:#f4f4ee;color:#174d45;}main{padding:12vh 8vw}h1{font-size:clamp(36px,5vw,70px);letter-spacing:-.025em;margin:28px 0 14px}div{font-size:12px;letter-spacing:.16em}p{margin:0 0 36px}a{background:#174d45;color:white;padding:12px 20px;border-radius:999px;text-decoration:none;font-size:14px}';
  const index=path.join(dir,"index.html");
  fs.writeFileSync(index,page("本地样例","正在预览本地页面"));
  fs.writeFileSync(path.join(dir,"demo.css"),style);
  const outside=path.join(root,"unrelated.html");
  fs.writeFileSync(outside,"not a workspace file");
  let picked=outside;
  dialog.showOpenDialog=async(_win,opts)=>{
    assert.equal(opts.title,"选择项目网页");
    assert.equal(opts.defaultPath,fs.realpathSync.native(workspace));
    return {canceled:!picked,filePaths:picked?[picked]:[]};
  };
  const backend=require("../backend.cjs"),actual=backend.request;
  backend.request=q=>{
    if(q.op==="info") return {root:q.root,head:"",repository:false,agents:[]};
    if(q.target) {
      if (q.op==="remoteServerStatus")return {state:"setup"};
      if (q.op==="list")return [];
      throw Error("Unexpected remote request "+q.op);
    }
    return actual(q);
  };
  const preview=require("../preview-electron.cjs"),install=preview.install;
  const sshConnections=[];
  preview.install=options=>install({...options,spawnSSH:(bin,args,options)=>{
    assert.equal(bin,"ssh");
    assert.deepEqual(args.slice(-4),["-W","127.0.0.1:8080","--","devbox"]);
    assert.equal(options.windowsHide,true);
    const child=new EventEmitter();
    child.stdin=new PassThrough();child.stdout=new PassThrough();
    child.exitCode=null;
    child.kill=()=>{
      child.killed=true;
      child.stdin.destroy();child.stdout.destroy();
    };
    child.stdin.once("data",()=>{
      const body="<title>SSH fixture</title><h1>Simulated forwarded page</h1>";
      child.stdout.write("HTTP/1.1 200 OK\r\nContent-Length: "+body.length+"\r\nContent-Type: text/html\r\nConnection: close\r\n\r\n"+body);
      process.nextTick(()=>child.emit("close",0));
    });
    sshConnections.push(child);
    return child;
  }});
  const external=[],copied=[];
  shell.openExternal=async url=>{external.push(url);};
  const copy=value=>{copied.push(value);};
  clipboard.writeText=copy;
  assert.equal(clipboard.writeText,copy);
  const server=http.createServer((req,res)=>{
    if (req.url==="/pending") return;
    if (req.url==="/no-response") return res.destroy();
    if (req.url==="/demo.css") {res.writeHead(200,{"Content-Type":"text/css"});return res.end(style);}
    if (req.url==="/save") {res.writeHead(200,{"Content-Disposition":"attachment; filename=demo.js"});return res.end("fixture");}
    res.writeHead(200,{"Content-Type":"text/html;charset=utf-8"});
    res.end(req.url==="/detail"?page("详情","详情页面"):page("预览样例","在自己的节奏里创作"));
  });
  server.listen(0,"127.0.0.1");
  const deadline=setTimeout(()=>{console.error("preview desktop timeout");app.exit(2);},90000);
  app.once("browser-window-created",(_,win)=>{
    win.setFocusable(false);
    win.setPosition(-16000,-16000);
    const c=win.webContents;
    c.setBackgroundThrottling(false);
    c.session.webRequest.onBeforeRequest({urls:["https://*/*","http://*/*"]},(_,done)=>done({cancel:true}));
    c.on("console-message",(_event,details)=>{
      if (details.level==="error" && !/ERR_BLOCKED_BY_CLIENT|api\.github\.com/.test(details.message))
        console.error("renderer",details.message);
    });
    const views=()=>win.contentView.children.filter(view=>view.webContents && view.webContents!==c);
    const visible=()=>views().filter(v=>v.getVisible());
    const js=(fn,...args)=>c.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")",true);
    const click=selector=>js(s=>document.querySelector(s).click(),selector);
    const scoped=selector=>"#panes>section:not([hidden]) "+selector;
    const tabClick=selector=>click(scoped(selector));
    const tab=()=>visible()[0]?.webContents;
    const run=(fn,...args)=>tab()?.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")",true);
    async function wait(condition,label) {
      const until=Date.now()+6000;
      while (!await condition()) {
        if (Date.now()>until)throw Error("timeout: "+label);
        await pause(45);
      }
    }
    const element=s=>wait(()=>js(selector=>!!document.querySelector(selector),s),s);
    async function enter(value) {
      await js((s,value)=>{
        const input=document.querySelector(s);
        input.value=value;
        input.dispatchEvent(new Event("input",{bubbles:true}));
        input.form.requestSubmit();
      },scoped(".preview-location input"),value);
    }
    const expected=title=>wait(()=>visible().length===1 && tab().getTitle()===title && !tab().isLoadingMainFrame(),title);
    async function screenshot(name,child=false) {
      const dir=process.env.UWA_PREVIEW_SCREENSHOTS;
      if (!dir) return;
      fs.mkdirSync(dir,{recursive:true});
      await pause(240);
      const main=await c.capturePage().catch(()=>null);
      if (main) fs.writeFileSync(path.join(dir,name+".png"),main.toPNG());
      if (child && tab()) {
        const view=await tab().capturePage().catch(()=>null);
        if (view) fs.writeFileSync(path.join(dir,name+"-page.png"),view.toPNG());
      }
    }
    const hide=()=>wait(()=>!visible().length,"native child hidden");
    async function viewport(width,height) {
      await wait(()=>run(([width,height])=>innerWidth===width && innerHeight===height,[width,height]),
        "responsive viewport "+width+" x "+height);
      const {width:w,height:h}=visible()[0].getBounds();
      assert.ok(Math.abs(w/h-width/height)<.025,"native view aspect ratio");
    }
    async function browserTab() {
      await js(()=>[...document.querySelectorAll("#openTabs .tab-open")].find(b=>b.textContent.includes("预览样例")).click());
      await expected("预览样例");
    }
    const annotate=async()=>{
      await element(scoped(".preview-annotate:not(:disabled)"));
      await tabClick(".preview-annotate");
      await element(".preview-annotation[open] .annotation-submit:not(:disabled)");
      await hide();
    };
    const files=()=>js(()=>[...document.querySelectorAll(".attachment-chip")].map(el=>el.dataset.fileId));
    const draft=()=>js(()=>document.querySelector("#brief").value);
    async function annotateTest(address,pageWC) {
      const before=visible()[0].getBounds();
      await tabClick(".preview-device-toggle");
      await viewport(390,844);
      await screenshot("phone",true);
      await tabClick(".preview-rotate");
      await viewport(844,390);
      await tabClick(".preview-device[data-device=tablet]");
      await viewport(768,1024);
      await tabClick(".preview-device[data-device=laptop]");
      await viewport(1366,768);
      await tabClick(".preview-reset");
      await viewport(before.width,before.height);
      await tabClick(".preview-annotate");
      await element(".annotation-empty[open]");
      await hide();
      await click(".annotation-close");
      await expected("预览样例");
      await js(()=>{
        document.querySelector("#createBot").click();
        document.querySelector("#field-name").value="Milo";
        document.querySelector("#modal").requestSubmit();
      });
      await element(".primary-thread .thread");
      await element("#compose:not([hidden]) #addAttachment:not(:disabled)");
      const existing=await js(()=>{
        const input=document.querySelector("#brief");
        input.value="检查首页上的间距";
        input.dispatchEvent(new Event("input",{bubbles:true}));
        const clipboardData=new DataTransfer();
        clipboardData.items.add(new File(["existing"],"原附件.txt",{type:"text/plain"}));
        input.dispatchEvent(new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true}));
        return input.dataset.context;
      });
      await element(".attachment-chip");
      await wait(()=>js(()=>!document.querySelector(".attachment-loading")),"original draft ready");
      const first=(await files())[0];
      await browserTab();
      await enter(address+"/?secret=never-attach#fragment");
      await wait(()=>pageWC.getURL().includes("never-attach") && !pageWC.isLoadingMainFrame(),"settled sensitive URL");
      await annotate();
      await click(".annotation-cancel");
      await expected("预览样例");
      assert.equal(await draft(),"检查首页上的间距");
      assert.deepEqual(await files(),[first]);
      await tabClick(".preview-device-toggle");
      await viewport(390,844);
      await annotate();
      await screenshot("annotation-phone");
      assert.equal(await js(()=>document.querySelector(".annotation-target select").value),existing);
      assert.equal(await js(()=>document.querySelector(".annotation-metrics strong").textContent),"390 × 844");
      const coords=await js(()=>{
        const el=document.querySelector(".annotation-stage canvas");
        const r=el.getBoundingClientRect();
        return {x:r.x,y:r.y,w:r.width,h:r.height,pixelW:el.width,pixelH:el.height};
      });
      assert.ok(Math.abs(coords.pixelW/coords.pixelH-390/844)<.025,JSON.stringify(coords));
      for (const [type,x,y] of [["mouseDown",.1,.24],["mouseMove",.36,.32],["mouseUp",.85,.42]]) {
        c.sendInputEvent({type,x:Math.round(coords.x+coords.w*x),y:Math.round(coords.y+coords.h*y),
          button:"left",clickCount:1});
        await pause(55);
      }
      await element(".annotation-mark:not([hidden])");
      await click(".annotation-undo");
      await element(".annotation-mark[hidden]");
      await js(()=>{
        const marker=document.querySelector(".annotation-stage");
        marker.focus();
        marker.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowLeft",bubbles:true}));
        document.querySelector(".annotation-text textarea").value="按钮需要往上移一点";
      });
      await element(".annotation-mark:not([hidden])");
      await screenshot("annotation-marked");
      await click(".annotation-submit");
      await wait(()=>js(()=>!document.querySelector(".preview-annotation[open]")),"append private draft");
      await wait(()=>js(()=>document.querySelectorAll(".attachment-chip").length===2),"two draft attachments");
      assert.equal(await draft(),"检查首页上的间距\n\n网页截图 · 390 × 844 · 橙框标记\n按钮需要往上移一点");
      const [saved,shot]=await files();
      assert.equal(saved,first);
      const library=require("../attachments.cjs"),scope={root:workspace};
      const receipt=await library.metadata(scope,shot);
      assert.ok(receipt.source==="screenshot" && receipt.type==="image/png");
      assert.match(receipt.name,/^网页批注-\d+\.png$/);
      const bytes=await require("node:stream/consumers").buffer((await library.openStream(scope,shot)).body);
      assert.ok(!bytes.includes("never-attach"));
      const bitmap=require("electron").nativeImage.createFromBuffer(bytes).toBitmap();
      let orange=0;
      for (let i=0;i<bitmap.length;i+=4) if (bitmap[i+2]>237 && bitmap[i+1]<110 && bitmap[i]<60) orange++;
      assert.ok(orange>20,"saved PNG includes visible annotation");
      await wait(()=>js(()=>document.activeElement.id==="brief"),"focus restored to draft");
      await screenshot("annotation-chat");
      await js(()=>{
        document.querySelector("#createGroup").click();
        document.querySelector("#field-name").value="界面评审";
        const member=document.querySelector("#fields select");
        member.selectedIndex=1;
        member.dispatchEvent(new Event("change"));
        document.querySelector("#modal").requestSubmit();
      });
      await element("#roomLog");
      const room=await js(()=>document.querySelector("#brief").dataset.context);
      assert.notEqual(room,existing);
      await browserTab();
      await viewport(390,844);
      await tabClick(".preview-reset");
      await viewport(before.width,before.height);
      await js(()=>document.body.classList.add("light"));
      await annotate();
      assert.equal(await js(()=>document.querySelector(".annotation-target select").value),room);
      await screenshot("annotation-light");
      await click(".annotation-submit");
      await wait(()=>js(()=>document.querySelectorAll(".attachment-chip").length===1 &&
        !document.querySelector(".preview-annotation[open]")),"group draft");
      assert.equal(await draft(),"网页截图 · "+before.width+" × "+before.height);
      assert.equal(await js(()=>document.querySelector("#brief").dataset.context),room);
      assert.ok(!(await files()).includes(shot));
      assert.equal(copied.length,0);
      assert.equal(await js(()=>document.querySelectorAll(".msg.user").length),0);
      await js(()=>document.body.classList.remove("light"));
      const attachments=path.join(process.env.UWA_STATE_DIR,"attachments");
      const copies=()=>fs.readdirSync(attachments).flatMap(key=>fs.readdirSync(path.join(attachments,key))).sort();
      const initial=copies(),beforeText=await draft(),beforeFiles=await files();
      assert.equal(initial.length,3);
      // Pause an actual save between byte import and drawer admission. A
      // cancelled dialog must not silently put this screenshot in a chat.
      await browserTab();
      await annotate();
      const originalImport=library.importStream;
      let resume,waiting=false;
      library.importStream=async(...args)=>{
        const item=await originalImport(...args);
        await new Promise(resolve=>{resume=resolve;waiting=true;});
        return item;
      };
      try {
        await click(".annotation-submit");
        await wait(()=>waiting,"pending import");
        assert.equal(copies().length,4);
        await click(".annotation-cancel");
        await expected("预览样例");
      } finally {library.importStream=originalImport;resume?.();}
      await wait(()=>copies().length===initial.length,"cancelled capture removed");
      assert.deepEqual(copies(),initial);
      assert.deepEqual(await files(),beforeFiles);
      assert.equal(await draft(),beforeText);
      await js(()=>[...document.querySelectorAll("#openTabs .tab-open")].find(b=>b.textContent.includes("界面评审")).click());
      await element("#team:not([hidden]) #roomLog");
      await js(()=>{
        const clipboardData=new DataTransfer();
        for (let i=1;i<=7;i++) clipboardData.items.add(new File([String(i)],i+".txt",{type:"text/plain"}));
        document.querySelector("#brief").dispatchEvent(new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true}));
      });
      await wait(()=>js(()=>document.querySelectorAll(".attachment-chip").length===8 &&
        !document.querySelector(".attachment-loading")),"eight-attachment limit");
      const full=copies();
      await browserTab();
      await annotate();
      await click(".annotation-submit");
      await element(".annotation-error:not([hidden])");
      assert.match(await js(()=>document.querySelector(".annotation-error").textContent),/上限/);
      await wait(()=>copies().length===full.length,"full target rejected without leaking screenshot");
      assert.deepEqual(copies(),full);
      assert.equal(await draft(),beforeText);
      assert.equal((await files()).length,8);
      await click(".annotation-cancel");
      await expected("预览样例");
      await annotate();
      await pageWC.loadURL(address+"/detail");
      await click(".annotation-submit");
      await element(".annotation-error:not([hidden])");
      assert.match(await js(()=>document.querySelector(".annotation-error").textContent),/重新截取/);
      await click(".annotation-cancel");
      await expected("详情");
      assert.deepEqual(copies(),full);
      await enter(address);
      await expected("预览样例");
      await annotate();
      await js(()=>document.querySelector(".primary-thread .thread").click());
      await wait(()=>js(()=>!document.querySelector(".preview-annotation")),"focus change cancels annotation");
      assert.deepEqual(copies(),full);
      assert.deepEqual(await files(),[first,shot]);
      await browserTab();
    }
    async function stopCheck(local) {
      const fresh=net.createServer();
      fresh.listen(local,"127.0.0.1");
      await once(fresh,"listening",{signal:AbortSignal.timeout(2500)});
      fresh.close();
    }
    c.once("did-finish-load",async()=>{
      try {
        const address="http://127.0.0.1:"+server.address().port;
        win.setContentSize(920,600);
        await element("#start:not([hidden])");
        await click("#defaultWorkspace");
        await element("#team:not([hidden])");
        assert.equal(await js(()=>document.querySelector("#toast").textContent.includes("Cannot find module")),false);
        await js(()=>document.body.classList.remove("light"));
        await click("#openBrowser");
        await element(".preview-browser .preview-location");
        await wait(()=>views().length===1,"one detached browser");
        await hide();
        await screenshot("home");
        assert.ok(await js(()=>document.activeElement.matches(".preview-location input")));
        await enter("file://invalid");
        await element(".preview-status.invalid");
        await hide();
        await enter(address+"/pending");
        await element(".preview-refresh[aria-label=停止加载]");
        await tabClick(".preview-refresh");
        await element(".preview-failed .preview-retry:not([hidden])");
        await hide();
        await enter(address+"/no-response");
        await wait(()=>js(()=>document.querySelector(".preview-failed .preview-status")?.textContent.includes("无法打开网页")),
          "network failure with a retry action");
        await hide();
        await enter(address);
        await expected("预览样例");
        const first=visible()[0],pageWC=first.webContents;
        assert.notEqual(pageWC.session,c.session);
        assert.equal(pageWC.session.isPersistent(),false);
        const prefs=pageWC.getLastWebPreferences();
        assert.ok(prefs.sandbox && prefs.contextIsolation && !prefs.nodeIntegration && !prefs.webviewTag);
        assert.ok(!prefs.preload);
        assert.deepEqual(await run(()=>[typeof window.uwa,typeof require,typeof process]),["undefined","undefined","undefined"]);
        assert.equal(await run(()=>window.open("/detail")===null),true);
        assert.equal(views().length,1);
        assert.equal(external.length,0);
        assert.equal(await run(()=>Notification.requestPermission()),"denied");
        const denied=once(pageWC.session,"will-download",{signal:AbortSignal.timeout(4000)});
        await run(()=>{const a=document.createElement("a");a.href="/save";a.download="demo.js";a.click();});
        assert.ok((await denied)[0].defaultPrevented);
        assert.equal(external.length,0);
        const browserRect=await js(()=>document.querySelector(".preview-stage").getBoundingClientRect().toJSON());
        const bounds=first.getBounds();
        assert.ok(Math.abs(bounds.y-browserRect.y)<1 && Math.abs(bounds.width-browserRect.width)<1);
        await screenshot("browser",true);
        await run(()=>document.querySelector("a").click());
        await expected("详情");
        await tabClick("button[aria-label=后退]");
        await expected("预览样例");
        await tabClick("button[aria-label=前进]");
        await expected("详情");
        await tabClick(".preview-refresh");
        await expected("详情");
        await tabClick(".preview-external");
        await wait(()=>external.length===1,"explicit external open");
        assert.equal(external[0],address+"/detail");
        await enter(address+"/pending");
        await element(".preview-refresh[aria-label=停止加载]");
        await tabClick(".preview-refresh");
        await wait(()=>!pageWC.isLoadingMainFrame(),"loading stopped");
        await enter(address);
        await expected("预览样例");
        await click("#settings");
        await element("dialog.preferences[open]");
        await hide();
        await screenshot("modal");
        await click(".preferences header button");
        await expected("预览样例");
        await js(()=>document.querySelector("#openTabs .current").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true})));
        await element("#tab-menu:popover-open");
        await hide();
        await js(()=>document.querySelector("#tab-menu").hidePopover());
        await expected("预览样例");
        await click("#project-menu summary");
        await hide();
        await click("#project-menu summary");
        await expected("预览样例");
        await click("#side");
        await wait(()=>first.getBounds().width<bounds.width-80,"file panel not obscured");
        await click("#side");
        await wait(()=>first.getBounds().width===bounds.width,"original bounds restored");
        await click("#collapse");
        await wait(()=>first.getBounds().width>bounds.width+100,"sidebar collapsed");
        await click("#collapse");
        await wait(()=>first.getBounds().width===bounds.width,"sidebar restored");
        await click("#openBrowser");
        await wait(()=>views().length===2,"second tab");
        await hide();
        await click("#openTabs .tabItem:first-child .tab-open");
        await expected("预览样例");
        await click("#openTabs .tabItem:last-child .tab-close");
        await wait(()=>views().length===1,"inactive view disposed");
        await annotateTest(address,pageWC);
        await tabClick(".preview-open-manager");
        await element(".preview-manager[open] .preview-enable");
        await hide();
        await click(".preview-enable");
        await element(".preview-start");
        assert.ok(await js(()=>document.querySelector("#plugin-live-view").checked));
        await screenshot("manager");
        await js(()=>document.querySelector(".preview-start").requestSubmit());
        await element(".preview-validation:not([hidden])");
        await click(".preview-path button");
        await wait(()=>js(()=>document.querySelector(".preview-validation").textContent.includes("当前项目")),"outside path rejected");
        picked=index;
        await click(".preview-path button");
        await wait(()=>js(()=>document.querySelector(".preview-path input").value==="site/index.html"),"picked project HTML");
        await js(()=>document.querySelector(".preview-start").requestSubmit());
        await expected("本地样例");
        assert.equal(await run(()=>getComputedStyle(document.body).color),"rgb(23, 77, 69)");
        const local=Number(new URL(tab().getURL()).port);
        assert.ok(local>0);
        const output=await js(()=>window.uwa.preview.request({op:"services"}));
        assert.equal(output.length,1);
        assert.equal(local,output[0].local);
        assert.equal(new URL(tab().getURL()).pathname,"/index.html");
        await tabClick(".preview-external");
        await wait(()=>external.length===2,"trusted Live View external opener");
        assert.match(new URL(external[1]).hostname,/^preview-[a-f0-9]{32}\.localhost$/);
        await js(()=>{const address=document.querySelector("#panes>section:not([hidden]) .preview-location input");
          address.focus();address.value="localhost:8080";address.dispatchEvent(new Event("input",{bubbles:true}));});
        fs.writeFileSync(index,page("已刷新","自动刷新成功"));
        await expected("已刷新");
        assert.equal(await js(s=>document.querySelector(s).value,scoped(".preview-location input")),"localhost:8080");
        await js(s=>document.querySelector(s).dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true})),scoped(".preview-location input"));
        assert.ok(!first.getVisible());
        await enter(address);
        await expected("预览样例");
        await tabClick("button[aria-label=后退]");
        await expected("已刷新");
        await click("#forward");
        await element(".preview-manager[open] .preview-service");
        await hide();
        await screenshot("list");
        await click(".preview-service [aria-label=复制访问地址]");
        await element(".preview-service button[title=已复制]");
        assert.equal(copied.at(-1),external[1]);
        await click(".preview-service [aria-label=停止服务]");
        await wait(async()=>!(await js(()=>window.uwa.preview.request({op:"services"}))).length,"service removed");
        await stopCheck(local);
        await click(".preview-manager-head button");
        await element(scoped(".preview-failed"));
        await screenshot("ended");
        await click("#openTabs .current .tab-close");
        await browserTab();
        const exit=await js(()=>{
          window.addEventListener("beforeunload",event=>{event.preventDefault();event.returnValue=true;},{once:true});
          return true;
        });
        assert.ok(exit);
        win.close();
        await element("dialog.owner-confirm[open]");
        await hide();
        await click("dialog.owner-confirm [data-decision=cancel]");
        await expected("预览样例");
        win.setContentSize(1280,800);
        await js(()=>document.body.classList.add("light"));
        await click("#forward");
        await element(".preview-manager[open] .preview-start");
        await screenshot("light-manager");
        await js(()=>{const form=document.querySelector(".preview-start");form.elements.path.value="site";form.requestSubmit();});
        await expected("已刷新");
        const second=Number(new URL(tab().getURL()).port);
        const old=views().map(v=>v.webContents);
        const loaded=once(c,"did-finish-load");
        c.reload();
        await loaded;
        await wait(()=>old.every(view=>view.isDestroyed()),"all child views destroyed after shell navigation");
        assert.equal((await js(()=>window.uwa.preview.request({op:"services"}))).length,0);
        await stopCheck(second);
        assert.ok(webContents.getAllWebContents().every(v=>v===c||!old.includes(v)));
        await element("#team:not([hidden])");
        await click("#ssh");
        await element("#field-target");
        await js(()=>{
          const form=document.querySelector("#modal");
          form.elements.target.value="devbox";
          form.elements.root.value="/srv/demo";
          form.elements.compatibility.checked=true;
          form.requestSubmit();
        });
        await element("#forward[title='SSH 端口转发']");
        await wait(()=>js(()=>!document.querySelector("#modal").closest("dialog").open),"connected mock host");
        await click("#forward");
        await element(".preview-start [name=remote]");
        await js(()=>{const form=document.querySelector(".preview-start");form.elements.remote.value="8080";form.requestSubmit();});
        await element(".preview-service[data-state=listening]");
        assert.equal(sshConnections.length,0);
        await screenshot("remote");
        const sshItem=(await js(()=>window.uwa.preview.request({op:"services"})))[0];
        assert.equal(sshItem.target,"devbox");
        await click(".preview-service [aria-label=复制访问地址]");
        await element(".preview-service button[title=已复制]");
        assert.equal(copied.at(-1),sshItem.url);
        await click(".preview-service button[aria-label='打开预览']");
        await expected("SSH fixture");
        await element(scoped(".preview-annotate:disabled"));
        assert.ok(sshConnections.length>0);
        await click("#settings");
        await hide();
        await click("[aria-controls=plugin-settings]");
        await click("#plugin-live-view");
        await wait(async()=>!(await js(()=>window.uwa.preview.request({op:"services"}))).length,"disabled plugin closed all forwards");
        await stopCheck(sshItem.local);
        await click(".preferences header button");
        await element(scoped(".preview-failed"));
        assert.ok(sshConnections.every(child=>child.killed));
        clearTimeout(deadline);
        console.log("PASS preview isolation, navigation and failure recovery, responsive viewports, annotated drafts for private and group chats, stale frame rejection, disabled permissions, overlay layering, Live View, simulated SSH and shutdown");
        app.exit(0);
      } catch (e) {
        console.error(e);
        console.error(await js(()=>({text:document.body.innerText.slice(-1200),title:document.title})).catch(()=>null));
        console.error("views:",views().map(v=>[v.getVisible(),v.getBounds(),v.webContents.getURL(),v.webContents.getTitle()]));
        if(tab()) console.error("dimensions",await run(()=>[innerWidth,innerHeight,devicePixelRatio]).catch(()=>null));
        await screenshot("failure").catch(()=>{});
        app.exit(1);
      }
    });
  });
  require("../main.cjs");
}
