import { imeGuard } from "./composer-input.js";

const boundary=(text,i)=>i===0 || " ._-/".includes(text[i-1]);
// Prefer exact basenames, then word starts and short contiguous matches.
// Subsequence matches allow "cpa" to find "command-palette", without building
// a regular expression from the query or recursively exploring paths.
export function matchScore(text, query) {
  if (!query) return 0;
  if (text === query) return 10000;
  const pos = text.indexOf(query);
  if (pos !== -1) {
    return (pos === 0 ? 4800 : boundary(text,pos) ? 4000 : 3000) - Math.min(pos,500) - Math.min(200,text.length);
  }
  if (query.length > 64 || query.length===1 || query.length>=text.length) return -1;
  let start=-1, previous=-1, score=1000;
  for (const char of query) {
    const next=text.indexOf(char,previous+1);
    if (next<0) return -1;
    if (start<0) start=next;
    if (boundary(text,next)) score+=20;
    if (previous+1===next) score+=12;
    previous=next;
  }
  return Math.min(2000,Math.max(0,score-(previous-start)*2-Math.min(text.length,200)));
}

export function parseQuery(value) {
  const trimmed = value.trim().toLowerCase();
  const mode = ({">":"commands","@":"bots","#":"history","/":"files"})[trimmed[0]] || "all";
  let query = (mode === "all" ? trimmed : trimmed.slice(1)).trim();
  if(mode==="all"||mode==="files")query=query.replaceAll("\\","/").replace(/^\.\/+/,"");
  const location = ["all","files"].includes(mode) && query.match(/^(.+?):([1-9]\d{0,6})(?::([1-9]\d{0,4}))?$/);
  if (location) query = location[1];
  return {mode, query, line:location ? +location[2] : undefined, column:location?.[3] ? +location[3] : 1};
}

export function topFiles(index, query, limit=50, ranks) {
  if (!Number.isInteger(limit) || limit<=0) return [];
  if (!query) return index.slice(0,limit).map(item=>({...item,score:0}));
  const top=[];
  // Strip a handful of recent IDs once instead of building a new lookup
  // string for every path in a large project on each keystroke.
  const recent=new Map();
  if(ranks)for(const [id,rank] of ranks)if(id.startsWith("file:"))recent.set(id.slice(5),rank);
  const pathQuery=query.includes("/");
  for (const item of index) {
    const direct = pathQuery?-1:matchScore(item.name,query);
    let score = direct>=0 ? direct+300 : -1;
    if(direct<2300 && item.key!==item.name)score=Math.max(score,matchScore(item.key,query));
    if(score<0)continue;
    if(recent.size)score+=recent.get(item.path)||0;
    if(top.length===limit && top.at(-1).score>=score)continue;
    let pos=top.length;
    while(pos && top[pos-1].score<score) pos--;
    top.splice(pos,0,{...item,score});
    if (top.length>limit) top.pop();
  }
  return top;
}

const filters=[
  ["all","","全部","搜索文件、功能、Bot 和会话"],
  ["files","/","文件","输入文件名或路径，可加 :行号"],
  ["commands",">","功能","搜索功能或输入命令"],
  ["bots","@","Bot","查找 Bot"],
  ["history","#","会话","搜索会话标题或消息内容"],
];
function highlight(parent,text,query) {
  if(!query){parent.textContent=text;return;}
  const key=text.toLowerCase(), pos=key.indexOf(query);
  if(pos>=0) {
    parent.append(text.slice(0,pos));
    make(parent,"mark","",text.slice(pos,pos+query.length));
    parent.append(text.slice(pos+query.length));
    return;
  }
  // Highlight the same ordered, non-contiguous matches used by matchScore.
  if(query.length>24 || key.length!==text.length){parent.textContent=text;return;}
  const ranges=[];
  let end=0;
  for(const char of query) {
    const start=key.indexOf(char,end);
    if(start<0){parent.textContent=text;return;}
    if(start===end && ranges.length)ranges.at(-1)[1]+=char.length;
    else ranges.push([start,start+char.length]);
    end=start+char.length;
  }
  end=0;
  for(const [start,next] of ranges) {
    parent.append(text.slice(end,start));
    make(parent,"mark","",text.slice(start,next));
    end=next;
  }
  parent.append(text.slice(end));
}
const make = (parent,tag,cls,text) => {
  const node=document.createElement(tag);
  if(cls) node.className=cls;
  if(text) node.textContent=text;
  parent.append(node);
  return node;
};

export function installPalette({icon, project, workspace, index, cancelIndex, openFile, items, searchHistory, notice}) {
  const dialog=make(document.body,"dialog","command-palette");
  dialog.setAttribute("aria-label","快速打开");
  const bar=make(dialog,"div","command-query");
  bar.append(icon("search"));
  const input=make(bar,"input");
  bar.onmousedown=event=>{if(!event.target.closest("button,input")) {event.preventDefault();input.focus();}};
  input.setAttribute("aria-label","快速查找");
  input.setAttribute("role","combobox");
  input.setAttribute("aria-expanded","true");
  input.setAttribute("aria-controls","command-list");
  input.setAttribute("aria-autocomplete","list");
  input.autocomplete="off";input.spellcheck=false;input.maxLength=300;
  const guard=imeGuard(input);
  const clear=make(bar,"button","command-clear");
  clear.append(icon("x"));
  clear.setAttribute("aria-label","清空搜索");
  clear.onclick=()=>{input.value="";input.focus();draw();};
  const close=make(bar,"button","command-escape","Esc");
  close.setAttribute("aria-label","关闭快速查找");
  close.onclick=()=>dialog.close();
  const nav=make(dialog,"div","command-filters");
  nav.setAttribute("role","group");
  nav.setAttribute("aria-label","搜索范围");
  const buttons=filters.map(([id,prefix,label])=>{
    const tab=make(nav,"button","",label);
    tab.title=prefix ? label+" · "+prefix : "全部";
    tab.setAttribute("aria-label",label);
    if(prefix)make(tab,"kbd","",prefix).setAttribute("aria-hidden","true");
    tab.onclick=()=>change(prefix);
    return {id,tab};
  });
  const list=make(dialog,"div","command-list");
  list.id="command-list";
  list.setAttribute("role","listbox");
  list.setAttribute("aria-label","搜索结果");
  const foot=make(dialog,"div","command-hint");
  const status=make(foot,"small","command-context");
  status.setAttribute("role","status");
  const hint=(keys,text)=>{
    const wrap=make(foot,"div","command-help");
    for(const key of keys) {
      const cap=make(wrap,"kbd");
      if(key==="Tab")cap.textContent=key; else cap.append(icon(key));
    }
    return make(wrap,"small","",text);
  };
  hint(["Tab"],"切换");
  hint(["arrow-up","arrow-down"],"选择");
  const action=hint(["corner-down-left"],"打开");
  let current, source, recent, ranks, all=[], selected=-1, files=[], loading=false, warning="", generation=0, timer;
  let cache,prefix="",requested=false,options=[],navigated=false,channel,pendingEnter,history,matched;
  const shortcuts={openLocal:"O",ssh:"Shift O",shell:"Shift T",save:"S",new:"K"};
  const storageKey=()=> "uwa.recent-open:"+(current?workspace(current):"home");
  function remember(id) {
    try { localStorage.setItem(storageKey(), JSON.stringify([id,...recent.filter(r=>r!==id)].slice(0,25))); }
    catch {}
  }
  function select(i,scroll=true) {
    if (!all.length) return;
    options[selected]?.setAttribute("aria-selected","false");
    selected=((i%all.length)+all.length)%all.length;
    const node=options[selected];
    node.setAttribute("aria-selected","true");
    action.textContent=all[selected].type==="commands"?"执行":all[selected].group==="消息"?"定位":"打开";
    input.setAttribute("aria-activedescendant",node.id);
    if(scroll) node.scrollIntoView({block:"nearest"});
  }
  async function run(i,expected=all[i]) {
    const value=all[i];
    if(!value || value!==expected || !dialog.open || guard.active || timer || covered()) return;
    dialog.close();
    if(current!==project()) return notice("工作区已切换，请重新搜索");
    remember(value.id);
    try { await value.run(); } catch(error) { notice(error); }
  }
  function fileItem(path,line,column,score=0) {
    const slash=path.lastIndexOf("/");
    return {id:"file:"+path, type:"files", icon:"file-code", name:path.slice(slash+1), detail:path.slice(0,slash+1),
      group:line ? "第 "+line+" 行"+(column>1?" · "+column+" 列":"") : "文件", score, run:()=>openFile(path,line,column)};
  }
  function covered() {
    return !!document.querySelector("dialog[open]:not(.command-palette)");
  }
  function stopHistory() {
    clearTimeout(history?.timer);
    history?.controller.abort();
    history=null;
  }
  function loadHistory(query,mode) {
    if(history?.query===query && history.mode===mode)return;
    stopHistory();
    if(!query || !current || !searchHistory)return;
    const state=history={query,mode,controller:new AbortController(),rows:[],loading:true};
    function settle(rows,error=false) {
      if(state!==history || !dialog.open || current!==project())return;
      state.loading=false;
      state.rows=Array.isArray(rows)?rows:[];
      if(error)state.warning="会话搜索暂不可用";
    }
    async function start() {
      if(history!==state || !dialog.open || current!==project())return;
      try {settle(await searchHistory(current,query,25,state.controller.signal,mode));}
      catch {settle([],true);}
      if(history!==state || state.loading)return;
      if(!state.rows.length && all.length && !pendingEnter)updateStatus();
      else arrived();
    }
    // Full history can page through service data. Coalesce fast typing
    // before starting its first read, while leaving title matches instant.
    if(mode==="history")state.timer=setTimeout(start,65);
    else void start();
  }
  function stopTimer(){
    clearTimeout(timer);timer=null;
  }
  function updateStatus() {
    const fileMode=dialog.dataset.mode==="files"||dialog.dataset.mode==="all";
    const busy=fileMode && loading || history?.loading;
    const waiting=busy ? (fileMode && loading ? "正在查找文件…" : "正在查找会话…") : "";
    const problem=fileMode && warning || history?.warning;
    list.setAttribute("aria-busy",String(!!busy));
    const sourceLabel=current ? current.defaultWorkspace ? "默认工作区" : current.root.split(/[\\/]/).at(-1)||current.root : "Uwa";
    status.replaceChildren(icon(busy?"loader-circle":problem?"circle-alert":current?.target?"monitor":"folder"));
    make(status,"div","command-detail",waiting || problem || sourceLabel);
    status.title=status.textContent;
    return {busy,waiting,problem};
  }
  function draw(hold=false) {
    if(!dialog.open || guard.active)return;
    if(!hold){stopTimer();navigated=false;pendingEnter=null;}
    const {mode,query,line,column}=parseQuery(prefix+input.value);
    const fileMode=mode==="files"||mode==="all";
    const fileLocation=!!line && fileMode;
    const filter=filters.find(t=>t[0]===mode);
    input.placeholder=filter[3];
    clear.hidden=!input.value;
    dialog.dataset.mode=mode;
    if(!requested && current && fileMode) {
      requested=true;
      void refresh();
    }
    loadHistory((mode==="history" || mode==="all") && !fileLocation ? query : "",mode);
    const {busy,waiting,problem}=updateStatus();
    for(const {id,tab} of buttons) tab.setAttribute("aria-pressed",String(mode===id));
    let results=[];
    for(const item of fileLocation?[]:source) {
      if(mode!=="all" && mode!==item.type) continue;
      const score=matchScore(item.name.toLowerCase(),query);
      const extra=score<2300 ? matchScore([item.detail,item.alias].join(" ").trim().toLowerCase(),query) : -1;
      if(score<0 && extra<0) continue;
      results.push({...item,score:Math.max(score>=0?score+(query?200:0):-1,extra)});
    }
    if(history)for(const row of history.rows)results.push({...row,score:row.score??2100});
    if(fileMode) {
      if(matched?.query!==query || matched.files!==files)
        matched={query,files,rows:topFiles(files,query,50,ranks)};
      for (const file of matched.rows) results.push(fileItem(file.path,line,column,file.score));
      if(current && !query) {
        const known=new Set(results.map(item=>item.id));
        const missing=new Set(recent.filter(ref=>ref.startsWith("file:")&&!known.has(ref)).map(ref=>ref.slice(5)));
        if(missing.size)for(const file of files) {
          if(missing.delete(file.path))results.push(fileItem(file.path,line,column));
          if(!missing.size)break;
        }
      }
    }
    for(const item of results) if(!query || item.type!=="files")item.score+=(ranks.get(item.id)||0)*(query?1:1000);
    results.sort((a,b)=>b.score-a.score);
    const prior=hold && navigated && all[selected]?.id, scroll=list.scrollTop;
    all=results.slice(0,65);
    selected=-1;options=[];
    list.replaceChildren();
    input.removeAttribute("aria-activedescendant");
    if(!all.length) {
      const empty=make(list,"div","command-empty");
      empty.append(icon(busy?"loader-circle":problem?"circle-alert":mode==="files"?"file-text":"search"));
      make(empty,"div","",waiting || problem || (!current&&mode==="files" ? "请先打开一个工作区" : "没有找到匹配项"));
      if(!busy && !problem && query)make(empty,"small","","换一个关键词，或切换搜索范围");
    }
    let previousSection;
    all.forEach((item,i)=>{
      const section=query ? "" : ranks.has(item.id)?"最近使用":mode==="all"?item.group:mode==="commands"?item.section||"常用功能":"";
      if(section && section!==previousSection) {
        const heading=make(list,"div","command-section",section);
        heading.setAttribute("role","presentation");
      }
      previousSection=section;
      const option=make(list,"div","command-result");
      if(item.group==="消息" && item.detail)option.classList.add("command-message");
      options.push(option);
      option.setAttribute("role","option");
      option.setAttribute("aria-selected","false");
      option.id="command-option-"+i;
      option.append(icon(item.icon||"file"));
      const info=make(option,"div","command-copy");
      const split=item.type==="files"?query.lastIndexOf("/"):-1;
      highlight(make(info,"div","command-name"),item.name,query.slice(split+1));
      if(item.detail)highlight(make(info,"small","command-detail"),item.detail,split<0?query:query.slice(0,split+1));
      option.title=[item.name,item.detail].filter(Boolean).join("\n");
      const keys=shortcuts[item.id.split(":")[1]];
      if(keys && item.type==="commands") {
        const binding=make(option,"div","command-keys");
        for(const key of [window.uwa.mac?"⌘":"Ctrl",...keys.split(" ")])
          make(binding,"kbd","",key==="Shift"&&window.uwa.mac?"⇧":key);
      } else if(mode==="all" && query || item.group.startsWith("第 "))
        make(option,"small","command-kind",item.group);
      else {
        const enter=icon("corner-down-left");
        enter.classList.add("command-enter");
        option.append(enter);
      }
      option.onpointermove=e=>{if(e.movementX || e.movementY){navigated=true;pendingEnter=null;select(i,false);}};
      option.onmousedown=e=>e.preventDefault();
      option.onclick=()=>void run(i,item);
    });
    const keep=prior ? all.findIndex(x=>x.id===prior) : -1;
    list.scrollTop=hold&&keep>=0?scroll:0;
    if(all.length)select(hold && keep>=0?keep:0,hold && keep>=0);
    foot.classList.toggle("no-results",!all.length);
  }
  function arrived(){
    if(!dialog.open || guard.active || timer || current!==project())return;
    draw(true);
    if(covered()){pendingEnter=null;return;}
    if(!pendingEnter || pendingEnter!==prefix+input.value || navigated)return;
    const mode=dialog.dataset.mode;
    if((mode==="files"||mode==="all") && loading)return;
    const row=all[selected];
    // A delayed Enter may open a requested file or a matching message,
    // never execute an unrelated command when an async source comes up empty.
    if(!row && history?.loading)return;
    pendingEnter=null;
    if(row?.type==="files" || row?.group==="消息" || row?.type==="history")void run(selected);
  }
  async function refresh() {
    const turn=++generation;
    if(!current)return;
    const key=workspace(current);
    if(cache?.key===key && Date.now()-cache.time<10000) {
      files=cache.files; warning=cache.warning;
      return;
    }
    loading=true;
    try {
      channel="quick-open:"+crypto.randomUUID();
      const result=await index(current,channel);
      if (!dialog.open || turn!==generation || current!==project()) return;
      files=(result.files || []).map(path=>{
        const key=path.toLowerCase();
        return {path,key,name:key.slice(key.lastIndexOf("/")+1)};
      });
      if(result.truncated)warning="项目较大，仅列出前 "+files.length+" 个文件";
      cache={key,files,warning,time:Date.now()};
    } catch(e) {
      if(turn===generation)warning="文件索引不可用"+(e?.message?" · "+e.message:"");
    } finally {
      if(turn===generation) {
        loading=false;channel=null;
        if(["all","files"].includes(dialog.dataset.mode))arrived();
      }
    }
  }
  function change(next) {
    if(guard.active)return;
    prefix=next;
    input.focus();
    draw();
  }
  function open(next="") {
    if(guard.active || covered())return;
    if(dialog.open) { change(next);return; }
    // The native close event is queued. A shortcut can reopen this same
    // dialog before it fires, so clean up the prior request synchronously.
    reset();
    current=project();warning="";
    try {recent=JSON.parse(localStorage.getItem(storageKey())||"[]");}catch{recent=[];}
    if(!Array.isArray(recent))recent=[];
    recent=recent.filter(x=>typeof x==="string").slice(0,25);
    ranks=new Map(recent.map((id,i)=>[id,25-i]));
    source=items(current);
    dialog.showModal();
    input.value="";
    prefix=next;
    input.focus();
    draw();
  }
  function reset(){
    generation++;stopTimer();stopHistory();
    source=[];all=[];selected=-1;options=[];files=[];matched=null;
    list.replaceChildren();
    if(loading && current && channel)void cancelIndex?.(current,channel);
    channel=pendingEnter=current=null;
    loading=requested=false;
  }
  dialog.onclose=()=>{if(!dialog.open)reset();};
  dialog.oncancel=e=>{if(guard.active)e.preventDefault();};
  dialog.onclick=e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();
  };
  input.oninput=e=>{
    stopTimer();stopHistory();
    pendingEnter=null;
    if(guard.active || e.isComposing)return;
    if(/^[>@#/]/.test(input.value)) {
      prefix=input.value[0];input.value=input.value.slice(1).trimStart();
    }
    if(files.length>5000 && (!prefix||prefix==="/"))timer=setTimeout(()=>draw(),32);
    else draw();
  };
  input.addEventListener("compositionstart",()=>{stopTimer();stopHistory();pendingEnter=null;});
  input.addEventListener("compositionend",()=>draw());
  input.onkeydown=e=>{
    if(guard.blocks(e))return;
    if(e.key==="Backspace" && !input.value && prefix){e.preventDefault();change("");return;}
    if(["ArrowDown","ArrowUp","Enter","Tab","PageDown","PageUp"].includes(e.key)) {
      e.preventDefault();
      if(timer)draw();
      if(e.key==="Enter"){
        const {mode,query,line}=parseQuery(prefix+input.value);
        const filePending=loading && (mode==="files" || mode==="all" &&
          (selected<0 || line || query.includes("/") || /\.[a-z0-9]{1,12}$/i.test(query)
            || all[selected].score<3000));
        if(!navigated && query && (filePending || history?.loading && selected<0)) {
          pendingEnter=prefix+input.value;return;
        }
        return void run(selected);
      }
      if(e.key==="Tab") {
        const i=filters.findIndex(([,p])=>p===prefix);
        return change(filters[(i+(e.shiftKey?-1:1)+filters.length)%filters.length][1]);
      }
      const direction=e.key.endsWith("Down")?1:-1;
      navigated=true;pendingEnter=null;
      if(e.key.startsWith("Page"))select(Math.max(0,Math.min(all.length-1,selected+direction*6)));
      else select(selected+direction);
    }
  };
  window.addEventListener("keydown",e=>{
    if((e.metaKey||e.ctrlKey)&&!e.altKey&&e.key.toLowerCase()==="p"&&!e.isComposing &&
        !guard.active && e.keyCode!==229 && e.which!==229 && !covered()) {
      e.preventDefault();e.stopPropagation();
      if(!e.repeat)open(e.shiftKey?">":"");
    }
  },true);
  return {open, invalidate(){cache=null;}};
}
