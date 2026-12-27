import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import {createElement as svg, Columns2, Rows2, ChevronUp, ChevronDown,
  X, Search, RotateCw, ExternalLink, Pencil, CaseSensitive} from "lucide";
import {observeTerminalPort} from "./terminal-address.js";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";
export {Terminal,FitAddon};

function item(parent,tag,cls,text) {
  const el=document.createElement(tag);
  el.className=cls;
  if(text!=null) el.textContent=text;
  parent.append(el);
  return el;
}
function button(parent,title,icon,click,cls="") {
  const b=item(parent,"button",cls);
  b.type="button";
  b.title=title;
  b.setAttribute("aria-label",title);
  if(icon) b.append(svg(icon,{"aria-hidden":"true"}));
  b.onclick=click;
  return b;
}

function findBar(pane) {
  const {node,term}=pane;
  const addon=new SearchAddon({highlightLimit:500});
  term.loadAddon(addon);
  const box=item(node,"div","term-find");
  box.hidden=true;
  box.setAttribute("role","search");
  const input=item(box,"input","term-query");
  input.placeholder="在此终端查找";
  input.setAttribute("aria-label",input.placeholder);
  input.autocomplete="off";
  input.spellcheck=false;
  input.maxLength=256;
  const count=item(box,"small","term-matches");
  count.setAttribute("aria-live","polite");
  let sensitive=false, timer;
  const flag=button(box,"区分大小写",CaseSensitive,()=>{
    sensitive=!sensitive;
    flag.setAttribute("aria-pressed",String(sensitive));
    clear();
    search();
    input.focus();
  });
  flag.setAttribute("aria-pressed","false");
  const prev=button(box,"上一个匹配项",ChevronUp,()=>search(-1));
  const next=button(box,"下一个匹配项",ChevronDown,()=>search(1));
  button(box,"关闭查找",X,close);
  function clear(){
    clearTimeout(timer);
    addon.clearDecorations();
    term.clearSelection();
    count.textContent="";
    prev.disabled=next.disabled=true;
  }
  function search(direction=0){
    clearTimeout(timer);
    if(!input.value) return clear();
    const options={incremental:direction===0,caseSensitive:sensitive,
      decorations:{matchBorder:"#bc9230",matchOverviewRuler:"#bc9230",
        activeMatchBorder:"#5985e1",activeMatchColorOverviewRuler:"#5985e1"}};
    const found=direction<0 ? addon.findPrevious(input.value,options):addon.findNext(input.value,options);
    prev.disabled=next.disabled=!found;
    if(!found) count.textContent="无结果";
  }
  addon.onDidChangeResults(({resultIndex,resultCount})=>{
    if(box.hidden || !input.value) return;
    count.textContent=!resultCount?"无结果":resultIndex<0 ? (resultCount>=500?"500+":String(resultCount)):
      (resultIndex+1)+"/"+resultCount;
    prev.disabled=next.disabled=!resultCount;
  });
  function close(){
    box.hidden=true;
    clear();
    term.focus();
  }
  input.oninput=e=>{
    clearTimeout(timer);
    if(!e.isComposing) timer=setTimeout(search,90);
  };
  box.onkeydown=e=>{
    if(e.isComposing || e.keyCode===229) return;
    if(e.key==="Escape") close();
    else if(e.key==="Enter" && e.target===input) search(e.shiftKey?-1:1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return {
    open(){
      box.hidden=false;
      input.focus();
      input.select();
      search();
    },
    dispose(){clearTimeout(timer);box.remove();},
  };
}

// Split a leaf in place. Sibling terminals keep their channels and scrollback
// when a branch is resized or collapsed.
function branch(first,second,axis) {
  const horizontal=axis==="horizontal";
  const node=document.createElement("div");
  node.className="term-branch term-"+axis;
  const parent=first.parent;
  const part={parent,node,first,second,axis};
  if(parent) parent[parent.first===first?"first":"second"]=part;
  first.parent=second.parent=part;
  first.node.replaceWith(node);
  node.append(first.node);
  const grip=item(node,"div","term-grip");
  node.append(second.node);
  grip.tabIndex=0;
  grip.setAttribute("role","separator");
  grip.setAttribute("aria-orientation",horizontal?"vertical":"horizontal");
  grip.setAttribute("aria-label",horizontal?"调整左右面板宽度":"调整上下面板高度");
  grip.title="拖动调整大小，双击平分";
  let ratio=.5;
  function resize(n){
    ratio=Math.min(.9,Math.max(.1,n));
    node.style.setProperty("--first",ratio+"fr");
    node.style.setProperty("--second",(1-ratio)+"fr");
    grip.setAttribute("aria-valuenow",String(Math.round(ratio*100)));
  }
  grip.setAttribute("aria-valuemin","10");
  grip.setAttribute("aria-valuemax","90");
  resize(.5);
  grip.ondblclick=()=>resize(.5);
  grip.onpointerdown=e=>{
    if(e.button!==0) return;
    grip.setPointerCapture(e.pointerId);
    grip.classList.add("term-dragging");
  };
  grip.onlostpointercapture=()=>grip.classList.remove("term-dragging");
  grip.onpointermove=e=>{
    if(!grip.hasPointerCapture(e.pointerId)) return;
    const rect=node.getBoundingClientRect();
    resize(horizontal?(e.clientX-rect.left)/rect.width:(e.clientY-rect.top)/rect.height);
  };
  grip.onkeydown=e=>{
    if(e.key===(horizontal?"ArrowLeft":"ArrowUp")) resize(ratio-.05);
    else if(e.key===(horizontal?"ArrowRight":"ArrowDown")) resize(ratio+.05);
    else if(e.key==="Enter") resize(.5);
    else return;
    e.preventDefault();
  };
  return part;
}

function measure(part) {
  if(!part.first) return {width:248,height:122};
  const a=measure(part.first),b=measure(part.second);
  const row=part.axis==="horizontal";
  const size=row?"width":"height";
  const width=row?a.width+b.width+7:Math.max(a.width,b.width);
  const height=row?Math.max(a.height,b.height):a.height+b.height+7;
  const style=part.node.style;
  style.setProperty("--first-min",a[size]+"px");
  style.setProperty("--second-min",b[size]+"px");
  style.minWidth=width+"px";
  style.minHeight=height+"px";
  return {width,height};
}
function layout(part){
  while(part.parent) part=part.parent;
  measure(part);
}

export function mountTerminal(t,{cli,prompt,forward,verify,terminalTheme,confirmOwner,notice,preview}) {
  const ordinary=!cli && !prompt && !forward && !verify;
  const surface=t.surface, panes=new Set();
  const project={...t.p};
  surface.classList.add("term-workspace");
  let active, serial=0, disposed=false, frame, size=+localStorage.size || 14;
  let theme=terminalTheme();
  surface.style.setProperty("--terminal-bg",theme.background);
  function refresh(){
    t.running=[...panes].some(p=>p.live);
    surface.classList.toggle("term-multi",panes.size>1);
  }
  function select(pane,focus=false){
    if(!panes.has(pane)) return;
    if(active!==pane){
      active?.node.classList.remove("term-selected");
      active=pane;
      pane.node.classList.add("term-selected");
    }
    if(focus) pane.term.focus();
  }
  function fit(){
    if(disposed || t.node.hidden) return;
    for(const p of panes)
      if(p.host.clientHeight && p.host.clientWidth) p.fit?.fit();
  }
  function schedule(){
    if(frame || disposed) return;
    frame=requestAnimationFrame(()=>{frame=null;fit();});
  }
  const observer=new ResizeObserver(schedule);
  function finish(pane){
    if(!pane.live) return;
    pane.live=false;
    pane.node.classList.add("term-ended");
    pane.state.textContent="已退出";
    pane.restart.hidden=!ordinary;
    pane.link.hidden=true;
    pane.term.options.cursorBlink=false;
    pane.term.options.disableStdin=true;
    pane.unwatch?.();
    pane.unwatch=null;
    refresh();
  }
  function release(pane){
    pane.generation++;
    pane.unwatch?.();
    pane.unwatch=null;
    pane.find?.dispose();
    pane.find=null;
    if(pane.live && pane.channel!=null) window.uwa.close(pane.channel);
    pane.live=false;
    pane.channel=null;
    pane.term?.dispose();
    pane.host.replaceChildren();
  }
  function start(pane){
    if(disposed || pane.live || !panes.has(pane)) return;
    release(pane);
    const generation=pane.generation;
    const current=()=>pane.generation===generation && pane.live;
    // The version-matched xterm search add-on uses its decoration API.
    const term=pane.term=new Terminal({fontSize:size,cursorBlink:true,theme,scrollback:8000,allowProposedApi:true,
      fontFamily:'"Cascadia Mono", Consolas, "SFMono-Regular", Menlo, monospace',lineHeight:1.18});
    const addon=pane.fit=new FitAddon();
    term.loadAddon(addon);
    term.open(pane.host);
    if(pane.host.clientWidth && pane.host.clientHeight) addon.fit();
    pane.live=true;
    pane.port=null;
    pane.node.classList.remove("term-ended");
    pane.state.textContent="运行中";
    pane.restart.hidden=pane.link.hidden=true;
    refresh();
    if(ordinary && preview) pane.unwatch=observeTerminalPort(term,port=>{
      if(!current() || port===pane.port) return;
      pane.port=port;
      pane.address.textContent=":"+port;
      pane.link.title="在预览中打开 http://localhost:"+port;
      pane.link.setAttribute("aria-label",pane.link.title);
      pane.link.hidden=false;
    });
    term.onData(input=>{
      if(current() && pane.channel!=null) window.uwa.send(pane.channel,{input});
    });
    term.onResize(dimensions=>{
      if(current() && pane.channel!=null) window.uwa.send(pane.channel,dimensions);
    });
    try{
      pane.channel=window.uwa.open({
        ...project,...verify,...(verify?{binding:undefined}:{}),verify:!!verify,
        agent:cli,prompt,forward,cols:term.cols,rows:term.rows,
      },data=>{
        if(!current()) return;
        if(data===null){
          finish(pane);
          term.write("\r\n[连接已关闭]");
        } else term.write(data);
      });
    } catch(error) {
      finish(pane);
      notice(error);
    }
  }
  function search(pane){
    if(!pane || !panes.has(pane)) return;
    select(pane);
    pane.find??=findBar(pane);
    pane.find.open();
  }
  function rename(pane){
    if(pane.edit.hidden===false) return;
    pane.edit.value=pane.name.textContent;
    pane.name.hidden=true;
    pane.edit.hidden=false;
    pane.edit.focus();
    pane.edit.select();
  }
  async function close(pane){
    if(disposed || pane.closing || !panes.has(pane)) return;
    if(panes.size===1) return t.close();
    const generation=pane.generation;
    pane.closing=true;
    try{
      if(pane.live && !await confirmOwner("结束「"+pane.name.textContent+"」的终端进程并关闭此面板？")) return;
      if(disposed || !panes.has(pane) || generation!==pane.generation || panes.size===1) return;
      const parent=pane.parent, above=parent.parent;
      const sibling=parent.first===pane?parent.second:parent.first;
      observer.unobserve(pane.host);
      release(pane);
      panes.delete(pane);
      parent.node.replaceWith(sibling.node);
      sibling.parent=above;
      if(above) above[above.first===parent?"first":"second"]=sibling;
      layout(sibling);
      let target=sibling;
      while(target.first) target=target.first;
      select(target,true);
      refresh();
      schedule();
    } finally {pane.closing=false;}
  }
  function make(){
    const node=document.createElement("div");
    node.className="term-pane";
    node.setAttribute("role","group");
    const head=item(node,"div","term-head");
    const pane={node,head,generation:0};
    const state=pane.state=item(head,"small","term-state");
    state.setAttribute("role","status");
    const name=pane.name=button(head,"选择终端面板",null,()=>select(pane,true),"term-name");
    function label(text) {
      name.title=name.textContent=text;
      node.setAttribute("aria-label",text);
      name.setAttribute("aria-label","选择面板 "+text);
    }
    label(ordinary?"终端 "+(++serial):t.label);
    const edit=pane.edit=item(head,"input","term-rename");
    edit.setAttribute("aria-label","面板名称");
    edit.maxLength=40;
    edit.autocomplete="off";
    edit.hidden=true;
    function commit(save){
      if(edit.hidden) return;
      const value=edit.value.trim();
      if(save && value) label(value);
      name.hidden=false;
      edit.hidden=true;
    }
    edit.onblur=()=>commit(true);
    edit.onkeydown=e=>{
      if(e.isComposing || e.keyCode===229 || !["Enter","Escape"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      commit(e.key==="Enter");
      select(pane,true);
    };
    if(ordinary) {
      name.ondblclick=()=>rename(pane);
      button(head,"重命名面板",Pencil,()=>rename(pane),"term-pencil");
    }
    const link=pane.link=button(head,"在预览中打开",ExternalLink,async()=>{
      if(!pane.live || !pane.port || !preview) return;
      try{await preview(pane.port);}catch(error){notice(error);}
    },"term-address");
    pane.address=item(link,"u","term-port");
    pane.restart=button(head,"重新启动终端",RotateCw,()=>{
      if(!ordinary || pane.live) return;
      start(pane);
      select(pane,true);
    },"term-restart");
    pane.restart.hidden=link.hidden=true;
    button(head,"查找终端内容",Search,()=>search(pane),"term-open-find");
    if(ordinary) {
      button(head,"左右拆分",Columns2,()=>split(pane,"horizontal"));
      button(head,"上下拆分",Rows2,()=>split(pane,"vertical"));
    }
    button(head,"关闭终端面板",X,()=>close(pane),"term-close");
    pane.host=item(node,"div","term-host");
    node.addEventListener("pointerdown",()=>select(pane),true);
    node.addEventListener("focusin",()=>select(pane));
    node.addEventListener("keydown",e=>{
      if(e.isComposing || e.keyCode===229) return;
      if((e.metaKey || e.ctrlKey && e.shiftKey) && e.key.toLowerCase()==="f") search(pane);
      else if(ordinary && e.key==="F2" && e.target===name) rename(pane);
      else return;
      e.preventDefault();
      e.stopPropagation();
    },true);
    panes.add(pane);
    observer.observe(pane.host);
    return pane;
  }
  function split(pane,axis){
    if(!ordinary || !panes.has(pane) || disposed || !["horizontal","vertical"].includes(axis)) return;
    if(panes.size>=8) return notice("此标签已打开 8 个面板，请在新标签中继续。");
    const fresh=make();
    layout(branch(pane,fresh,axis));
    start(fresh);
    select(fresh,true);
    schedule();
  }
  t.theme=()=>{
    theme=terminalTheme();
    surface.style.setProperty("--terminal-bg",theme.background);
    for(const pane of panes) pane.term.options.theme=theme;
  };
  t.resize=n=>{
    size=n;
    for(const pane of panes) pane.term.options.fontSize=n;
    schedule();
  };
  if(ordinary) t.split=axis=>split(active,axis);
  t.search=()=>search(active);
  t.focus=()=>{if(!disposed){schedule();active?.term.focus();}};
  t.dispose=()=>{
    if(disposed) return;
    disposed=true;
    observer.disconnect();
    cancelAnimationFrame(frame);
    for(const pane of panes) release(pane);
    panes.clear();
    active=null;
    surface.replaceChildren();
    refresh();
  };
  const first=make();
  surface.append(first.node);
  start(first);
  select(first);
}
