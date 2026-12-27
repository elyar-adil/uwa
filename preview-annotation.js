import {createElement as svg,MessageSquareDashed, X, Undo2, Scan, ArrowRight, ShieldCheck, MessageCircle, Users} from "lucide";

function el(parent,tag,cls,text) {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  if (text) node.textContent=text;
  parent.append(node);
  return node;
}
const icon=glyph=>svg(glyph,{"aria-hidden":"true"});
function button(parent,cls,glyph,title,click,caption) {
  const btn=el(parent,"button",cls);
  btn.type="button";
  btn.title=title;
  btn.setAttribute("aria-label",title);
  if (glyph) btn.append(icon(glyph));
  if (caption) btn.append(caption);
  btn.onclick=click;
  return btn;
}
const png=canvas=>new Promise((resolve,reject)=>canvas.toBlob(blob=>{
  if (blob) resolve(blob.arrayBuffer());
  else reject(Error("截图处理失败，请重试"));
},"image/png"));

// One captured frame, one optional region, one explicit destination. The
// page never receives a DOM reference to the dialog or to its contents.
export function annotatePreview({shot,list,same,targets,save,discard,append,close}) {
  const d=el(document.body,"dialog","preview-annotation");
  d.setAttribute("aria-label","网页截图批注");
  const head=el(d,"div","preview-manager-head");
  head.append(icon(MessageSquareDashed));
  el(head,"h2",null,"截图批注");
  const dismiss=button(head,"annotation-close",X,"关闭截图批注",()=>d.close());
  let dispose=()=>{};
  const check=()=>{if(d.open && !same()) d.close();};
  const active=()=>d.open;
  d.onclose=()=>{dispose();d.remove();close();};
  if (!shot) {
    d.classList.add("annotation-empty");
    const empty=el(d,"div","annotation-unavailable");
    empty.append(icon(MessageCircle));
    el(empty,"strong",null,"当前项目暂无可用会话");
    el(empty,"p",null,"先在此项目创建本地 Bot 或打开一个可编辑的私聊或群聊，再回来截图。");
    button(empty,"primary",null,"知道了",()=>d.close(),"知道了");
    d.showModal();
    return {check,active};
  }
  const body=el(d,"div","annotation-body");
  const area=el(body,"div","annotation-area");
  const stage=el(area,"div","annotation-stage");
  stage.tabIndex=0;
  stage.setAttribute("aria-label","拖动框选问题，方向键移动，删除键清除选区");
  const canvas=el(stage,"canvas");
  canvas.role="img";
  canvas.setAttribute("aria-label","网页可见区域");
  const mark=el(stage,"div","annotation-mark");
  mark.hidden=true;
  for (const corner of ["nw","ne","sw","se"]) el(mark,"i").dataset.corner=corner;
  const note=el(body,"div","annotation-panel");
  const label=el(note,"div","annotation-metrics");
  label.append(icon(Scan));
  el(label,"strong",null,shot.width+" × "+shot.height);
  const undo=button(label,"annotation-undo",Undo2,"清除选区",()=>draw(null),"清除");
  undo.disabled=true;
  const explain=el(note,"p","annotation-hint","拖动框选问题位置，或直接添加整张截图。");
  const selectField=el(note,"label","annotation-field","添加到");
  const selectBox=el(selectField,"div","annotation-target");
  const select=el(selectBox,"select");
  select.setAttribute("aria-label","选择目标会话");
  const destination=el(selectField,"small","annotation-destination");
  for (const t of list) {
    const title=[t.label,t.detail].filter(Boolean).join(" · ");
    select.add(new Option(title,t.id));
  }
  select.value=(list.find(t=>t.preferred)||list[0]).id;
  select.onchange=()=>{
    const target=list.find(t=>t.id===select.value);
    if (!target) return;
    selectBox.querySelector("svg")?.remove();
    selectBox.prepend(icon(target.kind==="room"?Users:MessageCircle));
    const kind=target.kind==="room"?"群聊":"私聊";
    destination.textContent=[kind,target.detail].filter(Boolean).join(" · ");
    destination.title=destination.textContent;
    select.title=select.selectedOptions[0].textContent;
  };
  select.onchange();
  const field=el(note,"label","annotation-field annotation-text","批注（可选）");
  const comment=el(field,"textarea");
  comment.placeholder="描述要调整的地方…";
  comment.maxLength=4000;
  comment.spellcheck=false;
  const foot=el(d,"div","annotation-foot");
  const privacy=el(foot,"small");
  privacy.append(icon(ShieldCheck),"仅加入草稿，不附带网址。请检查截图中的敏感信息。");
  const error=el(foot,"div","annotation-error");
  error.setAttribute("role","alert");
  error.hidden=true;
  button(foot,"annotation-cancel",null,"取消",()=>d.close(),"取消");
  const submit=button(foot,"primary annotation-submit",ArrowRight,"添加到草稿",confirm,"添加到草稿");
  submit.disabled=true;
  let selection,anchor,ready=false,busy=false,expired=false;
  const timer=setTimeout(()=>{
    expired=true;
    submit.disabled=true;
    report("截图已过期，请重新截取");
  },180000);
  function report(text) {
    error.textContent=text;
    error.hidden=!text;
    privacy.hidden=!!text;
  }
  function draw(r) {
    selection=r && r.width>2 && r.height>2?r:null;
    mark.hidden=undo.disabled=!selection;
    explain.textContent=selection?"橙框会保留在截图中，可拖动调整。":"拖动框选问题位置，或直接添加整张截图。";
    if (!selection) return;
    const px=(n,m)=>100*n/m+"%";
    Object.assign(mark.style,{left:px(r.x,canvas.width),top:px(r.y,canvas.height),
      width:px(r.width,canvas.width),height:px(r.height,canvas.height)});
  }
  function point(event) {
    const r=canvas.getBoundingClientRect();
    const coord=(frac,max)=>Math.max(0,Math.min(max,Math.round(max*frac)));
    return {x:coord((event.clientX-r.left)/r.width,canvas.width),
      y:coord((event.clientY-r.top)/r.height,canvas.height)};
  }
  function move(rect,dx,dy) {
    draw({...rect,x:Math.max(0,Math.min(canvas.width-rect.width,rect.x+dx)),
      y:Math.max(0,Math.min(canvas.height-rect.height,rect.y+dy))});
  }
  function drag(e) {
    if (!anchor || e.pointerId!==anchor.pointer || busy) return;
    const {x,y}=point(e);
    if (anchor.move) return move(anchor.move,x-anchor.x,y-anchor.y);
    draw({x:Math.min(x,anchor.x),y:Math.min(y,anchor.y),width:Math.abs(x-anchor.x),height:Math.abs(y-anchor.y)});
  }
  stage.onpointerdown=e=>{
    if (e.button!==0 || !ready || busy || anchor) return;
    e.preventDefault();
    stage.focus({preventScroll:true});
    stage.setPointerCapture(e.pointerId);
    anchor={...point(e),pointer:e.pointerId};
    const corner=e.target.dataset.corner;
    if (corner && selection) {
      anchor.x=selection.x+(corner.endsWith("w")?selection.width:0);
      anchor.y=selection.y+(corner.startsWith("n")?selection.height:0);
    } else if (e.target===mark) anchor.move=selection;
    else drag(e);
  };
  stage.onpointermove=drag;
  stage.onpointerup=e=>{if(anchor?.pointer===e.pointerId){drag(e);anchor=null;}};
  stage.onlostpointercapture=e=>{if(anchor?.pointer===e.pointerId)anchor=null;};
  stage.onkeydown=e=>{
    if (!ready || busy || anchor) return;
    if (e.key==="Delete" || e.key==="Backspace") {e.preventDefault();draw(null);return;}
    const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if (!delta) return;
    e.preventDefault();
    const step=e.shiftKey?10:1;
    move(selection||{x:Math.round(canvas.width*.25),y:Math.round(canvas.height*.25),
      width:Math.round(canvas.width*.5),height:Math.round(canvas.height*.5)},delta[0]*step,delta[1]*step);
  };
  function exported(rect) {
    if (!rect) return Promise.resolve(shot.bytes);
    const out=document.createElement("canvas");
    out.width=canvas.width;
    out.height=canvas.height;
    const ctx=out.getContext("2d");
    ctx.drawImage(canvas,0,0);
    const line=Math.max(2,Math.round(out.width/320));
    const {x,y,width,height}=rect;
    ctx.fillStyle="rgba(255,112,46,.075)";
    ctx.fillRect(x,y,width,height);
    for (const [color,size] of [["#ffffff",line*1.75],["#f56021",line]]) {
      ctx.strokeStyle=color;
      ctx.lineWidth=size;
      ctx.strokeRect(x,y,width,height);
    }
    return png(out).then(buf=>new Uint8Array(buf));
  }
  async function confirm() {
    if (!ready || busy || expired || !d.open) return;
    const target=select.value;
    const valid=()=>same() && targets().some(t=>t.id===target);
    if (!valid()) return report("会话状态已变化，请重新选择");
    busy=true;
    select.disabled=comment.disabled=submit.disabled=undo.disabled=true;
    report("");
    let item;
    try {
      const text=["网页截图 · "+shot.width+" × "+shot.height+(selection?" · 橙框标记":""),
        comment.value.trim()].filter(Boolean).join("\n");
      const bytes=await exported(selection);
      if (!d.open || !same()) return;
      item=await save(bytes);
      if (!d.open || !same()) return;
      if (expired || !valid()) throw Error("会话状态已变化，请重新选择");
      append(target,{item,text});
      item=null;
      d.close();
    } catch (e) {
      const message=String(e?.message||e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/,"");
      report(/^[\u3400-\u9fff]/.test(message)?message:"无法添加网页截图，请重试");
    } finally {
      if (item) await discard(item).catch(()=>{});
      select.disabled=comment.disabled=busy=false;
      submit.disabled=expired;
      undo.disabled=!selection;
    }
  }
  dispose=()=>{
    clearTimeout(timer);
    canvas.width=canvas.height=0;
    shot.bytes=null;
    comment.value="";
  };
  d.showModal();
  dismiss.blur();
  createImageBitmap(new Blob([shot.bytes],{type:"image/png"})).then(image=>{
    try {
      if (!d.open) return;
      canvas.width=image.width;
      canvas.height=image.height;
      canvas.getContext("2d").drawImage(image,0,0);
      ready=true;
      submit.disabled=expired;
      stage.focus({preventScroll:true});
    } finally {image.close();}
  }).catch(()=>report("无法显示截图，请重新截取"));
  return {check,active};
}
