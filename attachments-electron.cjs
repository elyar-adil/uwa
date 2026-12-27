// Electron-only transport. The chat renderer receives scoped media grants,
// never filesystem paths or a general read primitive.
const { protocol, dialog } = require("electron");
const { randomBytes } = require("node:crypto");
const { lstat } = require("node:fs/promises");
const { Readable } = require("node:stream");
const { desktopCapture, cropRect } = require("./capture-electron.cjs");
const library = require("./attachments.cjs");

const scheme = "uwa-media";
const token = () => randomBytes(24).toString("hex");
const mediaURL = key => scheme + "://local/" + key;
const readable = error => {
  if (/^[\u3400-\u9fff]/.test(error?.message)) return error;
  return Error("无法读取或保存附件，请检查文件、磁盘空间和访问权限");
};
function registerScheme() {
  protocol.registerSchemesAsPrivileged([{
    scheme, privileges:{standard:true,secure:true,stream:true},
  }]);
}
function install({handle,window}) {
  const grants = new Map(), byReceipt = new Map();
  let capture, frame, generation = 0;
  function reset() {
    generation++;
    capture?.abort();
    grants.clear();
    byReceipt.clear();
  }
  function bind(win) {
    if (frame === win.webContents) return;
    reset();
    frame = win.webContents;
    frame.once("destroyed",reset);
    frame.on("did-start-navigation",(_e,_url,sameDocument,mainFrame) => {
      if (mainFrame && !sameDocument) reset();
    });
  }
  protocol.handle(scheme,async request => {
    try {
      const url = new URL(request.url);
      if (url.origin === "" || url.host !== "local" || url.username || url.password ||
          url.search || url.hash || !/^\/[a-f0-9]{48}$/.test(url.pathname) ||
          !["HEAD","GET"].includes(request.method)) return new Response(null,{status:404});
      const key = url.pathname.slice(1);
      const grant = grants.get(key);
      if (!grant) return new Response(null,{status:404});
      const {status,headers,body} = await library.openStream(grant.scope,grant.id,{
        range:request.headers.get("range"),method:request.method,
      });
      if (body) {
        const abort = () => body.destroy();
        request.signal.addEventListener("abort",abort,{once:true});
        body.once("close",()=>request.signal.removeEventListener("abort",abort));
        if (request.signal.aborted) body.destroy();
      }
      // Node defaults to counting chunks in a web stream. Use bytes here so
      // a paused or seeking video cannot enqueue an entire large file.
      const stream = body && Readable.toWeb(body,{
        strategy:{highWaterMark:256*1024,size:chunk=>chunk.byteLength},
      });
      return new Response(stream,{status,headers});
    } catch { return new Response(null,{status:404}); }
  });

  async function takeScreenshot(win,scope) {
    if (capture) throw Error("正在截取屏幕");
    const epoch=generation;
    const control=capture=new AbortController();
    try {
      const png=await desktopCapture(win,control.signal);
      if (!png || generation!==epoch) return null;
      const item=await library.importStream(scope,{
        name:"截图-"+new Date().toISOString().replace(/\D/g,"").slice(0,14)+".png",
        size:png.length,stream:Readable.from([png]),source:"screenshot",
      });
      if (generation===epoch) return item;
      await library.discardDraft(scope,item.id);
      return null;
    } finally {
      if (capture===control) capture=null;
    }
  }
  const guard = fn => async (...args) => {
    try {
      const win = window();
      if (!win || win.isDestroyed()) throw Error("窗口已关闭");
      bind(win);
      return await fn(win,...args);
    } catch (error) { throw readable(error); }
  };
  function context(scope) {
    if (!scope || scope.target || typeof scope.root !== "string" || !scope.root)
      throw Error("附件仅支持本地工作区");
    return {root:scope.root};
  }
  // The preload derives this path exclusively from a native File through
  // webUtils.getPathForFile. Do not merge it into the request dispatcher.
  handle("attachment-import",guard(async (_win,scope,source) =>
    source ? library.importFile(context(scope),source,"drop") : null));
  handle("attachments",guard(async (win,q) => {
    const scope = context(q.scope);
    const {op,id} = q;
    switch (op) {
      case "pick": {
        const result = await dialog.showOpenDialog(win,{
          title:"添加附件",buttonLabel:"添加",properties:["openFile","multiSelections"],
        });
        if (result.canceled) return [];
        const limit = Number.isInteger(q.limit) ? Math.min(library.MAX_FILES,q.limit) : library.MAX_FILES;
        if (result.filePaths.length > limit) throw Error("每条消息最多添加 8 个附件");
        const files = [];
        let remaining = Number.isSafeInteger(q.remainingBytes) && q.remainingBytes>=0 ?
          Math.min(library.MAX_TOTAL_BYTES,q.remainingBytes) : library.MAX_TOTAL_BYTES;
        // Check the entire selection before copying a potentially large
        // first item. importFile still rechecks each file on the open handle.
        const stats=await Promise.all(result.filePaths.map(file=>lstat(file)));
        if (stats.some(st=>st.size>library.MAX_BYTES)) throw Error("单个附件不能超过 512 MB");
        if (stats.reduce((bytes,st)=>bytes+st.size,0)>remaining) throw Error("本次附件总大小不能超过 1 GB");
        try {
          for (const file of result.filePaths) {
            const item = await library.importFile(scope,file,"picker",remaining);
            files.push(item);
            remaining -= item.size;
          }
        } catch (e) {
          await Promise.allSettled(files.map(item=>library.discardDraft(scope,item.id)));
          throw e;
        }
        return files;
      }
      case "paste": {
        if (!(q.bytes instanceof Uint8Array) || q.bytes.byteLength > 16*1024*1024)
          throw Error("剪贴板文件超过 16 MB，请直接选择原文件");
        return library.importStream(scope,{
          name:q.name,size:q.bytes.byteLength,stream:Readable.from([q.bytes]),source:"paste",
        });
      }
      case "capture": return takeScreenshot(win,scope);
      case "media": {
        const item = await library.metadata(scope,id);
        if (!item.type.startsWith("image/") && item.type !== "video/mp4") throw Error("此附件不支持预览");
        let key = byReceipt.get(id);
        if (!key) {
          key = token();
          byReceipt.set(id,key);
          grants.set(key,{scope,id});
        }
        return mediaURL(key);
      }
      case "save": {
        const item = await library.metadata(scope,id);
        const result = await dialog.showSaveDialog(win,{
          title:"保存附件",defaultPath:item.name,buttonLabel:"保存",
          properties:["showOverwriteConfirmation","createDirectory"],
        });
        if (result.canceled || !result.filePath) return false;
        await library.saveAs(scope,id,result.filePath);
        return true;
      }
      case "publish": return library.publish(scope,id);
      case "discard": {
        const removed = await library.discardDraft(scope,id);
        if (removed) { grants.delete(byReceipt.get(id)); byReceipt.delete(id); }
        return removed;
      }
      default: throw Error("不支持的附件操作");
    }
  }));
}

module.exports = {registerScheme,install,cropRect};

