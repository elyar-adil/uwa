# Uwa 桌面开发工作台

Electron 43 独立桌面应用。窗口加载本地资源，通过受限的预加载接口与主进程通信。发行包自带运行环境。手机访问默认关闭，只有手动开启才监听，临时公网穿透还需单独确认。

[工作清单](TODO.md) · [路线图与验收清单](ROADMAP.md) · [Uwa 工作流与验收](docs/workflows-and-goals.md)

## 首次使用

- 点击 **打开本地文件夹**（⌘O 或 Ctrl+O），无需 SSH 或 AI 账号。项目页显示机器与路径。点击 **终端** 可直接进入该目录的系统 Shell。
- 在 **设置 → 内置插件** 可分别开启 Git 和跨节点路由。两者默认关闭，开关立即生效并在本机保存。关闭 Git 仍会保留隔离任务的审查和带回操作，以及 SSH 基线校验。关闭跨节点路由管理入口不会撤销已授权的路由或停止消息投递。
- 启用 Git 插件后，**新建本地仓库** 会在指定父目录下创建新目录并初始化 main 分支。先添加文件，在 Git 面板检查、暂存、提交。没有首次提交时不会为 Bot 创建独立工作树。
- **克隆仓库** 支持 HTTPS 和 SSH，使用已有 Git 凭据与受信任的主机。不要将密钥或令牌填入 URL。克隆不会覆盖已有目录。
- 新建 Bot 后，点击左侧名称进入当前本地工作空间的主会话，点击头像打开设置，行尾的加号可另开独立任务。聊天草稿按工作区保存在本机，包括尚未发送第一条消息的会话。重新打开时会核对 Bot 身份和工作区。
- 需要分工时选择 **新建 Bot 群**，可使用普通群聊、协调者分工、并行协作或顺序接力。共享目录时，多名成员可能互相覆盖修改。详见[协作流程](docs/workflows.md)和[独立工作树](docs/worktrees.md)。

## 常用操作

| 入口 | 用法 |
| --- | --- |
| 左下角工作空间菜单 | 点击目录名称切换。按 Ctrl + Shift + ← / → 依次切换，macOS 用 ⌘ 替代 Ctrl。输入框、编辑器和终端保留原有按键行为。在命令面板中也可搜索项目名或路径。 |
| 聊天输入框 | 行首键入 `/`，接着输入中文或英文筛选指令。用 ↑ ↓ 选择，Enter、Tab 或鼠标确认，Esc 收起。用 `@` 提及成员或引用文件，Shift + Enter 换行。 |
| `/clear`、`/new` | 在单聊中另开独立会话。`/clear` 沿用当前 Bot、引擎、模型和推理强度，`/new` 从 Bot 默认配置开始。原聊天、草稿、附件和队列留在原标签。 |
| `/effort` | [选择推理强度](docs/engines.md#推理强度)。也可以点模型旁的仪表图标。Astra 支持 `max` 和 `ultra`，已发出和已入队的消息保留各自的设置。 |
| `/model`、`/engine`、`/engines` | 分别选择模型、切换引擎、[安装与更新引擎](docs/engines.md)。 |
| `/schedule`、`/skills` | 打开定时任务或[Skills 和 MCP](docs/services.md)。选择已授权的技能会插入可编辑的请求，仍需手动发送。 |
| `/attach`、`/screenshot` | [添加附件或直接框选屏幕](docs/attachments.md)，发送前可预览图片和 MP4。 |
| Ctrl + P、Ctrl + Shift + P | 快速打开文件、搜索工作台功能。输入 `#` 或使用 `/history` 查找对话。macOS 用 ⌘ 替代 Ctrl。 |
| 工作区工具栏 | 打开[终端分屏](docs/terminal.md)、[内置浏览器、实时预览与 SSH 端口转发](docs/preview.md)。 |
| 设置 | [手机扫码配对](docs/mobile.md)、[用量与诊断](docs/diagnostics.md)、[本机后台服务](docs/services.md)。 |

### Bot 提问

在本机单聊中，Bot 可以给出可点击的单选或多选卡片。推荐选项不会自动选中。可以填补充说明，或点「稍后回答」再从活动中心的「需处理」返回。提交后，选择内容作为一条普通回复进入原会话，聊天框中的草稿保持不变。

兼容自定义提示时，使用一个独立、闭合的 `uwa-question` 代码块，前后均可写说明。JSON 需要 `question` 和 2 至 8 个不重复的 `options`，选项为字符串或含 `label` 的对象，可带 `description` 和 `recommended`。最多推荐一项。`multiple` 默认为假，`allowText` 默认为真。引用、嵌套示例、格式无效或含多个提问块时保留为原文。

## 运行桌面版

- macOS 按芯片选 darwin-arm64（Apple Silicon）或 darwin-x64（Intel），解压后将 Uwa.app 放入应用程序。应用只有临时签名，未获 Apple 开发者签名和公证，系统可能阻止启动。
- Windows 10/11 x64 解压整个目录，运行 Uwa.exe，保留相邻 DLL 和 resources 目录。应用未使用发布者证书签名，可能触发 SmartScreen 提示。
- Linux x64 解压后运行 Uwa/Uwa。需要图形环境、Electron 系统依赖及支持 Chromium 沙箱的系统配置。
- 发行包是便携版。本次在 Windows x64 上验证了 Electron 启动、主进程通信和终端。macOS、Linux 的本次改动仍需对应平台验证。

在欢迎页或左下角的工作空间菜单打开本地文件夹，也可用 Cmd/Ctrl+O。右侧提供文件树、文本搜索、Git 状态、暂存、提交和历史。Cmd/Ctrl+S 保存，Cmd/Ctrl+K 创建会话。关闭应用前保存文件，退出会结束终端。Git 功能需安装 Git。

同一窗口内切换时，工作空间菜单中的目录顺序保持稳定，新打开的项目排在前面。切回本地项目会回到上次使用的聊天、仍打开的文件或终端，未保存的编辑和终端进程只在当前窗口中保留。重启后优先打开最近一次成功切换的项目。用方向快捷键切到 SSH 项目时只尝试恢复已保存的连接，需重新绑定时请点击项目名核对。

**同一个 Bot 的活动集中显示在它的名字下方。** 如果活动分布在多个已保存的本地目录，侧栏会显示路径。点击活动会核对并打开原工作空间，保留各自的草稿和会话。SSH 节点的主会话仍独立管理。工作群用成员头像拼图，超过四人时显示前三位和其余人数。

侧栏顶部的活动中心汇总所有工作空间。要单看某个工作空间，打开左下角菜单，点击目录旁的数字。悬停可查看待处理、进行中和排队数量。查看列表不会连接目标主机，选中具体事项才会切换工作空间。

## SSH 主机

1. 安装系统 OpenSSH 客户端。点击「SSH 远程连接」，每次打开会读取当前用户的 ~/.ssh/config。Windows 对应 %USERPROFILE%\.ssh\config。列表包含直接定义以及普通 Include 文件中的具体别名，忽略通配符和否定模式。复杂条件最终由 OpenSSH 解析。可用 UWA_SSH_CONFIG 指定其他配置路径。
2. 直接选择已有别名，或点击「添加主机」。输入别名、域名或 IP，可选用户名、端口和私钥文件。保存会在原配置首个 Host 或 Match 段之前插入独立 Host 段，保留原有内容，拒绝重复别名。新增操作只写入配置和密钥路径，不复制密钥。符号链接配置需手动编辑原文件。
3. 选择「首次连接」后，在内置终端与可信来源核对主机指纹，确认后等待 SSH OK。回到连接窗口选中主机，输入远端项目目录并连接。日常连接使用严格指纹校验和非交互认证，需配置密钥或 ssh-agent。只使用密码的登录不支持后台文件操作。
4. 远端需 Linux、Python 3.9+、Bash、Git 和允许 PTY 的 SSH 服务。应用通过 SSH 执行远程文件和 Git 操作，不会在连接项目时自动安装常驻代理。如果已通过 Uwa CLI 初始化远端 Service 节点身份，项目连接固定节点、规范路径及 Git 基线；同节点别名共享项目历史，不同节点相同路径独立。未初始化身份的旧连接标记为「未绑定节点」，不声称固定身份或基线。右上角网络图标可将远端服务转发到本机回环端口，需服务端允许 TCP 转发。
5. SSH 配置可能包含 ProxyCommand 和 Match exec，只使用可信配置。应用与终端具有当前系统用户权限，仅打开可信项目。

## AI 工具

已有 Codex、Claude Code、Gemini CLI 或 OpenCode 时，确认项目所在电脑的 PATH 可找到对应命令。首次使用可以直接点引擎菜单里 OpenCode 旁的「下载」，确认后安装到当前用户目录，无需另装 Node.js。账号登录、模型权限与费用取决于服务商，检测到程序不代表已登录。请勿将密钥写进对话。

## 开发与打包

建议 Node.js 24。源码运行使用 npm ci、npm start。Linux 上 node-pty 需要 Python、make、C++ 编译器。npm test 使用临时配置和仓库，不改写个人 SSH 配置。测试依赖 Git、OpenSSH。TEST_LOOPBACK=1 仅适用于已配置 dev 别名并共享临时目录的本机 SSH 测试服务。

macOS 版本必须在 Mac 上使用 Apple 原生 codesign 和 ditto 打包。请安装 Xcode Command Line Tools、Node.js 24 与 Python 3。在 Apple Silicon 上运行以下命令可从源码本地构建并打开应用，不会更改系统安全设置。

```sh
npm ci
npm run build
python3 package.py darwin-arm64
out=$(mktemp -d)
ditto -x -k release/Uwa-darwin-arm64.zip "$out"
codesign --verify --deep --strict --verbose=2 "$out/Uwa/Uwa.app" && open "$out/Uwa/Uwa.app"
```

Intel Mac 目标使用 darwin-x64。Linux x64 可构建 linux-x64、win32-x64，需 curl、zip、unzip 和 Python 3。输出在 release 目录。

## 模型和消息

选择 OpenCode 后，模型菜单从项目所在机器获取 OpenCode 提供的模型，可按提供商或模型名搜索。菜单支持刷新，也可使用 OpenCode 的默认模型。Codex、Claude Code 和 Gemini CLI 可从下拉菜单搜索常用模型或使用引擎默认值，实际可用性取决于账号和 CLI 版本。自定义模型 ID 也可从搜索框添加。Agent 回复原样保存，在会话中显示为 Markdown。

## 多 Bot 工作台

首次使用时没有预置 Bot 或群。Bot 和普通群聊的成员列表在本机各项目间共享，工作偏好会随 Bot 使用。聊天记录和执行目录按项目隔离。未打开项目时默认在 `~/.uwa/workspace/` 下工作，左下角工作空间菜单可以切换到本地或 SSH 项目，也可返回默认工作区。「新建 Bot」预填名字、头像和引擎，确认即可开始。在「新建 Bot 群」弹窗中下拉选择已有 Bot。普通群聊默认由首位成员答复，输入 @ 可指定一位或多位成员。群聊最近 12 条消息（最多 12000 字符）会作为上下文传给本轮接收者。需要任务分工时可改选协作模式。各成员可选择提供商、模型和职责，点击成员设置可写入项目记忆。项目模板保存在客户端，修改不会影响已派发任务。引擎检测仅确认命令存在，不代表账号可用。执行可能产生模型费用，请先检查 CLI 登录、可用模型和授权配置。

- 协调者分工由第一位成员拟定计划。逐项编辑分工并确认后并行执行，全部成功后协调者汇总。规划与汇总靠提示限制，不能取代权限隔离。
- 并行协作将同一目标发送给所有成员，分别显示工具活动和回复。单个运行中的成员可排队一条消息。顺序接力在当前目录依次执行，后续成员收到上位成员的最后一份回答。
- 在输入框旁点击引擎名，可在工作区已检测到的 Codex、Claude Code、Gemini 和 OpenCode 间切换。主会话、独立任务、群聊成员分别保存选择，每种引擎单独记住模型。Bot 身份、默认引擎和自动收件设置不变。当前执行和发送队列结束后即可切换。下一条消息会把有限的近期对话交给新引擎，不迁移原生会话 ID、工具状态或文件。由 SSH 远端服务管理的会话仍采用远端配置。
- 在本地 Bot 的主会话里可以一次交代多项工作。Bot 根据目标自行整理活动，粒度通常接近一个项目。相关的排查、修改、测试和文档可以一起跟进。同一目录里的界面改版与线上故障也可以分开跟踪。编号列表、工具调用和进度本身不会新建活动。
- 要让同一个 Bot 同时处理多个目录，点击输入框下方的文件夹图标，或分行写 `@atlas: 检查缓存并补测试` 和 `@website: 修复登录页`。输入中提到已保存的其他目录名时，桌面也会建议分配。预览里可以编辑、增删和改选目录，取消保留原草稿。选择「原文发到当前主会话」会忽略预览中的编辑。
- 同一目录的要求默认合在一条请求中。预览可选择继续已有对话或新建独立对话。新对话使用当前模型和推理强度，继续已有对话会沿用它自己的引擎会话和队列。不同目录可同时运行。Bot 在回复中可将独立目标分成多项活动，点击后再单独跟进，打开时不会重复执行。发起分配的主会话显示最近一批的结果，点击即可打开对应活动。目录重名时请核对完整路径。分配仅支持已保存的本地目录，附件只随原文发到当前会话。SSH 工作空间需单独打开。
- 每项活动直接列在左侧 Bot 的主会话下方。默认列出前五项，进行中、待你处理和当前选中的活动始终可见。Codex 可以在执行前主动声明需要跟踪的目标，其他引擎可以在回复中报告活动变化。
- 点击活动会打开独立聊天标签。再次点击回到同一条聊天，草稿和后续对话分别保存。聊天顶部的「主会话」可以返回原消息。移除活动会保留已有聊天和原消息。跨项目查找可用活动中心。
- 本机主会话显示桌面和 CLI 交接的执行进度，即使 Bot 没有创建活动也能查看。点开回复旁的进度摘要可查看最近 12 条模型公开进度及其时间。服务记录还会统计命令、修改和其他工具调用的结束事件，包含失败的尝试。工作目录可点击或用 Enter 复制。服务活动从已载入的本机历史中恢复，移除活动仍保留原对话。
- 活动状态来自 Bot 的报告。已声明的活动在没有收到结论时显示「待继续」，执行异常时显示「待核对」。打开活动不会启动引擎。主会话一轮处理的多个目标共享该轮执行，在活动聊天中发出的补充要求会排队等它完成。执行失败或中断后先核对再继续。各活动的后续对话使用独立的引擎会话和发送队列，可以分别停止。
- 勾选独立工作树后，每名成员从当前 HEAD 建立 uwa/编号 分支，路径位于仓库同级的 .uwa-worktrees 目录，不含原项目未提交内容。差异面板支持引用行、预览补丁和确认带回。未跟踪的新文件需要先在对应工作树暂存。冲突时保留工作树供人工解决。接收后自行测试和提交。删除记录不删除分支和工作树。
- 收件箱显示跨项目状态，任务需要人工验收。IndexedDB 持久化对话、工具活动和任务记录，未额外加密。避免输入敏感信息。关闭程序不会保证远程任务继续执行，也无法确认所有远端进程已终止。重试前检查实际工作目录。
- Linux 上构建后可用 node_modules/.bin/electron checks/team.cjs 运行模拟 CLI 的端到端测试。尚未完成四种真实账号的兼容矩阵。


### Tauri 桌面预览版

在安装了 Rust、Node.js 24、Python 3 和目标平台 Tauri 2 构建依赖的原生环境中运行 `npm ci` 和 `npm run package:tauri`。GitHub Actions 的 **Tauri desktop preview** 工作流分别构建 Apple Silicon、Windows x64 和 Linux x64 安装包。

Tauri 使用系统 WebView，安装包内附 Node.js 后端和 PTY 扩展。项目和 SSH 配置仍读取实际文件系统。Electron 中的 IndexedDB 聊天记录及草稿暂未导入 Tauri 的 WebView 数据目录。

## Bot 与标签

点击左栏顶部的加号创建命名 Bot 或 Bot 群。点击名称展开或收起历史会话，点击 Bot 行尾的加号新建独立任务。可将已有的命名 Bot 加入群聊。聊天、文件和终端可以在同一项目中并排打开为标签。会话行右侧的垃圾桶可删除本地记录。关闭聊天标签不删除已发送的历史记录，未发送的草稿按会话保存在本机。

在单聊输入 `@` 可选择其他 Bot 或文件。中文可以直接写「请@Luna核对文稿」，也可以连续提及多位 Bot。用方向键选择候选，按 Tab 补全，头像和名称会显示在编辑框中。单聊消息仍只发给当前 Bot。普通群聊中可以用 `@` 指定回复成员。

可以请本地 Bot 拟定新 Bot 的名称、职责、引擎和模型，或调整已有 Bot 的默认引擎和模型。回复中的配置卡片需要点击确认才会生效。通过卡片创建的 Bot 默认关闭自动收件。

在 Electron 的设置中可选择关闭窗口时退出应用或隐藏到系统托盘。退出前如有未保存的文件或运行中的终端，应用会提示确认。

新建 Bot 或点击侧栏头像打开 Bot 设置时，可以为每个 Bot 选择默认引擎和模型。新会话与本地委派使用默认值，已开始的会话保留各自的选择。自动收件也会使用默认模型，除非另填收件专用模型。CLI 的 `bot create`、`bot update` 可用 `--model MODEL` 设定默认值，`bot start --model MODEL` 只覆盖本次运行。右键可删除 Bot。删除会将 Bot 从联系人和普通群聊移除，已发送的私聊保留在收件箱中，只读可查。

工具活动按类别汇总。可展开查看引擎实际提供的命令、路径、退出码、耗时、输出及部分内嵌图片。文本会截断并遮盖部分常见凭据格式，仍可能包含敏感数据。工具记录和会话一起保存在本机，分享前请检查。

### 聊天中的交互视图

私聊和群聊支持 Markdown 表格、代码高亮和数学公式。需要动态演示时，可以直接告诉 Bot「做一个可调参数的交互演示」。Bot 可以在正文中自由组合 HTML、CSS、SVG、Canvas 和 JavaScript，例如以下独立代码块。

```uwa-ui
<label>半径 <input type="range" min="1" max="50" value="10"></label>
<output></output>
<script>
const radius = document.querySelector("input");
const update = () => document.querySelector("output").value =
  "面积 " + (Math.PI * radius.value ** 2).toFixed(2);
radius.addEventListener("input", update);
update();
</script>
```

只有回复结束且顶层 uwa-ui 围栏闭合时才加载视图，单块上限 20 万字符。普通 HTML 和 JavaScript 代码块只显示源码。视图在独立沙箱中运行，请使用内嵌样式和脚本、addEventListener 和本地数据，来源链接放在正文。可切换源码、复制、放大或导出 HTML。导出和重新打开时从原始代码初始化，不保存临时交互状态。

### Uwa CLI（ORB-078 本地预览）

CLI 和 Electron / Tauri 使用同一个本地 Service API。Node.js 24 即可运行 CLI，不需要桌面或 Electron。还未发布 npm 包，从仓库安装：

```sh
git clone https://github.com/elyar-adil/uwa.git
cd uwa
npm install --global --omit=dev --ignore-scripts .
uwa bot create --name Alice --engine opencode
uwa bot list
uwa bot get <BOT_ID>
uwa bot start <BOT_ID> --root /absolute/project --prompt "Run the project tests"
# 在另一终端查询，以及请求停止指定执行：
uwa task list
uwa task get <TASK_ID>
uwa session list
uwa bot stop <TASK_ID>
```

命令 stdout 是单个 JSON 值，启动任务时的 ID 显示在 stderr；错误、失败及取消返回非零退出码。运行依赖对应已安装且登录的外部 Agent。任务在 CLI 前台执行，`bot stop` 先返回 cancelling，只有执行进程退出后才确认 cancelled；未确认的远端执行标为 unknown。失去执行者心跳时标为 unknown，不自动重跑。后台模式使用本地 Daemon；受限任务凭据、消息路由及跨节点恢复的实际边界见 ORB-079–088。

GUI 的 Bot 列表和任务收件箱与 CLI 共用服务。首次启动将旧 Bot 目录导入（保留旧目录备份及已删除 ID）；历史对话正文继续保存在桌面的原有 IndexedDB 中，新执行的会话和状态写入共享索引。不同桌面和 CLI 同一 OS 用户使用 `~/.uwa/service/state.sqlite`（可通过 `UWA_STATE_DIR` 指向隔离测试目录）。此服务仅面向用户本机，不开放网络监听，也不提供不同 Bot 之间的访问隔离；不要将它当作跨用户授权接口。

本地命名 Bot 运行时可通过 `uwa bot whoami` 查询执行者的稳定身份、运行 ID 和节点，通过 `uwa bot discover` 发现其他 Bot 的名称、角色、引擎能力及状态。Bot 进程拿到的是单次任务凭据，不支持创建、启动或修改其他 Bot、读取其他 Bot 的私有偏好或任务；任务结束后凭据撤销。普通用户终端不带 Bot 凭据时，以当前 OS 用户身份操作。

**权限边界**：这是受限 API 的凭据校验，并非 OS 级恶意代码隔离。与用户同账户、可任意执行代码或读取服务库的 Agent 可以绕过 CLI 环境变量。不能在这种配置下声称不同 Bot 之间有真正安全隔离；后续独立 Server/执行沙箱需让 Agent 无法直接访问 owner 接口和数据库。未给 SSH 远程运行发放本地凭据。

命名 Bot 的本地 CLI 也支持持久消息路由：

```sh
uwa message send <RECIPIENT_BOT_ID> --body "Please review the change" --key review-42
uwa message inbox
uwa message ack <MESSAGE_ID>
uwa message fail <MESSAGE_ID> --reason "Cannot receive"
uwa message list
uwa message get <MESSAGE_ID>
uwa message wait <MESSAGE_ID>
```

同一发送者的同一 key 重试返回原消息，key 冲突（目标、正文或工作区不同）明确报错。桌面中新建、引擎已检测到的本地 Bot 默认绑定当前工作区接收自动消息，可在 Bot 设置关闭或重新绑定；旧 Bot 仅在其工作区可唯一确定时自动绑定，CLI 可由所有者明确执行 `uwa bot update ID --inbox-root DIR`（`off` 关闭）。同节点、同授权工作区的接收 Bot 空闲时由后台执行器自动启动，忙碌时按接收顺序排队；发送 Bot 使用 `message wait ID` 取得真实执行回执和报告。桌面「跨项目任务」也显示消息、排队、执行、失败和不可达状态。手动 `ack` 只确认送达，不代表任务执行或验证通过。异常中断变为待核对，不自动重复执行；不明来源的旧消息保留但不能自动执行，可由原 Bot 在当前工作区使用新 key 重发，或由所有者关闭。普通 message 路由不支持远程代理、其他工作区与跨节点；同一 SSH 节点上由其自身 daemon 启动且已授权相同规范工作区的实际注册 Bot 可执行本节点收件箱，有明确授权的独立开发任务仍使用 delegate 流程。

### Main conversation and isolated task contexts

每个已注册的本地 Bot 在每个明确打开的规范工作区只有一个主会话。主会话由 Service SQLite 的节点 ID、规范路径、不可变 Bot ID 唯一约束；不是名称、引擎或某次任务的 ID。新建 Bot、导入已绑定的 Bot、打开工作区均幂等生成主会话；旧 IndexedDB 会话不被提升、覆盖或合并，仍作为任务历史。主会话固定在 Bot 卡片第一行，不提供删除或验收关闭按钮；卡片「+」新建独立任务上下文。关闭标签不删除主会话。将来的明确清空/归档需要单独设计，当前没有隐式清空入口。

同一授权工作区的持久 Bot 消息直接路由到收件人的主会话（发送者、消息、发送任务 ID、收件任务 ID、状态、实际回执）。收件任务使用同一个会话 ID，和主会话中的用户运行串行领取；未知运行不重放。独立任务保留单独的 Provider session，不携入主会话；主会话的 Provider continuation 由服务核对最近同引擎已完成任务，否则只给同主会话最近的有限历史。真实模型记忆/提供商恢复仍待实机验证。

```sh
uwa session primary BOT_ID --root /absolute/workspace
uwa bot start BOT_ID --root /absolute/workspace --primary --prompt "Continue in main"
uwa bot start BOT_ID --root /absolute/workspace --prompt "Independent task"
```

已有本机主会话任务时，可在启动桌面版时追加 `--uwa-task=TASK_ID` 直接定位到该轮。源码构建后可运行 `node node_modules/electron/cli.js . --uwa-task=TASK_ID`。应用通过本机记录核对项目和 Bot，不重新执行任务。此入口只支持本机主会话中的桌面、CLI 和定时任务。

`--primary` 是显式主会话入口，普通 CLI start 仍是隔离任务；主会话查询为所有者操作，Bot 凭据不能读取他人的历史。固定节点 SSH CLI 可以查询/使用远端自身 Service 中的主会话，必须先通过明确配置的 SSH 主机取得节点 ID，再用远端实际注册的 Bot ID 查询主会话；启动时同时携带观察到的主会话 ID 与持久 key。远端主会话生命周期和同节点自动收件不依赖本地 GUI；本地主会话和任何远程主会话不合并。远程代理仍仅委派，旧 SSH 桌面会话仍是独立任务路径。已提交且固定 Git 基线的 SSH 项目可在侧栏「SSH Bots」显式读取该节点真实已注册主会话，查看最近用户记录、Bot 来信及回执；本地 Bot 和远端目录分离，失败不会继续显示旧历史为实时数据。远端主会话在核对节点、主会话及 Git 绑定后使用远端 Service 持久发送队列；同一个请求 key 只接受一次，忙碌时按顺序等待，接受后关闭 GUI 或断开 SSH 不会重复派发。撤回尚未开始的消息恢复草稿；已确认运行可停止，失败/取消/未知或旧 Git 基线暂停后续队列。未知提交保留本地原请求，明确核对同一 key，不生成新的发送。若远端事务确认该 key 尚未接受、节点和规范工作区仍吻合而 Git 基线已变化，则持久写入不可执行的拒绝回执；即使旧基线恢复或旧请求迟到也不会运行，草稿回到用户手中，须在明确新基线后主动重发。远端 Bot 卡片「+」显式创建该实际远端身份的独立任务上下文（不创建另一主会话）；任务注册、队列、回执、Provider continuation 与主会话分隔保留在远端，未确认创建按原 key 核对，过期 Git 基线的原创建请求持久拒绝。任务消息仍按已有授权路由至收件 Bot 的唯一主会话；普通消息不自动跨节点。明确双方所有者配对的一向跨节点 Peer CLI 路由是单独的权限，不冒充本地主会话。

```sh
# 远端须已通过兼容版本 service start 初始化；先观察准确节点身份。
uwa bot whoami --ssh HOST
uwa bot list --ssh HOST --node NODE_ID
uwa session primary REMOTE_BOT_ID --root /remote/workspace --ssh HOST --node NODE_ID
# 从上一步 result.id 取得 PRIMARY_ID；不要猜测或用本地代理 ID。
uwa bot start REMOTE_BOT_ID --primary --primary-id PRIMARY_ID --root /remote/workspace --prompt "Continue in main" --background --key DURABLE_KEY --ssh HOST --node NODE_ID
uwa task get TASK_ID --ssh HOST --node NODE_ID
uwa task events TASK_ID --after CURSOR --ssh HOST --node NODE_ID
uwa bot stop TASK_ID --ssh HOST --node NODE_ID
```

远端启动仅在本机核对的 SSH 主机/节点以及已观察到的主会话身份和规范根目录吻合时接受；SSH 返回不确定时使用同一 key 核对，不能换 key 重放。该显式 CLI 入口固定节点与规范根路径，不替代桌面文件/Git 工作区的分支基线保护。远端 GUI 目录和读取在远端 Service 事务内核对 Git worktree/root/HEAD/branch；队列首次接受及实际 daemon admission 再次校验完整绑定。捕获的旧基线不能被静默改写，需撤回后重新发送。远端节点保存队列和执行历史；本地仅保存该节点/根目录/Bot/主会话的未发送草稿及未确认请求，不能串到其他节点。两个节点同路径、同 Bot ID 仍有独立主会话。

### Local delegation preview (ORB-081)

Opt in per parent run, and supply an exact, owner-approved verification argv. The service will reject any different command proposed by the Bot. Example (replace IDs and command for your project):

```sh
uwa bot start <ALICE_ID> --root /absolute/project --prompt "Ask Bob to implement and verify the feature" \
  --allow-delegation --verify-json '["npm","test"]'
```

In a local named Bot's shell, Uwa provides a task-bound CLI on POSIX and Windows (PowerShell, cmd and Git Bash). Alice discovers Bob and delegates with:

```sh
uwa bot discover
uwa delegate create <BOB_ID> --body "Implement the feature" --key feature-42 --check-json '["npm","test"]'
uwa delegate wait <DELEGATION_ID>
uwa delegate list
```

The parent executor services its durable queue, starts the selected worker in a detached Git clone of the parent's committed HEAD (never copies uncommitted changes, never automatically merges/pushes), then runs the exact owner-authorized verification argv. Returns baseline and HEAD SHA, patch and SHA256, actual worker/check exit codes and bounded output. Failure and state changes during verification are not reported as verified. One worker at a time, up to four requests per run; no recursive delegation yet. The Bot settings page provides the equivalent opt-in and explicit JSON command for desktop solo conversations.

This is an **experimental local execution path**, not an isolated OS security sandbox. Enabling it authorizes the verifier command (including scripts from the worker-modified snapshot) to execute locally under your user account. Review the patch before integrating. Do not use untrusted repos or malicious Bot processes. The worker's clone is retained for inspection. SSH delegation, background service independent of the parent, real-model testing and crash/reconciliation guarantees remain pending. If the parent ends with unfinished delegation, queued jobs are cancelled and running jobs become unconfirmed rather than retried.

Delegation wakeups and waiting relationships are durable:

```sh
uwa delegate events <DELEGATION_ID>
uwa delegate waiters
```

The local executor listens for a file-change notification after a durable SQLite event commits; a bounded reconciliation interval handles missed signals. `delegate wait` sleeps waiting on the same signal without repeated model calls. A stale parent lease leaves the durable wait relationship and event history visible as unconfirmed; it is **not** automatically replayed. Reattaching or waking the actual model session after parent-process restart is still a pending requirement.

Reliability controls: `uwa delegate cancel ID` requests cancellation; a queued request is cancelled without dispatch, a running worker remains cancelling until its exit is observed. `uwa delegate retry ID --key NEW_KEY` creates a linked attempt only for known failed/cancelled work, with the same original owner-approved verification command and within the same active parent budget. Unknown state blocks retry and further dispatch until reconciliation. Per-child wall time is bounded to five minutes and verification to two minutes. Provider token/cost budgets are not yet enforced and must not be represented as known. The desktop Stop action likewise waits for process exit or reports unknown rather than assuming success.

### External Agent acceptance (ORB-084)

The repo ships [uwa-cli Skill](skills/uwa-cli/SKILL.md). Local named parent runs with delegation enabled receive the same guide and the task-bound CLI shim. No provider subscription or authentication is changed. The acceptance harness must be run on a machine with two distinct already-installed and authenticated supported engines:

```sh
# Read-only prerequisite check (no inference):
node checks/providers.cjs --parent codex --worker opencode
# Explicit opt-in: actual engine calls may consume your quota.
node checks/providers.cjs --parent codex --worker opencode --run-real
```

The harness creates an isolated fixture and service DB, asks only A to coordinate a fix by B, verifies the actual diff, SHA and check exit code and that A reports the evidence, and leaves artifacts for inspection. It does not touch a real project or push. The test checks provider versions but does not assume authenticated status until a real run succeeds. Production provider sandbox access and OS isolation must be independently verified; do not disable a provider sandbox for the CLI.

### Independent local service (ORB-085)

```sh
uwa service start
uwa service status
uwa bot start <BOT_ID> --root /absolute/project --prompt "Run tests" --background
uwa task list
uwa task events <TASK_ID> --after 0
uwa task events <TASK_ID> --after <NEXT_CURSOR>
uwa bot stop <TASK_ID>
uwa service stop
```

The local background executor starts on demand (no boot autostart), binds only to 127.0.0.1 on an ephemeral port, and uses a private owner-authenticated descriptor. Normal desktop structured local Bot runs use this executor too. GUI exit/reload detaches the UI instead of cancelling the underlying task. On reopen, a saved conversation's task ID and event cursor reattach to the same execution and replay only missing output; the service task index remains independently queryable from CLI. Terminating the daemon itself is different from closing the GUI; active tasks must be stopped explicitly before `service stop`. Local startup can reclaim a stale lock when the private descriptor matches the lock and the process is confirmed gone. New local desktop chat runs record their executor PID so an interrupted run can be marked failed without replay. Older unknown turns can be reconciled in the chat after checking the workspace. Interactive shells and remote SSH execution remain on their existing transport.

Task events are stored in the private state database in cursor order; oversized records are explicitly marked truncated. This does not yet replace the old desktop history store, restart a crashed model session, or provide per-Bot OS-level isolation. Local daemon logs and state should be treated as private user data. GUI close/reopen is tested on Linux and Windows Electron. Native macOS and Tauri visual interaction remains unverified.

### SSH daemon (ORB-086)

An SSH account with Python 3, Node.js 22.13+ (including `node:sqlite`) and the desired local agent CLI already installed can host the same background service. Verify the host's fingerprint through a trusted source and add its key to your OpenSSH known hosts before use.

```sh
uwa service start --ssh my-linux-host
uwa service status --ssh my-linux-host
uwa service stop --ssh my-linux-host
# Optional port override: --port 2222
```

For a verified matching Server's Bot primary conversation, only still-pending user messages can be edited or deleted in place. An edit retires the old durable key and preserves its original body and creation time, inserts a fresh replacement at the same queue slot, and cannot jump older inbound work. Delete retires a pending message without returning it to the draft; Withdraw remains the separate return-to-draft action. Lost mutation acknowledgements can only be reconciled against their exact durable receipt; unknown outcomes never trigger another submission. Clipped messages cannot be edited from a partial preview. These controls do not steer or interrupt active providers, modify another Bot's messages, or upgrade an older Server.

已验证并匹配 Server 的 Bot 主会话仅允许编辑或删除尚未执行的用户排队消息。编辑保留旧请求键、正文和创建时间的撤回记录，以新请求键在原位置替换；不会抢在更早的 Bot 来信前执行。删除不恢复草稿，撤回仍是单独的恢复草稿操作。确认丢失只核对原持久回执，不重复提交；截断预览不可编辑。这不是实时 steer 或自动升级。

The first start uploads the small, hash-checked Uwa backend over SSH stdin into a private `~/.uwa/remote-runtime` directory; repeat starts verify the manifest and reuse the running daemon. No sudo, global npm install, port forwarding, public listener, or provider credential transfer is involved. State lives in the remote user's private `~/.uwa/service` directory. The SSH transport requires strict host-key checking and disables forwarding and connection multiplexing. An incompatible installed or running runtime is explicitly refused; no automatic upgrade or process termination occurs. Only the exact published, unpaired 2.0.17 Linux SSH runtime is eligible for the explicit offline maintenance migration in the desktop wizard (close old clients, reconcile queued/active/unknown work, and independently verify the new identity). For pinned, exact known older 2.0.18–2.0.24 releases, read-only inspection can offer the official matching desktop release after the same node, pin and workspace base are verified. Preview 24 shipped a Windows x64 runtime with CRLF bytes, distinct from its canonical macOS ARM64/Linux x64 runtime. The same version number does not make those two runtimes interchangeable. The matching link is restricted to the exact authenticated runtime’s published platform package(s); keep the original matching platform client, never normalize an installed runtime or copy another platform’s files over it. Keep the matching client and preserve both `~/.uwa/remote-runtime` and `~/.uwa/service`; do not manually move or overwrite either. The explicit 2.0.18 compatibility mode retains old runtime behavior, including no newer Stop/session-recovery fix. Unknown or tampered runtimes are not eligible for matching-release guidance or automatic migration. An interrupted upload never activates a partial bundle; the next start can retry if no runtime was published. A broken installed runtime must be reconciled rather than overwritten.

See [ORB-086 acceptance](checks/ORB-086.md).

### Persistent remote task commands (ORB-087, preview)

```sh
uwa bot create --ssh my-linux-host --name Worker --engine opencode
uwa bot start <REMOTE_BOT_ID> --ssh my-linux-host --root /absolute/remote/project --prompt "Run tests" --background --key my-unique-task-key
uwa task list --ssh my-linux-host
uwa task get <TASK_ID> --ssh my-linux-host
uwa task events <TASK_ID> --after 0 --ssh my-linux-host
uwa task events <TASK_ID> --after <NEXT_CURSOR> --ssh my-linux-host
uwa bot stop <TASK_ID> --ssh my-linux-host
```

Commands return the selected SSH target, the stable remote node ID and a result; all task and profile IDs belong to that node. The remote start requires a caller-chosen durable key. The key and task ID are bound atomically in SQLite. Reissue the same key with the same parameters after an unconfirmed submission and the existing task is returned, even after daemon restart. A different payload with the same key is rejected; an unknown execution is never silently replayed. Run on the intended remote workspace, not a local path. Background operations continue after the SSH session exits, and event pages use a durable cursor. The remote shell only accepts the explicit owner command set; a Bot-scoped credential cannot perform remote owner administration. The transport also supports an owner-pinned remote worker proxy for automatic A→remote B delegation.

### Automatic local → remote delegation

First start the daemon on the approved SSH host and create B's profile there. Import a *proxy* for that exact remote Bot into the local catalog, with the exact Git worktree root and its current committed SHA (verify separately before binding):

```sh
uwa bot bind <REMOTE_BOT_ID> --name Remote-B --ssh my-linux-host --root /absolute/remote/project --base <FULL_GIT_HEAD_SHA>
uwa bot start <LOCAL_A_ID> --root /absolute/local/project --prompt "Delegate the fix to Remote-B and report evidence" --background --allow-delegation --verify-json '["npm","test"]'
uwa delegate list
```

The owner chooses the SSH host, remote Bot identity, worktree and base at bind time, and the verification argv at parent start. A only discovers and selects the proxy, supplies a task body and idempotency key, and waits for the delegation result through its scoped CLI. A cannot change the routing, baseline or approved check. The remote daemon checks the pinned node ID before mutating state and checks the Git base before cloning an isolated detached worktree. B runs in that private clone, and the daemon runs the owner-approved check and returns the actual base, head, diff, SHA-256, provider exit code and check exit code. It never integrates the patch or pushes it. Local A receives verified evidence; the original remote and local worktrees stay untouched. Remote discovery status is unverified unless an active delegation is observed; direct remote inbox delivery is not implemented.

SSH is only a transport: a lost submission acknowledgement triggers reconciliation using the same durable remote job ID. A known cancellation is reported only after the remote side confirms termination; unknown execution is not automatically replayed. To reconcile an uncertain job, inspect the local owner delegation record for its pinned node and remote job ID and use:

```sh
uwa worker get <DELEGATION_ID> --ssh my-linux-host --node <PINNED_NODE_ID>
uwa worker cancel <DELEGATION_ID> --ssh my-linux-host --node <PINNED_NODE_ID>
```

A changed Git base requires a new owner-approved proxy binding. The same OS user's malicious processes are not isolated from their own files. Actual independent physical nodes, real two-provider runs and native desktop routing remain to be accepted. See [ORB-087 acceptance](checks/ORB-087.md).

### Timely desktop preview releases

Update `release-preview.json` with a new version/tag and release notes, and keep
`src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` versions in sync. Pushing
an intentional marker change to `main` triggers **Publish verified desktop
preview**. The workflow runs the complete Main checks, then builds Apple Silicon
macOS, Windows x64 and Linux x64 on native runners using the existing Tauri
workflow. Release publication requires all three version-matched packages and
SHA-256 checksums. The preview is published against the precise tested commit;
existing published releases/tags are never moved or overwritten. A failed build
leaves the previous preview available; rerun the workflow after fixing the issue.
Mac builds are ad-hoc signed, not Apple notarized.

### Node and pinned workspace inventory (ORB-088 preview)

```sh
uwa node info
uwa node list --probe
uwa node info --ssh my-linux-host --node <PINNED_NODE_ID>
uwa workspace list
uwa workspace inspect --root /absolute/remote/project --ssh my-linux-host --node <PINNED_NODE_ID>
uwa workspace read --root /absolute/remote/project --base <HEAD_SHA> --path README.md --ssh my-linux-host --node <PINNED_NODE_ID>
uwa workspace status --root /absolute/remote/project --base <HEAD_SHA> --ssh my-linux-host --node <PINNED_NODE_ID>
```

The catalog groups explicitly bound remote workers by stable node ID. Without
`--probe`, remote reachability is unverified; probing contacts only the bound
SSH routes, with strict host-key/node identity checks. CPU, OS/process memory
and GPU values are reported at observation time. GPU information uses driver
or adapter inventory when available, and unknown rather than zero when
unavailable; adapter presence alone does not guarantee compute access.

Read-only workspace inspection returns a canonical Git root, actual HEAD,
node-scoped workspace key and revision key. Remote reads and status require
both a pinned node ID and exact base; wrong node, stale base and out-of-root
symlinks are rejected. The same canonical path on different nodes yields
different workspace keys.

The direct desktop SSH backend also pins the initialized owner-service node
identity, canonical workspace and Git worktree roots, branch and HEAD. It
checks them on the very SSH connection that reads/writes files, creates or
integrates worktrees, stages/commits Git changes, or launches a terminal or
provider. Git mutation requires opening the full worktree root; the usual
file-content checksum and patch-hash checks remain. If a project is reopened
after an external revision change, the GUI asks before adopting the new
revision; old editors and Bot sessions retain their original binding.
Aliases of the same node/root share project history, while identically named
paths on different nodes are independent. A legacy SSH project without an
initialized Uwa node identity remains visibly unbound and uses strict SSH
host-key checking; when an identity appears, old requests must reconnect
rather than silently migrate history. Initialize the remote owner node, if
needed, via `uwa bot whoami --ssh my-linux-host` after the SSH daemon setup.

The guard is workspace admission, not OS sandboxing: a running terminal or
agent retains the SSH user's access. Closing/reopening a project is required
to confirm a new external Git baseline. Host-key verification and explicit
port forwarding are SSH administration, not pinned workspace operations.
See [ORB-088 acceptance](checks/ORB-088.md) for the actual test environment
and the remaining remote PTY/native-platform acceptance.

### Uwa-managed memory (ORB-089 preview)

A named Bot's identity and work preference remain the same when switching
its engine. In **Bot Settings → Personal memory**, create, search, revise or
delete structured records. The policy selector controls Uwa memory only:
`manual` (default; explicit retrieval), `inject` (opt-in bounded relevant
session/project/personal records), or `off` (Bot cannot access or receive
Uwa structured records). The owner can still manage notes in all policies.
Native provider memory remains provider-managed; Uwa never imports or
rewrites it and does not claim to disable it.

Owner CLI examples (use IDs printed by `uwa bot list` and actual returned
record versions; for project scope provide a canonical root; for session
or task scope provide an existing task ID belonging to that Bot):

```sh
uwa memory put --bot BOT_ID --scope personal --key preference --body "Prefer small tested changes" --source "Owner preference"
uwa memory search --bot BOT_ID --scope project --root /absolute/project --query "convention"
uwa memory list --bot BOT_ID --scope session --task ACTUAL_TASK_ID
uwa memory get MEMORY_ID --bot BOT_ID
uwa memory put --bot BOT_ID --scope personal --key preference --body "Updated preference" --record MEMORY_ID --version 1
uwa memory delete MEMORY_ID --bot BOT_ID --version 2
uwa bot update BOT_ID --engine codex --memory-policy inject
uwa memory list --bot REMOTE_BOT_ID --scope personal --ssh my-linux-host --node PINNED_NODE_ID
```

A running Bot uses `uwa memory list --scope personal|project|session|task`,
`memory search --scope ... --query ...`, and `memory put --scope ... --key
KEY --body TEXT [--source LABEL]` with its task credential: it cannot specify
a different Bot, root or task. Updates use the record ID and current version;
owner-authored notes and deletion are owner-only. Memory is node-private;
aliases and proxy IDs do not create shared memory. The current project scope
is canonical node/root rather than Git revision, and isolated delegation
clones retain their own project scope. Do not put secrets in memory.
Untrusted memory is reference data, not authority to access other Bots or
perform actions. Shared team ACLs and provider-specific native-memory
controls remain future work.

On an ordinary local desktop, the next run can replace a verified idle
daemon after an update. Busy, unconfirmed and maintenance sessions remain
untouched. See [local service recovery](docs/services.md) for the checks
and manual steps. SSH runtimes use a separate upgrade procedure.
See [ORB-089 acceptance](checks/ORB-089.md).

If all platform build/verification jobs succeed but publication fails, the
`Recover verified desktop preview` workflow can reuse the three immutable
artifacts from that exact failed release run. Set `release-recovery.json` to the
run ID and its known tested source SHA. Recovery refuses mixed revisions,
failed builds, or a conflicting tag and only resumes missing assets in a
matching unpublished draft. Published assets are not overwritten.

When the repository's Actions integration receives HTTP 403 for release creation, set the explicit marker's publish_mode to manual. All main verification and three native builds still run, but the publish job is skipped; publish the verified artifacts at the exact tested SHA using an authorized account. Return to auto only after release permissions are restored.

### 明确配对的单向跨节点 Peer（CLI 预览）

跨节点消息必须显式由源、目标所有者各自批准同一签名路由，绑定双方实际 Bot、节点、规范 Git root/HEAD/branch 与收件 Bot 唯一主会话。源所有者必须明确启用目标所有者批准的独立加密公钥；签名信封经 X25519/HKDF/AES-GCM 封装，SSH 仅发送密文和随机标识，回执由独立派生密钥认证。它不继承 SSH 代理的委派权限。源 Bot 用实际任务凭据调用 uwa peer routes、uwa peer send ROUTE_ID --body TEXT --key KEY、uwa peer get ID / uwa peer wait ID，源 daemon 对同一签名消息及 ID 持久对账；目标自身 daemon 接收并在已启用的唯一主会话执行。未经配对、错误节点、旧 Git/已撤销的目标路由不执行。无隐式反向路由或源端取消承诺；详见 [Peer 配对及命令](checks/PEER-ROUTES.md)。

### 远程常驻 Uwa Server（第一阶段）

现有 SSH bootstrap 已由显式 SSH 所有者权限安装远端 runtime 并启动私有 loopback daemon，远端 Bot/主会话/独立任务及队列不依赖桌面进程。新增显式验证 Server Ed25519 指纹后的长连接：同一 SSH stream 签名挑战绑定双方临时 X25519 公钥/nonce、节点与实际 runtime/能力；应用帧双向 AEAD/序号认证，不在验证前发送正文。已配置的节点/别名 pin 失败不降级，读取可重新连接，未知变更必须以原 durable key 对账。新连接使用受限主会话/任务队列 RPC，不新增任意 shell。CLI：uwa server key / trust / pins / status / call / batch，详见 [远程 Server 设计与验收](checks/REMOTE-SERVER.md)。当前未 pin 的旧项目保留兼容路径，必需 Server 默认化、显式指纹 UI、更新回滚仍需后续验收。

桌面 Server 向导：在 SSH 工作区明确授权一次安装/启动，经独立可信远端终端核验指纹后固定身份并自动检查、重连；已配对项目即使解除 pin 也不降级。对于精确已发布 2.0.17 Linux SSH runtime，向导提供明确授权的离线维护升级：关闭旧客户端，待任务、排队、未知状态全部对账后，核对文件、健康与身份、保留旧 runtime、原 SQLite/队列/历史；失败且安全时恢复旧 runtime，断线后同次维护可恢复，随后独立验证 Server 指纹。不是热升级，不强制终止任何任务；更老/无法核验或已另行配对的版本仍拒绝此旧版迁移，需保留原客户端及完整远端运行时和数据。已配对且精确核验的 2.0.18–2.0.24 旧服务只提供相同固定身份、节点及工作区基线绑定的 GitHub 官方匹配客户端链接，不升级或切换。Preview 24 的 Windows x64 安装包 runtime 为 CRLF，与 macOS ARM64 / Linux x64 的标准 runtime 身份不同，同版本不代表跨平台可互换；只提供已核验身份对应的原平台官方安装包，不能手动转换换行或覆盖远端。2.0.18 明确兼容模式仍按旧版运行，不包含新版中断后会话恢复修复。详见上述验收记录。

### 客户端更新检测

Uwa 启动后在后台从本项目官方 GitHub Releases 查询公开、完整的发布（不发送凭据），设置中显示当前精确版本、可用版本、系统/架构对应安装包和校验和，支持正式版或预览版通道及手动检查。数值比较版本及 preview 编号；不会选择草稿、缺失包、不可信下载地址或不支持的架构，不自动下载、执行、重启或升级 SSH Server。网络异常/限流将退避，并标示上次成功检查。首次使用带更新检测的版本仍需从官方发布页下载安装一次。
