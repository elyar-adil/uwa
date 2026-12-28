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

test("delayed competing startup cannot resurrect an explicitly stopped executor", {timeout:30000},async t=>{
  const f=fixture(t),repo=path.resolve(__dirname,"..");
  const epoch=path.join(f.dir,"daemon-launch.epoch"),release=path.join(f.temp,"allow-late");
  const attempted=path.join(f.temp,"late-attempted"),exited=path.join(f.temp,"late-exit");
  const run=async code=>JSON.parse((await promisify(execFile)(process.execPath,["-e",code],
    {cwd:repo,windowsHide:true,timeout:19000})).stdout);
  async function observe(fn,why,limit=6000) {
    const end=Date.now()+limit;
    do {const result=await fn();if(result)return result;await wait(25);}
    while(Date.now()<end);
    throw Error(why);
  }
  const initial=await run(String.raw`
    const cp=require("node:child_process"), spawn=cp.spawn;
    cp.spawn=(binary,args,opts)=>spawn(binary,
      ["-e","require('./remote-daemon.cjs').runtimeFingerprint=()=>'7'.repeat(64);require('./daemon.cjs')"],opts);
    require("./remote-daemon.cjs").runtimeFingerprint=()=>"7".repeat(64);
    require("./daemon-client.cjs").ensure().then(s=>console.log(JSON.stringify(s)));
  `);
  assert.equal(initial.runtime,old);
  const originalEpoch=fs.existsSync(epoch)?fs.readFileSync(epoch,"utf8"):null;
  const lateScript=`
    const fs=require("node:fs");
    process.on("exit",code=>fs.writeFileSync(${JSON.stringify(exited)},String(code)));
    const timer=setInterval(()=>{
      if(!fs.existsSync(${JSON.stringify(release)}))return;
      clearInterval(timer);fs.writeFileSync(${JSON.stringify(attempted)},"1");require("./daemon.cjs");
    },20);
  `;
  const contender=(name,late)=>run(`
    const fs=require("node:fs"),path=require("node:path"),cp=require("node:child_process"),spawn=cp.spawn;
    const folder=${JSON.stringify(f.temp)};
    cp.spawn=(binary,args,opts)=>{
      fs.writeFileSync(path.join(folder,${JSON.stringify(name)}),"ready");
      const end=Date.now()+5000;
      while(!["A","B"].every(label=>fs.existsSync(path.join(folder,label)))) {
        if(Date.now()>end)throw Error("Actual independent startup barrier timed out");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10);
      }
      return spawn(binary,${late ? JSON.stringify(["-e",lateScript]) : "args"},opts);
    };
    require("./daemon-client.cjs").ensure().then(s=>console.log(JSON.stringify(s)));
  `);
  try {
    const [a,b]=await Promise.all([contender("A",false),contender("B",true)]);
    assert.equal(a.pid,b.pid);assert.notEqual(a.pid,initial.pid);assert.equal(a.runtime,runtimeFingerprint());
    assert.equal(fs.existsSync(attempted),false,"Delayed child must still be waiting after both readiness calls resolved");
    if(originalEpoch!==null)assert.equal(fs.readFileSync(epoch,"utf8"),originalEpoch,"Internal idle refresh must not cancel replacement readiness");
    await assert.rejects(client.request("stop",{runtime:old}),/runtime version mismatch/);
    if(originalEpoch!==null)assert.equal(fs.readFileSync(epoch,"utf8"),originalEpoch,"Rejected Stop must not cancel any launch");
    assert((await client.request("stop",{runtime:a.runtime})).stopped);
    await observe(()=>!fs.existsSync(f.lock)&&!fs.existsSync(f.descriptor),"Owner lock/descriptor did not retire");
    const stoppedEpoch=fs.existsSync(epoch)?fs.readFileSync(epoch,"utf8"):null;
    fs.writeFileSync(release,"go");
    await observe(()=>fs.existsSync(attempted),"Delayed contender never attempted its actual daemon launch");
    const outcome=await observe(async()=>{
      if(fs.existsSync(exited))return {exit:Number(fs.readFileSync(exited,"utf8"))};
      const status=await client.request("status").catch(()=>null);
      if(status)return {unexpectedPid:status.pid};
    },"Delayed contender neither exited nor became observable");
    assert.deepEqual(outcome,{exit:1},"A pre-Stop delayed executable must fail closed before claiming the free lock");
    assert.match(stoppedEpoch,/^[a-f0-9]{64}$/);assert.notEqual(stoppedEpoch,originalEpoch);
    assert.ok(!fs.existsSync(f.lock)&&!fs.existsSync(f.descriptor));
    await assert.rejects(client.request("status"),/ENOENT/);
    const fresh=await client.ensure();
    assert.notEqual(fresh.pid,a.pid);assert.equal(fresh.runtime,a.runtime);
    assert.equal((await client.request("status")).pid,fresh.pid);
    assert.equal(JSON.parse(fs.readFileSync(f.lock)).pid,fresh.pid);
    assert.equal(fs.readFileSync(epoch,"utf8"),stoppedEpoch);
    assert.deepEqual(service("task.list"),[]);
  } finally {
    // Always release only the fixture's delayed process. If the baseline bug
    // starts it, stop its independently observed idle executor, not any PID.
    if(fs.existsSync(path.join(f.temp,"B"))&&!fs.existsSync(exited)) {
      fs.writeFileSync(release,"go");
      await observe(async()=>{
        if(fs.existsSync(exited))return true;
        const status=await client.request("status").catch(()=>null);
        if(status?.active===0)await client.request("stop",{runtime:status.runtime}).catch(()=>{});
        return false;
      },"Disposable delayed daemon did not retire").catch(()=>{});
    }
  }
});

test("daemon startup epoch fails closed on malformed or redirected private metadata",async t=>{
  const f=fixture(t),epoch=path.join(f.dir,"daemon-launch.epoch");
  const sentinel=path.join(f.temp,"unrelated");fs.writeFileSync(sentinel,"preserve",{mode:0o600});
  if(process.platform!=="win32") {
    fs.symlinkSync(sentinel,epoch);
    await assert.rejects(client.ensure(),/Invalid daemon launch epoch/);
    assert.equal(fs.readFileSync(sentinel,"utf8"),"preserve");assert(fs.lstatSync(epoch).isSymbolicLink());
    fs.unlinkSync(epoch);
    fs.writeFileSync(epoch,"b".repeat(64),{mode:0o644});
    fs.chmodSync(epoch,0o644);
    await assert.rejects(client.ensure(),/Invalid daemon launch epoch/);
    fs.unlinkSync(epoch);
  }
  fs.writeFileSync(epoch,"malformed",{mode:0o600});
  await assert.rejects(client.ensure(),/Invalid daemon launch epoch/);
  assert.equal(fs.readFileSync(epoch,"utf8"),"malformed");
  assert.ok(!fs.existsSync(f.lock)&&!fs.existsSync(f.descriptor));
  assert.deepEqual(service("task.list"),[]);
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
