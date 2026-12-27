import { confirmOwner } from "./confirm-owner.js";
import { serverDrafts, skillDraft } from "./extensions-import.js";
import MarkdownIt from "markdown-it";
import "./extensions.css";

const request = (op, data) => window.uwa.request({op:"service",method:"extension."+op,data});
const nameOf = kind => kind === "skill" ? "技能" : "MCP 服务";
const iconOf = kind => kind === "skill" ? "book-open" : "blocks";
const date = time => new Date(time).toLocaleString("zh-CN", {month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
const commandLine = item => [item.command, ...item.args].map(arg =>
  /\s|["']|^$/.test(arg) ? '"' + arg.replaceAll('"','\\"') + '"' : arg).join(" ");
const problem = error => String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
function node(parent, tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text !== undefined) element.textContent = text;
  if (parent) parent.append(element);
  return element;
}
function icon(parent, name) {
  const el = node(parent,"i");
  el.dataset.lucide = name;
  el.setAttribute("aria-hidden","true");
  return el;
}
function button(parent, text, fn, glyph, cls = "") {
  const el = node(parent,"button",cls);
  el.type = "button";
  if (glyph) icon(el,glyph);
  if (text) node(el,"u",null,text);
  el.onclick = fn;
  return el;
}
function named(el, name) {
  el.title = name;
  el.setAttribute("aria-label",name);
  return el;
}
function hint(parent, text, glyph = "info") {
  const box = node(parent,"div","ext-hint");
  icon(box,glyph);
  node(box,"div",null,text);
  return box;
}
function disclosure(parent, title, cls) {
  const more = node(parent,"details",cls);
  const label = node(more,"summary");
  icon(label,"chevron-right");
  node(label,"span",null,title);
  return more;
}
function dismissableDialog(title, paint) {
  const d = node(document.body,"dialog","ext-dialog");
  d.setAttribute("aria-label",title);
  const header = node(d,"div","ext-head");
  const heading = node(header,"h2",null,title);
  const close = named(button(header,"",dismiss,"x"),"关闭");
  const pane = node(d,"div","ext-pane");
  const activity = node(d,"div","ext-activity");
  const output = node(d,"div","ext-output");
  output.setAttribute("role","alert");
  const actions = node(d,"div","ext-actions");
  const view = {
    d,heading,pane,actions,activity,output,dirty:false,busy:false,
    clear(title) {
      heading.textContent = title;
      heading.title = title;
      header.querySelector(".ext-saved")?.remove();
      d.setAttribute("aria-label",title);
      pane.replaceChildren();
      actions.replaceChildren();
      output.textContent = "";
      view.dirty = false;
      view.save = null;
      view.focus = null;
      view.cancel = null;
      pane.scrollTop = 0;
    },
    async run(fn) {
      if (view.busy || !d.open) return;
      view.busy = true;
      output.textContent = "";
      d.setAttribute("aria-busy","true");
      const focused = document.activeElement;
      try {
        close.disabled = pane.inert = actions.inert = true;
        await fn();
      } catch (error) {
        output.textContent = problem(error);
        if (error.field) {
          view.focus = error.field;
          view.focus.setAttribute("aria-invalid","true");
          view.focus.scrollIntoView({block:"nearest"});
        }
      }
      finally {
        view.busy = false;
        d.removeAttribute("aria-busy");
        close.disabled = pane.inert = actions.inert = false;
        paint();
        if (d.open) {
          const previous = d.contains(focused) && focused !== d && !focused.disabled ? focused : close;
          (view.focus || previous).focus({preventScroll:true});
          view.focus = null;
        }
      }
    },
    dismiss,
  };
  async function dismiss() {
    if (view.cancel) return view.cancel();
    if (view.busy) return;
    if (!view.dirty || await confirmOwner("放弃尚未保存的修改？")) d.close();
  }
  d.oncancel = event => {event.preventDefault(); void dismiss();};
  d.onclose = () => {
    view.cancel?.();
    d.remove();
    view.restore?.();
  };
  d.onkeydown = event => {
    if (event.ctrlKey || event.metaKey) {
      event.stopPropagation();
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!event.isComposing) view.save?.();
      }
    }
  };
  d.showModal();
  paint();
  return view;
}

let md;
function markdown(container, source) {
  if (!md) {
    // A preview is passive. No remote images, HTML, clickable links,
    // provider preview frames, syntax scripts, or command interpolation.
    md = new MarkdownIt({html:false,linkify:false,breaks:true}).disable(["image","link","autolink"]);
  }
  container.innerHTML = md.render(source);
}

function field(parent, text, value, {tag = "input",placeholder = "",rows = 3,limit = 1024,mono = false} = {}) {
  const label = node(parent,"label","ext-field",text);
  const control = node(label,tag,mono ? "ext-code" : "");
  control.setAttribute("aria-label",text);
  control.value = value ?? "";
  control.maxLength = limit;
  control.autocomplete = "off";
  control.spellcheck = !mono;
  control.placeholder = placeholder;
  if (tag === "textarea") control.rows = rows;
  return control;
}

function editor(view, item, ctx, imported = false) {
  const {pane,actions} = view;
  const skill = item.kind === "skill";
  view.clear((item.id ? "编辑" : imported ? "导入" : "新建") + (skill ? "技能" : " MCP 服务"));
  const title = field(pane,"名称",item.name,{limit:80, placeholder:skill ? "例如，代码审查" : "例如，项目文档"});
  const description = field(pane,"说明",item.description,{placeholder:skill ? "适合哪些任务" : "服务的用途"});
  function invalid(field, message) { throw Object.assign(Error(message),{field}); }
  let read;
  if (skill) {
    const body = field(pane,"技能正文",item.body,{tag:"textarea",rows:9,limit:32768,mono:true,
      placeholder:"用 Markdown 描述 Bot 应遵循的流程、检查方法和交付格式。"});
    const preview = node(pane,"div","ext-preview");
    node(preview,"div","ext-label","正文预览");
    const rendered = node(preview,"div","ext-markdown");
    preview.hidden = true;
    const line = node(pane,"div","ext-inline");
    const count = node(line,"small");
    const update = () => count.textContent = body.value.length.toLocaleString() + " / 32,768 字符";
    body.oninput = update;
    update();
    const toggle = button(line,"预览",() => view.run(async () => {
      const show = preview.hidden;
      if (show) markdown(rendered,body.value || "暂无内容");
      body.parentElement.hidden = show;
      preview.hidden = !show;
      toggle.querySelector("u").textContent = show ? "返回编辑" : "预览";
      toggle.querySelector("svg")?.remove();
      toggle.prepend(icon(null,show ? "pencil" : "book-open"));
      toggle.setAttribute("aria-pressed",String(show));
      if (!show) view.focus = body;
    }),"book-open");
    hint(pane,"每次本地任务都会附上已启用的技能正文。导入时仅复制当前文件，不读取脚本或参考资料。");
    read = () => {
      if (!body.value.trim()) invalid(preview.hidden ? body : toggle,"请填写技能正文");
      return {body:body.value};
    };
  } else {
    const command = field(pane,"启动程序",item.command,{limit:2048,mono:true,placeholder:"node 或可执行文件的绝对路径"});
    const args = field(pane,"启动参数 · JSON 数组",item.args ? JSON.stringify(item.args) : "[]",{
      tag:"textarea",rows:2,mono:true,limit:12000,placeholder:'["server.mjs", "--stdio"]'});
    const split = node(pane,"div","ext-split");
    const env = field(split,"环境变量名",(item.env || []).join(", "),{mono:true,limit:3200,placeholder:"用逗号分隔，选填"});
    const timeout = field(split,"超时（秒）",item.timeout ?? 20);
    timeout.type = "number";
    timeout.min = "2";
    timeout.max = "120";
    timeout.inputMode = "numeric";
    hint(pane,"仅支持本机 stdio。配置以明文保存，请勿填写密钥。导入仅保留变量名，启动时从 Uwa 环境读取变量值。","shield-check");
    read = () => {
      if (!command.value.trim()) invalid(command,"请填写启动程序");
      let array;
      try { array = JSON.parse(args.value); }
      catch { invalid(args,'请以 JSON 数组填写启动参数，例如 ["server.mjs"]'); }
      if (!Array.isArray(array) || !array.every(value => typeof value === "string"))
        invalid(args,"请填写由字符串组成的 JSON 数组");
      if (!timeout.value || !timeout.validity.valid) invalid(timeout,"超时应为 2 到 120 秒的整数");
      return {command:command.value,args:array,env:env.value.split(/[,，\s]+/).filter(Boolean),timeout:Number(timeout.value)};
    };
  }
  if (item.grants?.length) hint(pane,"修改保存后，所有已启用的 Bot 都需重新授权。","circle-alert");
  pane.oninput = () => {
    view.dirty = true;
    view.output.textContent = "";
    pane.querySelector("[aria-invalid=true]")?.removeAttribute("aria-invalid");
  };
  view.dirty = imported;
  view.save = () => view.run(async () => {
    if (!title.value.trim()) invalid(title,"请填写名称");
    const payload = {name:title.value,description:description.value,kind:item.kind,...read()};
    if (item.grants?.length && view.dirty &&
        !await confirmOwner("保存修改并清除原有授权？")) return;
    const saved = await ctx.operation("save",item,payload);
    await detail(view,saved,ctx);
    showStatus(view,"已保存");
    view.item = saved;
    await ctx.reload();
  });
  button(actions,"取消",view.dismiss);
  const save = button(actions,"保存",view.save,"check","primary");
  save.title = "保存 (Ctrl + S)";
  ctx.paint();
  requestAnimationFrame(() => {if (title.isConnected) title.focus();});
}

function showStatus(view, message, glyph = "circle-check") {
  const status = node(view.d.querySelector(".ext-head"),"small","ext-saved");
  status.setAttribute("role","status");
  if (glyph === "info") status.classList.add("ext-neutral");
  icon(status,glyph);
  node(status,"span",null,message);
  view.heading.after(status);
}

function grantOf(item, bot) {
  return bot && item.grants?.find(row => row.botId === bot.id);
}
async function assign(ctx, item, enabled, tools = []) {
  const {bot} = ctx;
  const skill = item.kind === "skill";
  if (enabled) {
    const lines = [
      "允许 " + bot.name + " 使用「" + item.name + "」？",
      "工作区 · " + ctx.root,
      skill ? "技能正文会发送给所选引擎，可能进入引擎的会话历史。" :
        "工具 · " + tools.join("、") + "\n服务会以你的系统权限运行，可能读取、修改或外发数据。执行时不再逐次确认。",
      "授权适用于这个 Bot 在此目录中的本地任务，包括自动收件。请确认信任后继续。",
    ];
    if (!await confirmOwner(lines.join("\n"))) return;
  }
  return ctx.operation("assign",item,{botId:bot.id,enabled,tools});
}

function renderTools(view, item, ctx, grant) {
  const {pane,actions} = view;
  const head = node(pane,"div","ext-inline");
  node(head,"h3",null,"可用工具 · " + item.tools.length);
  const query = field(head,"筛选工具","",{placeholder:"按名称或说明搜索"});
  query.type = "search";
  const checks = [];
  const list = node(pane,"div","ext-tools");
  for (const tool of item.tools) {
    const row = node(list,"div","ext-tool");
    const label = node(row,"label");
    const check = node(label,"input");
    check.type = "checkbox";
    check.checked = !!grant?.tools.includes(tool.name);
    check.disabled = !ctx.bot;
    check.setAttribute("aria-label",tool.name);
    check.value = tool.name;
    icon(label,"check");
    checks.push(check);
    const info = node(label,"div");
    node(info,"code",null,tool.name);
    if (tool.description) node(info,"small",null,tool.description);
    const more = disclosure(row,"参数");
    more.ontoggle = () => {
      if (more.open && !more.querySelector("pre")) node(more,"pre",null,JSON.stringify(tool.inputSchema,null,2));
    };
  }
  const none = node(list,"small","ext-zero","没有匹配的工具");
  none.hidden = true;
  query.oninput = () => {
    let visible = 0;
    const key = query.value.trim().toLowerCase();
    for (const el of list.querySelectorAll(".ext-tool")) {
      el.hidden = !el.querySelector("label").textContent.toLowerCase().includes(key);
      if (!el.hidden) visible++;
    }
    none.hidden = !!visible;
  };
  if (!ctx.bot) return;
  const save = button(actions,"",() => view.run(async () => {
    const tools = checks.filter(check => check.checked).map(check => check.value);
    const next = await assign(ctx,item,!!tools.length,tools);
    if (next) {
      await detail(view,next,ctx);
      await ctx.reload();
    }
  }),null,"primary");
  const update = () => {
    const count = checks.filter(check => check.checked).length;
    view.dirty = checks.some(check => check.checked !== !!grant?.tools.includes(check.value));
    save.disabled = !view.dirty;
    save.textContent = !count && grant ? "停用服务" : !count ? "请选择工具" :
      !view.dirty ? "已授权 " + count + " 项" : "授权 " + count + " 项";
  };
  list.onchange = update;
  update();
}

async function detail(view, item, ctx) {
  const {pane,actions} = view;
  const skill = item.kind === "skill", grant = grantOf(item,ctx.bot);
  const refresh = async next => {
    await detail(view,next,ctx);
    await ctx.reload();
  };
  view.clear(item.name);
  pane.oninput = null;
  if (item.description) node(pane,"p","ext-description",item.description);
  const summary = node(pane,"div","ext-context");
  icon(summary,"bot");
  node(summary,"u",null,ctx.bot?.name || "尚无本地 Bot");
  node(summary,"small",grant ? "ext-on" : "",grant ? (skill ? "已启用" : "已授权 " + grant.tools.length + " 项") : "未启用");
  const path = named(node(summary,"u","ext-path"),ctx.root);
  node(path,"bdi",null,ctx.root).dir = "ltr";
  const canLose = () => !view.dirty || confirmOwner("放弃尚未保存的工具选择？");
  button(actions,"删除",() => view.run(async () => {
    if (!await confirmOwner("删除「" + item.name + "」？\n此工作区中所有 Bot 的相关授权也将移除。原始文件不受影响。")) return;
    await ctx.operation("delete",item);
    await ctx.reload();
    view.d.close();
  }),"trash-2","ext-remove");
  button(actions,"编辑",async () => { if (await canLose()) editor(view,item,ctx); },"pencil");
  if (skill) {
    const content = node(pane,"div","ext-markdown");
    markdown(content,item.body);
    if (ctx.bot) button(actions,grant ? "停用技能" : "启用技能",() => view.run(async () => {
      const next = await assign(ctx,item,!grant);
      if (next) await refresh(next);
    }),null,"primary");
  } else {
    node(pane,"pre","ext-command",commandLine(item));
    node(pane,"small","ext-config","stdio · " + item.timeout + " 秒超时" +
      (item.env.length ? " · 变量 " + item.env.join("、") : "") +
      (item.detected ? " · 上次检测 " + date(item.detected) : ""));
    if (!item.detected || !item.tools.length) {
      hint(pane,item.detected ? "服务未提供工具。请检查配置后重新检测。" :
        "检测会在此工作区启动程序并读取工具列表。选择工具并确认授权后，Bot 才可调用。","shield-check");
    }
    button(actions,item.detected ? "重新检测" : "检测连接",() => view.run(async () => {
      if (!await canLose()) return;
      if (!await confirmOwner("在本机启动并检测 MCP 服务？\n" + ctx.root + "\n" + commandLine(item) +
          (item.env.length ? "\n允许读取变量 " + item.env.join("、") : "") +
          "\n程序以你的系统权限运行，请仅执行可信命令。工具声明变更时会清除原有授权。")) return;
      const probeId = crypto.randomUUID();
      view.d.querySelector(".ext-saved")?.remove();
      actions.classList.add("ext-waiting");
      const progress = node(view.activity,"div","ext-progress");
      icon(progress,"loader-circle");
      const status = node(progress,"span",null,"正在连接并获取工具列表…");
      status.setAttribute("role","status");
      view.cancel = async () => {
        if (cancel.disabled) return;
        cancel.disabled = true;
        status.textContent = "正在取消检测…";
        try { await ctx.operation("probe",item,{probeId,cancel:true}); }
        catch (error) { view.output.textContent = problem(error); cancel.disabled = false; }
      };
      const cancel = button(progress,"取消检测",view.cancel);
      ctx.paint();
      cancel.focus({preventScroll:true});
      try {
        const next = await ctx.operation("probe",item,{probeId});
        if (next.cancelled) showStatus(view,"已取消检测","info");
        else {
          await refresh(next);
          if (item.grants.length && !next.grants.length)
            hint(pane,"工具声明已变化，原有授权已清除。请核对后重新授权。","circle-alert");
          showStatus(view,"检测完成");
        }
      } catch (error) {
        if (item.detected) throw Error(problem(error) + "。仍显示上次检测结果，已有授权保持不变。");
        throw error;
      } finally {
        view.cancel = null;
        actions.classList.remove("ext-waiting");
        progress.remove();
      }
    }),"refresh-cw",item.detected ? "" : "primary");
    if (item.tools.length) {
      hint(pane,"为此 Bot 勾选允许的工具。调用需要引擎允许运行 uwa 命令。");
      renderTools(view,item,ctx,grant);
    }
    if (item.recent.length) {
      const more = disclosure(pane,"最近调用 · " + item.recent.length,"ext-recent");
      const labels = {completed:"已完成",failed:"失败",running:"调用中",unknown:"待核对"};
      for (const event of item.recent) {
        const row = node(more,"div");
        node(row,"small",null,date(event.started));
        const bot = ctx.bots.find(b => b.id === event.botId);
        const text = node(row,"u",null,(bot?.name || "已删除的 Bot") + " · " + event.tool);
        text.title = text.textContent + "\n任务 " + event.taskId;
        node(row,"small","ext-"+event.state,labels[event.state]);
      }
    }
  }
  ctx.paint();
}

function mount(page, {project,paint}) {
  const head = node(page,"div","ext-inline ext-title");
  node(head,"h3",null,"Skills 和 MCP");
  const refresh = named(button(head,"",() => reload(),"refresh-cw"),"刷新扩展");
  const scope = node(page,"div","ext-scope");
  icon(scope,"folder");
  const root = node(scope,"u");
  const choice = node(scope,"select");
  choice.setAttribute("aria-label","选择 Bot");
  const tools = node(page,"div","ext-inline ext-bar");
  const tabs = node(tools,"div","ext-tabs");
  const skill = button(tabs,"Skills",() => select("skill"));
  const server = button(tabs,"MCP",() => select("mcp"));
  const picker = node(tools,"input");
  picker.type = "file";
  picker.hidden = true;
  const choose = button(tools,"导入",() => picker.click(),"folder-open");
  const add = button(tools,"新建",() => {
    const view = dismissableDialog("新建"+nameOf(kind),paint);
    returnFocus(view);
    editor(view,{kind},context());
  },"plus","primary");
  const description = node(page,"p","ext-caption");
  const search = node(page,"input","ext-search");
  search.type = "search";
  search.placeholder = "搜索名称或说明";
  search.setAttribute("aria-label","搜索扩展");
  const status = node(page,"div","ext-output");
  status.setAttribute("role","alert");
  const list = node(page,"div","ext-list");
  let kind = "skill", catalog, botId, revision = 0;
  const context = () => {
    const {root,bots} = catalog, selected = bots.find(b => b.id === botId);
    return {
      paint,root,bots,bot:selected,reload,
      operation(op, item, values = {}) {
        const previous = item.id ? {id:item.id,version:item.version} : {};
        return request(op,{root,...previous,...values});
      },
    };
  };
  function open(item, grantFocus = false) {
    const ctx = context(), view = dismissableDialog(item.name,paint);
    view.item = item;
    returnFocus(view,grantFocus);
    void view.run(async () => {
      await detail(view,await ctx.operation("read",item),ctx);
      if (grantFocus) view.focus = view.pane.querySelector(".ext-tool input") || view.actions.querySelector(".primary");
    });
  }
  function returnFocus(view, grantFocus = false) {
    view.restore = () => {
      if (!view.item || page.hidden || !page.closest("dialog").open) return;
      const row = [...list.children].find(node => node.dataset.extension === view.item.id);
      const ref = row?.querySelector(grantFocus ? ".ext-switch" : ".ext-inspect");
      (ref || add).focus({preventScroll:true});
    };
  }
  function render() {
    skill.setAttribute("aria-pressed",String(kind === "skill"));
    server.setAttribute("aria-pressed",String(kind === "mcp"));
    picker.accept = kind === "skill" ? ".md,.markdown,.txt" : ".json";
    choose.title = kind === "skill" ? "导入 SKILL.md 或 Markdown" : "导入 MCP JSON 配置";
    description.textContent = kind === "skill"
      ? "把常用流程写成技能，为当前工作区中的 Bot 单独启用。"
      : "连接本机 stdio 服务，为每个 Bot 选择可调用的工具。";
    list.replaceChildren();
    search.hidden = true;
    if (!catalog) return;
    const ctx = context();
    const records = catalog.items.filter(item => item.kind === kind);
    search.hidden = records.length <= 5;
    const needle = search.hidden ? "" : search.value.trim().toLowerCase();
    const matches = records.filter(row => (row.name+" "+row.description).toLowerCase().includes(needle));
    if (!matches.length) {
      const empty = node(list,"div","ext-empty");
      icon(empty,needle ? "search" : iconOf(kind));
      node(empty,"div",null,needle ? "没有匹配项" : "尚未添加" + nameOf(kind));
      node(empty,"small",null,needle ? "换一个名称或关键词再试" : kind === "skill" ?
        "新建技能，或导入 SKILL.md 文件" : "新建连接，或导入 JSON 配置文件");
    }
    for (const item of matches) {
      const row = node(list,"div","ext-entry");
      row.dataset.extension = item.id;
      const grant = grantOf(item,ctx.bot);
      const inspect = button(row,"",() => open(item),iconOf(kind),"ext-inspect");
      named(inspect,item.name);
      const info = node(inspect,"div");
      node(info,"u",null,item.name);
      let note = item.description || (grant ? "已启用" : "预览与编辑");
      if (kind === "mcp") note = item.detected ?
        item.toolCount + " 项工具" + (grant ? " · 已授权 " + grant.tools.length + " 项" : "") : "待检测";
      node(info,"small",null,note);
      if (!ctx.bot) continue;
      const label = (grant ? "停用" : "启用") + item.name;
      const toggle = named(button(row,"",async () => {
        if (!grant) return open(item,true);
        toggle.disabled = true;
        try {
          await assign(ctx,item,false);
          await reload();
          const next = [...list.children].find(node => node.dataset.extension === item.id);
          next?.querySelector("[role=switch]")?.focus({preventScroll:true});
        } catch (error) { status.textContent = problem(error); }
        finally { toggle.disabled = false; }
      },null,"ext-switch"),label);
      toggle.setAttribute("role","switch");
      toggle.setAttribute("aria-checked",String(!!grant));
    }
    if (!ctx.bot) hint(list,"新建一个本地 Bot 后即可为它启用扩展。");
    paint();
  }
  function select(type) {
    kind = type;
    status.textContent = search.value = "";
    render();
  }
  choice.onchange = () => {botId = choice.value; render();};
  search.oninput = render;
  picker.onchange = async () => {
    const file = picker.files[0];
    if (!file || !catalog) return;
    picker.value = "";
    const type = kind, ctx = context();
    status.textContent = "";
    try {
      if (file.size > 512 * 1024) throw Error("请选择小于 512 KiB 的 UTF-8 文件");
      const raw = new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      const drafts = type === "skill" ? [await skillDraft(raw,file.name)] : serverDrafts(raw);
      if (page.hidden || !page.closest("dialog").open || type !== kind || ctx.root !== catalog?.root) return;
      if (drafts.length === 1 && drafts[0].error) throw Error(drafts[0].error);
      const view = dismissableDialog("选择要导入的 MCP 服务",paint);
      returnFocus(view);
      if (drafts.length === 1) editor(view,drafts[0],ctx,true);
      else {
        for (const draft of drafts) {
          const row = button(view.pane,"",() => editor(view,draft,ctx,true),"blocks","ext-import");
          const info = node(row,"div");
          node(info,"u",null,draft.name);
          node(info,"small",null,draft.error || commandLine(draft));
          if (draft.error) {
            row.disabled = true;
          } else icon(row,"chevron-right");
        }
        button(view.actions,"取消",view.dismiss);
        paint();
      }
    } catch (error) { status.textContent = problem(error); }
  };
  async function reload(preferred) {
    const current = ++revision;
    const p = project();
    if (preferred) botId = preferred;
    refresh.disabled = add.disabled = choose.disabled = choice.disabled = true;
    status.textContent = "";
    if (catalog?.root !== p?.root) {
      catalog = null;
      render();
    }
    root.textContent = "正在读取工作区…";
    try {
      if (p?.target) throw Error("SSH 项目使用远端引擎配置，请切换到本地工作区管理扩展。");
      const dir = p?.root || await window.uwa.workspace();
      const result = await request("list",{root:dir});
      if (current !== revision) return;
      if (!result?.root || !Array.isArray(result.items)) throw Error("此版本的本地服务不支持扩展");
      catalog = result;
      if (!result.bots.some(b => b.id === botId)) botId = result.bots[0]?.id;
      root.textContent = p?.defaultWorkspace ? "默认工作区" : result.root.split(/[\\/]/).filter(Boolean).at(-1) || result.root;
      root.title = result.root;
      choice.replaceChildren(...result.bots.map(b => new Option(b.name,b.id)));
      if (botId) choice.value = botId;
      else choice.add(new Option("暂无 Bot",""));
      choice.disabled = !botId;
      add.disabled = choose.disabled = false;
      render();
    } catch (error) {
      if (current !== revision) return;
      catalog = null;
      choice.replaceChildren();
      root.textContent = p?.target ? "SSH 工作区" : "工作区不可用";
      root.title = "";
      status.textContent = problem(error);
      render();
    } finally { if (current === revision) refresh.disabled = false; }
  }
  render();
  return reload;
}

let show;
export function installExtensionSettings(options) {
  const d = document.querySelector("dialog.preferences");
  const nav = d.querySelector("nav");
  const page = node(d,"div","ext-settings");
  page.id = "extension-settings";
  page.hidden = true;
  const tab = button(nav,"Skills 和 MCP",() => show(),"book-open");
  tab.setAttribute("aria-controls",page.id);
  tab.setAttribute("aria-pressed","false");
  nav.querySelector('[aria-controls="update-settings"]')?.before(tab);
  const reload = mount(page,options);
  show = botId => {
    if (!d.open) document.querySelector("#settings").click();
    for (const item of nav.children) {
      item.setAttribute("aria-pressed",String(item === tab));
      d.querySelector("#" + item.getAttribute("aria-controls")).hidden = item !== tab;
    }
    page.scrollTop = 0;
    tab.focus();
    void reload(botId);
  };
  document.querySelector("#settings").addEventListener("click",() => {
    if (!page.hidden) void reload();
  });
  options.paint();
}
export function openExtensions({botId} = {}) { show?.(botId); }
