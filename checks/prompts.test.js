import test from "node:test";
import assert from "node:assert/strict";
import {choiceText, readQuestion, questionState, unanswered, recoverQuestion, registerLatestQuestion, projectedReply} from "../bot-questions.js";
import {readSchedule, scheduleGuide, scheduledActivity} from "../schedule-proposals.js";
import {rule,nextAt} from "../schedule-rule.mjs";

const wrap=(kind,obj)=>"下面是建议。\n\x60\x60\x60uwa-"+kind+"\n"+JSON.stringify(obj)+"\n\x60\x60\x60";
const validQuestion={question:"边距",options:["紧凑",{label:"宽松",recommended:true,description:"阅读更舒服"}]};
const read=obj=>readQuestion(wrap("question",obj),()=>"uuid",1);
test("choice proposals render text, reject malformed proposals, never select implicitly",()=>{
  const {body,decision:q}=read(validQuestion);
  assert.equal(body,"下面是建议。");
  assert.equal(q.id,"uuid");
  assert.equal(q.options[1].recommended,true);
  assert.equal(q.allowText,true);
  for (const invalid of [{question:" "},{options:["A"]},{options:["A","Ａ"]},{options:["1","1 "]},
    {options:["a",3]},{options:["a",null]},{options:["X",{}]},{options:[{label:"a",recommended:true},{label:"b",recommended:true}]},
    {multiple:"false"},{allowText:1},{options:["a","b\u202e"]},{options:Array.from({length:9},(_,i)=>String(i))}])
    assert.equal(read({...validQuestion,...invalid}),undefined);
  const source=wrap("question",validQuestion);
  const parsed=readQuestion(source+"\n\n选好后继续。",()=>"id",3);
  assert.equal(parsed.body,"下面是建议。\n\n选好后继续。");
  assert.equal(parsed.questionBreak,"下面是建议。".length);
  for(const bad of [source.replace(/^/gm,"> "),source.replace(/^/gm,"    "),
    "~~~~md\n"+source+"\n~~~~",source+"\n"+source,"inline "+source.slice(source.indexOf("\x60")),source.slice(0,-1)])
    assert.equal(readQuestion(bad,()=>"id",3),undefined);
});
test("recover only the latest completed, local, unanswered card once",()=>{
  const body=wrap("question",validQuestion)+"\r\n\r\n后文";
  const make=()=>({mode:"solo",bots:[{state:"已完成",log:[{kind:"reply",body,time:5}]}]});
  let ids=0;
  for(const change of [g=>g.mode="room",g=>g.p={target:"remote"},g=>g.profile={remote:true},
    g=>g.bots[0].state="已取消",g=>g.bots[0].state="失败",g=>g.bots[0].pendingRun={},
    g=>g.bots[0].log.push({kind:"user"}),g=>g.bots[0].log.push({kind:"error"})]){
    const g=make(); change(g);
    assert.equal(recoverQuestion(g,()=>++ids),false);
    assert.equal(g.bots[0].log[0].body,body);
  }
  const g=make();
  assert.equal(recoverQuestion(g,()=>++ids),true);
  assert.equal(recoverQuestion(g,()=>++ids),false);
  assert.equal(ids,1);
  assert.equal(g.bots[0].decisions[0].time,5);
  assert.equal(g.bots[0].log[0].body,"下面是建议。\n\n后文");
});
test("primary service cards bind to their own completed task, never create stale or duplicate choices",()=>{
  const turn={id:"t1",state:"completed",origin:"desktop",result:wrap("question",validQuestion)+"\n再聊",started:3,updated:4};
  const g={primary:true,p:{},profile:{},mode:"solo",bots:[{log:[]}]}, bot=g.bots[0];
  for(const change of [{state:"failed"},{state:"running"},{origin:"schedule"},{origin:"bot-inbox"},{id:"bad id"}])
    assert.equal(registerLatestQuestion(g,[turn,{...turn,...change}]),false);
  bot.log.push({kind:"user",time:6});
  assert.equal(registerLatestQuestion(g,[turn]),false);
  bot.log.length=0;
  assert.equal(registerLatestQuestion(g,[turn]),true);
  bot.decisions[0].deferred=true;
  assert.equal(registerLatestQuestion(g,[{...turn}]),false);
  assert.equal(bot.decisions.length,1);
  const reply=projectedReply(bot,{...turn});
  assert.equal(reply.body,"下面是建议。\n\n再聊");
  assert.equal(reply.decision.id,"turn-t1");
  assert.ok(reply.decision.deferred);
  assert.match(turn.result,/uwa-question/);
  bot.log.push({kind:"user",decisionId:reply.decision.id,time:7,body:"确认"});
  assert.deepEqual(unanswered(bot),[]);
  assert.equal(registerLatestQuestion(g,[turn,{...turn,id:"t2",started:10,updated:11,origin:"cli"}]),true);
});
test("choice answers require correct id and explicit, unique valid input",()=>{
  const {decision:q}=read(validQuestion);
  const valid={id:q.id,text:"",selected:[1]};
  for(const bad of [{id:"another"},{selected:[0,1]},{selected:[]},{selected:[1,1]},{selected:[2]},
    {selected:["1"]},{text:0},{text:"x".repeat(2001)},{text:"\0"}])
    assert.throws(()=>choiceText(q,{...valid,...bad}));
  const answered=choiceText(q,valid);
  assert.equal(answered,"关于「边距」\n我选择 宽松");
  assert.equal(choiceText({...q,multiple:true},{...valid,selected:[0,1],text:"补充"}),"关于「边距」\n我选择 紧凑、宽松\n补充");
  assert.equal(choiceText(q,{...valid,selected:[],text:"其他"}),"关于「边距」\n其他");
  assert.throws(()=>choiceText({...q,allowText:false},{...valid,text:"other"}));
  const b={decisions:[q],messageQueue:[],log:[]};
  assert.deepEqual(unanswered(b),[q]);
  b.messageQueue.push({decisionId:q.id,text:answered,state:"pending"});
  assert.equal(questionState(b,q).label,"已加入队列");
  assert.deepEqual(unanswered(b),[]);
  b.messageQueue.pop();
  assert.deepEqual(unanswered(b),[q]);
  b.log.push({kind:"user",decisionId:q.id,body:answered});
  assert.equal(questionState(b,q).label,"已回答");
  assert.deepEqual(unanswered(b),[]);
});
test("a schedule proposal can only prefill a review form",()=>{
  const sample={name:"周报",body:"汇总本周进展",frequency:"weekly",weekday:5,time:"17:30"};
  const source=wrap("schedule",sample);
  assert.deepEqual(readSchedule(source,()=>"proposal"),{body:"下面是建议。",schedule:{...sample,key:"proposal"}});
  let calls=0;
  for(const invalid of [{body:" "},{name:"abc\n"},{name:"\u202e任务"},{time:"24:00"},{frequency:"other"},{weekday:9},
    {weekday:"5"},{root:"/other"},{botId:"x"},{key:"a"},{enabled:true},{date:"2027-01-01"},{body:"\0"}])
    assert.equal(readSchedule(wrap("schedule",{...sample,...invalid}),()=>++calls),undefined);
  for(const bad of [source+"\na",source+"\n"+source,source.slice(0,-1)])assert.equal(readSchedule(bad,()=>++calls),undefined);
  assert.equal(calls,0);
  assert.match(scheduleGuide(new Date(2030,0,3)),/2030-01-03/);
  assert.equal(scheduledActivity({lastStatus:"failed",reason:"上次执行失败，请检查后恢复"},{},Date.now()).category,"attention");
  assert.equal(scheduledActivity({lastStatus:"running",enabled:true},{},Date.now()).category,"running");
  assert.equal(scheduledActivity({lastStatus:"completed",lastTaskId:"id"},{},Date.now()).category,"done");
});
test("local schedules skip missing DST minutes and do not replay a repeated minute",()=>{
  const was=process.env.TZ;
  process.env.TZ="America/New_York";
  try {
    if(new Date(2028,2,12,2,30).getHours()!==3)return;
    assert.equal(nextAt(rule({frequency:"daily",time:"02:30"}),+new Date(2028,2,11,4)),+new Date(2028,2,13,2,30));
    assert.throws(()=>rule({frequency:"once",date:"2028-03-12",time:"02:30"}));
    assert.equal(nextAt(rule({frequency:"daily",time:"01:30"}),+new Date(2028,10,5,1,30)),+new Date(2028,10,6,1,30));
  } finally {
    if(was===undefined)delete process.env.TZ;
    else process.env.TZ=was;
  }
});
