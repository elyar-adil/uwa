import { validWorktreeBaseline } from "./worktree-baseline-ui.js";
import {
  createElement as glyph, ArrowLeft, ChevronLeft, ChevronRight, CircleAlert, CircleCheck,
  FileDiff, FolderGit2, FolderOpen, GitBranch, GitCommitHorizontal, HardDrive,
  ListFilter, LockKeyhole, MessageSquare, RefreshCw, Search, Server, ShieldCheck, X,
} from "lucide";
import "./worktree-ui.css";

// Only a duplicate checkout can be a lost receipt. Transport, permissions
// and pin errors must keep their original meaning.
export async function ensureWorktree(project,id,api,existing,selection) {
  if(selection!==undefined&&!validWorktreeBaseline(selection))throw Error("原任务的工作树基线无效，拒绝使用默认 HEAD");
  if (existing) {
    const {root,branch,base,binding}=existing;
    if(selection&&base!==selection.sha)throw Error("原工作树不匹配选定的基线");
    const prefix=branch==="orbit/"+id?"orbit":"uwa";
    const {workspace}=await api(project,"worktreeInspect",{id,prefix,mode:"open",known:{id,root,branch,base}});
    if (workspace.root!==root || workspace.branch!==branch || workspace.base!==base ||
        !!workspace.binding!==!!binding || (binding && ["nodeId","repoRoot","root","branch","base"].some(
          key=>binding[key]!==workspace.binding[key])))
      throw Error("原工作树或远端基线已变化，请在工作树管理中核对");
    return existing;
  }
  try {return await api(project,"worktree",{id,...(selection?{selection}:{})});}
  catch (error) {
    if (!String(error?.message||error).includes("工作树已存在")) throw error;
    return api(project,"worktreeRecover",{id,...(selection?{selection}:{})});
  }
}

function el(parent,tag,cls="",text="") {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  node.textContent=text;
  parent.append(node);
  return node;
}
function icon(name) {
  return glyph(name,{"aria-hidden":"true",width:"16",height:"16",class:"lucide"});
}
function action(parent,symbol,label,handler,cls="") {
  const node=el(parent,"button",cls);
  node.type="button";
  if (symbol) node.append(icon(symbol));
  node.append(label);
  node.onclick=handler;
  return node;
}
function short(parent,cls,text) {
  const node=el(parent,"div","wt-short "+cls,text);
  node.title=text;
  return node;
}
function explain(error) {
  const raw=String(error?.message||error);
  if (/not a git repository|不是 git 仓库/i.test(raw)) return "当前目录不是 Git 仓库，请打开一个 Git 项目。";
  if (/maxBuffer|工作树信息过多/.test(raw)) return "工作树信息过多，请在终端中分批查看。";
  return raw.replace(/^Error invoking remote method .*?: (?:Error: )?/,"").slice(0,600);
}
function sources(groups) {
  const records=new Map(),known=[];
  for (const g of groups) {
    if (!g.isolate) continue;
    for (const b of g.bots) {
      const work=b.work;
      if (work) known.push({id:b.id,root:work.root,branch:work.branch,base:work.base});
      const key=work?.branch || "uwa/"+b.id;
      // An interrupted task has no checkout receipt. Never guess between
      // two candidate records or attach an existing checkout to either.
      if (records.has(key)) records.set(key,null);
      else records.set(key,{g,b});
    }
  }
  const get=row=>{
    const match=records.get(row.branch);
    const b=match?.b;
    if (!b || b.id!==row.id || (b.work ? b.work.root!==row.root : !row.recorded)) return null;
    return match;
  };
  return {known,get};
}
function retention(row,task,running) {
  const reasons=[];
  if (row.state!=="ready") reasons.push(row.reason);
  if (row.locked) reasons.push("Git 已锁定");
  if (running) reasons.push("任务正在运行");
  else if (task?.b.work) reasons.push("原任务仍关联此目录");
  else if (task) reasons.push("原任务缺少创建记录");
  else reasons.push("未找到原任务");
  if (row.state==="ready") {
    if (!row.recorded) reasons.push("缺少来源标记");
    if (!row.base) reasons.push("基线未知");
    else if (row.base!==row.head) reasons.push("包含基线之后的提交");
    if (row.conflicts) reasons.push(row.conflicts+" 个冲突");
    if (row.tracked) reasons.push(row.tracked+" 项未提交");
    if (row.untracked) reasons.push(row.untracked+" 项未跟踪");
    if (row.ignored) reasons.push(row.ignored+" 项已忽略");
  }
  return reasons.filter(Boolean).join(" · ");
}
function renderPatch(parent,diff) {
  const pre=el(parent,"pre","wt-patch");
  pre.tabIndex=0;
  pre.setAttribute("aria-label","只读 Git 差异");
  // Bound the number of DOM nodes even with millions of empty lines.
  if (diff.length>240000 || diff.split("\n",3501).length>3500) {
    pre.textContent=diff;
    return;
  }
  const lines=diff.split("\n");
  for (const [i,line] of lines.entries()) {
    const cls=/^(?:@@|diff --git |index |--- |\+\+\+ )/.test(line) ? "wt-meta" :
      line.startsWith("+") ? "wt-add" : line.startsWith("-") ? "wt-del" : "";
    el(pre,"span",cls,line+(i===lines.length-1?"":"\n"));
  }
}

const usageKey=row=>JSON.stringify([row.id,row.branch,row.root,row.head,row.base]);
function usageBytes(raw){
  const value=BigInt(raw),units=["B","KiB","MiB","GiB","TiB","PiB","EiB"];
  let scale=1n,index=0;
  while(index<units.length-1&&value>=1024n*scale){scale*=1024n;index++;}
  if(index===0)return value+" B";
  const hundredths=(value*100n+scale/2n)/scale;
  return (hundredths/100n)+"."+String(hundredths%100n).padStart(2,"0")+" "+units[index];
}
const usageReasons={entries:"项目数上限",time:"时间上限",depth:"目录深度上限",read:"部分路径未能读取",changed:"扫描期间路径变化"};
function validUsage(row,u){
  if(!u||["id","branch","root","head","base"].some(k=>u[k]!==row[k]))return false;
  const decimal=x=>typeof x==="string"&&/^(0|[1-9][0-9]{0,31})$/.test(x),count=x=>Number.isSafeInteger(x)&&x>=0;
  return decimal(u.logicalBytes)&&(u.allocatedBytes===null||decimal(u.allocatedBytes))&&
    ["entries","files","dirs","hardlinkAliases","links","special","mounts","errors","sampledAt"].every(k=>count(u[k]))&&
    u.limits?.entries===50000&&u.limits?.ms===5000&&u.limits?.depth===64&&u.entries<=u.limits.entries&&
    typeof u.complete==="boolean"&&Array.isArray(u.reasons)&&u.reasons.length<=6&&u.reasons.every(x=>Object.hasOwn(usageReasons,x))&&
    u.complete===(u.reasons.length===0);
}
function usageSummary(u){
  const logical="逻辑 "+usageBytes(u.logicalBytes),allocated=u.allocatedBytes===null?"文件块未知":"文件块估计 "+usageBytes(u.allocatedBytes);
  return (u.complete?"本次快照":"部分结果 · "+[...new Set(u.reasons.map(r=>usageReasons[r]))].join("、"))+" · "+logical+" · "+allocated+" · "+u.files+" 个文件 · 不含共享 Git，非可释放空间";
}
export function openWorktrees({project,groups,api,busy,connect,showTask,notice}) {
  const workspace=project();
  if (!workspace) return notice("请先打开项目");
  if (document.querySelector("dialog.worktree-ui[open]")) return;
  let page=0,seq=0,preview=false,detail=null,listing=null,registry;
  const usageResults=new Map();let usageRunning=null;
  const previous=document.activeElement;
  const dialog=el(document.body,"dialog","worktree-ui");
  dialog.setAttribute("aria-labelledby","worktree-title");
  const title=el(dialog,"div","wt-header");
  const back=action(title,ArrowLeft,"",backToList,"wt-square");
  back.setAttribute("aria-label","返回工作树列表");
  const emblem=el(title,"div","wt-emblem");
  emblem.append(icon(FolderGit2));
  const heading=el(title,"div","wt-heading");
  const caption=el(heading,"h2","","工作树管理");
  caption.id="worktree-title";
  const location=short(heading,"wt-location",(workspace.target||"本机")+" · "+workspace.root);
  const refresh=action(title,RefreshCw,"刷新",()=>load(page),"wt-refresh");
  action(title,X,"",()=>dialog.close(),"wt-square wt-close").setAttribute("aria-label","关闭工作树管理");
  const toolbar=el(dialog,"div","wt-toolbar");
  const modes=el(toolbar,"div","wt-modes");
  modes.setAttribute("role","group");
  modes.setAttribute("aria-label","工作树视图");
  const listTab=action(modes,ListFilter,"全部",()=>setMode(false),"wt-all");
  const previewTab=action(modes,ShieldCheck,"清理预览",()=>setMode(true),"wt-preview");
  const filter=el(toolbar,"div","wt-filter");
  filter.append(icon(Search));
  const query=el(filter,"input");
  query.type="search";
  query.autocomplete="off";
  query.setAttribute("aria-label","筛选工作树");
  query.oninput=()=>{list.scrollTop=0;renderList();};
  const summary=el(dialog,"div","wt-summary");
  const alert=el(dialog,"div","wt-alert");
  alert.setAttribute("role","alert");
  const list=el(dialog,"div","wt-list");
  list.setAttribute("aria-label","项目工作树");
  const footer=el(dialog,"div","wt-footer");
  const count=el(footer,"div","wt-count");
  count.setAttribute("aria-live","polite");
  const pagination=el(footer,"div","wt-pagination");
  const prev=action(pagination,ChevronLeft,"",()=>load(page-1),"wt-square");
  prev.setAttribute("aria-label","上一页");
  const indicator=el(pagination,"div");
  const next=action(pagination,ChevronRight,"",()=>load(page+1),"wt-square");
  next.setAttribute("aria-label","下一页");
  dialog.onclose=()=>{
    seq++;
    dialog.remove();
    if (previous?.isConnected && document.activeElement===document.body) previous.focus({preventScroll:true});
  };
  dialog.oncancel=e=>{
    if (detail) {e.preventDefault();backToList();}
    else if (query.value) {e.preventDefault();query.value="";renderList();query.focus();}
  };
  function active(token) {
    if (!dialog.open || token!==seq) return false;
    if (project()!==workspace) {dialog.close();return false;}
    return true;
  }
  function blank(symbol,text,hint="") {
    list.replaceChildren();
    const state=el(list,"div","wt-empty");
    state.setAttribute("role","status");
    state.append(icon(symbol));
    el(state,"div","",text);
    if (hint) el(state,"div","wt-hint",hint);
  }
  function setBusy(value) {
    refresh.disabled=value;
    query.disabled=value;
    listTab.disabled=previewTab.disabled=value;
    list.setAttribute("aria-busy",String(value));
  }
  function header() {
    back.hidden=!detail;
    emblem.hidden=!!detail;
    toolbar.hidden=refresh.hidden=footer.hidden=!!detail;
    caption.textContent=detail?"工作树差异":"工作树管理";
    location.textContent=location.title=detail?detail.row.branch+" · "+detail.row.root:
      (workspace.target||"本机")+" · "+workspace.root;
    listTab.setAttribute("aria-pressed",String(!preview));
    previewTab.setAttribute("aria-pressed",String(preview));
    summary.hidden=!detail && !preview;
    if (!detail) summary.textContent=preview ? "仅预览保留原因，不会删除目录、分支或任务记录。" : "";
  }
  function setMode(value) {
    if (preview===value) return;
    preview=value;
    load(page);
  }
  async function load(requested) {
    const token=++seq;
    if (!active(token)) return;
    usageResults.clear();
    const oldScroll=requested===page?list.scrollTop:0;
    if (requested!==page) query.value="";
    page=requested;
    registry=sources(groups(workspace));
    header();
    alert.textContent=count.textContent="";
    pagination.hidden=true;
    listing=null;
    setBusy(true);
    blank(RefreshCw,"正在读取工作树…");
    try {
      const result=await api(workspace,"worktrees",{known:registry.known,page});
      if (!active(token)) return;
      if (!result.items.length && page) return load(Math.max(0,Math.ceil(result.total/result.pageSize)-1));
      listing=result;
      renderList();
      list.scrollTop=oldScroll;
    } catch (error) {
      if (active(token)) blank(CircleAlert,"无法读取工作树",explain(error));
    } finally {if (active(token)) setBusy(false);}
  }
  function renderList() {
    if (!listing || detail) return;
    const {total,pageSize,items}=listing;
    const pages=Math.ceil(total/pageSize);
    pagination.hidden=pages<=1;
    prev.disabled=page<=0;
    next.disabled=page+1>=pages;
    indicator.textContent=(page+1)+" / "+pages;
    query.placeholder=pages>1?"筛选本页分支、任务或 Bot":"筛选分支、任务或 Bot";
    const needle=query.value.trim().toLowerCase();
    list.replaceChildren();
    let shown=0;
    for (const row of items) {
      const task=registry.get(row);
      const {g,b}=task||{};
      const name=task ? [b.name,g.title||g.teamName||"未命名任务"].filter(Boolean).join(" · ") : "未找到原任务";
      if (needle && ![name,row.root,row.branch,row.current,row.base,row.head].some(x=>x?.toLowerCase().includes(needle))) continue;
      const ready=row.state==="ready",running=!!(b && busy(b));
      const card=el(list,"div","wt-row");
      card.dataset.branch=row.branch;
      const top=el(card,"div","wt-top");
      const branch=el(top,"div","wt-branch");
      branch.append(icon(GitBranch),row.branch);
      const state=el(top,"div","wt-state");
      const dirty=ready && (row.changes || row.tracked || row.untracked || row.conflicts);
      const status=!ready?(row.state==="missing"?"目录缺失":"需核对"):row.locked?"已锁定":
        running?"运行中":row.conflicts?"存在冲突":dirty?"有改动":"干净";
      state.append(icon(!ready||row.conflicts?CircleAlert:row.locked?LockKeyhole:dirty?FileDiff:CircleCheck),status);
      state.classList.add(!ready||row.conflicts||row.locked?"wt-warn":dirty?"wt-changed":"wt-ok");
      if (ready) {
        const changes=el(top,"div","wt-changes",(row.base?"改动 ":"未提交 ")+row.changes+"   ·   未跟踪 "+row.untracked);
        changes.title=(row.base?"相对创建基线的已跟踪文件":"相对当前提交的已跟踪文件")+"，另有 "+row.ignored+" 项已忽略";
      }
      const actions=el(top,"div","wt-actions");
      if (task) action(actions,MessageSquare,"原任务",()=>{
        if (!active(seq)) return;
        const fresh=sources(groups(workspace)).get(row);
        if (fresh?.g!==g || fresh.b!==b) {
          alert.textContent="原任务记录已变化，请刷新后重试。";
          return;
        }
        dialog.close();
        showTask(workspace,g,b);
      },"wt-task");
      if (ready) {
        action(actions,FileDiff,"差异",e=>inspect(row,"diff",e.currentTarget),"wt-diff");
        action(actions,FolderOpen,"打开",e=>inspect(row,"open",e.currentTarget),"wt-open");
      }
      const middle=el(card,"div","wt-middle");
      const taskText=short(middle,"wt-source",name+(task && !b.work?" · 创建记录待找回":""));
      if (!task) taskText.classList.add("wt-unknown");
      const commit=el(middle,"div","wt-commit");
      commit.append(icon(GitCommitHorizontal),"基线 "+(row.base?.slice(0,8)||"未知")+"  ·  当前 "+(row.head?.slice(0,8)||"未知"));
      commit.title="基线 "+(row.base||"未知")+"\n当前 "+(row.head||"未知");
      const path=el(card,"div","wt-path");
      path.append(icon(workspace.target?Server:HardDrive));
      short(path,"",row.root);
      if(ready&&row.base&&!preview){
        const key=usageKey(row),line=el(card,"div","wt-usage-line");
        const running=usageRunning?.key===key&&usageRunning.token===seq;
        const result=usageResults.get(key),measure=action(line,HardDrive,running?"读取中…":result?"重新计算":"计算占用",()=>void measureUsage(row),"wt-usage");
        measure.disabled=!!usageRunning;measure.setAttribute("aria-label","计算工作树占用");
        measure.title="仅按需读取普通文件元数据，最多 50000 项、扫描预算 5 秒，不会清理";
        const label=el(line,"span","wt-usage-value",running?"正在读取文件元数据…":result?result.error||usageSummary(result):"");
        label.setAttribute("role","status");
        if(result&&!result.error)label.title="快照时间 "+new Date(result.sampledAt).toLocaleString()+"；逻辑字节 "+result.logicalBytes+
          "；文件块字节 "+(result.allocatedBytes??"未知")+"；跳过链接 "+result.links+"、跨设备 "+result.mounts+"、非普通文件 "+result.special+
          "，合并硬链接 "+result.hardlinkAliases+"；排除共享 Git 和目录本身。不是可释放空间。";
      }
      if (preview || !ready) {
        const text=preview?"保留 · "+retention(row,task,running):
          row.reason+(row.current && row.current!==row.branch?" · 当前分支 "+row.current:"");
        const note=el(card,"div","wt-reason");
        note.append(icon(preview?ShieldCheck:CircleAlert),text);
      }
      shown++;
    }
    count.textContent=(needle?(pages>1?"本页":"")+"匹配 "+shown+" 个 · ":"")+"共 "+total+" 个工作树";
    if (!total) blank(FolderGit2,"此项目还没有独立工作树","在 Git 项目中为任务启用独立工作树后，可以在这里查看。");
    else if (!shown) blank(Search,"没有匹配的工作树",pages>1?"筛选只影响当前页，可清空筛选或切换页面。":"请尝试其他分支、任务或 Bot 名称。");
  }
  function backToList() {
    if (!detail) return;
    const {scroll,row}=detail;
    detail=null;
    seq++;
    setBusy(false);
    alert.textContent="";
    header();
    renderList();
    list.scrollTop=scroll;
    const card=[...list.children].find(node=>node.dataset.branch===row.branch);
    (card?.querySelector(".wt-diff")||refresh).focus({preventScroll:true});
  }
  async function measureUsage(row){
    if(usageRunning||!active(seq)||detail||preview||row.state!=="ready"||!row.base)return;
    const token=seq,key=usageKey(row),pending={key,token};
    const known=registry.known.find(k=>k.id===row.id&&k.branch===row.branch);
    usageRunning=pending;usageResults.delete(key);
    const paint=focus=>{
      if(!dialog.open||detail||!listing)return;
      const scroll=list.scrollTop;
      renderList();list.scrollTop=scroll;
      if(focus){
        const card=[...list.children].find(n=>n.dataset.branch===row.branch);
        card?.querySelector(".wt-usage:not(:disabled)")?.focus({preventScroll:true});
      }
    };
    paint(false);
    try{
      const report=await api(workspace,"worktreeUsage",{id:row.id,prefix:row.prefix,head:row.head,known});
      if(!active(token))return;
      if(!validUsage(row,report))throw Error("工作树占用身份或数据不一致，请刷新");
      usageResults.set(key,report);
    }catch(error){if(active(token))usageResults.set(key,{error:"读取未确认 · "+explain(error)});}
    finally{
      if(usageRunning===pending)usageRunning=null;
      if(dialog.open&&project()===workspace)paint(token===seq);
    }
  }
  async function inspect(row,mode,button) {
    const token=++seq;
    if (!active(token)) return;
    alert.textContent="";
    const known=registry.known.find(k=>k.id===row.id && k.branch===row.branch);
    if (mode==="diff") {
      detail={row,scroll:list.scrollTop};
      header();
      summary.textContent="正在核对工作树…";
      blank(RefreshCw,"正在读取差异…");
      back.focus();
    } else {
      button.disabled=true;
      button.lastChild.textContent="核对中";
    }
    try {
      const data=await api(workspace,"worktreeInspect",{id:row.id,prefix:row.prefix,head:row.head,known,mode});
      if (!active(token)) return;
      if (mode==="open") {
        dialog.close();
        await connect({...workspace,...data.workspace,defaultWorkspace:false});
        return;
      }
      summary.textContent=(data.base?"相对创建基线 "+data.base.slice(0,8):"基线未知，仅对比当前提交 "+data.head.slice(0,8))+
        "  ·  "+(data.untracked?"另有 "+data.untracked+" 项未跟踪，未包含在差异中":"无未跟踪文件");
      list.replaceChildren();
      if (data.diff) renderPatch(list,data.diff);
      else blank(CircleCheck,"已跟踪文件没有差异",data.untracked?"请打开工作树查看未跟踪文件。":"");
    } catch (error) {
      if (active(token)) {
        if (mode==="diff") {
          summary.textContent="只读差异";
          blank(CircleAlert,"无法读取差异",explain(error));
        } else alert.textContent=explain(error);
      }
    } finally {
      if (mode==="open") {
        button.disabled=false;
        button.lastChild.textContent="打开";
      }
    }
  }
  header();
  dialog.showModal();
  void load(0);
}
