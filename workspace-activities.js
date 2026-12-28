import { createActivityChat } from "./bot-activities.js";
import { queueModels, queueEfforts } from "./chat-queue.js";
import { workspaceKey } from "./workspace-identity.js";

export function workspaceName(p) {
  return p.defaultWorkspace ? "默认工作区" : p.root.split(/[\\/]/).pop() || p.root;
}

// A match is a suggestion for the owner, never an execution address.
// Include SSH names in ambiguity checks, but offer only saved local roots.
function match(text, spaces, exact) {
  const lower=text.toLowerCase();
  const hits=spaces.filter(p=>{
    const name=workspaceName(p).toLowerCase();
    if (!name || name==="/") return false;
    if(exact)return lower===name;
    let start=lower.indexOf(name);
    while(start>=0) {
      const end=start+name.length;
      if (!/[a-z0-9_./\\-]/i.test(lower[start-1]||"") &&
          !/[a-z0-9_/\\-]/i.test(lower[end]||"") && !/^\.\w/.test(lower.slice(end,end+2))) return true;
      start=lower.indexOf(name,start+1);
    }
    return false;
  });
  const remote=/(?:\bssh\b|远程|远端|服务器)/i.test(text);
  const negative=/不要|别在|不在|不要用|排除|除外|\b(?:except|not|avoid)\b/i.test(text);
  return {found:hits.length>0,remote,
    workspace:hits.length===1 && !hits[0].target && !remote && !negative ? hits[0] : null};
}

export function workspacePlan(raw, spaces, current, manual=false, bots=[], resumeCurrent=false) {
  const text=raw.trim();
  const single=()=>[{text:raw,workspace:current}];
  if(!text || text.length>100000 || /^(?:\/|>|\x60)|\x60\x60\x60|~~~/m.test(text))
    return manual ? single() : undefined;
  // A list of steps belongs to the same project until another directory
  // is named. Keep the original punctuation and numbering within each goal.
  const parts=text.split(/(\r?\n+|[；;。，,])/u);
  const rows=[];
  let explicit=false;
  for(let i=0;i<parts.length;i+=2) {
    const part=parts[i], separator=parts[i-1]||"";
    const item=part.trim();
    const marker=/^(?:[-*]\s+|\d+[.、)]\s*)/.exec(item);
    const line=item.slice(marker?.[0].length || 0);
    const address=/^@([^\s@：:]+)[：:]\s*/.exec(line);
    const bot=address && bots.some(b=>b.name.toLowerCase()===address[1].toLowerCase());
    const hit=match(address?.[1] || item,spaces,!!address);
    const addressed=address && !bot;
    if(!rows.length || (item && (hit.found || hit.remote || address))) {
      if(!item)continue;
      const workspace=bot ? null : hit.workspace;
      const message=addressed && workspace ? line.slice(address[0].length) : item;
      rows.push({text:message,workspace,found:!bot && hit.found,unresolved:!!address || hit.remote});
    } else {
      rows.at(-1).text+=separator+part;
    }
    explicit ||= !!addressed;
  }
  const suggest=rows.some(r=>r.found && (resumeCurrent || (spaces.length>1 && r.workspace!==current)));
  if(!manual && !explicit && !suggest)return;
  if(!rows.length)return single();
  if(manual && rows.length===1 && !rows[0].found && !rows[0].unresolved)rows[0].workspace=current;
  return combineWorkspaces(rows);
}

export function combineWorkspaces(rows) {
  const result=[], byRoot=new Map();
  for(const row of rows) {
    const key=row.workspace && (!row.separate || row.previous) && JSON.stringify([workspaceKey(row.workspace),row.previous?.id]);
    const prior=key && byRoot.get(key);
    if(prior) {
      prior.text=[prior.text,row.text].filter(Boolean).join("\n");
    } else {
      const copy={...row};
      result.push(copy);
      if(key)byRoot.set(key,copy);
    }
  }
  return result;
}

// Only explicit project activities can receive a follow-up. Chat titles,
// Bot reports and other Bots' activity IDs are never routing information.
export function projectActivities(source,groups) {
  const parents=new Map(groups.filter(g=>g.primary && !g.p.target && !g.profile?.remote &&
    g.profile?.id===source.profile.id && g.primaryNode===source.primaryNode).map(g=>[g.id,g]));
  const byRoot=new Map();
  for(const task of groups){
    const origin=task.activityOrigin;
    if(!origin?.assignment || task.closed || task.mode!=="solo" || task.p.target ||
       origin.assignment.nodeId!==source.primaryNode || task.profile?.id!==source.profile.id ||
       task.bots[0]?.profileId!==source.profile.id)continue;
    const parent=parents.get(origin.primaryId);
    if(!parent || parent.dismissedActivities?.includes(origin.activityId) ||
       workspaceKey(parent.p)!==workspaceKey(task.p))continue;
    const key=workspaceKey(task.p);
    if(!byRoot.has(key))byRoot.set(key,[]);
    byRoot.get(key).push(task);
  }
  return byRoot;
}

export function checkAssignments(rows,spaces) {
  const seen=new Set();
  if(!rows.length)throw Error("请添加活动");
  for(const {workspace,text,previous} of rows) {
    if(!workspace || workspace.target || !spaces.includes(workspace))
      throw Error("请为每项活动选择已保存的本地工作空间");
    if(!text.trim() || text.length>100000)throw Error("每个目标需要 1 到 100000 个字符");
    const id=JSON.stringify([workspaceKey(workspace),previous?.id||text.trim()]);
    if(seen.has(id))throw Error("请合并重复的要求");
    seen.add(id);
  }
}

export function assignedActivity(source,parent,workspace,text,batch,uid,time,index=0,separate=false) {
  const member=source.bots[0];
  if(!source.primary || source.p.target || source.profile.remote ||
     source.profile.id!==parent.profile.id || member.profileId!==source.profile.id ||
     !source.primaryNode || source.primaryNode!==parent.primaryNode ||
     workspace.target || workspaceKey(parent.p)!==workspaceKey(workspace))
    throw Error("Bot 身份或执行目录不匹配");
  const item={id:uid(),title:separate ? text.trim().replace(/\s+/g," ").slice(0,64) : workspaceName(workspace)};
  const task=createActivityChat(parent,item,uid,time);
  task.p={...workspace};
  task.activityOrigin.assignment={sourceId:source.id,nodeId:source.primaryNode,batch,created:time,index};
  const b=task.bots[0];
  Object.assign(b,{agent:member.agent,model:member.model,efforts:{...member.efforts}});
  b.messageQueue.push(assignmentEntry(b,text,uid,time));
  return task;
}

function assignmentEntry(b,text,uid,time) {
  return {id:uid(),text:text.trim(),state:"pending",created:time,
    models:queueModels([b]),efforts:queueEfforts([b])};
}

export function continueActivity(task,parent,source,text,batch,uid,time,index) {
  const b=task.bots[0];
  if(task.activityOrigin.primaryId!==parent.id || task.activityOrigin.assignment.nodeId!==source.primaryNode ||
     b.profileId!==source.profile.id || task.closed || b.work || b.queuePaused ||
     b.state==="状态未知" || b.messageQueue.length>=100)
    throw Error("请先打开 "+task.title+" 核对活动和队列");
  const assignment={sourceId:source.id,nodeId:source.primaryNode,batch,created:time,index};
  return {task,assignment,entry:assignmentEntry(b,text,uid,time),wasRunning:!!b.pendingRun};
}

// All intents must exist together before any of them can reach the daemon.
// add() also prevents a conflicting activity ID from replacing another chat.
export function saveAssignments(database,tasks,updates=[]) {
  return new Promise((resolve,reject)=>{
    const tx=database.transaction("tasks","readwrite");
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(Error("无法保存整组活动，未发送，请核对后重试"));
    try {
      const store=tx.objectStore("tasks");
      for(const task of tasks)store.add(task);
      for(const {task,entry,assignment} of updates){
        const req=store.get(task.id);
        req.onsuccess=()=>{
          const row=req.result;
          if(!row || row.closed || row.activityOrigin?.assignment?.batch!==task.activityOrigin.assignment.batch ||
             row.activityOrigin.primaryId!==task.activityOrigin.primaryId ||
             row.activityOrigin.assignment.nodeId!==assignment.nodeId ||
             row.bots[0].id!==task.bots[0].id || row.bots[0].queuePaused ||
             row.bots[0].messageQueue.length>=100 || row.bots[0].profileId!==task.profile.id ||
             workspaceKey(row.p)!==workspaceKey(task.p)){
            tx.abort();
            return;
          }
          row.bots[0].messageQueue.push(entry);
          row.activityOrigin.assignment=assignment;
          store.put(row);
        };
      }
    } catch(error) {
      tx.abort();
      reject(error);
    }
  });
}
