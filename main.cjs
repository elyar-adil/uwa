const { app, BrowserWindow, Menu, Tray, nativeImage, dialog, ipcMain } = require("electron");
const path = require("node:path"),
  fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { launch, request, spawnTerminal } = require("./backend.cjs");
const attachmentUI = require("./attachments-electron.cjs");
const preview = require("./preview-electron.cjs");
attachmentUI.registerScheme();
const entry = path.join(__dirname, "dist", "index.html");
const mac = process.platform === "darwin";
const legacyData = path.join(app.getPath("appData"), "Orbit");
if (fs.existsSync(legacyData)) app.setPath("userData", legacyData);
app.setName("Uwa");
let win;
let tray, quitting = false, confirmingExit = false, exitApproved = false;
const behaviorFile = path.join(app.getPath("userData"), "close-behavior");
let closeBehavior = "quit";
try {
  if (fs.readFileSync(behaviorFile, "utf8") === "tray") closeBehavior = "tray";
} catch (error) { if (error.code !== "ENOENT") console.warn("Cannot read window preference"); }
function showWindow() {
  if (!win) return create();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
function ensureTray() {
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(__dirname,
    app.isPackaged ? "tray.png" : "src-tauri/icons/icon.png"));
  if (icon.isEmpty()) throw Error("托盘图标不可用");
  tray = new Tray(icon.resize({ width: mac ? 18 : 24 }));
  tray.setToolTip("Uwa");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "打开 Uwa", click: showWindow },
    { type: "separator" },
    { label: "退出 Uwa", click: () => app.quit() },
  ]));
  tray.on("click", showWindow);
}
app.on("before-quit", () => { quitting = true; });
let mobile;
app.on("will-quit", () => { mobile?.shutdown(); tray?.destroy(); });
const sessions = new Map();
function trusted(e) {
  return (
    win &&
    !win.isDestroyed() &&
    e.sender === win.webContents &&
    e.senderFrame === win.webContents.mainFrame &&
    e.senderFrame.url === pathToFileURL(entry).href
  );
}
function handle(name, fn) {
  ipcMain.handle(name, (e, ...args) => {
    if (!trusted(e)) throw Error("Invalid sender");
    return fn(...args);
  });
}
handle("request", async q => {
  const result = await request(q);
  if (q.op === "info") preview.rememberProject(q,result);
  return result;
});
handle("mobile", (method, data) => (mobile ||= require("./mobile.cjs")).desktop(method, data));
// Electron ignores DOM pointer events over native titlebar drag regions.
// Check just the visible focused window, and publish only enter/leave edges.
let brandBounds,brandTimer,brandActive=false;
function brandHover(active) {
  if (brandActive===active)return;
  brandActive=active;
  if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send("brand-hover",active);
}
function observeBrand() {
  clearTimeout(brandTimer);
  if(!brandBounds || !win || win.isDestroyed() || !win.isFocused() || !win.isVisible() || win.isMinimized())
    return brandHover(false);
  const cursor=require("electron").screen.getCursorScreenPoint();
  const bounds=win.getContentBounds(), zoom=win.webContents.getZoomFactor();
  const x=(cursor.x-bounds.x)/zoom, y=(cursor.y-bounds.y)/zoom;
  const rect=brandBounds;
  brandHover(x>=rect.x && x<rect.x+rect.width && y>=rect.y && y<rect.y+rect.height);
  brandTimer=setTimeout(observeBrand, y>=-20 && y<=80 ? 48 : 240);
  brandTimer.unref();
}
ipcMain.on("brand-bounds",(e,rect)=>{
  if (!trusted(e) || !rect || !["x","y","width","height"].every(k=>Number.isFinite(rect[k])) ||
      rect.x<0 || rect.x>240 || rect.y<0 || rect.y>60 || rect.width>125 || rect.height>60)return;
  brandBounds=rect;
  observeBrand();
});
handle("closeBehavior", value => {
  if (value === undefined) return closeBehavior;
  if (!["quit", "tray"].includes(value)) throw Error("Invalid close behavior");
  if (value === "tray") ensureTray();
  fs.writeFileSync(behaviorFile + ".tmp", value, {mode: 0o600});
  fs.renameSync(behaviorFile + ".tmp", behaviorFile);
  closeBehavior = value;
  if (value === "quit") { tray?.destroy(); tray = null; }
  return value;
});
ipcMain.on("confirm-exit-result", (event, approved) => {
  if (!trusted(event) || !confirmingExit) return;
  confirmingExit = false;
  if (approved === true) {
    exitApproved = true;
    app.quit();
  } else quitting = false;
});
handle("desktopInfo", () => ({platform:process.platform,arch:process.arch}));
// Only resolve existing local owner tasks. Never accept a path, prompt or
// provider session from a deep link. Reloading keeps the user's current tab.
let initialTask=app.commandLine.getSwitchValue("uwa-task");
handle("initialTask",()=>{
  const id=initialTask;
  initialTask="";
  if(!id)return null;
  if(!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id))return {unavailable:true};
  try {
    const {service}=require("./service.cjs");
    const t=service("task.get",{id});
    if(t.target || !["cli","desktop","schedule"].includes(t.origin))return {unavailable:true};
    const primary=service("primary.verify",{id:t.sessionId,botId:t.botId,root:t.root});
    if(primary.root!==t.root)return {unavailable:true};
    return {taskId:t.id,sessionId:primary.id,botId:t.botId,root:primary.root,section:"user"};
  } catch { return {unavailable:true}; }
});
handle("windowState", () => ({
  maximized: !!win?.isMaximized(),
  fullScreen: !!win?.isFullScreen(),
}));
handle("windowControl", (action) => {
  if (!win) throw Error("Window unavailable");
  if (action === "minimize") win.minimize();
  else if (action === "toggleMaximize") {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  } else if (action === "close") {
    win.close();
    return null;
  } else throw Error("Invalid window action");
  return { maximized: win.isMaximized(), fullScreen: win.isFullScreen() };
});
handle("createProject", async (data) => {
  const selection = await dialog.showOpenDialog(win, {
    title: "选择项目的上级文件夹",
    buttonLabel: "在此创建",
    properties: ["openDirectory", "createDirectory"],
  });
  if (selection.canceled || !selection.filePaths.length) return null;
  return require("./projects.cjs").createProject(selection.filePaths[0], data);
});
handle("workspace", () => {
  const root = path.join(app.getPath("home"), ".uwa", "workspace");
  fs.mkdirSync(root, { recursive: true });
  return root;
});
handle(
  "pick",
  async () =>
    (
      await dialog.showOpenDialog(win, {
        properties: ["openDirectory", "createDirectory"],
      })
    ).filePaths[0],
);
ipcMain.on("open", (e, id, q) => {
  if (!trusted(e) || sessions.has(id)) return;
  const send = (data) => {
    if (!e.sender.isDestroyed()) e.sender.send("output", id, data);
  };
  try {
    if (q.bot) {
      const runner = q.target ? (data, output) => require("./service.cjs").trackedRun(data, output, require("./bots.cjs").runBot) : require("./daemon-client.cjs").open;
      const child = runner(q, (event) => {
        if (sessions.get(id) !== child) return;
        send(event);
        if (event.done) {
          sessions.delete(id);
          send(null);
        }
      });
      sessions.set(id, child);
      return;
    }
    const t = launch(q, send);
    sessions.set(id, t);
    t.onData(send);
    t.onExit(({ exitCode }) => {
      if (sessions.get(id) !== t) return;
      sessions.delete(id);
      send("\r\n[进程退出 " + exitCode + "]");
      send(null);
    });
  } catch (err) {
    send(q.bot ? { done: true, error: err.message } : err.message);
    send(null);
  }
});
ipcMain.on("resume", (e,id,data)=>{
  if(!trusted(e)||sessions.has(id))return;
  const session=require("./daemon-client.cjs").attach(data.id,data.cursor,event=>{
    if(sessions.get(id)!==session)return;
    if(!e.sender.isDestroyed())e.sender.send("output",id,event);
    if(event.done){sessions.delete(id);if(!e.sender.isDestroyed())e.sender.send("output",id,null);}
  });
  sessions.set(id,session);
});
ipcMain.on("input", (e, id, q) => {
  if (!trusted(e)) return;
  const t = sessions.get(id);
  if (typeof q.input === "string") t?.write?.(q.input);
  else if (q.cols > 0 && q.rows > 0) t?.resize?.(q.cols, q.rows);
});
function stop(id) {
  const t = sessions.get(id);
  if (!t?.trackedTask) sessions.delete(id);
  t?.kill();
}
ipcMain.on("stop", (e, id) => {
  if (trusted(e)) stop(id);
});
function create() {
  const smoke=app.commandLine.hasSwitch("uwa-smoke-test");
  win = new BrowserWindow({
    show:!smoke,
    width: 1360,
    height: 880,
    minWidth: 920,
    minHeight: 600,
    title: "Uwa",
    backgroundColor: "#161718",
    titleBarStyle: "hidden",
    autoHideMenuBar: true,
    ...(mac
      ? { trafficLightPosition: { x: 16, y: 19 }, titleBarOverlay: true }
      : {}),
    webPreferences: {
      backgroundThrottling:!smoke,
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const notifyWindowState = () => {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
      win.webContents.send("window-state", {
        maximized: win.isMaximized(),
        fullScreen: win.isFullScreen(),
      });
  };
  for (const event of ["focus","blur","hide","show","minimize","restore"]) win.on(event,observeBrand);
  for (const event of ["maximize", "unmaximize", "restore", "enter-full-screen", "leave-full-screen"])
    win.on(event, notifyWindowState);
  win.webContents.setWindowOpenHandler(({url})=>{
    if(url.startsWith("https://") || url.startsWith("http://"))require("electron").shell.openExternal(url);
    return {action:"deny"};
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.on("render-process-gone",()=>mobile?.shutdown());
  win.webContents.on("did-start-navigation",(_event,_url,inPlace,isMainFrame)=>{
    if(!isMainFrame || inPlace)return;
    mobile?.shutdown();
    for(const [id,session] of sessions){
      if(session.detach)session.detach();else session.kill();
      sessions.delete(id);
    }
  });
  win.on("close", e => {
    if (quitting || closeBehavior !== "tray") return;
    e.preventDefault();
    try { ensureTray(); win.hide(); }
    catch { win.webContents.send("action", "trayUnavailable"); }
  });
  win.webContents.on("will-prevent-unload", e => {
    if (exitApproved) return e.preventDefault();
    if (confirmingExit) return;
    confirmingExit = true;
    showWindow();
    win.webContents.send("confirm-exit");
  });
  win.on("closed", () => {
    mobile?.shutdown();
    clearTimeout(brandTimer);
    brandBounds=null;brandActive=false;
    for (const [id,session] of sessions) {
      if(session.detach){session.detach();sessions.delete(id);} else stop(id);
    }
    win = null;
  });
  if (app.commandLine.hasSwitch("uwa-smoke-test")) {
    const deadline = setTimeout(() => app.exit(2), 25000);
    win.webContents.once("did-finish-load", async () => {
      try {
        await win.webContents.executeJavaScript(`
          new Promise((resolve) => {
            const t = setInterval(() => {
              if (document.querySelector("#start:not([hidden]), #soloEngine, .role") && window.uwa) {
                clearInterval(t);
                resolve(true);
              }
            }, 100)
          })
        `);
        if (mac) {
          const controls = win.getWindowButtonPosition();
          const safe = await win.webContents.executeJavaScript(`
            (() => {
              const toggle = document.querySelector("#collapse");
              const logo = document.querySelector(".window-chrome .wordmark svg");
              const rect = el => { const r = el.getBoundingClientRect(); return [r.x,r.y,r.width,r.height]; };
              const before = rect(toggle), brand = rect(logo);
              toggle.focus();
              toggle.click();
              const unchanged = document.querySelector("#collapse") === toggle &&
                document.activeElement === toggle &&
                JSON.stringify(rect(toggle)) === JSON.stringify(before) &&
                JSON.stringify(rect(logo)) === JSON.stringify(brand) &&
                toggle.getAttribute("aria-expanded") === "false";
              toggle.click();
              return unchanged && toggle.getAttribute("aria-expanded") === "true" &&
                before[0] >= 92 && before[1] + before[3] / 2 === 26 &&
                brand[0] >= before[0] + 40 && brand[1] + brand[3] / 2 === 26 &&
                getComputedStyle(toggle).webkitAppRegion === "no-drag";
            })()
          `);
          if (!safe || controls?.x !== 16 || controls?.y !== 19)
            throw new Error("Window control layout failed");
        }
        const windows = process.platform === "win32";
        const pty = spawnTerminal(windows ? process.env.ComSpec : "/bin/echo",
          windows ? ["/d", "/c", "echo", "UwaPTY"] : ["UwaPTY"], {
          cwd: app.getPath("temp"),
        });
        let output = "";
        pty.onData((s) => (output += s));
        pty.onExit(({ exitCode }) => {
          clearTimeout(deadline);
          const ok = exitCode === 0 && output.includes("UwaPTY");
          console.log("Uwa smoke test", ok ? "passed" : "failed");
          app.exit(ok ? 0 : 1);
        });
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  }
  win.loadFile(entry);
}
function action(label, accelerator, key) {
  return {
    label,
    accelerator,
    click: () => win?.webContents.send("action", key),
  };
}
app.whenReady().then(() => {
  if (mac) {
    try {
      process.env.PATH = require("child_process")
        .execFileSync(
          process.env.SHELL || "/bin/zsh",
          ["-ilc", 'printf "%s" "$PATH"'],
          { encoding: "utf8", timeout: 4000 },
        )
        .trim()
        .split("\n")
        .pop();
    } catch {
      process.env.PATH += ":/opt/homebrew/bin:/usr/local/bin";
    }
  }
  installMenu(false);
  attachmentUI.install({handle,window:()=>win});
  preview.install({handle,window:()=>win});
  create();
  app.on("activate", showWindow);
});
handle("gitMenu", (visible) => installMenu(visible === true));
function installMenu(git) {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: "appMenu" }] : []),
      {
        label: "项目",
        submenu: [
          ...(git ? [
            action("新建本地仓库…", "CmdOrCtrl+Shift+N", "init"),
            action("克隆仓库…", undefined, "clone"),
          ] : []),
          action("打开文件夹…", "CmdOrCtrl+O", "folder"),
          action("快速打开…", "CmdOrCtrl+P", "palette"),
          action("查找功能…", "CmdOrCtrl+Shift+P", "commands"),
          action("SSH 远程连接…", "CmdOrCtrl+Shift+O", "ssh"),
          action("新建会话", "CmdOrCtrl+K", "new"),
          action("打开终端", "CmdOrCtrl+Shift+T", "shell"),
          { role: mac ? "close" : "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "视图",
        submenu: [
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "resetZoom" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
    ]),
  );
}
app.on("window-all-closed", () => {
  if (!mac || closeBehavior === "quit") app.quit();
});
const { hosts, saveHost } = require("./ssh.cjs");
handle("hosts", hosts);
handle("saveHost", saveHost);
handle(
  "keyPath",
  async () =>
    (
      await dialog.showOpenDialog(win, {
        title: "选择 SSH 私钥",
        defaultPath: path.join(app.getPath("home"), ".ssh"),
        properties: ["openFile", "showHiddenFiles"],
      })
    ).filePaths[0],
);
