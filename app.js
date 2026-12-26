import { confirmOwner } from "./confirm-owner.js";
import { prepareServerOnConnect, inspectServerOnConnect, matchingOldClient, openMatchingOldClient, serverInstallInFlight } from "./ssh-connect.js";
import { openOfficial } from "./update-ui.js";
import "./ssh-connect.css";
import { chatTimelines } from "./timeline.js";
import { createReadingPositions, captureReading, restoreReading, readingId, localReadingId, markReading } from "./reading-position.js";
import { recordTool, activity } from "./activity.js";
import { contacts, addContact } from "./contacts.js";
import { showChatMenu } from "./chat-menu.js";
import { botMentions, canMentionAfter, mentionQuery, roomRecipients } from "./room.js";
import { proposalGuide, readProposal } from "./bot-proposals.js";
import { installMentionEditor } from "./mention-editor.js";
import { imeGuard, createDraftStore } from "./composer-input.js";
import { queue, queueOwners, queueRows, recoverQueues, finishQueuedRun, queueRequestKey, waitingForBot, pendingRange, movePending } from "./chat-queue.js";
import { orderedTabs, moveTab, savedChatTabs } from "./tab-order.js";
import "./composer-queue.css";
import {
  preferences,
  shortcut,
  sends,
  editorTheme,
  terminalTheme,
} from "./preferences.js";
import "./desktop-bridge.js";
import { wireWindowControls } from "./window-controls.js";
import { renderReply, richGuide } from "./rich.js";
import { modelControl } from "./model-catalog.js";
import { workspaceKey as key, remoteLabel, revisionChanged } from "./workspace-identity.js";
import "./style.css";
import "./desktop-shell.css";
import "./conversation.css";
import { activityGuide, beginActivities, finishActivities, activityText, activityStates } from "./bot-activities.js";
import { registerPlugin } from "./plugins.js";
import "./plugins.css";
import {openMaintenanceUI} from "./maintenance-ui.js";
import "./maintenance-ui.css";
import { executionTree, renderExecutionTree } from "./task-tree.js";
import "./task-tree.css";
import { sky } from "./art.js";
import { createIcons, icons } from "lucide";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import ace from "ace-builds/src-noconflict/ace";
import "ace-builds/src-noconflict/theme-tomorrow";
import "ace-builds/src-noconflict/theme-tomorrow_night";
import "ace-builds/src-noconflict/mode-javascript";
import "ace-builds/src-noconflict/mode-typescript";
import "ace-builds/src-noconflict/mode-python";
import "ace-builds/src-noconflict/mode-html";
import "ace-builds/src-noconflict/mode-css";
import "ace-builds/src-noconflict/mode-json";
import "ace-builds/src-noconflict/mode-markdown";
import "ace-builds/src-noconflict/mode-sh";
const $ = (s) => document.querySelector(s),
  el = (tag, parent, txt = "") => {
    let e = document.createElement(tag);
    e.textContent = txt;
    parent.append(e);
    return e;
  };
function icon(name) {
  let i = document.createElement("i");
  i.dataset.lucide = name;
  return i;
}
function paint() {
  createIcons({ icons });
}
function btn(parent, name, text, fn) {
  const b = el("button", parent);
  b.append(icon(name));
  el("u", b, text);
  b.onclick = fn;
  return b;
}
document
  .querySelectorAll("[data-icon]")
  .forEach((b) => b.prepend(icon(b.dataset.icon)));
const tree = $("#tree"), tools = $("#tools");
let projects = JSON.parse(localStorage.projects || "[]"),
  current,
  active,
  view = "files",
  tasks = [],
  timer,
  mention = false,
  revision = 0;
const name = (p) =>
  p.defaultWorkspace ? "默认工作区" : p.root.split(/[\\/]/).pop() || "/";
function notice(e) {
  let t = $("#toast");
  t.classList.remove("queue-feedback");
  t.classList.toggle("error", e instanceof Error);
  t.textContent = e.message || e;
  t.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (t.hidden = true), 6000);
}
function queueNotice(text){notice(text);$("#toast").classList.add("queue-feedback");}
window.onunhandledrejection = (e) => notice(e.reason);
async function api(p, op, extra = {}) {
  return window.uwa.request({ ...p, op, ...extra });
}
let modalGeneration=0;
function modal(title, fields, run) {
  if(activeSshAttempt?.dialogEpoch!==undefined)cancelSshAttempt(activeSshAttempt);
  const generation=++modalGeneration;
  let d = $("dialog"),
    box = $("#fields"),
    form = $("#modal");
  form.querySelector("h3").textContent = title;
  box.replaceChildren();
  form.querySelector("p").textContent = "";
  for (let [key, label, value, type] of fields) {
    const caption = el("label", box, label);
    const inp = el(type==="textarea"?"textarea":"input", box);
    if(type==="textarea")inp.rows=4;
    inp.name = key;
    inp.id = caption.htmlFor = "field-" + key;
    inp.value = value || "";
    inp.required = !["port", "memory", "model", "role"].includes(key);
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = form.querySelector(".primary");
    if(button.disabled)return;
    button.disabled = true;
    try {
      await run(Object.fromEntries(new FormData(form)));
      if(generation===modalGeneration&&d.open)d.close();
    } catch (e) {
      if(generation===modalGeneration)form.querySelector("p").textContent = e.message||String(e);
    } finally {
      if(generation===modalGeneration)button.disabled = false;
    }
  };
  form.querySelector(".primary").textContent = "确定";
  if (!d.open) d.showModal();
}
function cancelDialogSsh(){
  if(activeSshAttempt?.dialogEpoch===modalGeneration)cancelSshAttempt(activeSshAttempt);
}
$("#cancel").onclick = () => {cancelDialogSsh();$("dialog").close();};
$("dialog").addEventListener("cancel",cancelDialogSsh);
async function sshList(selected = "") {
  const { hosts, path } = await window.uwa.hosts();
  modal(
    "SSH 远程连接",
    [
      ["target", "SSH 别名或 user@host", selected],
      ["port", "覆盖端口（可选）"],
      ["root", "远程项目目录", "~"],
    ],
    async config=>connect(config,{interactive:true,autoServer:config.compatibility!=="on",dialogEpoch:modalGeneration}),
  );
  const box = $("#fields"),
    list = document.createElement("div");
  box.prepend(list);
  const header = el("div", list);
  header.className = "row";
  const label = el("u", header, "~/.ssh/config · " + hosts.length + " 台主机");
  label.title = path;
  el("b", header);
  btn(header, "plus", "添加主机", newHost).type = "button";
  btn(header, "refresh-cw", "", () => sshList()).type = "button";
  const rows = el("div", list);
  rows.className = "hosts";
  for (const alias of hosts) {
    const item = btn(rows, "monitor", alias, () => {
      $("#modal").elements.target.value = alias;
      rows
        .querySelectorAll("button")
        .forEach((b) => b.classList.toggle("active", b === item));
    });
    item.type = "button";
    if (selected === alias) item.classList.add("active");
  }
  const verify = btn(
    box,
    "fingerprint",
    "首次连接 · 在终端核对主机指纹",
    () => {
      const { target, port } = Object.fromEntries(new FormData($("#modal")));
      if (!target) return ($("#modal p").textContent = "请先选择主机");
      $("dialog").close();
      launch(null, null, null, { target, port });
    },
  );
  verify.type = "button";
  const details=el("details",box);details.className="ssh-connect-advanced";
  el("summary",details,"高级连接选项");
  const labelCompat=el("label",details);
  const compat=el("input",labelCompat);compat.type="checkbox";compat.name="compatibility";
  labelCompat.append(" 仅兼容连接旧项目（不自动安装；已配对/待验证项目不降级）");
  el("div",box,"连接会自动核对并首次安装/启动兼容 Uwa Server，不会自动维护升级；首次仍需独立核验指纹。").className="ssh-connect-disclosure";
  $("#modal .primary").textContent = "连接";
  paint();
}
function newHost() {
  modal(
    "添加 SSH 主机",
    [
      ["alias", "主机别名"],
      ["hostname", "HostName · 域名或 IP"],
      ["user", "User · 用户名（可选）"],
      ["port", "Port · 端口（可选）"],
      ["identity", "IdentityFile · 私钥路径（可选）"],
    ],
    async (data) => {
      const alias = await window.uwa.saveHost(data);
      setTimeout(() => sshList(alias), 0);
    },
  );
  const form = $("#modal");
  form.elements.user.required = form.elements.identity.required = false;
  btn($("#fields"), "key-round", "选择密钥文件", async () => {
    const file = await window.uwa.keyPath();
    if (file) form.elements.identity.value = file;
  }).type = "button";
  $("#modal .primary").textContent = "保存到 SSH 配置";
  paint();
}
$("#ssh").onclick = () => sshList();
async function pick() {
  const root = await window.uwa.pick();
  if (root) await connect({ root });
}
$("#openLocal").onclick = pick;
$("#project-menu")
  .querySelector(".project-actions")
  .addEventListener("click", () => {
    $("#project-menu").open = false;
  });
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#project-menu")) $("#project-menu").open = false;
});
function prepareProject(clone) {
  if (!gitPlugin.enabled) return;
  const fields = clone
    ? [["remote", "仓库地址（HTTPS 或 SSH，使用已有凭据）"]]
    : [];
  fields.push(["name", "新目录名称"]);
  modal(clone ? "克隆仓库" : "新建本地仓库", fields, async (data) => {
    const busy = $("#modal .primary");
    busy.textContent = clone ? "正在克隆…" : "正在创建…";
    try {
      const root = await window.uwa.createProject(data);
      if (root) await connect({ root });
    } finally {
      busy.textContent = "选择上级目录";
    }
  });
  $("#modal .primary").textContent = "选择上级目录";
  if (clone) {
    const f = $("#modal").elements;
    f.remote.oninput = () => {
      if (!f.namedItem("name").dataset.edited)
        f.namedItem("name").value = f.remote.value
          .trim()
          .split(/[/:]/)
          .pop()
          .replace(/\.git$/, "");
    };
    f.namedItem("name").oninput = () =>
      (f.namedItem("name").dataset.edited = "yes");
  }
}
$("#clone").onclick = () => prepareProject(true);
$("#init").onclick = () => prepareProject(false);
document
  .querySelectorAll("[data-action]")
  .forEach((b) => (b.onclick = () => $("#" + b.dataset.action).click()));
$("#scratch").onclick = () => launch();
function welcome() {
  document.body.classList.add("starting");
  $("#start").hidden = false;
  const list = $("#recent");
  list.replaceChildren();
  if (projects.length) small(list, "最近项目");
  for (const p of projects.slice(0, 4))
    btn(
      list,
      p.target ? "monitor" : "folder",
      p.defaultWorkspace ? name(p) : remoteLabel(p) + " · " + p.root,
      () => connect(p,p.target?{interactive:true,autoServer:!p.sshCompatibility}:{}),
    );
  sidebar();
}

window.uwa.onAction((action) => {
  if (action === "trayUnavailable") return notice("托盘不可用，请在设置中选择直接退出");
  if (action === "clone" || action === "init")
    prepareProject(action === "clone");
  else if (action === "folder") pick();
  else if (action === "ssh") sshList();
  else if (action === "shell") launch();
  else if (action === "new") { setSidebar(true); $("#new").click(); }
});

let connecting = 0,activeSshAttempt=null;
class SshCanceled extends Error {}
function cancelSshAttempt(attempt,superseded=false){
  if(!attempt||attempt.done)return;
  // A passive startup read owns no user-selected workspace. Yield to a
  // newer selection without leaving its failure card or late toast behind.
  attempt.superseded=!!(superseded&&attempt.restoring);
  attempt.canceled=true;
  attempt.done=true;
  if(activeSshAttempt===attempt)activeSshAttempt=null;
  if(connecting===attempt.seq)connecting++;
  const message=attempt.mutation?"已停止等待。远端安装可能仍在继续；请稍后重新连接核对，不会自动重试。":"已取消等待连接。";
  attempt.cancel(new SshCanceled(message));
  attempt.finish(attempt.superseded,message);
}
function sshProgress(config,seq,dialogEpoch,restoring=false){
  if(activeSshAttempt)cancelSshAttempt(activeSshAttempt);
  const global=dialogEpoch===undefined;
  const host=String(config.target)+(config.port?":"+config.port:"");
  const parent=global?document.body:$("#fields");
  const prior=global?$("#sshConnectionProgress"):parent.querySelector(".ssh-connect-progress");
  prior?.remove();
  const card=el("div",parent);card.className="ssh-connect-progress"+(global?" global":"");
  if(global)card.id="sshConnectionProgress";
  card.setAttribute("role","status");
  const line=row(card,"ssh-connect-line"),spinner=el("span",line);spinner.className="ssh-connect-spinner";
  spinner.setAttribute("aria-hidden","true");
  const title=el("strong",line),elapsed=small(line,"");el("b",line);
  const stop=el("button",line,"取消等待");stop.type="button";
  const detail=el("div",card);detail.className="ssh-connect-detail";
  const started=Date.now();
  let reject;
  const canceled=new Promise((_,r)=>{reject=r});canceled.catch(()=>{});
  const tick=()=>elapsed.textContent=Math.floor((Date.now()-started)/1000)+"s";
  tick();const timer=setInterval(tick,1000);
  const dialogButton=!global?$("#modal .primary"):null;
  const formFields=!global?[...$("#fields").querySelectorAll("input,button,select")].filter(x=>x!==stop):[];
  formFields.forEach(x=>x.disabled=true);
  if(dialogButton)dialogButton.textContent="连接中…";
  const attempt={seq,dialogEpoch,host,restoring,mutation:false,done:false,cancel:reject,
    stage(text,desc){title.textContent=host+" · "+text;detail.textContent=desc;card.dataset.stage=text;tick();},
    async wait(work,ms,mutation){
      if(attempt.done||seq!==connecting)throw new SshCanceled("已取消等待连接。");
      attempt.mutation=attempt.mutation||mutation;
      let timer;
      try{
        return await Promise.race([work,canceled,new Promise((_,r)=>{timer=setTimeout(()=>r(Error(mutation?"安装回执超时，可能已提交；请稍后重新连接核对，不会重复提交。":"SSH 阶段超时，请检查网络与主机密钥。")),ms);})]);
      }finally{clearTimeout(timer);}
    },
    finish(ok,error){
      clearInterval(timer);attempt.done=true;
      formFields.forEach(x=>x.disabled=false);
      if(dialogButton&&dialogEpoch===modalGeneration)dialogButton.textContent="连接";
      if(activeSshAttempt===attempt)activeSshAttempt=null;
      if(ok||!global){card.remove();return;}
      spinner.remove();stop.textContent="关闭";stop.onclick=()=>card.remove();
      card.dataset.stage=attempt.restoring&&attempt.canceled?"已取消":"失败";detail.textContent=error||"已取消等待连接。";
    }
  };
  stop.onclick=()=>cancelSshAttempt(attempt);
  activeSshAttempt=attempt;return attempt;
}
async function connect(config,options={}) {
  try {
    await groupsReady;
  } catch {}
  const interactive=!!(config.target&&options.interactive);
  const restoring=!!(config.target&&options.restore&&!interactive);
  const host=String(config.target)+(config.port?":"+config.port:"");
  if(interactive&&activeSshAttempt?.host===host&&!activeSshAttempt.restoring)return;
  if(activeSshAttempt)cancelSshAttempt(activeSshAttempt,true);
  const seq = ++connecting;
  const attempt=(interactive||restoring)?sshProgress(config,seq,options.dialogEpoch,restoring):null;
  const assertActive=()=>{if(seq!==connecting||attempt?.done)throw new SshCanceled("连接已取消或替换");};
  const awaitRpc=(work,ms=45000,mutation=false)=>attempt?attempt.wait(work,ms,mutation):work;
  let p,serverResult=null,promptFingerprint=false,ok=false;
  try{
    attempt?.stage(restoring?"恢复 SSH":"连接 SSH",restoring?"读取已保存的工作区；不会安装或升级 Server。":"验证已知主机密钥、远端用户和项目目录");
    let info=await awaitRpc(api(config,"info"));
    assertActive();
    let observed={...config,...info};
    p=projects.find(p=>key(p)===key(observed));
    const before=p?.binding||config.binding;
    if(revisionChanged(before,info.binding)){
      if(restoring)throw Error("已保存的 Git 基线已变化，请选择该项目并明确确认重新绑定。");
      attempt?.stage("核对 Git 基线","等待明确确认变更后的工作树和提交");
      if(!await confirmOwner("远程 Git 基线已变化。确认重新绑定项目？\n"+
        (before.branch||"detached")+" · "+(before.base.slice(0,12)||"无提交")+
        " → "+(info.binding.branch||"detached")+" · "+(info.binding.base.slice(0,12)||"无提交")+
        ((before.repoRoot!==info.binding.repoRoot)?"\nGit 工作树："+(before.repoRoot||"无")+" → "+(info.binding.repoRoot||"无"):"")+
        "\n已打开的编辑器和旧会话保留原基线，必要时请新开。")){ok=true;return;}
      assertActive();
    }
    // Preserve durable project trust even when reopening through another alias.
    observed.serverRequired=!!(p?.serverRequired||config.serverRequired);
    observed.serverSetupPending=!!(p?.serverSetupPending||config.serverSetupPending);
    if(interactive){
      delete observed.compatibility;
      if(options.autoServer!==false||observed.serverRequired||observed.serverSetupPending){
        observed.sshCompatibility=false;
        // Do not allow primary legacy RPC for an auto-prepared project until
        // independent pinned Server verification has actually succeeded.
        if(!observed.serverRequired)observed.serverSetupPending=true;
        try{
          const prepared=await prepareServerOnConnect(observed,{
            request:api,stage:(text,desc)=>attempt.stage(text,desc),
            wait:awaitRpc,assertActive
          });
          observed=prepared.observed;serverResult=prepared.status;
          promptFingerprint=prepared.prompt;
          p=projects.find(x=>key(x)===key(observed));
        }catch(error){
          if(error instanceof SshCanceled)throw error;
          assertActive();
          // An SSH workspace can still be shown, but no Bot primary legacy
          // mutation may occur; the setup status gives a concrete repair path.
          const reason=String(error.message||error);
          serverResult={state:observed.serverRequired||/pinned|trust store/i.test(reason)?"degraded":"setup",error:reason,required:!!observed.serverRequired};
        }
      }else{observed.sshCompatibility=true;}
    }
    assertActive();
    if(!p){p={...config};projects.unshift(p);}
    Object.assign(p,observed);
    if(p.serverSetupPending||p.serverRequired){
      remotePrimaryCatalogs.delete(remoteCatalogKey(p));
      for(const tab of tasks.filter(t=>t.p===p&&t.remoteSnapshot)){
        tab.remoteSnapshot={...tab.remoteSnapshot,serverRequired:true};tab.invalidate?.();
      }
    }
    delete p.compatibility;
    if(config.defaultWorkspace)p.defaultWorkspace=true;
    projects=[p,...projects.filter(x=>x!==p)];
    localStorage.projects=JSON.stringify(projects);
    if(serviceReady){
      try{await registerInboxDefaults(p);await ensurePrimaryGroups(p);}
      catch(error){console.error("Bot inbox workspace registration",error);}
    }
    assertActive();
    attempt?.stage("打开项目","已确认工作区，更新 Bot 和文件面板");
    show(p);panel();
    if(p.target){
      if(serverResult)updateServer(p,serverEndpointKey(p),serverResult);
      else void checkRemoteServer(p);
    }
    if(promptFingerprint&&!p.serverRequired&&p.binding?.nodeId){
      setTimeout(()=>{if(current===p&&!$("dialog").open&&!document.querySelector("dialog[open]"))verifyRemoteServer(p);},0);
    }
    ok=true;return p;
  }catch(error){
    if(error instanceof SshCanceled||seq!==connecting){if(error instanceof SshCanceled&&!attempt?.superseded)notice(error.message);return;}
    attempt?.finish(false,error.message||String(error));throw error;
  }finally{
    if(attempt&&!attempt.done)attempt.finish(ok);
  }
}

function sidebar() {
  const list = $("#projects");
  if (!current) $("#openTabs").replaceChildren();
  list.replaceChildren();
  $("#defaultWorkspace").hidden = projects.some((p) => p.defaultWorkspace);
  for (let p of projects) {
    let b = btn(list, p.target ? "monitor" : "folder", name(p), () =>
      connect(p,p.target?{interactive:true,autoServer:!p.sshCompatibility}:{}),
    );
    if (!p.defaultWorkspace) {
      b.title = remoteLabel(p) + " · " + p.root;
      small(b.querySelector("u"), b.title).className = "directoryLabel";
    }
    if (p === current) b.className = "selected";
    el("b", b);
    let remove = el("small", b, "×");
    remove.title = "移除项目";
    remove.onclick = (e) => {
      e.stopPropagation();
      if (tasks.some((t) => t.p === p))
        return notice("请先关闭此项目下的会话和文件");
      if (p === current) return notice("请先切换到其他项目");
      projects = projects.filter((x) => x !== p);
      localStorage.projects = JSON.stringify(projects);
      sidebar();
    };
  }
  if (current) drawTabs(current);
  paint();
}
function show(p, t) {
  if (!p) return;
  // Capture the outgoing DOM scope before changing pane visibility or selection.
  readingPositions.rememberBoard(board);
  document.body.classList.remove("starting");
  $("#forward").hidden = !p.target;
  current = p;
  active = t;
  mention = false;
  for (let s of $("#panes").children) s.hidden = s !== (t?.node || $("#team"));
  $("#chatTools").replaceChildren();
  if (!t) teamView(p, false);
  else records(p);
  $("#projectName").textContent = name(p);
  $("#projectName").title = p.defaultWorkspace ? "" : remoteLabel(p) + " · " + p.root;
  if (t) $("#title").textContent = t.label.slice(0, 25);
  $("#connection").textContent = p.target ? "SSH · " + remoteLabel(p) : "本地工作区";
  $("#connection").title = p.binding
    ? "节点 " + p.binding.nodeId + " · " + p.binding.root
    : p.target ? "历史 SSH 模式：仅校验 SSH 主机密钥，未固定 Uwa 节点或 Git 基线" : "";
  $("#branch").title = p.binding ? "固定基线：" + (p.binding.base || "无提交") : "";
  $("#branch").replaceChildren(icon("git-branch"), p.branch || "无分支");
  sidebar();
  t?.focus?.();
  if (innerWidth < 681) setSidebar(false);
  if (innerWidth < 981) document.body.classList.add("rightOff");
}
document.addEventListener("click", (e) => {
  for (const menu of document.querySelectorAll(".model-picker[open]")) {
    if (!menu.contains(e.target)) menu.open = false;
  }
  if (!e.target.closest("#newMenu summary")) $("#newMenu").open = false;
});
function validateBotName(name, id) {
  if (!name || /[@\r\n]/.test(name) ||
      profiles().some(b => b.id !== id && b.name === name) ||
      [...Object.values(engines), ...Object.values(legacyNames)].some(n => n.toLowerCase() === name.toLowerCase()))
    throw Error("请输入未使用的 Bot 名称");
}
$("#createBot").onclick = async () => {
  const list = profiles();
  const names = [
    "Milo",
    "Luna",
    "Koda",
    "Pico",
    "Nori",
    "Finn",
    "Yuki",
    "Remy",
    "Rio",
  ];
  let index = list.length;
  const defaultName = () =>
    names[index % 9] + (index >= 9 ? Math.floor(index / 9) + 1 : "");
  while (list.some((b) => b.name === defaultName())) index++;
  let avatar = index % 9;
  modal(
    "新建 Bot",
    [
      ["name", "名称", defaultName()],
      ["role", "角色（可选）"],
      ["memory", "工作偏好（可选）"],
    ],
    async ({ name, memory, engine, role }) => {
      name = name.trim();
      validateBotName(name);
      await ensureWorkspace();
      if (engine === "auto") engine = current.agents[0] || "codex";
      const profile = {
        id: uid(),
        agent: engine,
        model: defaults.model(engine),
        name,
        memory,
        role,
        avatar,
        color: list.length % teamPortraits.length,
        ...(current.target || !current.agents.includes(engine) ? {} : { inboxRoot: current.root }),
      };
      await serviceRequest("bot.create", profile);
      await syncProfiles();
      localStorage["preferred:" + key(current)] = engine;
      if(current.target || profile.remote)newConversation("solo",{profile});
      else await openPrimary(current,profile);
    },
  );
  $("#modal .primary").textContent = "创建 Bot";
  $("#fields input[name=role]").placeholder = "例如，产品设计师";
  $("#fields input[name=memory]").placeholder = "描述沟通方式和工作习惯";
  $("#fields").prepend(avatarPicker($("#fields"), avatar, (i) => (avatar = i)));
  const defaults = botDefaults($("#fields"), current);
};
function setSidebar(visible) {
  const hidden = document.body.classList.toggle("leftOff", !visible);
  const toggle = $("#collapse");
  toggle.setAttribute("aria-expanded", String(!hidden));
  toggle.title = hidden ? "展开侧栏" : "收起侧栏";
  toggle.setAttribute("aria-label", toggle.title);
}
$("#collapse").onclick = () => setSidebar(document.body.classList.contains("leftOff"));
$("#side").onclick = () => document.body.classList.toggle("rightOff");
const gitPlugin = registerPlugin({
  id: "git",
  icon: "git-branch",
  name: "Git",
  description: "创建或克隆仓库，查看差异、提交更改和浏览历史。",
  apply(enabled) {
    if (!enabled && view === "git") void panel("files");
    window.uwa.setGitMenuVisible?.(enabled).catch(notice);
  },
});
const peerPlugin = registerPlugin({
  id: "peer-routes",
  icon: "network",
  name: "跨节点路由",
  description: "管理不同节点间的 Bot 通信。关闭入口不会撤销已有授权。",
  apply() {
    if (current) {
      records(current);
      paint();
    }
  },
});
preferences(() => tasks);
function task(label, symbol) {
  let node = el("section", $("#panes")),
    bar = el("div", node);
  bar.className = "row bar";
  el("u", bar, label);
  el("b", bar);
  let surface = el("div", node);
  surface.className = "surface";
  let t = { node, bar, label, icon: symbol, p: current, surface };
  tasks.push(t);
  t.close = async () => {
    if(t.memoryBusy)return notice("正在保存记忆，请稍候");
    if (
      (t.dirty || t.memoryDirty || t.running) &&
      !await confirmOwner(t.dirty || t.memoryDirty ? "放弃未保存的修改？" : "结束正在运行的进程？")
    )
      return;
    if(!tasks.includes(t)||t.memoryBusy)return;
    const closingOrder=liveTabOrder(t.p),closingIndex=closingOrder.indexOf(t);
    t.dispose?.();
    node.remove();
    tasks = tasks.filter((x) => x !== t);
    if (active !== t) return sidebar();
    const next=closingOrder[closingIndex-1]||closingOrder[closingIndex+1];
    if (next) activateTab(t.p, next);
    else emptyChat();
  };
  btn(bar, "x", "关闭", t.close);
  show(current, t);
  return t;
}
async function launch(cli, prompt, forward, verify) {
  if (!current) await ensureWorkspace();
  if (!current) return;
  if (cli && !current.agents.includes(cli))
    return notice("请在目标机器安装并登录 " + cli + "，然后重新打开项目");
  let t = task(
    verify
      ? "SSH · " + verify.target
      : forward
        ? forward.local + " → " + forward.remote
        : prompt ||
          cli ||
          "终端 " + (1 + tasks.filter((t) => t.icon === "terminal").length),
    cli ? "bot" : "terminal",
  );
  t.bar.hidden = true;
  t.surface.classList.add("terminal");
  let term = new Terminal({
      fontSize: +localStorage.size || 14,
      cursorBlink: true,
      theme: terminalTheme(),
      scrollback: 8000,
    }),
    fit = new FitAddon();
  t.theme = () => {
    const theme = terminalTheme();
    t.surface.style.setProperty("--terminal-bg", theme.background);
    term.options.theme = theme;
  };
  term.loadAddon(fit);
  t.theme();
  term.open(t.surface);
  fit.fit();
  t.running = true;
  const channel = window.uwa.open(
    {
      ...t.p,
      ...verify,
      ...(verify ? {binding: undefined} : {}),
      verify: !!verify,
      agent: cli,
      prompt,
      forward,
      cols: term.cols,
      rows: term.rows,
    },
    (data) => {
      if (data === null) {
        t.running = false;
        term.write("\r\n[连接已关闭]");
      } else term.write(data);
    },
  );
  term.onData((input) => window.uwa.send(channel, { input }));
  term.onResize((size) => window.uwa.send(channel, size));
  let observer = new ResizeObserver(() => {
    if (!t.node.hidden) fit.fit();
  });
  observer.observe(t.surface);
  t.resize = (n) => {
    term.options.fontSize = n;
    fit.fit();
  };
  t.dispose = () => {
    observer.disconnect();
    window.uwa.close(channel);
    term.dispose();
  };
  t.focus = () => term.focus();
  t.focus();
}
$("#forward").onclick = () =>
  modal(
    "SSH 端口转发",
    [
      ["local", "本机端口", "3000"],
      ["remote", "远端回环地址端口", "3000"],
    ],
    (data) => {
      if (
        !Object.values(data).every(
          (n) => /^[1-9]\d{0,4}$/.test(n) && +n <= 65535,
        )
      )
        throw Error("请输入有效端口");
      launch(null, null, data);
    },
  );
$("#shell").onclick = () => launch();
async function openFile(path, line) {
  let p = current;
  if (mention === "team") {
    brief.value += " @" + path + " ";
    brief.dispatchEvent(new Event("input"));
    mention = false;
    $("#brief").focus();
    return;
  }
  let t = tasks.find((t) => t.p === p && t.path === path);
  if (!t) {
    const opened = { ...p };
    let file = await api(opened, "read", { path });
    if (current !== p) return;
    t = task(path.split("/").pop(), "file-code");
    t.path = path;
    let ed = (t.ed = ace.edit(t.surface));
    let mode = {
      js: "javascript",
      ts: "typescript",
      py: "python",
      md: "markdown",
      json: "json",
      css: "css",
      html: "html",
      sh: "sh",
    }[path.split(".").pop()];
    t.theme = () => ed.setTheme(editorTheme());
    t.theme();
    ed.session.setUseWorker(false);
    if (mode) ed.session.setMode("ace/mode/" + mode);
    ed.setOptions({
      fontSize: +localStorage.size || 14,
      showPrintMargin: false,
    });
    ed.setValue(file.body, -1);
    ed.on("change", () => {
      if (!t.dirty) {
        t.dirty = true;
        sidebar();
      }
    });
    t.focus = () => {
      ed.resize();
      ed.focus();
    };
    t.dispose = () => ed.destroy();
    t.resize = (n) => ed.setFontSize(n);
    t.save = async () => {
      if (t.busy || !t.dirty) return;
      t.busy = true;
      try {
        let body = ed.getValue();
        file.version = await api(opened, "save", {
          body,
          path,
          version: file.version,
        });
        t.dirty = body !== ed.getValue();
        sidebar();
        if (view === "git") panel();
      } finally {
        t.busy = false;
      }
    };
    btn(t.bar, "save", "保存", t.save);
    paint();
  }
  show(p, t);
  if (line) t.ed.gotoLine(line, 0, true);
}
async function directory(p, parent, base = "", depth = 0) {
  for (let [key, folder] of await api(p, "list", { path: base })) {
    let path = base + key,
      child;
    let b = btn(
      parent,
      folder
        ? "folder"
        : /\.(js|ts|html|py)$/.test(key)
          ? "file-code"
          : "file-text",
      key,
      async () => {
        if (!folder) return openFile(path);
        if (child) {
          child.remove();
          child = null;
          b.querySelector("svg").replaceWith(icon("folder"));
          paint();
          return;
        }
        child = document.createElement("div");
        b.after(child);
        b.querySelector("svg").replaceWith(icon("folder-open"));
        paint();
        await directory(p, child, path + "/", depth + 1);
      },
    );
    b.style.paddingLeft = 8 + depth * 13 + "px";
    b.className = folder
      ? "folder"
      : /\.(js|json|ts)$/.test(key)
        ? "code"
        : /\.(md|css|html)$/.test(key)
          ? "web"
          : "";
  }
  paint();
}
async function panel(tab = view) {
  if (!current) return;
  if (tab === "git" && !gitPlugin.enabled) return;
  if (tab !== "files") mention = false;
  view = tab;
  let p = current,
    id = ++revision;
  for (let b of document.querySelectorAll("article header button"))
    b.classList.toggle("active", b.id === tab);
  tools.replaceChildren();
  tree.replaceChildren();
  let container = el("div", tree);
  if (tab === "files") {
    el("u", tools, name(p));
    el("b", tools);
    for (let folder of [false, true])
      btn(tools, folder ? "folder-plus" : "file-plus", "", () =>
        modal(
          folder ? "新建目录" : "新建文件",
          [["path", "相对于项目根目录的路径"]],
          async ({ path }) => {
            await api(p, "create", { path, folder });
            if (current !== p) return;
            panel();
            if (!folder) await openFile(path);
          },
        ),
      ).title = folder ? "新建目录" : "新建文件";
    btn(tools, "refresh-cw", "", () => panel()).title = "刷新";
    paint();
    await directory(p, container);
  } else if (tab === "find") {
    let input = el("input", tools);
    input.placeholder = "全文搜索，回车确认";
    input.focus();
    input.onkeydown = async (e) => {
      if (e.key !== "Enter" || !input.value) return;
      container.textContent = "搜索中…";
      let hits = await api(p, "search", { query: input.value });
      container.textContent = hits.length + " 条结果（最多 100）";
      for (let [path, line, text] of hits)
        btn(container, "file", path + ":" + line + " " + text, () =>
          openFile(path, line),
        ).title = text;
      paint();
    };
  } else {
    btn(tools, "refresh-cw", "", () => panel());
    btn(tools, "plus", "暂存全部", async () => {
      await api(p, "stage");
      panel();
    });
    btn(tools, "check", "提交", () =>
      modal("提交已暂存的更改", [["message", "提交说明"]], async (q) => {
        const committed = await api(p, "commit", q);
        // Pinned commit returns the new revision from the same SSH operation,
        // never silently advance it using a second connection.
        const info = p.binding ? committed.info : await api(p, "info");
        if (p.target && !p.binding && info.binding)
          throw Error("提交后发现 Uwa 节点身份，请重新连接，勿重复提交");
        Object.assign(p, info);
        localStorage.projects = JSON.stringify(projects);
        if (p === current) {
          if (!active && !selectedGroup) teamView(p);
          panel();
        }
      }),
    );
    btn(tools, "history", "", async () => {
      container.replaceChildren();
      el("pre", container, await api(p, "log"));
    }).title = "提交历史";
    paint();
    if (!p.repository) {
      el("pre", container, "该目录没有 Git 仓库。可通过新建本地仓库创建项目。");
      return;
    }
    if (!p.head)
      el(
        "div",
        container,
        "尚无提交。先添加文件，检查下方列表，暂存并提交后即可创建独立工作树。",
      ).className = "hint";
    let status = await api(p, "status");
    if (revision === id)
      el("pre", container, status.trim() || "没有待提交的更改");
  }
  paint();
}
for (let k of ["files", "find", "git"]) $("#" + k).onclick = () => panel(k);
window.onkeydown = (e) => {
  if (!(e.metaKey || e.ctrlKey) || $("dialog[open]")) return;
  if (e.key === "s" && active?.save) {
    e.preventDefault();
    active.save();
  }
  if (e.key === "w") {
    e.preventDefault();
    $("#openTabs .current button:last-child")?.click();
  }
  if (e.key === "k") {
    e.preventDefault();
    setSidebar(true);
    $("#new").click();
  }
  if (e.key === "\x60") {
    e.preventDefault();
    launch();
  }
};
window.uwa.windowControls?.onExitRequest?.(async () =>
  await confirmOwner("退出 Uwa？未保存的编辑和草稿可能丢失，终端及远程进程可能结束。"));
window.onbeforeunload = (e) => {
  if ([...runs.values()].some(token => token.remote) || [...queueEdits.values()].some(edit=>edit.text!==edit.entry.text) || (drafts.storageFailed&&[...drafts.values()].some(Boolean)) ||
      [...drafts.keys()].some(id=>!id.includes(":") && drafts.get(id)) ||
      (brief.value.trim() && !brief.dataset.context?.includes(":")) ||
      tasks.some((t) => t.running || t.dirty || t.memoryDirty || t.memoryBusy)) {
    e.preventDefault();
    e.returnValue = true;
  }
};
paint();
document.body.classList.add(window.uwa.mac ? "mac" : "overlay");
wireWindowControls(window.uwa);
if (window.uwa.mac) $("kbd").textContent = "⌘ K";
async function openWorkspace() {
  await connect({ root: await window.uwa.workspace(), defaultWorkspace: true });
}
$("#defaultWorkspace").onclick = openWorkspace;
async function ensureWorkspace() {
  if (!current) await openWorkspace();
  if (!current) throw Error("无法打开默认工作区");
}
async function boot() {
  const initialOwner=connecting;
  groupsReady = loadGroups();
  try {
    await groupsReady;
  } catch (error) {
    console.error("Local chat history", error);
    notice("本地聊天记录读取失败：" + (error?.message || error));
  }
  try {
    await syncProfiles(true);
    serviceReady = true;
    restoreRuns();
  } catch (error) {
    notice("Service API 暂不可用：" + error.message);
  }
  // A user selection made during local initialization already owns the UI.
  // Do not start an older passive restoration on top of it.
  if(current||connecting!==initialOwner){
    // If a fast local selection finished before the service API became
    // ready, initialize its own Bot registry without taking the UI back.
    const selected=current;
    if(selected&&serviceReady){
      try{await registerInboxDefaults(selected);await ensurePrimaryGroups(selected);}
      catch(error){console.error("Bot inbox workspace registration",error);}
    }
    return;
  }
  const saved=projects[0];
  const restoring=!!saved?.target;
  if(restoring)welcome(); // Recent/local actions stay usable during slow SSH.
  let bootOwner=connecting;
  const ownsBoot=()=>!current&&connecting===bootOwner;
  try {
    if(saved){
      const opening=connect(saved,restoring?{restore:true}:{});
      bootOwner=connecting;
      if(!await opening&&ownsBoot()&&!restoring)welcome();
    }else if(profiles().length||savedRooms().length){
      const root=await window.uwa.workspace();
      if(!ownsBoot())return;
      const opening=connect({root,defaultWorkspace:true});bootOwner=connecting;
      await opening;
    }else welcome();
  } catch(e) {
    if(!ownsBoot())return;
    notice(e);
    if(!restoring)welcome();
  }
}

// A project has a reusable team. Each dispatch snapshots the profiles and
// stores independent threads so later roster edits never change past runs.
const runs = new Map(),
  groups = [],
  colors = ["#ac94ff", "#68cfbe", "#eeb074", "#83b7ff", "#e98cb3", "#96d781"];
const brief = $("#brief"),
  board = $("#board"),
  mode = $("#mode"),
  scope = $("#scope");
const bindTimelines = chatTimelines(board);
const readingPositions = createReadingPositions();
let db,
  dbPromise,
  groupsReady = Promise.resolve(),
  selectedGroup = null,
  focusBot = null,
  roster = [],
  projectKey = "",
  isolated = false;
const now = () => Date.now();
const uid = () => crypto.randomUUID().replaceAll("-", "").slice(0, 12);
const busy = (b) => runs.has(b.id);
const status = (b) => (runs.get(b.id)?.stopping ? "取消中" : busy(b) ? "运行中" : b.state || "待分配");
const projectGroups = (p) =>
  groups.filter((g) => key(g.p) === key(p) && !archived(g) &&
    (!g.primary || primaryRegistry.get(key(p)+":"+g.profile?.id)===g.id));
const engines = {
  codex: "Codex",
  claude: "Claude Code",
  gemini: "Gemini",
  opencode: "OpenCode",
};
function row(parent, cls = "") {
  let r = el("div", parent);
  r.className = "row " + cls;
  return r;
}
function small(parent, s) {
  return el("small", parent, s);
}
function processingStatus(parent,text) {
  const status=row(parent,"processing-status");
  status.setAttribute("role","status");
  const spinner=el("span",status);spinner.className="processing-spinner";spinner.setAttribute("aria-hidden","true");
  small(status,text);
}
function choice(parent, items, value, fn) {
  let s = el("select", parent);
  for (const [k, v] of items) el("option", s, v).value = k;
  s.value = value;
  s.onchange = () => fn(s.value);
  return s;
}
// Stable positions in the 3 × 3 portrait sheet, independent of chat order.
const legacyNames = {
  codex: "Theo",
  claude: "Iris",
  opencode: "Raven",
  gemini: "Nova",
};
const portraits = { codex: 0, claude: 1, gemini: 2, opencode: 3 };
const teamPortraits = [5, 4, 6, 7, 8, 0];
function badge(parent, b, direct = false) {
  parent.style.setProperty("--bot", colors[b.color % colors.length]);
  const a = el("div", parent);
  a.className = "avatar";
  a.setAttribute("aria-hidden", "true");
  const tile =
    b.avatar ?? (direct ? portraits[b.agent] : teamPortraits[b.color]) ?? 0;
  a.classList.toggle("raven", tile === portraits.opencode);
  a.style.backgroundPosition = `${(tile % 3) * 50}% ${Math.floor(tile / 3) * 50}%`;
}
function openDb() {
  if (db) return Promise.resolve(db);
  if (!dbPromise)
    dbPromise = new Promise((ok, fail) => {
      const req = indexedDB.open(
        "orbit-team" /* Keep existing chat storage across the rename. */,
        1,
      );
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("tasks"))
          req.result.createObjectStore("tasks", { keyPath: "id" });
      };
      req.onsuccess = () => {
        db = req.result;
        const reset = () => {
          db = dbPromise = null;
        };
        db.onversionchange = () => {
          db?.close();
          reset();
        };
        db.onclose = reset;
        ok(db);
      };
      req.onerror = () => {
        dbPromise = null;
        fail(req.error || Error("本地聊天记录不可用"));
      };
    });
  return dbPromise;
}
async function loadGroups() {
  const database = await openDb();
  const data = await new Promise((ok, fail) => {
    const req = database.transaction("tasks").objectStore("tasks").getAll();
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  const people = profiles();
  for (const g of data.sort((a, b) => b.time - a.time)) {
    for (const b of g.bots)
      if (["运行中", "排队中", "取消中", "正在发送"].includes(b.state)) b.state = "状态未知";
    const recoveredQueue=recoverQueues(g,uid);
    const legacy = g.mode === "solo" && !g.profile;
    if (legacy) {
      const b = g.bots[0];
      if (b.name === engines[b.agent]) b.name = legacyNames[b.agent];
      const id = "legacy-" + b.agent;
      g.profile = {
        id,
        name: b.name,
        agent: b.agent,
        avatar: portraits[b.agent],
        color: b.color,
        memory: "",
      };
      if (!people.some((p) => p.id === id)) {
        people.push(g.profile);
        localStorage["uwa.contacts.profiles"] = JSON.stringify(people);
      }
    }
    groups.push(g);
    if (legacy || recoveredQueue) saveGroup(g);
  }
}
async function persistGroup(g) {
  if(!groups.includes(g))throw Error("会话已删除");
  const database = await openDb();
  return new Promise((resolve,reject)=>{
    const tx=database.transaction("tasks","readwrite");
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(Error("保存失败，请检查本地磁盘空间"));
    tx.objectStore("tasks").put(g);
  });
}
function saveGroup(g) {
  if(!groups.includes(g))return;
  void persistGroup(g).catch(notice);
}
const chatTabs = new Map();
const lastTabs = new Map();
const tabOrders=new Map(),restoredTabProjects=new Set();
let chatTab,tabDrag=null,tabDragClick=null;
function restoreChatTabs(p){
  const id=key(p);if(!serviceReady||restoredTabProjects.has(id))return;
  restoredTabProjects.add(id);
  const saved=savedChatTabs(localStorage["uwa.open-tabs:"+id],projectGroups(p));
  const chats=tabsFor(p),existing=chats.slice();
  const restored=saved.tabs.map(({group,focus})=>existing.find(t=>t.group===group)||{
    id:uid(),group,focus,mode:group.mode,agent:group.bots.find(b=>b.id===focus)?.agent||group.bots[0]?.agent,
    roster:group.bots.map(({name,agent,model,color,memory,role,avatar,profileId})=>({name,agent,model,color,memory,role,avatar,profileId})),isolated:!!group.isolate
  });
  chats.splice(0,chats.length,...orderedTabs(restored,[...restored,...existing]));
  if(!lastTabs.has(id)){
    const selected=restored.find(t=>t.group.id===saved.active)||restored.at(-1);
    if(selected)lastTabs.set(id,selected);
  }
}
function liveTabOrder(p){
  const id=key(p),live=[...tabsFor(p),...tasks.filter(t=>t.p===p)];
  const ordered=orderedTabs(tabOrders.get(id)||[],live);tabOrders.set(id,ordered);return ordered;
}
function persistTabOrder(p,entries){
  const id=key(p);if(!restoredTabProjects.has(id))return;
  const durable=entries.filter(t=>t.group&&groups.includes(t.group)&&!archived(t.group));
  const active=lastTabs.get(id)?.group?.id;
  try{const storageKey="uwa.open-tabs:"+id,encoded=JSON.stringify({tabs:durable.slice(0,100).map(t=>({id:t.group.id,focus:t.focus})),active:durable.some(t=>t.group.id===active)?active:null});if(localStorage[storageKey]!==encoded)localStorage[storageKey]=encoded;}
  catch(error){console.warn("Unable to persist tab order",error.message);}
}
function reorderTab(p,t,to){
  if(current!==p)return;
  const entries=liveTabOrder(p);if(!moveTab(entries,t,to))return;
  tabOrders.set(key(p),entries);persistTabOrder(p,entries);drawTabs(p);paint();
}
function tabsFor(p) {
  const id = key(p);
  if (!chatTabs.has(id)) chatTabs.set(id, []);
  return chatTabs.get(id);
}
function rememberTab(p) {
  const tabs = tabsFor(p);
  if (!chatTab || !tabs.includes(chatTab)) {
    chatTab = tabs.find((t) => selectedGroup && t.group === selectedGroup) || {
      id: uid(),
    };
    if (!tabs.includes(chatTab)) tabs.push(chatTab);
  }
  lastTabs.set(key(p), chatTab);
  Object.assign(chatTab, {
    group: selectedGroup,
    focus: focusBot,
    mode: mode.value,
    agent: chatTab.harness || chatTab.profile?.agent || preferred(p),
    roster,
    isolated,
  });
  drawTabs(p);
}
function activateTab(p, t) {
  if (t.node) return show(p, t);
  chatTab = t;
  selectedGroup = t.group;
  focusBot = t.focus;
  mode.value = t.mode;
  roster = t.roster;
  isolated = t.isolated;
  if (!selectedGroup && !t.profile && t.mode === "solo")
    localStorage["preferred:" + key(p)] = t.agent;
  show(p);
}
function draftTitle(t) {
  const text = brief.dataset.context === t.id ? brief.value : drafts.get(t.id);
  return text?.trim().slice(0, 45) || (t.profile?"新任务":"新会话");
}
const tabFocusIds = new WeakMap();
function drawTabs(p) {
  const strip = $("#openTabs");
  const focusKey = strip.contains(document.activeElement) ? document.activeElement.dataset.tabKey : null;
  strip.replaceChildren();
  const chats = tabsFor(p);
  const entries=liveTabOrder(p);
  persistTabOrder(p,entries);
  for (const t of entries) {
    const selected = active ? active === t : chatTab === t;
    const wrap = el("div", strip);
    if (!tabFocusIds.has(t)) tabFocusIds.set(t, t.id || uid());
    const tabKey = tabFocusIds.get(t);
    wrap.className = "tabItem" + (selected ? " current" : "");
    const chatContext = t.group?.mode === "solo"
      ? t.group.profile?.name || t.group.bots[0]?.name
      : t.group?.teamName;
    const title = t.node
      ? (t.dirty || t.memoryDirty ? "● " : "") + t.label
      : (t.group?.title && chatContext ? `${chatContext} · ${t.group.title}` : t.group?.title) ||
        (t.mode === "solo"
          ? (t.profile?.name || legacyNames[t.agent]) + " · " + draftTitle(t)
          : t.teamName || "新 Bot 群");
    const tab = btn(
      wrap,
      t.icon ||
        ((t.group?.mode || t.mode) === "solo" && "message-circle") ||
        "users",
      title.slice(0, 60),
      () => {if(!tabDrag&&!tabDragClick)activateTab(p,t);},
    );
    tab.title = t.path || title;
    tab.dataset.tabKey = tabKey + ":open";
    tab.className = "tab-open";
    tab.setAttribute("aria-label", title);
    tab.setAttribute("aria-current", String(selected));
    tab.draggable=true;tab.setAttribute("aria-keyshortcuts","Alt+ArrowLeft Alt+ArrowRight");
    tab.onkeydown=e=>{if(e.altKey&&["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();const i=liveTabOrder(p).indexOf(t);reorderTab(p,t,i+(e.key==="ArrowLeft"?-1:1));}};
    tab.ondragstart=e=>{
      if(current!==p||!liveTabOrder(p).includes(t)){e.preventDefault();return;}
      tabDrag={p,tab:t};e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain","uwa-tab:"+tabKey);wrap.classList.add("dragging");
    };
    tab.ondragend=()=>{tabDrag=null;strip.querySelectorAll(".dragging,.drop-before,.drop-after").forEach(x=>x.classList.remove("dragging","drop-before","drop-after"));};
    const dropPosition=e=>{
      if(!tabDrag||tabDrag.p!==p||tabDrag.tab===t||current!==p)return null;
      const order=liveTabOrder(p),source=order.indexOf(tabDrag.tab),target=order.indexOf(t);
      if(source<0||target<0)return null;
      const after=e.clientX>wrap.getBoundingClientRect().left+wrap.getBoundingClientRect().width/2;
      const raw=target+(after?1:0);return {after,to:raw-(source<raw?1:0)};
    };
    wrap.ondragover=e=>{const pos=dropPosition(e);if(!pos)return;e.preventDefault();e.dataTransfer.dropEffect="move";wrap.classList.toggle("drop-before",!pos.after);wrap.classList.toggle("drop-after",pos.after);};
    wrap.ondragleave=e=>{if(!wrap.contains(e.relatedTarget))wrap.classList.remove("drop-before","drop-after");};
    wrap.ondrop=e=>{const pos=dropPosition(e);if(!pos)return;e.preventDefault();const moved=tabDrag.tab;tabDrag=null;tabDragClick=moved;setTimeout(()=>{if(tabDragClick===moved)tabDragClick=null;},120);reorderTab(p,moved,pos.to);};
    const close = btn(wrap, "x", "", async () => {
      if (t.node) return t.close();
      if (
        !t.group &&
        (brief.dataset.context === t.id ? brief.value : drafts.get(t.id)) &&
        !await confirmOwner("放弃这份未发送的草稿？")
      )
        return;
      if(!chats.includes(t))return;
      const closingOrder=liveTabOrder(p),closingIndex=closingOrder.indexOf(t);
      chats.splice(chats.indexOf(t), 1);
      drafts.delete(t.id);
      if (brief.dataset.context === t.id) brief.value = "";
      if (lastTabs.get(key(p)) === t) lastTabs.delete(key(p));
      if (!selected) records(p);
      if (!selected) {
        drawTabs(p);
        paint();
        return;
      }
      const next=closingOrder[closingIndex-1]||closingOrder[closingIndex+1];
      if (next) activateTab(p, next);
      else emptyChat();
    });
    close.title = "关闭标签";
    close.dataset.tabKey = tabKey + ":close";
    close.className = "tab-close";
    close.setAttribute("aria-label", "关闭 " + title.slice(0, 32));
  }
  const focused=focusKey&&[...strip.querySelectorAll("[data-tab-key]")].find(button => button.dataset.tabKey===focusKey);
  focused?.focus({preventScroll:true});
  (focused?.closest(".tabItem")||strip.querySelector(".current"))?.scrollIntoView({block:"nearest",inline:"nearest"});
}
window.addEventListener("resize",()=>$("#openTabs .current")?.scrollIntoView({block:"nearest",inline:"nearest"}));
function avatarPicker(parent, selected, change) {
  const avatars = row(parent, "portraits");
  for (let i = 0; i < 9; i++) {
    const button = el("button", avatars);
    button.type = "button";
    button.setAttribute("aria-label", "头像 " + (i + 1));
    badge(button, { avatar: i, color: i });
    button.setAttribute("aria-pressed", String(i === selected));
    button.onclick = () => {
      change(i);
      for (const item of avatars.children)
        item.setAttribute("aria-pressed", String(item === button));
    };
  }
  return avatars;
}
function defaultModel(p, profile) {
  // Old desktop versions kept a per-project preference until a Bot was configured.
  return profile.model ?? localStorage["model:" + key(p) + profile.id] ?? "";
}
function botDefaults(parent, p, profile, dirty = () => {}) {
  const pair = el("div", parent);
  pair.className = "bot-defaults";
  const choices = Object.entries(engines);
  if (!p) choices.unshift(["auto", "自动选择"]);
  const initial = profile?.agent ?? (!p ? "auto"
    : p.agents.includes(preferred(p)) ? preferred(p) : p.agents[0] || "codex");
  const selected = new Map();
  if (profile) selected.set(initial, defaultModel(p, profile));
  const engineSlot = el("div", pair);
  small(engineSlot, "默认引擎");
  const engine = choice(engineSlot, choices, initial, () => {
    draw();
    dirty();
  });
  engine.name = profile ? "bot-engine" : "engine";
  engine.setAttribute("aria-label", "默认引擎");
  const modelSlot = el("div", pair);
  small(modelSlot, "默认模型");
  const menu = el("div", modelSlot);
  const model = agent => selected.get(agent) ?? "";
  function draw() {
    menu.replaceChildren();
    const agent = engine.value;
    if (agent === "auto") {
      const hint = el("button", menu, "跟随引擎");
      hint.type = "button";
      hint.disabled = true;
      hint.title = "先选择具体引擎即可指定模型";
      return;
    }
    const picker = mountModel(menu, p || {}, agent, model(agent), value => {
      selected.set(agent, value);
      dirty();
    });
    picker.querySelector("summary").setAttribute("aria-label", "默认模型");
  }
  draw();
  function reset(next) {
    selected.clear();
    selected.set(next.agent, defaultModel(p, next));
    engine.value = next.agent;
    draw();
  }
  return { engine, model, reset };
}
function refreshBotDefaults(profile, next) {
  for (const [project, tabs] of chatTabs)
    for (const tab of tabs) {
      if (tab.profile?.id !== profile.id || tab.group) continue;
      const previous = tab.profile.model ?? localStorage["model:" + project + profile.id] ?? "";
      if (!tab.harness && (tab.profile.agent !== next.agent || tab.model === previous))
        delete tab.model;
      tab.profile = next;
      tab.agent = tab.harness || next.agent;
    }
  // Primary tabs are pre-created at startup, before the owner sends anything.
  for (const group of groups) {
    if (!group.primary || group.profile?.id !== profile.id) continue;
    const bot = group.bots[0];
    if (bot.log.length || bot.harnessModels || harnessLocked(group, bot) ||
        primaryViews.get(group.id)?.turns?.length || bot.agent !== profile.agent ||
        bot.model !== defaultModel(group.p, profile)) continue;
    group.profile = { ...next };
    Object.assign(bot, { name: next.name, agent: next.agent, model: defaultModel(group.p, next) });
    saveGroup(group);
  }
}
// Only the owner's explicit confirmation on a chat card calls this function.
async function applyBotProposal({ id, name, agent, model, role = "", memory = "" }) {
  const project = current;
  if (!project || project.target) throw Error("请在本地工作区管理 Bot");
  const creating = id === undefined;
  const profile = creating ? undefined : profiles().find(b => b.id === id);
  if (!creating && (!profile || profile.remote)) throw Error("找不到可编辑的本地 Bot");
  if (agent === undefined && profile) agent = profile.agent;
  if (!Object.hasOwn(engines, agent)) throw Error("请选择支持的引擎");
  if (profile?.inboxModel && profile.agent !== agent)
    throw Error("此 Bot 指定了自动收件模型，请在 Bot 设置里一起调整引擎和收件模型");
  if (profile?.inboxRoot === project.root && !project.agents.includes(agent))
    throw Error("此 Bot 已启用自动收件，请先安装所选引擎");
  const editor = profile && tasks.find(t => t.botId === id);
  if (editor?.dirty) throw Error("请先保存或放弃这个 Bot 未保存的设置");
  let next;
  if (creating) {
    name = typeof name === "string" ? name.trim() : "";
    validateBotName(name);
    const index = profiles().length;
    next = await serviceRequest("bot.create", {
      id: uid(), name, agent, model: model ?? "", role, memory,
      color: index % teamPortraits.length, avatar: index % 9, inboxRoot: null,
    });
  } else {
    // Send a patch so a proposed edit cannot overwrite any other settings.
    next = await serviceRequest("bot.update", { id, agent, ...(model === undefined ? {} : { model }) });
    refreshBotDefaults(profile, next);
    if (editor && !editor.dirty) editor.refreshDefaults(next);
  }
  await syncProfiles();
  if (creating) await ensurePrimaryGroup(project, next);
  if (current) {
    records(current);
    paint();
  }
  return next;
}
function editBot(profile) {
  const existing = tasks.find((t) => t.botId === profile.id);
  if (existing) {
    existing.p = current;
    return show(current, existing);
  }
  const t = task(profile.name + " · 设置", "settings");
  t.botId = profile.id;
  t.bar.hidden = true;
  t.surface.classList.add("botSettings");
  const form = el("form", t.surface);
  el("h2", form, "Bot 设置");
  const hint = el(
    "div",
    form,
    "默认引擎和模型仅对新会话生效。",
  );
  hint.className = "hint";
  function dirty() {
    if (!t.dirty) {
      t.dirty = true;
      sidebar();
    }
  }
  let avatar = profile.avatar ?? teamPortraits[profile.color] ?? 0;
  avatarPicker(form, avatar, (value) => {
    avatar = value;
    dirty();
  });
  const field = (label, tag, value, parent = form) => {
    const wrap = el("label", parent, label);
    const input = el(tag, wrap);
    input.value = value || "";
    input.oninput = dirty;
    return input;
  };
  const name = field("名称", "input", profile.name);
  name.required = true;
  const role = field("角色", "input", profile.role || "");
  role.placeholder = "例如，产品设计师";
  const { engine, model, reset } = botDefaults(form, t.p, profile, dirty);
  const memory = field("身份 · 工作偏好", "textarea", profile.memory);
  memory.placeholder = "描述希望 Bot 遵循的沟通方式和工作习惯";
  function group(title, glyph) {
    const details = el("details", form);
    details.className = "bot-options";
    const summary = el("summary", details);
    summary.append(icon(glyph), title, document.createElement("b"), icon("chevron-down"));
    return details;
  }
  const behavior = group("记忆与收件", "inbox");
  const memoryPolicy = choice(
    el("label",behavior,"记忆使用方式"),
    [["manual","手动检索（默认）"],["inject","自动附带相关记忆"],["off","关闭 Bot 的记忆访问"]],
    profile.memoryPolicy || "manual",
    dirty
  );
  memoryPolicy.name="memory-policy";
  memoryPolicy.disabled=!!profile.remote;
  small(behavior,"仅控制 Uwa 的记忆，不读取或覆盖外部引擎的记忆。");
  memory.rows = 3;
  const canBindInbox = !profile.remote && t.p && !t.p.target;
  const inboxChoices = [["manual", "仅手动接收"]];
  if (canBindInbox) inboxChoices.push(["current", "自动接收 · 当前本地工作区"]);
  if (profile.inboxRoot && (!canBindInbox || profile.inboxRoot !== t.p.root))
    inboxChoices.push(["existing", "保留已绑定的工作区"]);
  let inboxTouched = false;
  let inboxSetting = profile.inboxRoot
    ? canBindInbox && profile.inboxRoot === t.p.root ? "current" : "existing"
    : "manual";
  const inboxPolicy = choice(el("label", behavior, "Bot 间消息"), inboxChoices, inboxSetting, value => {
    inboxSetting = value; inboxTouched = true; dirty();
  });
  inboxPolicy.name = "inbox-policy";
  inboxPolicy.disabled = !!profile.remote;
  const inboxModel = field("自动收件专用模型（可选）", "input", profile.inboxModel || "", behavior);
  inboxModel.placeholder = "留空使用 Bot 默认模型";
  inboxModel.disabled = !!profile.remote;
  t.refreshDefaults = next => {
    profile = next;
    inboxModel.value = next.inboxModel || "";
    reset(next);
  };
  small(behavior, "自动收件仅限同一已授权本地工作区的 Bot。忙碌时按接收顺序排队。远程代理或缺少来源的旧消息不会自动执行。");
  if (profile.inboxRoot) small(behavior, "已绑定工作区 · " + profile.inboxRoot);
  const delegation = group("任务委派", "workflow");
  const delegateLabel = el("label", delegation, "允许自主委派本地任务（独立 Git 快照，不自动合并）");
  const delegateEnabled = el("input", delegateLabel);
  delegateEnabled.type = "checkbox";
  delegateEnabled.checked = profile.delegateEnabled === true;
  delegateEnabled.onchange = dirty;
  const delegateCheck = field("授权在子任务快照中自动执行的验证命令（JSON 参数数组）", "input", profile.delegateCheck ? JSON.stringify(profile.delegateCheck) : "", delegation);
  delegateCheck.placeholder = '例如 ["npm","test"]';
  const actions = row(form, "bot-actions");
  const remove = btn(actions, "trash-2", "删除 Bot", () => deleteBot(profile));
  remove.className = "delete-bot";
  remove.type = "button";
  el("b", actions);
  const save = btn(actions, "check", "保存", null);
  save.className = "primary";
  form.onsubmit = (e) => {
    e.preventDefault();
    t.save();
  };
  t.save = async () => {
    if (document.activeElement?.closest(".memoryEditor") && t.saveMemory)
      return t.saveMemory();
    let approvedCheck;
    if(delegateEnabled.checked) {
      try { approvedCheck=JSON.parse(delegateCheck.value); }
      catch {
        delegation.open = true;
        delegateCheck.focus();
        return notice("启用委派需要有效的验证命令 JSON 参数数组");
      }
    }
    if (inboxSetting === "current" && !t.p?.agents?.includes(engine.value))
      return notice("请先在当前工作区安装并配置所选引擎，或选择手动接收");
    const next = {
      ...profile,
      name: name.value.trim(),
      agent: engine.value,
      model: model(engine.value),
      memory: memory.value.trim(),
      memoryPolicy: memoryPolicy.value,
      role: role.value.trim(),
      delegateEnabled: delegateEnabled.checked,
      delegateCheck: approvedCheck,
      ...(!profile.remote ? {
        ...(inboxTouched || profile.inboxRoot !== undefined
          ? { inboxRoot: inboxSetting === "current" ? t.p.root : inboxSetting === "existing" ? profile.inboxRoot : null }
          : {}),
        inboxModel: engine.value !== profile.agent && inboxModel.value.trim() === (profile.inboxModel || "") ? "" : inboxModel.value.trim()
      } : {}),
      avatar,
    };
    try {
      validateBotName(next.name, profile.id);
      await serviceRequest("bot.update", next);
      await syncProfiles();
    } catch (error) {
      return notice(error);
    }
    refreshBotDefaults(profile, next);
    t.refreshDefaults(next);
    t.dirty = false;
    t.label = next.name + " · 设置";
    t.bar.querySelector("u").textContent = t.label;
    show(t.p, t);
    notice("Bot 设置已保存");
  };
  if (!profile.remote) mountBotMemory(t,profile.id);
  else small(form,"远端代理的记忆保存在实际节点，请使用固定节点 ID 的 Uwa CLI 管理。");
  paint();
}
function mountBotMemory(t,botId) {
  const form=el("form",t.surface);
  form.className="memoryEditor";
  el("h2",form,"个人记忆");
  small(form,"用户及此 Bot 可见。项目、任务与会话记忆可通过 CLI 按范围查询，个人记忆不会自动同步到其他节点。");
  const search=el("input",form);
  search.placeholder="搜索标题、记录或来源";
  search.name="memory-search";
  const list=el("div",form);
  list.className="memoryList";
  const summary=small(form,"");
  summary.setAttribute("aria-live","polite");
  const label=(title,tag,name)=>{
    const input=el(tag,el("label",form,title));
    input.name=name;return input;
  };
  const key=label("记忆名称","input","memory-key");
  const body=label("记忆内容","textarea","memory-body");
  const source=label("来源备注（可选）","input","memory-source");
  body.rows=4;
  key.maxLength=128;
  body.maxLength=4096;
  source.maxLength=512;
  key.required=body.required=true;
  let selected=null,seq=0,busy=false;
  async function unsaved(){return t.memoryDirty && !await confirmOwner("放弃未保存的记忆修改？");}
  const actions=row(form);
  const add=btn(actions,"plus","新记忆",async()=>{if(!busy&&!(await unsaved())&&!busy&&tasks.includes(t)) select(null);});
  add.type="button";
  const remove=btn(actions,"trash-2","删除记忆",async()=>{
    const target=selected;
    if(!target||busy||!await confirmOwner("删除这条个人记忆？")||busy||selected!==target||!tasks.includes(t)) return;
    setBusy(true);
    try{
      await serviceRequest("memory.delete",{botId,id:selected.id,version:selected.version});
      select(null);
      await refresh();
    }catch(e){notice(e);}
    finally{setBusy(false);}
  });
  remove.type="button";remove.dataset.memoryDelete="";
  el("b",actions);
  const save=btn(actions,"check","保存记忆",null);
  save.type="submit";save.dataset.memorySave="";save.className="primary";
  function setBusy(value){
    busy=t.memoryBusy=value;
    for(const input of [key,body,source])input.disabled=value;
    add.disabled=save.disabled=value;
    remove.disabled=value||!selected;
  }
  function select(item) {
    selected=item;
    key.value=item?.key||"";key.readOnly=!!item;
    body.value=item?.body||"";
    source.value=item?.source||"";
    remove.disabled=busy||!item;
    summary.textContent=item ? "版本 "+item.version+" · "+(item.updatedBy==="owner"?"用户":"Bot")+(item.updatedTaskId?" · 任务 "+item.updatedTaskId:"") : "新记忆";
    t.memoryDirty=false;
    sidebar();
    for(const button of list.querySelectorAll("button"))button.classList.toggle("selected",button.dataset.memoryId===item?.id);
  }
  async function refresh() {
    const id=++seq;
    try {
      const records=await serviceRequest("memory.list",{botId,scope:"personal",query:search.value});
      if(id!==seq)return;
      list.replaceChildren();
      if(!records.length)small(list,"没有找到个人记忆");
      for(const record of records){
        const button=btn(list,"book-open",record.key,async()=>{if(!busy&&!(await unsaved())&&!busy&&tasks.includes(t))select(record);});
        button.type="button";button.dataset.memoryId=record.id;
        if(record.id===selected?.id)button.classList.add("selected");
        small(button,record.source||record.body.slice(0,80));
        button.title="版本 "+record.version+" · "+record.updatedBy;
      }
      paint();
    }catch(e){if(id===seq)notice(e);}
  }
  for(const input of [key,body,source])input.oninput=()=>{if(!t.memoryDirty){t.memoryDirty=true;sidebar();}};
  let debounce;
  search.oninput=()=>{clearTimeout(debounce);debounce=setTimeout(()=>void refresh(),150);};
  search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();clearTimeout(debounce);void refresh();}};
  t.dispose=()=>{clearTimeout(debounce);seq++;};
  t.saveMemory=async()=>{
    if(busy||!form.reportValidity())return;
    setBusy(true);
    try {
      const result=await serviceRequest("memory.put",{botId,scope:"personal",key:key.value,body:body.value,source:source.value,...(selected?{version:selected.version,recordId:selected.id}:{})});
      select(result);
      await refresh();
      notice(result.deduplicated?"记忆已存在，未重复创建":"个人记忆已保存");
    }catch(e){notice(e);}
    finally{setBusy(false);}
  };
  form.onsubmit=e=>{e.preventDefault();void t.saveMemory();};
  select(null);void refresh();
}
function deleteBot(profile) {
  const id = profile.id;
  const owns = (g) => g?.mode === "solo" && g.profile?.id === id;
  modal("删除 Bot 及其 Uwa 私有记忆？", [], async () => {
    if (
      groups.some((g) =>
        g.bots.some((b) => busy(b) && (owns(g) || b.profileId === id)),
      )
    )
      throw Error("请先停止这个 Bot 的运行任务");
    await serviceRequest("bot.delete", { id });
    await syncProfiles();
    localStorage["uwa.contacts.rooms"] = JSON.stringify(
      savedRooms().filter((r) => r.members.length),
    );
    const removed = (t) => t?.profile?.id === id || owns(t?.group);
    for (const [k, tabs] of chatTabs) {
      if (removed(lastTabs.get(k))) lastTabs.delete(k);
      for (const tab of tabs.filter(removed)) {
        drafts.delete(tab.id);
        tabs.splice(tabs.indexOf(tab), 1);
      }
    }
    if (removed(chatTab) || owns(selectedGroup)) {
      if (!selectedGroup) brief.value = "";
      chatTab = null;
      selectedGroup = null;
      focusBot = null;
      localStorage.removeItem("chat:" + key(current));
    }
    const editor = tasks.find((t) => t.botId === id);
    if (editor) {
      editor.dirty = false;
      await editor.close();
    }
    if (active) {
      records(current);
      sidebar();
    } else if (!chatTab) emptyChat();
    else show(current);
  });
  el(
    "div",
    $("#fields"),
    "从所有项目和普通群聊移除「" +
      profile.name +
      "」。未发送的私聊草稿会丢失，已发送的记录仍可在收件箱查看。项目文件与已派发的协作任务不受影响。",
  ).className = "hint";
  $("#modal .primary").textContent = "删除";
}
function botContext(event, profile) {
  event.preventDefault();
  document.querySelector("#botContext")?.remove();
  const menu = el("div", document.body);
  menu.id = "botContext";
  if (typeof menu.showPopover === "function") menu.popover = "auto";
  else menu.hidden = true;
  btn(menu, "settings", "Bot 设置", () => editBot(profile));
  btn(menu, "trash-2", "删除 Bot", () => deleteBot(profile));
  paint();
  const { clientX: x, clientY: y } = event;
  showChatMenu(
    {
      get isConnected() {
        return menu.isConnected;
      },
      getBoundingClientRect: () => ({
        top: y,
        bottom: y,
        left: x,
        right: x + 150,
      }),
    },
    menu,
  );
}
function roomMembers(g) {
  const ids = new Set(profiles().map((p) => p.id));
  return g.bots.filter((b) => !b.profileId || ids.has(b.profileId));
}
function archived(g) {
  return (
    (g.mode === "solo" &&
      g.profile &&
      !profiles().some((b) => b.id === g.profile.id)) ||
    (g.mode === "room" && !roomMembers(g).length)
  );
}
function profiles() {
  return contacts(localStorage, "profiles");
}
function serviceRequest(method, data = {}) {
  return window.uwa.request({ op: "service", method, data });
}
let profileSyncQueue = Promise.resolve();
function syncProfiles(migrate = false) {
  const sync = profileSyncQueue.then(() => syncProfileCatalog(migrate));
  profileSyncQueue = sync.catch(() => {});
  return sync;
}
async function syncProfileCatalog(migrate) {
  // The old catalog remains as a local cache; the shared service is authoritative.
  const old = profiles();
  if (migrate && !localStorage.getItem("uwa.contacts.profiles.backup"))
    localStorage.setItem("uwa.contacts.profiles.backup", JSON.stringify(old));
  const next = migrate
    ? await serviceRequest("bot.import", { profiles: old })
    : await serviceRequest("bot.list");
  const json = JSON.stringify(next);
  if (JSON.stringify(old) === json) return false;
  localStorage["uwa.contacts.profiles"] = json;
  return true;
}
// Old profiles were global, so only migrate when their workspace can be
// identified by saved team/conversation provenance, or there is exactly one
// known project and the locally detected engine is configured. Explicit
// opt-out (null) and previously bound profiles are never overwritten.
async function registerInboxDefaults(p) {
  if (!p || p.target) return;
  let changed = false;
  for (const bot of profiles()) {
    if (bot.remote || bot.inboxRoot !== undefined || !p.agents.includes(bot.agent)) continue;
    const related = groups.filter(g => g.profile?.id === bot.id || g.bots.some(b => b.profileId === bot.id));
    const bindings = new Set(related.map(g => key(g.p)));
    const known = bindings.size === 1 && bindings.has(key(p));
    const onlyProject = bindings.size === 0 && projects.length === 1 && !p.defaultWorkspace;
    if (!known && !onlyProject) continue;
    await serviceRequest("bot.inboxDefault", {
      id: bot.id, root: p.root,
      model: bot.model === undefined ? defaultModel(p, bot) : ""
    });
    changed = true;
  }
  if (changed && await syncProfiles() && current) { records(current); paint(); }
}
// No local guess from names or old tabs. The service assigns the immutable
// scoped ID; IndexedDB holds the UI conversation with this same key.
const primaryOpening=new Map(),primaryRegistry=new Map();
async function ensurePrimaryGroup(p,profile) {
  if(p.target || profile.remote) return null;
  const id=key(p)+":"+profile.id;
  if(primaryOpening.has(id))return primaryOpening.get(id);
  const operation=(async()=>{
    const primary=await serviceRequest("primary.ensure",{botId:profile.id,root:p.root});
    let g=groups.find(x=>x.id===primary.id);
    if(g && (!g.primary || g.profile?.id!==profile.id || g.primaryNode!==primary.nodeId))
      throw Error("主会话身份不匹配");
    if(!g){
      g={id:primary.id,primary:true,primaryNode:primary.nodeId,mode:"solo",title:"主会话",profile:{...profile},
        p:{...p},time:now(),bots:[{id:primary.id,profileId:profile.id,name:profile.name,agent:profile.agent,
        avatar:profile.avatar,color:profile.color,memory:profile.memory,role:profile.role,model:defaultModel(p,profile),log:[]}]};
      groups.push(g);
      try{await persistGroup(g);}catch(e){groups.splice(groups.indexOf(g),1);throw e;}
    }
    if(g.profile.name!==profile.name){
      g.profile={...g.profile,name:profile.name};
      g.bots[0].name=profile.name;
      await persistGroup(g);
    }
    primaryRegistry.set(id,g.id);
    return g;
  })();
  primaryOpening.set(id,operation);
  try{return await operation;}finally{primaryOpening.delete(id);}
}
async function ensurePrimaryGroups(p){
  if(p.target)return;
  for(const profile of profiles())await ensurePrimaryGroup(p,profile);
  if(current===p){restoreChatTabs(p);records(p);drawTabs(p);paint();}
}
async function openPrimary(p,profile){
  try{
    const g=await ensurePrimaryGroup(p,profile);
    if(!g)return notice("远程主会话尚未支持；请使用已有的隔离任务入口");
    openChat(p,g,g.bots[0]);
    await refreshPrimary(g);
  }catch(e){notice(e);}
}
const primaryViews=new Map();
async function refreshPrimary(g){
  if(!g?.primary||g.p.target)return;
  const view=await serviceRequest("primary.read",{botId:g.profile.id,root:g.p.root});
  if(view.id!==g.id || view.nodeId!==g.primaryNode)return;
  const before=primaryViews.get(g.id);
  const projection={messages:view.messages,turns:view.turns};
  if(JSON.stringify(before)!==JSON.stringify(projection)){
    primaryViews.set(g.id,projection);
    if(live(g))renderLog(g.bots[0]);
  }
}
let profileSyncing = false, serviceReady = false;
let inboxActiveTasks = [], inboxPendingMessages = [], primaryActiveTasks = [];
function botInboxActiveCount(profileId) {
  return inboxActiveTasks.filter(t => t.botId === profileId).length;
}
function botInboxPendingCount() {
  return inboxPendingMessages.length;
}
async function refreshServiceProfiles() {
  if (!serviceReady || profileSyncing || document.hidden) return;
  profileSyncing = true;
  try {
    const [changed, tasks, messages] = await Promise.all([
      syncProfiles(), serviceRequest("task.list"), serviceRequest("message.list")
    ]);
    const activeInbox = tasks.filter(t => t.origin === "bot-inbox" && ["running", "cancelling"].includes(t.state));
    const pendingInbox = messages.filter(m => ["pending", "unknown"].includes(m.state));
    const knownPrimary=new Set(primaryRegistry.values());
    // The service can finish a previously unconfirmed admission while this
    // window is open. Resume only that exact receipt, never submit it again.
    if (window.uwa.resume) {
      const settled = new Set(tasks.filter(t => t.origin === "desktop" && !t.target &&
        ["failed","completed","cancelled"].includes(t.state)).map(t => t.id));
      for (const g of groups) {
        if (g.p.target || g.mode !== "solo" || admissions.has(g.id)) continue;
        const b = g.bots[0];
        if (b.state !== "状态未知" || busy(b) || (b.taskId && !settled.has(b.taskId))) continue;
        const entry = queue(g,b).find(item=>localUnknownQueue(g,b,item));
        if (entry && (b.taskId || live(g))) void reconcileQueueRequest(g,b,entry);
        else if (b.taskId && !b.pendingRun) void run(g,b,b.retry?.message || "",b.retry?.taskType || "chat",null,true);
      }
    }
    const activePrimary=tasks.filter(t=>knownPrimary.has(t.sessionId)&&["running","cancelling","unknown"].includes(t.state));
    const primaryChanged=JSON.stringify(activePrimary.map(t=>t.id+":"+t.state))!==JSON.stringify(primaryActiveTasks.map(t=>t.id+":"+t.state));
    primaryActiveTasks=activePrimary;
    const inboxChanged = JSON.stringify(activeInbox.map(t => t.id)) !== JSON.stringify(inboxActiveTasks.map(t => t.id))
      || JSON.stringify(pendingInbox.map(m => m.id + ":" + m.delivery)) !== JSON.stringify(inboxPendingMessages.map(m => m.id + ":" + m.delivery));
    inboxActiveTasks = activeInbox;
    inboxPendingMessages = pendingInbox;
    $("#inbox").title = "Bot 消息 · " + pendingInbox.length + " 条待处理 · " + activeInbox.length + " 个后台执行";
    if(current && changed) await ensurePrimaryGroups(current);
    if(selectedGroup?.primary)await refreshPrimary(selectedGroup);
    if (changed || inboxChanged || primaryChanged) {
      if (current) { records(current); updateDispatch(selectedGroup); paint(); }
      else if (profiles().length) await openWorkspace();
    }
  } catch (error) { console.error("Service profile sync", error); }
  finally { profileSyncing = false; }
}
setInterval(refreshServiceProfiles, 2500);
window.addEventListener("focus", refreshServiceProfiles);
function eraseThread(p, title, g, t) {
  if(g?.primary)return notice("主会话不可删除；历史任务可单独删除");
  if (g?.bots.some(busy) || (g&&queueRows(g).some(({entry})=>entry.state==="sending"))) return notice("请先停止运行中的 Bot");
  modal("删除会话？", [], async () => {
    if (g) {
      if (g.bots.some(busy) || queueRows(g).some(({entry})=>entry.state==="sending")) throw Error("请先停止运行中的 Bot");
      const database = await openDb();
      await new Promise((resolve, reject) => {
        const tx = database.transaction("tasks", "readwrite");
        tx.oncomplete = resolve;
        tx.onabort = () => reject(new Error("删除失败，请重试"));
        tx.objectStore("tasks").delete(g.id);
      });
      const i = groups.indexOf(g);
      if (i >= 0) groups.splice(i, 1);
      if (g.bots.some((b) => b.id === localStorage["chat:" + key(p)]))
        localStorage.removeItem("chat:" + key(p));
    }
    const tabs = tabsFor(p);
    const target = g ? tabs.find((x) => x.group === g) : t;
    const i = tabs.indexOf(target);
    if (i >= 0) tabs.splice(i, 1);
    if (target && lastTabs.get(key(p)) === target) lastTabs.delete(key(p));
    const matches = (id) =>
      id && (id === target?.id || (g && id.startsWith(g.id + ":")));
    for (const id of drafts.keys()) if (matches(id)) drafts.delete(id);
    if (matches(brief.dataset.context)) {
      brief.value = "";
      brief.dataset.context = "";
    }
    if (current !== p) return;
    if ((target && target === chatTab) || (g && selectedGroup === g)) {
      chatTab = null;
      selectedGroup = null;
      focusBot = null;
      if (!active) return emptyChat();
    }
    records(p);
    sidebar();
  });
  el(
    "div",
    $("#fields"),
    "「" +
      title.slice(0, 60) +
      "」的本地消息、待发送队列和草稿将被删除。项目文件和 Git 工作树会保留。",
  ).className = "hint";
  $("#modal .primary").textContent = "删除";
}
function savedRooms() {
  const people = new Map(profiles().map((b) => [b.id, b]));
  return contacts(localStorage, "rooms").map((room) => ({
    ...room,
    members: room.members.map((b) => people.get(b.id)).filter(Boolean),
  }));
}
// Sidebar presentation only: follow the queue owner's pending-message API
// when present, and support the previous single queued message shape during
// local development and migration. Running/unknown messages are not pending.
function sidebarPendingCount(g) {
  if (typeof pendingMessages === "function") return pendingMessages(g).length;
  return g.bots.reduce((n, b) => n + (Array.isArray(b.queued) ? b.queued.length : Number(!!b.queued)), 0);
}
// Remote registered Bot identities are separate from the local profile
// catalog and the legacy SSH provider task path. Never persist their private
// transcript in local desktop IndexedDB or infer identity from a Bot name.
const remotePrimaryCatalogs=new Map();
const remoteCatalogKey=p=>JSON.stringify([p.target,String(p.port||""),p.binding?.nodeId,p.binding?.root,p.binding?.repoRoot,p.binding?.base,p.binding?.branch]);
const remotePrimaryReady=p=>!!(p.target&&p.binding?.nodeId&&p.binding?.repoRoot&&p.root===p.binding.root&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(p.binding.base||""));
function remoteSnapshot(p){return {target:p.target,port:p.port,root:p.root,binding:{...p.binding},serverRequired:!!(p.serverRequired||p.serverSetupPending)};}
const remoteServers=new Map();
const serverEndpointKey=p=>JSON.stringify([p.target,String(p.port||""),p.binding?.nodeId||null,p.binding?.root||p.root,p.binding?.repoRoot,p.binding?.base,p.binding?.branch]);
const serverSealed=p=>remoteServers.get(serverEndpointKey(p))?.state==="ready"&&remoteServers.get(serverEndpointKey(p))?.status?.admissionSealed===true;
// Only an already verified *current* Server may re-open a read-only pane
// automatically. Explicit old compatibility and legacy transport are not
// eligible; the backend independently enforces this exact pin on every read.
const currentServerProof=state=>state?.state==="ready"&&!state.busy&&!state.previousSelected&&state.pin&&state.status?.runtime?
  {...state.pin,runtime:state.status.runtime}:null;
const sameServerProof=(a,b)=>!!a&&!!b&&["nodeId","fingerprint","created","runtime"].every(key=>a[key]===b[key]);
const remoteReadRetryDelays=[2500,5000,10000];
const serverSnapshot=p=>({target:p.target,port:p.port,root:p.root,binding:p.binding?{...p.binding}:null,serverRequired:!!p.serverRequired});
function rememberServerRequired(p){
  if(p.serverRequired&&!p.serverSetupPending)return;
  p.serverRequired=true;delete p.serverSetupPending;
  localStorage.projects=JSON.stringify(projects);
}
function updateServer(p,id,next){
  if(serverEndpointKey(p)!==id)return;
  remoteServers.set(id,next);
  if(next.required)rememberServerRequired(p);
  if(current===p){records(p);paint();}
}
async function checkRemoteServer(p){
  if(!p.target)return;
  const id=serverEndpointKey(p);
  if(remoteServers.get(id)?.busy)return;
  const previous=remoteServers.get(id),pending={...previous,busy:true};
  updateServer(p,id,pending);
  try{
    const snapshot=serverSnapshot(p);
    const result=await inspectServerOnConnect(snapshot,{
      request:api,stage(){},wait:work=>work,
      assertActive(){if(remoteServers.get(id)!==pending||serverEndpointKey(p)!==id||JSON.stringify(serverSnapshot(p))!==JSON.stringify(snapshot))throw Error("SSH 核对已替换，请重新核对");}
    });
    if(remoteServers.get(id)===pending)updateServer(p,id,result);
  }
  catch(error){if(remoteServers.get(id)===pending)updateServer(p,id,{state:"degraded",required:!!p.serverRequired,error:String(error.message||error)});}
}
function verifyRemoteServer(p){
  if(!p.binding?.nodeId)return notice("请先连接已经初始化的 SSH 节点");
  const id=serverEndpointKey(p),snapshot=serverSnapshot(p);
  modal("验证 Uwa Server", [["fingerprint","独立核验的 SHA-256 指纹（64 位）",""]],async values=>{
    if(serverEndpointKey(p)!==id||current!==p)throw Error("SSH 端点已变化，请重新打开设置");
    const fingerprint=values.fingerprint.trim().toLowerCase();
    if(!/^[a-f0-9]{64}$/.test(fingerprint))throw Error("请输入从可信远端终端独立核验的完整指纹");
    const result=await api(snapshot,"remoteServerTrust",{fingerprint});
    updateServer(p,id,result);
    if(result.state==="ready")notice("Uwa Server 已验证，后续使用加密长连接");
  });
  const fields=$("#fields"),guidance=document.createElement("div");
  guidance.className="server-verify-guidance";
  el("div",guidance,"请从你独立信任的远端终端取得节点 "+p.binding.nodeId+" 的指纹，不要从未知或更换过的 SSH 别名直接复制。");
  el("code",guidance,"node ~/.uwa/remote-runtime/cli.cjs server key");
  el("div",guidance,"仅复制 fingerprint 字段。验证一次后，正常 Bot 连接自动复用固定身份。");
  fields.prepend(guidance);
}
async function installRemoteServer(p){
  const id=serverEndpointKey(p),snapshot=serverSnapshot(p);
  if(serverInstallInFlight(snapshot))return notice("上一次 Server 安装仍在确认，请稍候重新核对。");
  if(!await confirmOwner("在 "+remoteLabel(p)+" 的 SSH 用户主目录安装/启动 Uwa Server？\n使用已信任的 SSH 主机密钥，安装私有匹配版本，不会覆盖已有不兼容版本。"))return;
  if(current!==p||serverEndpointKey(p)!==id||JSON.stringify(serverSnapshot(p))!==JSON.stringify(snapshot)||remoteServers.get(id)?.busy||serverInstallInFlight(snapshot))return;
  const installing={state:"setup",busy:true};
  updateServer(p,id,installing);
  try{
    const installed=await api(snapshot,"remoteServerInstall",{authorized:true});
    if(remoteServers.get(id)===installing)remoteServers.set(id,{state:"setup"});
    if(current!==p||serverEndpointKey(p)!==id)return;
    const connected=await connect(p);
    if(connected&&current===connected&&connected.binding?.nodeId===installed.nodeId)verifyRemoteServer(connected);
    else notice("Server 已启动，但重新连接未确认同一节点，请核对 SSH 端点后再验证指纹。");
  }catch(error){updateServer(p,id,{state:"setup",error:String(error.message||error)});}
  finally{if(remoteServers.get(id)===installing)updateServer(p,id,{state:"setup"});}
}
async function upgradeRemoteServer(p){
  const id=serverEndpointKey(p),snapshot=serverSnapshot(p);
  if(!await confirmOwner("在 "+remoteLabel(p)+" 上执行 Uwa Server 维护升级？\n仅支持已核验完整的 2.0.17 runtime。请先关闭其他旧客户端，等待所有活动、排队及未确认任务结束。不会强制终止任务、覆盖活跃安装或删除数据。失败时仅在安全核对后恢复旧 runtime。"))return;
  if(current!==p||serverEndpointKey(p)!==id||JSON.stringify(serverSnapshot(p))!==JSON.stringify(snapshot)||remoteServers.get(id)?.busy)return;
  updateServer(p,id,{state:"upgrade",busy:true});
  try{
    const result=await api(snapshot,"remoteServerUpgrade",{authorized:true});
    if(current!==p||serverEndpointKey(p)!==id)return;
    updateServer(p,id,{state:"setup",version:{state:"matching"}});
    const connected=await connect(p);
    if(connected&&current===connected&&connected.binding?.nodeId===result.nodeId)verifyRemoteServer(connected);
    else notice("升级后未确认原节点，请核对 SSH 端点。");
  }catch(error){updateServer(p,id,{state:"upgrade",error:String(error.message||error)});}
}
async function choosePreviousServer(p,enable){
  const id=serverEndpointKey(p),snapshot=serverSnapshot(p),state=remoteServers.get(id);
  if(!await confirmOwner(enable?
      "明确使用已独立验证的 Uwa Server 2.0.18 兼容模式？\n只允许此工作区原有主会话与队列操作；跨节点 Bot 路由不可用。不会安装、升级或替换远端数据，关闭程序后需重新选择。":
      "退出此工作区的 2.0.18 兼容模式？不会停止远端任务或改变远端数据。"))return;
  if(current!==p||serverEndpointKey(p)!==id||JSON.stringify(serverSnapshot(p))!==JSON.stringify(snapshot)||remoteServers.get(id)!==state||state?.busy)return;
  updateServer(p,id,{...state,busy:true});
  try{updateServer(p,id,await api(snapshot,enable?"remoteServerPreviousEnable":"remoteServerPreviousDisable",{authorized:true}));}
  catch(error){updateServer(p,id,{...state,busy:false,error:String(error.message||error)});}
}
function maintenancePanel(p){
  const id=serverEndpointKey(p),snapshot=serverSnapshot(p),state=remoteServers.get(id);
  if(state?.state!=="ready"||!state.pin||!state.status?.runtime||
    !["maintenance.status","maintenance.seal","maintenance.release"].every(x=>state.capabilities?.includes(x)))return;
  const identity={nodeId:state.pin.nodeId,fingerprint:state.pin.fingerprint,created:state.pin.created,runtime:state.status.runtime};
  void openMaintenanceUI({identity,candidateReadable:state.capabilities.includes("maintenance.candidateStatus"),invoke:(op,data)=>api(snapshot,op,data),
    isCurrent:()=>{const latest=remoteServers.get(id);return current===p&&serverEndpointKey(p)===id&&
      latest?.state==="ready"&&latest.pin?.nodeId===identity.nodeId&&latest.pin?.fingerprint===identity.fingerprint&&
      latest.pin?.created===identity.created&&latest.status?.runtime===identity.runtime;},
    onChanged:()=>void checkRemoteServer(p)});
}
function remoteServerSection(p,box,control){
  const id=serverEndpointKey(p),state=remoteServers.get(id),panel=el("div",box);
  panel.className="remote-server-panel";
  panel.dataset.serverState=state?.busy?"checking":state?.state||"checking";
  panel.dataset.admissionSealed=String(serverSealed(p));
  const top=row(panel,"remote-server-top");
  el("strong",top,"Uwa Server");
  const failure=String(state?.error||"");
  const degraded=/runtime|integrity|version/i.test(failure)?"版本不匹配":/disconnected|unavailable|timed out|not running/i.test(failure)?"离线 / 未确认":"身份或服务异常";
  const label=state?.busy?"核对中":state?.recovering&&active?.remoteIdentity===remoteCatalogKey(p)?"正在重连":({setup:"未验证",upgrade:"需维护升级",incompatible:"不兼容版本",repair:"需重新验证",ready:serverSealed(p)?"已验证 · 准入封锁":"已验证 · 在线","previous-ready":"2.0.18 · 兼容模式",degraded}[state?.state]||"核对中");
  el("small",top,label).className="remote-server-state";
  const desc=el("div",panel);desc.className="remote-server-description";
  if(state?.state==="previous-ready"){
    desc.textContent="已验证旧版加密连接 · 主会话/队列可用 · 跨节点路由禁用 · 执行状态记录不可用。仍按旧版执行，不包含新版中断后会话恢复修复。";
    desc.title="节点 "+state.pin.nodeId+"\n指纹 "+state.pin.fingerprint+"\n运行时 "+state.status.runtime;
  }else if(state?.state==="ready"){
    desc.textContent=serverSealed(p)?"当前节点新准入已封锁 · 历史与回执仍可读取":"加密长连接 · 协议 "+state.protocol+" · "+state.capabilities.length+" 项能力";
    desc.title="节点 "+state.pin.nodeId+"\n指纹 "+state.pin.fingerprint+"\n运行时 "+state.status.runtime;
  }else desc.textContent=state?.error|| (state?.state==="upgrade"?"支持 2.0.17 明确维护升级；先结束旧客户端和任务。":state?.state==="incompatible"?"无法核验此旧 runtime；请保留原客户端和数据，不要覆盖。":(p.serverRequired||state?.required)?"需固定身份连接，旧传输已禁用。":"完成一次安装和独立指纹验证，启用驻留 Server。");
  const actions=row(panel,"remote-server-actions");
  const check=control(btn(actions,"refresh-cw","核对",()=>void checkRemoteServer(p)),id,"server-check");
  check.disabled=!!state?.busy;
  check.title="核对固定身份、兼容版本与远端服务状态";
  if(state?.state==="ready"&&["maintenance.status","maintenance.seal","maintenance.release"].every(x=>state.capabilities?.includes(x))){
    const maintenance=control(btn(actions,"shield-check","维护准入",()=>maintenancePanel(p)),id,"server-maintenance");
    maintenance.disabled=!!state.busy;maintenance.title="明确管理整台节点的新准入，不升级";
  }
  const matching=matchingOldClient(p,state);
  if(matching){
    desc.textContent="已验证旧版 Server "+matching.version+" · 暂不支持安全自动升级。"+
      (matching.variant==="windows-crlf"?"仅匹配 Preview 24 原 Windows x64 客户端，其他平台不支持。":
       matching.variant==="canonical-mac-linux"?"仅匹配 Preview 24 原 macOS ARM64 / Linux x64 客户端，Windows Preview 24 不支持。":"")+
      "请保留原运行时、数据和匹配客户端。";
    desc.title=state.error||"";
    if(matching.variant){
      const labels={"mac-arm64":"macOS ARM64","linux-x64":"Linux x64","win-x64":"Windows x64"};
      for(const asset of matching.assets){
        const matchingRelease=control(btn(actions,"download","匹配客户端 "+labels[asset.platform],()=>{
          openMatchingOldClient(p,state,current,remoteServers.get(id),openOfficial,asset.platform);
        }),id,"server-matching-client-"+asset.platform);
        matchingRelease.title="打开 GitHub 官方匹配平台安装包；不会自动安装或升级";
      }
    }else{
      const matchingRelease=control(btn(actions,"download","匹配客户端 "+matching.version,()=>{
        openMatchingOldClient(p,state,current,remoteServers.get(id),openOfficial);
      }),id,"server-matching-client");
      matchingRelease.title="打开 GitHub 官方匹配版本；不会自动下载、安装或升级";
    }
  }
  if(matching?.version==="2.0.18"){
    const old=control(btn(actions,"shield-check","使用 2.0.18 兼容模式",()=>void choosePreviousServer(p,true)),id,"server-previous-enable");
    old.disabled=!!state.busy;
  }
  if(state?.state==="previous-ready"||state?.previousSelected){
    const old=control(btn(actions,"shield-check","退出兼容模式",()=>void choosePreviousServer(p,false)),id,"server-previous-disable");
    old.disabled=!!state.busy;
  }
  if(state?.state==="setup"&&!p.serverRequired&&!state.required){
    const install=control(btn(actions,"download","安装 / 启动",()=>void installRemoteServer(p)),id,"server-install");
    install.disabled=!!state.busy;
  }
  if(state?.state==="upgrade"&&!p.serverRequired&&!state.required){
    const upgrade=control(btn(actions,"download","维护升级",()=>void upgradeRemoteServer(p)),id,"server-upgrade");
    upgrade.disabled=!!state.busy;
  }
  if(p.binding?.nodeId&&["setup","repair"].includes(state?.state)){
    const trust=control(btn(actions,"shield-check","验证指纹",()=>verifyRemoteServer(p)),id,"server-trust");
    trust.disabled=!!state.busy;
  }
}

async function readRemotePrimaryCatalog(p){
  if(p.serverSetupPending&&remoteServers.get(serverEndpointKey(p))?.state!=="ready")return notice("请先完成 Server 指纹验证");
  if(!remotePrimaryReady(p))return notice("需要已验证并提交的 SSH Git 工作区");
  const id=remoteCatalogKey(p),snapshot=remoteSnapshot(p);
  if(remotePrimaryCatalogs.get(id)?.loading)return;
  const pending={loading:true};remotePrimaryCatalogs.set(id,pending);
  if(current===p){records(p);paint();}
  try{
    const catalog=await api(snapshot,"remotePrimaryCatalog");
    if(remotePrimaryCatalogs.get(id)!==pending)return;
    if(remoteCatalogKey(p)!==id){remotePrimaryCatalogs.delete(id);return;}
    remotePrimaryCatalogs.set(id,{catalog,readAt:now()});
  }catch(error){if(remotePrimaryCatalogs.get(id)===pending)remotePrimaryCatalogs.set(id,{error:String(error.message||error)});}
  if(current===p){records(p);paint();}
}
const remoteCreates=new Set();
const remoteCreateKey=(p,bot)=>"uwa.remote.task-create:"+JSON.stringify([p.binding.nodeId,p.binding.root,bot.id,bot.primaryId]);
async function createRemoteTask(p,bot){
  if(p.serverSetupPending)return notice("请先完成 Server 指纹验证");
  const catalogKey=remoteCatalogKey(p);
  if(!remotePrimaryReady(p)||!remotePrimaryCatalogs.get(catalogKey)?.catalog?.bots.some(x=>x.id===bot.id&&x.primaryId===bot.primaryId))return notice("请重新读取已验证的远端 Bot 目录");
  const storageKey=remoteCreateKey(p,bot);
  if(remoteCreates.has(storageKey))return;
  let intent;
  try{
    intent=JSON.parse(localStorage.getItem(storageKey)||"null");
    if(!intent){
      if(serverSealed(p))return notice("节点维护准入已封锁，仅可核对原请求。");
      intent={key:"ssh-task:"+crypto.randomUUID(),binding:{...p.binding}};
      localStorage.setItem(storageKey,JSON.stringify(intent));
    }
    if(intent.binding.nodeId!==p.binding.nodeId||intent.binding.root!==p.binding.root)throw Error("任务创建请求身份不匹配");
  }catch(error){return notice("无法保存或核对新任务："+error.message);}
  remoteCreates.add(storageKey);records(p);
  try{
    const result=await api({...remoteSnapshot(p),binding:intent.binding},"remoteTaskCreate",{primaryId:bot.primaryId,botId:bot.id,requestKey:intent.key});
    localStorage.removeItem(storageKey);
    if(result.state==="rejected"){notice("旧基线上的任务未创建。确认新基线后可新建任务。");return;}
    if(remoteCatalogKey(p)!==catalogKey)return;
    await readRemotePrimaryCatalog(p);
    const observed=remotePrimaryCatalogs.get(catalogKey)?.catalog?.bots.find(x=>x.id===bot.id&&x.primaryId===bot.primaryId);
    if(observed?.tasks?.some(t=>t.id===result.id))openRemotePrimary(p,observed,result.id);
  }catch(error){notice("任务创建未确认，请核对同一请求："+error.message);}
  finally{remoteCreates.delete(storageKey);if(current===p){records(p);paint();}}
}
function remotePrimarySection(p,box,control){
  if(!p.target)return;
  remoteServerSection(p,box,control);
  const heading=row(box,"sidebar-section-heading remote-primary-heading");
  el("strong",heading,"SSH Bots");
  const ready=remotePrimaryReady(p),id=remoteCatalogKey(p),state=remotePrimaryCatalogs.get(id);
  const setupBlocked=p.serverSetupPending&&remoteServers.get(serverEndpointKey(p))?.state!=="ready";
  const read=control(btn(heading,"refresh-cw",state?.loading?"读取中":"读取",()=>void readRemotePrimaryCatalog(p)),id,"remote-read");
  read.className="remoteCatalogRead";read.disabled=!ready||setupBlocked||!!state?.loading;
  read.title="从已固定的 SSH 节点读取实际注册主会话";
  const hint=el("div",box);hint.className="remote-primary-hint";
  if(setupBlocked){hint.textContent="请先完成 Uwa Server 独立指纹验证或明确维护升级。";return;}
  if(!ready){
    hint.textContent="未固定节点或 Git 基线。请连接已初始化的 SSH 节点及已提交的工作区。";
    return;
  }
  if(state?.error){
    hint.textContent=state.recovering&&active?.remoteIdentity===id?"正在核对原 Server 与此工作区…":"SSH 主会话不可用："+state.error;
    return;
  }
  if(!state?.catalog){
    hint.textContent=state?.loading?"正在核对节点、路径与 Git 基线…":"读取此节点已注册的主会话。";
    return;
  }
  hint.textContent="已验证节点 "+p.binding.nodeId.slice(0,8)+" · "+new Date(state.readAt).toLocaleTimeString();
  const list=el("div",box);list.className="sidebar-card-list remote-primary-cards";
  list.setAttribute("aria-label","SSH Bots");
  if(!state.catalog.bots.length){
    el("div",list,"此工作区尚无远端注册主会话").className="remote-primary-empty";
    return;
  }
  for(const bot of state.catalog.bots){
    const card=el("div",list);
    card.className="bot-card remote-bot-card"+(active?.remotePrimaryId===bot.primaryId&&active?.remoteIdentity===id?" selected-card":"");
    card.dataset.remoteBotId=bot.id;card.dataset.remotePrimaryId=bot.primaryId;
    const head=row(card,"contact");
    const avatar=el("div",head);avatar.className="groupTile";avatar.append(icon("monitor"));
    const identity=el("div",head);identity.className="card-identity";
    const label=el("div",identity);label.className="botName";el("u",label,bot.name);
    label.title=bot.name;
    const meta=row(identity,"bot-card-meta");small(meta,(engines[bot.agent]||bot.agent)+" · SSH").className="bot-meta-label";
    const createKey=remoteCreateKey(p,bot);
    let pending=false;try{pending=!!localStorage.getItem(createKey)}catch{}
    const add=control(btn(head,pending?"rotate-cw":"plus","",()=>void createRemoteTask(p,bot)),bot.primaryId,"remote-task-create");
    add.className="newThread";add.disabled=remoteCreates.has(createKey)||(serverSealed(p)&&!pending);
    add.title=pending?"核对同一任务创建请求":"新建远端独立任务";add.setAttribute("aria-label",bot.name+" · "+add.title);
    const threads=el("div",card);threads.className="card-threads";
    const line=row(threads,"threadLine primary-thread");
    const open=control(btn(line,"message-circle","主会话",()=>openRemotePrimary(p,bot)),bot.primaryId,"remote-primary");
    open.className="thread"+(active?.remoteSessionId===bot.primaryId&&active?.remoteIdentity===id?" active":"");
    open.setAttribute("aria-label",bot.name+" · 远端主会话");
    open.title="打开此节点的实际主会话";
    for(const t of bot.tasks||[]){
      const taskLine=row(threads,"threadLine remote-task-thread");
      const name="独立任务 "+t.id.slice(0,6)+" · "+new Date(t.created).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",hour12:false});
      const thread=control(btn(taskLine,"list-todo",name,()=>openRemotePrimary(p,bot,t.id)),t.id,"remote-task");
      thread.className="thread"+(active?.remoteSessionId===t.id&&active?.remoteIdentity===id?" active":"");
      thread.title=name+" · "+new Date(t.created).toLocaleString()+" · "+t.id;taskLine.dataset.remoteTaskId=t.id;
    }
  }
}
function remoteStatus(value){
  return {pending:"等待处理",queued:"排队",running:"运行中",cancelling:"取消中",completed:"已完成",unknown:"状态未知",failed:"失败",cancelled:"已取消",received:"已接收",blocked:"基线已变化",withdrawn:"已撤回",rejected:"未接收"}[value]||String(value||"未知");
}
const incomingDeliveryLabels={queued:"排队中",manual:"等待手动处理",blocked:"等待核对",unreachable:"不可达"};
const incomingReasonLabels={
  "legacy-provenance":"缺少已验证工作区来源","inbox-disabled":"未启用自动收件",
  "execution-unknown":"上次执行待核对","recipient-busy":"Bot 正在执行","waiting-executor":"等待执行器",
  "peer-binding-unavailable":"跨节点授权或工作区待核对","recipient-missing":"收件 Bot 已不可用",
  "recipient-remote":"收件 Bot 不是此节点执行者","inbox-workspace-mismatch":"收件工作区不匹配",
  "workspace-unavailable":"工作区不可用","executor-unavailable":"执行器唤醒未确认"
};
function openRemotePrimary(p,bot,sessionId=bot.primaryId){
  const isTask=sessionId!==bot.primaryId,label=isTask?"独立任务":"主会话";
  const contextTitle=label+(isTask?" "+sessionId.slice(0,6):"");
  if(p.serverSetupPending&&remoteServers.get(serverEndpointKey(p))?.state!=="ready")return notice("请先完成 Server 指纹验证");
  if(!remotePrimaryReady(p))return notice("SSH 节点未固定，请重新连接");
  const id=remoteCatalogKey(p),catalog=remotePrimaryCatalogs.get(id)?.catalog;
  if(!catalog?.bots.some(x=>x.id===bot.id&&x.primaryId===bot.primaryId&&(!isTask||x.tasks?.some(t=>t.id===sessionId))))
    return notice("远端主会话目录已过期，请重新读取");
  let t=tasks.find(x=>x.remoteSessionId===sessionId&&x.remoteNode===p.binding.nodeId&&x.remoteRoot===p.binding.root);
  if(t){if(t.remoteIdentity!==id)t.invalidate?.();t.remoteIdentity=id;t.remoteSnapshot=remoteSnapshot(p);show(p,t);void t.refresh();return;}
  t=task(bot.name+" · SSH "+contextTitle,isTask?"list-todo":"message-circle");
  t.remotePrimaryId=bot.primaryId;t.remoteSessionId=sessionId;t.remoteNode=p.binding.nodeId;t.remoteRoot=p.binding.root;
  t.remoteIdentity=id;t.remoteSnapshot=remoteSnapshot(p);
  t.bar.hidden=true; // The scoped tab already owns its close action.
  t.surface.classList.add("remote-primary-view");
  const header=row(t.surface,"remote-primary-view-heading");
  const heading=el("div",header);
  el("strong",heading,bot.name+" · "+contextTitle);
  small(heading,"SSH 节点 "+p.binding.nodeId.slice(0,8)+" · "+p.binding.root);
  el("b",header);
  const refresh=btn(header,"refresh-cw","刷新",()=>void t.refresh());
  const status=el("div",t.surface);status.className="remote-primary-status";
  const log=el("div",t.surface);log.className="remote-primary-log";log.setAttribute("role","log");
  const incomingPane=el("div",t.surface);incomingPane.className="remote-incoming-queue";incomingPane.hidden=true;
  const queuePane=el("div",t.surface);queuePane.className="remote-primary-queue";queuePane.hidden=true;
  const footer=el("div",t.surface);footer.className="remote-primary-footer remote-primary-composer";
  const composerLabel=el("small",footer,"正在验证远端身份，发送暂不可用");
  const input=el("textarea",footer);input.rows=2;input.placeholder="给 "+bot.name+" 发送消息…";input.disabled=true;
  input.setAttribute("aria-label","远端"+label+"消息");
  const actions=row(footer,"remote-primary-actions");
  const detail=small(actions,isTask?"远端持久队列 · 独立上下文":"远端持久队列 · 唯一主会话");
  el("b",actions);
  const retryOrder=btn(actions,"rotate-cw","核对队列",()=>void queueOrder(null,null,null,true));retryOrder.hidden=true;
  const retryWithdraw=btn(actions,"rotate-cw","核对撤回",()=>void queueAction("Withdraw",{id:persisted.withdraw.id},true));retryWithdraw.hidden=true;
  const retry=btn(actions,"rotate-cw","核对同一请求",()=>void submit(true));retry.hidden=true;
  const send=btn(actions,"arrow-up","发送",()=>void submit(false));send.disabled=true;
  const draftKey="uwa.remote.primary:"+JSON.stringify([t.remoteNode,t.remoteRoot,bot.id,sessionId]);
  let persisted={draft:"",intent:null,withdraw:null,order:null,restored:[]},storageOk=true;
  try{
    const raw=localStorage.getItem(draftKey);
    if(raw){
      persisted=JSON.parse(raw);
      if(typeof persisted.draft!=="string"||!Array.isArray(persisted.restored)||(persisted.intent&&(!persisted.intent.binding||typeof persisted.intent.key!=="string"))||
        (persisted.order&&(!persisted.order.binding||!persisted.order.proof||!["requestKey","queueId"].every(k=>typeof persisted.order[k]==="string")||
          !Number.isSafeInteger(persisted.order.expectedRevision)||(persisted.order.action!==undefined?(!["edit","delete"].includes(persisted.order.action)||(persisted.order.action==="edit"&&typeof persisted.order.body!=="string")):(typeof persisted.order.anchorId!=="string"||!["before","after"].includes(persisted.order.position))))))throw Error("Invalid stored remote draft");
    }
  }catch(error){storageOk=false;notice("无法读取远端草稿，发送已禁用");}
  input.value=persisted.draft||"";
  const guard=imeGuard(input);
  let generation=0,disposed=false,verified=false,sending=false,queueView=null,refreshing=false;
  let pinnedProof=null,recovery=null,historyDialog=null,incomingOpen=false;
  const closeHistory=()=>{if(historyDialog?.open)historyDialog.close();};
  const clearRemoteData=()=>{closeHistory();verified=false;log.replaceChildren();queuePane.replaceChildren();queuePane.hidden=true;incomingPane.replaceChildren();incomingPane.hidden=true;queueView=null;};
  function save(next){
    try{localStorage.setItem(draftKey,JSON.stringify(next));persisted=next;storageOk=true;t.dirty=false;return true;}
    catch(error){storageOk=false;t.dirty=true;notice("无法保存远端草稿/请求，未进行新的发送");return false;}
  }
  const pinnedReadReady=()=>!pinnedProof||sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),pinnedProof);
  function controls(){
    const currentBinding=remoteCatalogKey(t.p)===t.remoteIdentity&&pinnedReadReady()&&(!t.p.serverSetupPending||remoteServers.get(serverEndpointKey(t.p))?.state==="ready");
    const sealed=serverSealed(t.p)||queueView?.admissionSealed===true;
    input.disabled=!verified||!currentBinding;
    send.disabled=sealed||!verified||!currentBinding||!storageOk||sending||!!persisted.intent||!!persisted.withdraw||!!persisted.order||!input.value.trim();
    retryOrder.hidden=!persisted.order;
    retryOrder.disabled=!verified||!currentBinding||sending||refreshing||!storageOk||!pinnedProof||
      !sameServerProof(pinnedProof,persisted.order?.proof)||!Number.isSafeInteger(queueView?.queueRevision);
    for(const button of queuePane.querySelectorAll("[data-remote-order]"))
      button.disabled=button.dataset.unavailable==="true"||sealed||!verified||!currentBinding||sending||refreshing||!storageOk||
        !!persisted.intent||!!persisted.withdraw||!!persisted.order||!pinnedProof;
    retry.hidden=!persisted.intent;
    retryWithdraw.hidden=!persisted.withdraw;
    retryWithdraw.disabled=!verified||!currentBinding||sending||!storageOk;
    retry.disabled=!verified||!currentBinding||sending||!storageOk;
    composerLabel.textContent=persisted.intent?"发送确认未完成；仅可核对同一请求，不会生成新的发送。":
      persisted.withdraw?"撤回结果未确认；核对原请求可恢复正文。":
      persisted.order?"队列操作未确认；仅核对原操作，不会重复提交。":
      !verified||!currentBinding?"SSH "+label+"未验证，发送已禁用":
      sealed?"节点新准入已封锁，可编辑草稿、查询历史和核对原请求。":
      "消息提交到此节点的持久队列；关闭窗口不会取消已接受的请求。";
    send.title=send.disabled?"先核对连接、草稿及上一次发送":"提交远端持久队列";
  }
  input.addEventListener("input",()=>{save({...persisted,draft:input.value});controls();});
  input.onkeydown=e=>{if(guard.blocks(e))return;if(sends(e)){e.preventDefault();void submit(false);}};
  async function submit(reconcile){
    if(!verified||!pinnedReadReady()||remoteCatalogKey(t.p)!==t.remoteIdentity||t.p.serverSetupPending||!storageOk||sending||guard.active)return;
    let intent=persisted.intent;
    if(!reconcile){
      if(intent||persisted.withdraw||persisted.order||!input.value.trim()||serverSealed(t.p)||queueView?.admissionSealed===true)return;
      const text=input.value.trim();
      if(new TextEncoder().encode(text).length>16384)return notice("远端消息最多 16 KB");
      intent={key:"ssh-primary:"+crypto.randomUUID(),body:text,raw:input.value,binding:{...t.remoteSnapshot.binding}};
      if(!save({...persisted,draft:input.value,intent}))return;
    }else if(!intent)return;
    if(intent.binding.nodeId!==t.remoteNode||intent.binding.root!==t.remoteRoot){notice("未确认请求身份不匹配");return;}
    sending=true;controls();
    try{
      const snapshot={...t.remoteSnapshot,root:intent.binding.root,binding:intent.binding};
      const accepted=await api(snapshot,"remotePrimaryEnqueue",{primaryId:sessionId,botId:bot.id,body:intent.body,requestKey:intent.key});
      if(accepted.requestKey!==intent.key)throw Error("远端确认不匹配");
      if(disposed)return; // Reopened pane owns the persisted intent; do not overwrite its draft.
      if(accepted.state==="rejected"){
        if(accepted.taskId)throw Error("未接收确认含有执行 ID，需核对");
        // Remote transaction confirmed that this exact key has a permanent
        // negative receipt, so a delayed submission cannot be executed.
        const draft=input.value===intent.raw?input.value:
          input.value?intent.raw+"\n\n"+input.value:intent.raw;
        input.value=draft;
        if(save({...persisted,draft,intent:null})){
          detail.textContent="旧请求确认未执行；正文保留，请确认新基线后重新发送。";
          if(remoteCatalogKey(t.remoteSnapshot)===remoteCatalogKey({binding:intent.binding}))verified=false;
        }
        void t.refresh();
      }else{
        const draft=input.value===intent.raw?"":input.value;
        if(save({...persisted,draft,intent:null}))input.value=draft;
        detail.textContent="远端已确认 · "+remoteStatus(accepted.state);void t.refresh();
      }
    }catch(error){
      const reason=String(error.message||error);
      // A known first rejection did not enqueue anything. After an unknown
      // transport, retain the exact request until same-key confirmation.
      if(!disposed&&!reconcile&&reason.includes("REMOTE_REJECTED:"))save({...persisted,draft:input.value,intent:null});
      if(!disposed){detail.textContent=reason.includes("REMOTE_REJECTED:")?"远端拒绝："+reason.split("REMOTE_REJECTED:").at(-1):"发送状态未知；草稿及请求已保留，请核对同一请求。";}
    }finally{sending=false;if(!disposed){controls();paint();}}
  }
  async function queueAction(verb,entry,reconcile=false){
    if(!verified||!pinnedReadReady()||sending||persisted.order||remoteCatalogKey(t.p)!==t.remoteIdentity||t.p.serverSetupPending)return;
    if(verb==="Withdraw"){
      if(!reconcile){
        if(persisted.withdraw||persisted.intent||!await confirmOwner("撤回尚未开始的消息？正文将返回此"+label+"草稿。"))return;
        if(disposed||!verified||!pinnedReadReady()||sending||remoteCatalogKey(t.p)!==t.remoteIdentity||persisted.withdraw||persisted.intent)return;
        if(!save({...persisted,withdraw:{id:entry.id}}))return;
      }else if(persisted.withdraw?.id!==entry.id)return;
    }
    sending=true;controls();
    try{
      const result=await api(t.remoteSnapshot,"remotePrimary"+verb,{primaryId:sessionId,botId:bot.id,queueId:entry?.id});
      if(disposed)return;
      if(verb==="Withdraw"){
        const draft=persisted.restored.includes(result.id)?input.value:input.value?input.value+"\n\n"+result.body:result.body;
        input.value=draft;
        save({...persisted,draft,withdraw:null,restored:[...persisted.restored,result.id].slice(-100)});
      }
      void t.refresh();
    }catch(error){
      if(!disposed&&verb==="Withdraw"&&!reconcile&&String(error.message||error).includes("REMOTE_REJECTED:"))save({...persisted,withdraw:null});
      if(!disposed){notice(error);void t.refresh();}
    }
    finally{sending=false;if(!disposed){controls();paint();}}
  }
  async function queueOrder(entry,anchor,position,reconcile=false,change=null){
    if(!verified||!pinnedReadReady()||!pinnedProof||!storageOk||sending||refreshing||guard.active||
      remoteCatalogKey(t.p)!==t.remoteIdentity||t.p.serverSetupPending||!Number.isSafeInteger(queueView?.queueRevision)){if(change)throw Error("队列暂不可操作，请稍后重试。");return;}
    const snapshot=t.remoteSnapshot,scope=t.remoteIdentity,proof={...pinnedProof};
    const valid=()=>!disposed&&remoteCatalogKey(t.p)===scope&&t.remoteIdentity===scope&&
      sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),proof);
    let intent=persisted.order;
    if(reconcile){
      if(!intent||!sameServerProof(intent.proof,proof)||remoteCatalogKey({...snapshot,binding:intent.binding})!==scope)return;
    }else{
      if(intent||persisted.intent||persisted.withdraw||serverSealed(t.p)||queueView.admissionSealed||
        entry?.state!=="pending"||entry.taskId!==null||(!change&&(anchor?.state!=="pending"||anchor.taskId!==null))){if(change)throw Error("队列暂不可操作，请刷新后重试。");return;}
      if(change&&(!queueView.queueChanges||active!==t||queueView.queueRevision!==change.revision||
        !queueView.queue.some(x=>x.id===entry.id&&x.state==="pending"&&x.taskId===null&&x.body===entry.body)))throw Error("队列已变化，请重新打开操作。");
      intent={requestKey:(change?"ssh-change:":"ssh-order:")+crypto.randomUUID(),expectedRevision:queueView.queueRevision,
        queueId:entry.id,...(change?{action:change.action,...(change.action==="edit"?{body:change.body}:{})}:{anchorId:anchor.id,position}),binding:{...snapshot.binding},proof};
      if(!save({...persisted,order:intent})){if(change)throw Error("无法保存队列操作，未发送。");return;}
    }
    sending=true;controls();
    try{
      const result=await api({...snapshot,binding:intent.binding},"remotePrimaryQueue"+(reconcile?"MutationReceipt":intent.action==="edit"?"Edit":intent.action==="delete"?"Delete":"Move"),{
        primaryId:sessionId,botId:bot.id,requestKey:intent.requestKey,expectedRevision:intent.expectedRevision,
        queueId:intent.queueId,...(intent.action?{action:intent.action,...(intent.action==="edit"?{body:intent.body}:{})}:{anchorId:intent.anchorId,position:intent.position}),expectedServer:proof});
      if(!valid())return;
      if(!result){detail.textContent="未找到原队列操作记录；保留未确认操作，仅可再次核对。";return;}
      if(persisted.order?.requestKey!==intent.requestKey)return;
      save({...persisted,order:null});queueNotice(intent.action==="edit"?"队列消息编辑已确认":intent.action==="delete"?"队列消息删除已确认":"远端队列顺序已确认");
      void t.refresh();
    }catch(error){
      if(!valid())return;
      if(!reconcile&&String(error.message||error).includes("REMOTE_REJECTED:")){save({...persisted,order:null});if(change){void t.refresh();throw error;}}
      notice(error);void t.refresh();
    }finally{sending=false;if(!disposed){controls();paint();}}
  }
  function editRemoteQueued(entry){
    if(entry.clipped||!queueView?.queueChanges)return;
    const revision=queueView.queueRevision;
    modal("编辑待发送消息",[["body","消息",entry.body,"textarea"]],async({body})=>{
      if(!body.trim()||new TextEncoder().encode(body).length>16384)throw Error("消息必须为 1–16384 字节");
      if(body===entry.body)return;
      await queueOrder(entry,null,null,false,{action:"edit",body,revision});
    });
  }
  async function deleteRemoteQueued(entry){
    const revision=queueView?.queueRevision;
    if(await confirmOwner("删除这条尚未开始的队列消息？不会恢复到草稿。")){
      try{await queueOrder(entry,null,null,false,{action:"delete",revision});}catch(error){notice(error);}
    }
  }
  // This is an explicit read-only disclosure, not a new send/stop/retry.
  // Keep it independent of the polled log DOM and discard stale replies.
  function openStateHistory(taskId){
    const snapshot=t.remoteSnapshot,scope=t.remoteIdentity,proof=pinnedProof;
    const valid=()=>!disposed&&active===t&&verified&&snapshot.serverRequired&&
      remoteCatalogKey(t.p)===scope&&t.remoteIdentity===scope&&
      sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),proof);
    if(!valid())return notice("请先核对原 Server 与工作区");
    closeHistory();
    const d=historyDialog=el("dialog",document.body);d.className="inbox remote-history-dialog";
    const head=row(d,"remote-history-head");el("h2",head,"执行状态记录");el("b",head);
    const close=btn(head,"x","",()=>d.close());close.setAttribute("aria-label","关闭执行状态记录");
    small(d,bot.name+" · "+contextTitle);
    small(d,"仅记录 Uwa 观察到的执行状态，不验证外部副作用。");
    const content=el("div",d);content.className="remote-history-content";
    let busy=false,loadedBefore=null;
    d.addEventListener("close",()=>{
      if(historyDialog===d)historyDialog=null;
      d.remove();
      if(valid()&&!historyDialog)[...log.querySelectorAll(".remote-history-open")].find(b=>b.dataset.historyTask===taskId)?.focus({preventScroll:true});
    });
    const visible=()=>d.open&&historyDialog===d&&valid();
    async function load(before=null){
      if(!visible()||busy)return;
      const focused=content.contains(document.activeElement)?document.activeElement.dataset.historyAction:null;
      busy=true;loadedBefore=before;content.replaceChildren();small(content,"读取中…");
      try{
        const result=await api(snapshot,"remoteTaskStateHistory",{taskId,sessionId,botId:bot.id,before,expectedServer:proof});
        if(!visible()){if(d.open)d.close();return;}
        loadedBefore=before;content.replaceChildren();
        small(content,"当前："+remoteStatus(result.currentState));
        if(!result.available)small(content,"此运行环境尚无状态记录。");
        else if(!result.completeHistory)small(content,"早期记录可能缺失，不推断未记录的状态。");
        if(!result.events.length)small(content,"此页没有状态变化记录。");
        const list=el("div",content);list.className="remote-history-list";
        if(result.events.length){list.tabIndex=0;list.setAttribute("role","region");list.setAttribute("aria-label","执行状态时间线");}
        for(const e of result.events){
          const line=row(list,"remote-history-row");line.dataset.state=e.state;line.dataset.sequence=String(e.seq);
          el("span",line,e.fromState===null?"已接收 · "+remoteStatus(e.state):remoteStatus(e.fromState)+" → "+remoteStatus(e.state));
          const at=new Date(e.observedAt);if(!Number.isNaN(at.getTime())){const time=el("time",line,at.toLocaleString());time.dateTime=at.toISOString();}
        }
        const controls=row(content,"remote-history-controls");
        if(result.hasEarlier)btn(controls,"chevron-left","更早",()=>void load(result.nextBefore)).dataset.historyAction="earlier";
        btn(controls,"refresh-cw",before===null?"刷新":"最新",()=>void load()).dataset.historyAction="latest";
        paint();
      }catch(error){
        if(!visible()){if(d.open)d.close();return;}
        content.replaceChildren();small(content,"状态记录暂不可用。");
        btn(content,"refresh-cw","重试读取",()=>void load(loadedBefore)).dataset.historyAction="latest";paint();
      }finally{
        busy=false;
        if(focused&&visible()&&(document.activeElement===document.body||document.activeElement===d||content.contains(document.activeElement)))
          (content.querySelector('[data-history-action="'+focused+'"]')||content.querySelector('[data-history-action="latest"]'))?.focus({preventScroll:true});
      }
    }
    d.showModal();paint();void load();
  }
  function renderIncomingQueue(view){
    const oldDetails=incomingPane.querySelector("details"),oldList=incomingPane.querySelector(".remote-incoming-list"),top=oldList?.scrollTop||0;
    if(oldDetails)incomingOpen=oldDetails.open;
    const restoreList=oldList===document.activeElement,restoreFocus=incomingPane.contains(document.activeElement);
    incomingPane.replaceChildren();
    incomingPane.hidden=isTask;
    if(isTask)return;
    const queue=view.incomingQueue;
    if(!queue){
      small(incomingPane,"Bot 来信队列 · 当前版本或连接不可读取");return;
    }
    if(!queue.total){small(incomingPane,"Bot 来信 · 0 待处理");return;}
    const details=el("details",incomingPane);details.open=incomingOpen;
    const summary=el("summary",details);
    el("span",summary,"Bot 来信 · "+queue.total+" 待处理");
    if(queue.total>queue.rows.length)small(summary,"最早 "+queue.rows.length+" 条");
    details.ontoggle=()=>{if(details.isConnected)incomingOpen=details.open;};
    const list=el("div",details);list.className="remote-incoming-list";
    list.tabIndex=0;list.setAttribute("role","region");list.setAttribute("aria-label","待处理 Bot 来信");
    for(const message of queue.rows){
      const line=row(list,"remote-incoming-row");line.dataset.messageId=message.id;line.dataset.delivery=message.delivery;
      const source=el("span",line,message.sourceName||"未知 Bot");source.title=source.textContent;
      if(message.sourceKind==="peer")small(line,"跨节点");
      small(line,incomingDeliveryLabels[message.delivery]||"未确认");
      small(line,incomingReasonLabels[message.reasonCode]||"原因未确认");
    }
    list.scrollTop=top;
    if(restoreFocus)(restoreList&&details.open?list:summary).focus({preventScroll:true});
  }
  function renderQueue(view){
    renderIncomingQueue(view);
    queueView=view;queuePane.replaceChildren();
    const items=Array.isArray(view.queue)?view.queue:[];
    queuePane.hidden=!items.length&&!view.queuePaused;
    if(queuePane.hidden)return;
    const h=row(queuePane,"remote-queue-title");
    el("strong",h,"远端队列 · "+items.filter(q=>q.state==="pending").length+" 待发送");
    el("b",h);
    if(view.queuePaused){
      const resume=btn(h,"play","继续",()=>void queueAction("Resume"));
      resume.disabled=items.some(q=>["blocked","unknown"].includes(q.state));
      small(queuePane,"暂停："+view.queuePaused).className="remote-queue-pause";
    }
    const list=el("div",queuePane);list.className="remote-queue-list";
    const eligible=entry=>entry?.state==="pending"&&entry.taskId===null&&entry.binding&&
      Object.keys(view.binding||{}).every(k=>entry.binding[k]===view.binding[k]);
    const canOrder=view.kind!=="task"&&Number.isSafeInteger(view.queueRevision)&&pinnedProof;
    for(const [i,entry] of items.entries()){
      const line=row(list,"remote-queue-row");line.dataset.state=entry.state;line.dataset.queueId=entry.id;
      const text=el("span",line,entry.body);text.title=entry.body;
      small(line,remoteStatus(entry.state));el("b",line);
      if(canOrder&&eligible(entry)){
        let first=i;while(first>0&&eligible(items[first-1]))first--;
        const move=(glyph,label,action,anchor,position)=>{
          const b=btn(line,glyph,action==="next"?"下一条":label,()=>void queueOrder(entry,anchor,position));
          b.dataset.remoteOrder=action;b.dataset.unavailable=String(!anchor);b.disabled=!anchor;
          b.setAttribute("aria-label",label);b.title=label;
        };
        move("chevron-up","上移","up",eligible(items[i-1])?items[i-1]:null,"before");
        move("chevron-down","下移","down",eligible(items[i+1])?items[i+1]:null,"after");
        if(first<i)move("arrow-up-to-line","优先下一条用户消息","next",items[first],"before");
        if(view.queueChanges===true){
          const change=(glyph,label,action,callback,disabled=false)=>{const b=btn(line,glyph,"",callback);b.dataset.remoteOrder=action;b.dataset.unavailable=String(disabled);b.disabled=disabled;b.setAttribute("aria-label",label);b.title=label;};
          change("pencil","编辑队列消息","edit",()=>editRemoteQueued(entry),entry.clipped===true);
          change("trash-2","删除队列消息（不恢复草稿）","delete",()=>void deleteRemoteQueued(entry));
        }
      }
      if(["pending","blocked"].includes(entry.state))btn(line,"x","撤回",()=>void queueAction("Withdraw",entry));
      if(entry.state==="running")btn(line,"square","停止",()=>void queueAction("Stop",entry));
    }
  }
  const poll=setInterval(()=>{
    if(!disposed&&active===t&&!refreshing&&!sending&&(verified||(recovery&&recovery.nextAt!==null&&recovery.nextAt<=now())))void t.refresh(true);
  },2500);
  t.dispose=()=>{closeHistory();disposed=true;generation++;recovery=null;clearInterval(poll);};
  t.invalidate=()=>{generation++;pinnedProof=null;recovery=null;clearRemoteData();controls();};
  t.refresh=async(quiet=false)=>{
    if(refreshing)return;
    const token=++generation,snapshot=t.remoteSnapshot;
    if(remoteCatalogKey(t.p)!==t.remoteIdentity){
      recovery=null;clearRemoteData();
      status.textContent="工作区基线已更新，请从当前远端目录重新打开"+label+"。";controls();return;
    }
    const endpoint=serverEndpointKey(t.p),observed=remoteServers.get(endpoint);
    const observedProof=currentServerProof(observed);
    const wasVerified=verified, recovering=!!recovery;
    if(pinnedProof&&(observed?.previousSelected||["previous-ready","repair","setup","upgrade","incompatible"].includes(observed?.state))){
      // An explicit mode/repair action owns the Server panel now. The old
      // pane may not overwrite its state or automatically choose its mode.
      recovery=null;clearRemoteData();controls();status.textContent="Server 模式或验证状态已变化，请关闭并重新打开会话。";return;
    }
    if(pinnedProof&&observedProof&&!sameServerProof(observedProof,pinnedProof)){
      recovery=null;clearRemoteData();controls();status.textContent="原 Server 身份已变化，请重新打开会话。";return;
    }
    const expected=pinnedProof||(snapshot.serverRequired?observedProof:null);
    const guard=expected?{expectedServer:expected}:{};
    const deferRecovery=()=>{
      if(!recovering||!recovery)return;
      const delay=remoteReadRetryDelays[recovery.attempts];
      recovery.nextAt=delay===undefined?null:now()+delay;
      status.textContent=recovery.nextAt===null?"SSH 尚未核对 · 请手动刷新":"SSH 暂时离线 · 正在重连";
    };
    const stale=()=>{
      if(disposed||token!==generation)return true;
      if(remoteCatalogKey(t.p)!==t.remoteIdentity||remoteCatalogKey(snapshot)!==t.remoteIdentity||serverEndpointKey(t.p)!==endpoint){
        recovery=null;clearRemoteData();controls();status.textContent="工作区已变化，请重新打开"+label+"。";return true;
      }
      if(expected&&remoteServers.get(endpoint)!==observed){
        if(!sameServerProof(currentServerProof(remoteServers.get(endpoint)),expected)){
          clearRemoteData();controls();recovery={attempts:remoteReadRetryDelays.length,nextAt:null};status.textContent="Server 核对状态已变化，请刷新原会话。";
        }else deferRecovery();
        return true;
      }
      if(recovering&&active!==t){deferRecovery();return true;}
      return false;
    };
    if(expected&&observed?.busy)return;
    if(recovering&&quiet){
      if(recovery.nextAt===null||recovery.nextAt>now()||recovery.attempts>=remoteReadRetryDelays.length)return;
      recovery.attempts++;
      // Reserve this attempt before awaiting IPC. A stale completion cannot
      // dispatch an unbounded retry loop or reset the finite budget.
      recovery.nextAt=null;
    }else if(recovering){recovery.attempts=0;recovery.nextAt=null;}
    refreshing=true;refresh.disabled=true;controls();
    if(recovering)status.textContent="正在重连 · 核对原 Server 与工作区…";
    else if(!quiet)status.textContent="正在核对远端身份与读取真实历史…";
    try{
      let recoveredHealth,recoveredCatalog;
      if(recovering){
        if(!expected||observed?.previousSelected||!snapshot.serverRequired)throw Error("原 Server 身份或模式已变化，请重新打开会话");
        recoveredHealth=await api(snapshot,"remoteServerStatus",guard);
        if(stale())return;
        if(!sameServerProof(currentServerProof(recoveredHealth),expected)){
          const reason=recoveredHealth.error||"原 Server 身份或版本已变化，请明确核对";
          throw Error((recoveredHealth.recoveryTransient?"SSH_RECOVERY_TRANSIENT: ":"")+reason);
        }
        recoveredCatalog=await api(snapshot,"remotePrimaryCatalog",guard);
        if(stale())return;
        if(!recoveredCatalog.bots.some(x=>x.id===bot.id&&x.primaryId===bot.primaryId&&(!isTask||x.tasks?.some(v=>v.id===sessionId))))
          throw Error("原远端 Bot 会话不在已核对的工作区目录中，请重新打开");
      }
      const result=await api(snapshot,"remotePrimaryView",{primaryId:sessionId,botId:bot.id,...guard});
      if(stale())return;
      if(expected){
        pinnedProof=expected;
        if(recovering){
          remotePrimaryCatalogs.set(t.remoteIdentity,{catalog:recoveredCatalog,readAt:now()});
          recovery=null;updateServer(t.p,endpoint,recoveredHealth);
        }
      }
      verified=result.canSend===true;
      renderQueue(result);controls();
      status.textContent="读取于 "+new Date().toLocaleTimeString()+" · 最近 "+result.limit+" 条用户记录"+(isTask?"；Bot 来信进入主会话":"与 "+result.limit+" 条 Bot 来信")+"；历史保留在远端";
      const beforeTop=log.scrollTop,atBottom=log.scrollHeight-log.clientHeight-log.scrollTop<50;
      log.replaceChildren();
      const entries=[...result.turns.map(turn=>({kind:"owner",time:turn.started,row:turn})),...result.messages.map(message=>({kind:"peer",time:message.created,row:message}))].sort((a,b)=>a.time-b.time);
      if(!entries.length)el("div",log,"此"+label+"暂无消息").className="remote-primary-empty";
      for(const entry of entries){
        const r=entry.row,article=el("div",log);
        article.className="remote-primary-message "+entry.kind;
        el("strong",article,entry.kind==="peer"?r.senderName+" → "+result.bot.name:"用户 → "+result.bot.name);
        el("div",article,r.body||"");
        const receipt=el("div",article);
        receipt.className="remote-primary-receipt";
        const state=small(receipt,entry.kind==="peer"&&r.state==="pending"?(incomingDeliveryLabels[r.delivery]||remoteStatus(r.state)):remoteStatus(r.state));
        const runId=entry.kind==="peer"?r.taskId:r.id;if(runId)state.title="执行 ID · "+runId;
        if(r.result)el("div",receipt,r.result);
        if(r.error||r.reason)el("div",receipt,r.error||(r.reasonCode&&incomingReasonLabels[r.reasonCode])||r.reason);
        if(r.clipped?.length)small(receipt,"内容过长，当前只显示开头；原记录保留在远端。");
        if(runId&&pinnedProof&&sameServerProof(currentServerProof(remoteServers.get(endpoint)),pinnedProof)){
          const history=el("button",receipt,"执行状态记录");history.type="button";history.className="remote-history-open";history.dataset.historyTask=runId;
          history.onclick=()=>openStateHistory(runId);
        }
      }
      log.scrollTop=atBottom||!quiet?log.scrollHeight:beforeTop;
    }catch(error){
      if(!stale()){
        clearRemoteData();controls();
        const message=String(error.message||error).replace(/^Error invoking remote method 'request': Error: /,""),
          transient=message.startsWith("SSH_RECOVERY_TRANSIENT: ");
        const reason=message.replace(/^SSH_RECOVERY_(?:TRANSIENT|STOP): /,"");
        if(expected&&transient&&(wasVerified||recovering)){
          pinnedProof=expected;
          recovery||={attempts:0,nextAt:null};
          const delay=remoteReadRetryDelays[recovery.attempts];
          recovery.nextAt=delay===undefined?null:now()+delay;
          const retrying=recovery.nextAt!==null;
          status.textContent=retrying?"SSH 暂时离线 · 正在重连":"SSH 暂时离线 · 请手动刷新";
          remotePrimaryCatalogs.set(t.remoteIdentity,{error:reason,recovering:retrying});
          updateServer(t.p,endpoint,{...observed,state:"degraded",required:true,recovering:retrying,error:reason});
        }else{
          recovery=expected&&pinnedProof?{attempts:remoteReadRetryDelays.length,nextAt:null}:null;
          status.textContent="SSH "+label+"不可用："+reason;
          remotePrimaryCatalogs.set(t.remoteIdentity,{error:reason});
          if(expected)updateServer(t.p,endpoint,{...observed,state:"degraded",required:true,recovering:false,error:reason});
        }
        if(current===t.p)records(t.p);
      }
    }finally{refreshing=false;if(!disposed){refresh.disabled=false;controls();paint();if(token!==generation&&active===t)void t.refresh();}}
  };
  controls();records(p);paint();void t.refresh();
}
function records(p) {
  const box = $("#records");
  const scrollTop = box.scrollTop;
  const focusKey = box.contains(document.activeElement) ? document.activeElement.dataset.sidebarKey : null;
  const control = (button, id, action) => {
    button.dataset.sidebarKey = JSON.stringify([id, action]);
    return button;
  };
  box.replaceChildren();
  remotePrimarySection(p,box,control);
  if (peerPlugin.enabled) {
    const bar = row(box, "peer-routes-entry");
    const peer = control(btn(bar, "network", "跨节点路由", async () => {
      const { openPeerRoutesUI } = await import("./peer-routes-ui.js");
      if (!peerPlugin.enabled || p !== current) return;
      await openPeerRoutesUI({
        project:p,projects:()=>projects,service:serviceRequest,api,remoteReady:remotePrimaryReady,remoteSnapshot,
        isCurrent:project=>current===project && peerPlugin.enabled
      });
    }),key(p),"peer-routes");
    peer.disabled=!serviceReady;
    peer.title=p.target?"仅通过匹配且独立验证的 Server 管理远端路由":"明确管理本地收件/发件路由";
  }

  const attention = groups.filter((g) => !archived(g) && !g.closed && !g.bots.some(busy) &&
    (!g.primary || g.activities?.some(item => ["waiting","review"].includes(item.state)) ||
      ["失败","已中断","状态未知"].includes(g.bots[0].state) || g.bots[0].queuePaused)).length;
  const inboxMessages = typeof botInboxPendingCount === "function" ? botInboxPendingCount() : 0;
  $("#attention").textContent = attention + inboxMessages || "";
  $("#inbox").setAttribute("aria-label", "任务收件箱" + (attention ? ` · ${attention} 个待查看会话` : "") + (inboxMessages ? ` · ${inboxMessages} 条 Bot 消息待处理` : ""));
  const background = typeof botInboxActiveCount === "function" ? profiles().reduce((n, profile) => n + botInboxActiveCount(profile.id), 0) : 0;
  const runCount = $("#runCount");
  runCount.hidden = !(runs.size || background);
  runCount.textContent = [runs.size ? `${runs.size} 运行中` : "", background ? `${background} 后台任务` : ""].filter(Boolean).join(" · ");
  runCount.title = "所有项目的运行中 Bot 与已确认的收件箱后台执行";
  const contacts = new Map();
  function add(id, name, agent, profile) {
    if (!contacts.has(id)) contacts.set(id, { id, name, agent, profile, chats: [] });
    return contacts.get(id);
  }
  for (const profile of profiles()) add(profile.id, profile.name, profile.agent, profile);
  for (const room of savedRooms()) add(room.id, room.name).room = room;
  for (const g of projectGroups(p)) {
    const b = g.bots[0];
    if (g.mode === "solo")
      add(g.profile?.id || b.agent, g.profile?.name || b.name || legacyNames[b.agent], b.agent, g.profile).chats.push(g);
    else add(g.teamId || g.id, g.teamName || g.bots.map((b) => b.name).join(" · ")).chats.push(g);
  }
  for (const t of tabsFor(p)) if (!t.group && t.teamId) add(t.teamId, t.teamName || "新 Bot 群");
  const people = [...contacts.values()].filter((c) => c.agent);
  const teams = [...contacts.values()].filter((c) => !c.agent);
  $("#count").textContent = people.length;
  $("#count").title = `${people.length} 个 Bots`;
  if(p.target&&people.length){
    const localHeading=row(box,"sidebar-section-heading");
    el("strong",localHeading,"本地 Bots · SSH 独立任务");
  }
  const botList = el("div", box);
  botList.className = "sidebar-card-list";
  botList.setAttribute("role", "group");
  botList.setAttribute("aria-label", "Bots");
  if (!people.length) {
    const empty = el("div", botList);
    empty.className = "sidebar-empty";
    el("strong", empty, "还没有 Bots");
    el("p", empty, "创建不同角色的 Bot，从一个会话开始。");
    const create = control(btn(empty, "plus", "新建 Bot", () => $("#createBot").click()), "empty", "new");
    create.className = "sidebar-empty-action";
  }
  let groupList;
  if (teams.length) {
    const heading = row(box, "sidebar-section-heading");
    el("strong", heading, "Groups");
    small(heading, teams.length).className = "sidebar-count";
    groupList = el("div", box);
    groupList.className = "sidebar-card-list";
    groupList.setAttribute("role", "group");
    groupList.setAttribute("aria-label", "Groups");
  }
  for (const c of [...people, ...teams]) {
    const id = key(p) + ":" + c.id;
    const draftsHere = tabsFor(p).filter((t) => !t.group && (t.profile?.id || t.teamId || (t.mode === "solo" ? t.agent : null)) === c.id);
    const count = c.chats.length + draftsHere.length;
    const primary = c.agent && c.profile ? c.chats.find(g => g.primary === true) : null;
    const hasPrimary = !!(c.agent && c.profile && !p.target && !c.profile.remote);
    const activeCard = !active && (draftsHere.includes(chatTab) || c.chats.includes(selectedGroup));
    const backgroundCount = c.profile && typeof botInboxActiveCount === "function" ? botInboxActiveCount(c.profile.id) : 0;
    const card = el("div", c.agent ? botList : groupList);
    card.className = "bot-card" + (c.agent ? "" : " group-card") + (activeCard ? " selected-card" : "");
    card.dataset.cardId = c.id;
    const head = row(card, "contact");
    const start = () => {
      if (c.agent) {
        localStorage["preferred:" + key(p)] = c.agent;
        newConversation("solo", { profile: c.profile });
      } else {
        if (c.room) return createRoom(c.name, c.room.members, c.id);
        const g = c.chats[0];
        if (!g) return activateTab(p, draftsHere[0]);
        if (g.mode === "room") return createRoom(c.name, g.bots, c.id);
        roster = g.bots.map(({ name, agent, model, color, memory, role }) => ({ name, agent, model, color, memory, role }));
        newConversation(g.mode, { teamId: c.id, teamName: c.name });
      }
    };
    if (c.agent) {
      const portrait = c.profile ? control(el("button", head), id, "settings") : el("div", head);
      portrait.className = "botAvatar";
      badge(portrait, { agent: c.agent, avatar: c.profile?.avatar, color: c.profile?.color ?? Object.keys(engines).indexOf(c.agent) }, !c.profile);
      if (c.profile) {
        portrait.title = c.name + " · Bot 设置";
        portrait.setAttribute("aria-label", portrait.title);
        portrait.onclick = () => editBot(c.profile);
        head.oncontextmenu = (e) => botContext(e, c.profile);
      }
    } else {
      const tile = el("div", head);
      tile.className = "groupTile";
      tile.setAttribute("aria-hidden", "true");
      tile.append(icon("users"));
    }
    // The identity is a label, not another action: history is always visible.
    // The avatar opens existing Bot settings; the separate plus creates a chat.
    const identity = el("div", head);
    identity.className = "card-identity";
    const name = el("div", identity);
    name.className = c.agent ? "botName" : "groupName";
    el("u", name, c.name);
    name.title = c.name;
    const meta = row(identity, "bot-card-meta");
    const description = c.agent
      ? [engines[c.agent] || c.agent, c.profile?.model].filter(Boolean).join(" · ")
      : (count ? `${count} 个会话` : "暂无会话");
    const caption = small(meta, description);
    caption.className = "bot-meta-label";
    caption.title = description;
    // Session-specific status belongs to the visible session, not the heading.
    if (backgroundCount) {
      const tag = small(meta, `后台 ${backgroundCount}`);
      tag.className = "card-state-background";
      tag.title = `${backgroundCount} 个实际运行的 Bot 收件箱后台任务`;
    }
    const plus = control(btn(head, "plus", "", start), id, "new");
    plus.className = "newThread";
    plus.hidden = !c.agent && !c.room && !c.chats.length;
    plus.title = c.name + (c.agent && c.profile ? " · 新建任务" : " · 新会话");
    plus.setAttribute("aria-label", plus.title);
    if (!count && !hasPrimary) continue;
    const threads = el("div", card);
    threads.className = "card-threads";
    function thread(title, selected, open, g, t, isPrimary = false) {
      const line = row(threads, "threadLine");
      if (isPrimary) line.classList.add("primary-thread");
      const current = selected && !active;
      line.classList.toggle("selected-thread", current);
      const threadId = isPrimary ? `primary:${id}` : g?.id || t?.id;
      const button = control(el("button", line), threadId, "open");
      button.className = "thread" + (current ? " active" : "");
      button.title = isPrimary && g?.title && g.title !== title ? title + " · " + g.title : title;
      button.setAttribute("aria-current", String(current));
      button.append(icon(isPrimary || !hasPrimary ? "message-circle" : "list-todo"));
      el("u", button, title);
      button.onclick = open;
      if (isPrimary) return { line, button };
      const remove = control(btn(line, "trash-2", "", () => eraseThread(p, title, g, t)), threadId, "remove");
      remove.className = "removeThread";
      remove.title = g?.bots.some(busy) ? "运行中，请先停止再删除" : hasPrimary ? "删除任务" : "删除会话";
      remove.setAttribute("aria-label", (hasPrimary ? "删除任务 " : "删除会话 ") + title.slice(0, 40));
      return { line, button };
    }
    function history(g, isPrimary = false) {
      const title = isPrimary ? "主会话" : g.title;
      const open = isPrimary ? () => openPrimary(p, c.profile) : () => openChat(p, g, g.bots[0]);
      const { line, button } = thread(title, g === selectedGroup, open, g, null, isPrimary);
      const states = [];
      const stateLabel = (text, type) => {
        const status = button.querySelector(".thread-statuses") || row(button, "thread-statuses");
        const tag = small(status, text);
        tag.className = "thread-state " + type;
        return tag;
      };
      const primaryExecution=g.primary&&primaryActiveTasks.find(t=>t.sessionId===g.id);
      if (c.agent && g.bots[0].agent !== c.agent) {
        states.push(engines[g.bots[0].agent]);
        stateLabel(engines[g.bots[0].agent], "thread-engine");
      }
      if (primaryExecution && !g.bots.some(busy)) {
        const label=primaryExecution.state==="unknown"?"状态未知":primaryExecution.state==="cancelling"?"取消中":
          primaryExecution.origin==="bot-inbox"?"收件箱处理中":"运行中";
        states.push(label);
        stateLabel(label,primaryExecution.state==="unknown"?"failed":"running");
        if(primaryExecution.state!=="unknown")line.classList.add("thread-running");
      } else if (g.bots.some(busy)) {
        const stopping = g.bots.filter(busy).every(b => runs.get(b.id)?.stopping);
        states.push(stopping ? "取消中" : "运行中");
        stateLabel(stopping ? "取消中" : "运行中", "running");
        line.classList.add("thread-running");
      } else if (g.approval) {
        states.push("待确认");
        stateLabel("待确认", "needs-confirmation");
      } else if (g.bots.some(b => ["失败", "已中断", "状态未知"].includes(b.state))) {
        states.push("需处理");
        stateLabel("待处理", "failed");
      }
      const queued = sidebarPendingCount(g);
      if (queued) {
        states.push(`${queued} 条待发送消息`);
        const tag = stateLabel(`${queued} 排队`, "thread-queue");
        tag.title = `${queued} 条待发送消息`;
      }
      button.setAttribute("aria-label", [title, ...states].join(" · "));
    }
    if (hasPrimary) {
      if (primary) history(primary, true);
      else thread("主会话", false, () => openPrimary(p, c.profile), null, null, true);
      if (primary && (primary.activities?.length || busy(primary.bots[0]))) {
        const items = primary.activities || [];
        const waiting = items.filter(a => a.state === "waiting").length;
        const remaining = items.filter(a => a.state !== "done").length;
        const list = control(btn(threads, "list-checks", "活动", () => showActivities(primary)), id, "activities");
        list.className = "bot-activities";
        el("b",list);
        small(list, busy(primary.bots[0]) ? "处理中" : waiting ? waiting + " 待你处理" : remaining ? remaining + " 未完成" : items.length + " 已完成");
        list.classList.toggle("waiting", !!waiting);
      }
    }
    for (const t of draftsHere) thread(draftTitle(t), t === chatTab, () => activateTab(p, t), null, t);
    for (const g of c.chats) if (g !== primary) history(g);
  }
  if (focusKey) [...box.querySelectorAll("[data-sidebar-key]")].find((button) => button.dataset.sidebarKey === focusKey)?.focus({ preventScroll: true });
  box.scrollTop = scrollTop;
}
function preferred(p) {
  const saved = localStorage["preferred:" + key(p)];
  return Object.hasOwn(engines, saved) ? saved : p.agents[0] || "codex";
}
function moveDraft(destination) {
  // Keep each recipient's draft in its own conversation slot. Selecting a
  // different recipient must not overwrite or move their existing draft.
  if(brief.dataset.context&&brief.dataset.context!==destination)
    drafts.set(brief.dataset.context,brief.value);
  return true;
}
function openChat(p, g, b) {
  chatTab = tabsFor(p).find((t) => t.group === g);
  selectedGroup = g;
  focusBot = b.id;
  if (g.mode === "solo" && !g.profile) localStorage["preferred:" + key(p)] = b.agent;
  show(p);
  if(g.primary)void refreshPrimary(g).catch(console.error);
  brief.focus();
}
function storeTeam() {
  localStorage["team:" + projectKey] = JSON.stringify(roster);
}
function emptyChat() {
  chatTab = null;
  selectedGroup = null;
  focusBot = null;
  lastTabs.delete(key(current));
  const next=liveTabOrder(current).filter(t=>!t.node).at(-1);
  if (next) return activateTab(current, next);
  show(current);
}
function teamView(p, capture = true) {
  if (capture) readingPositions.rememberBoard(board);
  hideSuggestions();
  if (projectKey !== key(p)) {
    restoreChatTabs(p);
    projectKey = key(p);
    chatTab = lastTabs.get(projectKey);

    const lastChat = localStorage["chat:" + projectKey];
    selectedGroup =
      projectGroups(p).find((g) => g.bots.some((b) => b.id === lastChat)) ||
      null;
    focusBot = selectedGroup ? lastChat : null;
    isolated = !!p.head;
    roster = JSON.parse(localStorage["team:" + projectKey] || "null") || [];
    mode.value = "solo";
    if (chatTab && tabsFor(p).includes(chatTab)) {
      selectedGroup = chatTab.group;
      focusBot = chatTab.focus;
      mode.value = chatTab.mode;
      roster = chatTab.roster;
      isolated = chatTab.isolated;
    }
  }
  const empty = !selectedGroup && !chatTab;
  $("#compose").hidden = empty;
  const modelBar = $("#modelBar");
  modelBar.replaceChildren();
  mode.after(scope);
  scope.removeAttribute("title");
  if (empty) {
    localStorage["chat:" + projectKey] = "";
    if (brief.dataset.context) drafts.set(brief.dataset.context, brief.value);
    brief.value = "";
    brief.dataset.context = "";
    renderQueue(null);
    board.replaceChildren();
    bindTimelines(null);
    scope.replaceChildren();
    $("#chatTools").replaceChildren();
    $("#title").textContent = "聊天";
    const area = el("div", board);
    area.className = "soloArea";
    area.append(sky);
    el(
      "h2",
      area,
      profiles().length || projectGroups(p).length
        ? "选择一个会话"
        : "创建你的第一个 Bot",
    );
    btn(area, "plus", "新建 Bot", () => $("#createBot").click());
    records(p);
    drawTabs(p);
    paint();
    return;
  }
  if (selectedGroup && !focusBot) focusBot = selectedGroup.bots[0].id;
  localStorage["chat:" + projectKey] =
    focusBot === "all" ? selectedGroup.bots[0].id : focusBot || "";
  rememberTab(p);
  const draftKey = selectedGroup
    ? selectedGroup.id + ":" + focusBot
    : chatTab.id;
  if (brief.dataset.context !== draftKey) {
    if (brief.dataset.context) drafts.set(brief.dataset.context, brief.value);
    brief.dataset.context = draftKey;
    brief.value = drafts.get(draftKey) || "";
  }
  board.replaceChildren();
  $("#chatTools").replaceChildren();
  scope.replaceChildren();
  records(p);
  mode.hidden = !!selectedGroup || mode.value === "solo";
  mode.options[0].hidden = true;
  $("#title").textContent =
    focusBot === "all"
      ? "全体成员"
      : selectedGroup?.bots.find((b) => b.id === focusBot)?.name ||
        (mode.value === "solo"
          ? chatTab.profile?.name || legacyNames[preferred(p)]
          : "新建 Bot 群");
  $("#dispatch").disabled = false;
  if (selectedGroup && archived(selectedGroup)) {
    $("#compose").hidden = true;
    const lane = el("div", board);
    lane.className = "lane focused";
    small(lane, "已归档 · 只读");
    const log = el("div", lane);
    log.id = "roomLog";
    log.className = "log";
    roomLog(selectedGroup);
    btn($("#chatTools"), "trash-2", "删除会话", () =>
      eraseThread(current, selectedGroup.title, selectedGroup),
    );
  } else if (selectedGroup) renderGroup(selectedGroup);
  else if (mode.value === "solo") renderSolo(p);
  else renderSetup(p);
  if (!$("#compose").hidden && (selectedGroup || mode.value === "solo")) {
    modelBar.append(scope);
    if (selectedGroup) conversationModel(selectedGroup);
  }
  showMentions();
  renderQueue(selectedGroup);
  updateDispatch(selectedGroup);
  paint();
  // The model bar and composer change the available height. Position logs
  // only after both are mounted, before the timeline reads their geometry.
  for (const log of board.querySelectorAll(".lane > .log")) {
    const conversation = selectedGroup ? ["group",selectedGroup.id] : ["draft",chatTab.id];
    readingPositions.restore(log,key(p),conversation,log.id);
  }
  bindTimelines(selectedGroup?.id);
}
function newConversation(next, extra = {}) {
  chatTab = { id: uid(), ...extra };
  tabsFor(current).push(chatTab);
  selectedGroup = null;
  focusBot = null;
  mode.value = next;
  show(current);
  brief.focus();
}
function createRoom(name, members, teamId = uid()) {
  const g = {
    id: uid(),
    teamId,
    teamName: name,
    p: { ...current },
    title: "新会话",
    mode: "room",
    time: now(),
    bots: members.map(
      ({ name, agent, color, avatar, memory, model, profileId, id, role }) => ({
        id: uid(),
        profileId: profileId || id,
        name,
        agent,
        color,
        avatar,
        memory,
        model: defaultModel(current, { id: profileId || id, model }),
        role: role || "参与群聊，按用户要求完成任务。",
        log: [],
      }),
    ),
  };
  groups.unshift(g);
  saveGroup(g);
  openChat(current, g, g.bots[0]);
}
$("#createGroup").onclick = async () => {
  const available = profiles();
  const selected = [];
  const names = new Set([
    ...savedRooms().map((r) => r.name),
    ...groups.map((g) => g.teamName),
  ]);
  let n = 1;
  while (names.has("工作群 " + n)) n++;
  modal(
    "新建 Bot 群",
    [["name", "群名称", "工作群 " + n]],
    async ({ name }) => {
      if (!name.trim() || names.has(name.trim()))
        throw Error("请填写未使用的群名称");
      if (!selected.length) throw Error("请选择至少一位 Bot");
      await ensureWorkspace();
      if (workflow.value === "room") {
        const room = { id: uid(), name: name.trim(), members: selected };
        addContact(localStorage, "rooms", room);
        return createRoom(room.name, selected, room.id);
      }
      if (selected.length > 6) throw Error("协作模式最多支持 6 个 Bot");
      roster = selected.map((b) => ({
        ...b,
        model: defaultModel(current, b),
        role: "根据任务说明独立完成工作。",
      }));
      newConversation(workflow.value, { teamId: uid(), teamName: name.trim() });
    },
  );
  const fields = $("#fields");
  small(fields, "群成员");
  if (!available.length) {
    const add = btn(fields, "plus", "先新建 Bot", () =>
      $("#createBot").click(),
    );
    add.type = "button";
    paint();
    return;
  }
  let workflow;
  const members = el("div", fields);
  members.className = "chosenBots";
  const select = el("select", fields);
  select.setAttribute("aria-label", "添加群成员");
  small(fields, "模式");
  workflow = choice(
    fields,
    [
      ["room", "普通群聊"],
      ["lead", "协调者分工"],
      ["parallel", "并行协作"],
      ["relay", "顺序接力"],
    ],
    "room",
    () => {},
  );
  workflow.setAttribute("aria-label", "群模式");
  function draw() {
    members.replaceChildren();
    select.replaceChildren(new Option("选择 Bot 加入群聊", ""));
    for (const b of available)
      if (!selected.includes(b)) select.add(new Option(b.name, b.id));
    select.disabled = select.options.length === 1;
    for (const b of selected) {
      const item = btn(members, "x", b.name, () => {
        selected.splice(selected.indexOf(b), 1);
        draw();
      });
      item.type = "button";
      badge(item, b);
      item.prepend(item.lastChild);
    }
    paint();
  }
  select.onchange = () => {
    const member = available.find((b) => b.id === select.value);
    if (member && !selected.includes(member)) selected.push(member);
    draw();
  };
  draw();
};
function roomMessages(g) {
  const seen = new Set();
  return g.bots
    .flatMap((b) => b.log.map((m) => ({ ...m, sender: b, source: m })))
    .sort((a, b) => a.time - b.time)
    .filter((m) => {
      if (m.kind !== "user" || !m.turn) return true;
      if (seen.has(m.turn)) return false;
      seen.add(m.turn);
      return true;
    });
}
function roomLog(g) {
  const log = $("#roomLog");
  if (!log) return;
  const reading = captureReading(log);
  log.replaceChildren();
  const messages = roomMessages(g);
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m.kind !== "user") {
      const author = row(log, "author");
      badge(author, m.sender);
      small(author, m.sender.name);
    }
    if (m.kind === "tool") {
      const items = [m.source];
      while (
        messages[i + 1]?.kind === "tool" &&
        messages[i + 1].sender === m.sender
      )
        items.push(messages[++i].source);
      activity(log, items);
      markReading(log.lastElementChild,localReadingId(items[0]));
      continue;
    }
    const block = el("div", log);
    block.className = "msg " + m.kind;
    markReading(block,m.kind==="user" && m.turn ? readingId("room-turn",m.turn,"user") : localReadingId(m.source));
    if (m.kind === "reply") {
      renderReply(block, m.body, !busy(m.sender));
      highlightMentions(block, g.bots);
    } else if (m.kind === "user") appendMentions(block, m.body, g.bots);
    else block.textContent = m.body;
  }
  for (const b of g.bots.filter(busy)) processingStatus(log,b.name+" 正在处理…");
  restoreReading(log,reading);
}
function renderRoom(g) {
  $("#title").textContent = g.teamName;
  const lane = el("div", board);
  lane.className = "lane focused";
  const members = row(lane, "roomMembers");
  for (const b of roomMembers(g)) {
    const item = el("button", members);
    badge(item, b);
    el("u", item, b.name);
    item.title = "@" + b.name;
    item.onclick = () => {
      brief.setRangeText(
        (brief.selectionStart ? " " : "") + "@" + b.name + " ",
        brief.selectionStart,
        brief.selectionEnd,
        "end",
      );
      brief.focus();
      brief.dispatchEvent(new Event("input"));
    };
  }
  const log = el("div", lane);
  log.className = "log";
  log.id = "roomLog";
  roomLog(g);
  brief.placeholder =
    "发消息给 " + roomMembers(g)[0].name + "，@ 其他成员或引用文件";
  $("#dispatch").lastChild.textContent = "发送";
}
async function sendRoom(g,text,raw) {
  const recipients=roomRecipients(roomMembers(g),text);
  if(recipients.some(b=>!current.agents.includes(b.agent)))
    return notice("所选成员的引擎未安装");
  if(recipients.length>1){
    const context=brief.dataset.context,project=current;
    if(!await confirmOwner("多个 Bot 将同时操作当前项目，确认发送？")||current!==project||selectedGroup!==g||brief.dataset.context!==context||brief.value!==raw)return;
  }
  if(!g.bots.some(b=>b.log.length)&&!queue(g,null).length)g.title=text;
  return enqueueMessages(g,recipients,text,raw);
}
function roomContext(g) {
  return roomMessages(g).filter(m=>["user","reply"].includes(m.kind)).slice(-12)
    .map(m=>(m.kind==="user"?"用户":m.sender.name)+"："+m.body).join("\n").slice(-12000);
}
function soloProfile() {
  const engine = $("#soloEngine").value;
  return {
    avatar: chatTab.profile?.avatar,
    name: chatTab.profile?.name || legacyNames[engine],
    agent: engine,
    model: $("#soloModel").value.trim(),
    color: chatTab.profile?.color ?? Object.keys(engines).indexOf(engine),
    harnessModels: chatTab.harnessModels,
    memory: chatTab.profile?.memory || "",
    role: chatTab.profile?.role || "根据用户要求完成当前项目的开发任务，说明改动和实际验证结果。",
  };
}

function mountModel(parent, p, engine, value, onChange) {
  return modelControl(parent, {
    project: p,
    engine,
    value,
    change: onChange,
    load: async (project) => api(project.root ? project : {root: await window.uwa.workspace()}, "opencodeModels"),
  });
}

function harnessPicker(parent, p, active, change) {
  const wrap = row(parent, "harness");
  wrap.append(icon("cpu"));
  createIcons({icons,root:wrap});
  const select = choice(wrap, Object.entries(engines), active, change);
  select.setAttribute("aria-label", "切换引擎（Harness）");
  for (const option of select.options) {
    if (!p.agents.includes(option.value)) {
      option.disabled = true;
      option.textContent += " · 未检测到";
    }
  }
  wrap.classList.toggle("missing", !p.agents.includes(active));
  select.title = "只切换当前会话的引擎，保留近期对话和 Bot 身份";
  return select;
}
function harnessLocked(g, bot) {
  return busy(bot) || bot.pendingRun || admissions.has(g.id) || workflows.has(g.id) ||
    queue(g, g.mode === "room" ? null : bot).length ||
    (g.primary && primaryActiveTasks.some(t => t.sessionId === g.id));
}
function switchHarness(g, bot, agent, model) {
  if (!live(g) || !groups.includes(g) || archived(g) || harnessLocked(g, bot))
    throw Error("请先结束当前运行并处理发送队列");
  if (!Object.hasOwn(engines, agent) || !current.agents.includes(agent))
    throw Error("当前工作区未检测到该引擎");
  const previous = bot.agent;
  if (agent !== previous) {
    (bot.harnessModels ||= {})[previous] = bot.model || "";
    bot.model = bot.harnessModels[agent] || "";
    bot.session = null;
    bot.agent = agent;
    if (bot.log.some(item => item.kind === "user" || item.kind === "reply") || primaryViews.get(g.id)?.turns?.length) {
      const last = bot.log.at(-1);
      const from = last?.kind === "handover" ? bot.log.pop().from : previous;
      if (from !== agent)
        bot.log.push({kind:"handover", from, time:now(), body:engines[from] + " → " + engines[agent]});
    }
  }
  if (model !== undefined) bot.model = model;
  refresh(g);
  brief.focus({preventScroll:true});
}
function conversationModel(g) {
  const members = g.mode === "room" ? roomMembers(g) : g.bots;
  const multiple = g.mode === "room" || focusBot === "all";
  const active = members.find(b => b.id === g.modelTarget) || members[0];
  if (!active) return;
  if (multiple && members.length > 1) {
    const target = choice(scope, members.map(b => [b.id, b.name]), active.id,
      id => {
        g.modelTarget = id;
        draw(members.find(b => b.id === id));
      });
    target.setAttribute("aria-label", "选择要调整引擎和模型的成员");
    target.title = "仅调整该成员的引擎和模型，不改变收件人";
  }
  const engine = el("div", scope);
  const slot = el("div", scope);
  function draw(bot) {
    engine.replaceChildren();
    const select = harnessPicker(engine, current, bot.agent, agent => {
      try { switchHarness(g, bot, agent); }
      catch (error) { select.value = bot.agent; notice(error); }
    });
    select.dataset.bot = bot.id;
    select.disabled = !!harnessLocked(g, bot);
    if (select.disabled) select.title = "运行或排队中，结束后可切换引擎";
    slot.replaceChildren();
    mountModel(slot, { ...g.p, ...bot.work }, bot.agent, bot.model, value => {
      bot.model = value;
      saveGroup(g);
    });
  }
  draw(multiple ? active : members.find(b => b.id === focusBot) || active);
}

function renderSolo(p) {
  const area = el("div", board);
  area.className = "soloArea";
  if (chatTab.profile) badge(area, chatTab.profile, true);
  el("h2", area, chatTab.profile ? "交给 " + chatTab.profile.name + " 的新任务" : "想做点什么？");
  if (p.repository && !p.head) {
    const firstCommit = btn(area, "git-branch", "准备首次提交", () => {
      document.body.classList.remove("rightOff");
      panel("git");
    });
    firstCommit.className = "first-commit";
    gitPlugin.control(firstCommit);
  }
  const engineKey = "preferred:" + projectKey;
  const activeEngine = chatTab.harness || chatTab.profile?.agent || preferred(p);
  const currentTab = chatTab;
  const engine = harnessPicker(scope, p, activeEngine, key => {
    if (currentTab !== chatTab || selectedGroup || !p.agents.includes(key)) return;
    (chatTab.harnessModels ||= {})[activeEngine] = chatTab.model || "";
    chatTab.harness = key;
    chatTab.model = chatTab.harnessModels[key];
    if (!chatTab.profile) localStorage[engineKey] = key;
    teamView(p);
    brief.focus({preventScroll:true});
  });
  engine.id = "soloEngine";
  const modelSlot = el("div", scope);
  const details = el("details", area);
  details.className = "agent-connection";
  el("summary", details, "引擎设置");
  const help = el("div", details);
  help.className = "hint";
  function draw() {
    const key = engine.value;
    const installed = p.agents.includes(key);
    const profile = currentTab.profile;
    const modelKey = "model:" + projectKey + key;
    const initial = profile
      ? (key === profile.agent ? defaultModel(p, profile) : "")
      : localStorage[modelKey] || "";
    modelSlot.replaceChildren();
    const control = mountModel(
      modelSlot,
      p,
      key,
      currentTab.model ?? initial,
      (value) => {
        if (!profile) localStorage[modelKey] = value;
        currentTab.model = value;
      },
    );
    control.id = "soloModel";
    currentTab.model = control.value;
    help.replaceChildren();
    details.open = !installed;
    if (installed) {
      btn(help, "log-in", "在终端登录或检查账号", () => launch(key));
    } else {
      const packages = {
        codex: "@openai/codex",
        claude: "@anthropic-ai/claude-code",
        gemini: "@google/gemini-cli",
        opencode: "opencode-ai",
      };
      help.append(
        "在" + (p.target ? "远程主机" : "本机") + "安装并登录 " + engines[key],
      );
      el("pre", help, "npm install -g " + packages[key]);
    }
    btn(help, "refresh-cw", "重新检测引擎", () => connect(p));
    $("#dispatch").disabled = !installed;
    paint();
  }
  draw();
  brief.placeholder =
    "给 " +
    (chatTab.profile?.name || legacyNames[activeEngine]) +
    " 发消息，@ 提及 Bot 或引用文件";
  $("#dispatch").lastChild.textContent = "发送";
}
let mentionSeq = 0;
function mentionCandidates() {
  if (selectedGroup?.mode === "room") return roomMembers(selectedGroup);
  if (current?.target || (selectedGroup?.mode || mode.value) !== "solo") return [];
  const owner = (selectedGroup || chatTab)?.profile;
  if (!owner) return [];
  return profiles().filter(p => !p.remote).sort((a,b) => Number(a.id === owner.id) - Number(b.id === owner.id));
}
function appendMentions(parent, text, bots) {
  let offset = 0;
  for (const {bot,start,end} of botMentions(bots, text)) {
    parent.append(text.slice(offset,start));
    const mark = el("mark",parent,"@" + bot.name);
    mark.className = "bot-mention";
    offset = end;
  }
  parent.append(text.slice(offset));
}
function highlightMentions(block, bots) {
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.data.includes("@") && !node.parentElement.closest("pre,code,a,button,mark,.katex")) nodes.push(node);
  }
  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    appendMentions(fragment,node.data,bots);
    node.replaceWith(fragment);
  }
}
const showMentions = installMentionEditor(brief,mentionCandidates,badge);
const suggestions = el("div", $("#compose"));
suggestions.id = "suggestions";
suggestions.hidden = true;
function hideSuggestions() {
  mentionSeq++;
  suggestions.hidden = true;
}
function selectSuggestion(index = 0) {
  const buttons = [...suggestions.children];
  if (!buttons.length) return;
  const selected = buttons[(index + buttons.length) % buttons.length];
  for (const button of buttons) button.classList.toggle("current", button === selected);
  selected.scrollIntoView({block:"nearest"});
}
const briefIME=imeGuard(brief);
// Chromium may commit its final composition input before compositionend.
// Refresh matches once the IME has released the text, without sending Enter.
brief.addEventListener("compositionend", () => {
  const seq = mentionSeq;
  queueMicrotask(() => {
    if (seq === mentionSeq && document.activeElement === brief) brief.oninput();
  });
});
brief.oninput = async (event) => {
  if(brief.dataset.context)drafts.set(brief.dataset.context,brief.value);
  updateDispatch(selectedGroup);
  hideSuggestions();
  if(briefIME.active||event?.isComposing)return;
  const end = brief.selectionStart;
  const before = brief.value.slice(0,end);
  if (!current || !before.includes("@")) return;
  const candidates = mentionCandidates();
  const prefix = mentionQuery(candidates,before);
  if (prefix === null) return;
  const seq = mentionSeq;
  const base = prefix.slice(0, prefix.lastIndexOf("/") + 1);
  if (base.startsWith("/") || base.includes("..") || base.includes("\\"))
    return;
  suggestions.replaceChildren();
  if (!base) {
    const matches = candidates.filter(b => b.name.toLowerCase().includes(prefix.toLowerCase()));
    // An exact name already rendered as a chip must win over a longer match.
    matches.sort((a,b) => Number(b.name === prefix) - Number(a.name === prefix));
    for (const member of matches) {
      const button = el("button", suggestions);
      badge(button, member);
      el("u", button, "@" + member.name);
      small(button,engines[member.agent]);
      button.onclick = () => {
        brief.setRangeText(member.name, end - prefix.length, end, "end");
        brief.dispatchEvent(new Event("input"));
        hideSuggestions();
        brief.focus();
      };
    }
    suggestions.hidden = !suggestions.children.length;
    selectSuggestion();
  }
  let list;
  try {
    list = await api(current, "list", { path: base });
  } catch {
    return;
  }
  if (seq !== mentionSeq) return;
  const q = prefix.slice(base.length).toLowerCase();
  for (const [file, isDir] of list
    .filter(([n]) => n.toLowerCase().includes(q))
    .slice(0, 10)) {
    btn(suggestions, isDir ? "folder" : "file", base + file, () => {
      // A Chinese filename may start with a Bot's complete name, e.g. 小舟文档.md.
      const path = base + file + (isDir ? "/" : " ");
      const qualify = !base && botMentions(candidates,"@" + path).length > 0;
      const text = (qualify ? "./" : "") + path;
      brief.setRangeText(text, end - prefix.length, end, "end");
      hideSuggestions();
      if(brief.dataset.context)drafts.set(brief.dataset.context,brief.value);
      updateDispatch(selectedGroup);
      brief.focus();
      if (isDir) brief.oninput();
    });
  }
  suggestions.hidden = !suggestions.children.length;
  if (!suggestions.querySelector(".current")) selectSuggestion();
  paint();
};
document.addEventListener("pointerdown", (e) => {
  if (!suggestions.contains(e.target) && !brief.contains(e.target)) hideSuggestions();
});

function renderSetup(p) {
  const intro = el("div", board);
  intro.className = "intro";
  badge(intro, { color: 0 });
  const desc = el("div", intro);
  el("h2", desc, "组建你的 Bot 团队");
  const info = el(
    "div",
    desc,
    p.agents.length
      ? "已检测到 " +
          p.agents.map((a) => engines[a]).join(" · ") +
          "  /  " +
          (p.target || "本地")
      : "没有检测到 AI CLI，请先在项目所在机器安装并登录。",
  );
  info.className = "hint";
  const groupName = el("input", board);
  groupName.placeholder = "群名称（可选）";
  groupName.value = chatTab.teamName || "";
  groupName.oninput = () => {
    chatTab.teamName = groupName.value.trim();
    records(p);
    drawTabs(p);
    paint();
  };
  const actions = row(board, "caption");
  el("u", actions, "团队成员 · " + roster.length);
  el("b", actions);
  btn(actions, "refresh-cw", "检测引擎", () => connect(p));
  btn(actions, "plus", "添加 Bot", () => {
    if (roster.length >= 6) return notice("每组最多 6 个 Bot");
    roster.push({
      name: "Bot " + (roster.length + 1),
      role: "根据任务说明独立完成工作。",
      agent: p.agents[0] || "codex",
      model: "",
      memory: "",
      color: teamPortraits.findIndex(
        (_, i) => !roster.some((b) => b.color === i),
      ),
    });
    storeTeam();
    teamView(p);
  });
  const savedBots = profiles();
  if (savedBots.length) {
    choice(
      actions,
      [["", "加入已有 Bot"], ...savedBots.map((b) => [b.id, b.name])],
      "",
      (id) => {
        const profile = savedBots.find((b) => b.id === id);
        if (!profile) return;
        if (roster.length >= 6) return notice("每组最多 6 个 Bot");
        if (roster.some((b) => b.name === profile.name))
          return notice("这位 Bot 已加入");
        roster.push({
          name: profile.name,
          agent: profile.agent,
          color: profile.color,
          memory: profile.memory,
          model: defaultModel(p, profile),
          role: "根据任务说明独立完成工作。",
        });
        storeTeam();
        teamView(p);
      },
    );
  }
  if (!roster.length) {
    el("div", board, "按任务添加需要的成员，或使用模板后再调整。").className =
      "hint";
    btn(actions, "layout-template", "使用三人模板", () => {
      roster = [
        ["协调者", "拆解任务并汇总结果"],
        ["开发", "实现指定改动"],
        ["测试", "设计测试并记录验证结果"],
      ].map(([name, role], color) => ({
        name,
        role,
        color,
        agent: p.agents[0] || "codex",
        model: "",
        memory: "",
      }));
      storeTeam();
      teamView(p);
    });
    $("#dispatch").disabled = true;
  }
  const deck = el("div", board);
  deck.className = "deck";
  roster.forEach((b, i) => {
    const card = el("div", deck);
    card.className = "role";
    const h = row(card);
    badge(h, b);
    el("u", h, b.name);
    el("b", h);
    btn(h, "settings-2", "", () =>
      modal(
        "Bot 身份与记忆",
        [
          ["name", "显示名称", b.name],
          ["memory", "每次任务附带的项目记忆（可选）", b.memory || ""],
        ],
        (data) => {
          Object.assign(b, data);
          storeTeam();
          teamView(p);
        },
      ),
    ).title = "编辑身份和记忆";
    if (roster.length > 1)
      btn(h, "x", "", () => {
        roster.splice(i, 1);
        storeTeam();
        teamView(p);
      }).title = "移出团队";
    const engine = row(card);
    const drawModel = () => {
      modelSlot.replaceChildren();
      mountModel(modelSlot, p, b.agent, b.model, (value) => {
        b.model = value;
        storeTeam();
      });
    };
    choice(
      engine,
      Object.entries(engines).map(([key, label]) => [
        key,
        label + (p.agents.includes(key) ? "" : " · 未安装"),
      ]),
      b.agent,
      (value) => {
        b.agent = value;
        b.model = "";
        storeTeam();
        drawModel();
      },
    );
    const modelSlot = el("div", engine);
    drawModel();
    const role = el("textarea", card);
    role.rows = 3;
    role.value = b.role;
    role.placeholder = "角色职责与本次分工";
    role.oninput = () => {
      b.role = role.value;
      storeTeam();
    };
    const foot = row(card);
    small(foot, "0" + (i + 1));
    el("b", foot);
    small(
      foot,
      mode.value === "lead"
        ? i
          ? "执行成员"
          : "协调者"
        : mode.value === "relay"
          ? "第 " + (i + 1) + " 步"
          : "独立执行",
    );
    if (i)
      btn(foot, "arrow-left", "", () => {
        [roster[i - 1], roster[i]] = [b, roster[i - 1]];
        storeTeam();
        teamView(p);
      }).title = "调整顺序";
  });
  const hint = el(
    "div",
    board,
    {
      lead: "首位 Bot 先拟定分工，你确认后并行执行，最后由它汇总结果。",
      relay: "按卡片顺序执行，共用当前目录。每一步都能读取上一步的结果。",
      parallel: "所有 Bot 同时收到目标，按各自职责执行。",
    }[mode.value],
  );
  hint.className = "hint";
  if (mode.value !== "relay" && !p.head) {
    el(
      "div",
      board,
      p.repository
        ? "当前仓库未有首次提交。请先提交，或确认后共用当前目录。"
        : "此目录没有 Git 基线。多成员将共用当前目录。",
    ).className = "hint";
  }
  if (mode.value !== "relay" && p.head) {
    const check = el("input", scope);
    check.type = "checkbox";
    check.checked = isolated;
    check.onchange = () => (isolated = check.checked);
    scope.append("独立工作树");
    scope.title = "从 HEAD 创建独立分支，不含未提交文件";
  }
  brief.placeholder = "描述团队目标，使用 @ 引用文件…";
  $("#dispatch").lastChild.textContent =
    mode.value === "lead" ? "生成分工" : "派发任务";
}
mode.onchange = () => teamView(current);
$("#ref").onclick = () => {
  const candidates = mentionCandidates();
  if (candidates.length) {
    brief.focus();
    brief.setRangeText(
      canMentionAfter(candidates, brief.value.slice(0,brief.selectionStart)) ? "@" : " @",
      brief.selectionStart,
      brief.selectionEnd,
      "end",
    );
    brief.oninput();
    return;
  }
  mention = "team";
  document.body.classList.remove("rightOff");
  panel("files");
};
function live(g) {
  return (
    current &&
    key(current) === key(g.p) &&
    selectedGroup === g &&
    !$("#team").hidden
  );
}
function refresh(g) {
  saveGroup(g);
  if (live(g)) {
    teamView(current);
  } else if (current) {
    records(current);
    paint();
  }
}
function last(b) {
  return b.log.filter((x) => x.kind === "reply").at(-1)?.body || "";
}
function remember(g, b, kind, body, metadata = {}) {
  b.log.push({ kind, body, time: now(), ...metadata });
  saveGroup(g);
}
function history(b) {
  return b.log
    .filter((x) => ["reply", "user"].includes(x.kind))
    .slice(-10)
    .map((x) => x.kind + ": " + x.body)
    .join("\n")
    .slice(-14000);
}
function run(g, b, message, taskType = "chat", room, resume = false) {
  if (busy(b)) return Promise.resolve(false);
  if (!resume && b.pendingRun && !draining.has(queueKey(g,b.pendingRun.room?null:b)))
    return Promise.resolve(false);
  if (!resume) {
    g.closed = false;
    g.time = now();
    groups.sort((a, b) => b.time - a.time);
    b.started = now();
    b.retry = { message, taskType };
    delete b.taskId;
    b.eventCursor = 0;
  }
  b.state = "运行中";
  const casual = room || g.mode === "solo";
  const delegateProfile = profiles().find((p) => p.id === g.profile?.id);
  const allowDelegation =
    !g.p.target &&
    g.mode === "solo" &&
    delegateProfile?.delegateEnabled === true;
  const prompt = [
    allowDelegation
      ? "用户允许本地自主委派。使用 uwa bot discover 查找成员，uwa delegate create BOT_ID --body TASK --key UNIQUE --check-json 使用用户已授权的固定参数 " +
        JSON.stringify(delegateProfile.delegateCheck) +
        " 委派，并用 uwa delegate wait ID 等待真实结果，汇报 diff、SHA、验证命令和退出码。子任务仅操作独立 Git 快照，不自动合并或推送。"
      : null,
    casual ? richGuide : null,
    g.primary ? activityGuide(g.activities, message) : null,
    g.mode === "solo" && !g.p.target ? proposalGuide : null,
    g.mode === "solo" && message.includes("@") ? "这是你和用户的私聊。@ 仅用于引用其他 Bot，除非用户明确要求转交或联系，否则不要转发消息或委派任务。" : null,
    "你的名字是" + b.name + "。",
    casual
      ? "自然回应当前消息。问候和闲聊直接回答，不要调用工具或检查项目。只有用户的请求需要时才操作工作区。"
      : "职责：" + b.role,
    casual && b.role ? "职责：" + b.role : null,
    b.memory ? "工作偏好：" + b.memory : null,
    room?.context ? "近期群聊记录（供参考）：\n" + room.context : null,
    !casual && message !== g.title ? "协作目标：" + g.title : null,
    g.isolate ? "当前工作树只包含基线版本。请勿切换分支、合并或推送。" : null,
    !g.primary && !room && !b.session && b.log.length
      ? "之前的对话（供参考）：\n" + history(b)
      : null,
    "当前用户消息：\n" + message,
  ]
    .filter(Boolean)
    .join("\n\n");
  const userLogIndex=b.log.length;
  if (!resume && room)
    b.log.push({ kind: "user", time: now(), body: message, turn: room.turn });
  else if (!resume)
    remember(
      g,
      b,
      "user",
      taskType === "plan"
        ? "根据目标拟定成员分工"
        : taskType === "summary"
          ? "汇总各成员的执行报告"
          : message,
      b.pendingRun ? {queueId:b.pendingRun.id} : {},
    );
  return new Promise((resolve) => {
    const calls = new Map();
    if (resume)
      for (const entry of b.log.slice(
        b.log.findLastIndex((x) => x.kind === "user") + 1,
      )) {
        if (entry.tool?.id) calls.set(entry.tool.id, entry);
      }
    const token = { remote: !!g.p.target };
    runs.set(b.id, token);
    let reply =
        resume && b.log.at(-1)?.kind === "reply" ? b.log.at(-1) : undefined,
      update;
    const finish = (error, stop = false, unknown = false, denial) => {
      if (runs.get(b.id) !== token) return;
      for (const m of calls.values())
        if (m.tool.status === "running")
          m.tool.status = stop ? "stopped" : undefined;
      runs.delete(b.id);
      clearTimeout(update);
      b.state = unknown
        ? "状态未知"
        : stop
          ? "已停止"
          : error
            ? "失败"
            : "已完成";
      b.duration = now() - b.started;
      // Only an exact authenticated local daemon pre-admission denial may
      // return a claimed intent to pending. An accepted or unknown task,
      // generic error text, room turn or remote route can never do this.
      const claimed=b.pendingRun && !b.pendingRun.room && queue(g,b).find(item=>item.id===b.pendingRun.id);
      if(!resume&&!stop&&!unknown&&!g.p.target&&!b.taskId&&claimed?.state==="sending"&&
         denial?.requestKey===queueRequestKey(g,b,claimed.id)&&denial.botId===(b.profileId||g.profile?.id)&&
         denial.sessionId===(g.primary?g.id:g.id+":"+b.id)&&["running","cancelling","unknown"].includes(denial.state)){
        const logged=b.log[userLogIndex];
        const exactLog=logged?.kind==="user"&&logged.queueId===claimed.id&&logged.body===claimed.text&&!logged.taskId;
        if(exactLog)b.log.splice(userLogIndex,1);
        claimed.state="pending";
        delete b.pendingRun;
        b.state="等待其他任务";
        b.queuePaused=denial.state==="unknown"?"Bot 运行状态未知，请先核对":token.stopping?"已停止当前回复":!exactLog?"消息记录待核对，请先确认":"Bot 正在执行其他任务，完成后自动发送";
        // Preserve the same original queue ID before a watcher can resume.
        // A failed cache write can never enable an automatic new admission.
        void persistGroup(g).then(()=>{
          refresh(g);resolve(false);
          if(waitingForBot(b.queuePaused))watchInbox(g,b);
        },()=>{b.queuePaused="保存失败，请重新确认";refresh(g);resolve(false);});
        return;
      }
      if (error && !stop) remember(g, b, "error", String(error));
      const result=unknown?"unknown":stop?"cancelled":error?"failed":"success";
      if (g.mode === "solo" && !g.p.target && !unknown) {
        const start = resume ? b.log.findLastIndex(x => x.kind === "user") : userLogIndex;
        const user = b.log[start];
        if (user?.kind === "user") {
          const answer = b.log.slice(start + 1).findLast(x => x.kind === "reply");
          if (g.primary) finishActivities(g, user, answer, result === "success", uid, now());
          if (answer && result === "success") {
            const parsed = readProposal(answer.body, profiles());
            if (parsed) Object.assign(answer, parsed);
          }
        }
      }
      finishQueuedRun(g,b,result);
      if(result!=="success" && queue(g,g.mode==="room"?null:b).some(item=>item.state==="pending"))
        (g.mode==="room"?g:b).queuePaused ||= unknown?"发送状态未知，先核对运行结果":stop?"已停止当前回复":"上一条消息失败";
      refresh(g);
      resolve(result==="success");
      scheduleQueues(g);
      if (activityPanel?.group === g) activityPanel.draw();
    };
    token.stop = () => {
      if (token.stopping) return;
      token.stopping = true;
      b.state = "取消中";
      if (token.channel) {
        window.uwa.cancel(token.channel);
        refresh(g);
      } else finish("", true);
    };
    refresh(g);
    const onEvent = (e) => {
      if (runs.get(b.id) !== token) return;
      if (e?.taskId && b.taskId !== e.taskId) {
        if((g.primary||b.pendingRun)&&!resume&&b.log[userLogIndex]?.kind==="user")b.log[userLogIndex].taskId=e.taskId;
        b.taskId = e.taskId;
        b.eventCursor = 0;
        if(live(g)){renderQueue(g);paint();}
      }
      if (e?.seq && e.seq <= b.eventCursor) return;
      if (e?.seq) b.eventCursor = e.seq;

      if (!e || e.done)
        return finish(
          e?.error || (!e ? "连接已断开" : ""),
          e?.state === "cancelled",
          !e || e?.state === "unknown",
          e?.localQueueAdmissionDenied,
        );
      if (e.session) b.session = e.session;
      if (e.tokens) b.tokens = (b.tokens || 0) + e.tokens;
      if (e.tool) recordTool(b.log, calls, e.tool);
      if (e.text) {
        if (!reply || b.log.at(-1) !== reply) {
          reply = { kind: "reply", body: "", time: now(),...(g.primary&&b.taskId?{taskId:b.taskId}:{}) };
          b.log.push(reply);
        }
        reply.body += e.text;
      }
      if (e?.taskId) saveGroup(g);
      if (!update)
        update = setTimeout(() => {
          update = null;
          saveGroup(g);
          if (live(g)) g.mode === "room" ? roomLog(g) : renderLog(b);
        }, 130);
    };
    async function start() {
      if (resume) {
        token.channel = window.uwa.resume(
          b.taskId,
          b.eventCursor || 0,
          onEvent,
        );
        return;
      }
      if (g.isolate && !b.work) {
        b.work = await api(g.p, "worktree", { id: b.id });
        saveGroup(g);
        if (!busy(b) || runs.get(b.id) !== token) return;
      }
      const workspace = { ...g.p, ...b.work };
      token.channel = window.uwa.open(
        {
          ...workspace,
          bot: true,
          botId: b.profileId || g.profile?.id,
          sessionId: g.primary ? g.id : g.id + ":" + b.id,
          ...(g.primary?{primary:true,primaryInput:message}:{}),
          ...(b.pendingRun?{requestKey:queueRequestKey(g,b,b.pendingRun.id)}:{}),
          allowDelegation,
          delegationCheck: allowDelegation
            ? delegateProfile.delegateCheck
            : undefined,
          agent: b.agent,
          model: b.model,
          session: g.primary ? undefined : b.session,
          prompt,
        },
        onEvent,
      );
    }
    start().catch((e) => finish(e.message));
  });
}
function localUnknownQueue(g,b,entry) {
  return !!(g.mode==="solo"&&!g.p.target&&b&&entry?.state==="unknown"&&b.pendingRun?.id===entry.id&&
    !b.pendingRun.room&&b.state==="状态未知");
}
async function reconcileQueueRequest(g,b,entry,interactive=false) {
  if(!window.uwa.resume||!localUnknownQueue(g,b,entry)||busy(b)||admissions.has(g.id))return;
  const original=b.pendingRun;
  const scope={requestKey:queueRequestKey(g,b,entry.id),botId:b.profileId||g.profile?.id,
    sessionId:g.primary?g.id:g.id+":"+b.id,root:b.work?.root||g.p.root};
  // Never call open/start. Only explicit confirmation can retire a missing
  // receipt, and only after excluding delayed admission in the same transaction.
  admissions.add(g.id);
  let redraw = interactive;
  if(interactive)refresh(g);
  try {
    const result=await serviceRequest("task.request",scope);
    if(!groups.includes(g)||!localUnknownQueue(g,b,entry)||b.pendingRun!==original||busy(b))return;
    if(result?.requestKey!==scope.requestKey)throw Error("原请求回执不匹配");
    const task=result.task;
    if(!task){
      if (!interactive) return;
      notice("尚无原请求的接收回执，未重发。");
      if (!g.primary || b.taskId || !await confirmOwner("关闭这条未接收的请求？\n保留聊天记录，阻止延迟送达。原消息和后续队列不会自动发送。") ||
          !live(g) || !localUnknownQueue(g,b,entry)) return;
      const result = await serviceRequest("task.retireMissing",scope);
      if (result?.retired !== scope.requestKey) throw Error("关闭请求未确认，请重新核对");
      if (!b.log.some(m=>m.queueId===entry.id))
        b.log.push({kind:"user",body:entry.text,time:entry.created,queueId:entry.id});
      b.state = "已中断";
      finishQueuedRun(g,b,"failed");
      remember(g,b,"error","此条消息未送达，已关闭请求。");
      return;
    }
    if(typeof task.id!=="string"||!task.id||task.botId!==scope.botId||task.sessionId!==scope.sessionId||task.target||task.origin!=="desktop"||
       (b.taskId&&b.taskId!==task.id))throw Error("原请求任务身份不匹配，保持暂停");
    if(task.state==="unknown"){
      if (g.primary && interactive) {
        primaryActiveTasks = [...primaryActiveTasks.filter(t=>t.id !== task.id),task];
        showInterrupted(g);
        interrupted.querySelector("button")?.click();
      } else if (interactive) notice("执行结果仍未知，原消息不会重发。");
      return;
    }
    if(!["running","cancelling","completed","failed","cancelled"].includes(task.state))throw Error("原任务状态未确认");
    redraw = true;
    const before={taskId:b.taskId,eventCursor:b.eventCursor,started:b.started,retry:b.retry,state:entry.state,
      paused:b.queuePaused,logLength:b.log.length};
    const logged=b.log.find(item=>item.kind==="user"&&item.queueId===entry.id);
    if(logged?.taskId&&logged.taskId!==task.id)throw Error("原请求聊天记录身份不匹配，保持暂停");
    const previousLogTaskId=logged?.taskId;
    if(logged)logged.taskId=task.id;
    // New runs record queueId before their durable admission. If the log write
    // itself was lost, recover that exact input; legacy entries with an existing
    // task ID keep their existing transcript unchanged.
    if(!logged&&!b.taskId)b.log.push({kind:"user",body:entry.text,time:task.started,queueId:entry.id,taskId:task.id,recovered:true});
    b.eventCursor=b.taskId===task.id?b.eventCursor||0:0;
    b.taskId=task.id;b.started=task.started;b.retry={message:entry.text,taskType:"chat"};entry.state="sending";
    if(queue(g,b).some(item=>item!==entry&&item.state==="pending"))b.queuePaused||="原请求已找到，后续消息需确认后继续";
    try{await persistGroup(g);}catch(error){
      b.taskId=before.taskId;b.eventCursor=before.eventCursor;b.started=before.started;b.retry=before.retry;
      entry.state=before.state;b.queuePaused=before.paused;b.log.splice(before.logLength);
      if(logged){if(previousLogTaskId===undefined)delete logged.taskId;else logged.taskId=previousLogTaskId;}throw error;
    }
    // Reattach only to the exact existing task/event cursor. A terminal task
    // replays recorded events; a live task waits for its original outcome.
    void run(g,b,entry.text,"chat",null,true);
  }catch(error){if(interactive)notice(error.message||error);else console.error("Reconcile original queue admission",error.message);}
  finally{admissions.delete(g.id);if(redraw)refresh(g);}
}
function restoreRuns() {
  if (!window.uwa.resume) return;
  for (const g of groups)
    for (const b of g.bots) {
      if (b.state !== "状态未知" || busy(b)) continue;
      const entry=g.mode==="solo"?queue(g,b).find(item=>localUnknownQueue(g,b,item)):null;
      if(entry){void reconcileQueueRequest(g,b,entry);continue;}
      if(!b.taskId)continue;
      serviceRequest("task.get", { id: b.taskId })
        .then((task) => {
          if (task.state === "unknown") return;
          run(
            g,
            b,
            b.retry?.message || "",
            b.retry?.taskType || "chat",
            null,
            true,
          );
        })
        .catch((error) => console.error("Restore run", error.message));
    }
}
function handoff(b) {
  return (
    b.name +
    " [" +
    (b.work?.branch || "共享目录") +
    "]\n" +
    last(b).slice(-10000)
  );
}
async function plan(g) {
  workflows.add(g.id);
  try { return await planTeam(g); }
  finally { workflows.delete(g.id); refresh(g); scheduleQueues(g); }
}
async function planTeam(g) {
  const lead = g.bots[0];
  const workers = g.bots.slice(1);
  const ok = await run(
    g,
    lead,
    "仅做规划，不修改文件。为以下每位成员各分配一个不重叠的任务，包含验收标准。只返回 JSON 字符串数组，按成员顺序，每人一个字符串。\n" +
      workers.map((x) => x.name + "：" + x.role).join("\n"),
    "plan",
  );
  if (!ok) return;
  try {
    const text = last(lead),
      items = JSON.parse(
        text.slice(text.indexOf("["), text.lastIndexOf("]") + 1),
      );
    if (
      items.length !== workers.length ||
      items.some((x) => typeof x !== "string" || !x.trim())
    )
      throw Error();
    workers.forEach((x, i) => (x.assignment = items[i]));
  } catch {
    remember(g, lead, "tool", "未能解析分工，请参照回复手动调整。");
    workers.forEach((x) => (x.assignment = x.role));
  }
  g.approval = true;
  refresh(g);
}
async function execute(g,start=0) {
  const structured=["lead","relay"].includes(g.mode);
  if(structured)workflows.add(g.id);
  try { return await executeTeam(g,start); }
  finally { if(structured)workflows.delete(g.id); refresh(g); scheduleQueues(g); }
}
async function executeTeam(g, start = 0) {
  g.approval = false;
  if (g.mode === "relay") {
    for (const b of g.bots.slice(start)) b.state = "排队中";
    for (let i = start; i < g.bots.length; i++) {
      const b = g.bots[i];
      if (
        !(await run(
          g,
          b,
          i
            ? "接续上一位成员的工作，完成自己的职责。\n" +
                handoff(g.bots[i - 1])
            : g.title,
          "relay",
        ))
      ) {
        for (const next of g.bots.slice(i + 1)) next.state = "等待接力";
        refresh(g);
        return;
      }
    }
  } else {
    const members = g.mode === "lead" ? g.bots.slice(1) : g.bots;
    const ok = await Promise.all(
      members.map((b) => run(g, b, b.assignment || g.title, "worker")),
    );
    if (g.mode === "lead" && ok.every(Boolean)) await summarize(g);
  }
}
function summarize(g) {
  return run(
    g,
    g.bots[0],
    "仅根据以下成员报告汇总交付物、冲突风险、验证情况及未完成事项，不修改代码。\n" +
      g.bots.slice(1).map(handoff).join("\n\n"),
    "summary",
  );
}
let activityPanel;
function showActivities(g) {
  if (!groups.includes(g) || archived(g) || !current || key(current) !== key(g.p)) return;
  const b = g.bots[0];
  const dialog = el("dialog", document.body);
  dialog.className = "activity-panel";
  dialog.setAttribute("aria-label", b.name + " 的活动");
  const header = row(dialog);
  badge(header,b,true);
  el("h2",header,b.name + " 的活动");
  el("b",header);
  btn(header,"x","",() => dialog.close()).setAttribute("aria-label","关闭");
  const list = el("div",dialog);
  list.className = "activity-list";
  function draw() {
    list.replaceChildren();
    const items = [...(g.activities || [])].sort((a,b) => b.updated-a.updated);
    const pending = busy(b) ? beginActivities(b.retry?.message || "") : [];
    if (busy(b)) {
      const running = el("div",list);
      processingStatus(running,"正在处理本轮请求");
      for (const title of pending.length ? pending : [b.retry?.message?.slice(0,100)])
        el("div",running,title).className = "activity-item";
    } else if (!items.length) small(list,"在主会话中交代几件事，Bot 会在这里整理进度和结果。");
    for (const [state,label] of Object.entries(activityStates)) {
      const rows = items.filter(a => a.state === state);
      if (!rows.length) continue;
      const section = el("div",list);
      section.dataset.state = state;
      const title = row(section,"activity-heading");
      title.append(icon({waiting:"circle-help",open:"circle-dashed",review:"circle-alert",done:"circle-check"}[state]));
      el("strong",title,label);
      small(title,String(rows.length));
      for (const item of rows) {
        const line = row(section,"activity-item");
        const info = el("div",line);
        const source = b.log.findLast(m => m.activityIds?.includes(item.id));
        const jump = btn(info,"messages-square",item.title,async () => {
          if (!groups.includes(g) || archived(g) || !current || key(current)!==key(g.p)) return;
          dialog.close();
          if (!live(g)) {
            await refreshPrimary(g).catch(console.error);
            if (!groups.includes(g) || archived(g) || !current || key(current)!==key(g.p)) return;
            openChat(current,g,b);
          }
          const log = document.getElementById("log-"+b.id);
          const message = [...log.children].find(x => x.dataset.readingAnchor === localReadingId(source));
          message?.scrollIntoView({block:"center"});
          message?.setAttribute("tabindex","-1");
          message?.focus({preventScroll:true});
        });
        jump.className = "activity-source";
        jump.title = "查看相关对话";
        jump.disabled = !source;
        if (item.note) small(info,item.note);
        const follow = btn(line,"corner-down-left","跟进",() => {
          if (!groups.includes(g) || archived(g) || !current || key(current)!==key(g.p)) return;
          dialog.close();
          if (!live(g)) openChat(current,g,b);
          brief.value += (brief.value.trim() ? "\n" : "") + "关于「" + item.title + "」，";
          brief.dispatchEvent(new Event("input"));
          brief.focus();
          brief.setSelectionRange(brief.value.length,brief.value.length);
        });
        follow.setAttribute("aria-label","跟进 " + item.title);
        const dismiss = btn(line,"minus","",null);
        dismiss.title = "从活动列表移除，保留聊天记录";
        dismiss.setAttribute("aria-label","移除 " + item.title);
        dismiss.onclick = () => {
          g.activities = g.activities.filter(a => a !== item);
          refresh(g);
          draw();
        };
      }
    }
    paint();
  }
  activityPanel = {group:g,draw};
  dialog.onclose = () => { activityPanel = null; dialog.remove(); };
  draw();
  dialog.showModal();
}

function activityBar(g) {
  const b = g.bots[0], items = g.activities || [];
  const pending = busy(b) ? beginActivities(b.retry?.message || "") : [];
  if (!items.length && !pending.length) return;
  const bar = btn(board, "list-checks", "活动", () => showActivities(g));
  bar.className = "activity-bar";
  const waiting = items.filter(a => a.state === "waiting").length;
  const done = items.filter(a => a.state === "done").length;
  if (pending.length) {
    small(bar, "正在处理 " + pending.length + " 项请求");
    bar.title = pending.join("\n");
  } else {
    const ring = el("div",bar);
    ring.className = "activity-ring";
    ring.style.setProperty("--progress", (100 * done / items.length) + "%");
    bar.firstElementChild.replaceWith(ring);
    small(bar, done + "/" + items.length + " 已完成");
    const next = items.find(a => a.state === "waiting") || items.find(a => a.state !== "done");
    if (next) el("span",bar,next.title);
  }
  el("b",bar);
  if (waiting) small(bar, waiting + " 待你处理").className = "needs-input";
  bar.append(icon("chevron-right"));
}

const applyingProposals = new WeakSet();
function renderProposal(block, message, bot) {
  const proposal = message.proposal;
  const group = groups.find(g => g.bots.includes(bot));
  if (!group || group.p.target || group.mode !== "solo") return;
  const card = el("div", block);
  const actions = block.querySelector(":scope > .replyActions");
  if (actions) actions.before(card);
  card.className = "bot-proposal";
  const creating = !proposal.id;
  const head = row(card, "proposal-heading");
  const contact = profiles().find(b => b.id === proposal.id || (creating && b.id === proposal.applied));
  badge(head, contact || {avatar: profiles().length % 9, color: 0});
  const identity = el("div", head);
  el("h3",identity,proposal.name);
  small(identity, creating ? "新 Bot" : "更新默认配置");
  if (proposal.role) el("div",card,proposal.role);
  const describe = p => engines[p.agent] + " · " + (p.model || "默认模型");
  el("div",card,(creating ? "" : describe(proposal.before) + " → ") + describe(proposal)).className = "proposal-model";
  if (!creating) small(card,"已有对话保留各自的选择");
  if (!current.agents.includes(proposal.agent)) small(card,"当前工作区未检测到该引擎");
  const action = el("button",card,proposal.applied ? (creating ? "已创建" : "已应用") : creating ? "创建 Bot" : "应用设置");
  action.className = "primary";
  action.disabled = !!proposal.applied || applyingProposals.has(proposal) || archived(group);
  action.onclick = async () => {
    if (!live(group) || proposal.applied || applyingProposals.has(proposal)) return;
    applyingProposals.add(proposal);
    action.disabled = true;
    try {
      if (!creating) {
        const target = await serviceRequest("bot.get",{id:proposal.id});
        if (!live(group)) return;
        if (target?.name !== proposal.name || target.agent !== proposal.before.agent ||
            (target.model || "") !== proposal.before.model)
          throw Error("Bot 设置已变化，请重新生成配置卡片");
      }
      const saved = await applyBotProposal(proposal);
      proposal.applied = saved.id;
      saveGroup(group);
    } catch (error) { notice(error); }
    finally {
      applyingProposals.delete(proposal);
      if (live(group)) renderLog(bot);
    }
  };
}
function renderLog(b) {
  const log = document.getElementById("log-" + b.id);
  if (!log) return;
  const reading = captureReading(log);
  log.replaceChildren();
  const g=groups.find(x=>x.primary&&x.bots[0]===b);
  const projection=g&&primaryViews.get(g.id);
  const peers=(projection?.messages||[]).flatMap(m=>[
    {kind:"peer",label:m.senderName+" → "+b.name,body:m.body,time:m.created,readingId:readingId("peer",m.id,"message")},
    {kind:"peerReceipt",label:b.name+" · 回执",state:m.state,readingId:readingId("peer",m.id,"receipt"),
      status:({pending:({manual:"等待手动处理",unreachable:"不可达",blocked:"等待核对"}[m.delivery]||"等待处理"),running:"运行中",completed:"已完成",unknown:"状态未知",failed:"失败",received:"已接收"}[m.state]||m.state),
      body:m.result||"",error:m.error||m.reason||"",time:m.updated}
  ]);
  const localTaskIds=new Set(b.log.map(m=>m.taskId).filter(Boolean));
  const cliTurns=(projection?.turns||[]).filter(t=>!localTaskIds.has(t.id)&&t.id!==b.taskId).flatMap(t=>[
    {kind:"user",body:t.body,time:t.started,readingId:readingId("cli-turn",t.id,"user")},
    {kind:"reply",body:t.result||t.state,time:t.updated,readingId:readingId("cli-turn",t.id,"reply")}
  ]);
  const entries=peers.length||cliTurns.length?[...b.log,...peers,...cliTurns].sort((a,b)=>a.time-b.time):b.log;
  if (!entries.length && g) {
    const intro = el("div",log);
    intro.className = "chat-intro";
    badge(intro,b,true);
    el("h2",intro,"今天想让 " + b.name + " 做什么？");
    el("p",intro,"可以一次交代几件事，我会分别跟进。");
    const examples = row(intro);
    for (const [glyph,title,text] of [
      ["folders","熟悉项目","帮我梳理项目结构，找出主要入口，再列出本地运行和测试步骤。"],
      ["list-checks","检查改动","请检查当前改动，列出潜在问题，并整理需要补充的测试。"],
    ]) btn(examples,glyph,title,() => {
      brief.value += (brief.value.trim() ? "\n" : "") + text;
      brief.dispatchEvent(new Event("input"));
      brief.focus();
    });
    createIcons({icons, root:intro});
  } else if (!entries.length) small(log, b.role);
  for (let i = 0; i < entries.length; i++) {
    const m = entries[i];
    if (m.kind === "tool") {
      const items = [m];
      while (entries[i + 1]?.kind === "tool") items.push(entries[++i]);
      activity(log, items);
      markReading(log.lastElementChild,localReadingId(items[0]));
      continue;
    }
    const block = el("div", log);
    block.className = "msg " + m.kind;
    markReading(block,m.readingId || localReadingId(m));
    if (m.kind === "error") block.classList.add("failed");

    if (m.kind === "reply") {
      const streaming = busy(b) && m === b.log.at(-1);
      let body = g ? activityText(m.body, streaming) : m.body;
      if (streaming) body = body.split(/(?:^|\n)```uwa-bot(?:\r?\n|$)/)[0];
      renderReply(block, body, !busy(m.sender || b));
      if (body.includes("@")) highlightMentions(block, profiles());
      if (g && body) {
        const author = row(block, "reply-author");
        badge(author, b, true);
        el("u", author, b.name);
        block.prepend(author);
      }
      if (m.proposal) renderProposal(block, m, b);
    } else if(m.kind==="peer" || m.kind==="peerReceipt"){
      const heading=el("div",block);
      heading.className="peer-heading";
      el("strong",heading,m.label).className="peer-label";
      if(m.kind==="peerReceipt"){
        const status=el("span",heading);
        status.className="peer-status";
        status.dataset.state=m.state;
        const glyph={completed:"check",running:"loader-circle",unknown:"circle-alert",failed:"circle-alert",pending:"clock",received:"check"}[m.state];
        if(glyph) status.append(icon(glyph));
        el("small",status,m.status);
      }
      // Only actual persisted timestamps are shown; absent means no timestamp.
      if(typeof m.time==="number" && Number.isFinite(m.time) && m.time>0){
        const date=new Date(m.time);
        if(!Number.isNaN(date.getTime())){
          const time=el("time",heading,date.toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}));
          time.dateTime=date.toISOString();
          time.title=date.toLocaleString();
        }
      }
      if(m.body) el("div",block,m.body).className="peer-body";
      if(m.error) el("div",block,m.error).className="peer-error";
    } else {
      if (m.kind === "user" && m.body.includes("@")) appendMentions(block,m.body,profiles());
      else block.append(m.body);
    }
  }
  if (busy(b) && b.log.at(-1)?.kind !== "reply") processingStatus(log,"正在处理…");
  // Primary projections can repaint without the surrounding team view.
  if (peers.length) createIcons({ icons, root: log });
  restoreReading(log,reading);
}
async function review(g, b) {
  let reviewed = { ...g.p, ...b.work };
  // A Bot may have committed in its isolated tree. Explicit review observes
  // that exact pinned tree's new revision; integration must check it again.
  if (b.work?.binding) {
    const info = await api(reviewed, "info");
    reviewed = { ...reviewed, ...info };
  }
  const diff = await api(reviewed, b.work ? "review" : "status", {
    base: b.work?.base,
  });
  const d = el("dialog", document.body);
  d.id = "review";
  const title = row(d);
  el("u", title, b.work?.branch || "共享目录 · 全部未提交更改");
  el("b", title);
  btn(title, "x", "关闭", () => d.close());
  small(d, "点击差异行，引用到给 " + b.name + " 的反馈中");
  if (b.work && !busy(b)) {
    btn(title, "git-pull-request", "带回原项目", async () => {
      try {
        const params = { id: b.id, base: b.work.base, sourceBinding: reviewed.binding };
        const preview = await api(g.p, "integrate", params);
        const check = el("dialog", document.body);
        check.className = "patch";
        el("h3", check, "带回改动到 " + g.p.root);
        small(check, "仅应用下方补丁，未跟踪文件需先暂存。不会自动提交。");
        el("pre", check, preview.patch);
        const r = row(check);
        btn(r, "x", "取消", () => check.close());
        btn(r, "check", "确认应用", async () => {
          try {
            const result = await api(g.p, "integrate", {
              ...params,
              hash: preview.hash,
            });
            if (!result.applied) throw Error("补丁已变化，请重新审查");
            remember(g, b, "tool", "已应用补丁到 " + g.p.root);
            check.close();
            d.close();
            refresh(g);
            if (gitPlugin.enabled) panel("git");
          } catch (err) {
            el("p", check, err.message);
          }
        }).className = "primary";
        check.onclose = () => check.remove();
        paint();
        check.showModal();
      } catch (err) {
        el("p", d, err.message);
      }
    });
  }
  const pre = el("pre", d);
  let file = "",
    hunk = "";
  for (const line of (diff.trimEnd() || "没有可显示的改动").split("\n")) {
    if (line.startsWith("diff --git")) file = line;
    if (line.startsWith("@@")) hunk = line;
    const loc = file + "\n" + hunk;
    const r = el("div", pre, line);
    r.className = line.startsWith("+")
      ? "plus"
      : line.startsWith("-")
        ? "minus"
        : "";
    r.onclick = () => {
      d.close();
      scope.querySelector("select").value = b.id;
      brief.value += "\n请检查这段改动：\n" + loc + "\n" + line + "\n";
      if(brief.dataset.context)drafts.set(brief.dataset.context,brief.value);
      updateDispatch(selectedGroup);
      showMentions();
      brief.focus();
    };
  }
  d.onclose = () => d.remove();
  paint();
  d.showModal();
}
function swap(g, b) {
  let model = b.model;
  modal("切换引擎并带入上下文", [], ({ engine }) => {
    switchHarness(g,b,engine,model);
  });
  const fields = $("#fields");
  const draw = () => {
    models.replaceChildren();
    mountModel(models, { ...g.p, ...b.work }, select.value, model, (value) => {
      model = value;
    });
  };
  const select = choice(
    fields,
    current.agents.map((a) => [a, engines[a]]),
    current.agents.includes(b.agent) ? b.agent : current.agents[0],
    () => {
      model = select.value === b.agent ? b.model : b.harnessModels?.[select.value] || "";
      draw();
    },
  );
  if (select.value !== b.agent) model = b.harnessModels?.[select.value] || "";
  select.name = "engine";
  select.required = true;
  const models = el("div", fields);
  draw();
}
function retry(g, b) {
  if (b.retry?.taskType === "plan") return plan(g);
  if (g.mode === "relay" && b.retry?.taskType === "relay")
    return execute(g, g.bots.indexOf(b));
  return run(g, b, b.retry?.message || g.title, b.retry?.taskType);
}
function renderGroup(g) {
  if (g.primary) activityBar(g);
  const header = g.mode === "room" ? $("#chatTools") : row(board, "caption");
  const compact = !g.approval && focusBot !== "all";
  if (!compact) {
    const title = el("u", header, g.title);
    title.title = g.title;
    el("b", header);
  }
  const any = g.bots.some(busy);
  if (!any) {
    if (
      g.mode === "lead" &&
      !g.approval &&
      g.bots.slice(1).every((b) => b.state === "已完成")
    )
      btn(header, "combine", "汇总", () => summarize(g));
    if (g.mode !== "room" && !g.primary)
      btn(header, "circle-check", g.closed ? "重新打开" : "验收完成", () => {
        g.closed = !g.closed;
        refresh(g);
      }).disabled =
        !!g.approval || queueRows(g).length>0 ||
        g.bots.some(
          (b) => b.state !== "已完成" && (g.mode !== "room" || b.log.length),
        );
    if (g.mode !== "room" && !g.primary)
      btn(header, "trash-2", "", () => eraseThread(current, g.title, g)).title =
        "删除会话";
  }
  if (g.mode === "room") return renderRoom(g);
  if (g.approval) {
    const r = row(board, "caption");
    small(r, "确认各成员分工后开始执行");
    el("b", r);
    btn(r, "play", "确认并执行", () => {
      if (g.bots.slice(1).some((b) => !b.assignment?.trim()))
        return notice("每位成员都需要明确的分工");
      focusBot = null;
      execute(g);
    }).className = "primary";
  }
  const lanes = el("div", board);
  lanes.className = "lanes";
  for (const [i, b] of g.bots.entries()) {
    if (!g.approval && focusBot !== "all" && focusBot !== b.id) continue;
    const lane = el("div", lanes);
    lane.className =
      "lane" + (!g.approval && focusBot !== "all" ? " focused" : "");
    const h = row(lane);
    badge(h, b, g.mode === "solo");
    const who = el("div", h);
    who.style.minWidth = "0";
    el("u", who, b.name).style.display = "block";
    small(
      who,
      [b.name === engines[b.agent] ? "" : engines[b.agent], b.model]
        .filter(Boolean)
        .join(" · ") || "默认模型",
    );
    el("b", h);
    const state = small(h, status(b));
    state.className = busy(b) ? "running" : b.state === "失败" ? "failed" : "";
    state.title =
      (b.duration ? Math.round(b.duration / 1000) + " 秒 " : "") +
      (b.tokens ? b.tokens + " 输出 tokens" : "");
    if (compact) {
      const bar = $("#chatTools");

      if (["失败", "取消中", "已停止", "已中断", "状态未知"].includes(status(b))) bar.append(state);
      h.remove();
      for (const action of [...header.children]) {
        if (action.textContent) action.title = action.textContent;
        h.append(action);
      }
      header.remove();
    }
    const log = el("div", lane);
    log.className = "log";
    log.id = "log-" + b.id;
    if (g.approval && i) {
      small(log, "可编辑分工");
      const edit = el("textarea", log);
      edit.rows = 10;
      edit.value = b.assignment;
      edit.oninput = () => {
        b.assignment = edit.value;
        saveGroup(g);
      };
    } else renderLog(b);
    const actions = row(lane, "actions");
    if (!busy(b) && !g.approval) {
      if (["失败", "已停止"].includes(b.state))
        btn(actions, "rotate-cw", "重试", () => retry(g, b));
      btn(actions, "repeat-2", "换引擎", () => swap(g, b)).disabled = !!harnessLocked(g,b);
      if (last(b) && g.bots.length > 1)
        btn(actions, "forward", "转交", () => {
          const peers = g.bots.filter((x) => x !== b && !busy(x));
          if (!peers.length) return notice("其他成员正在运行");
          const dest = peers[0];
          openChat(current, g, dest);
          if (brief.value) return notice("请先处理此聊天的草稿");
          brief.value = "请接手以下工作：\n" + handoff(b);
          if(brief.dataset.context)drafts.set(brief.dataset.context,brief.value);
          updateDispatch(selectedGroup);
          showMentions();
          brief.focus();
        });
    }
    const diff = btn(actions, "git-compare", "差异", () => review(g, b));
    // Isolated work still needs the review and integration path.
    if (!b.work) gitPlugin.control(diff);
    if (b.work)
      btn(actions, "folder-open", "工作树", () =>
        connect({ ...g.p, ...b.work }),
      ).title = b.work.root;
    if (compact) {
      for (const action of [...actions.children]) {
        action.title =
          action.textContent + (action.title ? " · " + action.title : "");
        h.append(action);
      }
      actions.remove();
      const bar = $("#chatTools");
      const more = btn(bar, "ellipsis", "", () => showChatMenu(more, menu));
      more.title = "聊天操作";
      more.setAttribute("aria-label", more.title);
      const menu = el("div", bar);
      menu.id = "chatMenu";
      if (typeof menu.showPopover === "function") menu.popover = "auto";
      else menu.hidden = true;
      for (const button of h.querySelectorAll("button")) {
        button.setAttribute("aria-label", button.title);
        if (button.title === "重试") {
          bar.prepend(button);
          continue;
        }
        if (!button.textContent)
          button.querySelector("u").textContent = button.title;
        menu.append(button);
      }
    }
  }
  const receiver = choice(
    scope,
    [
      ...g.bots.map((b) => [b.id, b.name]),
      ...(g.bots.length > 1 ? [["all", "全体成员"]] : []),
    ],
    focusBot,
    (v) => {
      if (!moveDraft(g.id + ":" + v)) {
        receiver.value = focusBot;
        return;
      }
      if (v !== "all")
        openChat(
          current,
          g,
          g.bots.find((b) => b.id === v),
        );
      else {
        focusBot = "all";
        teamView(current);
      }
    },
  );
  if (focusBot) receiver.value = focusBot;
  if (g.bots.length === 1) receiver.hidden = true;
  brief.placeholder =
    "给 " +
    (g.bots.find((b) => b.id === focusBot)?.name || "全体成员") +
    " 发消息，@ 提及 Bot 或引用文件";
  $("#dispatch").lastChild.textContent = "发送";
  $("#dispatch").disabled = !!g.approval;
}
async function dispatch() {
  const raw=brief.value, text=raw.trim();
  const g=selectedGroup;
  if(briefIME.active)return;
  if(!text){if(!g&&mode.value!=="solo")notice("请填写协作目标后派发");return;}
  if(g && archived(g))return;
  if(g?.primary && primaryRegistry.get(key(g.p)+":"+g.profile.id)!==g.id)return notice("主会话身份已变化，请重新打开主会话");
  if(g?.approval || (g && workflows.has(g.id)))return;
  if(g?.mode==="room")return sendRoom(g,text,raw);
  if(g) {
    const id=scope.querySelector("select")?.value || focusBot;
    const recipients=g.bots.filter(b=>b.id===id||id==="all");
    if(!recipients.length)return;
    if(recipients.some(b=>!current.agents.includes(b.agent)))return notice("所选成员的引擎未安装");
    if(recipients.length>1&&!g.isolate){
      const context=brief.dataset.context,project=current;
      if(!await confirmOwner("多个 Bot 将共用同一目录，可能同时修改文件。确定发送？")||current!==project||selectedGroup!==g||brief.dataset.context!==context||brief.value!==raw||g.approval||workflows.has(g.id))return;
    }
    return enqueueMessages(g,recipients,text,raw);
  }
  const members = mode.value === "solo" ? [soloProfile()] : roster;
  if (!members.length) return notice("请先添加成员");
  if (members.some((b) => !current.agents.includes(b.agent)))
    return notice("部分引擎未安装，请切换引擎或重新检测");
  if (mode.value === "lead" && roster.length < 2)
    return notice("协调者模式至少需要两位成员");
  const isolate =
    !!current.head && !["relay", "solo"].includes(mode.value) && isolated;
  if(!isolate && mode.value!=="relay" && members.length>1){
    const context=brief.dataset.context,project=current,tab=chatTab,dispatchMode=mode.value,rosterBefore=JSON.stringify(members);
    if(!await confirmOwner("将共享当前目录，多个 Bot 可能同时修改文件。继续？")||current!==project||chatTab!==tab||selectedGroup!==g||mode.value!==dispatchMode||brief.dataset.context!==context||brief.value!==raw||JSON.stringify(roster)!==rosterBefore)return;
  }
  const next = {
    id: uid(),
    p: { ...current },
    title: text,
    profile: chatTab.profile,
    teamId: chatTab.teamId,
    teamName: chatTab.teamName,
    mode: mode.value,
    isolate,
    time: now(),
    bots: members.map((b) => ({ ...b, id: uid(), log: [] })),
  };
  groups.unshift(next);
  selectedGroup = next;
  focusBot = null;
  if(next.mode==="solo")return enqueueMessages(next,next.bots,text,raw,true);
  clearDraft(raw,brief.dataset.context);
  if (next.mode === "lead") return plan(next);
  return execute(next);
}
const sendQueue=el("div",$("#compose"));
sendQueue.setAttribute("role","region");
sendQueue.setAttribute("aria-label","发送队列");
sendQueue.id="sendQueue";
sendQueue.hidden=true;
$("#compose").prepend(sendQueue);
const stopDispatch=btn($("#dispatch").parentElement,"square","停止",null);
stopDispatch.id="stopDispatch";
stopDispatch.hidden=true;
$("#dispatch").before(stopDispatch);
const draining=new Set(), admissions=new Set(), workflows=new Set(), inboxWaiters=new Map();
const queueEdits=new Map();
let queueDrag=null,queueFocus=null;
const queueKey=(g,b)=>g.id+":"+(b?.id||"room");
const draftKeyFor=(g,b)=>g.id+":"+(b?.id||g.bots[0]?.id);
function pendingMessages(g) {
  return g?queueRows(g).filter(({entry})=>entry.state==="pending"):[];
}
function clearDraft(raw,id) {
  if(brief.dataset.context===id && brief.value===raw){
    brief.value="";
    drafts.set(id,"");
    showMentions();hideSuggestions();
  }else if(drafts.get(id)===raw)drafts.set(id,"");
}
function appendWithdrawn(g,b,entry) {
  const target=g.mode==="room"&&live(g)?brief.dataset.context:draftKeyFor(g,b);
  const currentText=brief.dataset.context===target?brief.value:(drafts.get(target)||"");
  const restored=currentText?currentText+"\n\n"+entry.text:entry.text;
  drafts.set(target,restored);
  if(brief.dataset.context===target){brief.value=restored;showMentions();brief.focus();}
  else notice("已撤回至 "+(b?.name||"群聊")+" 草稿");
}
// Only a local, persisted never-admitted pending intent can be changed.
// No text-based guessing, no mutation of running/unknown receipts.
function mutablePending(g,b,entry){
  return !g.p.target&&groups.includes(g)&&!archived(g)&&!admissions.has(g.id)&&
    !!pendingRange(queue(g,b),entry)&&!g.bots.some(member=>member.pendingRun?.id===entry.id);
}
function editOwn(g,b,entry){return queueEdits.get(queueKey(g,b))?.entry===entry;}
function queueActionFocus(g,b,entry,action){queueFocus={g,b,id:entry.id,action};}
function restoreRemoved(items,entry,previous,next){
  if(items.includes(entry))return;
  const nextIndex=items.indexOf(next),previousIndex=items.indexOf(previous);
  const barrier=items.findLastIndex(x=>x.state!=="pending")+1;
  items.splice(Math.max(barrier,nextIndex>=0?nextIndex:previousIndex>=0?previousIndex+1:!previous&&!next?barrier:items.length),0,entry);
}
async function mutatePending(g,b,entry,change,focusAction){
  if(!mutablePending(g,b,entry))return false;
  admissions.add(g.id);
  let rollback;
  try{
    rollback=change();
    if(!rollback)return false;
    await persistGroup(g);
    if(focusAction)queueActionFocus(g,b,entry,focusAction);
    return true;
  }catch(error){
    rollback?.();(b||g).queuePaused="保存失败，请重新确认";notice(error);return false;
  }finally{admissions.delete(g.id);refresh(g);scheduleQueues(g);}
}
function beginQueueEdit(g,b,entry){
  if(!mutablePending(g,b,entry)||queueEdits.has(queueKey(g,b)))return;
  queueEdits.set(queueKey(g,b),{entry,text:entry.text,start:entry.text.length,end:entry.text.length});
  queueActionFocus(g,b,entry,"editor");renderQueue(g);paint();
}
async function saveQueueEdit(g,b,entry){
  const id=queueKey(g,b),edit=queueEdits.get(id);
  if(edit?.entry!==entry||!edit.text.trim())return;
  const text=edit.text.trim();if(text.length>100000)return notice("消息最多 100000 字符");
  if(text===entry.text){cancelQueueEdit(g,b,entry);return;}
  const ok=await mutatePending(g,b,entry,()=>{const original=entry.text;entry.text=text;return ()=>{entry.text=original;};},"edit");
  if(ok&&queueEdits.get(id)===edit){queueEdits.delete(id);queueActionFocus(g,b,entry,"edit");refresh(g);scheduleQueues(g);}
}
function cancelQueueEdit(g,b,entry){
  if(!editOwn(g,b,entry))return;
  queueEdits.delete(queueKey(g,b));queueActionFocus(g,b,entry,"edit");renderQueue(g);paint();scheduleQueues(g);
}
async function reorderQueue(g,b,entry,to,action="move"){
  if(editOwn(g,b,entry))return false;
  return mutatePending(g,b,entry,()=>{
    const items=queue(g,b),range=pendingRange(items,entry);
    if(!range)return false;
    const original=items.slice(range.first,range.last+1);
    if(!movePending(items,entry,to))return false;
    return ()=>{
      const retained=original.filter(x=>items.includes(x)&&x.state==="pending");let i=0;
      for(let j=0;j<items.length;j++)if(retained.includes(items[j]))items[j]=retained[i++];
    };
  },action);
}
function priorityBlocked(g,b){
  const owner=b||g,items=queue(g,b),members=b?[b]:g.bots;
  return items.some(x=>x.state==="unknown")||members.some(member=>member.state==="状态未知")||
    /未知|待核对|未确认/.test(owner.queuePaused||"");
}
function waitingToSend(g,b){return (b?[b]:g.bots).some(busy)||queue(g,b).some(x=>x.state==="sending")||waitingForBot((b||g).queuePaused);}
async function sendQueuedNow(g,b,entry){
  if(!mutablePending(g,b,entry)||editOwn(g,b,entry)||priorityBlocked(g,b))return;
  const range=pendingRange(queue(g,b),entry);
  const waited=waitingToSend(g,b);
  if(range.index!==range.first&&!await reorderQueue(g,b,entry,range.first,"priority"))return;
  if(!groups.includes(g)||!queue(g,b).includes(entry)||entry.state!=="pending")return;
  if(waited||waitingToSend(g,b)){queueNotice("已设为下一条，当前任务结束后发送");scheduleQueues(g);return;}
  if((b||g).queuePaused)await resumeQueue(g,b);
  else scheduleQueues(g);
}
async function deletePending(g,b,entry){
  if(!mutablePending(g,b,entry)||editOwn(g,b,entry))return;
  const items=queue(g,b),index=items.indexOf(entry),previous=items[index-1],next=items[index+1],owner=b||g,oldPause=owner.queuePaused;
  const ok=await mutatePending(g,b,entry,()=>{
    items.splice(items.indexOf(entry),1);if(!items.length)delete owner.queuePaused;
    return ()=>restoreRemoved(items,entry,previous,next);
  });
  if(!ok)return;
  // A low-friction deletion affects only a never-admitted pending message.
  // Undo restores the original identity/order, but idle queues require an
  // explicit Continue so undo cannot unexpectedly start a provider.
  queueNotice("已删除待发送消息");const toast=$("#toast");
  const undo=btn(toast,"undo-2","撤销",async()=>{
    if(!groups.includes(g)||archived(g)||admissions.has(g.id)||items.includes(entry))return;
    undo.disabled=true;admissions.add(g.id);
    restoreRemoved(items,entry,previous,next);
    if(!owner.queuePaused)owner.queuePaused=oldPause&&!waitingForBot(oldPause)?oldPause:waitingToSend(g,b)?undefined:"已恢复消息，确认后继续";
    try{await persistGroup(g);queueNotice("已恢复原消息");}
    catch(error){items.splice(items.indexOf(entry),1);owner.queuePaused="恢复未确认，请核对";notice(error);}
    finally{admissions.delete(g.id);refresh(g);scheduleQueues(g);}
  });undo.type="button";undo.dataset.queueUndo="true";undo.setAttribute("aria-label","撤销删除待发送消息");paint();
}
async function withdraw(g,b,entry) {
  if(!g.p.target){
    if(!mutablePending(g,b,entry)||editOwn(g,b,entry))return;
    const items=queue(g,b),index=items.indexOf(entry),previous=items[index-1],next=items[index+1];
    await mutatePending(g,b,entry,()=>{
      appendWithdrawn(g,b,entry);items.splice(items.indexOf(entry),1);
      if(!items.length)delete (b||g).queuePaused;
      return ()=>restoreRemoved(items,entry,previous,next);
    });return;
  }
  // Existing legacy SSH cache withdrawal remains unchanged. The verified
  // Server's authoritative queue has separate receipt-bound controls.
  const items=queue(g,b);let index=items.indexOf(entry);
  if(index<0||entry.state==="sending"||admissions.has(g.id))return;
  if(entry.state==="unknown"&&!await confirmOwner("此消息可能已提交，移除记录不会取消实际运行。确认已核对后移除？"))return;
  index=items.indexOf(entry);if(index<0||entry.state==="sending"||admissions.has(g.id))return;
  admissions.add(g.id);
  if(entry.state==="pending")appendWithdrawn(g,b,entry);
  items.splice(index,1);
  const claimed=g.bots.filter(member=>member.pendingRun?.id===entry.id).map(member=>[member,member.pendingRun]);
  if(entry.state==="unknown")for(const [member] of claimed)delete member.pendingRun;
  if(!items.length)delete (b||g).queuePaused;
  try{await persistGroup(g);}catch(e){
    items.splice(index,0,entry);
    if(entry.state==="unknown")for(const [member,run] of claimed)member.pendingRun=run;
    (b||g).queuePaused="撤回未确认，草稿已保留，请核对";
    notice(e);
  }finally{admissions.delete(g.id);refresh(g);}
  scheduleQueues(g);
}
async function enqueueMessages(g,recipients,text,raw,initial=false) {
  if(admissions.has(g.id)||archived(g))return;
  if(text.length>100000)return notice("消息最多 100000 字符");
  const room=g.mode==="room";
  const targets=room?[null]:recipients;
  if(targets.some(b=>queue(g,b).length>=100))return notice("发送队列已满，请先处理待发送消息");
  admissions.add(g.id);
  const previousClosed=g.closed;
  g.closed=false;
  const context=brief.dataset.context;
  const added=targets.map(b=>{
    const entry={id:uid(),text,created:now(),state:"pending",...(room?{recipients:recipients.map(x=>x.id)}:{})};
    queue(g,b).push(entry);
    if((b?[b]:g.bots).some(member=>member.state==="状态未知"))
      (b||g).queuePaused ||= "上一次运行状态未知，先核对运行结果";
    return {b,entry};
  });
  updateDispatch(g);
  try{
    await persistGroup(g);
    clearDraft(raw,context);
  }catch(e){
    for(const {b,entry} of added){const items=queue(g,b),i=items.indexOf(entry);if(i>=0)items.splice(i,1);}
    g.closed=previousClosed;
    if(initial)drafts.set(draftKeyFor(g,recipients[0]),raw);
    notice(e);
    return;
  }finally{
    admissions.delete(g.id);
    refresh(g);
  }
  scheduleQueues(g);
}
function eligible(g,b) {
  if(!groups.includes(g)||g.closed||archived(g)||(g.primary&&primaryRegistry.get(key(g.p)+":"+g.profile.id)!==g.id)||g.approval||workflows.has(g.id)||admissions.has(g.id)||draining.has(queueKey(g,b)))return false;
  const items=queue(g,b),owner=b||g;
  if(owner.queuePaused||items[0]?.state!=="pending"||editOwn(g,b,items[0]))return false;
  const recipients=b?[b]:g.bots;
  return !recipients.some(x=>busy(x)||x.pendingRun||x.state==="状态未知");
}
function scheduleQueues(g) {
  for(const {b} of queueOwners(g))if(eligible(g,b))void drainQueue(g,b);
}
async function inboxConflict(g,recipients) {
  if(g.p.target)return null;
  const ids=new Set(recipients.map(member=>member.profileId||g.profile?.id).filter(Boolean));
  if(!ids.size)return null;
  const tasks=await serviceRequest("task.list");
  const active=tasks.filter(task=>ids.has(task.botId)&&(["bot-inbox","desktop-remote-task","desktop-remote-primary"].includes(task.origin)||(g.primary&&task.sessionId===g.id))&&["running","cancelling","unknown"].includes(task.state));
  return active.some(task=>task.state==="unknown")?"unknown":active.length?"running":null;
}
function watchInbox(g,b) {
  const key=queueKey(g,b),owner=b||g;
  if(inboxWaiters.has(key))return;
  const check=async()=>{
    if(!groups.includes(g)||!queue(g,b).some(item=>item.state==="pending")||
       !waitingForBot(owner.queuePaused)){
      inboxWaiters.delete(key);
      if(groups.includes(g)&&!queue(g,b).length&&waitingForBot(owner.queuePaused)){
        delete owner.queuePaused;refresh(g);
      }
      return;
    }
    const next=queue(g,b)[0];
    const recipients=b?[b]:next?.recipients.map(id=>roomMembers(g).find(member=>member.id===id)).filter(Boolean)||[];
    const reason=owner.queuePaused;
    try{
      const conflict=await inboxConflict(g,recipients);
      if(!groups.includes(g)||queue(g,b)[0]!==next||owner.queuePaused!==reason||admissions.has(g.id)){
        inboxWaiters.delete(key);if(groups.includes(g)&&waitingForBot(owner.queuePaused))watchInbox(g,b);return;
      }
      if(conflict==="running"){inboxWaiters.set(key,setTimeout(check,1200));return;}
      inboxWaiters.delete(key);
      if(conflict==="unknown"){owner.queuePaused="Bot 运行状态未知，请先核对";refresh(g);return;}
      delete owner.queuePaused;
      await persistGroup(g);
      refresh(g);scheduleQueues(g);
    }catch(e){
      inboxWaiters.delete(key);
      if(!groups.includes(g)||queue(g,b)[0]!==next||owner.queuePaused!==reason){if(groups.includes(g)&&waitingForBot(owner.queuePaused))watchInbox(g,b);return;}
      owner.queuePaused="无法确认 Bot 运行状态，请重试";
      refresh(g);
    }
  };
  inboxWaiters.set(key,setTimeout(check,1200));
}
async function drainQueue(g,b) {
  if(!eligible(g,b))return;
  const name=queueKey(g,b),owner=b||g,items=queue(g,b),entry=items[0];
  const room=!b;
  const recipients=b?[b]:entry.recipients.map(id=>roomMembers(g).find(x=>x.id===id));
  if(recipients.some(x=>!x)){owner.queuePaused="收件 Bot 已移除，撤回或调整消息";refresh(g);return;}
  draining.add(name);
  try{
    const conflict=await inboxConflict(g,recipients);
    if(!groups.includes(g)||items[0]!==entry||entry.state!=="pending"||admissions.has(g.id)||editOwn(g,b,entry)){
      draining.delete(name);scheduleQueues(g);return;
    }
    if(conflict){
      owner.queuePaused=conflict==="unknown"?"Bot 运行状态未知，请先核对":"Bot 正在执行其他任务，完成后自动发送";
      draining.delete(name);refresh(g);
      if(conflict==="running")watchInbox(g,b);
      return;
    }
  }catch(e){
    owner.queuePaused="无法确认 Bot 运行状态，请重试";
    draining.delete(name);refresh(g);return;
  }
  if(!groups.includes(g)||items[0]!==entry||entry.state!=="pending"||admissions.has(g.id)||editOwn(g,b,entry)){
    draining.delete(name);scheduleQueues(g);return;
  }
  // Record admission intent BEFORE invoking the backend. If the renderer
  // disappears between here and the acknowledgement, startup holds the
  // unconfirmed item; it never guesses that the message was not sent.
  entry.state="sending";
  if(room)entry.results=Object.fromEntries(recipients.map(x=>[x.id,"starting"]));
  for(const member of recipients){
    member.pendingRun={id:entry.id,room};
    member.state="正在发送";
    delete member.taskId;
    member.eventCursor=0;
  }
  try{
    await persistGroup(g);
  }catch(e){
    entry.state="pending";owner.queuePaused="保存失败，请重新确认";
    for(const member of recipients){delete member.pendingRun;member.state="失败";}
    draining.delete(name);notice(e);refresh(g);return;
  }
  try {
    const context=room?{turn:entry.id,context:roomContext(g)}:undefined;
    await Promise.all(recipients.map(member=>run(g,member,entry.text,"chat",context)));
  }finally{
    // If no finish event reconciled the claimed item, do not launch it again.
    if(items.includes(entry)&&entry.state==="sending"){
      entry.state="unknown";
      owner.queuePaused="发送状态未知，先核对运行结果";
    }
    draining.delete(name);
    refresh(g);
    if(eligible(g,b))void drainQueue(g,b);
  }
}
async function resumeQueue(g,b){
  const items=queue(g,b),owner=b||g,members=b?[b]:g.bots;
  if(!groups.includes(g)||archived(g)||admissions.has(g.id)||inboxWaiters.has(queueKey(g,b)))return;
  if(members.some(member=>busy(member)||member.pendingRun)||items.some(x=>x.state!=="pending")){
    notice("先核对上一次运行结果，未确认的消息不会自动重发");return;
  }
  admissions.add(g.id);
  try{
    if(members.some(member=>member.state==="状态未知")){
      const tasks=await serviceRequest("task.list");
      const uncertain=members.filter(member=>member.state==="状态未知");
      for(const member of uncertain){
        const matching=tasks.filter(task=>task.sessionId===(g.primary?g.id:g.id+":"+member.id));
        if(matching.some(task=>["running","cancelling","unknown"].includes(task.state))||
           (g.p.target&&!matching.length))return notice("上一次运行仍无法确认，待发送消息保持暂停");
      }
      for(const member of uncertain)member.state="已中断";
    }
    if(!groups.includes(g)||items.some(x=>x.state!=="pending"))return;
    delete owner.queuePaused;await persistGroup(g);
  }catch(error){owner.queuePaused="保存或核对失败，请重试";notice(error);}
  finally{admissions.delete(g.id);refresh(g);scheduleQueues(g);}
}
function queueControl(parent,action,g,b,entry,glyph,label,fn,disabled=false,text=""){
  const button=btn(parent,glyph,text,fn);button.type="button";button.dataset.queueAction=action;
  button.title=label;button.setAttribute("aria-label",label+" · "+entry.text.slice(0,40));button.disabled=disabled;
  return button;
}
function renderQueue(g) {
  const former=document.activeElement,oldList=sendQueue.querySelector(".queueList");
  const scrollTop=sendQueue.dataset.groupId===g?.id?oldList?.scrollTop||0:0;
  let restore=sendQueue.contains(former)&&sendQueue.dataset.groupId===g?.id&&former.closest(".queueEntry")?{
    id:former.closest(".queueEntry").dataset.queueId,action:former.dataset.queueAction}:null;
  if(queueFocus?.g===g){restore=queueFocus;queueFocus=null;}
  sendQueue.replaceChildren();
  if(!g||archived(g)){sendQueue.hidden=true;delete sendQueue.dataset.groupId;return;}
  sendQueue.dataset.groupId=g.id;
  const rows=queueRows(g);
  // An admitted run already appears in the conversation and has a separate
  // stop action; keep only unstarted/unconfirmed entries in the queue panel.
  const entries=rows.filter(({b,entry})=>entry.state!=="sending"||
    (b?!b.taskId:entry.recipients.some(id=>!g.bots.find(member=>member.id===id)?.taskId)));
  sendQueue.hidden=!entries.length;
  if(!entries.length)return;
  const header=row(sendQueue,"queueHeader");
  const toggle=btn(header,g.queueCollapsed?"chevron-right":"chevron-down","发送队列",()=>{
    g.queueCollapsed=!g.queueCollapsed;saveGroup(g);renderQueue(g);paint();
  });
  toggle.className="queueToggle";toggle.setAttribute("aria-expanded",String(!g.queueCollapsed));
  const active=rows.length-entries.length;
  small(header,pendingMessages(g).length+" 条待发送"+(active?" · "+active+" 处理中":""));el("b",header);
  small(header,"本机保存");
  if(g.queueCollapsed)return;
  const list=el("div",sendQueue);list.className="queueList";list.setAttribute("role","list");
  for(const {b,entry} of entries){
    const item=row(list,"queueEntry");item.setAttribute("role","listitem");
    item.dataset.queueId=entry.id;item.dataset.state=entry.state;item.dataset.queueLane=queueKey(g,b);
    const owner=b||g,range=pendingRange(queue(g,b),entry),edit=queueEdits.get(queueKey(g,b));
    const editing=edit?.entry===entry&&entry.state==="pending",localPending=!g.p.target&&entry.state==="pending";
    const changeable=mutablePending(g,b,entry)&&!edit;
    if(editing){
      item.dataset.editing="true";
      const editor=el("textarea",item);editor.className="queueEditor";editor.rows=2;editor.value=edit.text;editor.dataset.queueAction="editor";
      editor.setAttribute("aria-label","编辑待发送消息");
      const actions=row(item,"queueEditActions");small(actions,g.mode==="room"?"保存后收件 Bot 不变":"编辑待发送消息");el("b",actions);
      const cancel=queueControl(actions,"cancel-edit",g,b,entry,"x","取消编辑",()=>cancelQueueEdit(g,b,entry),false,"取消");
      const save=queueControl(actions,"save-edit",g,b,entry,"check","保存编辑",()=>void saveQueueEdit(g,b,entry),!edit.text.trim()||admissions.has(g.id),"保存");
      const guard=imeGuard(editor);
      const capture=()=>{edit.text=editor.value;edit.start=editor.selectionStart;edit.end=editor.selectionEnd;save.disabled=!edit.text.trim()||admissions.has(g.id)||guard.active;};
      editor.addEventListener("input",capture);editor.addEventListener("select",capture);editor.addEventListener("keyup",capture);
      editor.addEventListener("compositionend",capture);
      editor.onkeydown=e=>{if(guard.blocks(e))return;if(e.key==="Escape"){e.preventDefault();cancelQueueEdit(g,b,entry);}else if(e.key==="Enter"&&(e.metaKey||e.ctrlKey)){e.preventDefault();if(!save.disabled)void saveQueueEdit(g,b,entry);}};
      continue;
    }
    if(localPending){
      const grip=queueControl(item,"move",g,b,entry,"grip-vertical","拖动排序，Alt+上/下键移动",()=>{},!changeable);
      grip.classList.add("queueGrip");grip.draggable=changeable;grip.setAttribute("aria-keyshortcuts","Alt+ArrowUp Alt+ArrowDown");
      grip.onkeydown=e=>{if(e.altKey&&["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();if(changeable)void reorderQueue(g,b,entry,range.index+(e.key==="ArrowUp"?-1:1),"move");}};
      grip.ondragstart=e=>{if(!mutablePending(g,b,entry)||queueEdits.has(queueKey(g,b))){e.preventDefault();return;}queueDrag={g,b,entry};e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain","uwa-queue:"+entry.id);item.classList.add("dragging");};
      grip.ondragend=()=>{queueDrag=null;sendQueue.querySelectorAll(".dragging,.drop-before,.drop-after").forEach(x=>x.classList.remove("dragging","drop-before","drop-after"));};
      const dropPosition=e=>{
        if(!queueDrag||queueDrag.g!==g||queueDrag.b!==b||queueDrag.entry===entry||!changeable)return null;
        const source=pendingRange(queue(g,b),queueDrag.entry),target=pendingRange(queue(g,b),entry);
        if(!source||!target||source.first!==target.first||source.last!==target.last)return null;
        const after=e.clientY>item.getBoundingClientRect().top+item.getBoundingClientRect().height/2;
        const raw=target.index+(after?1:0),to=raw-(source.index<raw?1:0);
        return {after,to};
      };
      item.ondragover=e=>{const pos=dropPosition(e);if(!pos)return;e.preventDefault();e.dataTransfer.dropEffect="move";item.classList.toggle("drop-before",!pos.after);item.classList.toggle("drop-after",pos.after);};
      item.ondragleave=e=>{if(!item.contains(e.relatedTarget))item.classList.remove("drop-before","drop-after");};
      item.ondrop=e=>{const pos=dropPosition(e);if(!pos)return;e.preventDefault();const original=queueDrag.entry;queueDrag=null;item.classList.remove("drop-before","drop-after");void reorderQueue(g,b,original,pos.to,"move");};
    }
    const content=el("div",item);content.className="queueContent";
    if(g.mode!=="solo"){
      const names=b?b.name:entry.recipients.map(id=>g.bots.find(member=>member.id===id)?.name||"已移除").join("、");
      el("div",content,names).className="queueRecipient";
    }
    el("div",content,entry.text).className="queueText";
    small(item,entry.state==="sending"?"发送中":entry.state==="unknown"?"待核对":owner.queuePaused?"已暂停":"待发送").className="queueStatus";
    item.title=entry.text;
    const actions=row(item,"queueActions");
    if(localUnknownQueue(g,b,entry)){
      const check=queueControl(actions,"reconcile",g,b,entry,"rotate-cw","核对原请求（不会重发）",()=>void reconcileQueueRequest(g,b,entry,true),!!admissions.has(g.id)||busy(b),"核对");check.dataset.reconcileRequest="true";
    }
    if(localPending){
      queueControl(actions,"up",g,b,entry,"chevron-up","上移",()=>void reorderQueue(g,b,entry,range.index-1,"up"),!changeable||range.index===range.first);
      queueControl(actions,"down",g,b,entry,"chevron-down","下移",()=>void reorderQueue(g,b,entry,range.index+1,"down"),!changeable||range.index===range.last);
      queueControl(actions,"edit",g,b,entry,"pencil","编辑消息",()=>beginQueueEdit(g,b,entry),!changeable);
      const waiting=waitingToSend(g,b);
      queueControl(actions,"priority",g,b,entry,"arrow-up-to-line",waiting?"设为下一条（当前任务结束后发送）":"立即发送这条",()=>void sendQueuedNow(g,b,entry),!changeable||priorityBlocked(g,b),waiting?"下一条":"立即").classList.add("queuePriority");
      queueControl(actions,"withdraw",g,b,entry,"undo-2","撤回到草稿",()=>void withdraw(g,b,entry),!changeable);
      queueControl(actions,"delete",g,b,entry,"trash-2","删除消息（可撤销）",()=>void deletePending(g,b,entry),!changeable).classList.add("queueDelete");
    }else if(g.p.target&&entry.state!=="sending"){
      queueControl(actions,"withdraw",g,b,entry,"x",entry.state==="unknown"?"核对后移除":"撤回到草稿",()=>void withdraw(g,b,entry),!!admissions.has(g.id));
    }
  }
  for(const {b} of queueOwners(g)){
    const items=queue(g,b),owner=b||g;
    if(!owner.queuePaused||!items.some(item=>item.state==="pending"))continue;
    const pause=row(sendQueue,"queuePause");small(pause,(b?b.name+" · ":"")+owner.queuePaused);el("b",pause);
    const resume=btn(pause,"play","继续",()=>void resumeQueue(g,b));resume.title="继续发送尚未开始的消息";
    resume.disabled=items.some(item=>item.state!=="pending")||!!admissions.has(g.id)||inboxWaiters.has(queueKey(g,b));
  }
  list.scrollTop=scrollTop;
  if(restore){
    const item=[...list.querySelectorAll(".queueEntry")].find(x=>x.dataset.queueId===restore.id);
    const target=item&&([...item.querySelectorAll("[data-queue-action]")].find(x=>x.dataset.queueAction===restore.action&&!x.disabled)||item.querySelector(".queueGrip:not(:disabled)"));
    if(target){target.focus({preventScroll:true});item.scrollIntoView({block:"nearest"});if(target.classList.contains("queueEditor")){
      const owner=entries.find(x=>x.entry.id===restore.id),edit=owner&&queueEdits.get(queueKey(g,owner.b));if(edit)target.setSelectionRange(edit.start,edit.end);
    }}
  }
}
const interrupted = row($("#compose"),"interrupted-task");
interrupted.hidden = true;
$("#compose").prepend(interrupted);
function showInterrupted(group) {
  const task = group?.primary && !group.p.target && primaryActiveTasks.find(t =>
    t.sessionId === group.id && t.botId === group.profile.id && t.origin === "desktop" &&
    t.state === "unknown" && !t.target);
  interrupted.hidden = !task;
  if (!task) { delete interrupted.dataset.task; return; }
  if (interrupted.dataset.task === task.id) return;
  interrupted.dataset.task = task.id;
  interrupted.replaceChildren();
  const started = new Date(task.started).toLocaleString();
  small(interrupted, (engines[task.agent] || task.agent) + " · " + started + " 的任务结果未知");
  const button = el("button",interrupted,"核对中断任务");
  button.onclick = async () => {
    if (!await confirmOwner("已核对工作区并确认这次执行已结束？\n将这次中断记为失败，保留历史记录。不会停止进程、重发消息或继续排队的任务。") ||
        !live(group) || !primaryActiveTasks.some(t=>t.id === task.id)) return;
    button.disabled = true;
    try {
      const {id, sessionId, botId, updated} = task;
      await serviceRequest("task.acknowledgeInterrupted",{id, sessionId, botId, updated});
      primaryActiveTasks = primaryActiveTasks.filter(t=>t.id !== id);
      const bot = group.bots[0];
      if (bot.taskId === id && !busy(bot)) {
        bot.state = "已中断";
        bot.session = null;
        finishQueuedRun(group,bot,"failed");
      } else if (!bot.taskId) {
        const entry = queue(group,bot).find(item=>localUnknownQueue(group,bot,item));
        if (entry) await reconcileQueueRequest(group,bot,entry);
      }
      if (queue(group,bot).length) bot.queuePaused = "已核对中断记录，确认后继续";
      refresh(group);
      void refreshServiceProfiles();
    } catch (error) { notice(error); }
    finally { button.disabled = false; }
  };
}
function updateDispatch(group) {
  showInterrupted(group);
  if (!briefIME.active) showMentions();
  const send=$("#dispatch");
  const harness = scope.querySelector(".harness select[data-bot]");
  const member = harness && group?.bots.find(b => b.id === harness.dataset.bot);
  if (member) {
    harness.disabled = !!harnessLocked(group,member);
    harness.title = harness.disabled ? "运行或排队中，结束后可切换引擎" : "仅切换当前会话，下一条消息会带上近期对话";
  }
  const targets=group?.bots.filter(b=>busy(b)&&
    (group.mode!=="parallel"||focusBot==="all"||b.id===focusBot))||[];
  stopDispatch.hidden=!targets.length;
  stopDispatch.disabled=targets.length>0&&targets.every(b=>runs.get(b.id)?.stopping);
  const stopping=stopDispatch.disabled?"停止中":targets.length>1?"全部停止":"停止";
  stopDispatch.title=stopping;
  stopDispatch.setAttribute("aria-label",stopping);
  stopDispatch.querySelector("u").textContent=stopping;
  stopDispatch.onclick=()=>{if(live(group))targets.forEach(b=>runs.get(b.id)?.stop());};
  const blocked=!!(group?.approval || (group&&(workflows.has(group.id)||admissions.has(group.id))) ||
    (!group&&mode.value!=="solo"&&!roster.length) ||
    (!group&&mode.value==="solo"&&$("#soloEngine")&&!current?.agents.includes($("#soloEngine").value)));
  send.disabled=blocked;
  // Keep native click behavior for programmatic text changes from mention/
  // review actions; empty ordinary chat is visually inactive and a no-op.
  send.setAttribute("aria-disabled",String(blocked||!brief.value.trim()));
  const label=group?(group.bots.some(busy)||queueRows(group).length||group.primary&&primaryActiveTasks.some(task=>task.sessionId===group.id)?"加入队列":"发送"):
    mode.value==="lead"?"生成分工":mode.value==="solo"?"发送":"派发任务";
  send.lastChild.textContent=label;
  send.setAttribute("aria-label",label);
  send.title=blocked?"等待当前协作步骤完成":label+" ("+shortcut()+")";
  send.onclick=dispatch;
}
brief.onkeydown=(e)=>{
  if(briefIME.blocks(e))return;
  if(!suggestions.hidden){
    if(e.key==="Escape"){hideSuggestions();return;}
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const index = [...suggestions.children].findIndex(b=>b.classList.contains("current"));
      selectSuggestion(index + (e.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if(e.key==="Tab"||(e.key==="Enter"&&!e.shiftKey&&suggestions.querySelector(".avatar"))){
      e.preventDefault();
      suggestions.querySelector("button.current")?.click();
      updateDispatch(selectedGroup);
      return;
    }
  }
  if(sends(e)){
    e.preventDefault();
    if(!$("#dispatch").disabled&&brief.value.trim())void dispatch();
  }
};
const drafts=createDraftStore(localStorage,()=>notice("本机草稿保存失败，草稿暂留内存，请勿直接退出"));
$("#inbox").onclick = () => {
  const d = el("dialog", document.body);
  d.className = "inbox execution-inbox";
  const head = row(d, "execution-inbox-header");
  el("h2", head, "跨项目任务");
  el("b", head);
  const close = btn(head, "x", "", () => d.close());
  close.setAttribute("aria-label", "关闭跨项目任务");
  const search = el("input", d);
  search.placeholder = "搜索项目、主机、任务或 Bot";
  search.setAttribute("aria-label", search.placeholder);
  const treeBox = el("div", d);
  treeBox.className = "execution-tree";
  const box = el("div", d);
  const serviceBox = el("div", d);
  const expandedExecutions = new Map();
  const historyPages = new Map();
  let treeSignature, requestGeneration = 0;
  async function drawService() {
    const generation = ++requestGeneration;
    try {
      const [tasks, messages, delegations] = await Promise.all([
        serviceRequest("task.list"), serviceRequest("message.list"), serviceRequest("delegate.list")
      ]);
      if (!d.open || generation !== requestGeneration) return;
      const names = new Map(profiles().map(p => [p.id, p.name]));
      const roots = executionTree(tasks, delegations, names, search.value);
      const signature = JSON.stringify([roots.map(({ id, task, children }) => [id,
        task?.state, task?.exitCode, task?.error, children.map(({ receipt, task: child }) => [
          receipt.id, receipt.updated, receipt.state, receipt.childTaskId, child?.state, child?.root])]), [...names]]);
      if (signature !== treeSignature) {
        treeSignature = signature;
        renderExecutionTree(treeBox, roots, names, expandedExecutions, {
          historyPages,
          readHistory: (task,before) => serviceRequest("task.stateHistory",{id:task.id,botId:task.botId,
            sessionId:task.sessionId,root:task.root,before}),
          stop: async task => {
            try {
              if (!await confirmOwner("停止此任务？")) return;
              await serviceRequest("task.stop", {id: task.id}); await drawService();
            }
            catch (error) { notice(error); }
          },
          cancel: async receipt => {
            try {
              if (!await confirmOwner("取消此委派任务？")) return;
              await serviceRequest("delegate.cancel", {id: receipt.id}); await drawService();
            }
            catch (error) { notice(error); }
          }
        });
      }
      serviceBox.replaceChildren();
      const people = profiles();
      const botName = id => people.find(p => p.id === id)?.name || id;
      const query = search.value.toLowerCase();
      const visible = messages.filter(m => [botName(m.senderId), botName(m.recipientId), m.root, m.state, m.delivery, m.body].join(" ").toLowerCase().includes(query));
      el("label", serviceBox, "Bot 消息 · " + visible.length);
      const deliveryLabels = { queued:"排队", running:"正在执行", received:"手动确认", completed:"已执行", failed:"失败", unknown:"执行结果待确认", blocked:"等待核对", unreachable:"不可达", manual:"仅手动接收" };
      for (const m of visible.slice(-100).reverse()) {
        const line = el("div", serviceBox);
        line.className = "bot-message-receipt";
        const title = row(line);
        small(title, botName(m.senderId) + " → " + botName(m.recipientId) + " · " + (deliveryLabels[m.delivery] || m.state));
        el("b", title);
        if (m.delivery === "manual" || m.delivery === "unreachable") {
          const recipient = people.find(p => p.id === m.recipientId && !p.remote);
          if (recipient && current) btn(title, "settings-2", "Bot 设置", () => { d.close(); editBot(recipient); });
        }
        if (m.state === "pending")
          btn(title, "x", "关闭待处理消息", async () => {
            if (!await confirmOwner("关闭此消息？保留记录，不执行任务。")) return;
            try { await serviceRequest("message.dismiss", { id: m.id }); await drawService(); }
            catch (error) { notice(error); }
          });
        const body = el("details", line);
        el("summary", body, String(m.body || "").slice(0, 100));
        el("pre", body, m.body || "");
        if (m.result) el("pre", body, "执行报告：\n" + m.result);
        if (m.reason || m.error) small(line, m.reason || m.error);
        if (m.root) small(line, m.root);
        if (!m.root && m.state === "pending") small(line, "此旧消息缺少工作区来源，请让发送 Bot 在当前会话重新发送并使用新的消息 ID。");
      }
      paint();
    } catch (error) {
      if (!d.open || generation !== requestGeneration) return;
      treeSignature = undefined;
      treeBox.textContent = "执行记录暂时不可用，请稍后重试。";
      serviceBox.textContent = "Service API: " + error.message;
    }
  }
  function draw() {
    box.replaceChildren();
    const buckets = { 需要处理: [], 运行中: [], 待验收: [], 已完成: [] };
    for (const g of groups) {
      if (
        ![g.p.root, g.p.target, g.p.binding?.nodeId, g.title, ...g.bots.map((b) => b.name)]
          .join(" ")
          .toLowerCase()
          .includes(search.value.toLowerCase())
      )
        continue;
      const k =
        g.closed || archived(g)
          ? "已完成"
          : g.bots.some(busy)
            ? "运行中"
            : g.approval || g.bots.some((b) => b.state !== "已完成")
              ? "需要处理"
              : "待验收";
      buckets[k].push(g);
    }
    for (const [label, list] of Object.entries(buckets)) {
      if (!list.length) continue;
      el("label", box, label + " · " + list.length);
      for (const g of list) {
        const button = btn(box, "messages-square", g.title, async () => {
          d.close();
          try {
            const connected = await connect(g.p);
            if (!connected || key(connected) !== key(g.p))
              return notice("旧会话保留在原工作区，未自动迁移");
            openChat(connected, g, g.bots[0]);
          } catch (err) {
            notice(err);
          }
        });
        el("b", button);
        small(
          button,
          remoteLabel(g.p) +
            " / " +
            name(g.p) +
            " · " +
            g.bots.length +
            " Bots",
        );
      }
    }
    if (!box.children.length) small(box, "没有匹配的任务");
    paint();
  }
  const refresh = () => { draw(); void drawService(); };
  search.oninput = refresh;
  d.showModal();
  refresh();
  const timer = setInterval(refresh, 2500);
  d.onclose = () => {
    clearInterval(timer);
    d.remove();
  };
};
boot();
