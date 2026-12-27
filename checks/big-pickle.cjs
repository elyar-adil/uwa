const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { setTimeout: pause } = require("node:timers/promises");

// Explicit opt-in only. Real requests are restricted to two disposable Bots,
// a fresh workspace and the selected model. No user transcripts are sent.
const model = "opencode/big-pickle";
if (!process.versions.electron) {
  if (!process.argv.includes("--run-real")) {
    console.log("Use node checks/big-pickle.cjs --run-real to send test messages via " + model);
    process.exit(0);
  }
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "uwa-pickle-")));
  const ui = path.join(root, "ui");
  fs.mkdirSync(ui);
  const env = {...process.env, UWA_LIVE_ROOT:root, UWA_STATE_DIR:path.join(root,"state")};
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.UWA_BOT_TOKEN;
  const cli = (...args) => {
    const r = spawnSync(process.execPath, [require.resolve("../cli.cjs"), ...args],
      {env, encoding:"utf8", windowsHide:true, timeout:15000});
    assert.equal(r.status,0,r.stderr);
    return JSON.parse(r.stdout);
  };
  try {
    const bots = ["Milo","Luna"].map(name => cli("bot","create","--name",name,"--engine","opencode",
      "--model",model,"--inbox-root","off"));
    env.UWA_LIVE_IDS = JSON.stringify(bots.map(b=>b.id));
    const child = spawnSync(require("electron"), [__filename,"--user-data-dir="+ui], {
      env, encoding:"utf8", windowsHide:true, timeout:170000,
    });
    assert.equal(child.status,0,child.stderr + child.stdout);
    const tasks = cli("task","list");
    assert.equal(tasks.length,3);
    assert.ok(tasks.every(t=>t.agent==="opencode" && t.state==="completed" && t.providerSession));
    assert.equal(new Set(tasks.map(t=>t.providerSession)).size,2);
    assert.equal(tasks.filter(t=>t.botId===bots[1].id).length,2);
    console.log("PASS Big Pickle, two named room members, reload during execution, independent provider sessions and follow-up");
  } finally {
    try { cli("service","stop"); } catch (error) { console.warn(error.message); }
    if (fs.existsSync(path.join(env.UWA_STATE_DIR,"daemon.lock"))) console.warn("Fixture retained",root);
    else fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:200});
  }
} else {
  const { app } = require("electron");
  const root = process.env.UWA_LIVE_ROOT;
  assert.ok(root && process.env.UWA_STATE_DIR === path.join(root,"state"));
  const ids = JSON.parse(process.env.UWA_LIVE_IDS);
  app.setPath("home", root);
  app.setPath("appData", root);
  app.setPath("userData", path.join(root,"ui"));
  const repo = path.join(root,".uwa","workspace");
  const client = require("../daemon-client.cjs");
  const open = client.open;
  let calls = 0;
  client.open = (q,output) => {
    assert.equal(q.root,repo);
    assert.equal(q.agent,"opencode");
    assert.equal(q.model,model);
    assert.ok(!q.target && !q.allowDelegation && ids.includes(q.botId) && ++calls <= 3);
    return open(q,output);
  };
  app.once("browser-window-created",(_,win)=>{
    win.setFocusable(false);
    win.setPosition(-16000,-16000);
    const c = win.webContents;
    c.setBackgroundThrottling(false);
    c.session.webRequest.onBeforeRequest({urls:["https://*/*"]},(_,done)=>done({cancel:true}));
    const js = code=>c.executeJavaScript(code,true);
    const click = selector=>js("document.querySelector("+JSON.stringify(selector)+").click()");
    async function wait(expr) {
      const until = Date.now()+65000;
      while (!await js(expr)) {
        if (Date.now()>until) throw Error(expr+" timed out. "+await js("document.body.innerText.slice(-700)"));
        await pause(120);
      }
    }
    async function send(body) {
      await js("document.querySelector('#brief').value="+JSON.stringify(body));
      await click("#dispatch");
    }
    c.once("did-finish-load",async()=>{
      try {
        await wait("document.querySelectorAll('.primary-thread').length===2");
        await click("#new");
        await click("#createGroup");
        for (const id of ids)
          await js("{const s=document.querySelector('#fields select');s.value="+JSON.stringify(id)+";s.dispatchEvent(new Event('change'))}");
        await click("#modal .primary");
        await wait("!!document.querySelector('.room-intro')");
        const harness = "document.querySelector('.harness select')";
        if (await js(harness+".querySelector('option[value=codex]')?.disabled===false")) {
          for (const engine of ["codex","opencode"])
            await js("{const s="+harness+";s.value='"+engine+"';s.dispatchEvent(new Event('change'))}");
          assert.equal(await js("document.querySelector('#modelBar summary').innerText"),model);
          console.log("Switched engines without submitting a Codex request");
        }
        await send("请@milo@Luna各自只回复自己的名字和 BLUE42，不要调用工具。");
        await require("./owner-decision.cjs")(js,wait)(true);
        await wait("uwa.request({op:'service',method:'task.list',data:{}}).then(rows=>rows.length===2)");
        await pause(400);
        const reload = new Promise(resolve=>c.once("did-finish-load",resolve));
        c.reload();
        await reload;
        await wait("document.querySelectorAll('#roomLog .msg.reply').length===2 && !document.querySelector('#stopDispatch:not([hidden])')");
        assert.equal(await js("document.querySelectorAll('#roomLog .msg.user').length"),1);
        assert.ok(await js("[...document.querySelectorAll('#roomLog .msg.reply')].every(b=>b.innerText.includes('BLUE42'))"));
        await send("请@luna只回复 GREEN37，不要调用工具。");
        await wait("document.querySelector('#roomLog .msg.reply:last-of-type')?.innerText.includes('GREEN37') && !document.querySelector('#stopDispatch:not([hidden])')");
        assert.equal(calls,3);
        app.exit(0);
      } catch (e) { console.error(e); app.exit(1); }
    });
  });
  require("../main.cjs");
}
