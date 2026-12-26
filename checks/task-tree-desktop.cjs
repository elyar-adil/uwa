// Actual Electron owner inbox + local detached daemon + CLI, isolated temp repo.
const { app, dialog } = require("electron");
const fs=require("node:fs"), os=require("node:os"), path=require("node:path"), cp=require("node:child_process");
const assert=require("node:assert/strict");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-task-tree-"));
const repo=path.join(root,"repo");fs.mkdirSync(repo);
const git=(...args)=>cp.execFileSync("git",args,{cwd:repo});
git("init","-q");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","initial");
app.setPath("userData",root);app.setPath("appData",root);app.setPath("home",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
process.env.PATH=root+path.delimiter+process.env.PATH;
dialog.showOpenDialog=async()=>({filePaths:[repo],canceled:false});
const check=["node","--version"];
fs.writeFileSync(path.join(root,"opencode"),`#!/usr/bin/env node
const cp=require('node:child_process');
if(process.argv[2]==='models'){console.log('fixture/model');process.exit(0)}
const run=(...args)=>JSON.parse(cp.execFileSync('uwa',args,{encoding:'utf8'}));
let text='';process.stdin.setEncoding('utf8').on('data',s=>text+=s).on('end',()=>{
 if(text.includes('SLOW_CHILD')){setInterval(()=>{},1000);return}
 if(text.includes('DONE_CHILD')){console.log(JSON.stringify({type:'text',part:{text:'verified child report'}}));return}
 if(!text.includes('START_PARENT'))throw Error('unexpected prompt');
 const peer=run('bot','discover').find(b=>b.name==='Worker');
 const make=(body,key)=>run('delegate','create',peer.id,'--body',body,'--key',key,'--check-json',${JSON.stringify(JSON.stringify(check))});
 const done=make('DONE_CHILD','done');
 run('delegate','wait',done.id);
 const slow=make('SLOW_CHILD','slow');
 const queued=make('QUEUED_CHILD','queued');
 for(const x of [slow,queued])cp.spawnSync('uwa',['delegate','wait',x.id],{encoding:'utf8'});
 console.log(JSON.stringify({type:'text',part:{text:'parent finished'}}));
});`,{mode:0o755});
function cli(...args){
 const r=cp.spawnSync(process.execPath,[path.join(__dirname,"../cli.cjs"),...args],{encoding:"utf8",env:{...process.env,ELECTRON_RUN_AS_NODE:"1"},timeout:10000});
 assert.equal(r.status,0,r.stdout+r.stderr);return JSON.parse(r.stdout);
}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let finished=false;
function finish(code,error){
 if(finished)return;finished=true;clearTimeout(watchdog);
 if(error)console.error(error);
 try{cli("service","stop")}catch(e){if(!code){console.error(e);code=1}}
 fs.rmSync(root,{recursive:true,force:true});app.exit(code);
}
const watchdog=setTimeout(()=>finish(1,Error("task tree desktop timeout")),65000);
const parent=cli("bot","create","--name","Parent","--engine","opencode");
const worker=cli("bot","create","--name","Worker","--engine","opencode");
app.on("browser-window-created",(_,window)=>{
 const wc=window.webContents,js=code=>wc.executeJavaScript(code);
 wc.on("console-message",(_,d)=>console.log(d.message));
 async function wait(code){
  const deadline=Date.now()+15000;
  while(!await js(code)){
   if(Date.now()>deadline)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1800)"));
   await pause(100);
  }
 }
 const decide=require("./owner-decision.cjs")(js,wait);
 wc.once("did-finish-load",async()=>{
  try {
   await wait("!document.body.classList.contains('starting') && document.querySelector('#inbox').offsetWidth>0 && document.querySelectorAll('[data-card-id]').length>=2");
   const run=cli("bot","start",parent.id,"--root",repo,"--prompt","START_PARENT","--background","--key","task-tree-parent","--allow-delegation","--verify-json",JSON.stringify(check));
   const until=Date.now()+15000;
   let rows;
   do { rows=cli("delegate","list"); if(rows.length===3&&rows.some(r=>r.body==="DONE_CHILD"&&r.state==="completed")&&rows.some(r=>r.body==="SLOW_CHILD"&&r.state==="running"&&r.childTaskId)&&rows.some(r=>r.body==="QUEUED_CHILD"&&r.state==="queued"))break; await pause(100); } while(Date.now()<until);
   const done=rows.find(r=>r.body==="DONE_CHILD"),slow=rows.find(r=>r.body==="SLOW_CHILD"),queued=rows.find(r=>r.body==="QUEUED_CHILD");
   assert.equal(done?.state,"completed");assert.equal(slow?.state,"running");assert(slow.childTaskId);assert.equal(queued?.state,"queued");
   await js("document.querySelector('#inbox').click()");
   const tree="document.querySelector('.execution-tree')";
   const parentRow=`${tree}.querySelector('[data-task-id="${run.id}"]')`;
   const entry=id=>`${parentRow}.querySelector('[data-delegation-id="${id}"]')`;
   const state=id=>`${entry(id)}?.querySelector('.execution-state').dataset.state`;
   await wait(`!!${parentRow} && ${state(queued.id)}==='queued'`);
   assert.equal(await js(`${parentRow}.querySelector(':scope > summary .execution-count').textContent`),"3 次委派 · 1 排队");
   assert.equal(await js(`${tree}.querySelectorAll('[data-task-id="${done.childTaskId}"]').length`),0);
   assert.equal(await js(`${entry(done.id)}.querySelector('.execution-title').textContent`),"Worker");
   assert.equal(await js(`${entry(queued.id)}.querySelector('.execution-preview').textContent`),"QUEUED_CHILD");
   const rootDetails=`${parentRow}.querySelector(':scope > .execution-parent-controls .execution-technical')`;
   const childDetails=id=>`${entry(id)}.querySelector('.execution-technical')`;
   // Children of the active parent are visible without showing technical IDs.
   assert(await js(`${parentRow}.open && !${rootDetails}.open && ${entry(queued.id)}.getBoundingClientRect().height > 0`));
   assert(!await js(`${tree}.innerText.includes(${JSON.stringify(run.id)})`));
   // Native keyboard disclosure (not synthetic JS click), explicit collapse.
   await js(`${parentRow}.querySelector(':scope > summary').focus()`);
   const space=()=>{wc.sendInputEvent({type:"keyDown",keyCode:"Space"});wc.sendInputEvent({type:"char",keyCode:" "});wc.sendInputEvent({type:"keyUp",keyCode:"Space"});};
   space();await wait(`!${parentRow}.open`);space();await wait(`${parentRow}.open`);
   await js("document.body.classList.add('light');document.querySelector('.inbox input').focus()");
   const shot=async name=>{if(process.env.UWA_TASK_TREE_SHOTS)fs.writeFileSync(path.join(process.env.UWA_TASK_TREE_SHOTS,name+".png"),(await wc.capturePage()).toPNG());};
   const layout=()=>js(`(()=>{const d=document.querySelector('.inbox'), summaries=[...d.querySelectorAll('.execution-summary')].filter(e=>e.getClientRects().length);return {overflow:d.scrollWidth>d.clientWidth+1,aligned:summaries.every(e=>{const s=e.getBoundingClientRect(),r=e.querySelector('.execution-state').getBoundingClientRect();return r.right<=s.right+1 && r.left>=s.left;})}})()`);
   assert.deepEqual(await layout(),{overflow:false,aligned:true});
   await shot("task-tree-light");
   await js(`${entry(done.id)}.querySelector('summary').click()`);
   await wait(`${entry(done.id)}.open && ${entry(done.id)}.innerText.includes('verified child report')`);
   assert(!await js(`${entry(done.id)}.innerText.includes(${JSON.stringify(done.childTaskId)})`));
   assert(!await js(`${entry(done.id)}.innerText.includes(${JSON.stringify(done.result.diffSha256)})`));
   await js(`${childDetails(done.id)}.querySelector('summary').focus()`);space();
   await wait(`${childDetails(done.id)}.open`);
   assert(await js(`${entry(done.id)}.innerText.includes(${JSON.stringify(done.childTaskId)})`));
   assert(await js(`${entry(done.id)}.innerText.includes(${JSON.stringify(done.result.diffSha256)})`));
   const history=(receiptId,taskId)=>`${entry(receiptId)}.querySelector('[data-task-state-history="${taskId}"]')`;
   const observed=(receiptId,taskId)=>`[...${history(receiptId,taskId)}.querySelectorAll('.execution-history-row')].map(e=>e.dataset.state).join(',')`;
   assert(!await js(`${history(done.id,done.childTaskId)}.open`));
   assert.equal(await js(`${history(done.id,done.childTaskId)}.querySelectorAll('.execution-history-row').length`),0);
   await js(`${history(done.id,done.childTaskId)}.querySelector('summary').click()`);
   await wait(`${observed(done.id,done.childTaskId)}==='running,completed'`);
   assert(await js(`${history(done.id,done.childTaskId)}.innerText.includes('不验证外部副作用')`));
   await shot("task-tree-state-history");
   await js(`${history(done.id,done.childTaskId)}.querySelector('summary').click()`);
   await js(`${rootDetails}.querySelector('summary').click()`);
   assert(await js(`${rootDetails}.innerText.includes(${JSON.stringify(run.id)})`));
   await js(`${rootDetails}.querySelector('summary').click();${childDetails(done.id)}.querySelector('summary').click()`);
   assert.equal(done.recipientId,worker.id);
   assert.equal(await js(`getComputedStyle(${entry(done.id)}).borderLeftWidth`),"0px");
   window.setSize(920,600);
   await js("document.body.classList.remove('light')");
   await pause(150);
   assert.deepEqual(await layout(),{overflow:false,aligned:true});
   console.log("Task tree narrow content size",window.getContentSize());
   await shot("task-tree-dark-narrow");
   window.setSize(1360,880);
   await js("document.body.classList.add('light')");
   await js(`${entry(queued.id)}.querySelector('summary').click(); ${entry(queued.id)}.querySelector('button').click()`);await decide(false);
   await pause(300);assert.equal(cli("delegate","get",queued.id).state,"queued");
   await js(`${childDetails(done.id)}.querySelector('summary').focus(); ${entry(queued.id)}.querySelector('button').click()`);await decide(true);
   await wait(`${state(queued.id)}==='cancelled'`);
   assert.equal(cli("delegate","get",queued.id).state,"cancelled");
   assert(await js(`${parentRow}.open && ${entry(done.id)}.open && ${entry(queued.id)}.open`));
   assert(await js(`document.activeElement===${childDetails(done.id)}.querySelector('summary')`));
   await js(`${entry(slow.id)}.querySelector('summary').click(); ${childDetails(slow.id)}.querySelector('summary').click(); ${history(slow.id,slow.childTaskId)}.querySelector('summary').click()`);
   await wait(`${observed(slow.id,slow.childTaskId)}==='running'`);
   await js(`${entry(slow.id)}.querySelector('.execution-action').focus(); ${entry(slow.id)}.querySelector('.execution-action').click()`);await decide(true);
   await wait(`${state(slow.id)}==='cancelled'`);
   assert.equal(cli("delegate","get",slow.id).state,"cancelled");
   assert.equal(cli("task","get",slow.childTaskId).state,"cancelled");
   await wait(`${observed(slow.id,slow.childTaskId)}==='running,cancelling,cancelled'`);
   assert(await js(`document.activeElement===${entry(slow.id)}.querySelector('summary')`));
   await js(`const q=document.querySelector('.inbox input');q.value=${JSON.stringify(done.id)};q.dispatchEvent(new Event('input'))`);
   await wait(`${tree}.querySelectorAll('[data-task-id]').length===1 && !!${parentRow}`);
   assert(await js(`${entry(done.id)}.open`));
   await js("document.querySelector('.inbox').close()");
   await pause(150);
   console.log("PASS Electron owner tree links actual parent/worker IDs; queued count, verified result, disclosure persistence, denied/approved queued and active cancellation, exact receipt search, keyboard disclosures, hidden metadata, live focus preservation and exact observed state history");finish(0);
  }catch(e){finish(1,e)}
 });
});
require("../main.cjs");
