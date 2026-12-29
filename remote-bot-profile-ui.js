// Verified current owner profile metadata; never switch engine/session or
// resubmit after an uncertain acknowledgement. Durable scope survives reload.
export function openRemoteBotProfileUI({binding,proof,bot,key,valid,request,onChanged,onConfirmed}){
 const d=document.createElement("dialog");d.className="inbox remote-bot-create-dialog remote-bot-profile-dialog";d.setAttribute("aria-label","远端 Bot 设置");
 const add=(p,tag,view="",cls="")=>{const e=document.createElement(tag);e.textContent=view;if(cls)e.className=cls;p.append(e);return e;};
 const head=add(d,"div","","row remote-bot-create-head");add(head,"h2","远端 Bot 设置");add(head,"b");
 const close=add(head,"button","关闭");close.onclick=()=>d.close();
 add(d,"small","此 SSH 节点："+binding.nodeId.slice(0,8));add(d,"div",binding.root,"remote-bot-create-root");
 add(d,"small","Bot ID："+bot.id+" · 主会话："+bot.primaryId);
 add(d,"p","名称和职责适用于该节点此 Bot 的所有工作区；引擎、原会话、历史、收件和权限不变。");
 const status=add(d,"p","正在核对远端资料…","remote-bot-create-summary");status.setAttribute("role","status");
 const panel=add(d,"div"),actions=add(d,"div","","row remote-bot-create-actions");
 const same=(a,b,fields)=>!!a&&!!b&&fields.every(k=>a[k]===b[k]),scope=["nodeId","root","repoRoot","base","branch"],pin=["nodeId","fingerprint","created","runtime"];
 const visible=()=>d.open&&valid();
 const field=(title,value,max)=>{const l=add(panel,"label","","remote-bot-create-field");add(l,"span",title);const i=add(l,"input");i.value=value;i.maxLength=max;return i;};
 const button=(label,fn)=>{const b=add(actions,"button",label);b.type="button";b.onclick=fn;return b;};
 const allowed=x=>typeof x.name==="string"&&x.name===x.name.trim()&&x.name.length>0&&x.name.length<=80&&!/[@\u0000-\u001f\u007f]/.test(x.name)&&typeof x.role==="string"&&x.role===x.role.trim()&&x.role.length<=120&&!/[\u0000-\u001f\u007f]/.test(x.role);
 let pending=null,storageError=false,busy=false,view=null;
 try{const raw=localStorage.getItem(key);if(raw){
   pending=JSON.parse(raw);
   if(!same(pending.binding,binding,["nodeId","root","repoRoot"])||!same(pending.proof,proof,pin)||pending.botId!==bot.id||pending.primaryId!==bot.primaryId||
     !/^ssh-bot-profile:[a-zA-Z0-9_.-]{1,120}$/.test(pending.requestKey||"")||!Number.isSafeInteger(pending.revision)||pending.revision<0||!allowed(pending)||pending.confirmed!==true)
    throw Error("Stored profile intent changed");
 }}catch{storageError=true;}
 function save(v){
  try{const raw=localStorage.getItem(key);
   if(v){if(raw)throw Error("Existing update pending");localStorage.setItem(key,JSON.stringify(v));}
   else if(raw){if(!pending||JSON.parse(raw).requestKey!==pending.requestKey)throw Error("Different request pending");localStorage.removeItem(key);}
   pending=v;onChanged?.();return true;
  }catch{storageError=true;return false;}
 }
 function draw(note){
  panel.replaceChildren();actions.replaceChildren();if(note)status.textContent=note;
  if(storageError){status.textContent="本地原请求身份无法核对，不会提交新修改。";return;}
  if(pending){if(!note)status.textContent="上次修改待核对，不会重新提交。";
   add(panel,"p",pending.name+" · "+pending.role);add(panel,"small","原请求："+pending.requestKey);
   button("核对原修改回执",()=>void reconcile()).disabled=busy;return;}
  if(!view||view.sealed||view.busy){
   if(view)status.textContent=view.sealed?"Server 已封锁新修改。":"此 Bot 有未完成、排队或未知工作；请处理原工作后刷新。";
   button("重新读取",()=>void load()).disabled=busy;return;
  }
  const name=field("名称",view.name,80),role=field("职责",view.role,120);
  const l=add(panel,"label","","remote-bot-create-check"),check=add(l,"input");check.type="checkbox";
  add(l,"span","确认修改此节点 Bot 的名称和职责");
  const submit=button("保存远端 Bot",()=>{
   const value={name:name.value.trim(),role:role.value.trim()};
   if(!visible()||busy||!check.checked||!allowed(value)||value.name===view.name&&value.role===view.role)return;
   const intent={...value,primaryId:bot.primaryId,botId:bot.id,revision:view.revision,binding:{...binding},proof:{...proof},requestKey:"ssh-bot-profile:"+crypto.randomUUID(),confirmed:true};
   if(save(intent))void perform(intent);else draw();
  });
  const sync=()=>{const value={name:name.value.trim(),role:role.value.trim()};submit.disabled=busy||!check.checked||!allowed(value)||value.name===view.name&&value.role===view.role;};
  name.oninput=role.oninput=check.onchange=sync;sync();
 }
 const wire=i=>({primaryId:i.primaryId,botId:i.botId,requestKey:i.requestKey,revision:i.revision,name:i.name,role:i.role,confirmed:true});
 async function load(){
  if(!visible()||busy||pending)return;busy=true;view=null;draw("核对当前远端资料…");
  try{view=await request("remoteBotProfile",binding,{primaryId:bot.primaryId,botId:bot.id});}
  catch{if(visible())status.textContent="无法核对远端资料；没有修改。";}
  finally{busy=false;if(visible())draw(view?"资料已核对。":null);}
 }
 async function accept(r){
  if(!r){if(visible())draw("尚无原修改回执；不会重发。");return;}
  if(!save(null)){if(visible())draw();return;}
  view=null;
  if(r.state==="rejected"){if(visible())draw(({busy:"Bot 正忙，未修改。","profile-changed":"资料已被其他客户端修改，未覆盖。","name-conflict":"同节点已有该名称，未修改。","workspace-changed":"Git 基线已变化，未修改。"})[r.reason]);return;}
  if(visible()){draw("原修改已确认，正在核对目录…");await onConfirmed(r,visible);if(visible())d.close();}
 }
 async function perform(i){
  if(!visible()||busy)return;busy=true;draw("正在提交一次修改…");
  try{const r=await request("remoteBotProfileChange",i.binding,wire(i));busy=false;await accept(r);}
  catch{busy=false;if(visible())draw("修改回执未确认；只可核对原请求。");}
 }
 async function reconcile(){
  if(!visible()||busy||!pending)return;const i=pending;busy=true;draw("核对原修改回执…");
  try{const r=await request("remoteBotProfileReceipt",i.binding,wire(i));busy=false;await accept(r);}
  catch{busy=false;if(visible())draw("原修改回执仍未确认；没有重发。");}
 }
 d.addEventListener("close",()=>{d.remove();onChanged?.();});document.body.append(d);d.showModal();
 if(pending||storageError)draw();else void load();return d;
}
