const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { execFile, spawnSync } = require("node:child_process");
const { promisify } = require("node:util");
const { once } = require("node:events");
const { DatabaseSync } = require("node:sqlite");
const { setTimeout: wait } = require("node:timers/promises");
const { service, trackedRun, serviceDir, nextDaemonWork } = require("../service.cjs");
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
      env:{...process.env,UWA_DAEMON_LAUNCH_GENERATION:require("../service.cjs").daemonLaunchGeneration()},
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

test("independent clients converge on one daemon when publishing the new endpoint is temporarily blocked", { timeout: 25000 }, async t => {
  const { root, state } = fixture(t);
  const old = net.createServer(socket => { socket.on("error", () => {}); socket.end(); });
  old.listen(0, "127.0.0.1");
  await once(old, "listening");
  const { lock, descriptor, owner } = seed(state, deadPid(), old.address().port);
  // Inject at the OS operation in the fixture processes only. Windows readers
  // can briefly prevent a rename even after its caller acquired the lock.
  const preload = path.join(root, "busy-descriptor.cjs");
  fs.writeFileSync(preload, `
    const fs = require("node:fs"), assert = require("node:assert/strict");
    const rename = fs.renameSync;
    const busy = ["EPERM", "EBUSY", "EACCES"];
    fs.renameSync = function(from, to) {
      if (to === ${JSON.stringify(descriptor)} && busy.length) {
        assert.equal(JSON.parse(fs.readFileSync(to)).pid, ${owner.pid});
        assert.equal(JSON.parse(fs.readFileSync(${JSON.stringify(lock)})).pid, process.pid);
        assert.equal(JSON.parse(fs.readFileSync(from)).pid, process.pid);
        const code = busy.shift();
        fs.appendFileSync(${JSON.stringify(path.join(root,"attempts"))}, process.pid + " " + code + "\\n");
        throw Object.assign(Error("descriptor busy"), { code });
      }
      return rename(from, to);
    };
  `);
  const source = `
    const cp = require("node:child_process"), spawn = cp.spawn;
    cp.spawn = (binary, args, options) => spawn(binary,
      args[0] === require.resolve("./daemon.cjs") ? ["--require", ${JSON.stringify(preload)}, ...args] : args, options);
    require("./daemon-client.cjs").ensure().then(status => console.log(status.pid));
  `;
  try {
    const starts = await Promise.allSettled(Array.from({ length: 3 }, () =>
      promisify(execFile)(process.execPath, ["-e", source], {
        cwd: path.join(__dirname, ".."), windowsHide: true, timeout: 18000,
      })));
    const pids = starts.map(item => {
      if (item.status === "rejected") throw item.reason;
      return Number(item.value.stdout.trim());
    });
    const { pid } = await client.request("status");
    assert.deepEqual(pids, [pid, pid, pid]);
    assert.equal(JSON.parse(fs.readFileSync(lock)).pid, pid);
    assert.deepEqual(fs.readFileSync(path.join(root, "attempts"), "utf8").trim().split("\n"),
      ["EPERM", "EBUSY", "EACCES"].map(code => pid + " " + code));
    assert.deepEqual(fs.readdirSync(state).filter(name => name.startsWith("daemon.json.")), []);
    assert.deepEqual(service("task.list"), []);
  } finally {
    old.close();
    if (fs.existsSync(descriptor) && JSON.parse(fs.readFileSync(descriptor)).token !== owner.token) {
      await client.request("stop");
      for (let i = 0; i < 100 && fs.existsSync(lock); i++) await wait(25);
      assert.ok(!fs.existsSync(lock) && !fs.existsSync(descriptor));
    }
  }
});

test("permanently blocked daemon publication releases its own lock without deleting the old descriptor", t => {
  const { state } = fixture(t);
  const { lock, descriptor, info } = seed(state, deadPid(), 1);
  const attempt = spawnSync(process.execPath, ["-e", `
    const fs = require("node:fs"), rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to === ${JSON.stringify(descriptor)}) throw Object.assign(Error("fixture busy"), {code:"EBUSY"});
      return rename(from, to);
    };
    require("./daemon.cjs");
  `], { cwd: path.join(__dirname, ".."), windowsHide: true, encoding: "utf8", timeout: 7000,
    env:{...process.env,UWA_DAEMON_LAUNCH_GENERATION:require("../service.cjs").daemonLaunchGeneration()} });
  assert.equal(attempt.status, 1, attempt.stderr);
  assert.match(attempt.stderr, /fixture busy/);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(fs.readFileSync(descriptor, "utf8"), JSON.stringify(info));
  assert.deepEqual(fs.readdirSync(state).filter(name => name.startsWith("daemon.json.")), []);
});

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
    let launches = 0;
    const open = fs.openSync;
    t.mock.method(fs, "openSync", (file, flags, ...args) => {
      if (file === path.join(state, "daemon.log") && flags === "a") launches++;
      return open(file, flags, ...args);
    });
    const statuses = await Promise.all([client.ensure(), client.ensure(), client.ensure()]);
    assert.equal(launches, 1);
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
  assert.throws(()=>service("task.retireMissing",{...missing,sessionId:primary.id+":"+primary.id}));
  assert.equal(service("task.retireMissing",missing).retired, missing.requestKey);
  assert.throws(()=>trackedRun(missing,()=>{},()=>assert.fail("late admission")),/已经关闭/);
  const next = {...query, requestKey:key+"next"};
  trackedRun(next,()=>{},(_,emit)=>{emit({done:true});return {kill(){}};});
  assert.throws(()=>service("task.retireMissing",next));
  assert.equal(service("task.request",next).task.state,"completed");
});

test("room and independent receipts reconcile per member, fencing only a confirmed missing request", t => {
  const { query, primary } = fixture(t);
  const peer = service("bot.create",{name:"Peer",agent:"opencode"});
  const intent = (sessionId, botId) => ({...query, primary:false, botId, sessionId, requestKey:"chat-queue:"+sessionId+":turn"});
  const a = intent("room:alpha",query.botId), b = intent("room:beta",peer.id);
  const complete = request => trackedRun(request,()=>{},(_,emit)=>{emit({done:true,exitCode:0});});
  const row = complete(a);
  const lookup = request => service("task.request",request);
  const retire = request => service("task.retireMissing",request);
  assert.equal(lookup(a).task.id,row.id);
  assert.equal(lookup(b).task,null);
  assert.throws(()=>retire(a));
  assert.throws(()=>retire({...b,sessionId:a.sessionId}));
  assert.throws(()=>retire({...b,requestKey:b.requestKey+":other"}));
  assert.throws(()=>retire({...b,botId:"not-present"}));
  assert.throws(()=>service("task.retireMissing",b,{expectedNode:primary.nodeId}));
  assert.throws(()=>lookup({...a,botId:b.botId}),/scope mismatch/);
  assert.throws(()=>lookup({...a,sessionId:b.sessionId}),/scope mismatch/);
  assert.equal(retire(b).retired,b.requestKey);
  assert.equal(lookup(b).retired,b.requestKey);
  assert.throws(()=>complete(b),/已经关闭/);
  assert.equal(lookup(a).task.state,"completed");
  const independent = intent("solo:alpha",query.botId);
  assert.equal(retire(independent).retired,independent.requestKey);
  assert.throws(()=>complete(independent),/已经关闭/);
  const next = {...independent,requestKey:independent.requestKey+"2"};
  complete(next);
  assert.equal(lookup(next).task.state,"completed");
  const removed = {...b,requestKey:b.requestKey+"removed"};
  service("bot.delete",{id:peer.id});
  assert.equal(retire(removed).retired,removed.requestKey);
  assert.equal(lookup(removed).retired,removed.requestKey);
  assert.throws(()=>complete(removed),/已经关闭/);
  assert.equal(service("task.list").length,2);
});

test("temporary collaboration members recover only their own exact, unprofiled receipt", t => {
  const {query} = fixture(t);
  const temporary = {...query,primary:false,sessionId:"group:temporary",botId:null,requestKey:"chat-queue:group:temporary:a"};
  const lookup = data => service("task.request", data);
  const retire = data => service("task.retireMissing", data);
  assert.throws(()=>lookup({...temporary,botId:undefined}),/Invalid local desktop/);
  assert.throws(()=>retire({...temporary,sessionId:query.sessionId}),/Invalid local desktop/);
  assert.throws(()=>retire({...temporary,requestKey:"chat-queue:group:other:a"}),/Invalid local desktop/);
  const admitted = trackedRun({...temporary,botId:undefined},()=>{},(_,emit)=>emit({done:true}));
  assert.equal(lookup(temporary).task.id,admitted.id);
  assert.throws(()=>lookup({...temporary,botId:query.botId}),/scope mismatch/);
  assert.throws(()=>retire(temporary));
  const missing = {...temporary,requestKey:"chat-queue:group:temporary:b"};
  assert.equal(retire(missing).retired,missing.requestKey);
  assert.throws(()=>trackedRun(missing,()=>{},()=>assert.fail("late admission")),/已经关闭/);
});

test("room interruption requires an exact receipt and a gone runner before acknowledgement", t => {
  const { state, query } = fixture(t);
  const member = {...query,primary:false,sessionId:"room:member",requestKey:"chat-queue:room:member:turn"};
  let finish;
  const handle = trackedRun(member,()=>{},(_,emit)=>{finish=emit;});
  const db = new DatabaseSync(path.join(state,"state.sqlite"));
  try {
    db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(handle.id);
    const interrupted = service("task.request",member).task;
    const ack = patch => service("task.acknowledgeInterrupted",{...interrupted, requestKey:member.requestKey, ...patch});
    assert.equal(interrupted.state,"unknown");
    assert.throws(()=>ack({}),/执行进程/);
    // Simulate an older unconfirmed record with no runner lease.
    db.prepare("DELETE FROM local_chat_runners WHERE taskId=?").run(handle.id);
    assert.throws(()=>ack({requestKey:member.requestKey+"other"}));
    assert.throws(()=>ack({root:state}));
    assert.throws(()=>ack({updated:1}));
    assert.equal(ack({}).state,"failed");
    assert.throws(()=>ack({}));
    assert.equal(trackedRun(member,()=>{},()=>assert.fail("unexpected replay")).reused,true);
  } finally {
    db.close();
    finish({done:true,exitCode:0});
  }
  assert.equal(service("task.request",member).task.state,"failed");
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
test("sidebar polling only reads active rows and requested settled desktop receipts", t => {
  const { state } = fixture(t);
  const db = new DatabaseSync(path.join(state, "state.sqlite"));
  try {
    db.exec("BEGIN IMMEDIATE");
    const addTask = db.prepare("INSERT INTO tasks(id,agent,origin,root,state,started,updated,error) VALUES (?,'opencode',?,'workspace',?,1,?,?)");
    const addMessage = db.prepare("INSERT INTO messages VALUES (?, 'from','to',?, ?,?,1,1,NULL)");
    const body = "x".repeat(2048), now = Date.now();
    for (let i = 0; i < 2000; ++i) {
      addTask.run("old-" + i, "desktop", "completed", now, body);
      addMessage.run("msg-" + i, "key-" + i, body, "received");
    }
    addTask.run("current", "desktop", "running", now, null);
    addTask.run("other", "cli", "failed", now, body);
    addMessage.run("pending", "next", body, "pending");
    addMessage.run("lost", "last", body, "unknown");
    db.exec("COMMIT");
  } finally { db.close(); }
  const opts = {sidebar:true,watch:["old-1","other","current","old-1","missing"]};
  const tasks = service("task.list",opts);
  const messages = service("message.list",opts);
  assert.deepEqual(tasks.map(t => t.id), ["current","old-1"]);
  assert.deepEqual(messages, [
    {id:"pending",state:"pending",delivery:"manual"},
    {id:"lost",state:"unknown",delivery:"unknown"},
  ]);
  assert.ok(JSON.stringify([tasks,messages]).length < 1024);
  assert.equal(service("task.list").length, 2002);
  assert.equal(service("message.get",{id:"msg-1"}).body.length, 2048);
});

test("idle polling reuses installed schema but follows replacement, rollback, and maintenance", t => {
  const { root, state } = fixture(t);
  const file = path.join(state, "state.sqlite");
  const original = DatabaseSync.prototype.exec;
  let transactions = 0, ddl = 0;
  t.mock.method(DatabaseSync.prototype, "exec", function (sql) {
    if (sql.includes("BEGIN IMMEDIATE")) transactions++;
    if (sql.includes("CREATE TABLE IF NOT EXISTS")) ddl++;
    return original.call(this,sql);
  });
  for (let i=0; i<5; i++) assert.deepEqual(nextDaemonWork(), {work:null,peerDue:false});
  assert.equal(transactions,5);
  assert.equal(ddl,0);
  const owner = {maintenanceOwner:true};
  const {nodeId,runtime} = service("maintenance.peek",{},owner);
  const {epoch} = service("maintenance.seal",{nodeId,runtime,key:"bench-seal"},owner);
  const sealed = fs.readFileSync(file);
  assert.deepEqual(nextDaemonWork(), {work:null,peerDue:false});
  assert.throws(()=>service("bot.create",{name:"Another",agent:"codex"}), /admission sealed/);
  assert.deepEqual(fs.readFileSync(file),sealed);
  assert.equal(ddl,0);
  service("maintenance.release",{nodeId,runtime,id:epoch.id},owner);

  const db = new DatabaseSync(file);
  try {
    db.exec("DROP INDEX task_by_state; CREATE INDEX unrelated ON tasks(origin)");
    // The first attempted upgrade must roll back with a rejected request.
    assert.throws(()=>service("not.a.method"), /Unknown service method/);
    const hasIndex = () => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='task_by_state'").get();
    assert.equal(hasIndex(), false);
    nextDaemonWork();
    assert.equal(hasIndex(), true);
  } finally { db.close(); }
  const reinstalled = ddl;
  nextDaemonWork();
  assert.equal(ddl,reinstalled);
  process.env.UWA_STATE_DIR = path.join(root,"separate");
  assert.deepEqual(service("bot.list"),[]);
  process.env.UWA_STATE_DIR = state;
  assert.deepEqual(service("bot.list").map(b=>b.name), ["Fixture"]);
  fs.renameSync(file, file + ".bak");
  assert.deepEqual(service("bot.list"),[]);
});

test("event insert rollback retries only ordered persistence and never reruns the provider", {timeout:15000}, async t => {
  const { state,query } = fixture(t);
  const request={...query,requestKey:"chat-queue:deferred"};
  let push, credential, launches=0, kills=0;
  const emitted=[];
  const run = trackedRun(request,event=>emitted.push(event),(q,emit)=>{
    launches++; push=emit; credential=q.serviceCredential; return {kill(){kills++;}};
  });
  const db = new DatabaseSync(path.join(state,"state.sqlite"));
  try {
    db.exec("CREATE TRIGGER reject_event BEFORE INSERT ON task_events BEGIN SELECT RAISE(ABORT,'event write failed'); END");
    push({session:"invisible"});
    push({text:"one "});
    push({text:"two "});
    push({done:true,text:"three",exitCode:0});
    push({done:true,error:"duplicate"});
    run.kill();
    assert.equal(kills,0);
    assert.equal(run.pendingResult,true);
    assert.equal(run.committed,false);
    assert.equal(emitted.length,0);
    assert.throws(()=>service("bot.whoami",{},{credential}),/expired/);
    assert.throws(()=>service("task.stop",{id:run.id}),/写入/);
    assert.equal(fs.readdirSync(path.join(state,"pending-results")).length,1);
    assert.equal(trackedRun(request,()=>{},()=>assert.fail("provider replay")).reused,true);
    const {task,events} = service("task.events",{id:run.id});
    assert.equal(task.providerSession,null);
    assert.equal(task.state,"running");
    assert.equal(events.length,0);
    await wait(140);
    assert.equal(emitted.length,0);
    assert.equal(service("primary.read",query).turns[0].result,"");
    db.exec("DROP TRIGGER reject_event");
    for(let i=0;i<160 && !run.committed;i++) await wait(25);
    assert.equal(run.committed,true);
    assert.equal(launches,1);
    assert.equal(run.pendingResult,false);
    assert.equal(emitted.length,4);
    assert.equal(emitted.at(-1).state,"completed");
    assert.deepEqual(fs.readdirSync(path.join(state,"pending-results")),[]);
    const page=service("task.events",{id:run.id});
    assert.deepEqual(page.events.map(e=>e.seq),emitted.map(e=>e.seq));
    assert.equal(page.task.providerSession,"invisible");
    assert.equal(page.task.state,"completed");
    assert.equal(page.events.filter(e=>e.event.done).length,1);
    assert.equal(service("primary.read",query).turns[0].result,"one two three");
    assert.equal(db.prepare("SELECT count(*) n FROM task_credentials").get().n,0);
  } finally {
    db.exec("DROP TRIGGER IF EXISTS reject_event");
    run.flush();
    db.close();
  }
});

test("an actual local daemon drains a deferred receipt on stop and never launches the engine twice", {timeout:25000},async t=>{
  const {state,root,query}=fixture(t);
  const intent={...query,requestKey:"chat-queue:stop-drain"};
  const file=path.join(state,"state.sqlite"), lock=path.join(state,"daemon.lock");
  // The daemon retries the pending write while this test drops its trigger.
  // Allow the fixture's DDL to wait for that short transaction.
  const db=new DatabaseSync(file,{timeout:3000});
  fakeOpenCode(root);
  fs.writeFileSync(path.join(root,"fixture.cjs"),`
    const fs = require("node:fs");
    fs.readFileSync(0,"utf8");
    fs.appendFileSync("executions","1");
    console.log(JSON.stringify({type:"text",sessionID:"fixture-stop",part:{text:"saved output"}}));
  `);
  try {
    db.exec("CREATE TRIGGER reject_event BEFORE INSERT ON task_events WHEN json_extract(NEW.event,'$.done')=1 BEGIN SELECT RAISE(ABORT,'blocked'); END");
    await client.ensure();
    const run=await client.request("start",intent);
    for (let i=0;i<160;i++) {
      if ((await client.request("status")).pendingResults===1) break;
      await wait(40);
    }
    const status=await client.request("status");
    assert.equal(status.active,1);
    assert.equal(status.pendingResults,1);
    await assert.rejects(()=>client.request("stop"),/saving pending/);
    assert.equal((await client.request("start",intent)).reused,true);
    assert.equal(service("task.events",{id:run.id}).events.some(e=>e.event.done),false);
    db.exec("DROP TRIGGER reject_event");
    assert.deepEqual(await client.request("stop"),{stopped:true});
    for(let i=0;i<100 && fs.existsSync(lock);i++) await wait(30);
    assert.ok(!fs.existsSync(lock));
    assert.equal(fs.readFileSync(path.join(root,"executions"),"utf8"),"1");
    const page=service("task.events",{id:run.id});
    assert.equal(page.task.state,"completed");
    assert.equal(page.task.providerSession,"fixture-stop");
    assert.equal(page.events.filter(e=>e.event.done).length,1);
    assert.equal(service("primary.read",query).turns[0].result,"saved output");
    assert.deepEqual(fs.readdirSync(path.join(state,"pending-results")),[]);
  } finally {
    db.exec("DROP TRIGGER IF EXISTS reject_event");
    db.close();
    if(fs.existsSync(lock)) {
      try { await client.request("stop"); } catch {}
      for(let i=0;i<100 && fs.existsSync(lock);i++) await wait(30);
    }
  }
});

test("an orphaned pending result is authoritative before dead-runner cleanup and survives rollback",t=>{
  const {state,query}=fixture(t);
  const request={...query,requestKey:"chat-queue:recover-result"};
  const file=path.join(state,"state.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TRIGGER reject_event BEFORE INSERT ON task_events WHEN json_extract(NEW.event,'$.done')=1 BEGIN SELECT RAISE(ABORT,'event write failed'); END");
    const child=spawnSync(process.execPath,["-e",`
      const {trackedRun}=require("./service.cjs");
      const run=trackedRun(${JSON.stringify(request)},()=>{},(_,emit)=>{
        emit({session:"saved-session"});
        emit({text:"prefix "});
        emit({done:true,text:"final",exitCode:0});
      });
      require("node:fs").writeSync(1,run.id);
      process.exit(run.pendingResult ? 0 : 1);
    `],{cwd:path.join(__dirname,".."),encoding:"utf8",windowsHide:true,timeout:10000});
    assert.equal(child.status,0,child.stderr);
    const id=child.stdout;
    const dir=path.join(state,"pending-results");
    const [name]=fs.readdirSync(dir);
    const bytes=fs.readFileSync(path.join(dir,name));
    assert.equal(service("task.get",{id}).state,"running");
    assert.equal(service("task.events",{id}).events.length,2);
    db.exec("DROP TRIGGER reject_event");
    // An unrelated user error after replay rolls the entire transaction back.
    assert.throws(()=>service("no.such.method"),/Unknown service method/);
    assert.ok(fs.existsSync(path.join(dir,name)));
    assert.equal(db.prepare("SELECT state FROM tasks WHERE id=?").get(id).state,"running");
    const page=service("task.events",{id});
    assert.equal(page.task.state,"completed");
    assert.equal(page.task.providerSession,"saved-session");
    assert.deepEqual(page.events.map(e=>e.event.text).filter(Boolean),["prefix ","final"]);
    assert.equal(page.events.at(-1).event.done,true);
    assert.deepEqual(fs.readdirSync(dir),[]);
    // A crash after COMMIT and before unlink must not duplicate the receipt.
    fs.writeFileSync(path.join(dir,name),bytes,{mode:0o600});
    assert.equal(service("task.events",{id}).events.length,3);
    assert.deepEqual(fs.readdirSync(dir),[]);
    assert.equal(trackedRun(request,()=>{},()=>assert.fail("replayed generation")).reused,true);
    assert.equal(service("primary.read",query).turns[0].result,"prefix final");
  } finally { db.close(); }
});

test("a waiting daemon fires an enabled schedule once, keeps the runner lease and saves its terminal event", {timeout:25000},async t=>{
  const {state,root,query}=fixture(t);
  const schedule=service("schedule.create",{botId:query.botId,root,name:"fixture schedule",
    key:"lease",body:"scheduled verification",frequency:"daily",time:"03:00"});
  const db=new DatabaseSync(path.join(state,"state.sqlite"));
  const lock=path.join(state,"daemon.lock");
  const read=()=>service("schedule.list",{root})[0];
  fakeOpenCode(root);
  fs.writeFileSync(path.join(root,"fixture.cjs"),`
    const fs=require("node:fs");
    require("node:assert/strict").match(fs.readFileSync(0,"utf8"),/scheduled verification/);
    fs.appendFileSync("executions","1");
    console.log(JSON.stringify({type:"text",sessionID:"scheduled",part:{text:"scheduled output"}}));
  `);
  try {
    db.exec("CREATE TRIGGER reject_event BEFORE INSERT ON task_events WHEN json_extract(NEW.event,'$.done')=1 BEGIN SELECT RAISE(ABORT,'blocked'); END");
    const status=await client.ensure();
    // Leave the resident daemon idle through multiple dispatch ticks. Only
    // manipulate the fixture due time, no external wake or start is sent.
    db.prepare("UPDATE schedules SET nextAt=? WHERE id=?").run(Date.now()+1400,schedule.id);
    await wait(650);
    assert.equal((await client.request("status")).pid,status.pid);
    assert.equal(read().lastTaskId,null);
    for(let i=0;i<220;i++) {
      if ((await client.request("status")).pendingResults) break;
      await wait(40);
    }
    const result=read();
    assert.equal((await client.request("status")).pendingResults,1);
    assert.equal(result.lastStatus,"running");
    const lease=db.prepare("SELECT pid FROM local_chat_runners WHERE taskId=?");
    assert.equal(lease.get(result.lastTaskId).pid,status.pid);
    assert.throws(()=>service("schedule.run",result));
    assert.throws(()=>service("schedule.delete",result));
    assert.throws(()=>service("schedule.reconcile",{...result,taskId:result.lastTaskId}),/写入/);
    assert.equal(fs.readFileSync(path.join(root,"executions"),"utf8"),"1");
    db.exec("DROP TRIGGER reject_event");
    await client.request("stop");
    for(let i=0;i<100 && fs.existsSync(lock);i++) await wait(30);
    assert.ok(!fs.existsSync(lock));
    assert.equal(lease.get(result.lastTaskId),undefined);
    assert.equal(read().lastStatus,"completed");
    assert.equal(read().enabled,true);
    const history=service("schedule.history",read());
    assert.equal(history.length,1);
    assert.equal(history[0].result,"scheduled output");
    assert.equal(history[0].manual,0);
    assert.equal(service("primary.read",query).turns[0].result,"scheduled output");
    assert.equal(fs.readFileSync(path.join(root,"executions"),"utf8"),"1");
  } finally {
    db.exec("DROP TRIGGER IF EXISTS reject_event");
    db.close();
    if(fs.existsSync(lock)) {
      try { await client.request("stop"); } catch {}
      for(let i=0;i<100 && fs.existsSync(lock);i++) await wait(30);
    }
  }
});

test("the local primary exposes the schedule failure reason even after a clipped answer",t=>{
  const {root,query}=fixture(t);
  const schedule=service("schedule.create",{botId:query.botId,root,name:"fixture schedule",
    key:"error",body:"scheduled verification",frequency:"daily",time:"03:00"});
  service("schedule.run",schedule);
  const work=nextDaemonWork().work;
  trackedRun(work,()=>{},(_,emit)=>{
    emit({text:"a".repeat(66000)});
    emit({done:true,error:"Fixture missing provider",exitCode:1});
  });
  const page=service("primary.read",{...query,limit:1});
  assert.equal(page.turns[0].result.length,65536);
  assert.equal(page.turns[0].error,"Fixture missing provider");
  assert.equal(service("schedule.list",{root})[0].enabled,false);
});

test("event history observes byte and count limits and keeps the lookahead for the next page", t => {
  const { state, query } = fixture(t);
  const run = trackedRun(query,()=>{},(_,emit)=>{emit({done:true});return {kill(){}};});
  const db = new DatabaseSync(path.join(state,"state.sqlite"));
  try {
    db.exec("BEGIN IMMEDIATE");
    const insert = db.prepare("INSERT INTO task_events(taskId,time,event) VALUES (?,1,?)");
    const text = "x".repeat(750000);
    for (let i=0; i<203; i++) insert.run(run.id, JSON.stringify({index:i,text:i<3?text:"ok"}));
    db.exec("COMMIT");
  } finally { db.close(); }
  let after = 0;
  const seen = [];
  for (const [count,more] of [[3,true],[200,true],[1,false],[0,false]]) {
    const page = service("task.events",{id:run.id,after});
    assert.equal(page.events.length,count);
    assert.equal(page.hasMore,more);
    after = page.nextCursor;
    for (const e of page.events) if (!e.event.done) seen.push(e.event.index);
  }
  assert.deepEqual(seen,Array.from({length:203},(_,i)=>i));
});

test("all history pages are stable across ties with separate primary cursors and no per-row query fanout",t=>{
  const {state,query,primary,root}=fixture(t);
  const sender=service("bot.create",{name:"Sender",agent:"codex"});
  const db=new DatabaseSync(path.join(state,"state.sqlite"));
  const count=1200;
  try {
    db.exec("BEGIN IMMEDIATE");
    const insertTask=db.prepare(`INSERT INTO tasks(id,botId,agent,origin,root,sessionId,state,started,updated)
      VALUES (?,?,'opencode','desktop',?,?,'completed',10,10)`);
    const insertInput=db.prepare("INSERT INTO primary_inputs VALUES (?,?)");
    const insertEvent=db.prepare("INSERT INTO task_events(taskId,time,event) VALUES (?,10,?)");
    const insertMessage=db.prepare("INSERT INTO messages VALUES (?,?,?,?,?,'pending',10,10,NULL)");
    const insertRoute=db.prepare("INSERT INTO message_routes(messageId,senderTaskId,root,nodeId,depth) VALUES (?,?,?,?,1)");
    const insertPrimary=db.prepare("INSERT INTO primary_messages VALUES (?,?)");
    const insertDelegate=db.prepare("INSERT INTO delegations VALUES (?,'parent',?,?,?,?,'[]','completed',NULL,'{}',NULL,10,10)");
    for (let i=0; i<count; i++) {
      const id=String(i).padStart(5,"0"),task="t"+id,msg="m"+id;
      insertTask.run(task,query.botId,root,primary.id);
      insertInput.run(task,"task"+id);
      insertEvent.run(task,JSON.stringify({text:"a"+id}));
      insertEvent.run(task,JSON.stringify({tool:"not part of the response"}));
      insertEvent.run(task,JSON.stringify({text:"b"+id,done:true}));
      insertMessage.run(msg,sender.id,query.botId,id,"body"+id);
      insertRoute.run(msg,task,root,primary.nodeId);
      if (i<55) insertPrimary.run(msg,primary.id);
      insertDelegate.run("d"+id,sender.id,query.botId,id,"delegate"+id);
    }
    db.exec("COMMIT");
  } finally { db.close(); }
  const prepare=DatabaseSync.prototype.prepare;
  let queries=0;
  t.mock.method(DatabaseSync.prototype,"prepare",function(sql){
    queries++;
    return prepare.call(this,sql);
  });
  function measured(method,data) {
    queries=0;
    const start=performance.now();
    const result=service(method,data);
    return {queries,ms:performance.now()-start,result};
  }
  for (const [method,field] of [["task.list","tasks"],["delegate.list","delegations"],["message.list","messages"]]) {
    const full=measured(method,{});
    assert.equal(full.result.length,count);
    const sample=measured(method,{limit:25});
    assert.equal(sample.result[field].length,25);
    assert.equal(full.queries,sample.queries);
    assert.ok(full.queries<50,method+" made "+full.queries+" queries");
    assert.ok(JSON.stringify(sample.result).length*20<JSON.stringify(full.result).length);
    t.diagnostic(method+" 1,200 rows / 25 rows "+full.ms.toFixed(1)+" / "+sample.ms.toFixed(1)+" ms, "+sample.queries+" SQL statements");
    let before;
    const collected=[];
    do {
      const page=service(method,{limit:97,before});
      assert.ok(page[field].length<=97);
      assert.equal(!!page.nextBefore,page.hasEarlier);
      assert.notEqual(page.nextBefore,before);
      if (method==="task.list") collected.push(...page[field]);
      else collected.unshift(...page[field]);
      before=page.nextBefore;
    } while (before);
    assert.deepEqual(collected,full.result);
    for (const bad of [{limit:0},{limit:101},{limit:1.5},{before:"oops"}])
      assert.throws(()=>service(method,bad),/limit|cursor/);
  }
  const full=measured("primary.read",query), sample=measured("primary.read",{...query,limit:25});
  assert.equal(sample.result.turns.length,25);
  assert.equal(sample.result.messages.length,25);
  assert.equal(sample.result.messages[0].senderName,"Sender");
  assert.equal(sample.result.turns.at(-1).result,"a01199b01199");
  assert.equal(full.result.turns.length,count);
  assert.equal(full.result.messages.length,55);
  assert.equal(full.queries,sample.queries);
  assert.ok(full.queries<50);
  t.diagnostic("primary.read 1,200 turns / 25 turns "+full.ms.toFixed(1)+" / "+sample.ms.toFixed(1)+" ms, "+sample.queries+" SQL statements");
  let before;
  const messages=[],turns=[];
  do {
    const page=service("primary.read",{...query,limit:43,before,omitTaskIds:["t00008"]});
    if (before?.messages===null) assert.deepEqual(page.messages,[]);
    messages.unshift(...page.messages);
    turns.unshift(...page.turns);
    assert.equal(!!page.nextBefore,page.hasEarlier);
    before=page.nextBefore;
  } while(before);
  assert.deepEqual(turns,full.result.turns.filter(turn=>turn.id!=="t00008"));
  assert.deepEqual(messages,full.result.messages);
  assert.throws(()=>service("primary.read",{...query,before:"1"}),/cursor/);
  assert.throws(()=>service("primary.read",{...query,before:{messages:"1"}}),/cursor/);
  assert.throws(()=>service("primary.read",{...query,before:{messages:"0",turns:null}}),/cursor/);
});

test("Bot pagination filters root and node before paging, and redacts peer bindings in nested pages", t=>{
  const {state,query,root,primary}=fixture(t);
  const sender=service("bot.create",{name:"Sender",agent:"codex"});
  let finish,actor;
  const run=trackedRun(query,()=>{},(q,emit)=>{finish=emit; actor={credential:q.serviceCredential};});
  const db=new DatabaseSync(path.join(state,"state.sqlite"));
  try {
    const msg=db.prepare("INSERT INTO messages VALUES (?,?,?,?,?,'pending',1,1,NULL)");
    const route=db.prepare("INSERT INTO message_routes(messageId,senderTaskId,root,nodeId,depth) VALUES (?,'source',?,?,1)");
    for (const [id,path,node] of [["one",root,primary.nodeId],["two",root,primary.nodeId],
         ["wrongRoot",state,primary.nodeId],["wrongNode",root,"other"]]) {
      msg.run(id,sender.id,query.botId,id,id);
      route.run(id,path,node);
    }
    msg.run("legacy",sender.id,query.botId,"legacy","legacy");
    const add=db.prepare("INSERT INTO delegations VALUES (?,?,?,?,?,'test','[]','completed',NULL,'{}',NULL,1,1)");
    add.run("private","other",sender.id,query.botId,"not-in-scope");
    add.run("visible",run.id,query.botId,sender.id,"allowed");
    db.prepare("INSERT INTO delegation_remote VALUES ('visible',?)").run(JSON.stringify({
      nodeId:"node",botId:"bot",base:"commit",target:"private-host",port:2222,
    }));
    for (const operation of ["message.list","message.inbox"]) {
      const first=service(operation,{limit:1},actor);
      assert.deepEqual(first.messages.map(m=>m.id),["two"]);
      const next=service(operation,{limit:1,before:first.nextBefore},actor);
      assert.deepEqual(next.messages.map(m=>m.id),["one"]);
      assert.equal(next.hasEarlier,false);
      assert.deepEqual([...next.messages,...first.messages],service(operation,{},actor));
      assert.deepEqual(first.messages[0],service("message.get",{id:"two"},actor));
    }
    const page=service("delegate.list",{limit:10},actor);
    assert.equal(page.delegations.length,1);
    assert.deepEqual(page.delegations[0].remoteBinding,{nodeId:"node",botId:"bot",base:"commit"});
    assert.deepEqual(service("delegate.list",{},actor),page.delegations);
    assert.equal(service("delegate.list",{limit:1}).delegations[0].remoteBinding.target,"private-host");
    assert.deepEqual(service("task.list",{limit:1},actor).tasks.map(r=>r.id),[run.id]);
  } finally {
    db.close();
    finish({done:true});
  }
});

test("a persisted OpenCode session conflict survives actual runner loss and deferred terminal receipt",t=>{
  const {state,query}=fixture(t);
  const db=new DatabaseSync(path.join(state,"state.sqlite"));
  const request={...query,requestKey:"chat-queue:provider-conflict-crash"};
  function crash(request,terminal){
    const child=spawnSync(process.execPath,["-e",`
      const {trackedRun}=require("./service.cjs");
      const run=trackedRun(${JSON.stringify(request)},()=>{},(_,emit)=>{
        emit({session:"established-session"});
        emit({session:"wrong-session"});
        emit({text:"wrong transcript"});
        ${terminal?'emit({done:true,exitCode:0});':''}
      });
      require("node:fs").writeSync(1,run.id);
      process.exit(${terminal?'run.pendingResult ? 0 : 1':'0'});
    `],{cwd:path.join(__dirname,".."),encoding:"utf8",windowsHide:true,timeout:10000});
    assert.equal(child.status,0,child.stderr);return child.stdout;
  }
  function verify(id){
    const page=service("task.events",{id});
    assert.equal(page.task.state,"unknown");assert.equal(page.task.providerSession,"established-session");
    assert(page.events.some(e=>e.event.providerSessionConflict===true));
    assert(!JSON.stringify(page).includes("wrong-session"));assert(!JSON.stringify(page).includes("wrong transcript"));
    assert.equal(db.prepare("SELECT count(*) n FROM task_credentials WHERE taskId=?").get(id).n,0);
    assert.equal(db.prepare("SELECT count(*) n FROM local_chat_runners WHERE taskId=?").get(id).n,0);
    return page;
  }
  try{
    const lost=crash(request,false);verify(lost);
    assert.throws(()=>trackedRun({...request,requestKey:"chat-queue:must-not-run"},()=>{},()=>assert.fail("unconfirmed provider replay")),/active or unconfirmed/);
    // Explicit owner reconciliation is required before another admission.
    const row=service("task.get",{id:lost});
    service("task.acknowledgeInterrupted",{id:lost,botId:row.botId,sessionId:row.sessionId,updated:row.updated});
    db.exec("CREATE TRIGGER reject_conflict_done BEFORE INSERT ON task_events WHEN json_extract(NEW.event,'$.done')=1 BEGIN SELECT RAISE(ABORT,'blocked'); END");
    const deferred=crash({...request,requestKey:"chat-queue:provider-conflict-deferred"},true);
    assert.equal(fs.readdirSync(path.join(state,"pending-results")).length,1);
    assert.equal(service("task.get",{id:deferred}).state,"running");
    db.exec("DROP TRIGGER reject_conflict_done");
    const page=verify(deferred);assert.equal(page.events.filter(e=>e.event.done).length,1);
    assert.equal(page.events.at(-1).event.state,"unknown");
    assert.equal(fs.readdirSync(path.join(state,"pending-results")).length,0);
    assert.equal(service("task.events",{id:deferred}).events.length,page.events.length);
  }finally{db.exec("DROP TRIGGER IF EXISTS reject_conflict_done");db.close();}
});
