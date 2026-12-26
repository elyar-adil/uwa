// Only built-ins registered by the desktop application can supply UI and
// lifecycle callbacks. Local storage holds one preference per plugin.
const plugins = new Map();

export function registerPlugin({ id, name, icon, description, apply }) {
  if (plugins.has(id)) throw Error("Duplicate plugin: " + id);
  const key = "uwa.plugin." + id;
  const plugin = {
    id,
    name,
    icon,
    description,
    enabled: localStorage.getItem(key) === "on",
    control(element) {
      element.dataset.plugin = id;
      element.hidden = !plugin.enabled;
    },
    setEnabled(enabled) {
      localStorage.setItem(key, enabled ? "on" : "off");
      plugin.enabled = enabled;
      render();
    },
  };
  function render() {
    for (const el of document.querySelectorAll(`[data-plugin="${id}"]`))
      el.hidden = !plugin.enabled;
    apply(plugin.enabled);
  }
  plugins.set(id, plugin);
  render();
  return plugin;
}

export function installPluginSettings(dialog) {
  const section = document.createElement("section");
  section.setAttribute("aria-labelledby", "plugins-title");
  section.innerHTML = '<h3 id="plugins-title">内置插件</h3>';
  const error = document.createElement("div");
  error.setAttribute("role", "alert");
  for (const plugin of plugins.values()) {
    const row = document.createElement("label");
    row.className = "plugin-option";
    const icon = document.createElement("i");
    icon.dataset.lucide = plugin.icon || "blocks";
    icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("span");
    text.textContent = plugin.name;
    const hint = document.createElement("small");
    hint.textContent = plugin.description;
    hint.id = "plugin-info-" + plugin.id;
    text.append(hint);
    const input = document.createElement("input");
    input.id = "plugin-" + plugin.id;
    input.type = "checkbox";
    input.setAttribute("role", "switch");
    input.setAttribute("aria-label", plugin.name);
    input.setAttribute("aria-describedby", hint.id);
    input.checked = plugin.enabled;
    input.onchange = () => {
      error.textContent = "";
      try {
        plugin.setEnabled(input.checked);
      } catch {
        input.checked = plugin.enabled;
        error.textContent = "无法更新插件设置，请重试。";
      }
    };
    row.append(icon, text, input);
    section.append(row);
  }
  section.append(error);
  dialog.append(section);
}
