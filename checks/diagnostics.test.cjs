const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { service,trackedRun } = require("../service.cjs");
const { parseEvent } = require("../bots.cjs");
const { request } = require("../backend.cjs");

function fixture(t) {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-diag-")));
  const state=path.join(root,"state"),folder=path.join(root,"bin");
  fs.mkdirSync(folder);
  const file=path.join(state,"state.sqlite");
  const before=new Map();
  for(const [key,value] of Object.entries({UWA_STATE_DIR:state,UWA_BOT_TOKEN:null,UWA_EXPECTED_NODE:null,UWA_EXPECTED_RUNTIME:null,PATH:folder})){
    before.set(key,process.env[key]);
    if (value===null) delete process.env[key];
    else process.env[key]=value;
  }
  t.after(()=>{
    for(const [key,value] of before) {
      if(value===undefined) delete process.env[key];
      else process.env[key]=value;
    }
    fs.rmSync(root,{recursive:true,force:true,maxRetries:8});
  });
  function call(patch={},method="summary") {
    return request({op:"service",method:"diagnostics."+method,data:{root,...patch}});
  }
  const makeBot=()=>service("bot.create",{name:"PRIVATE-BOT",agent:"codex"});
  return {root,state,file,folder,call,makeBot};
}

test("usage counters preserve zero, distinguish complete reports from steps and ignore unsupported data",()=>{
  const events=[];
  const parse=e=>parseEvent(e,value=>events.push(value));
  parse({type:"turn.completed",usage:{input_tokens:120,output_tokens:0,cached_input_tokens:10}});
  parse({type:"result",stats:{input_tokens:31,output_tokens:33,total_tokens:99}});
  parse({type:"step_finish",part:{id:"p1",tokens:{input:8,output:13,reasoning:2}}});
  parse({type:"result",usage:{input_tokens:0,output_tokens:-1}});
  parse({type:"assistant",message:{usage:{input_tokens:999,output_tokens:99}}});
  parse({type:"unsupported",usage:{input_tokens:"23",output_tokens:0.5}});
  assert.deepEqual(events,[
    {tokens:0,usage:{mode:"total",input:120,output:0}},
    {tokens:33,usage:{mode:"total",input:31,output:33}},
    {tokens:13,usage:{mode:"step",step:"p1",input:8,output:13}},
    {usage:{mode:"total",input:0}},
  ]);
});

test("desktop worker is read-only, observes executable presence without launching anything, and handles empty state",async t=>{
  const {folder,state,call}=fixture(t);
  fs.writeFileSync(path.join(folder,process.platform==="win32"?"codex.cmd":"codex"),
    process.platform==="win32"?'@echo unexpected>"%~dp0unexpected"':'#!/bin/sh\necho unexpected > "${0%/*}/unexpected"\n',{mode:0o700});
  const empty=await call();
  assert.equal(empty.totals.total,0);
  assert.equal(empty.totals.input,null);
  assert.equal(empty.totals.output,null);
  assert.equal(empty.trend.length,7);
  assert.equal(empty.health.state,"offline");
  assert.equal(empty.byAgent.find(e=>e.agent==="codex").installed,true);
  assert.equal(empty.byAgent.find(e=>e.agent==="claude").installed,false);
  assert.equal(fs.existsSync(state),false);
  assert.equal(fs.existsSync(path.join(folder,"unexpected")),false);
});

test("local diagnostics exclude SSH, other roots and age-out records, deduplicate and never return private logs",async t=>{
  const {root,file,folder,call,makeBot}=fixture(t);
  const bot=makeBot();
  const db=new DatabaseSync(file);
  const now=Date.now()-100;
  const start=new Date(now);
  start.setHours(0,0,0,0);
  start.setDate(start.getDate()-6);
  try {
    db.exec("BEGIN");
    const task=db.prepare(`INSERT INTO tasks(id,botId,agent,root,target,origin,state,started,updated,error,providerSession)
      VALUES(?,?,?,?,?,?,?,?,?,'PRIVATE-ERROR','PRIVATE-SESSION')`);
    const event=db.prepare("INSERT INTO task_events(taskId,time,event) VALUES (?,?,?)");
    function add(id,status,events,options={}) {
      const started=options.started??now;
      task.run(id,bot.id,options.agent||"codex",options.root||root,options.target||null,options.origin||"desktop",
        status,started,started+1200);
      for (const e of events) event.run(id,now,JSON.stringify(e));
    }
    add("one","completed",[{usage:{input:40,output:3},tokens:3},{usage:{mode:"total",input:40,output:5},tokens:5}]);
    add("two","failed",[{tokens:15},{tokens:15},{done:true,error:"ENOENT PRIVATE-COMMAND"}]);
    add("three","unknown",[{text:"PRIVATE-CONTENT"}]);
    add("four","completed",[{usage:{mode:"step",step:"first",input:5,output:3}},
      {usage:{mode:"step",step:"first",input:5,output:3}},{usage:{mode:"step",step:"second",input:4,output:5}}],{agent:"opencode"});
    add("five","cancelled",[{tokens:0}]);
    add("six","running",[{tool:{tokens:999,image:"PRIVATE"+"x".repeat(50000)}}]);
    add("old","failed",[{tokens:1000}],{started:+start-1});
    add("wrong-root","failed",[{tokens:100}],{root:folder});
    add("external","failed",[{tokens:100}],{target:"private-host"});
    add("remote","failed",[{tokens:100}],{origin:"desktop-remote-primary"});
    db.exec("COMMIT");
  } finally {db.close();}
  const bytes=fs.readFileSync(file);
  const [a,b]=await Promise.all([call(),call()]);
  assert.deepEqual(a,b);
  assert.deepEqual(fs.readFileSync(file),bytes);
  const total=a.totals;
  assert.equal(total.total,6);
  assert.equal(total.completed,2);
  assert.equal(total.failed,1);
  assert.equal(total.running,1);
  assert.equal(total.unknown,1);
  assert.equal(total.input,49);
  assert.equal(total.output,28);
  assert.equal(total.withInput,2);
  assert.equal(total.withOutput,4);
  assert.equal(total.timed,4);
  assert.equal(total.durationMs,4800);
  assert.equal(a.trend.reduce((sum,day)=>sum+day.total,0),6);
  assert.equal(a.byAgent.find(e=>e.agent==="opencode").output,8);
  assert.deepEqual(a.issues.map(i=>i.reason),["engine","unconfirmed"]);
  assert.doesNotMatch(JSON.stringify(a),/PRIVATE|wrong-root|private-host|uwa-diag-/);
  const month=await call({days:30});
  assert.equal(month.totals.total,7);
  assert.equal(month.totals.output,1028);
  assert.equal(month.trend.length,30);
  const first=await call({limit:1},"read");
  assert.equal(first.issues.length,1);
  assert.ok(first.nextBefore);
  const next=await call({limit:1,before:first.nextBefore},"read");
  assert.equal(next.nextBefore,null);
  assert.deepEqual([...first.issues,...next.issues],a.issues);
  assert.deepEqual(service("diagnostics.summary",{root}).totals,a.totals);
  await assert.rejects(()=>call({days:8}),/7 天/);
  await assert.rejects(()=>call({limit:31},"read"),/30 条/);
  await assert.rejects(()=>call({before:"bad"},"read"),/游标/);
});

test("only the local owner can read diagnostics",async t=>{
  const {root,call,makeBot}=fixture(t);
  const bot=makeBot();
  let finish,credential;
  trackedRun({root,agent:"codex",botId:bot.id},()=>{},(q,emit)=>{finish=emit;credential=q.serviceCredential;});
  try {
    for(const method of ["diagnostics.summary","diagnostics.read"]){
      assert.throws(()=>service(method,{root},{credential}),/所有者/);
      assert.throws(()=>service(method,{root},{expectedNode:service("bot.whoami").nodeId}),/所有者/);
    }
    await assert.rejects(()=>call({target:"somewhere"}),/本地工作区/);
    process.env.UWA_EXPECTED_RUNTIME="fixture";
    await assert.rejects(()=>call(),/所有者/);
  } finally {
    delete process.env.UWA_EXPECTED_RUNTIME;
    finish({done:true});
  }
});

test("long logs keep full task counts while usage is bounded and the UI loop stays responsive",async t=>{
  const {root,file,call,makeBot}=fixture(t);
  const bot=makeBot();
  const db=new DatabaseSync(file);
  const now=Date.now()-1;
  try {
    db.exec("BEGIN");
    const task=db.prepare(`INSERT INTO tasks(id,botId,agent,root,origin,state,started,updated)
      VALUES(?,?,'codex',?,'desktop','completed',?,?)`);
    const event=db.prepare("INSERT INTO task_events(taskId,time,event) VALUES (?,?,?)");
    const image=JSON.stringify({tool:{result:"PRIVATE".repeat(4096),usage:{input:7000}}});
    for(let i=0;i<2050;i++){
      const started=now-i,id="history-"+i;
      task.run(id,bot.id,root,started,started);
      if(i<500) event.run(id,started,image);
      event.run(id,started,JSON.stringify({tokens:i<2000?1:1000}));
    }
    db.exec("COMMIT");
  } finally {db.close();}
  let ticks=0;
  const timer=setInterval(()=>{ticks++;},1);
  const start=performance.now();
  const summary=await call().finally(()=>clearInterval(timer));
  t.diagnostic("2,050 tasks and 14 MiB of tool events scanned in "+Math.round(performance.now()-start)+" ms with "+ticks+" event loop ticks");
  assert.ok(ticks>0);
  assert.equal(summary.totals.total,2050);
  assert.equal(summary.sampled,2000);
  assert.equal(summary.limited,true);
  assert.equal(summary.totals.output,2000);
  assert.equal(summary.totals.withOutput,2000);
  assert.equal(summary.totals.input,null);
  assert.doesNotMatch(JSON.stringify(summary),/PRIVATE|history-|uwa-diag-/);
});
