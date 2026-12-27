const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{execFileSync}=require("node:child_process"),crypto=require("node:crypto");
const sha=b=>crypto.createHash("sha256").update(b).digest("hex"),CHUNK=32768;
test("Installed runtime v2 signed leased path and sealed owner transaction, local SSH command fixture", {skip:process.platform!=="linux",timeout:60000},async t=>{
  // The exact production Python bootstrap/Node runtime executes through a
  // disposable streaming command shim. Hosted tests use real OpenSSH.
  const d=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-transfer-local-")),home=path.join(d,"home"),client=path.join(d,"client");
  fs.mkdirSync(home,{mode:0o700});
  const old={PATH:process.env.PATH,UWA_STATE_DIR:process.env.UWA_STATE_DIR,UWA_TRANSFER_TEST_HOME:process.env.UWA_TRANSFER_TEST_HOME};
  fs.writeFileSync(path.join(d,"ssh"),'#!/bin/sh\nwhile [ "$#" -gt 1 ]; do shift; done\nexport HOME="$UWA_TRANSFER_TEST_HOME"\nexec sh -c "$1"\n',{mode:0o700});
  Object.assign(process.env,{PATH:d+":"+old.PATH,UWA_STATE_DIR:client,UWA_TRANSFER_TEST_HOME:home});
  const source=path.resolve(__dirname,".."),cliPath=path.join(source,"cli.cjs"),runtimeDir=path.join(home,".uwa","remote-runtime"),ownerState=path.join(home,".uwa","service");
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[cliPath,...args],{encoding:"utf8",timeout:20000}));
  const owner=(...args)=>JSON.parse(execFileSync(process.execPath,[path.join(runtimeDir,"cli.cjs"),...args],{env:{...process.env,HOME:home,UWA_STATE_DIR:ownerState},encoding:"utf8",timeout:20000}));
  const channel=require("../remote-channel.cjs"),remote=require("../remote-daemon.cjs"),identity=require("../server-identity.cjs"),service=require("../service.cjs").service;
  t.after(()=>{channel.closeAll();try{cli("service","stop","--ssh","fixture");}catch{}for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;fs.rmSync(d,{recursive:true,force:true});});
  const manifest=remote.runtimeManifest(),runtimeFiles=Object.fromEntries(Object.keys(manifest).map(n=>[n,fs.readFileSync(path.join(source,n),"utf8")]));
  const rawSize=Object.values(runtimeFiles).reduce((n,v)=>n+Buffer.byteLength(v),0),installJSON=Buffer.byteLength(JSON.stringify({method:"start",manifest,files:runtimeFiles}));
  assert.equal(Object.keys(runtimeFiles).length,16);
  assert(rawSize<=1024*1024,"installed runtime must fit exact-current discovery and enrolled transfer ceiling");
  assert(installJSON<2*1024*1024,"complete one-shot install JSON must fit existing stdin cap");
  assert(fs.statSync(path.join(source,"remote-bootstrap.py")).size<128*1024,"bootstrap source must fit per-argument budget");
  console.log("Runtime cap guard",rawSize,"raw bytes,",installJSON,"one-shot install JSON bytes");
  const installed=cli("service","start","--ssh","fixture"),key=owner("server","key");
  const observed={nodeId:key.nodeId,state:"observed",runtime:remote.runtimeFingerprint(manifest)};
  assert.deepEqual(await remote.inspectInstalledRuntime("fixture",null,key.nodeId),observed);
  if(rawSize>400*1024){
    // The old discovery operation must still refuse the real oversized
    // installation. A separate exact-current request cannot turn any other
    // oversized runtime into a discovered digest or authenticate it.
    const bootstrap=fs.readFileSync(path.join(source,"remote-bootstrap.py"),"utf8");
    const request={manifest,expectedNode:key.nodeId};
    const probe=(method,extra={})=>JSON.parse(execFileSync("python3",["-c",bootstrap],{
      input:JSON.stringify({method,...request,...extra}),encoding:"utf8",env:{...process.env,HOME:home},timeout:20000}));
    const expectedSizes=Object.fromEntries(Object.entries(runtimeFiles).map(([n,v])=>[n,Buffer.byteLength(v)]));
    assert.match(probe("inspect-installed").error,/exceeds bounded discovery size/);
    assert.deepEqual(probe("inspect-current",{expectedSizes}).value,observed);
    assert.match(probe("inspect-current",{expectedSizes:{...expectedSizes,"worker.py":1024*1024}}).error,/Invalid bounded exact current runtime sizes/);
    assert.match(probe("inspect-current",{expectedSizes,unexpected:true}).error,/requires fixed fields/);
    const file=path.join(runtimeDir,"worker.py"),bytes=fs.readFileSync(file);
    try{
      fs.appendFileSync(file,"\n");
      await assert.rejects(remote.inspectInstalledRuntime("fixture",null,key.nodeId),/exact current sizes/);
      const tampered=Buffer.from(bytes);tampered[0]^=1;fs.writeFileSync(file,tampered);
      await assert.rejects(remote.inspectInstalledRuntime("fixture",null,key.nodeId),/exact current manifest/);
    }finally{fs.writeFileSync(file,bytes);}
    assert.deepEqual(await remote.inspectInstalledRuntime("fixture",null,key.nodeId),observed);
    assert.equal(cli("service","status","--ssh","fixture").pid,installed.pid);
    assert.deepEqual(owner("server","key"),key);
  }
  cli("server","trust","--ssh","fixture","--node",key.nodeId,"--fingerprint",key.fingerprint);
  const pin=service("server.lookup",{target:"fixture",nodeId:key.nodeId}),runtime=remote.runtimeFingerprint(),generation="b".repeat(64),exact=["--node",key.nodeId,"--runtime",runtime];
  const denyOwner=(args,re)=>assert.throws(()=>owner(...args),e=>re.test(e.stdout?.toString()||"")||re.test(e.message));
  const enrollment=["server","transfer-enroll",...exact,"--fingerprint",key.fingerprint,"--generation",generation];
  denyOwner([...enrollment,"--epoch",crypto.randomUUID()],/sealed local transfer enrollment/);
  const seal=owner("maintenance","seal",...exact,"--key","transfer-fixture-seal"),scope={nodeId:key.nodeId,runtime,serverFingerprint:key.fingerprint,generation,epochId:seal.epoch.id};
  const dbFile=path.join(ownerState,"state.sqlite"),{fixtureDbTransaction}=require("./fixture-db-transaction.cjs");
  fixtureDbTransaction(dbFile,db=>{
    // Fixture-only rows represent unknown work; no provider launches.
    db.prepare("INSERT INTO tasks(id,agent,origin,root,state,started,updated) VALUES(?,?,?,?,?,?,?)").run("orphan","opencode","fixture",home,"unknown",Date.now(),Date.now());
    db.prepare("INSERT INTO task_credentials(digest,taskId) VALUES(?,?)").run("d".repeat(64),"orphan");
  });
  denyOwner([...enrollment,"--epoch",scope.epochId],/idle sealed local transfer enrollment/);
  fixtureDbTransaction(dbFile,db=>{
    db.prepare("DELETE FROM task_credentials WHERE digest=?").run("d".repeat(64));
    db.prepare("DELETE FROM task_events WHERE taskId=?").run("orphan");
    db.prepare("DELETE FROM tasks WHERE id=?").run("orphan");
  },{foreignKeys:false});
  denyOwner(["server","transfer-enroll",...exact,"--fingerprint","0".repeat(64),"--generation",generation,"--epoch",scope.epochId],/owner transfer enrollment identity/);
  const caps=identity.TRANSFER_CAPABILITIES;
  assert(caps.every(m=>!identity.CAPABILITIES.includes(m)));
  const before=channel.stats.requests,missing=channel.openTransfer(pin,scope);
  await assert.rejects(missing.request(caps[0],{}),/enrollment|No such file|handshake/i);missing.close();
  assert.equal(channel.stats.requests,before);
  const enroll=owner("server","transfer-enroll",...exact,"--fingerprint",key.fingerprint,"--generation",generation,"--epoch",scope.epochId);
  assert.deepEqual(enroll,{protocol:2,nodeId:key.nodeId,runtime,serverFingerprint:key.fingerprint,generation});
  denyOwner(["server","transfer-enroll",...exact,"--fingerprint",key.fingerprint,"--generation","f".repeat(64),"--epoch",scope.epochId],/generation mismatch/);
  const marker=path.join(home,".uwa","maintenance-enrollment-v2","generation.json"),markerBytes=fs.readFileSync(marker);
  fs.chmodSync(marker,0o644);
  const tampered=channel.openTransfer(pin,scope);
  await assert.rejects(tampered.request(caps[0],{}),/Unsafe transfer enrollment file/);tampered.close();
  fs.chmodSync(marker,0o600);assert(fs.readFileSync(marker).equals(markerBytes));
  for(const change of [{generation:"f".repeat(64)},{epochId:crypto.randomUUID()}]){
    const wrong=channel.openTransfer(pin,{...scope,...change});
    await assert.rejects(wrong.request(caps[0],{}),/generation mismatch|sealed transfer epoch/);wrong.close();
  }
  assert.equal(channel.stats.requests,before);
  const first=channel.openTransfer(pin,scope),second=channel.openTransfer(pin,scope);
  const names=Object.keys(remote.runtimeManifest()).sort(),bytes=Object.fromEntries(names.map(n=>[n,fs.readFileSync(path.join(source,n))]));
  bytes["nodes.cjs"]=Buffer.concat([bytes["nodes.cjs"],Buffer.from("\n// enrolled inert candidate\n"+"//"+"x".repeat(65536)+"\n")]);
  const total=Object.values(bytes).reduce((n,b)=>n+b.length,0);assert(total>350*1024);
  const files=Object.fromEntries(names.map(n=>{const b=bytes[n],chunks=[];for(let o=0;o<b.length;o+=CHUNK)chunks.push(sha(b.subarray(o,o+CHUNK)));return [n,{size:b.length,sha256:sha(b),chunks}]}));
  const intent={key:"local-transfer-intent",sourceRevision:"a".repeat(40),candidateRuntime:remote.runtimeFingerprint(Object.fromEntries(names.map(n=>[n,files[n].sha256]))),files};
  const begin=await first.request(caps[0],intent),envelope={nonce:begin.nonce,intentDigest:begin.intentDigest};
  assert.deepEqual(await second.request(caps[0],intent),begin);
  fs.writeFileSync(marker,"tampered fixture marker");
  await assert.rejects(second.request(caps[3],envelope),/generation mismatch/);
  fs.writeFileSync(marker,markerBytes);
  assert.deepEqual(await second.request(caps[3],envelope),begin);
  const lock=path.join(home,".uwa","maintenance-enrollment-v2","admission.lock");
  const exclusive=()=>{try{execFileSync("python3",["-c","import sys,fcntl; f=open(sys.argv[1],'rb');fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)",lock],{stdio:"ignore"});return true;}catch{return false;}};
  assert(!exclusive(),"two transport lifetimes hold shared lease");
  first.close();assert(!exclusive(),"remaining transport keeps shared lease");
  for(const [index,n] of names.entries())for(const [part,digest] of files[n].chunks.entries()){
    const offset=part*CHUNK,payload={...envelope,index,offset,digest,bytes:bytes[n].subarray(offset,offset+CHUNK).toString("base64")};
    await second.request(caps[1],payload);
  }
  // Capabilities are not sorted semantically: transferFinish index2, Status index3.
  const finished=await second.request(caps[2],envelope);assert.equal(finished.state,"verified-inactive");
  assert(!finished.upgradeSupported&&!finished.quiescenceVerified&&!finished.executed);
  second.close();
  const restart=channel.openTransfer(pin,scope);
  assert.deepEqual(await restart.request(caps[3],envelope),finished);restart.close();
  const deadline=Date.now()+4000;while(!exclusive()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,30));
  assert(exclusive(),"both actual installed channel processes exit and release shared lease");
  assert.equal(cli("service","status","--ssh","fixture").pid,installed.pid);
  const candidate=path.join(home,".uwa","maintenance-transfers-v1",scope.epochId,"inactive");
  for(const n of names)assert(fs.readFileSync(path.join(candidate,n)).equals(bytes[n]));
  owner("maintenance","release",scope.epochId,...exact);
  const after=channel.openTransfer(pin,scope);await assert.rejects(after.request(caps[3],envelope),/sealed transfer epoch/);after.close();
  console.log("Signed installed v2 transfer via local streaming shim verified",total,"bytes");
});

test("Hosted two-listener transfer fixture logic via two isolated installed streaming command shims", {skip:process.platform!=="linux",timeout:90000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-transfer-pair-")),client=path.join(dir,"client"),side={};
  for(const name of ["a","b"]){const home=path.join(dir,name);fs.mkdirSync(home,{mode:0o700});const root=path.join(home,"repo");fs.mkdirSync(root,{mode:0o700});side[name]={home,root};}
  const old={PATH:process.env.PATH,UWA_STATE_DIR:process.env.UWA_STATE_DIR,UWA_TRANSFER_PAIR:process.env.UWA_TRANSFER_PAIR};
  fs.writeFileSync(path.join(dir,"ssh"),'#!/bin/sh\nwhile [ "$#" -gt 2 ]; do shift; done\ncase "$1" in desktop-a) export HOME="$UWA_TRANSFER_PAIR/a";; desktop-b) export HOME="$UWA_TRANSFER_PAIR/b";; *) exit 2;; esac\nexec sh -c "$2"\n',{mode:0o700});
  Object.assign(process.env,{PATH:dir+":"+old.PATH,UWA_STATE_DIR:client,UWA_TRANSFER_PAIR:dir});
  const cliPath=path.resolve(__dirname,"../cli.cjs"),channel=require("../remote-channel.cjs");
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[cliPath,...args],{encoding:"utf8",timeout:20000}));
  const owner=(name,...args)=>JSON.parse(execFileSync(process.execPath,[path.join(side[name].home,".uwa","remote-runtime","cli.cjs"),...args],{env:{...process.env,HOME:side[name].home,UWA_STATE_DIR:path.join(side[name].home,".uwa","service")},encoding:"utf8",timeout:20000}));
  t.after(()=>{channel.closeAll();for(const name of ["a","b"]){try{cli("service","stop","--ssh","desktop-"+name);}catch{}}for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;fs.rmSync(dir,{recursive:true,force:true});});
  const remote={};
  for(const name of ["a","b"]){
    const ssh="desktop-"+name,root=side[name].root;cli("service","start","--ssh",ssh);
    execFileSync("git",["-C",root,"init","-q","--initial-branch=main"]);
    execFileSync("git",["-C",root,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base"]);
    const bot=cli("bot","create","--name","Fixture-"+name,"--engine","opencode","--inbox-root",root,"--ssh",ssh);
    const key=owner(name,"server","key");cli("server","trust","--ssh",ssh,"--node",key.nodeId,"--fingerprint",key.fingerprint);
    const primary=cli("session","primary",bot.result.id,"--root",root,"--ssh",ssh,"--node",key.nodeId).result;
    const base=execFileSync("git",["-C",root,"rev-parse","HEAD"],{encoding:"utf8"}).trim();
    remote[name]={ssh,key,botId:bot.result.id,primaryId:primary.id,binding:{nodeId:key.nodeId,root,repoRoot:root,base,branch:"main"}};
  }
  await require("./enrolled-transfer-ssh.cjs")({...remote,owner,cli,dir,localShim:true});
});

test("Fixture direct SQLite writes wait boundedly for a competing real BEGIN IMMEDIATE; keep pair and rollback exact",{timeout:15000},async t=>{
  const {DatabaseSync}=require("node:sqlite"),{spawn}=require("node:child_process"),{fixtureDbTransaction}=require("./fixture-db-transaction.cjs");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-fixture-db-contention-")),file=path.join(root,"state.sqlite");
  const db=new DatabaseSync(file);db.exec("CREATE TABLE fixture(id TEXT PRIMARY KEY)");db.close();
  const children=[];t.after(()=>{for(const p of children)if(p.exitCode===null)p.kill();fs.rmSync(root,{recursive:true,force:true});});
  const child=(code,args=[])=>{const p=spawn(process.execPath,["-e",code,...args],{stdio:["ignore","ignore","inherit","ipc"]});children.push(p);return p;};
  const message=p=>new Promise((resolve,reject)=>{
    const cleanup=()=>{p.off("message",onMessage);p.off("error",onError);p.off("exit",onExit);p.off("disconnect",onDisconnect);};
    const onMessage=value=>{cleanup();resolve(value);},onError=error=>{cleanup();reject(error);};
    const onExit=(code,signal)=>onError(Error(`Fixture child exited ${code}/${signal} before expected message`));
    const onDisconnect=()=>onError(Error("Fixture child disconnected before expected message"));
    p.once("message",onMessage);p.once("error",onError);p.once("exit",onExit);p.once("disconnect",onDisconnect);
    if(p.exitCode!==null||p.signalCode!==null||!p.connected)onError(Error("Fixture child already exited/disconnected"));
  });
  const holder=child(`const d=new (require("node:sqlite").DatabaseSync)(process.argv[1]);d.exec("PRAGMA busy_timeout=5000");d.exec("BEGIN IMMEDIATE");d.prepare("INSERT INTO fixture VALUES(?)").run("holder");process.send("locked");process.once("message",()=>{d.exec("COMMIT");d.close();process.send("released");process.disconnect()});`,[file]);
  assert.equal(await message(holder),"locked");
  // Reproduce the exact prior direct fixture contention without a wait.
  const raw=new DatabaseSync(file);raw.exec("PRAGMA busy_timeout=0");
  assert.throws(()=>raw.prepare("INSERT INTO fixture VALUES(?)").run("must-not-insert"),/database is locked/);raw.close();
  const waiter=child(`const [file,helper]=process.argv.slice(1);process.send("attempting");require(helper).fixtureDbTransaction(file,d=>{d.prepare("INSERT INTO fixture VALUES(?)").run("pair-a");d.prepare("INSERT INTO fixture VALUES(?)").run("pair-b")});process.send("committed");process.disconnect();`,[file,path.join(__dirname,"fixture-db-transaction.cjs")]);
  assert.equal(await message(waiter),"attempting");
  // The actual writer is still holding its transaction; explicitly release
  // only after confirming the contention again. No arbitrary test sleep.
  const competing=new DatabaseSync(file);competing.exec("PRAGMA busy_timeout=0");assert.throws(()=>competing.exec("BEGIN IMMEDIATE"),/database is locked/);competing.close();
  const committed=message(waiter),released=message(holder);holder.send("release");
  assert.equal(await released,"released");assert.equal(await committed,"committed");
  assert.throws(()=>fixtureDbTransaction(file,d=>{d.prepare("INSERT INTO fixture VALUES(?)").run("rollback");throw Error("fixture rollback marker");}),/rollback marker/);
  const result=new DatabaseSync(file);assert.deepEqual(result.prepare("SELECT id FROM fixture ORDER BY id").all().map(r=>r.id),["holder","pair-a","pair-b"]);result.close();
});
