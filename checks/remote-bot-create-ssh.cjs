const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const dir=process.argv[2],cliPath=path.resolve(__dirname,"../cli.cjs"),backend=require("../backend.cjs"),channel=require("../remote-channel.cjs");
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[cliPath,...args],{encoding:"utf8",timeout:60000}));
const owner=(side,...args)=>JSON.parse(execFileSync(process.execPath,[path.join(dir,side,".uwa","remote-runtime","cli.cjs"),...args],{env:{...process.env,HOME:path.join(dir,side),UWA_STATE_DIR:path.join(dir,side,".uwa","service")},encoding:"utf8",timeout:60000}));
(async()=>{
 const address={};
 for(const side of ["a","b"]){
  const ssh="desktop-"+side,root=path.join(dir,side,"repo");
  cli("service","start","--ssh",ssh);
  const key=owner(side,"server","key"),nodeId=key.nodeId;
  cli("server","trust","--ssh",ssh,"--node",nodeId,"--fingerprint",key.fingerprint);
  const git=(...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
  const binding={nodeId,root,repoRoot:root,base:git("rev-parse","HEAD"),branch:"main"};
  const status=await backend.request({op:"remoteServerStatus",target:ssh,root,binding,serverRequired:true});assert.equal(status.state,"ready");
  address[side]={ssh,binding,key,proof:{...status.pin,runtime:status.status.runtime}};
  fs.writeFileSync(path.join(dir,side,"bot-create-probe-monitor"),"1");
 }
 const {a,b}=address;assert.notEqual(a.binding.nodeId,b.binding.nodeId);
 const call=(s,op,extra={})=>backend.request({op,target:s.ssh,root:s.binding.root,binding:s.binding,serverRequired:true,expectedServer:s.proof,...extra});
 const data={requestKey:"ssh-bot-create:negative",name:"Never create",agent:"opencode",role:"fixture",confirmed:true};
 assert.deepEqual((await call(a,"remotePrimaryCatalog")).bots,[]);assert.deepEqual((await call(b,"remotePrimaryCatalog")).bots,[]);
 await assert.rejects(call(a,"remoteBotCreate",{...data,confirmed:false}),/REMOTE_REJECTED/);
 await assert.rejects(call(a,"remoteBotCreate",{...data,agent:"other"}),/REMOTE_REJECTED/);
 await assert.rejects(call(a,"remoteBotCreate",{...data,target:b.ssh}),/REMOTE_REJECTED/);
 await assert.rejects(call(a,"remoteBotCreate",{...data,expectedServer:{...a.proof,runtime:"0".repeat(64)}}),/REMOTE_REJECTED/);
 assert.equal(await call(a,"remoteBotCreateReceipt",data),null);
 const git=(...args)=>execFileSync("git",["-C",a.binding.root,...args],{encoding:"utf8"}).trim();
 git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","changed");
 const stale=await call(a,"remoteBotCreate",data);assert.equal(stale.state,"rejected");assert.equal(stale.reason,"workspace-changed");
 assert.deepEqual(await call(a,"remoteBotCreateReceipt",data),stale);
 git("reset","--hard",a.binding.base);assert.deepEqual(await call(a,"remoteBotCreate",data),stale);
 assert.deepEqual((await call(a,"remotePrimaryCatalog")).bots,[]);
 assert.deepEqual(owner("a","bot","list"),[]);assert.deepEqual(owner("b","bot","list"),[]);
 fs.writeFileSync(path.join(dir,"remote-bot-create.json"),JSON.stringify({dir,address}));
 console.log("PASS actual two current signed SSH servers empty: wrong pin/engine/confirmation refused, stale Git negative receipt survives restoration; no profile/primary/provider created");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>channel.closeAll());
