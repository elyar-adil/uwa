// Actual current Electron renderer/IPCs and two real SSH nodes. Owner
// maintenance concerns the entire selected node, never a local fake service.
// Fixture only drops IPC acknowledgements after actual remote acceptance.
const {app}=require("electron"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process"),{randomUUID,createHash}=require("node:crypto");
const f=JSON.parse(fs.readFileSync(process.env.UWA_SCOPED_PEER_FIXTURE,"utf8")),a=f.address.a,b=f.address.b;
const profile=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-maintenance-gui-"));app.setPath("userData",profile);
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),realRequest=backend.request;
const remote=require("../remote-daemon.cjs"),runtime=remote.runtimeFingerprint(),{service}=require("../service.cjs");
const sha=value=>createHash("sha256").update(value).digest("hex");
let droppedSeal=null,droppedRelease=null,delayNextSeal=false,delayed=null,dropNewSeal=false,lateReturned=false;
backend.request=async q=>{
  const value=await realRequest(q);
  if(q.op==="remoteMaintenanceSeal"&&delayNextSeal){
    delayNextSeal=false;await new Promise(resolve=>{delayed={id:value.epoch.id,resolve};});lateReturned=true;return value;
  }
  if(q.op==="remoteMaintenanceSeal"&&dropNewSeal){dropNewSeal=false;throw Error("REMOTE_UNCONFIRMED: fixture lost new seal IPC");}
  if(q.op==="remoteMaintenanceSeal"&&!droppedSeal){droppedSeal=value.epoch.id;throw Error("REMOTE_UNCONFIRMED: fixture lost actual seal IPC");}
  if(q.op==="remoteMaintenanceRelease"&&!droppedRelease){droppedRelease=value.epoch.id;throw Error("REMOTE_UNCONFIRMED: fixture lost actual release IPC");}
  return value;
};
const cli=(...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(__dirname,"../cli.cjs"),...args],{encoding:"utf8",timeout:30000}));
const owner=(side,...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(f.dir,side,".uwa","remote-runtime","cli.cjs"),...args],{
  env:{...process.env,HOME:path.join(f.dir,side),UWA_STATE_DIR:path.join(f.dir,side,".uwa","service")},encoding:"utf8",timeout:30000}));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
let finished=false;
function finish(code,error){if(finished)return;finished=true;clearTimeout(deadline);if(error)console.error(error);channel.closeAll();fs.rmSync(profile,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("maintenance GUI timeout")),180000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=x=>c.executeJavaScript(x),literal=JSON.stringify;
  async function wait(code){const end=Date.now()+20000;while(!await js(code)){if(Date.now()>end)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,2200)"));await pause(100);}}
  async function click(container,label){const expr=`[...document.querySelectorAll(${literal(container+" button")})].find(b=>b.innerText===${literal(label)}&&!b.disabled)`;await wait(`!!(${expr})`);await js(`(${expr}).click()`);}
  const dialog=".maintenance-dialog";
  async function open(){await click(".remote-server-actions","维护准入");await wait("!!document.querySelector('.maintenance-status[data-sealed]')");}
  async function close(){await click(dialog,"关闭");await wait("!document.querySelector('.maintenance-dialog')");}
  async function connect(side){await js("document.querySelector('#ssh').click()");await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");
    await js(`{const m=document.querySelector('#modal');m.elements.target.value=${literal(side.ssh)};m.elements.root.value=${literal(side.binding.root)};m.requestSubmit()}`);
    await wait("!document.querySelector('#modal').closest('dialog').open");await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
  async function select(side){await js(`[...document.querySelectorAll('#projects button')].find(b=>b.title.includes(${literal(side.ssh)})).click()`);
    await wait(`document.querySelector('#projects .selected')?.title.includes(${literal(side.ssh)})`);await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");}
  const request=(side,op,extra={})=>realRequest({op,target:side.ssh,root:side.binding.root,binding:side.binding,
    expectedFingerprint:side.key.fingerprint,expectedRuntime:runtime,serverRequired:true,...extra});
  const local=(...args)=>owner("b","maintenance",...args);
  const exact=["--node",b.binding.nodeId,"--runtime",runtime];
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await connect(a);await connect(b);
      await assert.rejects(request(b,"remoteMaintenanceSeal",{key:"not-authorized",expectedLastEpoch:null}),/Explicit owner confirmation/);
      await assert.rejects(request(b,"remoteMaintenanceStatus",{expectedFingerprint:"0".repeat(64)}),/fingerprint or exact runtime/);
      await assert.rejects(request(b,"remoteMaintenanceStatus",{target:"never-pinned"}),/independently verified/);
      // Failed storage-key derivation must not silently write a generic
      // "null" localStorage key or enable mutation after a status-only retry.
      await js("void(window.__maintenanceDigest=crypto.subtle.digest.bind(crypto.subtle));void(crypto.subtle.digest=async()=>{throw Error('fixture digest unavailable')})");
      await click(".remote-server-actions","维护准入");
      await wait("document.querySelector('.maintenance-dialog [role=alert]')?.innerText.includes('fixture digest unavailable')");
      await click(dialog,"核对状态");await wait("!!document.querySelector('.maintenance-status[data-sealed]')");
      assert(await js("[...document.querySelectorAll('.maintenance-dialog button')].find(b=>b.innerText==='封锁新准入').disabled"));
      assert(!local("status").admissionSealed);await close();
      await js("void(crypto.subtle.digest=window.__maintenanceDigest);delete window.__maintenanceDigest");
      // Real remote running task blocks the UI without ever cancelling it.
      const hold=cli("bot","start",b.botId,"--root",b.binding.root,"--prompt","MAINT_HOLD","--background","--key","maintenance-gui-hold","--ssh",b.ssh,"--node",b.binding.nodeId);
      const id=hold.result?.id||hold.result?.taskId;assert(id);
      const end=Date.now()+30000;
      while(!fs.existsSync(path.join(b.binding.root,"maintenance-hold"))){if(Date.now()>end)throw Error("actual hold did not start");await pause(200)}
      await open();await wait("document.querySelector('.maintenance-blocker[data-kind=tasks]')?.innerText.includes('1')");
      assert(await js("[...document.querySelectorAll('.maintenance-dialog button')].find(b=>b.innerText==='封锁新准入').disabled"));
      assert(!local("status").admissionSealed);
      cli("bot","stop",id,"--ssh",b.ssh,"--node",b.binding.nodeId);
      while(Object.values(local("status").blockers).some(Boolean)){if(Date.now()>end)throw Error("real stopped task did not settle");await pause(200)}
      await click(dialog,"核对状态");await wait("!!document.querySelector('.maintenance-status[data-sealed=false]')&&!document.querySelector('.maintenance-blocker')&&[...document.querySelectorAll('.maintenance-dialog button')].some(x=>x.innerText==='核对状态'&&!x.disabled)");
      // Real independent provider's leader closes, but a same-group child
      // remains. GUI may only recheck; it cannot admit maintenance or signal it.
      await assert.rejects(request(b,"remoteMaintenanceProviderGroupRecheck"),/Explicit owner confirmation/);
      const group=cli("bot","start",b.botId,"--root",b.binding.root,"--prompt","MAINT_GROUP","--background","--key","maintenance-gui-group","--ssh",b.ssh,"--node",b.binding.nodeId);
      assert(group.result?.id||group.result?.taskId);
      const groupEnd=Date.now()+30000,groupHeld=path.join(b.binding.root,"group-held");
      while(!fs.existsSync(groupHeld)||local("status").blockers.tasks!==0||local("status").blockers.managedProviderGroups!==1){
        if(Date.now()>groupEnd)throw Error("Actual GUI provider group hold did not settle");await pause(200);
      }
      await click(dialog,"核对状态");await wait("document.querySelector('.maintenance-blocker[data-kind=managedProviderGroups]')?.innerText.includes('1')");
      assert(await js("[...document.querySelectorAll('.maintenance-dialog button')].find(b=>b.innerText==='封锁新准入').disabled"));
      const groupButton="复核 Provider 进程组";
      await click(dialog,groupButton);await decide(false);
      await wait("[...document.querySelectorAll('.maintenance-dialog button')].some(x=>x.innerText==='复核 Provider 进程组'&&!x.disabled)");
      assert.equal(local("status").blockers.managedProviderGroups,1);
      await click(dialog,groupButton);await decide(true);
      await wait("[...document.querySelectorAll('.maintenance-dialog button')].some(x=>x.innerText==='复核 Provider 进程组'&&!x.disabled)");
      assert.equal(local("status").blockers.managedProviderGroups,1);
      const childPid=Number(fs.readFileSync(groupHeld,"utf8"));assert(Number.isSafeInteger(childPid)&&childPid>1);
      fs.writeFileSync(path.join(b.binding.root,"group-release"),"1");
      while(fs.existsSync("/proc/"+childPid)){if(Date.now()>groupEnd)throw Error("Actual GUI group fixture descendant was not reaped");await pause(100);}
      assert.equal(local("status").blockers.managedProviderGroups,1);
      await click(dialog,groupButton);await decide(true);
      await wait("!document.querySelector('.maintenance-blocker')&&[...document.querySelectorAll('.maintenance-dialog button')].some(x=>x.innerText==='封锁新准入'&&!x.disabled)");
      assert.equal(local("status").blockers.managedProviderGroups,0);assert(!local("status").quiescenceVerified);
      console.log("PASS actual Electron signed owner process group recheck: decline and live group retained, real disappearance admitted without claiming OS quiet");
      // Stale observed generation must reject rather than seal after another
      // owner's intervening exact epoch and release.
      const external=local("seal",...exact,"--key","other-owner-between");
      local("release",external.epoch.id,...exact);
      await click(dialog,"封锁新准入");await decide(true);await wait("document.querySelector('.maintenance-dialog [role=alert]').innerText.includes('epoch changed')");
      assert(!local("status").admissionSealed);assert(!droppedSeal);
      await click(dialog,"封锁新准入");await decide(false);await wait("!document.querySelector('.maintenance-dialog button.primary').disabled");assert(!local("status").admissionSealed);
      await click(dialog,"封锁新准入");await decide(true);await wait("document.querySelector('.maintenance-dialog [role=alert]').innerText.includes('fixture lost actual seal')");
      assert(droppedSeal&&local("status").epoch.id===droppedSeal);
      const intentBefore=await js("Object.keys(localStorage).filter(k=>k.startsWith('uwa:maintenance:')).map(k=>JSON.parse(localStorage[k]))");
      assert(intentBefore.some(x=>x.seal?.key));
      await close();await open();await click(dialog,"核对同一封锁请求");await decide(true);
      await wait("!Object.keys(localStorage).filter(k=>k.startsWith('uwa:maintenance:')).some(k=>JSON.parse(localStorage[k]).seal)");
      await wait("!document.querySelector('.maintenance-dialog [role=alert]').innerText");
      assert.equal(local("status").epoch.id,droppedSeal);
      // Real sealed node candidate bytes are staged by the explicit owner
      // CLI fixture only. The GUI has no staging/execution/upgrade action.
      const pinB=service("server.lookup",{target:b.ssh,nodeId:b.binding.nodeId});
      const expectedServer={nodeId:pinB.nodeId,fingerprint:pinB.fingerprint,created:pinB.created,runtime};
      const candidateRequest=(side,extra={})=>request(side,"remoteMaintenanceCandidateStatus",{expectedServer,epochId:droppedSeal,...extra});
      const beforeDenials=channel.stats.requests;
      await assert.rejects(candidateRequest(b,{expectedServer:{...expectedServer,created:expectedServer.created-1}}),/Expected current Server/);
      await assert.rejects(candidateRequest(b,{expectedFingerprint:"0".repeat(64)}),/fingerprint or exact runtime/);
      await assert.rejects(candidateRequest(b,{epochId:"invalid"}),/live sealed maintenance epoch/);
      await assert.rejects(candidateRequest(a),/Expected current Server/);
      assert.equal(channel.stats.requests,beforeDenials,"bad local candidate identity emitted application frames");
      await assert.rejects(candidateRequest(b,{epochId:randomUUID()}),/Exact live sealed maintenance epoch/);
      await click(dialog,"核对状态");await wait("document.querySelector('.maintenance-candidate-status[data-candidate-state=absent]')");
      assert(await js("document.querySelector('.maintenance-readiness').innerText.includes('系统静默（OS）未确认')&&document.querySelector('.maintenance-readiness').innerText.includes('升级未支持')"));
      assert(!await js("[...document.querySelectorAll('.maintenance-dialog button')].some(x=>/暂存|上传|执行候选|升级|删除候选/.test(x.innerText))"));
      const rootB=path.join(f.dir,"b",".uwa"),activeDir=path.join(rootB,"remote-runtime"),dbFile=path.join(rootB,"service","state.sqlite");
      const hashFiles=()=>Object.fromEntries(fs.readdirSync(activeDir).sort().map(name=>[name,sha(fs.readFileSync(path.join(activeDir,name)))]));
      const activeBefore=hashFiles(),dbBefore=sha(fs.readFileSync(dbFile)),pidBefore=cli("service","status","--ssh",b.ssh).pid;
      const keyBefore=owner("b","server","key").fingerprint;
      const files=require("./legacy-bounded-candidate.cjs")();
      files["nodes.cjs"]+='\n// disposable inactive candidate execution detector\nrequire("node:fs").writeFileSync(require("node:path").join(process.env.HOME,"candidate-executed-sentinel"),"unexpected");\n';
      const manifest=Object.fromEntries(Object.entries(files).map(([name,text])=>[name,sha(text)]));
      const candidateRuntime=remote.runtimeFingerprint(manifest),sourceRevision="b".repeat(40);
      assert.notEqual(candidateRuntime,runtime);
      const bundle=path.join(f.dir,"gui-inactive-candidate.json");
      fs.writeFileSync(bundle,JSON.stringify({sourceRevision,candidateRuntime,manifest,files}),{mode:0o600});
      const staged=cli("server","candidate-stage","--ssh",b.ssh,"--node",b.binding.nodeId,"--epoch",droppedSeal,
        "--key","candidate-gui-fixture","--candidate-file",bundle);
      assert.equal(staged.state,"validated-inactive");assert(!staged.executed&&!staged.upgradeSupported&&!staged.quiescenceVerified);
      const validated=await candidateRequest(b);
      assert.equal(validated.state,"validated-inactive");assert.equal(validated.candidateRuntime,candidateRuntime);
      assert.equal(validated.sourceRevision,sourceRevision);assert(!validated.executed&&!validated.upgradeSupported&&!validated.quiescenceVerified);
      assert(!Object.hasOwn(validated,"key")&&!Object.hasOwn(validated,"manifest")&&!Object.hasOwn(validated,"files"));
      await click(dialog,"核对状态");await wait("document.querySelector('.maintenance-candidate-status[data-candidate-state=validated-inactive]')");
      assert(await js("document.querySelector('.maintenance-candidate').innerText.includes('未执行')&&document.querySelector('.maintenance-candidate').innerText.includes('未验证来源')"));
      assert(!await js(`document.querySelector('.maintenance-candidate').innerText.includes(${literal(candidateRuntime)})`));
      assert(await js(`document.querySelector('.maintenance-candidate details').textContent.includes(${literal(candidateRuntime)})`));
      const candidateDir=path.join(rootB,"maintenance-candidates",droppedSeal),marker=candidateDir+".intent.json",inactive=path.join(candidateDir,"nodes.cjs");
      const originalBytes=fs.readFileSync(inactive),markerBytes=fs.readFileSync(marker);
      fs.writeFileSync(inactive,"tampered inactive GUI fixture");
      await assert.rejects(candidateRequest(b),/checksum\/size mismatch/);
      await click(dialog,"核对状态");await wait("document.querySelector('.maintenance-candidate-status[data-candidate-state=unconfirmed]')");
      assert(await js("document.querySelector('.maintenance-candidate').innerText.includes('checksum/size mismatch')"));
      assert.equal(fs.readFileSync(inactive,"utf8"),"tampered inactive GUI fixture");
      fs.writeFileSync(inactive,originalBytes);
      const withheld=path.join(f.dir,"gui-withheld-intent");fs.renameSync(marker,withheld);
      try{
        await assert.rejects(candidateRequest(b),/Incomplete inactive candidate/);
        await click(dialog,"核对状态");await wait("document.querySelector('.maintenance-candidate-status[data-candidate-state=unconfirmed]')");
        assert(await js("document.querySelector('.maintenance-candidate').innerText.includes('Incomplete inactive candidate')"));
        assert(!fs.existsSync(marker)&&fs.existsSync(inactive));
      }finally{fs.renameSync(withheld,marker);}
      assert(fs.readFileSync(marker).equals(markerBytes));
      await click(dialog,"核对状态");await wait("document.querySelector('.maintenance-candidate-status[data-candidate-state=validated-inactive]')");
      assert.equal(sha(fs.readFileSync(dbFile)),dbBefore);assert.deepEqual(hashFiles(),activeBefore);
      assert.equal(cli("service","status","--ssh",b.ssh).pid,pidBefore);
      assert.equal(owner("b","server","key").fingerprint,keyBefore);assert(!fs.existsSync(path.join(f.dir,"b","candidate-executed-sentinel")));
      console.log("PASS actual Electron same-pin sealed epoch candidate absent/validated inactive, tamper and missing intent retained unconfirmed, wrong scopes rejected, active runtime/DB/key/PID unchanged, no candidate execution or upgrade");
      await close();await wait("document.querySelector('.remote-server-panel').dataset.admissionSealed==='true'");
      await js("document.querySelector('.remoteCatalogRead').click()");await wait("!!document.querySelector('.remote-primary-cards [data-remote-bot-id]')");
      assert(await js("document.querySelector('.remote-primary-cards .newThread').disabled"));
      await js("document.querySelector('.remote-primary-cards .primary-thread button').click()");
      const pane="#panes section:not([hidden])",input=pane+" textarea[aria-label=远端主会话消息]";
      await wait(`!!document.querySelector(${literal(input)})&&!document.querySelector(${literal(input)}).disabled`);
      await js(`{const x=document.querySelector(${literal(input)});x.value="DRAFT_WHILE_SEALED";x.dispatchEvent(new Event("input",{bubbles:true}));}`);
      assert(await js(`document.querySelector('${pane} .remote-primary-actions button:last-child').disabled`));
      await select(a);assert(await js("document.querySelector('.remote-server-panel').dataset.admissionSealed==='false'"));
      assert(!(await request(a,"remoteMaintenanceStatus")).admissionSealed);
      // Reconnect on the actual persisted same-node Server, not cached UI.
      await connect(b);await wait("document.querySelector('.remote-server-panel').dataset.admissionSealed==='true'");
      await open();assert.equal(local("status").epoch.id,droppedSeal);
      await assert.rejects(request(b,"remoteMaintenanceRelease",{authorized:true,id:randomUUID()}),/Exact maintenance epoch/);
      await click(dialog,"解除封锁");await decide(false);await wait("[...document.querySelectorAll('.maintenance-dialog button')].some(b=>b.innerText==='解除封锁'&&!b.disabled)");
      assert(local("status").admissionSealed);
      await click(dialog,"解除封锁");await decide(true);await wait("document.querySelector('.maintenance-dialog [role=alert]').innerText.includes('fixture lost actual release')");
      assert.equal(droppedRelease,droppedSeal);assert(!local("status").admissionSealed);
      await assert.rejects(candidateRequest(b),/Exact live sealed maintenance epoch/);
      assert(fs.existsSync(candidateDir)&&fs.existsSync(marker));
      await close();await open();await click(dialog,"核对同一解除请求");await decide(true);
      await wait("!Object.keys(localStorage).filter(k=>k.startsWith('uwa:maintenance:')).some(k=>JSON.parse(localStorage[k]).release)");
      await wait("!document.querySelector('.maintenance-dialog [role=alert]').innerText");
      await close();await wait("document.querySelector('.remote-server-panel').dataset.admissionSealed==='false'");
      assert(!local("status").admissionSealed);
      assert.equal(await js("Object.keys(localStorage).filter(k=>k.startsWith('uwa:maintenance:')).map(k=>JSON.parse(localStorage[k])).filter(x=>x.seal||x.release).length"),0);
      await js("document.querySelector('.remoteCatalogRead').click()");await wait("!!document.querySelector('.remote-primary-cards [data-remote-bot-id]')");
      await js("document.querySelector('.remote-primary-cards .primary-thread button').click()");await wait(`document.querySelector(${literal(input)})?.value==="DRAFT_WHILE_SEALED"`);
      await wait(`!document.querySelector('${pane} .remote-primary-actions button:last-child').disabled`);
      // An old dialog's successful but delayed IPC response must not clear
      // a different newer pending key after close/reopen and external release.
      await open();delayNextSeal=true;
      await click(dialog,"封锁新准入");await decide(true);
      const lateEnd=Date.now()+15000;
      while(!delayed){if(Date.now()>lateEnd)throw Error("delayed actual seal did not commit");await pause(100)}
      const getPending=()=>js("Object.keys(localStorage).filter(k=>k.startsWith('uwa:maintenance:')).map(k=>JSON.parse(localStorage[k])).find(x=>x.seal)?.seal?.key");
      const oldKey=await getPending();assert(oldKey);
      await close();local("release",delayed.id,...exact);
      await open();await click(dialog,"核对同一封锁请求");await decide(true);
      await wait("!Object.keys(localStorage).filter(k=>k.startsWith('uwa:maintenance:')).some(k=>JSON.parse(localStorage[k]).seal)");
      assert(!local("status").admissionSealed);
      dropNewSeal=true;await click(dialog,"封锁新准入");await decide(true);
      await wait("document.querySelector('.maintenance-dialog [role=alert]').innerText.includes('fixture lost new seal IPC')");
      const newKey=await getPending(),newEpoch=local("status").epoch.id;assert(newKey&&newKey!==oldKey&&newEpoch!==delayed.id);
      delayed.resolve();
      while(!lateReturned){if(Date.now()>lateEnd)throw Error("delayed IPC did not return");await pause(100)}
      await pause(500);
      assert.equal(await getPending(),newKey,"late old success must preserve newer durable intent");
      await click(dialog,"核对同一封锁请求");await decide(true);
      await wait("!Object.keys(localStorage).filter(k=>k.startsWith('uwa:maintenance:')).some(k=>JSON.parse(localStorage[k]).seal)");
      assert.equal(local("status").epoch.id,newEpoch);
      await click(dialog,"解除封锁");await decide(true);
      await wait("document.querySelector('.maintenance-status[data-sealed=false]')");await close();
      assert(!local("status").admissionSealed);
      // Actual epoch is released between candidate response and backend's
      // independent post-read status. No forged response is used. The GUI
      // sees current open status and cannot accept a stale absence/receipt.
      const race=local("seal",...exact,"--key","candidate-status-epoch-race");
      const actualChannelRequest=channel.request;
      let interposed=false;
      channel.request=async(pin,method,data)=>{
        const value=await actualChannelRequest(pin,method,data);
        if(!interposed&&method==="maintenance.candidateStatus"&&data.epochId===race.epoch.id){
          interposed=true;assert.equal(value.state,"absent");local("release",race.epoch.id,...exact);
        }
        return value;
      };
      try{
        await open();
        await wait("document.querySelector('.maintenance-status[data-sealed=false]')");
        assert(interposed&&!local("status").admissionSealed);
        assert(await js("document.querySelector('.maintenance-candidate-status[data-candidate-state=not-checked]')!==null"));
        assert(await js("document.querySelector('.maintenance-dialog [role=alert]').innerText.includes('维护代次或未完成记录已变化')"));
        await close();
      }finally{channel.request=actualChannelRequest;}
      assert(!fs.existsSync(path.join(f.dir,"b","candidate-executed-sentinel")));
      console.log("PASS actual candidate read lost live epoch before post-read status; stale summary refused, GUI reflects current open admission without deleting old bytes or upgrade");
      console.log("PASS actual node B maintenance GUI blocker counts, stale epoch and decline refusal, fail-closed durable storage, lost seal/release same-key recovery, late IPC cannot clear newer intent, reconnect, isolated A, sealed drafts and explicit release; no upgrade");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
