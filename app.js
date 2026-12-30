import { chooseWorktreeBaseline, validWorktreeBaseline, baselineLabel } from "./worktree-baseline-ui.js";
import "./worktree-baseline-ui.css";
import { confirmOwner } from "./confirm-owner.js";
import {openRemoteInboxSettingsUI} from "./remote-inbox-settings-ui.js";
import {openRemoteIncomingDismissUI} from "./remote-incoming-dismiss-ui.js";
import {openRemoteBotCreateUI} from "./remote-bot-create-ui.js";
import {openRemoteBotProfileUI} from "./remote-bot-profile-ui.js";
import { remoteQueueMovable, remoteQueueDrop } from "./remote-queue-drag.js";
import { prepareServerOnConnect, inspectServerOnConnect, matchingOldClient, openMatchingOldClient, matchingUnpairedClient, openMatchingUnpairedClient, canResetUnpaired, serverInstallInFlight } from "./ssh-connect.js";
import { openOfficial } from "./update-ui.js";
import "./ssh-connect.css";
import { chatTimelines } from "./timeline.js";
import { createReadingPositions, captureReading, restoreReading, readingId, localReadingId, markReading } from "./reading-position.js";
import { recordTool, activity } from "./activity.js";
import { contacts, addContact } from "./contacts.js";
import { catalogIdentityChanges, applyMemberIdentityChanges, hasMemberIdentityChanges } from "./member-identity.js";
import { showChatMenu } from "./chat-menu.js";
import { botMentions, canMentionAfter, fileMention, memberAddress, mentionQuery, roomRoute } from "./room.js";
import { proposalGuide, readProposal } from "./bot-proposals.js";
import { questionGuide, attachQuestion, recoverQuestion, registerLatestQuestion, projectedReply,
  choiceText, questionState, unanswered, renderQuestion } from "./bot-questions.js";
import "./bot-questions.css";
import { installMentionEditor } from "./mention-editor.js";
import { installSlashCommands } from "./slash-commands.js";
import { imeGuard, createDraftStore } from "./composer-input.js";
import { queue, queueModels, queueEfforts, queuedEffort, queueOwners, queueRows, recoverQueues, finishQueuedRun, queueRequestKey, waitingForBot, waitingOnActivity, pendingRange, movePending } from "./chat-queue.js";
import { effortLabel, effortMap, memberEffort } from "./effort.js";
import { effortControl } from "./effort-ui.js";
import { orderedTabs, moveTab, savedChatTabs, stickyTabs } from "./tab-order.js";
import { describeDraft, draftRestorer, discardBotDrafts, removeDraftMember } from "./draft-tabs.js";
import { activeStep, approvePlan, beginStep, changeDependency, createWorkflow, currentStep, finishStep, hasWorkflow, readySteps,
  recoverWorkflow, retryWorkflowStep, stepFor, stepMember, stepPrompt, stepRequestId, verifyStepReceipt } from "./workflow-state.js";
import { workflowPanel, dependencyChoices } from "./workflow-ui.js";
import "./workflow.css";
import { tabMenu } from "./tab-menu.js";
import { installPalette } from "./command-palette.js";
import { installAttachments, stripReport } from "./attachments.js";
import "./command-palette.css";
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
import {primaryHistory} from "./primary-history.js";
import {engineControls} from "./engine-ui.js";
import {reportedFailure, failureHint} from "./engine-capabilities.js";
import { workspaceKey as key, remoteLabel, revisionChanged } from "./workspace-identity.js";
import { workspacePlan, checkAssignments, assignedActivity, projectActivities, continueActivity, saveAssignments } from "./workspace-activities.js";
import { reviewWorkspacePlan } from "./workspace-plan-ui.js";
import "./style.css";
import "./desktop-shell.css";
import "./conversation.css";
import { activityGuide, declareActivity, runningActivities, finishActivities, activityText, activityStates,
  activityTaskGuide, createActivityChat, recordActivityResult, activityView, serviceActivityItems,
  executionSummary, executionIssue } from "./bot-activities.js";
import { registerPlugin } from "./plugins.js";
import { installExtensionSettings, openExtensions } from "./extensions.js";
import { installDiagnosticsSettings, openDiagnostics } from "./diagnostics.js";
import { installMobile } from "./mobile.js";
import { installPreview } from "./preview.js";
import {openWorktrees,ensureWorktree} from "./worktree-ui.js";
import { readSchedule, scheduleGuide, scheduleCard, executionLabels, scheduledActivity } from "./schedule-proposals.js";
import "./plugins.css";
import {openMaintenanceUI} from "./maintenance-ui.js";
import "./maintenance-ui.css";
import "./task-tree.css";
import { activityRows, mountActivityCenter, mountServiceHistory } from "./activity-center.js";
import { mountActivityHeader } from "./activity-header.js";
import "./activity-center.css";
import "./schedule-ui.css";
import { sky } from "./art.js";
import { createElement as createSvg } from "lucide";
import * as icons from "./icons.js";
const $ = (s) => document.querySelector(s),
  el = (tag, parent, txt = "") => {
    let e = document.createElement(tag);
    e.textContent = txt;
    parent.append(e);
    return e;
  };
// Instantiate new glyphs once. Replacing existing SVGs on every refresh used
// to disturb focus and selection across otherwise unrelated panels.
const glyphs = new Map();
function icon(name) {
  if (!glyphs.has(name)) {
    const key = name.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase());
    glyphs.set(name, createSvg(icons[key] || icons.CircleHelp, {
      "aria-hidden": "true", "data-lucide": name, class: "lucide lucide-" + name,
    }));
  }
  return glyphs.get(name).cloneNode(true);
}
function paint() {
  for (const node of document.querySelectorAll("i[data-lucide]"))
    node.replaceWith(icon(node.dataset.lucide));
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
// Keep visual positions stable while "projects" tracks most recent use for startup.
let projectOrder = projects.slice();
const lastWorkspacePane = new WeakMap();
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
$("#project-menu").addEventListener("keydown", e => {
  if (e.key === "Escape") {
    $("#project-menu").open = false;
    $("#project-menu summary").focus();
  }
});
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
$(".welcome-emblem").append($(".wordmark svg").cloneNode(true));
$("#welcomeEngines").onclick=()=>engineUI.manage();
if(window.uwa.mac)$("#welcomeKey").textContent="⌘ P";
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
  else if (action === "palette" || action === "commands") palette.open(action === "commands" ? ">" : "");
  else if (action === "new") { setSidebar(true); $("#new").click(); }
});

let connecting = 0,activeSshAttempt=null, pendingProject;
function setPendingProject(p) {
  projectButtons.get(pendingProject)?.removeAttribute("aria-busy");
  pendingProject = p;
  projectButtons.get(p)?.setAttribute("aria-busy", "true");
}
class SshCanceled extends Error {}
function cancelSshAttempt(attempt,superseded=false){
  if(!attempt||attempt.done)return;
  // A passive startup read owns no user-selected workspace. Yield to a
  // newer selection without leaving its failure card or late toast behind.
  attempt.superseded=!!(superseded&&attempt.restoring);
  attempt.canceled=true;
  attempt.done=true;
  if(activeSshAttempt===attempt)activeSshAttempt=null;
  if(connecting===attempt.seq) {
    connecting++;
    setPendingProject();
  }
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
  setPendingProject(options.quickSwitch ? config : undefined);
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
    if(!p){
      p={...config};
      projects.unshift(p);
      projectOrder.unshift(p);
    }
    Object.assign(p,observed);
    if(p.serverSetupPending||p.serverRequired){
      remotePrimaryCatalogs.delete(remoteCatalogKey(p));
      for(const tab of tasks.filter(t=>t.p===p&&t.remoteSnapshot)){
        tab.remoteSnapshot={...tab.remoteSnapshot,serverRequired:true};tab.invalidate?.();
      }
    }
    delete p.compatibility;
    if(config.defaultWorkspace)p.defaultWorkspace=true;
    if(serviceReady && !p.target){
      try{await registerInboxDefaults(p);await ensurePrimaryGroups(p);}
      catch(error){console.error("Bot inbox workspace registration",error);}
    }
    assertActive();
    projects=[p,...projects.filter(x=>x!==p)];
    localStorage.projects=JSON.stringify(projects);
    attempt?.stage("打开项目","已确认工作区，更新 Bot 和文件面板");
    palette.invalidate();
    const previous = current !== p && lastWorkspacePane.get(p);
    show(p, previous && tasks.includes(previous) ? previous : undefined);
    panel(view, true);
    if(p.target){
      if(serverResult)updateServer(p,serverEndpointKey(p),serverResult);
      else void checkRemoteServer(p);
    }
    if(promptFingerprint&&!p.serverRequired&&p.binding?.nodeId){
      setTimeout(()=>{if(current===p&&!$("dialog").open&&!document.querySelector("dialog[open]"))verifyRemoteServer(p);},0);
    }
    ok=true;return p;
  }catch(error){
    if(error instanceof SshCanceled||seq!==connecting){if(attempt?.canceled&&!attempt.superseded)notice(error.message);return;}
    attempt?.finish(false,error.message||String(error));throw error;
  }finally{
    if(seq===connecting)setPendingProject();
    if(attempt&&!attempt.done)attempt.finish(ok);
  }
}

function sidebar() {
  const list = $("#projects");
  if (!current) $("#openTabs").replaceChildren();
  list.replaceChildren();
  const mod = window.uwa.mac ? "Meta" : "Control";
  list.setAttribute("aria-keyshortcuts", mod+"+Shift+ArrowLeft "+mod+"+Shift+ArrowRight");
  $("#defaultWorkspace").hidden = projects.some((p) => p.defaultWorkspace);
  $("#project-menu summary").title = "切换工作空间 · " + projectSwitchHint();
  for (const p of projectOrder) {
    const line = row(list,"workspace-row");
    const b = btn(line, p.target ? "monitor" : "folder", name(p), () => {
      if (p === current && !pendingProject) {
        // Explicitly reopening a workspace can confirm a changed Git baseline.
        return connect(p,p.target?{interactive:true,autoServer:!p.sshCompatibility}:{}).catch(notice);
      }
      return switchProject(p);
    });
    projectButtons.set(p,b);
    b.className = "workspace-open" + (p === current ? " selected" : "");
    b.setAttribute("aria-current",String(p === current));
    if (p === pendingProject) b.setAttribute("aria-busy","true");
    b.title = remoteLabel(p) + " · " + p.root;
    if (!p.defaultWorkspace) small(b.querySelector("u"), b.title).className = "directoryLabel";
    const status = el("button",line);
    status.className = "project-activity";
    el("span",status).className = "project-activity-count";
    status.setAttribute("aria-haspopup","dialog");
    status.onclick = () => openActivityCenter(p);
    updateProjectBadge(p,status);
    const remove = btn(line,"x","",() => {
      if (p === pendingProject) return notice("正在切换到此项目，请稍后再移除");
      if (tasks.some((t) => t.p === p))
        return notice("请先关闭此项目下的会话和文件");
      if (p === current) return notice("请先切换到其他项目");
      projects = projects.filter((x) => x !== p);
      projectOrder = projectOrder.filter(x => x !== p);
      localStorage.projects = JSON.stringify(projects);
      sidebar();
      if(current) records(current);
    });
    remove.className = "workspace-remove";
    remove.title = "移除工作空间 · " + name(p);
    remove.setAttribute("aria-label",remove.title);
  }
  if (current) drawTabs(current);
  paint();
}
const projectButtons = new WeakMap();
let projectActivity = new Map();
function updateProjectBadge(p, badge) {
  const counts = projectActivity.get(key(p));
  badge.hidden = !counts;
  if (!counts) return;
  const states = [["attention","待处理"], ["running","进行中"], ["queued","排队中"]];
  const visible = states.filter(([state]) => counts[state]);
  const [state] = visible[0];
  const text = counts[state] > 99 ? "99+" : String(counts[state]);
  const count = badge.querySelector(".project-activity-count");
  if (count.textContent !== text) count.textContent = text;
  badge.dataset.state = state;
  const summary = visible.map(([id,title]) => counts[id] + " 项" + title).join("，");
  badge.title = [name(p), remoteLabel(p), p.root, summary].join(" · ");
  badge.setAttribute("aria-label", "查看工作空间活动 · " + badge.title);
}
function projectSwitchHint() {
  return window.uwa.mac ? "⌘ ⇧ ← / → 切换工作空间" : "Ctrl + Shift + ← / → 切换工作空间";
}
function switchProject(p, keyboard = false) {
  if (!projects.includes(p) || pendingProject === p) return;
  if (p === current) {
    if (pendingProject) {
      if (activeSshAttempt) cancelSshAttempt(activeSshAttempt);
      else connecting++;
      setPendingProject();
    }
    return;
  }
  // Cycling past a saved SSH workspace must never initiate server installation.
  const options = keyboard ? {restore:true} : {interactive:true, autoServer:!p.sshCompatibility};
  return connect(p, {...options, quickSwitch:true}).catch(notice);
}
function cycleProject(e) {
  if (e.defaultPrevented || e.repeat || e.isComposing || e.keyCode === 229 ||
      (window.uwa.mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) ||
      e.target.isContentEditable || e.target.closest?.("input, textarea, select, .ace_editor, .terminal, [role=textbox]")) return;
  const index = projectOrder.indexOf(pendingProject || current);
  if (projectOrder.length < 2 || index < 0) return;
  e.preventDefault();
  const offset = e.key === "ArrowLeft" ? -1 : 1;
  switchProject(projectOrder[(index + offset + projectOrder.length) % projectOrder.length], true);
}
function show(p, t) {
  if (!p) return;
  const switching = current !== p;
  if (switching && current) {
    if (!current.target && (active?.ed || active?.icon === "terminal")) lastWorkspacePane.set(current, active);
    else lastWorkspacePane.delete(current);
  }
  // Capture the outgoing DOM scope before changing pane visibility or selection.
  readingPositions.rememberBoard(board);
  document.body.classList.remove("starting");
  current = p;
  active = t;
  if (window.uwa.preview) preview.sync(p);
  else $("#forward").hidden = !p.target;
  $("#schedules").hidden=!!p.target;
  mention = false;
  for (let s of $("#panes").children) s.hidden = s !== (t?.node || $("#team"));
  $("#chatTools").replaceChildren();
  // The shared composer and chat selection must follow the workspace even
  // when returning directly to an editor or terminal.
  if (!t || switching) teamView(p, false);
  else records(p);
  if (t && switching) $("#chatTools").replaceChildren();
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
  const usedAvatars = new Set(list.map(b=>b.avatar));
  let avatar = Array.from({length:9},(_,i)=>(index+i)%9).find(i=>!usedAvatars.has(i)) ?? index%9;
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
      if (engine === "auto") engine = current.agents[0] || "opencode";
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
let deferredPanel = false;
$("#side").onclick = () => {
  const hidden = document.body.classList.toggle("rightOff");
  if (!hidden && deferredPanel) void panel();
};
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
const preview=installPreview({
  task,project:()=>current,ensureWorkspace,notice,active:()=>active,
  redraw:()=>{if(current){drawTabs(current);paint();}},
  draftTargets:p=>previewTargets(p).map(({id,label,detail,kind,preferred})=>({id,label,detail,kind,preferred})),
  appendDraft(p,id,payload) {
    const target=previewTargets(p).find(item=>item.id===id);
    if(!target)throw Error("已切换项目或目标会话不可用，请重新选择");
    files.checkPreview(p,id,payload);
    if (target.tab) activateTab(p,target.tab);
    else openChat(p,target.g,target.b);
    if(brief.dataset.context!==id)throw Error("会话已变化，请重新选择");
    files.appendPreview(p,id,payload);
  },
});
function previewTargets(p) {
  if(!p || current!==p || p.target || !window.uwa.attachments)return [];
  const selected=lastTabs.get(key(p)),targets=[];
  const people=new Map(profiles().filter(b=>!b.remote).map(b=>[b.id,b]));
  const tabs=tabsFor(p);
  for(const tab of tabs) {
    if(tab.group || tab.mode!=="solo" || tab.profile && !people.has(tab.profile.id) ||
        pendingNewChats.has(tab.id) || files.pending(tab.id))continue;
    targets.push({tab,id:tab.id,label:tab.profile?.name||legacyNames[tab.agent],kind:"solo",
      detail:draftTitle(tab),preferred:selected===tab});
  }
  for(const g of projectGroups(p)){
    if(g.closed || !["room","solo"].includes(g.mode) || admissions.has(g.id) ||
        (g.profile && !people.has(g.profile.id)))continue;
    const tab=tabs.find(t=>t.group===g);
    const members=g.mode==="room"?roomMembers(g):g.bots;
    const b=members.find(member=>member.id===tab?.focus)||members[0];
    if(!b || files.pending(draftKeyFor(g,b)))continue;
    targets.push({g,b,id:draftKeyFor(g,b),label:g.teamName||g.profile?.name||b.name,
      detail:g.title?.slice(0,90),kind:g.mode,preferred:selected?.group===g});
  }
  return targets.sort((a,b)=>Number(b.preferred)-Number(a.preferred));
}
preferences(() => tasks);
installExtensionSettings({project:()=>current,paint});
installDiagnosticsSettings({project:()=>current,paint,openActivity:taskId=>{
  $("#inbox").click();
  const search=$(".execution-inbox[open] > input");
  if(taskId && search) {
    search.value=taskId;
    search.dispatchEvent(new Event("input"));
  }
}});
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
  t.close = () => closeTabs(t.p,[t]);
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
  try {
    const {mountTerminal}=await import("./terminal.js");
    if(!tasks.includes(t))return;
    mountTerminal(t,{cli,prompt,forward,verify,terminalTheme,confirmOwner,notice,
      preview:window.uwa.preview && !t.p.target ? port=>{
        if(active!==t || current!==t.p || !Number.isInteger(port) || port<1 || port>65535)return;
        return preview.open("http://127.0.0.1:"+port);
      }:null});
    if (active===t)t.focus();
  } catch(error) {
    if(tasks.includes(t)) {
      await t.close();
      notice(error);
    }
  }
}
if (!window.uwa.preview) $("#forward").onclick = () =>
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
function worktreeManager(){
  return openWorktrees({project:()=>current,groups:projectGroups,api,busy,connect,
    showTask:(p,g,b)=>showCommandResult(p,g,b),notice});
}
async function openFile(path, line, column=1) {
  let p = current;
  if (!p.target && (/^[A-Za-z]:[\\/]/.test(p.root) || p.root.startsWith("\\\\")))
    path = path.replaceAll("\\","/");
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
    const [file, { default: ace }] = await Promise.all([
      api(opened, "read", { path }), import("./editor.js"),
    ]);
    if (current !== p) return;
    // Another click may have opened the same file during the first load.
    if (tasks.some(other => other.p === p && other.path === path)) return openFile(path, line, column);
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
      } catch (err) {
        if (!String(err.message).includes("文件已在外部修改")) throw err;
        const disk = await api(opened,"read",{path});
        const dialog = el("dialog",document.body);
        dialog.className="patch";
        el("h3",dialog,"文件已在外部修改");
        small(dialog,path+" · 以下是磁盘上的最新内容。你的编辑仍保留在标签里。");
        el("pre",dialog,disk.body);
        const buttons=row(dialog);
        btn(buttons,"x","保留编辑",()=>dialog.close());
        btn(buttons,"refresh-cw","重新载入",async()=>{
          if (!await confirmOwner("放弃本地未保存的编辑，载入磁盘版本？") || !tasks.includes(t))return;
          ed.setValue(disk.body,-1);file.version=disk.version;t.dirty=false;sidebar();dialog.close();
        });
        btn(buttons,"save","保存我的版本",async()=>{
          if (!await confirmOwner("确认以编辑器中的内容覆盖上方磁盘版本？") || !tasks.includes(t))return;
          file.version=disk.version;dialog.close();await t.save();
        }).className="primary";
        dialog.onclose=()=>dialog.remove();
        dialog.showModal();
      } finally {
        t.busy = false;
      }
    };
    btn(t.bar, "save", "保存", t.save);
    paint();
  }
  show(p, t);
  if (line) t.ed.gotoLine(line, column-1, true);
}
async function directory(p, parent, base = "", depth = 0) {
  const entries=await api(p,"list",{path:base});
  if (current!==p || !parent.isConnected) return;
  let next=0;
  function page() {
  const until=Math.min(next+150,entries.length);
  const fragment=document.createDocumentFragment();
  while (next<until) {
    const [key, folder] = entries[next++];
    let path = base + key,
      child;
    let b = btn(
      fragment,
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
  if(next<entries.length) {
    const more=btn(fragment,"chevron-down","显示更多 · 还有 "+(entries.length-next)+" 项",()=>{
      more.remove();page();
    });
    more.className="more-files";
    more.style.paddingLeft = 8 + depth * 13 + "px";
  }
  parent.append(fragment);
  }
  page();
}
let cancelContentSearch;
async function panel(tab = view, allowDeferral = false) {
  if (!current) return;
  if (tab === "git" && !gitPlugin.enabled) return;
  cancelContentSearch?.();
  cancelContentSearch=undefined;
  deferredPanel=allowDeferral && document.body.classList.contains("rightOff");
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
            palette.invalidate();
            panel();
            if (!folder) await openFile(path);
          },
        ),
      ).title = folder ? "新建目录" : "新建文件";
    btn(tools, "refresh-cw", "", () => {palette.invalidate();return panel();}).title = "刷新";
    paint();
    if (!deferredPanel) await directory(p, container);
  } else if (tab === "find") {
    let input = el("input", tools);
    input.placeholder = "全文搜索，回车确认";
    if(!deferredPanel)input.focus();
    const guard=imeGuard(input);
    const channel="content:"+uid();
    let request=0,running=false;
    cancelContentSearch=()=>{
      request++;
      if(running)void api(p,"cancelSearch",{channel}).catch(()=>{});
      running=false;
    };
    input.oninput=()=>{cancelContentSearch();container.replaceChildren();};
    input.onkeydown = async (e) => {
      if (guard.blocks(e))return;
      if(e.key==="Escape"){cancelContentSearch();container.replaceChildren();return;}
      if (e.key !== "Enter" || !input.value) return;
      const seq=++request;
      running=true;
      container.textContent = "搜索中…";
      let hits;
      try {hits = await api(p, "search", { query: input.value,channel });}
      catch(error){if(request===seq && revision===id)container.textContent=error.message;return;}
      finally{if(request===seq)running=false;}
      if (request!==seq || revision!==id || current!==p) return;
      container.textContent = hits.length + " 条结果（最多 100）";
      for (let [path, line, text] of hits)
        btn(container, "file", path + ":" + line + " " + text, () =>
          openFile(path, line),
        ).title = text;
      paint();
    };
  } else {
    if (deferredPanel) return;
    btn(tools, "refresh-cw", "", () => panel());
    const worktreeList=btn(tools,"git-fork","",worktreeManager);
    worktreeList.title="工作树管理";
    worktreeList.setAttribute("aria-label",worktreeList.title);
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
  if (e.shiftKey && !e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) {
    cycleProject(e);
    return;
  }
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
      files.pending() || files.storageFailed || failedTabWrites.size || pendingNewChats.size ||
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
    void serviceRequest("schedule.wake").catch(err=>notice("定时任务后台不可用 · "+err.message));
  } catch (error) {
    notice("Service API 暂不可用：" + error.message);
  }
  const requested=serviceReady && await window.uwa.initialTask?.().catch(()=>({unavailable:true}));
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
    if(requested){
      if(requested.unavailable) {
        welcome();
        notice("找不到这条本机主会话记录，请核对任务 ID 和工作区");
        return;
      }
      const opening=connect({root:requested.root});
      bootOwner=connecting;
      const project=await opening;
      if(project && current===project)await openServiceRecord(requested,{handoff:true});
      return;
    }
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
function projectGroups(p) {
  const id=key(p),people=profiles(),all=new Set(people.map(b=>b.id));
  const local=new Set(people.filter(b=>!b.remote).map(b=>b.id));
  return groups.filter(g=>key(g.p)===id && !archived(g,g.mode==="room"?local:all) &&
    (!g.primary || primaryRegistry.get(id+":"+g.profile?.id)===g.id));
}
const engines = {
  codex: "Codex",
  claude: "Claude Code",
  gemini: "Gemini",
  opencode: "OpenCode",
};
const engineUI=engineControls({
  project:()=>current,api,icon,notice,
  busy:(p,id)=>groups.some(g=>g.p.target===p.target && g.bots.some(b=>b.agent===id && (busy(b)||b.pendingRun))) ||
    (!p.target && [...primaryActiveTasks,...inboxActiveTasks].some(task=>task.agent===id)),
  changed(p,before){
    if(!current || key(current)!==key(p))return;
    current.agents=p.agents;
    localStorage.projects=JSON.stringify(projects);
    if(before?.join()!==p.agents.join())teamView(current,true,true);
  }
});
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
  if(text)small(status,text);
  return status;
}
function updateElapsed(node){
  const seconds=Math.max(0,Math.floor((now()-Number(node.dataset.started))/1000));
  node.textContent=Math.floor(seconds/60)+":"+String(seconds%60).padStart(2,"0");
}
async function copyWorkspacePath(path, button) {
  try {
    if (!path || !navigator.clipboard?.writeText) throw Error("clipboard unavailable");
    await navigator.clipboard.writeText(path);
    button?.classList.add("copied");
    if (button) {
      button.dataset.copyState = "copied";
      setTimeout(() => { button.classList.remove("copied"); delete button.dataset.copyState; }, 1600);
    }
    notice("工作目录已复制");
  } catch {
    button?.classList.add("copy-failed");
    if (button) {
      button.dataset.copyState = "failed";
      setTimeout(() => { button.classList.remove("copy-failed"); delete button.dataset.copyState; }, 2200);
    }
    notice("无法复制工作目录，请检查剪贴板权限或手动查看完整路径");
  }
}
setInterval(()=>{
  if(!document.hidden)for(const clock of document.querySelectorAll(".run-clock"))updateElapsed(clock);
},1000);
function progressTrail(parent,task,key,expanded=false) {
  const history=task.progressHistory || [];
  const summary=executionSummary(task);
  const issue=executionIssue(task);
  if(!summary && !issue)return;
  const container=el("div",parent);
  container.className="progress-trail";
  if(issue) {
    const warning=row(container,"trail-warning");
    warning.append(icon("circle-alert"),issue);
  }
  if(!summary)return container;
  const node=el(history.length?"details":"div",container);
  const head=el(history.length?"summary":"div",node);
  head.className="trail-heading";
  head.append(icon("activity"),summary);
  if(!history.length)return container;
  node.dataset.trail=key;
  node.open=expanded;
  head.append(icon("chevron-down"));
  const list=el("ol",node);
  for(const item of history) {
    const li=el("li",list);
    const date=new Date(item.time);
    if(Number.isFinite(date.getTime())) {
      const time=el("time",li,date.toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false}));
      time.title=date.toLocaleString();
      time.dateTime=date.toISOString();
    }
    el("span",li,item.text);
  }
  return container;
}
function runProgress(parent,project,task,owner){
  const box=el("section",parent);
  box.className="run-progress";
  const line=processingStatus(box,executionIssue(task)||task.progress);
  const clock=el("time",line);
  clock.className="run-clock";
  clock.setAttribute("aria-live","off");
  clock.dataset.started=task.started || now();
  updateElapsed(clock);
  if(owner)small(line,owner);
  const meta=row(box,"run-meta");
  const path=project.root;
  const displayPath=project.target ? remoteLabel(project)+" · "+path : path;
  const location=el("button",meta);
  location.type="button";
  location.className="run-location";
  location.setAttribute("aria-label","复制工作目录："+path);
  location.title="复制工作目录\n"+displayPath;
  location.append(icon("folder"));
  const pathLabel=el("bdi",location,displayPath);
  pathLabel.className="run-location-path";
  pathLabel.dir="ltr";
  location.append(icon("copy"));
  location.addEventListener("click",()=>void copyWorkspacePath(path,location));
  const engine=[engines[task.agent],task.model,task.effort].filter(Boolean).join(" · ");
  if(engine)el("span",meta,engine).title=engine;
  if(task.lastTool){
    const tool=el("span",meta);
    tool.title="最近调用 · "+task.lastTool;
    tool.append(icon("terminal"),task.lastTool);
  }
  if(task.progressHistory?.length>1)progressTrail(box,{...task,connection:null},"live-"+task.started);
  return box;
}
function liveProgress(log,b,group,owner){
  const token=runs.get(b.id);
  if(!token || !group)return;
  const status=runProgress(log,{...group.p,...b.work},{
    ...token.settings,started:b.started,agent:b.agent,progress:token.progress,lastTool:token.lastTool,
    progressHistory:token.user?.progressHistory,connection:token.connection,
  },owner);
  status.classList.add("processing-status-slot");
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
    const recoveredWorkflow=recoverWorkflow(g);
    const recoveredQuestion=recoverQuestion(g,uid);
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
    if (legacy || recoveredQueue || recoveredWorkflow || recoveredQuestion) saveGroup(g);
  }
}
// Persist the group and all member cursors atomically. A checkpoint is shared
// by parallel streams, and superseded by any immediate save (e.g. end of run).
const streamCheckpoints = new Map();
function checkpointStream(g) {
  if (!streamCheckpoints.has(g))
    streamCheckpoints.set(g, setTimeout(() => {
      streamCheckpoints.delete(g);
      saveGroup(g);
    }, 200));
}
window.addEventListener("pagehide", () => {
  for (const g of streamCheckpoints.keys()) saveGroup(g);
});
// A running project can finish while a follow-up is being committed.
// Serialize its checkpoints after the batch, including on transaction abort.
const assignmentWrites=new WeakMap();
async function persistGroup(g, create = false) {
  if(assignmentWrites.has(g))await assignmentWrites.get(g);
  if(!create && !groups.includes(g))throw Error("会话已删除");
  clearTimeout(streamCheckpoints.get(g));
  streamCheckpoints.delete(g);
  const database = await openDb();
  if(assignmentWrites.has(g))await assignmentWrites.get(g);
  return new Promise((resolve,reject)=>{
    const tx=database.transaction("tasks","readwrite");
    tx.oncomplete=resolve;
    tx.onabort=()=>reject(Error(tx.error?.name === "ConstraintError" ? "活动已在其他窗口打开，请刷新" : "保存失败，请检查本地磁盘空间"));
    const store=tx.objectStore("tasks");
    if (create) store.add(g);
    else store.put(g);
  });
}
function saveGroup(g) {
  if(!groups.includes(g))return;
  void persistGroup(g).catch(notice);
}
const chatTabs = new Map();
const lastTabs = new Map();
const tabOrders=new Map(),restoredTabProjects=new Set();
const failedTabWrites=new Set(),pendingNewChats=new Set(),draftButtons=new WeakMap(),draftThreads=new WeakMap();
let chatTab,tabDrag=null,tabDragClick=null;
function restoreChatTabs(p){
  const id=key(p);if(!serviceReady||restoredTabProjects.has(id))return;
  restoredTabProjects.add(id);
  const saved=savedChatTabs(localStorage["uwa.open-tabs:"+id],projectGroups(p),draftRestorer({
    workspace:id,profiles:profiles(),engines,head:p.head,hasContent:id=>!!drafts.get(id)||files.hasDraft(id)
  }));
  const chats=tabsFor(p),existing=chats.slice();
  const restored=saved.tabs.map(({group,focus,draft})=>draft || existing.find(t=>t.group===group)||{
    id:uid(),group,focus,mode:group.mode,agent:group.bots.find(b=>b.id===focus)?.agent||group.bots[0]?.agent,
    roster:group.bots.map(({name,agent,model,color,memory,role,avatar,profileId})=>({name,agent,model,color,memory,role,avatar,profileId})),isolated:!!group.isolate
  });
  chats.splice(0,chats.length,...orderedTabs(restored,[...restored,...existing]));
  if(!lastTabs.has(id)){
    const selected=restored.find(t=>(t.group?.id||t.id)===saved.active)||restored.at(-1);
    if(selected)lastTabs.set(id,selected);
  }
}
function liveTabOrder(p){
  const id=key(p),live=[...tabsFor(p),...tasks.filter(t=>t.p===p)];
  const ordered=orderedTabs(tabOrders.get(id)||[],live);tabOrders.set(id,ordered);return ordered;
}
function persistTabOrder(p,entries){
  const id=key(p);if(!restoredTabProjects.has(id))return;
  const selected=lastTabs.get(id),active=selected?.group?.id||selected?.id;
  try{
    const tabs=[], people=new Set(profiles().map(b=>b.id)), known=new Set(groups);
    for(const tab of entries) {
      if(tab.group && known.has(tab.group) && !archived(tab.group,tab.group.mode==="room"?undefined:people))
        tabs.push({id:tab.group.id,focus:tab.focus});
      else if (!tab.group && !tab.node) {
        const draft=describeDraft(tab,id);
        if(draft)tabs.push(draft);
      }
    }
    const storageKey="uwa.open-tabs:"+id,encoded=JSON.stringify({tabs,active:tabs.some(t=>t.id===active)?active:null});
    if(localStorage[storageKey]!==encoded)localStorage[storageKey]=encoded;
    failedTabWrites.delete(id);
  } catch {
    if(!failedTabWrites.has(id))notice("标签与草稿暂时无法保存，退出前请检查本机存储空间");
    failedTabWrites.add(id);
  }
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
  const text = brief.dataset.context === t.id ? slash.draftText : drafts.get(t.id);
  return text?.trim().slice(0, 45) || (files.hasDraft(t.id)?"待发送附件":t.profile?"新任务":"新会话");
}
function updateDraftTitle(t) {
  if (!t || t.group || t.node || t.mode!=="solo") return;
  const title=draftTitle(t),label=(t.profile?.name || legacyNames[t.agent])+" · "+title;
  const tab=draftButtons.get(t);
  if (tab?.isConnected && tab.title!==label) {
    tab.title=label;
    tab.querySelector("u").textContent=label.slice(0,60);
    tab.setAttribute("aria-label",label);
    tab.nextElementSibling?.setAttribute("aria-label","关闭 "+label.slice(0,32));
  }
  const thread=draftThreads.get(t);
  if(thread?.isConnected && thread.title!==title) {
    thread.title=title;
    thread.querySelector("u").textContent=title;
    thread.nextElementSibling?.setAttribute("aria-label","删除任务 "+title.slice(0,40));
  }
}
const tabFocusIds = new WeakMap();
const tabSlots = stickyTabs($("#openTabs"));
function tabRisk(t) {
  if (t.running) return "结束终端进程";
  if (t.dirty || t.memoryDirty) return "放弃未保存的修改";
  if (!t.node && !t.group && ((brief.dataset.context === t.id ? brief.value : drafts.get(t.id)) || files.hasDraft(t.id)))
    return "放弃未发送的草稿";
  if(!t.node && !t.group && t.mode!=="solo" && t.roster?.length)return "放弃未派发的团队分工";
}
// Resolve every target and ask once before changing anything. Keep a stable
// set of tab objects even if background work refreshes the strip mid-prompt.
async function closeTabs(p, targets, pointer) {
  const order = liveTabOrder(p);
  const closing = new Set(targets);
  if (!closing.size || targets.some(t => !order.includes(t))) return;
  const saving=t=>t.memoryBusy || t.busy || pendingNewChats.has(t.id) || (t.group && admissions.has(t.group.id)) ||
    (!t.node && (t.group ? t.group.bots.some(b=>files.pending(draftKeyFor(t.group,b))) : files.pending(t.id)));
  if (targets.some(saving)) return notice("正在保存，请稍候再关闭");
  const risks = targets.map(tabRisk);
  if (risks.some(Boolean)) {
    tabSlots.release(false);
    const list = targets.flatMap((t,i) => risks[i] ? [(t.path || t.label || draftTitle(t)) + " · " + risks[i]] : []);
    const question = targets.length === 1
      ? risks[0] + "？"
      : "关闭 " + targets.length + " 个标签？\n" + list.join("\n") + "\n已发送的对话和后台 Bot 任务会保留。";
    if (!await confirmOwner(question)) return;
    const live = liveTabOrder(p);
    if (targets.some((t,i)=>!live.includes(t) || saving(t) || (tabRisk(t) && risks[i] !== tabRisk(t))))
      return notice("标签状态已变化，请重新确认");
  } else if (pointer && current === p) tabSlots.capture(order.indexOf(targets[0]));
  else tabSlots.release(false);
  const selected = active || chatTab;
  const selectedIndex = order.indexOf(selected);
  const chats = tabsFor(p);
  for (const t of closing) {
    if (t.node) {
      if (lastWorkspacePane.get(p) === t) lastWorkspacePane.delete(p);
      t.dispose?.();
      t.node.remove();
    } else {
      chats.splice(chats.indexOf(t),1);
      if (!t.group) {
        drafts.delete(t.id);
        files.clear(t.id);
        if (brief.dataset.context === t.id) { brief.value = ""; brief.dataset.context = ""; }
      }
      if (lastTabs.get(key(p)) === t) lastTabs.delete(key(p));
      if (chatTab === t) { chatTab = null; selectedGroup = focusBot = null; }
    }
  }
  tasks = tasks.filter(t => !closing.has(t));
  const remaining = liveTabOrder(p);
  persistTabOrder(p,remaining);
  if (current !== p) return;
  if (!closing.has(selected)) { records(p); sidebar(); return; }
  const next = order.slice(selectedIndex+1).find(t=>!closing.has(t)) || remaining.at(-1);
  if (next) activateTab(p,next);
  else emptyChat();
}
function drawTabs(p) {
  const strip = $("#openTabs");
  const focusKey = strip.contains(document.activeElement) ? document.activeElement.dataset.tabKey : null;
  strip.replaceChildren();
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
      t.icon || (t.group?.activityOrigin && "activity") ||
        ((t.group?.mode || t.mode) === "solo" && "message-circle") ||
        "users",
      title.slice(0, 60),
      () => {if(!tabDrag&&!tabDragClick)activateTab(p,t);},
    );
    tab.title = t.path || title;
    if(!t.group&&!t.node)draftButtons.set(t,tab);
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
    wrap.oncontextmenu = event => tabMenu(event,tab,entries,t,
      items=>{ if (current === p) void closeTabs(p,items); },icon);
    wrap.onauxclick = event => {
      if (event.button === 1) { event.preventDefault(); void closeTabs(p,[t],true); }
    };
    wrap.onmousedown = event => { if (event.button === 1) event.preventDefault(); };
    const close = btn(wrap, "x", "", e => closeTabs(p,[t], e.detail > 0));
    close.title = "关闭标签";
    close.dataset.tabKey = tabKey + ":close";
    close.className = "tab-close";
    close.setAttribute("aria-label", "关闭 " + title.slice(0, 32));
  }
  const focused=focusKey&&[...strip.querySelectorAll("[data-tab-key]")].find(button => button.dataset.tabKey===focusKey);
  focused?.focus({preventScroll:true});
  if (!tabSlots.apply()) revealActiveTab();
}
const tabStrip=$("#openTabs");
function revealActiveTab(){
  if(tabStrip.classList.contains("closing-tabs") || tabStrip.scrollWidth<=tabStrip.clientWidth)return;
  const target=tabStrip.querySelector(".tabItem:focus-within") || tabStrip.querySelector(".current");
  target?.scrollIntoView({block:"nearest",inline:"nearest"});
}
window.addEventListener("resize",revealActiveTab);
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
function botIdentity({ id, name, avatar, color, role, memory }) {
  return { profileId: id, name, avatar, color, role, memory };
}
function teamMember(p, profile) {
  if (profile.remote) throw Error("远端代理只能通过委派执行任务");
  return {
    ...botIdentity(profile),
    agent: profile.agent,
    model: defaultModel(p, profile),
    role: profile.role || "根据任务说明独立完成工作。",
  };
}
function botDefaults(parent, p, profile, dirty = () => {}) {
  const pair = el("div", parent);
  pair.className = "bot-defaults";
  const choices = Object.entries(engines);
  if (!p) choices.unshift(["auto", "自动选择"]);
  const initial = profile?.agent ?? (!p ? "auto"
    : p.agents.includes(preferred(p)) ? preferred(p) : p.agents[0] || "opencode");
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
  const hint=el("div",parent);
  hint.className="engine-offer-slot";
  engineUI.bind(engine,p,{hint});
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
function syncPrimaryIdentity(group, next) {
  const bot = group.bots[0];
  if (bot.profileId && bot.profileId !== next.id) throw Error("主会话成员身份不匹配");
  // Identity follows the registered Bot, but an existing conversation owns
  // its provider session and any explicitly selected harness or model.
  const patch = botIdentity(next);
  const previous = group.profile;
  if (!bot.log.length && !bot.harnessModels && !bot.modelSelected && !harnessLocked(group, bot) &&
      !primaryViews.get(group.id)?.turns?.length && bot.agent === previous.agent &&
      bot.model === defaultModel(group.p, previous)) {
    patch.agent = next.agent;
    patch.model = defaultModel(group.p, next);
  }
  if (Object.keys(patch).every(k => bot[k] === patch[k]) &&
      JSON.stringify(previous) === JSON.stringify(next)) return false;
  group.profile = { ...next };
  Object.assign(bot, patch);
  return true;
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
    if (syncPrimaryIdentity(group, next)) saveGroup(group);
  }
}
async function syncMemberIdentities(previous, catalog, migrate) {
  const changes = catalogIdentityChanges(previous, catalog, migrate);
  if (!changes.size) return;
  const modified = groups.filter(g => hasMemberIdentityChanges(g, changes));
  if (!modified.length) return;
  // Update the stored identity fields in place, not a whole in-memory chat
  // snapshot. Rendering and queue recovery may materialize default fields
  // in memory; catalog edits must not persist unrelated changes or replace
  // a concurrently saved transcript, queue or provider context.
  const database = await openDb();
  await new Promise((resolve, reject) => {
    const tx = database.transaction("tasks", "readwrite");
    tx.oncomplete = resolve;
    tx.onabort = () => reject(Error("保存 Bot 身份变更失败，请检查本地磁盘空间"));
    const store = tx.objectStore("tasks");
    for (const g of modified) {
      const read = store.get(g.id);
      read.onsuccess = () => {
        if (read.result && applyMemberIdentityChanges(read.result, changes))
          store.put(read.result);
      };
    }
  });
  for (const g of modified)
    if (groups.includes(g)) applyMemberIdentityChanges(g, changes);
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
  if(canBindInbox) {
    const links = document.createElement("div");
    links.className="bot-settings-links";
    hint.after(links);
    btn(links,"book-open","个人记忆",()=>{
      const target=t.surface.querySelector(".memoryEditor");
      target?.scrollIntoView({block:"start"});
    }).type="button";
    btn(links,"blocks","Skills 和 MCP",()=>openExtensions({botId:profile.id})).type="button";
    btn(links,"calendar-clock","定时任务",()=>manageSchedules({botId:profile.id})).type="button";
  }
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
    const discard=slot=>{drafts.delete(slot);files.clear(slot);};
    discardBotDrafts(localStorage,id,discard);
    for(const g of groups.filter(owns))for(const member of g.bots)discard(draftKeyFor(g,member));
    for (const [k, tabs] of chatTabs) {
      if (removed(lastTabs.get(k))) lastTabs.delete(k);
      for (const tab of tabs) if (!tab.group && tab.mode!=="solo") removeDraftMember(tab.roster,id);
      for (const tab of tabs.filter(removed)) {
        drafts.delete(tab.id);
        files.clear(tab.id);
        tabs.splice(tabs.indexOf(tab), 1);
      }
    }
    if (removed(chatTab) || owns(selectedGroup)) {
      brief.value = "";
      brief.dataset.context = "";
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
    "」。删除其私聊草稿和定时计划，并从待派发的团队中移除该成员及其依赖。保留团队草稿、历史记录、项目文件和已派发的任务。",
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
function roomMembers(g, ids = new Set(profiles().filter(p => !p.remote).map(p => p.id))) {
  const members = g.bots.filter(b => !b.leftRoom && (!b.profileId || ids.has(b.profileId)));
  const lead = members.findIndex(b => b.id === g.roomLead);
  if (lead > 0) members.unshift(...members.splice(lead, 1));
  return members;
}
function archived(g, ids) {
  return (
    (g.mode === "solo" &&
      g.profile &&
      !(ids ? ids.has(g.profile.id) : profiles().some((b) => b.id === g.profile.id))) ||
    (g.mode === "room" && !roomMembers(g, ids).length)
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
  const changed = JSON.stringify(old) !== json;
  if (changed) await syncMemberIdentities(old, next, migrate);
  if (!changed) return false;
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
    const primary=await serviceRequest("primary.ensure",{botId:profile.id,root:p.root,checkTurns:true});
    let g=groups.find(x=>x.id===primary.id);
    if((primary.root!=null && primary.root!==p.root) || (primary.botId!=null && primary.botId!==profile.id) ||
       (g && (!g.primary || g.profile?.id!==profile.id || g.primaryNode!==primary.nodeId || key(g.p)!==key(p))))
      throw Error("主会话身份不匹配");
    if(!g){
      g={id:primary.id,primary:true,primaryNode:primary.nodeId,mode:"solo",title:"主会话",profile:{...profile},
        p:{...p},time:now(),bots:[{id:primary.id,...botIdentity(profile),agent:profile.agent,model:defaultModel(p,profile),log:[]}]};
      groups.push(g);
      try{await persistGroup(g);}catch(e){groups.splice(groups.indexOf(g),1);throw e;}
    }
    const latest = profiles().find(b => b.id === profile.id);
    if (!latest || latest.remote) throw Error("此 Bot 已不可用");
    if (syncPrimaryIdentity(g, latest)) await persistGroup(g);
    primaryRegistry.set(id,g.id);
    if(primary.hasTurns && !primaryViews.has(g.id))void refreshPrimary(g).catch(console.error);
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
    if (current !== p) return;
    if(!g)return notice("远程主会话尚未支持；请使用已有的隔离任务入口");
    openChat(p,g,g.bots[0]);
  }catch(e){notice(e);}
}
const {views:primaryViews,refresh:refreshPrimary,page:primaryPage}=primaryHistory({
  localIds:localTurnIds,read:serviceRequest,
  changed(g){
    if(registerLatestQuestion(g,primaryViews.get(g.id).turns))refresh(g);
    else {
      if(live(g)){renderLog(g.bots[0]);refreshActivityBar(g);}
      if(current){records(current);paint();}
    }
    syncActivityChat(g);
  }
});
function serviceActivities(g) {
  const turns=g?.primary && primaryViews.get(g.id)?.turns;
  if(!turns?.length)return [];
  const cached=serviceActivityCache.get(g);
  const dismissed=g.dismissedActivities?.length || 0;
  if(cached?.turns===turns && cached.dismissed===dismissed && cached.local===g.activities)return cached.items;
  const items=serviceActivityItems(g,turns);
  serviceActivityCache.set(g,{turns,dismissed,items,local:g.activities});
  return items;
}
const serviceActivityCache=new WeakMap();
function activityItems(g) {
  const run=runs.get(g.bots[0].id);
  if(!run)return serviceActivities(g);
  return [...serviceActivities(g),...runningActivities(run.user,executionIssue(run)||run.progress||run.lastTool)];
}
function visibleActivities(g,children=groups) {
  return activityView(g,children,activityItems(g));
}
function refreshActivityBar(g) {
  if (selectedGroup !== g || !live(g)) return;
  const old = board.querySelector(".activity-bar");
  const focused = old && old===document.activeElement;
  const items=overviewActivities(g);
  const next = activityBar(g,items);
  if (old && next) old.replaceWith(next);
  else if (old) old.remove();
  else if (next) board.prepend(next);
  if(focused)next?.focus({preventScroll:true});
  refreshAssignmentSummary(g,items);
}
function localTurnIds(b) {
  const ids = new Set();
  if (b.taskId) ids.add(b.taskId);
  for (const item of b.log) if (item.taskId) ids.add(item.taskId);
  return ids;
}
let profileSyncing = false, serviceReady = false;
let inboxActiveTasks = [], inboxPendingMessages = [], primaryActiveTasks = [];
let scheduleSummary=[],scheduleVersion=0,lastScheduleCheck=0;
async function refreshSchedules(force=false) {
  if (!force && Date.now()-lastScheduleCheck<9000) return false;
  const token=++scheduleVersion;
  lastScheduleCheck=Date.now();
  const next=await serviceRequest("schedule.summary");
  if(token!==scheduleVersion || !Array.isArray(next) || JSON.stringify(next)===JSON.stringify(scheduleSummary))return false;
  scheduleSummary=next;
  const attention=next.some(s=>scheduledActivity(s,null,Date.now())?.category==="attention");
  $("#schedules").classList.toggle("needs-attention",attention);
  $("#schedules").title=attention?"定时任务 · 有任务需要核对":"定时任务";
  return true;
}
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
    const watch = [];
    if (window.uwa.resume) {
      for (const g of groups) if (!g.p.target)
        for (const b of g.bots)
          if (b.state === "状态未知" && b.taskId && !busy(b)) watch.push(b.taskId);
    }
    const [changed, tasks, messages] = await Promise.all([
      syncProfiles(), serviceRequest("task.list", {sidebar:true, watch}),
      serviceRequest("message.list", {sidebar:true})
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
        if (g.p.target || admissions.has(g.id)) continue;
        void restoreGroupRuns(g,settled);
      }
    }
    const activePrimary=tasks.filter(t=>knownPrimary.has(t.sessionId)&&["running","cancelling","unknown"].includes(t.state));
    const watched=new Set([...primaryActiveTasks,...activePrimary].filter(t=>["cli","desktop"].includes(t.origin)).map(t=>t.sessionId));
    const primaryChanged=JSON.stringify(activePrimary.map(t=>t.id+":"+t.state))!==JSON.stringify(primaryActiveTasks.map(t=>t.id+":"+t.state));
    primaryActiveTasks=activePrimary;
    const inboxChanged = JSON.stringify(activeInbox.map(t => t.id)) !== JSON.stringify(inboxActiveTasks.map(t => t.id))
      || JSON.stringify(pendingInbox.map(m => m.id + ":" + m.delivery)) !== JSON.stringify(inboxPendingMessages.map(m => m.id + ":" + m.delivery));
    inboxActiveTasks = activeInbox;
    inboxPendingMessages = pendingInbox;
    $("#inbox").title = "活动中心 · " + pendingInbox.length + " 条 Bot 消息待处理 · " + activeInbox.length + " 个后台执行";
    if(current && changed) {
      await ensurePrimaryGroups(current);
      if(selectedGroup && live(selectedGroup)) teamView(current);
    }
    if(selectedGroup?.primary)await refreshPrimary(selectedGroup);
    for(const g of groups)if(g!==selectedGroup && g.primary && !g.p.target &&
        (watched.has(g.id) || g.id===selectedGroup?.activityOrigin?.primaryId) && !busy(g.bots[0]))await refreshPrimary(g);
    const plansChanged=await refreshSchedules(primaryChanged && activePrimary.length<knownPrimary.size).catch(()=>false);
    if (changed || inboxChanged || primaryChanged || plansChanged) {
      if (current) { records(current); updateDispatch(selectedGroup); paint(); }
      else if (profiles().length) await openWorkspace();
    }
  } catch (error) { console.error("Service profile sync", error); }
  finally { profileSyncing = false; }
}
setInterval(refreshServiceProfiles, 2500);
window.addEventListener("focus", refreshServiceProfiles);
function eraseThread(p, title, g, t) {
  if(pendingNewChats.has(t?.id) || admissions.has(g?.id) || workflows.has(g?.id))return notice("正在保存或执行，请稍后再删除");
  if(g?.primary)return notice("主会话不可删除；历史任务可单独删除");
  if (g?.bots.some(busy) || (g&&queueRows(g).some(({entry})=>entry.state==="sending"))) return notice("请先停止运行中的 Bot");
  modal("删除会话？", [], async () => {
    if(pendingNewChats.has(t?.id) || admissions.has(g?.id) || workflows.has(g?.id) || (t && !tabsFor(p).includes(t)))throw Error("会话已变化，请稍后重试");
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
      if (g.activityOrigin) refreshActivityParent(g);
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
    for (const id of [target?.id,...(g?.bots||[]).map(b=>g.id+":"+b.id)]) if(id)files.clear(id);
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
// Cross-workspace SSH overview: ephemeral, strictly owner-read snapshots.
// A passive sidebar/dialog render never calls an API or connects a project.
const remoteOverviewCache=new Map(),remoteOverviewRequests=new Set();
const overviewLimit=16;
function putRemoteOverview(id,entry){
  remoteOverviewCache.delete(id);remoteOverviewCache.set(id,entry);
  while(remoteOverviewCache.size>overviewLimit)remoteOverviewCache.delete(remoteOverviewCache.keys().next().value);
}
function overviewStatus(p){
  const id=remoteCatalogKey(p),entry=remoteOverviewCache.get(id),server=remoteServers.get(serverEndpointKey(p));
  const proof=currentServerProof(server),pin=server?.pin;
  const eligible=projects.includes(p)&&remotePrimaryReady(p)&&p.serverRequired===true&&!p.serverSetupPending;
  // Cached metadata may be shown as stale only for the same previously
  // verified pin. A changed or unavailable identity hides its old metadata.
  const visible=!!(eligible&&entry?.overview&&pin&&["nodeId","fingerprint","created"].every(k=>pin[k]===entry.proof?.[k])&&
    (!server.status?.runtime||server.status.runtime===entry.proof.runtime)&&!server.previousSelected);
  const ready=!!(visible&&!entry.loading&&!entry.error&&sameServerProof(proof,entry.proof));
  const note=!eligible?"请先打开此 SSH 项目并固定 Server 身份":
    entry?.loading?"正在只读核对当前身份与工作区":
    entry?.error?"读取未确认 · "+entry.error:
    ready?"已验证快照（非实时）":
    visible?"上次快照 · 待核对，不能打开":
    entry?.overview?"身份或运行时已变化；旧快照不显示":
    "尚未读取";
  return {entry,visible,ready,note,canRead:eligible&&remoteOverviewRequests.size<3};
}
async function refreshRemoteOverview(p){
  const id=remoteCatalogKey(p),endpoint=serverEndpointKey(p),prior=remoteOverviewCache.get(id);
  if(!overviewStatus(p).canRead||remoteOverviewRequests.has(id))throw Error("请先确认已固定的工作区，或等待现有读取完成");
  const binding=remoteSnapshot(p).binding,snapshot={target:p.target,port:p.port,root:p.root,binding,serverRequired:true},pending={...prior,loading:true,error:null};
  remoteOverviewRequests.add(id);putRemoteOverview(id,pending);
  const live=()=>projects.includes(p)&&remoteCatalogKey(p)===id&&serverEndpointKey(p)===endpoint&&remoteOverviewCache.get(id)===pending;
  try{
    const status=await api(snapshot,"remoteServerStatus");
    if(!live())throw Error("工作区已变化，未接受旧快照");
    remoteServers.set(endpoint,status);
    const proof=currentServerProof(status);
    if(!proof||proof.nodeId!==binding.nodeId)throw Error("仅支持独立固定身份的当前运行时 Server；旧版或离线 Server 未读取");
    const overview=await api(snapshot,"remotePrimaryOverview",{expectedServer:proof});
    if(!live()||!sameServerProof(currentServerProof(remoteServers.get(endpoint)),proof))
      throw Error("Server 身份或工作区变化，未接受旧快照");
    putRemoteOverview(id,{overview,proof:{...proof},readAt:now()});
  }catch(error){if(live())putRemoteOverview(id,{...prior,loading:false,error:String(error.message||error).slice(0,280)});throw error;}
  finally{remoteOverviewRequests.delete(id);if(current===p){records(p);paint();}}
}
async function openOverviewContext(p,entry,botId,primaryId,sessionId,dialogLive){
  const id=remoteCatalogKey(p),proof=entry.proof;
  const valid=()=>dialogLive()&&projects.includes(p)&&remoteCatalogKey(p)===id&&
    remoteOverviewCache.get(id)===entry&&overviewStatus(p).ready;
  if(!valid()||!entry.overview.bots.some(b=>b.id===botId&&b.primaryId===primaryId&&b.sessions.some(s=>s.id===sessionId)))
    throw Error("快照已过期，请重新读取");
  const readCatalog=async project=>{
    const catalog=await api({...remoteSnapshot(project),serverRequired:true},"remotePrimaryCatalog",{expectedServer:proof});
    const bot=catalog?.bots.find(b=>b.id===botId&&b.primaryId===primaryId&&
      (sessionId===primaryId||b.tasks?.some(t=>t.id===sessionId)));
    if(!bot)throw Error("原远端会话已不在已验证目录中");
    return {catalog,bot};
  };
  // Preflight before leaving the current draft/workspace. Opening a verified
  // observed context is explicit; restore mode never installs/upgrades.
  let observed=await readCatalog(p);
  if(!valid())throw Error("Server 身份或工作区已变化，未打开旧会话");
  let destination=p;
  if(current!==p){
    const connected=await connect(p,{restore:true,quickSwitch:true});
    if(!connected||current!==connected||remoteCatalogKey(connected)!==id||!dialogLive())
      throw Error("未能打开原工作区；草稿和旧会话保持原处");
    destination=connected;
    const status=await api({...remoteSnapshot(destination),serverRequired:true},"remoteServerStatus",{expectedServer:proof});
    if(!dialogLive()||current!==destination||remoteCatalogKey(destination)!==id||
       !sameServerProof(currentServerProof(status),proof))throw Error("原 Server 身份已变化，未打开旧会话");
    remoteServers.set(serverEndpointKey(destination),status);
    observed=await readCatalog(destination);
  }
  if(!dialogLive()||current!==destination||remoteCatalogKey(destination)!==id||
     remoteOverviewCache.get(id)!==entry||!sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(destination))),proof))
    throw Error("工作区或 Server 已变化，未打开旧会话");
  remotePrimaryCatalogs.set(id,{catalog:observed.catalog,readAt:now()});
  openRemotePrimary(destination,observed.bot,sessionId);
}
async function openRemoteOverview(){
  const {openRemoteOverviewUI}=await import("./remote-overview-ui.js");
  openRemoteOverviewUI({projects:()=>projectOrder.slice(),status:overviewStatus,refresh:refreshRemoteOverview,
    open:openOverviewContext,workspaceLabel:p=>remoteLabel(p)+" · "+p.root});
}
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
async function resetRemoteUnpaired(p,state){
  const id=serverEndpointKey(p),snapshot=serverSnapshot(p);
  if(!canResetUnpaired(p,state)||remoteServers.get(id)!==state||current!==p)return;
  const review=state.resetReview,o=state.unpairedObservation;
  const mib=(review.backupBytes/1024/1024).toFixed(1);
  if(!await confirmOwner("明确对 "+remoteLabel(p)+" 执行首次未配对 Server 的备份重置？\n"+
      "更安全的替代是保留原数据，使用官方匹配 "+o.version+" 客户端。重置前会核对离线和待处理状态，备份整个 remote-runtime 和 service 到远端私有备份目录（约 "+mib+" MiB），不覆盖或删除旧数据；不支持迁移原会话和 Bot。"))return;
  if(current!==p||remoteServers.get(id)!==state||serverEndpointKey(p)!==id||
      JSON.stringify(serverSnapshot(p))!==JSON.stringify(snapshot)||!canResetUnpaired(p,state))return;
  if(!await confirmOwner("第二次确认：生成全新 Server 节点和指纹，原节点身份和旧客户端关系不再沿用。\n"+
      "旧节点："+o.nodeId+"\n旧运行时："+o.runtime+"\n"+
      "旧 Bot："+(review.counts.profiles||0)+" · 历史任务："+(review.counts.tasks||0)+" · 主会话："+(review.counts.primary_sessions||0)+
      "。旧数据仅保留在备份，不合并；备份成功后启动当前新版，并要求独立验证新指纹，不自动配对。失败时不强制结束任务或自动回滚。"))return;
  if(current!==p||remoteServers.get(id)!==state||serverEndpointKey(p)!==id||
      JSON.stringify(serverSnapshot(p))!==JSON.stringify(snapshot)||!canResetUnpaired(p,state))return;
  const pending={...state,busy:true};
  updateServer(p,id,pending);
  try{
    const result=await api(snapshot,"remoteServerResetUnpaired",{authorized:true,confirmedBackup:true,confirmedIdentityReset:true,
      expectedNode:o.nodeId,expectedOldRuntime:o.runtime,reviewToken:review.reviewToken});
    if(remoteServers.get(id)!==pending||serverEndpointKey(p)!==id)return;
    const completed={state:"reset-complete",required:false,resetResult:result};
    updateServer(p,id,completed);
    notice("旧数据已备份："+result.backupPath+"；新节点 "+result.nodeId+"。正在启动已确认的新版，仍需独立验证指纹。");
    if(current===p)await connectResetServer(p,completed,true);
  }catch(error){
    if(remoteServers.get(id)===pending)updateServer(p,id,{...state,busy:false,resetReview:{eligible:false,reason:"reset-unconfirmed",
      blockers:["重置结果尚未确认，请核对远端备份与身份，不要重复提交。"]},error:String(error.message||error)});
  }
}
async function connectResetServer(p,state,alreadyConfirmed=false){
  const id=serverEndpointKey(p),result=state?.resetResult;
  if(current!==p||remoteServers.get(id)!==state||state?.state!=="reset-complete"||!result?.nodeId||state.busy)return;
  if(!alreadyConfirmed&&!await confirmOwner("明确启动新节点 "+result.nodeId+" 并重新读取同一 SSH 工作区？旧会话和草稿保持原节点，新的 Server 仍需要从独立可信终端验证指纹。"))return;
  if(current!==p||remoteServers.get(id)!==state||serverEndpointKey(p)!==id)return;
  const pending={...state,busy:true};
  updateServer(p,id,pending);
  try{
    const blank={...p,binding:null,serverRequired:false,serverSetupPending:true};
    const info=await api(blank,"info");
    const next={...blank,...info};
    if(remoteServers.get(id)!==pending||current!==p||next.binding?.nodeId!==result.nodeId||next.root!==p.root)
      throw Error("未确认新节点与原工作区，请重新核对；不会启动未知节点");
    const installed=await api(serverSnapshot(next),"remoteServerInstall",{authorized:true});
    if(installed.nodeId!==result.nodeId)throw Error("新节点身份已变化");
    if(current!==p||remoteServers.get(id)!==pending)return;
    const connected=await connect(next);
    if(connected&&current===connected&&connected.binding?.nodeId===result.nodeId)verifyRemoteServer(connected);
    else notice("未确认新节点；旧数据保留在备份中，请重新核对。");
  }catch(error){if(remoteServers.get(id)===pending)updateServer(p,id,{...state,busy:false,error:String(error.message||error)});}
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
  const label=state?.busy?"核对中":state?.recovering&&active?.remoteIdentity===remoteCatalogKey(p)?"正在重连":({setup:"未验证",upgrade:"需维护升级",incompatible:"不兼容版本","reset-complete":"已备份 · 新节点",repair:"需重新验证",ready:serverSealed(p)?"已验证 · 准入封锁":"已验证 · 在线","previous-ready":"2.0.18 · 兼容模式",degraded}[state?.state]||"核对中");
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
  check.disabled=!!state?.busy||state?.state==="reset-complete";
  check.title="核对固定身份、兼容版本与远端服务状态";
  if(state?.state==="ready"&&["maintenance.status","maintenance.seal","maintenance.release"].every(x=>state.capabilities?.includes(x))){
    const maintenance=control(btn(actions,"shield-check","维护准入",()=>maintenancePanel(p)),id,"server-maintenance");
    maintenance.disabled=!!state.busy;maintenance.title="明确管理整台节点的新准入，不升级";
  }
  const matching=matchingOldClient(p,state);
  if(matching){
    desc.textContent=(matching.matchingVersions?"已验证旧版 Server 运行时（Preview 26 / 27 字节相同） · 推荐匹配 Preview 27 客户端。":"已验证旧版 Server "+matching.version+" · ")+"暂不支持安全自动升级。"+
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
  const unpaired=matchingUnpairedClient(p,state);
  if(state?.state==="incompatible"&&!state.required&&!state.pin&&!p.serverRequired){
    const v=state.versionDiagnostic,reset=state.resetReview;
    if(v){
      const local=v.local,remote=v.remote;
      const versionLabel=x=>x?.version?(x.matchingVersions?"Preview 26 / 27 相同字节":x.version):x?.kind==="local-source"?"本机源码":"未知";
      const details=el("div",panel);details.className="remote-server-description";
      details.textContent="本机 "+versionLabel(local)+" · "+(local?.runtime?.slice(0,12)||"未确认")+" / 远端 "+versionLabel(remote)+" · "+(remote?.runtime?.slice(0,12)||"未确认");
      details.title="节点 "+v.nodeId+"\n本机运行时 "+(local?.runtime||"未确认")+"\n远端运行时 "+(remote?.runtime||"未确认")+"\n远端仅字节核对，尚未验证 Server 身份";
    }
    if(unpaired){
      desc.textContent="匹配旧版完整运行时 "+unpaired.version+"；尚未独立验证 Server 身份。请优先保留原客户端和数据。";
      if(unpaired.variant){
        const labels={"mac-arm64":"macOS ARM64","linux-x64":"Linux x64","win-x64":"Windows x64"};
        for(const asset of unpaired.assets){
          const link=control(btn(actions,"download","匹配客户端 "+labels[asset.platform],()=>openMatchingUnpairedClient(p,state,current,remoteServers.get(id),openOfficial,asset.platform)),id,"unpaired-matching-"+asset.platform);
          link.title="打开官方固定版本下载，不启动、安装或配对远端";
        }
      }else{
        const link=control(btn(actions,"download","匹配客户端 "+unpaired.version,()=>openMatchingUnpairedClient(p,state,current,remoteServers.get(id),openOfficial)),id,"unpaired-matching-client");
        link.title="打开官方固定版本发布页，不启动、安装或配对远端";
      }
    }
    const resetButton=control(btn(actions,"shield-check","备份并重置 Server",()=>void resetRemoteUnpaired(p,state)),id,"unpaired-reset");
    resetButton.disabled=!canResetUnpaired(p,state);
    resetButton.title=resetButton.disabled?(reset?.blockers?.join("\n")||"尚不能证明旧节点离线及无待处理工作"):"双重确认、完整备份后重新生成节点身份，不迁移旧数据";
    if(reset?.blockers?.length){
      const blockers=el("div",panel,"重置阻塞："+reset.blockers.join("；"));blockers.className="remote-server-description";
    }
  }
  if(state?.state==="reset-complete"&&state.resetResult){
    const r=state.resetResult;
    desc.textContent="旧数据已完整备份。新节点尚未启动或配对。";
    const note=el("div",panel,"备份："+r.backupPath+" · 新节点："+r.nodeId.slice(0,12));note.className="remote-server-description";
    note.title="完整备份 "+r.backupPath+"\n新节点 "+r.nodeId+"\n新指纹 "+r.fingerprint+"\n新运行时 "+r.runtime;
    const next=control(btn(actions,"shield-check","启动新版并验证",()=>void connectResetServer(p,state)),id,"reset-start-verify");
    next.disabled=!!state.busy;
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
    install.disabled=!!state.busy||!!state.error;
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
const remoteBotCreateKey=p=>"uwa.remote.bot-create:"+JSON.stringify([p.binding?.nodeId,p.binding?.root]);
const remoteBotCreateDialogs=new Map();
function remoteBotCreateReady(p){
  return !!remotePrimaryReady(p)&&!p.serverSetupPending&&p.serverRequired===true&&
    !!currentServerProof(remoteServers.get(serverEndpointKey(p)))&&
    remoteServers.get(serverEndpointKey(p))?.capabilities?.includes("primary.desktopBotCreate");
}
function remoteBotCreatePending(p){try{return !!localStorage.getItem(remoteBotCreateKey(p));}catch{return true;}}
function createRemoteBot(p){
  if(!remoteBotCreateReady(p))return notice("请先验证匹配新版 Server 与 Git 工作区");
  const id=remoteCatalogKey(p),snapshot=remoteSnapshot(p),proof=currentServerProof(remoteServers.get(serverEndpointKey(p))),storageKey=remoteBotCreateKey(p);
  if(remoteBotCreateDialogs.get(storageKey)?.isConnected)return;
  const valid=()=>current===p&&remoteCatalogKey(p)===id&&remoteBotCreateReady(p)&&
    sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(p))),proof);
  let dialog;
  dialog=openRemoteBotCreateUI({binding:snapshot.binding,proof,key:storageKey,valid,sealed:()=>serverSealed(p),
    request:(op,captured,extra)=>api({...snapshot,binding:captured},op,{...extra,expectedServer:proof}),
    onChanged:()=>{if(dialog&&!dialog.isConnected)remoteBotCreateDialogs.delete(storageKey);if(current===p){records(p);paint();}},
    onConfirmed:async (receipt,dialogLive)=>{
      if(!valid()||!dialogLive()||!Object.keys(snapshot.binding).every(k=>receipt.binding[k]===snapshot.binding[k]))return false;
      const marker={loading:true};remotePrimaryCatalogs.set(id,marker);records(p);paint();
      try{
        const catalog=await api(snapshot,"remotePrimaryCatalog",{expectedServer:proof});
        if(!valid()||remotePrimaryCatalogs.get(id)!==marker)return false;
        remotePrimaryCatalogs.set(id,{catalog,readAt:now()});records(p);paint();
        const observed=catalog.bots.find(bot=>bot.id===receipt.botId&&bot.primaryId===receipt.primaryId);
        if(!observed||!dialogLive()||!valid())return false;
        openRemotePrimary(p,observed,receipt.primaryId);return true;
      }catch(error){
        if(remotePrimaryCatalogs.get(id)===marker)remotePrimaryCatalogs.set(id,{error:String(error.message||error)});
        if(current===p){records(p);paint();}return false;
      }finally{if(remotePrimaryCatalogs.get(id)===marker){remotePrimaryCatalogs.delete(id);if(current===p){records(p);paint();}}}
    }
  });
  remoteBotCreateDialogs.set(storageKey,dialog);
}
const remoteBotProfileKey=(p,bot)=>"uwa.remote.bot-profile:"+JSON.stringify([p.binding.nodeId,p.binding.root,bot.id,bot.primaryId]);
const remoteBotProfileDialogs=new Map();
function remoteBotProfileReady(p){
 return remoteBotCreateReady(p)&&remoteServers.get(serverEndpointKey(p))?.capabilities?.includes("primary.desktopBotProfileChange");
}
function editRemoteBot(p,bot){
 if(!remoteBotProfileReady(p))return notice("需要匹配 Server 才能修改远端 Bot");
 const id=remoteCatalogKey(p),snapshot=remoteSnapshot(p),proof=currentServerProof(remoteServers.get(serverEndpointKey(p))),key=remoteBotProfileKey(p,bot);
 if(remoteBotProfileDialogs.get(key)?.isConnected)return;
 const valid=()=>current===p&&remoteCatalogKey(p)===id&&remoteBotProfileReady(p)&&sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(p))),proof);
 let dialog;
 dialog=openRemoteBotProfileUI({binding:snapshot.binding,proof,bot,key,valid,
  request:(op,captured,extra)=>api({...snapshot,binding:captured},op,{...extra,expectedServer:proof}),
  onChanged:()=>{if(dialog&&!dialog.isConnected)remoteBotProfileDialogs.delete(key);if(current===p){records(p);paint();}},
  onConfirmed:async (receipt,dialogLive)=>{
   if(!valid()||!dialogLive()||!Object.keys(snapshot.binding).every(k=>receipt.binding[k]===snapshot.binding[k]))return;
   await readRemotePrimaryCatalog(p);
   if(!valid()||!dialogLive())return;
   const observed=remotePrimaryCatalogs.get(id)?.catalog?.bots.find(v=>v.id===bot.id&&v.primaryId===bot.primaryId);
   if(!observed||observed.name!==receipt.name)return;
   for(const t of tasks)if(t.remoteNode===snapshot.binding.nodeId&&t.remoteRoot===snapshot.binding.root&&t.remotePrimaryId===bot.primaryId)t.renameRemoteBot?.(observed.name);
   records(p);paint();
  }
 });
 remoteBotProfileDialogs.set(key,dialog);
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
  const pendingBot=remoteBotCreatePending(p),createBot=control(btn(heading,pendingBot?"rotate-cw":"plus",pendingBot?"核对创建":"新建远端",()=>createRemoteBot(p)),id,"remote-bot-create");
  createBot.className="remoteBotCreate";createBot.disabled=!remoteBotCreateReady(p)||(!pendingBot&&serverSealed(p));
  createBot.title=pendingBot?"核对同一远端 Bot 创建请求":"在已验证节点与原 Git 工作区创建真实 Bot（不启动模型）";
  createBot.setAttribute("aria-label",pendingBot?"核对远端 Bot 创建":"新建远端 Bot");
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
    let pendingProfile=false;try{pendingProfile=!!localStorage.getItem(remoteBotProfileKey(p,bot));}catch{pendingProfile=true;}
    const editProfile=control(btn(head,pendingProfile?"rotate-cw":"settings-2","",()=>editRemoteBot(p,bot)),bot.primaryId,"remote-bot-profile");
    editProfile.className="remoteBotProfile";editProfile.disabled=!remoteBotProfileReady(p);
    editProfile.title=pendingProfile?"核对原 Bot 修改":"远端 Bot 设置";editProfile.setAttribute("aria-label",bot.name+" · "+editProfile.title);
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
  return {pending:"等待处理",queued:"排队",running:"运行中",cancelling:"取消中",completed:"已完成",unknown:"状态未知",failed:"失败",cancelled:"已取消",received:"已接收",dismissed:"已拒绝 · 未执行",blocked:"基线已变化",withdrawn:"已撤回",rejected:"未接收"}[value]||String(value||"未知");
}
const incomingDeliveryLabels={queued:"排队中",manual:"等待手动处理",blocked:"等待核对",unreachable:"不可达"};
const incomingReasonLabels={
  "legacy-provenance":"缺少已验证工作区来源","inbox-disabled":"未启用自动收件","inbox-paused":"已暂停新自动收件",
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
  const conversationHistory=btn(header,"history","会话历史",()=>openConversationHistory());
  conversationHistory.className="remote-conversation-history-open";conversationHistory.disabled=true;
  const inboxSettings=btn(header,"settings-2","收件设置",()=>openInboxSettings());inboxSettings.className="remote-inbox-settings-open";inboxSettings.disabled=true;inboxSettings.hidden=isTask;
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
  const incomingDismissKey="uwa.remote.incoming-dismiss:"+JSON.stringify([t.remoteNode,t.remoteRoot,bot.id,sessionId]);
  let persisted={draft:"",intent:null,withdraw:null,order:null,restored:[]},storageOk=true;
  try{
    const raw=localStorage.getItem(draftKey);
    if(raw){
      persisted=JSON.parse(raw);
      if(typeof persisted.draft!=="string"||!Array.isArray(persisted.restored)||(persisted.intent&&(!persisted.intent.binding||typeof persisted.intent.key!=="string"))||
        (persisted.order&&(!persisted.order.binding||!persisted.order.proof||!["requestKey","queueId"].every(k=>typeof persisted.order[k]==="string")||
          !Number.isSafeInteger(persisted.order.expectedRevision)||(persisted.order.action!==undefined?(!["edit","delete","close-conflict"].includes(persisted.order.action)||(persisted.order.action==="edit"&&typeof persisted.order.body!=="string")||
          (persisted.order.action==="close-conflict"&&(typeof persisted.order.taskId!=="string"||!Number.isSafeInteger(persisted.order.terminalSeq)||persisted.order.terminalSeq<1||persisted.order.acknowledgedUnknown!==true))):(typeof persisted.order.anchorId!=="string"||!["before","after"].includes(persisted.order.position))))))throw Error("Invalid stored remote draft");
    }
  }catch(error){storageOk=false;notice("无法读取远端草稿，发送已禁用");}
  input.value=persisted.draft||"";
  t.renameRemoteBot=name=>{bot.name=name;t.label=name+" · SSH "+contextTitle;heading.querySelector("strong").textContent=name+" · "+contextTitle;input.placeholder="给 "+name+" 发送消息…";};
  const guard=imeGuard(input);
  let generation=0,disposed=false,verified=false,sending=false,queueView=null,refreshing=false,refreshCompletion=null;
  let pinnedProof=null,recovery=null,historyDialog=null,incomingOpen=false,remoteDrag=null,remoteDragTimer=null;
  const closeHistory=()=>{if(historyDialog?.open)historyDialog.close();};
  const clearRemoteData=()=>{endRemoteDrag();closeHistory();verified=false;log.replaceChildren();queuePane.replaceChildren();queuePane.hidden=true;incomingPane.replaceChildren();incomingPane.hidden=true;queueView=null;};
  function save(next){
    try{localStorage.setItem(draftKey,JSON.stringify(next));persisted=next;storageOk=true;t.dirty=false;return true;}
    catch(error){storageOk=false;t.dirty=true;notice("无法保存远端草稿/请求，未进行新的发送");return false;}
  }
  const pinnedReadReady=()=>!pinnedProof||sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),pinnedProof);
  const dragType="application/x-uwa-remote-queue";
  const dragAllowed=()=>!disposed&&active===t&&verified&&!!pinnedProof&&pinnedReadReady()&&storageOk&&!sending&&!refreshing&&!guard.active&&
    remoteCatalogKey(t.p)===t.remoteIdentity&&!t.p.serverSetupPending&&!serverSealed(t.p)&&!queueView?.admissionSealed&&
    !persisted.intent&&!persisted.withdraw&&!persisted.order;
  function endRemoteDrag(){
    remoteDrag=null;clearTimeout(remoteDragTimer);remoteDragTimer=null;
    for(const line of queuePane.querySelectorAll(".remote-queue-dragging,.remote-drop-before,.remote-drop-after"))
      line.classList.remove("remote-queue-dragging","remote-drop-before","remote-drop-after");
  }
  function currentRemoteDrop(drag,entry,position){
    if(!drag||!dragAllowed()||drag.view!==queueView||drag.scope!==t.remoteIdentity||
      drag.revision!==queueView.queueRevision||!sameServerProof(drag.proof,pinnedProof))return null;
    return remoteQueueDrop(queueView,drag.sourceId,entry.id,position);
  }
  function controls(){
    const currentBinding=remoteCatalogKey(t.p)===t.remoteIdentity&&pinnedReadReady()&&(!t.p.serverSetupPending||remoteServers.get(serverEndpointKey(t.p))?.state==="ready");
    const sealed=serverSealed(t.p)||queueView?.admissionSealed===true;
    const historyAvailable=verified&&currentBinding&&!!pinnedProof&&t.remoteSnapshot.serverRequired&&
      remoteServers.get(serverEndpointKey(t.p))?.capabilities?.includes("primary.desktopHistory");
    conversationHistory.disabled=!historyAvailable;
    conversationHistory.querySelector("u").textContent=!historyAvailable&&currentBinding&&verified?"历史（需新版）":"会话历史";
    conversationHistory.title=historyAvailable?"显式分页查看原远端会话，不会发送或改变队列":"当前连接尚未验证新版会话历史能力；仍可查看最近记录，旧会话保留";
    const settingsAvailable=!isTask&&verified&&currentBinding&&!!pinnedProof&&t.remoteSnapshot.serverRequired&&
      remoteServers.get(serverEndpointKey(t.p))?.capabilities?.includes("primary.desktopInboxSettings");
    inboxSettings.disabled=!settingsAvailable;
    inboxSettings.title=settingsAvailable?"显式核对原主会话自动收件设置":"匹配新版 Server 后可管理收件设置；不改变现有来信";
    input.disabled=!verified||!currentBinding;
    send.disabled=sealed||!verified||!currentBinding||!storageOk||sending||!!persisted.intent||!!persisted.withdraw||!!persisted.order||!input.value.trim();
    retryOrder.hidden=!persisted.order;
    retryOrder.disabled=!verified||!currentBinding||sending||refreshing||!storageOk||!pinnedProof||
      !sameServerProof(pinnedProof,persisted.order?.proof)||!Number.isSafeInteger(queueView?.queueRevision);
    if(remoteDrag&&!dragAllowed())endRemoteDrag();
    for(const button of queuePane.querySelectorAll("[data-remote-order]"))
      button.disabled=button.dataset.unavailable==="true"||sealed||!verified||!currentBinding||sending||refreshing||!storageOk||
        !!persisted.intent||!!persisted.withdraw||!!persisted.order||!pinnedProof;
    const resume=queuePane.querySelector("[data-remote-resume]");
    if(resume)resume.disabled=sealed||!verified||!currentBinding||sending||refreshing||!storageOk||!!persisted.order||!!persisted.intent||!!persisted.withdraw||
      !queueView?.queuePaused||queueView.queue.some(q=>["blocked","unknown"].includes(q.state));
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
  const conflictEligible=(view,entry)=>view?.queueConflictClosure===true&&entry?.state==="unknown"&&!!entry.providerConflict&&
    entry.taskId===entry.providerConflict.taskId&&Number.isSafeInteger(entry.providerConflict.terminalSeq)&&entry.providerConflict.terminalSeq>0&&
    entry.binding&&Object.keys(view.binding||{}).every(k=>entry.binding[k]===view.binding[k]);
  async function queueOrder(entry,anchor,position,reconcile=false,change=null,drag=null){
    // Explicit edit/delete confirmation can arrive during a quiet read.
    // Let that already-started read settle before persisting a mutation;
    // never create an intent against a newer revision or different pin.
    if(change&&refreshCompletion)await refreshCompletion;
    if(!verified||!pinnedReadReady()||!pinnedProof||!storageOk||sending||refreshing||guard.active||
      remoteCatalogKey(t.p)!==t.remoteIdentity||t.p.serverSetupPending||!Number.isSafeInteger(queueView?.queueRevision)){if(change)throw Error("队列暂不可操作，请稍后重试。");return;}
    // A drop is a request against the captured authoritative revision, not
    // an instruction to recalculate order against a newer polled snapshot.
    if(drag&&!currentRemoteDrop(drag,anchor,position))return;
    const snapshot=t.remoteSnapshot,scope=t.remoteIdentity,proof={...pinnedProof};
    const valid=()=>!disposed&&remoteCatalogKey(t.p)===scope&&t.remoteIdentity===scope&&
      sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),proof);
    let intent=persisted.order;
    if(reconcile){
      if(!intent||!sameServerProof(intent.proof,proof)||remoteCatalogKey({...snapshot,binding:intent.binding})!==scope)return;
    }else{
      const closing=change?.action==="close-conflict";
      const eligible=x=>closing?conflictEligible(queueView,x)&&x.taskId===change.taskId&&x.providerConflict.terminalSeq===change.terminalSeq:
        x?.state==="pending"&&x.taskId===null;
      if(intent||persisted.intent||persisted.withdraw||serverSealed(t.p)||queueView.admissionSealed||
        !eligible(entry)||(!change&&(anchor?.state!=="pending"||anchor.taskId!==null))){if(change)throw Error("队列暂不可操作，请刷新后重试。");return;}
      if(change&&(!queueView.queueChanges||active!==t||disposed||scope!==change.scope||!sameServerProof(proof,change.proof)||
        queueView.queueRevision!==change.revision||
        (change.dialogEpoch!==undefined&&(modalGeneration!==change.dialogEpoch||!$("dialog").open))||
        !queueView.queue.some(x=>x.id===entry.id&&eligible(x)&&x.body===entry.body)))throw Error("队列已变化，请重新打开操作。");
      intent={requestKey:(closing?"ssh-conflict:":change?"ssh-change:":"ssh-order:")+crypto.randomUUID(),expectedRevision:queueView.queueRevision,
        queueId:entry.id,...(change?{action:change.action,...(closing?{taskId:change.taskId,terminalSeq:change.terminalSeq,acknowledgedUnknown:true}:change.action==="edit"?{body:change.body}:{})}:{anchorId:anchor.id,position}),binding:{...snapshot.binding},proof};
      if(!save({...persisted,order:intent})){if(change)throw Error("无法保存队列操作，未发送。");return;}
    }
    sending=true;controls();
    try{
      const closing=intent.action==="close-conflict";
      const result=await api({...snapshot,binding:intent.binding},"remotePrimaryQueue"+(closing?(reconcile?"ConflictReceipt":"ConflictClose"):reconcile?"MutationReceipt":intent.action==="edit"?"Edit":intent.action==="delete"?"Delete":"Move"),{
        primaryId:sessionId,botId:bot.id,requestKey:intent.requestKey,expectedRevision:intent.expectedRevision,
        queueId:intent.queueId,...(intent.action?{action:intent.action,...(closing?{taskId:intent.taskId,terminalSeq:intent.terminalSeq,acknowledgedUnknown:true}:intent.action==="edit"?{body:intent.body}:{})}:{anchorId:intent.anchorId,position:intent.position}),expectedServer:proof});
      if(!valid())return;
      if(!result){detail.textContent="未找到原队列操作记录；保留未确认操作，仅可再次核对。";return;}
      if(persisted.order?.requestKey!==intent.requestKey)return;
      save({...persisted,order:null});queueNotice(closing?"已结束待核对记录；原结果仍未知，队列保持暂停。":intent.action==="edit"?"队列消息编辑已确认":intent.action==="delete"?"队列消息删除已确认":"远端队列顺序已确认");
      void t.refresh();
    }catch(error){
      if(!valid())return;
      if(!reconcile&&String(error.message||error).includes("REMOTE_REJECTED:")){save({...persisted,order:null});if(change){void t.refresh();throw error;}}
      notice(error);void t.refresh();
    }finally{sending=false;if(!disposed){controls();paint();}}
  }
  const queueChangeScope=()=>({revision:queueView?.queueRevision,scope:t.remoteIdentity,proof:pinnedProof&&{...pinnedProof}});
  function editRemoteQueued(entry){
    if(entry.clipped||!queueView?.queueChanges)return;
    const captured=queueChangeScope(),dialogEpoch=modalGeneration+1;
    modal("编辑待发送消息",[["body","消息",entry.body,"textarea"]],async({body})=>{
      if(!body.trim()||new TextEncoder().encode(body).length>16384)throw Error("消息必须为 1–16384 字节");
      if(body===entry.body)return;
      await queueOrder(entry,null,null,false,{...captured,action:"edit",body,dialogEpoch});
    });
  }
  async function deleteRemoteQueued(entry){
    const captured=queueChangeScope();
    if(await confirmOwner("删除这条尚未开始的队列消息？不会恢复到草稿。")){
      try{await queueOrder(entry,null,null,false,{...captured,action:"delete"});}catch(error){notice(error);}
    }
  }
  async function closeRemoteConflict(entry){
    if(!conflictEligible(queueView,entry))return;
    const captured={...queueChangeScope(),...entry.providerConflict};
    if(await confirmOwner("结束已停止的会话身份冲突？\n执行 ID："+entry.taskId+"\n请先独立核对原会话及文件、工具和外部副作用。确认仅结束待核对记录，原执行结果仍未知，不会重发。队列保持暂停；另行点击继续才会启动新的 Provider 上下文。")){
      try{await queueOrder(entry,null,null,false,{...captured,action:"close-conflict"});}catch(error){notice(error);}
    }
  }
  // This is an explicit read-only disclosure, not a new send/stop/retry.
  // Keep it independent of the polled log DOM and discard stale replies.
  function openConversationHistory(){
    const snapshot=t.remoteSnapshot,scope=t.remoteIdentity,proof=pinnedProof;
    const valid=()=>!disposed&&active===t&&verified&&snapshot.serverRequired&&
      remoteCatalogKey(t.p)===scope&&t.remoteIdentity===scope&&
      sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),proof)&&
      remoteServers.get(serverEndpointKey(t.p))?.capabilities?.includes("primary.desktopHistory");
    if(!valid())return notice("当前连接不支持分页历史，请先核对匹配新版 Server；原会话不受影响");
    closeHistory();
    const d=historyDialog=el("dialog",document.body);d.className="inbox remote-conversation-history";
    d.setAttribute("aria-label","远端会话历史");
    const head=row(d,"remote-history-head");el("h2",head,"会话历史");el("b",head);
    const close=btn(head,"x","",()=>d.close());close.setAttribute("aria-label","关闭会话历史");
    small(d,bot.name+" · "+contextTitle+" · "+snapshot.binding.nodeId.slice(0,8));
    small(d,"每页分别读取最多 10 条用户记录和 10 条 Bot 来信，只读快照；较长文本仅显示开头。");
    const summary=small(d,"读取中…"),content=el("div",d);content.className="remote-conversation-history-content";
    content.setAttribute("role","region");content.setAttribute("aria-label","历史记录");content.tabIndex=0;
    const navigation=row(d,"remote-history-controls");
    const visible=()=>d.open&&historyDialog===d&&valid();
    let busy=false,trail=[null],request=null;
    d.addEventListener("close",()=>{
      if(historyDialog===d)historyDialog=null;
      d.remove();if(valid()&&!historyDialog)conversationHistory.focus({preventScroll:true});
    });
    function nav(label,icon,fn,key){const b=btn(navigation,icon,label,fn);b.dataset.historyAction=key;return b;}
    function section(title,entries,channel){
      const group=el("div",content);group.className="remote-conversation-history-section";group.setAttribute("role","group");group.setAttribute("aria-label",title);
      el("h3",group,title);if(!entries.length){small(group,"此页无记录");return;}
      for(const entry of entries){
        const item=el("div",group);item.className="remote-conversation-history-message";item.setAttribute("role","article");
        item.dataset.historyRow=entry.rowKey;item.dataset.historyId=entry.id;item.dataset.historyChannel=channel;
        const meta=row(item,"remote-conversation-history-meta");
        el("strong",meta,entry.senderName||"来源待核对");el("b",meta);
        small(meta,remoteStatus(entry.state));const time=new Date(entry.time);
        if(!Number.isNaN(time.getTime()))small(meta,time.toLocaleString());
        el("div",item,entry.body).className="remote-conversation-history-body";
        if(entry.result)el("div",item,entry.result).className="remote-conversation-history-result";
        if(entry.clipped)small(item,"文字已截取；原记录保留在远端。");
      }
    }
    async function load(before=null,path=[null]){
      if(!visible()||busy)return;
      busy=true;request={before,path};
      const focused=navigation.contains(document.activeElement)?document.activeElement.dataset.historyAction:null;
      navigation.replaceChildren();content.replaceChildren();summary.textContent="正在读取原会话…";
      try{
        const result=await api(snapshot,"remotePrimaryHistory",{sessionId,botId:bot.id,kind:isTask?"task":"primary",before,expectedServer:proof});
        if(!visible()){if(d.open)d.close();return;}
        trail=path;summary.textContent="本页 "+result.turns.length+" 条用户记录"+(isTask?"":" · "+result.messages.length+" 条 Bot 来信")+
          (result.hasEarlier?" · 还有更早记录":" · 已到该会话记录开头");
        section("用户记录与回复",result.turns,"turns");
        if(!isTask)section("Bot 来信与回执",result.messages,"messages");
        content.scrollTop=0;
        if(result.hasEarlier)nav("更早","chevron-left",()=>void load(result.nextBefore,[...trail,result.nextBefore].slice(-64)),"earlier");
        if(trail.length>1)nav("较新","chevron-right",()=>void load(trail.at(-2),trail.slice(0,-1)),"newer");
        nav(before===null?"刷新":"最新","refresh-cw",()=>void load(null,[null]),"latest");
      }catch(error){
        if(!visible()){if(d.open)d.close();return;}
        summary.textContent="历史暂不可用；原会话及草稿不受影响。";
        nav("重试读取","refresh-cw",()=>void load(request.before,request.path),"latest");
      }finally{
        busy=false;
        if(focused&&visible()&&(document.activeElement===document.body||document.activeElement===d||navigation.contains(document.activeElement)))
          (navigation.querySelector('[data-history-action="'+focused+'"]')||navigation.querySelector('[data-history-action="latest"]'))?.focus({preventScroll:true});
        if(visible())paint();
      }
    }
    d.showModal();paint();void load();
  }
  function openInboxSettings(){
    const snapshot=t.remoteSnapshot,scope=t.remoteIdentity,proof=pinnedProof;
    const valid=()=>!isTask&&!disposed&&active===t&&verified&&snapshot.serverRequired&&
      remoteCatalogKey(t.p)===scope&&t.remoteIdentity===scope&&
      sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),proof)&&
      remoteServers.get(serverEndpointKey(t.p))?.capabilities?.includes("primary.desktopInboxSettings");
    if(!valid())return notice("请先核对匹配新版 Server 与原主会话");
    closeHistory();
    const dialog=openRemoteInboxSettingsUI({name:bot.name,binding:snapshot.binding,proof,
      key:"uwa.remote.inbox:"+JSON.stringify([snapshot.binding.nodeId,snapshot.binding.root,bot.id,sessionId]),valid,
      request:(op,extra={})=>api(snapshot,op,{...extra,primaryId:sessionId,botId:bot.id,expectedServer:proof}),
      onChanged:()=>{if(valid())void t.refresh();},
      onClose:()=>{if(historyDialog===dialog)historyDialog=null;if(valid()&&!historyDialog)inboxSettings.focus({preventScroll:true});}
    });
    historyDialog=dialog;
  }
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
  function canReviewIncoming(){
    return !isTask&&!disposed&&verified&&!!pinnedProof&&t.remoteSnapshot.serverRequired&&
      remoteCatalogKey(t.p)===t.remoteIdentity&&sameServerProof(currentServerProof(remoteServers.get(serverEndpointKey(t.p))),pinnedProof)&&
      remoteServers.get(serverEndpointKey(t.p))?.capabilities?.includes("primary.desktopIncomingReview");
  }
  function pendingIncomingDismiss(){try{return !!localStorage.getItem(incomingDismissKey);}catch{return true;}}
  function openIncomingDismiss(messageId){
    const snapshot=t.remoteSnapshot,scope=t.remoteIdentity,proof=pinnedProof;
    const valid=()=>active===t&&canReviewIncoming()&&t.remoteIdentity===scope&&sameServerProof(proof,pinnedProof);
    if(!valid())return notice("请先核对匹配新版 Server 与原主会话");
    closeHistory();
    const dialog=openRemoteIncomingDismissUI({name:bot.name,binding:snapshot.binding,proof,key:incomingDismissKey,messageId,valid,
      request:(op,extra={})=>api(snapshot,op,{...extra,primaryId:sessionId,botId:bot.id,expectedServer:proof}),
      onChanged:()=>{if(valid())void t.refresh();},
      onClose:()=>{if(historyDialog===dialog)historyDialog=null;if(valid()&&!historyDialog)incomingPane.querySelector("summary")?.focus({preventScroll:true});}
    });
    historyDialog=dialog;
  }
  function renderIncomingQueue(view){
    const oldDetails=incomingPane.querySelector("details"),oldList=incomingPane.querySelector(".remote-incoming-list"),top=oldList?.scrollTop||0;
    if(oldDetails)incomingOpen=oldDetails.open;
    const restoreList=oldList===document.activeElement,restoreFocus=incomingPane.contains(document.activeElement);
    incomingPane.replaceChildren();
    incomingPane.hidden=isTask;
    if(isTask)return;
    const canReview=canReviewIncoming(),pendingDismiss=pendingIncomingDismiss();
    if(pendingDismiss){
      const recover=btn(incomingPane,"rotate-cw","核对上次来信拒绝",()=>openIncomingDismiss(null));
      recover.className="remote-incoming-dismiss-recover";recover.disabled=!canReview;
    }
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
      if(canReview&&!pendingDismiss){
        const review=btn(line,"x","",()=>openIncomingDismiss(message.id));
        review.className="remote-incoming-dismiss-open";
        review.setAttribute("aria-label","审核并拒绝 "+(message.sourceName||"Bot")+" 来信 "+message.id);
        review.title="审核此条未开始来信；明确确认后才拒绝";
      }
    }
    list.scrollTop=top;
    if(restoreFocus)(restoreList&&details.open?list:summary).focus({preventScroll:true});
  }
  function renderQueue(view){
    renderIncomingQueue(view);
    endRemoteDrag();queueView=view;queuePane.replaceChildren();
    const items=Array.isArray(view.queue)?view.queue:[];
    queuePane.hidden=!items.length&&!view.queuePaused;
    if(queuePane.hidden)return;
    const h=row(queuePane,"remote-queue-title");
    el("strong",h,"远端队列 · "+items.filter(q=>q.state==="pending").length+" 待发送");
    el("b",h);
    if(view.queuePaused){
      const resume=btn(h,"play","继续",()=>void queueAction("Resume"));resume.dataset.remoteResume="true";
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
        if(remoteQueueMovable(view,entry.id)){
          const grip=btn(line,"grip-vertical","",()=>{});line.prepend(grip);
          grip.classList.add("remote-queue-grip");grip.dataset.remoteOrder="move";grip.draggable=true;
          grip.setAttribute("aria-label","拖动排序，Alt+上/下键移动");grip.setAttribute("aria-keyshortcuts","Alt+ArrowUp Alt+ArrowDown");grip.title="拖动排序 · Alt+↑ / ↓";
          const capture=()=>({view,scope:t.remoteIdentity,revision:view.queueRevision,sourceId:entry.id,proof:{...pinnedProof}});
          grip.onkeydown=e=>{
            if(!e.altKey||!["ArrowUp","ArrowDown"].includes(e.key))return;
            e.preventDefault();const drag=capture(),anchor=items[i+(e.key==="ArrowUp"?-1:1)],position=e.key==="ArrowUp"?"before":"after";
            if(anchor&&currentRemoteDrop(drag,anchor,position))void queueOrder(entry,anchor,position,false,null,drag);
          };
          grip.ondragstart=e=>{
            if(!e.isTrusted||!e.dataTransfer||grip.disabled||!dragAllowed()||view!==queueView){e.preventDefault();return;}
            endRemoteDrag();remoteDrag={...capture(),token:crypto.randomUUID()};
            e.dataTransfer.effectAllowed="move";e.dataTransfer.setData(dragType,remoteDrag.token);
            line.classList.add("remote-queue-dragging");
            // Pause only the short quiet poll, never authoritative validation.
            // An abandoned drag must not leave the remote pane stale.
            remoteDragTimer=setTimeout(endRemoteDrag,6000);
          };
          grip.ondragend=endRemoteDrag;
          const position=e=>e.clientY<line.getBoundingClientRect().top+line.getBoundingClientRect().height/2?"before":"after";
          line.ondragover=e=>{
            const where=position(e);if(!e.isTrusted||!e.dataTransfer?.types.includes(dragType)||!currentRemoteDrop(remoteDrag,entry,where))return;
            e.preventDefault();e.dataTransfer.dropEffect="move";
            line.classList.toggle("remote-drop-before",where==="before");line.classList.toggle("remote-drop-after",where==="after");
          };
          line.ondragleave=e=>{if(!line.contains(e.relatedTarget))line.classList.remove("remote-drop-before","remote-drop-after");};
          line.ondrop=e=>{
            const where=position(e),drag=remoteDrag,plan=currentRemoteDrop(drag,entry,where);
            if(!e.isTrusted||!drag||e.dataTransfer?.getData(dragType)!==drag.token||!plan){endRemoteDrag();return;}
            e.preventDefault();endRemoteDrag();void queueOrder(plan.entry,plan.anchor,where,false,null,drag);
          };
        }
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
      if(canOrder&&conflictEligible(view,entry)){
        const close=btn(line,"shield-check","核对并结束",()=>void closeRemoteConflict(entry));close.dataset.remoteOrder="close-conflict";
        close.title="仅结束已停止的会话冲突记录，结果仍未知，不重发";
      }
      if(["pending","blocked"].includes(entry.state))btn(line,"x","撤回",()=>void queueAction("Withdraw",entry));
      if(entry.state==="running")btn(line,"square","停止",()=>void queueAction("Stop",entry));
    }
  }
  const poll=setInterval(()=>{
    if(!disposed&&active===t&&!refreshing&&!sending&&!remoteDrag&&(verified||(recovery&&recovery.nextAt!==null&&recovery.nextAt<=now())))void t.refresh(true);
  },2500);
  t.dispose=()=>{endRemoteDrag();closeHistory();disposed=true;generation++;recovery=null;clearInterval(poll);};
  t.invalidate=()=>{generation++;pinnedProof=null;recovery=null;clearRemoteData();controls();};
  t.refresh=async(quiet=false)=>{
    if(refreshing)return;
    endRemoteDrag();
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
    let completeRefresh;
    const completion=new Promise(resolve=>{completeRefresh=resolve;});
    refreshCompletion=completion;refreshing=true;
    try{
      refresh.disabled=true;controls();
      if(recovering)status.textContent="正在重连 · 核对原 Server 与工作区…";
      else if(!quiet)status.textContent="正在核对远端身份与读取真实历史…";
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
        const state=small(receipt,entry.kind==="owner"&&r.providerConflictClosed===true&&r.originalResult==="unknown"?"已核对结束 · 原结果未知":
          entry.kind==="peer"&&r.state==="pending"?(incomingDeliveryLabels[r.delivery]||remoteStatus(r.state)):
          entry.kind==="peer"&&r.ownerDismissed===true?"已拒绝 · 未执行":remoteStatus(r.state));
        const runId=entry.kind==="peer"?r.taskId:r.id;if(runId)state.title="执行 ID · "+runId;
        if(r.result)el("div",receipt,r.result);
        if(r.error||r.reason)el("div",receipt,r.ownerDismissed===true?"所有者明确拒绝；未开始执行。":r.error||(r.reasonCode&&incomingReasonLabels[r.reasonCode])||r.reason);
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
    }finally{
      refreshing=false;if(refreshCompletion===completion)refreshCompletion=null;completeRefresh();
      if(!disposed){refresh.disabled=false;controls();paint();if(token!==generation&&active===t)void t.refresh();}
    }
  };
  controls();records(p);paint();void t.refresh();
}
const sidebarDepth=new Map();
function groupPortrait(tile, members) {
  if (!members.length) return tile.append(icon("users"));
  const visible = members.length > 4 ? 3 : members.length;
  tile.classList.add("member-portraits");
  tile.dataset.size = Math.min(members.length, 4);
  tile.title = members.map(member=>member.name).join("、");
  tile.removeAttribute("aria-hidden");
  tile.setAttribute("role","img");
  tile.setAttribute("aria-label","群成员 · "+tile.title);
  for (const member of members.slice(0,visible)) badge(tile,member);
  if (members.length > visible) {
    const extra = members.length - visible;
    el("span",tile,extra>99?"99+":"+"+extra);
  }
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
  if(projectOrder.some(w=>w.target)){
    const bar=row(box,"remote-overview-entry");
    const browse=control(btn(bar,"network","跨工作区 SSH Bots",()=>void openRemoteOverview()),"remote-overview","open");
    browse.title="只浏览已缓存的远端 Bot 快照；读取和打开会话需明确操作";
  }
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

  let attention = 0;
  const cardStates = new Map();
  // Count the same activities the user can open. No background project connections.
  projectActivity = new Map();
  for (const {category,group} of centerRows()) {
    if (category === "attention") attention++;
    else if (category !== "running" && category !== "queued") continue;
    const owner = group.mode==="solo" ? group.profile?.id : group.teamId || group.id;
    if (owner && (!group.p.target || key(group.p)===key(p))) {
      if (!cardStates.has(owner)) cardStates.set(owner,{attention:0,running:0,queued:0});
      cardStates.get(owner)[category]++;
    }
    const id = key(group.p);
    if (!projectActivity.has(id)) projectActivity.set(id, {attention:0, running:0, queued:0});
    projectActivity.get(id)[category]++;
  }
  for (const project of projectOrder) {
    const button = projectButtons.get(project);
    if (button) updateProjectBadge(project, button.nextElementSibling);
  }
  const inboxMessages = typeof botInboxPendingCount === "function" ? botInboxPendingCount() : 0;
  const pending = attention + inboxMessages;
  $("#attention").textContent = pending > 99 ? "99+" : pending || "";
  $("#inbox").setAttribute("aria-label", "活动中心与任务收件箱" + (attention ? ` · ${attention} 项需处理` : "") + (inboxMessages ? ` · ${inboxMessages} 条 Bot 消息待处理` : ""));
  const background = typeof botInboxActiveCount === "function" ? profiles().reduce((n, profile) => n + botInboxActiveCount(profile.id), 0) : 0;
  const runCount = $("#runCount");
  const external=primaryActiveTasks.filter(t=>["cli","desktop"].includes(t.origin) && t.state!=="unknown" && !runs.has(t.sessionId));
  const total=runs.size+external.length;
  runCount.hidden = !(total || background);
  runCount.textContent = runCount.hidden ? "" : (total+background>99 ? "99+" : total+background)+" 运行中";
  runCount.title = `${total} 个运行中，${background} 个收件箱后台任务`;
  const contacts = new Map();
  function add(id, name, agent, profile) {
    if (!contacts.has(id)) contacts.set(id, { id, name, agent, profile, chats: [] });
    return contacts.get(id);
  }
  const catalog = new Map(profiles().map(profile=>[profile.id,profile]));
  for (const profile of catalog.values()) add(profile.id, profile.name, profile.agent, profile);
  for (const room of savedRooms()) add(room.id, room.name).room = room;
  for (const g of projectGroups(p)) {
    const b = g.bots[0];
    if (g.mode === "solo")
      add(g.profile?.id || b.agent, g.profile?.name || b.name || legacyNames[b.agent], b.agent, g.profile).chats.push(g);
    else add(g.teamId || g.id, g.teamName || g.bots.map((b) => b.name).join(" · ")).chats.push(g);
  }
  for (const t of tabsFor(p)) if (!t.group && t.teamId) add(t.teamId, t.teamName || "新 Bot 群");
  // Group cached activities by local Bot ID without connecting to other workspaces.
  const workspaces = new Map(projectOrder.filter(w=>!w.target).map(w=>[key(w),w]));
  const children = new Map();
  for (const g of groups) {
    if (g.activityOrigin) {
      const id = g.activityOrigin.primaryId;
      if (!children.has(id)) children.set(id,[]);
      children.get(id).push(g);
    }
  }
  for (const group of groups) {
    if (!group.primary || group.p.target || !group.profile || group.mode!=="solo") continue;
    const owner = contacts.get(group.profile.id);
    const workspace = workspaces.get(key(group.p));
    if (!workspace || !owner?.profile || owner.profile.remote ||
        !catalog.has(group.profile.id) || group.bots[0]?.profileId!==group.profile.id) continue;
    const registered = primaryRegistry.get(key(workspace)+":"+group.profile.id);
    if ((registered && registered!==group.id) || (workspace===p && !registered)) continue;
    for (const item of visibleActivities(group,children.get(group.id)||[]))
      (owner.activities ||= []).push({item,parent:group,workspace});
  }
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
    el("strong", heading, "工作群");
    small(heading, teams.length).className = "sidebar-count";
    groupList = el("div", box);
    groupList.className = "sidebar-card-list";
    groupList.setAttribute("role", "group");
    groupList.setAttribute("aria-label", "Groups");
  }
  const draftsByOwner=new Map();
  for(const t of tabsFor(p))if(!t.group){
    const owner=t.profile?.id || t.teamId || (t.mode==="solo" ? t.agent : null);
    if(!draftsByOwner.has(owner))draftsByOwner.set(owner,[]);
    draftsByOwner.get(owner).push(t);
  }
  for (const c of [...people, ...teams]) {
    const id = key(p) + ":" + c.id;
    const draftsHere = draftsByOwner.get(c.id)||[];
    const count = c.chats.length + draftsHere.length;
    const primary = c.agent && c.profile ? c.chats.find(g => g.primary === true) : null;
    const hasPrimary = !!(c.agent && c.profile && !p.target && !c.profile.remote);
    const activeCard = !active && (draftsHere.includes(chatTab) || c.chats.includes(selectedGroup));
    const backgroundCount = c.profile && typeof botInboxActiveCount === "function" ? botInboxActiveCount(c.profile.id) : 0;
    const card = el("div", c.agent ? botList : groupList);
    card.className = "bot-card" + (c.agent ? "" : " group-card") + (activeCard ? " selected-card" : "");
    card.dataset.cardId = c.id;
    const head = row(card, "contact");
    const counts = cardStates.get(c.id);
    if (counts) {
      const state = counts.attention ? "attention" : counts.running ? "running" : "queued";
      const label = [counts.attention && counts.attention+" 项待处理", counts.running && counts.running+" 项进行中",
        counts.queued && counts.queued+" 项排队中"].filter(Boolean).join("，");
      head.dataset.state = state;
      card.setAttribute("role","group");
      card.setAttribute("aria-label",c.name+" · "+label);
      head.title = label;
    }
    const start = () => {
      if (c.agent) {
        localStorage["preferred:" + key(p)] = c.agent;
        newConversation("solo", { profile: c.profile });
      } else {
        if (c.room) return createRoom(c.name, c.room.members, c.id);
        const g = c.chats[0];
        if (!g) return activateTab(p, draftsHere[0]);
        if (g.mode === "room") return createRoom(c.name, roomMembers(g), c.id);
        roster = g.bots.map(({ profileId, name, agent, model, color, avatar, memory, role }) =>
          ({ profileId, name, agent, model, color, avatar, memory, role }));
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
      const latest = c.chats.includes(selectedGroup) ? selectedGroup : c.chats[0];
      const members = latest?.mode==="room" ? roomMembers(latest) :
        latest?.bots || c.room?.members || draftsHere[0]?.roster || [];
      groupPortrait(tile, members.map(b=>catalog.get(b.profileId)||b));
    }
    const identity = el("div", head);
    identity.className = "card-identity";
    const name = hasPrimary ? control(el("button",identity),id,"primary") : el("div",identity);
    name.className = c.agent ? "botName" : "groupName";
    el("u", name, c.name);
    name.title = c.name;
    if (hasPrimary) {
      name.title = c.name+" · 打开主会话 · "+p.root;
      name.setAttribute("aria-label",name.title);
      name.onclick = () => openPrimary(p,c.profile);
    }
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
    if (!count && !hasPrimary && !c.activities?.length) continue;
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
      if(t)draftThreads.set(t,button);
      button.title = isPrimary && g?.title && g.title !== title ? title + " · " + g.title : title;
      button.setAttribute("aria-current", String(current));
      button.append(icon(isPrimary || !hasPrimary ? "message-circle" : "list-todo"));
      el("u", button, title);
      button.onclick = open;
      if (isPrimary) return { line, button };
      const remove = control(btn(line, "trash-2", "", () => eraseThread(p, t?draftTitle(t):title, g, t)), threadId, "remove");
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
      const execution=g.primary && (runs.get(g.bots[0].id) ||
        primaryViews.get(g.id)?.turns.findLast(t=>["cli","desktop"].includes(t.origin) && ["running","cancelling"].includes(t.state)));
      if (c.agent && g.bots[0].agent !== c.agent) {
        states.push(engines[g.bots[0].agent]);
        stateLabel(engines[g.bots[0].agent], "thread-engine");
      }
      if (execution && !execution.user?.activityPlan?.length && !execution.activityPlan?.length &&
          (execution.progress||execution.lastTool||execution.connection==="retrying")){
        const note=executionIssue(execution)||execution.progress||execution.lastTool;
        const preview=stateLabel("", "primary-progress");
        el("span",preview).className="processing-spinner";
        el("span",preview,note);
        button.title=title+" · "+note;
        states.push("运行中",note);
        line.classList.add("thread-running");
      } else if (primaryExecution && !g.bots.some(busy)) {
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
      } else if (hasWorkflow(g)) {
        states.push("待继续");
        stateLabel("待继续","needs-confirmation");
      }
      const queued = sidebarPendingCount(g);
      const questions = !g.closed && g.bots.reduce((n,b)=>n+unanswered(b).length,0);
      if (questions) {
        states.push(questions+" 个问题待回答");
        stateLabel(questions+" 待答","needs-confirmation");
      }
      if (queued) {
        states.push(`${queued} 条待发送消息`);
        const tag = stateLabel(`${queued} 排队`, "thread-queue");
        tag.title = `${queued} 条待发送消息`;
      }
      button.setAttribute("aria-label", [title, ...states].join(" · "));
    }
    const linkedActivities=new Set();
    if (hasPrimary) {
      if (primary) history(primary, true);
      else thread("主会话", false, () => openPrimary(p, c.profile), null, null, true);
    }
    if(c.activities)activityThreads(threads,c,control,linkedActivities);
    for (const t of draftsHere) thread(draftTitle(t), t === chatTab, () => activateTab(p, t), null, t);
    const depth=sidebarDepth.get(id)||24;
    let shown=0,hidden=0;
    for (const g of c.chats) if (g !== primary && !linkedActivities.has(g)) {
      if(shown<depth || g===selectedGroup || g.approval || g.bots.some(busy)) {
        history(g);shown++;
      }else hidden++;
    }
    if(hidden){
      const more=control(btn(threads,"chevron-down","更早的会话 · "+hidden,()=>{
        sidebarDepth.set(id,depth+40);records(p);
      }),id,"earlier");
      more.className="more-threads";
    }
    if(depth>24){
      const less=control(btn(threads,"arrow-up","收起历史",()=>{
        sidebarDepth.delete(id);records(p);
      }),id,"collapse");
      less.className="more-threads";
    }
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
  if(chatTab&&!chatTab.group){
    chatTab.roster=roster;
    persistTabOrder(current,liveTabOrder(current));
  }
  try {localStorage["team:" + projectKey] = JSON.stringify(roster);}
  catch {notice("无法保存默认团队，请检查本机存储空间");}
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
function teamView(p, capture = true, retainLog = false, workflowChanges) {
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
    files.sync();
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
    const actions=row(area,"workspace-actions");
    if (profiles().length || projectGroups(p).length) {
      const quick=btn(actions,"search","快速打开",()=>palette.open());
      el("kbd",quick,window.uwa.mac?"⌘ P":"Ctrl P");
    }
    btn(actions, "plus", "新建 Bot", () => $("#createBot").click());
    if(!p.agents.length)engineUI.offer(area,p);
    const recent=projectGroups(p).find(g=>!g.closed && g.bots.some(b=>b.log.length));
    if (recent) {
      const resume=btn(area,"history","继续 "+(recent.profile?.name || recent.teamName || "")+" · "+recent.title,()=>openChat(p,recent,recent.bots[0]));
      resume.className="recent-thread";
    }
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
  files.sync();
  // Keep the mounted history in place across admission, tool events and
  // completion. Never move an iframe or reuse a log across conversations.
  // Keep independent members' transcripts mounted on workflow status updates.
  // Require an exact group, focus and ordered lane match before reusing DOM.
  const lanes = workflowChanges && !selectedGroup.approval && !archived(selectedGroup) &&
    board.querySelector(".flow-card")?.dataset.workflowId === selectedGroup.id &&
    board.querySelector(".lanes");
  const visible = lanes && selectedGroup.bots.filter(b => focusBot === "all" || focusBot === b.id);
  const keepLanes = lanes && lanes.children.length === visible.length &&
    visible.every((b,i) => lanes.children[i].querySelector(":scope > .log")?.id === "log-"+b.id);
  const retained = retainLog && selectedGroup && !selectedGroup.approval && !archived(selectedGroup)
    ? board.querySelector(".lane.focused > .log") : null;
  if (keepLanes) {
    for (const child of [...board.children]) if (child !== lanes) child.remove();
  } else if (retained) {
    for (const child of [...board.children]) if (!child.contains(retained)) child.remove();
  } else board.replaceChildren();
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
  } else if (selectedGroup) renderGroup(selectedGroup, retained, keepLanes && {lanes,workflowChanges});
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
  // The chat tools temporarily release space when they are remounted.
  // Reveal the active tab at the final width, preserving sticky close slots.
  revealActiveTab();
  // The model bar and composer change the available height. Position logs
  // only after both are mounted, before the timeline reads their geometry.
  for (const log of board.querySelectorAll(".lane > .log")) {
    const conversation = selectedGroup ? ["group",selectedGroup.id] : ["draft",chatTab.id];
    readingPositions.restore(log,key(p),conversation,log.id);
  }
  bindTimelines(selectedGroup?.id);
}
function newConversation(next, extra = {}) {
  chatTab = { id: "draft:"+uid(), ...extra };
  tabsFor(current).push(chatTab);
  selectedGroup = null;
  focusBot = null;
  mode.value = next;
  show(current);
  brief.focus();
}
function clearContext(owner) {
  // A primary session retains its own provider continuation in SQLite.
  // Start an independent task without copying its session, log or queue.
  const b=selectedGroup?.bots[0] || chatTab;
  if(!selectedGroup && !brief.value.trim() && !files.hasDraft(chatTab.id)){
    notice("当前已经是空白会话");
    return;
  }
  const harness=b.harness || b.agent || owner?.agent;
  newConversation("solo",{
    ...(owner ? {profile:owner}:{}),harness,model:b.model,
    harnessModels:{...b.harnessModels},efforts:{...b.efforts},
  });
  notice("已开始独立会话，原对话和草稿已保留");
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
  const available = profiles().filter(b => !b.remote);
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
      roster = selected.map(b => teamMember(current, b));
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
function roomLog(g, currentTurnOnly = false) {
  const log = $("#roomLog");
  if (!log) return;
  const reading = captureReading(log);
  streamNodes.delete(log);
  const messages = roomMessages(g);
  const start = currentTurnOnly ? trimToTurn(log, messages) : 0;
  if (!start) log.replaceChildren();
  if (!messages.length && g.mode === "room" && !archived(g) && !g.bots.some(busy)) {
    const members = roomMembers(g);
    const intro = el("div", log);
    intro.className = "chat-intro room-intro";
    const faces = row(intro, "room-faces");
    for (const b of members.slice(0, 5)) badge(faces, b);
    el("h2", intro, g.teamName);
    el("p", intro, members.length + " 位成员 · 默认由 " + members[0].name + " 回复");
    const actions = row(intro);
    if (members.length > 1)
      btn(actions, "at-sign", "点名协作", () => {
        brief.focus();
        brief.setRangeText("@", brief.selectionStart, brief.selectionEnd, "end");
        brief.dispatchEvent(new Event("input"));
      });
    btn(actions, "settings-2", "设置本次协作", () => editRoomSession(g));
  }
  for (let i = start; i < messages.length; i++) {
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
      drawReply(block, m.source, m.sender, false, g.bots);
    } else if (m.kind === "user") appendMentions(block, m.body, g.bots);
    else {
      const hint=m.kind==="error" && failureHint(m.source?.engineFailure);
      if(hint)el("div",block,hint).className="engine-failure-hint";
      block.append(m.body);
    }
    files.render(block,m,g.p);
  }
  for (const b of g.bots.filter(busy)) liveProgress(log,b,g,b.name);
  firstLogRows.set(log, log.firstElementChild);
  restoreReading(log,reading);
}
function editRoomSession(g) {
  const members = roomMembers(g);
  const available = profiles().filter(b => !b.remote && !members.some(m => m.profileId === b.id));
  const lead = members[0];
  if (!lead || !live(g)) return;
  const locked = () => admissions.has(g.id) || queue(g,null).length ||
    g.bots.some(b => busy(b) || b.pendingRun || b.state === "状态未知");
  if (locked()) return notice("请在执行和排队结束后调整本次协作");
  modal("本次协作", [["memory", "共享说明（可选）", g.roomBrief, "textarea"]], async ({memory}) => {
    if (!live(g) || locked()) throw Error("会话状态已变化，请稍后重试");
    const people = profiles().filter(p => !p.remote);
    if (!members.length || !members.some(b => b.id === owner.value) ||
        members.some(b => b.profileId && !people.some(p => p.id === b.profileId)))
      throw Error("成员已变化，请重新选择");
    const before = { roomLead:g.roomLead, roomBrief:g.roomBrief, bots:g.bots };
    const active = new Set(members.map(b => b.id));
    const additions = members.filter(b => !g.bots.includes(b));
    // Retain departed authors and their history, without changing the order
    // of stored members or the stable IDs used by tabs and drafts.
    g.bots = [...g.bots, ...additions].map(b => ({...b, leftRoom:!active.has(b.id)}));
    g.roomLead = owner.value;
    g.roomBrief = memory.trim();
    try { await persistGroup(g); }
    catch (error) { Object.assign(g,before); throw error; }
    if (live(g)) teamView(current);
  });
  const fields = $("#fields");
  const notes = fields.querySelector("textarea");
  notes.maxLength = 2000;
  notes.placeholder = "例如，文案面向新用户，交付前请附上验证结果。";
  const section = el("div", fields);
  section.className = "room-config";
  fields.prepend(section);
  const list = el("div", section);
  list.className = "chosenBots";
  const invite = el("select", section);
  invite.setAttribute("aria-label", "邀请成员加入本次会话");
  const label = el("label", section, "未点名时由谁回复");
  const owner = el("select", section);
  label.htmlFor = owner.id = "room-owner";
  const draw = () => {
    const saved = owner.value || lead.id;
    list.replaceChildren();
    owner.replaceChildren();
    for (const member of members) {
      const remove = btn(list, "x", member.name, () => {
        if (members.length < 2) return;
        members.splice(members.indexOf(member), 1);
        const profile = profiles().find(p => p.id === member.profileId && !p.remote);
        if (profile) available.push(profile);
        draw();
      });
      remove.type = "button";
      remove.disabled = members.length < 2 || !member.profileId;
      remove.setAttribute("aria-label", "移出本次会话 " + member.name);
      owner.add(new Option(member.name,member.id));
    }
    if (members.some(b => b.id === saved)) owner.value = saved;
    invite.replaceChildren(new Option(available.length ? "添加成员…" : "全部成员已加入",""));
    invite.disabled = !available.length;
    for (const p of available) invite.add(new Option(p.name,p.id));
  };
  invite.onchange = () => {
    const index = available.findIndex(p => p.id === invite.value);
    if (index < 0) return;
    const [profile] = available.splice(index,1);
    members.push(g.bots.find(b => b.profileId === profile.id) ||
      {...teamMember(g.p,profile),id:uid(),log:[]});
    draw();
  };
  draw();
  small(fields, "仅影响本会话。新成员可见近期群聊和共享说明。移出成员会保留历史消息。");
  $("#modal .primary").textContent = "保存";
}
function renderRoom(g, retained) {
  $("#title").textContent = g.teamName;
  if (retained) {
    roomLog(g,true);
    return;
  }
  const lane = el("div", board);
  lane.className = "lane focused";
  const bar = row(lane, "room-bar");
  const members = row(bar, "roomMembers");
  const people = roomMembers(g);
  for (const b of people) {
    const item = el("button", members);
    badge(item, b);
    el("u", item, b.name);
    if (b === people[0]) small(item, "默认");
    item.title = "@" + b.name;
    item.onmousedown = event => event.preventDefault();
    item.onclick = () => {
      const start = brief.selectionStart, end = brief.selectionEnd;
      const address = memberAddress(roomMembers(g), b, brief.value.slice(0,start), brief.value.slice(end));
      brief.setRangeText(address, start, end, "end");
      brief.dispatchEvent(new Event("input"));
      hideSuggestions();
    };
  }
  const edit = btn(bar, "settings-2", "", () => editRoomSession(g));
  edit.title = "设置本次协作";
  edit.setAttribute("aria-label",edit.title);
  const log = el("div", lane);
  log.className = "log";
  log.id = "roomLog";
  roomLog(g);
  brief.placeholder =
    "发消息给 " + people[0].name + "，/ 选指令，@ 其他成员或引用文件";
  $("#dispatch").lastChild.textContent = "发送";
}
async function confirmRoomRoute(g,text,previous) {
  const members = roomMembers(g);
  const {found, recipients, issues} = roomRoute(members,text);
  if (!recipients.length) return;
  if (recipients.some(b => !current.agents.includes(b.agent))) {
    notice("所选成员的引擎未安装");
    return;
  }
  const changed = previous && (previous.length !== recipients.length ||
    recipients.some(b => !previous.includes(b.id)));
  if (issues.length || changed || (!previous && recipients.length > 1)) {
    const signature = bots => JSON.stringify(bots.map(b => [b.id,b.name,b.agent,b.model,memberEffort(b)]));
    const before = signature(members);
    const details = [previous ? "确认保存群聊消息？" : "确认群聊收件人？"];
    for (const issue of issues.slice(0,4))
      details.push((issue.reason === "ambiguous" ? "名称有歧义" : "未找到群成员") + " · " + issue.token.slice(0,36));
    if (issues.length > 4) details.push("另有 " + (issues.length - 4) + " 处点名未识别");
    if (changed) details.push("原收件人 · " + previous.map(id => g.bots.find(b => b.id === id)?.name || "已移除").join("、"));
    details.push((found.length ? "仅发送给 " : "发送给默认成员 ") + recipients.map(b => b.name).join("、"));
    if (recipients.length > 1) details.push("多个 Bot 将同时操作当前项目。");
    if (issues.length) details.push("取消后可修改点名。");
    if (!await confirmOwner(details.join("\n"))) return;
    if (signature(roomMembers(g)) !== before) {
      notice("群成员或设置已变化，请重新确认");
      return;
    }
  }
  return recipients;
}
async function sendRoom(g,text,raw) {
  const context=brief.dataset.context,project=current;
  if(text.length>100000)return notice("消息最多 100000 字符");
  const recipients = await confirmRoomRoute(g,text);
  if(!recipients||current!==project||!live(g)||brief.dataset.context!==context||brief.value!==raw||g.approval||workflows.has(g.id))return;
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
    efforts: effortMap(chatTab.efforts),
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
function mountEffort(parent, owner, engine, model, change) {
  parent.querySelector(":scope > .effort-slot")?.remove();
  const slot=el("div",parent);
  slot.className="effort-slot";
  return effortControl(slot,{owner,engine,model,change,icon});
}

function harnessPicker(parent, p, active, change) {
  const wrap = row(parent, "harness");
  wrap.append(icon("cpu"));
  const select = choice(wrap, Object.entries(engines), active, change);
  select.setAttribute("aria-label", "切换引擎（Harness）");
  engineUI.bind(select,p,{harness:true});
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
  if (model !== undefined) {
    bot.model = model;
    bot.modelSelected = true;
  }
  refresh(g);
  brief.focus({preventScroll:true});
}
function conversationModel(g) {
  const members = g.mode === "room" ? roomMembers(g) : g.bots;
  const multiple = g.mode === "room" || focusBot === "all";
  const active = members.find(b => b.id === g.modelTarget) || members[0];
  if (!active) return;
  if (multiple && members.length > 1) {
    const field = el("label",scope,"配置");
    field.className = "member-config";
    const target = choice(field, members.map(b => [b.id, b.name]), active.id,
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
    const picker = mountModel(slot, { ...g.p, ...bot.work }, bot.agent, bot.model, value => {
      if (!picker.isConnected || !live(g)) return;
      // Older persisted queues lack a model snapshot. Capture the original
      // choice before the first edit, including an explicit engine default.
      for (const entry of queue(g, g.mode === "room" ? null : bot)) {
        if (entry.recipients && !entry.recipients.includes(bot.id)) continue;
        (entry.models ||= {})[bot.id] ??= bot.model || "";
      }
      bot.model = value;
      bot.modelSelected = true;
      refreshEffort?.();
      saveGroup(g);
    });
    const refreshEffort=mountEffort(scope,bot,bot.agent,picker,()=>saveGroup(g));
    if (select.disabled) picker.querySelector("summary").title = "只影响之后发送的消息，不改变已排队的模型";
    if(!select.disabled && !current.agents.includes(bot.agent) && !current.agents.includes("opencode"))
      engineUI.offer(engine,current,select);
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
        refreshEffort?.();
        persistTabOrder(p,liveTabOrder(p));
      },
    );
    control.id = "soloModel";
    currentTab.model = control.value;
    const refreshEffort=mountEffort(scope,currentTab,key,control,()=>persistTabOrder(p,liveTabOrder(p)));
    help.replaceChildren();
    details.open = !installed;
    if (installed) {
      btn(help, "log-in", "在终端登录或检查账号", () => launch(key));
    } else {
      help.append(p.agents.length?"请切换到可用的引擎":"先安装一个引擎即可开始对话");
      if(!p.agents.includes("opencode"))engineUI.offer(area,p,engine);
    }
    btn(help, "settings-2", "管理引擎与更新", () => engineUI.manage(p,engine));
    $("#dispatch").disabled = !installed;
    paint();
  }
  draw();
  brief.placeholder =
    "给 " +
    (chatTab.profile?.name || legacyNames[activeEngine]) +
    " 发消息，/ 选指令，@ 提及 Bot 或引用文件";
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
  for (const {start,end} of botMentions(bots, text)) {
    parent.append(text.slice(offset,start));
    const mark = el("mark",parent,text.slice(start,end));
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
    if (node.data.includes("@") && !node.parentElement.closest("pre,code,a,blockquote,button,mark,.katex")) nodes.push(node);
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
  delete suggestions.dataset.ambiguous;
  for (const button of buttons) button.classList.toggle("current", button === selected);
  selected.scrollIntoView({block:"nearest"});
}
const briefIME=imeGuard(brief);
const slash=installSlashCommands({
  brief,icon,notice,
  onDismiss(){updateDraftTitle(chatTab);updateDispatch(selectedGroup);},
  context(){
    const owner=(selectedGroup||chatTab)?.profile;
    return {project:current,botId:!current?.target && !owner?.remote && owner?.id};
  },
  readSkills:p=>serviceRequest("extension.list",{root:p.root}),
  actions(){
    const owner=(selectedGroup||chatTab)?.profile;
    const botId=!owner?.remote?owner?.id:undefined;
    const local=current && !current.target && !owner?.remote;
    const model=$("#modelBar .model-picker");
    const effort=$("#modelBar .effort-trigger:enabled");
    const engine=$("#modelBar .harness select:enabled");
    const button=id=>{
      const b=$("#"+id);
      return b && !b.disabled && !b.closest("[hidden]") && (()=>b.click());
    };
    return {
      new:(selectedGroup?.mode||mode.value)==="solo" && !owner?.remote &&
        (()=>newConversation("solo",owner?{profile:owner}:{})),
      clear:(selectedGroup?.mode||mode.value)==="solo" && !owner?.remote &&
        (()=>clearContext(owner)),
      model:model && (()=>{model.open=true;}),
      effort:effort && (()=>effort.click()),
      engine:engine?.openEngineMenu && (()=>engine.openEngineMenu()),
      attach:button("addAttachment"),screenshot:button("captureScreen"),mention:button("ref"),
      schedule:local && (()=>manageSchedules({botId})),
      skills:local && (()=>openExtensions({botId})),
      history:()=>palette.open("#"),commands:()=>palette.open(">"),
      engines:()=>engineUI.manage(current,engine),
    };
  },
});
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
  hideSuggestions();
  const composing=briefIME.active||event?.isComposing;
  if(!composing)slash.input(event);
  if(!slash.open)updateDraftTitle(chatTab);
  updateDispatch(selectedGroup);
  if(composing||slash.open)return;
  const end = brief.selectionStart;
  const before = brief.value.slice(0,end);
  if (!current || !before.includes("@")) return;
  const candidates = mentionCandidates();
  const suffix = brief.value.slice(end);
  const prefix = mentionQuery(candidates,before,suffix);
  if (prefix === null) return;
  const seq = mentionSeq;
  const base = prefix.slice(0, prefix.lastIndexOf("/") + 1);
  if (base.startsWith("/") || base.includes("..") || base.includes("\\"))
    return;
  suggestions.replaceChildren();
  if (!base) {
    const folded = prefix.toLowerCase();
    const matches = candidates.filter(b => b.name.toLowerCase().includes(folded));
    const rank = b => b.name === prefix ? 0 : b.name.toLowerCase() === folded ? 1 : 2;
    matches.sort((a,b) => rank(a) - rank(b));
    for (const member of matches) {
      const button = el("button", suggestions);
      badge(button, member);
      el("u", button, "@" + member.name);
      small(button,engines[member.agent]);
      button.onclick = () => {
        const start = end - prefix.length - 1;
        const address = memberAddress(candidates,member,before.slice(0,start),suffix);
        brief.setRangeText(address, start, end, "end");
        brief.dispatchEvent(new Event("input"));
        hideSuggestions();
        brief.focus();
      };
    }
    suggestions.hidden = !suggestions.children.length;
    selectSuggestion();
    // Enter alone must not silently resolve e.g. @LUNA to Luna or luna.
    if (matches.length > 1 && rank(matches[0]) < 2 && rank(matches[0]) === rank(matches[1]))
      suggestions.dataset.ambiguous = "true";
  }
  // Bot choices are local and immediate. Wait for typing to settle before
  // listing a directory (which may involve SSH), and skip accepted chips.
  await new Promise(resolve => setTimeout(resolve, 80));
  if (seq !== mentionSeq || briefIME.active || brief.selectionStart !== end) return;
  let list;
  try {
    list = await api(current, "list", { path: base });
  } catch {
    return;
  }
  if (seq !== mentionSeq || briefIME.active || brief.selectionStart !== end) return;
  const q = prefix.slice(base.length).toLowerCase();
  for (const [file, isDir] of list
    .filter(([n]) => n.toLowerCase().includes(q))
    .slice(0, 10)) {
    btn(suggestions, isDir ? "folder" : "file", base + file, () => {
      const text = fileMention(candidates,base,file,isDir);
      brief.setRangeText(text, end - prefix.length, end, "end");
      hideSuggestions();
      if(brief.dataset.context)drafts.set(brief.dataset.context,brief.value);
      updateDraftTitle(chatTab);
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
  for (const b of roster) b.slotId ||= uid();
  for(const b of roster) {
    b.after=(b.after||[]).filter(id=>roster.some(member=>member.slotId===id));
  }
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
      : "先安装一个引擎，再给成员分配任务。",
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
  btn(actions, "cpu", "管理引擎", () => engineUI.manage(p));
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
  const savedBots = profiles().filter(b => !b.remote);
  if (savedBots.length) {
    choice(
      actions,
      [["", "加入已有 Bot"], ...savedBots.map((b) => [b.id, b.name])],
      "",
      (id) => {
        const profile = savedBots.find((b) => b.id === id);
        if (!profile) return;
        if (roster.length >= 6) return notice("每组最多 6 个 Bot");
        if (roster.some((b) => b.profileId === profile.id || b.name === profile.name))
          return notice("这位 Bot 已加入");
        roster.push(teamMember(p, profile));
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
          ...(!b.profileId ? [["name", "显示名称", b.name]] : []),
          ["memory", "每次任务附带的项目记忆（可选）", b.memory || ""],
        ],
        (data) => {
          if (!b.profileId) {
            const name = data.name.trim();
            validateBotName(name);
            if (roster.some(member => member !== b && member.name === name))
              throw Error("请使用不同的成员名称");
            b.name = name;
          }
          b.memory = data.memory;
          storeTeam();
          teamView(p);
        },
      ),
    ).title = b.profileId ? "编辑本次项目记忆，名称请在 Bot 设置中修改" : "编辑身份和记忆";
    if (roster.length > 1)
      btn(h, "x", "", () => {
        roster.splice(i, 1);
        storeTeam();
        teamView(p);
      }).title = "移出团队";
    const engine = row(card);
    const drawModel = () => {
      modelSlot.replaceChildren();
      const control=mountModel(modelSlot, p, b.agent, b.model, (value) => {
        b.model = value;
        refreshEffort?.();
        storeTeam();
      });
      const refreshEffort=mountEffort(engine,b,b.agent,control,storeTeam);
    };
    const teamEngine=choice(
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
    engineUI.bind(teamEngine,p);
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
    if(mode.value==="parallel" && roster.length>1)
      dependencyChoices(card,b,roster,(prior,checked)=>{
        const before=b.after;
        b.after=checked?[...before,prior.slotId]:before.filter(id=>id!==prior.slotId);
        try {
          createWorkflow({mode:"parallel",bots:roster.map(m=>({...m,id:m.slotId}))});
          storeTeam();return true;
        } catch(e){b.after=before;notice(e);return false;}
      });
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
    check.onchange = () => {
      chatTab.isolated=isolated=check.checked;
      baseline.disabled=!check.checked;
      persistTabOrder(p,liveTabOrder(p));
    };
    scope.append("独立工作树");
    scope.title = "从指定提交创建独立分支，不含未提交文件";
    const tab=chatTab,chosen=tab.worktreeBase;
    const baseline=btn(scope,"git-branch",validWorktreeBaseline(chosen)?baselineLabel(chosen)+" · "+chosen.sha.slice(0,8):chosen===undefined?"基线：HEAD":"基线需核对",()=>{
      void chooseWorktreeBaseline({project:{...p},api,selected:tab.worktreeBase,
        isCurrent:()=>current===p&&chatTab===tab&&!selectedGroup&&isolated&&mode.value!=="relay"&&mode.value!=="solo",
        apply:choice=>{tab.worktreeBase=choice;persistTabOrder(p,liveTabOrder(p));teamView(p);}});
    });
    baseline.className="worktree-baseline-button";baseline.setAttribute("aria-label","选择工作树基线");baseline.disabled=!isolated;
    baseline.title=validWorktreeBaseline(chosen)?chosen.sha:"选择已存在的引用或历史提交";
  }
  brief.placeholder = "描述团队目标，/ 选指令，@ 引用文件…";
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
function refresh(g, {persist = true, retainLog = false, workflowChanges} = {}) {
  if (persist) saveGroup(g);
  if (g.activityOrigin) refreshActivityParent(g);
  if (g.primary) syncActivityChat(g);
  if (live(g)) {
    teamView(current, true, retainLog && (g.mode === "solo" || g.mode === "room"), workflowChanges);
  } else if (current) {
    records(current);
    paint();
  }
}
// Concurrent workflow steps can start or finish together. Save each change
// immediately but redraw the current view at most once per frame.
const pendingWorkflowViews = new WeakMap();
function refreshWorkflow(g,member) {
  saveGroup(g);
  const changes=pendingWorkflowViews.get(g) || new Set();
  if (member) changes.add(member);
  if (pendingWorkflowViews.has(g)) return;
  pendingWorkflowViews.set(g,changes);
  requestAnimationFrame(() => {
    pendingWorkflowViews.delete(g);
    if (groups.includes(g)) refresh(g, {persist:false,workflowChanges:changes});
  });
}
function last(b) {
  return b.log.filter((x) => x.kind === "reply").at(-1)?.body || "";
}
// These mutations are always followed by refresh(), which persists the log
// together with its queue state. Do not snapshot an intermediate cursor.
function remember(b, kind, body, metadata = {}) {
  b.log.push({ kind, body, time: now(), ...metadata });
}
function history(b) {
  return b.log
    .filter((x) => ["reply", "user"].includes(x.kind))
    .slice(-10)
    .map((x) => x.kind + ": " + x.body)
    .join("\n")
    .slice(-14000);
}
function run(g, b, message, taskType = "chat", room, resume = false, attachments=b.pendingRun?.attachments) {
  if (busy(b)) return Promise.resolve(false);
  const step=hasWorkflow(g) && stepFor(g,b,taskType);
  if (hasWorkflow(g) && !step) return Promise.resolve(false);
  if (step && !(activeStep(step) || resume && step.state==="unknown"))return Promise.resolve(false);
  if (step && resume)step.state="running";
  if (!resume && b.pendingRun && !draining.has(queueKey(g,b.pendingRun.room?null:b)))
    return Promise.resolve(false);
  if (!resume) {
    g.closed = false;
    g.time = now();
    groups.sort((a, b) => b.time - a.time);
    b.started = now();
    b.retry = { message, taskType, attachments };
    delete b.taskId;
    b.eventCursor = 0;
  }
  b.state = "运行中";
  const casual = room || g.mode === "solo";
  const botId = b.profileId || (g.mode === "solo" ? g.profile?.id : undefined);
  const delegateProfile = botId && profiles().find((p) => p.id === botId);
  const model = b.pendingRun?.model ?? b.model;
  const effort=b.pendingRun ? b.pendingRun.effort : memberEffort(b);
  const allowDelegation =
    !g.p.target &&
    g.mode === "solo" &&
    botId === g.profile?.id &&
    delegateProfile?.delegateEnabled === true;
  const prompt = [
    allowDelegation
      ? "用户允许本地自主委派。使用 uwa bot discover 查找成员，uwa delegate create BOT_ID --body TASK --key UNIQUE --check-json 使用用户已授权的固定参数 " +
        JSON.stringify(delegateProfile.delegateCheck) +
        " 委派，并用 uwa delegate wait ID 等待真实结果，汇报 diff、SHA、验证命令和退出码。子任务仅操作独立 Git 快照，不自动合并或推送。"
      : null,
    casual ? richGuide : null,
    g.primary ? activityGuide(visibleActivities(g), message, b.agent) : null,
    g.activityOrigin ? activityTaskGuide(g,!b.session && !g.activityOrigin.assignment && activityContext(g)?.reference) : null,
    g.mode === "solo" && !g.p.target ? proposalGuide : null,
    g.mode === "solo" && !g.p.target ? questionGuide : null,
    g.mode === "solo" && !g.p.target && botId ? scheduleGuide() : null,
    g.mode === "solo" && message.includes("@") ? "这是你和用户的私聊。@ 仅用于引用其他 Bot，除非用户明确要求转交或联系，否则不要转发消息或委派任务。" : null,
    "你的名字是" + (delegateProfile?.name || b.name) + "。",
    casual
      ? "自然回应当前消息。问候和闲聊直接回答，不要调用工具或检查项目。只有用户的请求需要时才操作工作区。"
      : "职责：" + b.role,
    casual && b.role ? "职责：" + b.role : null,
    b.memory ? "工作偏好：" + b.memory : null,
    room && g.roomBrief ? "本次协作共享说明：\n" + g.roomBrief : null,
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
    b.log.push({ kind: "user", time: now(), body: message, turn: room.turn, attachments });
  else if (!resume)
    remember(
      b,
      "user",
      taskType === "plan"
        ? "根据目标拟定成员分工"
        : taskType === "summary"
          ? "汇总各成员的执行报告"
          : message,
      b.pendingRun ? {queueId:b.pendingRun.id, decisionId:b.pendingRun.decisionId, mobileId:b.pendingRun.mobileId, attachments} :
        step ? {workflowRequestId:step.requestId} : {attachments},
    );
  return new Promise((resolve) => {
    const calls = new Map();
    if (resume)
      for (const entry of b.log.slice(
        b.log.findLastIndex((x) => x.kind === "user") + 1,
      )) {
        if (entry.tool?.id) calls.set(entry.tool.id, entry);
      }
    const user=(g.primary||g.activityOrigin) && (resume ? b.log.findLast(m=>m.kind==="user") : b.log[userLogIndex]);
    const token = { remote: !!g.p.target, replies: new WeakSet(), settings:{model,effort}, user,
      progress:user?.progressHistory?.at(-1)?.text };
    if (resume) {
      for (let i = b.log.length - 1; i >= 0 && b.log[i].kind !== "user"; i--)
        if (b.log[i].kind === "reply") token.replies.add(b.log[i]);
    }
    runs.set(b.id, token);
    let reply =
        resume && b.log.at(-1)?.kind === "reply" ? b.log.at(-1) : undefined,
      update, toolsChanged = false, activityChanged=false;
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
      if (error && !stop) {
        const reason=unknown?"":reportedFailure(error);
        remember(b, "error", String(error),reason?{engineFailure:reason}:{});
      }
      const result=unknown?"unknown":stop?"cancelled":error?"failed":"success";
      if(step)finishStep(g,step,result,now());
      if (g.mode === "solo" && !g.p.target && !unknown) {
        const start = resume ? b.log.findLastIndex(x => x.kind === "user") : userLogIndex;
        const user = b.log[start];
        if (user?.kind === "user") {
          const answer = b.log.slice(start + 1).findLast(x => x.kind === "reply");
          if((g.primary||g.activityOrigin) && answer && user.progressHistory?.length)answer.progressHistory=user.progressHistory;
          if (g.primary) {
            finishActivities(g,user,answer,result==="success",uid,now(),serviceActivities(g));
            serviceActivityCache.delete(g);
          }
          if (g.activityOrigin) recordActivityResult(g, answer, result === "success", now(), uid);
          if (answer && result === "success") {
            const schedule=botId && readSchedule(answer.body,()=>crypto.randomUUID());
            if (schedule) Object.assign(answer,schedule);
            const question = attachQuestion(b,answer,uid,now());
            const parsed = !question && readProposal(answer.body, profiles());
            if (parsed) Object.assign(answer, parsed);
          }
        }
      }
      const answered = !!b.pendingRun?.decisionId;
      finishQueuedRun(g,b,result);
      if(result!=="success" && queue(g,g.mode==="room"?null:b).some(item=>item.state==="pending"))
        (g.mode==="room"?g:b).queuePaused ||= unknown?"发送状态未知，先核对运行结果":stop?"已停止当前回复":"上一条消息失败";
      if (step) refreshWorkflow(g,b);
      else refresh(g, {retainLog:!answered});
      resolve(result==="success");
      scheduleQueues(g);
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
    if (step) refreshWorkflow(g,b);
    else refresh(g, {retainLog:!resume});
    const onEvent = (e) => {
      if (runs.get(b.id) !== token) return;
      if (step && e?.taskId && step.taskId && step.taskId!==e.taskId)
        return finish("收到其他执行的回执，请先核对原任务",false,true);
      const firstReceipt = e?.taskId && b.taskId !== e.taskId;
      if (firstReceipt) {
        if(step)step.taskId=e.taskId;
        if((g.primary||b.pendingRun||step)&&!resume&&b.log[userLogIndex]?.kind==="user")b.log[userLogIndex].taskId=e.taskId;
        b.taskId = e.taskId;
        b.eventCursor = 0;
        if(live(g)){renderQueue(g);paint();}
      }
      if (e?.seq && e.seq <= b.eventCursor) return;
      if (e?.seq) b.eventCursor = e.seq;

      if (!e) return finish("连接已断开", false, true);
      if (e.session) b.session = e.session;
      if(e.connection){
        token.connection=e.connection;
        toolsChanged=activityChanged=true;
      }
      if(g.primary && !g.p.target && e.activityPlan && declareActivity(user,e.activityPlan,visibleActivities(g),uid))
        activityChanged=true;
      if (typeof e.progress==="string" && e.progress.trim()) {
        token.progress=e.progress.trim().slice(0,180);
        if(user){
          const history=user.progressHistory ||= [];
          if(history.at(-1)?.text!==token.progress)history.push({text:token.progress,time:now()});
          if(history.length>12)history.shift();
        }
        toolsChanged=activityChanged=true;
      }
      if (e.tokens) b.tokens = (b.tokens || 0) + e.tokens;
      if (e.tool) {
        toolsChanged = true;
        recordTool(b.log, calls, e.tool);
        if(e.tool.name && token.lastTool!==e.tool.name) {
          token.lastTool=e.tool.name;
          if(!token.progress)activityChanged=true;
        }
      }
      if (e.text || e.attachments || e.attachmentNotice) {
        if (!reply || b.log.at(-1) !== reply) {
          reply = { kind: "reply", body: "", time: now(),...(g.primary&&b.taskId?{taskId:b.taskId}:{}) };
          token.replies.add(reply);
          b.log.push(reply);
        }
        if(e.text)reply.body += e.text;
        if(e.attachments || e.attachmentNotice) {
          reply.attachments=e.attachments;
          reply.attachmentNotice=e.attachmentNotice;
          reply.body=stripReport(reply.body);
        }
      }
      if (e.done) {
        if (step && Number.isSafeInteger(e.exitCode))step.exitCode=e.exitCode;
        return finish(e.error || (e.state==="failed" || (step && Number.isSafeInteger(e.exitCode) && e.exitCode!==0)?"任务执行失败":""), e.state === "cancelled",
          e.state === "unknown", e.localQueueAdmissionDenied);
      }
      // Persist the admission immediately. Subsequent chunks and their
      // matching event cursor are checkpointed together, including on finish.
      if (firstReceipt) saveGroup(g);
      else checkpointStream(g);
      if (!update && (e.text || e.tool || e.progress || e.connection || e.activityPlan))
        update = setTimeout(() => {
          update = null;
          if (live(g) && (toolsChanged || !updateStreamingReply(g, b, reply))) {
            if (g.mode === "room") roomLog(g,true);
            else renderLog(b, true);
          }
          if(activityChanged && (g.primary||g.activityOrigin)) {
            if(g.primary)refreshActivityBar(g);
            else refreshActivityParent(g);
            if(current)records(current);
          }
          if(g.primary)syncActivityChat(g);
          toolsChanged = activityChanged = false;
        }, 24);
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
      if (g.isolate && (!b.work || step)) {
        const work=await ensureWorktree(g.p,b.id,api,b.work,g.worktreeBase);
        if (!busy(b) || runs.get(b.id) !== token) return;
        b.work = work;
        saveGroup(g);
      }
      if(step) {
        // The prompt may leave the process only after its immutable identity
        // and the exact worktree are durable together.
        step.state="running";
        await persistGroup(g);
        if(runs.get(b.id)!==token)return;
      }
      const workspace = { ...g.p, ...b.work };
      token.channel = window.uwa.open(
        {
          ...workspace,
          bot: true,
          botId,
          ...(attachments?.length?{attachments}:{}),
          ...(!g.p.target && window.uwa.attachments && ["room","solo"].includes(g.mode) ? {returnFiles:true}:{}),
          sessionId: g.primary ? g.id : g.id + ":" + b.id,
          ...(g.primary?{primary:true,primaryInput:message}:{}),
          ...(b.pendingRun?{requestKey:queueRequestKey(g,b,b.pendingRun.id)}:
            step&&!g.p.target?{requestKey:queueRequestKey(g,b,step.requestId)}:{}),
          allowDelegation,
          delegationCheck: allowDelegation
            ? delegateProfile.delegateCheck
            : undefined,
          agent: b.agent,
          model,
          ...(effort?{effort}:{}),
          session: g.primary ? undefined : b.session,
          prompt,
        },
        onEvent,
      );
    }
    start().catch((e) => finish(e.message,false,!!(step && resume)));
  });
}
function recoveryBotId(g,b) {
  return b.profileId || (g.mode === "solo" ? g.profile?.id : null);
}
function localUnknownQueue(g,b,entry) {
  if (g.p.target || !b || (g.mode==="solo" && !recoveryBotId(g,b)) ||
      entry?.state !== "unknown" || b.pendingRun?.id !== entry.id || b.state !== "状态未知") return false;
  return g.mode === "room" ? b.pendingRun.room && entry.recipients.includes(b.id) : !b.pendingRun.room;
}
function unknownEntry(g,b) {
  return b.pendingRun && queue(g,g.mode==="room"?null:b).find(item=>localUnknownQueue(g,b,item));
}
async function reconcileQueueRequest(g,b,entry,interactive=false) {
  if(!localUnknownQueue(g,b,entry)||busy(b)||admissions.has(g.id))return;
  const original=b.pendingRun;
  const room = g.mode === "room", owner = room ? g : b;
  const valid = () => groups.includes(g) && unknownEntry(g,b) === entry &&
    b.pendingRun === original && !busy(b);
  const logged = b.log.find(item=>item.kind==="user"&&(room ? item.turn : item.queueId)===entry.id);
  const recovered = {kind:"user", body:entry.text, time:entry.created, recovered:true,
    attachments:entry.attachments,
    decisionId:entry.decisionId, mobileId:entry.mobileId,
    ...(room ? {turn:entry.id} : {queueId:entry.id})};
  const scope={requestKey:queueRequestKey(g,b,entry.id),botId:recoveryBotId(g,b),
    sessionId:g.primary?g.id:g.id+":"+b.id,root:b.work?.root||g.p.root};
  // Never call open/start. Only explicit confirmation can retire a missing
  // receipt, and only after excluding delayed admission in the same transaction.
  if (interactive) admissions.add(g.id);
  let redraw = interactive;
  if(interactive)refresh(g);
  try {
    const result=await serviceRequest("task.request",scope);
    if(!valid() || (interactive ? !live(g) : admissions.has(g.id)))return;
    if(result?.requestKey!==scope.requestKey)throw Error("原请求回执不匹配");
    let task=result.task;
    if(!task){
      if (b.taskId || logged?.taskId) throw Error("已有任务编号但回执不匹配，保持暂停");
      if (result.retired !== scope.requestKey) {
        if (!interactive) return;
        notice("尚无原请求的接收回执，未重发。");
        if (!await confirmOwner("关闭发给 " + b.name + " 的未接收请求？\n保留聊天记录，阻止延迟送达。原消息和后续队列不会自动发送。") ||
            !live(g) || !valid()) return;
        const closed = await serviceRequest("task.retireMissing",scope);
        if (closed?.retired !== scope.requestKey) throw Error("关闭请求未确认，请重新核对");
        if (!valid()) return;
      }
      if (!interactive) admissions.add(g.id);
      redraw = true;
      if (!logged) b.log.push(recovered);
      b.state = "已中断";
      finishQueuedRun(g,b,"failed");
      remember(b,"error","未送达 " + b.name + "，已关闭请求。");
      return;
    }
    if(typeof task.id!=="string"||!task.id||task.botId!==scope.botId||task.sessionId!==scope.sessionId||task.target||task.origin!=="desktop"||
       (b.taskId&&b.taskId!==task.id)||(logged?.taskId&&logged.taskId!==task.id))
      throw Error("原请求任务身份不匹配，保持暂停");
    if(task.state==="unknown"){
      if (!interactive || !await confirmOwner("已核对 " + b.name + " 的工作区并确认这次执行已结束？\n将这次中断记为失败，保留历史记录。不会停止进程、重发消息或继续排队的任务。") ||
          !valid() || !live(g)) return;
      const closed = await serviceRequest("task.acknowledgeInterrupted",{...scope,id:task.id,updated:task.updated});
      if (closed?.id !== task.id || closed.state !== "failed") throw Error("中断任务尚未关闭，请重新核对");
      if (!valid()) return;
      if (g.primary) primaryActiveTasks = primaryActiveTasks.filter(t=>t.id !== task.id);
      b.session = null;
      task = closed;
    }
    if(!window.uwa.resume)throw Error("当前客户端无法恢复原任务，保持暂停");
    if(!["running","cancelling","completed","failed","cancelled"].includes(task.state))throw Error("原任务状态未确认");
    if (!interactive) admissions.add(g.id);
    redraw = true;
    const before={taskId:b.taskId,eventCursor:b.eventCursor,started:b.started,retry:b.retry,state:entry.state,
      paused:owner.queuePaused,logLength:b.log.length};
    const previousLogTaskId=logged?.taskId;
    if(logged)logged.taskId=task.id;
    // New runs record queueId before their durable admission. If the log write
    // itself was lost, recover that exact input; legacy entries with an existing
    // task ID keep their existing transcript unchanged.
    if(!logged&&!b.taskId)b.log.push({...recovered,time:task.started,taskId:task.id});
    b.eventCursor=b.taskId===task.id?b.eventCursor||0:0;
    b.taskId=task.id;b.started=task.started;b.retry={message:entry.text,taskType:"chat",attachments:entry.attachments};
    // A room turn can still have other unresolved recipients. Keep their
    // controls available while this member is streaming its original reply.
    if (!room) entry.state="sending";
    if(queue(g,room?null:b).some(item=>item!==entry&&item.state==="pending"))
      owner.queuePaused||="原请求已找到，后续消息需确认后继续";
    try{await persistGroup(g);}catch(error){
      b.taskId=before.taskId;b.eventCursor=before.eventCursor;b.started=before.started;b.retry=before.retry;
      entry.state=before.state;owner.queuePaused=before.paused;b.log.splice(before.logLength);
      if(logged){if(previousLogTaskId===undefined)delete logged.taskId;else logged.taskId=previousLogTaskId;}throw error;
    }
    // Reattach only to the exact existing task/event cursor. A terminal task
    // replays recorded events; a live task waits for its original outcome.
    void run(g,b,entry.text,"chat",room ? {turn:entry.id} : null,true);
  }catch(error){if(interactive)notice(error.message||error);else console.error("Reconcile original queue admission",error.message);}
  finally{if(redraw){admissions.delete(g.id);refresh(g);}}
}
function restoreRuns() {
  if (!window.uwa.resume) return;
  for (const g of groups) void restoreGroupRuns(g);
}
async function restoreGroupRuns(g,settled) {
    if (g.workflow?.invalid) return;
    for (const b of g.bots) {
      if (b.state !== "状态未知" || busy(b)) continue;
      if (settled && (b.taskId ? !settled.has(b.taskId) : !live(g))) continue;
      const entry=unknownEntry(g,b);
      if(entry){await reconcileQueueRequest(g,b,entry);continue;}
      const step=currentStep(g,b);
      if(step){await reconcileStep(g,step);continue;}
      if(!b.taskId)continue;
      if (settled) {
        if (!b.pendingRun) void run(g,b,b.retry?.message || "",b.retry?.taskType || "chat",null,true);
        continue;
      }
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
const checkingSteps=new WeakSet();
async function reconcileStep(g,step,interactive=false) {
  const b=stepMember(g,step);
  const valid=()=>groups.includes(g) && !busy(b) && step.state==="unknown" && !g.workflow.abandoned;
  if(!valid() || checkingSteps.has(step))return;
  checkingSteps.add(step);
  try {
    if(g.p.target) {
      if(interactive && await confirmOwner("已检查远端工作区并确认 "+b.name+" 的进程已结束？\n将此步骤标为已中断。保留执行记录，不会重发。") && valid() && live(g)){
        finishStep(g,step,"cancelled",now());
        b.session=null;
        refresh(g);
      }
      return;
    }
    const scope={requestKey:queueRequestKey(g,b,step.requestId),botId:b.profileId||null,
      sessionId:g.id+":"+b.id,root:b.work?.root||g.p.root};
    const receipt=await serviceRequest("task.request",scope);
    if(!valid() || (interactive && !live(g)))return;
    let task=verifyStepReceipt(step,b,scope,receipt);
    if(!task){
      if(receipt.retired!==scope.requestKey){
        if(!interactive)return;
        if(!await confirmOwner("尚未收到 "+b.name+" 的执行回执。关闭原请求？\n关闭后原请求不能延迟送达。需要手动重新开始此步骤。") || !live(g) || !valid())return;
        const closed=await serviceRequest("task.retireMissing",scope);
        if(closed?.retired!==scope.requestKey)throw Error("原请求尚未关闭，请再次核对");
      }
      if(valid()){
        finishStep(g,step,"cancelled",now());
        remember(b,"error","原请求未送达，已关闭。");
        refresh(g);
      }
      return;
    }
    if(task.state==="unknown") {
      if(!interactive || !await confirmOwner("确认已检查 "+b.name+" 的工作区且进程已结束？\n将此次中断记为失败。保留历史，等待你决定是否重试。") || !valid() || !live(g))return;
      const closed=await serviceRequest("task.acknowledgeInterrupted",{...scope,id:task.id,updated:task.updated});
      if(!valid())return;
      if(closed?.id!==task.id || closed.state!=="failed")throw Error("中断记录尚未关闭，请刷新核对");
      b.session=null;
      task=closed;
    }
    if(!window.uwa.resume || !["completed","running","cancelling","failed","cancelled"].includes(task.state))
      throw Error("此客户端无法继续读取原任务");
    if(b.taskId!==task.id)b.eventCursor=0;
    step.taskId=b.taskId=task.id;
    const user=b.log.findLast(m=>m.kind==="user");
    if (user?.workflowRequestId===step.requestId) user.taskId=task.id;
    b.started=task.started||step.started;
    void run(g,b,b.retry?.message||"",step.kind,null,true);
  } catch(error) {
    if(interactive)notice(error);
    else console.error("Workflow receipt",error.message);
  } finally {checkingSteps.delete(step);}
}
function stepAvailable(g,step) {
  const b=stepMember(g,step);
  if(!b || b.profileId && !profiles().some(p=>!p.remote && p.id===b.profileId))
    throw Error("成员已不可用，请检查团队配置");
  const p=current && key(current)===key(g.p)?current:g.p;
  if(!p.agents.includes(b.agent))throw Error(b.name+" 的引擎未安装，请切换引擎后继续");
}
// Keep an explicit per-step checkpoint for each provider call. A new renderer
// may reattach to receipts. Only a fresh user action advances it to new work.
async function advanceWorkflow(g,{retryStep,approve=false}={}) {
  if(!hasWorkflow(g) || workflows.has(g.id) || g.bots.some(busy) || !groups.includes(g))return;
  const flow=g.workflow;
  if(flow.invalid || flow.steps.some(s=>activeStep(s) || s.state==="unknown") || g.approval && !approve)return;
  workflows.add(g.id);
  try {
    if(approve) {
      approvePlan(g,now());
      if(live(g))focusBot="all";
    }
    if (retryStep) {
      stepAvailable(g,retryStep);
      retryWorkflowStep(g,retryStep);
    }
    const pending=new Set();
    const start=async step=>{
      const b=stepMember(g,step);
      try {
        stepAvailable(g,step);
        beginStep(g,step,stepRequestId(step),now());
        await run(g,b,stepPrompt(g,step),step.kind);
        if (activeStep(step)) throw Error("成员未能开始此步骤，请核对后再试");
      } catch(error) {
        if (activeStep(step) || step.state==="pending") {
          step.state="failed";step.error=error.message;
          b.state="失败";remember(b,"error",error.message);
          refreshWorkflow(g,b);
        }
        notice(error);
      }
      // A member failure only blocks its dependents. A failed durable write
      // blocks the entire next round, including independent steps.
      await persistGroup(g);
    };
    let failure;
    do {
      if(!failure && !flow.paused && !g.approval) {
        for (const step of readySteps(g)){
          const promise=start(step).catch(e=>{failure=e;}).finally(()=>pending.delete(promise));
          pending.add(promise);
        }
      }
      if(pending.size)await Promise.race(pending);
    } while(pending.size || !failure && !flow.paused && readySteps(g).length);
    if(failure)throw failure;
  } catch(error){notice(error);}
  finally {workflows.delete(g.id);refreshWorkflow(g);scheduleQueues(g);}
}
// Legacy groups keep their original logs. Convert a confirmed plan once,
// without asking the coordinator to generate it again.
function approveWorkflow(g) {
  if(!g.workflow) {
    g.workflow=createWorkflow(g);
    g.workflow.steps[0].state="done";
  }
  return advanceWorkflow(g,{approve:true});
}
function summarize(g) {
  return run(g,g.bots[0],"仅根据以下成员报告汇总交付物、冲突风险、验证情况及未完成事项，不修改代码。\n"+
    g.bots.slice(1).map(handoff).join("\n\n"),"summary");
}
function renderWorkflow(g) {
  const valid=()=>live(g) && hasWorkflow(g) && !workflows.has(g.id) && !g.bots.some(busy);
  workflowPanel(board,g,{icon,badge,locked:workflows.has(g.id),busy,
    focus:b=>{if(live(g))openChat(current,g,b);},
    all:()=>{if(live(g)){focusBot="all";teamView(current);}},
    focused:focusBot,
    approve:()=>{if(valid())approveWorkflow(g);},
    edit:()=>{if(valid() && g.approval)saveGroup(g);},
    change(step,prior,checked){
      if(!valid() || !g.approval)return false;
      try{changeDependency(g.workflow.steps,step,prior,checked);saveGroup(g);return true;}
      catch(e){notice(e);return false;}
    },
    review:b=>review(g,b),
    check:step=>reconcileStep(g,step,true),
    pause:()=>{if(live(g) && workflows.has(g.id)){g.workflow.paused=true;refresh(g);}},
    async continue(step) {
      if(!valid())return;
      if(step && !await confirmOwner("重新执行 "+stepMember(g,step).name+" 的这一步？\n已完成的成员不会重跑。后续步骤将在前置工作完成后开始。"))return;
      if(!valid())return;
      g.workflow.paused=false;
      return advanceWorkflow(g,{retryStep:step});
    },
    async end(){
      if(!valid() || !await confirmOwner("结束本次协作流程？\n保留各成员记录和已有工作，后续步骤不再执行。") || !valid())return;
      g.workflow.abandoned=true;
      g.approval=false;
      refresh(g);
    },
  });
}
const expandedActivities=new Set(),openingActivities=new Set();
const activityRank={running:0,waiting:1,review:2,queued:3,open:4,replied:5,done:5};
async function visitActivity(parent,workspace,id) {
  try {
    if (!projects.includes(workspace) || workspace.target || key(workspace)!==key(parent.p))
      return notice("活动的工作空间已变化，请重新选择");
    if (workspace!==current) {
      const opened=await connect(workspace,{quickSwitch:true});
      if (!opened || current!==opened) return;
    } else if (pendingProject) switchProject(workspace);
    if (current!==workspace || key(current)!==key(parent.p) ||
        primaryRegistry.get(key(current)+":"+parent.profile.id)!==parent.id)
      return notice("无法核对原工作空间和主会话，未打开此活动");
    return await openActivity(parent,id);
  } catch (error) { notice(error); }
}
function activityThreads(host,contact,control,linked){
  const items=contact.activities.sort(({item:a},{item:b})=>
    activityRank[a.state]-activityRank[b.state] || b.updated-a.updated);
  const section=el("div",host);
  section.className="bot-activities";
  section.setAttribute("role","group");
  section.setAttribute("aria-label",contact.name+" 的活动");
  const expanded=expandedActivities.has(contact.id);
  const heading=row(section,"activity-label");
  el("span",heading,"活动");
  small(heading,items.length);
  const showWorkspace=items.some(row=>row.workspace!==current);
  let hidden=0;
  for(const [index,{item,parent,workspace}] of items.entries()){
    const task=item.task;
    if(task)linked.add(task);
    const selected=!!task && task===selectedGroup && !active;
    if(!expanded && index>=5 && !selected && !["running","waiting","review","queued"].includes(item.state)){hidden++;continue;}
    const line=row(section,"activity-thread");
    line.dataset.state=item.state;
    line.classList.toggle("selected-thread",selected);
    const id=parent.id+":"+item.id;
    const button=control(el("button",line),id,"activity");
    button.className="activity-open";
    const member=task?.bots[0],token=member && runs.get(member.id);
    const queued=task && pendingMessages(task).length;
    const questions=member && unanswered(member).length;
    const state=questions ? "待回答" : queued && item.state!=="review" ? queued+" 排队" : activityStates[item.state];
    const note=token ? executionIssue(token)||token.progress||token.lastTool||"" : item.note;
    button.setAttribute("aria-current",String(selected));
    button.setAttribute("aria-label",[item.title,state,workspace.root].join(" · "));
    button.title=[item.title,state,workspace.root,note].filter(Boolean).join("\n");
    button.onclick=()=>visitActivity(parent,workspace,item.id);
    if(item.state==="running") {
      const spinner=el("span",button);
      spinner.className="processing-spinner";
      spinner.setAttribute("aria-hidden","true");
    }else button.append(icon({queued:"clock",waiting:"circle-help",review:"circle-alert",open:"circle-dashed",
      replied:"messages-square",done:"circle-check"}[item.state]));
    el("u",button,item.title);
    small(button,!questions && !queued && item.state==="waiting"?"待处理":state).className="activity-state";
    const shortName=name(workspace);
    const compact=item.assigned && !projectOrder.some(p=>p!==workspace && name(p)===shortName);
    if(showWorkspace && (!compact || item.title!==shortName)) {
      const label = small(button,compact?shortName:workspace.root);
      label.className="activity-workspace-name";
      label.title=workspace.root;
    }
    if(note && item.state==="running")small(button,note).className="activity-preview";
    // Other workspaces provide navigation only. Mutations require opening them first.
    if(workspace!==current)continue;
    if(token){
      const stop=control(btn(line,"square","",()=>token.stop()),id,"stop");
      stop.className="activity-action";
      stop.title="停止 "+item.title;
      stop.setAttribute("aria-label",stop.title);
      stop.disabled=!!token.stopping;
    }else if(item.state!=="running"){
      const remove=control(btn(line,"minus","",()=>dismissActivity(parent,item.id)),id,"dismiss");
      remove.className="activity-action";
      remove.title="从活动列表移除，保留会话";
      remove.setAttribute("aria-label","移除 "+item.title);
      remove.disabled=!!task && (admissions.has(task.id)||queueRows(task).length>0);
    }
  }
  if(hidden || expanded && items.length>5){
    const more=control(btn(section,expanded?"chevron-up":"chevron-down",expanded?"收起活动":"更多活动 · "+hidden,()=>{
      if(expanded)expandedActivities.delete(contact.id);else expandedActivities.add(contact.id);
      records(current);
    }),contact.id,"expand-activities");
    more.className="more-activities";
    more.setAttribute("aria-expanded",String(expanded));
  }
}

function dismissActivity(parent,id){
  const item=visibleActivities(parent).find(row=>row.id===id);
  if(!item || item.state==="running" || (item.task && (admissions.has(item.task.id)||queueRows(item.task).length)))return;
  (parent.dismissedActivities ||= []).push(item.id);
  refresh(parent);
}

async function openActivity(parent,id){
  const p=current;
  const valid=()=>current===p && p && !p.target && key(p)===key(parent.p) && groups.includes(parent) &&
    !archived(parent) && primaryRegistry.get(key(p)+":"+parent.profile.id)===parent.id;
  if(!valid())return;
  const item=visibleActivities(parent).find(a=>a.id===id);
  if(!item)return notice("活动已更新，请重新选择");
  if(item.task)return openChat(p,item.task,item.task.bots[0]);
  const task=createActivityChat(parent,item,uid,now());
  if(openingActivities.has(task.id))return;
  const previous=chatTab,previousPane=active;
  openingActivities.add(task.id);
  try{
    if(groups.some(g=>g.id===task.id))throw Error("活动会话已存在，请重新打开项目");
    if(item.topicSource){
      task.activityOrigin.nodeId=parent.primaryNode;
      task.activityOrigin.topicSourceId=item.topicSource.id;
    }
    if(item.pending)await persistGroup(parent);
    const source=parent.bots[0];
    const turn=item.service && primaryViews.get(parent.id)?.turns.find(t=>t.id===item.sourceTaskId);
    if(turn && p.agents.includes(turn.agent) && !source.modelSelected && !source.harnessModels &&
        !Object.keys(source.efforts||{}).length) {
      Object.assign(task.bots[0],{agent:turn.agent,model:turn.model||"",efforts:effortMap({[turn.agent]:turn.effort})});
    }
    if(!valid())return;
    await persistGroup(task,true);
    groups.unshift(task);
    if(!valid() || chatTab!==previous || active!==previousPane){
      if(current)records(current);
      return;
    }
    openChat(p,task,task.bots[0]);
  }catch(error){notice(error);}
  finally{openingActivities.delete(task.id);}
}

// Project the relevant primary turn above the chat. Never copy other goals,
// their attachments, pending decisions, tools or provider sessions into it.
function activityContext(chat){
  const origin=chat?.activityOrigin;
  if(!origin)return;
  const parent=groups.find(g=>g.primary && g.id===origin.primaryId && g.profile?.id===chat.profile?.id &&
    g.bots[0].profileId===chat.bots[0].profileId && key(g.p)===key(chat.p) && !g.p.target);
  if(!parent)return;
  const id=origin.activityId,bot=parent.bots[0],run=runs.get(bot.id);
  const item=visibleActivities(parent,origin.topicSourceId?groups:[chat]).find(a=>a.id===id);
  if(item?.topicSource){
    const topic=item.topicSource.activityTopics.find(t=>t.id===id);
    return {parent,bot,item,title:item.title,goal:topic.title,result:topic.note,
      reference:{goal:topic.title,summary:topic.note},assignment:item.topicSource.activityOrigin.assignment};
  }
  if(origin.assignment)return {parent,bot,item,title:chat.title,assignment:origin.assignment};
  const original=item?.pending ? item : item?.service ? serviceActivities(parent).find(a=>a.id===id) :
    parent.activities?.find(a=>a.id===id);
  const sourceId=original ? original.sourceTaskId : origin.sourceTaskId;
  const service=sourceId && primaryViews.get(parent.id)?.turns.find(t=>t.id===sourceId);
  const source=!sourceId && bot.log.findLast(m=>m.kind==="user" &&
    (m.activityIds?.includes(id)||m.activityPlan?.some(a=>a.id===id)));
  const single=service ? !(original?.shared ?? origin.shared) : (source?.activityIds||source?.activityPlan)?.length===1;
  const liveSource=!!source && source===run?.user;
  const execution=service && ["running","cancelling"].includes(service.state) ? service : null;
  const note=original?.note || origin.note;
  let body="",receipt;
  if(single && service){
    body=activityText(projectedReply(bot,service,"").body,!!execution);
    receipt=service;
  }else if(single && source){
    for(let i=bot.log.indexOf(source)+1;i<bot.log.length && bot.log[i].kind!=="user";i++)
      if(bot.log[i].kind==="reply")body=activityText(bot.log[i].body,liveSource);
    if(source.progressHistory?.length)receipt={progressHistory:source.progressHistory};
  }
  const title=item?.title||original?.title||chat.title;
  const goal=single && (service?.body||source?.body) || title;
  const result=body||note||"";
  return {parent,bot,item,source,service,execution,liveSource,receipt,title,goal,result,
    reference:{goal:goal.slice(0,3000),summary:result.slice(0,3000)}};
}

function activitySource(context){
  const {parent,source,service,bot}=context;
  if(context.assignment && context.assignment.sourceId!==parent.id){
    const original=groups.find(g=>g.id===context.assignment.sourceId && g.primary &&
      g.primaryNode===context.assignment.nodeId && g.profile?.id===parent.profile.id && !g.p.target);
    const workspace=original && projects.find(p=>key(p)===key(original.p));
    if(!workspace)return notice("原工作空间已移除，请重新打开");
    return connect(workspace,{quickSwitch:true}).then(p=>{
      if(!p || current!==p)return;
      if(p!==workspace || key(p)!==key(original.p) || primaryRegistry.get(key(p)+":"+original.profile.id)!==original.id)
        return notice("无法核对原主会话");
      openChat(p,original,original.bots[0]);
    }).catch(notice);
  }
  if(service)return openServiceRecord({taskId:service.id,sessionId:parent.id,botId:parent.profile.id,root:parent.p.root,section:"user"});
  return showCommandResult(current,parent,bot,source);
}

function activityHeading(context){
  const bar=row(board,"activity-context");
  const back=btn(bar,"arrow-left","主会话",()=>activitySource(context));
  back.title="查看活动来源";
  back.setAttribute("aria-label","返回主会话查看来源");
  bar.append(icon("chevron-right"));
  el("strong",bar,context.title).title=context.title;
  el("b",bar);
  const item=context.item;
  if(item)small(bar,activityStates[item.state]).dataset.state=item.state;
  return bar;
}

function renderActivityOrigin(log,chat,context){
  if(chat.activityOrigin.assignment)return; // The target's own log already contains the goal.
  const {goal,result,execution,receipt,liveSource,bot,parent}=context;
  const goalBlock=el("div",log,goal);
  goalBlock.className="msg user activity-goal";
  markReading(goalBlock,readingId("activity",chat.id,"goal"));
  if(!result && !receipt && !execution && !liveSource)return;
  const block=el("div",log);
  block.className="msg reply activity-origin";
  markReading(block,readingId("activity",chat.id,"source"));
  const author=row(block,"reply-author");
  badge(author,bot,true);
  el("u",author,bot.name);
  small(author,"来自主会话");
  if(execution)runProgress(block,parent.p,execution);
  else if(liveSource)liveProgress(block,bot,parent);
  else if(receipt)progressTrail(block,receipt,chat.id);
  if(result && !execution && !liveSource) {
    const content=el("div",block);
    renderReply(content,result,true);
  }
}
function syncActivityChat(parent){
  const chat=selectedGroup;
  if(chat?.activityOrigin?.primaryId!==parent.id || !live(chat))return;
  const context=activityContext(chat);
  if(!context)return;
  const old=board.querySelector(".activity-context");
  if(old)old.replaceWith(activityHeading(context));
  renderLog(chat.bots[0]);
  updateDispatch(chat);
}
function refreshActivityParent(task) {
  if(!selectedGroup?.primary)return;
  const origin=task.activityOrigin;
  const source=origin.topicSourceId ? groups.find(g=>g.id===origin.topicSourceId) : task;
  if(selectedGroup.id===origin.primaryId || selectedGroup.id===source?.activityOrigin?.assignment?.sourceId)
    refreshActivityBar(selectedGroup);
}

// Cross-workspace results are for display only. The engine gets only
// visibleActivities(g) for its own primary, never this combined list.
function overviewActivities(g) {
  const items=visibleActivities(g);
  const elsewhere=new Map(), children=new Map();
  for(const task of groups){
    const origin=task.activityOrigin;
    if(!origin || origin.primaryId===g.id || task.profile?.id!==g.profile.id)continue;
    if(!children.has(origin.primaryId))children.set(origin.primaryId,[]);
    children.get(origin.primaryId).push(task);
    if(origin.assignment?.sourceId!==g.id || origin.assignment.nodeId!==g.primaryNode)continue;
    if(!elsewhere.has(origin.primaryId))elsewhere.set(origin.primaryId,new Set());
    elsewhere.get(origin.primaryId).add(task);
  }
  if(!elsewhere.size)return items;
  const spaces=new Map(projectOrder.filter(w=>!w.target).map(w=>[key(w),w]));
  for(const parent of groups){
    if(!parent.primary || !elsewhere.has(parent.id) || parent.p.target ||
       parent.primaryNode!==g.primaryNode || parent.profile?.id!==g.profile.id)continue;
    const workspace=spaces.get(key(parent.p));
    const registered=primaryRegistry.get(key(parent.p)+":"+g.profile.id);
    if(!workspace || (registered && registered!==parent.id))continue;
    const sources=elsewhere.get(parent.id);
    for(const item of activityView(parent,children.get(parent.id)))
      if(item.assigned && sources.has(item.topicSource||item.task))items.push({...item,parent,workspace});
  }
  return items;
}

function refreshAssignmentSummary(g,items) {
  if(!live(g) || !g.primary)return;
  const log=document.getElementById("log-"+g.bots[0].id);
  if(!log)return;
  let prior=log.querySelector(".assignment-summary");
  const origin=item=>(item.topicSource||item.task).activityOrigin.assignment;
  const entries=(items||overviewActivities(g)).filter(i=>i.assigned && origin(i).sourceId===g.id);
  if(!entries.length){prior?.remove();return;}
  const batch=entries.map(origin).reduce((a,b)=>a.created>=b.created?a:b);
  if(prior && prior.dataset.batch!==batch.batch){prior.remove();prior=null;}
  const rows=entries.filter(i=>origin(i).batch===batch.batch && (!i.topicSource || i.updated>=batch.created))
    .sort((a,b)=>origin(a).index-origin(b).index);
  if(!rows.length){prior?.remove();return;}
  const card=prior || document.createElement("section");
  card.className="assignment-summary";
  card.dataset.batch=batch.batch;
  if(!prior){
    log.querySelector(".chat-intro")?.remove();
    const next=[...log.children].find(child=>Number(child.dataset.messageTime)>batch.created);
    log.insertBefore(card,next||null);
    el("strong",card,"已分配的活动");
    markReading(card,readingId("assignment",batch.batch));
  }
  const keep=new Set();
  for(const item of rows) {
    const {parent=g,workspace=current}=item;
    const worker=item.task?.bots[0];
    const note=runs.get(worker?.id)?.progress || item.note;
    let button=[...card.querySelectorAll("button")].find(b=>b.dataset.task===item.id);
    if(!button){
      button=el("button",card);
      button.dataset.task=item.id;
      el("u",button,item.title);
      el("span",button);
      el("small",button);
      button.onclick=()=>visitActivity(parent,workspace,item.id);
    }
    keep.add(button);
    button.dataset.state=item.state;
    button.querySelector("span").textContent=activityStates[item.state];
    button.querySelector("u").textContent=item.title;
    const goal=worker?.messageQueue?.at(-1)?.text || worker?.log.findLast(m=>m.kind==="user")?.body;
    button.querySelector("small").textContent=[item.title!==name(workspace) && name(workspace),note || goal || workspace.root].filter(Boolean).join(" · ");
    button.title=[workspace.root,goal,note].filter(Boolean).join("\n");
  }
  for(const b of card.querySelectorAll("button"))if(!keep.has(b))b.remove();
}

function activityBar(g,items=overviewActivities(g)) {
  const b=g.bots[0];
  const run=runs.get(b.id);
  if(!items.length)return;
  const target=items.slice().sort((a,b)=>activityRank[a.state]-activityRank[b.state]||b.updated-a.updated)[0];
  const bar=btn(board,"list-checks","活动",()=>target.workspace
    ? visitActivity(target.parent,target.workspace,target.id) : openActivity(g,target.id));
  bar.className="activity-bar";
  const count=state=>items.filter(item=>item.state===state).length;
  const running=count("running");
  const waiting=count("waiting"),review=count("review");
  const next=!["done","replied"].includes(target.state);
  let caption;
  if(running){
    const spinner=el("span",bar);
    spinner.className="processing-spinner";
    spinner.setAttribute("aria-hidden","true");
    bar.firstElementChild.replaceWith(spinner);
    small(bar,running+" 进行中");
    caption=(target.pending && run && (executionIssue(run)||run.progress||run.lastTool)) ||
      (target.task && runs.get(target.task.bots[0].id)?.progress) || (target.service && target.note) || target.title;
  } else {
    const goals=items.length-count("replied");
    if(goals && count("done")){
      const ring=el("div",bar);
      ring.className="activity-ring";
      ring.style.setProperty("--progress",100*count("done")/goals+"%");
      bar.firstElementChild.replaceWith(ring);
      small(bar,count("done")+"/"+goals+" 已完成");
    } else if(count("queued"))small(bar,count("queued")+" 排队中");
    else if(!next)small(bar,count("replied")+" 已回复");
    caption=target.title;
  }
  if(caption){
    if(target.workspace && target.title!==name(target.workspace))caption=name(target.workspace)+" · "+caption;
    bar.title="打开活动 · "+target.title+" · "+(target.workspace||g.p).root;
    el("span",bar,caption.slice(0,240)).className="activity-current";
  }
  el("b",bar);
  if(waiting||review)small(bar,waiting?waiting+" 待你处理":review+" 待核对").className="needs-input";
  bar.append(icon("chevron-right"));
  return bar;
}

const applyingProposals = new WeakSet();
// Scope DOM references to the mounted log. A detached tab must not be kept
// alive by the durable transcript. In a room each sender owns a separate reply.
const streamNodes = new WeakMap();
async function submitDecision(group, bot, answer, mobileId) {
  const decision = unanswered(bot).find(q => q.id === answer?.id);
  if (!decision || !groups.includes(group) || group.mode !== "solo" || group.p.target ||
      group.closed || group.bots[0] !== bot || archived(group) || !current ||
      key(current) !== key(group.p) || !current.agents.includes(bot.agent) ||
      (group.primary && primaryRegistry.get(key(group.p)+":"+group.profile.id) !== group.id))
    throw Error("问题已处理或当前会话不可用，请重新打开");
  const text = choiceText(decision,answer);
  return enqueueMessages(group,[bot],text,null,false,{decisionId:decision.id,mobileId});
}
function drawReply(block, message, b, primary, members) {
  const streaming = busy(b) && message === b.log.at(-1);
  let body = primary || (streaming && b.activityTask) ? activityText(message.body, streaming) : message.body;
  if (streaming && window.uwa.attachments) body=stripReport(body,true);
  if (streaming && !members) body = body.split(/(?:^|\n)```uwa-(?:bot|question|schedule)(?:\r?\n|$)/)[0];
  if (streaming) {
    const log = block.parentElement;
    if (!streamNodes.has(log)) streamNodes.set(log, new WeakMap());
    const nodes = streamNodes.get(log);
    const previous = nodes.get(message);
    if (previous?.block === block && previous.body === body) return;
    nodes.set(message, { block, body });
  }
  // A reply before a tool in the current run can still be incomplete.
  renderReply(block, body, !message.execution && !runs.get(b.id)?.replies.has(message),message.decision && message.questionBreak);
  if (body.includes("@")) highlightMentions(block, members || profiles());
  if (primary && (body || message.execution)) {
    const author = row(block, "reply-author");
    badge(author, b, true);
    el("u", author, b.name);
    block.prepend(author);
  }
  if(message.execution) {
    const info=runProgress(block,primary.p,message.execution);
    block.querySelector(":scope > .replyActions")?.before(info);
  } else if((primary||b.activityTask) && (message.receipt || message.progressHistory)) {
    const trail=progressTrail(block,message.receipt || message,message.receipt?.id||message.taskId||message.time);
    if(trail)block.querySelector(":scope > .reply-author")?.after(trail);
  }
  if (message.proposal) renderProposal(block, message, b);
  if (message.schedule) {
    const g=groups.find(item=>item.mode==="solo" && item.bots[0]===b);
    if (g) scheduleCard(block,message.schedule,icon,()=>{
      if(!live(g) || archived(g))return;
      void manageSchedules({botId:b.profileId || g.profile?.id,proposal:message.schedule,
        focusId:message.schedule.createdId,onCreated:async item=>{
          Object.assign(message.schedule,{createdId:item.id,name:item.name,frequency:item.frequency,
            date:item.date,time:item.time,weekday:item.weekday,body:item.body});
          refresh(g);
        }});
    },archived(g));
  }
  if (message.decision) {
    const group = groups.find(g=>g.bots[0] === b);
    const question = b.decisions?.find(q=>q.id === message.decision.id);
    if (group && question) renderQuestion(block,question,questionState(b,question),{
      icon, disabled:group.closed || archived(group),
      answer:answer=>submitDecision(group,b,answer),
      defer(value) {
        if (!live(group) || questionState(b,question)) return;
        question.deferred = value;
        refresh(group);
        if (value) notice("已保留在活动中心的「需处理」中");
        const card = board.querySelector('[data-decision="'+question.id+'"]');
        card?.focus({preventScroll:true});
      },
    });
  }
}
function updateStreamingReply(g, b, reply) {
  if (!reply || b.log.at(-1) !== reply) return false;
  const room = g.mode === "room";
  const log = document.getElementById(room ? "roomLog" : "log-" + b.id);
  if (!log) return true; // a different member's lane is focused
  let block = streamNodes.get(log)?.get(reply)?.block;
  let reading;
  if (block?.parentElement !== log) {
    // Merged transcripts need the full chronological sort for a new entry.
    const projection = g.primary && primaryViews.get(g.id);
    if (room || projection?.messages?.length || projection?.turns?.length ||
        !log.lastElementChild?.classList.contains("processing-status-slot")) return false;
    reading = captureReading(log);
    block = document.createElement("div");
    block.className = "msg reply";
    markReading(block, localReadingId(reply));
    log.lastElementChild.before(block);
  }
  drawReply(block, reply, b, g.primary, room ? g.bots : null);
  if (reading) restoreReading(log, reading);
  return true;
}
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
// Preserve all turns before the one being updated. When the new user row
// hasn't been mounted yet, start at the preceding turn's stable anchor.
function trimToTurn(log, entries) {
  const index = entries.findLastIndex(m => m.kind === "user");
  if (index < 0) return 0;
  const anchor = m => m.turn ? readingId("room-turn",m.turn,"user") : localReadingId(m.source || m);
  let node = log.lastElementChild;
  while (node && !node.classList.contains("user")) node = node.previousElementSibling;
  if (!node) return 0;
  // The DOM prefix must still be the one rendered for this log. A new
  // timeline marker, history prepend or detached log requires a fresh merge.
  if (firstLogRows.get(log) !== log.firstElementChild) return 0;
  let start = index;
  if (node.dataset.readingAnchor !== anchor(entries[index])) {
    do { start--; } while (start >= 0 && entries[start].kind !== "user");
    if (start < 0 || node.dataset.readingAnchor !== anchor(entries[start])) return 0;
  }
  while (node.nextElementSibling) node.nextElementSibling.remove();
  return start + 1;
}
const firstLogRows = new WeakMap();
function renderLog(b, currentTurnOnly = false, initialWorkflowLane = false) {
  const log = document.getElementById("log-" + b.id);
  if (!log) return;
  const expanded=new Set([...log.querySelectorAll("details[open][data-trail]")].map(node=>node.dataset.trail));
  // teamView positions all newly mounted workflow lanes together. Reading
  // each empty lane's geometry here would force a layout per member.
  const reading = initialWorkflowLane ? null : captureReading(log);
  streamNodes.delete(log);
  const g=groups.find(x=>x.primary&&x.bots[0]===b);
  const activityChat=b.activityTask && selectedGroup?.bots[0]===b && selectedGroup;
  const context=activityChat && activityContext(activityChat);
  const projection=g&&primaryViews.get(g.id);
  const peers=(projection?.messages||[]).flatMap(m=>[
    {kind:"peer",label:m.senderName+" → "+b.name,body:m.body,time:m.created,readingId:readingId("peer",m.id,"message")},
    {kind:"peerReceipt",label:b.name+" · 回执",state:m.state,readingId:readingId("peer",m.id,"receipt"),
      status:({pending:({manual:"等待手动处理",unreachable:"不可达",blocked:"等待核对"}[m.delivery]||"等待处理"),running:"运行中",completed:"已完成",unknown:"状态未知",failed:"失败",received:"已接收"}[m.state]||m.state),
      body:m.result||"",error:m.error||m.reason||"",time:m.updated}
  ]);
  const localTaskIds=projection?.turns?.length && localTurnIds(b);
  const cliTurns=(projection?.turns||[]).filter(t=>!localTaskIds.has(t.id)).flatMap(t=>[
    {kind:t.origin==="schedule"?"schedule-input":"user",state:t.state,body:t.body,time:t.started,readingId:readingId("cli-turn",t.id,"user")},
    {kind:"reply",...projectedReply(b,t,t.state==="running"?"":t.error||executionLabels[t.state]||t.state),
      receipt:["cli","desktop"].includes(t.origin)?t:null,
      execution:["running","cancelling"].includes(t.state)?t:null,time:t.updated,readingId:readingId("cli-turn",t.id,"reply")}
  ]);
  const entries=peers.length||cliTurns.length?[...b.log,...peers,...cliTurns].sort((a,b)=>a.time-b.time):b.log;
  // A tool can update a call earlier in this turn, or split one reply into
  // several. Keep older turns intact unless the transcript is time-merged.
  const start = currentTurnOnly && entries === b.log ? trimToTurn(log, entries) : 0;
  if (!start) {
    log.replaceChildren();
    if(context)renderActivityOrigin(log,activityChat,context);
  }
  if(!start && projection?.nextBefore){
    const earlier=btn(log,"history","加载更早的消息",async()=>{
      if(!live(g) || earlier.disabled)return;
      earlier.disabled=true;
      earlier.querySelector("u").textContent="正在加载…";
      try{await refreshPrimary(g,{earlier:true,active:()=>live(g)});}
      catch(e){notice(e);}
      finally{earlier.disabled=false;earlier.querySelector("u").textContent="加载更早的消息";}
    });
    earlier.className="history-earlier";
  }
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
  } else if (!entries.length && !context) small(log, b.role);
  for (let i = start; i < entries.length; i++) {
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
    if(g)block.dataset.messageTime=m.time;
    markReading(block,m.readingId || localReadingId(m));
    if (m.kind === "error") {
      block.classList.add("failed");
      const hint=failureHint(m.engineFailure);
      if(hint)el("div",block,hint).className="engine-failure-hint";
    }

    if (m.kind === "reply") {
      drawReply(block, m, b, g);
    } else if(m.kind==="schedule-input") {
      const [name,...lines]=m.body.split("\n");
      block.dataset.state=m.state;
      const head=el("div",block);
      head.append(icon("calendar-clock"),name);
      small(head,new Date(m.time).toLocaleString(undefined,{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})+
        " · "+(executionLabels[m.state]||m.state));
      if(lines.length)el("p",block,lines.join("\n"));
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
    if (m.attachments?.length || m.attachmentNotice) files.render(block,m,{...(g||selectedGroup)?.p,...b.work});
  }
  if(g)refreshAssignmentSummary(g);
  if (busy(b))liveProgress(log,b,g||selectedGroup);
  if(expanded.size)for(const node of log.querySelectorAll("details[data-trail]"))
    if(expanded.has(node.dataset.trail))node.open=true;
  firstLogRows.set(log, log.firstElementChild);
  if (!initialWorkflowLane) restoreReading(log,reading);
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
            remember(b, "tool", "已应用补丁到 " + g.p.root);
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
      if (!live(g) || !g.bots.includes(b)) return;
      openChat(current,g,b);
      brief.value += (brief.value ? "\n\n" : "") + "请检查这段改动：\n" + loc + "\n" + line + "\n";
      brief.dispatchEvent(new Event("input"));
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
    Object.entries(engines),
    current.agents.includes(b.agent) ? b.agent : current.agents[0] || b.agent,
    () => {
      model = select.value === b.agent ? b.model : b.harnessModels?.[select.value] || "";
      draw();
    },
  );
  if (select.value !== b.agent) model = b.harnessModels?.[select.value] || "";
  select.name = "engine";
  engineUI.bind(select,current,{harness:true});
  select.required = true;
  const models = el("div", fields);
  draw();
}
function retry(g, b) {
  if(hasWorkflow(g) || (g.workflow && b.retry?.taskType!=="chat"))return;
  if(g.activityOrigin?.assignment || g.activityOrigin?.nodeId)
    return enqueueMessages(g,[b],b.retry?.message || g.title,null,null,{attachments:b.retry?.attachments}).catch(notice);
  if (!g.workflow && b.retry?.taskType === "plan"){
    g.workflow=createWorkflow(g);
    return advanceWorkflow(g);
  }
  if (!g.workflow && g.mode === "relay" && b.retry?.taskType === "relay"){
    g.workflow=createWorkflow(g);
    for(const s of g.workflow.steps.slice(0,g.bots.indexOf(b))) {
      s.state="done";s.report=last(stepMember(g,s)).slice(-10000);
    }
    return advanceWorkflow(g);
  }
  return run(g, b, b.retry?.message || g.title, b.retry?.taskType, null, false, b.retry?.attachments);
}
function renderGroup(g, retained, workflowView) {
  if (g.workflow)renderWorkflow(g);
  if (g.primary) {
    const progress = activityBar(g);
    if (progress && retained) board.prepend(progress);
  }
  if(g.activityOrigin){
    const context=activityContext(g);
    if(context){
      board.prepend(activityHeading(context));
      if(g.activityOrigin.sourceTaskId && !context.service)
        void refreshPrimary(context.parent,{taskId:g.activityOrigin.sourceTaskId}).catch(console.error);
    }
  }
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
      !g.workflow &&
      !g.approval &&
      g.bots.slice(1).every((b) => b.state === "已完成")
    )
      btn(header, "combine", "汇总", () => summarize(g));
    if (g.mode !== "room" && !g.primary)
      btn(header, "circle-check", g.closed ? "重新打开" : "验收完成", () => {
        g.closed = !g.closed;
        refresh(g);
      }).disabled =
        !!g.approval || hasWorkflow(g) || queueRows(g).length>0 ||
        g.bots.some(
          (b) => b.state !== "已完成" && (g.mode !== "room" || b.log.length),
        );
    if (g.mode !== "room" && !g.primary)
      btn(header, "trash-2", "", () => eraseThread(current, g.title, g)).title =
        "删除会话";
  }
  if (g.mode === "room") return renderRoom(g, retained);
  if (g.approval) {
    if (g.workflow) {
      header.remove();
      $("#compose").hidden=true;
      return;
    }
    const r = row(board, "caption");
    small(r, "确认各成员分工后开始执行");
    el("b", r);
    btn(r, "play", "确认并执行", () => {
      if (g.bots.slice(1).some((b) => !b.assignment?.trim()))
        return notice("每位成员都需要明确的分工");
      focusBot = null;
      approveWorkflow(g);
    }).className = "primary";
  }
  const lanes = workflowView?.lanes || retained?.parentElement.parentElement || el("div", board);
  if (workflowView) lanes.before(...[...board.children].filter(child=>child!==lanes));
  lanes.className = "lanes";
  for (const [i, b] of g.bots.entries()) {
    if (!g.approval && focusBot !== "all" && focusBot !== b.id) continue;
    const mounted = workflowView && document.getElementById("log-"+b.id);
    const lane = mounted?.parentElement || retained?.parentElement || el("div", lanes);
    if (mounted) for (const child of [...lane.children]) if (child!==mounted) child.remove();
    lane.className =
      "lane" + (!g.approval && focusBot !== "all" ? " focused" : "");
    const h = row(lane);
    if (mounted) mounted.before(h);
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
    const log = mounted || retained || el("div", lane);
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
    } else if (!mounted || workflowView.workflowChanges.has(b))
      renderLog(b, !!retained || !!mounted, !!g.workflow && !retained);
    const actions = row(lane, "actions");
    if (!busy(b) && !g.approval) {
      if (!hasWorkflow(g) && (!g.workflow || b.retry?.taskType==="chat") && ["失败", "已停止"].includes(b.state))
        btn(actions, "rotate-cw", "重试", () => retry(g, b));
      btn(actions, "repeat-2", "换引擎", () => swap(g, b)).disabled = !!harnessLocked(g,b);
      if (last(b) && g.bots.length > 1)
        btn(actions, "forward", "转交", () => {
          const peers = g.bots.filter((x) => x !== b && !busy(x));
          if (!peers.length) return notice("其他成员正在运行");
          const d=el("dialog",document.body);
          d.className="handoff-dialog";
          el("h3",d,"转交 "+b.name+" 的工作");
          small(d,"选择成员后将内容追加到对方的草稿，你可以检查后再发送。");
          for (const dest of peers) {
            const button=el("button",d);
            badge(button,dest);
            el("u",button,dest.name);
            small(button,engines[dest.agent]);
            button.onclick=()=>{
              if (!live(g) || !g.bots.includes(dest) || busy(dest)) return notice("成员状态已变化，请重新选择");
              d.close();
              openChat(current,g,dest);
              brief.value += (brief.value?"\n\n":"")+"请接手以下工作：\n"+handoff(b);
              brief.dispatchEvent(new Event("input"));
              brief.focus();
            };
          }
          btn(d,"x","取消",()=>d.close());
          d.onclose=()=>d.remove();
          d.showModal();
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
    " 发消息，/ 选指令，@ 提及 Bot 或引用文件";
  $("#dispatch").lastChild.textContent = "发送";
  $("#dispatch").disabled = !!g.approval;
}
function canAssign(g) {
  return !!(g?.primary && g.mode==="solo" && !g.p.target && !g.profile.remote &&
    live(g) && primaryRegistry.get(key(g.p)+":"+g.profile.id)===g.id && !archived(g));
}
async function planActivities(g,raw,rows) {
  if (!canAssign(g) || $(".workspace-plan[open]"))return;
  if(files.busy())return;
  if(files.list().length){
    const attachments=files.list();
    if(await confirmOwner("附件只能随原文发到当前主会话。确认发送？\n"+current.root) &&
       canAssign(g) && !g.approval && brief.value===raw && !files.busy() &&
       attachments.length===files.list().length && attachments.every((a,i)=>files.list()[i]===a))
      await enqueueMessages(g,g.bots,raw.trim() || files.summary(),raw);
    return;
  }
  hideSuggestions();
  const project=current, context=brief.dataset.context, b=g.bots[0];
  const settings=()=>JSON.stringify([b.agent,b.model,memberEffort(b)]);
  const original=settings(), botId=g.profile.id;
  const valid=()=>{
    if(!canAssign(g) || current!==project || !groups.includes(g) || context!==brief.dataset.context ||
       brief.value!==raw || files.busy() || files.list().length || settings()!==original ||
       admissions.has(g.id) || g.approval || !current.agents.includes(b.agent))
      throw Error("原会话、草稿或引擎已变化，请取消后重新分配");
  };
  const existing=projectActivities(g,groups);
  const modelLabel=member=>[engines[member.agent],member.model,memberEffort(member) && effortLabel(memberEffort(member))].filter(Boolean).join(" · ");
  const choices=new Map([...existing].map(([id,tasks])=>[id,tasks.map(task=>({
    task,title:task.title,model:modelLabel(task.bots[0]),
  }))]));
  reviewWorkspacePlan({
    rows,spaces:projectOrder,current,icon,existing:p=>choices.get(key(p))||[],
    description:b.name+" · 新活动使用 "+modelLabel(b),
    ordinary:raw.trim() ? async()=>{
      valid();
      if(!await enqueueMessages(g,[b],raw.trim(),raw))throw Error("原文未发送，请取消后检查草稿和发送队列");
    }:null,
    async send(rows) {
      valid();
      checkAssignments(rows,projects);
      const targets=new Map(rows.map(({workspace})=>[workspace,key(workspace)]));
      const destinations=new Map();
      for (const [space,id] of targets) {
        const info=await api({root:space.root},"info");
        valid();
        if(!projects.includes(space) || key(space)!==id || info.root!==space.root || info.target ||
           rows.some(r=>r.workspace===space && !info.agents?.includes(r.previous?.bots[0].agent || b.agent)))throw Error("目录已变化或引擎不可用 · "+space.root);
        const dest={...space,...info};
        const parent=await ensurePrimaryGroup(dest,g.profile);
        valid();
        if(!parent || archived(parent) || key(parent.p)!==id || parent.primaryNode!==g.primaryNode)
          throw Error("无法核对目标主会话 · "+space.root);
        destinations.set(space,{parent,dest});
      }
      const database=await openDb();
      valid();
      checkAssignments(rows,projects);
      const batch=uid(), time=now();
      const active=projectActivities(g,groups), tasks=[],updates=[];
      for(const [index,{workspace,text,previous,separate}] of rows.entries()){
        const {parent,dest}=destinations.get(workspace);
        const id=key(workspace);
        if(!groups.includes(parent) || id!==targets.get(workspace) ||
           primaryRegistry.get(id+":"+botId)!==parent.id)
          throw Error("目标工作空间已变化，请取消后重新选择");
        if(previous){
          const choice=choices.get(id)?.find(c=>c.task===previous);
          if(!choice || !active.get(id)?.includes(previous) || admissions.has(previous.id) ||
             modelLabel(previous.bots[0])!==choice.model || choice.title!==previous.title)
            throw Error("活动正在更新，请取消后重新选择");
          updates.push(continueActivity(previous,parent,g,text,batch,uid,time,index));
        }else tasks.push(assignedActivity(g,parent,dest,text,batch,uid,time,index,separate));
      }
      const saved=saveAssignments(database,tasks,updates);
      let unlock;
      const barrier=new Promise(resolve=>{unlock=resolve;});
      for(const {task} of updates){
        admissions.add(task.id);
        assignmentWrites.set(task,barrier);
      }
      try {
        await saved;
        groups.unshift(...tasks);
        for(const {task,entry,assignment,wasRunning} of updates){
          const worker=task.bots[0];
          worker.messageQueue.push(entry);
          task.activityOrigin.assignment=assignment;
          if(wasRunning && ["失败","已停止","状态未知"].includes(worker.state))
            worker.queuePaused ||= "执行状态有变化，请核对后继续";
        }
      } finally {
        for(const {task} of updates){
          assignmentWrites.delete(task);
          admissions.delete(task.id);
        }
        unlock();
        for(const {task} of updates)scheduleQueues(task);
      }
      // Once committed, a view error must never re-enable this confirmation.
      try {
        for(const task of tasks)scheduleQueues(task);
        clearDraft(raw,context);
        if(current)records(current);
        if(live(g)){
          refreshActivityBar(g);
          updateDispatch(g);
          board.querySelector(".assignment-summary")?.scrollIntoView({block:"nearest"});
        } else queueNotice("已加入 "+rows.length+" 项活动，可在 "+b.name+" 下查看");
      } catch(error) {
        console.error(error);
        notice("活动已保存，请重新打开查看状态，勿重复发送");
      }
    },
  });
}
$("#planActivities").onclick=()=>{
  if(files.list().length)return notice("请先移除附件，再分配到其他工作空间");
  if(!briefIME.active && canAssign(selectedGroup))
    planActivities(selectedGroup,brief.value,workspacePlan(brief.value,projectOrder,current,true,mentionCandidates()));
};
async function dispatch() {
  if(slash.open)return;
  const raw=brief.value, text=raw.trim() || files.summary();
  const g=selectedGroup;
  if(briefIME.active || files.busy() || pendingNewChats.has(chatTab?.id))return;
  if(!text){if(!g&&mode.value!=="solo")notice("请填写协作目标后派发");return;}
  if(g && archived(g))return;
  if(g?.primary && primaryRegistry.get(key(g.p)+":"+g.profile.id)!==g.id)return notice("主会话身份已变化，请重新打开主会话");
  if(g?.approval || hasWorkflow(g) || (g && workflows.has(g.id)))return;
  if(canAssign(g) && raw.trim()) {
    const rows=workspacePlan(raw,projectOrder,current,false,mentionCandidates(),
      projectActivities(g,groups).has(key(current)));
    if(rows)return planActivities(g,raw,rows);
  }
  // Leading indentation is significant for code blocks containing @names.
  if(g?.mode==="room")return sendRoom(g,raw.trimEnd() || text,raw);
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
  if (members.some(b => b.profileId && !profiles().some(p => p.id === b.profileId && !p.remote)))
    return notice("团队中有不可用的 Bot，请移除后重新添加");
  if (members.some((b) => !current.agents.includes(b.agent)))
    return notice("部分引擎未安装，请切换引擎或重新检测");
  if (mode.value === "lead" && roster.length < 2)
    return notice("协调者模式至少需要两位成员");
  const isolate =
    !!current.head && !["relay", "solo"].includes(mode.value) && isolated;
  if(isolate&&chatTab.worktreeBase!==undefined&&!validWorktreeBaseline(chatTab.worktreeBase))return notice("工作树基线选择无效，请重新选择");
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
    ...(isolate&&validWorktreeBaseline(chatTab.worktreeBase)?{worktreeBase:{...chatTab.worktreeBase}}:{}),
    time: now(),
    bots: members.map((b) => ({ ...b, id: uid(), log: [] })),
  };
  if(next.mode==="solo")return enqueueMessages(next,next.bots,text,raw,chatTab);
  const original=chatTab,source=current;
  pendingNewChats.add(original.id);
  updateDispatch(null);
  try{
    next.workflow=createWorkflow(next);
    await persistGroup(next,true);
    groups.unshift(next);
    original.group=next;
    original.focus=next.bots[0].id;
    clearDraft(raw,original.id);
    transferDraft(original.id,draftKeyFor(next,next.bots[0]));
    if(chatTab===original){selectedGroup=next;focusBot=original.focus;}
    persistTabOrder(source,liveTabOrder(source));
  }catch(error){notice(error);return;}
  finally{pendingNewChats.delete(original.id);if(chatTab===original)updateDispatch(selectedGroup);}
  return advanceWorkflow(next);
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
function transferDraft(from,to){
  const pending=drafts.get(from);
  if(!pending)return;
  drafts.set(to,pending);
  drafts.delete(from);
  if(brief.dataset.context===from)brief.dataset.context=to;
}
function appendWithdrawn(g,b,entry) {
  const target=g.mode==="room"&&live(g)?brief.dataset.context:draftKeyFor(g,b);
  files.restore(target,entry.attachments,g.p);
  if(entry.attachmentOnly && entry.text==="请查看附件")return;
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
  const text=g.mode==="room"?edit.text.trimEnd():edit.text.trim();
  if(text.length>100000)return notice("消息最多 100000 字符");
  if(text===entry.text){cancelQueueEdit(g,b,entry);return;}
  const original=entry.text, previous=entry.recipients;
  let recipients;
  if (g.mode==="room") {
    if (!live(g) || !mutablePending(g,b,entry)) return;
    const project=current;
    recipients=await confirmRoomRoute(g,text,previous);
    if (!recipients || current!==project || !live(g) || queueEdits.get(id)!==edit ||
        edit.text.trimEnd()!==text || original!==entry.text || previous!==entry.recipients) return;
  }
  const ok=await mutatePending(g,b,entry,()=>{
    const previousModels = entry.models, previousEfforts=entry.efforts;
    entry.text=text;
    if (recipients) {
      entry.recipients=recipients.map(member=>member.id);
      entry.models=queueModels(recipients,previousModels);
      entry.efforts=queueEfforts(recipients,previousEfforts || Object.fromEntries(previous.map(id=>[id,""])));
    }
    return ()=>{
      entry.text=original;
      if(recipients){entry.recipients=previous;entry.models=previousModels;entry.efforts=previousEfforts;}
    };
  },"edit");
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
async function enqueueMessages(g,recipients,text,raw,initial=null,metadata={}) {
  const external=raw===null;
  function fail(message) {
    if(external)throw Error(message);
    notice(message);
  }
  if(admissions.has(g.id)||archived(g))return fail("会话正在更新或已归档，请稍后重试");
  if(text.length>100000)return fail("消息最多 100000 字符");
  const room=g.mode==="room";
  const targets=room?[null]:recipients;
  if(targets.some(b=>queue(g,b).length>=100))return fail("发送队列已满，请先处理待发送消息");
  admissions.add(g.id);
  const previousClosed=g.closed;
  g.closed=false;
  const context=brief.dataset.context;
  const initialProject=initial && current;
  const attachments=external ? metadata.attachments : files.list();
  if(initial) {
    pendingNewChats.add(initial.id);
    files.sync();
    updateDispatch(null);
  }
  const added=targets.map(b=>{
    const entry={id:uid(),text,created:now(),state:"pending",...metadata,...(room?{recipients:recipients.map(x=>x.id)}:{})};
    // The queue owns this selection even if a later turn changes the picker.
    entry.models = queueModels(b ? [b] : recipients);
    entry.efforts = queueEfforts(b ? [b] : recipients);
    if(attachments?.length)entry.attachments=attachments;
    if(!external && !raw.trim() && attachments?.length)entry.attachmentOnly=true;
    queue(g,b).push(entry);
    if((b?[b]:g.bots).some(member=>member.state==="状态未知"))
      (b||g).queuePaused ||= "上一次运行状态未知，先核对运行结果";
    return {b,entry};
  });
  if (live(g)) updateDispatch(g);
  try{
    if(attachments?.length) await files.prepare(g.p,attachments,{published:external && !!metadata.mobileId});
    await persistGroup(g,!!initial);
    if (initial) {
      groups.unshift(g);
      initial.group=g;
      initial.focus=recipients[0].id;
      if (chatTab===initial) {selectedGroup=g;focusBot=initial.focus;}
      persistTabOrder(initialProject,liveTabOrder(initialProject));
    }
    if (!external) {clearDraft(raw,context);files.sent(context,attachments);}
    if(initial)transferDraft(context,draftKeyFor(g,recipients[0]));
  }catch(e){
    for(const {b,entry} of added){const items=queue(g,b),i=items.indexOf(entry);if(i>=0)items.splice(i,1);}
    g.closed=previousClosed;
    if (external) throw e;
    notice(e);
    return;
  }finally{
    admissions.delete(g.id);
    if(initial) {
      pendingNewChats.delete(initial.id);
      if(chatTab===initial&&!initial.group){files.sync();updateDispatch(null);}
      else if (current && key(current)===key(g.p))drawTabs(current);
    }
    if(!initial || initial.group)refresh(g, {persist:false,retainLog:!initial && !metadata.decisionId});
  }
  scheduleQueues(g);
  return {queued:true};
}
function eligible(g,b) {
  if(!groups.includes(g)||g.closed||archived(g)||(g.primary&&primaryRegistry.get(key(g.p)+":"+g.profile.id)!==g.id)||g.approval||hasWorkflow(g)||workflows.has(g.id)||admissions.has(g.id)||draining.has(queueKey(g,b)))return false;
  const items=queue(g,b),owner=b||g;
  if(owner.queuePaused||items[0]?.state!=="pending"||editOwn(g,b,items[0]))return false;
  const recipients=b?[b]:g.bots;
  return !recipients.some(x=>busy(x)||x.pendingRun||x.state==="状态未知");
}
function scheduleQueues(g) {
  for(const {b} of queueOwners(g))if(eligible(g,b))void drainQueue(g,b);
}
function activityInProgress(g) {
  const origin=g?.activityOrigin;
  if(!origin || origin.assignment || origin.topicSourceId)return false;
  if(runs.get(origin.primaryId)?.user?.activityPlan?.some(a=>a.id===origin.activityId))return true;
  const parent=groups.find(p=>p.id===origin.primaryId && p.primary);
  return !!parent && serviceActivities(parent).some(a=>a.id===origin.activityId && a.state==="running");
}
async function inboxConflict(g,recipients) {
  if(g.p.target)return null;
  const ids=new Set(recipients.map(member=>member.profileId||g.profile?.id).filter(Boolean));
  if(!ids.size)return null;
  const tasks=await serviceRequest("task.list",{sidebar:true});
  const origin=g.activityOrigin;
  if(origin){
    const context=activityContext(g);
    const sourceId=context?.service?.id || origin.sourceTaskId;
    const active=sourceId && tasks.find(task=>task.id===sourceId &&
      task.sessionId===origin.primaryId && ids.has(task.botId));
    if(active?.state==="unknown")return "unknown";
    if(["running","cancelling"].includes(active?.state))return "activity";
    if(sourceId && context && (!context.service || context.execution)){
      await refreshPrimary(context.parent,{taskId:sourceId});
    }
    if(activityInProgress(g))return "activity";
  }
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
      if(reason===waitingOnActivity && conflict!=="activity"){
        const context=activityContext(g);
        if(!(context?.service ? context.service.state==="completed" :
            context?.source?.activityIds && !context.source.activityFailed)){
          inboxWaiters.delete(key);
          owner.queuePaused="请先核对主会话的执行结果，再继续发送";
          refresh(g);return;
        }
      }
      if(conflict==="running" || conflict==="activity"){inboxWaiters.set(key,setTimeout(check,1200));return;}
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
  const selected=entry.recipients;
  const members=room ? roomMembers(g) : null;
  const recipients=b?[b]:selected.map(id=>members.find(x=>x.id===id));
  if(recipients.some(x=>!x)){owner.queuePaused="收件 Bot 已移除，撤回或调整消息";refresh(g);return;}
  draining.add(name);
  try{
    const conflict=await inboxConflict(g,recipients);
    if((g.activityOrigin?.assignment || g.activityOrigin?.nodeId) && !conflict){
      const origin=g.activityOrigin;
      const verified=await serviceRequest("primary.verify",{
        id:origin.primaryId,botId:g.profile.id,root:g.p.root
      });
      if(g.p.target || verified?.id!==origin.primaryId || verified.botId!==g.profile.id ||
         verified.nodeId!==(origin.assignment?.nodeId||origin.nodeId) || verified.root!==g.p.root ||
         !projects.some(p=>key(p)===key(g.p)) || archived(g))
        throw Error("无法核对活动工作空间");
    }
    if(!groups.includes(g)||items[0]!==entry||entry.state!=="pending"||selected!==entry.recipients||
      admissions.has(g.id)||editOwn(g,b,entry)||owner.queuePaused){
      draining.delete(name);scheduleQueues(g);return;
    }
    if(conflict){
      owner.queuePaused=conflict==="unknown"?"Bot 运行状态未知，请先核对":
        conflict==="activity"?waitingOnActivity:"Bot 正在执行其他任务，完成后自动发送";
      draining.delete(name);refresh(g);
      if(waitingForBot(owner.queuePaused))watchInbox(g,b);
      return;
    }
  }catch(e){
    owner.queuePaused=(g.activityOrigin?.assignment||g.activityOrigin?.nodeId)?"无法核对活动目录、身份或运行状态，请检查后继续":"无法确认 Bot 运行状态，请重试";
    draining.delete(name);refresh(g);return;
  }
  const available=room ? roomMembers(g) : null;
  if(room && recipients.some(member=>!available.includes(member))){
    owner.queuePaused="收件 Bot 已移除，撤回或调整消息";draining.delete(name);refresh(g);return;
  }
  // Record admission intent BEFORE invoking the backend. If the renderer
  // disappears between here and the acknowledgement, startup holds the
  // unconfirmed item; it never guesses that the message was not sent.
  entry.state="sending";
  if(room)entry.results=Object.fromEntries(recipients.map(x=>[x.id,"starting"]));
  for(const member of recipients){
    member.pendingRun={id:entry.id,room,model:entry.models?.[member.id] ?? member.model,
      effort:queuedEffort(entry,member),
      decisionId:entry.decisionId, mobileId:entry.mobileId, attachments:entry.attachments};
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
      refresh(g);
    }
    draining.delete(name);
    if (live(g)) updateDispatch(g);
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
      const actions=row(item,"queueEditActions");small(actions,g.mode==="room"?"更改收件人需确认":"编辑待发送消息");el("b",actions);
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
    if(entry.attachments?.length)small(content,entry.attachments.length+" 个附件").title=entry.attachments.map(a=>a.name).join("\n");
    small(item,entry.state==="sending"?"发送中":entry.state==="unknown"?"待核对":
      owner.queuePaused&&!waitingForBot(owner.queuePaused)?"已暂停":"待发送").className="queueStatus";
    const models = (b ? [b] : g.bots.filter(m => entry.recipients.includes(m.id)))
      .map(m => m.name + " · " + ((entry.models?.[m.id] ?? m.model) || "默认模型") +
        " · 推理强度 " + effortLabel(queuedEffort(entry,m)));
    item.title=[entry.text, ...models].join("\n");
    const actions=row(item,"queueActions");
    for(const member of b ? [b] : g.bots) {
      if (!localUnknownQueue(g,member,entry)) continue;
      const check=queueControl(actions,"reconcile",g,member,entry,"rotate-cw","核对 "+member.name+" 的原请求（不会重发）",
        ()=>void reconcileQueueRequest(g,member,entry,true),admissions.has(g.id)||busy(member),b?"核对":"核对 "+member.name);
      check.dataset.reconcileRequest="true";
      check.dataset.member=member.id;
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
    if(waitingForBot(owner.queuePaused))continue;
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
  const missing=group?.mode==="solo" && !current?.agents.includes(group.bots[0]?.agent);
  const blocked=!!(missing || files.busy() || pendingNewChats.has(chatTab?.id) || group?.approval || hasWorkflow(group) || (group&&(workflows.has(group.id)||admissions.has(group.id))) ||
    (!group&&mode.value!=="solo"&&!roster.length) ||
    (!group&&mode.value==="solo"&&$("#soloEngine")&&!current?.agents.includes($("#soloEngine").value)));
  send.disabled=blocked;
  $("#planActivities").hidden=!canAssign(group);
  $("#planActivities").disabled=blocked;
  // Keep native click behavior for programmatic text changes from mention/
  // review actions; empty ordinary chat is visually inactive and a no-op.
  send.setAttribute("aria-disabled",String(blocked || slash.open || !(brief.value.trim() || files.list().length)));
  const label=group?(group.bots.some(busy)||queueRows(group).length||activityInProgress(group)||group.primary&&primaryActiveTasks.some(task=>task.sessionId===group.id)?"加入队列":"发送"):
    mode.value==="lead"?"生成分工":mode.value==="solo"?"发送":"派发任务";
  send.lastChild.textContent=label;
  send.setAttribute("aria-label",label);
  send.title=slash.open?"选择指令或按 Esc 关闭菜单":missing?"先选择或下载引擎":blocked?(hasWorkflow(group)?"请先完成或结束协作流程":"等待当前协作步骤完成"):label+" ("+shortcut()+")";
  send.onclick=dispatch;
}
brief.onkeydown=(e)=>{
  if(briefIME.blocks(e))return;
  if(slash.keydown(e))return;
  if(!suggestions.hidden){
    if(e.key==="Escape"){hideSuggestions();return;}
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const index = [...suggestions.children].findIndex(b=>b.classList.contains("current"));
      selectSuggestion(index + (e.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if(e.key==="Tab"||(e.key==="Enter"&&!e.shiftKey&&!suggestions.dataset.ambiguous&&suggestions.querySelector(".avatar"))){
      e.preventDefault();
      suggestions.querySelector("button.current")?.click();
      updateDispatch(selectedGroup);
      return;
    }
  }
  if(sends(e)){
    e.preventDefault();
    if(!$("#dispatch").disabled&&(brief.value.trim()||files.list().length))void dispatch();
  }
};
const drafts=createDraftStore(localStorage,()=>notice("本机草稿保存失败，草稿暂留内存，请勿直接退出"));
const files=installAttachments({brief,project:()=>current,notice,
  enabled:()=>!selectedGroup ? mode.value==="solo" && !pendingNewChats.has(chatTab?.id) : ["solo","room"].includes(selectedGroup.mode),
  changed:id=>{
    if(current && id?.startsWith("draft:"))updateDraftTitle(tabsFor(current).find(t=>t.id===id));
    updateDispatch(selectedGroup);
  }});
async function manageSchedules(options={}) {
  try {
    await ensureWorkspace();
    const p=current;
    if(!p || p.target)return notice("请打开本地工作区后设置定时任务");
    const {openSchedules}=await import("./schedule-ui.js");
    if(current!==p)return;
    openSchedules({...options,p,workspace:name,project:()=>current,people:profiles,engines,service:serviceRequest,icon,notice,
      openBot:()=>$("#createBot").click(),
      onChange:()=>void refreshSchedules(true).then(()=>{if(current===p)records(p);}).catch(notice),
      async openChat(row,taskId){
        const profile=profiles().find(b=>!b.remote && b.id===row.botId);
        if(!profile || p!==current)return notice("原 Bot 暂不可用");
        const g=await ensurePrimaryGroup(p,profile);
        if(!g || g.id!==row.sessionId)throw Error("主会话身份发生变化");
        await refreshPrimary(g,{taskId,active:()=>p===current});
        if(p!==current)return;
        openChat(p,g,g.bots[0]);
        if(taskId) highlightMessage(readingId("cli-turn",taskId,"reply"));
      },
    });
  } catch(e){notice(e);}
}
$("#schedules").onclick=()=>manageSchedules();
function* centerRows() {
  const people = profiles();
  const local = new Set(people.filter(p => !p.remote).map(p => p.id));
  const all = new Set(people.map(p => p.id));
  const primary=new Map(groups.filter(g=>g.primary && !g.p.target && local.has(g.profile?.id)).map(g=>[g.id,g]));
  for(const item of scheduleSummary) {
    const group=primary.get(item.sessionId);
    if(!group || item.root!==group.p.root || item.botId!==group.profile.id)continue;
    const entry=scheduledActivity(item,group,Date.now());
    if(entry)yield entry;
  }
  yield* activityRows(groups, {
    archived:g => archived(g, g.mode === "room" ? local : all),
    busy, primaryTasks:primaryActiveTasks, serviceItems:activityItems, runFor:b=>runs.get(b.id),
  });
}
$("#inbox").onclick = () => openActivityCenter();
function openActivityCenter(project) {
  const scope = project && key(project);
  function* rows() {
    for (const entry of centerRows()) {
      if (!scope || key(entry.group.p) === scope) yield entry;
    }
  }
  const d = el("dialog", document.body);
  d.className = "inbox execution-inbox activity-center-dialog";
  const title = project ? name(project) + " · 项目活动" : "活动中心";
  d.setAttribute("aria-label", title);
  mountActivityHeader(d,{
    title,scope:project?null:"所有工作区",icon,
    onSchedule:!project&&current&&!current.target?()=>{d.close();void manageSchedules();}:null,
    onClose:()=>d.close(),
  });
  if (project) small(d,remoteLabel(project)+" · "+project.root).className="activity-workspace";
  const search = el("input", d);
  search.maxLength = 256;
  search.placeholder = project ? "搜索此项目的活动、工作群或 Bot" : "搜索活动、工作群、项目或 Bot";
  search.setAttribute("aria-label", search.placeholder);
  const center = el("section", d);
  center.className = "activity-center";
  const drawActivities = mountActivityCenter(center, {
    rows, icon, workspace:p => p.target ? remoteLabel(p) + " / " + name(p) : name(p),
    async open({group:g, member, entryId, activityId, decisionId, scheduleId}) {
      if (!d.open || !groups.includes(g)) return;
      d.close();
      try {
        const connected = current && !g.p.target && key(current) === key(g.p)
          ? current : await connect(g.p);
        if (!connected || current !== connected || !groups.includes(g) || key(connected) !== key(g.p))
          return notice("旧会话保留在原工作区，未自动迁移");
        if(scheduleId)return manageSchedules({focusId:scheduleId});
        if(activityId && g.primary && !archived(g))return openActivity(g,activityId);
        // Populate the primary projection before focusing its source, otherwise
        // a first asynchronous history read could detach the focused message.
        if (decisionId && g.primary && !archived(g)) {
          const taskId=decisionId && g.bots[0].decisions?.find(q=>q.id===decisionId)?.taskId;
          await refreshPrimary(g,{taskId}).catch(console.error);
          if (current !== connected || !groups.includes(g)) return;
        }
        const b = g.bots.find(bot => bot.id === member?.id) || g.bots[0];
        openChat(connected,g,b);
        let target;
        if (decisionId) {
          target = [...board.querySelectorAll("[data-decision]")].find(e=>e.dataset.decision === decisionId);
          target?.querySelector("button:only-child")?.focus({preventScroll:true});
        } else if (entryId && !sendQueue.hidden) {
          if (g.queueCollapsed) sendQueue.querySelector(".queueToggle")?.click();
          target = [...sendQueue.querySelectorAll(".queueEntry")].find(e => e.dataset.queueId === entryId);
        }
        if (target) {
          target.tabIndex = -1;
          target.scrollIntoView({block:"center"});
          target.focus({preventScroll:true});
        }
      } catch (err) { notice(err); }
    },
  });
  const drawService = project ? null : mountServiceHistory(d, {
    search, serviceRequest, profiles, current:()=>current, groups:projectGroups,
    editBot, icon, notice, confirmOwner,
    openRecord:openServiceRecord,
  });
  const refresh = () => { drawActivities(search.value); void drawService?.(); };
  let pendingSearch;
  search.oninput = () => {
    drawActivities(search.value);
    clearTimeout(pendingSearch);
    if (drawService) pendingSearch = setTimeout(drawService, 150);
  };
  d.showModal();
  refresh();
  const timer = setInterval(refresh, 2500);
  d.onclose = () => {
    clearInterval(timer);
    clearTimeout(pendingSearch);
    d.remove();
  };
}
async function openServiceRecord({taskId,sessionId,botId,root,messageId,section},{handoff=false}={}){
  const p=current;
  const g=p && !p.target && (!root || root===p.root) &&
    projectGroups(p).find(item=>item.id===sessionId && (!botId || item.profile?.id===botId ||
      item.bots.some(bot=>bot.profileId===botId)));
  if(!g)return notice("原会话不在当前项目中");
  if(taskId && !messageId){
    for(const b of g.bots){
      const message=b.log.findLast(m=>m.taskId===taskId && (!section||m.kind===section));
      if(message)return showCommandResult(p,g,b,message);
    }
  }
  if(!g.primary)return showCommandResult(p,g,g.bots.find(b=>b.profileId===botId)||g.bots[0]);
  const active=()=>current===p && groups.includes(g);
  try{
    const found=await refreshPrimary(g,{taskId,messageId,active});
    if(!active())return;
    if(!found)return notice("当前会话中没有找到这条消息");
    if(handoff) {
      const receipt=primaryViews.get(g.id)?.turns.find(item=>item.id===taskId);
      if(receipt && (executionSummary(receipt)||executionIssue(receipt)||["running","cancelling"].includes(receipt.state)))
        section="reply";
      const turn=primaryViews.get(g.id)?.turns.at(-1),bot=g.bots[0];
      // Only seed an untouched local conversation from its newest CLI turn.
      // Never overwrite the user's own model choices or another project's Bot.
      if(turn?.id===taskId && turn.origin==="cli" && !bot.modelSelected && !bot.harnessModels &&
         !bot.log.length && !bot.pendingRun && !bot.messageQueue?.length && !busy(bot) &&
         !Object.keys(bot.efforts||{}).length && p.agents.includes(turn.agent)) {
        bot.agent=turn.agent;
        bot.model=turn.model||"";
        bot.modelSelected=true;
        bot.efforts=effortMap({[turn.agent]:turn.effort});
        saveGroup(g);
      }
    }
    openChat(p,g,g.bots[0]);
    highlightMessage(messageId?readingId("peer",messageId,section||"message"):readingId("cli-turn",taskId,section||"reply"));
    if(handoff && section==="reply"){
      const receipt=board.querySelector(".msg.reply.located .progress-trail");
      if(receipt){
        const details=receipt.querySelector("details");
        if(details)details.open=true;
        receipt.scrollIntoView({block:"start"});
      }
    }
  }catch(e){notice(e);}
}
async function showCommandResult(p,g,b,message) {
  if(p!==current || !groups.includes(g)) return;
  if(g.primary && message) await refreshPrimary(g).catch(()=>{});
  if(p!==current || !groups.includes(g)) return;
  openChat(p,g,b);
  if (!message) return;
  const anchor=message.turn && message.kind==="user" ? readingId("room-turn",message.turn,"user") : localReadingId(message);
  highlightMessage(anchor);
}
function highlightMessage(anchor) {
  const target=[...board.querySelectorAll(".msg")].find(node=>node.dataset.readingAnchor===anchor);
  if(target) {
    target.tabIndex=-1;
    target.scrollIntoView({block:"center"});
    target.focus({preventScroll:true});
    target.classList.add("located");
    setTimeout(()=>target.classList.remove("located"),2200);
  }
}
function paletteItems(p) {
  const entries=[];
  let section="常用功能";
  const command=(id,name,glyph,run,alias="",detail="")=>{
    entries.push({id:"command:"+id,name,icon:glyph,run,alias,detail,type:"commands",group:"功能",section});
  };
  const action=(id,name,glyph,alias,detail)=>command(id,name,glyph,()=>$("#"+id).click(),alias,detail);
  action("createBot","新建 Bot","bot","创建 机器人 助手");
  action("createGroup","新建 Bot 群","users","群聊 协作 工作群 Bot");
  action("inbox","活动中心","inbox","待办 消息 任务 收件箱");
  if(!p?.target)action("schedules","定时任务","calendar-clock","日程 计划 schedule 自动化 提醒");
  action("openLocal","打开本地文件夹","folder-open","folder open 项目");
  action("shell","打开终端","square-terminal","shell terminal 控制台");
  action("ssh","SSH 远程连接","monitor","主机");
  section="偏好设置";
  action("settings","打开设置","settings","preferences 主题 字号");
  command("engines","管理引擎与检查更新","cpu",()=>engineUI.manage(),"安装 下载 更新 OpenCode Codex Claude Gemini CLI");
  command("extensions","Skills 和 MCP","blocks",()=>openExtensions({}),"扩展 技能 工具 连接");
  command("diagnostics","用量与诊断","activity",()=>openDiagnostics(),"usage diagnostics 统计 开销 token");
  if (window.uwa.mobile) command("mobile","手机连接","smartphone",()=>{
    $("#settings").click();$('[aria-controls="mobile-settings"]').click();
  },"phone mobile 扫码 配对 手机操作");
  command("plugins","管理内置插件","blocks",()=>{
    $("#settings").click();$('[aria-controls="plugin-settings"]').click();
  },"plugin");
  section="工作区";
  action("collapse","切换侧栏","panel-left","sidebar");
  for (const target of projectOrder) {
    if (target === p) continue;
    command("project:"+key(target), "切换项目 · "+name(target), target.target?"monitor":"folder",
      () => switchProject(target), "workspace project "+name(target), remoteLabel(target)+" · "+target.root);
  }
  if (!p) return entries;
  if (window.uwa.attachments && !p.target && !active && !$("#compose").hidden) {
    action("addAttachment","添加附件","file-plus","file 图片 视频 附件");
    action("captureScreen","截取屏幕","scissors-square-dashed-bottom","截图 screenshot");
  }
  for (const [id,label,glyph,alias] of [
    ["files","浏览文件","files","folder explorer 目录"],
    ["find","全文搜索","search","search 查找"],
    ["git","Git 更改","git-branch","git 版本管理"],
  ]) if(id!=="git" || gitPlugin.enabled)
    command(id,label,glyph,()=>{document.body.classList.remove("rightOff");return panel(id);},alias);
  if (window.uwa.preview) {
    command("browser","内置浏览器","globe",()=>preview.open(),"browser web 网页");
    command("preview","Live View 和端口转发","network",()=>preview.manage(),"port forward 实时预览 tunnel");
  } else if(p.target)action("forward","SSH 端口转发","network","port forward");
  if(active?.save)command("save","保存当前文件","save",()=>active?.save(),"save");
  if(gitPlugin.enabled && p.repository)command("worktrees","工作树管理","git-fork",worktreeManager,"git worktree 独立工作区 分支");
  if(active?.search)command("terminalSearch","查找终端内容","search",()=>active?.search(),"terminal find");
  if(active?.split) {
    command("splitHorizontal","终端左右拆分","panels-top-left",()=>active?.split("horizontal"),"terminal horizontal 分屏");
    command("splitVertical","终端上下拆分","panels-top-left",()=>active?.split("vertical"),"terminal vertical 分屏");
  }
  const tabs=liveTabOrder(p);
  if (tabs.length) command("closeAll","关闭全部标签","copy-x",()=>closeTabs(p,tabs),"tabs");
  for (const t of tabs) {
    const title=t.path||t.label||t.group?.title||draftTitle(t);
    entries.push({id:"tab:"+(t.group?.id||t.id||tabFocusIds.get(t)),name:title,detail:t.group?.profile?.name||t.profile?.name,score:0,
      icon:t.icon||"panels-top-left",type:"tabs",group:"标签",run:()=>{if(liveTabOrder(p).includes(t))activateTab(p,t);}});
  }
  for(const bot of profiles().filter(b=>!b.remote)) {
    entries.push({id:"bot:"+bot.id,name:bot.name,detail:engines[bot.agent],icon:"bot",type:"bots",group:"Bot",
      run:()=>p.target?newConversation("solo",{profile:bot}):openPrimary(p,bot)});
  }
  for (const g of projectGroups(p)) {
    entries.push({id:"chat:"+g.id,name:g.title||g.teamName||"会话",detail:g.profile?.name||g.teamName,
      icon:g.mode==="solo"?"message-circle":"users",type:"history",group:"会话",
      run:()=>showCommandResult(p,g,g.bots[0])});
  }
  return entries;
}
async function searchChatHistory(p,query,limit,signal,scope) {
  if(!p || !query)return [];
  const results=[],primaries=[];
  let slice=performance.now();
  function hit(g,b,id,text,run) {
    if(!text)return false;
    const pos=text.toLowerCase().indexOf(query);
    if(pos<0)return false;
    const name=(pos>22?"…":"")+text.slice(Math.max(pos-22,0),pos+90).replace(/\s+/g," ");
    results.push({id:"message:"+g.id+":"+id,name,score:2100,group:"消息",icon:"messages-square",
      detail:[g.teamName,b.name,g.title].filter(Boolean).join(" · "),run});
    return true;
  }
  const cancelled=()=>p!==current || signal?.aborted;
  for(const g of projectGroups(p)){
    if(g.primary && !p.target)primaries.push(g);
    const turns=new Set();
    for(const b of g.bots)for(let i=b.log.length-1;i>=0;i--){
      if(performance.now()-slice>7){
        await new Promise(res=>setTimeout(res,0));slice=performance.now();
        if(cancelled())return [];
      }
      const m=b.log[i];
      if(!["user","reply"].includes(m.kind) || (m.turn && turns.has(m.turn)))continue;
      if(hit(g,b,b.id+":"+i,m.body,()=>showCommandResult(p,g,b,m)) && m.turn)turns.add(m.turn);
      if(results.length>=limit)return results;
    }
  }
  for(const g of primaries){
    if(cancelled())return [];
    const bot=g.bots[0],local=localTurnIds(bot);
    let before;
    do{
      let page=primaryViews.get(g.id);
      if(scope==="history"){
        try{page=await primaryPage(g,before);}
        catch{break;}
      }
      if(!page || cancelled())break;
      for(const [field,key,sections] of [["turns","taskId",["user","reply"]],["messages","messageId",["message","receipt"]]]){
        for(let i=page[field].length-1;i>=0;i--){
          const item=page[field][i];
          if(field==="turns" && local.has(item.id))continue;
          for(const section of sections){
            const text=section===sections[0]?item.body:item.result||item.error;
            const run=()=>openServiceRecord({root:p.root,botId:g.profile.id,sessionId:g.id,[key]:item.id,section});
            hit(g,bot,key+":"+item.id+":"+section,text,run);
            if(results.length>=limit)return results;
          }
        }
      }
      before=page.nextBefore;
    }while(scope==="history" && before && !cancelled());
  }
  return results;
}
const palette=installPalette({
  icon, project:()=>current, workspace:key, notice, items:paletteItems, searchHistory:searchChatHistory,
  index:(p,channel)=>api(p,"fileIndex",{channel}),
  cancelIndex:(p,channel)=>api(p,"cancelSearch",{channel}).catch(()=>{}),
  openFile:(path,line,column)=>{mention=false;return openFile(path,line,column);},
});
$("#sidebarSearch kbd").textContent=window.uwa.mac?"⌘ P":"Ctrl P";
$("#sidebarSearch").onclick=$("#quickOpen").onclick=()=>palette.open();
$("#quickOpen").title="快速打开 ("+(window.uwa.mac?"⌘ P":"Ctrl + P")+")";
installMobile({
  workspace:()=>current && !current.target ? {key:key(current),name:name(current),root:current.root} : null,
  groups:()=>current && !current.target ? projectGroups(current) : [],
  busy, runFor:b=>runs.get(b.id), primaryTasks:()=>primaryActiveTasks,
  schedules:()=>current && !current.target ? serviceRequest("schedule.list",{root:current.root}) : [],
  async projectChat(g) {
    if (!g.primary || !current || current.target || !projectGroups(current).includes(g)) return;
    // Phone cursors count raw entries from the beginning. Keep their complete
    // ordering independent of which desktop history pages have been expanded.
    const b=g.bots[0], known=localTurnIds(b),turns=[];
    let before;
    do{
      const page=await primaryPage(g,before);
      if(!current || current.target || !projectGroups(current).includes(g))return;
      if(!before && registerLatestQuestion(g,page.turns))refresh(g);
      turns.push(...page.turns.filter(t=>!known.has(t.id) && ["schedule","cli"].includes(t.origin)));
      before=page.nextBefore?.turns?{messages:null,turns:page.nextBefore.turns}:null;
    }while(before);
    if(!turns?.length)return b.log;
    return [...b.log,...turns.flatMap(t=>[
      {kind:"user",body:t.body,time:t.started},
      {kind:t.state==="failed"?"error":"reply",...projectedReply(b,t,executionLabels[t.state]||"待核对"),time:t.updated},
    ])].sort((a,b)=>a.time-b.time);
  },
  choices:(g,b)=>unanswered(b),
  async send(g,b,{text,attachments,requestId,choice}) {
    if (!current || current.target || !projectGroups(current).includes(g) ||
        g.mode!=="solo" || g.bots.length!==1 || g.bots[0]!==b || g.closed || g.approval ||
        workflows.has(g.id) || b.leftRoom || !current.agents.includes(b.agent))
      throw Error("当前会话无法接收消息，请在电脑上检查");
    if (choice) return submitDecision(g,b,choice,requestId);
    return enqueueMessages(g,[b],text.trim() || "请查看附件",null,false,{attachments,mobileId:requestId});
  },
});
boot();
