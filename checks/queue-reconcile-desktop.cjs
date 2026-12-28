// Real Electron reload + durable daemon with disposable admission intents. Only
// the local cache is seeded at the precise lost-ack boundary; actual task rows,
// results, request-key reservation, restart and side effects use the real APIs.
const {app,dialog}=require("electron");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),cp=require("node:child_process"),assert=require("node:assert/strict");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-reconcile-"));
const repo=path.join(root,"repo"),other=path.join(root,"other");fs.mkdirSync(repo);fs.mkdirSync(other);
app.setPath("userData",path.join(root,"profile"));app.setPath("appData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
process.env.PATH=root+path.delimiter+process.env.PATH;
process.env.UWA_RECONCILE_FIXTURE=root;
dialog.showOpenDialog=async()=>({filePaths:[repo],canceled:false});
fs.writeFileSync(path.join(root,"opencode"),`#!/usr/bin/env node
if(process.argv[2]==='models'){console.log('fixture/model');process.exit(0)}
const fs=require('node:fs'),path=require('node:path'),root=process.env.UWA_RECONCILE_FIXTURE;
let prompt='';process.stdin.setEncoding('utf8').on('data',s=>prompt+=s).on('end',()=>{
 const active=prompt.lastIndexOf('ACTIVE_ORIGINAL'),terminal=prompt.lastIndexOf('TERMINAL_ORIGINAL');
 const message=active<0&&terminal<0?'UNEXPECTED':active>terminal?'ACTIVE_ORIGINAL':'TERMINAL_ORIGINAL';
 fs.appendFileSync(path.join(root,'starts'),message+'\\n');
 fs.appendFileSync(path.join(process.cwd(),'side-effect'),message+'\\n');
 const finish=()=>console.log(JSON.stringify({type:'text',part:{text:'RESULT_'+message}}));
 if(message==='ACTIVE_ORIGINAL'){
  const timer=setInterval(()=>{if(fs.existsSync(path.join(root,'release'))){clearInterval(timer);finish()}},50);
 }else finish();
});`,{mode:0o755});
function cli(...args){const r=cp.spawnSync(process.execPath,[path.join(__dirname,"../cli.cjs"),...args],{encoding:"utf8",env:{...process.env,ELECTRON_RUN_AS_NODE:"1"},timeout:10000});assert.equal(r.status,0,r.stdout+r.stderr);return JSON.parse(r.stdout)}
const {service}=require("../service.cjs"),daemon=require("../daemon-client.cjs");
const bot=cli("bot","create","--name","ReconcileFixture","--engine","opencode");
const otherBot=cli("bot","create","--name","OtherFixture","--engine","opencode");
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const starts=()=>fs.existsSync(path.join(root,"starts"))?fs.readFileSync(path.join(root,"starts"),"utf8").trim().split("\n"):[];
async function until(fn,why){const end=Date.now()+12000;while(!await fn()){if(Date.now()>end)throw Error(why);await pause(100)}}
let finished=false;
function finish(code,error){if(finished)return;finished=true;clearTimeout(deadline);if(error)console.error(error);fs.writeFileSync(path.join(root,"release"),"go");try{cli("service","stop")}catch(e){if(!code){console.error(e);code=1}}fs.rmSync(root,{recursive:true,force:true});app.exit(code)}
const deadline=setTimeout(()=>finish(1,Error("queue reconciliation Electron deadline")),80000);
app.on("browser-window-created",(_,window)=>{
 const c=window.webContents,js=code=>c.executeJavaScript(code);
 c.on("console-message",(_,d)=>console.log(d.message));
 const wait=code=>until(()=>js(code),"UI did not reach "+code);
 const readGroup=id=>js(`new Promise((resolve,reject)=>{const req=indexedDB.open('orbit-team',1);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;const q=db.transaction('tasks').objectStore('tasks').get(${JSON.stringify(id)});q.onsuccess=()=>{db.close();resolve(q.result)};q.onerror=()=>reject(q.error)}})`);
 const writeGroup=g=>js(`new Promise((resolve,reject)=>{const req=indexedDB.open('orbit-team',1);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result;const tx=db.transaction('tasks','readwrite');tx.objectStore('tasks').put(${JSON.stringify(g)});tx.oncomplete=()=>{db.close();resolve(true)};tx.onabort=()=>reject(tx.error)}})`);
 async function reload(){const done=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await done;await wait("!document.body.classList.contains('starting') && document.querySelectorAll('#records [data-card-id]').length>=2")}
 c.once("did-finish-load",async()=>{
  try {
   await wait("!document.body.classList.contains('starting') && document.querySelectorAll('#records [data-card-id]').length>=2");
   await js("document.querySelector('#openLocal').click()");await wait("document.querySelector('#projectName').title.endsWith('/repo')");
   const primary=service("primary.ensure",{botId:bot.id,root:repo});
   const session=primary.id;
   const card=`document.querySelector('[data-card-id="${bot.id}"]')`;
   const open=()=>js(`${card}.querySelector('.primary-thread .thread').click()`);
   await until(async()=>!!await readGroup(session),"primary not persisted");
   await open();await wait("document.querySelector('.lane .log')");
   const key=id=>`chat-queue:${session}:${session}:${id}`;
   const scope=id=>({requestKey:key(id),botId:bot.id,sessionId:session,root:repo});
   const lookup=(id,extra={})=>service("task.request",{...scope(id),...extra});
   const start=(id,text)=>daemon.start({botId:bot.id,agent:"opencode",root:repo,sessionId:session,primary:true,primaryInput:text,prompt:text,requestKey:key(id)});
   async function seed(id,text,logged=false){
    const g=await readGroup(session),b=g.bots[0];
    b.messageQueue=[{id,text,created:Date.now(),state:"sending"},{id:id+"-next",text:"NEVER_AUTO_SEND",created:Date.now()+1,state:"pending"}];
    b.pendingRun={id,room:false};b.state="正在发送";delete b.taskId;b.eventCursor=0;delete b.queuePaused;
    if(logged)b.log.push({kind:"user",body:text,time:Date.now(),queueId:id});
    await writeGroup(g);
   }
   const noRepeat=expected=>assert.deepEqual(starts(),expected);
   async function transcript(text,id){
    const g=await readGroup(session),b=g.bots[0];
    assert.equal(b.log.filter(m=>m.kind==="user"&&m.body===text&&m.taskId===id).length,1);
    assert.equal(b.log.filter(m=>m.kind==="reply"&&m.body==="RESULT_"+text&&m.taskId===id).length,1);
    // The primary reply includes a separate author header and receipt/actions.
    // Count the actual visible reply body exactly, and its owner separately.
    const visible=await js(`(()=>{const log=document.querySelector('.lane .log');const shown=e=>!!e.getClientRects().length;
      const user=[...log.querySelectorAll('.msg.user')].filter(e=>shown(e)&&e.innerText.trim()===${JSON.stringify(text)});
      const replies=[...log.querySelectorAll('.msg.reply')].filter(e=>shown(e)&&[...e.querySelectorAll(':scope > p')].map(p=>p.innerText.trim()).join('\\n')===${JSON.stringify("RESULT_"+text)});
      const author=replies.filter(e=>{const a=e.querySelector(':scope > .reply-author');return a&&shown(a)&&a.innerText.trim()===${JSON.stringify(bot.name)}});
      return {user:user.length,reply:replies.length,author:author.length}})()`);
    assert.deepEqual(visible,{user:1,reply:1,author:1});
   }
   // Already-admitted active run: original desktop acknowledgement is lost;
   // cached message includes only the persisted admission intent.
   const active=await start("active","ACTIVE_ORIGINAL");
   await until(()=>starts().length===1,"active worker did not run");
   assert.equal(lookup("active").task.id,active.id);assert.equal(lookup("active").task.state,"running");
   assert.throws(()=>lookup("active",{botId:otherBot.id}),/scope mismatch/);
   assert.throws(()=>lookup("active",{sessionId:"other-session"}),/scope mismatch/);
   assert.throws(()=>lookup("active",{root:other}),/scope mismatch/);
   assert.equal(lookup("unadmitted").task,null);
   await seed("active","ACTIVE_ORIGINAL",true);await reload();await open();
   await until(async()=>{const g=await readGroup(session);return g.bots[0].taskId===active.id&&g.bots[0].messageQueue[0]?.state==="sending"},"did not reattach active original");
   noRepeat(["ACTIVE_ORIGINAL"]);
   // Reload again while the original daemon process runs: no new launch.
   await reload();await open();await until(async()=>{const g=await readGroup(session);return g.bots[0].taskId===active.id&&g.bots[0].messageQueue[0]?.state==="sending"},"duplicate reload lost original");
   fs.writeFileSync(path.join(root,"release"),"go");
   await wait("document.querySelector('.lane .log').innerText.includes('RESULT_ACTIVE_ORIGINAL')");
   await until(async()=>{const g=await readGroup(session);return g.bots[0].messageQueue.length===1&&g.bots[0].queuePaused&&!g.bots[0].pendingRun},"active original not reconciled, or next queue not paused");
   noRepeat(["ACTIVE_ORIGINAL"]);await transcript("ACTIVE_ORIGINAL",active.id);
   // Known terminal receipt survives a clean daemon stop/restart before the
   // renderer restores the lost acknowledgement.
   const terminal=await start("terminal","TERMINAL_ORIGINAL");
   await until(()=>lookup("terminal").task.state==="completed","terminal original unfinished");
   cli("service","stop");cli("service","start");
   assert.equal(lookup("terminal").task.id,terminal.id);
   await seed("terminal","TERMINAL_ORIGINAL");await reload();await open();
   await wait("document.querySelector('.lane .log').innerText.includes('RESULT_TERMINAL_ORIGINAL')");
   await until(async()=>{const g=await readGroup(session);return g.bots[0].taskId===terminal.id&&g.bots[0].messageQueue.length===1&&!g.bots[0].pendingRun&&!!g.bots[0].queuePaused},"terminal receipt not reconciled");
   noRepeat(["ACTIVE_ORIGINAL","TERMINAL_ORIGINAL"]);await transcript("ACTIVE_ORIGINAL",active.id);await transcript("TERMINAL_ORIGINAL",terminal.id);
   // A missing key cannot prove absence of late admission. Startup + explicit
   // duplicate owner checks leave the original and following queue unchanged.
   await seed("missing","MISSING_ORIGINAL");await reload();await open();
   const check="document.querySelector('#sendQueue [data-reconcile-request]')";
   await wait(`!!${check}&&!${check}.disabled`);
   // The unknown original is not an editable/deletable/reorderable message.
   assert.equal(await js("document.querySelector('#sendQueue .queueEntry[data-state=unknown]').querySelectorAll('[data-queue-action=edit],[data-queue-action=up],[data-queue-action=down],[data-queue-action=move],[data-queue-action=delete],[data-queue-action=withdraw],[data-queue-action=priority]').length"),0);
   assert(await js("document.querySelector('#sendQueue .queueEntry[data-state=pending] [data-queue-action=priority]').disabled"));
   await js(`{const button=${check};button.click();button.click()}`);
   await wait("document.querySelector('#toast').textContent.includes('尚无原请求的接收回执')");
   await require("./owner-decision.cjs")(js,wait)(false);
   const cached=await readGroup(session);assert.equal(cached.bots[0].messageQueue[0].state,"unknown");assert.equal(cached.bots[0].pendingRun.id,"missing");assert.equal(cached.bots[0].messageQueue[1].state,"pending");assert(cached.bots[0].queuePaused);
   await transcript("ACTIVE_ORIGINAL",active.id);await transcript("TERMINAL_ORIGINAL",terminal.id);
   assert.equal(lookup("missing").task,null);assert.equal(service("task.list").length,2);
   noRepeat(["ACTIVE_ORIGINAL","TERMINAL_ORIGINAL"]);
   assert.deepEqual(fs.readFileSync(path.join(repo,"side-effect"),"utf8").trim().split("\n"),starts());
   if(process.env.UWA_RECONCILE_SHOT)fs.writeFileSync(process.env.UWA_RECONCILE_SHOT,(await c.capturePage()).toPNG());
   console.log("PASS real Electron lost-ack exact local request reconciliation: active reload, terminal after daemon restart, scope mismatch denied, missing/duplicate checks remain paused, durable side effects and original user/result exactly once");finish(0);
  }catch(error){finish(1,error)}
 });
});
require("../main.cjs");
