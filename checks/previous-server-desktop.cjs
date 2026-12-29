// Exact published predecessor via real SSH, current Electron renderer/IPC.
// No upgrade or runtime installation; explicit compatibility only.
const {app,shell}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const f=JSON.parse(fs.readFileSync(process.env.UWA_PREVIOUS_FIXTURE,"utf8"));
const home=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-previous-gui-"));app.setPath("userData",home);
const channel=require("../remote-channel.cjs"),backend=require("../backend.cjs");
const opened=[];let historyReads=0;const originalRequest=backend.request;backend.request=q=>{if(q.op==="remotePrimaryHistory")historyReads++;return originalRequest(q);};shell.openExternal=async url=>{opened.push(url);};
let done=false;
function finish(code,error){if(done)return;done=true;clearTimeout(deadline);if(error)console.error(error);channel.closeAll();fs.rmSync(home,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("Previous compatibility GUI timeout")),150000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=x=>c.executeJavaScript(x),literal=JSON.stringify;
  const wait=async expr=>{const end=Date.now()+30000;while(!await js(expr)){if(Date.now()>end)throw Error(expr+"\n"+await js("document.body.innerText.slice(0,2200)"));await new Promise(r=>setTimeout(r,100));}};
  const state=s=>wait(`document.querySelector('.remote-server-panel')?.dataset.serverState===${literal(s)}`);
  const click=async label=>{const q=`[...document.querySelectorAll('.remote-server-actions button')].find(b=>b.innerText.includes(${literal(label)})&&!b.disabled)`;await wait(`!!(${q})`);await js(`(${q}).click()`);};
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await js("document.querySelector('#plugin-peer-routes').click()");
      await js("document.querySelector('#ssh').click()");
      await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");
      await js(`{const f=document.querySelector('#modal');f.elements.target.value="uwa-ci";f.elements.root.value=${literal(f.root)};f.requestSubmit()}`);
      await wait("!document.querySelector('dialog').open");await state("degraded");
      await click("匹配客户端 2.0.18");
      const linkEnd=Date.now()+5000;while(!opened.length&&Date.now()<linkEnd)await new Promise(r=>setTimeout(r,25));
      assert.deepEqual(opened,["https://github.com/elyar-adil/uwa/releases/tag/v2.0.18-preview.19"]);
      await click("使用 2.0.18");await decide(false);await state("degraded");
      const request=(op,data={})=>backend.request({op,target:"uwa-ci",root:f.root,binding:f.binding,serverRequired:true,...data});
      await assert.rejects(request("remotePrimaryCatalog"),/runtime|integrity|version/i);
      await click("使用 2.0.18");await decide(true);await state("previous-ready");
      assert(await js("document.querySelector('.remote-server-description').innerText.includes('跨节点路由禁用')"));
      assert(await js("document.querySelector('.remote-server-description').innerText.includes('不包含新版中断后会话恢复修复')"));
      assert(!await js("[...document.querySelectorAll('.remote-server-actions button')].some(b=>b.innerText==='维护准入')"));
      await assert.rejects(request("remoteMaintenanceStatus"),/predecessor maintenance disabled/);
      assert(await js("document.querySelector('.remoteBotCreate')?.disabled"));
      await js("document.querySelector('.remoteBotCreate').click()");
      assert(!await js("document.querySelector('.remote-bot-create-dialog')"));
      await assert.rejects(request("remoteBotCreate",{requestKey:"ssh-bot-create:old-fixture",name:"No",agent:"opencode",role:"",confirmed:true,expectedServer:null}),/Verified current Server|Expected current Server/);
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("!!document.querySelector('.remote-primary-cards [data-remote-bot-id]')");
      assert.equal(await js("document.querySelector('.remote-primary-cards [data-remote-bot-id]').dataset.remotePrimaryId"),f.primaryId);
      await js("document.querySelector('.remote-primary-cards .primary-thread button').click()");
      const pane="#panes section:not([hidden])",input=pane+" textarea[aria-label=远端主会话消息]";
      await wait(`!!document.querySelector(${literal(input)})&&!document.querySelector(${literal(input)}).disabled`);
      const oldHistory=pane+" .remote-conversation-history-open";
      assert(await js(`document.querySelector(${literal(oldHistory)})?.disabled&&document.querySelector(${literal(oldHistory)}).innerText.includes("需新版")`));
      const beforeHistory=historyReads;
      await js(`document.querySelector(${literal(oldHistory)}).click()`);
      assert(!await js("document.querySelector('.remote-conversation-history')"));
      assert.equal(historyReads,beforeHistory);
      const actualBot=await js("document.querySelector('.remote-primary-cards [data-remote-bot-id]').dataset.remoteBotId");
      await assert.rejects(request("remotePrimaryHistory",{sessionId:f.primaryId,botId:actualBot,kind:"primary",before:null,expectedServer:null}),/Verified current Server|Expected current Server/);
      const inboxSettings=pane+" .remote-inbox-settings-open";
      assert(await js(`document.querySelector(${literal(inboxSettings)})?.disabled`));
      await js(`document.querySelector(${literal(inboxSettings)}).click()`);
      assert(!await js("!!document.querySelector('.remote-inbox-settings')"));
      const originalBot=await js("document.querySelector('.remote-primary-cards [data-remote-bot-id]').dataset.remoteBotId");
      await assert.rejects(request("remotePrimaryInboxSettings",{primaryId:f.primaryId,botId:originalBot,expectedServer:null}),/Verified current Server|Expected current Server/);
      await js(`{const x=document.querySelector(${literal(input)});x.value="OLD_GUI_COMPAT";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
      const send=pane+" .remote-primary-actions button:last-child";
      await wait(`!document.querySelector(${literal(send)}).disabled`);await js(`document.querySelector(${literal(send)}).click()`);
      await wait(`document.querySelector('${pane} .remote-queue-row[data-state=pending]')?.innerText.includes("OLD_GUI_COMPAT")`);
      await js(`[...document.querySelectorAll('${pane} .remote-queue-title button')].find(b=>b.innerText==="继续").click()`);
      await wait(`document.querySelector('${pane} .remote-primary-log').innerText.includes("OLD_COMPAT_GUI_DONE")&&document.querySelectorAll('${pane} .remote-queue-row[data-state=running],${pane} .remote-queue-row[data-state=pending]').length===0`);
      assert(!await js("document.querySelector('.remote-history-open')"));
      assert(await js("document.querySelector('.remote-incoming-queue')?.innerText.includes('不可读取')"));
      assert(!await js("document.querySelector('.remote-incoming-queue')?.innerText.includes('0 待处理')"));
      assert(!await js("document.querySelector('.remote-incoming-dismiss-open')"));
      await assert.rejects(request("remotePrimaryIncomingReview",{primaryId:f.primaryId,botId:originalBot,messageId:"fixture",expectedServer:null}),/Verified current Server|Expected current Server/);

      await js("document.querySelector('.peer-routes-entry button').click()");
      await wait("document.querySelector('.peer-route-status')?.innerText.includes('匹配版本')");
      await js("[...document.querySelectorAll('.peer-routes-dialog button')].find(b=>b.innerText==='关闭').click()");
      await click("退出兼容模式");await decide(true);await state("degraded");
      await assert.rejects(request("remotePrimaryCatalog"),/runtime|integrity|version/i);
      console.log("PASS current Electron explicit 2.0.18 compatibility, declined selection, old primary conversation, peer disabled, explicit exit");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
