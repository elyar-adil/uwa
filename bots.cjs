const { spawn, execFile } = require("node:child_process");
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

const efforts = {
  codex: ["low","medium","high","xhigh"],
  claude: ["low","medium","high","xhigh","max"],
  opencode: ["low","medium","high","xhigh"],
};
function validateEffort({agent,model,effort}) {
  if (effort === undefined || effort === "") return;
  if(agent==="codex" && typeof model==="string" && ["max","ultra"].includes(effort) &&
     (/^gpt-6(?:(?:\.2|\.3)?-astra|(?:\.1|\.2)?-sol)$/.test(model) ||
      (model==="gpt-6-luna" && effort==="max")))return;
  if (!Object.hasOwn(efforts,agent) || !efforts[agent].includes(effort))
    throw Error("此引擎不支持所选推理强度");
  if (agent==="opencode" && (typeof model!=="string" || !/^[\w.-]+\/[^\s#\0]+$/.test(model)))
    throw Error("请先选择未指定变体的 OpenCode 模型（提供商/模型）");
}
function invocation(q, openCodeMajor=2) {
  const { agent, model, session } = q;
  validateEffort(q);
  const {prompt,args:files} = q.attachments?.length ? require("./attachments.cjs").providerInput(q) : {prompt:q.prompt,args:[]};
  if (!prompt?.trim() || prompt.length > 100000)
    throw Error("任务不能为空且最多 100000 字符");
  if (session && !/^[\w-]{1,160}$/.test(session)) throw Error("会话 ID 无效");
  const variant = q.effort && agent==="opencode" && openCodeMajor>=2;
  const m = model ? ["--model", variant ? model+"#"+q.effort : model] : [];
  if (q.effort && !variant) m.push(agent==="opencode" ? "--variant" : "--effort",q.effort);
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
        ...files,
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
        ...files,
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
  return [agent==="opencode" ? require("./local.cjs").managedOpenCode()||agent : agent, args, input];
}
function parseEvent(e, emit, primary=false, engine=null) {
  // OpenCode's run --format json identifies its top-level provider session
  // with sessionID; do not substitute fields belonging to other CLIs.
  const session = engine==="opencode" ? e.sessionID : e.thread_id || e.session_id || e.sessionID;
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
    if (a.type === "agent_message" && done && typeof a.text==="string") {
      if(primary && a.text.length<=512 && a.text.trimStart().startsWith("【活动】")){
        let plan;
        try { plan=JSON.parse(a.text.trim().slice(4)); } catch {}
        if(typeof plan?.title==="string" && plan.title.trim() && plan.title.length<=100 &&
           (plan.id===undefined || typeof plan.id==="string" && /^[\w-]{1,190}$/.test(plan.id)))
          return emit({activityPlan:{title:plan.title.trim(),id:plan.id}});
      }
      const status=/^【进度】[ \t]*([^\r\n]{1,180})(?:\r?\n|$)/.exec(a.text.trimStart());
      if (status && status[1].trim()) {
        emit({progress:status[1].trim()});
        const rest=a.text.trimStart().slice(status[0].length).trimStart();
        if(rest)text(rest+"\n");
      } else if (a.phase==="commentary" && a.text.trim() && a.text.length<=180) {
        emit({progress:a.text.trim()});
      } else text(a.text + "\n");
    }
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
  // Only counters actually reported by the provider are meaningful. Keep
  // the historical output-only field for existing subscribers. Do not add
  // Claude's nested assistant snapshots to its final turn totals.
  function counter(n) { return Number.isSafeInteger(n) && n>=0 ? n : undefined; }
  const step = e.type==="step_finish" ? e.part?.tokens : null;
  const reported = e.usage || (e.type==="result" ? e.stats : null);
  const input=counter(step ? step.input : reported?.input_tokens);
  const output=counter(step ? step.output : reported?.output_tokens);
  if (input!==undefined || output!==undefined) {
    const usage={mode:step?"step":"total"};
    if (step && typeof e.part?.id==="string" && e.part.id.length<=160) usage.step=e.part.id;
    if (input!==undefined) usage.input=input;
    if (output!==undefined) usage.output=output;
    emit(output===undefined ? {usage} : {tokens:output,usage});
  }
}
// Providers often repeat the same session on every JSON line. Batch adjacent
// text from the same stdout burst before it reaches the durable event log.
// Bound the combined payload well below the event size limit even after JSON
// escaping. Forward tool, session change and terminal boundaries in order.
function providerStream(output) {
  let session, pending = "", scheduled = false;
  function flush() {
    if (!pending) return;
    const text = pending;
    pending = "";
    output({ text });
  }
  return event => {
    if (event.session && Object.keys(event).length === 1) {
      if (session === event.session) return;
      session = event.session;
    }
    if (typeof event.text === "string" && event.text && Object.keys(event).length === 1) {
      if (pending.length + event.text.length > 65536) flush();
      // A CLI can emit a complete response on a single JSON line. Bound
      // individual chunks too, without splitting a UTF-16 surrogate pair.
      let start = 0;
      while (event.text.length - start > 65536) {
        let end = start + 65536;
        if (/[\uD800-\uDBFF]/.test(event.text[end - 1])) end--;
        output({ text: event.text.slice(start, end) });
        start = end;
      }
      pending += event.text.slice(start);
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(() => {
          scheduled = false;
          flush();
        });
      }
      return;
    }
    flush();
    output(event);
  };
}
// OpenCode 1.x takes --variant. In 2.x the variant is part of the model ID.
// Probe only for explicit variants. Never retry the user's actual prompt.
// Tracked Linux subprocesses use a detached group. A logical timeout,
// cancellation, or maxBuffer failure is not close evidence. The lease is
// retained until the actual leader close, and only absence retires it.
function managedExecFile(file,args,options,lifecycle,callback){
  if(!lifecycle)return execFile(file,args,options,callback);
  if(options.signal?.aborted)throw Error("Cancelled before managed subprocess spawn");
  lifecycle.reserve();
  const child=spawn(file,args,{cwd:options.cwd,env:options.env,windowsHide:true,detached:true});
  lifecycle.spawned(child.pid);
  let error=null,failedBeforeSpawn=false,closed=false,deadline,killTimer;
  const chunks={stdout:[],stderr:[]},size={stdout:0,stderr:0};
  const kill=reason=>{
    if(closed)return;
    error ||= reason||Error("Managed subprocess cancelled");
    // Preserve previous execFile semantics: terminate the actual leader,
    // not arbitrary descendants. Its remaining group stays a blocker.
    try{if(child.pid&&child.exitCode===null&&child.signalCode===null)child.kill("SIGTERM");}catch{}
    child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();
    if(!killTimer)killTimer=setTimeout(()=>{
      try{if(!closed&&child.pid&&child.exitCode===null&&child.signalCode===null)child.kill("SIGKILL");}catch{}
    },1000);
  };
  const abort=()=>kill(Error("Managed subprocess cancelled"));
  for(const name of ["stdout","stderr"]){
    child[name].on("data",chunk=>{
      const n=Math.min(chunk.length,Math.max(0,options.maxBuffer-size[name]));
      if(n){chunks[name].push(chunk.subarray(0,n));size[name]+=n;}
      if(n<chunk.length)kill(Error(name+" maxBuffer exceeded"));
    });
  }
  child.stdin.on("error",()=>{});
  child.on("error",e=>{failedBeforeSpawn=!child.pid;error ||= e;});
  child.on("close",(code,signal)=>{
    closed=true;clearTimeout(deadline);clearTimeout(killTimer);options.signal?.removeEventListener("abort",abort);
    lifecycle.closed(child.pid,failedBeforeSpawn);
    if(!error&&code!==0)error=Object.assign(Error("Managed subprocess failed"),{code,signal});
    callback(error,Buffer.concat(chunks.stdout).toString("utf8"),Buffer.concat(chunks.stderr).toString("utf8"));
  });
  options.signal?.addEventListener("abort",abort,{once:true});
  if(options.signal?.aborted)abort();
  if(options.timeout>0)deadline=setTimeout(()=>kill(Error("Managed subprocess timed out")),options.timeout);
  return {stdin:child.stdin,kill};
}
function openCodeVersion(q, callback, lifecycle) {
  const [bin,args]=command(q,true,["opencode","--version"]);
  if (q.target) args[args.indexOf("-tt")]="-T";
  const probe=managedExecFile(bin,args,{
    cwd:os.homedir(),windowsHide:true,timeout:q.target?15000:8000,maxBuffer:32768,
    env:{...process.env,NO_COLOR:"1",OPENCODE_DISABLE_AUTOUPDATE:"true",UWA_BOT_TOKEN:"unbound"},
  },lifecycle,(error,stdout)=>{
    const version=!error && /^\s*(?:opencode\s+)?v?([12])\.\d+\.\d+(?:[-+][\w.-]+)?\s*$/im.exec(stdout);
    callback(version ? Number(version[1]) : null);
  });
  probe.stdin?.end();
  return probe;
}
function runBot(q, output, lifecycle, probeLifecycle) {
  validateEffort(q);
  if (q.agent!=="opencode" || !q.effort) return launchBot(q,output,undefined,lifecycle);
  let stopped=false, child;
  const probe=openCodeVersion(q,major=>{
    if (stopped) return;
    if (!major) return output({done:true,error:"无法确认 OpenCode 版本，请检查引擎或使用默认推理强度"});
    try { child=launchBot(q,output,major,lifecycle); }
    catch(error) { output({done:true,error:error.message}); }
  },probeLifecycle);
  return {kill(){
    if (child) return child.kill();
    if (stopped) return;
    stopped=true;
    probe.kill();
    output({done:true,signal:"SIGTERM",error:"已取消"});
  }};
}
function launchBot(q, output, openCodeMajor, lifecycle) {
  if(q.agent==="codex" && !q.target && ["desktop","cli"].includes(q.origin||"desktop")) {
    const guide="较长任务需要调用工具时，请在开始和每次重要进展时向用户发一条简短、具体的状态更新。内容由你根据当前实际工作决定。每条更新单独成行，以【进度】开头，限 90 字。只描述可公开的进展，不含内部推理、命令、密钥或敏感内容。最终回复和普通问答不加该标记。";
    if(q.prompt?.trim() && q.prompt.length+guide.length<99998)q={...q,prompt:guide+"\n\n"+q.prompt};
  }
  if(q.allowDelegation && q.serviceCredential && !q.target) {
    const guide=fs.readFileSync(path.join(__dirname,"skills","uwa-cli","SKILL.md"),"utf8");
    q={...q,prompt:q.prompt+"\n\n"+guide};
  }
  const delivery=q.returnFiles===true&&!q.target?require("./attachments.cjs").delivery(q):null;
  const [bin, args, input] = invocation(delivery?{...q,prompt:delivery.prompt}:q,openCodeMajor);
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
  lifecycle?.reserve();
  const child = spawn(bin, args, {
    cwd: q.target ? require("os").homedir() : q.root,
    windowsHide: true,
    detached: process.platform !== "win32",
    env,
  });
  lifecycle?.spawned(child.pid);
  let spawnFailed=false;
  const forward = providerStream(delivery ? delivery.observe(output) : output);
  let diag = "",
    error = "",
    reconnecting = false,
    hasText = false,
    closed = false, killTimer;
  function send(e) {
    if (e.error) error = String(e.error);
    if (e.text) hasText = true;
    if (e.summary && !hasText) send({ text: e.summary });
    forward(e);
  }
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  child.stderr
    .setEncoding("utf8")
    .on("data", (s) => (diag = (diag + s).slice(-3000)));
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const event=JSON.parse(line);
      // Codex reports automatic retries as errors, even for turns that later
      // complete normally. Never clear an actual provider or terminal error.
      if(q.agent==="codex" && event.type==="error" && !event.is_error && !event.error &&
         typeof event.message==="string" && /^Reconnecting(?:\.{3}|…)\s*/i.test(event.message)){
        if(!reconnecting)send({connection:"retrying"});
        reconnecting=true;
        return;
      }
      if(reconnecting && event.type==="turn.completed"){
        reconnecting=false;
        send({connection:"restored"});
      }
      parseEvent(event, send, q.primary===true && !q.target && !q.expectedNode && ["cli","desktop"].includes(q.origin||"desktop"),q.agent);
    } catch {
      if (line.trim()) send({ tool: line.slice(0, 500) });
    }
  });
  child.on("error", (e) => {spawnFailed=!child.pid;error=e.message;});
  child.on("close", (code, signal) => {
    closed = true;
    clearTimeout(killTimer);
    lifecycle?.closed(child.pid,spawnFailed);
    forward({
      done: true,
      exitCode: code,
      signal,
      error:
        error || (reconnecting ? "Codex 连接中断，未收到本轮完成确认" : "") ||
        (code !== 0 || !hasText ? diag || "未收到 Bot 回复，退出码 " + code : ""),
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
module.exports = { invocation, runBot, parseEvent, providerStream, validateEffort, managedExecFile };
