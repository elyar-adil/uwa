#!/usr/bin/env node
const { parseArgs } = require("node:util");
const fs = require("node:fs");
const path = require("node:path");
const { service, trackedRun, waitEvent } = require("./service.cjs");
const botContext = Object.hasOwn(process.env, "UWA_BOT_TOKEN")
  ? { credential: process.env.UWA_BOT_TOKEN }
  : {};
const expectedNode=process.env.UWA_EXPECTED_NODE;
const request = (method, data) => service(method, data, {...botContext,...(expectedNode?{expectedNode}:{})});
const usage =
  "uwa bot create --name NAME --engine ENGINE [--model MODEL] [--memory TEXT] [--role ROLE] [--inbox-root DIR|off] [--inbox-model MODEL]\nuwa node list [--probe] | info [--ssh HOST --node ID]\nuwa workspace list | inspect --root DIR | read --root DIR --base SHA --path REL | status --root DIR --base SHA [--ssh HOST --node ID]\nuwa bot bind REMOTE_BOT_ID --ssh HOST --name NAME --root REMOTE_GIT_ROOT --base SHA\nuwa bot list | get ID | discover | whoami | start ID --root DIR --prompt TEXT [--engine ENGINE] [--model MODEL] [--effort LEVEL] [--background --key UNIQUE_KEY] [--ssh HOST --port PORT] [--allow-delegation --verify-json JSON_ARGV] | stop TASK_ID\nuwa service start | status | stop [--ssh HOST --port PORT]\nuwa maintenance status | provider-recheck --node NODE --runtime SHA256 | seal --node NODE --runtime SHA256 --key KEY | release EPOCH --node NODE --runtime SHA256 (local owner only; no upgrade)\nuwa server key [--ssh HOST --node NODE_ID] | trust --ssh HOST --node NODE_ID --fingerprint VERIFIED_SHA256 | pins | unpin --ssh HOST --node NODE_ID\nuwa server status | previous-status | call --method METHOD --data-json JSON | batch --requests-json READ_REQUESTS --ssh HOST --node NODE_ID\nuwa server candidate-status --epoch EPOCH | candidate-stage --epoch EPOCH --key KEY --candidate-file LOCAL_BUNDLE_JSON [--ssh HOST --node NODE_ID] (inactive validation only)\nuwa server transfer-enroll --node NODE --runtime SHA256 --fingerprint SHA256 --generation SHA256 --epoch EPOCH (explicit sealed local owner only)\nuwa server transfer --ssh HOST --node NODE --generation SHA256 --epoch EPOCH --method METHOD --candidate-file LOCAL_PAYLOAD_JSON (enrolled staging only)\nuwa bot update ID [--engine ENGINE] [--model MODEL] [--memory-policy manual|inject|off] [--inbox-root DIR|off] [--inbox-model MODEL]\nuwa memory list|search --scope personal|project|session|task [--bot ID --root DIR --task ID --query TEXT]\nuwa memory put --scope SCOPE --key KEY --body TEXT [--source LABEL --record ID --version N --bot ID --root DIR --task ID]\nuwa memory get|delete MEMORY_ID [--bot ID --version N]\nuwa worker get | cancel JOB_ID --ssh HOST --node NODE_ID\nuwa session list | primary BOT_ID --root DIR [--ssh HOST --node NODE_ID]\n  bot start ID --primary --root DIR --prompt TEXT uses the main conversation; default starts an isolated task\n  remote primary start also requires --primary-id SESSION_ID --background --key UNIQUE --ssh HOST --node NODE_ID\nuwa session task-create PRIMARY_ID --bot BOT_ID --binding-json JSON --key UNIQUE --ssh HOST --node NODE_ID\n  session catalog | view SESSION_ID | enqueue SESSION_ID | withdraw SESSION_ID | stop SESSION_ID | resume SESSION_ID use the pinned Git workspace binding\nuwa peer offer --route-json JSON | authorize --route-json DESCRIPTOR [--ssh HOST --node NODE_ID] | activate --route-json VERIFIED_APPROVAL --fingerprint INDEPENDENTLY_VERIFIED_SHA256 | routes | revoke ROUTE_ID [--ssh HOST --node NODE_ID]\nuwa peer send ROUTE_ID --body TEXT --key UNIQUE | get ID | wait ID (task-bound, same approved route)\nuwa message send BOT_ID --body TEXT --key UNIQUE_KEY | inbox | list | get ID | wait ID | ack ID | fail ID --reason TEXT | dismiss ID\nuwa delegate create BOT_ID --body TEXT --key KEY --check-json JSON | get ID | wait ID | events ID | waiters | cancel ID | retry ID --key KEY | list";
const print = (value) => process.stdout.write(JSON.stringify(value) + "\n");
const mcpUsage =
  "uwa mcp list | tools SERVER_ID | call SERVER_ID --tool NAME --arguments-json JSON_OR_DASH (local task only, '-' reads UTF-8 stdin)";
async function toolInput(value) {
  if (value === "-") {
    const chunks = [];
    let length = 0;
    for await (const chunk of process.stdin) {
      length += chunk.length;
      if (length > 65536) throw Error("MCP input exceeds 64 KiB");
      chunks.push(chunk);
    }
    value = new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks));
  }
  if (!value || Buffer.byteLength(value) > 65536) throw Error("MCP arguments require a JSON object up to 64 KiB");
  try { return JSON.parse(value); }
  catch { throw Error("Invalid MCP JSON arguments"); }
}
async function main() {
  const argv =
    process.argv[2] === "--_stdin" && process.argv.length === 3
      ? JSON.parse(fs.readFileSync(0, "utf8"))
      : process.argv.slice(2);
  const {
    positionals: [noun, verb, id, ...rest],
    values,
  } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      name: { type: "string" },
      engine: { type: "string" },
      memory: { type: "string" },
      "memory-policy": { type: "string" },
      "inbox-root": { type: "string" },
      "inbox-model": { type: "string" },
      bot: { type: "string" },
      scope: { type: "string" },
      source: { type: "string" },
      query: { type: "string" },
      version: { type: "string" },
      record: { type: "string" },
      task: { type: "string" },
      tool: { type: "string" },
      "arguments-json": { type: "string" },
      role: { type: "string" },
      body: { type: "string" },
      key: { type: "string" },
      reason: { type: "string" },
      "allow-delegation": { type: "boolean" },
      background: { type: "boolean" },
      primary: { type: "boolean" },
      "primary-id": { type: "string" },
      "binding-json": { type: "string" },
      "route-json": { type: "string" },
      "packet-json": { type: "string" },
      "route-id": { type: "string" },
      fingerprint: { type: "string" },
      runtime: { type: "string" },
      epoch: {type:"string"},
      generation: {type:"string"},
      "candidate-file": {type:"string"},
      method: { type: "string" },
      "data-json": { type: "string" },
      "requests-json": { type: "string" },
      "queue-id": { type: "string" },
      ssh: { type: "string" },
      port: { type: "string" },
      after: { type: "string" },
      "check-json": { type: "string" },
      "verify-json": { type: "string" },
      root: { type: "string" },
      base: { type: "string" },
      node: { type: "string" },
      probe: { type: "boolean" },
      path: { type: "string" },
      "job-json": { type: "string" },
      prompt: { type: "string" },
      model: { type: "string" },
      effort: { type: "string" },
      help: { type: "boolean" },
      json: { type: "boolean" },
    },
  });
  if (values.help || !noun) {
    print({ usage: noun === "mcp" ? mcpUsage : usage + "\n" + mcpUsage });
    return;
  }
  if (rest.length) throw Error(usage);
  const method = noun + "." + verb;
  const allowed = {
    "node.list": ["probe"],
    "node.info": ["ssh", "port", "node"],
    "workspace.list": [],
    "workspace.inspect": ["root", "ssh", "port", "node"],
    "workspace.read": ["root", "base", "path", "ssh", "port", "node"],
    "workspace.status": ["root", "base", "ssh", "port", "node"],
    "bot.bind": ["name", "ssh", "port", "root", "base"],
    "worker.start": ["job-json"],
    "worker.inspect": ["root"],
    "worker.get": ["ssh", "port", "node"],
    "worker.cancel": ["ssh", "port", "node"],
    "bot.create": ["name", "engine", "model", "memory", "memory-policy", "role", "inbox-root", "inbox-model", "ssh", "port", "node"],
    "bot.update": ["name", "engine", "model", "memory", "memory-policy", "role", "inbox-root", "inbox-model", "ssh", "port", "node"],
    "memory.list": ["bot","scope","root","task","query","ssh","port","node"],
    "memory.search": ["bot","scope","root","task","query","ssh","port","node"],
    "memory.put": ["bot","scope","root","task","key","body","source","record","version","ssh","port","node"],
    "memory.get": ["bot","ssh","port","node"],
    "memory.delete": ["bot","version","ssh","port","node"],
    "bot.list": ["ssh", "port", "node"],
    "bot.get": ["ssh", "port", "node"],
    "bot.discover": [],
    "bot.whoami": ["ssh", "port", "node"],
    "bot.start": [
      "root",
      "prompt",
      "engine",
      "model",
      "effort",
      "allow-delegation",
      "verify-json",
      "background",
      "primary",
      "primary-id",
      "key",
      "ssh",
      "port",
      "node",
    ],
    "bot.stop": ["ssh", "port", "node"],
    "task.list": ["ssh", "port", "node"],
    "task.get": ["ssh", "port", "node"],
    "task.events": ["after", "ssh", "port", "node"],
    "server.key": ["ssh","port","node"],
    "server.trust": ["ssh","port","node","fingerprint"],
    "server.pins": [],
    "server.unpin": ["ssh","port","node"],
    "server.status": ["ssh","port","node"],
    "server.previous-status": ["ssh","port","node"],
    "server.candidate-status": ["ssh","port","node","epoch"],
    "server.candidate-stage": ["ssh","port","node","epoch","key","candidate-file"],
    "server.call": ["ssh","port","node","method","data-json"],
    "server.batch": ["ssh","port","node","requests-json"],
    "server.transfer-enroll": ["node","runtime","fingerprint","generation","epoch"],
    "server.transfer": ["ssh","port","node","generation","epoch","method","candidate-file"],
    "maintenance.status": [],
    "maintenance.provider-recheck": ["node","runtime"],
    "maintenance.seal": ["node","runtime","key"],
    "maintenance.release": ["node","runtime"],
    "service.start": ["ssh", "port"],
    "service.status": ["ssh", "port"],
    "service.stop": ["ssh", "port"],
    "session.list": [],
    "session.primary": ["root", "ssh", "port", "node"],
    "session.catalog": ["binding-json", "ssh", "port", "node"],
    "session.task-create": ["binding-json","bot","key","ssh","port","node"],
    "session.view": ["binding-json", "bot", "ssh", "port", "node"],
    "session.enqueue": ["binding-json","bot","body","key","ssh","port","node"],
    "session.withdraw": ["binding-json","bot","queue-id","ssh","port","node"],
    "session.stop": ["binding-json","bot","queue-id","ssh","port","node"],
    "session.resume": ["binding-json","bot","ssh","port","node"],
    "peer.offer": ["route-json"],
    "peer.authorize": ["route-json","ssh","port","node"],
    "peer.activate": ["route-json","fingerprint"],
    "peer.routes": [],
    "peer.revoke": ["ssh","port","node"],
    "peer.send": ["body","key"],
    "peer.get": [],
    "peer.wait": [],
    "peer.deliver": ["packet-json","ssh","port","node"],
    "peer.receipt": ["route-id","ssh","port","node"],
    "message.send": ["body", "key"],
    "message.inbox": [],
    "message.list": [],
    "message.get": [],
    "message.wait": [],
    "message.ack": [],
    "message.fail": ["reason"],
    "message.dismiss": [],
    "mcp.list": [],
    "mcp.tools": [],
    "mcp.call": ["tool", "arguments-json"],
    "delegate.create": ["body", "key", "check-json"],
    "delegate.get": [],
    "delegate.wait": [],
    "delegate.events": [],
    "delegate.waiters": [],
    "delegate.cancel": [],
    "delegate.retry": ["key"],
    "delegate.list": [],
  };
  if (
    !Object.hasOwn(allowed, method) ||
    Object.keys(values).some(
      (k) => k !== "json" && !allowed[method].includes(k),
    )
  )
    throw Error(usage);
  const requiresId = [
    "maintenance.release",
    "bot.bind",
    "worker.get",
    "worker.cancel",
    "bot.get",
    "bot.update",
    "memory.get",
    "memory.delete",
    "bot.start",
    "session.primary",
    "session.view",
    "session.task-create",
    "session.enqueue",
    "session.withdraw",
    "session.stop",
    "session.resume",
    "bot.stop",
    "task.get",
    "task.events",
    "peer.revoke",
    "peer.send",
    "peer.get",
    "peer.wait",
    "peer.receipt",
    "message.send",
    "message.get",
    "message.wait",
    "message.ack",
    "message.fail",
    "message.dismiss",
    "mcp.tools",
    "mcp.call",
    "delegate.create",
    "delegate.get",
    "delegate.wait",
    "delegate.events",
    "delegate.cancel",
    "delegate.retry",
  ].includes(method);
  if (requiresId !== !!id) throw Error(usage);
  if (Object.hasOwn(values, "ssh") && !values.ssh)
    throw Error("--ssh requires a nonempty host");
  if (Object.hasOwn(values,"node") && !values.node)
    throw Error("--node requires a nonempty node identity");
  if (values.port && !values.ssh) throw Error("--port requires --ssh");
  if (noun === "mcp") {
    if (!Object.hasOwn(botContext,"credential") || expectedNode || process.env.UWA_EXPECTED_RUNTIME)
      throw Error("MCP tools require a running local Bot task");
    if (method === "mcp.list") return print(request("extension.available",{}));
    if (method === "mcp.tools") return print(request("extension.tools",{id}));
    if (!values.tool || !values["arguments-json"]) throw Error(mcpUsage);
    const args = await toolInput(values["arguments-json"]);
    const reply = await require("./extensions.cjs").call({id,tool:values.tool,args}, service, botContext);
    if (reply.isError) process.exitCode = 1;
    return print(reply);
  }
  if(method.startsWith("maintenance.")){
    if(Object.hasOwn(botContext,"credential")||process.env.UWA_EXPECTED_NODE||process.env.UWA_EXPECTED_RUNTIME)
      throw Error("Explicit local owner maintenance command required");
    return print(service(method==="maintenance.provider-recheck"?"maintenance.providerGroupRecheck":method,{id,key:values.key,nodeId:values.node,runtime:values.runtime},{maintenanceOwner:true}));
  }
  if(method.startsWith("server.")){
    if(Object.hasOwn(botContext,"credential"))throw Error("Bot credential cannot manage remote server channels");
    if(method==="server.transfer-enroll"){
      if(values.ssh||process.env.UWA_EXPECTED_NODE||process.env.UWA_EXPECTED_RUNTIME||process.platform!=="linux")throw Error("Explicit local trusted owner enrollment required");
      const live=await require("./daemon-client.cjs").request("status");
      if(live.runtime!==values.runtime||live.active!==0)throw Error("Exact idle current resident daemon required");
      return print(service("maintenance.transferEnroll",{nodeId:values.node,runtime:values.runtime,serverFingerprint:values.fingerprint,generation:values.generation,epochId:values.epoch},
        {maintenanceOwner:true,localTransferEnrollment:true}));
    }
    if(method==="server.pins")return print(request(method,{}));
    if(method==="server.key"&&!values.ssh&&!values.node)return print(request(method,{}));
    if(!values.ssh||!values.node)throw Error("Verified --ssh host and --node identity required");
    const endpoint={target:values.ssh,port:values.port,nodeId:values.node};
    if(method==="server.key"||method==="server.trust"){
      if(method==="server.trust"&&!/^[a-f0-9]{64}$/.test(values.fingerprint||""))
        throw Error("Independently verified server fingerprint required");
      const r=await require("./remote-daemon.cjs").remoteRpc(values.ssh,values.port,["server","key"],values.node);
      if(r.nodeId!==values.node||r.result?.nodeId!==values.node)throw Error("Remote server key node mismatch");
      if(method==="server.key")return print(r);
      return print(request("server.pin",{...endpoint,publicKey:r.result.publicKey,fingerprint:values.fingerprint}));
    }
    if(method==="server.unpin")return print(request(method,endpoint));
    const pin=request("server.lookup",endpoint);
    if(!pin)throw Error("Verify and pin the remote Uwa Server key before using the persistent channel");
    const channel=require("./remote-channel.cjs"),serverIdentity=require("./server-identity.cjs");
    try{
      if(method==="server.status")return print(await channel.request(pin,"server.status",{}));
      if(method==="server.transfer"){
        if(!serverIdentity.TRANSFER_CAPABILITIES.includes(values.method)||!values["candidate-file"])throw Error("Explicit typed transfer and bounded local payload required");
        const fd=fs.openSync(values["candidate-file"],fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
        let payload;
        try{
          const st=fs.fstatSync(fd);
          if(!st.isFile()||st.size>65536)throw Error("Transfer payload file exceeds bounded size");
          const bytes=Buffer.alloc(st.size+1);let n=0,k;
          while(n<bytes.length&&(k=fs.readSync(fd,bytes,n,bytes.length-n,null))>0)n+=k;
          const raw=bytes.subarray(0,n);
          if(n!==st.size||!Buffer.from(raw.toString("utf8")).equals(raw))throw Error("Transfer payload file changed or invalid UTF8");
          payload=JSON.parse(raw.toString("utf8"));
        }finally{fs.closeSync(fd);}
        const transport=channel.openTransfer(pin,{nodeId:pin.nodeId,runtime:require("./remote-daemon.cjs").runtimeFingerprint(),
          serverFingerprint:pin.fingerprint,generation:values.generation,epochId:values.epoch});
        try{return print(await transport.request(values.method,payload));}finally{transport.close();}
      }
      if(method==="server.candidate-status"||method==="server.candidate-stage"){
        if(!/^[a-f0-9-]{36}$/.test(values.epoch||""))throw Error("Exact live sealed maintenance epoch required");
        const data={epochId:values.epoch,nodeId:pin.nodeId,runtime:require("./remote-daemon.cjs").runtimeFingerprint(),serverFingerprint:pin.fingerprint};
        if(method==="server.candidate-status")return print(await channel.request(pin,"maintenance.candidateStatus",data));
        if(!/^[\w.-]{1,160}$/.test(values.key||"")||!values["candidate-file"])throw Error("Durable candidate key and explicit local JSON bundle required");
        const file=values["candidate-file"],fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
        let candidate;
        try{
          const st=fs.fstatSync(fd);
          if(!st.isFile()||st.size>serverIdentity.MAX_CLEAR)throw Error("Local candidate bundle exceeds bounded frame");
          const raw=Buffer.alloc(st.size+1);let read=0,n;
          while(read<raw.length&&(n=fs.readSync(fd,raw,read,raw.length-read,null))>0)read+=n;
          if(read!==st.size)throw Error("Local candidate bundle changed during read");
          const bytes=raw.subarray(0,read),text=bytes.toString("utf8");
          if(!Buffer.from(text).equals(bytes))throw Error("Local candidate JSON must be valid UTF-8");
          candidate=JSON.parse(text);
        }finally{fs.closeSync(fd);}
        if(!candidate||typeof candidate!=="object"||Array.isArray(candidate)||
           JSON.stringify(Object.keys(candidate).sort())!==JSON.stringify(["candidateRuntime","files","manifest","sourceRevision"]))
          throw Error("Candidate JSON requires declared sourceRevision, candidateRuntime, manifest and files");
        return print(await channel.request(pin,"maintenance.candidateStage",{...data,key:values.key,...candidate}));
      }
      if(method==="server.previous-status")return print(await channel.probeKnownPredecessor(pin));
      if(method==="server.call"){
        if(!serverIdentity.CAPABILITIES.includes(values.method))throw Error("Unknown typed remote server operation");
        return print(await channel.request(pin,values.method,JSON.parse(values["data-json"]||"{}")));
      }
      const rows=JSON.parse(values["requests-json"]||"null");
      if(!Array.isArray(rows)||!rows.length||rows.length>32||rows.some(r=>!r||!serverIdentity.READS.includes(r.method)||!r.data||typeof r.data!=="object"||Array.isArray(r.data)))
        throw Error("Server batch requires 1–32 typed read-only operations");
      const started=Date.now();
      const results=await Promise.all(rows.map(r=>channel.request(pin,r.method,r.data)));
      return print({nodeId:pin.nodeId,results,elapsedMs:Date.now()-started,connections:channel.stats.opens,authenticated:channel.stats.proofs});
    }finally{channel.closeAll();}
  }
  if (method.startsWith("memory.") || method === "bot.update") {
    if (values.ssh) {
      if (Object.hasOwn(botContext,"credential"))
        throw Error("Bot credential cannot administer remote nodes");
      if (!values.node) throw Error("Remote memory/profile access requires pinned --node ID");
      const args=[noun,verb,...(id?[id]:[])];
      for(const [key,value] of Object.entries(values))
        if(!["ssh","port","node","json"].includes(key) && typeof value==="string")
          args.push("--"+key+"="+value);
      return print(await require("./remote-daemon.cjs").remoteRpc(values.ssh,values.port,args,values.node));
    }
    if(values.node) throw Error("--node requires --ssh");
    if(method==="bot.update"){
      const data={id};
      for(const [option,field] of [["name","name"],["engine","agent"],["model","model"],["memory","memory"],["memory-policy","memoryPolicy"],["role","role"]])
        if(values[option]!==undefined)data[field]=values[option];
      if(values["inbox-root"]!==undefined)data.inboxRoot=values["inbox-root"]==="off"?null:path.resolve(values["inbox-root"]);
      if(values["inbox-model"]!==undefined)data.inboxModel=values["inbox-model"];
      if(Object.keys(data).length===1) throw Error("At least one Bot setting is required");
      return print(request(method,data));
    }
    let version;
    if(values.version!==undefined){
      if(!/^[1-9]\d*$/.test(values.version)||!Number.isSafeInteger(Number(values.version)))
        throw Error("--version must be a positive integer");
      version=Number(values.version);
    }
    if(method==="memory.search"&&!values.query?.trim())throw Error("--query is required");
    return print(request(method,{id,botId:values.bot,scope:values.scope,root:values.root,taskId:values.task,key:values.key,body:values.body,source:values.source,query:values.query,recordId:values.record,version}));
  }
  if (method.startsWith("node.") || method.startsWith("workspace.")) {
    if (Object.hasOwn(botContext, "credential"))
      throw Error("Bot credential cannot administer node workspaces");
    const nodes = require("./nodes.cjs");
    if (values.ssh) {
      if (!values.node)
        throw Error("Remote workspace access requires pinned --node ID");
      const args = [noun, verb];
      for (const [key, value] of Object.entries(values))
        if (
          !["ssh", "port", "node", "json"].includes(key) &&
          typeof value === "string"
        )
          args.push("--" + key + "=" + value);
      return print(
        await require("./remote-daemon.cjs").remoteRpc(
          values.ssh,
          values.port,
          args,
          values.node,
        ),
      );
    }
    if (values.node) throw Error("--node requires --ssh");
    if (method === "node.list")
      return print(await nodes.nodeList(values.probe));
    if (method === "node.info") return print(nodes.nodeInfo());
    if (method === "workspace.list")
      return print(nodes.nodeBindings().flatMap((n) => n.workspaces));
    if (method === "workspace.inspect")
      return print(nodes.workspaceInfo(values.root));
    if (method === "workspace.read")
      return print(nodes.workspaceRead(values.root, values.base, values.path));
    if (method === "workspace.status")
      return print(nodes.workspaceStatus(values.root, values.base));
  }
  if (method === "bot.bind") {
    if (Object.hasOwn(botContext, "credential"))
      throw Error("Bot credential cannot bind remote nodes");
    if (
      !values.ssh ||
      !values.name ||
      !values.root?.startsWith("/") ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(values.base || "")
    )
      throw Error(
        "Bind requires SSH host, name, absolute root and exact Git base SHA",
      );
    const remote = await require("./remote-daemon.cjs").remoteRpc(
      values.ssh,
      values.port,
      ["bot", "get", id],
    );
    if (remote.result.remote) throw Error("Cannot bind a recursive proxy");
    const inspection = await require("./remote-daemon.cjs").remoteRpc(
      values.ssh,
      values.port,
      ["worker", "inspect", "--root=" + values.root],
      remote.nodeId,
    );
    if (inspection.result.base !== values.base)
      throw Error(
        "Remote worktree HEAD does not match the supplied pinned base",
      );
    const binding = {
      target: values.ssh,
      port: values.port,
      nodeId: remote.nodeId,
      botId: remote.result.id,
      root: inspection.result.root,
      base: values.base,
    };
    return print(
      request("bot.create", {
        name: values.name,
        agent: remote.result.agent,
        role: remote.result.role,
        remote: binding,
      }),
    );
  }
  if (method.startsWith("worker.")) {
    if (Object.hasOwn(botContext, "credential"))
      throw Error("Bot credential cannot administer remote workers");
    if (values.ssh && ["worker.get", "worker.cancel"].includes(method)) {
      if (!values.node)
        throw Error("Remote job access requires its pinned --node ID");
      return print(
        await require("./remote-daemon.cjs").remoteRpc(
          values.ssh,
          values.port,
          [noun, verb, id],
          values.node,
        ),
      );
    }
    if (values.node && !values.ssh) throw Error("--node requires --ssh");
    if (method === "worker.get") return print(request(method, { id }));
    if (method === "worker.inspect")
      return print(require("./nodes.cjs").workspaceInfo(values.root));
    const daemon = require("./daemon-client.cjs");
    try {
      return print(
        await daemon.request(
          method,
          method === "worker.start" ? JSON.parse(values["job-json"]) : { id },
        ),
      );
    } catch (error) {
      if (!error.known && method === "worker.start") error.uncertain = true;
      throw error;
    }
  }
  if (values.ssh && !method.startsWith("service.")) {
    if(method.startsWith("peer.")&&!values.node)throw Error("Peer remote owner operation requires pinned --node");
    if(["session.catalog","session.task-create","session.view","session.enqueue","session.withdraw","session.stop","session.resume"].includes(method)&&(!values.node||!values["binding-json"]))
      throw Error("Remote desktop primary view requires pinned --node and --binding-json");
    if((method==="session.primary" || values.primary) && (!values.node || !values.root?.startsWith("/")))
      throw Error("Remote primary requires pinned --node ID and an absolute remote --root");
    if(values.primary && !values["primary-id"])
      throw Error("Remote primary start requires --primary-id from session primary");
    if(values["primary-id"] && !values.primary)throw Error("--primary-id requires --primary");
    if (Object.hasOwn(botContext, "credential"))
      throw Error("Bot credential cannot administer remote nodes");
    if (method === "bot.start" && (!values.background || !values.key))
      throw Error("Remote start requires --background and a durable --key");
    if (method === "bot.start" && values["allow-delegation"])
      throw Error("Cross-node automatic delegation is not supported yet");
    // Reconstruct structured args, never forward raw flags or interpolate a shell.
    const args = [noun, verb, ...(id ? [id] : [])];
    for (const [key, value] of Object.entries(values)) {
      if (["ssh", "port", "node", "json"].includes(key)) continue;
      if (value === true) args.push("--" + key);
      else if (typeof value === "string") args.push("--" + key + "=" + value);
    }
    return print(
      await require("./remote-daemon.cjs").remoteRpc(
        values.ssh,
        values.port,
        args,
        values.node,
      ),
    );
  }
  if(values.node)throw Error("--node requires --ssh");
  if(values["primary-id"]&&!values.primary)throw Error("--primary-id requires --primary");
  if (method === "bot.start" && values.key && !values.background)
    throw Error("--key requires --background");
  if (method.startsWith("service.")) {
    if (Object.hasOwn(botContext, "credential"))
      throw Error("Bot credential cannot manage the daemon");
    if (values.ssh)
      return print(
        await require("./remote-daemon.cjs").remoteService(
          verb,
          values.ssh,
          values.port,
        ),
      );
    const daemon = require("./daemon-client.cjs");
    return print(
      method === "service.start"
        ? await daemon.ensure()
        : await daemon.request(
            verb,
            verb === "stop"
              ? { runtime: process.env.UWA_EXPECTED_RUNTIME }
              : {},
          ),
    );
  }
  if (method === "task.events")
    return print(request(method, { id, after: values.after }));
  if (method === "delegate.create") {
    let checkArgv;
    try {
      checkArgv = JSON.parse(values["check-json"]);
    } catch {
      throw Error("--check-json must be a JSON argv array");
    }
    return print(
      request(method, {
        recipientId: id,
        body: values.body,
        key: values.key,
        checkArgv,
      }),
    );
  }
  if (method === "delegate.retry")
    return print(request(method, { id, key: values.key }));
  if (method === "delegate.wait") {
    const deadline = Date.now() + 5 * 60 * 1000;
    let row;
    do {
      row = request("delegate.wait", { id });
      if (!["queued", "running", "cancelling"].includes(row.state)) {
        print(row);
        if (row.state !== "completed") process.exitCode = 1;
        return;
      }
      await waitEvent();
    } while (Date.now() < deadline);
    print({ ...row, error: "Wait timed out; task remains tracked" });
    process.exitCode = 1;
    return;
  }
  if(method.startsWith("peer.")){
    if(method==="peer.wait"){
      const deadline=Date.now()+5*60*1000;
      let row;
      do{
        row=request("peer.get",{id});
        if(!["pending","accepted","running","reconcile"].includes(row.state)){
          print(row);if(!["completed","received"].includes(row.state))process.exitCode=1;return;
        }
        await waitEvent();
      }while(Date.now()<deadline);
      print({...row,error:"Wait timed out; same peer message remains tracked"});
      process.exitCode=1;return;
    }
    if(method==="peer.send"){
      const row=request(method,{id,key:values.key,body:values.body});
      try{await require("./daemon-client.cjs").ensure();}
      catch{return print({...row,wakeError:"Local relay unavailable; resume the service to reconcile this message"});}
      return print(request("peer.get",{id:row.id}));
    }
    const data={id,routeId:values["route-id"],fingerprint:values.fingerprint};
    if(values["route-json"])data.route=JSON.parse(values["route-json"]);
    if(values["packet-json"])data.packet=JSON.parse(values["packet-json"]);
    return print(request(method,data));
  }
  if (method === "message.send") {
    let row = request(method, { recipientId: id, body: values.body, key: values.key });
    if (row.state === "pending" && row.autoEligible) {
      try {
        await require("./daemon-client.cjs").ensure();
        row = request("message.get", { id: row.id });
      } catch (error) {
        row = request("message.wakeFailed", { id: row.id, reason: error.message });
      }
    }
    return print(row);
  }
  if (method === "message.wait") {
    const deadline = Date.now() + 5 * 60 * 1000;
    let row;
    do {
      row = request(method, { id });
      if (!["pending", "running"].includes(row.state) || ["manual", "unreachable", "blocked"].includes(row.delivery)) {
        print(row);
        if (!["completed", "received"].includes(row.state)) process.exitCode = 1;
        return;
      }
      await waitEvent();
    } while (Date.now() < deadline);
    print({ ...row, error: "Wait timed out; delivery remains tracked" });
    process.exitCode = 1;
    return;
  }
  if (method === "message.fail")
    return print(request(method, { id, reason: values.reason }));
  if (method === "bot.create")
    return print(
      request(method, {
        name: values.name,
        agent: values.engine,
        model: values.model,
        memory: values.memory,
        memoryPolicy: values["memory-policy"],
        role: values.role,
        inboxRoot: values["inbox-root"] === undefined ? undefined : values["inbox-root"] === "off" ? null : path.resolve(values["inbox-root"]),
        inboxModel: values["inbox-model"],
      }),
    );
  if(["session.catalog","session.task-create","session.view","session.enqueue","session.withdraw","session.stop","session.resume"].includes(method)){
    if(!values["binding-json"])throw Error("--binding-json is required");
    const serviceMethod={"session.catalog":"primary.desktopCatalog","session.task-create":"primary.desktopTaskCreate","session.view":"primary.desktopView",
      "session.enqueue":"primary.queueEnqueue","session.withdraw":"primary.queueWithdraw",
      "session.stop":"primary.queueStop","session.resume":"primary.queueResume"}[method];
    return print(request(serviceMethod,{binding:JSON.parse(values["binding-json"]),botId:values.bot,id,
      body:values.body,key:values.key,queueId:values["queue-id"]}));
  }
  if(method==="session.primary") {
    if(!values.root)throw Error("--root is required");
    return print(request("primary.read",{botId:id,root:fs.realpathSync(path.resolve(values.root))}));
  }
  if (method === "bot.stop") return print(request("task.stop", { id }));
  if (method !== "bot.start") return print(request(method, { id }));
  const bot = request("bot.get", { id });
  const agent=values.engine ?? bot.agent;
  if(!["codex","opencode","claude","gemini"].includes(agent))throw Error("未知 Bot 引擎");
  const model=values.model ?? (agent===bot.agent ? bot.model : undefined);
  if (!values.root || !values.prompt?.trim())
    throw Error("--root and --prompt are required");
  const root = fs.realpathSync(path.resolve(values.root));
  if (!fs.statSync(root).isDirectory())
    throw Error("Workspace is not a directory");
  const primary=values.primary?(values["primary-id"]?
    request("primary.verify",{id:values["primary-id"],botId:bot.id,root}):
    request("primary.ensure",{botId:bot.id,root})):null;
  let delegationCheck;
  if (values["allow-delegation"]) {
    try {
      delegationCheck = JSON.parse(values["verify-json"]);
    } catch {
      throw Error(
        "--allow-delegation requires owner-approved --verify-json JSON_ARGV",
      );
    }
  } else if (values["verify-json"])
    throw Error("--verify-json requires --allow-delegation");
  const prompt = [
    `Your name is ${bot.name}.`,
    bot.role ? "Role: " + bot.role : "",
    bot.memory,
    values["allow-delegation"]
      ? "The owner enabled local delegation. Use uwa bot discover, then uwa delegate create BOT_ID --body TASK --key UNIQUE --check-json with this exact owner-approved argv: " +
        JSON.stringify(delegationCheck) +
        "; wait with uwa delegate wait ID and report the actual diff, SHA and verification exit code. Worker changes stay in an isolated clone; do not merge or push without the user."
      : "",
    values.prompt,
  ]
    .filter(Boolean)
    .join("\n\n");
  if (values.background) {
    const result = await require("./daemon-client.cjs").start({
      botId: bot.id,
      agent,
      root,
      prompt,
      model,
      effort: values.effort,
      origin: "cli",
      ...(primary?{sessionId:primary.id,primary:true,primaryInput:values.prompt}:{}),
      ...(expectedNode?{expectedNode}:{}),
      requestKey: values.key,
      allowDelegation: values["allow-delegation"] === true,
      delegationCheck,
    });
    return print(request("task.get", result));
  }
  const runner = require("./bots.cjs").runBot;
  await new Promise((resolve) => {
    let reply = "";
    const handle = trackedRun(
      {
        botId: bot.id,
        agent,
        root,
        prompt,
        model,
        effort: values.effort,
        origin: "cli",
        ...(primary?{sessionId:primary.id,primary:true,primaryInput:values.prompt}:{}),
        ...(expectedNode?{expectedNode}:{}),
        allowDelegation: values["allow-delegation"] === true,
        delegationCheck,
      },
      (event) => {
        if (event.text) reply += event.text;
        if (!event.done) return;
        const row = service("task.get", { id: event.taskId });
        print({
          ...row,
          reply,
          ...(event.error ? { diagnostic: String(event.error) } : {}),
        });
        if (row.state !== "completed") process.exitCode = 1;
        resolve();
      },
      runner,
    );
    // Progress belongs on stderr, stdout is exactly one JSON result.
    process.stderr.write("Task: " + handle.id + "\n");
    process.once("SIGINT", () => handle.kill());
    process.once("SIGTERM", () => handle.kill());
  });
}
main().catch((error) => {
  print({
    error: error.message,
    ...(error.uncertain
      ? {
          state: "unknown",
          note: error.mcp
            ? "The tool may have run. Check its result before attempting another call."
            : "Check task list before retrying an unconfirmed start",
        }
      : {}),
  });
  process.exitCode = 1;
});
