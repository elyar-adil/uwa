import { registerPlugin } from "./plugins.js";
import "./preview.css";

// Keep the browser and the server manager off the normal chat startup path.
export function installPreview(options) {
  const bridge=window.uwa.preview;
  const browser=document.getElementById("openBrowser");
  const ports=document.getElementById("forward");
  if (!bridge) return {sync(){},open(){},manage(){}};
  let ui, loading;
  const plugin=registerPlugin({
    id:"live-view", icon:"network",name:"Live View 和端口转发",
    description:"预览项目中的静态网页并在保存时自动刷新，或将已连接的 SSH 端口转发到本机。关闭插件会停止所有预览服务和端口转发。",
    apply(enabled) {
      const setting=document.getElementById("plugin-live-view");
      if (setting) setting.checked=enabled;
      if (!enabled && ui) ui.disable();
      sync(options.project(),enabled);
    },
  });
  function sync(p,enabled=plugin.enabled) {
    if (browser) browser.hidden=false;
    ports.hidden=!p || (!p.target && !enabled);
    const label=p?.target?"SSH 端口转发":"Live View";
    ports.title=label;
    ports.setAttribute("aria-label",label);
    ui?.sync();
  }
  async function invoke(action,arg) {
    try {
      await options.ensureWorkspace();
      if (!options.project()) return;
      loading ??= import("./preview-ui.js").catch(e=>{loading=null;throw e;});
      const {createPreviewUI}=await loading;
      ui ??= createPreviewUI({...options,bridge,plugin});
      await ui[action](arg);
    } catch(error) { options.notice(error); }
  }
  const open=url=>invoke("open",url);
  const manage=()=>invoke("manage");
  if (browser) browser.onclick=()=>open();
  ports.onclick=manage;
  return {sync,open,manage};
}
