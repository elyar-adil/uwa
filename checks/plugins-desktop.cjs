// Build first, then run Electron checks/plugins-desktop.cjs.
// Exercise actual desktop menus, settings, tab fallback and persistence.
const { app, Menu } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-plugins-"));
for (const key of ["home", "appData", "userData"]) app.setPath(key, root);
process.env.UWA_STATE_DIR = path.join(root, "service");
const calls = [];
require("../backend.cjs").request = async ({ op, root, method }) => {
  calls.push(method || op);
  if (op === "info") return { root, agents: ["codex"], repository: true };
  if (op === "status") return "modified fixture";
  if (method === "bot.whoami") return { nodeId: "fixture" };
  return [];
};
const deadline = setTimeout(() => app.exit(2), 30000);
app.on("browser-window-created", (_, win) => {
  win.hide();
  const c = win.webContents;
  c.session.webRequest.onBeforeRequest({ urls: ["https://*/*"] }, (_, done) => done({ cancel: true }));
  const js = (code) => c.executeJavaScript(code);
  const click = (selector) => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const menu = () => Menu.getApplicationMenu().items
    .find((item) => item.label === "项目").submenu.items.map((item) => item.label);
  async function wait(expr) {
    const end = Date.now() + 5000;
    while (!await js(expr)) {
      if (Date.now() > end) throw Error("UI did not reach " + expr);
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  }
  c.once("did-finish-load", async () => {
    try {
      await wait("!document.querySelector('#start').hidden");
      assert.equal(await js("document.querySelectorAll('#choices button:not([hidden])').length"), 2);
      assert(!menu().includes("克隆仓库…"));
      await click("#defaultWorkspace");
      await wait("!!document.querySelector('canvas.sky')");
      assert.equal(await js("document.querySelectorAll('[data-plugin=git]:not([hidden]),.peer-routes-entry').length"), 0);
      await click("#git");
      await click("#clone");
      assert(!calls.includes("status"));
      assert(!await js("!!document.querySelector('dialog[open]')"));
      await click("#settings");
      await click("[aria-controls=plugin-settings]");
      assert(await js("document.querySelector('#plugin-git').getClientRects().length > 0"));
      await click("#plugin-git");
      assert(await js("!document.querySelector('#git').hidden && !document.querySelector('.peer-routes-entry')"));
      await click("#plugin-peer-routes");
      await click(".preferences header button");
      assert(menu().includes("克隆仓库…"));
      assert(!calls.includes("peer.routes"));
      await click("#side");
      await click("#git");
      await wait("document.querySelector('#tree').textContent.includes('modified fixture')");
      await click("#settings");
      await click("#plugin-git");
      await click(".preferences header button");
      assert(!menu().includes("新建本地仓库…"));
      assert(await js("document.querySelector('#git').hidden && !!document.querySelector('#files.active')"));
      const loaded = once(c, "did-finish-load");
      c.reload();
      await loaded;
      await wait("!!document.querySelector('.peer-routes-entry button:not(:disabled)')");
      assert(await js("document.querySelector('#plugin-peer-routes').checked && !document.querySelector('#plugin-git').checked"));
      await click(".peer-routes-entry button");
      await wait("!!document.querySelector('.peer-routes-dialog h4')");
      assert(calls.includes("peer.routes"));
      await click(".peer-routes-dialog header button");
      await click("#settings");
      await click("[aria-controls=plugin-settings]");
      await click("#plugin-peer-routes");
      await click("#plugin-git");
      await click(".preferences header button");
      assert(!await js("!!document.querySelector('.peer-routes-entry')"));
      const restored = once(c, "did-finish-load");
      c.reload();
      await restored;
      await wait("!!document.querySelector('canvas.sky')");
      assert(menu().includes("克隆仓库…"));
      assert(await js("!document.querySelector('#git').hidden && !document.querySelector('.peer-routes-entry')"));
      console.log("PASS plugin defaults, independent activation, native menus, panel fallback, route loading and persistence");
      clearTimeout(deadline);
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
require("../main.cjs");
