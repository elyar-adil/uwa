const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {spawnSync}=require("node:child_process");
const {invocation,runBot,parseEvent}=require("../bots.cjs");
const {trackedRun,service}=require("../service.cjs");

const base={root:process.cwd(),prompt:"fixture",agent:"codex",model:"test/model",session:"session-1"};
function command(q,version) {
  const [,args,stdin]=invocation({...base,...q},version);
  assert.equal(stdin,"fixture");
  if (process.platform==="win32") return Buffer.from(args.at(-1),"base64").toString("utf16le").replaceAll("'","");
  return args.join(" ");
}

test("effort is engine specific, preserved on resume and optional",()=>{
  assert.match(command({effort:"xhigh"}),/--effort xhigh resume session-1/);
  for(const effort of ["max","ultra"])assert.match(command({model:"gpt-6.3-astra",effort}),new RegExp("--effort "+effort+" resume"));
  assert.throws(()=>command({model:"gpt-6-luna",effort:"ultra"}),/推理强度/);
  assert.match(command({agent:"claude",effort:"max"}),/--effort max --resume session-1/);
  assert.match(command({agent:"opencode",effort:"high"},1),/--model test\/model --variant high --session session-1/);
  assert.match(command({agent:"opencode",effort:"low"},2),/--model test\/model#low --session session-1/);
  for(const agent of ["codex","claude","gemini","opencode"])assert.doesNotMatch(command({agent}),/effort|variant|#/);
  const [bin,args]=invocation({...base,target:"fixture",agent:"opencode",effort:"medium"});
  assert.equal(bin,"ssh");
  assert.ok(args.includes("-T") && args.at(-1).includes("test/model#medium"));
  for(const bad of [{agent:"gemini"},{agent:"opencode",model:""},{agent:"opencode",model:"test/model#high"},
    {agent:"opencode",model:"bad id"},{effort:"max"},{effort:"invalid"},{effort:[]},{effort:null}])
    assert.throws(()=>command({effort:"high",...bad}),/推理强度|OpenCode/);
});

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-effort-"));
  const env={...process.env};
  for (const key of ["HOME","USERPROFILE","UWA_STATE_DIR"]) process.env[key]=dir;
  process.env.PATH=dir+path.delimiter+env.PATH;
  t.after(()=>{
    for(const key of ["HOME","USERPROFILE","UWA_STATE_DIR","PATH"]) {
      if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];
    }
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  });
  return dir;
}

test("durable keys cannot silently replay a different effort",t=>{
  const root=fixture(t);
  const q={agent:"codex",prompt:"test",root,requestKey:"effort-key",effort:"medium"};
  const runner=(_,emit)=>{ emit({text:"ok"}); emit({done:true}); };
  const first=trackedRun(q,()=>{},runner);
  assert.equal(trackedRun(q,()=>{},runner).id,first.id);
  assert.throws(()=>trackedRun({...q,effort:"high"},()=>{},runner),/different task/);
  assert.throws(()=>trackedRun({...q,effort:undefined},()=>{},runner),/different task/);
  assert.throws(()=>trackedRun({...q,effort:"invalid"},()=>{},runner),/推理强度/);
});

test("public progress is bounded, separate from the final answer and private tool data",t=>{
  const root=fixture(t);
  const botId=service("bot.create",{name:"Luna",agent:"opencode"}).id;
  const query={root,botId};
  const sessionId=service("primary.ensure",query).id;
  let send;
  const run=trackedRun({...query,sessionId,primary:true,agent:"codex",origin:"cli",prompt:"test",
    model:"demo-model",effort:"xhigh"},()=>{},(q,emit)=>{send=emit});
  const message=(text,phase)=>parseEvent({type:"item.completed",item:{type:"agent_message",text,phase}},send);
  message("【进度】核对文件索引。");
  send({tool:{name:"read",command:"PRIVATE-COMMAND",path:"PRIVATE-PATH",output:"PRIVATE-OUTPUT"}});
  const read=()=>service("primary.read",{...query,execution:true}).turns.at(-1);
  const turn=read();
  assert.equal(turn.id,run.id);
  assert.equal(turn.result,"");
  assert.equal(turn.progress,"核对文件索引。");
  assert.equal(turn.lastTool,"read");
  assert.equal(turn.agent,"codex");
  assert.equal(turn.effort,"xhigh");
  assert.equal(turn.model,"demo-model");
  assert.doesNotMatch(JSON.stringify(turn),/PRIVATE/);
  assert.equal(service("primary.read",query).turns.at(-1).progress,undefined);
  message("正在定位文件。","commentary");
  assert.equal(read().progress,"正在定位文件。");
  for(let i=0;i<16;i++)message("【进度】检查文件 "+i);
  send({tool:{name:"command_execution",status:"running",command:"PRIVATE-COMMAND"}});
  send({tool:{name:"command_execution",status:"completed",output:"PRIVATE-OUTPUT"}});
  send({tool:{name:"file_change",status:"completed",path:"PRIVATE-PATH"}});
  message("【进度】核对结果。\n\n检查完成");
  send({done:true});
  assert.equal(read().progress,undefined);
  assert.equal(read().result.trim(),"检查完成");
  const done=read();
  assert.equal(done.progressHistory.length,12);
  assert.equal(done.progressHistory.at(-1).text,"核对结果。");
  assert.ok(done.progressHistory.every(row=>row.time>0));
  assert.deepEqual([done.commands,done.edits],[1,1]);
  assert.doesNotMatch(JSON.stringify(done),/PRIVATE/);
  assert.equal(service("primary.read",query).turns.at(-1).progressHistory,undefined);
  assert.equal(service("bot.get",{id:botId}).agent,"opencode");
});

test("CLI primary exposes only declared goals, and supplies their existing IDs on resume",t=>{
  const root=fixture(t),botId=service("bot.create",{name:"Luna",agent:"codex"}).id;
  const sessionId=service("primary.ensure",{root,botId}).id;
  const q={botId,root,sessionId,agent:"codex",origin:"cli",primary:true,prompt:"添加入口"};
  const message=text=>({type:"item.completed",item:{type:"agent_message",phase:"commentary",text}});
  let emit,initial;
  const run=trackedRun(q,()=>{},(data,send)=>{initial=data;emit=send});
  assert.match(initial.prompt,/复用原 id/);
  const read=()=>service("primary.read",{root,botId,execution:true}).turns.at(-1);
  parseEvent(message("【进度】查找入口"),emit,true);
  assert.equal(read().activityPlan,undefined);
  const declaration=message('【活动】{"title":"引擎安装入口","hidden":"PRIVATE"}');
  parseEvent(declaration,emit,true);
  parseEvent(declaration,emit,true);
  assert.deepEqual(read().activityPlan,[{title:"引擎安装入口"}]);
  assert.doesNotMatch(JSON.stringify(read()),/PRIVATE|【活动】/);
  assert.equal(service("primary.read",{root,botId}).turns.at(-1).activityPlan,undefined);
  emit({session:"bot-session"});
  emit({text:'已添加。\n```uwa-activities\n[{"title":"引擎安装入口","note":"已添加","state":"done"}]\n```'});
  emit({done:true});
  let next;
  trackedRun({...q,prompt:"图标再小一点"},()=>{},(data,send)=>{next=data;send({text:"已调整"});send({done:true})});
  assert.equal(next.session,"bot-session");
  assert.ok(next.prompt.includes("service-"+run.id+"-0"));
  assert.ok(next.prompt.includes("引擎安装入口"));
  const other=[];
  parseEvent(declaration,event=>other.push(event));
  assert.ok(!other.some(e=>e.activityPlan));
});

test("Codex retry notices only resolve on a completed turn with a reply and normal exit", {timeout:30000},async t=>{
  const dir=fixture(t);
  const adapter=path.join(dir,"fake.cjs");
  fs.writeFileSync(adapter,[
    'const fs=require("node:fs");',
    'const mode=fs.readFileSync("mode","utf8");',
    'const send=e=>console.log(JSON.stringify(e));',
    'send({type:"error",message:"Reconnecting... waiting for network (PRIVATE)"});',
    'if(mode==="failed")send({type:"turn.failed",error:{message:"failed turn"}});',
    'if(mode!=="empty")send({type:"item.completed",item:{type:"agent_message",text:"reply"}});',
    'if(mode!=="incomplete")send({type:"turn.completed",usage:{output_tokens:1}});',
    'if(mode==="nonzero")process.exitCode=2;',
  ].join("\n"));
  if(process.platform==="win32")
    fs.writeFileSync(path.join(dir,"codex.cmd"),'@echo off\r\n"'+process.execPath+'" "'+adapter+'" %*\r\nexit /b %errorlevel%\r\n');
  else fs.writeFileSync(path.join(dir,"codex"),'#!/bin/sh\nexec "'+process.execPath+'" "'+adapter+'" "$@"\n',{mode:0o700});
  for(const mode of ["success","failed","empty","incomplete","nonzero"]){
    fs.writeFileSync(path.join(dir,"mode"),mode);
    const events=[];
    const last=await new Promise(resolve=>runBot({...base,root:dir},e=>{
      events.push(e);if(e.done)resolve(e);
    }));
    assert.equal(events[0].connection,"retrying");
    assert.doesNotMatch(JSON.stringify(events),/PRIVATE/);
    assert.equal(!!last.error,mode!=="success",mode);
    if(mode==="failed")assert.match(last.error,/failed turn/);
    if(mode==="success")assert.ok(events.some(e=>e.connection==="restored"));
  }
});

test("OpenCode CLI detects each adapter, sends once and cancels pending probes", {timeout:30000}, async t=>{
  const dir=fixture(t);
  const adapter=path.join(dir,"fake.cjs");
  fs.writeFileSync(adapter,[
    'const fs=require("node:fs"),path=require("node:path");',
    'const a=process.argv.slice(2);',
    'if(a[0]==="--version")console.log(fs.readFileSync(path.join(__dirname,"version"),"utf8"));',
    'else { fs.appendFileSync(path.join(__dirname,"sent"),JSON.stringify(a)+"\\n");',
    'console.log(JSON.stringify({type:"text",part:{text:"test reply"}})); }',
  ].join("\n"));
  if(process.platform==="win32")
    fs.writeFileSync(path.join(dir,"opencode.cmd"),'@echo off\r\n"'+process.execPath+'" "'+adapter+'" %*\r\n');
  else fs.writeFileSync(path.join(dir,"opencode"),'#!/bin/sh\nexec "'+process.execPath+'" "'+adapter+'" "$@"\n',{mode:0o700});
  function cli(...args) {
    const r=spawnSync(process.execPath,[path.join(__dirname,"..","cli.cjs"),"bot",...args],
      {cwd:dir,encoding:"utf8",timeout:12000,windowsHide:true});
    assert.equal(r.status,0,r.stdout+r.stderr);
    return JSON.parse(r.stdout);
  }
  const bot=cli("create","--name","Test","--engine","codex","--model","other");
  for (const version of ["1.19.6","2.6.6"]) {
    fs.writeFileSync(path.join(dir,"version"),version);
    assert.equal(cli("start",bot.id,"--engine","opencode","--model","test/model","--root",dir,"--prompt","fixture","--effort","high").reply,"test reply");
    assert.equal(cli("get",bot.id).agent,"codex");
  }
  const q={...base,root:dir,agent:"opencode",effort:"high"};
  const cancelled=[];
  const handle=runBot(q,e=>cancelled.push(e));
  handle.kill();handle.kill();
  assert.deepEqual(cancelled.map(e=>e.done),[true]);
  fs.writeFileSync(path.join(dir,"version"),"unknown");
  const error=await new Promise(resolve=>runBot(q,e=>{if(e.done)resolve(e.error);}));
  assert.match(error,/版本/);
  const calls=fs.readFileSync(path.join(dir,"sent"),"utf8").trim().split("\n").map(s=>JSON.parse(s));
  assert.equal(calls.length,2);
  assert.deepEqual(calls[0].slice(-4),["--model","test/model","--variant","high"]);
  assert.deepEqual(calls[1].slice(-2),["--model","test/model#high"]);
});
