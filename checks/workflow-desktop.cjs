// npm run build && node checks/workflow-desktop.cjs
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
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-flow-ui-"));
  try {
    const ui=path.join(root,"ui");
    fs.mkdirSync(ui);
    const env={...process.env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
      XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root};
    for (const name of Object.keys(env))
      if (/^(GIT_|UWA_|ELECTRON_RUN_AS_NODE)/.test(name) && name!=="UWA_FLOW_SCREENSHOTS") delete env[name];
    Object.assign(env,{UWA_FLOW_FIXTURE:root,UWA_STATE_DIR:path.join(root,"state"),
      UWA_FLOW_STRESS:process.argv.includes("--stress")?"1":"",
      UWA_BASELINE_GUI:process.argv.includes("--baseline")?"1":"",
      GIT_CONFIG_NOSYSTEM:"1",GIT_CONFIG_GLOBAL:path.join(root,".gitconfig")});
    const proc=spawnSync(require("electron"),[...(process.argv.includes("--headless")?["--no-sandbox","--disable-gpu","--headless","--ozone-platform=headless","--ozone-override-screen-size=1360,880"]:[]),__filename,"--user-data-dir="+ui],
      {env,encoding:"utf8",windowsHide:true,timeout:160000});
    if (proc.error) {console.error(proc.stderr,proc.stdout);throw proc.error;}
    assert.equal(proc.status,0,proc.stderr+proc.stdout);
    assert.match(proc.stdout,/PASS workflow/);
    console.log(proc.stdout.trim());
  } finally {
    fs.rmSync(root,{recursive:true,force:true,maxRetries:12,retryDelay:150});
  }
}

function desktop() {
  const {app}=require("electron");
  const root=process.env.UWA_FLOW_FIXTURE;
  if (!root || process.env.UWA_STATE_DIR!==path.join(root,"state") ||
      !root.startsWith(path.join(os.tmpdir(),"uwa-flow-ui-")))
    throw Error("Use node checks/workflow-desktop.cjs to prepare the isolated profile");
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
  const originalBase=git("rev-parse","HEAD");
  if(process.env.UWA_BASELINE_GUI){
    git("branch","release",originalBase);
    fs.writeFileSync(path.join(workspace,"README.md"),"Second committed version\n");
    git("add",".");git("commit","-qm","second");
    fs.writeFileSync(path.join(workspace,"README.md"),"Uncommitted source draft\n");
  }
  const backend=require("../backend.cjs");
  const request=backend.request;
  let interruptTree=false,interrupted=null,recovered=0;
  backend.request=async q=>{
    if (q.op==="info" && !path.resolve(q.root).startsWith(root+path.sep)) throw Error("Unexpected workspace");
    const result=await request(q);
    if (q.op==="info") result.agents=["codex"];
    if (q.op==="worktree" && interruptTree) {
      interrupted=result;
      interruptTree=false;
      throw Error("测试中断，工作树已创建但回执未写入");
    }
    if (q.op==="worktreeRecover") recovered++;
    return result;
  };
  const {service,trackedRun}=require("../service.cjs");
  const names=["Theo","Luna","Mira"];
  if (process.env.UWA_FLOW_STRESS) names.push("Raven","Nova","Iris");
  const bots=names.map((name,avatar)=>service("bot.create",{name,agent:"codex",inboxRoot:workspace,avatar}));
  const calls=[],attempts=[],daemon=require("../daemon-client.cjs");
  let skipAdmission=false,loseReply=false;
  daemon.open=(q,emit)=>{
    assert(!q.target && path.resolve(q.root).startsWith(root+path.sep));
    attempts.push(q.requestKey);
    if (skipAdmission) {
      skipAdmission=false;
      setImmediate(()=>emit({done:true,error:"未收到本地回执",state:"unknown"}));
      return {detach(){},kill(){}};
    }
    const result=trackedRun(q,()=>{},(data,send)=>{
      const entry={data,send,done:false,
        complete(text,error) {
          assert(!this.done);
          this.done=true;
          if (text) send({text});
          send({done:true,exitCode:error?17:0,error});
        }};
      calls.push(entry);
      setImmediate(()=>send({session:"flow-"+data.botId}));
      return {kill:()=>entry.complete("","stopped")};
    });
    if (loseReply) {
      loseReply=false;
      setImmediate(()=>emit({done:true,error:"收到回执前连接断开",state:"unknown"}));
      return {detach(){},kill(){}};
    }
    return daemon.attach(result.id,0,emit);
  };
  const timeout=setTimeout(()=>{console.error("workflow desktop timeout");app.exit(2);},150000);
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
    const text=selector=>evaluate(s=>document.querySelector(s)?.innerText||"",selector);
    const input=(selector,value)=>evaluate((s,v)=>{
      const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));
    },selector,value);
    const clickTwice=selector=>evaluate(s=>{const b=document.querySelector(s);b.click();b.click();},selector);
    const decision=async yes=>{
      await show(".owner-confirm[open]");
      await click(".owner-confirm [data-decision="+(yes?"confirm":"cancel")+"]");
      await wait(()=>!document.querySelector(".owner-confirm"));
    };
    const readGroup=title=>evaluate(title=>new Promise((resolve,reject)=>{
      const task=indexedDB.open("orbit-team",1);
      task.onsuccess=()=>{
        const tx=task.result.transaction("tasks");
        const q=tx.objectStore("tasks").getAll();
        q.onsuccess=()=>{task.result.close();resolve(q.result.find(g=>g.title===title));};
        tx.onabort=()=>reject(tx.error);
      };
      task.onerror=()=>reject(task.error);
    }),title);
    const until=async(fn,label)=>{
      const end=Date.now()+16000;
      while(!await fn()){
        if(Date.now()>end)throw Error("Timeout "+label);
        await pause(60);
      }
    };
    const count=async n=>{
      await until(()=>calls.length>=n,"expected "+n+" executions");
      assert.equal(calls.length,n);
    };
    const ready=async()=>{
      await show(".primary-thread .thread");
      await evaluate(()=>{document.body.classList.remove("light");document.body.classList.add("rightOff");});
    };
    const reload=async()=>{
      const loaded=new Promise(resolve=>page.once("did-finish-load",resolve));
      page.reload();
      await loaded;
      await ready();
    };
    const newTeam=async(mode,title,members=names)=>{
      await click("#createGroup");
      await show('#fields select[aria-label="添加群成员"]');
      await evaluate((names,mode)=>{
        const choose=(selector,value)=>{
          const node=document.querySelector(selector);
          node.value=value;node.dispatchEvent(new Event("change",{bubbles:true}));
        };
        for(const name of names){
          const selector='#fields select[aria-label="添加群成员"]';
          const option=[...document.querySelector(selector).options].find(e=>e.textContent===name);
          choose(selector,option.value);
        }
        choose('#fields select[aria-label="群模式"]',mode);
        document.querySelector("#modal").requestSubmit();
      },members,mode);
      await wait(n=>document.querySelectorAll("#board .role").length===n,members.length);
      await input("#brief",title);
      if(mode!=="relay") {
        await show("#scope input[type=checkbox]");
        await evaluate(()=>{const field=document.querySelector("#scope input[type=checkbox]");if(!field.checked)field.click();});
      }
    };
    const selected=async title=>{
      if(await evaluate(()=>!!document.querySelector(".flow-card,.flow-plan")))return;
      await evaluate(title=>{
        const button=[...document.querySelectorAll("#records button.thread")].find(n=>n.textContent.includes(title));
        if(!button)throw Error("No workflow thread found for "+title);
        button.click();
      },title);
    };
    async function shot(name) {
      await evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      await pause(220);
      const overflow=await evaluate(()=>[...document.querySelectorAll(
        ".flow-card,.flow-plan,.flow-panel,.flow-detail,.flow-assignment,.flow-choices,.flow-plan-foot,.flow-top,.flow-actions"
      )].filter(n=>n.clientWidth && n.scrollWidth>n.clientWidth+1)
        .map(n=>[n.className,n.scrollWidth,n.clientWidth]));
      const overlap=await evaluate(()=>{
        const card=document.querySelector(".flow-card")?.getBoundingClientRect();
        const lanes=document.querySelector(".lanes")?.getBoundingClientRect();
        return !!(card && lanes && card.bottom>lanes.top+1);
      });
      const out=process.env.UWA_FLOW_SCREENSHOTS;
      if(out) {
        fs.mkdirSync(out,{recursive:true});
        const box=await evaluate(()=>{
          const r=(document.querySelector(".flow-panel[open]")||document.querySelector("#team"))?.getBoundingClientRect();
          return r?.width?[r.left,r.top,r.width,r.height]:null;
        });
        const area=box && {x:Math.round(box[0]),y:Math.round(box[1]),width:Math.round(box[2]),height:Math.round(box[3])};
        const rendered=await page.capturePage(area||undefined);
        fs.writeFileSync(path.join(out,name+".png"),rendered.toPNG());
      }
      assert.deepEqual(overflow,[],name);
      assert.equal(overlap,false,name+" workflow controls must never cover the transcript");
    }
    page.once("did-finish-load",async()=>{
      try {
        if(process.env.UWA_BASELINE_GUI){
          win.setContentSize(1060,720);await ready();
          const choose=async label=>{
            await click("#scope .worktree-baseline-button");
            await show(".worktree-baseline-dialog select:not(:disabled)");
            await evaluate((label,sha)=>{
              const select=document.querySelector(".worktree-baseline-dialog select");
              const option=[...select.options].find(o=>o.textContent.startsWith(label+" · ")&&o.textContent.endsWith(sha.slice(0,12)));
              if(!option)throw Error("missing observed exact baseline "+label);
              select.value=option.value;select.dispatchEvent(new Event("change",{bubbles:true}));
            },label,originalBase);
            assert.equal(await text(".worktree-baseline-sha"),originalBase);
            await click(".worktree-baseline-dialog button[type=submit]");
            await wait(()=>!document.querySelector(".worktree-baseline-dialog"));
            assert.equal(await evaluate(()=>document.querySelector("#scope .worktree-baseline-button").title),originalBase);
          };
          const staleTitle="Selected branch moves before creation";
          await newTeam("parallel",staleTitle,["Luna"]);
          await choose("本地分支 release");git("branch","-f","release","HEAD");
          await clickTwice("#dispatch");await show(".flow-resolve:not(:disabled)");
          const stale=await readGroup(staleTitle);assert.equal(stale.worktreeBase.sha,originalBase);
          assert.equal(stale.bots[0].work,undefined);assert.equal(calls.length,0);
          assert.equal(git("worktree","list","--porcelain").split("worktree ").length,2,"stale branch must create no checkout");
          const title="Exact historical SHA and lost receipt";
          await newTeam("parallel",title,["Theo"]);await choose("历史提交");
          interruptTree=true;await clickTwice("#dispatch");await show(".flow-resolve:not(:disabled)");
          const before=await readGroup(title);assert.equal(before.worktreeBase.sha,originalBase);
          assert.equal(before.bots[0].work,undefined);assert.equal(calls.length,0);
          assert.equal(interrupted.base,originalBase);
          assert.equal(git("-C",interrupted.root,"rev-parse","HEAD"),originalBase);
          assert.equal(fs.readFileSync(path.join(interrupted.root,"README.md"),"utf8"),"Original document\n");
          const trees=git("worktree","list","--porcelain");
          await reload();await selected(title);await show(".flow-resolve:not(:disabled)");
          await clickTwice(".flow-resolve");await decision(true);await count(1);
          assert.equal(recovered,1);assert.equal(calls[0].data.root,interrupted.root);
          assert.equal(git("worktree","list","--porcelain"),trees);
          assert.equal(git("branch","--show-current"),"main");
          assert.equal(fs.readFileSync(path.join(workspace,"README.md"),"utf8"),"Uncommitted source draft\n");
          calls[0].complete("Tested chosen baseline");await wait(()=>document.querySelector(".flow-state")?.textContent==="等待验收");
          assert.equal(errors.length,0,errors.join("\n"));
          console.log("PASS workflow exact baseline UI, stale branch refusal, historical commit and lost receipt reload, original dirty source untouched");
          clearTimeout(timeout);app.exit(0);return;
        }
        if (process.env.UWA_FLOW_STRESS) {
          win.setContentSize(1300,820);
          await ready();
          const result=await require("./workflow-stress.cjs")({
            win,page,names,bots,calls,attempts,service,workspace,git,evaluate,
            wait,show,click,newTeam,count,until,readGroup,reload,selected,shot,
          });
          assert.equal(errors.length,0,errors.join("\n"));
          console.log("PASS workflow renderer stress "+JSON.stringify(result));
          clearTimeout(timeout);
          app.exit(0);
          return;
        }
        win.setContentSize(920,600);
        await ready();
        const title="核对桌面应用文档和截图";
        await newTeam("lead",title);
        await clickTwice("#dispatch");
        await count(1);
        assert.equal(calls[0].data.botId,bots[0].id);
        assert.match(calls[0].data.prompt,/仅做规划/);
        calls[0].complete('["整理使用说明和功能清单。","逐项检查新版截图，列出需要校对的文字。"]');
        await show(".flow-approve:not(:disabled)");
        assert.equal(calls.length,1);
        assert.equal(await evaluate(()=>document.querySelector("#compose").hidden),true);
        const first='.flow-assignment:nth-child(1)',second='.flow-assignment:nth-child(2)';
        await input(first+" textarea","   ");
        assert(await evaluate(()=>document.querySelector(".flow-approve").disabled));
        await input(first+" textarea","先整理说明，再交给 Mira 核对。");
        await click(second+" summary");
        await click(second+" input");
        await click(first+" summary");
        await click(first+" input");
        assert.equal(await evaluate(s=>document.querySelector(s).checked,first+" input"),false);
        await wait(()=>document.querySelector("#toast")?.textContent.includes("互相等待"));
        await evaluate(()=>{document.querySelector("#toast").hidden=true;});
        await shot("approval-dark");
        await until(async()=>{const g=await readGroup(title);return g?.approval && g.workflow.steps[2].needs.length===2;},"save plan");
        await reload();
        await selected(title);
        await show(".flow-approve:not(:disabled)");
        assert.equal(await evaluate(s=>document.querySelector(s).value,first+" textarea"),"先整理说明，再交给 Mira 核对。");
        assert(await evaluate(s=>document.querySelector(s).checked,second+" input"));
        win.setContentSize(1250,845);
        await evaluate(()=>document.body.classList.add("light"));
        await shot("approval-light");
        await clickTwice(".flow-approve");
        await count(2);
        assert.equal(calls[1].data.botId,bots[1].id);
        assert.match(calls[1].data.prompt,/先整理说明/);
        assert.notEqual(calls[0].data.root,calls[1].data.root);
        await show(".flow-pause");
        await click(".flow-pause");
        calls[1].complete("前置任务已完成，发布说明见 README。");
        await show(".flow-continue");
        assert.equal(calls.length,2);
        await clickTwice(".flow-continue");
        await count(3);
        assert.equal(calls[2].data.botId,bots[2].id);
        assert.match(calls[2].data.prompt,/前置任务已完成/);
        calls[2].complete("","首次检查失败");
        await show(".flow-resolve:not(:disabled)");
        assert.equal(calls.length,3);
        await shot("retry-light");
        await clickTwice(".flow-resolve");
        await decision(false);
        assert.equal(calls.length,3);
        const checkout=calls[2].data.root;
        const branch=git("-C",checkout,"branch","--show-current");
        git("-C",checkout,"switch","-qc","other-test-branch");
        await clickTwice(".flow-resolve");
        await decision(true);
        await until(async()=>/工作树.*(改变|变化)/.test((await readGroup(title))?.workflow?.steps[2]?.error),
          "changed branch must prevent a new execution");
        await show(".flow-resolve:not(:disabled)");
        assert.equal(attempts.length,3);
        assert.equal(calls.length,3);
        git("-C",checkout,"switch","-q",branch);
        await clickTwice(".flow-resolve");
        await decision(true);
        await count(4);
        assert.notEqual(calls[2].data.requestKey,calls[3].data.requestKey);
        assert.equal(calls[2].data.root,calls[3].data.root);
        calls[3].complete("截图均已核对。");
        await count(5);
        assert.equal(calls[4].data.botId,bots[0].id);
        assert.match(calls[4].data.prompt,/截图均已核对/);
        assert.match(calls[4].data.prompt,/前置任务已完成/);
        assert.doesNotMatch(calls[4].data.prompt,/首次检查失败/);
        calls[4].complete("交付说明和截图均已检查。");
        await wait(()=>document.querySelector(".flow-state")?.textContent==="等待验收");
        await click(".flow-heading");
        await show(".flow-panel[open]");
        assert.equal(await evaluate(()=>document.querySelectorAll(".flow-detail").length),4);
        assert.equal(await evaluate(()=>document.querySelectorAll(".flow-copy").length),5);
        await click(".flow-attempts summary");
        assert.match(await text(".flow-panel"),/退出码 17/);
        assert.match(await text(".flow-panel"),/首次检查失败/);
        await shot("details-light");
        await click('[aria-label="关闭协作详情"]');
        await reload();
        await selected(title);
        await show(".flow-heading");
        assert.equal(calls.length,5);
        assert.equal(await evaluate(()=>[...document.querySelectorAll("#board button")].some(e=>e.textContent==="汇总")),false);
        const parallel="配合检查回归测试";
        await newTeam("parallel",parallel);
        await show(".role .flow-deps");
        await click(".role:nth-child(3) .flow-deps summary");
        await click(".role:nth-child(3) .flow-deps label:nth-child(1) input");
        await clickTwice("#dispatch");
        await count(7);
        const a=calls.slice(5,7).find(c=>c.data.botId===bots[0].id);
        const b=calls.slice(5,7).find(c=>c.data.botId===bots[1].id);
        b.complete("","B failed");
        a.complete("A complete");
        await count(8);
        assert.equal(calls[7].data.botId,bots[2].id);
        assert.match(calls[7].data.prompt,/A complete/);
        calls[7].complete("C complete");
        await show(".flow-end");
        await clickTwice(".flow-end");
        await decision(true);
        await wait(()=>document.querySelector(".flow-state")?.textContent==="流程已结束");
        assert.equal(await evaluate(()=>!!document.querySelector(".flow-resolve")),false);
        const relay="顺序接力和恢复";
        await newTeam("relay",relay);
        loseReply=true;
        await clickTwice("#dispatch");
        await count(9);
        await show(".flow-resolve");
        const original=await readGroup(relay);
        const scope={requestKey:calls[8].data.requestKey,root:workspace,sessionId:calls[8].data.sessionId,botId:bots[0].id};
        assert.equal(service("task.request",scope).task.state,"running");
        await reload();
        await selected(relay);
        await wait(()=>!!document.querySelector(".flow-members [data-state=running]"));
        assert.equal(calls.length,9);
        await reload();
        await selected(relay);
        await wait(()=>!!document.querySelector(".flow-members [data-state=running]"));
        calls[8].complete("原任务只出现一次。");
        await show(".flow-continue");
        const restored=await readGroup(relay);
        assert.equal(restored.id,original.id);
        assert.equal(restored.workflow.steps[0].state,"done");
        assert.equal(restored.bots[0].log.filter(m=>m.kind==="reply" && m.body==="原任务只出现一次。").length,1);
        assert.equal(calls.length,9);
        skipAdmission=true;
        await clickTwice(".flow-continue");
        await show(".flow-resolve");
        const missing=attempts.at(-1);
        await clickTwice(".flow-resolve");
        await decision(false);
        assert.equal(calls.length,9);
        await clickTwice(".flow-resolve");
        await decision(true);
        await show('.flow-resolve[aria-label^="重试"]');
        assert.equal(calls.length,9);
        await clickTwice(".flow-resolve");
        await decision(true);
        await count(10);
        assert.equal(calls[9].data.botId,bots[1].id);
        assert.match(calls[9].data.prompt,/原任务只出现一次/);
        assert.notEqual(calls[9].data.requestKey,missing);
        assert.equal(service("task.request",{requestKey:missing,root:workspace,
          sessionId:calls[9].data.sessionId,botId:bots[1].id}).retired,missing);
        calls[9].complete("接力第二步。");
        await count(11);
        calls[10].complete("接力第三步。");
        await wait(()=>document.querySelector(".flow-state")?.textContent==="等待验收");
        await shot("relay-dark");
        assert.equal(attempts.length,12);
        assert.equal(new Set(attempts).size,12);
        assert.equal(service("task.list").length,11);
        const interruptedTitle="核对中断前建立的工作树";
        await newTeam("parallel",interruptedTitle,["Luna"]);
        interruptTree=true;
        await clickTwice("#dispatch");
        await show(".flow-resolve:not(:disabled)");
        const failedGroup=await readGroup(interruptedTitle);
        assert(interrupted?.root);
        assert.equal(failedGroup.bots[0].work,undefined);
        assert.equal(failedGroup.workflow.steps[0].state,"failed");
        assert.equal(attempts.length,12);
        const before=git("worktree","list","--porcelain");
        await reload();
        await selected(interruptedTitle);
        await show(".flow-resolve:not(:disabled)");
        await clickTwice(".flow-resolve");
        await decision(true);
        await count(12);
        assert.equal(recovered,1);
        assert.equal(calls[11].data.root,interrupted.root);
        assert.equal(git("worktree","list","--porcelain"),before);
        calls[11].complete("找回原工作树。");
        await wait(()=>document.querySelector(".flow-state")?.textContent==="等待验收");
        await newTeam("lead","手动核验计划");
        await clickTwice("#dispatch");
        await count(13);
        calls[12].complete("缺少 JSON 格式的手工分工");
        await show(".flow-approve:not(:disabled)");
        await click(".flow-original summary");
        assert.match(await text(".flow-original"),/缺少 JSON 格式的手工分工/);
        await click(".flow-plan .flow-actions button:first-child");
        await decision(true);
        await wait(()=>document.querySelector(".flow-state")?.textContent==="流程已结束");
        assert.equal(calls.length,13);
        assert.equal(service("task.list").length,13);
        assert.equal(git("status","--short"),"");
        assert.equal(errors.length,0,errors.join("\n"));
        clearTimeout(timeout);
        console.log("PASS workflow real desktop IPC and Git, approval, dependencies, cycle rejection, pause/resume, retry, summary, independent progress, double reload and lost local receipt");
        app.exit(0);
      } catch (error) {
        console.error(error,errors);
        console.error("attempts",attempts);
        console.error(await evaluate(()=>document.body.innerText.slice(-1700)).catch(()=>null));
        await shot("failure").catch(()=>{});
        app.exit(1);
      }
    });
  });
  require("../main.cjs");
}
