// Shared by the zero-network Pages launcher and the same-origin phone client.
// Pairing details stay in memory. Never store or forward them as query strings.
const paths={
  camera:"M9 6l1.5-2h3L15 6h4a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2z M16 13a4 4 0 11-8 0a4 4 0 018 0",
  scan:"M8 4H5a1 1 0 00-1 1v3m12-4h3a1 1 0 011 1v3M4 16v3a1 1 0 001 1h3m12-4v3a1 1 0 01-1 1h-3M3 12h18",
  link:"M10 13a5 5 0 007.5.5l2-2a5 5 0 00-7-7l-1.2 1.2 M14 11a5 5 0 00-7.5-.5l-2 2a5 5 0 007 7l1.2-1.2",
  chat:"M20 15a3 3 0 01-3 3H9l-6 3V7a3 3 0 013-3h11a3 3 0 013 3z M8 10h8m-8 4h4",
  tasks:"M10 6h10M10 12h10M10 18h10M3 6l1.4 1.5L7 4.5M3 12l1.4 1.5L7 10.5M3 18l1.4 1.5L7 16.5",
  calendar:"M7 3v4m10-4v4M3 10h18M5 5h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2 M8 14h.1m4 0h.1m4 0h.1m-8 3h.1m4 0h.1",
  close:"M6 6l12 12M6 18L18 6",
  more:"M5 12h.1M12 12h.1M19 12h.1",
  send:"M12 20V4M5 11l7-7 7 7",
  back:"M15 5l-7 7 7 7",
  forward:"M9 5l7 7-7 7",
  stop:"M7 5h10a2 2 0 012 2v10a2 2 0 01-2 2H7a2 2 0 01-2-2V7a2 2 0 012-2z",
  search:"M17 10.5a6.5 6.5 0 11-13 0a6.5 6.5 0 0113 0M15.5 15.5l5 5",
  down:"M12 4v16M5 13l7 7 7-7",
  install:"M12 15V3M7 8l5-5 5 5M5 10H4a1 1 0 00-1 1v9a1 1 0 001 1h16a1 1 0 001-1v-9a1 1 0 00-1-1h-1",
  shield:"M12 3l8 3v6q0 6-8 9-8-3-8-9V6zM8.5 12l2.2 2.2 4.8-5",
  clip:"M21 10l-9.5 9.5a5.5 5.5 0 01-7.8-7.8l9.5-9.5a3.8 3.8 0 015.4 5.4L9 17.2a2 2 0 01-2.8-2.8l8-8",
  file:"M6 3h8l5 5v13H6a1 1 0 01-1-1V4a1 1 0 011-1M14 3v6h5M9 13h6M9 17h4",
  check:"M4 12l5 5L20 6",
  retry:"M20 8a9 9 0 10.2 7m-.2-12v5h-5",
  time:"M21 12a9 9 0 11-18 0a9 9 0 0118 0M12 7v5l3 2",
  help:"M21 12a9 9 0 11-18 0a9 9 0 0118 0M9.5 9a2.5 2.5 0 115 0c0 2-2.5 2.5-2.5 4.5M12 17h.01",
  play:"M7 4l13 8-13 8z",
};
const ns="http://www.w3.org/2000/svg";
export function icon(name) {
  const svg=document.createElementNS(ns,"svg");
  for (const [k,v] of Object.entries({viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",
      "stroke-width":name==="more"?3:1.8,"stroke-linecap":"round","stroke-linejoin":"round","aria-hidden":"true"}))
    svg.setAttribute(k,v);
  const path=document.createElementNS(ns,"path");
  path.setAttribute("d",paths[name]||paths.help);
  svg.append(path);
  return svg;
}
export const $=s=>document.querySelector(s);
export function el(parent,tag,cls="",content="") {
  const node=document.createElement(tag);
  if (cls) node.className=cls;
  if (content) node.textContent=content;
  parent?.append(node);
  return node;
}
export function button(parent,cls,symbol,label,handler) {
  const b=el(parent,"button",cls,label);b.type="button";
  if (symbol) b.prepend(icon(symbol));
  b.onclick=handler;
  return b;
}
let toastTimer;
export function toast(text) {
  const box=$("#toast");
  box.textContent=text;
  box.hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>box.hidden=true,3800);
}
export function dialog(title) {
  const panel=el(document.body,"dialog","sheet");
  const head=el(panel,"header");
  el(head,"h2","",title);
  button(head,"icon","close","",()=>panel.close()).setAttribute("aria-label","关闭");
  panel.addEventListener("close",()=>panel.remove(),{once:true});
  panel.showModal();
  return panel;
}
let installEvent;
window.addEventListener("beforeinstallprompt",e=>{
  e.preventDefault();
  installEvent=e;
});
export function installHelp(temporary=false) {
  const panel=dialog("添加到主屏幕");
  el(panel,"p","",temporary ?
    "这是临时地址。关闭电脑连接后，此图标将失效。长期开启可在电脑上配置固定 HTTPS 地址。" :
    "安装后，轻点手机上的 Uwa 图标即可打开。电脑需要保持在线。");
  el(panel,"h3","","iPhone 或 iPad");
  el(panel,"p","","用 Safari 打开，轻点「分享」，选择「添加到主屏幕」。如果有「作为网页 App 打开」选项，请保持开启。");
  el(panel,"h3","","Android");
  el(panel,"p","","用 Chrome 打开，轻点菜单，选择「安装应用」或「添加到主屏幕」。");
  if (!document.documentElement.hasAttribute("data-launcher"))
    el(panel,"p","hint","如果安装后未保留登录状态，请在电脑上生成新的配对码，在此页面输入即可。");
  if (installEvent) button(panel,"primary","install","安装 Uwa",async()=>{
    const event=installEvent;installEvent=null;
    panel.close();
    if (event) await event.prompt();
  });
}
export const standalone=()=>navigator.standalone===true || matchMedia("(display-mode: standalone)").matches;

function linkValue(input) {
  let url;
  try { url=new URL(input.trim()); } catch {}
  if (!url || url.protocol!=="https:" || url.username || url.password || url.pathname!=="/" ||
      url.search || !url.host.includes(".") || !/^#uwa=[A-Za-z0-9_-]{43}$/.test(url.hash))
    throw Error("请使用「设置 → 手机连接」生成的完整配对链接");
  return url;
}
async function decodeVideo(video) {
  const canvas=document.createElement("canvas");
  const ctx=canvas.getContext("2d",{willReadFrequently:true});
  const width=Math.min(video.videoWidth,video.videoHeight,760);
  if (!width) return;
  canvas.width=canvas.height=width;
  const edge=Math.min(video.videoWidth,video.videoHeight);
  ctx.drawImage(video,(video.videoWidth-edge)/2,(video.videoHeight-edge)/2,edge,edge,0,0,width,width);
  const pixels=ctx.getImageData(0,0,width,width);
  return window.jsQR(pixels.data,width,width,{inversionAttempts:"dontInvert"})?.data;
}

async function scan(onLink) {
  const panel=dialog("扫描电脑上的二维码");
  const video=el(panel,"video","scanner");
  video.autoplay=video.muted=video.playsInline=true;
  const hint=el(panel,"p","hint","正在打开相机…");
  let stream, timer, alive=true;
  function cleanup() {
    clearTimeout(timer);
    alive=false;
    stream?.getTracks().forEach(track=>track.stop());
    video.srcObject=null;
  }
  function leave() {cleanup();if (panel.open) panel.close();}
  panel.addEventListener("close",cleanup,{once:true});
  window.addEventListener("pagehide",leave,{once:true});
  panel.addEventListener("close",()=>window.removeEventListener("pagehide",leave),{once:true});
  try {
    stream=await navigator.mediaDevices.getUserMedia({audio:false,
      video:{facingMode:{ideal:"environment"},width:{ideal:1280},height:{ideal:960}}});
    if (!alive || !panel.open) return cleanup();
    video.srcObject=stream;await video.play();
    let decode;
    if ("BarcodeDetector" in window) {
      try {
        const detector=new BarcodeDetector({formats:["qr_code"]});
        decode=async()=> (await detector.detect(video))[0]?.rawValue;
      } catch {}
    }
    if (!decode) {
      await import("./vendor/jsQR.js");
      decode=()=>decodeVideo(video);
    }
    hint.textContent="将二维码放在画面中央。相机画面只在本机处理。";
    async function frame() {
      if (!alive) return;
      let result;
      try { result=await decode(); } catch {}
      if (!alive) return;
      if (result) {
        try { const parsed=linkValue(result); leave(); onLink(parsed); return; }
        catch { hint.textContent="没有识别到 Uwa 配对码，请对准电脑上的二维码。"; }
      }
      timer=setTimeout(frame,220);
    }
    timer=setTimeout(frame,120);
  } catch {
    cleanup();video.hidden=true;
    hint.textContent="无法使用相机。请用系统相机扫描，或粘贴电脑上的一次性配对链接。";
  }
}

export function connect({message="",pair}={}) {
  const launcher=!pair;
  const panel=$("#pair");panel.replaceChildren();panel.hidden=false;
  const card=el(panel,"div","connect-card");
  const brand=el(card,"div","brand");
  const img=el(brand,"img");img.src="./icon-192.png"; img.alt="";img.width=img.height=35;
  el(brand,"strong","","Uwa");
  const display=el(card,"div","pair-illustration");
  display.setAttribute("aria-hidden","true");
  const screen=el(display,"div","screen");
  el(screen,"div","screen-bar").append(el(null,"i"),el(null,"i"),el(null,"i"));
  for (let i=0;i<3;i++) el(screen,"div","screen-line").append(el(null,"i"),el(null,"b"));
  const phone=el(display,"div","mini-phone");phone.append(icon("check"));
  el(card,"h1","","连接电脑");
  el(card,"p","lead","打开电脑版 Uwa 的「设置 → 手机连接」，开启连接后扫描二维码。");
  const error=el(card,"div","pair-error",message);
  error.setAttribute("role","alert");
  const actions=el(card,"div","pair-actions");
  const go=async url=>{
    if (pair && url.origin===location.origin) return submit(url.hash.slice(5));
    const confirm=dialog("连接此工作台？");
    el(confirm,"p","","请确认下面的地址与电脑上显示的完全一致。");
    el(confirm,"div","domain",url.host);
    button(confirm,"primary","link","前往连接",()=>{
      confirm.close();
      location.replace(url.href);
    });
  };
  const canScan=!!navigator.mediaDevices?.getUserMedia;
  if (canScan) button(actions,"primary","scan","扫描二维码",()=>scan(go));
  const form=el(actions,"form","pair-form");
  const code=el(form,"input");
  code.type=launcher?"url":"text";
  code.placeholder=launcher?"粘贴电脑上的配对链接":"输入 10 位配对码";
  code.setAttribute("aria-label",code.placeholder);
  code.autocomplete="off";code.autocapitalize="off";code.spellcheck=false;
  code.inputMode=launcher?"url":"numeric";
  code.maxLength=launcher ? 480 : 12;
  const next=el(form,"button","icon","连接");next.type="submit";
  const submit=async token=>{
    if (next.disabled) return;
    next.disabled=code.disabled=true;
    try {
      await pair(token);
    } catch (err) {error.textContent=err.message || "配对失败，请再次尝试"; }
    finally {next.disabled=code.disabled=false;}
  };
  form.onsubmit=e=>{
    e.preventDefault();error.textContent="";
    try {
      if (launcher) return void go(linkValue(code.value));
      const token=code.value.replace(/\s/g,"");
      if (!/^\d{10}$/.test(token)) throw Error("请输入电脑上的 10 位配对码");
      void submit(token);
    } catch (err) {error.textContent=err.message;}
  };
  if (!canScan) el(card,"p","hint","也可用手机系统相机直接扫描电脑上的二维码。");
  const foot=el(card,"div","pair-foot");
  if (!standalone()) button(foot,"plain","install","添加到主屏幕",()=>installHelp(!launcher && location.hostname.endsWith(".trycloudflare.com")));
  const note=el(foot,"small");
  note.append(icon("shield"),launcher?"此页面仅帮助连接，不接收会话或配对内容。":"配对码两分钟内有效，仅可使用一次。");
  const licence=el(foot,"a","","扫码组件许可");licence.href="./vendor/jsQR-LICENSE.txt";
  licence.target="_blank";licence.rel="noopener";
}
if (document.documentElement.hasAttribute("data-launcher")) connect();
