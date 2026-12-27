const { contextBridge, ipcRenderer: ipc, webUtils } = require("electron");
let id = 0;
const prefix=Date.now().toString(36)+"-"+Math.random().toString(36).slice(2)+"-";
const nextKey=()=>prefix+(++id);
const sessions = new Map();
ipc.on("output", (_, key, data) => {
  sessions.get(key)?.(data);
  if (data === null) sessions.delete(key);
});
contextBridge.exposeInMainWorld("uwa", {
  mac: process.platform === "darwin",
  windowControls: {
    minimize: () => ipc.invoke("windowControl", "minimize"),
    toggleMaximize: () => ipc.invoke("windowControl", "toggleMaximize"),
    close: () => ipc.invoke("windowControl", "close"),
    getCloseBehavior: () => ipc.invoke("closeBehavior"),
    setCloseBehavior: value => ipc.invoke("closeBehavior", value),
    onExitRequest: fn => ipc.on("confirm-exit", async () => {
      let approved = false;
      try { approved = (await fn()) === true; }
      finally { ipc.send("confirm-exit-result", approved); }
    }),
    state: () => ipc.invoke("windowState"),
    setBrandBounds: bounds => ipc.send("brand-bounds", bounds),
    onBrandHover: fn => ipc.on("brand-hover", (_, active) => fn(active)),
    onState: (fn) => ipc.on("window-state", (_, state) => fn(state)),
  },
  desktopInfo: () => ipc.invoke("desktopInfo"),
  initialTask: () => ipc.invoke("initialTask"),
  setGitMenuVisible: (visible) => ipc.invoke("gitMenu", visible),
  hosts: () => ipc.invoke("hosts"),
  saveHost: (q) => ipc.invoke("saveHost", q),
  keyPath: () => ipc.invoke("keyPath"),
  request: (q) => ipc.invoke("request", q),
  mobile: (method, data) => ipc.invoke("mobile", method, data),
  preview: {
    request: q => ipc.invoke("preview", q),
    onState: fn => {
      const cb = (_, data) => fn(data);
      ipc.on("preview:state", cb);
      return () => ipc.off("preview:state", cb);
    },
  },
  attachments: {
    request:q=>ipc.invoke("attachments",q),
    fromFile:(scope,file)=>ipc.invoke("attachment-import",scope,webUtils.getPathForFile(file)),
  },
  createProject: (data) => ipc.invoke("createProject", data),
  pick: () => ipc.invoke("pick"),
  workspace: () => ipc.invoke("workspace"),
  onAction: (fn) => ipc.on("action", (_, a) => fn(a)),
  open(q, fn) {
    const key = nextKey();
    sessions.set(key, fn);
    ipc.send("open", key, q);
    return key;
  },
  resume(taskId,cursor,fn) {
    const key=nextKey();sessions.set(key,fn);ipc.send("resume",key,{id:taskId,cursor});return key;
  },
  send: (key, data) => ipc.send("input", key, data),
  cancel: (key) => ipc.send("stop",key),
  close(key) {
    sessions.delete(key);
    ipc.send("stop", key);
  },
});
