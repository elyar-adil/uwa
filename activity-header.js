// Shared with the rendered activity-center layout fixture. This toolbar owns
// only presentation and explicit button callbacks, never workspace selection.
export function mountActivityHeader(dialog,{title,scope,icon,onSchedule,onClose}){
  const element=(parent,tag,cls,text)=>{
    const node=document.createElement(tag);
    if(cls)node.className=cls;
    if(text)node.textContent=text;
    parent.append(node);return node;
  };
  const head=element(dialog,"div","row execution-inbox-header");
  const identity=element(head,"div","activity-dialog-identity");
  element(identity,"h2","",title);
  if(scope)element(identity,"small","activity-dialog-scope",scope);
  const actions=element(head,"div","row activity-dialog-actions");
  if(onSchedule){
    const schedule=element(actions,"button","activity-dialog-schedule");
    schedule.type="button";
    schedule.append(icon("calendar-clock"));
    element(schedule,"u","","定时任务");
    schedule.onclick=onSchedule;
  }
  const close=element(actions,"button","activity-dialog-close");
  close.type="button";
  close.append(icon("x"));
  close.title="关闭活动中心";
  close.setAttribute("aria-label",close.title);
  close.onclick=onClose;
  return head;
}
