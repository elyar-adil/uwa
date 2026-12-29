// npm run build && node checks/workspace-worktrees-desktop.cjs
// Run the built desktop shell, its actual IPC and a throwaway Git repository.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {spawnSync,execFileSync}=require("node:child_process");
const {setTimeout:pause}=require("node:timers/promises");

if (process.versions.electron) {
  try {desktop();}
  catch(error) {console.error(error);require("electron").app.exit(1);}
} else {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-trees-ui-"));
  try {
    const ui=path.join(root,"ui");
    fs.mkdirSync(ui);
    const env={...process.env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
      XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root};
    for (const name of Object.keys(env))
      if (/^(GIT_|UWA_|ELECTRON_RUN_AS_NODE)/.test(name) && name!=="UWA_TREE_SCREENSHOTS") delete env[name];
    Object.assign(env,{UWA_TREE_FIXTURE:root,UWA_STATE_DIR:path.join(root,"state"),
      GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:path.join(root,".gitconfig")});
    const proc=spawnSync(require("electron"),[...(process.argv.includes("--headless")?["--no-sandbox","--disable-gpu","--headless","--ozone-platform=headless","--ozone-override-screen-size=1360,880"]:[]),__filename,"--user-data-dir="+ui],
      {env,encoding:"utf8",windowsHide:true,timeout:160000});
    if (proc.error) {console.error(proc.stderr,proc.stdout);throw proc.error;}
    assert.equal(proc.status,0,proc.stderr+proc.stdout);
    assert.match(proc.stdout,/PASS worktrees/);
    console.log(proc.stdout.trim());
  } finally {
    fs.rmSync(root,{recursive:true,force:true,maxRetries:12,retryDelay:150});
  }
}

function desktop() {
  const {app}=require("electron");
  const root=process.env.UWA_TREE_FIXTURE;
  if (!root || process.env.UWA_STATE_DIR!==path.join(root,"state") ||
      !root.startsWith(path.join(os.tmpdir(),"uwa-trees-ui-")))
    throw Error("Use node checks/workspace-worktrees-desktop.cjs to prepare the isolated profile");
  app.setPath("home",root);
  app.setPath("appData",root);
  app.setPath("userData",path.join(root,"ui"));
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
  app.commandLine.appendSwitch("disable-renderer-backgrounding");
  app.commandLine.appendSwitch("disable-features","CalculateNativeWinOcclusion");
  app.disableHardwareAcceleration();
  const workspace=path.join(root,".uwa","workspace");
  fs.mkdirSync(workspace,{recursive:true});
  const git=(...args)=>execFileSync("git",["-c","user.name=Fixture","-c","user.email=test@example.invalid",...args],
    {cwd:workspace,encoding:"utf8",stdio:["ignore","pipe","pipe"],windowsHide:true}).trim();
  git("init","-q","--initial-branch=main");
  git("config","core.autocrlf","false");
  fs.writeFileSync(path.join(workspace,"README.md"),"Original document\n");
  fs.writeFileSync(path.join(workspace,".gitignore"),"*.ignored\n");
  git("add",".");git("commit","-qm","start");
  const backend=require("../backend.cjs");
  const request=backend.request;
  let usageReads=0,lastUsage=null,holdUsage=false,releaseUsage=null;
  backend.request=async q=>{
    if (q.op==="info" && !path.resolve(q.root).startsWith(root+path.sep)) throw Error("Unexpected workspace");
    const result=await request(q);
    if (q.op==="info") result.agents=["codex"];
    if(q.op==="worktreeUsage"){usageReads++;lastUsage=result;if(holdUsage){holdUsage=false;await new Promise(resolve=>releaseUsage=resolve);}}
    return result;
  };
  const {service}=require("../service.cjs");
  service("bot.create",{name:"测试助手",agent:"codex",inboxRoot:workspace});
  require("../daemon-client.cjs").open=()=>{throw Error("This fixture must never launch an agent");};
  const timeout=setTimeout(()=>{console.error("worktree desktop timeout");app.exit(2);},150000);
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
    const wait=async(fn,...args)=>{
      const end=Date.now()+18000;
      while (!await evaluate(fn,...args)) {
        if (Date.now()>end) throw Error("Timed out "+fn.toString()+" "+args.join());
        await pause(60);
      }
    };
    const show=selector=>wait(s=>!!document.querySelector(s)?.getClientRects()?.length,selector);
    const click=selector=>evaluate(s=>document.querySelector(s).click(),selector);
    const value=word=>evaluate(word=>{
      const field=document.querySelector(".wt-filter input");
      field.value=word;field.dispatchEvent(new Event("input",{bubbles:true}));
    },word);
    const contents=selector=>evaluate(s=>document.querySelector(s)?.innerText||"",selector);
    const open=async()=>{
      await evaluate(()=>document.body.classList.remove("rightOff"));
      await click("#git");
      await show('#tools [aria-label="工作树管理"]');
      await click('#tools [aria-label="工作树管理"]');
      await show('dialog.worktree-ui .wt-list[aria-busy="false"]');
    };
    async function shot(name) {
      await evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      await pause(200);
      const overflow=await evaluate(()=>[...document.querySelectorAll(
        "dialog.worktree-ui,.wt-header,.wt-toolbar,.wt-list,.wt-row,.wt-actions,.wt-actions button,.wt-top,.wt-middle,.wt-footer"
      )].filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1)
        .map(n=>[n.className,n.scrollWidth,n.clientWidth]));
      const out=process.env.UWA_TREE_SCREENSHOTS;
      if (!out) return assert.deepEqual(overflow,[],name);
      fs.mkdirSync(out,{recursive:true});
      const box=await evaluate(()=>{
        const r=document.querySelector("dialog.worktree-ui")?.getBoundingClientRect();
        return r?.width ? [r.left,r.top,r.width,r.height] : null;
      });
      const area=box && {x:Math.round(box[0]),y:Math.round(box[1]),width:Math.round(box[2]),height:Math.round(box[3])};
      const rendered=await page.capturePage(area||undefined);
      fs.writeFileSync(path.join(out,name+".png"),rendered.toPNG());
      assert.deepEqual(overflow,[],name);
    }
    page.once("did-finish-load",async()=>{
      try {
        win.setContentSize(920,600);
        await show(".primary-thread .thread");
        await evaluate(()=>{localStorage["uwa.plugin.git"]="on";});
        const reload=async()=>{
          const loaded=new Promise(resolve=>page.once("did-finish-load",resolve));
          page.reload();
          await loaded;
          await show(".primary-thread .thread");
          await evaluate(()=>document.body.classList.remove("light"));
        };
        await reload();
        await open();
        assert.match(await contents(".wt-empty"),/还没有/);
        await shot("empty-dark");
        await click(".wt-close");
        const create=id=>request({op:"worktree",root:workspace,id});
        const id="0123456789ab",work=await create(id),other=await create("123456789abc");
        const locked=await create("23456789abcd"),moved=await create("3456789abcde");
        fs.writeFileSync(path.join(work.root,"README.md"),"New document\nCode review <script>testing</script>\n");
        fs.writeFileSync(path.join(work.root,"draft.txt"),"do not display");
        fs.writeFileSync(path.join(work.root,"state.ignored"),"local state");
        git("-C",other.root,"add",".");
        git("worktree","lock",locked.root);
        fs.renameSync(moved.root,moved.root+"-moved");
        const info=await request({op:"info",root:workspace});
        const title="整理发布说明和项目指南，核对多平台功能文档中的所有示例与截图";
        await evaluate(group=>new Promise((resolve,reject)=>{
          const task=indexedDB.open("orbit-team",1);
          task.onsuccess=()=>{
            const tx=task.result.transaction("tasks","readwrite");
            tx.objectStore("tasks").put(group);
            tx.oncomplete=()=>{task.result.close();resolve();};
            tx.onabort=()=>reject(tx.error);
          };
          task.onerror=()=>reject(task.error);
        }),{id:"456789abcdef",p:{...info,defaultWorkspace:true},title,teamName:"文档组",mode:"parallel",
          time:Date.now(),isolate:true,bots:[{id,name:"Theo",agent:"codex",avatar:0,color:0,
            state:"已完成",work,log:[{kind:"reply",body:"工作树来源任务已就绪",time:Date.now()}]}]});
        await reload();
        await open();
        assert.match(await contents(".wt-count"),/共 4/);
        assert.match(await contents(".wt-row"),/Theo/);
        assert.match(await contents(".wt-row"),/改动 1/);
        assert.match(await contents(".wt-row"),/未跟踪 1/);
        assert.match(await contents(".wt-list"),/已锁定/);
        assert.match(await contents(".wt-list"),/目录缺失/);
        assert.equal(await evaluate(()=>document.querySelectorAll(".wt-open").length),3);
        await shot("trees-dark");
        assert.equal(usageReads,0,"opening the manager must not calculate usage");
        await click(".wt-usage:not(:disabled)");
        await wait(()=>document.querySelector(".wt-usage-value")?.innerText.includes("本次快照"));
        assert.equal(usageReads,1);
        const bytes=["README.md","draft.txt","state.ignored",".gitignore"].reduce((n,file)=>n+fs.statSync(path.join(work.root,file)).size,0);
        assert.equal(lastUsage.logicalBytes,String(bytes));assert.equal(lastUsage.files,4);
        assert.match(await contents(".wt-usage-value"),new RegExp("逻辑 "+bytes+" B"));assert.match(await contents(".wt-usage-value"),/文件块/);
        await shot("usage-dark");
        // A real completed backend read is held only at the IPC response:
        // filtering and refresh remain usable, and stale receipt is discarded.
        holdUsage=true;await click(".wt-usage:not(:disabled)");
        const usageEnd=Date.now()+15000;
        while(!releaseUsage){if(Date.now()>usageEnd)throw Error("real usage receipt not held");await pause(50);}
        await value("NoMatch");assert.match(await contents(".wt-empty"),/没有匹配/);
        await value("");await click(".wt-refresh");await show('dialog.worktree-ui .wt-list[aria-busy="false"]');
        releaseUsage();releaseUsage=null;await show(".wt-usage:not(:disabled)");
        assert.equal(await contents(".wt-usage-value"),"");assert.equal(usageReads,2,"filter and refresh must not auto-scan");
        await value("NoMatch");
        assert.match(await contents(".wt-empty"),/没有匹配/);
        await value("Theo");
        assert.match(await contents(".wt-count"),/匹配 1/);
        await value("");
        await click(".wt-preview");
        await show(".wt-reason");
        const preview=await contents(".wt-reason");
        assert.match(preview,/原任务仍关联/);
        assert.match(preview,/1 项已忽略/);
        assert.match(preview,/1 项未跟踪/);
        assert.match(await contents(".wt-summary"),/不会删除/);
        assert.equal(await evaluate(()=>document.querySelectorAll(".wt-usage").length),0);
        await shot("retention-dark");
        await click(".wt-diff");
        await show(".wt-patch");
        const diff=await contents(".wt-patch");
        assert.match(diff,/New document/);
        assert.match(diff,/<script>testing<\/script>/);
        assert.doesNotMatch(diff,/do not display/);
        assert.equal(await evaluate(()=>!!document.querySelector(".wt-patch script")),false);
        await shot("diff-dark");
        await click('[aria-label="返回工作树列表"]');
        await wait(()=>document.activeElement?.classList.contains("wt-diff"));
        win.setContentSize(1260,820);
        await evaluate(()=>document.body.classList.add("light"));
        await click(".wt-all");
        await show(".wt-diff");
        await shot("trees-light");
        await click(".wt-task");
        await wait(()=>!document.querySelector("dialog.worktree-ui"));
        await wait(()=>document.querySelector("#board").innerText.includes("工作树来源任务已就绪"));
        await open();
        const original=git("worktree","list","--porcelain");
        git("-C",work.root,"switch","-qc","moved");
        await click(".wt-open");
        await show(".wt-alert");
        assert.match(await contents(".wt-alert"),/分支已改变/);
        git("-C",work.root,"switch","-q",work.branch);
        await click(".wt-refresh");
        await show(".wt-open");
        await click(".wt-open");
        await wait(name=>document.querySelector("#projectName")?.textContent===name,id);
        assert.equal(git("worktree","list","--porcelain"),original);
        assert.equal(git("status","--short"),"");
        assert.equal(fs.readFileSync(path.join(work.root,"draft.txt"),"utf8"),"do not display");
        assert.equal(errors.length,0,errors.join("\n"));
        console.log("PASS worktrees desktop IPC, exact usage, no passive scan, stale IPC discarded, both themes, task discovery, preview, diff, stale branch, open and read-only checks");
        clearTimeout(timeout);
        app.exit(0);
      } catch (error) {
        console.error(error,errors);
        console.error(await evaluate(()=>document.body.innerText.slice(-1400)).catch(()=>null));
        await shot("failure").catch(()=>{});
        app.exit(1);
      }
    });
  });
  require("../main.cjs");
}
