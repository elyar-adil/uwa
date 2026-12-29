// Exact owner choice: display immutable OID and ref. Never fetch or resolve
// an arbitrary revision expression in the renderer.
export function validWorktreeBaseline(v){
  return !!v&&typeof v==="object"&&!Array.isArray(v)&&
    ["root","repoRoot","commonDir"].every(k=>typeof v[k]==="string"&&v[k].length>0&&v[k].length<=4096)&&
    (v.nodeId===null||typeof v.nodeId==="string"&&v.nodeId.length>0&&v.nodeId.length<=160)&&
    typeof v.sha==="string"&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(v.sha)&&
    (v.ref===null||v.ref==="HEAD"||typeof v.ref==="string"&&/^refs\/(heads|remotes)\//.test(v.ref)&&v.ref.length<=1024);
}
export function baselineLabel(v){return v.ref===null?"历史提交":v.ref==="HEAD"?"HEAD":v.ref.replace(/^refs\/(heads|remotes)\//,"");}
const node=(p,tag,text="")=>{const e=document.createElement(tag);e.textContent=text;p.append(e);return e;};
export async function chooseWorktreeBaseline({project,api,selected,isCurrent,apply}){
  if(document.querySelector(".worktree-baseline-dialog"))return;
  const d=node(document.body,"dialog");d.className="inbox worktree-baseline-dialog";
  d.setAttribute("aria-label","选择独立工作树基线");
  node(d,"h3","独立工作树基线");node(d,"p","仅查看本地已有 Git 引用和 HEAD 最近提交，不联网更新。选定的完整提交 SHA 会随任务保存；引用变化不会改用其他提交。");
  const status=node(d,"p","正在读取当前仓库…"),form=node(d,"form");
  const list=node(form,"select");list.setAttribute("aria-label","选择基线引用或提交");list.disabled=true;
  const sha=node(form,"code");sha.className="worktree-baseline-sha";
  const actions=node(form,"div");actions.className="worktree-baseline-actions";
  const defaultButton=node(actions,"button","默认 HEAD");defaultButton.type="button";
  const cancel=node(actions,"button","取消");cancel.type="button";
  const accept=node(actions,"button","确认基线");accept.type="submit";accept.disabled=true;
  let choices=[];
  const live=()=>d.open&&d.isConnected&&isCurrent();
  d.addEventListener("close",()=>d.remove(),{once:true});
  cancel.onclick=()=>d.close();
  defaultButton.onclick=()=>{if(live())apply(undefined);d.close();};
  form.onsubmit=e=>{
    e.preventDefault();
    const choice=choices[Number(list.value)];
    if(!live()||!validWorktreeBaseline(choice))return;
    apply({...choice});d.close();
  };
  list.onchange=()=>{sha.textContent=choices[Number(list.value)]?.sha||"";};
  d.showModal();cancel.focus();
  try{
    const report=await api(project,"worktreeBaselines");
    if(!live()){d.close();return;}
    if(!Array.isArray(report?.choices)||!report.choices.length||report.choices.length>48||
       typeof report.truncated!=="boolean"||report.choices.some(v=>!validWorktreeBaseline(v)))throw Error("返回的基线身份无效");
    choices=report.choices;
    for(let i=0;i<choices.length;i++){
      const v=choices[i],label=v.ref?.startsWith("refs/heads/")?"本地分支 "+baselineLabel(v):v.ref?.startsWith("refs/remotes/")?"远端跟踪 "+baselineLabel(v):baselineLabel(v);
      const opt=node(list,"option",label+" · "+v.sha.slice(0,12));opt.value=String(i);
    }
    const chosen=choices.findIndex(v=>selected?.sha===v.sha&&selected?.ref===v.ref&&selected?.repoRoot===v.repoRoot);
    if(chosen>=0)list.value=String(chosen);
    sha.textContent=choices[Number(list.value)].sha;list.disabled=false;accept.disabled=false;
    status.textContent=report.truncated?"显示至多 32 个引用和最近 16 个提交；仅选择已读取的准确提交。":"确认后创建全新独立工作树；原分支、未提交改动保持不变。";
  }catch(e){if(d.open)status.textContent=String(e.message||e); }
}
