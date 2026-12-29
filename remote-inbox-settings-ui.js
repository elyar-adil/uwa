// Explicitly authorized current-server inbox workspace configuration.
// Pending local receipt intent never causes an automatic write or replay.
export function openRemoteInboxSettingsUI({name,binding,proof,key,valid,request,onClose,onChanged}){
  const d=document.createElement("dialog");d.className="inbox remote-inbox-settings";
  d.setAttribute("aria-label","远端 Bot 收件设置");
  const add=(parent,tag,text="",cls="")=>{const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;parent.append(e);return e;};
  const head=add(d,"div","","row remote-inbox-settings-head");add(head,"h2","Bot 收件设置");add(head,"b");
  const close=add(head,"button","关闭");close.setAttribute("aria-label","关闭收件设置");close.onclick=()=>d.close();
  add(d,"small",name+" · "+binding.nodeId.slice(0,8));add(d,"div",binding.root,"remote-inbox-settings-root");
  const summary=add(d,"p","正在核对原主会话…","remote-inbox-settings-summary");summary.setAttribute("role","status");
  const panel=add(d,"div","","remote-inbox-settings-panel"),actions=add(d,"div","","row remote-inbox-settings-actions");
  let pending=null,storageError=false,busy=false,snapshot=null;
  const fields=["nodeId","root","repoRoot","base","branch"],proofKeys=["nodeId","fingerprint","created","runtime"],count=x=>Number.isSafeInteger(x)&&x>=0;
  const same=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
  const visible=()=>d.open&&valid();
  const button=(label,fn)=>{const b=add(actions,"button",label);b.onclick=fn;return b;};
  try{
    const raw=localStorage.getItem(key);if(raw){
      pending=JSON.parse(raw);
      if(!pending||!same(pending.binding,binding,fields)||!same(pending.proof,proof,proofKeys)||
         !/^ssh-inbox:[a-zA-Z0-9_.-]{1,120}$/.test(pending.requestKey||"")||
         !["enable","pause"].includes(pending.action)||!count(pending.expectedRevision)||!count(pending.expectedPending)||pending.confirmed!==true)
        throw Error("Stored intent belongs to another workspace or Server proof");
    }
  }catch{storageError=true;}
  function save(intent){
    try{
      const current=localStorage.getItem(key);
      if(intent){
        // Another window or reopened dialog may already have a durable
        // request. Never replace it with this stale snapshot's new key.
        if(current)throw Error("An earlier setting is still pending");
        localStorage.setItem(key,JSON.stringify(intent));
      }else if(current){
        // A delayed response cannot remove a later request's recovery key.
        if(!pending||JSON.parse(current).requestKey!==pending.requestKey)throw Error("Different stored setting request");
        localStorage.removeItem(key);
      }
      pending=intent;return true;
    }catch{storageError=true;summary.textContent="无法持久保存或清理原设置请求；已禁用设置更改。";return false;}
  }
  function closed(){d.remove();onClose?.();}
  d.addEventListener("close",closed,{once:true});
  function draw(error=""){
    actions.replaceChildren();panel.replaceChildren();
    if(storageError){summary.textContent="无法核对已保存的设置请求及原 Server；不会更改收件设置。";return;}
    if(error)summary.textContent=error;
    if(pending){
      add(panel,"p","上次 "+(pending.action==="enable"?"启用":"暂停")+" 的设置回执待核对。不会自动重发或发起新设置。");
      add(panel,"small","请求 ID："+pending.requestKey);
      button("核对原操作",()=>void reconcile()).disabled=busy;return;
    }
    const s=snapshot;
    if(!s){button("重新读取",()=>void load()).disabled=busy;return;}
    const modes={manual:"尚未启用自动收件",active:"已启用自动收件",paused:"已暂停新来信执行",other:"Bot 已绑定到另一个工作区"};
    if(!error)summary.textContent=modes[s.mode];
    add(panel,"p","此主会话 "+s.pending+" 条未开始来信 · Bot "+s.active+" 个进行中 · "+s.unknown+" 个执行待核对");
    if(s.sealed){add(panel,"small","Server 已封锁新准入；只读，不可更改收件设置。");button("重新读取",()=>void load()).disabled=busy;return;}
    if(s.mode==="other"){add(panel,"small","不会迁移 Bot 或覆盖另一个工作区的授权。请先打开原绑定工作区。");button("重新读取",()=>void load()).disabled=busy;return;}
    const action=s.mode==="active"?"pause":"enable";
    if(action==="enable"&&s.unknown){add(panel,"small","先核对已有未知执行；不会自动重投或启动其他来信。");button("重新读取",()=>void load()).disabled=busy;return;}
    add(panel,"p",action==="enable"?
      "启用后，此目录现有及未来符合既有权限的 Bot 来信可以启动模型和执行工具。不会添加跨节点授权、重投未知执行或改变用户发送队列。":
      "暂停只阻止新来信的自动执行；正在运行的工作继续，原会话、未开始消息和现有跨节点路由都保留。");
    const label=add(panel,"label","","remote-inbox-settings-confirm");
    const checked=add(label,"input");checked.type="checkbox";
    add(label,"span",action==="enable"?"我确认授权此工作区的自动收件执行":"我确认暂停此工作区的新自动收件执行");
    const apply=button(action==="enable"?"确认启用":"确认暂停",()=>void change(action,s,checked));
    apply.disabled=true;checked.onchange=()=>{apply.disabled=busy||!checked.checked;};
    button("重新读取",()=>void load()).disabled=busy;
  }
  async function load(){
    if(!visible()||busy||storageError)return;
    busy=true;snapshot=null;panel.replaceChildren();actions.replaceChildren();summary.textContent="正在核对原主会话…";
    try{snapshot=await request("remotePrimaryInboxSettings");if(!visible())return;draw();}
    catch{if(visible())draw("读取暂不可用；未改变原会话或设置。");}
    finally{busy=false;if(visible())draw(snapshot?undefined:"读取暂不可用；未改变原会话或设置。");}
  }
  function operationFields(intent){const {requestKey,action,expectedRevision,expectedPending,confirmed}=intent;return {requestKey,action,expectedRevision,expectedPending,confirmed};}
  async function reconcile(){
    if(!visible()||busy||storageError||!pending)return;
    busy=true;draw("正在核对原设置请求…");
    let note="";
    try{
      const result=await request("remotePrimaryInboxReceipt",operationFields(pending));
      if(result){save(null);note="原设置已确认；不会再次执行同一请求。";onChanged?.();}
      else note="尚无原操作回执；保留请求，不自动重发或更改。";
    }catch{note="未确认原操作回执；保留请求。";}
    finally{busy=false;if(visible()){if(!pending&&!storageError){await load();if(visible()&&snapshot)summary.textContent=note+" · "+summary.textContent;}else draw(note);}}
  }
  async function change(action,s,check){
    if(!visible()||busy||storageError||pending||snapshot!==s||!check.checked)return;
    const intent={binding:{...binding},proof:{...proof},requestKey:"ssh-inbox:"+crypto.randomUUID(),action,expectedRevision:s.revision,expectedPending:s.pending,confirmed:true};
    if(!save(intent)){draw();return;}
    busy=true;draw("正在提交已确认的设置…");
    let note="";
    try{
      await request("remotePrimaryInboxChange",operationFields(intent));
      save(null);note=action==="enable"?"启用已确认；现有守护进程按原规则处理来信。":"暂停已确认；未取消进行中的任务。";onChanged?.();
    }catch(error){
      if(String(error.message||error).includes("REMOTE_REJECTED:")){save(null);note="设置未接受；请重新核对后选择。";}
      else note="设置回执未确认；已保留同一请求，不会自动重发。";
    }finally{
      busy=false;
      if(visible()){if(!pending&&!storageError){await load();if(visible()&&snapshot)summary.textContent=note+" · "+summary.textContent;}else draw(note);}
    }
  }
  document.body.append(d);d.showModal();
  if(storageError||pending)draw(pending?"上次设置待核对":"");else void load();
  return d;
}
