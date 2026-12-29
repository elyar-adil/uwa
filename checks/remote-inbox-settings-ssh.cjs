const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const dir=process.argv[2],cliPath=path.resolve(__dirname,"../cli.cjs"),backend=require("../backend.cjs"),channel=require("../remote-channel.cjs");
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[cliPath,...args],{encoding:"utf8",timeout:60000}));
const owner=(side,args,script=false)=>JSON.parse(execFileSync(process.execPath,script?["-e",args]:[path.join(dir,side,".uwa","remote-runtime","cli.cjs"),...args],{env:{...process.env,HOME:path.join(dir,side),UWA_STATE_DIR:path.join(dir,side,".uwa","service")},encoding:"utf8",timeout:60000}));
(async()=>{
 const address={};
 for(const side of ["a","b"]){
  const ssh="desktop-"+side,root=path.join(dir,side,"repo");
  cli("service","start","--ssh",ssh);
  const bot=cli("bot","create","--name","Inbox twin","--engine","opencode","--inbox-root","off","--ssh",ssh),nodeId=bot.nodeId,botId=bot.result.id;
  const primaryId=cli("session","primary",botId,"--root",root,"--ssh",ssh,"--node",nodeId).result.id;
  const key=owner(side,["server","key"]);cli("server","trust","--ssh",ssh,"--node",nodeId,"--fingerprint",key.fingerprint);
  const binding={nodeId,root,repoRoot:root,base:execFileSync("git",["-C",root,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),branch:"main"};
  const status=await backend.request({op:"remoteServerStatus",target:ssh,root,binding,serverRequired:true});assert.equal(status.state,"ready");
  address[side]={ssh,binding,botId,primaryId,key,proof:{...status.pin,runtime:status.status.runtime}};
 }
 const {a,b}=address;assert.notEqual(a.binding.nodeId,b.binding.nodeId);
 const runtime=path.join(dir,"b",".uwa","remote-runtime","service.cjs");
 const ids=owner("b",`const {service,trackedRun}=require(${JSON.stringify(runtime)}),assert=require("node:assert/strict");
 const root=${JSON.stringify(b.binding.root)},botId=${JSON.stringify(b.botId)},sender=service("bot.create",{name:"Local sender",agent:"opencode",inboxRoot:null});let cred,finish;
 trackedRun({botId:sender.id,root,agent:"opencode",prompt:"sender",sessionId:"inbox-setting-fixture"},()=>{},(q,emit)=>{cred=q.serviceCredential;finish=emit;return {kill(){}};});
 assert.throws(()=>service("primary.desktopInboxSettings",{binding:${JSON.stringify(b.binding)},id:${JSON.stringify(b.primaryId)},botId},{credential:cred,expectedNode:${JSON.stringify(b.binding.nodeId)},inboxSettingsOwner:true}),/Bot credential cannot perform owner/);
 const ids=["HOLD","SECOND"].map(marker=>service("message.send",{recipientId:botId,body:"INBOX_CONFIG_"+marker,key:"inbox-setting-"+marker},{credential:cred}).id);finish({done:true,exitCode:0});console.log(JSON.stringify(ids));`,true);
 const request=(s,op,extra={})=>backend.request({op,target:s.ssh,root:s.binding.root,binding:s.binding,serverRequired:true,expectedServer:s.proof,primaryId:s.primaryId,botId:s.botId,...extra});
 const settings=await request(b,"remotePrimaryInboxSettings");assert.equal(settings.mode,"manual");assert.equal(settings.pending,2);
 assert.equal((await request(a,"remotePrimaryInboxSettings")).pending,0);
 const change={requestKey:"ssh-inbox:never",action:"enable",expectedRevision:settings.revision,expectedPending:2,confirmed:true};
 await assert.rejects(request(b,"remotePrimaryInboxChange",{...change,confirmed:false}),/REMOTE_REJECTED/);
 await assert.rejects(request(b,"remotePrimaryInboxChange",{...change,expectedServer:{...b.proof,runtime:"0".repeat(64)}}),/REMOTE_REJECTED/);
 await assert.rejects(request(b,"remotePrimaryInboxSettings",{botId:a.botId}),/identity mismatch/);
 await assert.rejects(request(b,"remotePrimaryInboxSettings",{target:a.ssh}),/pin|identity|Server/);
 await assert.rejects(request(b,"remotePrimaryInboxChange",{...change,expectedRevision:settings.revision+1}),/configuration or pending count changed/);
 assert.equal(await request(b,"remotePrimaryInboxReceipt",change),null);
 assert.equal((await request(b,"remotePrimaryInboxSettings")).mode,"manual");
 assert(!fs.existsSync(path.join(b.binding.root,"inbox-config-runs")));
 fs.writeFileSync(path.join(dir,"inbox-settings.json"),JSON.stringify({dir,address,ids}));
 console.log("PASS actual dual SSH signed inbox settings: no passive activation, exact node/Bot/pin, explicitly confirmed CAS refused on stale view");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>channel.closeAll());
