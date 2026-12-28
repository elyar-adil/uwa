// Real Electron renderer, IndexedDB and local Service. No provider calls,
// user data, external SSH nodes or network credentials are used.
const {app,dialog}=require("electron");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-member-identity-"));
const local=path.join(root,"local-repo");fs.mkdirSync(local);
app.setPath("userData",root);app.setPath("appData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
fs.writeFileSync(path.join(root,"opencode"),'#!/bin/sh\ncase "$1" in models) echo fixture/model;; --version) echo 2.0.0;; *) exit 1;; esac\n',{mode:0o755});
process.env.PATH=root+path.delimiter+process.env.PATH;
dialog.showOpenDialog=async()=>({filePaths:[local],canceled:false});
const {service}=require("../service.cjs");
const bot=service("bot.create",{name:"LocalIdentityFixture",agent:"opencode",inboxRoot:local});
let finished=false;
function finish(code,error){
  if(finished)return;finished=true;clearTimeout(timer);
  if(error)console.error(error);
  // Stop only the disposable fixture service, not another owner's daemon.
  if(fs.existsSync(path.join(process.env.UWA_STATE_DIR,"daemon.json"))) {
    try{require("node:child_process").execFileSync(process.execPath,[path.join(__dirname,"../cli.cjs"),"service","stop"],{env:{...process.env,ELECTRON_RUN_AS_NODE:"1"},timeout:5000,stdio:"ignore"});}catch(e){if(!code){console.error(e);code=1}}
  }
  fs.rmSync(root,{recursive:true,force:true});app.exit(code);
}
const timer=setTimeout(()=>finish(1,Error("Historical identity timeout")),60000);
app.on("browser-window-created",(_,w)=>{
  const wc=w.webContents,js=code=>wc.executeJavaScript(code),literal=JSON.stringify;
  async function wait(code){
    const deadline=Date.now()+12000;
    while(!await js(code)){
      if(Date.now()>deadline)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1200)"));
      await new Promise(r=>setTimeout(r,80));
    }
  }
  const read=id=>js(`new Promise((ok,fail)=>{const q=indexedDB.open("orbit-team",1);q.onerror=()=>fail(q.error);q.onsuccess=()=>{const d=q.result,t=d.transaction("tasks"),r=t.objectStore("tasks").get(${literal(id)});r.onsuccess=()=>{d.close();ok(r.result)};r.onerror=()=>fail(r.error)}})`);
  wc.once("did-finish-load",async()=>{
    try{
      await wait("document.body.innerText.includes('LocalIdentityFixture')");
      await js("document.querySelector('#openLocal').click()");
      await wait("document.querySelector('#projectName').title.endsWith('/local-repo')");
      const p=JSON.parse(await js("localStorage.projects"))[0];
      const old={id:"old-local-task",title:"Historical identity",profile:{id:bot.id,name:bot.name,agent:"opencode",model:"old/default"},
        mode:"solo",p,time:1,bots:[{id:"old-local-bot",profileId:bot.id,name:bot.name,agent:"opencode",color:0,
          model:"saved/model",session:"saved-provider-session",state:"已完成",log:[{kind:"reply",body:"LOCAL_OLD_PRIVATE",time:1}]}]};
      const remote={...structuredClone(old),id:"old-remote-task",title:"Remote identity",p:{...p,target:"fixture-remote"}};
      await js(`new Promise((ok,fail)=>{const q=indexedDB.open("orbit-team",1);q.onerror=()=>fail(q.error);q.onsuccess=()=>{const d=q.result,t=d.transaction("tasks","readwrite");for(const g of ${literal([old,remote])})t.objectStore("tasks").put(g);t.oncomplete=()=>{d.close();ok(true)};t.onabort=()=>fail(t.error)}})`);
      const loaded=new Promise(resolve=>wc.once("did-finish-load",resolve));wc.reload();await loaded;
      const card=`document.querySelector('[data-card-id="${bot.id}"]')`;
      await wait("document.querySelector('#projectName').title.endsWith('/local-repo') && document.body.innerText.includes('Historical identity') && "+card+"?.querySelector('.primary-thread')!==null");
      assert.deepEqual(await read(old.id),old,"Reopening an unchanged catalog must not rewrite the local historical record");
      assert.deepEqual(await read(remote.id),remote,"Reopening must not touch a same-ID remote historical record");
      await js(`${card}.querySelector('.botAvatar').click()`);
      await wait("!!document.querySelector('.botSettings form:not(.memoryEditor)')");
      await js(`{const f=document.querySelector('.botSettings form:not(.memoryEditor)');
        const name=[...f.querySelectorAll('label')].find(x=>x.textContent.startsWith('名称')).querySelector('input');
        name.value='LocalRenamed';name.dispatchEvent(new Event('input'));
        const role=f.querySelector('[placeholder="例如，产品设计师"]');role.value='reviewer';role.dispatchEvent(new Event('input'));
        const memory=f.querySelector('[placeholder="描述希望 Bot 遵循的沟通方式和工作习惯"]');memory.value='explicit preference';memory.dispatchEvent(new Event('input'));
        f.querySelector('[aria-label="头像 4"]').click();
        f.requestSubmit();
      }`);
      await wait("document.querySelector('#toast').textContent==='Bot 设置已保存'");
      const patch={name:"LocalRenamed",avatar:3,role:"reviewer",memory:"explicit preference"};
      const expected={...old,profile:{...old.profile,...patch},bots:[{...old.bots[0],...patch}]};
      assert.deepEqual(await read(old.id),expected,"Explicit edit may persist only known identity deltas, not replace context or materialize defaults");
      assert.deepEqual(await read(remote.id),remote,"Local owner edit must not affect a same-ID remote history");
      const reloaded=new Promise(resolve=>wc.once("did-finish-load",resolve));wc.reload();await reloaded;
      await wait("document.querySelector('#projectName').title.endsWith('/local-repo') && document.body.innerText.includes('Historical identity') && "+card+"?.querySelector('.primary-thread')!==null");
      assert.deepEqual(await read(old.id),expected);
      assert.deepEqual(await read(remote.id),remote);
      console.log("PASS actual Electron historical IndexedDB remains exact; explicit local identity delta only; same-ID remote isolated across reload");
      finish(0);
    }catch(error){finish(1,error);}
  });
});
require("../main.cjs");
