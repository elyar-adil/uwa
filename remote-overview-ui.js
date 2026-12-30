// Read-only cross-workspace metadata. Nothing here connects, sends, or saves
// state by itself. Explicit owner refresh/open is delegated to the caller.
const el=(parent,tag,text="",cls="")=>{const n=document.createElement(tag);if(cls)n.className=cls;n.textContent=text;parent.append(n);return n;};
const action=(p,text,fn)=>{const b=el(p,"button",text);b.type="button";b.onclick=fn;return b;};
const states={running:"运行中",cancelling:"取消中",unknown:"待核对",completed:"已完成",failed:"失败",cancelled:"已取消"};
const time=ms=>new Date(ms).toLocaleString();
const keyOf=(node,bot)=>JSON.stringify([node,bot]);
const sameContext=(row,workspace,session)=>JSON.stringify([row.nodeId,workspace.root,workspace.base,workspace.branch,session.id]);

// Deduplicate aliases to the same verified node/root/base and context. Never
// combine different node IDs or Bot IDs, even when display names coincide.
export function groupRemoteOverviews(rows){
  const groups=new Map(),seen=new Map();
  for(const row of rows){
    if(!row.entry?.overview||!row.visible)continue;
    const {binding,bots}=row.entry.overview;
    for(const bot of bots){
      const key=keyOf(binding.nodeId,bot.id);
      for(const session of bot.sessions){
        const context=JSON.stringify([key,binding.root,binding.base,binding.branch,session.id]);
        const old=seen.get(context);
        if(old&&(old.row.ready&&!row.ready || old.row.ready===row.ready&&old.row.entry.readAt>=row.entry.readAt))continue;
        seen.set(context,{key,row,bot,session,binding});
      }
    }
  }
  for(const item of seen.values()){
    if(!groups.has(item.key))groups.set(item.key,{key:item.key,nodeId:item.binding.nodeId,bot:item.bot,source:item.row,items:[]});
    const group=groups.get(item.key);
    if(item.row.ready&&!group.source.ready||item.row.ready===group.source.ready&&item.row.entry.readAt>group.source.entry.readAt){group.bot=item.bot;group.source=item.row;}
    group.items.push(item);
  }
  return [...groups.values()];
}
function statusText(session){
  const {taskCounts:t,queueCounts:q}=session;
  const labels=[[t.running,"运行中"],[t.cancelling,"取消中"],[t.unknown,"执行待核对"],
    [q.pending,"排队"],[q.blocked,"队列阻塞"],[q.unknown,"队列待核对"]].filter(([n])=>n>0).map(([n,label])=>n+" "+label);
  if(session.paused)labels.push("队列已暂停");
  if(!labels.length)labels.push(session.latest?"最近执行："+(states[session.latest.state]||"待核对"):"未执行");
  return labels.join(" · ");
}
export function openRemoteOverviewUI({projects,status,refresh,open,workspaceLabel,onClose}){
  const old=document.querySelector(".remote-overview-dialog");
  if(old){old.focus();return;}
  const d=el(document.body,"dialog","","inbox execution-inbox remote-overview-dialog");
  d.setAttribute("aria-label","跨工作区 SSH Bots");
  const head=el(d,"header","","execution-inbox-header");
  el(head,"h2","跨工作区 SSH Bots");const close=action(head,"关闭",()=>d.close());
  const intro=el(d,"p","仅展示显式读取的已验证工作区快照。不会自动连接、安装或发送任务。","remote-overview-intro");
  const body=el(d,"section","","remote-overview-body");body.tabIndex=0;body.setAttribute("aria-label","工作区与 Bot 概览");
  const error=el(d,"p","","remote-overview-error");error.setAttribute("role","alert");
  let alive=true,opening=false;
  const live=()=>alive&&d.open;
  d.addEventListener("close",()=>{alive=false;d.remove();onClose?.();});
  d.addEventListener("cancel",e=>{if(opening)e.preventDefault();});
  function paint(){
    if(!live())return;
    const active=document.activeElement?.dataset?.overviewKey;
    const scroll=body.scrollTop;body.replaceChildren();
    const saved=projects().filter(p=>p.target),rows=saved.slice(0,32).map(p=>({project:p,...status(p)}));
    if(saved.length>rows.length)el(body,"p","另有 "+(saved.length-rows.length)+" 个已保存 SSH 工作区；请从项目菜单逐个查看。","peer-route-hint");
    if(!rows.length){el(body,"p","还没有保存的 SSH 工作区。");return;}
    const list=el(body,"section","","remote-overview-workspaces");el(list,"h3","工作区");
    rows.forEach(({project:p,entry,ready,visible,canRead,note},i)=>{
      const line=el(list,"div","","remote-overview-workspace");line.dataset.nodeId=p.binding?.nodeId||"";
      const label=el(line,"div","","remote-overview-identity");el(label,"strong",workspaceLabel(p));el(label,"small",p.binding?.nodeId?"节点 "+p.binding.nodeId.slice(0,8):"节点未验证");
      if(entry?.readAt)el(label,"small",(ready?"快照 ":"上次读取 ")+time(entry.readAt));
      el(label,"small",note||(entry?.loading?"正在读取…":"尚未读取"),"remote-overview-note");
      const button=action(line,entry?.loading?"读取中…":entry?.readAt?"刷新":"读取",async()=>{
        if(!live()||opening)return;error.textContent="";button.disabled=true;
        try{const pending=refresh(p);paint();await pending;}catch(e){if(live())error.textContent=String(e.message||e);}
        if(live())paint();
      });
      button.dataset.overviewKey="refresh:"+i;button.disabled=opening||!canRead||!!entry?.loading;
      if(visible&&entry?.overview?.truncated)el(label,"small","概览已达上限；其余记录请在工作区原目录内查看。");
    });
    const grouped=groupRemoteOverviews(rows),listBots=el(body,"section","","remote-overview-bots");el(listBots,"h3","Bots");
    if(!grouped.length)el(listBots,"p","读取已验证工作区后，才会显示实际远端 Bot。");
    for(const group of grouped){
      const card=el(listBots,"div","","remote-overview-bot");card.dataset.nodeId=group.nodeId;card.dataset.botId=group.bot.id;
      const title=el(card,"header");el(title,"strong",group.bot.name+(group.bot.nameTruncated?"…":""));el(title,"small","节点 "+group.nodeId.slice(0,8));
      for(const item of group.items){
        const {row,bot,binding,session}=item,line=el(card,"div","","remote-overview-context");line.dataset.sessionId=session.id;
        const left=el(line,"div");el(left,"strong",session.kind==="primary"?"主会话":"独立任务 "+session.id.slice(0,6));
        el(left,"small",workspaceLabel(row.project));el(left,"small",(row.ready?"快照 · ":"上次快照 · ")+statusText(session));
        if(!row.ready)line.dataset.stale="true";
        const button=action(line,"打开",async()=>{
          if(opening||!live()||!row.ready)return;
          opening=true;close.disabled=true;error.textContent="";paint();
          try{await open(row.project,row.entry,bot.id,bot.primaryId,session.id,live);}
          catch(e){if(live())error.textContent=String(e.message||e);}
          finally{opening=false;close.disabled=false;if(live())paint();}
          if(live()&&error.textContent==="")d.close();
        });
        button.dataset.overviewKey="open:"+sameContext({nodeId:group.nodeId},binding,session);
        button.disabled=opening||!row.ready;
      }
    }
    body.scrollTop=scroll;
    if(active){const focus=[...body.querySelectorAll("button[data-overview-key]")].find(n=>n.dataset.overviewKey===active&&!n.disabled);focus?.focus({preventScroll:true});}
  }
  d.showModal();paint();close.focus();
}
