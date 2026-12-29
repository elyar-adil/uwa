const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const dir=process.argv[2],cliPath=path.resolve(__dirname,"../cli.cjs");
const backend=require("../backend.cjs"),channel=require("../remote-channel.cjs"),service=require("../service.cjs").service;
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[cliPath,...args],{encoding:"utf8",timeout:60000}));
const owner=(side,args,script=false)=>JSON.parse(execFileSync(process.execPath,script?["-e",args]:[path.join(dir,side,".uwa","remote-runtime","cli.cjs"),...args],{env:{...process.env,HOME:path.join(dir,side),UWA_STATE_DIR:path.join(dir,side,".uwa","service")},encoding:"utf8",timeout:60000}));
(async()=>{
 const address={};
 for(const side of ["a","b"]){
  const ssh="desktop-"+side,root=path.join(dir,side,"repo");
  cli("service","start","--ssh",ssh);
  const bot=cli("bot","create","--name","History twin","--engine","opencode","--inbox-root","off","--ssh",ssh);
  const nodeId=bot.nodeId,botId=bot.result.id;
  const primaryId=cli("session","primary",botId,"--root",root,"--ssh",ssh,"--node",nodeId).result.id;
  const key=owner(side,["server","key"]);cli("server","trust","--ssh",ssh,"--node",nodeId,"--fingerprint",key.fingerprint);
  const binding={nodeId,root,repoRoot:root,base:execFileSync("git",["-C",root,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),branch:"main"};
  const status=await backend.request({op:"remoteServerStatus",target:ssh,root,binding,serverRequired:true});assert.equal(status.state,"ready");
  address[side]={ssh,binding,botId,primaryId,proof:{...status.pin,runtime:status.status.runtime}};
  const runtime=path.join(dir,side,".uwa","remote-runtime","service.cjs");
  const seeded=owner(side,`const {service,trackedRun}=require(${JSON.stringify(runtime)}),assert=require("node:assert/strict");
   const root=${JSON.stringify(root)},botId=${JSON.stringify(botId)},sessionId=${JSON.stringify(primaryId)},side=${JSON.stringify(side)};
   const independent=service("primary.desktopTaskCreate",{binding:${JSON.stringify(binding)},id:sessionId,botId,key:"history-task"});
   function turn(id,body,result){trackedRun({botId,root,agent:"opencode",prompt:body,primaryInput:body,primary:true,sessionId:id,origin:"desktop"},()=>{},(q,emit)=>{emit({session:"fixture-history-"+id});emit({text:result});emit({done:true,exitCode:0});return {kill(){}};});}
   for(let i=0;i<(side==="a"?23:11);i++)turn(sessionId,"OWNER_"+side+"_"+i,"REPLY_"+side+"_"+i);

   const sender=service("bot.create",{name:"History sender",agent:"opencode",inboxRoot:null});let cred,finish;
   trackedRun({botId:sender.id,root,agent:"opencode",prompt:"sender",sessionId:"fixture-history-sender"},()=>{},(q,emit)=>{cred=q.serviceCredential;finish=emit;return {kill(){}};});
   for(let i=0;i<(side==="a"?13:1);i++){const m=service("message.send",{recipientId:botId,body:"BOT_"+side+"_"+i,key:"message-"+i},{credential:cred});}
   finish({done:true,exitCode:0});console.log(JSON.stringify(independent.id));
  `,true);
  address[side].taskId=seeded;
  const taskScope={op:"remotePrimaryEnqueue",target:ssh,root,binding,serverRequired:true,primaryId:seeded,botId,requestKey:"history-task-send",body:"PAGE_TASK_"+side};
  await backend.request(taskScope);
  const until=Date.now()+30000;
  for(;;){const v=await backend.request({...taskScope,op:"remotePrimaryView",expectedServer:address[side].proof});
    if(v.turns.some(t=>t.body==="PAGE_TASK_"+side&&t.state==="completed"))break;
    if(Date.now()>until)throw Error("Actual independent fixture task did not complete: "+JSON.stringify(v));
    await new Promise(r=>setTimeout(r,100));
  }
 }
 const {a,b}=address;assert.notEqual(a.binding.nodeId,b.binding.nodeId);
 const read=(s,before=null,extra={})=>backend.request({op:"remotePrimaryHistory",target:s.ssh,root:s.binding.root,binding:s.binding,serverRequired:true,expectedServer:s.proof,sessionId:s.primaryId,botId:s.botId,kind:"primary",before,...extra});
 const first=await read(a);assert.equal(first.turns[0].body,"OWNER_a_13");assert.equal(first.messages[0].body,"BOT_a_3");assert.equal(first.turns.length,10);assert.equal(first.messages.length,10);
 const second=await read(a,first.nextBefore),third=await read(a,second.nextBefore);
 assert.deepEqual(third.turns.map(r=>r.body),["OWNER_a_0","OWNER_a_1","OWNER_a_2"]);assert.equal(second.messages.length,3);assert.equal(third.messages.length,0);assert(!third.hasEarlier);
 assert.equal(new Set([...first.turns,...second.turns,...third.turns].map(r=>r.id)).size,23);
 const other=await read(b);assert.equal(other.turns[0].body,"OWNER_b_1");assert.equal(other.messages[0].body,"BOT_b_0");
 const task=await read(b,null,{sessionId:b.taskId,kind:"task"});assert.equal(task.turns[0].body,"PAGE_TASK_b");assert.equal(task.messages.length,0);
 await assert.rejects(read(b,first.nextBefore),/cursor/);
 await assert.rejects(read(a,first.nextBefore,{sessionId:a.taskId,kind:"task"}),/cursor/);
 await assert.rejects(read(a,null,{expectedServer:{...a.proof,runtime:"0".repeat(64)}}),/Expected current Server/);
 await assert.rejects(read(a,null,{target:b.ssh}),/identity|pin|Server/);
 const pin=service("server.lookup",{target:a.ssh,nodeId:a.binding.nodeId});
 await assert.rejects(channel.request(pin,"primary.desktopHistory",{binding:a.binding,id:a.primaryId,botId:b.botId,before:null}),/identity mismatch/);
 fs.writeFileSync(path.join(dir,"conversation-history.json"),JSON.stringify({address}));
 console.log("PASS actual dual pinned SSH history: 23 owner / 13 incoming across independent pages; same-name distinct node, task scope, wrong pin/cursor denied");
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>channel.closeAll());
