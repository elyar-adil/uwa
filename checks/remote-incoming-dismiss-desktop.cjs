const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const {dir,address:{a,b},ids,peerId}=JSON.parse(fs.readFileSync(process.env.UWA_INCOMING_DISMISS_FIXTURE,"utf8"));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-incoming-dismiss-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),real=backend.request;
const requests=[];let lose=true,finished=false;
backend.request=async q=>{requests.push({op:q.op,target:q.target,messageId:q.messageId});const value=await real(q);
 if(lose&&q.op==="remotePrimaryIncomingDismiss"&&q.messageId===ids[0]){lose=false;throw Error("REMOTE_UNCONFIRMED: fixture lost committed rejection receipt");}
 return value;};
const pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async f=>{const end=Date.now()+30000;for(;;){const x=await f();if(x)return x;if(Date.now()>end)throw Error("Actual inbox transition not observed");await pause(100);}};
function finish(code,e){if(finished)return;finished=true;clearTimeout(deadline);if(e)console.error(e);fs.writeFileSync(path.join(b.binding.root,"incoming-dismiss-release"),"1");channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("incoming dismiss GUI timeout")),150000);
const call=(s,op,extra={})=>real({op,target:s.ssh,root:s.binding.root,binding:s.binding,serverRequired:true,expectedServer:s.proof,primaryId:s.primaryId,botId:s.botId,...extra});
const view=()=>call(b,"remotePrimaryView");
const runs=()=>fs.existsSync(path.join(b.binding.root,"incoming-dismiss-runs"))?fs.readFileSync(path.join(b.binding.root,"incoming-dismiss-runs"),"utf8").trim().split("\n"):[];
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=x=>c.executeJavaScript(x).catch(e=>{console.error("GUI expression failed:",x);throw e;}),L=JSON.stringify,pane="#panes section:not([hidden])",draft=pane+' textarea[aria-label="远端主会话消息"]',dialog=".remote-incoming-dismiss-dialog";
 const wait=async code=>{const end=Date.now()+25000;while(!await js(code)){if(Date.now()>end)throw Error(code+"\n"+await js("document.body.innerText.slice(-2600)"));await pause(100);}};
 const click=async s=>{await wait("!!document.querySelector("+L(s)+")");await js("document.querySelector("+L(s)+").click()");};
 const button=label=>`[...document.querySelectorAll(${L(dialog+" button")})].find(b=>b.innerText===${L(label)}&&!b.disabled)`;
 const choose=async label=>{await wait("!!("+button(label)+")");await js("("+button(label)+").click()");};
 const body=text=>wait(`document.querySelector(${L(dialog)})?.innerText.includes(${L(text)})`);
 const close=async()=>{await choose("关闭");await wait("!document.querySelector("+L(dialog)+")");};
 async function connect(s){await click("#ssh");await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");await js(`{const m=document.querySelector('#modal');m.elements.target.value=${L(s.ssh)};m.elements.root.value=${L(s.binding.root)};m.requestSubmit()}`);await wait("!document.querySelector('#modal').closest('dialog').open");await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
 async function open(id){await click(`${pane} .remote-incoming-row[data-message-id="${id}"] .remote-incoming-dismiss-open:not(:disabled)`);await body(id);}
 async function confirm(){assert(!await js("!!("+button("确认拒绝")+")"));await click(dialog+' input[type="checkbox"]');await choose("确认拒绝");}
 const changes=()=>requests.filter(q=>q.op==="remotePrimaryIncomingDismiss").length;
 c.once("did-finish-load",async()=>{try{
  await connect(a);await connect(b);await wait(`document.querySelector("#projects .selected")?.title.includes(${L(b.ssh)})`);
  await click(".remoteCatalogRead:not(:disabled)");await click(`.remote-bot-card[data-remote-bot-id="${b.botId}"] .primary-thread button`);
  await wait("!!document.querySelector("+L(draft+":not(:disabled)")+")");
  await js(`{const x=document.querySelector(${L(draft)});x.value="PRESERVED_DISMISS_DRAFT";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
  assert.equal(requests.filter(q=>q.op==="remotePrimaryIncomingReview").length,0);
  await click(pane+" .remote-incoming-queue summary");
  await open(ids[0]);await body("DISMISS_LOCAL");await body("同节点");await close();assert.equal(changes(),0);
  assert.equal((await view()).incomingQueue.total,3);assert.deepEqual(runs(),[]);
  await open(ids[0]);await body("DISMISS_LOCAL");await confirm();await body("拒绝回执未确认");assert.equal(changes(),1);
  await close();await wait("!!document.querySelector("+L(pane+" .remote-incoming-dismiss-recover:not(:disabled)")+")");
  await wait("!document.querySelector("+L(pane+` .remote-incoming-row[data-message-id="${ids[0]}"]`)+")");
  await click(pane+" .remote-incoming-dismiss-recover:not(:disabled)");await body("上次来信拒绝待核对");await choose("核对原操作");await body("原拒绝已确认");assert.equal(changes(),1);await close();
  await open(peerId);await body("DISMISS_PEER");await body("跨节点");await confirm();await body("已拒绝 · 未执行");assert.equal(changes(),2);await close();
  const peerReceipt=await until(async()=>{const r=await call(a,"remotePeerGet",{id:peerId});return r.state==="failed"&&r.receipt;});
  assert.equal(peerReceipt.taskId,null);assert.equal(peerReceipt.error,"Owner dismissed without execution");assert.equal(peerReceipt.primarySessionId,b.primaryId);
  assert.equal((await view()).incomingQueue.total,1);assert.deepEqual(runs(),[]);
  // Separate verified owner changes inbox setting after the human reviewed
  // the last pending row. The existing modal's stale decision must not
  // cancel the actual already-admitted execution.
  await open(ids[1]);await body("DISMISS_KEEP_HOLD");
  const config=await call(b,"remotePrimaryInboxSettings");
  assert.equal((await call(b,"remotePrimaryInboxChange",{requestKey:"ssh-inbox:dismiss-fixture-resume",action:"enable",confirmed:true,expectedRevision:config.revision,expectedPending:config.pending})).mode,"active");
  await until(()=>fs.existsSync(path.join(b.binding.root,"incoming-dismiss-held")));
  await until(async()=> (await view()).messages.some(m=>m.id===ids[1]&&m.state==="running"));
  await confirm();await body("拒绝未接受");assert.equal(changes(),3);assert.equal((await view()).messages.find(m=>m.id===ids[1]).state,"running");await close();
  fs.writeFileSync(path.join(b.binding.root,"incoming-dismiss-release"),"1");
  await until(async()=> (await view()).messages.some(m=>m.id===ids[1]&&m.state==="completed"));
  assert.deepEqual(runs(),["KEEP_HOLD"]);assert(!fs.existsSync(path.join(b.binding.root,"incoming-dismiss-unexpected")));
  const live=await view();for(const id of [ids[0],peerId]){const m=live.messages.find(m=>m.id===id);assert.equal(m.state,"failed");assert.equal(m.taskId,null);assert.equal(m.error,"Owner dismissed without execution");assert.equal(m.ownerDismissed,true);}
  await click(pane+" .remote-conversation-history-open:not(:disabled)");
  await wait("document.querySelector('.remote-conversation-history')?.innerText.includes('DISMISS_LOCAL')&&document.querySelector('.remote-conversation-history')?.innerText.includes('DISMISS_PEER')");
  assert.equal(await js("[...document.querySelectorAll('.remote-conversation-history-message')].filter(x=>x.innerText.includes('已拒绝 · 未执行')).length"),2);
  await click('.remote-conversation-history button[aria-label="关闭会话历史"]');
  assert.equal(await js("document.querySelector("+L(draft)+").value"),"PRESERVED_DISMISS_DRAFT");
  assert(!await js("Object.keys(localStorage).some(k=>k.startsWith('uwa.remote.incoming-dismiss:'))"));
  assert.equal(requests.filter(q=>q.op==="remotePrimaryIncomingDismissReceipt").length,1);
  console.log("PASS genuine Electron exact incoming rejection: cancel/no write, lost ACK same key recovery after row disappears, authenticated peer failure without task, admitted race refused, only remaining task runs once, original history/draft preserved");finish(0);
 }catch(e){finish(1,e);}});
});require("../main.cjs");
