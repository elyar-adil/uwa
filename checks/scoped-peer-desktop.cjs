// Actual Electron renderer/IPC and two real disposable SSH Servers. The
// fixture deliberately loses one IPC acknowledgement AFTER real acceptance.
const {app}=require("electron"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SCOPED_PEER_FIXTURE,"utf8")),a=f.address.a,b=f.address.b;
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-scoped-peer-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),realRequest=backend.request;
let dropped=null,drop=true,historyReads=0,historyHold=null;
backend.request=async q=>{
  if(q.op==="remoteTaskStateHistory")historyReads++;
  const result=await realRequest(q);
  if(q.op==="remoteTaskStateHistory"&&historyHold){
    const hold=historyHold;hold.received=true;await new Promise(resolve=>hold.release=resolve);
  }
  if(drop&&q.op==="remotePeerOffer"&&q.route?.target==="source-owned-b"){
    drop=false;dropped=result.id;throw Error("REMOTE_UNCONFIRMED: fixture lost IPC acknowledgement");
  }
  return result;
};
const cli=(...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(__dirname,"../cli.cjs"),...args],{encoding:"utf8",timeout:30000}));
const owner=(side,...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(f.dir,side,".uwa","remote-runtime","cli.cjs"),...args],{
  env:{...process.env,HOME:path.join(f.dir,side),UWA_STATE_DIR:path.join(f.dir,side,".uwa","service")},encoding:"utf8",timeout:30000}));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let finished=false,failureProbe=()=>{};
function finish(code,error){if(finished)return;finished=true;clearTimeout(deadline);if(error){console.error(error);try{failureProbe()}catch(e){console.error("Fixture diagnostic unavailable:",e.message);}}for(const name of ["offline","drop-reply","drop-reply-offline","drop-reply-id"]){try{fs.unlinkSync(path.join(f.dir,name));}catch{}}channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("remote-owner routes GUI timeout")),180000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=async x=>{try{return await c.executeJavaScript(x)}catch(e){throw Error("Renderer fixture expression failed: "+x+"; "+e.message)}},literal=JSON.stringify;
  async function wait(code){
    const until=Date.now()+20000;
    while(!await js(code)){if(Date.now()>until)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,2200)"));await pause(100);}
  }
  const click=async label=>{const expr=`[...document.querySelectorAll('.peer-routes-dialog button')].find(b=>b.innerText===${literal(label)}&&!b.disabled)`;await wait(`!!(${expr})`);await js(`(${expr}).click()`);};
  const val=(selector,v)=>js(`{const x=document.querySelector(${literal(selector)});x.value=${literal(v)};x.dispatchEvent(new Event("change",{bubbles:true}));}`);
  const card=async(id,label)=>{const expr=`[...document.querySelector('[data-route-id='+CSS.escape(${literal(id)})+']')?.querySelectorAll('button')||[]].find(b=>b.innerText===${literal(label)}&&!b.disabled)`;await wait(`!!(${expr})`);await js(`(${expr}).click()`);};
  const json=async()=>JSON.parse(await js("document.querySelector('.peer-routes-dialog textarea[readonly]').value"));
  const openOutboxRow=async()=>{
    await wait("!!document.querySelector('.peer-outbox-row:not(:disabled)')&&[...document.querySelectorAll('.peer-routes-dialog button')].some(b=>b.innerText==='刷新'&&!b.disabled)");
    await js("document.querySelector('.peer-outbox-row:not(:disabled)').click()");
  };
  async function connect(side){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");
    await js(`{const m=document.querySelector('#modal');m.elements.target.value=${literal(side.ssh)};m.elements.root.value=${literal(side.binding.root)};m.requestSubmit()}`);
    await wait("!document.querySelector('#modal').closest('dialog').open");
    await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");
  }
  async function select(side){
    await js(`[...document.querySelectorAll('#projects button')].find(b=>b.title.includes(${literal(side.ssh)})).click()`);
    await wait(`document.querySelector('#projects .selected')?.title.includes(${literal(side.ssh)})`);
    await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");
  }
  async function panel(){
    await js("document.querySelector('.peer-routes-entry button').click()");
    await wait("!!document.querySelector('.peer-routes-dialog h4')");
  }
  async function close(){await click("关闭");await wait("!document.querySelector('.peer-routes-dialog')");}
  async function offerForm(target){
    await click("新建发信路由");await wait("document.querySelectorAll('.peer-routes-dialog select').length===2");
    assert.equal(await js("document.querySelector('.peer-routes-dialog input').value"),"");
    await val(".peer-routes-dialog select:nth-of-type(1)",a.botId).catch(()=>{});
    await js("{const s=document.querySelectorAll('.peer-routes-dialog select')[1];s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}));}");
    await click("读取固定目标 Bots");await wait("document.querySelectorAll('.peer-routes-dialog select').length===3");
    assert.equal(await js("document.querySelectorAll('.peer-routes-dialog select')[2].value"),b.botId);
    await val(".peer-routes-dialog input",target);
  }
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await js("document.querySelector('#plugin-peer-routes').click()");
      await connect(a);await connect(b);await select(a);
      // User discovers execution history from visible messages, no UUID.
      const history=f.historyFixture,pane="#panes section:not([hidden])";
      const originalCount=fs.readFileSync(path.join(a.binding.root,"history-starts"),"utf8");
      const countRequests=()=>historyReads;
      const openSession=async(session)=>{
        await wait("!!document.querySelector('.remoteCatalogRead:not(:disabled)')");
        await js("document.querySelector('.remoteCatalogRead').click()");
        const selector=session?".remote-task-thread[data-remote-task-id="+literal(session)+"] button":".remote-primary-cards .primary-thread button";
        await wait(`!!document.querySelector(${literal(selector)})`);
        await js(`document.querySelector(${literal(selector)}).click()`);
        await wait(`!!document.querySelector('${pane} .remote-history-open')`);
      };
      const inspect=async(body,states,older=false)=>{
        const expression=`[...document.querySelectorAll('${pane} .remote-primary-message')].find(x=>x.innerText.includes(${literal(body)}))?.querySelector('.remote-history-open')`;
        await wait(`!!(${expression})`);
        const before=countRequests();await js(`(${expression}).click()`);
        await wait("!!document.querySelector('.remote-history-dialog .remote-history-row')");
        const rows=()=>js("[...document.querySelectorAll('.remote-history-dialog .remote-history-row')].map(x=>x.dataset.state)");
        assert.deepEqual(await rows(),states);
        assert.equal(countRequests(),before+1);
        assert(await js("document.querySelector('.remote-history-dialog').innerText.includes('不验证外部副作用')"));
        assert(!await js("document.querySelector('.remote-history-dialog').innerText.includes('HISTORY_REPLY')"));
        if(older){
          // The compact dialog must stay within the viewport; screenshots
          // contain only synthetic fixture data, never the real user profile.
          assert(await js("(()=>{const d=document.querySelector('.remote-history-dialog'),r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&d.scrollWidth<=d.clientWidth+1})()"));
          const light=await js("document.body.classList.contains('light')");
          w.setContentSize(920,600);await wait("innerWidth===920&&innerHeight===600");
          for(const theme of ["light","dark"]){
            await js(`document.body.classList.toggle("light",${theme==="light"})`);
            await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
            assert(await js("(()=>{const d=document.querySelector('.remote-history-dialog'),r=d.getBoundingClientRect(),h=d.querySelector('h2').getBoundingClientRect(),l=d.querySelector('.remote-history-list'),p=d.querySelector('.remote-history-controls').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&h.top>=r.top&&p.bottom<=r.bottom&&d.scrollHeight<=d.clientHeight+1&&l.scrollHeight>l.clientHeight&&l.scrollWidth<=l.clientWidth+1})()"));
            if(process.env.UWA_HISTORY_SCREENSHOT)fs.writeFileSync(process.env.UWA_HISTORY_SCREENSHOT.replace(/\.png$/, "-"+theme+".png"),(await c.capturePage()).toPNG());
          }
          await js(`document.body.classList.toggle("light",${light})`);
          w.setContentSize(1360,880);await wait("innerWidth===1360&&innerHeight===880");
          w.focus();c.focus();
          await js("document.querySelector('[data-history-action=earlier]').focus()");
          await wait("document.hasFocus()&&document.activeElement?.dataset.historyAction==='earlier'&&!document.activeElement.disabled");
          c.sendInputEvent({type:"keyDown",keyCode:"Enter"});c.sendInputEvent({type:"char",keyCode:"\r"});c.sendInputEvent({type:"keyUp",keyCode:"Enter"});
          await wait("document.querySelectorAll('.remote-history-dialog .remote-history-row').length===4");
          assert.deepEqual(await rows(),["running","unknown","running","unknown"]);
          await wait("document.activeElement?.dataset.historyAction==='latest'");
          assert.equal(countRequests(),before+2);
          // The focused latest button is again actionable with native Space.
          c.sendInputEvent({type:"keyDown",keyCode:"Space"});c.sendInputEvent({type:"char",keyCode:" "});c.sendInputEvent({type:"keyUp",keyCode:"Space"});
          await wait("document.querySelectorAll('.remote-history-dialog .remote-history-row').length===20");
          await wait("document.activeElement?.dataset.historyAction==='latest'");
          assert.equal(countRequests(),before+3);
        }
        await js("document.querySelector('.remote-history-dialog button[aria-label=关闭执行状态记录]').click()");
        await wait("!document.querySelector('.remote-history-dialog')");
      };
      await openSession(null);
      assert(!await js("document.querySelector('.remote-history-dialog')"));
      assert.equal(historyReads,0,"opening and polling a conversation must not auto-read task history");
      await inspect("HISTORY_COMPLETE",["running","completed"]);
      historyHold={received:false};
      const pendingHistory=`[...document.querySelectorAll('${pane} .remote-primary-message')].find(x=>x.innerText.includes("HISTORY_COMPLETE"))?.querySelector('.remote-history-open')`;
      await wait(`!!(${pendingHistory})`);await js(`(${pendingHistory}).click()`);
      const endHistory=Date.now()+15000;
      while(!historyHold.received){assert(Date.now()<endHistory,"actual held history reply missing");await pause(50);}
      await js("document.querySelector('.remote-history-dialog button[aria-label=关闭执行状态记录]').click()");
      await wait("!document.querySelector('.remote-history-dialog')");
      historyHold.release();historyHold=null;
      await pause(100);
      assert(!await js("document.querySelector('.remote-history-dialog')"),"late actual read must not reopen closed history");
      await openSession(history.cancelSession);await inspect("HISTORY_CANCEL",["running","cancelling","cancelled"]);
      await openSession(history.recoverSession);
      await inspect("HISTORY_RECOVER",[...Array.from({length:9},()=>["running","unknown"]).flat(),"running","completed"],true);
      assert.equal(fs.readFileSync(path.join(a.binding.root,"history-starts"),"utf8"),originalCount);
      assert.equal(historyReads,6,"only explicit history actions, earlier and latest pages, no polling");
      console.log("PASS actual Electron lazy remote task history completed/cancelled/unknown recovery, cursor and no provider replay");
      // The existing latest-history page omits the first unstarted message.
      // Its separate bounded incoming queue is visible without entering IDs.
      const incoming=f.incomingFixture;
      const incomingCard=`.remote-primary-cards [data-remote-bot-id=${literal(incoming.botId)}] .primary-thread button`;
      await wait(`!!document.querySelector(${literal(incomingCard)})`);
      await js(`document.querySelector(${literal(incomingCard)}).click()`);
      await wait(`document.querySelector('${pane} .remote-incoming-queue summary')?.innerText.includes('21 待处理')`);
      const paneSelector=literal(pane+" .remote-incoming-queue");
      await js(`document.querySelector(${paneSelector}).querySelector('summary').click()`);
      await wait(`document.querySelector(${paneSelector}).querySelector('details').open`);
      assert.equal(await js(`document.querySelector(${paneSelector}).querySelectorAll('.remote-incoming-row').length`),20);
      assert.equal(await js(`document.querySelector(${paneSelector}).querySelector('.remote-incoming-row').dataset.messageId`),incoming.firstId);
      assert(await js(`document.querySelector(${paneSelector}).innerText.includes('最早 20 条')&&document.querySelector(${paneSelector}).innerText.includes('未启用自动收件')`));
      assert(!await js(`document.querySelector(${paneSelector}).innerText.includes('INCOMING_PRIVATE')`));
      assert(!await js(`document.querySelector('${pane} .remote-primary-log').innerText.includes('INCOMING_PRIVATE_FIRST_0')`));
      assert(await js(`document.querySelector('${pane} .remote-primary-queue').innerText.includes('0 待发送')||document.querySelector('${pane} .remote-primary-queue').hidden`));
      const beforeIncoming=fs.readFileSync(path.join(a.binding.root,"incoming-hold-starts"),"utf8");
      const light=await js("document.body.classList.contains('light')");
      w.setContentSize(920,600);await wait("innerWidth===920&&innerHeight===600");
      for(const theme of ["light","dark"]){
        await js(`document.body.classList.toggle("light",${theme==="light"})`);
        await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
        assert(await js(`(()=>{const box=document.querySelector(${paneSelector}),list=box.querySelector('.remote-incoming-list'),r=box.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&list.scrollHeight>list.clientHeight&&list.scrollWidth<=list.clientWidth+1&&box.scrollWidth<=box.clientWidth+1})()`));
        if(process.env.UWA_INCOMING_SCREENSHOT)fs.writeFileSync(process.env.UWA_INCOMING_SCREENSHOT.replace(/\.png$/, "-"+theme+".png"),(await c.capturePage()).toPNG());
      }
      await js(`document.body.classList.toggle("light",${light})`);
      w.setContentSize(1360,880);await wait("innerWidth===1360&&innerHeight===880");
      // Wait through an actual ordinary pane refresh; the disclosure remains
      // open and the oldest row stable, no new provider launch.
      await pause(2800);
      await wait(`document.querySelector(${paneSelector})?.querySelector('details')?.open`);
      assert.equal(await js(`document.querySelector(${paneSelector}).querySelector('.remote-incoming-row').dataset.messageId`),incoming.firstId);
      assert.equal(fs.readFileSync(path.join(a.binding.root,"incoming-hold-starts"),"utf8"),beforeIncoming);
      const again=owner("a","task","list").filter(t=>t.botId===incoming.botId);
      assert.equal(again.length,1);
      await openSession(null);
      console.log("PASS actual Electron incoming 21 total, oldest20 exact, disabled reason, independent user queue, compact light/dark 920x600 and stable disclosure; no new recipient execution");

      await panel();await offerForm("desktop-b");
      await click("明确授权并生成公开描述");await decide(true);
      await wait("document.querySelector('.peer-route-status').innerText.includes('independently pin')");
      assert(!dropped,"desktop alias must not create a source-owned route");
      await val(".peer-routes-dialog input","source-owned-b");
      await click("明确授权并生成公开描述");await decide(false);
      await wait("!document.querySelector('.peer-routes-dialog button.primary').disabled");
      assert(!dropped,"declined confirmation must not mutate");
      await click("明确授权并生成公开描述");await decide(true);
      await wait("document.querySelector('.peer-route-status').innerText.includes('fixture lost IPC')");
      assert(dropped);
      const intentBefore=await js("Object.keys(localStorage).filter(k=>k.startsWith('uwa:peer-offer:')).map(k=>[k,localStorage[k]])");
      assert.equal(intentBefore.length,1);
      await close();await panel();await offerForm("source-owned-b");
      await click("明确授权并生成公开描述");await decide(true);await wait("!!document.querySelector('.peer-routes-dialog textarea[readonly]')");
      const offer=await json();assert.equal(offer.id,dropped);assert.equal(offer.source.nodeId,a.binding.nodeId);assert.equal(offer.destination.nodeId,b.binding.nodeId);
      assert.equal(offer.source.primaryId,a.primaryId);assert.equal(offer.destination.primaryId,b.primaryId);
      assert(!JSON.stringify(offer).includes("PRIVATE KEY")&&!Object.hasOwn(offer,"target"));
      assert.equal(await js("Object.keys(localStorage).filter(k=>k.startsWith('uwa:peer-offer:')).length"),0);
      await close();await select(b);await panel();await click("批准来信路由");
      await val(".peer-routes-dialog textarea",JSON.stringify(offer));await click("审阅并批准");await decide(true);
      await wait("!!document.querySelector('.peer-routes-dialog textarea[readonly]')");
      const approval=await json();assert.equal(approval.id,offer.id);
      const fp=owner("b","peer","routes").find(r=>r.id===offer.id).recipientKeyFingerprint;
      await close();await select(a);await panel();
      await card(offer.id,"激活单向路由");
      await wait("!!document.querySelector('.peer-route-body textarea')&&!document.querySelector('.peer-route-body textarea').readOnly");
      assert.equal(await js("document.querySelector('.peer-routes-dialog input').value"),"");
      await val(".peer-routes-dialog textarea",JSON.stringify(approval));await val(".peer-routes-dialog input","0".repeat(64));
      await click("验证并激活");await decide(true);await wait("document.querySelector('.peer-route-status').innerText.includes('fingerprint required')");
      await val(".peer-routes-dialog input",fp);await click("验证并激活");await decide(true);
      await wait(`document.querySelector('[data-route-id='+CSS.escape(${literal(offer.id)})+'] .peer-route-state')?.dataset.state==='paired'`);
      // Actual source daemon submits while its SSH transport is offline.
      // The owner needs no UUID from the Bot: list the route first.
      const offline=path.join(f.dir,"offline"),dropReply=path.join(f.dir,"drop-reply");
      fs.writeFileSync(offline,"1");
      const sender=cli("bot","start",a.botId,"--root",a.binding.root,"--prompt","SCOPED_SEND_GUI","--background","--key","scoped-gui-task","--ssh",a.ssh,"--node",a.binding.nodeId);
      assert(sender.result?.id||sender.result?.taskId);
      const sentFile=path.join(a.binding.root,"sent-GUI.json");
      const until=Date.now()+40000;
      while(!fs.existsSync(sentFile)){if(Date.now()>until)throw Error("resident GUI source task did not send");await pause(200);}
      await card(offer.id,"发件记录");
      await wait("!!document.querySelector('.peer-outbox-row[data-state=pending]')");
      const observedId=await js("document.querySelector('.peer-outbox-row').dataset.messageId");
      const sent=JSON.parse(fs.readFileSync(sentFile)); // test oracle only, never supplied to renderer
      assert.equal(observedId,sent.id);
      assert.equal(await js("document.querySelectorAll('.peer-outbox-row').length"),1);
      assert(!await js("document.querySelector('.peer-route-body').innerText.includes('SCOPED_PEER_BODY_GUI')"));
      assert(!await js(`document.querySelector('.peer-route-body').innerText.includes(${literal(sent.id)})`));
      assert(!await js("document.querySelector('.peer-route-body input')"));
      await openOutboxRow();
      await wait("document.querySelector('[data-receipt-state]')?.dataset.receiptState==='pending'");
      assert(!await js("document.querySelector('.peer-receipt-ids').open"));
      assert(await js(`document.querySelector('.peer-receipt-ids').textContent.includes(${literal(sent.id)})`));
      const eventLog=()=>fs.readFileSync(path.join(f.dir,"source-transport.jsonl"),"utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
      const priorDrops=eventLog().filter(e=>e.type==="lost-reply").length;
      const probe=(side,query,args=[])=>{
        const db=new (require("node:sqlite").DatabaseSync)(path.join(f.dir,side,".uwa","service","state.sqlite"),{readOnly:true});
        try{db.exec("PRAGMA busy_timeout=3000");return db.prepare(query).all(...args);}finally{db.close();}
      };
      const receiverAcceptance=()=>probe("b","SELECT id,state FROM peer_inbound WHERE id=?",[sent.id]);
      assert.equal(receiverAcceptance().length,0,"target message must not exist before deliberate loss");
      failureProbe=()=>console.error("Fixture actual receiver acceptance",receiverAcceptance(),
        "receiver message state",probe("b","SELECT id,state FROM messages WHERE id=?",[sent.id]),
        "source outbox states",probe("a","SELECT id,state,attempted,nextAt FROM peer_outbox ORDER BY rowid"),
        "transport tail",eventLog().slice(-20));
      const priorIntended=eventLog().filter(e=>e.type==="lost-intended-accepted-reply").length;
      fs.writeFileSync(path.join(f.dir,"drop-reply-id"),sent.id);

      const holdAfterDrop=path.join(f.dir,"drop-reply-offline");
      fs.writeFileSync(holdAfterDrop,"1");fs.writeFileSync(dropReply,"1");fs.unlinkSync(offline);
      // Wait for the real receiver execution while the reply was discarded
      // and source transport automatically held offline by its fixture proxy.
      while(!fs.existsSync(offline)||!fs.existsSync(path.join(b.binding.root,"received-order"))||
            !fs.readFileSync(path.join(b.binding.root,"received-order"),"utf8").includes("SCOPED_PEER_BODY_GUI")){
        if(Date.now()>until)throw Error("actual GUI target did not execute while source ACK was lost");await pause(100);
      }
      assert(eventLog().filter(e=>e.type==="lost-reply").length>priorDrops);
      assert(eventLog().filter(e=>e.type==="lost-intended-accepted-reply").length>priorIntended,"must drop actual exact accepted target reply");
      console.log("PASS exact accepted new peer ACK dropped, prior unrelated replies deferred:",eventLog().filter(e=>e.type==="drop-deferred-other-reply").length);
      assert.equal(fs.readFileSync(path.join(b.binding.root,"received-order"),"utf8"),"SCOPED_PEER_BODY_FIRST\nSCOPED_PEER_BODY_GUI\n");
      await click("返回发件记录");
      await wait("!!document.querySelector('.peer-outbox-row[data-state=pending]')");
      assert.equal(await js("document.querySelector('.peer-outbox-row').dataset.messageId"),observedId);
      fs.unlinkSync(holdAfterDrop);fs.unlinkSync(offline);
      while(!await js("document.querySelector('.peer-outbox-row[data-state=completed]')")){
        if(Date.now()>until)throw Error("actual remote outbox did not show completed original receipt");
        await pause(1000);await click("刷新");
      }
      assert.equal(await js("document.querySelector('.peer-outbox-row').dataset.messageId"),observedId);
      assert(eventLog().filter(e=>e.type==="lost-reply").length>priorDrops,"actual encrypted peer reply lost after GUI source send");
      assert.equal(fs.readFileSync(path.join(b.binding.root,"received-order"),"utf8"),"SCOPED_PEER_BODY_FIRST\nSCOPED_PEER_BODY_GUI\n");
      assert(!await js("document.querySelector('.peer-route-body').innerText.includes('REPLY_SCOPED_PEER_BODY_GUI')"));
      await openOutboxRow();
      await wait("document.querySelector('[data-receipt-state]')?.dataset.receiptState==='completed'");
      assert(await js("document.querySelector('.peer-route-body').innerText.includes('REPLY_SCOPED_PEER_BODY_GUI')"));
      assert(await js("document.querySelector('.peer-receipt-ids').textContent.includes('目标执行')"));
      assert(!await js("document.querySelector('.peer-receipt-ids').open"));
      await click("返回发件记录");await wait("!!document.querySelector('.peer-outbox-row')");
      for(const [width,height,light] of [[1360,880,true],[920,600,false]]){
        w.setContentSize(width,height);
        await wait(`innerWidth===${width}&&innerHeight===${height}`);
        await js(`document.body.classList.toggle("light",${light})`);
        await js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
        assert(await js("(()=>{const dialog=document.querySelector('.peer-routes-dialog'),row=dialog.querySelector('.peer-outbox-row');return dialog.scrollWidth<=dialog.clientWidth+1&&row.scrollWidth<=row.clientWidth+1&&row.getBoundingClientRect().right<=dialog.getBoundingClientRect().right;})()"));
        if(process.env.UWA_OUTBOX_SHOTS)fs.writeFileSync(path.join(process.env.UWA_OUTBOX_SHOTS,`uwa-peer-outbox-${light?"light":"dark-narrow"}.png`),(await c.capturePage()).toPNG());
      }
      w.setContentSize(1360,880);await js("document.body.classList.add('light')");
      await click("返回路由列表");await card(offer.id,"撤销");await decide(true);
      await wait(`document.querySelector('[data-route-id='+CSS.escape(${literal(offer.id)})+'] .peer-route-state')?.dataset.state==='revoked'`);
      await card(offer.id,"发件记录");
      await wait("!!document.querySelector('.peer-outbox-row[data-state=completed]')");
      assert.equal(await js("document.querySelector('.peer-outbox-row').dataset.messageId"),observedId);
      await close();await select(b);await panel();
      assert(!await js(`[...document.querySelector('[data-route-id='+CSS.escape(${literal(offer.id)})+']').querySelectorAll('button')].some(x=>x.innerText==="发件记录")`));
      await card(offer.id,"撤销");await decide(true);
      await wait(`document.querySelector('[data-route-id='+CSS.escape(${literal(offer.id)})+'] .peer-route-state')?.dataset.state==='revoked'`);
      assert.equal(fs.readFileSync(path.join(b.binding.root,"received-order"),"utf8"),"SCOPED_PEER_BODY_FIRST\nSCOPED_PEER_BODY_GUI\n");
      console.log("PASS actual Electron two remote owners, blank independent alias/fingerprint, declined and wrong approval, lost IPC same-key recovery, actual remote primary receipt discovered without UUID through outbox (lost encrypted response, one execution), revoked history and bilateral revoke");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
