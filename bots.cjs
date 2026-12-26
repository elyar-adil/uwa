const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { command } = require("./backend.cjs");
const path=require("node:path");
const fs=require("node:fs");
const os=require("node:os");
function installLauncher(file, body) {
  // Windows can keep a running .cmd open. Concurrent tasks use the same
  // launcher text, with their runtime, script and identity in the child env.
  const installed = () => {
    try { return fs.readFileSync(file, "utf8") === body; }
    catch (error) { if (error.code !== "ENOENT") throw error; return false; }
  };
  if (installed()) return;
  const tmp = file + "-" + require("node:crypto").randomUUID();
  fs.writeFileSync(tmp, body, { mode: 0o700, flag: "wx" });
  try { fs.renameSync(tmp, file); }
  catch (error) {
    fs.unlinkSync(tmp);
    if (!installed()) throw error;
  }
}
function agentCli(env) {
  const root = process.env.UWA_STATE_DIR || path.join(os.homedir(), ".uwa", "service");
  const folder = path.resolve(root, "bin");
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  // No credentials on disk or command lines. Refuse an unbound invocation
  // even if a provider kept PATH but stripped the task environment.
  installLauncher(path.join(folder, "uwa"), [
    "#!/bin/sh",
    '[ -n "$UWA_BOT_TOKEN" ] && [ -n "$UWA_CLI_RUNTIME" ] && [ -n "$UWA_CLI_SCRIPT" ] || exit 1',
    'ELECTRON_RUN_AS_NODE=1 exec "$UWA_CLI_RUNTIME" "$UWA_CLI_SCRIPT" "$@"',
    "",
  ].join("\n"));
  if (process.platform === "win32") {
    installLauncher(path.join(folder, "uwa.cmd"), [
      "@echo off",
      "setlocal DisableDelayedExpansion",
      "if not defined UWA_BOT_TOKEN exit /b 1",
      "if not defined UWA_CLI_RUNTIME exit /b 1",
      "if not defined UWA_CLI_SCRIPT exit /b 1",
      'set "ELECTRON_RUN_AS_NODE=1"',
      '"%UWA_CLI_RUNTIME%" "%UWA_CLI_SCRIPT%" %*',
      "exit /b %errorlevel%",
      "",
    ].join("\r\n"));
  }
  const executable = file => process.platform === "win32" ? file.replaceAll("\\", "/") : file;
  env.UWA_CLI_RUNTIME = executable(process.execPath);
  env.UWA_CLI_SCRIPT = executable(path.join(__dirname, "cli.cjs"));
  // A plain spread of process.env on Windows usually has "Path", not "PATH".
  // Passing both keys to spawn can silently drop one of the values.
  const key = process.platform === "win32"
    ? Object.keys(env).find(k => k.toUpperCase() === "PATH") || "PATH"
    : "PATH";
  env[key] = folder + (env[key] ? path.delimiter + env[key] : "");
}

function invocation(q) {
  const { agent, model, session, prompt } = q;
  if (!prompt?.trim() || prompt.length > 100000)
    throw Error("任务不能为空且最多 100000 字符");
  if (session && !/^[\w-]{1,160}$/.test(session)) throw Error("会话 ID 无效");
  const m = model ? ["--model", model] : [];
  let args,
    input = prompt;
  switch (agent) {
    case "codex":
      args = [
        "exec",
        "--sandbox",
        "workspace-write",
        "--skip-git-repo-check",
        "--json",
        ...m,
        ...(session ? ["resume", session] : []),
        "-",
      ];
      break;
    case "claude":
      args = [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        ...m,
        ...(session ? ["--resume", session] : []),
      ];
      break;
    case "gemini":
      args = [
        "--output-format",
        "stream-json",
        "-p",
        "直接回应用户消息。",
        ...m,
        ...(session ? ["--resume", session] : []),
      ];
      break;
    case "opencode":
      args = [
        "run",
        "--format",
        "json",
        ...m,
        ...(session ? ["--session", session] : []),
      ];
      break;
    default:
      throw Error("未知 Bot 引擎");
  }
  if (q.target) {
    const [bin, ssh] = command(q, true, [agent, ...args]);
    ssh[ssh.indexOf("-tt")] = "-T";
    return [bin, ssh, input];
  }
  if (process.platform === "win32") {
    const [bin, argv] = command(q, true, [agent, ...args]);
    const code =
      "$OutputEncoding=[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); [Console]::In.ReadToEnd() | " +
      Buffer.from(argv.at(-1), "base64").toString("utf16le") +
      "; exit $LASTEXITCODE";
    argv[argv.length - 1] = Buffer.from(code, "utf16le").toString("base64");
    return [bin, argv, input];
  }
  return [agent, args, input];
}
function parseEvent(e, emit) {
  const session = e.thread_id || e.session_id || e.sessionID;
  if (session) emit({ session });
  const text = (body) => {
    if (body) emit({ text: body });
  };
  function tool(
    id,
    name,
    input = {},
    output,
    status,
    code,
    duration,
    files = [],
  ) {
    const clip = (raw, max) => {
      if (raw == null) return;
      const value = String(raw)
        .replace(/\x1b\[[0-9;]*m/g, "")
        .replace(
          /((?:api[_-]?key|token|password|secret|authorization)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/gi,
          "$1••••",
        )
        .replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w-]{20,})/g, "••••");
      return value.length > max ? value.slice(0, max) + "\n…（已截断）" : value;
    };
    const event = {
      id,
      name,
      command: clip(input?.command || input?.cmd, 4096),
      path: clip(
        input?.filePath ||
          input?.file_path ||
          input?.path ||
          input?.pattern ||
          input?.query,
        1024,
      ),
      output: clip(
        Array.isArray(output)
          ? output
              .map((x) => x.text)
              .filter(Boolean)
              .join("\n")
          : output,
        12000,
      ),
      status,
      code,
      duration,
    };
    const image = files.find(
      (f) =>
        /^data:image\/(png|jpeg|webp|gif);base64,/i.test(f?.url) &&
        f.url.length < 700000,
    );
    if (image) event.image = image.url;
    emit({ tool: JSON.parse(JSON.stringify(event)) });
  }
  if (e.type === "error" || e.type === "turn.failed" || e.is_error)
    return emit({
      error:
        e.error?.message ||
        e.error?.data?.message ||
        e.message?.text ||
        e.result ||
        JSON.stringify(e).slice(0, 1600),
    });
  if (e.item) {
    const a = e.item;
    const done = e.type === "item.completed";
    if (a.type === "agent_message" && done) text(a.text + "\n");
    if (
      [
        "command_execution",
        "file_change",
        "mcp_tool_call",
        "web_search",
      ].includes(a.type)
    )
      tool(
        a.id,
        a.tool || a.type,
        {
          command: a.command,
          path: a.changes?.map((c) => c.path).join(", ") || a.query,
        },
        a.aggregated_output ?? a.result?.content ?? a.error?.message,
        a.status === "failed" || a.exit_code
          ? "failed"
          : done
            ? "completed"
            : "running",
        a.exit_code,
      );
  }
  if (Array.isArray(e.message?.content))
    for (const c of e.message.content) {
      if (e.type === "assistant" && c.type === "text") text(c.text + "\n");
      if (c.type === "tool_use") tool(c.id, c.name, c.input, null, "running");
      if (c.type === "tool_result") {
        const images = Array.isArray(c.content)
          ? c.content
              .filter((x) => x.type === "image" && x.source?.type === "base64")
              .map((x) => ({
                url: "data:" + x.source.media_type + ";base64," + x.source.data,
              }))
          : [];
        tool(
          c.tool_use_id,
          undefined,
          {},
          c.content,
          c.is_error ? "failed" : "completed",
          undefined,
          undefined,
          images,
        );
      }
    }
  if (e.type === "message" && e.role === "assistant") text(e.content);
  if (e.type === "text") text(e.part?.text);
  if (e.type === "tool_use") {
    const p = e.part,
      s = p?.state;
    tool(
      p?.callID || p?.id || e.tool_id,
      e.tool_name || p?.tool,
      s?.input || e.parameters,
      s?.output ?? s?.error,
      s?.status === "error" ? "failed" : s?.status || "running",
      s?.metadata?.exit,
      s?.time?.end && s.time.start ? s.time.end - s.time.start : undefined,
      s?.attachments || [],
    );
  }
  if (e.type === "tool_result")
    tool(
      e.tool_id,
      undefined,
      {},
      e.output ?? e.error?.message,
      e.status === "error" ? "failed" : "completed",
    );
  if (e.type === "result" && e.result) emit({ summary: e.result });
  if (e.usage?.output_tokens) emit({ tokens: e.usage.output_tokens });
}
function runBot(q, output) {
  if(q.allowDelegation && q.serviceCredential && !q.target) {
    const guide=fs.readFileSync(path.join(__dirname,"skills","uwa-cli","SKILL.md"),"utf8");
    q={...q,prompt:q.prompt+"\n\n"+guide};
  }
  const [bin, args, input] = invocation(q);
  const env = { ...process.env, NO_COLOR: "1" };
  for (const key of Object.keys(env)) {
    const name = process.platform === "win32" ? key.toUpperCase() : key;
    if (["UWA_BOT_TOKEN", "ELECTRON_RUN_AS_NODE", "UWA_CLI_RUNTIME", "UWA_CLI_SCRIPT"].includes(name))
      delete env[key];
  }
  // Unnamed local agents are deliberately unbound; they may not use owner CLI methods.
  if (!q.target) {
    env.UWA_BOT_TOKEN = q.serviceCredential || "unbound";
    if(q.serviceCredential) agentCli(env);
  }
  const child = spawn(bin, args, {
    cwd: q.target ? require("os").homedir() : q.root,
    windowsHide: true,
    detached: process.platform !== "win32",
    env,
  });
  let diag = "",
    error = "",
    text = "",
    closed = false, killTimer;
  function send(e) {
    if (e.error) error = String(e.error);
    if (e.text) text += e.text;
    if (e.summary && !text) send({ text: e.summary });
    output(e);
  }
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  child.stderr
    .setEncoding("utf8")
    .on("data", (s) => (diag = (diag + s).slice(-3000)));
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      parseEvent(JSON.parse(line), send);
    } catch {
      if (line.trim()) send({ tool: line.slice(0, 500) });
    }
  });
  child.on("error", (e) => (error = e.message));
  child.on("close", (code, signal) => {
    closed = true;
    clearTimeout(killTimer);
    output({
      done: true,
      exitCode: code,
      signal,
      error:
        error ||
        (code !== 0 || !text ? diag || "未收到 Bot 回复，退出码 " + code : ""),
    });
  });
  return {
    kill() {
      if (closed || !child.pid || killTimer) return;
      if (process.platform === "win32")
        spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
          windowsHide: true,
        });
      else {
        try {
          process.kill(-child.pid, "SIGTERM");
          killTimer=setTimeout(()=>{if(!closed)try{process.kill(-child.pid,"SIGKILL");}catch{}},5000);
        } catch {}
      }
    },
  };
}
module.exports = { invocation, runBot, parseEvent };
