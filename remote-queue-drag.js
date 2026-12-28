// Only a verified snapshot of a Bot's authoritative primary queue may be
// ordered. The Server independently enforces the same CAS and contiguous
// pending range; this helper never edits or computes a replacement queue.
const bindingFields=["nodeId","root","repoRoot","base","branch"];
function bindingMatches(a,b){
  return !!a&&!!b&&bindingFields.every(k=>Object.hasOwn(a,k)&&Object.hasOwn(b,k)&&typeof b[k]==="string"&&a[k]===b[k])&&
    !!b.nodeId&&!!b.root&&!!b.repoRoot&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base);
}
export function remotePending(entry,binding){
  return entry?.state==="pending"&&entry.taskId===null&&bindingMatches(entry.binding,binding);
}
function orderable(view){
  return !!view&&view.kind!=="task"&&Number.isSafeInteger(view.queueRevision)&&view.queueRevision>=0&&Array.isArray(view.queue)&&!view.admissionSealed;
}
export function remoteQueueMovable(view,id){
  if(!orderable(view))return false;
  const i=view.queue.findIndex(q=>q.id===id);
  return remotePending(view.queue[i],view.binding)&&
    (remotePending(view.queue[i-1],view.binding)||remotePending(view.queue[i+1],view.binding));
}
export function remoteQueueDrop(view,sourceId,anchorId,position){
  if(!orderable(view)||sourceId===anchorId||!["before","after"].includes(position))return null;
  const rows=view.queue,i=rows.findIndex(q=>q.id===sourceId),j=rows.findIndex(q=>q.id===anchorId);
  // The renderer must not cross a running, blocked, unknown or old-binding
  // queue barrier; the actual owner mutation rechecks this transactionally.
  if(i<0||j<0||!rows.slice(Math.min(i,j),Math.max(i,j)+1).every(q=>remotePending(q,view.binding)))return null;
  if(position==="before"&&i===j-1||position==="after"&&i===j+1)return null;
  return {entry:rows[i],anchor:rows[j],position,revision:view.queueRevision};
}
