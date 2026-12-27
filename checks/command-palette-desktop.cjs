// npm run build && node checks/command-palette-desktop.cjs
// Optional UWA_PALETTE_SCREENSHOTS stores only the disposable test window.
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const path=require("node:path");
const os=require("node:os");
const fs=require("node:fs");
const {pathToFileURL}=require("node:url");
const {setTimeout:pause}=require("node:timers/promises");

if(process.versions.electron)desktop();
else {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-palette-")));
  try {
    const data=path.join(root,"ui");
    fs.mkdirSync(data);
    const env={...process.env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
      XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root,UWA_PALETTE_TEST:root,UWA_STATE_DIR:path.join(root,"state")};
    for(const key of ["ELECTRON_RUN_AS_NODE","UWA_BOT_TOKEN","UWA_EXPECTED_RUNTIME","UWA_EXPECTED_NODE"])delete env[key];
    const child=spawnSync(require("electron"),[__filename,"--user-data-dir="+data],
      {env,windowsHide:true,encoding:"utf8",timeout:90000});
    assert.ifError(child.error);
    assert.equal(child.status,0,child.stderr+child.stdout);
    assert.match(child.stdout,/PASS palette/);
    console.log(child.stdout.trim());
  } finally {fs.rmSync(root,{recursive:true,force:true,maxRetries:12,retryDelay:100});}
}

async function wait(test,label) {
  const until=Date.now()+8000;
  while(!await test()) {
    if(Date.now()>until)throw Error("Timeout waiting for "+label);
    await pause(30);
  }
}
function controls(c) {
  const js=(fn,...args)=>c.executeJavaScript("("+fn.toString()+")(..."+JSON.stringify(args)+")",true);
  const has=s=>js(s=>!!document.querySelector(s),s);
  const element=s=>wait(()=>has(s),s);
  const click=s=>js(s=>document.querySelector(s).click(),s);
  const mode=name=>element('.command-palette[open][data-mode="'+name+'"]');
  const closed=()=>wait(async()=>!(await has(".command-palette[open]")),"closed palette");
  const type=value=>js(value=>{
    const input=document.querySelector(".command-query input");
    input.value=value;
    input.dispatchEvent(new InputEvent("input",{bubbles:true}));
  },value);
  const key=(name,extra={})=>js((key,extra)=>{
    const target=document.activeElement;
    const dispatch=type=>target.dispatchEvent(new KeyboardEvent(type,{bubbles:true,cancelable:true,key,...extra}));
    const handled=!dispatch("keydown");
    dispatch("keyup");
    return handled;
  },name,extra);
  const selected=()=>js(()=>document.querySelector(".command-result[aria-selected=true] .command-name")?.textContent);
  const first=text=>wait(async()=>await selected()===text,"selected "+text);
  return {js,has,element,click,mode,closed,type,key,selected,first};
}

// A second window exercises the palette module with controllable, reordered
// promises. The real desktop test above exercises the packaged entry point.
async function historyFixture(root) {
  const {BrowserWindow}=require("electron");
  const win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,
    contextIsolation:true,nodeIntegration:false,sandbox:true}});
  const page=path.join(root,"history.html");
  fs.writeFileSync(page,"<!doctype html><meta charset=utf-8><body></body>");
  await win.loadFile(page);
  const c=win.webContents;
  const {js,key,type,mode,closed,first,has,selected,click}=controls(c);
  await js(async url=>{
    const {installPalette}=await import(url);
    window.uwa={mac:false};
    window.calls=[];window.runs=[];window.warnings=[];
    const current={root:"fixture"};
    window.palette=installPalette({
      icon:()=>document.createElement("i"),project:()=>current,workspace:p=>p.root,
      index:async()=>({files:[]}),items:()=>[],notice:message=>warnings.push(message),
      searchHistory:(_p,q,limit,signal,mode)=>new Promise((resolve,reject)=>{
        calls.push({q,mode,limit,signal,reject,finish:(results=[q])=>resolve(results.map(name=>({
          id:"message:"+name,name,group:"消息",run:()=>runs.push(name),
        })))});
      }),
    });
    palette.open("#");
  },pathToFileURL(path.resolve(__dirname,"../command-palette.js")).href);
  await mode("history");
  await js(()=>{
    const input=document.querySelector(".command-query input");
    for(const value of ["试","试用","试用搜索"]){
      input.value=value;
      input.dispatchEvent(new InputEvent("input",{bubbles:true}));
    }
  });
  await type("甲");
  await key("Enter");
  await wait(()=>js(()=>calls.length===1 && calls[0].q==="甲"),"history coalesces fast input");
  await type("乙");
  await wait(()=>js(()=>calls.length===2),"second history query");
  assert.ok(await js(()=>calls[0].signal.aborted));
  await js(()=>calls[1].finish(["乙","乙二"]));
  await first("乙");
  await key("PageUp");
  assert.equal(await selected(),"乙");
  await key("PageDown");
  await first("乙二");
  await js(()=>calls[0].finish(["迟到的甲"]));
  await pause(50);
  assert.equal(await selected(),"乙二");
  assert.deepEqual(await js(()=>runs),[]);
  await key("Enter");
  await closed();
  await js(()=>palette.open());
  await type("重复");
  await key("Tab",{shiftKey:true});
  await mode("history");
  await wait(()=>js(()=>calls.at(-1)?.mode==="history"),"switched to full history");
  assert.deepEqual(await js(()=>calls.slice(-2).map(x=>[x.q,x.mode,x.signal.aborted])),
    [["重复","all",true],["重复","history",false]]);
  await key("Enter");
  await js(()=>calls.at(-1).finish(["完整会话"]));
  await closed();
  assert.deepEqual(await js(()=>runs),["乙二","完整会话"]);
  await js(()=>palette.open("#"));
  await type("失败");
  await wait(()=>js(()=>calls.at(-1)?.q==="失败"),"failed query started");
  await js(()=>calls.at(-1).reject(Error("fixture interruption")));
  await wait(()=>js(()=>document.querySelector(".command-empty")?.textContent.includes("会话搜索暂不可用")),"history error");
  await type("未完成");
  await key("Enter");
  await wait(()=>js(()=>calls.at(-1)?.q==="未完成"),"unfinished history started");
  await click(".command-escape");
  await closed();
  await wait(()=>js(()=>calls.at(-1).signal.aborted),"cancel history on close");
  await js(()=>calls.at(-1).finish());
  assert.equal(await has(".command-palette[open]"),false);
  assert.deepEqual(await js(()=>runs),["乙二","完整会话"]);
  win.destroy();
}

function seedHistory(root) {
  const {DatabaseSync}=require("node:sqlite");
  const {service}=require("../service.cjs");
  const folder=path.join(root,".uwa","workspace");
  fs.mkdirSync(folder,{recursive:true});
  const bot=service("bot.create",{name:"Milo",agent:"codex"});
  const session=service("primary.ensure",{root:folder,botId:bot.id});
  const db=new DatabaseSync(path.join(root,"state","state.sqlite"));
  const examples=[
    "在手机尺寸下复核导航的间距，确认预览反馈已同步回主会话。",
    "补充预览反馈的截图，标出侧栏边界、按钮对齐和长文本折行。接下来请按验收清单逐项检查，确保缩放后完整显示。",
    "将深浅主题的预览反馈合并到本周的发布说明。",
  ];
  try {
    db.exec("BEGIN IMMEDIATE");
    const task=db.prepare("INSERT INTO tasks(id,botId,agent,origin,root,sessionId,state,started,updated) "+
      "VALUES (?,?,'codex','cli',?,?,'completed',?,?)");
    const input=db.prepare("INSERT INTO primary_inputs VALUES (?,?)");
    const reply=db.prepare("INSERT INTO task_events(taskId,time,event) VALUES (?,?,?)");
    const start=Date.now()-180000;
    for(let i=0;i<125;i++) {
      const id="palette-turn-"+i,at=start+i*1000;
      task.run(id,bot.id,session.root,session.id,at,at+100);
      input.run(id,examples[i] || "校验第 "+i+" 项操作");
      reply.run(id,at+100,JSON.stringify({text:"已确认第 "+i+" 项",done:true}));
    }
    db.exec("COMMIT");
  } finally {db.close();}
}

function desktop() {
  const {app}=require("electron");
  const root=process.env.UWA_PALETTE_TEST;
  assert.ok(root && process.env.UWA_STATE_DIR===path.join(root,"state"));
  app.setPath("home",root);app.setPath("appData",root);app.setPath("userData",path.join(root,"ui"));
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-features","CalculateNativeWinOcclusion");
  app.disableHardwareAcceleration();
  seedHistory(root);
  const backend=require("../backend.cjs"),actual=backend.request;
  const reads=[],requests=[],cancels=[];
  const files=["src/CommandPalette.ts","src/CommandPalette.spec.ts","docs/命令面板.md",
    "test/command-palette.test.ts","src/command-palette.ts","docs/commands.md",
    "src/components/search/CommandPalette.css","src/components/search/CommandList.ts","src/components/search/CommandFilter.ts",
    "src/components/search/CommandShortcut.ts","docs/快速打开与命令面板的键盘操作指南.md"];
  for(let i=0;i<49989;i++)files.push("features/"+i+"/index.ts");
  backend.request=q=>{
    if(q.op==="info")return {root:q.root,head:"",repository:false,agents:[]};
    if(q.op==="engine.inspect")return {agent:q.agent,version:null,path:null,source:"missing"};
    if(q.op.startsWith("engine."))throw Error("Unexpected engine request");
    if(q.op==="fileIndex")return new Promise(resolve=>requests.push({channel:q.channel,resolve}));
    if(q.op==="cancelSearch"){cancels.push(q.channel);return;}
    if(q.op==="read"){
      reads.push(q.path);
      assert.ok(files.includes(q.path));
      return {version:"fixture",body:Array.from({length:70},(_,i)=>"// UI fixture line "+(i+1)).join("\n")};
    }
    return actual(q);
  };
  const timer=setTimeout(()=>{console.error("Palette desktop timeout");app.exit(2);},80000);
  app.once("browser-window-created",(_,win)=>{
    win.setFocusable(false);
    win.setPosition(-16000,-16000);
    const c=win.webContents;
    c.setBackgroundThrottling(false);
    c.session.webRequest.onBeforeRequest({urls:["https://*/*","http://*/*"]},(_,done)=>done({cancel:true}));
    const {js,has,click,element,key,type,closed,mode,first,selected}=controls(c);
    const shot=async name=>{
      const dir=process.env.UWA_PALETTE_SCREENSHOTS;
      if(!dir)return;
      fs.mkdirSync(dir,{recursive:true});
      await pause(230);
      const image=await c.capturePage();
      assert.ok(!image.isEmpty());
      fs.writeFileSync(path.join(dir,name+".png"),image.toPNG());
    };
    const listCheck=()=>js(()=>{
      const dialog=document.querySelector(".command-palette");
      const input=dialog.querySelector("input"),selected=document.getElementById(input.getAttribute("aria-activedescendant"));
      const box=dialog.getBoundingClientRect();
      const list=dialog.querySelector(".command-list"),view=list.getBoundingClientRect();
      const active=selected?.getBoundingClientRect();
      return dialog.open && box.top>=0 && box.bottom<=innerHeight && box.left>=0 && box.right<=innerWidth &&
        list.scrollWidth===list.clientWidth && document.activeElement===input &&
        selected?.getAttribute("aria-selected")==="true" && active.top>=view.top-1 && active.bottom<=view.bottom+1;
    });
    c.once("did-finish-load",async()=>{
      try{
        await element("#team:not([hidden])");
        win.setContentSize(1120,740);
        await js(()=>document.body.classList.remove("light"));
        assert.ok(await key("P",{ctrlKey:true,shiftKey:true}));
        await mode("commands");
        assert.equal(requests.length,0);
        assert.ok(await listCheck());
        await shot("commands-dark");
        await type("管理引擎");
        await first("管理引擎与检查更新");
        await key("Enter");
        await closed();
        await element(".engine-manager[open]");
        await key("p",{ctrlKey:true});
        c.send("action","commands");
        await pause(90);
        assert.equal(await has(".command-palette[open]"),false);
        await click(".engine-manager .engine-close");
        await key("p",{ctrlKey:true});
        await mode("all");
        await wait(()=>requests.length===1,"first index request");
        await type("/src\\CommandPalette.ts:21:7");
        await key("Enter");
        assert.ok(await has(".command-list[aria-busy=true]"));
        await js(()=>{
          document.querySelector(".command-palette").close();
          document.querySelector("#quickOpen").click();
        });
        await wait(()=>requests.length===2 && cancels.includes(requests[0].channel),"cancel stale index");
        requests[0].resolve({files:["stale.ts"]});
        await type(">无匹配项");
        await mode("commands");
        assert.equal(await js(()=>document.querySelector(".command-empty div").textContent),"没有找到匹配项");
        await type("/src\\CommandPalette.ts:21:7");
        await mode("files");
        await key("Enter");
        assert.equal(reads.length,0);
        requests[1].resolve({files});
        await closed();
        await element(".ace_editor");
        await wait(()=>js(()=>document.querySelector(".ace_editor").env?.editor.getCursorPosition().row===20),"line 21");
        assert.equal(await js(()=>document.querySelector(".ace_editor").env.editor.getCursorPosition().column),6);
        assert.deepEqual(reads,["src/CommandPalette.ts"]);
        c.send("action","commands");
        await mode("commands");
        await type("设置");
        await first("打开设置");
        await js(()=>{
          const i=document.querySelector(".command-query input");
          i.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
          i.value="zhong";
          i.dispatchEvent(new InputEvent("input",{isComposing:true,bubbles:true}));
        });
        assert.equal(await key("Enter",{isComposing:true}),false);
        await key("p",{ctrlKey:true});
        assert.equal(await selected(),"打开设置");
        await js(()=>{
          const i=document.querySelector(".command-query input");
          i.value="终端";
          i.dispatchEvent(new CompositionEvent("compositionend",{data:"终端",bubbles:true}));
        });
        await key("Enter");
        await mode("commands");
        await first("打开终端");
        await key("Enter",{repeat:true});
        await mode("commands");
        await key("Tab",{shiftKey:true});
        await mode("files");
        await type("Command");
        await first("CommandPalette.ts");
        await key("PageDown");
        assert.ok(await listCheck());
        await shot("files-dark");
        await type("CommandPalette.ts:7:3");
        await key("Enter");
        await closed();
        await wait(()=>js(()=>document.querySelector(".ace_editor").env.editor.getCursorPosition().row===6),"new line");
        assert.equal(reads.length,1);
        await js(()=>document.body.classList.add("light"));
        win.setContentSize(920,600);
        await click("#quickOpen");
        await mode("all");
        await first("CommandPalette.ts");
        await shot("recent-light");
        await type("/命令");
        await first("命令面板.md");
        await key("PageUp");
        assert.ok(await listCheck());
        await shot("files-light");
        await type("/no-such-entry");
        await element(".command-empty");
        await shot("empty-light");
        await click(".command-clear");
        await key("Backspace");
        await mode("all");
        await click(".command-escape");
        await closed();
        assert.deepEqual(reads,["src/CommandPalette.ts"]);
        await click("#quickOpen");
        await type("#预览反馈");
        await mode("history");
        await wait(()=>js(()=>document.querySelectorAll(".command-message").length===3),"third page of primary history");
        assert.ok(await listCheck());
        await key("ArrowDown");
        assert.ok(await listCheck());
        await shot("messages-light");
        await key("Enter");
        await closed();
        await wait(()=>js(()=>document.querySelector(".msg.located")?.innerText.includes("补充预览反馈的截图")),"exact message");
        await historyFixture(root);
        clearTimeout(timer);
        console.log("PASS palette scope shortcuts, modal focus, IME, delayed index, cancellation, file cursor, history ordering and theme layout");
        app.exit(0);
      }catch(error){
        console.error(error);
        console.error(await js(()=>document.querySelector(".command-palette")?.innerText.slice(0,850)).catch(()=>null));
        await shot("failure").catch(()=>{});
        app.exit(1);
      }
    });
  });
  require("../main.cjs");
}
