// Native Electron + one actual disposable SSH fixture; no real endpoint.
const {app}=require('electron'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process'),crypto=require('node:crypto');
const temp=process.env.UWA_RESET_FIXTURE,root=process.env.UWA_RESET_REPO,remoteHome=path.join(temp,'home'),uwa=path.join(remoteHome,'.uwa'),old=JSON.parse(fs.readFileSync(path.join(temp,'key'))),home=fs.mkdtempSync(path.join(os.tmpdir(),'uwa-reset-gui-'));
app.setPath('userData',home);app.setPath('home',home);process.env.UWA_STATE_DIR=path.join(home,'service');
const service=require('../service.cjs').service,channel=require('../remote-channel.cjs'),hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),oldState=hash(path.join(uwa,'service/state.sqlite'));
let done=false;function finish(code,error){if(done)return;done=true;clearTimeout(timer);if(error)console.error(error);channel.closeAll();app.exit(code);}const timer=setTimeout(()=>finish(1,Error('Reset GUI timeout')),200000);
app.on('browser-window-created',(_,w)=>{const c=w.webContents,js=x=>c.executeJavaScript(x),literal=JSON.stringify;const wait=async code=>{const until=Date.now()+60000;while(!await js(code)){if(Date.now()>until)throw Error(code+'\n'+await js('document.body.innerText.slice(0,2200)'));await new Promise(r=>setTimeout(r,100));}};
 const state=s=>wait(`document.querySelector('.remote-server-panel')?.dataset.serverState===${literal(s)}`),click=text=>js(`[...document.querySelectorAll('.remote-server-actions button')].find(b=>b.innerText.includes(${literal(text)})).click()`),confirm=()=>wait("!!document.querySelector('dialog.owner-confirm[open]')");
 const decide=async yes=>{await confirm();await js(`{const d=document.querySelector('dialog.owner-confirm[open]');d.dataset.testDecided='yes';d.querySelector('[data-decision=${yes?'confirm':'cancel'}]').click()}`);await wait("!document.querySelector('dialog.owner-confirm[data-test-decided]')");};
 const second=()=>wait("document.querySelector('dialog.owner-confirm[open]')?.innerText.includes('第二次确认')");
 const unchanged=()=>{assert.equal(hash(path.join(uwa,'service/state.sqlite')),oldState);assert.equal(fs.readdirSync(uwa).filter(x=>x.startsWith('backup-')).length,0);};
 c.once('did-finish-load',async()=>{try{
  await js("document.querySelector('#ssh').click()");await wait("!!document.querySelector('#modal input[name=target]') && document.querySelector('dialog').open");await js(`{const f=document.querySelector('#modal');f.elements.target.value='uwa-ci';f.elements.root.value=${literal(root)};f.requestSubmit()}`);await state('incompatible');
  await wait("[...document.querySelectorAll('.remote-server-actions button')].some(b=>b.innerText.includes('匹配客户端 2.0.18')) && [...document.querySelectorAll('.remote-server-actions button')].some(b=>b.innerText.includes('备份并重置')&&!b.disabled)");
  if(process.env.UWA_RESET_SCREENSHOT)fs.writeFileSync(process.env.UWA_RESET_SCREENSHOT,(await c.capturePage()).toPNG());
  unchanged();await click('备份并重置');await confirm();await decide(false);await state('incompatible');unchanged();
  await click('备份并重置');await confirm();await decide(true);await second();await decide(false);await state('incompatible');unchanged();
  await click('备份并重置');await confirm();await decide(true);await second();await decide(true);
  await wait("!!document.querySelector('#modal input[name=fingerprint]') && document.querySelector('dialog').open");assert.equal(await js("document.querySelector('#modal input[name=fingerprint]').value"),'');
  const backups=fs.readdirSync(uwa).filter(x=>x.startsWith('backup-'));assert.equal(backups.length,1);assert.equal(hash(path.join(uwa,backups[0],'service/state.sqlite')),oldState);
  const key=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,'../cli.cjs'),'server','key'],{encoding:'utf8',env:{...process.env,ELECTRON_RUN_AS_NODE:'1',HOME:remoteHome,UWA_STATE_DIR:path.join(uwa,'service')}}));assert.notEqual(key.nodeId,old.nodeId);assert.equal(service('server.lookup',{target:'uwa-ci',nodeId:key.nodeId}),null);
  await js(`{const f=document.querySelector('#modal');f.elements.fingerprint.value=${literal(key.fingerprint)};f.requestSubmit()}`);await state('ready');assert.equal(service('server.lookup',{target:'uwa-ci',nodeId:key.nodeId}).fingerprint,key.fingerprint);
  console.log('PASS actual Electron exact Preview19 mismatch, official matching link, both cancellations unchanged, double confirmation → backup → new runtime start → blank independent fingerprint → ready');finish(0);
 }catch(e){finish(1,e);}});
});require('../main.cjs');
