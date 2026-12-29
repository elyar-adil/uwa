// Explicitly create a real remote profile + primary on a current signed
// Server. A lost response retains the same intent; no automatic submission.
export function openRemoteBotCreateUI({binding,proof,key,valid,sealed,request,onChanged,onConfirmed}){
 const d=document.createElement("dialog");d.className="inbox remote-bot-create-dialog";d.setAttribute("aria-label","新建远端 Bot");
 const add=(parent,tag,text="",cls="")=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;};
 const head=add(d,"div","","row remote-bot-create-head");add(head,"h2","新建远端 Bot");add(head,"b");
 const close=add(head,"button","关闭");close.onclick=()=>d.close();close.setAttribute("aria-label","关闭远端 Bot 创建");
 add(d,"small","SSH 节点："+binding.nodeId.slice(0,8));add(d,"div",binding.root,"remote-bot-create-root");
 add(d,"small","Git 基线："+binding.base+" · "+(binding.branch||"分离 HEAD"));
 const summary=add(d,"p","只在此节点创建真实 Bot 和一个主会话；不会启动模型、自动收件或授权跨节点。","remote-bot-create-summary");summary.setAttribute("role","status");
 const panel=add(d,"div","","remote-bot-create-panel"),actions=add(d,"div","","row remote-bot-create-actions");
 const visible=()=>d.open&&valid(),same=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
 const fields=["nodeId","root","repoRoot","base","branch"],proofKeys=["nodeId","fingerprint","created","runtime"];
 const validFields=x=>x&&typeof x.name==="string"&&x.name===x.name.trim()&&x.name.length>0&&x.name.length<=80&&!/[@\u0000-\u001f\u007f]/.test(x.name)&&
   ["codex","claude","gemini","opencode"].includes(x.agent)&&typeof x.role==="string"&&x.role===x.role.trim()&&x.role.length<=120&&!/[\u0000-\u001f\u007f]/.test(x.role);
 let pending=null,storageError=false,busy=false,created=null,form={name:"",agent:"opencode",role:""};
 const button=(label,fn)=>{const b=add(actions,"button",label);b.type="button";b.onclick=fn;return b;};
 try{
  const raw=localStorage.getItem(key);if(raw){
   pending=JSON.parse(raw);
   if(!pending||!same(pending.binding,binding,["nodeId","root","repoRoot"])||!same(pending.proof,proof,proofKeys)||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(pending.binding.base||"")||typeof pending.binding.branch!=="string"||
      !/^ssh-bot-create:[a-zA-Z0-9_.-]{1,120}$/.test(pending.requestKey||"")||!validFields(pending)||pending.confirmed!==true)
     throw Error("Stored creation identity changed");
   form={name:pending.name,agent:pending.agent,role:pending.role};
  }
 }catch{storageError=true;}
 function save(intent){
  try{
   const raw=localStorage.getItem(key);
   if(intent){if(raw)throw Error("Previous creation pending");localStorage.setItem(key,JSON.stringify(intent));}
   else if(raw){if(!pending||JSON.parse(raw).requestKey!==pending.requestKey)throw Error("Different creation pending");localStorage.removeItem(key);}
   pending=intent;onChanged?.();return true;
  }catch{storageError=true;return false;}
 }
 function field(label,value,max){
  const box=add(panel,"label","","remote-bot-create-field");add(box,"span",label);const input=add(box,"input");input.maxLength=max;input.value=value;return input;
 }
 function checkbox(label){const l=add(panel,"label","","remote-bot-create-check");const check=add(l,"input");check.type="checkbox";add(l,"span",label);return check;}
 function draw(note=""){
  panel.replaceChildren();actions.replaceChildren();
  if(storageError){summary.textContent="无法核对原创建请求或本地保存；不会新建或重发。";return;}
  if(note)summary.textContent=note;
  if(created){
   add(panel,"p","远端 Bot："+created.name+" · "+created.agent);
   add(panel,"small","Bot ID："+created.botId+"；主会话："+created.primaryId);
   if(!same(created.binding,binding,fields))add(panel,"small","原创建基线已变化。请通过当前工作区目录明确打开原 Bot。");
   else button("核对并打开主会话",()=>void openCreated()).disabled=busy;
   return;
  }
  if(pending){
   if(!note)summary.textContent="上次创建待核对。不会自动提交新请求。";
   add(panel,"p",pending.name+" · "+pending.agent+(pending.role?" · "+pending.role:""));
   add(panel,"small","原请求："+pending.requestKey);
   add(panel,"small","原 Git 基线："+pending.binding.base);
   button("核对原创建请求",()=>void reconcile()).disabled=busy;
   if(!same(pending.binding,binding,fields)){add(panel,"p","原 Git 基线已变化；只能查询原回执，不允许重新提交。");return;}
   if(!sealed()&&!busy){
    const check=checkbox("我确认以原请求 ID、原名称和原工作区再次提交");
    const retry=button("确认重新提交同一请求",()=>void perform(pending));retry.disabled=true;
    check.onchange=()=>{retry.disabled=busy||!check.checked;};
   }
   return;
  }
  if(sealed()){summary.textContent="Server 已封锁新准入；此时不能创建远端 Bot。";return;}
  const name=field("Bot 名称",form.name,80),role=field("角色（可选）",form.role,120);
  const agentLabel=add(panel,"label","","remote-bot-create-field");add(agentLabel,"span","执行引擎");
  const agent=add(agentLabel,"select");
  for(const [value,label] of [["opencode","OpenCode"],["codex","Codex"],["claude","Claude Code"],["gemini","Gemini CLI"]]){
   const option=add(agent,"option",label);option.value=value;
  }
  agent.value=form.agent;
  add(panel,"small","创建不检查登录状态或安装引擎；实际执行时按该远端环境的权限和配置。");
  const check=checkbox("我确认在此 SSH 节点和工作区创建真实 Bot");
  const submit=button("创建远端 Bot",()=>{
   const value={name:name.value.trim(),agent:agent.value,role:role.value.trim()};if(!visible()||busy||!check.checked||!validFields(value)||sealed())return;
   form=value;
   const intent={...value,requestKey:"ssh-bot-create:"+crypto.randomUUID(),binding:{...binding},proof:{...proof},confirmed:true};
   if(save(intent))void perform(intent);else draw();
  });
  const sync=()=>{form={name:name.value,agent:agent.value,role:role.value};submit.disabled=busy||!check.checked||!validFields({name:name.value.trim(),role:role.value.trim(),agent:agent.value});};
  name.oninput=role.oninput=agent.onchange=check.onchange=sync;sync();
 }
 const wire=intent=>({requestKey:intent.requestKey,name:intent.name,agent:intent.agent,role:intent.role,confirmed:true});
 async function openCreated(){
  if(!visible()||busy||!created||!same(created.binding,binding,fields))return;
  busy=true;draw("Bot 已创建；正在核对此节点实际目录…");
  try{if(await onConfirmed(created,visible)){if(visible())d.close();return;}}
  catch{}
  finally{busy=false;if(visible())draw("原创建已确认，主会话目录暂未核对；不会另建。");}
 }
 async function accept(result){
  if(!result){if(visible())draw("尚无原创建回执；不会自动提交或创建第二个 Bot。");return;}
  if(!save(null)){if(visible())draw();return;}
  if(result.state==="rejected"){if(visible())draw(result.reason==="name-conflict"?"此节点已存在同名 Bot；没有创建新 Bot。":"原 Git 基线变化；没有创建 Bot。");return;}
  created=result;if(visible()){draw("远端 Bot 已确认创建。");if(same(created.binding,binding,fields))await openCreated();}
 }
 async function reconcile(){
  if(!visible()||busy||!pending||storageError)return;
  const intent=pending;busy=true;draw("正在核对原请求回执…");
  try{const result=await request("remoteBotCreateReceipt",intent.binding,wire(intent));busy=false;await accept(result);}
  catch{busy=false;if(visible())draw("原请求回执未确认；保留原请求，不自动重发。");}
 }
 async function perform(intent){
  if(!visible()||busy||storageError||pending!==intent||sealed()||!same(intent.binding,binding,fields))return;
  busy=true;draw("正在提交明确创建请求…");
  try{const result=await request("remoteBotCreate",intent.binding,wire(intent));busy=false;await accept(result);}
  catch{busy=false;if(visible())draw("创建回执未确认；保留同一请求，请核对，不自动创建第二个 Bot。");}
 }
 d.addEventListener("close",()=>{d.remove();onChanged?.();},{once:true});
 document.body.append(d);d.showModal();draw();return d;
}
