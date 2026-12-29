const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{execFileSync}=require("node:child_process"),{DatabaseSync}=require("node:sqlite");
test("signed owner history pages bind exact conversation, independent cursors, bounded text, no expiry or payload leakage",{skip:process.platform==="win32"},t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-conversation-history-")),old=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=path.join(tmp,"state");t.after(()=>{if(old===undefined)delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=old;fs.rmSync(tmp,{recursive:true,force:true});});
  const {service,trackedRun}=require("../service.cjs"),identity=require("../server-identity.cjs"),nodeId=service("bot.whoami").nodeId;
  const workspace=name=>{
    const root=path.join(tmp,name);fs.mkdirSync(root);const git=(...args)=>execFileSync("git",["-C",root,...args],{encoding:"utf8"}).trim();
    git("init","-q","--initial-branch=main");git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-qm","base");
    return {nodeId,root,repoRoot:root,base:git("rev-parse","HEAD"),branch:"main"};
  };
  const a=workspace("a"),b=workspace("b"),bot=service("bot.create",{name:"History",agent:"codex",memory:"PRIVATE_MEMORY",inboxRoot:null}),sender=service("bot.create",{name:"Peer",agent:"codex",inboxRoot:null});
  const primary=service("primary.ensure",{botId:bot.id,root:a.root}),other=service("primary.ensure",{botId:bot.id,root:b.root});
  const owner={expectedNode:nodeId,conversationHistoryOwner:true},scope={binding:a,id:primary.id,botId:bot.id},read=before=>service("primary.desktopHistory",{...scope,before},owner);
  const finishers=[];
  function turn(p,binding,text,result,hold=false){
    return trackedRun({botId:bot.id,root:binding.root,agent:"codex",prompt:text,primaryInput:text,primary:true,sessionId:p.id,origin:"desktop"},()=>{},(q,emit)=>{
      emit({text:result});emit({tool:{name:"PRIVATE_TOOL",arguments:"PRIVATE_ARGUMENT"}});
      if(hold)finishers.push(emit);else emit({done:true,exitCode:0});return {kill(){}};
    });
  }
  for(let i=0;i<23;i++)turn(primary,a,"OWNER_"+i,i===22?"\\n".repeat(6000):"REPLY_"+i);
  turn(other,b,"PRIVATE_OTHER_WORKSPACE","PRIVATE_OTHER_OUTPUT");
  let cred,finishSender;
  trackedRun({botId:sender.id,root:a.root,agent:"codex",prompt:"sender",sessionId:"sender-history"},()=>{},(q,emit)=>{cred=q.serviceCredential;finishSender=emit;return {kill(){}};});
  for(let i=0;i<13;i++)service("message.send",{recipientId:bot.id,body:"BOT_"+i,key:"history-"+i},{credential:cred});
  assert.throws(()=>service("primary.desktopHistory",{...scope,before:null},{...owner,credential:cred}),/Bot credential cannot perform owner operation/);
  finishSender({done:true,exitCode:0});
  const first=read(null);assert.equal(first.turns.length,10);assert.equal(first.messages.length,10);assert(first.hasEarlier);
  assert.equal(first.turns[0].body,"OWNER_13");assert.equal(first.messages[0].body,"BOT_3");
  assert.equal(first.turns.at(-1).body,"OWNER_22");assert(first.turns.at(-1).clipped);
  assert(Buffer.byteLength(JSON.stringify(first.turns.at(-1).result))<=identity.HISTORY_TEXT_BYTES);
  assert(Buffer.byteLength(JSON.stringify(first))<identity.MAX_CLEAR);
  assert(!JSON.stringify(first).match(/PRIVATE_MEMORY|PRIVATE_TOOL|PRIVATE_ARGUMENT|PRIVATE_OTHER/));
  assert.equal(first.nextBefore.scope,identity.historyScope(a,bot.id,primary.id));
  turn(primary,a,"NEW_AFTER_FIRST","late");
  const second=read(first.nextBefore);assert.equal(second.turns.length,10);assert.equal(second.messages.length,3);
  assert.equal(second.nextBefore.messages,null);assert.equal(second.messages[0].body,"BOT_0");
  const third=read(second.nextBefore);assert.deepEqual(third.turns.map(r=>r.body),["OWNER_0","OWNER_1","OWNER_2"]);assert.equal(third.messages.length,0);assert(!third.hasEarlier);
  const all=[...first.turns,...second.turns,...third.turns].map(r=>r.body);assert.equal(new Set(all).size,23);assert(!all.includes("NEW_AFTER_FIRST"));
  assert.throws(()=>service("primary.desktopHistory",{binding:b,id:other.id,botId:bot.id,before:first.nextBefore},owner),/cursor/);
  assert.throws(()=>read({...first.nextBefore,turns:"bad"}),/cursor/);
  assert.throws(()=>service("primary.desktopHistory",{...scope,before:null}),/Verified current owner/);
  assert.throws(()=>service("primary.desktopHistory",{...scope,botId:sender.id,before:null},owner),/identity mismatch/);
  const independent=service("primary.desktopTaskCreate",{...scope,key:"history-independent"});
  const empty=service("primary.desktopHistory",{...scope,id:independent.id,before:null},owner);assert.equal(empty.kind,"task");assert.equal(empty.messages.length,0);
  const stale=turn(primary,a,"STALE_OWNER","partial",true),dbFile=path.join(process.env.UWA_STATE_DIR,"state.sqlite");
  const db=new DatabaseSync(dbFile);try{db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(stale.id);}finally{db.close();}
  assert.equal(read(null).turns.at(-1).state,"unknown");
  const verify=new DatabaseSync(dbFile,{readOnly:true});try{assert.equal(verify.prepare("SELECT state FROM tasks WHERE id=?").get(stale.id).state,"running");}finally{verify.close();}
  finishers.forEach(f=>f({done:true,exitCode:0}));
});
