const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const {dir,address:{a,b},ids}=JSON.parse(fs.readFileSync(process.env.UWA_REMOTE_INBOX_FIXTURE,"utf8"));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-inbox-settings-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),real=backend.request;
const requests=[];let lose=true,finished=false;
backend.request=async q=>{requests.push({op:q.op,target:q.target});const value=await real(q);
 if(lose&&q.op==="remotePrimaryInboxChange"&&q.action==="enable"){lose=false;throw Error("REMOTE_UNCONFIRMED: fixture lost actual receipt");}
 return value;};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function finish(code,e){if(finished)return;finished=true;clearTimeout(deadline);if(e)console.error(e);fs.writeFileSync(path.join(b.binding.root,"inbox-config-release"),"1");channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("remote inbox settings GUI timeout")),150000);
const call=(s,op,extra={})=>real({op,target:s.ssh,root:s.binding.root,binding:s.binding,serverRequired:true,...extra});
const settings=(s)=>call(s,"remotePrimaryInboxSettings",{expectedServer:s.proof,primaryId:s.primaryId,botId:s.botId});
const view=s=>call(s,"remotePrimaryView",{primaryId:s.primaryId,botId:s.botId,expectedServer:s.proof});
const owner=(side,...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(dir,side,".uwa","remote-runtime","cli.cjs"),...args],{env:{...process.env,HOME:path.join(dir,side),UWA_STATE_DIR:path.join(dir,side,".uwa","service"),...(side==="a"?{UWA_SSH_CONFIG:path.join(dir,"source-config"),UWA_PEER_FIXTURE:dir,PATH:path.join(dir,"source-ssh")+":"+process.env.PATH}:{})},encoding:"utf8",timeout:30000}));
const until=async f=>{const end=Date.now()+30000;for(;;){const x=await f();if(x)return x;if(Date.now()>end)throw Error("Actual inbox state did not converge");await pause(100);}};
const runs=()=>fs.existsSync(path.join(b.binding.root,"inbox-config-runs"))?fs.readFileSync(path.join(b.binding.root,"inbox-config-runs"),"utf8").trim().split("\n"):[];
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=x=>c.executeJavaScript(x).catch(e=>{console.error("GUI expression failed:",x);throw e;}),L=JSON.stringify,pane="#panes section:not([hidden])",draft=pane+' textarea[aria-label="远端主会话消息"]',dialog=".remote-inbox-settings",open=pane+" .remote-inbox-settings-open";
 const wait=async code=>{const end=Date.now()+25000;while(!await js(code)){if(Date.now()>end)throw Error(code+"\n"+await js("document.body.innerText.slice(-2400)"));await pause(100);}};
 const click=async s=>{await wait("!!document.querySelector("+L(s)+")");await js("document.querySelector("+L(s)+").click()");};
 const button=label=>`[...document.querySelectorAll(${L(dialog+" button")})].find(b=>b.innerText===${L(label)}&&!b.disabled)`;
 const choose=async label=>{await wait("!!("+button(label)+")");await js("("+button(label)+").click()");};
 const body=text=>wait(`document.querySelector(${L(dialog)})?.innerText.includes(${L(text)})`);
 const close=async()=>{await choose("关闭");await wait("!document.querySelector("+L(dialog)+")");};
 async function connect(s){await click("#ssh");await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");await js(`{const m=document.querySelector('#modal');m.elements.target.value=${L(s.ssh)};m.elements.root.value=${L(s.binding.root)};m.requestSubmit()}`);await wait("!document.querySelector('#modal').closest('dialog').open");await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
 async function confirm(label){assert(!await js("!!("+button(label)+")"),"settings requires explicit checkbox");await click(dialog+' input[type="checkbox"]');await choose(label);}
 const changed=()=>requests.filter(q=>q.op==="remotePrimaryInboxChange").length;
 c.on("console-message",(_e,detail)=>{if(detail?.level==="error"||detail?.level==="warning")console.error("Renderer:",detail.message);});
 c.once("did-finish-load",async()=>{try{
  await connect(a);await connect(b);await wait(`document.querySelector("#projects .selected")?.title.includes(${L(b.ssh)})`);await click(".remoteCatalogRead:not(:disabled)");await click(`.remote-bot-card[data-remote-bot-id="${b.botId}"] .primary-thread button`);
  await wait("!!document.querySelector("+L(draft+":not(:disabled)")+")");
  await js(`{const x=document.querySelector(${L(draft)});x.value="PRESERVED_INBOX_DRAFT";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
  assert.equal(requests.filter(q=>q.op==="remotePrimaryInboxSettings").length,0);
  console.log("Inbox fixture: verified original B primary and draft");
  await click(open+":not(:disabled)");await body("尚未启用自动收件");await body("2 条未开始来信");console.log("Inbox fixture: explicit preview reached");
  assert(!await js("!!("+button("确认启用")+")"));await close();assert.equal(changed(),0);assert.equal((await settings(b)).mode,"manual");assert.deepEqual(runs(),[]);
  await click(open+":not(:disabled)");await body("尚未启用自动收件");await confirm("确认启用");
  await body("设置回执未确认");console.log("Inbox fixture: actual mutation and lost acknowledgement");assert.equal(changed(),1);assert.equal((await settings(b)).mode,"active");
  assert(await js("Object.keys(localStorage).some(k=>k.startsWith('uwa.remote.inbox:'))"));
  await choose("核对原操作");await body("原设置已确认");assert.equal(changed(),1);
  await until(()=>fs.existsSync(path.join(b.binding.root,"inbox-config-held")));
  await until(async()=> (await view(b)).messages.some(m=>m.id===ids[0]&&m.state==="running"));
  // Read latest pending count after the real daemon has claimed the first item.
  await choose("重新读取");await body("1 条未开始来信");await confirm("确认暂停");await body("暂停已确认");assert.equal(changed(),2);
  console.log("Inbox fixture: actual pause confirmed");
  assert.equal((await settings(b)).mode,"paused");assert.equal((await settings(a)).mode,"manual");
  assert.equal(owner("b","message","get",ids[0]).state,"running");assert.equal(owner("b","message","get",ids[1]).reasonCode,"inbox-paused");
  assert.deepEqual(owner("b","peer","routes"),[],"enabling inbox must not authorize any new peer");
  // Explicit, separate owner pairing over the existing real signed route.
  owner("a","server","trust","--ssh","source-owned-b","--node",b.binding.nodeId,"--fingerprint",b.key.fingerprint);
  const route={source:{...a.binding,botId:a.botId,primaryId:a.primaryId},destination:{...b.binding,botId:b.botId,primaryId:b.primaryId},target:"source-owned-b"};
  const offer=await call(a,"remotePeerOffer",{route,key:"inbox-settings-explicit-peer"}),approval=await call(b,"remotePeerAuthorize",{route:offer});
  const fp=owner("b","peer","routes").find(r=>r.id===offer.id).recipientKeyFingerprint;assert((await call(a,"remotePeerActivate",{route:approval,fingerprint:fp})).activated);
  await call(a,"remotePrimaryEnqueue",{primaryId:a.primaryId,botId:a.botId,requestKey:"inbox-explicit-source",body:"INBOX_CONFIG_SEND"});
  const peerId=await until(()=>{const p=path.join(a.binding.root,"inbox-config-peer-id");return fs.existsSync(p)&&fs.readFileSync(p,"utf8");});
  await until(async()=>{const v=await view(b);return v.messages.find(m=>m.id===peerId&&m.state==="pending"&&m.reasonCode==="inbox-paused");});
  fs.writeFileSync(path.join(b.binding.root,"inbox-config-release"),"1");
  await until(async()=> (await view(b)).messages.some(m=>m.id===ids[0]&&m.state==="completed"));
  await pause(1500);assert.deepEqual(runs(),["HOLD"]);assert.equal((await settings(b)).pending,2);
  await choose("重新读取");await body("2 条未开始来信");await confirm("确认启用");await body("启用已确认");assert.equal(changed(),3);
  await until(async()=>{const v=await view(b);return [ids[1],peerId].every(id=>v.messages.some(m=>m.id===id&&m.state==="completed"));});
  assert.deepEqual(runs(),["HOLD","SECOND","PEER"]);
  const trace=fs.readFileSync(path.join(b.binding.root,"provider-session-trace.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual(trace.map(x=>x.reported),Array(3).fill("inbox-config-HOLD"));assert.deepEqual(trace.map(x=>x.requested),[null,"inbox-config-HOLD","inbox-config-HOLD"]);
  await close();assert.equal(await js("document.querySelector("+L(draft)+").value"),"PRESERVED_INBOX_DRAFT");
  assert(!await js("Object.keys(localStorage).some(k=>k.startsWith('uwa.remote.inbox:'))"));
  assert.equal(requests.filter(q=>q.op==="remotePrimaryInboxReceipt").length,1);
  console.log("PASS genuine Electron confirmed enable/pause/resume, lost ACK receipt only, real daemon held task + pending local/explicit peer preserved, exact provider session and original draft");finish(0);
 }catch(e){finish(1,e);}});
});require("../main.cjs");
