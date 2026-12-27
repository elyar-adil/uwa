const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const {once} = require("node:events");
const {setTimeout:wait} = require("node:timers/promises");
const {execFile} = require("node:child_process");
const {promisify} = require("node:util");
const {DatabaseSync} = require("node:sqlite");
const {service} = require("../service.cjs");
const client = require("../daemon-client.cjs");
const {request} = require("../backend.cjs");
const {runtimeFingerprint} = require("../remote-daemon.cjs");
const old = "7".repeat(64);

function fixture(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),"uwa upgrade-"));
  const dir = path.join(temp,"service");
  const prior = {};
  for (const key of ["UWA_STATE_DIR","UWA_BOT_TOKEN","UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME"]) {
    prior[key]=process.env[key];
    delete process.env[key];
  }
  process.env.UWA_STATE_DIR=dir;
  service("bot.list");
  const descriptor=path.join(dir,"daemon.json"), lock=path.join(dir,"daemon.lock");
  t.after(async()=>{
    try {
      if (fs.existsSync(descriptor)) {
        const live = await client.request("status").catch(()=>null);
        if (live?.runtime===runtimeFingerprint() && live.active===0 && live.pid!==process.pid) {
          await client.request("stop",{runtime:live.runtime});
          for (let i=0;i<200 && fs.existsSync(lock);i++) await wait(25);
          assert.ok(!fs.existsSync(lock));
        }
      }
    } finally {
      for(const [key,value] of Object.entries(prior)){
        if(value===undefined)delete process.env[key];else process.env[key]=value;
      }
      fs.rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});
    }
  });
  return {dir,descriptor,lock,temp};
}

async function legacy(t, f, handler) {
  const calls=[];
  const server = net.createServer(socket=>{
    socket.on("error",()=>{});
    socket.once("data",buffer=>{
      const q=JSON.parse(buffer);
      calls.push(q.method);
      const reply = handler(q,socket);
      if (reply) socket.end(JSON.stringify(reply)+"\n");
    });
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const owner={pid:process.pid,token:"a".repeat(64)};
  const endpoint={...owner,version:1,port:server.address().port};
  fs.writeFileSync(f.lock,JSON.stringify(owner),{mode:0o600});
  fs.writeFileSync(f.descriptor,JSON.stringify(endpoint),{mode:0o600});
  t.after(()=>server.close());
  return {calls,server,endpoint};
}
const idle={pid:process.pid,version:1,runtime:old,active:0};

test("v1 without pendingResults retires only after draining, simultaneous desktop checks start one matching executor", {timeout:20000},async t=>{
  const f=fixture(t);
  let stopped=false;
  const {calls}=await legacy(t,f,({method,data})=>{
    if(method==="status")return {value:idle};
    assert.equal(method,"stop");
    assert.deepEqual(data,{runtime:old,pid:process.pid,refresh:true});
    setTimeout(()=>{
      assert.equal(fs.existsSync(path.join(f.dir,"daemon.log")),false);
      fs.unlinkSync(f.descriptor);
      fs.unlinkSync(f.lock);
      stopped=true;
    },125);
    return {value:{stopped:true}};
  });
  const [a,b,c]=await Promise.all([client.ensure(),client.ensure(),request({op:"service",method:"daemon.refresh"})]);
  assert.equal(stopped,true);
  assert.equal(c,true);
  assert.equal(a.pid,b.pid);
  assert.notEqual(a.pid,process.pid);
  assert.equal(a.runtime,runtimeFingerprint());
  assert.equal(a.active,0);
  assert.equal((await client.ensure()).pid,a.pid);
  assert.deepEqual(calls,["status","stop"]);
  assert.deepEqual(service("task.list"),[]);
});

test("separate CLI processes update an actual idle executor and converge on a single replacement", {timeout:26000},async t=>{
  const f=fixture(t);
  const root=path.resolve(__dirname,"..");
  const run=async code=>JSON.parse((await promisify(execFile)(process.execPath,["-e",code],
    {cwd:root,windowsHide:true,timeout:19000})).stdout);
  const initial=await run(String.raw`
    const cp=require("node:child_process"), spawn=cp.spawn;
    cp.spawn=(binary,args,opts)=>spawn(binary,
      ["-e","require('./remote-daemon.cjs').runtimeFingerprint=()=>'7'.repeat(64);require('./daemon.cjs')"],opts);
    require("./remote-daemon.cjs").runtimeFingerprint=()=>"7".repeat(64);
    require("./daemon-client.cjs").ensure().then(s=>console.log(JSON.stringify(s)));
  `);
  assert.equal(initial.runtime,old);
  try {
    const launches=await Promise.all(Array.from({length:3},()=>run(
      "require('./daemon-client.cjs').ensure().then(s=>console.log(JSON.stringify(s)))"
    )));
    const live=await client.request("status");
    assert.notEqual(live.pid,initial.pid);
    for (const s of launches) {
      assert.equal(s.pid,live.pid);
      assert.equal(s.runtime,runtimeFingerprint());
    }
    assert.equal(JSON.parse(fs.readFileSync(f.lock)).pid,live.pid);
  } finally {
    if((await client.request("status").catch(()=>null))?.pid===initial.pid)
      await client.request("stop",{runtime:old});
  }
});

test("a racing task vetoes refresh and the attempted message is never sent",async t=>{
  const f=fixture(t);
  const {calls}=await legacy(t,f,({method})=>method==="status"?{value:idle}:{error:"Daemon has active tasks"});
  await assert.rejects(client.start({prompt:"must never run"}),/请等任务结束/);
  assert.deepEqual(calls,["status","stop"]);
  assert.ok(fs.existsSync(f.lock));
  assert.ok(!fs.existsSync(path.join(f.dir,"daemon.log")));
  assert.deepEqual(service("task.list"),[]);
});

test("busy, unverifiable, remote, credentialed and unreconciled sessions never cause automatic stop",async t=>{
  const f=fixture(t);
  let status=idle;
  const {calls}=await legacy(t,f,()=>({value:status}));
  for(const bad of [{active:1},{active:null},{pendingResults:1},{pendingResults:null},{version:0},
      {pid:42},{pid:undefined},{runtime:"invalid"}]){
    status={...idle,...bad};
    await assert.rejects(client.ensure());
  }
  status=idle;
  for(const key of ["UWA_BOT_TOKEN","UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME"]){
    process.env[key]="fixture";
    await assert.rejects(client.ensure());
    assert.throws(()=>request({op:"service",method:"daemon.refresh"}));
    delete process.env[key];
  }
  assert.throws(()=>request({op:"service",method:"daemon.refresh",data:{target:"fixture"}}));
  const journal=path.join(f.temp,"remote-upgrade.json");
  fs.writeFileSync(journal,"{}");
  await assert.rejects(client.ensure());
  fs.unlinkSync(journal);
  const db=new DatabaseSync(path.join(f.dir,"state.sqlite"));
  try {
    db.prepare("INSERT INTO tasks(id,agent,root,origin,state,started,updated) VALUES('old','codex',?,'cli','unknown',?,?)")
      .run(f.temp,Date.now(),Date.now());
    await assert.rejects(client.ensure(),/待核对/);
    db.exec("DELETE FROM task_state_events WHERE taskId='old'; DELETE FROM tasks WHERE id='old'");
  } finally {db.close();}
  const info=service("maintenance.status",{},{maintenanceOwner:true});
  service("maintenance.seal",{nodeId:info.nodeId,runtime:info.runtime,key:"upgrade-check-test"},{maintenanceOwner:true});
  await assert.rejects(client.ensure(),/维护/);
  assert.ok(calls.every(method=>method==="status"));
  assert.ok(!fs.existsSync(path.join(f.dir,"daemon.log")));
});

test("inconsistent lock cannot authorize a stop and status-to-start descriptor replacement never redirects a prompt",async t=>{
  const f=fixture(t);
  let race=false;
  const {calls,endpoint}=await legacy(t,f,({method,token})=>{
    if(!race)return {value:idle};
    if(method==="status"){
      fs.writeFileSync(f.descriptor,JSON.stringify({...endpoint,token:"b".repeat(64)}));
      return {value:{...idle,runtime:runtimeFingerprint()}};
    }
    assert.equal(token,endpoint.token);
    return {value:{id:"once"}};
  });
  fs.writeFileSync(f.lock,JSON.stringify({pid:process.pid,token:"c".repeat(64)}));
  await assert.rejects(client.ensure());
  assert.deepEqual(calls,["status"]);
  race=true;
  assert.deepEqual(await client.start({prompt:"fixture"}),{id:"once"});
  assert.deepEqual(calls,["status","status","start"]);
});
