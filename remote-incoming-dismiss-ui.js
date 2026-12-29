// Exact current-server owner decision for one pending incoming message.
// Closing the dialog or losing a response never resends the mutation.
export function openRemoteIncomingDismissUI({name,binding,proof,key,messageId,valid,request,onClose,onChanged}){
 const d=document.createElement("dialog");d.className="inbox remote-incoming-dismiss-dialog";d.setAttribute("aria-label","审核并拒绝未开始来信");
 const add=(parent,tag,text="",cls="")=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;};
 const head=add(d,"div","","row remote-incoming-dismiss-head");add(head,"h2","审核 Bot 来信");add(head,"b");
 const close=add(head,"button","关闭");close.setAttribute("aria-label","关闭来信审核");close.onclick=()=>d.close();
 add(d,"small",name+" · "+binding.nodeId.slice(0,8));add(d,"div",binding.root,"remote-incoming-dismiss-root");
 const summary=add(d,"p","正在读取该来信…","remote-incoming-dismiss-summary");summary.setAttribute("role","status");
 const panel=add(d,"div","","remote-incoming-dismiss-panel"),actions=add(d,"div","","row remote-incoming-dismiss-actions");
 const visible=()=>d.open&&valid(),same=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]),count=n=>Number.isSafeInteger(n)&&n>=0;
 const fields=["nodeId","root","repoRoot","base","branch"],proofKeys=["nodeId","fingerprint","created","runtime"],id=x=>typeof x==="string"&&x.length>0&&x.length<=160;
 let pending=null,storageError=false,busy=false,review=null,finished=false;
 const btn=(label,fn)=>{const b=add(actions,"button",label);b.onclick=fn;return b;};
 try{
  const raw=localStorage.getItem(key);if(raw){
    pending=JSON.parse(raw);
    if(!pending||!same(pending.binding,binding,fields)||!same(pending.proof,proof,proofKeys)||
       !id(pending.messageId)||!/^ssh-incoming-dismiss:[a-zA-Z0-9_.-]{1,120}$/.test(pending.requestKey||"")||
       !count(pending.expectedUpdated)||pending.confirmed!==true)throw Error("Stored incoming decision identity changed");
  }
 }catch{storageError=true;}
 function save(intent){
  try{
    const raw=localStorage.getItem(key);
    if(intent){if(raw)throw Error("Earlier decision pending");localStorage.setItem(key,JSON.stringify(intent));}
    else if(raw){if(!pending||JSON.parse(raw).requestKey!==pending.requestKey)throw Error("Different decision pending");localStorage.removeItem(key);}
    pending=intent;return true;
  }catch{storageError=true;return false;}
 }
 d.addEventListener("close",()=>{d.remove();onClose?.();},{once:true});
 function draw(note=""){
  panel.replaceChildren();actions.replaceChildren();
  if(storageError){summary.textContent="原操作记录或 Server 身份无法核对；不发起新拒绝。";return;}
  if(note)summary.textContent=note;
  if(pending){add(panel,"p","该来信上次拒绝回执待核对；不会自动重发或拒绝其他消息。");add(panel,"small","来信 ID："+pending.messageId);
    btn("核对原操作",()=>void reconcile()).disabled=busy;return;}
  if(finished){add(panel,"p","来信正文和历史保留；未创建执行任务。原消息已有未执行的终态回执，源 Bot 可按原 ID 核对。");return;}
  if(!review){if(id(messageId))btn("重新读取",()=>void load()).disabled=busy;return;}
  if(!note)summary.textContent="未开始的来信 · "+(review.sourceKind==="peer"?"跨节点":"同节点")+" · "+review.sourceName;
  add(panel,"small",new Date(review.created).toLocaleString()+" · 来信 ID："+review.messageId);
  add(panel,"div",review.body,"remote-incoming-dismiss-body");
  if(review.clipped)add(panel,"small","文字仅展示开头；原记录保留在远端。");
  add(panel,"p","拒绝仅终止这一条未开始的来信，原消息形成未执行的终态回执，源 Bot 可核对。不会取消运行中的任务、删除历史、影响其他消息或撤销原路由。");
  if(review.sealed){add(panel,"small","Server 已封锁新准入；只能审阅。");btn("重新读取",()=>void load()).disabled=busy;return;}
  const label=add(panel,"label","","remote-incoming-dismiss-confirm"),check=add(label,"input");check.type="checkbox";
  add(label,"span","我确认拒绝这条尚未开始的来信");
  const apply=btn("确认拒绝",()=>void dismiss(review,check));apply.disabled=true;check.onchange=()=>{apply.disabled=busy||!check.checked;};
 }
 async function load(){
  if(!visible()||busy||storageError||pending||!id(messageId))return;
  busy=true;review=null;panel.replaceChildren();actions.replaceChildren();summary.textContent="正在核对原来信…";
  try{review=await request("remotePrimaryIncomingReview",{messageId});}
  catch{}
  finally{busy=false;if(visible())draw(review?"":"来信暂不可审核，可能已开始或发生变化；未拒绝。");}
 }
 function fieldsOf(intent){return {messageId:intent.messageId,requestKey:intent.requestKey,expectedUpdated:intent.expectedUpdated,confirmed:true};}
 async function reconcile(){
  if(!visible()||busy||storageError||!pending)return;
  busy=true;draw("正在核对原拒绝操作…");let note="";
  try{const result=await request("remotePrimaryIncomingDismissReceipt",fieldsOf(pending));
    if(result){save(null);finished=true;review=null;note="原拒绝已确认 · 未执行";onChanged?.();}
    else note="尚无原拒绝回执；保留请求，不重发。";
  }catch{note="原拒绝回执未确认；保留请求。";}
  finally{busy=false;if(visible())draw(note);}
 }
 async function dismiss(snapshot,check){
  if(!visible()||busy||storageError||pending||review!==snapshot||!check.checked||snapshot.sealed)return;
  const intent={binding:{...binding},proof:{...proof},messageId:snapshot.messageId,
    requestKey:"ssh-incoming-dismiss:"+crypto.randomUUID(),expectedUpdated:snapshot.updated,confirmed:true};
  if(!save(intent)){draw();return;}
  busy=true;draw("正在提交明确拒绝…");let note="";
  try{await request("remotePrimaryIncomingDismiss",fieldsOf(intent));save(null);finished=true;review=null;note="已拒绝 · 未执行";onChanged?.();}
  catch(e){
    if(String(e.message||e).includes("REMOTE_REJECTED:")){save(null);review=null;note="拒绝未接受；来信可能已开始或变化，重新审核。";onChanged?.();}
    else note="拒绝回执未确认；已保留同一请求，不会自动重发。";
  }finally{busy=false;if(visible())draw(note);}
 }
 document.body.append(d);d.showModal();
 if(storageError||pending)draw(pending?"上次来信拒绝待核对":"");else void load();
 return d;
}
