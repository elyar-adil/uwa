// Actual Electron renderer, IPC and two disposable OpenSSH owners.
const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict"),{DatabaseSync}=require("node:sqlite"),{execFileSync}=require("node:child_process");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SERVER_SETUP_FIXTURE,"utf8"));
const independent=JSON.parse(fs.readFileSync(path.join(f.dir,"receiver-key.json")));
const home=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-server-setup-gui-"));
app.setPath("userData",home);app.setPath("home",home);
process.env.UWA_STATE_DIR=path.join(home,"service");
const {service}=require("../service.cjs"),channel=require("../remote-channel.cjs");
const endpoint={target:"uwa-ci",nodeId:f.binding.nodeId};
let finished=false,closureDeadline;
function finish(code,error){
  if(finished)return;finished=true;clearTimeout(deadline);clearTimeout(closureDeadline);
  if(error)console.error(error);
  for(const release of ["release-gui-recovery","release-gui-rank","release-gui-change","release-gui-provider-closure"])try{fs.writeFileSync(path.join(f.root,release),"fixture teardown");}catch{}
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
      // Actual native Electron drag. The renderer captures a verified revision;
      // another signed owner can change it while the mouse is held.
      const cdp=c.debugger;cdp.attach("1.3");
      await js(`(()=>{window.__remoteDrags=[];for(const type of ["dragstart","drop"])document.addEventListener(type,e=>window.__remoteDrags.push({type,trusted:e.isTrusted}),true)})()`);
      const rankId=marker=>js(`${rankRows}.find(r=>r.querySelector('span').innerText===${literal(marker)}).dataset.queueId`);
      const sel=(id,handle=false)=>`${pane} .remote-queue-row[data-queue-id="${id}"]${handle?" [data-remote-order=move]":""}`;
      const bounds=selector=>js(`(()=>{const e=document.querySelector(${literal(selector)});e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height,x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      async function beginDrag(source,anchor){
        const selector=sel(source,true);await wait(`!!document.querySelector(${literal(selector)})&&!document.querySelector(${literal(selector)}).disabled`);
        w.focus();c.focus();await js(`document.querySelector(${literal(selector)}).focus()`);
        await bounds(sel(anchor));const a=await bounds(selector);
        await cdp.sendCommand('Input.setInterceptDrags',{enabled:true});
        const intercepted=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{cdp.removeListener('message',on);reject(Error('native remote drag not intercepted'))},5000);function on(_,method,p){if(method==='Input.dragIntercepted'){clearTimeout(timer);cdp.removeListener('message',on);resolve(p.data)}}cdp.on('message',on)});
        await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x:a.x,y:a.y,button:'left',buttons:1,clickCount:1});
        await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:a.x+12,y:a.y+12,button:'left',buttons:1});
        const data=await intercepted;await wait(`!!document.querySelector('${pane} .remote-queue-dragging')`);return data;
      }
      async function dropDrag(data,anchor,where){
        const b=await bounds(sel(anchor)),x=b.left+Math.max(30,b.width*.45),y=b.top+Math.max(3,b.height*(where==='before'?.2:.8));
        await cdp.sendCommand('Input.dispatchDragEvent',{type:'dragEnter',x,y,data});
        await cdp.sendCommand('Input.dispatchDragEvent',{type:'dragOver',x,y,data});
        await cdp.sendCommand('Input.dispatchDragEvent',{type:'drop',x,y,data});
        await cdp.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
        await cdp.sendCommand('Input.setInterceptDrags',{enabled:false});
      }
      const [rankA,rankB,rankC]=await Promise.all(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"].map(rankId));
      const rankState=()=>{const db=new DatabaseSync(path.join(f.dir,"home",".uwa","service","state.sqlite"),{readOnly:true});try{db.exec("PRAGMA busy_timeout=3000");return db.prepare("SELECT requestKey,receipt FROM primary_queue_mutations WHERE sessionId=? ORDER BY rowid").all(f.primaryId);}finally{db.close();}};
      // Drop BEFORE and AFTER through the actual mouse. No local queue
      // reconstruction: the authoritative signed mutation receipt is durable.
      await dropDrag(await beginDrag(rankC,rankA),rankA,"before");await rankOrder(["GUI_RANK_C","GUI_RANK_A","GUI_RANK_B"]);
      await dropDrag(await beginDrag(rankC,rankB),rankB,"after");await rankOrder(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"]);
      const twoMoves=rankState().length;assert.equal(twoMoves,2);
      // Explicit refresh cancels the original gesture and a later native drop
      // must not submit any mutation from the replaced render snapshot.
      const stale=await beginDrag(rankC,rankA);
      await js(`document.querySelector('${pane} .remote-primary-view-heading button').click()`);
      await wait(`!document.querySelector('${pane} .remote-queue-dragging')`);
      await wait(`!document.querySelector(${literal(sel(rankC,true))}).disabled`);
      await dropDrag(stale,rankA,"before");await rankOrder(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"]);assert.equal(rankState().length,twoMoves);
      // A separate actual authenticated owner connection wins the CAS while
      // the drag is held. The drop must use its captured stale revision.
      const race=await beginDrag(rankC,rankA),requester=channel.createRequester(29),pin=service("server.lookup",endpoint),scope={binding:f.binding,id:f.primaryId,botId:f.botId};
      const prior=await requester.request(pin,"primary.desktopView",scope);
      const won=await requester.request(pin,"primary.queueMove",{...scope,key:"ssh-order:gui-drag-race",queueId:rankB,anchorId:rankA,expectedRevision:prior.queueRevision,position:"before"});
      assert.equal(won.resultRevision,prior.queueRevision+1);
      await rankOrder(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"]); // no optimistic changes
      await dropDrag(race,rankA,"before");await rankOrder(["GUI_RANK_B","GUI_RANK_A","GUI_RANK_C"]);
      assert.equal(rankState().length,twoMoves+1,"stale native drop must not create a durable mutation");
      assert(!await js(`Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order)`));
      await rankClick("GUI_RANK_B","down");await rankOrder(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"]);
      // The actual remote move is accepted but its encrypted ACK is lost.
      // The UI retains exactly one mutation intent and reconciles by its key.
      const lost=await beginDrag(rankC,rankA),beforeLost=rankState().length;
      channel.closeAll();process.env.UWA_CHANNEL_CASE="gui-drag-lost";fs.writeFileSync(path.join(f.dir,"channel-drop-gui-drag-lost"),"drop");
      await dropDrag(lost,rankA,"before");await wait(`document.querySelector('${pane} .remote-primary-composer > small').innerText.includes('队列操作未确认')`);
      const intent=await js(`Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).map(k=>JSON.parse(localStorage[k]).order).find(Boolean)`);
      assert.equal(intent.queueId,rankC);assert.equal(intent.anchorId,rankA);assert.equal(intent.position,"before");
      await wait(`${rankRows}.every(r=>r.querySelector('[data-remote-order=move]').disabled)`);
      // The composer locks as soon as the durable local intent is prepared;
      // wait independently for the actual encrypted response drop and commit.
      const ackDeadline=Date.now()+15000;
      while(!rankState().some(r=>r.requestKey===intent.requestKey)||!events().some(e=>e.scenario==="gui-drag-lost"&&e.type==="drop")){
        if(Date.now()>ackDeadline)throw Error("Expected durable remote drag receipt and actual encrypted ACK drop");
        await new Promise(r=>setTimeout(r,50));
      }
      assert.equal(rankState().length,beforeLost+1);assert.equal(rankState().filter(r=>r.requestKey===intent.requestKey).length,1);
      assert.equal(events().filter(e=>e.scenario==="gui-drag-lost"&&e.type==="drop").length,1);
      process.env.UWA_CHANNEL_CASE="gui-drag-receipt";
      await wait(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].some(b=>b.innerText.includes('核对队列')&&!b.disabled)`);
      await js(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].find(b=>b.innerText.includes('核对队列')).click()`);
      await rankOrder(["GUI_RANK_C","GUI_RANK_A","GUI_RANK_B"]);
      await wait(`!Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order)`);
      assert.equal(rankState().length,beforeLost+1,"receipt lookup must never resend the drag mutation");
      await dropDrag(await beginDrag(rankC,rankB),rankB,"after");await rankOrder(["GUI_RANK_A","GUI_RANK_B","GUI_RANK_C"]);
      const trusted=await js("window.__remoteDrags");assert(trusted.filter(e=>e.type==='dragstart'&&e.trusted).length>=5,JSON.stringify(trusted));assert(trusted.filter(e=>e.type==='drop'&&e.trusted).length>=4,JSON.stringify(trusted));
      cdp.detach();process.env.UWA_CHANNEL_CASE="gui-rank";
      console.log("PASS actual trusted remote native drag before/after, refresh cancellation, competing signed owner stale CAS rejection, lost ACK exact receipt with no duplicate mutation");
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
      const mutations=()=>{const db=new DatabaseSync(path.join(f.dir,"home",".uwa","service","state.sqlite"),{readOnly:true});try{db.exec("PRAGMA busy_timeout=3000");return db.prepare("SELECT requestKey,receipt FROM primary_queue_mutations WHERE sessionId=? ORDER BY rowid").all(f.primaryId)}finally{db.close()}};
      async function holdQuietView(scenario){
        const held=path.join(f.dir,"channel-hold-"+scenario);
        channel.closeAll();process.env.UWA_CHANNEL_CASE=scenario;fs.writeFileSync(held,"1");
        const until=Date.now()+10000;
        while(!events().some(e=>e.scenario===scenario&&e.type==="hold")){
          if(Date.now()>until)throw Error("actual signed quiet refresh was not held: "+scenario);await new Promise(r=>setTimeout(r,50));
        }
        assert(await js(`document.querySelector('${pane} .remote-primary-view-heading button').disabled`));return held;
      }
      async function nativeClick(selector){
        await js(`(()=>{window.__trustedOwnerConfirm=false;document.querySelector(${literal(selector)}).addEventListener('click',e=>window.__trustedOwnerConfirm=e.isTrusted,{once:true})})()`);
        const cdp=c.debugger;cdp.attach("1.3");w.focus();c.focus();
        try{
          const point=await js(`(()=>{const r=document.querySelector(${literal(selector)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
          await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mousePressed",...point,button:"left",buttons:1,clickCount:1});
          await cdp.sendCommand("Input.dispatchMouseEvent",{type:"mouseReleased",...point,button:"left",buttons:0,clickCount:1});
        }finally{cdp.detach();}
        assert(await js("window.__trustedOwnerConfirm"));
      }
      const editBefore=mutations().length,heldEdit=await holdQuietView("gui-edit-lost");
      await nativeClick("#modal .primary");
      await new Promise(r=>setTimeout(r,150));assert.equal(mutations().length,editBefore);
      assert(await js("document.querySelector('#modal .primary').disabled"));
      // The current view's response is already held inside the transport;
      // only the subsequent mutation response is deliberately dropped.
      fs.writeFileSync(path.join(f.dir,"channel-drop-gui-edit-lost"),"drop");fs.unlinkSync(heldEdit);
      await wait(`document.querySelector('${pane} .remote-primary-composer > small').innerText.includes('队列操作未确认')`);
      assert(await js(`Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order?.action==='edit')`));
      await wait(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].some(b=>b.innerText.includes('核对队列')&&!b.disabled)`);
      await js(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].find(b=>b.innerText.includes('核对队列')).click()`);
      await wait(`${rankRows}[0].querySelector('span').textContent===${literal(edited)}`);
      await wait(`!Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order)`);
      assert.equal(await js(`document.querySelector(${literal(composer)}).value`),"KEEP_DRAFT");
      assert.equal(mutations().length,editBefore+1);assert.equal(events().filter(e=>e.scenario==="gui-edit-lost"&&e.type==="drop").length,1);
      await rankClick("GUI_CHANGE_B","delete");await decide(false);
      await new Promise(r=>setTimeout(r,150));assert(await js(`${rankRows}.some(r=>r.innerText.includes('GUI_CHANGE_B'))`));
      await rankClick("GUI_CHANGE_B","delete");
      await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      // Hold the actual signed quiet-view response while the user confirms.
      // The held provider prevents legitimate queue state changes.
      const confirmationCase="gui-confirm-refresh",countBefore=mutations().length,held=await holdQuietView(confirmationCase);
      await nativeClick("dialog.owner-confirm [data-decision=confirm]");await wait("!document.querySelector('dialog.owner-confirm')");
      await new Promise(r=>setTimeout(r,150));assert.equal(mutations().length,countBefore);
      fs.unlinkSync(held);
      await wait(`${rankRows}.length===2`);
      assert.equal(mutations().length,countBefore+1);
      assert.equal(events().filter(e=>e.scenario===confirmationCase&&e.type==="hold").length,1);
      console.log("PASS actual trusted remote Edit/Delete confirmation held across a signed quiet refresh, exact one mutation each, dropped edit ACK reconciled");
      await rankClick("GUI_CHANGE_CLIPPED","delete");await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      const staleBefore=mutations().length,staleHeld=await holdQuietView("gui-confirm-stale");
      // A separately authenticated owner changes the queue revision after
      // the actual old read response was held. The confirmed delete must
      // never be reinterpreted at the new revision.
      process.env.UWA_CHANNEL_CASE="gui-confirm-stale-other";
      const dialogRequester=channel.createRequester(29),dialogPin=service("server.lookup",endpoint),dialogScope={binding:f.binding,id:f.primaryId,botId:f.botId};
      const dialogPrior=await dialogRequester.request(dialogPin,"primary.desktopView",dialogScope);
      const [first,clip]=dialogPrior.queue.filter(q=>q.state==="pending");
      assert(first.body.includes("GUI_CHANGE_EDITED"));assert(clip.body.includes("GUI_CHANGE_CLIPPED"));
      const moved=await dialogRequester.request(dialogPin,"primary.queueMove",{...dialogScope,key:"ssh-order:gui-confirm-stale-other",queueId:clip.id,anchorId:first.id,expectedRevision:dialogPrior.queueRevision,position:"before"});
      assert.equal(moved.resultRevision,dialogPrior.queueRevision+1);
      await nativeClick("dialog.owner-confirm [data-decision=confirm]");await wait("!document.querySelector('dialog.owner-confirm')");
      assert.equal(mutations().length,staleBefore+1);fs.unlinkSync(staleHeld);
      await wait(`${rankRows}[0].innerText.includes('GUI_CHANGE_CLIPPED')&&${rankRows}.length===2`);
      await wait(`!Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order)`);
      assert.equal(mutations().length,staleBefore+1,"stale owner confirmation must not commit or be replayed");
      await rankClick("GUI_CHANGE_CLIPPED","down");await wait(`${rankRows}[0].innerText.includes('GUI_CHANGE_EDITED')`);
      console.log("PASS signed competing owner changes revision during confirmed Delete; stale user action rejected, both messages preserved");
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
      // All original enrollment/recovery gates completed within their
      // unchanged 150s deadline. The added independent Bot flow gets its
      // own bounded deadline rather than extending the previous gate.
      clearTimeout(deadline);closureDeadline=setTimeout(()=>finish(1,Error("Provider conflict closure GUI timeout")),60000);
      // New isolated remote fixture Bot; preserve the original provider test
      // lane used by the subsequent actual signed CLI validation.
      const fixtureBot=JSON.parse(execFileSync("node",["-e",`const {service}=require('./service.cjs');const bot=service('bot.create',{name:'ProviderClosureFixture',agent:'opencode'});const primary=service('primary.ensure',{botId:bot.id,root:process.argv[1]});console.log(JSON.stringify({botId:bot.id,primaryId:primary.id}));`,f.root],{
        cwd:path.resolve(__dirname,".."),env:{...process.env,HOME:path.join(f.dir,"home"),UWA_STATE_DIR:path.join(f.dir,"home",".uwa","service")},encoding:"utf8"}));
      await click("验证指纹");await input(independent.fingerprint);await state("ready");
      async function openClosureBot(){
        await js("document.querySelector('.remoteCatalogRead').click()");
        const card=`.remote-primary-cards [data-remote-bot-id="${fixtureBot.botId}"] .thread`;
        await wait(`!!document.querySelector(${literal(card)})`);await js(`document.querySelector(${literal(card)}).click()`);
        await wait(`!document.querySelector(${literal(composer)}).disabled`);
      }
      await openClosureBot();
      await rankSend("GUI_PROVIDER_CLOSURE_ESTABLISH");await wait(`document.querySelector(${literal(log)}).innerText.includes("GUI_PROVIDER_ESTABLISHED")`);
      await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      await rankSend("GUI_PROVIDER_CLOSURE_HOLD");await wait(`document.querySelector('${pane} .remote-queue-row[data-state=running]')?.innerText.includes("GUI_PROVIDER_CLOSURE_HOLD")`);
      await rankSend("GUI_PROVIDER_CLOSURE_LATER");await rankOrder(["GUI_PROVIDER_CLOSURE_LATER"]);
      const guiLaunchFile=path.join(f.root,"gui-provider-closure-order");
      fs.writeFileSync(path.join(f.root,"release-gui-provider-closure"),"go");
      const closeSelector=`${pane} .remote-queue-row[data-state=unknown] [data-remote-order=close-conflict]`,resumeSelector=pane+" [data-remote-resume]";
      await wait(`document.querySelector(${literal(closeSelector)})&&!document.querySelector(${literal(closeSelector)}).disabled`);
      assert(await js(`document.querySelector(${literal(resumeSelector)}).disabled`));
      const guiLaunches=()=>fs.readFileSync(guiLaunchFile,"utf8").trim().split("\n").map(JSON.parse);
      const beforeClosure=guiLaunches();assert.equal(beforeClosure.length,2);assert.equal(beforeClosure[1].resume,"gui-established-provider");
      assert.throws(()=>process.kill(beforeClosure[1].pid,0),{code:"ESRCH"});
      const closureMutations=()=>{const db=new DatabaseSync(path.join(f.dir,"home",".uwa","service","state.sqlite"),{readOnly:true});try{db.exec("PRAGMA busy_timeout=3000");return db.prepare("SELECT requestKey,receipt FROM primary_queue_mutations WHERE sessionId=?").all(fixtureBot.primaryId)}finally{db.close()}};
      await js(`document.querySelector(${literal(closeSelector)}).click()`);await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      assert(await js("document.querySelector('dialog.owner-confirm').innerText.includes('原执行结果仍未知')"));
      await nativeClick("dialog.owner-confirm [data-decision=cancel]");await wait("!document.querySelector('dialog.owner-confirm')");
      assert.equal(closureMutations().length,0);assert.deepEqual(guiLaunches(),beforeClosure);
      await wait(`!document.querySelector(${literal(closeSelector)}).disabled`);await js(`document.querySelector(${literal(closeSelector)}).click()`);
      await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      const heldClosure=await holdQuietView("gui-conflict-close-lost");
      await nativeClick("dialog.owner-confirm [data-decision=confirm]");await wait("!document.querySelector('dialog.owner-confirm')");
      assert.equal(closureMutations().length,0);fs.writeFileSync(path.join(f.dir,"channel-drop-gui-conflict-close-lost"),"drop");fs.unlinkSync(heldClosure);
      await wait(`document.querySelector('${pane} .remote-primary-composer > small').innerText.includes('队列操作未确认')`);
      const closureIntent=await js(`Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).map(k=>JSON.parse(localStorage[k]).order).find(o=>o?.action==='close-conflict')`);
      assert(closureIntent?.acknowledgedUnknown&&closureIntent.terminalSeq>0);
      const untilClosure=Date.now()+15000;while(!closureMutations().some(r=>r.requestKey===closureIntent.requestKey)||!events().some(e=>e.scenario==="gui-conflict-close-lost"&&e.type==="drop")){
        if(Date.now()>untilClosure)throw Error("actual remote conflict closure receipt lost was not observed");await new Promise(r=>setTimeout(r,50));
      }
      assert.equal(closureMutations().length,1);assert.deepEqual(guiLaunches(),beforeClosure);
      console.log("PASS actual trusted provider closure confirmed during held read; remote receipt committed exactly once and encrypted ACK dropped");
      // A renderer reload retains only the same intent; no fresh closure or
      // later provider launch is permitted before explicit reconciliation.
      channel.closeAll();const closureReload=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await closureReload;await state("ready");await openClosureBot();
      await wait(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].some(b=>b.innerText.includes('核对队列')&&!b.disabled)`);
      assert(await js(`document.querySelector(${literal(resumeSelector)}).disabled`));
      assert.equal(await js(`Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).map(k=>JSON.parse(localStorage[k]).order).find(o=>o?.action==='close-conflict').requestKey`),closureIntent.requestKey);
      console.log("PASS actual renderer reload retains old provider closure intent and blocks Resume");
      process.env.UWA_CHANNEL_CASE="gui-conflict-close-receipt";
      await js(`[...document.querySelectorAll('${pane} .remote-primary-actions button')].find(b=>b.innerText.includes('核对队列')).click()`);
      await wait(`!Object.keys(localStorage).filter(k=>k.startsWith('uwa.remote.primary:')).some(k=>JSON.parse(localStorage[k]).order?.action==='close-conflict')`);
      await wait(`document.querySelector(${literal(resumeSelector)})&&!document.querySelector(${literal(resumeSelector)}).disabled`);
      assert.equal(closureMutations().length,1);assert.deepEqual(guiLaunches(),beforeClosure);
      await wait(`document.querySelector(${literal(log)}).innerText.includes("已核对结束 · 原结果未知")`);
      console.log("PASS exact provider closure receipt leaves original unknown history and queue paused");
      await nativeClick(resumeSelector);await wait(`document.querySelector(${literal(log)}).innerText.includes("GUI_PROVIDER_EXPLICIT_RESUME")`);
      await wait(`document.querySelector('${pane} .remote-primary-queue').hidden`);
      assert.equal(guiLaunches().length,3);assert.equal(guiLaunches()[2].marker,"GUI_PROVIDER_CLOSURE_LATER");assert.equal(guiLaunches()[2].resume,null);
      console.log("PASS actual pinned Electron conflict closure decline/confirm, held signed read, encrypted ACK loss, renderer reload same-key receipt, separate trusted Resume starts new context once");
      finish(0);
    }catch(error){finish(1,error);}
  });
});
require("../main.cjs");
