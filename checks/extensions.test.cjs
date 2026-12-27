const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const { service, trackedRun } = require("../service.cjs");
const { request } = require("../backend.cjs");
const extensions = require("../extensions.cjs");
const server = require.resolve("./extensions-server.cjs");
const cli = require.resolve("../cli.cjs");
const suffix = name => "extension." + name;
const scope = row => ({root:row.root,id:row.id,version:row.version});
const runCli = (args, token, input = "") => new Promise((resolve,reject) => {
  const env = {...process.env};
  if (token !== undefined) env.UWA_BOT_TOKEN = token;
  else delete env.UWA_BOT_TOKEN;
  const child = spawn(process.execPath,["--no-warnings",cli,...args],{env,windowsHide:true});
  let out = "", err = "";
  child.stdout.setEncoding("utf8").on("data",chunk => out += chunk);
  child.stderr.setEncoding("utf8").on("data",chunk => err += chunk);
  child.on("error",reject);
  child.on("close",code => {
    try { resolve({code,value:JSON.parse(out),err}); }
    catch { reject(Error("CLI did not return JSON "+out+" "+err)); }
  });
  child.stdin.on("error",()=>{});
  child.stdin.end(input);
});
function fixture(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-extensions-")));
  const root = path.join(base,"中文 项目"), other = path.join(base,"two");
  fs.mkdirSync(root);fs.mkdirSync(other);
  const restore = new Map();
  for (const [key,val] of Object.entries({
    UWA_STATE_DIR:path.join(base,"state"),FIXTURE_MCP_OPTION:"selected",FIXTURE_PRIVATE:"not sent",
  })) {
    restore.set(key,process.env[key]);process.env[key]=val;
  }
  const active = new Set();
  t.after(() => {
    for (const finish of active) finish();
    for (const [key,value] of restore)
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    fs.rmSync(base,{recursive:true,force:true,maxRetries:6});
  });
  const bot = service("bot.create",{name:"Alice",agent:"codex"});
  const peer = service("bot.create",{name:"Ben",agent:"opencode"});
  const save = data => service(suffix("save"),{root,...data});
  const assign = (item,tools = [],enabled = true,person = bot) =>
    service(suffix("assign"),{...scope(item),tools,enabled,botId:person.id});
  const probe = (row,options) => request({op:"service",method:suffix("probe"),data:{...scope(row),...options}});
  const mcp = (mode,timeout = 15) => save({kind:"mcp",name:"Server "+mode,
    command:process.execPath,args:[server,mode],env:["FIXTURE_MCP_OPTION"],timeout});
  const launch = (person = bot, extra = {}) => {
    let push, input;
    const handle = trackedRun({root,botId:person.id,agent:person.agent,prompt:"message",...extra},
      ()=>{},(q,emit)=>{push=emit;input=q;return {kill(){}};});
    assert.ok(input);
    const finish = () => { active.delete(finish); push({done:true,exitCode:0}); };
    active.add(finish);
    const actor = {credential:input.serviceCredential};
    return {
      input,actor,handle,finish,
      call:(item,args = {},tool = "echo") => extensions.call({id:item.id,args,tool},service,actor),
      get:(name,data={}) => service(suffix(name),data,actor),
    };
  };
  return {root,other,bot,peer,save,assign,mcp,probe,launch};
}

test("Skills import YAML and ordinary Markdown, JSON import keeps only env names",async () => {
  const {skillDraft,serverDrafts} = await import("../extensions-import.js");
  assert.deepEqual(await skillDraft("\ufeff---\r\nname: Check\r\ndescription: >-\r\n  Review every\r\n  change\r\n---\r\n# Verify"),{
    name:"Check",description:"Review every change",kind:"skill",body:"# Verify",
  });
  assert.equal((await skillDraft("# 评审\n步骤一")).name,"评审");
  await assert.rejects(()=>skillDraft("---\nname: missing separator\n"));
  await assert.rejects(()=>skillDraft("---\nname: &n A\ndescription: *n\n---\nHello"));
  const records = serverDrafts(JSON.stringify({mcpServers:{test:{command:"node",args:["file.js"],env:{MY_VAR:"private"}},remote:{url:"https://invalid.example"}}}));
  assert.equal(JSON.stringify(records).includes("private"),false);
  assert.deepEqual(records[0].env,["MY_VAR"]);
  assert.match(records[1].error,/stdio/);
  assert.deepEqual(serverDrafts('{"mcp":{"servers":{"test":{"type":"local","command":["node","test"]}}}}')[0].args,["test"]);
  assert.throws(()=>serverDrafts("oops"));
});

test("Skills attach only to the granted Bot in the selected directory, edits require fresh grants",t => {
  const {root,other,bot,peer,save,assign,launch} = fixture(t);
  const draft = save({kind:"skill",name:"Draft",body:"owner-selected one"});
  assert.doesNotMatch(launch().input.prompt,/owner-selected one/);
  const skill = assign(draft);
  assert.match(launch().input.prompt,/owner-selected one/);
  assert.doesNotMatch(launch(peer).input.prompt,/owner-selected one/);
  assert.doesNotMatch(launch(bot,{root:other}).input.prompt,/owner-selected one/);
  assert.throws(()=>assign(draft),/刷新/);
  assert.throws(()=>service("extension.read",{id:skill.id,root:other}),/没有/);
  const changed = save({...skill,body:"owner-selected two"});
  assert.deepEqual(changed.grants,[]);
  assert.doesNotMatch(launch().input.prompt,/owner-selected/);
  assert.throws(()=>save({...skill,body:"old write"}),/刷新/);
  assert.throws(()=>save({kind:"skill",name:"draft",body:"alias"}),/同名/);
  const user = launch();
  for (const op of ["read","save","list","assign","delete","acceptProbe","endCall"])
    assert.throws(()=>user.get(op,changed),/无权/);
  assert.throws(()=>service("extension.list",{root},{expectedNode:service("bot.whoami").nodeId}),/本地/);
  service("extension.delete",scope(changed));
  assert.equal(service("extension.list",{root}).items.length,0);
});

test("MCP handshake, paginated discovery and CLI call use scoped authorization", {timeout:60000},async t => {
  const {root,peer,other,bot,mcp,probe,assign,launch} = fixture(t);
  const draft = mcp("normal");
  assert.equal(draft.detected,null);
  assert.throws(()=>assign(draft,["echo"]),/先检测/);
  const checked = await probe(draft);
  assert.deepEqual(checked.tools.map(t => t.name),["echo","other"]);
  assert.equal(checked.tools[0].description,"测试回显");
  assert.throws(()=>assign(checked,["missing"]),/先检测/);
  const existing = launch();
  const grant = assign(checked,["echo"]);
  assert.deepEqual(existing.get("available"),[]);
  assert.deepEqual(launch(peer).get("available"),[]);
  assert.deepEqual(launch(bot,{root:other}).get("available"),[]);
  const user = launch();
  assert.match(user.input.prompt,/uwa mcp tools/);
  assert.equal(user.input.prompt.includes(server),false);
  assert.equal(user.input.prompt.includes("FIXTURE_MCP_OPTION"),false);
  const token = user.actor.credential;
  const list = await runCli(["mcp","list"],token);
  assert.equal(list.code,0);
  assert.deepEqual(list.value,[{id:draft.id,name:draft.name,description:"",tools:["echo"]}]);
  const tools = await runCli(["mcp","tools",draft.id],token);
  assert.equal(tools.code,0);
  assert.deepEqual(tools.value.map(t => t.name),["echo"]);
  assert(!JSON.stringify(tools.value).includes("digest"));
  const call = ["mcp","call",draft.id,"--tool","echo","--arguments-json","-"];
  const ok = await runCli(call,token,JSON.stringify({text:"你好，Uwa"}));
  assert.equal(ok.code,0,JSON.stringify(ok));
  assert.deepEqual(ok.value.structuredContent,{root,configured:"selected",private:[]});
  assert.equal(ok.value.content[0].text,"你好，Uwa");
  assert.equal(ok.err,"");
  for (const invalid of ["[]","2","null","not JSON",JSON.stringify({text:"界".repeat(50000)})])
    assert.notEqual((await runCli(call,token,invalid)).code,0);
  const toolFailure = await runCli(call,token,'{"error":true}');
  assert.equal(toolFailure.code,1);
  assert.equal(toolFailure.value.isError,true);
  const owner = await runCli(["mcp","list"]);
  assert.equal(owner.code,1);
  await assert.rejects(()=>user.call(grant,{},"other"),/未获准/);
  assert.throws(()=>user.get("startCall",{id:draft.id,tool:"echo"}),/未获准/);
  assert.equal(fs.readFileSync(path.join(root,"calls.log"),"utf8"),"echo\necho\n");
  const detail = service("extension.read",scope(grant));
  assert.deepEqual(detail.recent.map(row => row.state),["failed","completed"]);
  assert(!JSON.stringify(detail.recent).includes("你好"));
  const revoked = assign(grant,[],false);
  assert.deepEqual(user.get("available"),[]);
  await assert.rejects(()=>user.call(grant),/没有/);
  assign(revoked,["echo"]);
  assert.deepEqual(user.get("available"),[]);
  const fresh = launch();
  assert.equal(fresh.get("available").length,1);
  service("task.stop",{id:fresh.handle.id});
  await assert.rejects(()=>fresh.call(grant),/运行中/);
  user.finish();
  assert.equal((await runCli(["mcp","list"],token)).code,1);
});

test("tool changes, concurrent edits and revoke while listing never launch a call",async t => {
  const {root,mcp,assign,probe,launch,save} = fixture(t);
  const grant = assign(await probe(mcp("revision")),["echo"]);
  const user = launch();
  fs.writeFileSync(path.join(root,"different"),"1");
  await assert.rejects(()=>user.call(grant),/工具已变化/);
  const rechecked = await probe(grant);
  assert.deepEqual(rechecked.grants,[]);
  const fresh = assign(rechecked,["echo"]);
  fs.writeFileSync(path.join(root,"delay"),"1");
  const running = launch();
  const denied = assert.rejects(()=>running.call(fresh),/授权/);
  for (let i=0;i<200&&!fs.existsSync(path.join(root,"listing"));i++) await wait(20);
  assert.ok(fs.existsSync(path.join(root,"listing")));
  const edited = save({...fresh,args:[server,"changed"]});
  await denied;
  assert.equal(edited.detected,null);
  assert.deepEqual(edited.tools,[]);
  assert.deepEqual(edited.grants,[]);
  assert.equal(fs.existsSync(path.join(root,"calls.log")),false);
});

test("MCP rejects malformed responses, handles early exit and enforces bounded timeout without retry", {timeout:60000},async t => {
  const {root,save,mcp,probe,assign,launch} = fixture(t);
  for (const [mode,re] of [
    ["invalid",/JSON-RPC/],["huge",/2 MiB/],["exit",/退出/],["unknown",/版本/],
    ["wrong-id",/JSON-RPC/],["no-tools",/没有声明/],["repeat",/分页/],["duplicate",/重复/],
  ]) await assert.rejects(()=>probe(mcp(mode)),re);
  for (const env of [["UWA_BOT_TOKEN"],["uwa_state_dir"],["NODE_OPTIONS"],["a=b"]])
    assert.throws(()=>save({kind:"mcp",name:"bad",command:"node",env}),/变量名/);
  assert.throws(()=>save({kind:"mcp",name:"bad",command:"node test.js"}),/可执行文件/);
  assert.throws(()=>save({kind:"mcp",name:"bad",command:"node",args:[23]}),/字符串数组/);
  await assert.rejects(()=>probe(mcp("hang",2)),/超时/);
  assert.equal(fs.existsSync(path.join(root,"cancelled.log")),false);
  const grant = assign(await probe(mcp("abort",2)),["echo"]);
  const user = launch();
  for (const args of [{hang:true},{exit:true},{invalid:true}])
    await assert.rejects(()=>user.call(grant,args),e => e.uncertain && /勿自动重试/.test(e.message));
  assert.equal(fs.readFileSync(path.join(root,"calls.log"),"utf8"),"echo\necho\necho\n");
  assert.equal(fs.readFileSync(path.join(root,"cancelled.log"),"utf8"),"4");
  assert.deepEqual(service("extension.read",scope(grant)).recent.map(row => row.state),["unknown","unknown","unknown"]);
  await assert.rejects(()=>user.call(grant,{reject:true}), e=>
    !e.uncertain && /-32602/.test(e.message) && !e.message.includes("private diagnostic"));
  await assert.rejects(()=>user.call(grant,{serverError:true}), e=>
    e.uncertain && /-32603/.test(e.message) && !e.message.includes("private diagnostic"));
  assert.deepEqual(service("extension.read",scope(grant)).recent.slice(0,2).map(row => row.state),["unknown","failed"]);
});

test("only a matching probe can be cancelled and its discovery is never committed", {timeout:30000},async t=>{
  const {root,mcp,probe} = fixture(t);
  const draft = mcp("hang",20);
  const options = {probeId:"connection-1"};
  const pending = probe(draft,options);
  for (let i=0;i<250&&!fs.existsSync(path.join(root,"waiting"));i++) await wait(20);
  assert.ok(fs.existsSync(path.join(root,"waiting")));
  await assert.rejects(()=>probe(draft,options),/运行中/);
  assert.deepEqual(await probe(draft,{probeId:"connection-2",cancel:true}),{cancelled:false});
  assert.deepEqual(await probe(draft,{...options,cancel:true}),{cancelled:true});
  assert.deepEqual(await pending,{cancelled:true});
  assert.deepEqual(await probe(draft,{...options,cancel:true}),{cancelled:false});
  assert.equal(service("extension.read",scope(draft)).detected,null);
  const empty = await probe(mcp("empty"));
  assert.deepEqual(empty.tools,[]);
  assert.ok(empty.detected);
});

test("revoking a running MCP tool cancels the child and keeps a single uncertain receipt", {timeout:30000},async t=>{
  const {root,mcp,probe,assign,launch} = fixture(t);
  const granted = assign(await probe(mcp("revoke",20)),["echo"]);
  const user = launch();
  const pending = assert.rejects(()=>user.call(granted,{hang:true}),e => e.uncertain && /授权/.test(e.message));
  for (let i=0;i<250&&!fs.existsSync(path.join(root,"calls.log"));i++) await wait(20);
  assert.ok(fs.existsSync(path.join(root,"calls.log")));
  assign(granted,[],false);
  await pending;
  assert.equal(fs.readFileSync(path.join(root,"cancelled.log"),"utf8"),"4");
  assert.equal(fs.readFileSync(path.join(root,"calls.log"),"utf8"),"echo\n");
  assert.deepEqual(service("extension.read",scope(granted)).recent.map(row => row.state),["unknown"]);
});

test("remote runtimes and remote execution origins never inherit local Skills or grant snapshots",t=>{
  const {root,bot,save,assign} = fixture(t);
  assign(save({kind:"skill",name:"local",body:"OWNER_LOCAL_ONLY"}));
  const actor = {taskId:"remote",botId:bot.id};
  const run = {id:actor.taskId,botId:bot.id,root,state:"running"};
  for (const origin of ["desktop-remote-primary","desktop-remote-task"])
    assert.equal(extensions.managedContext(null,actor,{task:()=>({...run,origin})}),"");
  for (const key of ["UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME"]) {
    const before = process.env[key];
    try {
      process.env[key]="fixture";
      assert.equal(extensions.managedContext(null,actor,{task:()=>run}),"");
      assert.throws(()=>service("extension.list",{root}),/仅可/);
    } finally {
      if (before === undefined) delete process.env[key];
      else process.env[key]=before;
    }
  }
});

test("the real task launcher exposes only its Bot's grants to a simulated provider", {timeout:60000},async t => {
  const {root,bot,peer,mcp,save,probe,assign} = fixture(t);
  assign(save({kind:"skill",name:"review",body:"SKILL_FIXTURE_SELECTED"}));
  const selected = assign(await probe(mcp("launcher")),["echo"]);
  const file = path.join(root,"engine.cjs");
  fs.writeFileSync(file, `
    const fs = require("node:fs"), assert = require("node:assert/strict");
    const {spawnSync} = require("node:child_process");
    const prompt = fs.readFileSync(0,"utf8");
    const win = process.platform === "win32";
    function run(args, input) {
      const r = win
        ? spawnSync(process.env.ComSpec, ["/d","/c","uwa",...args], {windowsHide:true,input,encoding:"utf8",timeout:15000})
        : spawnSync("uwa",args,{input,encoding:"utf8",timeout:15000});
      assert.equal(r.status,0,r.stderr || r.stdout);
      return JSON.parse(r.stdout);
    }
    const servers = run(["mcp","list"]);
    if (prompt.startsWith("primary")) {
      assert.match(prompt,/SKILL_FIXTURE_SELECTED/);
      assert.match(prompt,/uwa mcp call/);
      assert.equal(servers.length,1);
      const id = servers[0].id;
      assert.equal(id,"${selected.id}");
      assert.deepEqual(run(["mcp","tools",id]).map(item=>item.name),["echo"]);
      const reply = run(["mcp","call",id,"--tool","echo","--arguments-json","-"], JSON.stringify({text:"fixture output"}));
      assert.deepEqual(reply.structuredContent.private,[]);
      assert.equal(reply.content[0].text,"fixture output");
    } else {
      assert.doesNotMatch(prompt,/SKILL_FIXTURE_SELECTED|uwa mcp call/);
      assert.deepEqual(servers,[]);
    }
    console.log(JSON.stringify({type:"text",sessionID:"fixture",part:{text:"launcher ok"}}));
  `);
  const windows = process.platform === "win32";
  fs.writeFileSync(path.join(root,windows?"opencode.cmd":"opencode"),windows ?
    '@echo off\r\n"%UWA_EXT_TEST_NODE%" "%~dp0engine.cjs" %*\r\n' :
    '#!/bin/sh\nexec "$UWA_EXT_TEST_NODE" "$UWA_EXT_TEST_ENGINE" "$@"\n',{mode:0o700});
  const oldPath = process.env.PATH;
  process.env.PATH = root;
  process.env.UWA_EXT_TEST_NODE = process.execPath;
  process.env.UWA_EXT_TEST_ENGINE = file;
  const execute = (person,prompt) => new Promise((resolve,reject) => {
    const events = [];
    trackedRun({root,botId:person.id,agent:"opencode",prompt},event=>{
      events.push(event);
      if (event.done) {
        if (event.error) reject(Error(event.error));
        else resolve(events.map(evt=>evt.text || "").join(""));
      }
    }, require("../bots.cjs").runBot);
  });
  try {
    const results = await Promise.allSettled([execute(bot,"primary"),execute(peer,"other")]);
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      assert.equal(result.value,"launcher ok");
    }
    assert.equal(fs.readFileSync(path.join(root,"calls.log"),"utf8"),"echo\n");
  } finally {
    process.env.PATH=oldPath;
    delete process.env.UWA_EXT_TEST_NODE;
    delete process.env.UWA_EXT_TEST_ENGINE;
  }
});
