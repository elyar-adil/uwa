// npm run build && node checks/mobile-desktop.cjs
// Isolated Electron userData, service database and workspace. Real browser
// settings + IPC + HTTP bridge and queue, with a fully local provider double.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const os=require("node:os");
const {spawnSync}=require("node:child_process");
const {setTimeout:pause}=require("node:timers/promises");

if (process.versions.electron) {
  try {desktop();}
  catch(error) {console.error(error);require("electron").app.exit(1);}
}
else {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-mobile-ui-"));
  try {
    const ui=path.join(root,"ui");
    fs.mkdirSync(ui);
    const env={...process.env,UWA_PHONE_FIXTURE:root,HOME:root,USERPROFILE:root,
      APPDATA:root,LOCALAPPDATA:root,XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root,
      UWA_STATE_DIR:path.join(root,"state")};
    for (const name of ["ELECTRON_RUN_AS_NODE","UWA_EXPECTED_RUNTIME","UWA_EXPECTED_NODE","UWA_BOT_TOKEN"])
      delete env[name];
    const proc=spawnSync(require("electron"),[__filename,"--user-data-dir="+ui],
      {env,encoding:"utf8",windowsHide:true,timeout:150000});
    if (proc.error) {console.error(proc.stderr,proc.stdout);throw proc.error;}
    assert.equal(proc.status,0,proc.stderr+proc.stdout);
    assert.match(proc.stdout,/PASS mobile/);
    console.log(proc.stdout.trim());
  } finally {
    fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:150});
  }
}

function desktop() {
  const {app,nativeImage}=require("electron");
  const root=process.env.UWA_PHONE_FIXTURE;
  if (!root || process.env.UWA_STATE_DIR!==path.join(root,"state") ||
      !root.startsWith(path.join(os.tmpdir(),"uwa-mobile-ui-")))
    throw Error("Use node checks/mobile-desktop.cjs to prepare the isolated profile");
  app.setPath("home",root);
  app.setPath("appData",root);
  app.setPath("userData",path.join(root,"ui"));
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-features","CalculateNativeWinOcclusion");
  app.disableHardwareAcceleration();
  const workspace=path.join(root,".uwa","workspace");
  fs.mkdirSync(workspace,{recursive:true});
  const backend=require("../backend.cjs");
  const request=backend.request;
  backend.request=q=>q.op==="info" ? {root:workspace,agents:["codex"],head:"",repository:false} : request(q);
  const mobile=require("../mobile.cjs"),tunnel=require("../mobile-tunnel.cjs");
  const noNetwork=()=>{throw Error("No public tunnels in UI tests");};
  tunnel.quick=tunnel.install=noNetwork;
  tunnel.component=()=>({available:true,canInstall:false,version:"demo"});
  const {service,trackedRun}=require("../service.cjs");
  service("bot.create",{name:"手机助手",agent:"codex",inboxRoot:workspace});
  const entries=[];
  const library=require("../attachments.cjs");
  const video=fs.readFileSync(path.join(__dirname,"attachments-preview.mp4"));
  const picture=fs.readFileSync(path.join(__dirname,"..","mobile","icon-192.png"));
  require("../daemon-client.cjs").open=(q,emit)=>trackedRun(q,emit,(request,send)=>{
    const delivery=library.delivery(request);
    const forward=delivery.observe(send);
    const entry={request,stopped:false,async complete(text) {
      forward({text});
      await forward({done:true,exitCode:0});
    }};
    entries.push(entry);
    setImmediate(()=>forward({session:"phone-fixture"}));
    return {kill:()=>{entry.stopped=true;forward({done:true,error:"cancelled"});}};
  });
  const timeout=setTimeout(()=>{console.error("mobile desktop timeout");app.exit(2);},135000);
  const fixedOrigin="https://phone.example.invalid";
  let cookie,port;
  async function post(resource,data,headers={}) {
    const body=Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data));
    return new Promise((resolve,reject)=>{
      const req=http.request({
        method:"POST",host:"127.0.0.1",port,agent:false,path:"/api/"+resource,
        headers:{host:new URL(fixedOrigin).host,origin:fixedOrigin,"x-forwarded-proto":"https",
          "x-uwa-mobile":"1","user-agent":"Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)",
          "content-length":body.length,"content-type":Buffer.isBuffer(data)?"application/octet-stream":"application/json",
          ...(cookie?{cookie}:{}),...headers},
      },res=>{
        const chunks=[];
        res.on("data",chunk=>chunks.push(chunk));
        res.once("error",reject);
        res.on("end",()=>{
          const result=JSON.parse(Buffer.concat(chunks).toString());
          if (res.statusCode!==200) return reject(Object.assign(Error(resource+" "+res.statusCode+" "+result.error),{status:res.statusCode}));
          if (res.headers["set-cookie"]) cookie=res.headers["set-cookie"][0].split(";")[0];
          resolve(result);
        });
      });
      req.setTimeout(20_000,()=>req.destroy(Error("Local test request timeout")));
      req.once("error",reject);req.end(body);
    });
  }
  const waitFor=async (condition,label)=>{
    const end=Date.now()+15000;
    while (!await condition()) {
      if (Date.now()>end) throw Error("Timed out: "+label);
      await pause(70);
    }
  };
  app.once("browser-window-created",(_,win)=>{
    win.setFocusable(false);
    win.setPosition(-16000,-16000);
    const page=win.webContents;
    page.setBackgroundThrottling(false);
    page.session.webRequest.onBeforeRequest({urls:["https://*/*","http://*/*"]},(_,done)=>done({cancel:true}));
    const errors=[];
    page.on("console-message",(_event,details)=>{
      if (details.level==="error" && !/ERR_BLOCKED_BY_CLIENT|api\.github\.com/.test(details.message))
        errors.push(details.message);
    });
    const evaluate=(fn,...args)=>page.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")",true);
    const wait=(fn,...args)=>waitFor(()=>evaluate(fn,...args),fn.toString()+" "+args.join());
    const show=selector=>wait(s=>!!document.querySelector(s)?.getClientRects()?.length,selector);
    const click=selector=>evaluate(s=>document.querySelector(s).click(),selector);
    async function shot(name) {
      await evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      await pause(230);
      const overflow=await evaluate(()=>[...document.querySelectorAll(
        "dialog.preferences,#mobile-settings,#mobile-settings button,.phone-actions,.phone-pair-body,.phone-device"
      )].filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1)
        .map(n=>[n.id,n.className,n.scrollWidth,n.clientWidth]));
      const out=process.env.UWA_MOBILE_SCREENSHOTS;
      if (!out) return assert.deepEqual(overflow,[],name);
      fs.mkdirSync(out,{recursive:true});
      const box=await evaluate(()=>{
        const r=document.querySelector("dialog.preferences")?.getBoundingClientRect();
        return r?.width ? [r.left,r.top,r.width,r.height] : null;
      });
      const area=box && {x:Math.round(box[0]),y:Math.round(box[1]),width:Math.round(box[2]),height:Math.round(box[3])};
      const rendered=await page.capturePage(area||undefined);
      fs.writeFileSync(path.join(out,name+".png"),rendered.toPNG());
      assert.deepEqual(overflow,[],name);
    }
    page.once("did-finish-load",async()=>{
      try {
        const probe=http.createServer();
        await new Promise(resolve=>probe.listen(0,"127.0.0.1",resolve));
        port=probe.address().port;
        await new Promise(resolve=>probe.close(resolve));
        await show(".primary-thread .thread");
        await click(".primary-thread .thread");
        await show("#compose:not([hidden])");
        assert.equal((await mobile.desktop("status")).active,false);
        win.setContentSize(920,600);
        await evaluate(()=>document.body.classList.remove("light"));
        await click("#settings");
        await show("dialog.preferences[open]");
        await click("[aria-controls=mobile-settings]");
        await show("#mobile-settings .phone-setup");
        assert.equal(await evaluate(()=>document.querySelector(".phone-perm input").checked),false);
        await shot("settings-dark");
        await click("#mobile-settings button.primary");
        await show(".owner-confirm[open]");
        assert.equal((await mobile.desktop("status")).active,false);
        await click(".owner-confirm [data-decision=cancel]");
        await pause(120);
        assert.equal((await mobile.desktop("status")).active,false);
        assert.equal(await evaluate(()=>document.querySelector(".phone-indicator").hidden),true);
        await click(".phone-mode button:last-child");
        await show(".phone-fixed input");
        await evaluate((origin,port)=>{
          document.querySelector(".phone-fixed input[type=url]").value=origin;
          const node=document.querySelector(".phone-fixed input[type=number]");
          node.value=port;node.dispatchEvent(new Event("input",{bubbles:true}));
        },fixedOrigin,port);
        await click(".phone-perm input");
        await shot("fixed-dark");
        await click("#mobile-settings button.primary");
        await wait(()=>/^\d{5} \d{5}$/.test(document.querySelector(".phone-code")?.innerText || ""));
        const firstCode=await evaluate(()=>document.querySelector(".phone-code").innerText.replace(" ",""));
        await shot("qr-dark");
        assert.equal(await evaluate(()=>document.querySelector(".phone-indicator").hidden),false);
        await click("[aria-controls=general-settings]");
        await waitFor(async()=>!(await mobile.desktop("status")).expires,"invalidate hidden QR");
        await assert.rejects(post("pair",{token:firstCode}),e=>e.status===401);
        await click("[aria-controls=mobile-settings]");
        await show("#mobile-settings .phone-actions button:last-child");
        await click("#mobile-settings .phone-actions button:last-child");
        await wait(()=>/^\d{5} \d{5}$/.test(document.querySelector(".phone-code")?.innerText || ""));
        await evaluate(()=>document.body.classList.add("light"));
        win.setContentSize(1300,830);
        await shot("qr-light");
        const png=await evaluate(()=>document.querySelector(".phone-pair canvas").toDataURL());
        const qr=nativeImage.createFromDataURL(png);
        globalThis.self={};
        await import("../mobile/vendor/jsQR.js");
        const {width,height}=qr.getSize();
        const result=self.jsQR(new Uint8ClampedArray(qr.toBitmap()),width,height);
        assert(result,"Expected a decodable QR canvas");
        const address=new URL(result.data);
        assert.equal(address.origin,fixedOrigin);
        await post("pair",{token:address.hash.slice(5)});
        await show(".phone-device");
        await shot("device-light");
        await click("[aria-label='关闭设置']");
        const dashboard=()=>post("home",{view:"sessions",page:0,search:""});
        const home=await dashboard();
        assert.equal(home.write,true);
        const thread=home.items.find(row=>row.type==="主会话" && row.name==="手机助手");
        assert(thread);
        const id=thread.id;
        const chat=()=>post("chat",{id});
        const raw=(name,data)=>post("upload",data,{"x-uwa-name":encodeURIComponent(name),"x-uwa-group":id});
        const photo=await raw("截图.png",picture),movie=await raw("视频.mp4",video);
        assert.equal(photo.type,"image/png");
        assert.equal(movie.type,"video/mp4");
        const message={id,requestId:"1".repeat(32),text:"请核对附件并给出建议",attachments:[photo.id,movie.id]};
        assert.deepEqual(await post("send",message),{queued:true});
        assert.deepEqual(await post("send",message),{queued:true});
        await waitFor(()=>entries.length===1,"exactly one admitted request");
        assert.deepEqual(entries[0].request.attachments.map(a=>a.id),message.attachments);
        await entries[0].complete('有两种方案。\n\x60\x60\x60uwa-question\n'+JSON.stringify({
          question:"选择一个版本",options:[{label:"简洁版",recommended:true},{label:"完整版"}],allowText:true,
        })+'\n\x60\x60\x60');
        await show(".decision-card");
        const received=await chat();
        const question=received.choices[0];
        assert.equal(question.question,"选择一个版本");
        assert.equal(received.messages.find(m=>m.role==="user").files.length,2);
        assert.equal(received.messages.filter(m=>m.role==="user").length,1);
        assert.deepEqual(await post("send",{id,requestId:"2".repeat(32),text:"",attachments:[],
          choice:{id:question.id,selected:[1],text:"先发给测试组。"}}),{queued:true});
        await waitFor(()=>entries.length===2,"explicit phone decision");
        const running=await chat();
        assert.equal(running.choices.length,0);
        assert.match(running.messages.filter(m=>m.role==="user").at(-1).body,/我选择 完整版\n先发给测试组/);
        assert.ok(running.run);
        await post("stop",{id,run:running.run,requestId:"3".repeat(32)});
        await waitFor(()=>entries[1].stopped,"stop exact desktop provider");
        await click("#settings");
        await show(".phone-device button");
        await click(".phone-device button");
        await show(".owner-confirm[open]");
        await click(".owner-confirm [data-decision=cancel]");
        await wait(()=>!document.querySelector(".owner-confirm"));
        assert.equal((await dashboard()).write,true);
        await click(".phone-device button");
        await show(".owner-confirm[open]");
        await click(".owner-confirm [data-decision=confirm]");
        await waitFor(async()=>!(await mobile.desktop("status")).devices.length,"desktop revoke");
        await assert.rejects(dashboard(),e=>e.status===401);
        await click("#mobile-settings .phone-actions .danger");
        await waitFor(async()=>!(await mobile.desktop("status")).active,"desktop stop");
        assert.equal(errors.length,0,errors.join("\n"));
        clearTimeout(timeout);
        console.log("PASS mobile desktop settings, QR pixels, local IPC, phone to durable queue, choice, MP4, stop and revoke");
        app.exit(0);
      } catch (error) {
        console.error(error,errors);
        console.error(await evaluate(()=>document.body.innerText.slice(-950)).catch(()=>null));
        await shot("failure").catch(()=>{});
        mobile.shutdown();
        app.exit(1);
      }
    });
  });
  require("../main.cjs");
}
