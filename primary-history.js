// The desktop has its own transcript. Read the two independent service
// timelines by row cursor, excluding turns already owned by this client.
const fields=["messages","turns"];
function merge(older,newer){
  const seen=new Set(newer.map(item=>item.id));
  return [...older.filter(item=>!seen.has(item.id)),...newer];
}
function sameItems(first,second){
  return first.length===second.length && first.every((a,i)=>{
    const b=second[i];
    if(a===b)return true;
    return Object.keys(a).length===Object.keys(b).length && Object.keys(a).every(k=>
      k === "progressHistory" || k === "activityPlan" ? JSON.stringify(a[k]) === JSON.stringify(b[k]) : a[k]===b[k]);
  });
}
export function combineHistory(previous,page,earlier,local){
  const next={};
  const cursor={};
  for(const field of fields){
    const rows=page[field]||[],before=previous?.[field]||[];
    let value=rows;
    let more=page.nextBefore?.[field]??null;
    if(earlier){
      value=merge(rows,before);
    }else if(before.length && more){
      // If a burst of new arrivals exceeded a full page, treat the latest
      // slice as a fresh window. An older cursor could otherwise skip rows.
      const first=before.findIndex(item=>item.id===rows[0]?.id);
      if(first>=0){
        value=merge(before.slice(0,first),rows);
        more=previous.nextBefore?.[field]??null;
      }
    }
    if(field==="turns" && local.size)value=value.filter(t=>!local.has(t.id));
    next[field]=sameItems(before,value)?before:value;
    cursor[field]=more;
  }
  next.nextBefore=fields.some(field=>cursor[field]!==null)?cursor:null;
  if(previous && fields.every(k=>previous[k]===next[k] &&
    previous.nextBefore?.[k]===next.nextBefore?.[k]))return previous;
  return next;
}
export function primaryHistory({read,localIds,changed}){
  const views=new Map(),pending=new WeakMap();
  async function page(group,before){
    const data={botId:group.profile.id,root:group.p.root,limit:60,execution:true,omitTaskIds:[...localIds(group.bots[0])]};
    if(before)data.before=before;
    const result=await read("primary.read",data);
    if(result.id!==group.id || result.nodeId!==group.primaryNode)throw Error("主会话身份发生变化，请重新打开");
    if(before && result.nextBefore && fields.every(k=>result.nextBefore[k]===before[k]))
      throw Error("更早记录的游标没有前进，请重新打开");
    return result;
  }
  async function refresh(group,{earlier=false,taskId,messageId,active=()=>true}={}){
    if(!group?.primary || group.p.target)return;
    const locate=taskId||messageId;
    const current=pending.get(group);
    if(current){
      if(!locate && (!earlier || current.earlier))return current.promise;
      await current.promise;
      if(!active())return;
      return refresh(group,{earlier,taskId,messageId,active});
    }
    const key=group.id;
    const found=view=>!locate || (messageId?view.messages.some(m=>m.id===messageId):view.turns.some(t=>t.id===taskId));
    const update=async()=>{
      const previous=views.get(key);
      let view=previous;
      let before=earlier?previous?.nextBefore:null;
      do{
        if(!active() || earlier && !before)return;
        const result=await page(group,before);
        if(!active())return;
        view=combineHistory(view,result,!!before,localIds(group.bots[0]));
        before=view.nextBefore;
      }while(!found(view) && before?.[messageId?"messages":"turns"]);
      if(view!==previous){
        views.set(key,view);
        // Before the first service poll the local transcript is already
        // mounted. An empty projection adds no rows or pagination control.
        // Still cache it, and redraw on any subsequent change, even removal.
        if(previous || view.nextBefore || view.messages.length || view.turns.length)
          changed(group);
      }
      return found(view);
    };
    const job={earlier,promise:update()};
    pending.set(group,job);
    try{return await job.promise;}finally{if(pending.get(group)===job)pending.delete(group);}
  }
  return {views,refresh,page};
}
