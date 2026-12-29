const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const cli = path.join(__dirname, "..", "cli.cjs");
const backend = require("../backend.cjs");
const { service } = require("../service.cjs");

test(
  "headless CLI and desktop API share durable identities and task lifecycle",
  { timeout: 15000 },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-service-"));
    const state = path.join(temp, "state"),
      repo = path.join(temp, "repo");
    fs.mkdirSync(repo);
    const prior = process.env.UWA_STATE_DIR;
    process.env.UWA_STATE_DIR = state;
    t.after(() => {
      if (prior === undefined) delete process.env.UWA_STATE_DIR;
      else process.env.UWA_STATE_DIR = prior;
      fs.rmSync(temp, { recursive: true, force: true });
    });
    const env = {
      ...process.env,
      PATH: temp + path.delimiter + process.env.PATH,
    };
    const call = (args, status = 0) => {
      const result = spawnSync(process.execPath, [cli, ...args], {
        env,
        encoding: "utf8",
      });
      assert.equal(result.status, status, result.stderr + result.stdout);
      return JSON.parse(result.stdout);
    };
    const desktop = (method, data) =>
      backend.request({ op: "service", method, data });
    const bot = call([
      "bot",
      "create",
      "--name",
      "Alpha",
      "--engine",
      "opencode",
      "--model",
      "demo/chat",
    ]);
    assert.equal(bot.model, "demo/chat");
    assert.deepEqual(await desktop("bot.list"), [bot]);
    const imported = {
      id: "old-id",
      name: "Beta",
      agent: "codex",
      memory: "Keep",
    };
    await desktop("bot.import", { profiles: [imported] });
    assert.equal(call(["bot", "get", "old-id"]).memory, "Keep");
    const changed = call(["bot", "update", "old-id", "--model", "gpt-5.4", "--inbox-model", "gpt-5.4-mini"]);
    assert.equal(changed.model, "gpt-5.4");
    assert.equal(changed.inboxModel, "gpt-5.4-mini");
    assert.throws(() => service("bot.update", {id:"old-id", model:"bad\nmodel"}), /Invalid Bot model/);
    assert.equal(service("bot.get", {id:"old-id"}).model, "gpt-5.4");
    const switched = await desktop("bot.update", {id:"old-id", agent:"claude"});
    assert.equal(switched.model, "");
    assert.equal(switched.inboxModel, "");
    assert.equal(switched.memory, "Keep");
    await desktop("bot.delete", { id: "old-id" });
    await desktop("bot.import", { profiles: [imported] });
    assert.equal(call(["bot", "list"]).length, 1);
    assert.ok(
      call(["bot", "create", "--name", "Alpha", "--engine", "codex"], 1).error,
    );
    assert.ok(call(["bot", "get", "missing"], 1).error);
    if (process.platform === "win32") return; // UNIX fixture adapter; catalog assertions are cross-platform.
    fs.writeFileSync(
      path.join(temp, "opencode"),
      `#!/usr/bin/env node
let text = "";
process.stdin.setEncoding("utf8").on("data",s=>text+=s).on("end",()=>{
  if(!process.argv.includes("demo/chat"))throw Error("profile model missing");
  if(text.includes("SLOW")) {setInterval(()=>{},1000);return;}
  if(text.includes("FAIL")) {process.exitCode=4;return;}
  require("node:fs").writeFileSync("result.txt","passed");
  console.log(JSON.stringify({type:"text",sessionID:"fixture-session",part:{text:"done"}}));
});`,
      { mode: 0o755 },
    );
    const args = ["bot", "start", bot.id, "--root", repo, "--prompt"];
    const result = call([...args, "write"]);
    assert.equal(result.state, "completed");
    assert.equal(result.exitCode, 0);
    assert.equal(result.reply, "done");
    assert.equal(
      fs.readFileSync(path.join(repo, "result.txt"), "utf8"),
      "passed",
    );
    assert.equal(
      (await desktop("task.get", { id: result.id })).providerSession,
      "fixture-session",
    );
    assert.equal(call(["session", "list"])[0].sessionId, result.sessionId);
    const failed = call([...args, "FAIL"], 1);
    assert.equal(failed.exitCode, 4);
    assert.equal(failed.state, "failed");

    const slow = spawn(process.execPath, [cli, ...args, "SLOW"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "",
      err = "";
    slow.stdout.on("data", (s) => (output += s));
    slow.stderr.on("data", (s) => (err += s));
    const closed = once(slow, "close");
    t.after(() => slow.kill("SIGKILL"));
    let running;
    for (let i = 0; i < 50; i++) {
      running = (await desktop("task.list")).find((x) => x.state === "running");
      if (running) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(running);
    assert.equal(call(["bot", "stop", running.id]).state, "cancelling");
    const [code] = await closed;
    assert.equal(code, 1, err);
    assert.equal(JSON.parse(output).state, "cancelled");
    assert.equal(service("task.get", { id: running.id }).state, "cancelled");
    assert.equal(call(["task", "list"]).length, 3);
    const scope=row=>({id:row.id,botId:row.botId,sessionId:row.sessionId,root:row.root});
    for(const [row,states] of [[result,["running","completed"]],[failed,["running","failed"]],[running,["running","cancelling","cancelled"]]]){
      const history=await desktop("task.stateHistory",scope(row));
      assert.equal(history.taskId,row.id);assert.equal(history.currentState,states.at(-1));
      assert.equal(history.available,true);assert.equal(history.completeHistory,true);
      assert.deepEqual(history.events.map(e=>e.state),states);
      assert.deepEqual(history.events.map(e=>e.fromState),[null,...states.slice(0,-1)]);
      assert(history.events.every(e=>Number.isSafeInteger(e.observedAt)&&e.observedAt>0));
      assert.deepEqual(await desktop("task.stateHistory",scope(row)),history);
      const latest=await desktop("task.stateHistory",{...scope(row),limit:1});
      assert.equal(latest.hasEarlier,true);assert.equal(latest.events[0].state,states.at(-1));
      const older=await desktop("task.stateHistory",{...scope(row),before:latest.nextBefore,limit:50});
      assert.deepEqual([...older.events,...latest.events],history.events);
    }
    for(const extra of [{botId:"old-id"},{sessionId:"not-this-session"},{root:temp}])
      assert.throws(()=>service("task.stateHistory",{...scope(result),...extra}),/scope mismatch/);
    for(const extra of [{limit:51},{limit:0},{limit:"20"},{before:0},{before:-1}])
      assert.throws(()=>service("task.stateHistory",{...scope(result),...extra}),/cursor or limit/);
  },
);

test(
  "named Bot capability is task-bound, discoverable, restricted and revoked",
  { timeout: 10000 },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-identity-"));
    const prior = process.env.UWA_STATE_DIR;
    process.env.UWA_STATE_DIR = path.join(temp, "state");
    t.after(() => {
      if (prior === undefined) delete process.env.UWA_STATE_DIR;
      else process.env.UWA_STATE_DIR = prior;
      fs.rmSync(temp, { recursive: true, force: true });
    });
    const { trackedRun } = require("../service.cjs");
    const a = service("bot.create", {
      name: "Alice",
      agent: "codex",
      role: "coordinator",
    });
    const b = service("bot.create", {
      name: "Bob",
      agent: "opencode",
      role: "developer",
      memory: "private test preference",
    });
    const owner = service("bot.whoami");
    const env = { ...process.env };
    const call = (args, status = 0, additional = {}) => {
      const r = spawnSync(process.execPath, [cli, ...args], {
        env: { ...env, ...additional },
        encoding: "utf8",
      });
      assert.equal(r.status, status, r.stdout + r.stderr);
      return JSON.parse(r.stdout);
    };
    assert.equal(call(["bot", "whoami"]).nodeId, owner.nodeId);
    let token, doneEvent, callback;
    const handle = trackedRun(
      { botId: a.id, agent: a.agent, root: temp, origin: "cli" },
      (e) => (doneEvent = e),
      (q, emit) => {
        token = q.serviceCredential;
        callback = emit;
        return { kill() {} };
      },
    );
    const credential = { credential: token };
    const discovered = call(["bot", "discover"], 0, { UWA_BOT_TOKEN: token });
    const peer = discovered.find((x) => x.id === b.id);
    assert.equal(peer.role, "developer");
    assert.deepEqual(peer.capabilities, [
      "chat",
      "structured-events",
      "workspace",
      "cancel-request",
    ]);
    assert.equal(peer.nodeId, owner.nodeId);
    assert.equal(peer.status, "idle");
    assert.equal(Object.hasOwn(peer, "memory"), false);
    assert.equal(discovered.find((x) => x.id === a.id).status, "running");
    const actor = call(["bot", "whoami"], 0, { UWA_BOT_TOKEN: token });
    assert.equal(actor.botId, a.id);
    assert.equal(actor.taskId, handle.id);
    assert.throws(
      () => service("bot.discover", { senderId: b.id }, credential),
      /identity mismatch/,
    );
    let finishPeer;
    const peerTask = trackedRun(
      { botId: b.id, agent: b.agent, root: temp, origin: "cli" },
      () => {},
      (q, emit) => {
        finishPeer = emit;
        return { kill() {} };
      },
    );
    assert.throws(
      () => service("task.get", { id: peerTask.id }, credential),
      /access denied/,
    );
    assert.equal(service("task.list", {}, credential).length, 1);
    assert.throws(()=>service("task.request",{requestKey:"chat-queue:fixture",botId:a.id,sessionId:a.id,root:temp},credential),/owner operation/);
    assert.throws(()=>service("task.stateHistory",{id:handle.id,botId:a.id,sessionId:handle.id,root:temp},credential),/owner operation/);
    finishPeer({ done: true, exitCode: 0 });
    for (const args of [
      ["bot", "get", b.id],
      ["bot", "list"],
      ["bot", "create", "--name", "Fake", "--engine", "codex"],
      ["bot", "start", b.id, "--root", temp, "--prompt", "fake"],
    ])
      assert.match(
        call(args, 1, { UWA_BOT_TOKEN: token }).error,
        /owner operation/,
      );
    assert.match(
      call(["bot", "discover"], 1, { UWA_BOT_TOKEN: "fake" }).error,
      /credential/,
    );
    assert.equal(
      call(["task", "list"], 0, { UWA_BOT_TOKEN: token })[0].id,
      handle.id,
    );
    callback({ done: true, exitCode: 0 });
    assert.equal(doneEvent.state, "completed");
    assert.match(
      call(["bot", "whoami"], 1, { UWA_BOT_TOKEN: token }).error,
      /expired/,
    );
    assert.equal(
      call(["bot", "discover"]).find((x) => x.id === a.id).status,
      "idle",
    );

    if (process.platform === "win32") return;
    fs.writeFileSync(
      path.join(temp, "codex"),
      `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end",()=>{
  const result=require("node:child_process").execFileSync(process.execPath,[${JSON.stringify(cli)},"bot","whoami"],{encoding:"utf8"});
  console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:result}}));
});`,
      { mode: 0o755 },
    );
    const result = call(
      ["bot", "start", a.id, "--root", temp, "--prompt", "Identity"],
      0,
      { PATH: temp + path.delimiter + env.PATH },
    );
    assert.equal(JSON.parse(result.reply).botId, a.id);
    assert.equal(JSON.parse(result.reply).taskId, result.id);
  },
);

test(
  "messages persist for offline Bots, deduplicate and enforce recipient receipts",
  { timeout: 10000 },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-messages-"));
    const prior = process.env.UWA_STATE_DIR;
    process.env.UWA_STATE_DIR = path.join(temp, "state");
    t.after(() => {
      if (prior === undefined) delete process.env.UWA_STATE_DIR;
      else process.env.UWA_STATE_DIR = prior;
      fs.rmSync(temp, { recursive: true, force: true });
    });
    const { trackedRun } = require("../service.cjs");
    const a = service("bot.create", { name: "Alice", agent: "codex" });
    const b = service("bot.create", { name: "Bob", agent: "opencode" });
    const c = service("bot.create", { name: "Charlie", agent: "gemini" });
    const start = (bot) => {
      let credential, finish;
      const run = trackedRun(
        { botId: bot.id, agent: bot.agent, root: temp, origin: "cli" },
        () => {},
        (q, emit) => {
          credential = q.serviceCredential;
          finish = emit;
          return { kill() {} };
        },
      );
      t.after(() => finish({ done: true, exitCode: 0 }));
      return {
        credential,
        finish,
        run,
        request: (method, data = {}) => service(method, data, { credential }),
      };
    };
    const sender = start(a);
    const cliCall = (actor, args, status = 0) => {
      const r = spawnSync(process.execPath, [cli, ...args], {
        env: { ...process.env, UWA_BOT_TOKEN: actor.credential },
        encoding: "utf8",
      });
      assert.equal(r.status, status, r.stdout + r.stderr);
      return JSON.parse(r.stdout);
    };
    const command = [
      "message",
      "send",
      b.id,
      "--body",
      "Please run tests",
      "--key",
      "run-tests-1",
    ];
    const sent = cliCall(sender, command);
    assert.equal(sent.senderId, a.id);
    assert.equal(sent.state, "pending");
    assert.equal(cliCall(sender, command).id, sent.id);
    assert.match(
      cliCall(
        sender,
        [...command.slice(0, -4), "--body", "Changed", "--key", "run-tests-1"],
        1,
      ).error,
      /different message/,
    );
    assert.throws(
      () =>
        sender.request("message.send", {
          recipientId: b.id,
          body: "bad",
          key: "x",
          senderId: c.id,
        }),
      /Sender identity mismatch/,
    );
    assert.throws(
      () => sender.request("message.ack", { id: sent.id }),
      /recipient/,
    );
    const second = sender.request("message.send", {
      recipientId: b.id,
      body: "second",
      key: "second",
    });
    sender.finish({ done: true, exitCode: 0 });
    // Bob has not run yet, but the owner can verify both persisted messages.
    assert.equal(service("message.list").length, 2);
    const stranger = start(c);
    assert.throws(
      () => stranger.request("message.get", { id: sent.id }),
      /access denied/,
    );
    assert.deepEqual(stranger.request("message.inbox"), []);
    stranger.finish({ done: true, exitCode: 0 });
    const receiver = start(b);
    const inbox = cliCall(receiver, ["message", "inbox"]);
    assert.deepEqual(
      new Set(inbox.map((m) => m.id)),
      new Set([sent.id, second.id]),
    );
    assert.equal(
      cliCall(receiver, ["message", "ack", sent.id]).state,
      "received",
    );
    assert.equal(
      cliCall(receiver, ["message", "ack", sent.id]).state,
      "received",
    );
    assert.equal(
      cliCall(receiver, [
        "message",
        "fail",
        second.id,
        "--reason",
        "Not deliverable",
      ]).state,
      "failed",
    );
    assert.deepEqual(cliCall(receiver, ["message", "inbox"]), []);
    receiver.finish({ done: true, exitCode: 0 });
    const restarted = start(b);
    assert.deepEqual(cliCall(restarted, ["message", "inbox"]), []);
    const receipts = cliCall(restarted, ["message", "list"]);
    assert.equal(receipts.find((m) => m.id === sent.id).state, "received");
    assert.equal(
      receipts.find((m) => m.id === second.id).error,
      "Not deliverable",
    );
    restarted.finish({ done: true, exitCode: 0 });
    const resumedSender = start(a);
    assert.equal(cliCall(resumedSender, command).id, sent.id);
    assert.equal(
      cliCall(resumedSender, ["message", "get", sent.id]).state,
      "received",
    );
    resumedSender.finish({ done: true, exitCode: 0 });
  },
);

test(
  "owner-enabled A delegates to independent B, receives verified diff, and leaves source untouched",
  { timeout: 25000 },
  async (t) => {
    if (process.platform === "win32") return;
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-delegate-"));
    const repo = path.join(temp, "source"),
      state = path.join(temp, "state");
    fs.mkdirSync(repo);
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const exec = (cmd, args, cwd = repo) =>
      require("node:child_process").execFileSync(cmd, args, {
        cwd,
        encoding: "utf8",
      });
    exec("git", ["init", "-q"]);
    fs.writeFileSync(path.join(repo, "base.txt"), "base");
    exec("git", ["add", "base.txt"]);
    exec("git", [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "base",
    ]);
    const base = exec("git", ["rev-parse", "HEAD"]).trim();
    fs.writeFileSync(path.join(repo, "base.txt"), "user unsaved change");
    const env = {
      ...process.env,
      UWA_STATE_DIR: state,
      PATH: temp + path.delimiter + process.env.PATH,
    };
    const call = (args, status = 0) => {
      const r = spawnSync(process.execPath, [cli, ...args], {
        env,
        encoding: "utf8",
        timeout: 18000,
        maxBuffer: 4 * 1024 * 1024,
      });
      assert.equal(r.status, status, r.stderr + r.stdout);
      return JSON.parse(r.stdout);
    };
    const a = call([
      "bot",
      "create",
      "--name",
      "Alice",
      "--engine",
      "codex",
      "--role",
      "coordinator",
    ]);
    const b = call([
      "bot",
      "create",
      "--name",
      "Bob",
      "--engine",
      "opencode",
      "--role",
      "developer",
    ]);
    fs.writeFileSync(
      path.join(temp, "opencode"),
      `#!/usr/bin/env node
let prompt=""; process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
 if(prompt.includes("SLOW_WORKER")){setInterval(()=>{},1000);return;}
 const fs=require("node:fs");
 const identity=JSON.parse(require("node:child_process").execFileSync("uwa",["bot","whoami"],{encoding:"utf8"}));
 if(identity.botId!==${JSON.stringify(b.id)}) process.exit(3);
 if(fs.readFileSync("base.txt","utf8")!=="base") process.exit(4);
 fs.writeFileSync("worker.txt","worker delivered");
 console.log(JSON.stringify({type:"text",part:{text:"Worker changed worker.txt"}}));
});`,
      { mode: 0o755 },
    );
    fs.writeFileSync(
      path.join(temp, "codex"),
      `#!/usr/bin/env node
let prompt=""; process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
 const exec=require("node:child_process").execFileSync;
 const cp=require("node:child_process");
 const run=(...args)=>JSON.parse(exec("uwa",args,{encoding:"utf8",timeout:16000}));
 const peer=run("bot","discover").find(b=>b.name==="Bob");
 const check=prompt.includes("FAIL_CHECK")?["node","-e","process.exit(7)"]:["node","-e","if(require('node:fs').readFileSync('worker.txt','utf8')!=='worker delivered')process.exit(5)"];
 const args=["delegate","create",peer.id,"--body",prompt.includes("CANCEL_TASK")?"SLOW_WORKER":"Create worker.txt","--key","work-1","--check-json",JSON.stringify(check)];
 const created=run(...args);
 if(run(...args).id!==created.id)process.exit(2);
 const unauthorized=cp.spawnSync("uwa",["delegate","create",peer.id,"--body","Not authorized","--key","wrong-check","--check-json",JSON.stringify(["node","-e","process.exit(0)"])],{encoding:"utf8"});
 if(unauthorized.status!==1)process.exit(8);
 if(prompt.includes("CANCEL_TASK")){
   const until=Date.now()+10000;
   while(!run("delegate","get",created.id).childTaskId && Date.now()<until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,50);
   if(!run("delegate","get",created.id).childTaskId)process.exit(9);
   run("delegate","cancel",created.id);
 }
 const waited=cp.spawnSync("uwa",["delegate","wait",created.id],{encoding:"utf8",timeout:16000});
 const result=JSON.parse(waited.stdout);
 if((waited.status===0)!==(result.state==="completed"))process.exit(5);
 console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:JSON.stringify(result)}}));
});`,
      { mode: 0o755 },
    );
    const start = ["bot", "start", a.id, "--root", repo, "--prompt"];
    const check = JSON.stringify([
      "node",
      "-e",
      "if(require('node:fs').readFileSync('worker.txt','utf8')!=='worker delivered')process.exit(5)",
    ]);
    const result = call([
      ...start,
      "Coordinate a development task",
      "--allow-delegation",
      "--verify-json",
      check,
    ]);
    const delivery = JSON.parse(result.reply);
    assert.equal(delivery.state, "completed");
    assert.equal(delivery.senderId, a.id);
    assert.equal(delivery.recipientId, b.id);
    assert.equal(delivery.result.base, base);
    assert.equal(delivery.result.head, base);
    assert.equal(delivery.result.checkExitCode, 0);
    assert.match(delivery.result.diff, /worker delivered/);
    assert.equal(delivery.result.diffSha256.length, 64);
    assert.equal(delivery.result.workerExitCode, 0);
    assert.equal(
      fs.readFileSync(path.join(repo, "base.txt"), "utf8"),
      "user unsaved change",
    );
    assert.equal(fs.existsSync(path.join(repo, "worker.txt")), false);
    assert.equal(call(["delegate", "list"]).length, 1);
    const events = call(["delegate", "events", delivery.id]);
    assert.deepEqual(
      events.map((e) => e.state),
      ["queued", "running", "running", "completed"],
    );
    assert.equal(events[2].childTaskId, delivery.childTaskId);
    const waiters = call(["delegate", "waiters"]);
    assert.equal(waiters[0].delegationId, delivery.id);
    assert.equal(waiters[0].state, "observed");
    const denied = call([...start, "Without permission"], 1);
    assert.equal(denied.state, "failed");
    const failed = JSON.parse(
      call([
        ...start,
        "FAIL_CHECK",
        "--allow-delegation",
        "--verify-json",
        JSON.stringify(["node", "-e", "process.exit(7)"]),
      ]).reply,
    );
    assert.equal(failed.state, "failed");
    assert.equal(failed.result.checkExitCode, 7);
    assert.match(failed.error, /Verification failed/);
    const stopped = JSON.parse(
      call([
        ...start,
        "CANCEL_TASK",
        "--allow-delegation",
        "--verify-json",
        check,
      ]).reply,
    );
    assert.equal(stopped.state, "cancelled");
    // The inbox consumes the same durable owner/CLI records, not provider text.
    const { executionTree } = await import("../task-tree.js");
    const receipts = call(["delegate", "list"]);
    const taskRows = call(["task", "list"]);
    const names = new Map([[a.id, a.name], [b.id, b.name]]);
    const tree=executionTree(taskRows, receipts, names);
    for (const recorded of [delivery, failed, stopped]) {
      const root=tree.find(r=>r.id===recorded.parentTaskId);
      assert(root);
      assert.equal(root.task.botId,a.id);
      const child=root.children.find(c=>c.receipt.id===recorded.id);
      assert.equal(child.receipt.recipientId,b.id);
      assert.equal(child.receipt.state,recorded.state);
      assert.equal(child.task.id,recorded.childTaskId);
      assert(!tree.some(r=>r.id===child.task.id));
      assert(executionTree(taskRows,receipts,names,recorded.id).some(r=>r.id===root.id));
    }
    assert.equal(executionTree(taskRows, receipts, names, "SLOW_WORKER")[0].id, stopped.parentTaskId);
    assert.equal(call(["task", "get", stopped.childTaskId]).state, "cancelled");
    assert.ok(
      call(["delegate", "events", stopped.id]).some(
        (e) => e.state === "cancelling",
      ),
    );
  },
);

test(
  "wait relation and event history survive a stale parent lease without replay",
  { timeout: 10000 },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-events-"));
    const prior = process.env.UWA_STATE_DIR;
    process.env.UWA_STATE_DIR = path.join(temp, "state");
    const { trackedRun } = require("../service.cjs");
    const a = service("bot.create", { name: "A", agent: "codex" });
    const b = service("bot.create", { name: "B", agent: "opencode" });
    let token,
      finish,
      launchCount = 0;
    const checkArgv = ["node", "--version"];
    const parent = trackedRun(
      {
        botId: a.id,
        agent: a.agent,
        root: temp,
        sessionId:"stale-attempt-session",
        requestKey:"chat-queue:stale-attempt",
        allowDelegation: true,
        delegationCheck: checkArgv,
      },
      () => {},
      (q, emit) => {
        launchCount++;
        token = q.serviceCredential;
        finish = emit;
        return { kill() {} };
      },
    );
    t.after(() => {
      finish({ done: true, exitCode: 1, error: "stale test cleanup" });
      if (prior === undefined) delete process.env.UWA_STATE_DIR;
      else process.env.UWA_STATE_DIR = prior;
      fs.rmSync(temp, { recursive: true, force: true });
    });
    const context = { credential: token };
    const queued = service(
      "delegate.create",
      { recipientId: b.id, body: "Do work", key: "first", checkArgv },
      context,
    );
    assert.equal(
      service("delegate.wait", { id: queued.id }, context).state,
      "queued",
    );
    assert.equal(service("delegate.waiters", {}, context)[0].state, "waiting");
    const other = service(
      "delegate.create",
      {
        recipientId: b.id,
        body: "Cancel queued",
        key: "queued-cancel",
        checkArgv,
      },
      context,
    );
    assert.equal(
      service("delegate.cancel", { id: other.id }, context).state,
      "cancelled",
    );
    const retry = service(
      "delegate.retry",
      { id: other.id, key: "retry-cancel" },
      context,
    );
    assert.equal(retry.retryOf, other.id);
    assert.equal(
      service("delegate.retry", { id: other.id, key: "retry-cancel" }, context)
        .id,
      retry.id,
    );
    service("delegate.cancel", { id: retry.id }, context);
    // Simulate a dead executor's lease at the durable DB boundary, then open a new CLI process.
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(
      path.join(process.env.UWA_STATE_DIR, "state.sqlite"),
    );
    db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(parent.id);
    db.close();
    const call = (args) => {
      const r = spawnSync(process.execPath, [cli, ...args], {
        env: process.env,
        encoding: "utf8",
      });
      assert.equal(r.status, 0, r.stderr + r.stdout);
      return JSON.parse(r.stdout);
    };
    assert.equal(call(["delegate", "get", queued.id]).state, "unknown");
    const scope={requestKey:"chat-queue:stale-attempt",botId:a.id,sessionId:"stale-attempt-session",root:temp};
    for(let i=0;i<2;i++){
      const receipt=service("task.request",scope);
      assert.equal(receipt.task.id,parent.id);assert.equal(receipt.task.state,"unknown");
    }
    assert.throws(()=>service("task.request",{...scope,botId:b.id}),/scope mismatch/);
    assert.equal(launchCount,1);
    const events = call(["delegate", "events", queued.id]);
    assert.deepEqual(
      events.map((e) => e.state),
      ["queued", "unknown"],
    );
    const waiters = call(["delegate", "waiters"]);
    assert.equal(waiters[0].parentTaskId, parent.id);
    assert.equal(waiters[0].state, "ready");
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(launchCount, 1);
    assert.equal(call(["delegate", "get", queued.id]).state, "unknown");
    finish({ done: true, exitCode: 0 });
    assert.equal(call(["task", "get", parent.id]).state, "failed");
    const history=service("task.stateHistory",{id:parent.id,botId:a.id,sessionId:scope.sessionId,root:temp});
    assert.deepEqual(history.events.map(e=>e.state),["running","unknown","running","failed"]);
    assert.deepEqual(history.events.map(e=>e.fromState),[null,"running","unknown","running"]);
    assert.equal(launchCount,1);assert.equal(history.completeHistory,true);
  },
);

test("task state history is additive, paginated and does not fabricate legacy admission",(t)=>{
  const {DatabaseSync}=require("node:sqlite");
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-audit-legacy-"));
  const prior=process.env.UWA_STATE_DIR;
  function legacyDb(folder,sealed){
    fs.mkdirSync(folder,{mode:0o700});
    const file=path.join(folder,"state.sqlite");fs.closeSync(fs.openSync(file,"wx",0o600));
    const db=new DatabaseSync(file);
    db.exec(`CREATE TABLE tasks (id TEXT PRIMARY KEY, botId TEXT, agent TEXT NOT NULL, origin TEXT NOT NULL,
      root TEXT NOT NULL, target TEXT, sessionId TEXT, providerSession TEXT,
      state TEXT NOT NULL, started INTEGER NOT NULL, updated INTEGER NOT NULL, exitCode INTEGER,error TEXT);
      CREATE TABLE delegation_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, delegationId TEXT NOT NULL, parentTaskId TEXT NOT NULL,
        state TEXT NOT NULL, childTaskId TEXT, time INTEGER NOT NULL);`);
    const at=Date.now();db.prepare("INSERT INTO tasks(id,botId,agent,origin,root,sessionId,state,started,updated) VALUES(?,?,?,?,?,?,?,?,?)")
      .run("legacy-task","legacy-bot","opencode","desktop",temp,"legacy-session","running",at,at);
    if(sealed)db.exec(`CREATE TABLE maintenance_epochs(id TEXT PRIMARY KEY,state TEXT NOT NULL);INSERT INTO maintenance_epochs VALUES('old-seal','sealed')`);
    db.close();return file;
  }
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const scope={id:"legacy-task",botId:"legacy-bot",sessionId:"legacy-session",root:temp};
  const sealed=path.join(temp,"sealed");const oldSealed=legacyDb(sealed,true);process.env.UWA_STATE_DIR=sealed;
  const sealedView=service("task.stateHistory",scope);
  assert.equal(sealedView.available,false);assert.equal(sealedView.completeHistory,false);assert.deepEqual(sealedView.events,[]);
  const readOnly=new DatabaseSync(oldSealed,{readOnly:true});
  assert.equal(readOnly.prepare("SELECT 1 AS found FROM sqlite_master WHERE name='task_state_events'").get(),undefined);readOnly.close();
  const open=path.join(temp,"open");const old=legacyDb(open,false);process.env.UWA_STATE_DIR=open;
  const history=()=>service("task.stateHistory",scope);
  assert.equal(history().available,true);assert.equal(history().completeHistory,false);assert.deepEqual(history().events,[]);
  const db=new DatabaseSync(old);
  db.prepare("INSERT INTO tasks(id,botId,agent,origin,root,target,sessionId,state,started,updated) VALUES(?,?,?,?,?,?,?,?,?,?)")
    .run("remote-fixture",scope.botId,"opencode","desktop",temp,"ssh-fixture",scope.sessionId,"completed",Date.now(),Date.now());
  assert.throws(()=>service("task.stateHistory",{...scope,id:"remote-fixture"}),/scope mismatch/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM task_state_events WHERE taskId='remote-fixture'").get().n,0);
  db.exec("BEGIN IMMEDIATE;UPDATE tasks SET state='unknown' WHERE id='legacy-task';ROLLBACK;");
  assert.deepEqual(history().events,[]);assert.equal(history().currentState,"running");
  // A heartbeat write alone is not a state transition. Expiry is an actual
  // observation by the service; the unknown event remains after later changes.
  db.exec("UPDATE tasks SET updated=0 WHERE id='legacy-task'");
  const expired=history();assert.equal(expired.currentState,"unknown");assert.equal(expired.completeHistory,false);
  assert.deepEqual(expired.events.map(e=>[e.fromState,e.state]),[["running","unknown"]]);
  // Pagination stress of actual SQLite transitions in this disposable record,
  // not fabricated production history or provider/side-effect evidence.
  const change=db.prepare("UPDATE tasks SET state=?,updated=? WHERE id='legacy-task'");
  db.exec("BEGIN IMMEDIATE");for(let i=0;i<55;i++)change.run(i%2?"unknown":"running",Date.now());db.exec("COMMIT");db.close();
  const latest=service("task.stateHistory",{...scope,limit:50});
  assert.equal(latest.events.length,50);assert.equal(latest.hasEarlier,true);
  const earlier=service("task.stateHistory",{...scope,limit:50,before:latest.nextBefore});
  assert.equal(earlier.events.length,6);assert.equal(earlier.hasEarlier,false);
  const all=[...earlier.events,...latest.events];assert.equal(all.length,56);
  assert(all.every((e,i)=>i===0||e.seq>all[i-1].seq));
  assert.deepEqual(service("task.stateHistory",{...scope,limit:50}),latest);
  assert.equal(latest.completeHistory,false);assert.equal(all[0].fromState,"running");
});

test(
  "delegation budget and verification timeout cannot be reported as verified",
  { timeout: 10000 },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-deadline-"));
    const repo = path.join(temp, "repo");
    fs.mkdirSync(repo);
    const prior = process.env.UWA_STATE_DIR;
    process.env.UWA_STATE_DIR = path.join(temp, "state");
    t.after(() => {
      if (prior === undefined) delete process.env.UWA_STATE_DIR;
      else process.env.UWA_STATE_DIR = prior;
      fs.rmSync(temp, { recursive: true, force: true });
    });
    const exec = (args) =>
      require("node:child_process").execFileSync("git", args, {
        cwd: repo,
        encoding: "utf8",
      });
    exec(["init", "-q"]);
    fs.writeFileSync(path.join(repo, "base"), "base");
    exec(["add", "base"]);
    exec([
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "-qm",
      "base",
    ]);
    const { execute } = require("../delegations.cjs");
    const bot = { id: "b", name: "B", agent: "codex" };
    let outcome;
    const record = {
      id: "budget-test",
      recipientId: bot.id,
      body: "work",
      checkArgv: ["node", "--version"],
    };
    const api = {
      getBot: () => bot,
      start: (q, emit) => ({
        id: "worker",
        kill() {
          emit({ done: true, error: "killed" });
        },
      }),
      record: (id, result, error, childTaskId, state) => {
        if (result || error) outcome = { result, error, state };
      },
    };
    await execute(record, { root: repo }, api, { totalMs: 300 }).done;
    assert.match(outcome.error, /budget/);
    assert.equal(outcome.state, "failed");
    outcome = null;
    const slow = {
      ...record,
      id: "check-timeout",
      checkArgv: [process.execPath, "-e", "setTimeout(()=>{},2000)"],
    };
    const api2 = {
      ...api,
      start: (q, emit) => {
        fs.writeFileSync(path.join(q.root, "edited"), "edit");
        queueMicrotask(() => emit({ done: true, exitCode: 0 }));
        return { id: "worker", kill() {} };
      },
    };
    await execute(slow, { root: repo }, api2, { totalMs: 5000, checkMs: 100 })
      .done;
    assert.equal(outcome.state, "unknown");
    assert.equal(outcome.result.checkExitCode, null);
    assert.equal(fs.existsSync(path.join(repo, "edited")), false);
  },
);

test(
  "headless daemon survives CLI exit and exposes durable cursor-based task logs",
  { timeout: 20000 },
  async (t) => {
    if (process.platform === "win32") return;
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-daemon-"));
    const repo = path.join(temp, "repo"),
      state = path.join(temp, "state");
    fs.mkdirSync(repo);
    const env = {
      ...process.env,
      UWA_STATE_DIR: state,
      PATH: temp + path.delimiter + process.env.PATH,
    };
    const call = (args, status = 0) => {
      const r = spawnSync(process.execPath, [cli, ...args], {
        env,
        encoding: "utf8",
        timeout: 10000,
      });
      assert.equal(r.status, status, r.stderr + r.stdout);
      return JSON.parse(r.stdout);
    };
    t.after(async () => {
      try {
        fs.writeFileSync(path.join(repo,"daemon-release"),"go");
        const deadline=Date.now()+5000;
        while(call(["service","status"]).active&&Date.now()<deadline)await new Promise(r=>setTimeout(r,50));
        call(["service", "stop"]);
      } catch {}
      fs.rmSync(temp, { recursive: true, force: true });
    });
    fs.writeFileSync(
      path.join(temp, "opencode"),
      `#!/usr/bin/env node
process.stdin.resume();process.stdin.on("end",()=>{
  console.log(JSON.stringify({type:"text",sessionID:"daemon-session",part:{text:"start"}}));
  const fs=require("node:fs"),hold=setInterval(()=>{if(fs.existsSync("daemon-release")){clearInterval(hold);fs.writeFileSync("daemon-result","done");console.log(JSON.stringify({type:"text",part:{text:"finish"}}));}},25);
});
`,
      { mode: 0o755 },
    );
    const first = call(["service", "start"]);
    assert.equal(first.pid, call(["service", "start"]).pid);
    assert.equal(call(["service", "status"]).active, 0);
    const bot = call([
      "bot",
      "create",
      "--name",
      "DaemonBot",
      "--engine",
      "opencode",
    ]);
    const run = call([
      "bot",
      "start",
      bot.id,
      "--root",
      repo,
      "--prompt",
      "Do work",
      "--background",
    ]);
    assert.equal(run.state, "running");
    assert.equal(call(["service", "status"]).active, 1);
    assert.match(call(["service", "stop"], 1).error, /active tasks/);
    const firstPage = call(["task", "events", run.id]);
    assert.equal(firstPage.task.id, run.id);
    fs.writeFileSync(path.join(repo,"daemon-release"),"go");
    let finished;
    for (let i = 0; i < 50; i++) {
      finished = call(["task", "get", run.id]);
      if (finished.state === "completed") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(finished.state, "completed");
    assert.equal(
      fs.readFileSync(path.join(repo, "daemon-result"), "utf8"),
      "done",
    );
    // Re-open after the original CLI process exited; query the same task and cursor.
    const final = call([
      "task",
      "events",
      run.id,
      "--after",
      String(firstPage.nextCursor),
    ]);
    const events = [...firstPage.events, ...final.events];
    assert.equal(new Set(events.map((e) => e.seq)).size, events.length);
    assert.ok(events.some((e) => e.event.text === "start"));
    assert.ok(events.some((e) => e.event.text === "finish"));
    assert.ok(events.some((e) => e.event.done === true));
    const descriptor = JSON.parse(
      fs.readFileSync(path.join(state, "daemon.json"), "utf8"),
    );
    const rejection = await new Promise((resolve, reject) => {
      const socket = require("node:net").createConnection({
        host: "127.0.0.1",
        port: descriptor.port,
      });
      let data = "";
      socket.setEncoding("utf8");
      socket.on("connect", () =>
        socket.write(JSON.stringify({ token: "bad", method: "status" }) + "\n"),
      );
      socket.on("data", (s) => (data += s));
      socket.on("end", () => resolve(JSON.parse(data)));
      socket.on("error", reject);
    });
    assert.match(rejection.error, /authentication denied/);
    assert.equal(call(["service", "stop"]).stopped, true);
    for (
      let i = 0;
      i < 20 && fs.existsSync(path.join(state, "daemon.json"));
      i++
    )
      await new Promise((r) => setTimeout(r, 100));
    assert.equal(fs.existsSync(path.join(state, "daemon.json")), false);
  },
);

test("remote worker reservations remain idempotent when execution becomes unknown", (t) => {
  const temp = fs.mkdtempSync(
    path.join(os.tmpdir(), "uwa-worker-reservation-"),
  );
  const old = process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR = path.join(temp, "state");
  t.after(() => {
    if (old === undefined) delete process.env.UWA_STATE_DIR;
    else process.env.UWA_STATE_DIR = old;
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const bot = service("bot.create", {
    name: "RemoteWorker",
    agent: "opencode",
  });
  const q = {
    id: "request-fixture",
    recipientId: bot.id,
    // The remote worker contract uses POSIX paths even on a Windows client.
    root: "/fixture/project",
    base: "a".repeat(40),
    body: "work",
    checkArgv: ["node", "--version"],
  };
  assert.equal(service("worker.reserve", q).fresh, true);
  assert.equal(service("worker.reserve", q).fresh, false);
  assert.throws(
    () => service("worker.reserve", { ...q, body: "different" }),
    /different request/,
  );
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(
    path.join(process.env.UWA_STATE_DIR, "state.sqlite"),
  );
  db.prepare("UPDATE worker_jobs SET updated=0 WHERE id=?").run(q.id);
  db.close();
  assert.equal(service("worker.get", { id: q.id }).state, "unknown");
  const retry = service("worker.reserve", q);
  assert.equal(retry.fresh, false);
  assert.equal(retry.job.state, "unknown");
  assert.throws(
    () => service("worker.reserve", q, { credential: "nope" }),
    /credential/,
  );
});

test("node workspace keys bind the observed node, canonical root and Git revision", (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-node-workspace-"));
  const old = process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR = path.join(temp, "state");
  t.after(() => {
    if (old === undefined) delete process.env.UWA_STATE_DIR;
    else process.env.UWA_STATE_DIR = old;
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, "repo");
  fs.mkdirSync(root);
  const git = (...args) => {
    const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init");
  fs.writeFileSync(path.join(root, "text"), "hello");
  git("add", "text");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-m",
    "initial",
  );
  const {
    workspaceInfo,
    workspaceRead,
    workspaceStatus,
    workspaceKey,
    revisionKey,
  } = require("../nodes.cjs");
  const w = workspaceInfo(root);
  assert.equal(w.base, git("rev-parse", "HEAD"));
  assert.equal(w.workspaceKey, workspaceKey(w.nodeId, w.root));
  assert.notEqual(w.workspaceKey, workspaceKey("another-node", w.root));
  assert.notEqual(w.revisionKey, revisionKey(w.nodeId, w.root, "0".repeat(40)));
  assert.equal(workspaceRead(root, w.base, "text").body, "hello");
  assert.equal(workspaceStatus(root, w.base).status, "");
  assert.throws(
    () => workspaceRead(root, "0".repeat(40), "text"),
    /base changed/,
  );
  if (process.platform !== "win32") {
    fs.writeFileSync(path.join(temp, "outside"), "private");
    fs.symlinkSync(path.join(temp, "outside"), path.join(root, "outside"));
    assert.throws(
      () => workspaceRead(root, w.base, "outside"),
      /outside pinned workspace/,
    );
  }
});

test("automatic Bot inbox wakes an idle peer, queues busy peers, returns durable results and isolates workspaces", { timeout: 45_000 }, async (t) => {
  if (process.platform === "win32") return; // UNIX fake provider executable.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-auto-inbox-"));
  const root = path.join(temp, "repo"), other = path.join(temp, "other"), state = path.join(temp, "state");
  fs.mkdirSync(root); fs.mkdirSync(other);
  const env = { ...process.env, UWA_STATE_DIR: state, PATH: temp + path.delimiter + process.env.PATH };
  const call = (args, status = 0, extra = {}) => {
    const r = spawnSync(process.execPath, [cli,...args], { env:{...env,...extra},encoding:"utf8",timeout:20_000 });
    assert.equal(r.status,status,r.stdout+r.stderr);
    return JSON.parse(r.stdout);
  };
  t.after(async() => {
    try {
      // Release only this disposable fixture's held provider even if a prior
      // assertion failed. Stop any remaining fixture tasks before teardown.
      fs.writeFileSync(path.join(root,"release-busy"),"go");
      const deadline=Date.now()+6000;
      const cleanupCall=args=>spawnSync(process.execPath,[cli,...args],{env,encoding:"utf8",timeout:Math.max(100,Math.min(2000,deadline-Date.now()))});
      const listed=cleanupCall(["task","list"]);
      if(listed.status===0)for(const task of JSON.parse(listed.stdout).filter(x=>["running","cancelling"].includes(x.state)))
        if(Date.now()<deadline)cleanupCall(["bot","stop",task.id]);
      while(Date.now()<deadline){
        if(cleanupCall(["service","stop"]).status===0)break;
        await new Promise(r=>setTimeout(r,100));
      }
    }catch{}finally{fs.rmSync(temp,{recursive:true,force:true});}
  });
  const a=call(["bot","create","--name","Luna","--engine","opencode","--inbox-root",root]);
  const b=call(["bot","create","--name","Pico","--engine","opencode","--inbox-root",root,"--inbox-model","fixture/model"]);
  const c=call(["bot","create","--name","Other","--engine","opencode","--inbox-root",other]);
  const manual=call(["bot","create","--name","Manual","--engine","opencode","--inbox-root","off"]);
  env.FIXTURE_PEER=b.id; env.FIXTURE_OTHER=c.id; env.FIXTURE_MANUAL=manual.id;
  fs.writeFileSync(path.join(temp,"opencode"), `#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process");
let p=""; process.stdin.setEncoding("utf8").on("data",c=>p+=c).on("end",()=>{
  const reply=text=>console.log(JSON.stringify({type:"text",part:{text}}));
  const uwa=(...args)=>JSON.parse(cp.execFileSync("uwa",args,{encoding:"utf8"}));
  const send=(id,body,key)=>uwa("message","send",id,"--body",body,"--key",key);
  if(p.includes("SEND_IDLE")){
    const m=send(process.env.FIXTURE_PEER,"PAYLOAD:first","first-once");
    const again=send(process.env.FIXTURE_PEER,"PAYLOAD:first","first-once");
    if(m.id!==again.id)throw Error("duplicate request");
    reply(JSON.stringify(uwa("message","wait",m.id)));
  } else if(p.includes("SEND_PAIR")){
    const one=send(process.env.FIXTURE_PEER,"PAYLOAD:second","pair-1");
    const two=send(process.env.FIXTURE_PEER,"PAYLOAD:third","pair-2");
    reply(JSON.stringify([uwa("message","wait",one.id),uwa("message","wait",two.id)]));
  } else if(p.includes("SEND_FAILURE")){
    const sent=send(process.env.FIXTURE_PEER,"PAYLOAD:fail","fail-one");
    const result=cp.spawnSync("uwa",["message","wait",sent.id],{encoding:"utf8"});
    if(result.status!==1||JSON.parse(result.stdout).state!=="failed")throw Error("receiver failure hidden");
    reply(result.stdout);
  } else if(p.includes("SEND_DENIED")){
    const denied=cp.spawnSync("uwa",["message","send",process.env.FIXTURE_OTHER,"--body","denied","--key","bad-root"],{encoding:"utf8"});
    if(denied.status!==1)throw Error("cross-root accepted");
    reply(denied.stdout);
    const m=send(process.env.FIXTURE_MANUAL,"manual request","manual-1");
    reply(JSON.stringify(m));
  } else if(p.includes("READ_DENIED")){
    const denied=cp.spawnSync("uwa",["message","get",process.env.FIXTURE_READ_ID],{encoding:"utf8"});
    if(denied.status!==1)throw Error("cross-root read accepted");
    if(uwa("message","list").length!==0)throw Error("foreign list visible");
    reply(denied.stdout);
  } else if(p.includes("BUSY_FIXTURE")&&!p.includes("sent message")){
    fs.appendFileSync("order.txt","busy-start\\n");
    const deadline=Date.now()+30000;
    const timer=setInterval(()=>{
      if(!fs.existsSync("release-busy")){if(Date.now()>deadline){clearInterval(timer);throw Error("fixture busy release timed out");}return;}
      clearInterval(timer);fs.appendFileSync("order.txt","busy-end\\n");reply("busy-done");
    },40);
  } else {
    const payload=[...p.matchAll(/PAYLOAD:(\\w+)/g)].at(-1)?.[1];
    if(!payload)throw Error("unexpected fixture prompt "+p);
    if(!process.argv.includes("fixture/model"))throw Error("receiver model not preserved");
    fs.appendFileSync("order.txt",payload+"\\n");
    if(payload==="fail"){console.error("fixture simulated provider failure");process.exitCode=4;return;}
    const who=uwa("bot","whoami");
    if(who.botId!==process.env.FIXTURE_PEER)throw Error("wrong receiver credential");
    reply("Pico completed "+payload);
  }
});
`,{mode:0o755});
  const start=(bot,prompt,key)=>call(["bot","start",bot.id,"--root",root,"--prompt",prompt,"--background","--key",key]);
  async function wait(predicate){
    for(let i=0;i<150;i++){
      const v=predicate(); if(v)return v;
      await new Promise(r=>setTimeout(r,100));
    }
    throw Error("timed out waiting for inbox: "+JSON.stringify(call(["message","list"])));
  }
  const primary=call(["session","primary",b.id,"--root",root]);
  assert.equal(call(["session","primary",b.id,"--root",root]).id,primary.id);
  assert.notEqual(call(["session","primary",b.id,"--root",other]).id,primary.id);
  const first=start(a,"SEND_IDLE","sender-idle");
  await wait(()=>call(["task","get",first.id]).state==="completed");
  const [receipt]=call(["message","list"]);
  assert.equal(receipt.state,"completed");
  assert.equal(receipt.result,"Pico completed first");
  assert.equal(receipt.root,fs.realpathSync(root));
  assert.equal(receipt.senderTaskId,first.id);
  assert.equal(receipt.primarySessionId,primary.id);
  assert.equal(call(["task","get",receipt.taskId]).botId,b.id);
  assert.equal(call(["task","get",receipt.taskId]).origin,"bot-inbox");
  assert.equal(call(["task","get",receipt.taskId]).sessionId,primary.id);
  assert.equal(call(["session","primary",b.id,"--root",root]).messages[0].result,"Pico completed first");
  assert.equal(call(["task","list"]).filter(t=>t.botId===b.id).length,1);
  assert.equal(fs.readFileSync(path.join(root,"order.txt"),"utf8"),"first\n");
  const busy=call(["bot","start",b.id,"--root",root,"--primary","--prompt","BUSY_FIXTURE","--background","--key","busy"]);
  assert.equal(busy.sessionId,primary.id);
  await wait(()=>fs.readFileSync(path.join(root,"order.txt"),"utf8").includes("busy-start"));
  const pair=start(a,"SEND_PAIR","sender-pair");
  await wait(()=>{
    const queued=call(["message","list"]).filter(m=>m.requestKey.startsWith("pair-"));
    return queued.length===2 && queued.every(m=>m.state==="pending" && m.delivery==="queued");
  });
  assert.equal(call(["task","get",busy.id]).state,"running");
  // The genuine provider remains busy until both pending receipts and its
  // running state are observed; do not rely on a 2.3s scheduling window.
  fs.writeFileSync(path.join(root,"release-busy"),"go");
  await wait(()=>call(["task","get",pair.id]).state==="completed");
  const receipts=call(["message","list"]);
  assert.deepEqual(receipts.map(m=>m.result),["Pico completed first","Pico completed second","Pico completed third"]);
  assert(receipts.every(m=>call(["task","get",m.taskId]).sessionId===primary.id));
  assert.deepEqual(call(["session","primary",b.id,"--root",root]).messages.map(m=>m.id),receipts.map(m=>m.id));
  assert.equal(call(["session","primary",b.id,"--root",other]).messages.length,0);
  assert.equal(fs.readFileSync(path.join(root,"order.txt"),"utf8"),"first\nbusy-start\nbusy-end\nsecond\nthird\n");
  const denied=start(a,"SEND_DENIED","sender-denied");
  await wait(()=>call(["task","get",denied.id]).state==="completed");
  const manualRow=call(["message","list"]).find(m=>m.recipientId===manual.id);
  assert.equal(manualRow.state,"pending"); assert.equal(manualRow.delivery,"manual");
  assert(!call(["message","list"]).some(m=>m.recipientId===c.id));
  assert.equal(call(["task","list"]).filter(t=>t.botId===c.id||t.botId===manual.id).length,0);
  call(["bot","start",a.id,"--root",other,"--prompt","READ_DENIED"],0,{FIXTURE_READ_ID:receipt.id});
  const failure=start(a,"SEND_FAILURE","sender-failure");
  await wait(()=>call(["task","get",failure.id]).state==="completed");
  const failed=call(["message","list"]).find(m=>m.requestKey==="fail-one");
  assert.equal(failed.state,"failed");assert.match(failed.error,/exit code 4/);
  assert.equal(call(["task","get",failed.taskId]).exitCode,4);
  assert.equal(call(["message","dismiss",manualRow.id]).state,"failed");
  assert.equal(call(["message","dismiss",manualRow.id]).error,"Owner dismissed without execution");
  const before=call(["task","list"]).length;
  call(["service","stop"]);
  call(["service","start"]);
  await new Promise(r=>setTimeout(r,1000));
  assert.equal(call(["task","list"]).length,before);
  assert.equal(call(["message","get",receipt.id]).result,"Pico completed first");
  assert.equal(call(["session","primary",b.id,"--root",root]).id,primary.id);
  assert.equal(call(["message","list"]).filter(m=>m.state==="completed").length,3);
  assert.equal(call(["bot","update",b.id,"--inbox-root","off"]).inboxRoot,null);
});

test("inbox default migration preserves opt-out and expired automatic executions require reconciliation", async (t)=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-auto-inbox-lease-")), prior=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const {trackedRun}=require("../service.cjs"), {DatabaseSync}=require("node:sqlite");
  const a=service("bot.create",{name:"A",agent:"opencode"}), b=service("bot.create",{name:"B",agent:"opencode",model:"fixture/default"});
  const configured=service("bot.inboxDefault",{id:b.id,root:temp});
  assert.equal(configured.inboxRoot,fs.realpathSync(temp));
  let credential,finishA,finishB;
  trackedRun({botId:a.id,agent:a.agent,root:temp},()=>{},(q,emit)=>{credential=q.serviceCredential;finishA=emit;return {kill(){}};});
  const row=service("message.send",{recipientId:b.id,body:"hello",key:"lease"},{credential});
  const remote=service("bot.create",{name:"Remote",agent:"opencode",remote:{
    target:"fixture-host",botId:"remote-bot",nodeId:"remote-node",root:"/remote/repo",base:"a".repeat(40)
  }});
  assert.throws(()=>service("message.send",{recipientId:remote.id,body:"remote work",key:"remote"},{credential}),/Remote inbox delivery is not supported/);
  const legacyDb=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"));
  legacyDb.prepare("INSERT INTO messages VALUES (?,?,?,?,?,?,?,?,?)").run("legacy-id",a.id,b.id,"legacy-key","old body","pending",1,1,null);
  legacyDb.close();
  assert.equal(service("message.get",{id:"legacy-id"}).delivery,"manual");
  assert.throws(()=>service("message.get",{id:"legacy-id"},{credential}),/access denied/);
  assert.equal(service("message.dismiss",{id:"legacy-id"}).state,"failed");
  assert.equal(service("inbox.next").model,"fixture/default");
  service("bot.update",{id:b.id,inboxModel:"fixture/inbox"});
  const q=service("inbox.next");
  assert.equal(q.model,"fixture/inbox");
  const running=trackedRun(q,()=>{},(_,emit)=>{finishB=emit;return {kill(){}};});
  finishA({done:true,exitCode:0});
  const db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"));
  db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(running.id);db.close();
  assert.equal(service("message.get",{id:row.id}).state,"unknown");
  assert.equal(service("inbox.next"),null);
  assert.throws(()=>trackedRun(q,()=>{},()=>{throw Error("must not replay")}),/busy|changed/);
  finishB({done:true,error:"fixture interrupted"});
  service("bot.update",{id:b.id,inboxRoot:null});
  assert.equal(service("bot.inboxDefault",{id:b.id,root:temp}).inboxRoot,null);
});

test("primary sessions use immutable node/workspace/Bot scope and authoritative provider continuation", t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-primary-")), prior=process.env.UWA_STATE_DIR;
  const root=path.join(temp,"project"), other=path.join(temp,"other");fs.mkdirSync(root);fs.mkdirSync(other);
  process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const {trackedRun}=require("../service.cjs");
  const a=service("bot.create",{name:"A",agent:"opencode",inboxRoot:root});
  const b=service("bot.create",{name:"B",agent:"opencode"});
  const primary=service("primary.ensure",{botId:a.id,root});
  assert.deepEqual(service("primary.verify",{id:primary.id,botId:a.id,root},{expectedNode:primary.nodeId}),primary);
  assert.throws(()=>service("primary.read",{botId:a.id,root},{expectedNode:"wrong-node"}),/node identity mismatch/);
  assert.throws(()=>service("primary.verify",{id:primary.id,botId:a.id,root:other},{expectedNode:primary.nodeId}),/identity mismatch/);
  if(process.platform!=="win32"){
    const alias=path.join(temp,"alias");fs.symlinkSync(root,alias);
    assert.equal(service("primary.ensure",{botId:a.id,root:alias}).id,primary.id);
  }
  service("bot.update",{id:a.id,name:"Renamed A"});
  assert.equal(service("primary.ensure",{botId:a.id,root}).id,primary.id);
  assert.notEqual(service("primary.ensure",{botId:b.id,root}).id,primary.id);
  assert.notEqual(service("primary.ensure",{botId:a.id,root:other}).id,primary.id);
  const q={botId:a.id,root,agent:a.agent,sessionId:primary.id,primary:true,prompt:"primary owner prompt"};
  assert.throws(()=>trackedRun({...q,botId:b.id},()=>{},()=>{throw Error("must not run")}),/identity mismatch/);
  assert.throws(()=>trackedRun({...q,expectedNode:"wrong-node"},()=>{},()=>{throw Error("must not run")}),/node identity mismatch/);
  assert.throws(()=>trackedRun({...q,root:other},()=>{},()=>{throw Error("must not run")}),/identity mismatch/);
  assert.throws(()=>trackedRun({...q,sessionId:"missing"},()=>{},()=>{throw Error("must not run")}),/not registered/);
  let finish,credential;
  const first=trackedRun({...q,session:"stale-renderer"},()=>{},(data,emit)=>{
    assert.equal(data.session,undefined);credential=data.serviceCredential;finish=emit;return {kill(){}};
  });
  try {
    assert.throws(()=>service("primary.read",{botId:b.id,root},{credential}),/owner operation/);
    assert.throws(()=>trackedRun(q,()=>{},()=>{throw Error("must not run")}),/busy/);
    finish({session:"provider-primary"});finish({text:"PRIMARY_RESULT"});
  } finally {finish({done:true,exitCode:0});}
  let taskFinish;
  const isolated=trackedRun({botId:a.id,root,agent:a.agent,sessionId:"independent-task",prompt:"ISOLATED_PRIVATE"},()=>{},(data,emit)=>{
    assert.equal(data.session,undefined);taskFinish=emit;return {kill(){}};
  });
  taskFinish({session:"provider-task"});taskFinish({done:true,exitCode:0});
  const second=trackedRun({...q,session:"provider-task"},()=>{},(data,emit)=>{
    assert.equal(data.session,"provider-primary");assert(!data.prompt.includes("ISOLATED_PRIVATE"));
    emit({done:true,exitCode:0});return {kill(){}};
  });
  assert.equal(service("task.get",{id:first.id}).sessionId,primary.id);
  assert.equal(service("task.get",{id:isolated.id}).sessionId,"independent-task");
  assert.equal(service("task.get",{id:second.id}).sessionId,primary.id);
  const view=service("primary.read",{botId:a.id,root});
  assert.equal(view.turns[0].result,"PRIMARY_RESULT");
  const filtered=service("primary.read",{botId:a.id,root,omitTaskIds:[first.id,first.id,null,isolated.id]});
  assert.deepEqual(filtered.turns,[view.turns[1]]);
  assert.deepEqual(service("primary.read",{botId:a.id,root}),view);
  for (const agent of ["codex", "claude", "gemini", "opencode", "codex"]) {
    let received;
    trackedRun({...q,agent,session:"wrong-harness",primaryInput:"continue"},()=>{},(data,emit)=>{
      received=data;
      emit({session:"session-"+agent});emit({text:"reply-"+agent});emit({done:true,exitCode:0});
      return {kill(){}};
    });
    assert.equal(received.session,undefined);
    assert.match(received.prompt,/PRIMARY_RESULT/);
    assert(!received.prompt.includes("ISOLATED_PRIVATE"));
  }
  assert.equal(service("bot.get",{id:a.id}).agent,"opencode");
});

test("remote primary owner queue persists FIFO, exact request identity, stale admission and unknown lease",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-primary-queue-")),prior=process.env.UWA_STATE_DIR;
  const root=path.join(temp,"repo");fs.mkdirSync(root);
  process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>require("node:child_process").execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
  git("init","-q","--initial-branch=main");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","initial");
  const bot=service("bot.create",{name:"Owner Queue",agent:"opencode",inboxRoot:root,model:"fixture/default",inboxModel:"fixture/inbox"});
  const primary=service("primary.ensure",{botId:bot.id,root});
  const binding={nodeId:primary.nodeId,root:fs.realpathSync(root),repoRoot:fs.realpathSync(root),base:git("rev-parse","HEAD"),branch:"main"};
  const scope={id:primary.id,botId:bot.id,binding};
  const enqueue=(key,body,bind=binding)=>service("primary.queueEnqueue",{...scope,binding:bind,key,body});
  const a=enqueue("one","ONE"),b=enqueue("two","TWO"),c=enqueue("three","THREE");
  assert.equal(enqueue("one","ONE").id,a.id);
  assert.throws(()=>enqueue("one","DIFFERENT"),/key reused/);
  assert.equal(service("primary.queueWithdraw",{...scope,queueId:b.id}).state,"withdrawn");
  assert.equal(service("primary.queueWithdraw",{...scope,queueId:b.id}).state,"withdrawn");
  const {trackedRun}=require("../service.cjs");
  const q=service("primary.queueNext");
  assert.equal(q.primaryQueueId,a.id);
  assert.equal(q.model,"fixture/default");
  let finish,credential;
  const run=trackedRun(q,()=>{},(data,emit)=>{finish=emit;credential=data.serviceCredential;return {kill(){}};});
  try{
    assert.equal(service("primary.queueNext"),null);
    assert.throws(()=>service("primary.queueEnqueue",{...scope,key:"foreign",body:"NO"},{credential}),/owner operation/);
    assert.throws(()=>trackedRun(q,()=>{},()=>{throw Error("must not replay")}),/busy|changed/);
    assert.equal(service("primary.desktopView",scope).queue.find(x=>x.id===a.id).taskId,run.id);
  }finally{finish({done:true,error:"fixture failure",exitCode:4});}
  assert(service("primary.desktopView",scope).queuePaused);
  assert.equal(service("primary.queueNext"),null);
  service("primary.queueResume",scope);
  const stale=service("primary.queueNext");
  assert.equal(stale.primaryQueueId,c.id);
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","external");
  assert.throws(()=>trackedRun(stale,()=>{},()=>{throw Error("must not run")}),/changed/);
  assert.equal(service("primary.queueNext"),null);
  const current={...binding,base:git("rev-parse","HEAD")};
  const currentScope={...scope,binding:current};
  assert.equal(service("primary.desktopView",currentScope).queue.find(x=>x.id===c.id).state,"blocked");
  assert.equal(enqueue("three","THREE").id,c.id);
  const rejected=enqueue("stale","NO");
  assert.equal(rejected.state,"rejected");assert.equal(rejected.taskId,null);assert.match(rejected.error,/base or branch changed/);
  assert.equal(enqueue("stale","NO").id,rejected.id);
  assert.throws(()=>enqueue("stale","DIFFERENT"),/key reused/);
  // Restore the old revision in this disposable fixture: a delayed original
  // key must still be a negative receipt, not a new execution.
  git("reset","--hard",binding.base);
  assert.equal(enqueue("stale","NO").state,"rejected");
  git("reset","--hard",current.base);
  assert.throws(()=>service("primary.queueResume",currentScope),/blocked/);
  service("primary.queueWithdraw",{...currentScope,queueId:c.id});
  service("primary.queueResume",currentScope);
  const fresh=enqueue("fresh","FRESH",current);
  let finishFresh;
  const admitted=trackedRun(service("primary.queueNext"),()=>{},(_,emit)=>{finishFresh=emit;return {kill(){}};});
  try{
    const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"));
    db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(admitted.id);db.close();
    const view=service("primary.desktopView",currentScope);
    assert.equal(view.queue.find(x=>x.id===fresh.id).state,"unknown");
    assert(view.queuePaused);assert.equal(service("primary.queueNext"),null);
    assert.throws(()=>service("primary.queueResume",currentScope),/unknown/);
    const owner={expectedNode:current.nodeId,incomingQueueOwner:true,queueConflictOwner:true};
    const verified=service("primary.desktopView",currentScope,owner);
    assert.equal(verified.queue.find(x=>x.id===fresh.id).providerConflict,null);
    assert.equal(view.queue.find(x=>x.id===fresh.id).providerConflict,undefined);
    const forbidden={...currentScope,key:"ssh-conflict:ordinary-unknown",expectedRevision:verified.queueRevision,queueId:fresh.id,taskId:admitted.id,terminalSeq:1,acknowledgedUnknown:true};
    assert.throws(()=>service("primary.queueConflictClose",forbidden),/Verified current Server owner/);
    assert.throws(()=>service("primary.queueConflictClose",forbidden,owner),/terminated provider identity conflict/);
    assert.equal(service("primary.queueConflictReceipt",forbidden,owner),null);
    assert.equal(service("task.get",{id:admitted.id}).state,"unknown");
  }finally{finishFresh({done:true,error:"fixture reconciled",exitCode:4});}
});

test("remote independent task creation and owner queue preserve one primary and isolated provider context",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-remote-task-")),prior=process.env.UWA_STATE_DIR;
  const root=path.join(temp,"repo");fs.mkdirSync(root);
  process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>require("node:child_process").execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  const commit=()=>git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture");
  git("init","-q","--initial-branch=main");commit();
  const bot=service("bot.create",{name:"Task Context",agent:"opencode",inboxRoot:root});
  const main=service("primary.ensure",{botId:bot.id,root});
  const binding={nodeId:main.nodeId,root:fs.realpathSync(root),repoRoot:fs.realpathSync(root),base:git("rev-parse","HEAD"),branch:"main"};
  const scope={id:main.id,botId:bot.id,binding};
  const create=(key,b=binding)=>service("primary.desktopTaskCreate",{...scope,binding:b,key});
  const a=create("create-a"),b=create("create-b");
  assert(a.id!==b.id&&a.id!==main.id&&b.id!==main.id);
  assert.deepEqual(create("create-a"),a);
  assert.equal(service("primary.read",{botId:bot.id,root}).id,main.id);
  const catalog=()=>service("primary.desktopCatalog",{binding}).bots.find(x=>x.id===bot.id);
  assert.deepEqual(catalog().tasks.map(x=>x.id),[b.id,a.id]);
  const taskScope={...scope,id:a.id};
  assert.throws(()=>service("primary.desktopTaskCreate",{...taskScope,key:"nested"}),/registered primary/);
  assert.throws(()=>service("primary.desktopView",{...taskScope,binding:{...binding,nodeId:"other"}}),/binding required/);
  assert.throws(()=>service("primary.desktopView",{...taskScope,botId:"other"}),/identity mismatch/);
  const enqueue=(s,key,body)=>service("primary.queueEnqueue",{...s,key,body});
  const {trackedRun}=require("../service.cjs");
  const primaryEntry=enqueue(scope,"main-turn","MAIN_PRIVATE");
  const taskEntry=enqueue(taskScope,"task-turn","TASK_ONLY");
  let emitMain;
  const r=trackedRun(service("primary.queueNext"),()=>{},(q,emit)=>{emitMain=emit;assert.equal(q.session,undefined);return {kill(){}};});
  try{
    assert.equal(r.id,service("primary.desktopView",scope).queue[0].taskId);
    assert.equal(service("primary.queueNext"),null);
    assert.equal(service("primary.desktopView",taskScope).queue[0].id,taskEntry.id);
  }finally{emitMain({session:"provider-primary"});emitMain({text:"MAIN_REPLY"});emitMain({done:true,exitCode:0});}
  const next=service("primary.queueNext");
  assert.equal(next.sessionId,a.id);assert.equal(next.origin,"desktop-remote-task");assert.equal(next.primary,false);
  assert.throws(()=>trackedRun({...next,primaryQueueId:undefined},()=>{},()=>{throw Error("must not run")}),/verified durable queue/);
  let emitTask;
  const tr=trackedRun(next,()=>{},(q,emit)=>{emitTask=emit;assert.equal(q.session,undefined);assert(!q.prompt.includes("MAIN_PRIVATE"));return {kill(){}};});
  const localIntent={botId:bot.id,root,agent:"opencode",sessionId:main.id,primary:true,prompt:"LOCAL_PENDING",requestKey:"chat-queue:local-original"};
  const denied=state=>error=>{
    assert.match(error.message,/active or unconfirmed remote owner execution/);
    assert.deepEqual(error.localQueueAdmissionDenied,{requestKey:localIntent.requestKey,botId:bot.id,sessionId:main.id,root,state});
    return true;
  };
  assert.throws(()=>trackedRun(localIntent,()=>{},()=>{throw Error("must not start")}),denied("running"));
  assert.equal(service("task.request",localIntent).task,null);
  assert.throws(()=>trackedRun({...localIntent,requestKey:"non-desktop-key"},()=>{},()=>{throw Error("must not start")}),error=>!error.localQueueAdmissionDenied&&/remote owner execution/.test(error.message));
  emitTask({session:"provider-task"});emitTask({text:"TASK_REPLY"});emitTask({done:true,exitCode:0});
  assert.equal(service("task.get",{id:tr.id}).sessionId,a.id);
  assert.deepEqual(service("primary.desktopView",scope).turns.map(x=>x.body),["MAIN_PRIVATE"]);
  assert.deepEqual(service("primary.desktopView",taskScope).turns.map(x=>x.body),["TASK_ONLY"]);
  assert.equal(service("primary.desktopView",taskScope).messages.length,0);
  enqueue(taskScope,"task-two","TASK_TWO");
  let emitTwo;
  const two=trackedRun(service("primary.queueNext"),()=>{},(q,emit)=>{emitTwo=emit;assert.equal(q.session,"provider-task");return {kill(){}};});
  try{
    const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"));
    db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(two.id);db.close();
    assert.equal(service("primary.desktopView",taskScope).queue[0].state,"unknown");
    assert.throws(()=>trackedRun({botId:bot.id,root,agent:"opencode",sessionId:main.id,primary:true,prompt:"DIRECT_BYPASS"},()=>{},()=>{throw Error("must not run")}),/active or unconfirmed remote owner execution/);
    assert.throws(()=>trackedRun(localIntent,()=>{},()=>{throw Error("must not start")}),denied("unknown"));
    assert.equal(service("task.request",localIntent).task,null);
    enqueue(scope,"main-after-unknown","WAIT");
    assert.equal(service("primary.queueNext"),null);
    assert.throws(()=>service("primary.queueResume",taskScope),/unknown/);
  }finally{emitTwo({done:true,error:"fixture resolved",exitCode:4});}
  let localExecutions=0;
  const accepted=trackedRun(localIntent,()=>{},(_,emit)=>{localExecutions++;emit({done:true,exitCode:0});return {kill(){}};});
  assert.equal(service("task.request",localIntent).task.id,accepted.id);
  assert.equal(trackedRun(localIntent,()=>{},()=>{throw Error("must not replay admitted key")}).id,accepted.id);
  assert.equal(localExecutions,1);
  commit();
  const rejected=create("stale-create");
  assert.equal(rejected.state,"rejected");
  assert.equal(enqueue(taskScope,"stale-task-send","NEVER").state,"rejected");
  git("reset","--hard",binding.base);
  assert.deepEqual(create("stale-create"),rejected);
  assert.equal(enqueue(taskScope,"stale-task-send","NEVER").state,"rejected");
  assert.deepEqual(catalog().tasks.map(x=>x.id),[b.id,a.id]);
  assert.throws(()=>service("primary.desktopView",{...taskScope,id:rejected.id}),/identity mismatch/);
  assert.equal(service("primary.ensure",{botId:bot.id,root}).id,main.id);
});

test("explicit signed peer route binds sender task and remote primary; forged, cross-node, stale and replay operations fail closed",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-peer-route-")),prior=process.env.UWA_STATE_DIR;
  const repo=path.join(temp,"same-root");fs.mkdirSync(repo);
  const git=(...args)=>require("node:child_process").execFileSync("git",["-C",repo,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init","-q","--initial-branch=main");const commit=()=>git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","peer");
  commit();
  const states=["source","destination","foreign"].map(x=>path.join(temp,x));
  const on=i=>{process.env.UWA_STATE_DIR=states[i];};
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const botId="same-bot-id";
  const endpoints=states.map((_,i)=>{
    on(i);
    service("bot.import",{profiles:[{id:botId,name:["Source","Destination","Foreign"][i],agent:"opencode",inboxRoot:repo}]});
    const p=service("primary.ensure",{botId,root:repo});
    return {nodeId:p.nodeId,root:repo,repoRoot:repo,base:git("rev-parse","HEAD"),branch:"main",botId,primaryId:p.id};
  });
  const {trackedRun}=require("../service.cjs");
  on(0);
  const d=service("peer.offer",{route:{source:endpoints[0],destination:endpoints[1],target:"fixture",port:"22"}});
  assert(d.publicKey.includes("PUBLIC KEY")&&!JSON.stringify(d).includes("PRIVATE KEY"));
  assert.equal(d.source.name,"Source");
  assert.throws(()=>service("peer.send",{id:d.id,key:"owner",body:"FORGED"}),/Bot credential/);
  let inactiveDone,inactiveCredential;
  trackedRun({botId,root:repo,agent:"opencode",prompt:"inactive"},()=>{},(q,emit)=>{
    inactiveDone=emit;inactiveCredential=q.serviceCredential;assert(!q.prompt.includes("approved peer routes"));return {kill(){}};
  });
  try{
    assert.deepEqual(service("peer.routes",{},{credential:inactiveCredential}),[]);
    assert.throws(()=>service("peer.send",{id:d.id,key:"inactive",body:"MUST NOT LEAVE"},{credential:inactiveCredential}),/approval not activated/);
  }finally{inactiveDone({done:true,exitCode:0});}
  on(1);
  assert.throws(()=>service("peer.deliver",{packet:{routeId:d.id}}),/not authorized/);
  assert.equal(service("primary.read",{botId,root:repo}).messages.length,0);
  assert.throws(()=>service("peer.authorize",{route:{...d,destination:{...d.destination,primaryId:endpoints[0].primaryId}}}),/not registered|identity mismatch/);
  const approval=service("peer.authorize",{route:d});
  assert(approval.enabled&&approval.recipientPublicKey.includes("PUBLIC KEY"));
  assert.match(approval.recipientKeyFingerprint,/^[a-f0-9]{64}$/);
  assert(!JSON.stringify(approval).includes("PRIVATE KEY"));
  assert.deepEqual(service("peer.authorize",{route:d}),approval);
  on(0);
  const fingerprint=approval.recipientKeyFingerprint;
  assert.throws(()=>service("peer.activate",{route:{nodeId:endpoints[2].nodeId,result:approval},fingerprint}),/does not match/);
  assert.throws(()=>service("peer.activate",{route:approval}),/fingerprint required/);
  assert.throws(()=>service("peer.activate",{route:approval,fingerprint:"0".repeat(64)}),/fingerprint required/);
  const crypto=require("node:crypto"),otherPublic=crypto.generateKeyPairSync("x25519").publicKey;
  const otherKey=otherPublic.export({format:"pem",type:"spki"}),otherFingerprint=crypto.createHash("sha256").update(otherPublic.export({format:"der",type:"spki"})).digest("hex");
  const substitution={...approval,recipientPublicKey:otherKey,recipientKeyFingerprint:otherFingerprint};
  assert.throws(()=>service("peer.activate",{route:substitution,fingerprint}),/fingerprint required/);
  assert(service("peer.activate",{route:{nodeId:endpoints[1].nodeId,result:approval},fingerprint}).activated);
  assert(service("peer.activate",{route:approval,fingerprint}).activated);
  assert.throws(()=>service("peer.activate",{route:substitution,fingerprint:otherFingerprint}),/key changed/);
  let done,credential;
  const sender=trackedRun({botId,root:repo,agent:"opencode",sessionId:endpoints[0].primaryId,primary:true,prompt:"source"},()=>{},(q,emit)=>{
    done=emit;credential=q.serviceCredential;assert(q.prompt.includes("approved peer routes"));return {kill(){}};
  });
  let a,b;
  try{
    const ctx={credential};
    assert.throws(()=>service("peer.offer",{route:{}},ctx),/cannot administer/);
    const routes=service("peer.routes",{},ctx);
    assert.equal(routes.length,1);assert(!JSON.stringify(routes).includes("fixture"));assert(!JSON.stringify(routes).includes("PRIVATE KEY"));
    a=service("peer.send",{id:d.id,key:"same-key",body:"ONLY_CROSS"},ctx);
    b=service("peer.send",{id:d.id,key:"second",body:"STALE_CROSS"},ctx);
    assert.equal(service("peer.send",{id:d.id,key:"same-key",body:"ONLY_CROSS"},ctx).id,a.id);
    assert.throws(()=>service("peer.send",{id:d.id,key:"same-key",body:"changed"},ctx),/different body/);
    assert.throws(()=>service("peer.next",{},ctx),/cannot administer/);
  }finally{done({done:true,exitCode:0});}
  assert.equal(a.senderTaskId,sender.id);
  assert.equal(require("../service.cjs").nextDaemonWork(false).peerDue,false);
  assert.equal(require("../service.cjs").nextDaemonWork().peerDue,true);
  const work=service("peer.next"),next=service("peer.next");
  assert.equal(work.id,a.id);assert.equal(next.id,b.id);
  assert(!JSON.stringify(work.packet).includes("ONLY_CROSS")&&!JSON.stringify(work.packet).includes(repo)&&!work.packet.envelope);
  const {randomUUID,sign}=require("node:crypto"),{sealPacket}=require("../peers.cjs");
  const {DatabaseSync}=require("node:sqlite");
  const fixtureDb=new DatabaseSync(path.join(states[0],"state.sqlite"),{readOnly:true});
  let alternate,forged,misbound;
  try{
    const packet=JSON.parse(fixtureDb.prepare("SELECT packet FROM peer_outbox WHERE id=?").get(a.id).packet);
    const k=fixtureDb.prepare("SELECT privateKey FROM peer_routes WHERE id=?").get(d.id).privateKey;
    const alt=structuredClone(packet);alt.envelope.id=randomUUID();
    alt.signature=sign(null,Buffer.from(JSON.stringify(alt.envelope)),k).toString("hex");
    alternate=sealPacket(alt,approval.recipientPublicKey).sealed;
    const bad=structuredClone(packet);bad.envelope.body="FORGED";
    forged=sealPacket(bad,approval.recipientPublicKey).sealed;
    const wrong=structuredClone(packet);wrong.envelope.destination.primaryId=endpoints[2].primaryId;
    misbound=sealPacket(wrong,approval.recipientPublicKey).sealed;
  }finally{fixtureDb.close();}
  on(1);
  const damaged=structuredClone(work.packet);
  damaged.ciphertext=(damaged.ciphertext[0]==="0"?"1":"0")+damaged.ciphertext.slice(1);
  assert.throws(()=>service("peer.deliver",{packet:damaged}),/encryption.authentication invalid/);
  assert.throws(()=>service("peer.deliver",{packet:forged}),/signature invalid/);
  assert.throws(()=>service("peer.deliver",{packet:misbound}),/does not match authorized route/);
  on(2);assert.throws(()=>service("peer.authorize",{route:d}),/binding required/);
  assert.throws(()=>service("peer.deliver",{packet:work.packet}),/not authorized/);
  assert.equal(service("primary.read",{botId,root:repo}).messages.length,0);
  on(1);
  const accepted=service("peer.deliver",{packet:work.packet});
  assert.equal(accepted.id,a.id);assert.equal(accepted.primarySessionId,endpoints[1].primaryId);
  assert.equal(accepted.state,"accepted");assert.equal(accepted.taskId,null);
  assert.deepEqual(service("peer.deliver",{packet:work.packet}),accepted);
  assert.throws(()=>service("peer.deliver",{packet:alternate}),/key already reserved/);
  const main=service("primary.read",{botId,root:repo});assert.equal(main.messages.length,1);
  assert.equal(main.messages[0].peerSource.nodeId,endpoints[0].nodeId);
  assert.equal(main.messages[0].peerSource.botId,botId);
  assert.notEqual(main.messages[0].senderId,botId);
  const candidate=service("inbox.next");assert.equal(candidate.sessionId,endpoints[1].primaryId);
  let finish,recipientCredential;
  const run=trackedRun(candidate,()=>{},(q,emit)=>{finish=emit;recipientCredential=q.serviceCredential;assert(q.prompt.includes("Owner-approved remote teammate"));return {kill(){}};});
  try{
    assert.throws(()=>service("peer.authorize",{route:d},{credential:recipientCredential}),/cannot administer/);
    assert.equal(service("message.get",{id:a.id},{credential:recipientCredential}).peerSource.nodeId,endpoints[0].nodeId);
  }finally{finish({text:"CROSS_REPLY"});finish({done:true,exitCode:0});}
  const ready=service("peer.receipt",{id:a.id,routeId:d.id});
  assert.equal(ready.state,"completed");assert.equal(ready.result,"CROSS_REPLY");assert.equal(ready.taskId,run.id);
  assert.equal(service("peer.deliver",{packet:work.packet}).taskId,run.id);
  assert.equal(service("primary.read",{botId,root:repo}).messages.length,1);
  commit();
  const rejected=service("peer.deliver",{packet:next.packet});
  assert.equal(rejected.state,"rejected");assert.equal(rejected.taskId,null);
  git("reset","--hard",endpoints[1].base);
  assert.deepEqual(service("peer.deliver",{packet:next.packet}),rejected);
  assert.equal(service("inbox.next"),null);
  on(0);
  assert.throws(()=>service("peer.record",{id:a.id,receipt:{...ready,result:"FORGED RECEIPT"}}),/receipt authentication invalid/);
  assert.equal(service("peer.get",{id:a.id}).state,"pending");
  const sourceView=service("peer.record",{id:a.id,receipt:ready});
  assert.equal(sourceView.state,"completed");assert.equal(sourceView.receipt.taskId,run.id);
  assert.equal(service("peer.record",{id:b.id,receipt:rejected}).state,"rejected");
  assert.equal(service("primary.read",{botId,root:repo}).messages.length,0);
  assert.equal(service("peer.get",{id:a.id}).receipt.result,"CROSS_REPLY");
  // Destination owner revocation blocks an accepted-but-unstarted request.
  // The original receipt remains queryable after deletion; no new primary is
  // created and a formerly signed but never accepted request is tombstoned.
  let done2,cred2;
  trackedRun({botId,root:repo,agent:"opencode",prompt:"source-next"},()=>{},(q,emit)=>{done2=emit;cred2=q.serviceCredential;return {kill(){}};});
  let c,e;
  try{
    c=service("peer.send",{id:d.id,key:"revoked-pending",body:"NO_RUN"},{credential:cred2});
    e=service("peer.send",{id:d.id,key:"deleted-unaccepted",body:"NO_RECEIVER"},{credential:cred2});
  }finally{done2({done:true,exitCode:0});}
  const cWork=service("peer.next"),eWork=service("peer.next");
  assert.equal(cWork.id,c.id);assert.equal(eWork.id,e.id);
  on(1);
  assert.equal(service("peer.deliver",{packet:cWork.packet}).state,"accepted");
  service("peer.revoke",{id:d.id});
  assert.equal(service("inbox.next"),null);
  const stopped=service("peer.receipt",{id:c.id,routeId:d.id});
  assert.equal(stopped.state,"failed");assert.equal(stopped.taskId,null);assert.match(stopped.error,/disabled/);
  service("bot.delete",{id:botId});
  assert.deepEqual(service("peer.receipt",{id:a.id,routeId:d.id}),ready);
  assert.deepEqual(service("peer.deliver",{packet:cWork.packet}),stopped);
  const afterDelete=service("peer.deliver",{packet:eWork.packet});
  assert.equal(afterDelete.state,"rejected");assert.equal(afterDelete.taskId,null);
  assert.throws(()=>service("bot.get",{id:botId}),/not found/);
  on(0);service("peer.revoke",{id:d.id});
  const cancelledRoute=service("peer.routes")[0];assert.equal(cancelledRoute.enabled,false);
});

test("scoped persistent Server peer owner control admits durable routes only from independently pinned source account",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-scoped-peer-")),prior=process.env.UWA_STATE_DIR;
  const roots=["repo","other"].map(name=>path.join(temp,name));
  const git=(root,...args)=>require("node:child_process").execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  for(const root of roots){
    fs.mkdirSync(root);git(root,"init","-q","--initial-branch=main");
    git(root,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","peer");
  }
  const on=i=>{process.env.UWA_STATE_DIR=path.join(temp,"node-"+i);};
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const botId="same-id",scope=(root,p)=>({nodeId:p.nodeId,root,repoRoot:root,base:git(root,"rev-parse","HEAD"),branch:"main"});
  const endpoints=[0,1,2].map(i=>{
    on(i);service("bot.import",{profiles:[{id:botId,name:"Bot"+i,agent:"opencode",inboxRoot:roots[0]}]});
    const p=service("primary.ensure",{botId,root:roots[0]});
    return {...scope(roots[0],p),botId,primaryId:p.id};
  });
  on(1);const targetKey=service("server.key");
  on(2);const foreignKey=service("server.key");
  on(0);
  const a=endpoints[0],b=endpoints[1],other={...scope(roots[1],a)};
  const request={binding:a,route:{source:a,destination:b,target:"source-owned-destination",port:"2222"},key:"durable-peer-offer"};
  const pin={target:request.route.target,port:request.route.port,nodeId:b.nodeId};
  const call=(method,data={})=>service("peer.desktop"+method,{binding:a,...data},{expectedNode:a.nodeId});
  assert.throws(()=>call("Offer",request),/independently pin/);
  service("server.pin",{...pin,publicKey:targetKey.publicKey,fingerprint:targetKey.fingerprint});
  assert.throws(()=>call("Offer",{...request,binding:other}),/Exact source workspace/);
  assert.throws(()=>call("Offer",{...request,route:{...request.route,destination:endpoints[2]}}),/independently pin/);
  const d=call("Offer",request);
  assert.equal(d.activated,false);assert.equal(d.enabled,true);
  assert.deepEqual(call("Offer",request),d);
  assert.equal(call("Routes").length,1);
  assert.deepEqual(call("Routes",{binding:other}),[]);
  assert.throws(()=>call("Revoke",{binding:other,id:d.id}),/not found in this workspace/);
  assert.throws(()=>call("Offer",{...request,route:{...request.route,port:"2223"}}),/request key reused/);
  assert(!JSON.stringify(call("Routes")).includes("PRIVATE KEY"));
  on(2);
  assert.throws(()=>service("peer.desktopAuthorize",{binding:endpoints[2],route:d}),/does not match/);
  on(1);
  const approval=service("peer.desktopAuthorize",{binding:b,route:d});
  assert.deepEqual(service("peer.desktopAuthorize",{binding:b,route:d}),approval);
  on(0);
  assert.throws(()=>call("Activate",{route:approval,fingerprint:"0".repeat(64)}),/fingerprint required/);
  service("server.unpin",pin);
  assert.throws(()=>call("Activate",{route:approval,fingerprint:approval.recipientKeyFingerprint}),/independently pin/);
  service("server.pin",{...pin,publicKey:foreignKey.publicKey,fingerprint:foreignKey.fingerprint});
  assert.throws(()=>call("Activate",{route:approval,fingerprint:approval.recipientKeyFingerprint}),/pin is absent or changed/);
  service("server.unpin",pin);
  service("server.pin",{...pin,publicKey:targetKey.publicKey,fingerprint:targetKey.fingerprint});
  assert(call("Activate",{route:approval,fingerprint:approval.recipientKeyFingerprint}).activated);
  assert.throws(()=>service("peer.send",{id:d.id,key:"owner",body:"denied"}),/Bot credential/);
  let finish,credential;
  require("../service.cjs").trackedRun({botId,root:a.root,agent:"opencode",prompt:"send test"},()=>{},(q,emit)=>{
    finish=emit;credential=q.serviceCredential;return {kill(){}};
  });
  let sent;
  try{
    assert.throws(()=>service("peer.desktopRoutes",{binding:a},{credential}),/cannot administer/);
    assert.throws(()=>service("peer.desktopOffer",request,{credential}),/cannot administer/);
    assert.throws(()=>service("peer.desktopOutbox",{binding:a,routeId:d.id,before:"latest"},{credential}),/cannot administer/);
    sent=service("peer.send",{id:d.id,body:"ONLY_AUTHENTICATED_PEER",key:"message"},{credential});
  }finally{finish({done:true,exitCode:0});}
  const work=service("peer.next");
  assert.equal(work.serverFingerprint,targetKey.fingerprint);
  assert.equal(work.nodeId,b.nodeId);assert.equal(work.target,pin.target);
  assert(!JSON.stringify(work.packet).includes("ONLY_AUTHENTICATED_PEER"));
  assert.equal(call("Get",{id:sent.id}).state,"pending");
  assert.throws(()=>call("Get",{binding:other,id:sent.id}),/not found in this workspace/);
  on(1);const receipt=service("peer.deliver",{packet:work.packet});
  assert.equal(receipt.primarySessionId,b.primaryId);assert.equal(receipt.state,"accepted");
  assert.deepEqual(service("peer.deliver",{packet:work.packet}),receipt);
  on(0);service("peer.record",{id:sent.id,receipt});
  assert.equal(call("Get",{id:sent.id}).state,"accepted");
  const pageRequest={routeId:d.id,before:"latest"},firstPage=call("Outbox",pageRequest);
  assert.equal(firstPage.rows.length,1);assert.equal(firstPage.rows[0].id,sent.id);
  assert.equal(firstPage.rows[0].state,"accepted");assert.equal(firstPage.rows[0].hasReceipt,true);
  assert.equal(firstPage.rows[0].receiverTaskId,null);assert.equal(firstPage.rows[0].attempted,true);
  assert(!JSON.stringify(firstPage).includes("ONLY_AUTHENTICATED_PEER"));
  assert.deepEqual(Object.keys(firstPage.rows[0]).sort(),["id","routeId","cursor","senderTaskId","receiverTaskId","state","attempted","hasReceipt","hasError","created","updated"].sort());
  assert.throws(()=>call("Outbox",{...pageRequest,binding:other}),/not found in this workspace/);
  assert.throws(()=>call("Outbox",{...pageRequest,routeId:"absent"}),/not found in this workspace/);
  for(const before of ["","0","-1","12.5","01","9223372036854775808","latest;drop"])assert.throws(()=>call("Outbox",{...pageRequest,before}),/cursor required/);
  assert.throws(()=>call("Outbox",{...pageRequest,limit:1000}),/cursor required/);
  on(1);assert.throws(()=>service("peer.desktopOutbox",{binding:b,...pageRequest}),/outgoing route not found/);
  on(2);assert.throws(()=>service("peer.desktopOutbox",{binding:endpoints[2],...pageRequest}),/not found in this workspace/);
  on(0);
  // Actual task-bound peer sends reserve durable outbox rows, including
  // same-millisecond timestamps. No daemon claims them in this service test.
  const added=[];
  function batch(start,count){
    let done,token;
    require("../service.cjs").trackedRun({botId,root:a.root,agent:"opencode",prompt:"outbox batch"},()=>{},(q,emit)=>{
      done=emit;token=q.serviceCredential;return {kill(){}};
    });
    try{for(let i=start;i<start+count;i++)added.push(service("peer.send",{id:d.id,body:"OUTBOX_SECRET_"+i,key:"outbox-"+i},{credential:token}).id);}
    finally{done({done:true,exitCode:0});}
  }
  batch(0,19);batch(19,4);
  const newest=call("Outbox",pageRequest);
  assert.equal(newest.rows.length,20);assert(newest.nextBefore);
  assert.deepEqual(newest.rows.map(x=>x.id),added.slice(-20).reverse());
  assert(newest.rows.every(x=>x.state==="pending"&&!x.attempted&&!x.hasReceipt));
  assert(!JSON.stringify(newest).includes("OUTBOX_SECRET"));
  // New inserts cannot shift an already observed cursor page.
  batch(23,1);
  const older=call("Outbox",{...pageRequest,before:newest.nextBefore});
  assert.equal(older.nextBefore,null);
  assert.deepEqual(older.rows.map(x=>x.id),[...added.slice(0,3).reverse(),sent.id]);
  assert.equal(new Set([...newest.rows,...older.rows].map(x=>x.id)).size,24);
  assert.equal(call("Outbox",pageRequest).rows[0].id,added.at(-1));
  assert.equal(call("Get",{id:added.at(-1)}).attempted,false);
  const contract=require("../peers.cjs").validOutboxPage;
  assert(contract(newest,{...pageRequest,binding:a}));
  assert(!contract({...newest,rows:[{...newest.rows[0],body:"unexpected"},...newest.rows.slice(1)]},{...pageRequest,binding:a}));
  assert(!contract({...newest,rows:[...newest.rows].reverse()},{...pageRequest,binding:a}));
  assert(!contract({...newest,source:{...newest.source,root:other.root}},{...pageRequest,binding:a}));
  assert(call("Revoke",{id:d.id}).revoked);
  assert.equal(call("Routes")[0].enabled,false);
  // Recovering a lost offer after revoke only returns the old route; a
  // delayed request cannot create fresh authorization.
  assert.equal(call("Offer",request).enabled,false);
  assert.equal(call("Outbox",pageRequest).rows[0].id,added.at(-1));
  git(a.root,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","new revision");
  const revised={...a,base:git(a.root,"rev-parse","HEAD")};
  assert.throws(()=>call("Outbox",pageRequest),/Git base or branch changed/);
  const historical=call("Outbox",{...pageRequest,binding:revised});
  assert.equal(historical.binding.base,revised.base);assert.equal(historical.source.base,a.base);
  assert.equal(historical.rows[0].id,added.at(-1));
  const caps=require("../server-identity.cjs");
  assert(caps.READS.includes("peer.desktopGet")&&caps.READS.includes("peer.desktopOutbox")&&caps.READS.includes("peer.deliveryReceipt"));
  assert(caps.MUTATIONS.includes("peer.desktopOffer")&&caps.MUTATIONS.includes("peer.delivery"));
  assert(!caps.CAPABILITIES.includes("peer.send")&&!caps.CAPABILITIES.includes("peer.next")&&!caps.CAPABILITIES.includes("server.pin"));
});

test("main conversation continues the actual provider session after confirmed Stop", {timeout:30000,skip:process.platform==="win32"}, async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-stop-continuity-"));
  const root=path.join(temp,"repo"),fixtureLog=path.join(temp,"provider-invocations");
  fs.mkdirSync(root);
  const saved={UWA_STATE_DIR:process.env.UWA_STATE_DIR,PATH:process.env.PATH,UWA_CONTINUITY_LOG:process.env.UWA_CONTINUITY_LOG};
  process.env.UWA_STATE_DIR=path.join(temp,"state");
  process.env.PATH=temp+path.delimiter+saved.PATH;
  process.env.UWA_CONTINUITY_LOG=fixtureLog;
  const daemon=require("../daemon-client.cjs");
  let running;
  const pause=()=>new Promise(r=>setTimeout(r,40));
  async function wait(predicate){
    const until=Date.now()+8000;
    while(Date.now()<until){const result=predicate();if(result)return result;await pause();}
    throw Error("Timed out waiting for isolated provider fixture");
  }
  const row=id=>service("task.get",{id});
  const invocations=()=>fs.existsSync(fixtureLog)?fs.readFileSync(fixtureLog,"utf8").trim().split("\n").filter(Boolean).map(JSON.parse):[];
  async function stop(handle){
    assert.equal(service("task.stop",{id:handle.id}).state,"cancelling");
    const final=await wait(()=>row(handle.id).state==="cancelled"&&row(handle.id));
    await wait(()=>invocations().some(v=>v.marker===handle.marker));
    running=null;
    return final;
  }
  t.after(async()=>{
    // Only stop this private fixture daemon and its single known active task.
    if(running){try{service("task.stop",{id:running.id});await wait(()=>!["running","cancelling"].includes(row(running.id).state));}catch{}}
    try{await daemon.request("stop",{runtime:require("../remote-daemon.cjs").runtimeFingerprint()});}catch{}
    const descriptor=path.join(process.env.UWA_STATE_DIR,"daemon.json");
    for(let i=0;i<50&&fs.existsSync(descriptor);i++)await pause();
    for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
    fs.rmSync(temp,{recursive:true,force:true});
  });
  fs.writeFileSync(path.join(temp,"opencode"),`#!/usr/bin/env node
const fs=require("node:fs"),{randomUUID}=require("node:crypto");
let prompt="";
process.stdin.setEncoding("utf8").on("data",chunk=>prompt+=chunk).on("end",()=>{
  const marker=prompt.split("CONTINUITY_TEST:").at(-1).split(/\\s/)[0];
  const index=process.argv.findIndex(v=>v==="--session"||v==="--resume");
  const resumed=index<0?null:process.argv[index+1];
  const id=resumed||("fixture-"+randomUUID());
  fs.appendFileSync(process.env.UWA_CONTINUITY_LOG,JSON.stringify({marker,resumed,id,pid:process.pid})+"\\n");
  if(marker==="HOLD_NO_EVENT"||marker==="FIRST_NO_ID"){setInterval(()=>{},1000);return;}
  if(marker==="FIRST_INVALID"){console.log(JSON.stringify({type:"step_start",sessionID:"invalid/session"}));setInterval(()=>{},1000);return;}
  if(["SESSION_MISMATCH","REMOTE_MISMATCH"].includes(marker)){
    const mismatch=()=>{
      console.log(JSON.stringify({type:"step_start",sessionID:"wrong-conversation"}));
      console.log(JSON.stringify({type:"text",sessionID:"wrong-conversation",part:{text:"wrong conversation output"}}));
      if(marker==="SESSION_MISMATCH")setInterval(()=>{},1000); // real child must be terminated
    };
    if(marker==="SESSION_MISMATCH"){
      const gate=setInterval(()=>{if(fs.existsSync(process.env.UWA_CONTINUITY_LOG+".mismatch")){clearInterval(gate);mismatch();}},30);
    }else mismatch();
    return;
  }
  console.log(JSON.stringify({type:"step_start",sessionID:id}));
  if(marker==="HOLD_FIRST"||marker==="REMOTE_HOLD"){setInterval(()=>{},1000);return;}
  if(marker==="FAIL"){console.error("isolated provider failure");process.exitCode=4;return;}
  console.log(JSON.stringify({type:"text",sessionID:id,part:{text:"fixture reply "+marker}}));
});
`,{mode:0o700});
  function conversation(name){
    const bot=service("bot.create",{name,agent:"opencode"});
    const primary=service("primary.ensure",{botId:bot.id,root});
    return {botId:bot.id,sessionId:primary.id,root,agent:"opencode",primary:true};
  }
  async function launch(scope,marker,overrides={}){
    const handle=await daemon.start({...scope,prompt:"CONTINUITY_TEST:"+marker,requestKey:"continuity:"+marker,...overrides});
    running={...handle,marker};
    await wait(()=>invocations().some(v=>v.marker===marker));
    return running;
  }
  async function complete(handle){
    const final=await wait(()=>row(handle.id).state==="completed"&&row(handle.id));running=null;return final;
  }
  const scope=conversation("Continuity fixture");
  const first=await launch(scope,"HOLD_FIRST",{session:"untrusted-renderer-session"});
  const established=await wait(()=>row(first.id).providerSession);
  assert.match(established,/^fixture-[\w-]+$/);
  assert.equal(invocations()[0].resumed,null);
  assert.equal((await stop(first)).providerSession,established);
  // Reliable Stop state is terminal; restart daemon and continue using the
  // authoritative provider ID, not a stale UI hint or the user's old prompt.
  await wait(()=>invocations().length===1);
  await daemon.request("stop",{runtime:require("../remote-daemon.cjs").runtimeFingerprint()});
  await wait(()=>!fs.existsSync(path.join(process.env.UWA_STATE_DIR,"daemon.json")));
  const resumed=await launch(scope,"AFTER_STOP",{session:"another-untrusted-id"});
  assert.equal((await complete(resumed)).providerSession,established);
  assert.equal(invocations().find(v=>v.marker==="AFTER_STOP").resumed,established);
  const hold=await launch(scope,"HOLD_NO_EVENT");
  assert.equal(row(hold.id).providerSession,established);
  assert.equal((await stop(hold)).providerSession,established);
  assert.equal((await complete(await launch(scope,"AFTER_EARLY_STOP"))).providerSession,established);
  assert.equal(invocations().find(v=>v.marker==="AFTER_EARLY_STOP").resumed,established);
  const fail=await launch(scope,"FAIL");
  const failed=await wait(()=>row(fail.id).state==="failed"&&row(fail.id));running=null;
  assert.equal(failed.providerSession,established);
  assert.notEqual((await complete(await launch(scope,"AFTER_FAILURE"))).providerSession,established);
  assert.equal(invocations().find(v=>v.marker==="AFTER_FAILURE").resumed,null);
  const never=conversation("No provider ID fixture");
  assert.equal((await stop(await launch(never,"FIRST_NO_ID"))).providerSession,null);
  await complete(await launch(never,"AFTER_NO_ID"));
  assert.equal(invocations().find(v=>v.marker==="AFTER_NO_ID").resumed,null);
  const invalid=conversation("Invalid provider ID fixture");
  const malformed=await launch(invalid,"FIRST_INVALID");
  // Wait for persisted provider output before issuing a real Stop.
  await wait(()=>service("task.events",{id:malformed.id,after:0})?.events?.some(e=>e.event?.session==="invalid/session") || row(malformed.id).providerSession==="invalid/session");
  assert.equal((await stop(malformed)).providerSession,null);
  await complete(await launch(invalid,"AFTER_INVALID"));
  assert.equal(invocations().find(v=>v.marker==="AFTER_INVALID").resumed,null);
  assert.equal(service("primary.ensure",{botId:scope.botId,root}).id,scope.sessionId);
  // Changing engines must not resurrect an older conversation when changing
  // back, even if the newer same-engine provider ID remains in task history.
  fs.copyFileSync(path.join(temp,"opencode"),path.join(temp,"claude"));
  fs.chmodSync(path.join(temp,"claude"),0o755);
  service("bot.update",{id:scope.botId,agent:"claude"});
  await complete(await launch({...scope,agent:"claude"},"ENGINE_CHANGE"));
  assert.equal(invocations().find(v=>v.marker==="ENGINE_CHANGE").resumed,null);
  service("bot.update",{id:scope.botId,agent:"opencode"});
  await complete(await launch(scope,"ENGINE_BACK"));
  assert.equal(invocations().find(v=>v.marker==="ENGINE_BACK").resumed,null);

  // Actual durable remote-owner queue uses the same managed execution
  // path on the remote service. Exercise it through a real daemon, not a
  // direct invocation stub, while keeping transport testing separate.
  const git=(...args)=>require("node:child_process").execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init","-q","--initial-branch=main");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture");
  const remote=conversation("Remote owner queue continuity");
  const primary=service("primary.ensure",{botId:remote.botId,root});
  const remoteScope={id:primary.id,botId:remote.botId,binding:{nodeId:primary.nodeId,root:fs.realpathSync(root),repoRoot:fs.realpathSync(root),base:git("rev-parse","HEAD"),branch:"main"}};
  const enqueue=marker=>service("primary.queueEnqueue",{...remoteScope,key:"continuity:"+marker,body:"CONTINUITY_TEST:"+marker});
  const queued=enqueue("REMOTE_HOLD");
  const view=()=>service("primary.desktopView",remoteScope);
  const remoteQueue=id=>view().queue.find(x=>x.id===id);
  const holding=await wait(()=>{const q=remoteQueue(queued.id);return q?.taskId&&row(q.taskId).providerSession&&q;});
  running={id:holding.taskId,marker:"REMOTE_HOLD"};
  const remoteId=row(holding.taskId).providerSession;
  const waiting=enqueue("REMOTE_AFTER");
  assert.equal(remoteQueue(waiting.id).state,"pending");
  assert.equal(service("primary.queueStop",{...remoteScope,queueId:queued.id}).state,"cancelling");
  await wait(()=>row(holding.taskId).state==="cancelled");
  running=null;
  assert(view().queuePaused);
  assert.equal(remoteQueue(waiting.id).state,"pending");
  assert(!invocations().some(v=>v.marker==="REMOTE_AFTER"));
  service("primary.queueResume",remoteScope);
  await wait(()=>invocations().some(v=>v.marker==="REMOTE_AFTER"));
  // A successful queue row disappears from the active queue view; find the
  // exact durable task via its input transcript, not a newly submitted key.
  const afterRemote=await wait(()=>{const turn=view().turns.find(v=>v.body==="CONTINUITY_TEST:REMOTE_AFTER");return turn&&row(turn.id).state==="completed"&&row(turn.id);});
  assert.equal(afterRemote.providerSession,remoteId);
  assert.equal(invocations().find(v=>v.marker==="REMOTE_AFTER").resumed,remoteId);
  assert.deepEqual(invocations().map(v=>v.marker),["HOLD_FIRST","AFTER_STOP","HOLD_NO_EVENT","AFTER_EARLY_STOP","FAIL","AFTER_FAILURE","FIRST_NO_ID","AFTER_NO_ID","FIRST_INVALID","AFTER_INVALID","ENGINE_CHANGE","ENGINE_BACK","REMOTE_HOLD","REMOTE_AFTER"]);
  assert.equal(service("task.list").length,14);

  // A provider that ignores the exact --session is not a successful turn.
  // The established ID, original durable key and queue lane must stay bound.
  const mismatchKey="chat-queue:"+scope.sessionId+":"+scope.sessionId+":mismatch";
  const mismatch=await launch(scope,"SESSION_MISMATCH",{origin:"desktop",requestKey:mismatchKey});
  const beforeMismatchDb=new (require("node:sqlite").DatabaseSync)(path.join(process.env.UWA_STATE_DIR,"state.sqlite"),{readOnly:true});
  try{
    assert.equal(beforeMismatchDb.prepare("SELECT count(*) n FROM task_credentials WHERE taskId=?").get(mismatch.id).n,1);
    assert.equal(beforeMismatchDb.prepare("SELECT count(*) n FROM local_chat_runners WHERE taskId=?").get(mismatch.id).n,1);
  }finally{beforeMismatchDb.close();}
  fs.writeFileSync(fixtureLog+".mismatch","go");
  const mismatchFinal=await wait(()=>!["running","cancelling"].includes(row(mismatch.id).state)&&row(mismatch.id));running=null;
  const oldId=invocations().find(v=>v.marker==="ENGINE_BACK").id;
  assert.equal(mismatchFinal.state,"unknown");assert.equal(mismatchFinal.providerSession,oldId);
  assert.throws(()=>process.kill(invocations().find(v=>v.marker==="SESSION_MISMATCH").pid,0),{code:"ESRCH"});
  const stateDb=new (require("node:sqlite").DatabaseSync)(path.join(process.env.UWA_STATE_DIR,"state.sqlite"),{readOnly:true});
  try{
    assert.equal(stateDb.prepare("SELECT count(*) n FROM task_credentials WHERE taskId=?").get(mismatch.id).n,0);
    assert.equal(stateDb.prepare("SELECT count(*) n FROM local_chat_runners WHERE taskId=?").get(mismatch.id).n,0);
  }finally{stateDb.close();}
  const mismatchEvents=service("task.events",{id:mismatch.id,after:0}).events.map(v=>v.event);
  assert(mismatchEvents.some(e=>e.providerSessionConflict===true));
  assert(!JSON.stringify(mismatchEvents).includes("wrong-conversation"));
  assert(!JSON.stringify(mismatchEvents).includes("wrong conversation output"));
  await assert.rejects(daemon.start({...scope,origin:"desktop",prompt:"CONTINUITY_TEST:FORBIDDEN_AFTER_MISMATCH",requestKey:"continuity:FORBIDDEN_AFTER_MISMATCH"}),/active or unconfirmed execution/);
  const same=await daemon.start({...scope,origin:"desktop",prompt:"CONTINUITY_TEST:SESSION_MISMATCH",requestKey:mismatchKey});
  assert.equal(same.id,mismatch.id);assert.equal(invocations().filter(v=>v.marker==="SESSION_MISMATCH").length,1);
  // Only an explicit scoped owner acknowledgement can close this direct
  // local unknown. The recorded original ID/history remains inspectable.
  const closed=service("task.acknowledgeInterrupted",{id:mismatch.id,botId:scope.botId,sessionId:scope.sessionId,updated:mismatchFinal.updated});
  assert.equal(closed.state,"failed");assert.equal(closed.providerSession,oldId);
  assert.notEqual((await complete(await launch(scope,"AFTER_OWNER_RECONCILE"))).providerSession,oldId);
  assert.equal(invocations().find(v=>v.marker==="AFTER_OWNER_RECONCILE").resumed,null);

  const lost=enqueue("REMOTE_MISMATCH"),later=enqueue("REMOTE_FORBIDDEN_AFTER_MISMATCH");
  const unknown=await wait(()=>{const q=remoteQueue(lost.id);return q?.state==="unknown"&&q;});
  assert.equal(row(unknown.taskId).providerSession,remoteId);
  assert(view().queuePaused);assert.equal(remoteQueue(later.id).state,"pending");
  assert.throws(()=>service("primary.queueResume",remoteScope),/unknown|blocked|unconfirmed/i);
  assert(!invocations().some(v=>v.marker==="REMOTE_FORBIDDEN_AFTER_MISMATCH"));
});

test("remote primary owner rank CAS is durable, immutable, bounded and rechecks stale admission",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-rank-")),prior=process.env.UWA_STATE_DIR;
  const root=path.join(temp,"repo");fs.mkdirSync(root);
  process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>spawnSync("git",["-C",root,...args],{encoding:"utf8"});
  assert.equal(git("init","-q","--initial-branch=main").status,0);
  const commit=()=>assert.equal(git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture").status,0);commit();
  const bot=service("bot.create",{name:"Rank Owner",agent:"opencode",inboxRoot:root});
  const primary=service("primary.ensure",{botId:bot.id,root});
  const binding={nodeId:primary.nodeId,root:fs.realpathSync(root),repoRoot:fs.realpathSync(root),base:git("rev-parse","HEAD").stdout.trim(),branch:"main"};
  const scope={id:primary.id,botId:bot.id,binding},owner={expectedNode:binding.nodeId,queueOrderOwner:true,incomingQueueOwner:true};
  const view=()=>service("primary.desktopView",scope,owner),enqueue=(key,body)=>service("primary.queueEnqueue",{...scope,key,body});
  const {trackedRun}=require("../service.cjs");
  const a=enqueue("rank-a","A");
  const sender=service("bot.create",{name:"Rank Sender",agent:"opencode",inboxRoot:root});
  let senderCredential,finishSender;
  trackedRun({botId:sender.id,agent:sender.agent,root},()=>{},(q,emit)=>{senderCredential=q.serviceCredential;finishSender=emit;return {kill(){}};});
  const incoming=service("message.send",{recipientId:bot.id,body:"ACTUAL_INBOUND",key:"rank-inbound"},{credential:senderCredential});
  finishSender({done:true,exitCode:0});
  const b=enqueue("rank-b","B");Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,8);const c=enqueue("rank-c","C");
  const revision=view().queueRevision,stale=service("primary.queueNext");
  const order={...scope,key:"ssh-order:three-first",expectedRevision:revision,queueId:c.id,anchorId:a.id,position:"before"};
  assert.equal(service("primary.desktopView",scope).queueRevision,undefined);
  assert.throws(()=>service("primary.queueMove",order),/owner queue required/);
  assert.throws(()=>service("primary.queueMove",order,{...owner,expectedNode:"bad"}),/node identity mismatch/);
  assert.equal(service("primary.queueMutationReceipt",order,owner),null);
  const receipt=service("primary.queueMove",order,owner);
  assert.deepEqual(receipt.orderIds,[c.id,a.id,b.id]);assert.equal(receipt.resultRevision,revision+1);
  assert.deepEqual(service("primary.queueMutationReceipt",order,owner),receipt);
  assert.deepEqual(service("primary.queueMove",order,owner),receipt);
  assert.throws(()=>service("primary.queueMove",{...order,key:"ssh-order:stale",queueId:b.id},owner),/changed/);
  assert.throws(()=>service("primary.queueMutationReceipt",{...order,position:"after"},owner),/key reused/);
  assert.deepEqual(view().queue.map(q=>[q.id,q.requestKey,q.body,q.created]),[c,a,b].map(q=>[q.id,q.requestKey,q.body,q.created]));
  let calls=0;
  assert.throws(()=>trackedRun(stale,()=>{},()=>{calls++;throw Error("stale provider launch")}),/changed/);assert.equal(calls,0);
  let finish,credential;const chosen=service("primary.queueNext");assert.equal(chosen.primaryQueueId,c.id);assert.equal(chosen.queuedAt,c.created);
  const inbound=service("inbox.next");assert.equal(inbound.queuedAt,incoming.created);assert(inbound.queuedAt<chosen.queuedAt);
  assert.equal(require("../service.cjs").nextDaemonWork().work.inboxMessageId,incoming.id);
  // The daemon compares original admission timestamps, not the new rank slot;
  // a genuinely older inbound message wins rather than getting starved by priority.
  trackedRun(inbound,()=>{},(q,emit)=>{assert.equal(q.sessionId,primary.id);emit({session:"rank-provider"});emit({done:true,exitCode:0});return {kill(){}};});
  assert.equal(service("message.get",{id:incoming.id}).state,"completed");
  assert.equal(require("../service.cjs").nextDaemonWork().work.primaryQueueId,c.id);
  trackedRun(chosen,()=>{},(q,emit)=>{calls++;finish=emit;credential=q.serviceCredential;return {kill(){}};});
  try{
    const overActive={...order,key:"ssh-order:active",expectedRevision:view().queueRevision,queueId:a.id,anchorId:c.id};
    assert.throws(()=>service("primary.queueMove",overActive,owner),/contiguous/);
    assert.throws(()=>service("primary.queueMove",overActive,{...owner,credential}),/owner operation/);
    const pending={...order,key:"ssh-order:pending",expectedRevision:view().queueRevision,queueId:b.id,anchorId:a.id};
    assert.deepEqual(service("primary.queueMove",pending,owner).orderIds,[c.id,b.id,a.id]);
  }finally{finish({session:"rank-provider"});finish({done:true,exitCode:0});}
  for(const row of [b,a]){
    const next=service("primary.queueNext");assert.equal(next.primaryQueueId,row.id);assert.equal(next.queuedAt,row.created);
    trackedRun(next,()=>{},(q,emit)=>{calls++;assert.equal(q.session,"rank-provider");emit({done:true,exitCode:0});return {kill(){}};});
  }
  assert.equal(calls,3);assert.equal(service("primary.queueNext"),null);
  assert.deepEqual(service("primary.queueMutationReceipt",order,owner),receipt);
  const x=enqueue("rank-x","X"),y=enqueue("rank-y","Y"),z=enqueue("rank-z","Z");
  let finishUnknown;
  const run=trackedRun(service("primary.queueNext"),()=>{},(_,emit)=>{finishUnknown=emit;return {kill(){}};});
  try{
    const {DatabaseSync}=require("node:sqlite"),db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"));
    db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(run.id);db.close();
    assert.equal(view().queue[0].state,"unknown");assert.equal(service("primary.queueNext"),null);
    const denied={...order,key:"ssh-order:unknown",expectedRevision:view().queueRevision,queueId:z.id,anchorId:x.id};
    assert.throws(()=>service("primary.queueMove",denied,owner),/contiguous/);
    const unknown={...scope,key:"ssh-change:unknown-delete",action:"delete",expectedRevision:view().queueRevision,queueId:x.id};
    assert.throws(()=>service("primary.queueDelete",unknown,owner),/Only unstarted/);
    assert.throws(()=>service("primary.queueEdit",{...unknown,key:"ssh-change:unknown-edit",action:"edit",body:"NO",bodyDigest:require("node:crypto").createHash("sha256").update("NO").digest("hex")},owner),/Only unstarted/);
    assert.equal(service("primary.queueNext"),null);
  }finally{finishUnknown({done:true,error:"fixture reconciled",exitCode:4});}
  commit();assert.throws(()=>service("primary.queueMutationReceipt",order,owner),/base or branch changed/);
  const newScope={...scope,binding:{...binding,base:git("rev-parse","HEAD").stdout.trim()}};
  const newView=service("primary.desktopView",newScope,owner);
  assert.throws(()=>service("primary.queueMove",{...order,...newScope,key:"ssh-order:old-binding",expectedRevision:newView.queueRevision,queueId:z.id,anchorId:y.id},owner),/contiguous/);
});

test("remote pending owner edit/delete tombstones immutable rows and exact receipts without duplicate provider admission",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-queue-change-")),prior=process.env.UWA_STATE_DIR;
  const root=path.join(temp,"repo");fs.mkdirSync(root);process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>spawnSync("git",["-C",root,...args],{encoding:"utf8"});
  assert.equal(git("init","-q","--initial-branch=main").status,0);
  const commit=()=>assert.equal(git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture").status,0);commit();
  const bot=service("bot.create",{name:"Change Owner",agent:"opencode",inboxRoot:root}),primary=service("primary.ensure",{botId:bot.id,root});
  const binding={nodeId:primary.nodeId,root:fs.realpathSync(root),repoRoot:fs.realpathSync(root),base:git("rev-parse","HEAD").stdout.trim(),branch:"main"};
  const scope={id:primary.id,botId:bot.id,binding},owner={expectedNode:binding.nodeId,queueOrderOwner:true,incomingQueueOwner:true};
  const view=()=>service("primary.desktopView",scope,owner),enqueue=(key,body)=>service("primary.queueEnqueue",{...scope,key,body});
  const {trackedRun}=require("../service.cjs"),{DatabaseSync}=require("node:sqlite"),H=s=>require("node:crypto").createHash("sha256").update(s).digest("hex");
  const tick=()=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,8);
  const change=(action,key,queueId,body,expectedRevision=view().queueRevision)=>({...scope,action,key:"ssh-change:"+key,queueId,expectedRevision,...(action==="edit"?{body,bodyDigest:H(body)}:{})});
  const receipt=data=>{const {body,...q}=data;return service("primary.queueMutationReceipt",q,owner);};
  const first=enqueue("first","FIRST_ORIGINAL"),second=enqueue("second","SECOND_ORIGINAL"),third=enqueue("third","THIRD_ORIGINAL");
  service("primary.queueMove",{...scope,key:"ssh-order:third-first",queueId:third.id,anchorId:first.id,position:"before",expectedRevision:view().queueRevision},owner);
  const sender=service("bot.create",{name:"Other",agent:"opencode",inboxRoot:root});let senderCredential,finishSender;
  trackedRun({botId:sender.id,agent:sender.agent,root},()=>{},(q,emit)=>{senderCredential=q.serviceCredential;finishSender=emit;return {kill(){}};});
  const incoming=service("message.send",{recipientId:bot.id,body:"OLDER_INBOUND",key:"change-inbound"},{credential:senderCredential});finishSender({done:true,exitCode:0});tick();
  const stale=service("primary.queueNext"),rev=view().queueRevision,edit=change("edit","edit-first",third.id,"EDITED\nMULTILINE",rev);
  assert.equal(view().queueChanges,true);assert.equal(service("primary.desktopView",scope).queueChanges,undefined);
  assert.equal(receipt(edit),null);
  assert.throws(()=>service("primary.queueEdit",edit),/owner queue required/);
  assert.throws(()=>service("primary.queueEdit",edit,{...owner,expectedNode:"bad"}),/node identity mismatch/);
  assert.throws(()=>service("primary.queueEdit",{...edit,id:"wrong-session"},owner),/identity mismatch|not registered/);
  assert.throws(()=>service("primary.queueEdit",{...edit,binding:{...binding,root:temp}},owner),/identity mismatch|not registered|workspace/);
  assert.throws(()=>service("primary.queueMutationReceipt",edit,owner),/Invalid primary queue mutation/);
  assert.throws(()=>service("primary.queueEdit",{...edit,bodyDigest:"a".repeat(64)},owner),/invalid primary queue mutation/i);
  const e=service("primary.queueEdit",edit,owner);assert.equal(e.resultRevision,rev+2);assert.deepEqual(e.orderIds,[e.replacementId,first.id,second.id]);assert.equal(e.replacementKey,"ssh-replacement:edit-first");assert(!Object.hasOwn(e,"body"));assert(!JSON.stringify(e).includes("EDITED"));
  assert.deepEqual(receipt(edit),e);assert.deepEqual(service("primary.queueEdit",edit,owner),e);
  assert.throws(()=>service("primary.queueDelete",change("delete","edit-first",third.id,undefined,rev),owner),/key reused/);
  assert.throws(()=>service("primary.queueEdit",{...edit,body:"OTHER",bodyDigest:H("OTHER")},owner),/key reused/);
  assert.throws(()=>receipt({...edit,bodyDigest:H("OTHER")}),/key reused/);
  const old=enqueue("third","THIRD_ORIGINAL");assert.deepEqual([old.id,old.requestKey,old.body,old.created,old.state],[third.id,third.requestKey,third.body,third.created,"withdrawn"]);
  const replacement=view().queue[0];assert.deepEqual([replacement.id,replacement.requestKey,replacement.body],[e.replacementId,e.replacementKey,edit.body]);assert(replacement.created>third.created&&replacement.created>incoming.created);
  assert.throws(()=>service("primary.queueDelete",change("delete","stale",second.id,undefined,rev),owner),/changed/);
  const del=change("delete","remove-second",second.id);const d=service("primary.queueDelete",del,owner);assert.equal(d.resultRevision,del.expectedRevision+1);assert.deepEqual(d.orderIds,[e.replacementId,first.id]);assert.deepEqual(receipt(del),d);assert(!Object.hasOwn(d,"replacementId")&&!Object.hasOwn(d,"body"));
  const oldSecond=enqueue("second","SECOND_ORIGINAL");assert.deepEqual([oldSecond.id,oldSecond.requestKey,oldSecond.body,oldSecond.created,oldSecond.state],[second.id,second.requestKey,second.body,second.created,"withdrawn"]);
  const collision=enqueue("ssh-replacement:collision","RESERVED");assert.throws(()=>service("primary.queueEdit",change("edit","collision",first.id,"NO"),owner),/Replacement request key/);assert.equal(view().queue.find(x=>x.id===first.id).state,"pending");
  service("primary.queueWithdraw",{...scope,queueId:collision.id});
  assert.throws(()=>service("primary.queueDelete",{...change("delete","wrong-bot",first.id),botId:sender.id},owner),/identity mismatch|not registered/);
  let calls=0;assert.throws(()=>trackedRun(stale,()=>{},()=>{calls++;throw Error("stale launch")}),/changed/);assert.equal(calls,0);
  const inbound=service("inbox.next"),next=service("primary.queueNext");assert.equal(next.primaryQueueId,e.replacementId);assert.equal(next.queuedAt,replacement.created);assert(inbound.queuedAt<next.queuedAt);
  trackedRun(inbound,()=>{},(q,emit)=>{emit({session:"change-provider"});emit({done:true,exitCode:0});return {kill(){}};});assert.equal(service("message.get",{id:incoming.id}).state,"completed");
  let finish,credential;trackedRun(next,()=>{},(q,emit)=>{calls++;assert.equal(q.session,"change-provider");assert.equal(q.primaryInput,edit.body);finish=emit;credential=q.serviceCredential;return {kill(){}};});
  try{
    assert.throws(()=>service("primary.queueDelete",change("delete","active",replacement.id),owner),/Only unstarted/);
    assert.throws(()=>service("primary.queueEdit",change("edit","active-edit",replacement.id,"NO"),owner),/Only unstarted/);
    assert.throws(()=>service("primary.queueDelete",change("delete","actor",first.id),{...owner,credential}),/owner operation/);
    const pending=change("delete","first-delete",first.id);assert.deepEqual(service("primary.queueDelete",pending,owner).orderIds,[replacement.id]);
  }finally{finish({done:true,exitCode:0});}
  assert.equal(calls,1);assert.equal(service("primary.queueNext"),null);assert.deepEqual(receipt(edit),e);assert.deepEqual(receipt(del),d);
  const db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"),{readOnly:true});try{assert.equal(db.prepare("SELECT COUNT(*) AS n FROM primary_queue WHERE requestKey=?").get(e.replacementKey).n,1);assert.equal(db.prepare("SELECT COUNT(*) AS n FROM primary_queue_mutations WHERE requestKey=?").get(edit.key).n,1);}finally{db.close();}
  commit();assert.throws(()=>receipt(edit),/base or branch changed/);
});

test("actual independent SQLite processes race dispatch against pending edit and delete without duplicate provider launch",{timeout:15000},async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-edit-dispatch-race-")),prior=process.env.UWA_STATE_DIR;
  const root=path.join(temp,"repo");fs.mkdirSync(root);process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>spawnSync("git",["-C",root,...args],{encoding:"utf8"});
  assert.equal(git("init","-q","--initial-branch=main").status,0);assert.equal(git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture").status,0);
  const bot=service("bot.create",{name:"Race Owner",agent:"opencode",inboxRoot:root}),primary=service("primary.ensure",{botId:bot.id,root});
  const binding={nodeId:primary.nodeId,root:fs.realpathSync(root),repoRoot:fs.realpathSync(root),base:git("rev-parse","HEAD").stdout.trim(),branch:"main"},scope={id:primary.id,botId:bot.id,binding},owner={expectedNode:binding.nodeId,queueOrderOwner:true,incomingQueueOwner:true};
  const {trackedRun}=require("../service.cjs"),H=s=>require("node:crypto").createHash("sha256").update(s).digest("hex");
  const log=path.join(temp,"providers"),source=require.resolve("../service.cjs");
  function racer(kind,data){
    const script=`const {service,trackedRun}=require(${JSON.stringify(source)}),fs=require('node:fs');const kind=${JSON.stringify(kind)},data=${JSON.stringify(data)},owner=${JSON.stringify(owner)},log=${JSON.stringify(log)};process.stdout.write('READY\\n');process.stdin.resume();process.stdin.on('end',()=>{try{let value;if(kind==='dispatch'){const r=trackedRun(data,()=>{},(q,emit)=>{fs.appendFileSync(log,q.primaryInput+'\\n');emit({session:'race-provider'});emit({done:true,exitCode:0});return {kill(){}};});value={id:r.id};}else value=service(kind,data,owner);console.log(JSON.stringify({ok:true,value}));}catch(e){console.log(JSON.stringify({ok:false,error:e.message}));}});`;
    const child=spawn(process.execPath,["-e",script],{env:process.env,stdio:["pipe","pipe","pipe"]});let buffer="",err="",resolveReady;const ready=new Promise(r=>resolveReady=r);child.stdout.setEncoding("utf8").on("data",v=>{buffer+=v;if(buffer.includes("READY\n"))resolveReady();});child.stderr.setEncoding("utf8").on("data",v=>err+=v);
    const done=once(child,"close").then(([code])=>{assert.equal(code,0,err+buffer);return JSON.parse(buffer.trim().split("\n").at(-1));});
    t.after(()=>{if(child.exitCode===null)child.kill();});return {child,ready,done};
  }
  for(const action of ["edit","delete"]){
    fs.writeFileSync(log,"");const body="ORIGINAL_"+action,row=service("primary.queueEnqueue",{...scope,key:"race-"+action,body});
    const rev=service("primary.desktopView",scope,owner).queueRevision,stale=service("primary.queueNext"),edited="REPLACEMENT_"+action;
    const intent={...scope,key:"ssh-change:dispatch-"+action,queueId:row.id,expectedRevision:rev,action,...(action==="edit"?{body:edited,bodyDigest:H(edited)}:{})};
    const a=racer("dispatch",stale),b=racer(action==="edit"?"primary.queueEdit":"primary.queueDelete",intent);
    await Promise.all([a.ready,b.ready]);a.child.stdin.end("go");b.child.stdin.end("go");
    const [dispatch,change]=await Promise.all([a.done,b.done]);assert.equal(Number(dispatch.ok)+Number(change.ok),1,[dispatch,change]);
    if(change.ok){
      assert.match(dispatch.error,/changed/);assert.equal(service("primary.queueEnqueue",{...scope,key:"race-"+action,body}).state,"withdrawn");
      if(action==="edit"){const next=service("primary.queueNext");assert.equal(next.primaryQueueId,change.value.replacementId);trackedRun(next,()=>{},(q,emit)=>{fs.appendFileSync(log,q.primaryInput+"\n");emit({session:"race-provider"});emit({done:true,exitCode:0});return {kill(){}};});}
      assert.equal(fs.readFileSync(log,"utf8"),action==="edit"?edited+"\n":"");
    }else{assert.match(change.error,/changed|Only unstarted/);assert.equal(fs.readFileSync(log,"utf8"),body+"\n");}
    assert.equal(service("primary.queueNext"),null);
  }
});

test("exact provider conflict owner closure retains unknown audit and permits only evidenced maintenance drain",t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-conflict-maintenance-")),prior=process.env.UWA_STATE_DIR;
  const root=path.join(temp,"repo");fs.mkdirSync(root);process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const git=(...args)=>require("node:child_process").execFileSync("git",["-C",root,...args],{encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  git("init","-q","--initial-branch=main");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","fixture");
  const bot=service("bot.create",{name:"Closure Maintenance",agent:"opencode"}),primary=service("primary.ensure",{botId:bot.id,root});
  const binding={nodeId:primary.nodeId,root:fs.realpathSync(root),repoRoot:fs.realpathSync(root),base:git("rev-parse","HEAD"),branch:"main"};
  const scope={binding,id:primary.id,botId:bot.id},owner={expectedNode:binding.nodeId,incomingQueueOwner:true,queueConflictOwner:true},view=()=>service("primary.desktopView",scope,owner);
  const status=()=>service("maintenance.status",{},{maintenanceOwner:true});
  const {trackedRun}=require("../service.cjs");
  service("primary.queueEnqueue",{...scope,key:"closure-establish",body:"FIRST"});
  const established=trackedRun(service("primary.queueNext"),()=>{},(_,emit)=>{emit({session:"original"});emit({done:true,text:"ok",exitCode:0});});
  assert.equal(service("task.get",{id:established.id}).state,"completed");
  const admitted=service("primary.queueEnqueue",{...scope,key:"closure-conflict",body:"SECOND"});
  const mismatched=trackedRun(service("primary.queueNext"),()=>{},(_,emit)=>{emit({session:"wrong"});emit({done:true,exitCode:0});});
  assert.equal(service("task.get",{id:mismatched.id}).state,"unknown");
  const observed=view(),row=observed.queue.find(r=>r.id===admitted.id);assert(row.providerConflict);
  const intent={...scope,key:"ssh-conflict:maintenance-evidence",queueId:admitted.id,...row.providerConflict,expectedRevision:observed.queueRevision,acknowledgedUnknown:true};
  assert(status().blockers.tasks>0);assert(status().blockers.queues>0);
  const receipt=service("primary.queueConflictClose",intent,owner);
  assert.equal(receipt.originalResult,"unknown");assert.equal(receipt.state,"failed");assert(view().queuePaused);
  assert.equal(status().blockers.finalEvents,0,"exact administrative closure is not a missing terminal receipt");
  assert(Object.values(status().blockers).every(n=>n===0));
  const db=new (require("node:sqlite").DatabaseSync)(path.join(process.env.UWA_STATE_DIR,"state.sqlite"));
  try{
    const stored=db.prepare("SELECT * FROM primary_queue_mutations WHERE requestKey=?").get(intent.key);
    db.prepare("DELETE FROM primary_queue_mutations WHERE requestKey=?").run(intent.key);
    assert.equal(status().blockers.finalEvents,1,"a closed state alone cannot replace original durable evidence");
    db.prepare("INSERT INTO primary_queue_mutations VALUES (?,?,?,?)").run(stored.requestKey,stored.sessionId,stored.fingerprint,stored.receipt);
    const terminal=db.prepare("SELECT * FROM task_events WHERE seq=? AND taskId=?").get(intent.terminalSeq,intent.taskId);
    db.prepare("DELETE FROM task_events WHERE seq=?").run(terminal.seq);
    assert.equal(status().blockers.finalEvents,1,"receipt without exact original unknown terminal evidence is blocked");
    db.prepare("INSERT INTO task_events(seq,taskId,time,event) VALUES (?,?,?,?)").run(terminal.seq,terminal.taskId,terminal.time,terminal.event);
    const audit=db.prepare("SELECT * FROM task_events WHERE taskId=? AND json_extract(event,'$.ownerReconciledProviderConflict')=1").get(intent.taskId);
    db.prepare("DELETE FROM task_events WHERE seq=?").run(audit.seq);
    assert.equal(status().blockers.finalEvents,1,"receipt without owner reconciliation audit is blocked");
    db.prepare("INSERT INTO task_events(seq,taskId,time,event) VALUES (?,?,?,?)").run(audit.seq,audit.taskId,audit.time,audit.event);
    assert.equal(status().blockers.finalEvents,0);
  }finally{db.close();}
  assert.deepEqual(service("primary.queueConflictReceipt",intent,owner),receipt);
  assert.equal(service("task.get",{id:mismatched.id}).providerSession,"original");
});
