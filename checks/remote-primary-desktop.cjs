// Real renderer + verified SSH owner RPC, in the disposable two-node fixture.
const {app,dialog}=require("electron");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const fixture=JSON.parse(fs.readFileSync(process.env.UWA_REMOTE_PRIMARY_FIXTURE,"utf8"));
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-remote-primary-gui-"));
const local=path.join(root,"local-repo");fs.mkdirSync(local);
app.setPath("userData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
dialog.showOpenDialog=async()=>({filePaths:[local],canceled:false});
const {service}=require("../service.cjs");
service("bot.import",{profiles:[{id:fixture.botId,name:"LocalSameId",agent:"opencode",inboxRoot:local}]});
let finished=false;
function finish(code,error){if(finished)return;finished=true;clearTimeout(timer);if(error){console.error(error);for(const name of ["GUI_HOLD","GUI_STOP","GUI_TASK_HOLD"]){try{fs.writeFileSync(path.join(fixture.repo,"release-"+name),"fixture teardown")}catch{}}}fs.rmSync(root,{recursive:true,force:true});app.exit(code);}
const timer=setTimeout(()=>finish(1,new Error("Remote primary GUI timeout")),280000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=async code=>{try{return await c.executeJavaScript(code)}catch(e){console.error("Failed renderer operation:",code.slice(0,500));throw e;}},literal=JSON.stringify;
  async function wait(code){
    const until=Date.now()+12000;
    while(!await js(code)){
      if(Date.now()>until)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1500)"));
      await new Promise(r=>setTimeout(r,100));
    }
  }
  async function connect(target, rebind=false){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
    await js(`{const f=document.querySelector('#modal');f.elements.target.value=${literal(target)};f.elements.root.value=${literal(fixture.repo)};f.elements.compatibility.checked=true;f.requestSubmit()}`);
    if(rebind)await decide(true);
    await wait("!document.querySelector('dialog').open");
  }
  const remoteCard=`document.querySelector('.remote-primary-cards [data-remote-bot-id="${fixture.botId}"]')`;
  async function openRemote(){
    await js("document.querySelector('.remoteCatalogRead').click()");
    await wait(`!!${remoteCard}`);
    await js(`${remoteCard}.querySelector('.thread').click()`);
    await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-view')!==null");
  }
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await wait("document.body.innerText.includes('LocalSameId')");
      await js("document.querySelector('#openLocal').click()");
      await wait("document.querySelector('#projectName').title.endsWith('/local-repo')");
      const p=JSON.parse(await js("localStorage.projects"))[0];
      const old={id:"old-local-task",title:"Local historical task",profile:{id:fixture.botId,name:"LocalSameId",agent:"opencode"},mode:"solo",p,time:1,bots:[{id:"old-local-bot",profileId:fixture.botId,name:"LocalSameId",agent:"opencode",color:0,state:"已完成",log:[{kind:"reply",body:"LOCAL_OLD_PRIVATE",time:1}]}]};
      await js(`new Promise((ok,fail)=>{const q=indexedDB.open("orbit-team",1);q.onerror=()=>fail(q.error);q.onsuccess=()=>{const d=q.result,t=d.transaction("tasks","readwrite");t.objectStore("tasks").put(${literal(old)});t.oncomplete=()=>{d.close();ok(true)};t.onabort=()=>fail(t.error)}})`);
      const loaded=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await loaded;
      await wait("document.body.innerText.includes('Local historical task')");
      await connect("uwa-ci");
      await wait(`document.querySelector('#connection').title.includes(${literal(fixture.node1)})`);
      assert(!await js("document.querySelector('.remote-primary-cards')"));
      await openRemote();
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('REMOTE_REPLY_second')");
      assert.equal(await js(`${remoteCard}.dataset.remotePrimaryId`),fixture.primary1);
      assert(!await js("document.querySelector('.remote-primary-cards').innerText.includes('LocalSameId')"));
      assert.equal(await js(`${remoteCard}.querySelectorAll('.primary-thread').length`),1);
      assert(await js(`${remoteCard}.querySelector('.newThread') && !${remoteCard}.querySelector('.removeThread')`));
      assert(await js("document.querySelector('#panes section:not([hidden]) .remote-primary-footer').innerText.includes('唯一主会话')"));
      await wait("!document.querySelector('#panes section:not([hidden]) textarea').disabled");
      assert(!await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('LOCAL_OLD_PRIVATE')"));
      assert(await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('RemoteSender → RemoteFixture')"));
      const pane="#panes section:not([hidden])";
      const input=()=>pane+" textarea[aria-label=远端主会话消息]";
      const fill=async text=>js(`{const x=document.querySelector(${literal(input())});x.value=${literal(text)};x.dispatchEvent(new Event("input",{bubbles:true}));}`);
      const send=async text=>{await fill(text);const button=pane+" .remote-primary-actions button:last-child";await wait(`!document.querySelector(${literal(button)}).disabled`);await js(`document.querySelector(${literal(button)}).click()`);};
      const queueCount=n=>wait(`document.querySelectorAll('${pane} .remote-queue-row[data-state=pending]').length===${n}`);
      const reply=text=>wait(`document.querySelector('${pane} .remote-primary-log').innerText.includes(${literal("GUI_REPLY_"+text)})`);
      await send("GUI_HOLD");
      await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes('GUI_HOLD')`);
      await send("GUI_ONE");await queueCount(1);
      await send("GUI_WITHDRAW");await queueCount(2);
      await send("GUI_TWO");await queueCount(3);
      assert.equal(await js(`document.querySelectorAll('${pane} [data-remote-order]').length`),0,"legacy compatibility must not show rank controls");
      if(process.env.UWA_REMOTE_PRIMARY_SHOTS){
        w.setContentSize(1360,880);await wait("innerWidth===1360&&innerHeight===880");
        await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
        fs.writeFileSync(path.join(process.env.UWA_REMOTE_PRIMARY_SHOTS,"uwa-ssh-primary-queue.png"),(await c.capturePage()).toPNG());
      }
      await fill("KEEP_DRAFT");
      await js(`[...document.querySelectorAll('${pane} .remote-queue-row')].find(x=>x.innerText.includes('GUI_WITHDRAW')).querySelector('button').click()`);await decide(true);
      await queueCount(2);
      await wait(`document.querySelector(${literal(input())}).value===${literal("KEEP_DRAFT\n\nGUI_WITHDRAW")}`);
      // Actual Electron IME candidate Enter must not submit to remote queue.
      await fill("GUI_IME");
      await js(`{const x=document.querySelector(${literal(input())});x.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));x.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,isComposing:true}));x.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));x.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));x.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',bubbles:true}));}`);
      await queueCount(2);
      assert.equal(await js(`document.querySelector(${literal(input())}).value`),"GUI_IME");
      // A real SSH response is discarded after remote queue acceptance.
      await send("GUI_LOST");
      await wait(`document.querySelector('${pane} .remote-primary-composer > small').innerText.includes('确认未完成') && document.querySelector('${pane} .remote-primary-actions small').innerText.includes('发送状态未知') && document.querySelector('${pane} .remote-primary-actions button:last-child').disabled`);
      assert(fs.existsSync(process.env.UWA_GUI_LOST_ACK));
      const unknownKey=await js(`Object.keys(localStorage).filter(k=>k.startsWith("uwa.remote.primary:")).map(k=>JSON.parse(localStorage[k]).intent?.key).find(Boolean)`);
      assert(unknownKey);
      const reload=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await reload;
      await wait(`document.querySelector('#connection').title.includes(${literal(fixture.node1)})`);
      await openRemote();
      await wait(`document.querySelector('${pane} .remote-primary-composer > small').innerText.includes('确认未完成')`);
      assert.equal(await js(`document.querySelector(${literal(input())}).value`),"GUI_LOST");
      await wait(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].some(x=>x.innerText.includes('核对同一请求')&&!x.disabled)`);
      await js(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].find(x=>x.innerText.includes('核对同一请求')).click()`);
      await queueCount(3);
      await wait(`document.querySelector(${literal(input())}).value===""`);
      assert.equal(await js(`Object.keys(localStorage).filter(k=>k.startsWith("uwa.remote.primary:")).map(k=>JSON.parse(localStorage[k]).intent).filter(Boolean).length`),0);
      fs.writeFileSync(path.join(fixture.repo,"release-GUI_HOLD"),"go");
      await reply("GUI_LOST");
      const order=fs.readFileSync(path.join(fixture.repo,"gui-order"),"utf8").trim().split("\n");
      assert.deepEqual(order,["start:GUI_HOLD","done:GUI_HOLD","start:GUI_ONE","done:GUI_ONE","start:GUI_TWO","done:GUI_TWO","start:GUI_LOST","done:GUI_LOST"]);
      assert(!order.some(x=>x.includes("WITHDRAW")||x.includes("GUI_IME")));
      await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      console.log("PASS actual remote GUI durable FIFO, IME, withdrawal and same-key reconciliation after renderer reload and real lost SSH response");
      await send("GUI_FAIL");
      await wait(`document.querySelector('${pane} .remote-queue-pause')!==null`);
      await send("GUI_AFTER_FAIL");await queueCount(1);
      assert(!fs.readFileSync(path.join(fixture.repo,"gui-order"),"utf8").includes("start:GUI_AFTER_FAIL"));
      await wait(`!!document.querySelector('${pane} .remote-queue-title button')&&!document.querySelector('${pane} .remote-queue-title button').disabled`);
      await js(`document.querySelector('${pane} .remote-queue-title button').click()`);
      await reply("GUI_AFTER_FAIL");
      await send("GUI_STOP");
      await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes('GUI_STOP')`);
      // Wait for the actual provider invocation, not merely accepted state.
      const providerTrace=path.join(fixture.repo,"gui-provider-resume");
      const providerDeadline=Date.now()+8000;
      while(!fs.existsSync(providerTrace)&&Date.now()<providerDeadline)await new Promise(r=>setTimeout(r,100));
      const resumedBeforeStop=JSON.parse(fs.readFileSync(providerTrace,"utf8").trim());
      assert.deepEqual(resumedBeforeStop,{body:"GUI_STOP",session:"remote-primary-provider"});
      await send("GUI_AFTER_STOP");await queueCount(1);
      await js(`[...document.querySelectorAll('${pane} .remote-queue-row[data-state=running] button')].find(x=>x.innerText.includes('停止')).click()`);
      await wait(`document.querySelector('${pane} .remote-queue-pause')!==null`);
      assert(!fs.readFileSync(path.join(fixture.repo,"gui-order"),"utf8").includes("start:GUI_AFTER_STOP"));
      await wait(`!!document.querySelector('${pane} .remote-queue-title button')&&!document.querySelector('${pane} .remote-queue-title button').disabled`);
      await js(`document.querySelector('${pane} .remote-queue-title button').click()`);
      await reply("GUI_AFTER_STOP");
      assert.deepEqual(fs.readFileSync(providerTrace,"utf8").trim().split("\n").map(JSON.parse),[
        {body:"GUI_STOP",session:"remote-primary-provider"},
        {body:"GUI_AFTER_STOP",session:"remote-primary-provider"}
      ]);
      await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      // A queued send captured the old Git binding. Change the real remote
      // worktree HEAD while another accepted task is active, then release it.
      fs.unlinkSync(path.join(fixture.repo,"release-GUI_HOLD"));
      await send("GUI_HOLD");
      await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes('GUI_HOLD')`);
      await send("GUI_STALE");await queueCount(1);
      execFileSync("git",["-C",fixture.repo,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","queued stale baseline"]);
      fs.writeFileSync(path.join(fixture.repo,"release-GUI_HOLD"),"go");
      await wait(`document.querySelector('${pane} .remote-primary-status').innerText.includes('Git base or branch changed')`);
      assert(await js(`document.querySelector('${pane} .remote-primary-actions button:last-child').disabled`));
      await connect("uwa-ci",true);await openRemote();
      await wait(`document.querySelector('${pane} .remote-queue-row[data-state=blocked]')?.innerText.includes('GUI_STALE')`);
      assert(!fs.readFileSync(path.join(fixture.repo,"gui-order"),"utf8").includes("start:GUI_STALE"));
      await js(`document.querySelector('${pane} .remote-queue-row[data-state=blocked] button').click()`);await decide(true);
      await wait(`document.querySelector(${literal(input())}).value.includes('GUI_STALE')`);
      await wait(`!!document.querySelector('${pane} .remote-queue-title button')&&!document.querySelector('${pane} .remote-queue-title button').disabled`);
      await js(`document.querySelector('${pane} .remote-queue-title button').click()`);
      await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      console.log("PASS actual remote failure and stop pause, explicit resume, stale Git admission blocked before execution");
      // The first call loses the connection before contacting the fixture
      // daemon. Change HEAD before exact-key reconciliation. The old key must
      // get a durable negative receipt, not become a new execution.
      await send("GUI_LOST_BEFORE");
      await wait(`document.querySelector('${pane} .remote-primary-actions small').innerText.includes('发送状态未知')`);
      assert(fs.existsSync(process.env.UWA_GUI_BEFORE_ACK));
      assert(!fs.readFileSync(path.join(fixture.repo,"gui-order"),"utf8").includes("start:GUI_LOST_BEFORE"));
      execFileSync("git",["-C",fixture.repo,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","before receipt stale"]);
      await wait(`document.querySelector('${pane} .remote-primary-status').innerText.includes('Git base or branch changed')`);
      await connect("uwa-ci",true);await openRemote();
      await wait(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].some(x=>x.innerText.includes('核对同一请求')&&!x.disabled)`);
      await js(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].find(x=>x.innerText.includes('核对同一请求')).click()`);
      await wait(`document.querySelector('${pane} .remote-primary-actions small').innerText.includes('旧请求确认未执行')`);
      assert.equal(await js(`document.querySelector(${literal(input())}).value`),"GUI_LOST_BEFORE");
      assert(!fs.readFileSync(path.join(fixture.repo,"gui-order"),"utf8").includes("start:GUI_LOST_BEFORE"));
      // Only the user's explicit new send with current pin executes.
      await send("GUI_LOST_BEFORE");await reply("GUI_LOST_BEFORE");
      assert.equal(fs.readFileSync(path.join(fixture.repo,"gui-order"),"utf8").split("\n").filter(x=>x==="start:GUI_LOST_BEFORE").length,1);
      await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      console.log("PASS real remote lost-before-admission + changed Git tombstone, restored unsent draft and explicit new-key submission");
      async function geometry(){
        const layout=await js(`(()=>{const log=document.querySelector('#panes section:not([hidden]) .remote-primary-log'),footer=document.querySelector('#panes section:not([hidden]) .remote-primary-footer'),head=document.querySelector('.remote-primary-heading strong');return {headHeight:head.getBoundingClientRect().height,logHeight:log.clientHeight,logBottom:log.getBoundingClientRect().bottom,footerTop:footer.getBoundingClientRect().top}})()`);
        assert(layout.headHeight<=20 && layout.logHeight>100 && layout.logBottom<=layout.footerTop+1,JSON.stringify(layout));
      }
      if(process.env.UWA_REMOTE_PRIMARY_SHOTS){
        const shots=process.env.UWA_REMOTE_PRIMARY_SHOTS;
        for(const [width,height,label] of [[1360,880,"wide"],[920,600,"narrow"]]){
          w.setContentSize(width,height);
          await wait(`innerWidth===${width} && innerHeight===${height}`);
          await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
          await js("{const l=document.querySelector('#panes section:not([hidden]) .remote-primary-log');l.scrollTop=l.scrollHeight;}");
          await geometry();
          fs.writeFileSync(path.join(shots,"uwa-ssh-primary-"+label+".png"),(await c.capturePage()).toPNG());
        }
      }else await geometry();
      // Alias of same node/root keeps same registered primary and tab.
      await connect("uwa-ci-alias");await openRemote();
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('REMOTE_REPLY_second')");
      assert.equal(await js("document.querySelectorAll('#panes .remote-primary-view').length"),1);
      // Losing the actual create response is reconciled by a persisted
      // exact key; it must not create a second independent task.
      await js(`${remoteCard}.querySelector('.newThread').click()`);
      await wait(`!!${remoteCard}.querySelector('.newThread[title="核对同一任务创建请求"]:not(:disabled)')`);
      assert(fs.existsSync(process.env.UWA_GUI_TASK_ACK));
      const createReload=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await createReload;
      await wait(`document.querySelector('#connection').title.includes(${literal(fixture.node1)})`);
      await openRemote();
      await wait(`!!${remoteCard}.querySelector('.newThread[title="核对同一任务创建请求"]:not(:disabled)')`);
      await js(`${remoteCard}.querySelector('.newThread').click()`);
      await wait(`document.querySelector('${pane} .remote-primary-view-heading strong').innerText.includes('独立任务')`);
      assert.equal(await js(`${remoteCard}.querySelectorAll('.primary-thread').length`),1);
      assert.equal(await js(`${remoteCard}.querySelectorAll('.remote-task-thread').length`),1);
      const taskId=await js(`${remoteCard}.querySelector('.remote-task-thread').dataset.remoteTaskId`);
      assert(taskId&&taskId!==fixture.primary1);
      assert(await js(`${remoteCard}.querySelector(".remote-task-thread").innerText.includes(${literal(taskId.slice(0,6))})`));
      await wait(`document.querySelector('${pane} .remote-primary-status').innerText.includes("Bot 来信进入主会话")`);
      const taskInput=pane+" textarea[aria-label=远端独立任务消息]";
      const sendTask=async text=>{
        await wait(`!document.querySelector(${literal(taskInput)}).disabled`);
        await js(`{const x=document.querySelector(${literal(taskInput)});x.value=${literal(text)};x.dispatchEvent(new Event("input",{bubbles:true}));}`);
        await wait(`!document.querySelector('${pane} .remote-primary-actions button:last-child').disabled`);
        await js(`document.querySelector('${pane} .remote-primary-actions button:last-child').click()`);
      };
      await wait(`document.querySelector('${pane} .remote-primary-log').innerText.includes('暂无消息')`);
      assert(!await js(`document.querySelector('${pane} .remote-primary-log').innerText.includes('REMOTE_REPLY')`));
      await sendTask("GUI_TASK_ONE");await reply("GUI_TASK_ONE");
      await sendTask("GUI_TASK_HOLD");
      await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes('GUI_TASK_HOLD')`);
      await sendTask("GUI_TASK_TWO");await queueCount(1);
      if(process.env.UWA_REMOTE_PRIMARY_SHOTS){
        w.setContentSize(1360,880);await wait("innerWidth===1360&&innerHeight===880");
        await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
        fs.writeFileSync(path.join(process.env.UWA_REMOTE_PRIMARY_SHOTS,"uwa-ssh-independent-task.png"),(await c.capturePage()).toPNG());
      }
      await js(`${remoteCard}.querySelector('.primary-thread .thread').click()`);
      await wait(`document.querySelector('${pane} .remote-primary-log').innerText.includes('REMOTE_REPLY_second')`);
      assert(!await js(`document.querySelector('${pane} .remote-primary-log').innerText.includes('GUI_TASK')`));
      await js(`${remoteCard}.querySelector('.remote-task-thread .thread').click()`);
      await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes('GUI_TASK_HOLD')`);
      await js(`document.querySelector('${pane} .remote-queue-row[data-state=running] button').click()`);
      await wait(`document.querySelector('${pane} .remote-queue-pause')!==null`);
      await wait(`!!document.querySelector('${pane} .remote-queue-title button')&&!document.querySelector('${pane} .remote-queue-title button').disabled`);
      await js(`document.querySelector('${pane} .remote-queue-title button').click()`);
      await reply("GUI_TASK_TWO");
      assert(!await js(`document.querySelector('${pane} .remote-primary-log').innerText.includes('REMOTE_REPLY')`));
      await js(`${remoteCard}.querySelector('.primary-thread .thread').click()`);
      await wait(`document.querySelector('${pane} .remote-primary-log').innerText.includes('REMOTE_REPLY_second')`);
      assert(!await js(`document.querySelector('${pane} .remote-primary-log').innerText.includes('GUI_TASK')`));
      console.log("PASS remote independent task creation lost response/reload, exactly one primary, separate transcript, durable queue and task stop/resume");
      await connect("uwa-ci-2");
      await wait(`document.querySelector('#connection').title.includes(${literal(fixture.node2)})`);
      await openRemote();
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('暂无消息')");
      assert.equal(await js(`${remoteCard}.dataset.remotePrimaryId`),fixture.primary2);
      assert.equal(await js(`${remoteCard}.querySelectorAll(".remote-task-thread").length`),0);
      assert.equal(await js(`document.querySelector(${literal(input())}).value`),"");
      assert(!await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText.includes('REMOTE_REPLY')"));
      // Actual Git revision changed outside the product. Read must fail, no
      // stale or other-node transcript may be presented as live.
      execFileSync("git",["-C",fixture.repo,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","catalog stale"]);
      await js("document.querySelector('#panes section:not([hidden]) .remote-primary-view-heading button').click()");
      await wait("document.querySelector('#panes section:not([hidden]) .remote-primary-status').innerText.includes('Git base or branch changed')");
      assert.equal(await js("document.querySelector('#panes section:not([hidden]) .remote-primary-log').innerText"),"");
      assert(await js("document.querySelector('#panes section:not([hidden]) .remote-primary-actions button:last-child').disabled"));
      // Local history remains byte-for-byte in IndexedDB and the old local
      // profile is never displayed in the authoritative remote catalog.
      const restored=await js(`new Promise((ok,fail)=>{const q=indexedDB.open("orbit-team",1);q.onerror=()=>fail(q.error);q.onsuccess=()=>{const d=q.result,r=d.transaction("tasks").objectStore("tasks").get("old-local-task");r.onsuccess=()=>{d.close();ok(r.result)}}})`);
      assert.deepEqual(restored,old);
      assert(!await js("document.querySelector('.remote-primary-cards')?.innerText.includes('LocalSameId')"));
      console.log("PASS actual Electron authoritative SSH primary catalog/view, same-ID/path separate nodes, alias reuse, stale Git refusal, local history intact and verified send");
      finish(0);
    }catch(error){finish(1,error);}
  });
});
require("../main.cjs");
