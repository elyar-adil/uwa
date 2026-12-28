import test from "node:test";
import "./checks/reading-position.test.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ssh from "./ssh.cjs";
import backend from "./backend.cjs";
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test("SSH config preserves comments and defaults, reads includes, rejects duplicates and newlines", (t) => {
  const dir = temp(t),
    config = path.join(dir, "config"),
    prior = process.env.UWA_SSH_CONFIG;
  process.env.UWA_SSH_CONFIG = config;
  t.after(() => {
    if (prior) process.env.UWA_SSH_CONFIG = prior;
    else delete process.env.UWA_SSH_CONFIG;
  });
  fs.writeFileSync(
    config,
    "# original\nInclude " +
      dir +
      "/hosts-*\nHost a b\n  User bob\nHost *\n  Port 22\n",
  );
  fs.writeFileSync(path.join(dir, "hosts-1"), "Host other\n  User alice\n");
  if (process.platform === "win32") {
    // Windows OpenSSH rejects inherited write access on included files.
    const user = execFileSync("whoami", { encoding:"utf8" }).trim();
    execFileSync("icacls", [path.join(dir,"hosts-1"), "/inheritance:r", "/grant:r", user + ":F"]);
  }
  assert.deepEqual(ssh.hosts().hosts, ["a", "b", "other"]);
  const item = {
    alias: "dev",
    hostname: "localhost",
    port: "22466",
    user: "alice",
    identity: "~/.ssh/my key",
  };
  ssh.saveHost(item);
  assert.throws(() => ssh.saveHost(item));
  assert.throws(() =>
    ssh.saveHost({ ...item, alias: "invalid", identity: "file\nHost new" }),
  );
  assert.match(fs.readFileSync(config, "utf8"), /^# original/);
  const out = execFileSync("ssh", ["-G", "-F", config, "dev"], {
    encoding: "utf8",
  });
  assert.match(out, /port 22466/);
  assert.match(out, /user alice/);
  assert.match(out, /identityfile ~\/.ssh\/my key/);
});
for (const target of ["", ...(process.env.TEST_LOOPBACK ? ["dev"] : [])])
  test("Project " + (target || "local"), { timeout: 45000 }, async (t) => {
    const root = temp(t);
    const git = (...a) => execFileSync("git", a, { cwd: root });
    git("init", "-q");
    git("config", "user.email", "test@example.invalid");
    git("config", "user.name", "test");
    const call = (op, extra = {}) =>
      backend.request({
        root,
        target,
        op,
        path: ["save", "read", "create"].includes(op) ? "hello.txt" : "",
        ...extra,
      });
    assert.equal((await call("info")).root, fs.realpathSync(root));
    await call("create");
    const { version } = await call("read");
    await call("save", { version, body: "你好" });
    await assert.rejects(call("save", { version, body: "冲突" }));
    await assert.rejects(call("read", { path: "../config" }));
    assert.equal((await call("search", { query: "你好" })).length, 1);
    await call("stage");
    await call("commit", { message: "initial" });
    assert.match(await call("log"), /initial/);
    const p = backend.launch({ target, root, cols: 80, rows: 24 }, () => {});
    const windows = process.platform === "win32" && !target;
    let exited = false;
    try {
      await new Promise((resolve, reject) => {
        let text = "";
        p.onData((data) => {
          text += data;
          if (!windows && text.includes("uwa42")) resolve();
        });
        p.onExit(() => {
          exited = true;
          if (text.includes("uwa42")) resolve();
          else reject(Error(text));
        });
        // Wait for PowerShell to release the working directory before cleanup.
        p.write(windows ? "'uwa'+42; exit\r" : "printf 'uwa%d' 42\r");
      });
    } finally {
      if (!exited) p.kill(process.platform === "win32" ? undefined : "SIGKILL");
    }
  });
import bots from "./bots.cjs";
import { randomBytes } from "node:crypto";
test("Provider bursts preserve all text, tool boundaries and session changes", async () => {
  const events = [];
  const send = bots.providerStream(event => events.push(event));
  for (let i = 0; i < 96; i++)
    bots.parseEvent({type: "text", sessionID: "a", part: {text: "字"}}, send);
  await Promise.resolve();
  assert.deepEqual(events, [{session: "a"}, {text: "字".repeat(96)}]);
  const tool = {id: "tool1", name: "read"};
  for (const event of [{text:"a"}, {tool}, {text:"b"}, {session:"b"}, {text:"c"}, {done:true}])
    send(event);
  assert.deepEqual(events.slice(2), [{text:"a"}, {tool}, {text:"b"}, {session:"b"}, {text:"c"}, {done:true}]);
  await Promise.resolve();
  assert.equal(events.length, 8);
  const next = bots.providerStream(event => events.push(event));
  next({text: "😀".repeat(32768)});
  next({text: "tail"});
  next({done:true, error:"stopped"});
  assert.equal(events.at(-3).text.length, 65536);
  assert.deepEqual(events.slice(-2), [{text: "tail"}, {done:true, error:"stopped"}]);
  events.length = 0;
  const large = "字".repeat(65535) + "😀" + "\0".repeat(80000) + "长".repeat(380000);
  next({text:large});
  next({done:true});
  assert.equal(events.map(e=>e.text).join(""),large);
  assert.ok(events.slice(0,-1).every(e=>e.text.length<=65536 && e.text.isWellFormed()));
  assert.deepEqual(events.at(-1), {done:true});
});
test("Provider protocol, handoff and SSH invocation", () => {
  const result = [];
  for (const e of [
    { type: "thread.started", thread_id: "c1" },
    { type: "item.completed", item: { type: "agent_message", text: "one" } },
    {
      type: "assistant",
      session_id: "a1",
      message: { content: [{ type: "text", text: "two" }] },
    },
    { type: "message", role: "assistant", content: "three" },
    { type: "text", sessionID: "o1", part: { text: "four" } },
  ])
    bots.parseEvent(e, (x) => result.push(x));
  assert.deepEqual(result.map((x) => x.text?.trim()).filter(Boolean), [
    "one",
    "two",
    "three",
    "four",
  ]);
  for (const agent of ["codex", "claude", "gemini", "opencode"]) {
    const [bin, args, stdin] = bots.invocation({
      root: "/tmp/joe's repo",
      agent,
      target: "dev",
      prompt: "test prompt",
      session: "thread-123",
    });
    assert.equal(bin, "ssh");
    assert(args.includes("-T"));
    assert.match(args.at(-1), /thread-123/);
    assert.equal(stdin, "test prompt");
  }
});
for (const target of ["", ...(process.env.TEST_LOOPBACK ? ["dev"] : [])])
  test(
    "Isolated worktree review and guarded integration " + target,
    async (t) => {
      const root = path.join(temp(t), "repo");
      fs.mkdirSync(root);
      const git = (...args) => execFileSync("git", args, { cwd: root });
      git("init", "-q");
      const f = path.join(root, "example.txt");
      git("config", "core.autocrlf", "false");
      fs.writeFileSync(f, "original\n");
      git("add", ".");
      git(
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "init",
      );
      const id = randomBytes(6).toString("hex");
      const call = (op, params = {}) =>
        backend.request({ root, target, op, id, ...params });
      const work = await call("worktree");
      const b = path.join(work.root, "example.txt");
      fs.writeFileSync(b, "revision\n");
      assert.match(await call("review", work), /\+revision/);
      const preview = await call("integrate", { base: work.base });
      fs.writeFileSync(b, "newer\n");
      const changed = await call("integrate", {
        base: work.base,
        hash: preview.hash,
      });
      assert.notEqual(preview.hash, changed.hash);
      assert.equal(fs.readFileSync(f, "utf8"), "original\n");
      await call("integrate", { base: work.base, hash: changed.hash });
      assert.equal(fs.readFileSync(f, "utf8"), "newer\n");
      await assert.rejects(
        call("integrate", { base: work.base, hash: changed.hash }),
      );
      const gbk = Buffer.from("c4e3bac30a","hex");
      fs.writeFileSync(path.join(work.root, "legacy.txt"), gbk);
      git("-C",work.root,"add","legacy.txt");
      await assert.rejects(call("integrate", {base:work.base}), /UTF-8/);
      assert.equal(fs.existsSync(path.join(root,"legacy.txt")),false);
    },
  );
import projects from "./projects.cjs";
test("Project creation protects existing files and handles an unborn branch", async (t) => {
  const dir = temp(t);
  for (const name of ["..", "../other", ".", "new/child", "bad\\name"])
    await assert.rejects(projects.createProject(dir, { name }));
  const root = await projects.createProject(dir, { name: "新项目" });
  await assert.rejects(projects.createProject(dir, { name: "新项目" }));
  const info = await backend.request({ op: "info", root });
  assert.equal(info.head, "");
  assert.equal(info.repository, true);
  assert.equal(info.branch, "main");
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--allow-empty",
      "-qm",
      "base",
    ],
    { cwd: root },
  );
  assert.match(
    (await backend.request({ op: "info", root })).head,
    /^[a-f0-9]{40,64}$/,
  );
});
test("Clone accepts remote repositories without embedded secrets", () => {
  for (const url of [
    "https://example.org/a/b.git",
    "git@dev:group/repo.git",
    "ssh://user@dev:2222/group/repo",
  ])
    assert.equal(projects.validateRemote(url), url);
  for (const url of [
    "file:///tmp/x",
    "--help",
    "https://name:credential@example.org/a",
    "http://example.org/a",
    "https://example.org/a?token=abc",
    "/tmp/x",
  ])
    assert.throws(() => projects.validateRemote(url));
});

test("Model menus keep defaults, isolate engines and preserve previous IDs", async () => {
  const { modelOptions } = await import("./model-catalog.js");
  for (const [engine, example] of Object.entries({
    codex: "gpt-5.4", claude: "sonnet", gemini: "flash", opencode: "host/model"
  })) {
    const options = modelOptions(engine, "custom/id", ["host/model"], "");
    assert.equal(options[0], "");
    assert.ok(options.includes(example));
    assert.ok(options.includes("custom/id"));
    assert.equal(options.includes("host/model"), engine === "opencode");
    assert.deepEqual(modelOptions(engine, example, ["host/model"], example.toUpperCase()).filter(id => id === example), [example]);
  }
});

test("Primary activities merge follow-ups, preserve results and never infer success from a list", async () => {
  const { runningActivities, finishActivities, activityGuide, activityText } = await import("./bot-activities.js");
  const group = {};
  let n = 0;
  const uid = () => String(++n);
  const user = {body:"今天做两件事：\n1. 看代码\n2. 更新文档"};
  assert.deepEqual(runningActivities(user),[]);
  assert.equal(activityText("回答\n```uwa-activities\n[{",true),"回答");
  finishActivities(group,user,{body:"普通回复"},true,uid,1);
  assert.equal(group.activities,undefined);
  const report = data => "已检查。\n```uwa-activities\n"+JSON.stringify(data)+"\n```";
  const answer = {body:report([
    {id:"1",title:"审查代码",state:"done",note:"测试通过"},
    {title:"更新文档",state:"waiting",note:"需要确认语言"},
  ])};
  assert.equal(activityText(answer.body),"已检查。");
  finishActivities(group,user,answer,true,uid,2);
  assert.equal(answer.body,"已检查。");
  assert.deepEqual(user.activityIds,["1","2"]);
  assert.deepEqual(group.activities.map(x=>x.state),["done","waiting"]);
  const follow = {body:"关于「更新文档」，用中文"};
  const result = {body:report([{id:"2",title:"更新文档",note:"已写入",state:"done"}])};
  finishActivities(group,follow,result,false,uid,3);
  assert.equal(group.activities[1].state,"waiting");
  finishActivities(group,follow,result,true,uid,4);
  assert.equal(group.activities.length,2);
  assert.equal(group.activities[1].state,"done");
  assert.deepEqual(follow.activityIds,["2"]);
  assert.match(activityGuide(group.activities),/已写入/);
  const other = {};
  for(const body of [report([{state:"done"}]),report([]),report([{title:"x",state:"done",note:""}])+"\nexample"]) {
    assert.equal(activityText(body),body);
    finishActivities(other,{body:"你好"},{body},true,uid,5);
  }
  assert.equal(other.activities,undefined);
});

test("Room messages route to exact, distinct members and default to the first", async () => {
  const { roomRecipients, mentionQuery, canMentionAfter } = await import("./room.js");
  const bots = ["Milo", "Lu", "Luna", "Lu Chen", "舟", "舟舟"].map(name => ({name}));
  const names = text => roomRecipients(bots, text).map(b => b.name);
  assert.deepEqual(names("hi"), ["Milo"]);
  assert.deepEqual(names("@Luna，看看 @Lu Chen @Luna"), ["Luna", "Lu Chen"]);
  assert.deepEqual(names("abc@Lu @Lu/file.js @Luna.md"), ["Milo"]);
  assert.deepEqual(names("请@Luna帮我找@舟舟确认"), ["Luna","舟舟"]);
  assert.deepEqual(names("「@舟」和@Lu Chen一起看"), ["舟","Lu Chen"]);
  assert.deepEqual(names("@Luna@舟舟帮忙"), ["Luna","舟舟"]);
  assert.deepEqual(names("请@Lunatic帮忙 @Lu.txt test@Luna.com"), ["Milo"]);
  assert.equal(mentionQuery(bots,"请@Lu"),"Lu");
  assert.equal(mentionQuery(bots,"请@Luna@舟"),"舟");
  assert.equal(mentionQuery(bots,"user@Lu"),null);
  assert.equal(canMentionAfter(bots,"请@Luna"),true);
  assert.equal(canMentionAfter(bots,"src/"),false);
  assert.deepEqual(names("【邀请】@Luna…问问@舟舟"), ["Luna","舟舟"]);
  assert.deepEqual(names("请@Luna.md @./舟舟 @src/@Lu"), ["Milo"]);
});

test("Contacts migrate once across workspaces without losing namesakes", async () => {
  const { contacts, addContact } = await import("./contacts.js");
  const storage = {
    getItem(k) {return this[k]??null},
    setItem(k,v) {this[k]=v},
    'profiles:[null,null,"/a"]': '[{"id":"1","name":"Milo"}]',
    'profiles:["ssh",22,"/b"]': '[{"id":"2","name":"Milo"}]',
    'rooms:[null,null,"/a"]': '[{"id":"3","name":"Team"}]',
  };
  const list = contacts(storage,"profiles");
  assert.equal(list.length,2);
  assert.equal(new Set(list.map(item=>item.name)).size,2);
  assert.equal(contacts(storage,"rooms")[0].id,"3");
  addContact(storage,"profiles",{id:"4",name:"Koda"});
  assert.equal(contacts(storage,"profiles").length,3);
  assert.equal(storage['profiles:[null,null,"/a"]'],'[{"id":"1","name":"Milo"}]');
});

test("Bot proposals require a complete block and one unambiguous local target",async()=>{
  const { readProposal } = await import("./bot-proposals.js");
  const luna = {id:"l", name:"Luna", agent:"codex", model:"demo"};
  const data = {action:"update", name:"Luna", agent:"opencode", model:"demo/chat"};
  const block = obj => "请确认。\n```uwa-bot\n"+JSON.stringify(obj)+"\n```";
  const text = block(data);
  assert.deepEqual(readProposal(text,[luna]),{body:"请确认。",proposal:{
    id:"l", name:"Luna", agent:"opencode", model:"demo/chat", before:{agent:"codex",model:"demo"}
  }});
  for (const profiles of [[], [{...luna,remote:true}], [luna,{...luna,id:"other"}]])
    assert.equal(readProposal(text,profiles),undefined);
  for (const invalid of [text.slice(0,-1), text+"\n还有内容",block({...data,action:"create"}),
      block({...data,agent:"missing"}),block({...data,model:"invalid\nmodel"})])
    assert.equal(readProposal(invalid,[luna]),undefined);
});

test("CLI activity combines starts and results and keeps provider details",async()=>{
 const {recordTool,activitySummary}=await import("./activity.js");
 const log=[], calls=new Map();
 for(const e of [
 {type:"item.started",item:{type:"command_execution",id:"a",command:"npm test"}},
 {type:"item.completed",item:{type:"command_execution",id:"a",command:"npm test",exit_code:1,aggregated_output:"failed"}},
 {type:"tool_use",part:{tool:"read",callID:"b",state:{input:{filePath:"README.md"},status:"completed",output:"hello"}}},
 {type:"assistant",message:{content:[{type:"tool_use",name:"Bash",id:"c",input:{command:"pwd"}}]}},
 {type:"user",message:{content:[{type:"tool_result",tool_use_id:"c",content:"/demo"}]}},
 {type:"tool_use",tool_id:"d",tool_name:"run_shell_command",parameters:{command:"ls"}},
 {type:"tool_result",tool_id:"d",status:"success",output:"token=secretvalue"},
 ])bots.parseEvent(e,ev=>recordTool(log,calls,ev.tool));
 assert.equal(log.length,4);
 assert.equal(activitySummary(log),"3 条命令 · 1 次读取");
 assert.equal(log[0].tool.status,"failed");
 assert.equal(log[0].tool.output,"failed");
 assert.equal(log[1].tool.path,"README.md");
 assert.equal(log[2].tool.command,"pwd");
 assert.equal(log[2].tool.output,"/demo");
 assert(!log[3].tool.output.includes("secretvalue"));
 for(const agent of ["opencode","gemini"]){
  const [,args,input]=bots.invocation({agent,root:"/tmp",prompt:"Hi"});
  assert(!args.join(" ").includes("标准输入"));
  assert.equal(input,"Hi");
 }
});

import MarkdownIt from "markdown-it";
import { markViews } from "./rich-format.js";
import { createHash } from "node:crypto";

test("only explicit, complete, top-level Uwa views are interactive", () => {
  const md = new MarkdownIt();
  function count(text) {
    const tokens = md.parse(text, {});
    markViews(tokens, text);
    return tokens.filter((t) => t.attrGet("data-embed")).length;
  }
  const view = "```uwa-ui\n<button>Go</button>\n```";
  assert.equal(count(view + "\n\n" + view), 2);
  assert.equal(count(view + "\n\n" + view.slice(0, -1)), 1);
  assert.equal(count(view.replace("uwa-ui", "html")), 0);
  assert.equal(count(view.replace("uwa-ui", "js")), 0);
  assert.equal(count(view.replace(/^/gm, "> ")), 0);
  assert.equal(count(view.replace(/\n```$/, "\n    ```")), 0);
  assert.equal(count(view.replace("Go", "x".repeat(200001))), 0);
});

test("desktop and browser CSP match the embedded runtime", () => {
  const hash = createHash("sha256")
    .update(fs.readFileSync("frame-runtime.txt"))
    .digest("base64");
  for (const file of ["index.html", "src-tauri/tauri.conf.json"]) {
    const content=fs.readFileSync(file, "utf8");
    assert.ok(content.includes("'sha256-" + hash + "'"));
    assert.equal(content.match(/connect-src ([^"]+)/)[1],"ipc: http://ipc.localhost https://api.github.com");
  }
});


test("Desktop project history keys are stable across SSH aliases and split across nodes", async () => {
  const { workspaceKey, remoteLabel, revisionChanged } = await import("./workspace-identity.js");
  const project = {target:"dev", port:"22", root:"/work/repo",
    binding:{nodeId:"first-node",root:"/work/repo",repoRoot:"/work/repo",base:"old",branch:"main"}};
  const alias = {...project, target:"alias", port:"2200"};
  assert.equal(workspaceKey(project), workspaceKey(alias));
  const other = {...project, binding:{...project.binding,nodeId:"second-node"}};
  const legacy = {...project, binding:null};
  assert.notEqual(workspaceKey(project), workspaceKey(other));
  assert.notEqual(workspaceKey(project), workspaceKey(legacy));
  assert.match(remoteLabel(project), /first-no/);
  assert.match(remoteLabel(legacy), /未绑定/);
  const next = {...project,binding:{...project.binding,base:"new"}};
  assert.equal(workspaceKey(project), workspaceKey(next));
  assert(revisionChanged(project.binding,next.binding));
  assert(!revisionChanged(project.binding,alias.binding));
});

test("queue migration/recovery never retries a claimed message, and room turn reconciles all recipients", async () => {
  const {queue,recoverQueues,queueRows,finishQueuedRun}=await import("./chat-queue.js");
  let id=0;
  const first={id:"a",queued:"legacy",pendingRun:{id:"claimed",room:false},messageQueue:[{id:"claimed",state:"sending",text:"unknown",created:1}]};
  const g={id:"g",mode:"solo",time:2,bots:[first]};
  assert(recoverQueues(g,()=>String(++id)));
  assert.deepEqual(queue(g,first).map(x=>x.state),["unknown","pending"]);
  assert.equal(queueRows(g)[1].entry.text,"legacy");
  assert(first.queuePaused);
  finishQueuedRun(g,first,"success");
  assert.equal(queue(g,first).length,1);
  assert(first.queuePaused); // Restart confirmation still applies.
  for(const reason of ["Bot 正在处理收件箱，完成后自动发送","Bot 正在执行其他任务，完成后自动发送"]){
    const b={messageQueue:[{id:"waiting",state:"pending",text:"same intent"}],queuePaused:reason};
    recoverQueues({bots:[b],mode:"solo"},()=>"never");
    assert.equal(b.queuePaused,"重新打开应用，确认后继续");
    assert.equal(b.messageQueue[0].id,"waiting");
  }
  const a={id:"a",pendingRun:{id:"room",room:true}},b={id:"b",pendingRun:{id:"room",room:true}};
  const room={mode:"room",bots:[a,b],roomQueue:[{id:"room",state:"sending",recipients:["a","b"],results:{a:"starting",b:"starting"},created:1},{id:"next",state:"pending",created:2}]};
  finishQueuedRun(room,a,"success");
  assert.equal(room.roomQueue[0].state,"sending");
  finishQueuedRun(room,b,"unknown");
  assert.equal(room.roomQueue[0].state,"unknown");
  assert.equal(room.roomQueue[1].state,"pending");
  assert.match(room.queuePaused,/未知/);
});
test("pending queue reorder never crosses an admitted or unknown barrier",async()=>{
  const {pendingRange,movePending,queueRows}=await import("./chat-queue.js");
  const row=(id,state="pending",created=0)=>({id,state,created});
  const running=row("running","sending"),a=row("a","pending",1),b=row("b","pending",2),unknown=row("unknown","unknown"),c=row("c","pending",3),d=row("d","pending",4);
  const list=[running,a,b,unknown,c,d];
  assert.deepEqual(pendingRange(list,b),{index:2,first:1,last:2});
  assert(!movePending(list,b,0));assert(!movePending(list,b,4));assert(!movePending(list,unknown,1));
  assert(movePending(list,b,1));assert(movePending(list,d,4));
  const bot={messageQueue:list},g={mode:"solo",bots:[bot]};
  assert.deepEqual(queueRows(g).map(x=>x.entry.id),["running","b","a","unknown","d","c"]);
});
test("tab order uses live references and only restores valid durable groups",async()=>{
  const {orderedTabs,moveTab,savedChatTabs}=await import("./tab-order.js");
  const a={},b={},file={},foreign={},live=[a,b,file];
  const tabs=orderedTabs([foreign,file,a,a],live);assert.deepEqual(tabs,[file,a,b]);
  assert(!moveTab(tabs,foreign,0));assert(!moveTab(tabs,b,3));assert(moveTab(tabs,b,1));assert.deepEqual(tabs,[file,b,a]);
  const g1={id:"one",mode:"solo",bots:[{id:"bot1"}]},g2={id:"two",mode:"parallel",bots:[{id:"bot2"}]};
  const saved=savedChatTabs(JSON.stringify({tabs:[{id:"two",focus:"all"},{id:"foreign"},{id:"two"},{id:"one",focus:"removed"}],active:"two"}),[g1,g2]);
  assert.deepEqual(saved,{tabs:[{group:g2,focus:"all"},{group:g1,focus:"bot1"}],active:"two"});
  assert.deepEqual(savedChatTabs("malformed",[g1]),{tabs:[],active:null});
});
test("existing conversation drafts persist without mixing ephemeral new tabs", async()=>{
  const {createDraftStore}=await import("./composer-input.js");
  const data=new Map(),store={get length(){return data.size;},key:i=>[...data.keys()][i],getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const drafts=createDraftStore(store);
  drafts.set("group:bot","draft one");drafts.set("group:peer","draft two");drafts.set("new-tab","transient");
  const reopened=createDraftStore(store);
  assert.equal(reopened.get("group:bot"),"draft one");
  assert.equal(reopened.get("group:peer"),"draft two");
  assert.equal(reopened.get("new-tab"),undefined);
  reopened.delete("group:bot");
  assert.equal(createDraftStore(store).get("group:bot"),undefined);
});


test("Tauri desktop bridge preserves successful replies and normalizes Rust string errors", async () => {
  const previous = globalThis.window;
  const failure = "Uwa service directory must be private and owned by the current user";
  const existing = new Error("existing error");
  let outcome = [];
  globalThis.window = {
    uwa: {},
    __TAURI_INTERNALS__: {
      async invoke(command, args) {
        assert.equal(command, "backend");
        assert.equal(args.method, "request");
        assert.equal(args.data.method, "bot.import");
        if (Array.isArray(outcome)) return outcome;
        throw outcome;
      },
    },
  };
  try {
    const { invoke } = await import("./desktop-bridge.js");
    const args = { method: "request", data: {op: "service", method: "bot.import", data: {profiles: []}} };
    assert.deepEqual(await invoke("backend", args), []);
    outcome = failure;
    await assert.rejects(invoke("backend", args), error => error instanceof Error && error.message === failure);
    outcome = existing;
    await assert.rejects(invoke("backend", args), error => error === existing);
    outcome = {message: "structured error"};
    await assert.rejects(invoke("backend", args), /structured error/);
    outcome = undefined;
    await assert.rejects(invoke("backend", args), /桌面调用失败/);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test("desktop confirmation waits for native asynchronous decision and grants only true", async () => {
  const { confirmOwner } = await import("./confirm-owner.js");
  let resolve,acted=false;
  const deferred=new Promise(r=>{resolve=r;});
  const operation=(async()=>{if(await confirmOwner("install",()=>deferred))acted=true;})();
  await Promise.resolve();
  assert.equal(acted,false,"an unresolved Promise is not affirmative consent");
  assert.equal(await confirmOwner("second",()=>true),false,"parallel confirmation is refused");
  resolve(false);await operation;assert.equal(acted,false);
  assert.equal(await confirmOwner("string",()=>Promise.resolve("Ok")),false);
  assert.equal(await confirmOwner("positive",()=>Promise.resolve(true)),true);
  assert.equal(await confirmOwner("electron cancel",()=>false),false);
  await assert.rejects(confirmOwner("ACL error",()=>Promise.reject(Error("dialog ACL"))),/dialog ACL/);
  assert.equal(await confirmOwner("after rejection",()=>true),true);
});

test("Tauri main window grants only native message dialog; owner callers await confirmation", async () => {
  const { readFileSync } = await import("node:fs");
  const cap=JSON.parse(readFileSync(new URL("./src-tauri/capabilities/default.json",import.meta.url)));
  assert.deepEqual(cap.windows,["main"]);
  assert.deepEqual(cap.permissions.filter(p=>p.startsWith("dialog:")),["dialog:allow-message"]);
  for(const file of ["app.js","peer-routes-ui.js"]){
    const source=readFileSync(new URL("./"+file,import.meta.url),"utf8");
    assert(!/\bconfirm\s*\(/.test(source),file+" may not use synchronous confirmation");
    const hits=source.match(/\bconfirmOwner\s*\(/g)||[];
    const awaited=source.match(/\bawait\s+confirmOwner\s*\(/g)||[];
    assert(hits.length>0);assert.equal(hits.length,awaited.length);
  }
});

test("explicit SSH preparation auto-installs only compatible unpaired observed node and never silently upgrades",async()=>{
  const {prepareServerOnConnect}=await import("./ssh-connect.js");
  const base="a".repeat(40),nodeId="node",binding={nodeId,root:"/repo",repoRoot:"/repo",base,branch:"main"};
  const observed={target:"fixture",root:"/repo",binding:null,head:base,branch:"main",repository:true};
  let calls=[],stages=[];
  const request=async(p,op,extra)=>{
    calls.push([p,op,extra]);
    if(op==="remoteServerStatus")return {state:"setup",required:false};
    if(op==="remoteServerInstall"){assert.equal(extra.authorized,true);assert.equal(p.binding,null);return {nodeId,installed:true};}
    if(op==="info")return {...observed,binding};
  };
  const options={request,stage:s=>stages.push(s),wait:p=>p,assertActive(){}};
  const result=await prepareServerOnConnect(observed,options);
  assert.equal(result.observed.binding.nodeId,nodeId);assert.equal(result.prompt,true);
  assert.deepEqual(calls.map(x=>x[1]),["remoteServerStatus","remoteServerInstall","info","remoteServerStatus"]);
  assert.deepEqual(stages,["检测 Uwa Server","准备 Uwa Server","核对远端节点","核对 Server 身份"]);
  for(const state of ["upgrade","incompatible","repair","ready","degraded"]){
    let n=0;
    const r=await prepareServerOnConnect({...observed,binding},{...options,request:async(p,op)=>{n++;assert.equal(op,"remoteServerStatus");return {state,required:state==="ready"||state==="repair"};}});
    assert.equal(r.status.state,state);assert.equal(n,1);
  }
  let n=0;await prepareServerOnConnect({...observed,serverRequired:true},{...options,request:async()=>{n++;return {state:"setup",required:false};}});assert.equal(n,1);
  await assert.rejects(prepareServerOnConnect(observed,{...options,request:async(p,op,extra)=>op==="info"?{...observed,binding:{...binding,nodeId:"wrong-node"}}:request(p,op,extra)}),/节点/);
});

test("explicit Connect inspects known pinned older Server read-only without starting, sealing or changing trust",async()=>{
  const {prepareServerOnConnect}=await import("./ssh-connect.js");
  const p={target:"fixture",root:"/repo",serverRequired:true,binding:{nodeId:"node",root:"/repo",repoRoot:"/repo",base:"c".repeat(40),branch:"main"}};
  const status={state:"degraded",required:true,pin:{nodeId:"node",fingerprint:"a".repeat(64),created:1},error:"Remote runtime version mismatch"};
  const inspection={state:"verified-older",authenticated:true,version:"2.0.20",reason:"active-or-unconfirmed-work",upgradeSupported:false,quiescenceVerified:false,
    nodeId:"node",workspaceVerified:true,runtime:"d796416730e22bb434c120e93f3ffa8bdcff3a2cb75c1f9bbcba469a4a0aefd8",
    proof:{pin:{...status.pin},target:p.target,port:"",root:p.root,binding:{...p.binding}}};
  const calls=[],stages=[];
  const options={request:async(q,op)=>{calls.push(op);assert.deepEqual(q.binding,p.binding);
    if(op==="remoteServerStatus")return status;
    assert.equal(op,"remoteServerUpgradeStatus");assert.equal(q.serverRequired,true);return inspection;
  },stage:s=>stages.push(s),wait:(work,_ms,mutation)=>{assert.equal(mutation,false);return work;},assertActive(){}};
  const result=await prepareServerOnConnect(p,options);
  assert.deepEqual(calls,["remoteServerStatus","remoteServerUpgradeStatus"]);
  assert.deepEqual(stages,["检测 Uwa Server","检查旧 Server 版本"]);
  assert.equal(result.installed,false);assert.equal(result.prompt,false);
  assert.equal(result.status.state,"degraded");assert.equal(result.status.upgradeObservation,inspection);
  assert.match(result.status.error,/2\.0\.20.*未确认.*未暂停、安装或切换/);
  const noProof=await prepareServerOnConnect(p,{...options,request:async(_,op)=>op==="remoteServerStatus"?status:{state:"unverified",authenticated:false,reason:"unknown-runtime"}});
  assert.match(noProof.status.error,/尚未通过独立身份与已知版本验证/);
  const inspectionFailed=await prepareServerOnConnect(p,{...options,request:async(_,op)=>{if(op==="remoteServerStatus")return status;throw Error("fixture unavailable");}});
  assert.deepEqual(inspectionFailed.status,status);
  let active=true;
  await assert.rejects(prepareServerOnConnect(p,{...options,request:async(_,op)=>{if(op==="remoteServerStatus")return status;active=false;throw Error("cancelled");},assertActive(){if(!active)throw Error("fixture superseded");}}),/superseded/);
});

test("canceling SSH wait after submitted installation does not issue another install while original is unconfirmed",async()=>{
  const {prepareServerOnConnect,serverInstallInFlight}=await import("./ssh-connect.js");
  const p={target:"duplicate-fixture",root:"/repo",binding:null};
  let resolve,submitted=0;
  const original=new Promise(r=>{resolve=r;});
  const request=async(_p,op)=>{
    if(op==="remoteServerStatus")return {state:"setup",required:false};
    if(op==="remoteServerInstall"){submitted++;return original;}
    throw Error("unexpected subsequent request");
  };
  const common={request,stage(){},assertActive(){}};
  await assert.rejects(prepareServerOnConnect(p,{...common,wait:async(work,_ms,mutation)=>{
    if(mutation){await Promise.resolve();throw Error("waiting canceled");}
    return work;
  }}),/waiting canceled/);
  assert.equal(submitted,1);assert(serverInstallInFlight(p));
  await assert.rejects(prepareServerOnConnect(p,{...common,wait:p=>p}),/上一次安装仍未确认/);
  assert.equal(submitted,1);
  resolve({nodeId:"confirmed"});
  await new Promise(r=>setTimeout(r,0));
  assert.equal(serverInstallInFlight(p),false);
});

function updateFixture(tag,overrides={}){
  const prefix="https://github.com/elyar-adil/uwa/releases",base=tag.slice(1).split("-")[0];
  const assets=["Uwa-tauri-mac-arm64.zip",`Uwa_${base}_x64-setup.exe`,`Uwa_${base}_amd64.deb`,"SHA256SUMS.txt"].map(name=>({name,state:"uploaded",size:123,browser_download_url:`${prefix}/download/${tag}/${name}`}));
  return {tag_name:tag,draft:false,prerelease:tag.includes("-preview."),html_url:`${prefix}/tag/${tag}`,assets,...overrides};
}
test("automatic update selection compares numeric preview/stable tags and exact platform assets",async()=>{
  const {parseVersion,compareVersion,selectRelease,platformKey,officialLink}=await import("./update-check.js");
  assert(compareVersion(parseVersion("v2.0.19-preview.20"),parseVersion("v2.0.19-preview.9"))>0);
  assert(compareVersion(parseVersion("v2.10.0"),parseVersion("v2.9.99"))>0);
  assert(compareVersion(parseVersion("v2.0.19"),parseVersion("v2.0.19-preview.20"))>0);
  assert.equal(parseVersion("v2.0.19-preview.020"),null);
  assert.equal(parseVersion("v2.0.19-preview.999999999999999999999"),null);
  assert.equal(platformKey({platform:"macos",arch:"aarch64"}),"mac-arm64");
  assert.equal(platformKey({platform:"win32",arch:"x64"}),"win-x64");
  assert.equal(platformKey({platform:"linux",arch:"x86_64"}),"linux-x64");
  const tampered=updateFixture("v9.0.0");tampered.assets[0].browser_download_url="https://other.invalid/Uwa-tauri-mac-arm64.zip";
  const partial=updateFixture("v8.0.0",{assets:[]});
  const releases=[updateFixture("v2.0.20-preview.9"),updateFixture("v2.0.20-preview.10"),updateFixture("v2.0.19"),updateFixture("v10.0.0",{draft:true}),partial,tampered];
  const upcoming=selectRelease(releases,"preview","v2.0.19-preview.20","mac-arm64");
  assert.equal(upcoming.state,"available");assert.equal(upcoming.candidate.tag,"v2.0.20-preview.10");
  assert.equal(upcoming.candidate.assetName,"Uwa-tauri-mac-arm64.zip");
  assert.equal(selectRelease(releases,"stable","v2.0.19-preview.20","win-x64").candidate.assetName,"Uwa_2.0.19_x64-setup.exe");
  assert.equal(selectRelease(releases,"preview","v2.0.21-preview.1","linux-x64").state,"current");
  assert.equal(selectRelease(releases,"preview","v2.0.19-preview.20","mac-x64").state,"unsupported");
  assert.equal(selectRelease([tampered,partial],"preview","v2.0.19-preview.20","linux-x64").state,"unpublished");
  assert(!officialLink("https://github.com.evil.invalid/elyar-adil/uwa/releases/tag/v2.0.20-preview.10","v2.0.20-preview.10","mac-arm64"));
  assert(!officialLink(upcoming.candidate.assetUrl,"v2.0.20-preview.10","win-x64"));
  assert(officialLink(upcoming.candidate.assetUrl,"v2.0.20-preview.10","mac-arm64"));
});
test("GitHub updater uses fixed unauthenticated endpoint, bounded fetch and global rate/backoff",async()=>{
  const {createUpdateChecker,fetchReleases}=await import("./update-check.js");
  const map=new Map(),storage={getItem:k=>map.get(k)||null,setItem:(k,v)=>map.set(k,v)};
  let t=1700000000000,mode="ok",calls=[];
  const fetcher=async(url,options)=>{
    calls.push(url);assert(url.startsWith("https://api.github.com/repos/elyar-adil/uwa/releases"));
    assert.equal(options.credentials,"omit");assert.equal(options.redirect,"error");assert.equal(options.referrerPolicy,"no-referrer");
    if(mode==="offline")throw Error("offline");
    if(mode==="rate")return new Response("",{status:429,headers:{"Retry-After":"1200"}});
    return new Response(JSON.stringify(url.endsWith("/latest")?updateFixture("v2.0.19"):[updateFixture("v2.0.20-preview.10")]),{status:200});
  };
  const options={currentTag:"v2.0.19-preview.20",platform:"linux-x64",storage,fetcher,now:()=>t};
  const checker=createUpdateChecker(options);
  await checker.check();assert.equal(checker.state.state,"available");assert.equal(calls.length,1);
  await checker.check();await checker.check(true);assert.equal(calls.length,1,"startup cache and manual throttle");
  const restarted=createUpdateChecker(options);await restarted.check();assert.equal(calls.length,1);
  restarted.setChannel("stable");await restarted.check(true);assert.equal(calls.length,2);assert.equal(restarted.state.candidate.tag,"v2.0.19");
  t+=31000;mode="offline";await restarted.check(true);assert.equal(restarted.state.state,"error");
  await restarted.check();assert.equal(calls.length,3,"offline backoff");
  t+=31000;mode="rate";await restarted.check(true);assert(restarted.state.rateLimited);
  restarted.setChannel("preview");await restarted.check(true);assert.equal(calls.length,4,"rate limit applies across channels");
  t+=1200001;mode="ok";await restarted.check(true);assert.equal(calls.length,5);
  await assert.rejects(fetchReleases("preview",{timeout:5,fetcher:()=>new Promise(()=>{})}),/超时/);
  await assert.rejects(fetchReleases("preview",{timeout:5,fetcher:async()=>new Response(new ReadableStream({start(){}}))}),/超时/);
  await assert.rejects(fetchReleases("preview",{fetcher:async()=>new Response("x".repeat(2*1024*1024+1))}),/过大/);
  await assert.rejects(fetchReleases("preview",{fetcher:async()=>({ok:true,status:200,url:"https://evil.invalid",headers:new Headers()})}),/来源/);
  assert.deepEqual(await fetchReleases("stable",{fetcher:async()=>new Response("",{status:404})}),[]);
});


test("OpenCode JSON parser binds only its own top-level sessionID",()=>{
  const events=[];
  bots.parseEvent({type:"text",sessionID:"ses_actual",thread_id:"other-thread",session_id:"other-session",part:{text:"ok"}},e=>events.push(e),false,"opencode");
  bots.parseEvent({type:"text",thread_id:"not-opencode",session_id:"also-not-opencode",part:{text:"second"}},e=>events.push(e),false,"opencode");
  assert.deepEqual(events,[{session:"ses_actual"},{text:"ok"},{text:"second"}]);
});
