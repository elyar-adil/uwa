const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: wait } = require("node:timers/promises");
const { service, trackedRun, serviceDir } = require("../service.cjs");
const client = require("../daemon-client.cjs");

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa recovery-"));
  const root = fs.realpathSync(temp);
  const state = path.join(root, "state");
  const env = {
    UWA_STATE_DIR: state, UWA_EXPECTED_NODE: undefined, UWA_EXPECTED_RUNTIME: undefined,
    UWA_FIXTURE_NODE: process.execPath, UWA_FIXTURE_ROOT: root,
    // Searching the user's PATH must never be an option, even if the stub fails.
    PATH: root,
  };
  const prior = {};
  for (const [key, value] of Object.entries(env)) {
    prior[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(prior)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 80 });
  });
  assert.equal(serviceDir(), state);
  const bot = service("bot.create", { name: "Fixture", agent: "opencode", model: "fixture/chat" });
  const primary = service("primary.ensure", { root, botId: bot.id });
  const query = {
    root, agent: bot.agent, model: bot.model, botId: bot.id,
    primary: true, sessionId: primary.id, prompt: "fixture message",
  };
  return { root, state, query, primary };
}

function deadPid() {
  const result = spawnSync(process.execPath, ["-e", "process.exit(0)"], { windowsHide: true });
  assert.equal(result.status, 0);
  assert.throws(() => process.kill(result.pid, 0), { code: "ESRCH" });
  return result.pid;
}

function seed(state, pid, port, mismatch = {}) {
  const owner = { pid, token: "a".repeat(64) };
  const lock = path.join(state, "daemon.lock"), descriptor = path.join(state, "daemon.json");
  const info = { ...owner, port, version: 1, ...mismatch };
  fs.writeFileSync(lock, JSON.stringify(owner), { mode: 0o600 });
  fs.writeFileSync(descriptor, JSON.stringify(info), { mode: 0o600 });
  return { lock, descriptor, owner, info };
}

test("daemon leaves live owners and inconsistent lock metadata untouched", t => {
  const { state } = fixture(t);
  const exited = deadPid();
  for (const [pid, mismatch] of [
    [process.pid, {}],
    [exited, { token: "b".repeat(64) }],
    [exited, { pid: process.pid }],
    [exited, { version: 2 }],
  ]) {
    const { lock, descriptor, owner, info } = seed(state, pid, 1, mismatch);
    const attempt = spawnSync(process.execPath, [require.resolve("../daemon.cjs")], {
      encoding: "utf8", windowsHide: true, timeout: 7000,
    });
    assert.equal(attempt.status, 1);
    assert.match(attempt.stderr, /EEXIST/);
    assert.equal(fs.readFileSync(lock, "utf8"), JSON.stringify(owner));
    assert.equal(fs.readFileSync(descriptor, "utf8"), JSON.stringify(info));
  }
});

function fakeOpenCode(root) {
  fs.writeFileSync(path.join(root, "fixture.cjs"), String.raw`
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const path = require("node:path");
    const { spawnSync } = require("node:child_process");
    delete process.env.ELECTRON_RUN_AS_NODE;
    assert.equal(process.cwd(), process.env.UWA_FIXTURE_ROOT);
    assert.deepEqual(process.argv.slice(2), ["run","--format","json","--model","fixture/chat"]);
    assert.match(fs.readFileSync(0, "utf8"), /^fixture message(?:\s|$)/);
    const win = process.platform === "win32";
    const shells = win ? [
      [process.env.ComSpec, "/d", "/c"],
      [path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe"),
       "-NoProfile", "-NonInteractive", "-Command"],
    ] : [["/bin/sh", "-c"]];
    const bash = win && path.join(process.env.ProgramFiles || "C:/Program Files","Git","bin","bash.exe");
    if (bash && fs.existsSync(bash)) shells.push([bash, "--noprofile", "--norc", "-c"]);
    const firstPath = process.env.PATH.split(path.delimiter)[0];
    assert.equal(firstPath, path.join(process.env.UWA_STATE_DIR, "bin"));
    const observations = [];
    for (const [shell, ...args] of shells) {
      const run = (verb, env = process.env) =>
        spawnSync(shell, [...args, "uwa bot " + verb], {env, windowsHide:true, encoding:"utf8", timeout:8000});
      const who = run("whoami"), catalog = run("discover");
      assert.equal(who.status, 0, shell + " whoami " + who.stderr);
      assert.equal(catalog.status, 0, shell + " discover " + catalog.stderr);
      observations.push({who:JSON.parse(who.stdout), discovered:JSON.parse(catalog.stdout).map(b=>b.id)});
      const denied = run("list");
      assert.equal(denied.status, 1);
      assert.match(JSON.parse(denied.stdout).error, /owner operation/);
      const env = {...process.env};
      delete env.UWA_BOT_TOKEN;
      assert.equal(run("list",env).status, 1);
    }
    fs.writeFileSync("observed.json", JSON.stringify(observations));
    fs.appendFileSync("executions", "1");
    console.log(JSON.stringify({type:"text",sessionID:"local-fixture",part:{text:"fixture response"}}));
  `);
  if (process.platform === "win32") {
    fs.writeFileSync(path.join(root, "opencode.cmd"),
      '@echo off\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"%UWA_FIXTURE_NODE%" "%~dp0fixture.cjs" %*\r\n');
  } else {
    fs.writeFileSync(path.join(root, "opencode"),
      '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "$UWA_FIXTURE_NODE" "$UWA_FIXTURE_ROOT/fixture.cjs" "$@"\n', { mode: 0o700 });
  }
}

test("concurrent desktop starts recover one verified dead lock and deliver a single local turn", { timeout: 25000 }, async t => {
  const { root, state, query } = fixture(t);
  const peer = service("bot.create", {name:"Fixture peer", agent:"codex"});
  fakeOpenCode(root);
  // Reserve the old endpoint ourselves. A service unrelated to this test
  // must never receive the initial status probes.
  const old = net.createServer(socket => { socket.on("error", () => {}); socket.end(); });
  old.listen(0, "127.0.0.1");
  await once(old, "listening");
  const { lock, descriptor, owner } = seed(state, deadPid(), old.address().port);
  try {
    const statuses = await Promise.all([client.ensure(), client.ensure(), client.ensure()]);
    const { pid } = statuses[0];
    assert.ok(statuses.every(item => item.pid === pid && !item.active));
    assert.equal(JSON.parse(fs.readFileSync(lock, "utf8")).pid, pid);
    assert.equal(JSON.parse(fs.readFileSync(descriptor, "utf8")).pid, pid);
    assert.equal(service("task.list").length, 0);
    const events = [];
    await new Promise(resolve => {
      client.open(query, event => {
        events.push(event);
        if (event.done) resolve();
      });
    });
    assert.equal(events.at(-1).state, "completed", events.at(-1).error);
    assert.equal(events.map(e => e.text || "").join(""), "fixture response");
    const rows = service("task.list");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].providerSession, "local-fixture");
    const observations = JSON.parse(fs.readFileSync(path.join(root, "observed.json")));
    assert.ok(observations.length >= (process.platform === "win32" ? 2 : 1));
    for (const { who, discovered } of observations) {
      assert.equal(who.botId, query.botId);
      assert.equal(who.taskId, rows[0].id);
      assert.deepEqual(new Set(discovered), new Set([query.botId, peer.id]));
    }
    assert.equal(fs.readFileSync(path.join(root, "executions"), "utf8"), "1");
  } finally {
    old.close();
    assert.equal(serviceDir(), state);
    if (fs.existsSync(descriptor) && JSON.parse(fs.readFileSync(descriptor, "utf8")).token !== owner.token) {
      await client.request("stop");
      for (let i = 0; i < 100 && fs.existsSync(lock); i++) await wait(25);
      assert.ok(!fs.existsSync(lock) && !fs.existsSync(descriptor));
    }
  }
});

test("retiring a missing local request excludes delayed admission but cannot alter an admitted turn", t => {
  const {query,primary} = fixture(t);
  const key = "chat-queue:"+primary.id+":"+primary.id+":";
  const missing = {...query, requestKey:key+"absent"};
  assert.equal(service("task.request",missing).task,null);
  assert.throws(()=>service("task.retireMissing",{...missing,botId:"another"}));
  assert.equal(service("task.retireMissing",missing).retired, missing.requestKey);
  assert.throws(()=>trackedRun(missing,()=>{},()=>assert.fail("late admission")),/已经关闭/);
  const next = {...query, requestKey:key+"next"};
  trackedRun(next,()=>{},(_,emit)=>{emit({done:true});return {kill(){}};});
  assert.throws(()=>service("task.retireMissing",next));
  assert.equal(service("task.request",next).task.state,"completed");
});

test("a lost desktop executor releases the primary automatically without replaying its request", t => {
  const { query } = fixture(t);
  const original = {...query,requestKey:"chat-queue:interrupted"};
  const child = spawnSync(process.execPath, ["-e", `
    const { trackedRun } = require("./service.cjs");
    const run = trackedRun(${JSON.stringify(original)}, () => {}, (_,emit) => {
      emit({session:"broken-session"});
      return {kill(){}};
    });
    require("fs").writeSync(1,run.id);
    process.exit(0);
  `], { cwd:path.join(__dirname,".."), encoding:"utf8", windowsHide:true });
  assert.equal(child.status,0,child.stderr);
  const id = child.stdout;
  const page = service("task.events",{id});
  assert.equal(page.task.state,"failed");
  assert.equal(page.events.at(-1).event.done,true);
  assert.equal(service("task.events",{id}).events.length,page.events.length);
  assert.equal(trackedRun(original,()=>{},()=>assert.fail("unexpected replay")).reused,true);
  let received;
  trackedRun({...query,prompt:"new message",requestKey:"chat-queue:next"},()=>{},(data,emit)=>{
    received=data;
    emit({done:true,exitCode:0});
    return {kill(){}};
  });
  assert.equal(received.session,undefined);
  assert.doesNotMatch(received.prompt,/fixture message/);
  assert.equal(service("task.list").length,2);
});

test("only a matching local owner acknowledgement closes an interrupted primary without replay", t => {
  const { state, query, primary } = fixture(t);
  let finish;
  const handle = trackedRun(query, () => {}, (_, emit) => { finish = emit; });
  const read = () => service("task.get", { id: handle.id });
  const ack = (row, context) => service("task.acknowledgeInterrupted", row, context);
  try {
    assert.throws(() => ack(read()));
    const db = new DatabaseSync(path.join(state, "state.sqlite"));
    try {
      db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(handle.id);
    } finally { db.close(); }
    const interrupted = read();
    assert.equal(interrupted.state, "unknown");
    assert.throws(() => trackedRun(query, () => {}, () => assert.fail("unexpected run")), /busy/);
    for (const patch of [{ updated: 1 }, { botId: "other" }, { sessionId: "other" }])
      assert.throws(() => ack({ ...interrupted, ...patch }));
    assert.throws(() => ack(interrupted, { expectedNode: primary.nodeId }));
    assert.equal(read().state, "unknown");
    assert.equal(ack(interrupted).state, "failed");
    assert.throws(() => ack(interrupted));
    assert.equal(service("task.list").length, 1);
  } finally {
    finish({ done: true, exitCode: 0 });
  }
  assert.equal(read().state, "failed");
  let accepted;
  trackedRun({ ...query, prompt: "next turn" }, () => {}, (request, emit) => {
    accepted = request.prompt;
    emit({ done: true, exitCode: 0 });
  });
  assert.match(accepted, /^next turn/);
  assert.doesNotMatch(accepted, /fixture message/);
});
