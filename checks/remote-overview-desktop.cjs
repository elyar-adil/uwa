// Real Electron + two independently pinned SSH nodes, no real account.
const {app}=require("electron"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SCOPED_PEER_FIXTURE,"utf8")),a=f.address.a,b=f.address.b,o=f.overviewFixture;
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-overview-gui-"));app.setPath("userData",profile);
const {execFileSync}=require("node:child_process");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),service=require("../service.cjs").service,realRequest=backend.request;
let requests=[],failB=false,finished=false;
backend.request=async q=>{
  requests.push({op:q.op,target:q.target});
  if(failB&&q.op==="remotePrimaryOverview"&&q.target===b.ssh){failB=false;throw Error("disposable transport failure");}
  return realRequest(q);
};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const finish=async(code,error)=>{
  if(finished)return;finished=true;clearTimeout(deadline);
  if(error)console.error(error);
  try{
    // Do not carry this deliberately held provider or simulated interrupted
    // task into the unchanged maintenance and peer GUI fixtures.
    const pin=service("server.lookup",{target:a.ssh,nodeId:a.binding.nodeId});
    const scope={binding:a.binding,id:o.a.primaryId,botId:o.a.botId};
    const view=()=>channel.request(pin,"primary.desktopView",scope);
    const queued=(await view()).queue.find(row=>row.id===o.held);
    assert(queued?.taskId&&queued.state==="running","exact held fixture task");
    const removed=await channel.request(pin,"primary.queueWithdraw",{...scope,queueId:o.pending});
    assert.equal(removed.state,"withdrawn");assert.equal(removed.id,o.pending);
    fs.writeFileSync(path.join(a.binding.root,"overview-release"),"1");
    const until=Date.now()+30000;
    for(;;){
      const observed=await view(),task=observed.turns.find(row=>row.id===queued.taskId);
      if(task?.state==="completed"&&!observed.queue.some(row=>row.id===o.held||row.id===o.pending))break;
      if(Date.now()>until)throw Error("Exact overview held provider did not complete");
      await pause(100);
    }
    assert(!fs.existsSync(path.join(a.binding.root,"overview-unexpected")));
    // A direct desktop-owner record with a simulated stale lease was created
    // by an exited fixture process that never launched a provider. Close
    // only that immutable record through the real local owner API, not by
    // clearing tasks/credentials or pretending OS quiescence.
    const state=path.join(f.dir,"b",".uwa","service");
    const runtime=path.join(f.dir,"b",".uwa","remote-runtime","service.cjs");
    const cleared=JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,["-e",`const assert=require("node:assert/strict");
      const {service}=require(${JSON.stringify(runtime)});
      const task=service("task.get",{id:${JSON.stringify(o.orphan)}});
      assert.equal(task.state,"unknown");assert.equal(task.origin,"desktop");
      assert.equal(task.botId,${JSON.stringify(o.b.botId)});
      assert.equal(task.sessionId,${JSON.stringify(o.b.primaryId)});
      assert.equal(task.root,${JSON.stringify(b.binding.root)});
      const result=service("task.acknowledgeInterrupted",{id:task.id,botId:task.botId,sessionId:task.sessionId,updated:task.updated});
      assert.equal(result.id,task.id);assert.equal(result.state,"failed");
      console.log(JSON.stringify(result.id));`],{env:{...process.env,HOME:path.join(f.dir,"b"),UWA_STATE_DIR:state},encoding:"utf8",timeout:30000}));
    assert.equal(cleared,o.orphan);
    const maintenance=JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(f.dir,"b",".uwa","remote-runtime","cli.cjs"),"maintenance","status"],{
      env:{...process.env,HOME:path.join(f.dir,"b"),UWA_STATE_DIR:state},encoding:"utf8",timeout:30000}));
    assert(Object.values(maintenance.blockers).every(n=>n===0),"B must have no synthetic overview blockers before maintenance GUI");
    console.log("PASS exact overview fixture cleanup: held provider completed, pending never sent, simulated orphan acknowledged by real owner, B maintenance blockers zero");
  }catch(e){console.error("fixture cleanup",e);code=1;}
  channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);
};
const deadline=setTimeout(()=>void finish(1,Error("overview GUI timeout")),120000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=x=>c.executeJavaScript(x),L=JSON.stringify,pane="#panes section:not([hidden])";
  async function wait(code){
    const until=Date.now()+25000;
    while(!await js(code)){if(Date.now()>until)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,2400)"));await pause(100);}
  }
  const click=async s=>{await wait("!!document.querySelector("+L(s)+")");await js("document.querySelector("+L(s)+").click()");};
  async function connect(side){
    await click("#ssh");await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");
    await js(`{const m=document.querySelector('#modal');m.elements.target.value=${L(side.ssh)};m.elements.root.value=${L(side.binding.root)};m.requestSubmit()}`);
    await wait("!document.querySelector('#modal').closest('dialog').open");
    await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");
  }
  async function select(side){
    await js(`[...document.querySelectorAll('#projects button')].find(b=>b.title.includes(${L(side.ssh)})).click()`);
    await wait(`document.querySelector('#projects .selected')?.title.includes(${L(side.ssh)})`);
    await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");
  }
  const dialog=".remote-overview-dialog",workspace=x=>`${dialog} .remote-overview-workspace[data-node-id="${x.binding.nodeId}"]`,
    ctx=id=>`${dialog} .remote-overview-context[data-session-id="${id}"]`,
    bot=(side,id)=>`${dialog} .remote-overview-bot[data-node-id="${side.binding.nodeId}"][data-bot-id="${id}"]`,
    draft=pane+' textarea[aria-label="远端主会话消息"]';
  const overviewReads=()=>requests.filter(q=>q.op==="remotePrimaryOverview").length;
  const refresh=async (side,id)=>{const before=overviewReads();await click(workspace(side)+" button:not(:disabled)");await wait("!!document.querySelector("+L(ctx(id)+" button:not(:disabled)")+")");
    assert.equal(overviewReads(),before+1);};
  c.once("did-finish-load",async()=>{
    try{
      await connect(a);await connect(b);await select(a);
      await click(".remoteCatalogRead:not(:disabled)");
      await click(`.remote-bot-card[data-remote-bot-id="${o.a.botId}"] .primary-thread button`);
      await wait("!!document.querySelector("+L(draft+":not(:disabled)")+")");
      await js(`{const x=document.querySelector(${L(draft)});x.value="OVERVIEW_DRAFT_A";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
      const before=overviewReads(),inactiveRequests=requests.filter(q=>q.target===b.ssh).length;await click(".remote-overview-entry button");await wait("!!document.querySelector("+L(dialog)+")");
      await pause(250);assert.equal(overviewReads(),before,"passive open cannot read remote overview");
      assert.equal(requests.filter(q=>q.target===b.ssh).length,inactiveRequests,"passive overview cannot connect or read inactive B");
      assert.equal(await js("document.querySelector("+L(draft)+").value"),"OVERVIEW_DRAFT_A");
      await refresh(a,o.a.primaryId);await refresh(b,o.b.primaryId);
      assert(!await js("Object.values(localStorage).some(v=>v.includes(\"Overview twin\")&&v.includes(\"taskCounts\"))"),"metadata cache must remain memory only");
      assert.equal(await js("document.querySelector("+L(bot(a,o.a.botId)+" header strong")+").innerText"),"Overview twin");
      assert.equal(await js("document.querySelector("+L(bot(b,o.b.botId)+" header strong")+").innerText"),"Overview twin");
      assert(await js("document.querySelector("+L(ctx(o.a.primaryId))+").innerText.includes('1 运行中')&&document.querySelector("+L(ctx(o.a.primaryId))+").innerText.includes('1 排队')"));
      assert(await js("document.querySelector("+L(ctx(o.b.primaryId))+").innerText.includes('1 执行待核对')"));
      const failedBefore=overviewReads();failB=true;await click(workspace(b)+" button:not(:disabled)");
      await wait("!!document.querySelector("+L(ctx(o.independent)+'[data-stale="true"] button:disabled')+")");
      await wait("!!document.querySelector("+L(workspace(b)+" button:not(:disabled)")+")&&document.querySelector("+L(dialog+" .remote-overview-error")+").innerText.includes('disposable transport failure')");
      assert.equal(overviewReads(),failedBefore+1);
      assert.equal(await js("document.querySelector("+L(draft)+").value"),"OVERVIEW_DRAFT_A");
      await refresh(b,o.independent);
      const actionsBefore=requests.filter(q=>/Submit|Enqueue|Withdraw|Stop|Resume|Create/.test(q.op)).length;
      await click(ctx(o.independent)+" button:not(:disabled)");await wait("!document.querySelector("+L(dialog)+")");
      await wait("!!document.querySelector("+L(`.remote-task-thread[data-remote-task-id="${o.independent}"] .thread.active`)+")");
      assert(await js("document.querySelector("+L(pane+" .remote-primary-view-heading")+").innerText.includes("+L(b.binding.root)+")"));
      await click(".remote-overview-entry button");await wait("!!document.querySelector("+L(dialog)+")");
      await click(ctx(o.a.primaryId)+" button:not(:disabled)");await wait("!document.querySelector("+L(dialog)+")");
      await wait("!!document.querySelector("+L(draft)+")");
      assert.equal(await js("document.querySelector("+L(draft)+").value"),"OVERVIEW_DRAFT_A");
      assert.equal(requests.filter(q=>/Submit|Enqueue|Withdraw|Stop|Resume|Create/.test(q.op)).length,actionsBefore);
      console.log("PASS genuine Electron overview: passive no read, same-name distinct nodes, stale disabled, exact independent task and original primary draft/no send");await finish(0);
    }catch(e){await finish(1,e);}
  });
});
require("../main.cjs");
