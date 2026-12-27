import { installUpdateSettings } from "./update-ui.js";
import { installPluginSettings } from "./plugins.js";
const system = matchMedia("(prefers-color-scheme: light)");
export const light = () =>
  (localStorage.theme || "system") === "system"
    ? system.matches
    : localStorage.theme === "light";
export const terminalTheme = () =>
  light()
    ? {
        background: "#ffffff",
        foreground: "#24272c",
        cursor: "#24272c",
        selectionBackground: "#bbd8fc",
      }
    : { background: "#111216" };
export const editorTheme = () =>
  light() ? "ace/theme/tomorrow" : "ace/theme/tomorrow_night";
export const shortcut = () =>
  localStorage.sendKey === "mod"
    ? window.uwa.mac
      ? "⌘ Enter"
      : "Ctrl + Enter"
    : "Enter";
export const sends = (e) =>
  e.key === "Enter" &&
  !e.isComposing && e.keyCode !== 229 && e.which !== 229 && !e.repeat &&
  !e.shiftKey &&
  !e.altKey &&
  (localStorage.sendKey !== "mod" || (window.uwa.mac ? e.metaKey : e.ctrlKey));

export function preferences(tasks) {
  const d = document.createElement("dialog");
  d.className = "preferences";
  d.setAttribute("aria-labelledby", "preferences-title");
  d.innerHTML = `
    <header>
      <h2 id="preferences-title">设置</h2>
      <button type="button" aria-label="关闭设置"><i data-lucide="x"></i></button>
    </header>
    <nav aria-label="设置分类">
      <button aria-controls="general-settings"><i data-lucide="sliders-horizontal"></i>通用</button>
      <button aria-controls="plugin-settings"><i data-lucide="blocks"></i>内置插件</button>
      <button aria-controls="update-settings"><i data-lucide="refresh-cw"></i>软件更新</button>
    </nav>
    <div id="general-settings">
      <section aria-labelledby="display-title"><h3 id="display-title">外观</h3></section>
      <section aria-labelledby="behavior-title"><h3 id="behavior-title">操作习惯</h3></section>
    </div>`;
  document.body.append(d);
  d.querySelector("button").onclick = () => d.close();
  const [display, behavior] = d.querySelectorAll("section");
  const dispatch = document.querySelector("#dispatch");
  const themes = document.createElement("div");
  themes.className = "theme-previews";
  themes.setAttribute("role","group");
  themes.setAttribute("aria-label","外观");
  function apply() {
    // Apply the palette atomically. Interpolating only button colors makes
    // labels briefly invisible against the new window background.
    document.body.classList.add("applying-theme");
    requestAnimationFrame(()=>requestAnimationFrame(()=>document.body.classList.remove("applying-theme")));
    document.body.classList.toggle("light", light());
    for (const button of themes.children)
      button.setAttribute("aria-pressed", String(button.value === theme.value));
    document.body.style.setProperty(
      "--chat-size",
      (Number(localStorage.chatSize) || 15) + "px",
    );
    dispatch.title =
      (dispatch.getAttribute("aria-label") || "发送") + " (" + shortcut() + ")";
    tasks().forEach((t) => {
      t.theme?.();
      t.resize?.(+localStorage.size || 14);
    });
  }
  function choice(group, title, options) {
    const row = document.createElement("label");
    row.textContent = title;
    const s = document.createElement("select");
    s.setAttribute("aria-label", title);
    for (const [value, name] of options) s.add(new Option(name, value));
    row.append(s);
    group.append(row);
    return s;
  }
  function add(group, key, title, options, initial) {
    const s = choice(group, title, options);
    s.value = localStorage[key] || initial;
    if (s.selectedIndex < 0) s.value = initial;
    s.onchange = () => {
      localStorage[key] = s.value;
      apply();
    };
    return s;
  }
  const sizes = Array.from({ length: 14 }, (_, i) => [i + 11, i + 11 + " px"]);
  const theme = add(
    display,
    "theme",
    "外观",
    [
      ["system", "跟随系统"],
      ["light", "浅色"],
      ["dark", "深色"],
    ],
    "system",
  );
  theme.parentElement.hidden = true;
  for (const option of theme.options) {
    const button = document.createElement("button");
    button.value = option.value;
    button.innerHTML = '<div aria-hidden="true"><div></div></div>';
    button.append(option.text);
    button.onclick = () => {
      theme.value = option.value;
      theme.dispatchEvent(new Event("change", {bubbles:true}));
    };
    themes.append(button);
  }
  display.append(themes);
  add(display, "chatSize", "聊天字号", sizes, 15);
  add(display, "size", "编辑器和终端字号", sizes, 14);
  add(
    behavior,
    "sendKey",
    "发送消息",
    [
      ["enter", "Enter"],
      ["mod", window.uwa.mac ? "⌘ Enter" : "Ctrl + Enter"],
    ],
    "enter",
  );
  const controls = window.uwa.windowControls;
  let loadCloseBehavior;
  if (controls?.setCloseBehavior) {
    const close = choice(behavior, "关闭窗口时", [
      ["quit", "直接退出"],
      ["tray", "隐藏到系统托盘"],
    ]);
    const status = document.createElement("div");
    status.setAttribute("role", "alert");
    behavior.append(status);
    let saved = "quit";
    let busy = false;
    async function sync(value) {
      if (busy) return;
      busy = close.disabled = true;
      status.textContent = "";
      try {
        if (value) {
          await controls.setCloseBehavior(value);
          saved = value;
        } else {
          saved = (await controls.getCloseBehavior()) === "tray" ? "tray" : "quit";
        }
        close.disabled = false;
      } catch {
        close.disabled = !value;
        status.textContent = value
          ? "未能保存关闭方式，请重试。"
          : "未能读取关闭方式，请重新打开设置。";
      } finally {
        close.value = saved;
        busy = false;
      }
    }
    loadCloseBehavior = () => sync();
    close.onchange = () => sync(close.value);
  }
  const nav = d.querySelector("nav");
  const panel = id => {
    const page = document.createElement("div");
    page.id = id;
    d.append(page);
    return page;
  };
  installPluginSettings(panel("plugin-settings"));
  installUpdateSettings(panel("update-settings"));
  function selectPage(current) {
    for (const tab of nav.children) {
      const active = tab === current;
      tab.setAttribute("aria-pressed", String(active));
      d.querySelector("#" + tab.getAttribute("aria-controls")).hidden = !active;
    }
  }
  for (const button of nav.children) button.onclick = () => selectPage(button);
  selectPage(nav.firstElementChild);
  document.querySelector("#settings").onclick = () => {
    loadCloseBehavior?.();
    d.showModal();
    d.scrollTop = 0;
  };
  system.addEventListener("change", apply);
  apply();
}

// Keep form state and keyboard navigation on native selects.
function openMenu(s) {
  if (s.openEngineMenu) return s.openEngineMenu();
  const menu = document.createElement("dialog");
  menu.className = "choices";
  if (s.closest(".harness")) {
    menu.classList.add("harness-menu");
    const label = document.createElement("strong");
    label.textContent = "切换引擎";
    menu.append(label);
    const hint = document.createElement("small");
    hint.textContent = "仅影响当前会话，发送时附带近期对话";
    menu.append(hint);
  }
  menu.setAttribute("aria-label", s.getAttribute("aria-label") || "选择");
  const rect = s.getBoundingClientRect();
  for (const opt of s.options) {
    if (opt.hidden) continue;
    const button = document.createElement("button");
    button.textContent = opt.text;
    button.disabled = opt.disabled;
    button.setAttribute("aria-pressed", opt.selected);
    button.onclick = () => {
      menu.close();
      if (s.selectedIndex === opt.index) return;
      s.selectedIndex = opt.index;
      for (const type of ["input", "change"])
        s.dispatchEvent(new Event(type, { bubbles: true }));
    };
    menu.append(button);
  }
  if (!menu.childElementCount) return;
  document.body.append(menu);
  menu.onclose = () => {
    menu.remove();
    s.focus({ preventScroll: true });
  };
  menu.onpointerdown = (e) => {
    if (e.target === menu) menu.close();
  };
  menu.onkeydown = (e) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = [...menu.querySelectorAll("button:enabled")];
    const i = items.indexOf(document.activeElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? items.length - 1
          : i + (e.key === "ArrowDown" ? 1 : -1);
    items.at((next + items.length) % items.length)?.focus();
  };
  menu.style.minWidth = Math.max(160, rect.width) + "px";
  menu.showModal();
  menu.style.left =
    Math.max(8, Math.min(rect.left, innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top =
    (rect.bottom + menu.offsetHeight + 12 < innerHeight
      ? rect.bottom + 5
      : Math.max(8, rect.top - menu.offsetHeight - 5)) + "px";
  menu.querySelector('[aria-pressed="true"]')?.focus();
}
for (const event of ["mousedown", "keydown"])
  document.addEventListener(
    event,
    (e) => {
      const s = e.target;
      if (!(s instanceof HTMLSelectElement) || s.disabled || s.multiple) return;
      if (
        event === "mousedown"
          ? e.button !== 0
          : ![" ", "Enter", "F4"].includes(e.key)
      )
        return;
      e.preventDefault();
      openMenu(s);
    },
    true,
  );
