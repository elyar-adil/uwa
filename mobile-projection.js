// Only owner-visible chat content is projected. Internal prompts, provider
// sessions, paths, memory, structured tool inputs/outputs and commands stay here.
import { activityRows } from "./activity-center.js";
import { workspaceKey } from "./workspace-identity.js";
import { choiceText, unanswered } from "./bot-questions.js";
import { activityText } from "./bot-activities.js";

const clean = (value,limit) => typeof value === "string" ? value.slice(0,limit) : "";
const time = value => Number.isSafeInteger(value) ? value : 0;
const solo = g => g.mode==="solo" && g.bots.length===1 && !g.profile?.remote;
const writable = g => solo(g) && !g.closed && !g.approval && !g.bots[0]?.leftRoom;
const stopped = () => Error("此会话已变更，请刷新后核对");
const drawer = {room:"群聊",lead:"协调",relay:"接力",parallel:"协作",solo:"独立任务"};
const kinds = new Set(["user","reply","error","tool"]);
const last = bot => bot.log?.at(-1);
const questionList = (g,b) => unanswered(b);

function sanitizeAttachment(file) {
  if (!file || typeof file.id!=="string" || !/^[a-f0-9]{32}$/.test(file.id) ||
      !Number.isSafeInteger(file.size) || file.size<0) return null;
  return {id:file.id,name:clean(file.name,255),size:file.size,type:clean(file.type,60)};
}
function activityName(message) {
  if (!message.tool) return "工具活动";
  const status={running:"执行中",completed:"已完成",failed:"失败",stopped:"已停止"};
  return [clean(message.tool.name,60)||"工具",status[message.tool.status]].filter(Boolean).join(" · ");
}
function mobileBody(m,streaming) {
  if (!m) return "";
  if (m.kind==="tool") return activityName(m);
  if (m.kind==="error") return "执行遇到问题，请在电脑上查看详情";
  if (!["user","reply"].includes(m.kind)) return "";
  let body=m.body || "";
  if (streaming && m.kind==="reply") {
    body=activityText(body,true).split(/(?:^|\n)\x60\x60\x60uwa-(?:bot|question|schedule|files|attachments)(?:\r?\n|$)/)[0];
  }
  if (!body && m.decision) return clean(m.decision.question,400);
  return body;
}
function preview(message,streaming) {
  let text=clean(mobileBody(message,streaming),360);
  if (message?.kind==="reply") {
    text=text.replace(/^\s{0,3}#{1,6}\s+/gm,"")
      .replace(/\*\*([^*\n]+)\*\*/g,"$1").replace(/\x60([^\x60\n]+)\x60/g,"$1")
      .replace(/\x60\x60\x60\w*/g,"").replace(/^\s*[-*]\s+/gm,"");
  }
  const first=message?.attachments?.[0];
  return text.replace(/\s+/g," ").trim().slice(0,110) ||
    (first ? "附件 · "+clean(first.name,100) : "");
}

function rowOf(g,busy,executions) {
  const b=g.bots[0], active=g.bots.some(busy);
  const latest=g.bots.reduce((prior,item)=>time(last(item)?.time)>time(last(prior)?.time) ? item : prior,b);
  const pending=g.mode==="room" ? g.roomQueue?.length || 0 :
    g.bots.reduce((sum,item)=>sum+(item.messageQueue?.filter(e=>e.state!=="sending").length||0),0);
  const running=active || ["running","cancelling"].includes(executions.get(g.id)?.state);
  const state=g.closed ? "已验收" : running ? "进行中" :
    pending ? "待发送" : clean(latest.state,40) || "可开始";
  return {id:g.id, title:g.primary ? clean(b.name,120) : clean(g.teamName || g.title || b.name,120),
    name:clean(solo(g) ? b.name : g.teamName || g.bots.map(el=>el.name).join("、"),120),
    avatar:Number.isInteger(b.avatar) && b.avatar>=0 && b.avatar<=8 ? b.avatar : 0,
    type:g.primary ? "主会话" : drawer[g.mode] || "协作",
    agent:clean(b.agent,30),running,state,pending,
    preview:preview(last(latest),busy(latest)),
    updated:Math.max(time(g.time),time(last(latest)?.time)),writable:writable(g)};
}

function questions(g,options) {
  if (!writable(g)) return [];
  const items=(options.choices || questionList)(g,g.bots[0]);
  return items.slice(0,12).map(q=>({
    id:q.id,question:clean(q.question,400),allowText:!!q.allowText,multiple:!!q.multiple,
    options:q.options.slice(0,8).map(option=>({label:clean(option.label,120),
      description:clean(option.description,400),recommended:!!option.recommended})),
  }));
}

function history(g,before,busy,primaryLog) {
  // Merge member tails without copying whole transcripts. A cursor counts raw
  // entries before the oldest displayed item and stays stable on appends.
  const members=g.bots.map((b,index)=>{
    const log=index===0 && Array.isArray(primaryLog) ? primaryLog : b.log;
    return {b,index,log,at:log.length-1};
  });
  let index=members.reduce((n,item)=>n+item.log.length,0);
  if (members.length===1 && before!=null) {
    index=Math.min(index,before); members[0].at=index-1;
  }
  const messages=[],turns=new Set();
  let remaining=140_000;
  while (index>0 && messages.length<48 && remaining>0) {
    let next;
    for (const item of members) if (item.at>=0 && (!next ||
        time(item.log[item.at].time)>=time(next.log[next.at].time))) next=item;
    if (!next) break;
    const {b,at}=next;
    const m=next.log[at];
    next.at--; index--;
    if ((before!=null && index>=before) || !kinds.has(m.kind)) continue;
    if (g.mode==="room" && m.kind==="user" && m.turn) {
      if (turns.has(m.turn)) continue;
      turns.add(m.turn);
    }
    const content=mobileBody(m,busy(b) && last(b)===m);
    const body=clean(content,Math.min(remaining,60_000));
    remaining-=body.length;
    const files=(m.attachments||[]).map(sanitizeAttachment).filter(Boolean).slice(0,8);
    if (!body && !files.length) continue;
    messages.push({id:next.index+"-"+at,role:m.kind,body,truncated:content.length>body.length,
      time:time(m.time),author:clean(b.name,120),files});
  }
  return {messages:messages.reverse(),before:index||null};
}

function pageOf(items,{search,page},match) {
  const needle=search.trim().toLocaleLowerCase();
  const filtered=needle ? items.filter(row=>match(row).toLocaleLowerCase().includes(needle)) : items;
  const start=page*36;
  return {items:filtered.slice(start,start+36),total:filtered.length};
}
function schedules(list) {
  return list.map(({id,name,nextAt,enabled,label,lastStatus})=>({
    id,name:clean(name,140),nextAt:time(nextAt)||null,enabled:!!enabled,
    label:clean(label,120),lastStatus:clean(lastStatus,120),
  }));
}
function activityList(groups,options,primaryTasks) {
  const rank={attention:0,running:1,queued:2,open:3,done:4};
  const rows=[];
  for (const item of activityRows(groups,{archived:()=>false,busy:options.busy,primaryTasks})) {
    const group=item.group;
    rows.push({id:group.id,title:clean(item.title,170),name:clean(group.bots[0].name,120),
      avatar:group.bots[0].avatar ?? 0, state:clean(item.label,60), category:item.category,
      note:item.note===group.bots[0].name ? "" : clean(item.note,500),
      updated:time(item.updated), decision:item.decisionId,
      follow:!!item.activityId && writable(group)});
  }
  return rows.sort((a,b)=>(rank[a.category]??5)-(rank[b.category]??5) || b.updated-a.updated);
}

export function createProjection(options) {
  const handles=new WeakMap();
  const runId=token=>{
    if (!token || token.remote || token.stopping || typeof token.stop!=="function") return null;
    if (!handles.has(token)) handles.set(token,crypto.randomUUID().replaceAll("-",""));
    return handles.get(token);
  };

  return async ({key,action,data,write,expires},claim)=>{
    const ws=options.workspace();
    const valid=()=>ws && key===ws.key && key===options.workspace()?.key && Date.now()<expires;
    if (!valid()) throw Error("请在电脑上切回已配对的工作区");
    const groups=options.groups().filter(g=>g?.p && !g.p.target && g.bots?.length &&
      !g.profile?.remote && workspaceKey(g.p)===key);
    const primaryTasks=options.primaryTasks?.() || [];
    const executions=new Map(primaryTasks.map(t=>[t.sessionId,t]));
    if (action==="home") {
      if (data.view==="schedules") {
        const items=schedules(await options.schedules?.() || []);
        if (!valid()) throw stopped();
        return pageOf(items,data,x=>x.name+" "+x.label);
      }
      if (data.view==="activities") {
        const rows=activityList(groups,options,primaryTasks);
        return {...pageOf(rows,data,x=>x.title+" "+x.name+" "+x.note),
          attention:rows.filter(r=>r.category==="attention").length};
      }
      const rows=groups.map(g=>rowOf(g,options.busy,executions)).sort((a,b)=>b.updated-a.updated);
      return {...pageOf(rows,data,x=>x.title+" "+x.name+" "+x.preview),
        running:rows.filter(r=>r.running).length};
    }
    const g=groups.find(g=>g.id===data.id);
    if (!g) throw stopped();
    const b=g.bots[0];
    if (action==="file") {
      const allowed=g.bots.some(bot=>bot.log.some(m=>kinds.has(m.kind) &&
        m.attachments?.some(a=>a.id===data.file)));
      return {allowed};
    }
    if (action==="chat") {
      const primaryLog=g.primary ? await options.projectChat?.(g) : undefined;
      if (!valid() || !options.groups().includes(g) || g.bots[0]!==b) throw stopped();
      return {chat:rowOf(g,options.busy,executions),...history(g,data.before,options.busy,primaryLog),
        choices:questions(g,options),run:write&&writable(g) ? runId(options.runFor(b)) : null,
        queue:writable(g) ? (b.messageQueue || []).filter(e=>e.state!=="sending").slice(0,8)
          .map(e=>({text:clean(e.text,180),pending:e.state==="pending"})) : []};
    }
    if (!write || !writable(g)) throw Error("此会话仅可查看");
    async function admit() {
      if (claim && !await claim()) throw stopped();
      if (!valid() || !options.groups().includes(g) || g.bots[0]!==b || !writable(g)) throw stopped();
    }
    if (action==="canUpload") return {allowed:true};
    if (action==="stop") {
      await admit();
      const token=options.runFor(b);
      if (!token || !data.run || runId(token)!==data.run) throw Error("原执行已结束，请刷新后核对当前任务");
      token.stop();
      return {stopped:true};
    }
    if (action!=="send") throw stopped();
    const repeated=()=>data.requestId && ((b.messageQueue||[]).some(e=>e.mobileId===data.requestId) ||
        b.log.some(m=>m.kind==="user" && m.mobileId===data.requestId));
    if (repeated()) { await admit();return {queued:true}; }
    if (data.choice) {
      const choice=questions(g,options).find(q=>q.id===data.choice.id);
      if (!choice) throw Error("该问题已处理，请刷新会话");
      choiceText(choice,data.choice);
    }
    await admit();
    if (repeated()) return {queued:true};
    return options.send(g,b,{text:data.text,attachments:data.attachments,choice:data.choice || null,
      requestId:data.requestId});
  };
}
