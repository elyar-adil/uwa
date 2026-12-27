// Exercise the real startup path with a task admitted by the local service.
const assert=require("node:assert/strict");
const path=require("node:path");
const os=require("node:os");
const fs=require("node:fs");
const {spawnSync}=require("node:child_process");
if(!process.versions.electron){
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-task-open-")));
  try{
    const ui=path.join(dir,"ui"),repo=path.join(dir,"my workspace");
    fs.mkdirSync(ui);
    fs.mkdirSync(repo);
    const env={...process.env,HOME:dir,USERPROFILE:dir,APPDATA:dir,LOCALAPPDATA:dir,
      XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,UWA_STATE_DIR:path.join(dir,"state")};
    for(const k of ["ELECTRON_RUN_AS_NODE","UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME","UWA_BOT_TOKEN"])
      delete env[k];
    const init=spawnSync(process.execPath,["-e",[
      'const {service,trackedRun}=require("./service.cjs");',
      'const root=process.argv[1],botId=service("bot.create",{name:"Luna",agent:"opencode"}).id;',
      'service("bot.create",{name:"Aria",agent:"codex"});',
      'const sessionId=service("primary.ensure",{botId,root}).id;',
      'const task=trackedRun({root,botId,agent:"codex",model:"test-model",effort:"xhigh",origin:"cli",sessionId,primary:true,primaryInput:"移交项目",prompt:"PRIVATE-INPUT"},()=>{},(q,emit)=>{',
      'emit({activityPlan:{title:"移交项目"}});emit({progress:"已定位入口"});emit({text:"已接手"});emit({done:true});});',
      'console.log(task.id);',
    ].join("\n"),repo],{cwd:path.join(__dirname,".."),env,encoding:"utf8",windowsHide:true});
    assert.equal(init.status,0,init.stderr);
    const id=init.stdout.trim();
    for(const target of [id,"invalid"]){
      const child=spawnSync(require("electron"),[__filename,"--user-data-dir="+ui,"--uwa-task="+target],
        {env,encoding:"utf8",timeout:40000,windowsHide:true});
      assert.ifError(child.error);
      assert.equal(child.status,0,child.stderr+child.stdout);
      assert.match(child.stdout,/PASS/);
      console.log(child.stdout.trim());
    }
  }finally{ fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:150}); }
}else{
  const {app}=require("electron");
  const dir=process.env.HOME;
  assert.equal(process.env.UWA_STATE_DIR,path.join(dir,"state"));
  app.setPath("home",dir);app.setPath("appData",dir);app.setPath("userData",path.join(dir,"ui"));
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.on("browser-window-created",(_,w)=>{
    w.setPosition(-16000,-16000);
    const js=code=>w.webContents.executeJavaScript(code);
    const invalid=app.commandLine.getSwitchValue("uwa-task")==="invalid";
    w.webContents.once("did-finish-load",async()=>{
      try{
        const ready=invalid ? 'document.body.innerText.includes("找不到这条本机主会话记录")' :
          'document.querySelector(".msg.reply.located")?.textContent.includes("已接手")';
        const deadline=Date.now()+13000;
        while(!await js(ready)){
          if(Date.now()>deadline)throw Error(await js("document.body.innerText.slice(0,1200)"));
          await new Promise(r=>setTimeout(r,60));
        }
        assert.equal(await js("window.uwa.initialTask()"),null);
        assert.ok(!await js('document.body.innerText.includes("PRIVATE-INPUT")'));
        if(!invalid){
          assert.equal(await js('document.querySelector("#projectName").textContent'),"my workspace");
          assert.ok(await js('document.querySelector(".log").textContent.includes("已接手")'));
          assert.ok(await js('document.querySelector(".activity-bar").textContent.includes("移交项目")'));
          assert.ok(await js('document.querySelector(".msg.located .progress-trail").textContent.includes("已定位入口")'));
          assert.ok(await js('document.querySelector(".tabItem.current").textContent.includes("Luna")'));
          if(await js('[...document.querySelectorAll("#modelBar .harness option")].some(o=>o.value==="codex" && !o.disabled)')){
            assert.equal(await js('document.querySelector("#modelBar .harness select").value'),"codex");
            assert.equal(await js('document.querySelector("#modelBar .model-picker summary").textContent'),"test-model");
            assert.equal(await js('document.querySelector("#modelBar .effort-trigger").dataset.effort'),"xhigh");
          }
          assert.equal(require("../service.cjs").service("bot.list").find(b=>b.name==="Luna").agent,"opencode");
          await js('document.querySelector(".bot-activities .activity-open").click()');
          while(!await js('document.querySelector(".activity-context")?.textContent.includes("移交项目")')){
            if(Date.now()>deadline)throw Error("未打开独立活动会话");
            await new Promise(r=>setTimeout(r,60));
          }
          assert.ok(await js('document.querySelector(".activity-origin").textContent.includes("已接手")'));
          assert.equal(await js('document.querySelectorAll(".tabItem").length'),2);
          assert.equal(await js('document.querySelectorAll(".activity-panel,dialog[open]").length'),0);
          assert.ok(!await js('document.body.innerText.includes("PRIVATE-INPUT")'));
        }
        assert.equal(require("../service.cjs").service("task.list").length,1);
        console.log(invalid?"PASS invalid startup task":"PASS CLI handoff and independent activity tab, no extra runs");
        app.exit(0);
      }catch(error){console.error(error);app.exit(1);}
    });
  });
  require("../main.cjs");
}
