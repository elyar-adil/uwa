// Real interrupted old-runtime migration recovery through guided Electron UX.
const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SERVER_UPGRADE_FIXTURE,"utf8"));
const home=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-server-upgrade-gui-"));
app.setPath("userData",home);app.setPath("home",home);
process.env.UWA_STATE_DIR=path.join(home,"service");
const channel=require("../remote-channel.cjs"),service=require("../service.cjs").service;
const endpoint={target:"uwa-ci",nodeId:f.binding.nodeId};
let done=false;
function finish(code,error){if(done)return;done=true;clearTimeout(timer);if(error)console.error(error);channel.closeAll();fs.rmSync(home,{recursive:true,force:true});app.exit(code);}
const timer=setTimeout(()=>finish(1,Error("Upgrade GUI timeout")),160000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code),literal=JSON.stringify;
  const wait=async code=>{const until=Date.now()+35000;while(!await js(code)){if(Date.now()>until)throw Error(code+"\n"+await js("document.body.innerText.slice(0,2200)"));await new Promise(r=>setTimeout(r,100));}};
  const state=s=>wait(`document.querySelector('.remote-server-panel')?.dataset.serverState===${literal(s)}`);
  const click=text=>js(`[...document.querySelectorAll('.remote-server-actions button')].find(b=>b.innerText.includes(${literal(text)})).click()`);
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await js("document.querySelector('#ssh').click()");
      await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
      await js(`{const f=document.querySelector('#modal');f.elements.target.value="uwa-ci";f.elements.root.value=${literal(f.root)};f.requestSubmit()}`);
      await wait("!document.querySelector('dialog').open");await state("upgrade");
      assert.equal(service("server.lookup",endpoint),null);
      const journal=path.join(f.dir,"home/.uwa/remote-upgrade.json");
      await click("维护升级");await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      await state("upgrade");assert(fs.existsSync(journal));
      await decide(false);
      await new Promise(r=>setTimeout(r,250));await state("upgrade");assert(fs.existsSync(journal));
      await click("维护升级");await wait("!!document.querySelector('dialog.owner-confirm[open]')");
      await state("upgrade");assert(fs.existsSync(journal));
      await decide(true);
      await wait("document.querySelector('#modal input[name=fingerprint]')!==null && document.querySelector('dialog').open");
      assert(!fs.existsSync(path.join(f.dir,"home/.uwa/remote-upgrade.json")));
      assert.equal(await js("document.querySelector('#modal input[name=fingerprint]').value"),"");
      const remoteHome=path.join(f.dir,"home");
      // Fixture owner independently obtains the actual remote key locally;
      // this is not a fingerprint copied from the desktop's SSH alias.
      const key=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,"../cli.cjs"),"server","key"],{
        encoding:"utf8",env:{...process.env,ELECTRON_RUN_AS_NODE:"1",HOME:remoteHome,UWA_STATE_DIR:path.join(remoteHome,".uwa/service")}
      }));
      await js(`{const f=document.querySelector('#modal');f.elements.fingerprint.value=${literal(key.fingerprint)};f.requestSubmit()}`);
      await wait("!document.querySelector('dialog').open");await state("ready");
      assert.equal(service("server.lookup",endpoint).fingerprint,key.fingerprint);
      await js("document.querySelector('.remoteCatalogRead').click()");
      await wait("!!document.querySelector('.remote-primary-cards [data-remote-bot-id]')");
      assert.equal(await js("document.querySelector('.remote-primary-cards [data-remote-bot-id]').dataset.remotePrimaryId"),f.primaryId);
      await js("document.querySelector('.remote-primary-cards .primary-thread button').click()");
      await wait("document.querySelector('.remote-primary-log')?.innerText.match(/UPGRADE_REPLY/g)?.length===3");
      assert.equal(fs.readFileSync(path.join(f.root,"server-order"),"utf8"),"start\ndone\nstart\ndone\nstart\ndone\n");
      console.log("PASS actual Electron explicit interrupted 2.0.17 maintenance recovery, independent fingerprint and previous primary/queue history");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
