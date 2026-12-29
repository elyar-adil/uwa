const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const {dir,address:{a,b}}=JSON.parse(fs.readFileSync(process.env.UWA_REMOTE_BOT_PROFILE_FIXTURE,"utf8"));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-remote-bot-profile-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),real=backend.request,service=require("../service.cjs").service;
const requests=[];let lose=true,finished=false,firstReceipt=null,lastReceipt=null;
backend.request=async q=>{requests.push({...q});const value=await real(q);
 if(q.op==="remoteBotProfileChange"){
  lastReceipt=value;
  if(lose&&q.target===a.ssh&&value.state==="updated"){lose=false;firstReceipt=value;throw Error("REMOTE_UNCONFIRMED: fixture lost committed Bot profile receipt");}
 }
 return value;};
const pause=ms=>new Promise(r=>setTimeout(r,ms)),owner=(side,...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(dir,side,".uwa","remote-runtime","cli.cjs"),...args],{env:{...process.env,HOME:path.join(dir,side),UWA_STATE_DIR:path.join(dir,side,".uwa","service")},encoding:"utf8",timeout:30000}));
const call=(s,op,extra={})=>real({op,target:s.ssh,root:s.binding.root,binding:s.binding,serverRequired:true,expectedServer:s.proof,...extra});
const cli=(...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.resolve(__dirname,"../cli.cjs"),...args],{encoding:"utf8",timeout:60000}));
const initialLocal=service("bot.list");
function finish(code,e){if(finished)return;finished=true;clearTimeout(deadline);if(e)console.error(e);channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("remote Bot profile GUI timeout")),150000);
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=x=>c.executeJavaScript(x).catch(e=>{console.error("GUI expression failed:",x);throw e;}),L=JSON.stringify,pane="#panes section:not([hidden])",dialog=".remote-bot-profile-dialog";
 const wait=async code=>{const end=Date.now()+30000;while(!await js(code)){if(Date.now()>end)throw Error(code+"\n"+await js("document.body.innerText.slice(0,2400)"));await pause(100);}};
 const click=async s=>{await wait("!!document.querySelector("+L(s)+")");await js("document.querySelector("+L(s)+").click()");};
 const button=label=>`[...document.querySelectorAll(${L(dialog+" button")})].find(b=>b.innerText===${L(label)}&&!b.disabled)`;
 const choose=async label=>{await wait("!!("+button(label)+")");await js("("+button(label)+").click()");};
 const body=text=>wait(`document.querySelector(${L(dialog)})?.innerText.includes(${L(text)})`);
 const close=async()=>{await choose("关闭");await wait("!document.querySelector("+L(dialog)+")");};
 async function connect(s){await click("#ssh");await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");await js(`{const m=document.querySelector('#modal');m.elements.target.value=${L(s.ssh)};m.elements.root.value=${L(s.binding.root)};m.requestSubmit()}`);await wait("!document.querySelector('#modal').closest('dialog').open");await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
 async function select(s){const selected=`document.querySelector("#projects .selected")?.title.includes(${L(s.ssh)})`;
  await wait(`[...document.querySelectorAll('#projects button')].some(b=>b.title.includes(${L(s.ssh)}))`);
  if(!await js(selected))await js(`[...document.querySelectorAll('#projects button')].find(b=>b.title.includes(${L(s.ssh)})).click()`);
  await wait(selected);await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
 async function fill(name,role){
  await wait("document.querySelectorAll("+L(dialog+" .remote-bot-create-field input")+").length===2");
  await js(`{const [n,r]=document.querySelectorAll(${L(dialog+" .remote-bot-create-field input")});n.value=${L(name)};r.value=${L(role)};n.dispatchEvent(new Event("input",{bubbles:true}));r.dispatchEvent(new Event("input",{bubbles:true}));}`);
  assert(!await js("!!("+button("保存远端 Bot")+")"));await click(dialog+' input[type="checkbox"]');await choose("保存远端 Bot");
 }
 const changes=()=>requests.filter(q=>q.op==="remoteBotProfileChange").length;
 const list=s=>call(s,"remotePrimaryCatalog");
 c.once("did-finish-load",async()=>{try{
  await connect(a);
  await click(".remoteCatalogRead:not(:disabled)");
  const cardA='.remote-bot-card[data-remote-bot-id="'+a.bot.botId+'"]';
  await wait("!!document.querySelector("+L(cardA+" .newThread")+")");
  assert.equal(await js("document.querySelectorAll("+L(cardA+" .newThread")+").length"),1);
  assert.equal(await js("document.querySelector("+L(cardA+" .newThread")+")?.title"),"新建远端独立任务");
  assert.equal(await js("document.querySelector("+L(cardA+" .remoteBotProfile")+")?.classList.contains('newThread')"),false);
  await click(cardA+" .primary-thread .thread");
  await wait("!!document.querySelector("+L(pane+" textarea:not(:disabled)")+")");
  const draft="original draft remains";
  await js(`{const x=document.querySelector(${L(pane+" textarea")});x.value=${L(draft)};x.dispatchEvent(new Event("input",{bubbles:true}));}`);
  await click(cardA+" .remoteBotProfile");await body("资料已核对");await close();assert.equal(changes(),0);
  await click(cardA+" .remoteBotProfile");await body("资料已核对");await fill("Renamed","new responsibilities");
  await body("修改回执未确认");assert.equal(changes(),1);assert(firstReceipt&&firstReceipt.state==="updated");await close();
  const original=requests.find(q=>q.op==="remoteBotProfileChange");
  assert(await js("Object.keys(localStorage).some(k=>k.startsWith('uwa.remote.bot-profile:'))"));
  const beforePid=cli("service","status","--ssh",a.ssh).pid;cli("service","stop","--ssh",a.ssh);const afterPid=cli("service","start","--ssh",a.ssh).pid;assert(beforePid&&afterPid&&beforePid!==afterPid);
  const reloaded=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await reloaded;
  await select(a);await click(".remoteCatalogRead:not(:disabled)");await wait("!!document.querySelector("+L(cardA+" .remoteBotProfile")+")");
  await click(cardA+" .remoteBotProfile");await body("上次修改待核对");await choose("核对原修改回执");await wait("!document.querySelector("+L(dialog)+")");
  assert.equal(changes(),1);assert.equal(requests.filter(q=>q.op==="remoteBotProfileReceipt").length,1);
  await click(cardA+" .primary-thread .thread");await wait("!!document.querySelector("+L(pane+" textarea:not(:disabled)")+")");
  assert.equal(await js("document.querySelector("+L(pane+" textarea")+").value"),draft);
  await wait("document.querySelector("+L(pane+" .remote-primary-view-heading strong")+")?.textContent.includes('Renamed')");
  assert.deepEqual(await real(original),firstReceipt);
  const now=await call(a,"remoteBotProfile",a.bot);assert.equal(now.name,"Renamed");assert.equal(now.role,"new responsibilities");
  const bot=owner("a","bot","get",a.bot.botId);assert.equal(bot.agent,"opencode");assert.equal(bot.inboxRoot,null);assert.equal(bot.memory,"");assert(!bot.remote&&!bot.delegateEnabled);
  const catalog=await list(a);assert.equal(catalog.bots.find(x=>x.id===a.bot.botId).primaryId,a.bot.primaryId);
  const remote=await call(a,"remotePrimaryView",a.bot);assert.equal(remote.id,a.bot.primaryId);assert.deepEqual(remote.queue,[]);assert.deepEqual(remote.turns,[]);
  await connect(b);await click(".remoteCatalogRead:not(:disabled)");
  const cardB='.remote-bot-card[data-remote-bot-id="'+b.bot.botId+'"]';
  await click(cardB+" .remoteBotProfile");await body("资料已核对");
  assert.equal(await js("document.querySelector("+L(dialog+" .remote-bot-create-field input")+").value"),"Twin");await close();
  assert.equal((await call(b,"remoteBotProfile",b.bot)).role,"original");
  assert.deepEqual(owner("a","task","list"),[]);assert.deepEqual(owner("b","task","list"),[]);
  assert.deepEqual(owner("a","peer","routes"),[]);assert.deepEqual(owner("b","peer","routes"),[]);
  assert.deepEqual(service("bot.list"),initialLocal);
  console.log("PASS actual Electron remote profile explicit edit, original draft and primary preserved, committed lost ACK with actual daemon and renderer restart resolved by original receipt only; other SSH node unaffected");
  finish(0);
 }catch(e){finish(1,e);}});
});require("../main.cjs");
