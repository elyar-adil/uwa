import { validWorktreeBaseline } from "./worktree-baseline-ui.js";
import { effortMap } from "./effort.js";

// Store only choices for a new task. Resolve identity and privileges from the
// current catalog on every restart. Text and file receipts have separate stores.
const isDraft=id=>typeof id==="string" && /^draft:[0-9a-f]{12}$/.test(id);
const teamModes=new Set(["parallel","lead","relay"]);
const text=(v,max=100000)=>typeof v==="string" && v.length<=max;
const agent=(name,engines)=>typeof name==="string" && Object.hasOwn(engines,name);
const numbers=(name)=>Number.isInteger(name) && name>=0 && name<100;
const modelMap=(map,engines)=>Object.fromEntries(Object.entries(map||{}).filter(
  ([key,value])=>agent(key,engines) && text(value,512)));

export function describeDraft(tab,workspace) {
  if (!isDraft(tab.id) || tab.group || tab.node) return;
  const {id,mode,teamId,teamName,harness,model,harnessModels,isolated}=tab;
  if (mode==="solo") return {id,draft:{workspace,mode,profileId:tab.profile?.id,
    agent:harness || tab.agent,model,harnessModels,efforts:effortMap(tab.efforts)}};
  if (!teamModes.has(mode)) return;
  return {id,draft:{workspace,mode,teamId,teamName,isolated,...(tab.worktreeBase!==undefined?{worktreeBase:tab.worktreeBase}:{}),roster:(tab.roster||[]).map(
    ({profileId,name,role,memory,agent,model,color,avatar,slotId,after,efforts})=>({
      profileId,role,memory,agent,model,slotId,after,efforts:effortMap(efforts),...(profileId?{}:{name,color,avatar}),
    }))}};
}

export function draftRestorer({workspace,profiles,engines,hasContent,head}) {
  const catalog=new Map(profiles.filter(p=>!p.remote).map(p=>[p.id,p]));
  return ({id,draft})=>{
    if (!isDraft(id) || !draft || draft.workspace!==workspace) return;
    const {mode,teamId,teamName,agent:engine,roster,profileId,model,harnessModels,isolated}=draft;
    if (mode==="solo") {
      const profile=catalog.get(profileId),efforts=effortMap(draft.efforts);
      if ((profileId!==undefined && !profile) || (!hasContent(id) && !Object.keys(efforts).length) || !agent(engine,engines) ||
          (model!==undefined && !text(model,512))) return;
      return {id,mode,profile,agent:engine,harness:engine,model,efforts,
        harnessModels:modelMap(harnessModels,engines),roster:[],isolated:false};
    }
    if (!teamModes.has(mode) || !text(teamId,256) || !teamId.trim() || !text(teamName??"") ||
        !Array.isArray(roster) || roster.length>6 || !roster.length && !hasContent(id)) return;
    const members=[],seen=new Set();
    for (const item of roster) {
      if (!item || !agent(item.agent,engines) || !text(item.role??"") || !text(item.memory??"") ||
          !text(item.model??"",512)) return;
      const saved=catalog.get(item.profileId);
      if (item.profileId!==undefined && !saved) return;
      if (item.slotId!==undefined && !/^[\da-f]{12}$/.test(item.slotId))return;
      if (item.after!==undefined && (!Array.isArray(item.after)||item.after.length>5 ||
          !item.after.every(s=>typeof s==="string" && /^[\da-f]{12}$/.test(s))))return;
      const {name,color,avatar}=saved || item;
      if (!text(name,256) || !name.trim() || seen.has(name)) return;
      seen.add(name);
      members.push({profileId:saved?.id,name,slotId:item.slotId,after:item.after,color:numbers(color)?color:members.length,
        avatar:numbers(avatar)?avatar:undefined,role:item.role??"",memory:item.memory??"",
        agent:item.agent,model:item.model??"",efforts:effortMap(item.efforts)});
    }
    return {id,mode,teamId,teamName,roster:members,isolated:!!head && isolated===true,...(draft.worktreeBase!==undefined?{worktreeBase:validWorktreeBaseline(draft.worktreeBase)?{...draft.worktreeBase}:null}:{})};
  };
}

// Remove a deleted member and the edges that pointed to them. Preserve
// the shared draft and its live roster object, including during tab changes.
export function removeDraftMember(roster,profileId) {
  if(!Array.isArray(roster) || !profileId)return false;
  const removed=roster.filter(member=>member?.profileId===profileId);
  if(!removed.length)return false;
  const ids=new Set(removed.map(member=>member.slotId).filter(Boolean));
  for(let i=roster.length-1;i>=0;i--) {
    const member=roster[i];
    if(member?.profileId===profileId)roster.splice(i,1);
    else if(Array.isArray(member?.after))member.after=member.after.filter(id=>!ids.has(id));
  }
  return true;
}

// Also remove private drafts in workspaces that haven't been opened yet.
export function discardBotDrafts(storage,profileId,discard) {
  const prefix="uwa.open-tabs:";
  for (const key of Object.keys(storage)) {
    if(key.startsWith("team:")) {
      let team;
      try {team=JSON.parse(storage.getItem(key));} catch {continue;}
      if(removeDraftMember(team,profileId))storage.setItem(key,JSON.stringify(team));
      continue;
    }
    if (!key.startsWith(prefix)) continue;
    let record;
    try {record=JSON.parse(storage.getItem(key));} catch {continue;}
    if (!Array.isArray(record?.tabs)) continue;
    const removed=new Set();
    let edited=false;
    for (const row of record.tabs) {
      if (!isDraft(row?.id) || row.draft?.workspace!==key.slice(prefix.length)) continue;
      if (row.draft.mode==="solo" && row.draft.profileId===profileId) removed.add(row.id);
      if (teamModes.has(row.draft.mode) && removeDraftMember(row.draft.roster,profileId))edited=true;
    }
    if (!removed.size && !edited) continue;
    for (const id of removed) discard(id);
    record.tabs=record.tabs.filter(row=>!removed.has(row?.id));
    if (removed.has(record.active)) record.active=null;
    storage.setItem(key,JSON.stringify(record));
  }
}
