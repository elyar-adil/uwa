// Actual Electron renderer, IPC and two disposable OpenSSH owners.
const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite"),{execFileSync}=require("node:child_process");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SERVER_SETUP_FIXTURE,"utf8"));
const independent=JSON.parse(fs.readFileSync(path.join(f.dir,"receiver-key.json")));
const home=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-server-setup-gui-"));
app.setPath("userData",home);app.setPath("home",home);
process.env.UWA_STATE_DIR=path.join(home,"service");
const {service}=require("../service.cjs"),channel=require("../remote-channel.cjs");
const endpoint={target:"uwa-ci",nodeId:f.binding.nodeId};
let finished=false;
function finish(code,error){
  if(finished)return;finished=true;clearTimeout(deadline);
  if(error)console.error(error);
  for(const release of ["release-gui-recovery","release-gui-rank","release-gui-change"])try{fs.writeFileSync(path.join(f.root,release),"fixture teardown");}catch{}
  channel.closeAll();fs.rmSync(home,{recursive:true,force:true});app.exit(code);
}
const deadline=setTimeout(()=>finish(1,Error("Server enrollment GUI timeout")),150000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code),literal=JSON.stringify;
  const wait=async code=>{
    const end=Date.now()+25000;
    while(!await js(code)){
      if(Date.now()>end)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,1800)"));
      await new Promise(r=>setTimeout(r,100));
    }
  };
  const state=s=>wait(`document.querySelector('.remote-server-panel')?.dataset.serverState===${literal(s)}`);
  const click=text=>js(`[...document.querySelectorAll('.remote-server-actions button')].find(b=>b.innerText.includes(${literal(text)})).click()`);
  const input=fp=>js(`{const f=document.querySelector('#modal');f.elements.fingerprint.value=${literal(fp)};f.requestSubmit()}`);
  async function connect(target){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
    await js(`{const f=document.querySelector('#modal');f.elements.target.value=${literal(target)};f.elements.root.value=${literal(f.root)};f.elements.compatibility.checked=true;f.requestSubmit()}`);
    await wait("!document.querySelector('dialog').open");
  }
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await connect("uwa-ci");await state("setup");
      assert.equal(service("server.lookup",endpoint),null);
      // The real renderer must submit nothing
      // if it is declined, then follows the actual owner's install path.
      const events=()=>fs.existsSync(path.join(f.dir,"channel-events.jsonl"))?fs.readFileSync(path.join(f.dir,"channel-events.jsonl"),"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
      const noRequest=name=>assert.equal(events().filter(e=>e.scenario===name).length,0,"declined/unresolved confirmation must not submit SSH request");
      process.env.UWA_CHANNEL_CASE="native-confirm-cancel";
      await click("安装");await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      await state("setup");noRequest("native-confirm-cancel");
      await decide(false);
      await new Promise(r=>setTimeout(r,250));await state("setup");noRequest("native-confirm-cancel");
      assert.equal(service("server.lookup",endpoint),null);
      process.env.UWA_CHANNEL_CASE="confirm-dialog-error";
      // executeJavaScript serializes its completion value over Electron IPC.
      // Do not return the assigned Function; keep the actual one-shot failure.
      await js(`{const proto=HTMLDialogElement.prototype, show=proto.showModal;
        proto.showModal=function(){proto.showModal=show;throw Error("fixture modal unavailable")};void 0;}`);
      await click("安装");await wait("document.querySelector('#toast').innerText.includes('fixture modal unavailable')");noRequest("confirm-dialog-error");
      process.env.UWA_CHANNEL_CASE="native-confirm-accept";
      await click("安装");await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      await state("setup");noRequest("native-confirm-accept");
      await decide(true);
      await wait("document.querySelector('#modal input[name=fingerprint]')!==null && document.querySelector('dialog').open");
      assert(await js("document.querySelector('.server-verify-guidance').innerText.includes('独立信任')"));
      assert.equal(await js("document.querySelector('#modal input[name=fingerprint]').value"),"");
      await input("0".repeat(64));
      await wait("document.querySelector('#modal p').innerText.includes('fingerprint required')");
      assert.equal(service("server.lookup",endpoint),null);
      await input(independent.fingerprint);await wait("!document.querySelector('dialog').open");await state("ready");
      assert.equal(service("server.lookup",endpoint).fingerprint,independent.fingerprint);
      assert(await js("JSON.parse(localStorage.projects)[0].serverRequired===true"));
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("!!document.querySelector('.remote-primary-cards [data-remote-bot-id]')");
      assert.equal(await js("document.querySelector('.remote-primary-cards [data-remote-bot-id]').dataset.remotePrimaryId"),f.primaryId);
      // Real pinned pane. Submit once, deliberately discard the encrypted
      // admission acknowledgement, and make OpenSSH connect to a closed port.
      // The resident remote daemon is not stopped and can finish independently.
      const pane="#panes section:not([hidden])",log=pane+" .remote-primary-log",status=pane+" .remote-primary-status";
      const composer=pane+" textarea",send=pane+" .remote-primary-actions button:last-child";
      const order=path.join(f.root,"gui-recovery-order");
      const originalTransport=process.env.UWA_SSH_CONFIG;
      channel.closeAll();process.env.UWA_CHANNEL_CASE="gui-rank";
      await js("document.querySelector('.remote-primary-cards .thread').click()");
      await wait(`!document.querySelector(${literal(composer)}).disabled`);
      const rankSend=async text=>{await js(`{const x=document.querySelector(${literal(composer)});x.value=${literal(text)};x.dispatchEvent(new Event("input",{bubbles:true}));}`);await wait(`!document.querySelector(${literal(send)}).disabled`);await js(`document.querySelector(${literal(send)}).click()`);};
      const rankRows=`[...document.querySelectorAll('${pane} .remote-queue-row[data-state=pending]')]`;
      const rankOrder=async expected=>wait(`${rankRows}.map(r=>r.querySelector('span').innerText).join(',')===${literal(expected.join(','))}`);
      const rankClick=async(marker,action)=>{const button=`${rankRows}.find(r=>r.innerText.includes(${literal(marker)}))?.querySelector('[data-remote-order=${action}]')`;await wait(`${button}&&!${button}.disabled`);await js(`${button}.click()`);};
      await rankSend("GUI_RANK_HOLD");await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes('GUI_RANK_HOLD')`);
      assert(await js(`!document.querySelector('${pane} .remote-queue-row[data-state=running] [data-remote-order]')`));
      await rankSend("GUI_RANK_A");await rankOrder(["GUI_RANK_A"]);
      await rankSend("GUI_RANK_B");await rankOrder(["GUI_RANK_A","GUI_RANK_B"]);
      await rankSend("GUI_RANK_C");await rankOrder(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"]);
      await rankClick("GUI_RANK_B","up");await rankOrder(["GUI_RANK_B","GUI_RANK_A","GUI_RANK_C"]);
      await rankClick("GUI_RANK_B","down");await rankOrder(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"]);
      await rankClick("GUI_RANK_C","next");await rankOrder(["GUI_RANK_C","GUI_RANK_A","GUI_RANK_B"]);
      assert(!await js(`Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order)`));
      fs.writeFileSync(path.join(f.root,"release-gui-rank"),"go");
      await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      assert.deepEqual(fs.readFileSync(path.join(f.root,"gui-rank-order"),"utf8").trim().split("\n"),["GUI_RANK_HOLD","GUI_RANK_C","GUI_RANK_A","GUI_RANK_B"]);
      console.log("PASS actual pinned Electron rank Up/Down/Next controls and three exact provider launches");
      channel.closeAll();process.env.UWA_CHANNEL_CASE="gui-change";
      await rankSend("GUI_CHANGE_HOLD");await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes('GUI_CHANGE_HOLD')`);
      await rankSend("GUI_CHANGE_A");await rankOrder(["GUI_CHANGE_A"]);
      await rankSend("GUI_CHANGE_B");await rankOrder(["GUI_CHANGE_A","GUI_CHANGE_B"]);
      const clipped="GUI_CHANGE_CLIPPED_"+"x".repeat(4200);
      await rankSend(clipped);await wait(`${rankRows}.length===3`);
      assert(await js(`${rankRows}.find(r=>r.innerText.includes('GUI_CHANGE_CLIPPED'))?.querySelector('[data-remote-order=edit]')?.disabled`));
      await js(`{const x=document.querySelector(${literal(composer)});x.value="KEEP_DRAFT";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
      await rankClick("GUI_CHANGE_A","edit");await wait("document.querySelector('#modal textarea[name=body]')&&document.querySelector('dialog').open");
      assert.equal(await js("document.querySelector('#modal textarea[name=body]').value"),"GUI_CHANGE_A");
      const edited="GUI_CHANGE_EDITED\n第二行";
      await js(`document.querySelector('#modal textarea[name=body]').value=${literal(edited)}`);
      const rankEditButton=`${rankRows}.find(r=>r.innerText.includes('GUI_CHANGE_A'))?.querySelector('[data-remote-order=edit]')`;
      await wait(`${rankEditButton}&&!${rankEditButton}.disabled`);
      channel.closeAll();process.env.UWA_CHANNEL_CASE="gui-edit-lost";fs.writeFileSync(path.join(f.dir,"channel-drop-gui-edit-lost"),"drop");
      await js("document.querySelector('#modal').requestSubmit()");
      await wait(`document.querySelector('${pane} .remote-primary-composer > small').innerText.includes('队列操作未确认')`);
      assert(await js(`Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order?.action==='edit')`));
      await wait(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].some(b=>b.innerText.includes('核对队列')&&!b.disabled)`);
      await js(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].find(b=>b.innerText.includes('核对队列')).click()`);
      await wait(`${rankRows}[0].querySelector('span').textContent===${literal(edited)}`);
      await wait(`!Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order)`);
      assert.equal(await js(`document.querySelector(${literal(composer)}).value`),"KEEP_DRAFT");
      await rankClick("GUI_CHANGE_B","delete");await decide(false);
      await new Promise(r=>setTimeout(r,150));assert(await js(`${rankRows}.some(r=>r.innerText.includes('GUI_CHANGE_B'))`));
      await rankClick("GUI_CHANGE_B","delete");await decide(true);
      await wait(`${rankRows}.length===2`);
      await rankClick("GUI_CHANGE_CLIPPED","delete");await decide(true);await wait(`${rankRows}.length===1`);
      assert.equal(await js(`document.querySelector(${literal(composer)}).value`),"KEEP_DRAFT");
      fs.writeFileSync(path.join(f.root,"release-gui-change"),"go");await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      assert.deepEqual(fs.readFileSync(path.join(f.root,"gui-change-order"),"utf8").trim().split("\n"),["GUI_CHANGE_HOLD","GUI_CHANGE_EDITED"]);
      console.log("PASS actual pinned Electron remote multiline edit dropped ACK read-only reconciliation, clipped Edit disabled, confirmed Delete never restores draft");
      channel.closeAll();process.env.UWA_CHANNEL_CASE="gui-recovery-unknown";
      await js(`{const x=document.querySelector(${literal(composer)});x.value="GUI_RECOVER_HOLD";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
      await wait(`!document.querySelector(${literal(send)}).disabled`);
      fs.writeFileSync(path.join(f.dir,"channel-drop-gui-recovery-unknown"),"drop");
      await js(`document.querySelector(${literal(send)}).click()`);
      await wait(`document.querySelector('${pane} .remote-primary-actions small').innerText.includes("发送状态未知")`);
      const unknown=await js(`Object.keys(localStorage).filter(k=>k.startsWith("uwa.remote.primary:")).map(k=>JSON.parse(localStorage[k]).intent?.key).find(Boolean)`);
      assert(unknown);
      const remoteQueue=()=>{const db=new DatabaseSync(path.join(f.dir,"home",".uwa","service","state.sqlite"),{readOnly:true});try{db.exec("PRAGMA busy_timeout=3000");return db.prepare("SELECT id,taskId,state FROM primary_queue WHERE requestKey=?").all(unknown);}finally{db.close();}};
      const until=Date.now()+15000;
      while(remoteQueue()[0]?.state!=="running"||!fs.existsSync(order)){
        if(Date.now()>until)throw Error("Original remote task not running");await new Promise(r=>setTimeout(r,50));
      }
      const originalTask=remoteQueue()[0];assert(originalTask.taskId);
      process.env.UWA_SSH_CONFIG=path.join(f.dir,"offline-client");
      process.env.UWA_CHANNEL_CASE="gui-recovery-offline";channel.closeAll();
      await wait(`document.querySelector(${literal(status)}).innerText.includes("正在重连")`);
      assert(await js(`document.querySelector(${literal(send)}).disabled`));
      assert(await js(`document.querySelector(${literal(composer)}).disabled`));
      assert.equal(await js(`document.querySelector(${literal(composer)}).value`),"GUI_RECOVER_HOLD");
      assert.equal(await js(`document.querySelector(${literal(log)}).innerText`),"");
      assert(await js("!document.querySelector('.remote-primary-cards')"));
      fs.writeFileSync(path.join(f.root,"release-gui-recovery"),"go");
      process.env.UWA_SSH_CONFIG=originalTransport;process.env.UWA_CHANNEL_CASE="gui-recovery-restored";channel.closeAll();
      // No refresh click: the active read retry must verify the same key and
      // independently read the scoped catalog and view before enabling controls.
      await wait(`document.querySelector(${literal(log)}).innerText.includes("GUI_RECOVERY_REPLY")`);
      await state("ready");
      assert.equal(await js(`document.querySelector(${literal(composer)}).value`),"GUI_RECOVER_HOLD");
      assert(await js(`document.querySelector(${literal(send)}).disabled`),"unknown intent must stay blocked");
      assert(await js(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].some(b=>b.innerText.includes("核对同一请求")&&!b.disabled)`));
      assert.equal(await js(`Object.keys(localStorage).filter(k=>k.startsWith("uwa.remote.primary:")).map(k=>JSON.parse(localStorage[k]).intent?.key).find(Boolean)`),unknown);
      const rows=remoteQueue();assert.equal(rows.length,1);assert.equal(rows[0].id,originalTask.id);assert.equal(rows[0].taskId,originalTask.taskId);assert.equal(rows[0].state,"completed");
      assert.equal(fs.readFileSync(order,"utf8"),"start\ndone\n");
      assert.equal(events().filter(e=>e.scenario==="gui-recovery-restored"&&e.type==="proof").length,1);
      assert(events().filter(e=>e.scenario==="gui-recovery-restored"&&e.type==="frame").length>=3);
      assert(!events().some(e=>e.scenario==="gui-recovery-restored"&&e.type==="legacy"));
      assert.equal(await js("document.querySelector('.remote-primary-cards [data-remote-bot-id]').dataset.remotePrimaryId"),f.primaryId);
      console.log("PASS actual pinned remote pane auto-recovers read-only after real SSH disconnect; same task ID/receipt and provider count once, draft/unknown intent retained");
      channel.closeAll();
      const reload=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await reload;
      await state("ready");
      assert(!await js("document.querySelector('dialog').open"));
      assert(await js("JSON.parse(localStorage.projects)[0].serverRequired===true"));
      // Independent node with same Bot and workspace remains unpaired.
      await connect("uwa-ci-2");await state("setup");
      assert(!await js("JSON.parse(localStorage.projects)[0].serverRequired"));
      await connect("uwa-ci");await state("ready");
      // Rebound alias points to a real trusted, different SSH node; no data
      // starts flowing over a stale proof after channel reconnect.
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("!!document.querySelector('.remote-primary-cards .thread')");
      await js("document.querySelector('.remote-primary-cards .thread').click()");
      await wait(`!document.querySelector(${literal(composer)}).disabled`);
      channel.closeAll();
      const original=process.env.UWA_SSH_CONFIG;
      process.env.UWA_CHANNEL_CASE="gui-recovery-wrong-node";
      process.env.UWA_SSH_CONFIG=path.join(f.dir,"rebound-client");
      await wait(`document.querySelector(${literal(status)}).innerText.includes("mismatch")`);
      await state("degraded");
      const wrongGreetings=events().filter(e=>e.scenario==="gui-recovery-wrong-node"&&e.type==="greeting").length;
      assert(wrongGreetings>=1);assert(!events().some(e=>e.scenario==="gui-recovery-wrong-node"&&(e.type==="frame"||e.type==="legacy")));
      await new Promise(r=>setTimeout(r,3000));
      assert.equal(events().filter(e=>e.scenario==="gui-recovery-wrong-node"&&e.type==="greeting").length,wrongGreetings);
      assert(await js(`document.querySelector(${literal(send)}).disabled`));
      assert(await js("document.querySelector('.remote-server-description').innerText.includes('mismatch')"));
      process.env.UWA_SSH_CONFIG=original;channel.closeAll();
      await click("核对");await state("ready");
      // Local pin removal is not permission to downgrade historical tabs.
      channel.closeAll();service("server.unpin",endpoint);
      await click("核对");await state("repair");
      assert(!await js("[...document.querySelectorAll('.remote-server-actions button')].some(b=>b.innerText.includes('安装'))"));
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("document.querySelector('.remote-primary-hint').innerText.includes('legacy transport disabled')");
      assert(await js("!document.querySelector('.remote-primary-cards')"));
      await click("验证指纹");await input(independent.fingerprint);await state("ready");
      // Fresh explicit pin, then test the actual scoped Git binding and the
      // finite offline budget. Do not refresh automatically on permanent error.
      channel.closeAll();
      const fresh=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await fresh;await state("ready");
      process.env.UWA_CHANNEL_CASE="gui-recovery-stale-workspace";
      channel.closeAll();
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("!!document.querySelector('.remote-primary-cards .thread')");
      await js("document.querySelector('.remote-primary-cards .thread').click()");
      await wait(`!document.querySelector(${literal(composer)}).disabled`);
      try{
        execFileSync("git",["-C",f.root,"switch","-qc","recovery-fixture-other-branch"]);
        await wait(`document.querySelector(${literal(status)}).innerText.includes("Git base or branch changed")`);
        assert(await js(`document.querySelector(${literal(send)}).disabled`));
        const frames=events().filter(e=>e.scenario==="gui-recovery-stale-workspace"&&e.type==="frame").length;
        await new Promise(r=>setTimeout(r,3000));
        assert.equal(events().filter(e=>e.scenario==="gui-recovery-stale-workspace"&&e.type==="frame").length,frames);
      }finally{execFileSync("git",["-C",f.root,"switch","-q","main"]);}
      // The user may explicitly retry the original workspace after repair.
      await js(`document.querySelector('${pane} .remote-primary-view-heading button').click()`);
      await wait(`!document.querySelector(${literal(composer)}).disabled`);
      process.env.UWA_CHANNEL_CASE="gui-recovery-finite";
      process.env.UWA_SSH_CONFIG=path.join(f.dir,"offline-client");channel.closeAll();
      await wait(`document.querySelector(${literal(status)}).innerText.includes("正在重连")`);
      const end=Date.now()+35000;
      while(!await js(`document.querySelector(${literal(status)}).innerText.includes("请手动刷新")`)){
        if(Date.now()>end)throw Error("Finite retry budget did not stop");
        await new Promise(r=>setTimeout(r,100));
      }
      const attempts=events().filter(e=>e.scenario==="gui-recovery-finite"&&e.type==="greeting").length;
      assert(attempts>=3&&attempts<=8,"bounded read-only reconnect attempts: "+attempts);
      assert(!events().some(e=>e.scenario==="gui-recovery-finite"&&(e.type==="frame"||e.type==="legacy")));
      await new Promise(r=>setTimeout(r,3000));
      assert.equal(events().filter(e=>e.scenario==="gui-recovery-finite"&&e.type==="greeting").length,attempts);
      assert(await js(`document.querySelector(${literal(send)}).disabled`));
      process.env.UWA_SSH_CONFIG=original;channel.closeAll();
      // Explicit manual recovery after exhaustion, then remove owner pin while
      // a new auto-recovery is waiting. The old pane must not overwrite repair
      // state or send any frame even if network access comes back.
      await js(`document.querySelector('${pane} .remote-primary-view-heading button').click()`);
      await wait(`!document.querySelector(${literal(composer)}).disabled`);
      process.env.UWA_CHANNEL_CASE="gui-recovery-explicit-repair";
      process.env.UWA_SSH_CONFIG=path.join(f.dir,"offline-client");channel.closeAll();
      await wait(`document.querySelector(${literal(status)}).innerText.includes("正在重连")`);
      service("server.unpin",endpoint);process.env.UWA_SSH_CONFIG=original;channel.closeAll();
      await click("核对");await state("repair");
      await wait(`document.querySelector(${literal(status)}).innerText.includes("验证状态已变化")`);
      await state("repair");
      assert(!events().some(e=>e.scenario==="gui-recovery-explicit-repair"&&(e.type==="frame"||e.type==="legacy")));
      assert(await js(`document.querySelector(${literal(send)}).disabled`));
      assert.equal(await js(`document.querySelector(${literal(composer)}).value`),"GUI_RECOVER_HOLD");
      assert.equal(fs.readFileSync(order,"utf8"),"start\ndone\n");
      console.log("PASS pinned GUI stale real Git binding halts reads, bounded offline retry stops with manual refresh and explicit repair state unchanged, no mutation/fallback");
      console.log("PASS actual Electron guided owner authorization, independent fingerprint rejection/verification, automatic reload reconnect, same-ID other node isolation, changed-alias degraded status and no-downgrade repair");
      finish(0);
    }catch(error){finish(1,error);}
  });
});
require("../main.cjs");
