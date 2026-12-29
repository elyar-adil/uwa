const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{execFileSync}=require("node:child_process"),{DatabaseSync}=require("node:sqlite");
test("owner remote workspace overview is bounded, scoped, stale-aware and excludes all message bodies",{skip:process.platform==="win32"},t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-overview-")),prior=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=path.join(temp,"state");
  t.after(()=>{if(prior===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prior;fs.rmSync(temp,{recursive:true,force:true});});
  const {service,trackedRun}=require("../service.cjs"),nodeId=service("bot.whoami").nodeId;
  const git=(root,...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
  const workspace=name=>{
    const root=path.join(temp,name);fs.mkdirSync(root);git(root,"init","-q","--initial-branch=main");
    git(root,"-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base");
    return {nodeId,root,repoRoot:root,branch:"main",base:git(root,"rev-parse","HEAD")};
  };
  const a=workspace("a"),b=workspace("b");
  const bot=service("bot.create",{name:"A".repeat(100),agent:"opencode",memory:"PRIVATE_PROFILE_MEMORY"});
  const one=service("primary.ensure",{botId:bot.id,root:a.root}),other=service("primary.ensure",{botId:bot.id,root:b.root});
  const scope={binding:a,id:one.id,botId:bot.id};
  const owner={expectedNode:nodeId,overviewOwner:true};
  const read=()=>service("primary.desktopOverview",{binding:a},owner);
  const finishers=[];
  let credential;
  const handle=trackedRun({botId:bot.id,root:a.root,agent:"opencode",prompt:"PRIVATE_PROMPT",primary:true,sessionId:one.id,origin:"cli"},()=>{},(q,finish)=>{credential=q.serviceCredential;finishers.push(finish);return {kill(){}};});
  const queued=service("primary.queueEnqueue",{...scope,key:"overview-pending",body:"PRIVATE_QUEUE"});assert.equal(queued.state,"pending");
  for(let i=0;i<9;i++)service("primary.desktopTaskCreate",{...scope,key:"overview-independent-"+i});
  const report=read();assert.equal(report.schema,1);assert.deepEqual(report.binding,a);assert.equal(report.truncated,true);
  assert.equal(report.bots.length,1);const selected=report.bots[0];assert.equal(selected.id,bot.id);
  assert.equal(selected.name.length,80);assert(selected.nameTruncated);assert.equal(selected.sessions.length,9);
  const primary=selected.sessions[0];assert.equal(primary.id,one.id);assert.equal(primary.kind,"primary");
  assert.deepEqual(primary.taskCounts,{running:1,cancelling:0,unknown:0});assert.deepEqual(primary.queueCounts,{pending:1,blocked:0,unknown:0});
  assert.equal(primary.latest.state,"running");assert(!JSON.stringify(report).includes("PRIVATE_"));assert(!JSON.stringify(report).includes(other.id));
  assert.equal(service("primary.desktopOverview",{binding:b},owner).bots[0].sessions[0].id,other.id);
  for(let i=0;i<32;i++){const extra=service("bot.create",{name:"B"+i,agent:"opencode"});service("primary.ensure",{botId:extra.id,root:b.root});}
  const capped=service("primary.desktopOverview",{binding:b},owner);assert.equal(capped.bots.length,32);assert(capped.truncated);
  assert.equal(read().bots.length,1,"other workspace Bots must not cross scope");
  assert.throws(()=>service("primary.desktopOverview",{binding:a}),/Verified current owner overview/);
  assert.throws(()=>service("primary.desktopOverview",{binding:a},{...owner,credential}),/Bot credential cannot perform owner/);
  assert.throws(()=>service("primary.desktopOverview",{binding:{...a,base:"f".repeat(40)}},owner),/base or branch changed/);
  assert.throws(()=>service("primary.desktopOverview",{binding:{...a,nodeId:"different"}},owner),/Verified current owner overview/);
  const file=path.join(process.env.UWA_STATE_DIR,"state.sqlite");
  const db=new DatabaseSync(file);try{db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(handle.id);}finally{db.close();}
  assert.deepEqual(read().bots[0].sessions[0].taskCounts,{running:0,cancelling:0,unknown:1});
  const check=new DatabaseSync(file,{readOnly:true});try{assert.equal(check.prepare("SELECT state FROM tasks WHERE id=?").get(handle.id).state,"running","overview observes stale, never rewrites task");}finally{check.close();}
  finishers.forEach(f=>f({done:true,exitCode:0}));
});
test("cross-workspace overview groups by node + Bot ID, deduplicates aliases, never displays invisible changed identities",async()=>{
  const {groupRemoteOverviews}=await import("../remote-overview-ui.js");
  const make=(nodeId,root,session,ready,readAt,visible=true)=>({project:{target:"fixture"},ready,visible,entry:{readAt,overview:{binding:{nodeId,root,base:"c".repeat(40),branch:"main"},
    bots:[{id:"same-bot-id",name:"Same name",primaryId:session,sessions:[{id:session,kind:"primary"}]}]}}});
  const a=make("node-a","/same","context-a",true,10),alias=make("node-a","/same","context-a",false,20),
    other=make("node-b","/same","context-b",true,15),different=make("node-a","/different","context-c",true,25),hidden=make("node-c","/same","context-d",true,30,false);
  const groups=groupRemoteOverviews([a,alias,other,different,hidden]);
  assert.equal(groups.length,2);
  assert.deepEqual(groups.find(g=>g.nodeId==="node-a").items.map(x=>x.row),[a,different]);
  assert.deepEqual(groups.find(g=>g.nodeId==="node-b").items.map(x=>x.row),[other]);
  assert(!groups.some(g=>g.nodeId==="node-c"));
});
