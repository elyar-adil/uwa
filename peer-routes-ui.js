import { confirmOwner } from "./confirm-owner.js";
import "./peer-routes-ui.css";
// Owner-only GUI. Local operations use the local service; remote ownership
// uses only the exact verified typed Server channel. Never sends a peer
// message or transfers SSH keys/credentials on behalf of a task.
const make=(tag,parent,text="",cls="")=>{
  const e=document.createElement(tag);e.textContent=text;if(cls)e.className=cls;
  if(parent)parent.append(e);return e;
};
const button=(parent,label,fn,primary=false)=>{
  const b=make("button",parent,label,primary?"primary":"");b.type="button";b.onclick=fn;return b;
};
const field=(parent,label,tag="input")=>{
  const l=make("label",parent);make("span",l,label);const input=make(tag,l);return input;
};
const short=s=>String(s||"").slice(0,8);
const endpoint=(b,bot)=>({nodeId:b.nodeId,root:b.root,repoRoot:b.repoRoot,base:b.base,branch:b.branch,botId:bot.id,primaryId:bot.primaryId});
const scope=e=>`节点 ${e.nodeId} · Bot ${e.botId}\n${e.root}\n${e.branch||"(detached)"} · ${e.base}\n主会话 ${e.primaryId}`;
const ownEndpoint=r=>r.direction==="out"?r.source:r.destination;
const publicDescriptor=r=>({version:r.version,id:r.id,source:r.source,destination:r.destination,publicKey:r.publicKey});
const publicApproval=r=>({...publicDescriptor(r),enabled:r.enabled,activated:r.activated,recipientPublicKey:r.recipientPublicKey,recipientKeyFingerprint:r.recipientKeyFingerprint});
const isObject=x=>x&&typeof x==="object"&&!Array.isArray(x);
const validEndpoint=e=>isObject(e)&&["nodeId","root","repoRoot","base","branch","botId","primaryId"].every(k=>typeof e[k]==="string")&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(e.base);
function parseObject(text){
  if(typeof text!=="string"||text.length>32768)throw Error("公开描述大小不合法");
  let x;try{x=JSON.parse(text);}catch{throw Error("请粘贴完整 JSON 公开描述");}
  if(!isObject(x))throw Error("JSON 公开描述必须是对象");
  return x;
}
function descriptor(value){
  const r=value?.result||value;
  if(!isObject(r)||r.version!==1||typeof r.id!=="string"||typeof r.publicKey!=="string"||
      !validEndpoint(r.source)||!validEndpoint(r.destination)||r.source.nodeId===r.destination.nodeId)
    throw Error("无法核对路由身份和公开描述");
  return r;
}
const receiptLabels={pending:"等待投递",accepted:"已接收（尚未完成）",running:"执行中",reconcile:"待核对同一消息",unknown:"状态未知（不会重复执行）",completed:"已完成",received:"已接收回执",failed:"执行失败",rejected:"已拒绝",cancelled:"已取消"};
function statusText(r,binding){
  if(!r.enabled)return "已撤销";
  const local=ownEndpoint(r);
  if(binding&&(local.base!==binding.base||local.branch!==binding.branch))return "旧基线 · 不自动重绑";
  return r.activated?"已配对 · 非在线保证":"待对方批准与激活";
}
function addReadOnly(container, label, value){
  const t=field(container,label,"textarea");t.readOnly=true;t.value=JSON.stringify(value,null,2);t.rows=8;
  button(container,"复制公开 JSON",async()=>{
    try{await navigator.clipboard.writeText(t.value);}
    catch{t.focus();t.select();}
  });
}

export async function openPeerRoutesUI({project,projects,service,api,remoteReady,remoteSnapshot,isCurrent}){
  const old=document.querySelector(".peer-routes-dialog");if(old){old.focus();return;}
  const d=make("dialog",document.body,"","peer-routes-dialog");
  d.setAttribute("aria-label","跨节点 Bot 路由");
  const head=make("header",d,"","peer-route-head");
  make("h3",head,"跨节点 Bot 路由");button(head,"关闭",()=>d.close());
  const hint=make("div",d,"","peer-route-hint");
  const status=make("div",d,"","peer-route-status");status.setAttribute("role","status");
  const body=make("div",d,"","peer-route-body");
  const isRemote=!!project.target;
  const snapshot=isRemote?{...remoteSnapshot(project),serverRequired:true}:null;
  const fields=["nodeId","root","repoRoot","base","branch"];
  const matching=(a,b,keys)=>!!a&&!!b&&keys.every(k=>a[k]===b[k]);
  const ownerOps={routes:"remotePeerRoutes",outbox:"remotePeerOutbox",offer:"remotePeerOffer",authorize:"remotePeerAuthorize",activate:"remotePeerActivate",revoke:"remotePeerRevoke",get:"remotePeerGet"};
  let active=true,busy=false,local=null,routeRows=[],generation=0,verifiedPeerProof=null;
  d.addEventListener("close",()=>{active=false;d.remove();});
  const live=()=>active&&isCurrent(project);
  const guard=()=>{
    if(!live()||(isRemote&&(!remoteReady(project)||
       !matching(project,snapshot,["target","port","root"])||!matching(project.binding,snapshot.binding,fields))))
      throw Error("工作区已变化，请重新打开路由管理");
  };
  const ownerRequest=async(op,data={})=>{
    guard();
    const receiptRead=op==="outbox"||op==="get";
    if(receiptRead&&isRemote&&!verifiedPeerProof)throw Error("尚未核对原 Server 身份");
    const result=isRemote?await api(snapshot,ownerOps[op],receiptRead?{...data,expectedServer:verifiedPeerProof}:data):
      receiptRead?await service("peer.desktop"+(op==="outbox"?"Outbox":"Get"),{binding:Object.fromEntries(fields.map(k=>[k,local[k]])),...data}):
        await service("peer."+op,data);
    guard();return result;
  };
  async function verifyRemoteOwner(){
    guard();
    const health=await api(snapshot,"remoteServerStatus");guard();
    const required=["peer.desktopRoutes","peer.desktopOffer","peer.desktopAuthorize","peer.desktopActivate","peer.desktopRevoke","peer.desktopGet","peer.desktopOutbox"];
    if(health.state!=="ready"||health.pin?.nodeId!==snapshot.binding.nodeId||
       !Array.isArray(health.capabilities)||!required.every(k=>health.capabilities.includes(k)))
      throw Error("此 SSH 工作区需要匹配版本、已独立验证身份的 Uwa Server 才能管理路由；不会降级或自动升级。");
    const proof={...health.pin,runtime:health.status?.runtime};
    if(verifiedPeerProof&&!matching(proof,verifiedPeerProof,["nodeId","fingerprint","created","runtime"]))
      throw Error("原 Server 身份或版本已变化，请关闭并重新打开路由管理");
    verifiedPeerProof=proof;
  }
  // Record the exact offer intent in the desktop's private browser store
  // before IPC. If a mutation is unconfirmed, closing/reopening/reloading
  // will retain the same durable key rather than silently minting a route.
  // Store only a hash of the public intent and a random operation key.
  async function offerRoute(route){
    if(!isRemote)return ownerRequest("offer",{route});
    const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),v=>v.toString(16).padStart(2,"0")).join("");
    const storageKey="uwa:peer-offer:"+await hash([snapshot.binding.nodeId,snapshot.binding.root,snapshot.binding.repoRoot]);
    const fingerprint=await hash(route);
    guard();
    let intent;
    try{
      const existing=localStorage.getItem(storageKey);
      intent=existing?JSON.parse(existing):null;
    }catch{throw Error("无法读取待核对的路由创建请求，未发送新的请求");}
    if(intent&&(!/^[a-f0-9]{64}$/.test(intent.fingerprint||"")||!/^peer-offer\.[a-f0-9-]{36}$/.test(intent.key||"")))
      throw Error("待核对的路由创建记录无效，未发送新的请求");
    if(intent&&intent.fingerprint!==fingerprint)
      throw Error("上一条路由创建请求未确认。请恢复原来的发件、收件与源 SSH 目标后重试同一请求。");
    const hadIntent=!!intent;
    if(!intent){
      intent={fingerprint,key:"peer-offer."+crypto.randomUUID()};
      try{localStorage.setItem(storageKey,JSON.stringify(intent));}
      catch{throw Error("无法保存持久请求 ID，未发送路由创建请求");}
    }
    let result;
    try{result=await ownerRequest("offer",{route,key:intent.key});}
    catch(error){
      // Electron IPC may prefix the error. Only clear a newly issued request
      // on a definite rejection; a previously uncertain request may already exist.
      if(!hadIntent&&/^(?:Error invoking remote method 'request': Error: )?REMOTE_REJECTED:/.test(String(error.message||error)))localStorage.removeItem(storageKey);
      throw error;
    }
    localStorage.removeItem(storageKey);
    return result;
  }
  const run=async(fn)=>{
    if(busy||!active)return;
    busy=true;status.textContent="";
    const token=++generation;
    d.querySelectorAll("button,input,select,textarea").forEach(b=>{if(b.textContent!=="关闭")b.disabled=true;});
    try{guard();await fn();guard();}
    catch(e){if(active&&token===generation)status.textContent=String(e.message||e);}
    finally{busy=false;if(active&&token===generation)d.querySelectorAll("button,input,select,textarea").forEach(b=>{if(b.dataset.locked!=="true")b.disabled=false;});}
  };
  const action=(parent,label,fn,primary=false)=>button(parent,label,()=>void run(fn),primary);
  const section=(title)=>{body.replaceChildren();status.textContent="";make("h4",body,title);};
  const back=()=>action(body,"返回路由列表",renderRoutes);
  const info=async()=>{
    if(isRemote){await verifyRemoteOwner();return {...snapshot.binding,repository:true};}
    const [workspace,who]=await Promise.all([api(project,"info"),service("bot.whoami")]);guard();
    return {nodeId:who.nodeId,root:workspace.root,repoRoot:workspace.root,base:workspace.head,branch:workspace.branch,repository:workspace.repository};
  };
  const catalog=async binding=>{
    if(!binding.repository||!validEndpoint({...binding,botId:"x",primaryId:"x"}))throw Error("请使用已提交的本地 Git 工作树根目录");
    const {repository,...b}=binding;
    const r=isRemote?await api(snapshot,"remotePrimaryCatalog"):await service("primary.desktopCatalog",{binding:b});
    guard();if(!matching(r?.binding,b,fields))throw Error("发件工作区已变化");return r;
  };
  const currentRoute=r=>{const e=ownEndpoint(r);return e?.nodeId===local.nodeId&&e?.root===local.root&&e?.repoRoot===local.repoRoot;};
  async function refresh(){
    local=await info();routeRows=(await ownerRequest("routes")).filter(currentRoute);guard();
  }
  function renderPublic(r,approval=false){
    section(approval?"收件所有者公开批准":"发件所有者公开描述");
    make("div",body,approval?"交给源节点所有者。目标加密指纹必须由源所有者通过独立可信渠道核验，不能自动从不可信回复复制。":"通过可信渠道交给目标节点所有者。目标所有者必须独立批准此 Bot 与工作区；未激活前不会发送任何消息。","peer-route-hint");
    make("pre",body,scope(r.source)+"\n  ↓\n"+scope(r.destination),"peer-route-scope");
    if(approval)make("div",body,"目标公钥 SHA-256： "+r.recipientKeyFingerprint,"peer-route-fingerprint");
    addReadOnly(body,approval?"公开批准 JSON（无私钥）":"公开路由 JSON（无私钥）",approval?publicApproval(r):publicDescriptor(r));
    if(!approval)make("div",body,"目标所有者可在可信远端终端运行 uwa peer authorize --route-json（也可在目标本机 Uwa 的路由管理批准来信）。不要把描述交给未知节点。","peer-route-hint");
    back();
  }
  async function renderRoutes(){
    await refresh();section(isRemote?"此远端工作区的路由":"此本地工作区的路由");
    const options=make("div",body,"","peer-route-actions");
    action(options,"新建发信路由",renderOffer,true);
    action(options,"批准来信路由",renderInbound);
    action(options,"按消息 ID 核对回执",renderReceipt);
    if(!routeRows.length)make("div",body,"尚未配对。每条路由仅单向授权，独立任务不会成为收件端。","peer-route-hint");
    for(const r of routeRows){
      const card=make("article",body,"","peer-route-card");card.dataset.routeId=r.id;
      const outbound=r.direction==="out";
      make("strong",card,`${outbound?"发信":"收件"} · ${r.source.name||short(r.source.botId)} → ${short(r.destination.botId)}`);
      const label=make("div",card,statusText(r,local),"peer-route-state");label.dataset.state=r.enabled?(r.activated?"paired":"pending"):"revoked";
      make("div",card,`节点 ${short(r.source.nodeId)} → ${short(r.destination.nodeId)} · 主会话 ${short(r.destination.primaryId)}`,"peer-route-hint");
      make("div",card,`${r.source.root} → ${r.destination.root}`,"peer-route-path");
      const bar=make("div",card,"","peer-route-actions");
      if(outbound)action(bar,"发件记录",()=>renderOutbox(r));
      action(bar,outbound?"公开描述":"公开批准",()=>renderPublic(r,!outbound));
      if(outbound&&r.enabled&&!r.activated)action(bar,"激活单向路由",()=>renderActivate(r),true);
      if(r.enabled)action(bar,"撤销",async()=>{
        if(!await confirmOwner("撤销此单向授权？这不会取消已开始的远端执行；历史回执仍保留。需由另一端所有者另外撤销其授权。"))return;
        guard();await ownerRequest("revoke",{id:r.id});await renderRoutes();
      });
    }
  }
  async function renderOffer(){
    const observed=await catalog(local);
    section("新建单向发信路由");
    make("div",body,"从当前节点真实 Bot 的任务发信至 SSH 节点唯一主会话。此向导只生成公开描述；收件所有者仍须批准且独立验证目标加密指纹后才能激活。","peer-route-hint");
    const from=field(body,isRemote?"远端发件 Bot":"本地发件 Bot","select");
    for(const b of observed.bots){const o=make("option",from,b.name+" · "+short(b.id));o.value=b.id;}
    const entries=projects().filter(p=>remoteReady(p)&&p.binding.nodeId!==local.nodeId);
    const to=field(body,"已连接 SSH 工作区","select");
    make("option",to,"选择目标工作区").value="";
    entries.forEach((p,i)=>{make("option",to,`${p.target} · ${p.binding.root} · ${short(p.binding.nodeId)}`).value=String(i);});
    let sourceTarget,sourcePort;
    if(isRemote){
      make("div",body,"目标 SSH 地址必须使用源 Server 所在账户自己的 SSH 配置及独立 Server 指纹；不要填入桌面凭据或假定桌面别名可用。请先在源账户可信终端执行 uwa server trust。","peer-route-hint");
      sourceTarget=field(body,"源账户拥有的目标 SSH 主机或别名");sourceTarget.autocomplete="off";
      sourcePort=field(body,"源账户目标 SSH 端口（可选）");sourcePort.inputMode="numeric";
    }
    const targetArea=make("div",body);
    let selection=null;
    async function destination(p){
      // Require the actual independently pinned channel, not a legacy RPC.
      const snapshot={...remoteSnapshot(p),serverRequired:true};
      const health=await api(snapshot,"remoteServerStatus");guard();
      if(health.state!=="ready"||health.pin?.nodeId!==snapshot.binding.nodeId)
        throw Error("目标必须先在其 SSH 工作区完成 Uwa Server 独立指纹验证");
      const remote=await api(snapshot,"remotePrimaryCatalog");guard();
      if(JSON.stringify(remote.binding)!==JSON.stringify(snapshot.binding)){
        // Field order may differ. Exact identity fields must be equal.
        if(["nodeId","root","repoRoot","base","branch"].some(k=>remote.binding?.[k]!==snapshot.binding[k]))throw Error("目标工作区已变化");
      }
      return {snapshot,remote};
    }
    to.onchange=()=>{selection=null;targetArea.replaceChildren();};
    action(body,"读取固定目标 Bots",async()=>{
      if(to.value===""||!entries[Number(to.value)])throw Error("请选择 SSH 工作区");
      const p=entries[Number(to.value)],index=to.value,{snapshot,remote}=await destination(p);
      if(to.value!==index)throw Error("目标选择发生变化，请重新读取");
      targetArea.replaceChildren();
      if(!remote.bots.some(b=>b.inbox)){make("div",targetArea,"目标没有开启此工作区来信权限的真实 Bot。请让目标所有者先启用。","peer-route-hint");return;}
      const select=field(targetArea,"目标收件 Bot（唯一主会话）","select");
      for(const b of remote.bots.filter(b=>b.inbox)){make("option",select,`${b.name} · ${short(b.id)} · 主会话 ${short(b.primaryId)}`).value=b.id;}
      selection={p,index,snapshot,remote,select};
      action(targetArea,"明确授权并生成公开描述",async()=>{
        if(!selection||to.value!==selection.index)throw Error("请重新读取固定目标");
        const source=observed.bots.find(b=>b.id===from.value),dest=selection.remote.bots.find(b=>b.id===selection.select.value&&b.inbox);
        if(!source||!dest)throw Error("请选择真实发件和收件 Bot");
        const src=endpoint(observed.binding,source),dst=endpoint(selection.remote.binding,dest);
        const target=isRemote?sourceTarget.value.trim():selection.snapshot.target;
        const port=isRemote?sourcePort.value.trim():selection.snapshot.port;
        if(isRemote&&(!/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(target)||(port&&(!/^[1-9]\d{0,4}$/.test(port)||+port>65535))))
          throw Error("请输入源账户自己的合法目标 SSH 地址与端口，不能自动复用桌面地址");
        if(!await confirmOwner(`仅授权发件 ${source.name} → ${dest.name} 的单向路由？\n源：${scope(src)}\n目标：${scope(dst)}\n生成公开描述后仍需目标独立批准和指纹核验。${isRemote?"\n源账户目标："+target+(port?":"+port:""):""}`))return;
        const latest=await destination(selection.p);
        if(["target","port","root"].some(k=>latest.snapshot[k]!==selection.snapshot[k])||
          ["nodeId","root","repoRoot","base","branch"].some(k=>latest.remote.binding[k]!==dst[k])||
          !latest.remote.bots.some(b=>b.id===dest.id&&b.primaryId===dest.primaryId&&b.inbox))throw Error("目标已变化，未创建路由");
        const sourceNow=await catalog(await info());
        if(["nodeId","root","repoRoot","base","branch"].some(k=>sourceNow.binding[k]!==src[k])||!sourceNow.bots.some(b=>b.id===source.id&&b.primaryId===source.primaryId))throw Error("发件身份已变化，未创建路由");
        guard();
        if(isRemote&&(sourceTarget.value.trim()!==target||sourcePort.value.trim()!==port))throw Error("源账户目标已变化，未创建路由");
        const route=await offerRoute({source:src,destination:dst,target,port});
        guard();renderPublic(route);
      },true);
    });
    if(!entries.length)make("div",body,"请先连接目标 SSH Git 工作区并完成 Server 指纹验证。","peer-route-hint");
    back();
  }
  function renderInbound(){
    section("批准来自其他节点的单向来信");
    make("div",body,"只接受你从可信源所有者获得的公开路由描述。批准的是下面唯一目标主会话，不会创建反向权限。","peer-route-hint");
    const input=field(body,"公开路由描述 JSON","textarea");input.rows=7;
    action(body,"审阅并批准",async()=>{
      const route=descriptor(parseObject(input.value));
      if(route.destination.nodeId!==local.nodeId||route.destination.root!==local.root)throw Error("此公开描述不属于当前工作区");
      if(!await confirmOwner(`确认你信任此来源所有者并批准单向来信？\n源：${route.source.name||""}\n${scope(route.source)}\n目标：${scope(route.destination)}\n仅此目标 Bot 的主会话。`))return;
      guard();const approval=await ownerRequest("authorize",{route});guard();renderPublic(approval,true);
    },true);back();
  }
  function renderActivate(r){
    section("激活已批准的单向路由");
    make("pre",body,scope(r.source)+"\n  ↓\n"+scope(r.destination),"peer-route-scope");
    make("div",body,"粘贴目标所有者的公开批准 JSON，然后从独立信任的目标终端或目标所有者通过另一可信渠道核验并输入目标 X25519 SHA-256 指纹。不会从 JSON 自动填写指纹。","peer-route-hint");
    const input=field(body,"目标公开批准 JSON","textarea");input.rows=7;
    const fp=field(body,"独立核验的目标指纹（64 位）");fp.autocomplete="off";
    action(body,"验证并激活",async()=>{
      const approval=parseObject(input.value),desc=descriptor(approval),fingerprint=fp.value.trim().toLowerCase();
      if(desc.id!==r.id||!/^[a-f0-9]{64}$/.test(fingerprint))throw Error("必须输入此路由独立核验的完整指纹");
      if(!await confirmOwner("确认已通过独立可信渠道核验此目标加密指纹，并激活明确批准的单向路由？"))return;
      guard();await ownerRequest("activate",{route:approval,fingerprint});await renderRoutes();
    },true);back();
  }
  const endpointFields=[...fields,"botId","primaryId"];
  function currentOutgoing(prior){
    const r=routeRows.find(x=>x.id===prior.id&&x.direction==="out"&&currentRoute(x)&&
      matching(x.source,prior.source,endpointFields)&&matching(x.destination,prior.destination,endpointFields));
    if(!r)throw Error("原发件路由不属于已核对的工作区");
    return r;
  }
  async function renderOutbox(prior,before="latest"){
    await refresh();const r=currentOutgoing(prior);
    const page=await ownerRequest("outbox",{routeId:r.id,before});guard();
    if(page.routeId!==r.id||page.before!==before||!matching(page.binding,local,fields)||!matching(page.source,r.source,endpointFields))
      throw Error("发件记录与原路由不匹配");
    section("发件记录");
    const summary=make("div",body,"","peer-outbox-heading");
    make("strong",summary,r.source.name||"发件 Bot");
    make("span",summary,statusText(r,local),"peer-route-hint");
    make("div",body,"此节点记录的实际投递状态。未获回执不代表未执行；查看不会重发。","peer-route-hint");
    const actions=make("div",body,"","peer-route-actions");
    action(actions,"刷新",()=>renderOutbox(r,before));
    if(before!=="latest")action(actions,"返回最新",()=>renderOutbox(r));
    if(!page.rows.length)make("div",body,"此路由暂无发件记录。","peer-route-hint");
    const list=make("div",body,"","peer-outbox-list");
    list.setAttribute("aria-label","发件记录");
    for(const row of page.rows){
      const entry=button(list,"",()=>void run(()=>renderReceipt({route:r,id:row.id,before})));
      entry.className="peer-outbox-row";entry.dataset.messageId=row.id;entry.dataset.state=row.state;
      const text=make("div",entry,"","peer-outbox-row-text");
      make("strong",text,receiptLabels[row.state]||row.state);
      const observed=row.hasReceipt?"已收到目标回执":row.attempted?"已尝试 · 尚无回执":"尚未尝试投递";
      make("small",text,observed+(row.hasError?" · 有异常信息":""),"peer-route-hint");
      make("span",entry,new Date(row.updated).toLocaleString(),"peer-outbox-time");
      make("span",entry,"›","peer-outbox-chevron").setAttribute("aria-hidden","true");
      entry.setAttribute("aria-label","查看"+(receiptLabels[row.state]||row.state)+"的实际回执");
    }
    if(page.nextBefore)action(body,"较早记录",()=>renderOutbox(r,page.nextBefore));
    back();
  }
  async function renderReceipt(selected=null){
    section("核对实际投递回执");
    if(!selected)make("div",body,"输入源 Bot 返回的持久消息 ID。仅核对此工作区发件记录；不会重发或取消任务。远端接收不等于执行完成。","peer-route-hint");
    const input=selected?null:field(body,"消息 ID");
    const result=make("div",body,"","peer-receipt-detail");
    const load=async()=>{
      const id=selected?.id||input.value.trim();if(!id||id.length>128)throw Error("请输入完整持久消息 ID");
      await refresh();
      const original=selected?currentOutgoing(selected.route):null;
      const r=await ownerRequest("get",{id});guard();
      const route=routeRows.find(x=>x.id===r.routeId&&x.direction==="out"&&currentRoute(x)&&
        matching(x.source,r.source,endpointFields)&&matching(x.destination,r.destination,endpointFields));
      if(!route||r.id!==id||(original&&route.id!==original.id))throw Error("该消息不属于当前工作区的发件路由");
      result.replaceChildren();const label=make("strong",result,receiptLabels[r.state]||r.state);label.dataset.receiptState=r.state;
      const details=make("details",result,"","peer-receipt-ids");
      make("summary",details,"消息与执行标识");
      make("div",details,"消息 "+r.id,"peer-route-hint");
      if(r.senderTaskId)make("div",details,"源执行 "+r.senderTaskId,"peer-route-hint");
      make("div",details,"目标主会话 "+r.destination.primaryId,"peer-route-hint");
      if(r.receipt?.taskId)make("div",details,"目标执行 "+r.receipt.taskId,"peer-route-hint");
      if(r.error||r.receipt?.error)make("div",result,r.error||r.receipt.error,"peer-route-error");
      if(r.receipt?.result)make("pre",result,r.receipt.result,"peer-route-scope");
      if(r.receipt?.clipped)make("div",result,"目标响应过长，已收到部分结果。","peer-route-hint");
      make("div",result,"状态更新时间："+new Date(r.updated).toLocaleString(),"peer-route-hint");
    };
    action(body,selected?"刷新回执":"核对同一消息",load,true);
    if(selected){action(body,"返回发件记录",()=>renderOutbox(selected.route,selected.before));await load();}
    else back();
  }
  d.showModal();
  hint.textContent=isRemote?"远端所有者：只在匹配且已验证的 Uwa Server 上明确批准每条单向路由。远端源账户必须自行持有可信 SSH 配置与目标指纹；不会从桌面复制凭据、自动升级或降级。":"本机所有者：每次明确批准一条单向路由，独立核验目标，消息由驻留 daemon 持久投递。";
  await run(renderRoutes);
}
