import {modelStatus} from "./engine-capabilities.js";
import { autoUpdate, computePosition, flip, offset, shift, size } from "@floating-ui/dom";

function positionMenu(label, popup) {
  const update = async () => {
    const { x, y } = await computePosition(label, popup, {
      strategy: "fixed",
      placement: "top-start",
      middleware: [
        offset(6), flip(), shift({ padding: 8 }),
        size({ padding: 8, apply({ availableHeight }) {
          popup.style.maxHeight = Math.max(0, availableHeight) + "px";
        } }),
      ],
    });
    Object.assign(popup.style, { left: x + "px", top: y + "px" });
  };
  const stop = autoUpdate(label, popup, update);
  const observer = new MutationObserver(() => {
    if (!label.isConnected) dispose();
  });
  function dispose() {
    observer.disconnect();
    stop();
  }
  observer.observe(document.body, { childList: true, subtree: true });
  return dispose;
}

const presets = {
  codex: [
    "gpt-6.3-astra",
    "gpt-6.2-astra",
    "gpt-6.2-sol",
    "gpt-6-astra",
    "gpt-6-luna",
    "gpt-5.5",
    "gpt-5.4",
    "gpt-5.4-mini",
    "gpt-5.3-codex",
    "gpt-5.2-codex",
    "gpt-5.1-codex-mini",
  ],
  claude: ["sonnet", "opus", "haiku", "opusplan"],
  gemini: [
    "auto",
    "pro",
    "flash",
    "flash-lite",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
  ],
};
const names = {
  codex: "Codex",
  claude: "Claude Code",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
};
const aliases = {
  sonnet: "Sonnet",
  opus: "Opus",
  haiku: "Haiku",
  opusplan: "Opus Plan",
  auto: "Auto",
  pro: "Pro",
  flash: "Flash",
  "flash-lite": "Flash Lite",
};
export function modelOptions(engine, current, models, query) {
  const items = new Set([
    "",
    ...(engine === "opencode" ? models : presets[engine] || []),
  ]);
  if (current) items.add(current);
  const q = query.trim().toLowerCase();
  return [...items].filter(
    (id) =>
      id.toLowerCase().includes(q) || aliases[id]?.toLowerCase?.().includes(q),
  );
}

const catalog = new Map(), reads=new Map();
let generation=0;
export function resetModelCatalog() {catalog.clear();reads.clear();generation++;}

export function modelControl(parent, { project, engine, value, change, load }) {
  const dynamic = engine === "opencode";
  const picker = document.createElement("details");
  picker.className = "model-picker";
  picker.value = value || "";
  const label = document.createElement("summary");
  label.title = "选择 " + (names[engine] || "") + " 模型";
  picker.append(label);
  const popup = document.createElement("div");
  popup.className = "model-popup";
  picker.append(popup);
  const search = document.createElement("input");
  search.type = "search";
  search.placeholder = dynamic ? "搜索提供商或模型" : "搜索模型或输入自定义 ID";
  search.setAttribute("aria-label", search.placeholder);
  const status = document.createElement("div");
  status.className = "hint";
  status.setAttribute("role", "status");
  const options = document.createElement("div");
  options.className = "model-options";
  const retry = document.createElement("button");
  retry.type = "button";
  retry.textContent = "刷新模型";
  popup.append(search, status, options);
  if (dynamic) popup.append(retry);
  parent.append(picker);
  let models = [];
  let loading = false;
  let failed = false;
  let loaded = false;
  // Same path on different SSH identities must never share model results.
  const key = JSON.stringify([project.target, project.port, project.root, project.binding?.nodeId, project.binding?.root]);
  function updateLabel() {
    label.textContent =
      (Object.hasOwn(aliases, picker.value) && aliases[picker.value]) ||
      picker.value ||
      "默认模型";
  }
  function render() {
    updateLabel();
    options.replaceChildren();
    const query = search.value.trim();
    const entries = modelOptions(engine, picker.value, models, query);
    status.textContent = !dynamic
      ? "常用模型 · 账号权限和实际档位未确认"
      : modelStatus(picker.value,models,loading?"loading":failed?"failed":loaded?"loaded":"unknown");
    if(dynamic && loaded && !loading && !failed && !entries.length)
      status.textContent += " · 没有匹配的模型";
    const custom =
      !dynamic &&
      query &&
      !entries.some((id) => id.toLowerCase() === query.toLowerCase());
    if (custom) entries.push(query);
    for (const model of entries) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent =
        custom && model === query
          ? "使用自定义 ID · " + model
          : (Object.hasOwn(aliases, model) && aliases[model]) ||
            model ||
            "使用引擎默认模型";
      button.classList.toggle("active", model === picker.value);
      button.onclick = () => {
        picker.value = model;
        change(model);
        updateLabel();
        picker.open = false;
        label.focus();
      };
      options.append(button);
    }
  }
  async function refresh(force) {
    if (loading) return;
    failed = false;
    const saved = catalog.get(key);
    if (!force && saved && Date.now() - saved.time < 60000) {
      models = saved.models;
      loaded = true;
      render();
      return;
    }
    loading = true;
    const epoch=generation, read=Symbol();
    reads.set(key,read);
    render();
    try {
      const result = await load(project);
      if(!Array.isArray(result) || !result.every(x=>typeof x==="string"))throw Error("Invalid model catalogue");
      // An install/update or detached picker invalidates in-flight results.
      if(epoch!==generation || reads.get(key)!==read || !picker.isConnected){loaded=false;failed=true;return;}
      models = result;
      loaded=true;
      catalog.set(key, { time: Date.now(), models });
    } catch {
      failed = true;
    } finally {
      if(reads.get(key)===read)reads.delete(key);
      loading = false;
      if(picker.isConnected)render();
    }
  }
  let cleanup;
  picker.ontoggle = () => {
    cleanup?.();
    if (picker.open) {
      if (dynamic) refresh(false);
      else render();
      if (picker.closest("#modelBar, .bot-defaults")) cleanup = positionMenu(label, popup);
      search.focus({ preventScroll: true });
    } else search.value = "";
  };
  picker.onfocusout = (event) => {
    if (event.relatedTarget && !picker.contains(event.relatedTarget))
      picker.open = false;
  };
  picker.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape" && picker.open) {
      event.preventDefault();
      event.stopPropagation();
      picker.open = false;
      label.focus();
    }
    if (event.key === "ArrowDown" && event.target === search) {
      event.preventDefault();
      options.querySelector("button")?.focus();
    }
    if (event.key === "Enter" && event.target === search) {
      event.preventDefault();
      options.querySelector("button")?.click();
    }
  };
  search.oninput = render;
  retry.onclick = () => refresh(true);
  updateLabel();
  return picker;
}
