const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{execFileSync}=require("node:child_process"),{DatabaseSync}=require("node:sqlite");
test("explicit remote Bot creation is atomic, one primary, immutable receipts, same-node name conflict and stale Git tombstone",{skip:process.platform==="win32"},t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-remote-bot-create-")),old=process.env.UWA_STATE_DIR;
 process.env.UWA_STATE_DIR=path.join(tmp,"state");t.after(()=>{if(old===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});});
 const {service,trackedRun}=require("../service.cjs"),nodeId=service("bot.whoami").nodeId,owner={expectedNode:nodeId,remoteBotCreateOwner:true};
 const workspace=name=>{const root=path.join(tmp,name);fs.mkdirSync(root);const git=(...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
  git("init","-q","--initial-branch=main");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base");
  return {binding:{nodeId,root,repoRoot:root,base:git("rev-parse","HEAD"),branch:"main"},git};};
 const a=workspace("a"),b=workspace("b");
 const data=(key,name,binding=a.binding)=>({binding,key:"ssh-bot-create:"+key,name,agent:"opencode",role:"developer",confirmed:true});
 const create=q=>service("primary.desktopBotCreate",q,owner),receipt=q=>service("primary.desktopBotCreateReceipt",q,owner);
 const catalog=binding=>service("primary.desktopCatalog",{binding});
 assert.deepEqual(catalog(a.binding).bots,[]);assert.deepEqual(service("bot.list"),[]);
 const request=data("one","Luna");assert.equal(receipt(request),null);
 assert.throws(()=>service("primary.desktopBotCreate",request),/Verified current owner/);
 assert.throws(()=>create({...request,confirmed:false}),/confirmed/);
 assert.throws(()=>create({...request,name:"Luna\nrole"}),/confirmed/);
 assert.throws(()=>create({...request,binding:{...a.binding,nodeId:"other-node"}}),/Verified current owner/);
 const made=create(request);assert.equal(made.state,"created");assert.notEqual(made.botId,made.primaryId);
 assert.deepEqual(create(request),made);assert.deepEqual(receipt(request),made);
 const bot=service("bot.get",{id:made.botId});assert.equal(bot.name,"Luna");assert.equal(bot.role,"developer");assert.equal(bot.agent,"opencode");
 assert.equal(bot.inboxRoot,null);assert.equal(bot.memory,"");assert.equal(bot.memoryPolicy,"manual");assert(!bot.delegateEnabled&&!bot.remote);
 const listed=catalog(a.binding).bots;assert.deepEqual(listed.map(x=>[x.id,x.primaryId,x.inbox]),[[made.botId,made.primaryId,false]]);
 assert.equal(service("primary.ensure",{botId:made.botId,root:a.binding.root}).id,made.primaryId);
 assert.deepEqual(catalog(b.binding).bots,[]);
 const db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,"state.sqlite"),{readOnly:true});
 try{db.exec("PRAGMA busy_timeout=3000");for(const table of ["tasks","messages","peer_routes","primary_queue","task_credentials"])assert.equal(db.prepare("SELECT COUNT(*) n FROM "+table).get().n,0,table);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM primary_sessions").get().n,1);}finally{db.close();}
 assert.throws(()=>create({...request,name:"different"}),/different identity/);
 assert.throws(()=>receipt({...request,binding:b.binding}),/different identity/);
 const conflict=data("duplicate","luna",b.binding);const negative=create(conflict);
 assert.equal(negative.state,"rejected");assert.equal(negative.reason,"name-conflict");assert.equal(negative.botId,null);assert.equal(negative.primaryId,null);
 assert.deepEqual(receipt(conflict),negative);assert.deepEqual(catalog(b.binding).bots,[]);
 const stale=data("stale","Pico");a.git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","moved");
 const rejected=create(stale);assert.equal(rejected.reason,"workspace-changed");assert.equal(rejected.state,"rejected");
 assert.deepEqual(receipt(request),made,"exact receipt remains readable after HEAD move");
 a.git("reset","--hard",a.binding.base);assert.deepEqual(create(stale),rejected);assert.equal(catalog(a.binding).bots.length,1);
 const fresh=create(data("fresh","Pico"));assert.equal(fresh.state,"created");assert.equal(catalog(a.binding).bots.length,2);
 // Bot credential cannot invoke owner creation or receipt, even with a
 // correct existing workspace and a fabricated owner context.
 let token,finish;trackedRun({botId:fresh.botId,root:a.binding.root,agent:"opencode",prompt:"fixture",sessionId:"fixture-role"},()=>{},(q,emit)=>{token=q.serviceCredential;finish=emit;return {kill(){}};});
 assert.throws(()=>service("primary.desktopBotCreate",data("actor","No"),{...owner,credential:token}),/Bot credential cannot perform owner/);
 assert.throws(()=>service("primary.desktopBotCreateReceipt",request,{...owner,credential:token}),/Bot credential cannot perform owner/);
 finish({done:true,exitCode:0});
 service("bot.delete",{id:made.botId});
 assert.deepEqual(create(request),made,"old successful key must not recreate retired Bot");
 assert.deepEqual(create(conflict),negative,"old conflict cannot become new creation when name frees");
 const newName=create(data("new-name","Luna",b.binding));assert.equal(newName.state,"created");assert.notEqual(newName.botId,made.botId);assert.notEqual(newName.primaryId,made.primaryId);
});
