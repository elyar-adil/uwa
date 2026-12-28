// Actual Electron renderer and backend against the disposable two-node SSH
// fixture. Uses the product's SSH modal, project list and file-create action.
const {app}=require("electron");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const fixture=JSON.parse(fs.readFileSync(process.env.UWA_DESKTOP_FIXTURE,"utf8"));
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-desktop-pinned-"));
app.setPath("userData",root);
process.env.UWA_STATE_DIR=path.join(root,"service");
const timer=setTimeout(()=>{console.error("Pinned workspace GUI timeout");app.exit(1)},50000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code);
  async function wait(code){
    const until=Date.now()+10000;
    while(!(await js(code))){
      if(Date.now()>until)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1600)"));
      await new Promise(r=>setTimeout(r,100));
    }
  }
  const literal=JSON.stringify;
  async function connect(target){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
    await js(`{const f=document.querySelector('#modal');f.elements.target.value=${literal(target)};f.elements.root.value=${literal(fixture.repo)};f.elements.compatibility.checked=true;f.requestSubmit()}`);
    await wait("!document.querySelector('dialog').open");
  }
  const saved=()=>js("JSON.parse(localStorage.projects||'[]')");
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await wait("document.body.classList.contains('starting')");
      await connect("uwa-ci");
      let first=(await saved())[0];
      assert.equal(first.binding.nodeId,fixture.node1);
      assert.match(await js("document.querySelector('#connection').title"),new RegExp(fixture.node1));
      await connect("uwa-ci-alias");
      assert.equal((await saved()).length,1);
      assert.equal((await saved())[0].target,"uwa-ci-alias");
      await connect("uwa-ci-2");
      const projects=await saved();
      assert.equal(projects.length,2);
      assert.deepEqual(new Set(projects.map(p=>p.binding.nodeId)),new Set([fixture.node1,fixture.node2]));
      assert.equal(projects[0].root,projects[1].root);
      assert.equal(await js("document.querySelectorAll('#projects .workspace-open').length"),2);
      assert.match(await js("document.querySelector('#connection').title"),new RegExp(fixture.node2));
      // Remote HEAD changes while the project is open: a real UI create must
      // refuse without silently adopting the new SHA.
      const git=(...a)=>execFileSync("git",a,{cwd:fixture.repo,encoding:"utf8"}).trim();
      const oldBase=projects[0].binding.base;
      git("commit","--allow-empty","-qm","GUI fixture external change");
      await js("document.querySelector('#files').click()");
      await wait("document.querySelector('#tools button[title=新建文件]')!==null");
      await js("document.querySelector('#tools button[title=新建文件]').click()");
      await wait("document.querySelector('dialog').open");
      await js("document.querySelector('#modal input').value='gui-stale';document.querySelector('#modal').requestSubmit()");
      await wait("document.querySelector('#modal p').textContent.includes('Git base or branch changed')");
      assert(!fs.existsSync(path.join(fixture.repo,"gui-stale")));
      assert.equal((await saved())[0].binding.base,oldBase);
      await js("document.querySelector('#cancel').click()");
      // Explicit reconnect asks before accepting the new revision.
      await js("document.querySelector('#projects .workspace-open.selected').click()");await decide(false);
      await new Promise(r=>setTimeout(r,1000));
      assert.equal((await saved())[0].binding.base,oldBase);
      await js("document.querySelector('#projects .workspace-open.selected').click()");await decide(true);
      await wait(`JSON.parse(localStorage.projects)[0].binding.base===${literal(git("rev-parse","HEAD"))}`);
      await js("document.querySelector('#tools button[title=新建文件]').click()");
      await wait("document.querySelector('dialog').open");
      await js("document.querySelector('#modal input').value='gui-pinned';document.querySelector('#modal').requestSubmit()");
      await wait("!document.querySelector('dialog').open");
      assert(fs.existsSync(path.join(fixture.repo,"gui-pinned")));
      fs.unlinkSync(path.join(fixture.repo,"gui-pinned"));
      console.log("PASS: Electron GUI same-node alias dedup, separate same-path nodes, stale create rejection and explicit Git revision confirmation");
      clearTimeout(timer);app.exit(0);
    }catch(e){console.error(e);clearTimeout(timer);app.exit(1);}
  });
});
require("../main.cjs");
