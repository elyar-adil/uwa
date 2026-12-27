import { $,el,icon,button,connect,dialog,installHelp,standalone,toast } from "./connect.js";

const titles={sessions:"会话",activities:"活动",schedules:"定时任务"};
const empty={sessions:"在电脑上创建 Bot 后，主会话会出现在这里。",activities:"交给 Bot 的工作会显示在这里。",schedules:"在电脑上新建定时任务后，可在这里查看下次运行时间。"};
const engines={codex:"Codex",claude:"Claude Code",gemini:"Gemini",opencode:"OpenCode"};
const panels=["home","thread","pair","waiting"];
const nearby=()=>$("#log").scrollHeight-$("#log").clientHeight-$("#log").scrollTop<85;
const down=()=>{$("#log").scrollTop=$("#log").scrollHeight;$("#latest").hidden=true;};
const id=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(v=>v.toString(16).padStart(2,"0")).join("");
const when=(date,full=false)=>{
  if (!date) return "";
  const value=new Date(date),recent=value.toDateString()===new Date().toDateString();
  return value.toLocaleString("zh-CN",{hour12:false,
    ...(full||!recent ? {month:"numeric",day:"numeric"} : {}),...(recent||full ? {hour:"2-digit",minute:"2-digit"} : {})});
};
function bytes(size) {
  if (size<1024) return size+" B";
  if (size<1048576) return Math.ceil(size/1024)+" KB";
  return (size/1048576).toFixed(1)+" MB";
}
function picture(target,avatar) {
  const index=Number.isInteger(avatar) && avatar>=0 && avatar<9 ? avatar : 0;
  const item=el(target,"div","avatar v"+index);
  item.setAttribute("aria-hidden","true");
}
function busy(b,flag) {
  b.disabled=flag;
  b.setAttribute("aria-busy",String(flag));
}
for (const item of document.querySelectorAll("[data-icon]")) item.prepend(icon(item.dataset.icon));

let device,info,currentId,currentChat,currentView="sessions",currentPage=0;
let updateTimer,searchTimer,failures=0,revision=0,pendingRequest,etag=null;
let savedScroll=0,returnTo=null,activeScreen="waiting",readBusy=false;
const drafts=new Map(),answers=new Map(),deferred=new Set();
function screen(active) {
  if (active!==activeScreen) $("#toast").hidden=true;
  activeScreen=active;
  for (const item of panels) $("#"+item).hidden=item!==active;
}
function reset() {
  revision++;
  clearTimeout(updateTimer);clearTimeout(searchTimer);
  pendingRequest?.abort();
  pendingRequest=null;etag=null;
}
function unpair(message) {
  reset();
  document.querySelectorAll("dialog[open]").forEach(d=>d.close());
  for (const selector of ["#items","#older","#messages","#questions","#uploads","#pending","#person"])
    $(selector).replaceChildren();
  for (const selector of ["#space","#subject","#state","#summary"]) $(selector).textContent="";
  $("#draft").value=$(".search input").value="";
  for (const value of drafts.values()) value.uploading?.abort();
  drafts.clear();answers.clear();deferred.clear();
  info=device=currentChat=currentId=returnTo=null;
  currentView="sessions";currentPage=savedScroll=0;
  if (history.state?.thread) history.replaceState(null,"","./");
  screen("pair");
  connect({message,pair});
}
function alert(message="") {
  for (const node of [$("#home-alert"),$("#chat-alert")]) {
    node.replaceChildren();
    node.hidden=!message;
    if (message) {
      el(node,"span","",message);
      button(node,"plain","retry","重试",()=>load(true));
    }
  }
}
async function api(action,data,{signal,tag,file,headers={}}={}) {
  let response;
  try {
    const controller=new AbortController();
    const until=setTimeout(()=>controller.abort(),file?140_000:20_000);
    const abort=()=>controller.abort();
    signal?.addEventListener("abort",abort,{once:true});
    try {
      response=await fetch("./api/"+action,{
        method:"POST",credentials:"same-origin",redirect:"error",cache:"no-store",signal:controller.signal,
        headers:{"X-Uwa-Mobile":"1","Content-Type":file ? "application/octet-stream" : "application/json",
          ...(tag ? {"If-None-Match":tag} : {}),...headers},
        body:file || JSON.stringify(data),
      });
      const body=response.status===204 ? null : await response.json();
      if (!response.ok) {
        const error=Error(body?.error || "请求没有完成");
        error.status=response.status;
        if (response.status===401 && action!=="pair")
          unpair(activeScreen==="waiting" && !device ? "" : error.message);
        throw error;
      }
      return {body,tag:response.headers.get("etag")};
    } finally {
      clearTimeout(until);
      signal?.removeEventListener("abort",abort);
    }
  } catch (error) {
    if (signal?.aborted || error.status) throw error;
    if (action==="send" || action==="stop") throw Error("回执未确认，请先查看会话，避免重复操作");
    throw Error("暂时无法连接电脑，请检查网络和 Uwa 连接");
  }
}
async function pair(token) {
  await api("pair",{token});
  screen("waiting");
  return home(true);
}
function schedule(ms) {
  clearTimeout(updateTimer);
  if (document.visibilityState!=="hidden" && ["thread","home"].includes(activeScreen))
    updateTimer=setTimeout(()=>load(),ms);
}
function setDevice(snapshot) {
  if (device && device!==snapshot.device) {
    unpair("已切换设备，请重新打开工作台");
    return false;
  }
  info=snapshot; device=snapshot.device;
  $("#space").textContent=snapshot.workspace;
  return true;
}
let fresh=true;
async function load(force=false) {
  if (pendingRequest && !force) return;
  clearTimeout(updateTimer);
  if (!["thread","home","waiting"].includes(activeScreen)) return;
  const before=++revision;
  pendingRequest?.abort();
  const controller=pendingRequest=new AbortController();
  const chat=!!currentId;
  try {
    const request=chat ? {id:currentId} :
      {view:currentView,search:$(".search input").value,page:currentPage};
    const response=await api(chat?"chat":"home",request,{signal:controller.signal,tag:force?null:etag});
    if (before!==revision || controller.signal.aborted) return;
    failures=0;alert();etag=response.tag;
    const snapshot=response.body;
    if (snapshot) {
      if (!setDevice(snapshot)) return;
      if (chat) drawChat(snapshot);
      else {screen("home");drawHome(snapshot);}
      fresh=false;
    }
  } catch (error) {
    if (before!==revision || controller.signal.aborted) return;
    failures++;
    if (activeScreen==="waiting") screen("home");
    if (error.status===409 && currentId) {
      $("#draft").disabled=true;
      $("#send").disabled=true;
      $("#stop").hidden=true;
    }
    alert(error.message);
  } finally {
    if (before===revision) {
      pendingRequest=null;
      schedule(failures ? Math.min(25000,1500*2**failures) :
        currentId && currentChat?.chat.running ? 1200 : currentId ? 3500 : 5000);
    }
  }
}
function updateTitle() {
  const title=titles[currentView];
  $("#feed-title").textContent=title;
  for (const item of $("#sections").children)
    item.setAttribute("aria-pressed",String(item.dataset.view===currentView));
  $(".search input").placeholder="搜索"+title;
  $(".search input").setAttribute("aria-label","搜索"+title);
}
function home(initial=false) {
  reset();
  fresh=true;
  currentId=null;currentChat=null;returnTo=null;
  screen(initial?"waiting":"home");
  for (const selector of ["#older","#messages","#questions","#pending"]) $(selector).replaceChildren();
  updateTitle();alert();
  $("#feed").scrollTop=savedScroll;
  return load(true);
}
function switchView(view) {
  if (!Object.hasOwn(titles,view)) return;
  currentView=view;currentPage=savedScroll=0;
  $(".search input").value="";
  $("#items").replaceChildren();
  $("#summary").textContent="";
  $("#pages").hidden=true;
  return home();
}
function chat(row) {
  reset();
  fresh=true;
  currentId=row.id;
  savedScroll=$("#feed").scrollTop;
  currentChat=null;
  returnTo=row;
  $("#subject").textContent=row.title || row.name;
  $("#state").textContent="读取会话…";
  $("#person").replaceChildren();picture($("#person"),row.avatar);
  $("#draft").value=draft().text;
  $("#stop").hidden=$("#read-only").hidden=$("#earlier").hidden=$("#latest").hidden=true;
  $("#composer").hidden=true;
  alert();screen("thread");
  history.pushState({thread:row.id},"","./");
  return load(true);
}
function labelFor(row) {
  return row.type==="主会话" ? "主会话" : row.name || row.type;
}
function drawHome(data) {
  const container=$("#items");
  const count=data.running ? data.running+" 进行中" : data.attention ? data.attention+" 需处理" : "共 "+data.total+" 项";
  $("#summary").textContent=count;
  const rows=document.createDocumentFragment();
  if (!data.items.length) {
    const panel=el(rows,"div","blank");
    panel.append(icon($(".search input").value ? "search" : ({sessions:"chat",activities:"tasks",schedules:"calendar"})[currentView]));
    el(panel,"h3","",$(".search input").value ? "没有匹配的内容" : "暂无"+titles[currentView]);
    el(panel,"p","",$(".search input").value ? "换一个关键词再试试。" : empty[currentView]);
    if (currentPage>0) button(panel,"plain","back","回到首页",()=>page(0));
  }
  for (const row of data.items) {
    const schedule=currentView==="schedules",activity=currentView==="activities";
    const tile=schedule ? el(rows,"div","tile schedule") : button(rows,"tile","","",()=>chat(row));
    if (schedule) el(tile,"div","calendar").append(icon("calendar"));
    else if (activity) {
      const state=el(tile,"div","activity-mark");
      state.dataset.category=row.category;
      state.append(icon(({attention:"help",running:"play",queued:"time",open:"forward",done:"check"})[row.category]));
    } else picture(tile,row.avatar);
    const content=el(tile,"div","tile-content");
    const top=el(content,"div","tile-title");
    el(top,"strong","",schedule ? row.name : row.title);
    el(top,"small","",schedule ? row.enabled ? "已开启":"已暂停" : when(row.updated));
    if (schedule) {
      el(content,"div","snippet",row.label);
      el(content,"div","subtle",row.enabled&&row.nextAt ? "下次 "+when(row.nextAt,true) :
        row.lastStatus || "暂无下次运行");
    } else if (activity) {
      if (row.note) el(content,"div","snippet",row.note);
      const meta=el(content,"div","tile-meta");
      el(meta,"span","tag",row.state).dataset.category=row.category;
      el(meta,"small","",row.name);
    } else {
      const line=el(content,"div","snippet",row.preview||"还没有消息");
      if (!row.preview) line.classList.add("muted");
      const meta=el(content,"div","tile-meta");
      el(meta,"small","",labelFor(row)===row.title ? row.type : labelFor(row));
      if (row.running || row.pending || ["失败","状态未知","已中断"].includes(row.state)) {
        const badge=el(meta,"span","tag",row.pending&&!row.running ? row.pending+" 待发送":row.state);
        badge.dataset.category=row.running?"running":row.pending?"queued":"attention";
      } else if (!row.writable) el(meta,"small","","仅查看");
    }
  }
  const focus=container.contains(document.activeElement) ? Array.from(container.children).indexOf(document.activeElement) : -1;
  container.replaceChildren(rows);
  if (focus>=0) container.children[focus]?.focus({preventScroll:true});
  $("#pages").hidden=data.total<=36;
  $("#page-num").textContent=(currentPage+1)+" / "+Math.max(1,Math.ceil(data.total/36));
  $("#prev").disabled=currentPage<=0;
  $("#next").disabled=(currentPage+1)*36>=data.total;
}

function page(number) {
  currentPage=Math.max(0,number);savedScroll=0;
  $("#feed").scrollTop=0;
  reset();fresh=true;void load(true);
}
$("#prev").onclick=()=>page(currentPage-1);
$("#next").onclick=()=>page(currentPage+1);
$("#sections").onclick=e=>{
  const b=e.target.closest("button");
  if (b && b.dataset.view!==currentView) switchView(b.dataset.view);
};
$(".search input").oninput=e=>{
  if (e.isComposing) return;
  reset();searchTimer=setTimeout(()=>page(0),220);
};
$(".search input").oncompositionend=()=>{reset();searchTimer=setTimeout(()=>page(0),100);};
$(".search input").onkeydown=e=>{
  if (e.key!=="Enter" || e.isComposing || e.keyCode===229) return;
  e.currentTarget.blur();page(0);
};
$("#back").onclick=()=>{if (history.state?.thread) history.back();else home();};
window.addEventListener("popstate",()=>{if (activeScreen==="thread") home();});
$("#settings").onclick=()=>{
  const sheet=dialog("连接设置");
  if (info) {
    el(sheet,"h3","",info.workspace);
    el(sheet,"p","hint",(info.write ? "可发送、停止和上传附件":"仅可查看")+" · "+
      (info.temporary?"临时 HTTPS 地址":"固定 HTTPS 地址"));
    el(sheet,"div","domain",location.host);
  }
  if (!standalone()) button(sheet,"primary","install","添加到主屏幕",()=>{
    sheet.close();installHelp(!!info?.temporary);
  });
  if (info) button(sheet,"outline danger","","断开并移除此设备",async e=>{
    const target=e.currentTarget;
    if (!target.dataset.confirm) {
      target.dataset.confirm="yes";target.textContent="确认移除，需重新扫码";return;
    }
    busy(target,true);
    try {
      await api("logout",{});
      sheet.close();
      unpair("本设备已移除。");
    } catch (error) {toast(error.message);busy(target,false);}
  });
};

function fileLabel(node,file) {
  node.append(icon("file"));
  const content=el(node,"div");
  el(content,"strong","",file.name);
  el(content,"small","",bytes(file.size));
}
function media(parent,file) {
  const url="./api/file/"+currentId+"/"+file.id;
  if (file.type.startsWith("image/")) {
    const wrapper=button(parent,"photograph","","",()=>{
      const sheet=dialog(file.name);
      const image=el(sheet,"img","large-photo");image.alt=file.name;image.src=url;
      const save=el(sheet,"a","download","下载原图");save.href=url;save.download=file.name;
    });
    const img=el(wrapper,"img");img.alt=file.name;img.loading="lazy";img.src=url;
    img.onerror=()=>{wrapper.replaceChildren();fileLabel(wrapper,file);wrapper.className="file-link";};
  } else if (file.type==="video/mp4") {
    const player=el(parent,"video","movie");
    player.src=url;player.preload="metadata";player.controls=player.playsInline=true;
    player.setAttribute("aria-label",file.name);
    const save=el(parent,"a","download","下载视频 · "+bytes(file.size));save.href=url;save.download=file.name;
  } else {
    const link=el(parent,"a","file-link");link.href=url;link.download=file.name;
    fileLabel(link,file);
  }
}
function format(parent,text) {
  // A small text-only subset. Never inject HTML, external images, links or
  // provider scripts into the origin holding the device cookie.
  const parts=text.split(/(?:^|\n)\x60\x60\x60[^\n]{0,32}\r?\n|\n\x60\x60\x60(?:\n|$)/);
  for (let i=0;i<parts.length;i++) {
    const part=parts[i];
    if (!part) continue;
    if (i%2) {el(parent,"pre","",part);continue;}
    const block=el(parent,"div","prose");
    const inline=/\*\*([^*\n]{1,300})\*\*|\x60([^\x60\n]{1,260})\x60/g;
    let last=0,match;
    while ((match=inline.exec(part))) {
      block.append(part.slice(last,match.index));
      el(block,match[1]?"strong":"code","",match[1]||match[2]);
      last=inline.lastIndex;
    }
    block.append(part.slice(last));
  }
}
function messageNode(m) {
  const node=el(null,"article","bubble "+m.role);
  node.dataset.msg=m.id;
  if (m.role==="tool") {
    node.append(icon("tasks"));
    el(node,"small","",m.body);
    return node;
  }
  const head=el(node,"div","author");
  el(head,"strong","",m.role==="user" ? "我" : m.author);
  if (m.time) el(head,"time","",when(m.time));
  const body=el(node,"div","body");
  if (m.role==="reply") format(body,m.body);
  else body.textContent=m.body;
  if (m.truncated) el(body,"small","limit","消息过长，可在电脑上查看全文。");
  if (m.files.length) {
    const files=el(node,"div","media");
    for (const file of m.files) media(files,file);
  }
  return node;
}
const messageCache=new WeakMap();
function updateLog(container,messages,append=false) {
  // Preserve playing videos and controls when new chunks update another row.
  const entries=append ? new Map() : new Map([...container.children].map(n=>[n.dataset.msg,n]));
  let cursor=append ? null : container.firstElementChild;
  for (const message of messages) {
    let row=entries.get(message.id);
    const fingerprint=JSON.stringify(message);
    if (!row || messageCache.get(row)!==fingerprint) {
      const next=messageNode(message);
      messageCache.set(next,fingerprint);
      if (row) {
        if (cursor===row) cursor=next;
        row.replaceWith(next);
      }
      row=next;
    }
    entries.delete(message.id);
    if (row!==cursor) container.insertBefore(row,cursor);
    cursor=row.nextElementSibling;
  }
  for (const node of entries.values()) node.remove();
}
function mergeTail(data,follow) {
  const older=$("#older"),tail=$("#messages");
  const rows=[...tail.children];
  // A live response is bounded. Preserve the rows that fell off its leading
  // edge while the reader is paging backwards, including playing videos.
  if (rows.length && (!follow || older.childElementCount || readBusy) && data.before) {
    const first=data.messages[0]?.id;
    const overlap=rows.findIndex(row=>row.dataset.msg===first);
    if (overlap>0) older.append(...rows.slice(0,overlap));
    else if (overlap<0) {
      // A long suspend or a rewritten transcript may no longer overlap at all.
      // Restore a valid history cursor rather than silently skipping messages.
      older.replaceChildren();
    }
  }
  if (!older.childElementCount || !data.before) {
    if (!data.before) older.replaceChildren();
    $("#earlier").hidden=!data.before;
    $("#earlier").dataset.before=data.before || "";
  }
  updateLog(tail,data.messages);
}
function renderChoice(question) {
  const card=el(null,"form","choice");
  const key=question.id;
  card.dataset.decision=key;
  const head=el(card,"div","choice-head");
  head.append(icon("help"));
  el(head,"small","",question.multiple?"可多选":"请选择一项");
  el(card,"h3","",question.question);
  const state=answers.get(key) || {id:key,selected:[],text:""};
  answers.set(key,state);
  if (deferred.has(key)) {
    button(card,"plain","","现在回答",()=>{deferred.delete(key);card.replaceWith(renderChoice(question));});
    return card;
  }
  const fields=el(card,"fieldset");
  for (const [index,item] of question.options.entries()) {
    const label=el(fields,"label");
    const box=el(label,"input");box.type=question.multiple?"checkbox":"radio";
    box.name="choice";box.value=String(index);box.checked=state.selected.includes(index);
    const info=el(label,"div");
    const option=el(info,"strong","",item.label);
    if (item.recommended) el(option,"small","recommend","推荐");
    if (item.description) el(info,"p","",item.description);
    box.onchange=()=>{
      state.selected=Array.from(fields.querySelectorAll("input:checked"),o=>Number(o.value));
      update();
    };
  }
  if (question.allowText) {
    const text=el(card,"textarea");
    text.maxLength=2000;text.rows=2;text.placeholder="也可填写其他回答或补充说明";text.value=state.text;
    text.setAttribute("aria-label","其他回答或补充说明");
    text.oninput=()=>{state.text=text.value;update();};
  }
  const buttons=el(card,"div","choice-actions");
  const later=button(buttons,"plain","","稍后回答",()=>{
    deferred.add(key);card.replaceWith(renderChoice(question));
  });
  const submit=el(buttons,"button","primary","提交回答");submit.type="submit";
  function update() { submit.disabled=!state.selected.length && !state.text.trim(); }
  update();
  card.onsubmit=async e=>{
    e.preventDefault();
    if (submit.disabled) return;
    const group=currentId;
    busy(submit,true);later.disabled=fields.disabled=true;
    if (card.querySelector("textarea")) card.querySelector("textarea").disabled=true;
    try {
      const fingerprint=JSON.stringify([state.selected,state.text]);
      if (state.hash!==fingerprint) { state.hash=fingerprint;state.requestId=id(); }
      await api("send",{id:group,requestId:state.requestId,text:"",attachments:[],
        choice:{id:key,selected:state.selected,text:state.text}});
      answers.delete(key);deferred.delete(key);
      if (currentId===group) {toast("回答已提交");await load(true);}
    } catch (err) {toast(err.message);}
    finally {
      busy(submit,false);later.disabled=fields.disabled=false;
      if (card.querySelector("textarea")) card.querySelector("textarea").disabled=false;
      update();
    }
  };
  return card;
}
let choiceHash,queueHash;
function drawChat(data) {
  const follow=fresh || nearby();
  const {chat,choices,run,queue}=data;
  const allowed=chat.writable && data.write;
  if (fresh) {
    choiceHash=queueHash=null;readBusy=false;
    $("#older").replaceChildren();$("#messages").replaceChildren();
    $("#earlier").disabled=false;
    if (returnTo?.follow && !draft().text && allowed) {
      draft().text="关于「"+returnTo.title+"」，";
      $("#draft").value=draft().text;
    }
  }
  currentChat=data;
  $("#subject").textContent=chat.title;
  $("#state").textContent=[chat.type,chat.name!==chat.title ? chat.name:"",chat.writable?engines[chat.agent]:"",chat.state].filter(Boolean).join(" · ");
  $("#stop").hidden=!allowed || !run;
  $("#stop").disabled=false;
  $("#read-only").hidden=allowed;
  $("#composer").hidden=!allowed;
  if (allowed) updateComposer();
  mergeTail(data,follow);
  const hash=JSON.stringify([choices,allowed]);
  if (choiceHash!==hash) {
    choiceHash=hash;$("#questions").replaceChildren();
    for (const question of choices) {
      if (allowed) $("#questions").append(renderChoice(question));
      else el($("#questions"),"div","choice","待回答 · "+question.question);
    }
  }
  const queueKey=JSON.stringify([chat.running,queue,data.messages.length]);
  if (queueKey!==queueHash) {
    queueHash=queueKey;
    $("#pending").replaceChildren();
    if (chat.running) el($("#pending"),"small","working","正在处理…");
    for (const item of queue)
      el($("#pending"),"small","queued",(item.pending?"待发送":"待核对")+" · "+item.text);
    if (!chat.running && !data.messages.length && !queue.length && !choices.length)
      el($("#pending"),"p","hint",allowed?"可以开始一段新对话。":"还没有消息。");
  }
  if (follow) down();
  if (returnTo?.decision) {
    const card=[...$("#questions").children].find(n=>n.dataset.decision===returnTo.decision);
    card?.scrollIntoView({block:"start"});
    returnTo=null;
  }
  $("#latest").hidden=nearby();
}
$("#log").onscroll=()=>{$("#latest").hidden=nearby();};
$("#latest").onclick=down;
$("#earlier").onclick=async()=>{
  if (readBusy || !currentChat) return;
  const group=currentId, list=$("#log"), before=Number($("#earlier").dataset.before);
  readBusy=true;$("#earlier").disabled=true;
  try {
    const {body}=await api("chat",{id:group,before});
    if (currentId!==group || before!==Number($("#earlier").dataset.before) || device!==body.device) return;
    const change=list.scrollHeight-list.scrollTop;
    const block=el(null,"div");
    updateLog(block,body.messages,true);
    $("#older").prepend(...block.children);
    $("#earlier").hidden=!body.before;
    $("#earlier").dataset.before=body.before || "";
    list.scrollTop=list.scrollHeight-change;
  } catch (err) {toast(err.message);}
  finally {readBusy=false;$("#earlier").disabled=false;}
};

function draft() {
  if (!drafts.has(currentId)) drafts.set(currentId,{text:"",files:[]});
  return drafts.get(currentId);
}
function resizeDraft() {
  const area=$("#draft");
  area.style.height="auto";
  area.style.height=Math.min(132,area.scrollHeight)+"px";
}
function updateComposer() {
  if (!currentId) return;
  const state=draft();
  const busy=!!state.sending || !!state.uploading;
  $("#draft").disabled=!!state.sending;
  $("#add-file").disabled=busy || state.files.length>=4;
  $("#send").disabled=busy || (!state.text.trim() && !state.files.length);
  $("#draft").placeholder=state.uploading?"正在上传…":currentChat?.chat.running?"加入发送队列":"发送消息";
  const list=$("#uploads");
  list.hidden=!state.files.length;
  const signature=state.files.map(f=>f.id).join()+":"+busy;
  if (list.dataset.items!==signature) {
    list.dataset.items=signature;
    list.replaceChildren();
    for (const file of state.files) {
      const tile=el(list,"div","upload");
      fileLabel(tile,file);
      const remove=button(tile,"icon","close","",async()=>{
        if (state.sending) return;
        remove.disabled=true;
        try {
          await api("discard",{file:file.id});
          state.files=state.files.filter(f=>f!==file);updateComposer();
        } catch (error) {toast(error.message);remove.disabled=false;}
      });
      remove.setAttribute("aria-label","移除 "+file.name);remove.disabled=busy;
    }
  }
  resizeDraft();
}
$("#draft").oninput=e=>{$("#toast").hidden=true;draft().text=e.currentTarget.value;updateComposer();};
$("#add-file").onclick=()=>$("#files").click();
$("#files").onchange=e=>{
  const files=Array.from(e.currentTarget.files);
  e.currentTarget.value="";
  void uploadFiles(files);
};
$("#draft").onpaste=e=>{
  const files=Array.from(e.clipboardData?.files||[]);
  if (files.length) {e.preventDefault();void uploadFiles(files);}
};
async function uploadFiles(files) {
  if (!currentChat?.write || !currentChat?.chat.writable || !files.length) return;
  const state=draft(),target=currentId;
  if (state.sending || state.uploading) return;
  if (state.files.length+files.length>4) return toast("每条消息最多 4 个附件");
  if (files.some(f=>!f.size || f.size>64*1048576)) return toast("文件须大于 0 且不超过 64 MB");
  if ([...files,...state.files].reduce((total,f)=>total+f.size,0)>128*1048576) return toast("附件合计不能超过 128 MB");
  const active=state.uploading=new AbortController();
  $("#toast").hidden=true;
  updateComposer();
  try {
    for (const file of files) {
      const {body}=await api("upload",null,{signal:active.signal,file,
        headers:{"X-Uwa-Name":encodeURIComponent(file.name),"X-Uwa-Group":target}});
      state.files.push(body);
      if (currentId===target) updateComposer();
    }
  } catch (error) {if (!active.signal.aborted) toast(error.message);}
  finally {state.uploading=null;if (currentId===target) updateComposer();}
}
$("#composer").onsubmit=async e=>{
  e.preventDefault();
  if ($("#send").disabled || !currentId) return;
  const target=currentId,state=draft();
  if (state.sending || state.uploading) return;
  const payload={id:target,text:state.text.trim(),attachments:state.files.map(f=>f.id)};
  const hash=JSON.stringify(payload);
  if (state.hash!==hash) {state.hash=hash;state.requestId=id();}
  state.sending=true;updateComposer();
  try {
    await api("send",{...payload,requestId:state.requestId});
    drafts.delete(target);
    if (currentId===target) {
      $("#draft").value="";
      toast("消息已提交");
      await load(true);
      down();
    }
  } catch (error) {toast(error.message);}
  finally {state.sending=false;if (currentId===target) updateComposer();}
};
$("#stop").onclick=()=>{
  const target=currentId, run=currentChat?.run;
  if (!run) return;
  const panel=dialog("停止当前执行？");
  el(panel,"p","","只停止「"+currentChat.chat.title+"」正在处理的这一轮。已有消息和排队内容会保留。");
  button(panel,"outline danger","stop","确认停止",async e=>{
    busy(e.currentTarget,true);
    try {
      await api("stop",{id:target,requestId:id(),run});
      if (currentId===target) {toast("已请求停止");await load(true);}
    } catch (err) {toast(err.message);}
    finally {panel.close();}
  });
  button(panel,"plain","","取消",()=>panel.close());
};
function resume() {
  if (document.hidden) {clearTimeout(updateTimer);return;}
  if (activeScreen==="home" || activeScreen==="thread") void load(true);
}
new ResizeObserver(entries=>{
  const h=entries[0]?.contentRect?.height || 0;
  document.documentElement.style.setProperty("--toast-gap",Math.max(90,Math.round(h)+37)+"px");
  if (activeScreen==="thread" && $("#latest").hidden && !fresh) down();
}).observe($("#thread footer"));
document.addEventListener("visibilitychange",resume);
window.addEventListener("online",resume);
window.addEventListener("pageshow",e=>{if (e.persisted) resume();});

async function start() {
  const fragment=location.hash;
  if (fragment || location.search || history.state) history.replaceState(null,"","./");
  if (fragment.startsWith("#uwa=")) {
    const token=fragment.slice(5);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return unpair("配对链接不完整，请重新扫码");
    try {await pair(token);}
    catch (error) {unpair(error.message);}
  } else await home(true);
}
start();
