import { createElement as svg, Paperclip, ScissorsSquareDashedBottom, X, Download, File, FileVideo, Image,
  Check, Expand, ZoomIn, ZoomOut, CircleAlert, LoaderCircle, Upload,
  FileText, FileCode, FileArchive, FileSpreadsheet, FileAudio, FileBox } from "lucide";
import {createAttachmentState,limit,maxFile,maxTotal,scopeOf,total,valid} from "./attachments-state.js";
import "./attachments.css";

const isImage = item => item.type.startsWith("image/");
const isVideo = item => item.type === "video/mp4";
const media = item => isImage(item) || isVideo(item);
function size(bytes) {
  if (bytes < 1024) return bytes + " B";
  const unit = bytes < 1048576 ? "KB" : "MB";
  const value = bytes / (unit === "MB" ? 1048576 : 1024);
  return value.toFixed(value > 10 ? 0 : 1) + " " + unit;
}
function documentIcon(item) {
  if (isVideo(item)) return FileVideo;
  if (isImage(item)) return Image;
  const ext=item.name.split(".").at(-1).toLowerCase();
  if (/^(txt|md|docx?|pdf|rtf|pptx?|odt|epub)$/.test(ext)) return FileText;
  if (/^(ts|js|tsx|jsx|css|sh|html?|json|toml|ya?ml|py|rb|rs|go|cpp|h|java)$/.test(ext)) return FileCode;
  if (/^(xls[xm]?|csv|tsv|ods)$/.test(ext)) return FileSpreadsheet;
  if (/^(gz|rar|tar|7z|zip|xz)$/.test(ext)) return FileArchive;
  if (/^(mp3|flac|aac|wav|ogg|m4a)$/.test(ext)) return FileAudio;
  if (/^(dmg|exe|apk|msi|deb|ipa)$/.test(ext)) return FileBox;
  return File;
}
function duration(seconds) {
  const t=Math.floor(seconds);
  const two=n=>String(n).padStart(2,"0");
  return (t>=3600?Math.floor(t/3600)+":":"") + two(Math.floor(t/60)%60) + ":" + two(t%60);
}
function node(parent,tag,cls,text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text) element.textContent = text;
  if (parent) parent.append(element);
  return element;
}
function icon(glyph) {
  return svg(glyph,{"aria-hidden":"true",width:16,height:16});
}
function action(parent,cls,glyph,label,fn,caption) {
  const button = node(parent,"button",cls);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label",label);
  button.append(icon(glyph));
  if (caption) button.append(caption);
  button.onclick = fn;
  return button;
}
function modal(cls,label) {
  const dialog = node(document.body,"dialog",cls);
  dialog.setAttribute("aria-label",label);
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  dialog.onpointerdown = e => {
    if (e.target !== dialog) return;
    const rect=dialog.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)
      dialog.close();
  };
  return dialog;
}
function readable(error) {
  return String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
}

// Only the daemon accepts an explicit, final manifest. The renderer never
// resolves paths found in Markdown, tool output or this report.
export function stripReport(text, streaming = false) {
  if (!text?.includes("uwa-files")) return text;
  const trailing = streaming ? /(?:^|\n)\x60{3}uwa-files(?:\r?\n|$)[\s\S]*$/ :
    /(?:^|\n)\x60{3}uwa-files\r?\n[^\x60]{1,4096}\r?\n\x60{3}\s*$/;
  return text.replace(trailing,"");
}

// Load only visible thumbnails. A long transcript can contain hundreds of
// receipts, including video. A detached node is never a playback owner.
const loadPreview = new WeakMap();
let observer;
function visible(element,run) {
  if (!window.IntersectionObserver) { queueMicrotask(run); return; }
  observer ??= new IntersectionObserver(entries=>{
    for (const entry of entries) {
      if (!entry.isIntersecting && entry.target.isConnected) continue;
      observer.unobserve(entry.target);
      const load = loadPreview.get(entry.target);
      loadPreview.delete(entry.target);
      if (entry.target.isConnected) void load?.();
    }
  },{rootMargin:"220px"});
  loadPreview.set(element,run);
  observer.observe(element);
}

export function installAttachments({brief, project, enabled=()=>true, changed=()=>{}, notice}) {
  const bridge = window.uwa.attachments;
  const {draft,set,pending,status}=createAttachmentState({bridge,notice});
  const request = (scope,op,data={})=>bridge.request({op,scope,...data});
  const complain = e=>notice(readable(e));
  const key = ()=>brief.dataset.context;
  const active = ()=>bridge && enabled() && key() && scopeOf(project());
  function list() {
    const scope = active();
    if (!scope) return [];
    const data = draft(key());
    return data.root === scope.root ? data.items.slice() : [];
  }
  function busy() {
    const items=list();
    return pending.has(key()) || items.length > limit || total(items)>maxTotal;
  }
  function summary() { return list().length ? "请查看附件" : ""; }
  function update(id,data) {
    set(id,data);
    if (key() === id) sync();
    changed(id);
  }
  function discard(scope,items) {
    if (!scope || !bridge) return;
    for (const item of items) void request(scope,"discard",{id:item.id}).catch(()=>{});
  }
  function clear(id) {
    if (!id || !bridge) return;
    const data = draft(id);
    pending.delete(id);
    discard(scopeOf(data),data.items);
    update(id,{items:[]});
  }
  function sent(id,items) {
    if (!items?.length || !bridge) return;
    const data = draft(id);
    const ids = new Set(items.map(item=>item.id));
    update(id,{root:data.root,items:data.items.filter(file=>!ids.has(file.id))});
  }
  function restore(id,items,p=project()) {
    if (!items?.length || !id || !bridge) return;
    const scope = scopeOf(p), data = draft(id);
    if (!scope || data.root && data.items.length && data.root !== scope.root)
      throw Error("附件的工作区不一致，请返回原会话处理");
    const merged = [...new Map([...data.items,...items.filter(valid)].map(file=>[file.id,file])).values()];
    update(id,{...scope,items:merged});
    if (merged.length>limit || total(merged)>maxTotal) notice("草稿的附件已超出单条上限，请移除部分文件后发送");
  }
  function checkPreview(p,id,{item,text}={}) {
    const scope=scopeOf(p);
    if (!bridge || !scope || p!==project() || !id || pending.has(id))
      throw Error("工作区或附件状态已变化，请重新选择会话");
    if (!valid(item) || item.source!=="screenshot" || item.type!=="image/png" ||
        typeof text!=="string" || text.length>6000)
      throw Error("网页截图不可用，请重新截取");
    const data=draft(id);
    if (data.items.length && data.root!==scope.root) throw Error("目标会话的附件属于其他工作区");
    if (data.items.length>=limit || total(data.items)+item.size>maxTotal)
      throw Error("目标草稿的附件已达上限，请移除部分文件或选择其他会话");
    if (data.items.some(file=>file.id===item.id)) throw Error("该截图已加入会话草稿");
  }
  function appendPreview(p,id,payload) {
    checkPreview(p,id,payload);
    if (!active() || key()!==id || brief.closest("#compose")?.hidden)
      throw Error("目标会话不可用，请重新选择");
    const {item,text}=payload;
    const next=brief.value+(brief.value && text?"\n\n":"")+text;
    if (next.length>100000) throw Error("目标草稿文字过长，请先缩短草稿或选择其他会话");
    update(id,{root:p.root,items:[...draft(id).items,item]});
    brief.value=next;
    brief.dispatchEvent(new Event("input",{bubbles:true}));
    // The annotation dialog closes synchronously after the append succeeds.
    queueMicrotask(()=>{
      if (key()!==id || project()!==p || brief.closest("[hidden]") || document.querySelector("dialog[open]")) return;
      brief.focus({preventScroll:true});
      brief.setSelectionRange(next.length,next.length);
      brief.scrollTop=brief.scrollHeight;
    });
  }
  function download(parent,item,scope) {
    const button = action(parent,"attachment-save",Download,"保存 "+item.name,async()=>{
      if (button.disabled) return;
      button.disabled=true;
      try {
        if (await request(scope,"save",{id:item.id})) {
          button.replaceChildren(icon(Check));
          button.title="已保存";
          setTimeout(()=>{button.replaceChildren(icon(Download));button.title="保存 "+item.name;},1500);
        }
      } catch (e) {
        const d = button.closest("dialog");
        if (d) (d.querySelector(".attachment-error") || node(d,"small","attachment-error")).textContent=readable(e);
        else complain(e);
      } finally {button.disabled=false;}
    });
  }
  function preview(parent,item,scope,large=false) {
    const m = node(parent,isImage(item)?"img":"video","attachment-preview");
    const chip=parent.classList.contains("attachment-chip-main");
    parent.classList.add("pending-media");
    const ready=()=>parent.classList.remove("pending-media");
    if (isImage(item)) {
      m.alt=item.name;
      m.decoding="async";
      m.draggable=false;
      m.onload=ready;
    } else {
      m.controls=true;
      m.preload="metadata";
      m.playsInline=true;
      m.setAttribute("controlslist","nodownload");
      m.setAttribute("aria-label",item.name);
      m.addEventListener("loadedmetadata",()=>{
        ready();
        const info=parent.closest(".attachment-card")?.querySelector(".attachment-description small");
        if (info && Number.isFinite(m.duration)) info.textContent=size(item.size)+" · "+duration(m.duration);
      });
      m.addEventListener("play",()=>{
        for (const other of document.querySelectorAll("video.attachment-preview"))
          if (other!==m && !other.paused) other.pause();
      });
    }
    function fail() {
      if (m.hidden) return;
      ready();
      m.hidden=true;
      if (chip) {
        m.after(icon(Image));
        return;
      }
      const error = node(parent,"small","attachment-error");
      error.setAttribute("role","status");
      error.append(icon(CircleAlert),isVideo(item)?"无法播放此视频，请下载后查看":"无法显示图片，请下载后查看");
    }
    m.onerror=fail;
    const load = async()=>{
      try {
        const url = await request(scope,"media",{id:item.id});
        if (m.isConnected) m.src=url;
      } catch {fail();}
    };
    if (large) void load(); else visible(m,load);
    return m;
  }
  function enlarge(item,scope,original) {
    const d = modal("attachment-view","预览 "+item.name);
    const head=node(d,"div","attachment-heading");
    node(head,"h2",null,item.name);
    node(head,"small",null,size(item.size));
    if (isImage(item)) {
      const zoom = action(head,"",ZoomIn,"查看原图",()=>{
        const full = d.classList.toggle("actual-size");
        zoom.title = full ? "适应窗口" : "查看原图";
        zoom.setAttribute("aria-label",zoom.title);
        zoom.replaceChildren(icon(full ? ZoomOut : ZoomIn));
      });
    }
    download(head,item,scope);
    action(head,"attachment-close",X,"关闭预览",()=>d.close());
    const body=node(d,"div","attachment-canvas");
    const asset=preview(body,item,scope,true);
    if (isVideo(item)) {
      const at = original?.currentTime || 0;
      const playing = original && !original.paused;
      original?.pause();
      asset.onloadedmetadata=()=>{
        if (at) asset.currentTime=at;
        if (playing) void asset.play().catch(()=>{});
      };
      d.onclose=()=>{
        if (original?.isConnected && asset.readyState) original.currentTime=asset.currentTime;
        asset.pause();
        asset.removeAttribute("src");
        asset.load();
      };
    }
    d.showModal();
  }
  function receipt(item,scope,parent) {
    const card = node(parent,"div","attachment-card");
    card.dataset.fileId=item.id;
    const usable = bridge && scope;
    const show = usable && media(item);
    let asset;
    if (show) {
      card.classList.add(isImage(item)?"photo":"movie");
      const box = isImage(item) ? action(card,"attachment-picture",Expand,"查看 "+item.name,()=>enlarge(item,scope)) :
        node(card,"div","attachment-player");
      if (isImage(item)) box.replaceChildren();
      asset=preview(box,item,scope);
    }
    const row = node(card,"div","attachment-meta");
    if (!show) row.append(icon(documentIcon(item)));
    const text=node(row,"div","attachment-description");
    node(text,"strong",null,item.name).title=item.name;
    node(text,"small",null,size(item.size)+(usable?"":" · 仅本地桌面可用"));
    if (show && isVideo(item)) action(row,"",Expand,"放大播放 "+item.name,()=>enlarge(item,scope,asset));
    if (usable) download(row,item,scope);
  }
  function render(block,message,p) {
    const {attachments,attachmentNotice} = message;
    if (!attachments?.length && !attachmentNotice) return;
    const host = node(block,"div","message-attachments");
    const scope=scopeOf(p);
    const all=Array.isArray(attachments)?attachments.slice(0,limit).filter(valid):[];
    const assets=all.filter(item=>bridge && scope && media(item));
    const documents=all.filter(item=>!assets.includes(item));
    for (const [kind,items] of [["gallery",assets],["documents",documents]]) {
      if (!items.length) continue;
      const set=items.length===1?host:node(host,"div","attachment-"+kind);
      for (const item of items) receipt(item,scope,set);
    }
    if (attachmentNotice) node(host,"small","attachment-error",attachmentNotice);
    const actions = block.querySelector(":scope > .replyActions");
    if (actions) actions.before(host);
  }
  const api=Object.assign(status,{sync(){},list,busy,summary,render,sent,restore,clear,checkPreview,appendPreview});
  if (!bridge) return api;
  // A still-unconfirmed desktop capture can be dismissed by page reload.
  // Keep blocking sends and tab closure for its specific conversation.
  api.pending=id=>id===undefined ? [...pending.values()].some(op=>!op.capture):pending.has(id);

  const composer=brief.closest("#compose");
  const tools = composer.querySelector(".composer-tools");
  const toolbar=node(null,"div","attachment-tools");
  const tray=node(null,"div","attachment-tray");
  tray.setAttribute("aria-label","待发送附件");
  tray.hidden=true;
  brief.before(tray);
  tools.querySelector("#ref").after(toolbar);
  const pick = action(toolbar,"",Paperclip,"添加附件",()=>add(picker));
  pick.id="addAttachment";
  const shot = action(toolbar,"",ScissorsSquareDashedBottom,"截取屏幕",()=>add(screenshot));
  shot.id="captureScreen";
  const dropzone=node(composer,"div","attachment-dropzone");
  dropzone.append(icon(Upload),"松开以添加到当前消息");
  dropzone.hidden=true;
  const pendingText = node(null,"span","attachment-loading");
  pendingText.setAttribute("role","status");
  pendingText.append(icon(LoaderCircle),"正在准备附件");
  async function picker(scope,remaining,remainingBytes) {
    return request(scope,"pick",{limit:remaining,remainingBytes});
  }
  async function screenshot(scope) {
    const item = await request(scope,"capture");
    return item ? [item] : [];
  }
  function importFiles(entries) {
    return async(scope,remaining,remainingBytes)=>{
      if (entries.length>remaining) throw Error("每条消息最多添加 8 个附件");
      if (entries.some(file=>file.size>maxFile)) throw Error("单个附件不能超过 512 MB");
      if (total(entries)>remainingBytes) throw Error("本次附件总大小不能超过 1 GB");
      const items=[];
      try {
        for (const file of entries) {
          const stored = await bridge.fromFile?.(scope,file);
          if (stored) items.push(stored);
          else {
            if (file.size>16*1024*1024) throw Error("剪贴板文件超过 16 MB，请直接选择原文件");
            items.push(await request(scope,"paste",{name:file.name||"粘贴的图片.png",bytes:new Uint8Array(await file.arrayBuffer())}));
          }
        }
        return items;
      } catch (e) { discard(scope,items); throw e; }
    };
  }
  async function add(load) {
    const id=key(),scope=active();
    if (!scope || busy()) return;
    const current=list(),remaining=limit-current.length;
    if (remaining<=0) return notice("每条消息最多添加 8 个附件");
    const operation={capture:load===screenshot};
    pending.set(id,operation);
    sync(); changed(id);
    try {
      const files=await load(scope,remaining,maxTotal-total(current));
      if (!files?.length) return;
      if (pending.get(id)!==operation) {discard(scope,files);return;}
      const data=draft(id);
      const merged=[...data.items,...files];
      if (data.items.length && data.root!==scope.root || merged.length>limit || total(merged)>maxTotal || !files.every(valid)) {
        discard(scope,files);
        throw Error("请检查附件，单条消息最多 8 个文件、总计 1 GB");
      }
      update(id,{...scope,items:merged});
    } catch (e) {complain(e);}
    finally {
      if (pending.get(id)===operation) pending.delete(id);
      changed(id);
      if (key()===id) {
        sync();
        if (!document.querySelector("dialog[open]")) brief.focus({preventScroll:true});
      }
    }
  }
  function chip(scope,id,item) {
    const row = node(tray,"div","attachment-chip");
    row.dataset.fileId=item.id;
    const open = node(row,media(item)?"button":"div","attachment-chip-main");
    if (isImage(item) && item.size<=16*1024*1024) preview(open,item,scope);
    else open.append(icon(documentIcon(item)));
    const info=node(open,"span","attachment-description");
    node(info,"strong",null,item.name);
    node(info,"small",null,size(item.size));
    open.title=item.name;
    if (media(item)) {
      open.type="button";
      open.setAttribute("aria-label","预览 "+item.name);
      open.onclick=()=>enlarge(item,scope);
    }
    action(row,"attachment-remove",X,"移除 "+item.name,()=>{
      const data=draft(id);
      update(id,{...scope,items:data.items.filter(file=>file.id!==item.id)});
      discard(scope,[item]);
      brief.focus({preventScroll:true});
    });
  }
  let signature;
  function sync() {
    const id=key(),scope=active(),items=list();
    const supported = enabled() && !!id;
    toolbar.hidden=!supported;
    const reason = !scope ? "附件仅支持本地工作区" : items.length>=limit ? "每条消息最多添加 8 个附件" : "";
    pick.disabled = shot.disabled = !!reason || busy();
    pick.title=reason || "添加附件 · 也可拖放文件或粘贴图片";
    shot.title=reason || "截取屏幕";
    tray.hidden = !scope || !items.length && !pending.has(id);
    const next=JSON.stringify([id,scope?.root,pending.has(id),items.map(file=>file.id)]);
    if (signature===next) return;
    const previous=signature && JSON.parse(signature);
    signature=next;
    tray.replaceChildren();
    if (tray.hidden) return;
    for (const item of items) chip(scope,id,item);
    if (pending.has(id)) tray.append(pendingText);
    if (id===previous?.[0] && (pending.has(id) || previous[2] || previous[3].length<items.length))
      requestAnimationFrame(()=>{if (signature===next) tray.scrollLeft=tray.scrollWidth;});
  }
  brief.addEventListener("paste",e=>{
    const files = [...(e.clipboardData?.files||[])];
    if (!files.length) return;
    e.preventDefault();
    if (!active()) return notice("附件仅支持本地聊天");
    void add(importFiles(files));
  },true);
  const team=brief.closest("#team");
  const hasFiles=e=>e.dataTransfer?.types.includes("Files");
  team.addEventListener("dragover",e=>{
    if (!hasFiles(e)) return;
    e.preventDefault();
    const accept = active() && !busy() && !composer.hidden && list().length<limit;
    e.dataTransfer.dropEffect=accept?"copy":"none";
    dropzone.hidden=!accept;
  });
  team.addEventListener("dragleave",e=>{
    if (!team.contains(e.relatedTarget)) dropzone.hidden=true;
  });
  team.addEventListener("drop",e=>{
    dropzone.hidden=true;
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (!active() || composer.hidden) return notice("附件仅支持本地聊天");
    void add(importFiles([...e.dataTransfer.files]));
  });
  window.addEventListener("blur",()=>{dropzone.hidden=true;});
  sync();
  return Object.assign(api,{sync});
}

