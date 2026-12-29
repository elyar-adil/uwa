const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const {dir,address:{a,b}}=JSON.parse(fs.readFileSync(process.env.UWA_REMOTE_BOT_CREATE_FIXTURE,"utf8"));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-remote-bot-create-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),real=backend.request,service=require("../service.cjs").service;
const requests=[];let lose=true,finished=false,firstReceipt=null,lastReceipt=null;
backend.request=async q=>{requests.push({...q});const value=await real(q);
 if(q.op==="remoteBotCreate"){
  lastReceipt=value;
  if(lose&&q.target===a.ssh&&value.state==="created"){lose=false;firstReceipt=value;throw Error("REMOTE_UNCONFIRMED: fixture lost committed Bot creation receipt");}
 }
 return value;};
const pause=ms=>new Promise(r=>setTimeout(r,ms)),owner=(side,...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(dir,side,".uwa","remote-runtime","cli.cjs"),...args],{env:{...process.env,HOME:path.join(dir,side),UWA_STATE_DIR:path.join(dir,side,".uwa","service")},encoding:"utf8",timeout:30000}));
const call=(s,op,extra={})=>real({op,target:s.ssh,root:s.binding.root,binding:s.binding,serverRequired:true,expectedServer:s.proof,...extra});
const cli=(...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.resolve(__dirname,"../cli.cjs"),...args],{encoding:"utf8",timeout:60000}));
const initialLocal=service("bot.list");
function finish(code,e){if(finished)return;finished=true;clearTimeout(deadline);if(e)console.error(e);channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("remote Bot creation GUI timeout")),150000);
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=x=>c.executeJavaScript(x).catch(e=>{console.error("GUI expression failed:",x);throw e;}),L=JSON.stringify,pane="#panes section:not([hidden])",dialog=".remote-bot-create-dialog";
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
  assert(!await js("!!("+button("创建远端 Bot")+")"));await click(dialog+' input[type="checkbox"]');await choose("创建远端 Bot");
 }
 const changes=()=>requests.filter(q=>q.op==="remoteBotCreate").length;
 const list=s=>call(s,"remotePrimaryCatalog");
 const assertBot=async(side,s,receipt,role)=>{
  const listNow=await list(s);assert.deepEqual(listNow.bots.map(x=>[x.id,x.primaryId,x.inbox]),[[receipt.botId,receipt.primaryId,false]]);
  const bot=owner(side,"bot","get",receipt.botId);assert.equal(bot.role,role);assert.equal(bot.inboxRoot,null);assert.equal(bot.memory,"");assert(!bot.remote&&!bot.delegateEnabled);
  const view=await call(s,"remotePrimaryView",{primaryId:receipt.primaryId,botId:receipt.botId});
  assert.equal(view.id,receipt.primaryId);assert.deepEqual(view.turns,[]);assert.deepEqual(view.messages,[]);assert.deepEqual(view.queue,[]);
  assert.deepEqual(owner(side,"peer","routes"),[]);
  assert.deepEqual(owner(side,"task","list"),[]);
  assert(!fs.existsSync(path.join(dir,side,"bot-create-unexpected-probe"))&&!fs.existsSync(path.join(s.binding.root,"provider-session-trace.jsonl")));
 };
 c.once("did-finish-load",async()=>{try{
  await connect(a);
  // Empty directory, no preliminary catalogue read required to create.
  await wait("!!document.querySelector('.remoteBotCreate:not(:disabled)')");
  await click(".remoteBotCreate:not(:disabled)");await body("新建远端 Bot");await close();assert.equal(changes(),0);
  assert.deepEqual((await list(a)).bots,[]);
  await click(".remoteBotCreate:not(:disabled)");await fill("Twin","developer A");
  await body("创建回执未确认");assert.equal(changes(),1);assert(firstReceipt&&firstReceipt.state==="created");await close();
  assert(await js("Object.keys(localStorage).some(k=>k.startsWith('uwa.remote.bot-create:'))"));
  // Full renderer reload + actual daemon restart retain the one receipt and
  // the original registered primary. No implicit create or provider start.
  const beforePid=cli("service","status","--ssh",a.ssh).pid;
  cli("service","stop","--ssh",a.ssh);const afterPid=cli("service","start","--ssh",a.ssh).pid;assert(beforePid&&afterPid&&beforePid!==afterPid);
  const reloaded=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await reloaded;
  await select(a);await wait("document.querySelector('.remoteBotCreate:not(:disabled)')?.innerText.includes('核对创建')");
  assert.equal(changes(),1);await click(".remoteBotCreate:not(:disabled)");await body("上次创建待核对");await choose("核对原创建请求");
  await wait("!document.querySelector("+L(dialog)+")");
  await wait(`!!document.querySelector('.remote-bot-card[data-remote-bot-id="${firstReceipt.botId}"] .primary-thread .active')`);
  assert.equal(changes(),1);assert.equal(requests.filter(q=>q.op==="remoteBotCreateReceipt").length,1);
  await assertBot("a",a,firstReceipt,"developer A");
  const original=requests.find(q=>q.op==="remoteBotCreate");
  assert.deepEqual(await real(original),firstReceipt);
  await connect(b);await wait(`document.querySelector("#projects .selected")?.title.includes(${L(b.ssh)})`);
  assert.deepEqual((await list(b)).bots,[]);await click(".remoteBotCreate:not(:disabled)");await fill("Twin","developer B");
  await wait("!document.querySelector("+L(dialog)+")");const secondReceipt=lastReceipt;
  assert(secondReceipt&&secondReceipt.state==="created");assert.notEqual(secondReceipt.botId,firstReceipt.botId);assert.notEqual(secondReceipt.primaryId,firstReceipt.primaryId);
  await wait(`!!document.querySelector('.remote-bot-card[data-remote-bot-id="${secondReceipt.botId}"] .primary-thread .active')`);
  await assertBot("b",b,secondReceipt,"developer B");await assertBot("a",a,firstReceipt,"developer A");
  await click(".remoteBotCreate:not(:disabled)");await fill("twin","duplicate");await body("此节点已存在同名 Bot");
  assert.equal(lastReceipt.state,"rejected");assert.equal(lastReceipt.reason,"name-conflict");assert.equal(changes(),3);await close();
  await assertBot("b",b,secondReceipt,"developer B");
  assert.deepEqual(service("bot.list"),initialLocal,"no local profile/proxy created");
  assert(!await js("Object.keys(localStorage).some(k=>k.startsWith('uwa.remote.bot-create:'))"));
  console.log("PASS genuine Electron empty remote workspace creation, explicit cancellation, real commit lost ACK then daemon/renderer restart receipt only, unique actual primary same-name independent nodes, name clash rejected, no provider/probe/task/peer/local proxy");
  finish(0);
 }catch(e){finish(1,e);}});
});require("../main.cjs");
