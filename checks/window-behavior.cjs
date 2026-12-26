// npm run build && node checks/window-behavior.cjs
// Restart the real Electron app with a disposable OS home and desktop profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { setTimeout: pause } = require("node:timers/promises");

if (process.versions.electron) {
  desktop();
} else {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-window-"));
  const userData = path.join(root, "ui");
  fs.mkdirSync(userData);
  try {
    for (const phase of ["tray", "quit"]) {
      const env = {
        ...process.env, UWA_WINDOW_PHASE: phase, UWA_WINDOW_ROOT: root,
        HOME: root, USERPROFILE: root, APPDATA: root, LOCALAPPDATA: root,
        XDG_CONFIG_HOME: root, XDG_CACHE_HOME: root, UWA_STATE_DIR: path.join(root, "state"),
      };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawnSync(require("electron"), [__filename, "--user-data-dir=" + userData], {
        env, encoding: "utf8", windowsHide: true, timeout: 40000,
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, child.stderr + child.stdout);
      assert.ok(child.stdout.includes("PASS " + phase), child.stderr + child.stdout);
      assert.equal(fs.readFileSync(path.join(userData, "close-behavior"), "utf8"), phase);
    }
    console.log("PASS sidebar, terminal tab close, exit confirmation, tray restore, preference restart and direct quit");
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

function desktop() {
  const { app, Tray } = require("electron");
  const { UWA_WINDOW_ROOT: root, UWA_WINDOW_PHASE: phase } = process.env;
  if (!root || !["tray", "quit"].includes(phase))
    throw Error("Use node checks/window-behavior.cjs to isolate the app profile");
  app.setPath("home", root);
  app.setPath("appData", root);
  app.setPath("userData", path.join(root, "ui"));
  const workspace = path.join(root, ".uwa", "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  const note = path.join(workspace, "note.txt");
  if (phase === "tray") fs.writeFileSync(note, "saved");
  let tray, menu;
  // Keep the native Tray and menu. Capture their references to deliver clicks
  // only to this instance, without using the host desktop's pointer.
  const setMenu = Tray.prototype.setContextMenu;
  Tray.prototype.setContextMenu = function (value) {
    tray = this;
    menu = value;
    return setMenu.call(this, value);
  };
  const deadline = setTimeout(() => {
    console.error("Window test timed out", phase);
    app.exit(2);
  }, 30000);
  app.once("browser-window-created", (_, win) => {
    win.setFocusable(false);
    win.setPosition(-16000, -16000);
    const c = win.webContents;
    // This off-screen test window needs animation frames to render xterm.
    c.setBackgroundThrottling(false);
    c.session.webRequest.onBeforeRequest({ urls: ["https://*/*"] }, (_, done) => done({ cancel: true }));
    const js = code => c.executeJavaScript(code, true);
    const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
    async function wait(expr) {
      const until = Date.now() + 6000;
      while (!(await js(expr))) {
        if (Date.now() > until) throw Error("UI did not reach " + expr);
        await pause(50);
      }
    }
    const decide = require("./owner-decision.cjs")(js, wait);
    const close = () => process.platform === "darwin" ? win.close() : click("#winClose");
    const setting = "document.querySelector('dialog.preferences select[aria-label=关闭窗口时]')";
    async function changeBehavior(from, to) {
      await click("#settings");
      await wait(`${setting} && !${setting}.disabled`);
      assert.equal(await js(setting + ".value"), from);
      await js(`{const choice = ${setting}; choice.value = "${to}"; choice.dispatchEvent(new Event("change"));}`);
      await wait(`!${setting}.disabled && ${setting}.value === "${to}"`);
      assert.equal(await js("uwa.windowControls.getCloseBehavior()"), to);
      await click(".preferences header button");
    }
    async function hideRestore() {
      await close();
      assert.equal(win.isVisible(), false);
      assert.ok(tray && !tray.isDestroyed());
      tray.emit("click");
      assert.ok(win.isVisible());
      assert.equal(await js("!!document.querySelector('dialog.owner-confirm')"), false);
    }
    function expectExit() {
      app.once("will-quit", () => {
        assert.ok(win.isDestroyed());
        clearTimeout(deadline);
        console.log("PASS " + phase);
      });
    }
    c.once("did-finish-load", async () => {
      try {
        assert.equal(await js("uwa.workspace()"), workspace);
        if (phase === "tray") {
          await wait("!document.querySelector('#start').hidden");
          await click("#defaultWorkspace");
        }
        await wait("!document.querySelector('#team').hidden");
        if (phase === "quit") {
          assert.equal(await js("uwa.windowControls.getCloseBehavior()"), "tray");
          await hideRestore();
          await changeBehavior("tray", "quit");
          assert.ok(tray.isDestroyed());
          await click("#side");
          await wait("document.querySelector('#tree button')?.textContent.includes('note.txt')");
          await click("#tree button");
          await wait("!!document.querySelector('.ace_editor')?.env?.editor");
          await js("document.querySelector('.ace_editor').env.editor.insert('changed')");
          await wait("document.querySelector('#openTabs .current .tab-open').textContent.includes('●')");
          await close();
          await decide(false);
          assert.ok(win.isVisible());
          assert.equal(await js("document.querySelector('.ace_editor').env.editor.getValue()"), "changedsaved");
          assert.equal(fs.readFileSync(note, "utf8"), "saved");
          await click("#openTabs .current .tab-close");
          await decide(true);
          await wait("!document.querySelector('.ace_editor')");
          assert.equal(fs.readFileSync(note, "utf8"), "saved");
          expectExit();
          win.close();
          return;
        }
        for (const expanded of [false, true, false, true]) {
          const result = await js(`(() => {
            const toggle = document.querySelector("#collapse");
            const {x,y,width,height} = toggle.getBoundingClientRect();
            const hit = document.elementFromPoint(x + width/2, y + height/2)?.closest("button");
            if (hit !== toggle || getComputedStyle(toggle).webkitAppRegion !== "no-drag") return null;
            hit.click();
            return [toggle.getAttribute("aria-expanded"), !!document.querySelector("#botSidebar").offsetWidth];
          })()`);
          assert.deepEqual(result, [String(expanded), expanded]);
        }
        const openTerminal = async () => {
          await click("#shell");
          await wait("!!document.querySelector('.terminal .xterm-rows')?.textContent.trim()");
          assert.ok(await js("!document.querySelector('.terminal').parentElement.querySelector('.bar')?.offsetHeight"));
          assert.equal(await js("document.querySelectorAll('#openTabs .current .tab-close').length"), 1);
        };
        await openTerminal();
        await click("#openTabs .current .tab-close");
        await decide(false);
        assert.ok(await js("!!document.querySelector('.terminal')"));
        await click("#openTabs .current .tab-close");
        await decide(true);
        await wait("!document.querySelector('.terminal')");
        await openTerminal();
        await close();
        await decide(false);
        assert.ok(win.isVisible());
        await changeBehavior("quit", "tray");
        await hideRestore();
        const quitTray = menu.items.find(item => item.label === "退出 Uwa");
        quitTray.click();
        await decide(false);
        await hideRestore();
        quitTray.click();
        await wait("!!document.querySelector('dialog.owner-confirm[open]')");
        expectExit();
        await click("dialog.owner-confirm [data-decision=confirm]");
      } catch (error) {
        console.error(error);
        app.exit(1);
      }
    });
  });
  require("../main.cjs");
}
