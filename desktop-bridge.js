import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";

// Rust Result<Value, String> rejects with the string itself in Tauri.
// Match Electron's Error contract without hiding the underlying failure.
export async function invoke(command, args) {
  try {
    return await tauriInvoke(command, args);
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error(typeof error?.message === "string" ? error.message : String(error ?? "桌面调用失败"));
  }
}

if (!window.uwa && window.__TAURI_INTERNALS__) {
  const backend = (method, data = null) => invoke("backend", { method, data });
  const sessions = new Map();
  const nextKey = () => crypto.randomUUID();
  const output = listen("backend-output", ({ payload: { key, value } }) => {
    const session = sessions.get(key);
    if (value === null) sessions.delete(key);
    session?.callback(value);
  });
  function fail(key, error) {
    const session = sessions.get(key);
    if (!session) return;
    sessions.delete(key);
    session.callback(session.bot ? { done: true, error: String(error), state: "unknown" } : String(error));
    session.callback(null);
  }
  listen("backend-stopped", () => {
    for (const key of sessions.keys()) fail(key, "桌面后台已断开");
  });
  window.uwa = {
    mac: /Mac/.test(navigator.platform),
    desktopInfo: () => invoke("desktop_info"),
    hosts: () => backend("hosts"),
    saveHost: (data) => backend("saveHost", data),
    request: (data) => backend("request", data),
    mobile: (method, data) => backend("mobile", { method, data }),
    pick: () => invoke("select_path", { purpose: "folder" }),
    keyPath: () => invoke("select_path", { purpose: "key" }),
    workspace: () => invoke("workspace"),
    async createProject(data) {
      const folder = await invoke("select_path", { purpose: "project" });
      return folder && backend("createProject", { folder, data });
    },
    onAction() {},
    open(data, callback) {
      const key = nextKey();
      const ready = output.then(() => backend("open", { key, data }));
      sessions.set(key, { callback, ready, bot: data.bot });
      ready.catch((error) => fail(key, error));
      return key;
    },
    resume(id,cursor,callback) {
      const key=nextKey();
      const ready=output.then(()=>backend("resume",{key,id,cursor}));
      sessions.set(key,{callback,ready,bot:true});
      ready.catch(error=>fail(key,error));
      return key;
    },
    send(key, data) {
      sessions.get(key)?.ready.then(() => backend("input", { key, data })).catch(error => fail(key, error));
    },
    cancel(key) {
      sessions.get(key)?.ready.then(() => backend("stop", { key })).catch(error=>fail(key,error));
    },
    close(key) {
      const session = sessions.get(key);
      sessions.delete(key);
      session?.ready.then(() => backend("stop", { key })).catch(console.error);
    },
  };
  document.body.classList.add("tauri");
  if (window.uwa.mac) {
    document.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || event.target.closest("button, select, input, [popover], #location")) return;
      if (!event.target.closest("body > .window-chrome, main > header, .starting main")) return;
      if (event.target.closest("#panes, footer")) return;
      const windowHandle = getCurrentWindow();
      const action = event.detail === 2 ? windowHandle.toggleMaximize() : windowHandle.startDragging();
      action.catch(console.error);
    });
  }
}
