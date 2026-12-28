// Actual Electron default SSH Connect, real two disposable OpenSSH hosts.
// Worker/probe/start latency is injected by a fixture transport wrapper only.
const {app}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const f=JSON.parse(fs.readFileSync(process.env.UWA_AUTO_CONNECT_FIXTURE,"utf8"));
const home=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-auto-connect-gui-"));
app.setPath("userData",home);app.setPath("home",home);
process.env.UWA_STATE_DIR=path.join(home,"service");
const {service}=require("../service.cjs"),channel=require("../remote-channel.cjs");
const events=()=>fs.existsSync(path.join(f.dir,"auto-events.jsonl"))?fs.readFileSync(path.join(f.dir,"auto-events.jsonl"),"utf8").split("\n").filter(Boolean).map(JSON.parse):[];
const count=(mode,type)=>events().filter(e=>e.mode===mode&&e.type===type).length;
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function descriptor(which){return JSON.parse(fs.readFileSync(path.join(f.dir,which,".uwa/service/daemon.json")));}
const remoteKey=which=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(__dirname,"../cli.cjs"),"server","key"],{
  encoding:"utf8",env:{...process.env,HOME:path.join(f.dir,which),UWA_STATE_DIR:path.join(f.dir,which,".uwa/service")}
}));
let completed=false;
function finish(code,error){if(completed)return;completed=true;clearTimeout(deadline);if(error)console.error(error);channel.closeAll();fs.rmSync(home,{recursive:true,force:true});app.exit(code);}
const deadline=setTimeout(()=>finish(1,Error("Auto SSH Connect GUI timeout")),190000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code),literal=JSON.stringify;
  const wait=async(code,ms=30000)=>{const until=Date.now()+ms;while(!await js(code)){if(Date.now()>until)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,2400)"));await pause(100);}};
  const stage=name=>wait(`document.querySelector('.ssh-connect-progress')?.dataset.stage===${literal(name)}`);
  const state=name=>wait(`document.querySelector('.remote-server-panel')?.dataset.serverState===${literal(name)}`);
  const saved=()=>js("JSON.parse(localStorage.projects||'[]')");
  async function start(host){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
    assert(!await js("document.querySelector('#modal').elements.compatibility.checked"));
    await js(`{const f=document.querySelector('#modal');f.elements.target.value=${literal(host)};f.elements.root.value=${literal(f.root)};f.requestSubmit()}`);
  }
  async function verify(key){
    await wait("document.querySelector('#modal input[name=fingerprint]')!==null&&document.querySelector('dialog').open");
    assert.equal(await js("document.querySelector('#modal input[name=fingerprint]').value"),"");
    await js(`{const f=document.querySelector('#modal');f.elements.fingerprint.value=${literal(key.fingerprint)};f.requestSubmit()}`);
    await wait("!document.querySelector('dialog').open");await state("ready");
  }
  c.once("did-finish-load",async()=>{
    try{
      const correctConfig=process.env.UWA_SSH_CONFIG;
      process.env.UWA_SSH_CONFIG=path.join(f.dir,"bad-client");
      process.env.UWA_AUTO_CONNECT_CASE="wrong-host-key";
      await start("uwa-ci");
      await stage("连接 SSH");
      await wait("document.querySelector('#modal p').innerText.toLowerCase().includes('host key')");
      assert.equal(count("wrong-host-key","probe"),0);assert.equal(count("wrong-host-key","start"),0);
      assert(await js("!document.querySelector('#modal .primary').disabled"));
      await js("document.querySelector('#cancel').click()");
      await wait("!document.querySelector('dialog').open");
      process.env.UWA_SSH_CONFIG=correctConfig;
      process.env.UWA_AUTO_CONNECT_CASE="cancel-before-install";
      await start("uwa-ci-2");await stage("连接 SSH");
      assert(await js("document.querySelector('.ssh-connect-progress').innerText.includes('uwa-ci-2')"));
      await js("document.querySelector('.ssh-connect-progress button').click()");
      await wait("!document.querySelector('dialog').open");
      await pause(1700);
      assert.equal(count("cancel-before-install","probe"),0);
      assert.equal(count("cancel-before-install","start"),0);
      assert(!fs.existsSync(path.join(f.dir,"home2/.uwa")));
      assert.equal((await saved()).length,0);
      // Default Connect, with no separate Install button or confirmation,
      // now prepares the genuinely uninstalled Linux fixture owner.
      process.env.UWA_AUTO_CONNECT_CASE="fresh-auto-install";
      await start("uwa-ci-2");await stage("连接 SSH");
      await wait("document.querySelector('.ssh-connect-progress small').innerText.match(/[1-9]s/)!==null");
      await stage("准备 Uwa Server"); // the local unregistered status probe may complete in one frame
      // The modal primary is disabled while the actual async work is pending.
      assert(await js("document.querySelector('#modal .primary').disabled"));
      // Programmatic submit cannot schedule a second hidden install.
      await js("document.querySelector('#modal').requestSubmit()");
      await stage("核对远端节点");
      await wait("document.querySelector('#modal input[name=fingerprint]')!==null&&document.querySelector('dialog').open");
      const fresh=descriptor("home2"),key=remoteKey("home2");
      assert.equal(count("fresh-auto-install","start"),1);
      assert.equal(events().filter(e=>e.mode==="fresh-auto-install"&&e.type==="start"&&e.bundle).length,1);
      assert.equal((await saved())[0].binding.nodeId,key.nodeId);
      assert((await saved())[0].serverSetupPending);
      assert(await js("document.querySelector('.remoteCatalogRead').disabled"));
      // First fingerprint prompt may be dismissed but primary RPC remains
      // closed; an explicit later verify still uses the exact intended key.
      await js("document.querySelector('#cancel').click()");
      await wait("!document.querySelector('dialog').open");
      assert(await js("document.querySelector('.remoteCatalogRead').disabled"));
      // Saved but never independently verified project: passive restart may
      // read its workspace/status, but it cannot install/start or auto-trust.
      process.env.UWA_AUTO_CONNECT_CASE="startup-unverified";
      channel.closeAll();
      const pendingReload=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await pendingReload;
      await wait("document.querySelector('#sshConnectionProgress')?.dataset.stage==='恢复 SSH'");
      await wait("!document.querySelector('#sshConnectionProgress')");await state("setup");
      assert(!await js("document.querySelector('dialog').open"));
      assert(await js("document.querySelector('.remoteCatalogRead').disabled"));
      assert((await saved())[0].serverSetupPending);
      assert.equal(service("server.lookup",{target:"uwa-ci-2",nodeId:key.nodeId}),null);
      assert.equal(count("startup-unverified","start"),0);
      assert.equal(descriptor("home2").pid,fresh.pid);
      await js("[...document.querySelectorAll('.remote-server-actions button')].find(b=>b.innerText.includes('验证指纹')).click()");
      await verify(key);
      assert(service("server.lookup",{target:"uwa-ci-2",nodeId:key.nodeId}));
      assert(!(await saved())[0].serverSetupPending);
      process.env.UWA_AUTO_CONNECT_CASE="paired-reconnect";
      channel.closeAll();await start("uwa-ci-2");await wait("!document.querySelector('dialog').open");await state("ready");
      assert.equal(count("paired-reconnect","start"),0);
      assert.equal(descriptor("home2").pid,fresh.pid);
      // Matching preinstalled first endpoint, cancel while its automatic
      // start/reuse is submitted. UI stops waiting, does not claim kill or
      // send duplicate. Real daemon remains the original PID.
      process.env.UWA_AUTO_CONNECT_CASE="cancel-after-submit";
      await start("uwa-ci");await stage("准备 Uwa Server");
      await wait("document.querySelector('.ssh-connect-progress').innerText.includes('正在自动安装')");
      await pause(500);
      await js("document.querySelector('.ssh-connect-progress button').click()");
      await wait("!document.querySelector('dialog').open");
      await wait("document.querySelector('#toast').innerText.includes('可能仍在继续')");
      await pause(3200);
      assert.equal(count("cancel-after-submit","start"),1);
      assert.equal(events().filter(e=>e.mode==="cancel-after-submit"&&e.bundle).length,0);
      assert.equal(descriptor("home").pid,f.pid1);
      assert.equal((await saved()).length,1);
      // Reconnect actual pre-existing host, verify independently; no bundle
      // already compatible, no silent trust, no duplicate daemon.
      process.env.UWA_AUTO_CONNECT_CASE="matching-reconnect";
      await start("uwa-ci");await stage("准备 Uwa Server");
      await wait("document.querySelector('#modal input[name=fingerprint]')!==null&&document.querySelector('dialog').open");
      const oldKey=remoteKey("home");
      assert.equal(oldKey.nodeId,f.node1);
      await verify(oldKey);
      assert.equal(descriptor("home").pid,f.pid1);
      assert.equal(events().filter(e=>e.mode==="matching-reconnect"&&e.bundle).length,0);
      assert.equal((await saved()).length,2);
      assert.deepEqual(new Set((await saved()).map(p=>p.binding.nodeId)),new Set([f.node1,key.nodeId]));
      // Set up a genuinely selectable saved local project, then leave the
      // pinned remote project first (the next app startup restores it).
      await js("document.querySelector('#defaultWorkspace').click()");
      await wait("document.querySelector('#connection').innerText==='本地工作区'");
      const localRoot=(await saved()).find(p=>p.defaultWorkspace&&!p.target).root;
      process.env.UWA_AUTO_CONNECT_CASE="startup-prepare-existing";
      await start("uwa-ci");await wait("!document.querySelector('dialog').open");await state("ready");
      const initial=await saved();assert.equal(initial[0].binding.nodeId,oldKey.nodeId);
      const initialLocal=initial.find(p=>p.defaultWorkspace&&!p.target&&p.root===localRoot);
      assert(initialLocal);
      // Welcome names the default workspace rather than exposing its path.
      const localRecent="[...document.querySelectorAll('#recent button')].filter(b=>b.innerText.trim()==='默认工作区')";
      const priorPin=service("server.lookup",{target:"uwa-ci",nodeId:oldKey.nodeId});
      const reload=async()=>{channel.closeAll();const loaded=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await loaded;};
      const globalStage=name=>wait(`document.querySelector('#sshConnectionProgress')?.dataset.stage===${literal(name)}`);
      const actualInfoComplete=mode=>waitValue(()=>events().some(e=>e.mode===mode&&e.type==="info-complete"&&e.status===0));
      async function waitValue(fn,limit=20000){const until=Date.now()+limit;while(!fn()){if(Date.now()>until)throw Error("Missing actual late SSH response");await pause(100);}}
      async function restoringReady(){
        await globalStage("恢复 SSH");
        assert(await js("document.body.classList.contains('starting')&&!document.querySelector('#start').hidden"));
        const matchingLocal=(await saved()).filter(p=>p.defaultWorkspace&&!p.target&&p.root===localRoot);
        assert.deepEqual(matchingLocal,[initialLocal],"The exact saved local workspace must survive passive restore");
        assert.equal(await js(`${localRecent}.length`),1,"The saved default workspace must have exactly one recent button");
        assert(await js(`${localRecent}.every(b=>!b.disabled&&b.getClientRects().length)`),"The actual default-workspace button must be visible and enabled");
        assert(await js("!document.querySelector('#openLocal').disabled"));
        await wait("document.querySelector('#sshConnectionProgress small').innerText.match(/[1-9]s/)!==null");
        assert(await js("document.querySelector('#sshConnectionProgress button').innerText==='取消等待'"));
      }
      // Passive restore is read only and can be canceled while actual SSH
      // info is delayed. Late reply cannot commit a project selection.
      process.env.UWA_AUTO_CONNECT_CASE="startup-cancel";
      await reload();await restoringReady();
      await js("document.querySelector('#sshConnectionProgress button').click()");
      await globalStage("已取消");
      await actualInfoComplete("startup-cancel");await pause(200);
      assert(await js("document.body.classList.contains('starting')&&!document.querySelector('#start').hidden"));
      assert.equal(await js("document.querySelector('.window-chrome .wordmark strong').innerText"),"Uwa");
      assert.deepEqual(await saved(),initial);
      assert.equal(count("startup-cancel","info"),1);
      assert.equal(count("startup-cancel","start"),0);assert.equal(count("startup-cancel","probe"),0);
      assert.deepEqual(service("server.lookup",{target:"uwa-ci",nodeId:oldKey.nodeId}),priorPin);
      assert.equal(descriptor("home").pid,f.pid1);assert.equal(descriptor("home2").pid,fresh.pid);
      // A newer user selection from the visible recent list supersedes
      // pending passive restore. The original real SSH still completes, but
      // cannot hide the newly opened local workspace, show a late error etc.
      process.env.UWA_AUTO_CONNECT_CASE="startup-superseded";
      await reload();await restoringReady();
      await js(`${localRecent}[0].click()`);
      await wait("document.querySelector('#connection').innerText==='本地工作区'");
      assert(await js("!document.body.classList.contains('starting')&&document.querySelector('#start').hidden"));
      assert(!await js("document.querySelector('#sshConnectionProgress')"));
      await actualInfoComplete("startup-superseded");await pause(200);
      assert(await js("document.querySelector('#connection').innerText==='本地工作区'&&!document.body.classList.contains('starting')&&document.querySelector('#start').hidden"));
      assert(!await js("document.querySelector('#sshConnectionProgress')"));
      assert(!await js("document.querySelector('#toast').innerText.includes('已取消等待连接')&&!document.querySelector('#toast').hidden"));
      const after=await saved();assert.equal(after[0].root,localRoot);
      assert.deepEqual(after.filter(p=>p.target),initial.filter(p=>p.target));
      assert.equal(count("startup-superseded","info"),1);
      assert.equal(count("startup-superseded","start"),0);assert.equal(count("startup-superseded","probe"),0);
      assert.deepEqual(service("server.lookup",{target:"uwa-ci",nodeId:oldKey.nodeId}),priorPin);
      assert.equal(descriptor("home").pid,f.pid1);
      // A subsequent explicit Connect still follows normal authorization and
      // exact current-pin health, and reuses the matching daemon.
      process.env.UWA_AUTO_CONNECT_CASE="startup-explicit-reopen";
      await start("uwa-ci");await wait("!document.querySelector('dialog').open");await state("ready");
      assert.equal(count("startup-explicit-reopen","start"),0);
      assert.equal(descriptor("home").pid,f.pid1);
      assert.deepEqual(service("server.lookup",{target:"uwa-ci",nodeId:oldKey.nodeId}),priorPin);
      // An externally changed Git branch must not trigger a modal or rebind
      // the project during passive startup; explicit Connect can do so.
      const beforeStale=await saved();
      const originalBranch=execFileSync("git",["-C",f.root,"branch","--show-current"],{encoding:"utf8"}).trim();
      try{
        execFileSync("git",["-C",f.root,"switch","-qc","startup-fixture-other"]);
        process.env.UWA_AUTO_CONNECT_CASE="startup-stale-baseline";
        await reload();await globalStage("恢复 SSH");
        await globalStage("失败");await actualInfoComplete("startup-stale-baseline");
        assert(await js("document.querySelector('#sshConnectionProgress').innerText.includes('Git 基线已变化')"));
        assert(!await js("document.querySelector('dialog').open"));
        assert(await js("document.body.classList.contains('starting')&&!document.querySelector('#start').hidden"));
        assert.deepEqual(await saved(),beforeStale);
        assert.equal(count("startup-stale-baseline","start"),0);
        assert.equal(count("startup-stale-baseline","probe"),0);
      }finally{execFileSync("git",["-C",f.root,"switch","-q",originalBranch]);}
      assert.deepEqual(service("server.lookup",{target:"uwa-ci",nodeId:oldKey.nodeId}),priorPin);
      assert.equal(descriptor("home").pid,f.pid1);
      // An explicit click on the very same saved host is a legitimate
      // replacement for passive startup (not a blocked duplicate submit).
      process.env.UWA_AUTO_CONNECT_CASE="startup-same-host-passive";
      await reload();await restoringReady();
      process.env.UWA_AUTO_CONNECT_CASE="startup-same-host-explicit";
      await js(`[...document.querySelectorAll('#recent button')].find(b=>b.innerText.includes(${literal("uwa-ci · 节点 "+oldKey.nodeId.slice(0,8))})).click()`);
      await globalStage("连接 SSH");
      await actualInfoComplete("startup-same-host-passive");
      await wait("!document.querySelector('#sshConnectionProgress')");await state("ready");
      assert(await js("!document.body.classList.contains('starting')&&document.querySelector('#start').hidden"));
      assert.equal(count("startup-same-host-passive","start"),0);assert.equal(count("startup-same-host-passive","probe"),0);
      assert.equal(count("startup-same-host-explicit","start"),0);
      assert.equal(descriptor("home").pid,f.pid1);assert.equal(descriptor("home2").pid,fresh.pid);
      assert.deepEqual(service("server.lookup",{target:"uwa-ci",nodeId:oldKey.nodeId}),priorPin);
      console.log("PASS actual Electron passive saved SSH startup visible recent/local controls, elapsed cancel, real late SSH reply ignored, user-selected local workspace stays visible, changed Git baseline explicit rebind only, same-host explicit supersession, no passive bundle/install, unchanged pins/PIDs, explicit reopen reuses verified Server");
      console.log("PASS actual Electron default Connect staged elapsed progress, cancel before/after submission, fresh automatic install, duplicate submit blocked, pending fingerprint fail-closed, pinned reuse, matching runtime reuse and distinct SSH nodes");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
