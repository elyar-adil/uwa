// One short-lived MCP stdio session per explicit test or tool invocation.
// There is no provider token, shell command string, or global MCP registration.
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");

const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const maxFrame = 2 * 1024 * 1024;
const maxPayload = 512 * 1024;
const toolName = /^[a-zA-Z0-9_.-]{1,128}$/;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const reserved = /^(?:UWA_|ELECTRON_|NODE_|LD_|DYLD_|BASH_ENV$|ENV$|COMSPEC$|PATH$)/i;

function configuration(data) {
  const command = typeof data.command === "string" ? data.command.trim() : "";
  const args = data.args ?? [], env = data.env ?? [], timeout = data.timeout ?? 20;
  if (!command || command.length > 2048 || /[\r\n\0]/.test(command) ||
      (!path.isAbsolute(command) && !/^[\w][\w.-]*$/.test(command)))
    throw Error("请填写可执行文件的名称或绝对路径，将启动参数单独填写");
  if (!Array.isArray(args) || args.length > 64 ||
      !args.every(arg => typeof arg === "string" && arg.length <= 4096 && !/[\0\r\n]/.test(arg)) ||
      JSON.stringify(args).length > 12000) throw Error("启动参数应为字符串数组，最多 64 个参数");
  if (!Array.isArray(env) || env.length > 32 ||
      !env.every(key => typeof key === "string" && /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(key) && !reserved.test(key)) ||
      new Set(env.map(key => key.toUpperCase())).size !== env.length)
    throw Error("请填写不重复的环境变量名，不能使用 Uwa、Node 或系统保留变量");
  if (!Number.isSafeInteger(timeout) || timeout < 2 || timeout > 120)
    throw Error("超时应为 2 到 120 秒的整数");
  return { command, args, env, timeout };
}

function serverEnvironment(names) {
  const vars = Object.create(null);
  for (const name of ["PATH", "SystemRoot", "WINDIR", "PATHEXT", "COMSPEC", "HOME",
    "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL"]) {
    if (process.env[name] !== undefined) vars[name] = process.env[name];
  }
  for (const name of names) {
    if (process.env[name] === undefined) throw Error("启动环境中缺少变量 " + name);
    vars[name] = process.env[name];
  }
  return vars;
}

// Do not search the workspace for an executable. On Windows, npm/npx are
// normally .cmd shims. Invoke the installed JS entry with Node, never cmd /c.
function executable({ command, args }, env) {
  if (path.isAbsolute(command)) {
    if (process.platform === "win32" && /\.(cmd|bat)$/i.test(command))
      throw Error("请直接指定 .exe，或使用 node 并将脚本路径放在参数中");
    return [command, args];
  }
  const folders = (env.PATH || "").split(path.delimiter).filter(folder => path.isAbsolute(folder));
  const win = process.platform === "win32";
  for (const dir of folders) {
    const file = path.join(dir, win && !/\.exe$/i.test(command) ? command + ".exe" : command);
    try {
      if (fs.statSync(file).isFile()) {
        fs.accessSync(file, fs.constants.X_OK);
        return [file, args];
      }
    } catch {}
    if (win && /^(npm|npx)$/i.test(command)) {
      const cli = path.join(dir, "node_modules", "npm", "bin", command.toLowerCase() + "-cli.js");
      if (fs.existsSync(cli)) return executable({command:"node", args:[cli, ...args]}, env);
    }
  }
  throw Error("找不到可执行文件，请确认已安装或填写绝对路径");
}

function toolDescriptor(tool) {
  if (!object(tool) || typeof tool.name !== "string" || !toolName.test(tool.name) ||
      !object(tool.inputSchema) || tool.inputSchema.type !== "object" ||
      (tool.description !== undefined && typeof tool.description !== "string"))
    throw Error("MCP 工具名称或输入格式无效");
  // Changes to a description, schema or annotations must not expand a grant.
  // Ignore object key order so stable declarations survive restarts.
  function ordered(value, depth = 0) {
    if (depth > 48) throw Error("工具声明的嵌套过深");
    if (Array.isArray(value)) return value.map(item => ordered(item, depth+1));
    if (!object(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, ordered(value[k], depth+1)]));
  }
  const {name, title, description, inputSchema, outputSchema, annotations} = tool;
  const digest = createHash("sha256").update(JSON.stringify(ordered({
    name, title, description, inputSchema, outputSchema, annotations,
  }))).digest("hex");
  return { name, description: (description || "").slice(0, 2000), inputSchema, digest };
}

function channel(child, timeout, signal) {
  let seq = 0, pending, failed, total = 0, frames = 0, pieces = [], length = 0;
  const write = packet => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...packet }) + "\n");
  function fail(error) {
    if (failed) return;
    failed = error;
    if (pending) {
      pending.reject(error);
      pending = undefined;
    }
  }
  function cancel(reason) {
    if (pending && pending.method !== "initialize" && child.stdin.writable) {
      try { write({method:"notifications/cancelled",params:{requestId:pending.id}}); } catch {}
    }
    fail(Error(reason));
  }
  const timer = setTimeout(() => cancel("MCP 服务超时，请检查启动命令或调整超时时间"), timeout * 1000);
  const abort = () => cancel("任务已停止或工具授权已失效");
  signal?.addEventListener("abort", abort, {once:true});
  child.on("error", error => fail(Error("启动 MCP 服务失败 " + (error.code || ""))));
  child.stdin.on("error", () => fail(Error("MCP 输入通道已关闭")));
  child.stdout.on("error", () => fail(Error("MCP 输出通道已关闭")));
  child.stdout.on("end", () => fail(Error("MCP 服务未回复就已退出")));
  const decoder = new TextDecoder("utf-8", {fatal:true});
  function handle(bytes) {
    const msg = JSON.parse(decoder.decode(bytes));
    if (!object(msg) || msg.jsonrpc !== "2.0") throw Error();
    if (typeof msg.method === "string") {
      if (!Object.hasOwn(msg, "id")) return; // A notification has no reply.
      if (typeof msg.id !== "string" && !Number.isSafeInteger(msg.id)) throw Error();
      // Server request IDs are independent of our own request IDs.
      write(msg.method === "ping" ? {id:msg.id, result:{}} :
        {id:msg.id,error:{code:-32601,message:"Method not available"}});
      return;
    }
    if (!pending || msg.id !== pending.id || Object.hasOwn(msg,"result") === Object.hasOwn(msg,"error"))
      throw Error();
    const request = pending;
    pending = undefined;
    if (object(msg.error) && Number.isSafeInteger(msg.error.code) && typeof msg.error.message === "string") {
      const code = msg.error.code;
      const error = Error("MCP 服务拒绝了 " + request.method + " (" + code + ")");
      // Only format/method/parameter refusals confirm there was no valid
      // invocation. A server-side failure could follow a partial write.
      if ([-32600,-32601,-32602].includes(code)) error.refused = true;
      request.reject(error);
    } else if (!object(msg.result)) request.reject(Error("无效的 MCP 响应"));
    else request.resolve(msg.result);
  }
  child.stdout.on("data", chunk => {
    if (failed) return;
    total += chunk.length;
    if (total > 8 * maxFrame) return fail(Error("MCP 输出超过总量限制"));
    let start = 0;
    while (start < chunk.length) {
      const i = chunk.indexOf(10, start);
      const bytes = chunk.subarray(start, i < 0 ? chunk.length : i);
      length += bytes.length;
      if (length > maxFrame) return fail(Error("MCP 单条响应超过 2 MiB"));
      if (bytes.length) pieces.push(bytes);
      if (i < 0) return;
      if (++frames > 4096) return fail(Error("MCP 通知或请求过多"));
      try { handle(Buffer.concat(pieces, length)); }
      catch { return fail(Error("MCP 标准输出必须是逐行的 UTF-8 JSON-RPC 消息")); }
      pieces = [];
      length = 0;
      start = i + 1;
    }
  });
  return {
    notify(method) {
      if (failed) throw failed;
      write({method});
    },
    request(method, params) {
      if (failed) throw failed;
      return new Promise((resolve,reject) => {
        pending = {id: ++seq, method, resolve, reject};
        write({id:seq, method, params});
      });
    },
    close() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      child.stdin.end();
      child.stdout.destroy();
    },
  };
}

async function stop(child, closed) {
  const wait = ms => new Promise(resolve => {
    if (child.exitCode !== null || child.signalCode || !child.pid) return resolve();
    const timer = setTimeout(resolve, ms);
    closed.then(() => { clearTimeout(timer); resolve(); });
  });
  await wait(250);
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  if (process.platform === "win32") {
    const kill = spawn(path.join(process.env.SystemRoot, "System32", "taskkill.exe"),
      ["/pid", String(child.pid), "/t", "/f"], {windowsHide: true, stdio:"ignore", env:serverEnvironment([])});
    kill.on("error", () => child.kill());
  } else {
    try { process.kill(-child.pid, "SIGTERM"); } catch {}
    await wait(500);
    if (child.exitCode === null && !child.signalCode)
      try { process.kill(-child.pid, "SIGKILL"); } catch {}
  }
  await wait(500);
  if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
}

async function connect(server, call, signal = call?.signal) {
  const config = configuration(server);
  const env = serverEnvironment(config.env);
  const [cmd,args] = executable(config,env);
  // A model provider may supply a different PATH. Require the executable
  // and launcher (including an npm / npx JS entry) selected during discovery.
  const launch = createHash("sha256").update(JSON.stringify([cmd,args])).digest("hex");
  if (call && server.launch !== launch) throw Error("MCP 启动路径已变化，请在设置中重新检测并授权");
  const child = spawn(cmd,args,{
    cwd:server.root, env, windowsHide:true, detached:process.platform !== "win32",
    stdio:["pipe","pipe","ignore"], shell:false,
  });
  const closed = new Promise(resolve => child.once("close", resolve));
  const rpc = channel(child,config.timeout,signal);
  let sent = false;
  try {
    const hello = await rpc.request("initialize", {
      protocolVersion:versions[0], capabilities:{}, clientInfo:{name:"uwa", version:"1"},
    });
    if (!versions.includes(hello.protocolVersion)) throw Error("MCP 协议版本不兼容");
    if (!object(hello.capabilities?.tools)) throw Error("此 MCP 服务没有声明工具能力");
    rpc.notify("notifications/initialized");
    const tools = new Map(), cursors = new Set();
    let cursor, bytes = 0;
    do {
      const page = await rpc.request("tools/list", cursor ? {cursor} : {});
      if (!Array.isArray(page.tools)) throw Error("MCP 工具列表无效");
      for (const item of page.tools) {
        const tool = toolDescriptor(item);
        if (tools.has(tool.name)) throw Error("MCP 返回了重复的工具名");
        bytes += Buffer.byteLength(JSON.stringify(tool));
        if (tools.size >= 256 || bytes > maxPayload) throw Error("MCP 工具过多，请缩小服务提供的工具范围");
        tools.set(tool.name, {...tool,launch});
      }
      cursor = page.nextCursor;
      if (cursor != null) {
        if (typeof cursor !== "string" || !cursor || cursors.has(cursor) || cursors.size >= 31)
          throw Error("MCP 工具分页无效或页数过多");
        cursors.add(cursor);
      }
    } while (cursor);
    if (!call) return [...tools.values()];
    const tool = tools.get(call.name);
    if (!tool || tool.digest !== call.digest)
      throw Error("MCP 工具已变化，请在设置中重新检测并授权");
    // Processing the hello/list pages may take seconds. Re-read the task,
    // workspace, selected grant and owning Bot just before issuing the call.
    call.authorize();
    const reply = rpc.request("tools/call", {name:tool.name, arguments:call.args});
    sent = true;
    const result = await reply;
    if (!Array.isArray(result.content) ||
        (result.isError !== undefined && typeof result.isError !== "boolean"))
      throw Error("MCP 工具结果格式无效");
    if (Buffer.byteLength(JSON.stringify(result)) > maxPayload)
      throw Error("MCP 工具结果超过 512 KiB");
    return result;
  } catch (error) {
    if (sent && !error.refused) {
      // A timeout or a broken pipe does not mean a side effect failed.
      throw Object.assign(Error(error.message + "。工具可能已执行，请核对结果，勿自动重试"), {uncertain:true, mcp:true});
    }
    throw error;
  } finally {
    rpc.close();
    await stop(child, closed);
  }
}
module.exports = { configuration, connect };
