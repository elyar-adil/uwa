const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const {address:{a,b}}=JSON.parse(fs.readFileSync(process.env.UWA_CONVERSATION_HISTORY_FIXTURE,"utf8"));
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-conversation-history-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),realRequest=backend.request;
let requests=[],hold=null,held=false,finished=false;
backend.request=async q=>{
 requests.push({op:q.op,target:q.target,before:q.before});
 const result=await realRequest(q);
 if(q.op==="remotePrimaryHistory"&&hold){const release=hold;held=true;await release;}
 return result;
};
const pause=ms=>new Promise(r=>setTimeout(r,ms)),finish=(code,e)=>{if(finished)return;finished=true;clearTimeout(deadline);if(e)console.error(e);channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);};
const deadline=setTimeout(()=>finish(1,Error("remote history GUI timeout")),120000);
app.on("browser-window-created",(_,w)=>{
 const c=w.webContents,js=x=>c.executeJavaScript(x),L=JSON.stringify,pane="#panes section:not([hidden])",draft=pane+' textarea[aria-label="远端主会话消息"]',dialog=".remote-conversation-history",open=pane+" .remote-conversation-history-open";
 async function wait(code){const until=Date.now()+25000;while(!await js(code)){if(Date.now()>until)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,2400)"));await pause(100);}}
 const click=async s=>{await wait("!!document.querySelector("+L(s)+")");await js("document.querySelector("+L(s)+").click()");};
 async function connect(side){await click("#ssh");await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");await js(`{const m=document.querySelector('#modal');m.elements.target.value=${L(side.ssh)};m.elements.root.value=${L(side.binding.root)};m.requestSubmit()}`);await wait("!document.querySelector('#modal').closest('dialog').open");await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
 async function select(side){await js(`[...document.querySelectorAll('#projects button')].find(b=>b.title.includes(${L(side.ssh)})).click()`);await wait(`document.querySelector('#projects .selected')?.title.includes(${L(side.ssh)})`);await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
 const body=text=>wait(`document.querySelector(${L(dialog)})?.innerText.includes(${L(text)})`);
 const action=key=>click(dialog+" [data-history-action="+key+"]"),readCount=()=>requests.filter(q=>q.op==="remotePrimaryHistory").length;
 const close=()=>click(dialog+' button[aria-label="关闭会话历史"]');
 c.once("did-finish-load",async()=>{try{
  await connect(a);await connect(b);await select(a);
  await click(".remoteCatalogRead:not(:disabled)");await click(`.remote-bot-card[data-remote-bot-id="${a.botId}"] .primary-thread button`);
  await wait("!!document.querySelector("+L(draft+":not(:disabled)")+")");
  await js(`{const x=document.querySelector(${L(draft)});x.value="HISTORY_DRAFT_A";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
  assert.equal(readCount(),0,"no passive history call");
  const beforeWrites=requests.filter(q=>/Submit|Enqueue|Withdraw|Stop|Resume|Create/.test(q.op)).length;
  await click(open+":not(:disabled)");await body("OWNER_a_13");await body("BOT_a_3");assert.equal(readCount(),1);
  await action("earlier");await body("OWNER_a_3");await body("BOT_a_0");assert.equal(readCount(),2);
  await action("earlier");await body("OWNER_a_0");await body("已到该会话记录开头");assert.equal(readCount(),3);
  assert(!await js(`document.querySelector(${L(dialog)}).innerText.includes("BOT_a_0")`));
  await action("newer");await body("OWNER_a_3");await action("latest");await body("OWNER_a_13");
  await close();await wait("!document.querySelector("+L(dialog)+")");
  let release;hold=new Promise(r=>release=r);await click(open+":not(:disabled)");
  for(let i=0;!held&&i<200;i++)await pause(50);assert(held,"actual signed read completed behind fixture response delay");
  await close();await wait("!document.querySelector("+L(dialog)+")");release();hold=null;await pause(300);
  assert(!await js("!!document.querySelector("+L(dialog)+")"));
  assert.equal(await js("document.querySelector("+L(draft)+").value"),"HISTORY_DRAFT_A");
  await select(b);await click(".remoteCatalogRead:not(:disabled)");await click(`.remote-bot-card[data-remote-bot-id="${b.botId}"] .primary-thread button`);
  await click(open+":not(:disabled)");await body("OWNER_b_1");
  assert(!await js(`document.querySelector(${L(dialog)}).innerText.includes("OWNER_a_")`));await close();
  await select(a);await click(".remoteCatalogRead:not(:disabled)");await click(`.remote-bot-card[data-remote-bot-id="${a.botId}"] .primary-thread button`);
  await wait("!!document.querySelector("+L(draft+":not(:disabled)")+")");
  assert.equal(await js("document.querySelector("+L(draft)+").value"),"HISTORY_DRAFT_A");
  assert.equal(requests.filter(q=>/Submit|Enqueue|Withdraw|Stop|Resume|Create/.test(q.op)).length,beforeWrites);
  console.log("PASS genuine Electron conversation pagination: owner and Bot history, latest/newer/earlier, delayed close, same-name node isolation, original draft/no writes");finish(0);
 }catch(e){finish(1,e);}});
});require("../main.cjs");
