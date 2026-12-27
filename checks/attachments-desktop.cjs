// npm run build && node checks/attachments-desktop.cjs
// The fixture is an original, silent 3.2-second sailboat animation, encoded
// as 320x180 H.264. No external player, encoder or network is required.
// Never record the host desktop, contact a provider or touch the real profile.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { setTimeout: pause } = require("node:timers/promises");

if (process.versions.electron) {
  desktop();
} else {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-media-"));
  const userData=path.join(root,"ui");
  try {
    fs.mkdirSync(userData);
    fs.copyFileSync(path.join(__dirname,"attachments-preview.mp4"),path.join(root,"movie.mp4"));
    const env={...process.env,UWA_ATTACHMENT_TEST:root,HOME:root,USERPROFILE:root,APPDATA:root,
      LOCALAPPDATA:root,XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root,UWA_STATE_DIR:path.join(root,"state")};
    for (const name of ["ELECTRON_RUN_AS_NODE","UWA_EXPECTED_RUNTIME","UWA_EXPECTED_NODE","UWA_BOT_TOKEN"])
      delete env[name];
    const child=spawnSync(require("electron"),[__filename,"--user-data-dir="+userData],{
      env,encoding:"utf8",windowsHide:true,timeout:75000,
    });
    if (child.error) {console.error(child.stderr,child.stdout);throw child.error;}
    assert.equal(child.status,0,child.stderr+child.stdout);
    assert.match(child.stdout,/PASS attachments/);
    console.log(child.stdout.trim());
  } finally {
    fs.rmSync(root,{recursive:true,force:true,maxRetries:12,retryDelay:100});
  }
}

function desktop() {
  const {app,desktopCapturer,screen,dialog,nativeImage}=require("electron");
  const root=process.env.UWA_ATTACHMENT_TEST;
  if (!root || process.env.UWA_STATE_DIR!==path.join(root,"state") || !fs.existsSync(path.join(root,"movie.mp4")))
    throw Error("Use node checks/attachments-desktop.cjs to generate synthetic fixtures");
  app.setPath("home",root);
  app.setPath("appData",root);
  app.setPath("userData",path.join(root,"ui"));
  // Keep paint, media and intersection callbacks running when the window
  // is placed outside the host's visible desktop, including after reload.
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-features","CalculateNativeWinOcclusion");
  app.disableHardwareAcceleration();
  const workspace=path.join(root,".uwa","workspace");
  fs.mkdirSync(workspace,{recursive:true});
  const {service,trackedRun}=require("../service.cjs");
  service("bot.create",{name:"媒体助手",agent:"codex",inboxRoot:workspace});
  const library=require("../attachments.cjs");
  const backend=require("../backend.cjs");
  const actualRequest=backend.request;
  backend.request=q=>q.op==="info"?{root:workspace,agents:["codex"],head:"",repository:false}:actualRequest(q);

  const note=path.join(root,"附件.txt"),movie=path.join(root,"movie.mp4"),download=path.join(root,"saved.mp4");
  const broken=path.join(root,"无法解码.mp4");
  const longName=path.join(root,"文档版本确认与分发记录-".repeat(4)+"最终版.pdf");
  fs.writeFileSync(note,"sample text");
  fs.writeFileSync(longName,"fixture");
  fs.writeFileSync(broken,fs.readFileSync(movie).subarray(0,32));
  const picture=(width=640,height=360)=> {
    const pixels=Buffer.alloc(width*height*4);
    for (let i=0;i<pixels.length;i+=4) {
      const x=(i/4%width)/width,y=(i/4/width)/height;
      const distance=Math.hypot(x-.72,y-.35);
      const accent=Math.max(0,1-distance*1.72);
      pixels[i]=134+50*x+28*accent;
      pixels[i+1]=114+78*y+56*accent;
      pixels[i+2]=47+112*y+33*accent;
      pixels[i+3]=255;
    }
    return nativeImage.createFromBitmap(pixels,{width,height});
  };
  let captures=0,pickSelection=[note],downloads=0;
  // Only the fixture's two synthetic displays may be captured. Include a
  // negative origin, mixed scale and reversed enumeration order.
  app.once("ready",()=>{
    screen.getAllDisplays=()=>[
      {id:20,scaleFactor:1,bounds:{x:0,y:0,width:640,height:360}},
      {id:21,scaleFactor:1.5,bounds:{x:-720,y:-80,width:720,height:480}},
    ];
    screen.getCursorScreenPoint=()=>({x:80,y:40});
  });
  const synthetic=async opts=>{
    assert.deepEqual(opts.types,["screen"]);
    captures++;
    assert.deepEqual(opts.thumbnailSize,{width:1080,height:720});
    return [{display_id:"21",thumbnail:picture(1080,720)},{display_id:"20",thumbnail:picture()}];
  };
  desktopCapturer.getSources=synthetic;
  assert.equal(desktopCapturer.getSources,synthetic);
  dialog.showOpenDialog=async(_win,opts)=>{
    assert.equal(opts.title,"添加附件");
    return {canceled:!pickSelection.length,filePaths:pickSelection};
  };
  dialog.showSaveDialog=async(_win,opts)=>{
    assert.equal(opts.defaultPath,"演示.mp4");
    downloads++;
    return {canceled:false,filePath:download};
  };
  const runs=[];
  require("../daemon-client.cjs").open=(request,emit)=>trackedRun(request,emit,(q,send)=>{
    assert.equal(q.returnFiles,true);
    const delivery=library.delivery(q);
    const folder=path.join(q.root,/\.uwa-outputs\/[0-9a-f]{32}/.exec(delivery.prompt)[0]);
    const forwarded=delivery.observe(send);
    const input=library.providerInput(q);
    const run={q,input,async complete(){
      fs.mkdirSync(folder,{recursive:true});
      fs.writeFileSync(path.join(folder,"效果.png"),picture().toPNG());
      fs.copyFileSync(movie,path.join(folder,"演示.mp4"));
      fs.writeFileSync(path.join(folder,"说明.txt"),"demo");
      forwarded({text:'已完成\n\x60\x60\x60uwa-files\n["效果.png","演示.mp4","说明.txt"]\n\x60\x60\x60'});
      await forwarded({done:true,exitCode:0});
    }};
    runs.push(run);
    setImmediate(()=>forwarded({session:"media-fixture"}));
    return {kill:()=>forwarded({done:true,error:"cancelled"})};
  });
  const timeout=setTimeout(()=>{console.error("attachment test timed out");app.exit(2);},65000);
  app.once("browser-window-created",(_,win)=>{
    win.setFocusable(false);
    win.setPosition(-16000,-16000);
    const overlays=[];
    app.on("browser-window-created",(_,other)=>{
      // Exercise real BrowserWindow instances while keeping every synthetic
      // overlay hidden. No display frame or focus escapes to the test host.
      other.setFocusable(false);
      other.showInactive=()=>{other.testReady=true;};
      other.focus=()=>{};
      other.webContents.on("console-message",(_event,details)=>{
        if(details.level==="error") console.error("overlay",details.message);
      });
      overlays.push(other);
    });
    const c=win.webContents;
    c.setBackgroundThrottling(false);
    c.session.webRequest.onBeforeRequest({urls:["https://*/*","http://*/*"]},(_,done)=>done({cancel:true}));
    c.on("console-message",(_event,details)=>{
      if (details.level==="error" && !/ERR_BLOCKED_BY_CLIENT|api\.github\.com/.test(details.message))
        console.error("renderer",details.message);
    });
    const js=(fn,...args)=>c.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")",true);
    const click=selector=>js(s=>document.querySelector(s).click(),selector);
    const count=selector=>js(s=>document.querySelectorAll(s).length,selector);
    async function wait(fn,...args) {
      const until=Date.now()+7000;
      while (!await js(fn,...args)) {
        if (Date.now()>until) throw Error("UI timed out at "+fn+" "+JSON.stringify(args));
        await pause(40);
      }
    }
    const element=s=>wait(selector=>!!document.querySelector(selector),s);
    const chips=n=>wait(num=>document.querySelectorAll(".attachment-chip").length===num &&
      !document.querySelector(".attachment-loading"),n);
    const firstChat=async()=>{
      await element(".primary-thread .thread");
      await click(".primary-thread .thread");
      await element("#compose:not([hidden]) #addAttachment:not(:disabled)");
    };
    async function reload() {
      const loaded=once(c,"did-finish-load");
      c.reload();
      await loaded;
      await firstChat();
    }
    async function screenshot(name,contents=c) {
      const dir=process.env.UWA_ATTACHMENT_SCREENSHOTS;
      if (!dir) return;
      fs.mkdirSync(dir,{recursive:true});
      await pause(230);
      // A hidden overlay can still hold the previous compositor frame.
      // Wake painting and wait for a fresh snapshot without showing it.
      if (contents!==c) {
        contents.invalidate();
        await contents.capturePage(undefined,{stayHidden:true,stayAwake:true}).catch(()=>null);
        await pause(90);
      }
      const rendered=await contents.capturePage(undefined,{stayHidden:true,stayAwake:true}).catch(()=>null);
      if (!rendered) return;
      fs.writeFileSync(path.join(dir,name+".png"),rendered.toPNG());
    }
    async function crop() {
      overlays.length=0;
      await click("#captureScreen");
      const until=Date.now()+8000;
      while(overlays.length<2 || !overlays.every(w=>w.testReady)) {
        if(Date.now()>until) throw Error("Timed out waiting for capture overlays "+overlays.length);
        await pause(40);
      }
      assert.equal(await count(".attachment-screen,.attachment-crop"),0);
      assert.ok(!win.isVisible());
      return overlays.map(other=>{
        const doc=other.webContents;
        const run=expr=>doc.executeJavaScript(expr,true);
        return {win:other,doc,run,async until(expr){
          const end=Date.now()+4000;
          while(!await run(expr)){
            if(Date.now()>end) throw Error("Overlay timed out: "+expr+" "+await run("document.body.innerText"));
            await pause(30);
          }
        },async key(keyCode,modifiers=[]){
          for(const type of ["keyDown","keyUp"]) if(!doc.isDestroyed()) doc.sendInputEvent({type,keyCode,modifiers});
          await pause(60);
        }};
      });
    }
    async function checkPixels(expected){
      await chips(1);
      const id=await js(()=>document.querySelector(".attachment-chip").dataset.fileId);
      const {body}=await library.openStream({root:workspace},id);
      const chunks=[];
      for await(const chunk of body) chunks.push(chunk);
      const png=nativeImage.createFromBuffer(Buffer.concat(chunks));
      assert.deepEqual(png.getSize(),expected.getSize());
      assert.ok(png.toBitmap().equals(expected.toBitmap()),"only the exact selected pixels may reach the draft");
    }
    async function drag(view,x0,y0,x1,y1) {
      const move=[Math.round((x0+x1)/2),Math.round((y0+y1)/2)];
      for (const [type,x,y] of [["mouseDown",x0,y0],["mouseMove",...move],["mouseUp",x1,y1]]) {
        view.doc.sendInputEvent({type,x,y,button:"left",clickCount:1});
        await pause(45);
      }
    }
    async function dropMovie() {
      // Give Chromium an actual native File without touching the system
      // clipboard or pointer. The real preload resolves its path.
      await js(()=>{
        const input=document.createElement("input");
        input.type="file";input.id="fixture-native-file";input.hidden=true;
        document.body.append(input);
      });
      c.debugger.attach("1.3");
      try {
        const {root:doc}=await c.debugger.sendCommand("DOM.getDocument");
        const {nodeId}=await c.debugger.sendCommand("DOM.querySelector",{nodeId:doc.nodeId,selector:"#fixture-native-file"});
        await c.debugger.sendCommand("DOM.setFileInputFiles",{files:[movie],nodeId});
      } finally { c.debugger.detach(); }
      const shown=await js(()=>{
        const data=new DataTransfer();
        const input=document.querySelector("#fixture-native-file");
        data.items.add(input.files[0]);
        const team=document.querySelector("#team");
        const fire=type=>team.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:data}));
        fire("dragover");
        const visible=!document.querySelector(".attachment-dropzone").hidden;
        fire("drop");
        input.remove();
        return visible;
      });
      assert.ok(shown);
    }
    async function movieTest(selector) {
      await wait(s=>document.querySelector(s)?.readyState>0,selector);
      const info=await js(s=>{
        const v=document.querySelector(s);
        return [v.duration,v.videoWidth,v.videoHeight,v.controls,v.src];
      },selector);
      assert.ok(Math.abs(info[0]-3.2)<0.15);
      assert.deepEqual(info.slice(1,4),[320,180,true]);
      assert.match(info[4],/^uwa-media:\/\/local\/[0-9a-f]{48}$/);
      await js(s=>{document.querySelector(s).currentTime=1.25;},selector);
      await wait(s=>{const v=document.querySelector(s);return !v.seeking && Math.abs(v.currentTime-1.25)<0.15;},selector);
      await js(async s=>{await document.querySelector(s).play();},selector);
      await wait(s=>document.querySelector(s).currentTime>1.38,selector);
      await js(s=>document.querySelector(s).pause(),selector);
    }
    c.once("did-finish-load",async()=>{
      try {
        await firstChat();
        win.setContentSize(920,600);
        await js(()=>document.body.classList.remove("light"));
        const [screenOne]=await crop();
        assert.deepEqual(await screenOne.run("[innerWidth,innerHeight]"),[640,360]);
        screenOne.doc.sendInputEvent({type:"mouseMove",x:198,y:90});
        await screenOne.until("!document.getElementById('loupe').hidden");
        await screenshot("screen",screenOne.doc);
        await screenOne.key("Escape");
        await chips(0);
        assert.equal(captures,1);
        assert.ok(win.isVisible() && overlays.every(w=>w.isDestroyed()));
        const [primary,secondary]=await crop();
        await primary.key("A",[process.platform==="darwin"?"meta":"control"]);
        const dimensions="document.getElementById('dimensions').textContent";
        await primary.until(dimensions+".includes('640 × 360')");
        await drag(secondary,60,30,380,190);
        await secondary.until(dimensions+".includes('480 × 240')");
        await primary.until("document.getElementById('selection').hidden");
        await screenshot("multi",secondary.doc);
        await secondary.run("window.dispatchEvent(new MouseEvent('contextmenu'))");
        await chips(0);
        assert.equal(fs.existsSync(path.join(process.env.UWA_STATE_DIR,"attachments")),false);
        const [closed]=await crop();
        closed.win.close();
        await chips(0);
        assert.ok(win.isVisible() && overlays.every(w=>w.isDestroyed()));
        await crop();
        await reload();
        await chips(0);
        assert.ok(win.isVisible() && overlays.every(w=>w.isDestroyed()));
        const [,scaled]=await crop();
        await drag(scaled,100,50,410,260);
        await scaled.until(dimensions+".includes('465 × 315')");
        await scaled.run("document.getElementById('reset').click()");
        await scaled.until("document.getElementById('selection').hidden");
        await drag(scaled,80,40,480,280);
        await scaled.until(dimensions+".includes('600 × 360')");
        await scaled.key("Right");
        for(const type of ["mouseDown","mouseUp","mouseDown","mouseUp"])
          scaled.doc.sendInputEvent({type,x:190,y:110,button:"left",clickCount:2});
        await checkPixels(picture(1080,720).crop({x:121,y:60,width:600,height:360}));
        await click(".attachment-remove");
        await chips(0);
        const [box]=await crop();
        await drag(box,500,300,100,60);
        await box.until(dimensions+".includes('400 × 240')");
        await drag(box,300,150,325,165);
        await box.until("document.getElementById('selection').offsetLeft===125");
        await drag(box,525,315,535,320);
        await box.until(dimensions+".includes('410 × 245')");
        await drag(box,535,320,525,315);
        await box.key("Left");
        await box.until("document.getElementById('selection').offsetLeft===124");
        await screenshot("crop",box.doc);
        await box.key("Enter");
        await checkPixels(picture().crop({x:124,y:75,width:400,height:240}));
        await wait(()=>document.querySelector(".attachment-chip img")?.naturalWidth===400);
        assert.equal(captures,6);
        await click(".attachment-chip-main");
        await wait(()=>document.querySelector(".attachment-view img")?.naturalHeight===240);
        await click(".attachment-view [aria-label='查看原图']");
        await element(".attachment-view.actual-size");
        await click(".attachment-view .attachment-close");
        await click("#addAttachment");
        await chips(2);
        await dropMovie();
        await chips(3);
        const pasted=picture().toPNG().toString("base64");
        await js(data=>{
          const bytes=Uint8Array.from(atob(data),v=>v.charCodeAt(0));
          const clipboardData=new DataTransfer();
          clipboardData.items.add(new File([bytes],"粘贴.png",{type:"image/png"}));
          document.querySelector("#brief").dispatchEvent(new ClipboardEvent("paste",{clipboardData,bubbles:true,cancelable:true}));
        },pasted);
        await chips(4);
        await screenshot("draft");
        assert.ok(await js(()=>{
          const tray=document.querySelector(".attachment-tray");
          return tray.scrollWidth <= tray.clientWidth+1;
        }),"Four compact draft items fit without hiding the last removal button");
        const signature=()=>js(()=>[...document.querySelectorAll(".attachment-chip")].map(e=>e.dataset.fileId));
        const before=await signature();
        await click(".bot-card .newThread");
        await element("#soloEngine");
        await chips(0);
        await firstChat();
        await chips(4);
        assert.deepEqual(await signature(),before);
        await reload();
        await chips(4);
        await js(()=>document.body.classList.remove("light"));
        assert.deepEqual(await signature(),before);
        assert.equal(await js(()=>document.querySelector("#dispatch").getAttribute("aria-disabled")),"false");
        await click("#dispatch");
        await chips(0);
        await element(".msg.user .attachment-card.movie video");
        assert.equal(runs.length,1);
        assert.deepEqual(runs[0].q.attachments.map(a=>a.source),["screenshot","picker","drop","paste"]);
        assert.equal(runs[0].q.primaryInput,"请查看附件");
        assert.equal(runs[0].input.args.filter(s=>s==="--image").length,2);
        assert.equal(await count(".msg.user .attachment-card"),4);
        pickSelection=[note];
        await click("#addAttachment");
        await chips(1);
        const second=await signature();
        await click("#dispatch");
        await chips(0);
        await element("[data-queue-action=withdraw]:not(:disabled)");
        assert.match(await js(()=>document.querySelector("#sendQueue").textContent),/1 个附件/);
        await click("[data-queue-action=withdraw]:not(:disabled)");
        await chips(1);
        assert.deepEqual(await signature(),second);
        assert.equal(await js(()=>document.querySelector("#brief").value),"",
          "Withdrawing a file-only message must preserve the empty text draft");
        await click(".attachment-remove");
        await chips(0);
        await runs[0].complete();
        await element(".msg.reply .attachment-card.movie video");
        assert.equal(await count(".msg.reply .attachment-card"),3);
        assert.ok(!await js(()=>document.querySelector(".msg.reply").textContent.includes("uwa-files")));
        await js(()=>document.querySelector(".msg.reply video").scrollIntoView({block:"center"}));
        await movieTest(".msg.reply video");
        await screenshot("inline");
        assert.ok(await js(()=>{
          const cards=document.querySelectorAll(".msg.reply .attachment-gallery .attachment-card");
          const [image,video]=[...cards].map(card=>card.getBoundingClientRect());
          return Math.abs(image.top-video.top)<1 && Math.abs(image.height-video.height)<1;
        }),"Mixed gallery should align at minimum desktop width");
        await click(".msg.reply [aria-label='放大播放 演示.mp4']");
        await movieTest(".attachment-view video");
        await screenshot("movie");
        await click(".attachment-view .attachment-save");
        await element(".attachment-view .attachment-save[title='已保存']");
        assert.equal(downloads,1);
        assert.deepEqual(fs.readFileSync(download),fs.readFileSync(movie));
        await click(".attachment-view .attachment-close");
        await wait(()=>document.querySelector(".msg.reply video").paused);
        await js(()=>document.body.classList.add("light"));
        await screenshot("light-inline");
        const [shot]=await crop();
        await shot.key("A",[process.platform==="darwin"?"meta":"control"]);
        await screenshot("light-crop",shot.doc);
        await shot.run("document.getElementById('cancel').click()");
        await chips(0);
        pickSelection=[longName,broken,note,longName,note,longName,note,longName];
        await click("#addAttachment");
        await chips(8);
        await element("#addAttachment:disabled");
        await screenshot("light-overflow");
        assert.ok(await js(()=>{
          const tray=document.querySelector(".attachment-tray");
          const last=tray.lastElementChild.getBoundingClientRect();
          return tray.scrollWidth>tray.clientWidth && last.right<=tray.getBoundingClientRect().right+1;
        }),"Newest attachment should be visible");
        await click(".attachment-chip-main[title='无法解码.mp4']");
        await element(".attachment-view .attachment-error");
        await element(".attachment-view .attachment-save");
        await screenshot("light-error");
        await click(".attachment-view .attachment-close");
        await js(()=>{while(document.querySelector(".attachment-remove")) document.querySelector(".attachment-remove").click();});
        await chips(0);
        win.setContentSize(1280,800);
        await js(()=>document.body.classList.remove("light"));
        await screenshot("wide");
        await reload();
        await element(".msg.reply .attachment-card.movie video");
        assert.equal(await count(".msg.user .attachment-card"),4);
        assert.equal(await count(".msg.reply .attachment-card"),3);
        assert.equal(runs.length,1);
        assert.equal(await count(".attachment-error"),0);
        await js(()=>document.querySelector(".msg.reply video").scrollIntoView({block:"center"}));
        await movieTest(".msg.reply video");
        console.log("PASS attachments, capture cancel & crop, native picker/drop, paste, scoped drafts, queue withdrawal, bot delivery, MP4 playback & seek, download and renderer reload");
        clearTimeout(timeout);
        app.exit(0);
      } catch (error) {
        console.error(error);
        console.error(await js(()=>({
          text:document.body.innerText.slice(-1100),
          video:[...document.querySelectorAll("video")].map(v=>[v.src,v.currentSrc,v.readyState,v.error?.message,v.getBoundingClientRect().toJSON()]),
          visibility: document.visibilityState,
        })).catch(()=>null));
        await screenshot("failure").catch(()=>{});
        app.exit(1);
      }
    });
  });
  require("../main.cjs");
}
