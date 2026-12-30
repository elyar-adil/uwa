const { readFileSync } = require("fs"),
  { execFile } = require("child_process");
const { agents, local, managedOpenCode } = require("./local.cjs");
// A verbatim Python source argument expands again at both shell quoting
// boundaries. Compress only our bundled worker, never the request or argv.
const source=readFileSync(require("path").join(__dirname, "worker.py"));
const worker='import zlib,base64;exec(compile(zlib.decompress(base64.b64decode("'+
  require("node:zlib").deflateSync(source).toString("base64")+'")),"worker.py","exec"))';
const remoteSearches=new Map();
function searchScope(q) {
  if (typeof q.channel!=="string" || !q.channel || !["fileIndex","search","cancelSearch"].includes(q.op)) return;
  return JSON.stringify([q.target,String(q.port||""),q.binding?.nodeId,q.root,q.channel]);
}
const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
function command({ target, root, port, binding }, interactive = false, args = [], administrative = false) {
  if (!root || typeof root !== "string") throw Error("请输入项目目录");
  if (!target) {
    if (!interactive) throw Error("缺少目标");
    if(args[0]==="opencode") args=[managedOpenCode()||args[0],...args.slice(1)];
    if (process.platform === "win32") {
      const powershell =
        process.env.SystemRoot +
        "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
      if (args[0] === "bash") return [powershell, ["-NoLogo"]];
      const code =
        "& " + args.map((a) => "'" + a.replaceAll("'", "''") + "'").join(" ");
      return [
        powershell,
        [
          "-NoProfile",
          "-EncodedCommand",
          Buffer.from(code, "utf16le").toString("base64"),
        ],
      ];
    }
    return args[0] === "bash"
      ? [process.env.SHELL || "/bin/bash", ["-l"]]
      : [args[0], args.slice(1)];
  }
  if (
    !/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(target) ||
    target.startsWith("-")
  )
    throw Error("SSH 地址应为别名或 user@host");
  if (port && (!/^[1-9]\d{0,4}$/.test(port) || port > 65535)) throw Error("端口无效");
  const run = interactive
    ? administrative
      ? "cd " + quote(root) + " && exec " + args.map(quote).join(" ")
      : "python3 -c " + quote(worker) + " " + quote(JSON.stringify({ root, binding, argv: args }))
    : "python3 -c " + quote(worker);
  return [
    "ssh",
    [
      ...(process.env.UWA_SSH_CONFIG
        ? ["-F", process.env.UWA_SSH_CONFIG]
        : []),
      "-oBatchMode=yes",
      "-oClearAllForwardings=yes",
      "-oControlMaster=no",
      "-oControlPath=none",
      "-oStrictHostKeyChecking=yes",
      "-oConnectTimeout=10",
      "-oServerAliveInterval=20",
      ...(port ? ["-p", String(port)] : []),
      interactive ? "-tt" : "-T",
      "--",
      target,
      "sh -lc " + quote(run),
    ],
  ];
}

// The trust store is local owner state; a missing existing store is not a
// fresh client. History prevents an old saved renderer snapshot or explicit
// unpin from silently downgrading this endpoint to plaintext legacy RPC.
function serverPolicy(q){
  const server=require("./service.cjs"),fs=require("node:fs"),dir=server.serviceDir(),file=require("node:path").join(dir,"state.sqlite");
  try{fs.lstatSync(file);}
  catch(error){
    if(error.code!=="ENOENT")throw error;
    try{fs.lstatSync(dir);throw Error("Remote server trust store missing; explicitly verify the intended server");}
    catch(dirError){if(dirError.code!=="ENOENT")throw dirError;return {pin:null,required:!!q.serverRequired};}
  }
  const policy=server.service("server.policy",{target:q.target,port:q.port,nodeId:q.binding?.nodeId||"unbound"});
  return {...policy,required:!!q.serverRequired||policy.required};
}
// Process-local, exact pin + workspace opt-in. Never persist a downgrade
// choice or infer it from a failed current-version handshake.
const previousModes=new Set();
const previousModeKey=(q,pin)=>JSON.stringify([q.target,String(q.port||""),pin.nodeId,pin.fingerprint,pin.created,q.binding?.nodeId,q.root,q.binding?.root,q.binding?.repoRoot,q.binding?.base,q.binding?.branch]);
const previousMode=(q,pin)=>!!pin&&previousModes.has(previousModeKey(q,pin));
const publicPin=p=>p?{nodeId:p.nodeId,fingerprint:p.fingerprint,created:p.created}:null;
// Local desktop recovery is an exact-current-runtime read, never a request to
// discover, replace or downgrade a pin. Capture this policy before selecting
// transport and verify it again before accepting any returned application data.
function expectedCurrentServer(q,policy=serverPolicy(q)){
  if(!Object.hasOwn(q,"expectedServer"))return policy;
  const e=q.expectedServer,p=policy.pin;
  if(!e||!p||!policy.required||q.serverRequired!==true||
     e.nodeId!==q.binding?.nodeId||e.nodeId!==p.nodeId||
     e.fingerprint!==p.fingerprint||e.created!==p.created||
     previousMode(q,p)||e.runtime!==require("./remote-daemon.cjs").runtimeFingerprint())
    throw Error("Expected current Server pin, runtime or compatibility mode changed; explicit verification required");
  return policy;
}
// Only these existing local transport diagnostics permit bounded automatic
// read recovery. Remote application errors and proof/version failures stop.
const recoveryTransient=error=>error.transport===true&&[
  "SSH server channel unavailable","SSH server channel disconnected",
  "Server handshake timed out before any application request","Server handshake unavailable",
  "Verified server channel closed before request",
  "Remote server request unconfirmed; reconcile the same durable ID/key"
].includes(error.message);

const unpairedResetInFlight=new Set();
const resetKey=q=>JSON.stringify([q.target,String(q.port||"")]);
function unpairedScope(q){
  const b=q.binding;
  if(!q.target||!b||q.root!==b.root||!b.nodeId)throw Error("Exact observed SSH workspace required");
  return {target:q.target,port:String(q.port||""),root:q.root,
    binding:Object.fromEntries(["nodeId","root","repoRoot","base","branch"].map(k=>[k,b[k]]))};
}
function unpairedRecoveryPolicy(q){
  const policy=serverPolicy(q);
  if(policy.pin||policy.required)throw Error("Previously paired endpoint cannot use unpaired recovery");
  const server=require("./service.cjs"),fs=require("node:fs"),file=require("node:path").join(server.serviceDir(),"state.sqlite");
  if(fs.existsSync(file)&&server.service("server.pins").some(p=>p.nodeId===q.binding?.nodeId))
    throw Error("This SSH node is already pinned through another endpoint");
  return policy;
}
function localRuntimeDiagnostic(remote){
  const runtime=remote.runtimeFingerprint(),known=remote.knownUpgradeRuntime(runtime);
  return {runtime,version:known?.version||null,kind:known?"published-exact":"local-source",
    ...(known?.matchingVersions?{matchingVersions:known.matchingVersions}: {})};
}
async function unpairedVersionDiagnostic(q,version){
  const remote=require("./remote-daemon.cjs"),scope=unpairedScope(q),local=localRuntimeDiagnostic(remote);
  const base={state:"incompatible",required:false,version,versionDiagnostic:{nodeId:q.binding.nodeId,local,remote:null}};
  try{
    unpairedRecoveryPolicy(q);
    const observed=await remote.inspectInstalledRuntime(q.target,q.port,q.binding.nodeId);
    unpairedRecoveryPolicy(q);
    if(observed.state!=="observed")return {...base,error:"无法获得完整旧运行时清单；未安装或修改 Server。",
      versionDiagnostic:{...base.versionDiagnostic,remote:{state:observed.state,runtime:null,version:null,known:false}},
      resetReview:{eligible:false,reason:"unobserved-runtime",blockers:["远端完整运行时不可核对"]}};
    const known=remote.knownUpgradeRuntime(observed.runtime),remoteInfo={state:"observed",runtime:observed.runtime,
      version:known?.version||null,known:!!known,
      ...(known?.matchingVersions?{matchingVersions:known.matchingVersions}:{})};
    const observation={kind:"unpaired-byte-observation",authenticated:false,nodeId:observed.nodeId,runtime:observed.runtime,
      version:known?.version||null,known:!!known,scope,
      ...(known?.matchingVersions?{matchingVersions:known.matchingVersions}:{})};
    let resetReview;
    try{resetReview=await remote.unpairedResetReview(q.target,q.port,q.binding.nodeId,observed.runtime);}
    catch(error){resetReview={eligible:false,reason:"review-failed",blockers:[String(error.message||error)]};}
    unpairedRecoveryPolicy(q);
    return {...base,versionDiagnostic:{...base.versionDiagnostic,remote:remoteInfo},unpairedObservation:observation,
      resetReview,error:known?"已识别旧版完整运行时（尚未独立验证 Server 身份）；未安装或升级。":
        "未知运行时；没有匹配客户端链接。未安装或升级。"};
  }catch(error){return {...base,error:String(error.message||error),
    resetReview:{eligible:false,reason:"observation-failed",blockers:[String(error.message||error)]}};}
}
async function serverHealth(q){
  const policy=expectedCurrentServer(q),pin=policy.pin;
  if(!pin){
    if(policy.required)return {state:"repair",required:true};
    if(!q.binding?.nodeId)return {state:"setup",required:false};
    try{
      const version=await require("./remote-daemon.cjs").remoteMaintenance(q.target,q.port,q.binding.nodeId);
      if(version.nodeId!==q.binding.nodeId)throw Error("SSH version inspection identity mismatch");
      if(version.state==="incompatible")return await unpairedVersionDiagnostic(q,version);
      if(version.state==="reset-interrupted")return {state:"incompatible",required:false,version,
        error:"上次备份重置尚未确认；保留原数据和备份，禁止安装或重复重置。",
        resetReview:{eligible:false,reason:"reset-interrupted",blockers:["请手工核对已记录的备份和原节点"]}};
      return {state:["upgradeable","interrupted"].includes(version.state)?"upgrade":"setup",required:false,version};
    }catch(error){return {state:"setup",required:false,error:String(error.message||error)};}
  }
  const info={required:true,pin:publicPin(pin),previousSelected:previousMode(q,pin)};
  try{
    const channel=require("./remote-channel.cjs"),identity=require("./server-identity.cjs");
    if(previousMode(q,pin)){
      const prior=require("./remote-daemon.cjs").PRIOR_218;
      const status=await channel.requestKnownPredecessor(pin,"server.status",{});
      if(status.nodeId!==pin.nodeId||status.runtime!==prior.runtime||status.daemon!=="running")throw Error("Predecessor health identity/version mismatch");
      return {...info,state:"previous-ready",status,protocol:identity.PROTOCOL,capabilities:prior.capabilities,version:prior.version,peerRoutes:false};
    }
    const status=await channel.request(pin,"server.status",{});
    if(status.nodeId!==pin.nodeId||status.runtime!==require("./remote-daemon.cjs").runtimeFingerprint()||status.daemon!=="running")
      throw Error("Remote server health identity/version mismatch");
    if(Object.hasOwn(q,"expectedServer"))expectedCurrentServer(q);
    return {...info,state:"ready",status,protocol:identity.PROTOCOL,capabilities:identity.CAPABILITIES};
  }catch(error){return {...info,state:"degraded",error:String(error.message||error),...((Object.hasOwn(q,"expectedServer")&&recoveryTransient(error))?{recoveryTransient:true}:{})};}
}
async function setupServer(q){
  if(q.op==="remoteServerStatus")return serverHealth(q);
  const policy=serverPolicy(q),remote=require("./remote-daemon.cjs"),server=require("./service.cjs");
  if(q.op==="remoteServerResetUnpaired"){
    if(q.authorized!==true||q.confirmedBackup!==true||q.confirmedIdentityReset!==true||
       q.expectedNode!==q.binding?.nodeId||!q.expectedOldRuntime||!q.reviewToken)
      throw Error("Explicit backup and fresh identity confirmations required");
    unpairedScope(q);unpairedRecoveryPolicy(q);
    const key=resetKey(q);
    if(unpairedResetInFlight.has(key))throw Error("Unpaired reset already in progress; do not repeat");
    unpairedResetInFlight.add(key);
    try{
      const observed=await remote.inspectInstalledRuntime(q.target,q.port,q.binding.nodeId);
      if(observed.state!=="observed"||observed.runtime!==q.expectedOldRuntime)
        throw Error("Old runtime changed after confirmation; review again");
      unpairedRecoveryPolicy(q);
      const result=await remote.resetUnpaired(q.target,q.port,q.binding.nodeId,observed.runtime,q.reviewToken);
      unpairedRecoveryPolicy(q);
      return result;
    }finally{unpairedResetInFlight.delete(key);}
  }
  if(unpairedResetInFlight.has(resetKey(q)))throw Error("Unpaired reset in progress; no concurrent setup or trust");
  if(q.op==="remoteServerUpgradeStatus"){
    if(!policy.required||!policy.pin||q.root!==q.binding?.root||policy.pin.nodeId!==q.binding?.nodeId)
      throw Error("Independently pinned Server and observed workspace required for upgrade inspection");
    const pin=policy.pin;
    const b=q.binding;
    const workspace=b.root===b.repoRoot&&typeof b.branch==="string"&&
      /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")?{root:b.root,base:b.base}:null;
    const result=await require("./remote-channel.cjs").probeUpgradeRuntime(pin,workspace);
    // Never return an older proof after local owner trust changed while the
    // separate inspection was in flight. This does not enable compatibility.
    const latest=serverPolicy(q);
    if(!latest.pin||["nodeId","fingerprint","publicKey","created"].some(k=>latest.pin[k]!==pin[k])||result.nodeId!==pin.nodeId)
      throw Error("SSH trust changed during upgrade inspection");
    // Local correlation metadata, never supplied by a remote or used to
    // authorize a migration. The signed workspace proof covers node/root/base;
    // repoRoot and branch bind this observation to the selected desktop project.
    if(result.authenticated===true&&result.workspaceVerified===true)
      return {...result,proof:{pin:publicPin(pin),target:q.target,port:String(q.port||""),root:q.root,
        binding:{nodeId:b.nodeId,root:b.root,repoRoot:b.repoRoot,base:b.base,branch:b.branch}}};
    return result;
  }
  if(q.op==="remoteServerPreviousEnable"||q.op==="remoteServerPreviousDisable"){
    if(q.authorized!==true||!policy.pin||q.root!==q.binding?.root||
       !q.binding?.repoRoot||typeof q.binding.branch!=="string"||
       !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(q.binding.base||""))
      throw Error("Explicit exact pinned SSH workspace compatibility choice required");
    const key=previousModeKey(q,policy.pin),channel=require("./remote-channel.cjs");
    if(q.op==="remoteServerPreviousDisable"){previousModes.delete(key);return serverHealth(q);}
    await channel.probeKnownPredecessor(policy.pin);
    // Re-read current owner trust after proof to avoid racing a pin change.
    const latest=serverPolicy(q);
    if(!latest.pin||previousModeKey(q,latest.pin)!==key)throw Error("SSH trust changed during predecessor proof");
    previousModes.add(key);
    const health=await serverHealth(q);
    if(health.state!=="previous-ready"){previousModes.delete(key);health.previousSelected=false;}
    return health;
  }
  if(q.op==="remoteServerUpgrade"){
    if(q.authorized!==true||policy.required||!q.binding?.nodeId||q.root!==q.binding.root)
      throw Error("Explicit offline maintenance of an unpaired observed node required");
    return remote.remoteMaintenance(q.target,q.port,q.binding.nodeId,true);
  }
  if(q.op==="remoteServerInstall"){
    if(q.authorized!==true||policy.required)throw Error("Explicit first-install authorization required; paired servers cannot install via an unverified channel");
    return remote.remoteService("start",q.target,q.port,q.binding?.nodeId||null);
  }
  if(!q.binding?.nodeId||q.root!==q.binding.root)throw Error("Reconnect to the intended SSH node before fingerprint verification");
  if(q.op==="remoteServerTrust"){
    if(!/^[a-f0-9]{64}$/.test(q.fingerprint||""))throw Error("Independently verified server fingerprint required");
    // Only public identity data travels on this one-shot setup request.
    const result=await remote.remoteRpc(q.target,q.port,["server","key"],q.binding.nodeId);
    if(result.nodeId!==q.binding.nodeId||result.result?.nodeId!==q.binding.nodeId)throw Error("Remote server key node mismatch");
    server.service("server.pin",{target:q.target,port:q.port,nodeId:q.binding.nodeId,publicKey:result.result.publicKey,fingerprint:q.fingerprint});
    return serverHealth(q);
  }
  throw Error("Unsupported Server setup operation");
}
// Remote peer ownership is a separate typed surface. Unlike compatibility
// primary operations it never uses legacy RPC, even on never-paired hosts.
// The source account itself independently pins the intended destination.
const remotePeerOps={
  remotePeerRoutes:["peer.desktopRoutes",[]],
  remotePeerGet:["peer.desktopGet",["id"]],
  remotePeerOutbox:["peer.desktopOutbox",["routeId","before"]],
  remotePeerOffer:["peer.desktopOffer",["route","key"]],
  remotePeerAuthorize:["peer.desktopAuthorize",["route"]],
  remotePeerActivate:["peer.desktopActivate",["route","fingerprint"]],
  remotePeerRevoke:["peer.desktopRevoke",["id"]]
};
async function remotePeer(q){
  const [method,fields]=remotePeerOps[q.op],write=!["peer.desktopRoutes","peer.desktopGet","peer.desktopOutbox"].includes(method);
  const identity=["nodeId","root","repoRoot","base","branch"],b=q.binding;
  const knownError=message=>Object.assign(Error(message),{known:true});
  const matches=(x,y,keys)=>!!x&&!!y&&keys.every(k=>x[k]===y[k]);
  const sameWorkspace=x=>matches(x,b,["nodeId","root","repoRoot"]);
  const sameEndpoint=(x,y)=>matches(x,y,[...identity,"botId","primaryId"]);
  const descriptor=r=>r?.result||r;
  try{
    if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
       !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||""))
      throw knownError("Verified committed SSH workspace required for a remote peer owner operation");
    const data={binding:Object.fromEntries(identity.map(k=>[k,b[k]]))};
    for(const name of fields){
      const v=q[name];
      if(name==="route"?(!v||typeof v!=="object"||Array.isArray(v)):typeof v!=="string"||!v)
        throw knownError("Missing typed remote peer owner request field");
      data[name]=v;
    }
    const scoped={...q,serverRequired:true};
    if(method==="peer.desktopOutbox"&&(!Object.hasOwn(q,"expectedServer")||!require("./peers.cjs").outboxPageStart(data.before)))
      throw knownError("Verified current Server and valid peer outbox cursor required");
    let policy;
    try{policy=expectedCurrentServer(scoped);}catch(error){error.known=true;throw error;}
    if(!policy.pin)throw knownError("Independently verified Uwa Server required; remote peer legacy transport disabled");
    if(previousMode(q,policy.pin))throw knownError("Peer routes are disabled in explicit 2.0.18 compatibility mode");
    const result=await require("./remote-channel.cjs").request(policy.pin,method,data);
    if(Object.hasOwn(q,"expectedServer"))expectedCurrentServer(scoped);
    // Check exact returned identities before displaying a descriptor or
    // acknowledging a mutation. List/get may retain historical Git revisions.
    let ok=false;
    if(method==="peer.desktopRoutes"){
      ok=Array.isArray(result)&&result.every(r=>typeof r.id==="string"&&
        (r.direction==="out"?sameWorkspace(r.source):r.direction==="in"&&sameWorkspace(r.destination)));
    }else if(method==="peer.desktopOutbox"){
      ok=require("./peers.cjs").validOutboxPage(result,data);
    }else if(method==="peer.desktopGet"){
      ok=result?.id===data.id&&sameWorkspace(result.source)&&typeof result.routeId==="string";
    }else if(method==="peer.desktopRevoke"){
      ok=result?.id===data.id&&result.revoked===true;
    }else{
      const d=descriptor(data.route);
      ok=typeof result?.id==="string"&&sameEndpoint(result.source,d?.source)&&sameEndpoint(result.destination,d?.destination);
      if(method!=="peer.desktopOffer")ok=ok&&result.id===d.id&&result.publicKey===d.publicKey;
    }
    if(!ok)throw Error("Remote peer owner acknowledgement identity mismatch");
    return result;
  }catch(error){
    if(write)throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);
    throw error;
  }
}
const maintenanceOps={
  remoteMaintenanceStatus:"maintenance.status",
  remoteMaintenanceCandidateStatus:"maintenance.candidateStatus",
  remoteMaintenanceSeal:"maintenance.seal",
  remoteMaintenanceRelease:"maintenance.release",
  remoteMaintenanceProviderGroupRecheck:"maintenance.providerGroupRecheck"
};
// Metadata only. Never expose a candidate stage/upload/execute adapter.
// The existing authenticated Server verifies the inactive directory and
// durable intent before returning this report; discard key and manifest
// from the desktop result, after independently checking its shape/hash.
function inactiveCandidateSummary(value,scope,remote){
  const hex=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
  const keys=(o,expected)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&
    Object.keys(o).length===expected.length&&expected.every(k=>Object.hasOwn(o,k));
  const base=["state","epochId","nodeId","runtime","serverFingerprint","upgradeSupported","quiescenceVerified"];
  const invalid=()=>{throw Error("Inactive candidate response scope or validation receipt mismatch");};
  if(!value||!Object.keys(scope).every(k=>value[k]===scope[k])||
     value.upgradeSupported!==false||value.quiescenceVerified!==false)invalid();
  if(value.state==="absent"){
    if(!keys(value,base))invalid();
    return {state:"absent",...scope,upgradeSupported:false,quiescenceVerified:false};
  }
  if(value.state!=="validated-inactive"||!keys(value,[...base,"version","key","sourceRevision","candidateRuntime","manifest","executed"])||
     value.version!==1||value.executed!==false||
     typeof value.key!=="string"||!/^[\w.-]{1,160}$/.test(value.key)||
     typeof value.sourceRevision!=="string"||!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.sourceRevision)||
     !hex(value.candidateRuntime)||value.candidateRuntime===scope.runtime||
     !keys(value.manifest,Object.keys(remote.runtimeManifest()))||Object.values(value.manifest).some(v=>!hex(v))||
     remote.runtimeFingerprint(value.manifest)!==value.candidateRuntime)invalid();
  return {state:"validated-inactive",...scope,sourceRevision:value.sourceRevision,
    candidateRuntime:value.candidateRuntime,executed:false,upgradeSupported:false,quiescenceVerified:false};
}
const maintenanceBlockerKeys=["tasks","queues","messages","delegations","workers","peerOutbound","peerInbound","credentials","waiters","finalEvents","managedProviderGroups"];

async function remoteMaintenanceOwner(q){
  const method=maintenanceOps[q.op],candidate=method==="maintenance.candidateStatus",write=method!=="maintenance.status"&&!candidate;
  const knownError=message=>Object.assign(Error(message),{known:true});
  try{
    if(!q.target||!q.binding?.nodeId||q.root!==q.binding.root)
      throw knownError("Exact observed SSH node required");
    const scoped={...q,serverRequired:true};
    if(candidate&&(!Object.hasOwn(q,"expectedServer")||typeof q.epochId!=="string"||!/^[a-f0-9-]{36}$/.test(q.epochId)))
      throw knownError("Exact current Server pin and live sealed maintenance epoch required for candidate status");
    let policy;
    try{policy=candidate?expectedCurrentServer(scoped):serverPolicy(scoped);}catch(e){e.known=true;throw e;}
    if(!policy.pin||previousMode(q,policy.pin))throw knownError("Current independently verified Uwa Server required; predecessor maintenance disabled");
    const pin=policy.pin,remote=require("./remote-daemon.cjs"),runtime=remote.runtimeFingerprint();
    if(q.expectedFingerprint!==pin.fingerprint||q.expectedRuntime!==runtime)
      throw knownError("Verified Server fingerprint or exact runtime changed");
    if(candidate){
      const scope={nodeId:pin.nodeId,runtime,serverFingerprint:pin.fingerprint,epochId:q.epochId};
      const channel=require("./remote-channel.cjs");
      const value=await channel.request(pin,method,scope);
      expectedCurrentServer(scoped);
      const summary=inactiveCandidateSummary(value,scope,remote);
      // A second authoritative read refuses a result after the exact epoch
      // was released/replaced or application blockers reappeared. Neither
      // status read proves OS quiescence or authorizes runtime exchange.
      const status=await channel.request(pin,"maintenance.status",{});
      expectedCurrentServer(scoped);
      if(status?.nodeId!==scope.nodeId||status.runtime!==scope.runtime||status.admissionSealed!==true||
         status.epoch?.id!==scope.epochId||status.epoch?.state!=="sealed"||
         status.upgradeSupported!==false||status.quiescenceVerified!==false||
         !status.blockers||Object.keys(status.blockers).length!==maintenanceBlockerKeys.length||
         !maintenanceBlockerKeys.every(k=>Object.hasOwn(status.blockers,k)&&status.blockers[k]===0))
        throw Error("Maintenance epoch or application blockers changed; candidate status not confirmed");
      return summary;
    }
    if(write&&q.authorized!==true)throw knownError("Explicit owner confirmation required");
    const data=write?{nodeId:pin.nodeId,runtime}:{};
    if(method==="maintenance.seal"){
      if(typeof q.key!=="string"||!/^[\w.-]{1,160}$/.test(q.key)||
        (q.expectedLastEpoch!==null&&!/^[a-f0-9-]{36}$/.test(q.expectedLastEpoch||"")))
        throw knownError("Exact observed epoch and durable maintenance request key required");
      data.key=q.key;data.expectedLastEpoch=q.expectedLastEpoch;
    }
    if(method==="maintenance.release"){
      if(!/^[a-f0-9-]{36}$/.test(q.id||""))throw knownError("Exact maintenance epoch required");
      data.id=q.id;
    }
    const value=await require("./remote-channel.cjs").request(pin,method,data);
    if(value?.nodeId!==pin.nodeId||value.runtime!==runtime||value.upgradeSupported!==false||
      value.quiescenceVerified!==false||typeof value.admissionSealed!=="boolean"||
      !value.blockers||Object.values(value.blockers).some(n=>!Number.isSafeInteger(n)||n<0)||
      (method==="maintenance.seal"&&value.epoch?.requestKey!==data.key)||
      (method==="maintenance.release"&&value.epoch?.id!==data.id))
      throw Error("Maintenance response identity/epoch mismatch");
    return value;
  }catch(error){
    if(write)throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);
    throw error;
  }
}
async function remotePrimaryOverview(q){
  const fields=["nodeId","root","repoRoot","base","branch"],b=q.binding;
  if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
     !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||!Object.hasOwn(q,"expectedServer"))
    throw Error("Verified current Server and exact workspace required for owner overview");
  const {pin}=expectedCurrentServer(q);
  const binding=Object.fromEntries(fields.map(k=>[k,b[k]])),value=await require("./remote-channel.cjs").request(pin,"primary.desktopOverview",{binding});
  expectedCurrentServer(q);
  const exact=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  const count=n=>Number.isSafeInteger(n)&&n>=0,id=x=>typeof x==="string"&&x.length>0&&x.length<=160;
  const states=["running","cancelling","unknown","completed","failed","cancelled"];
  const botIds=new Set(),sessionIds=new Set();
  if(!exact(value,["schema","binding","observedAt","admissionSealed","truncated","bots"])||value.schema!==1||
     !exact(value.binding,fields)||fields.some(k=>value.binding[k]!==binding[k])||
     !count(value.observedAt)||typeof value.admissionSealed!=="boolean"||typeof value.truncated!=="boolean"||
     !Array.isArray(value.bots)||value.bots.length>32||
     !value.bots.every(bot=>{
       if(!exact(bot,["id","primaryId","name","nameTruncated","agent","sessions"])||!id(bot.id)||botIds.has(bot.id)||!id(bot.primaryId)||
          typeof bot.name!=="string"||!bot.name||bot.name.length>80||typeof bot.nameTruncated!=="boolean"||!["codex","claude","gemini","opencode"].includes(bot.agent)||
          !Array.isArray(bot.sessions)||!bot.sessions.length||bot.sessions.length>9)return false;
       botIds.add(bot.id);
       return bot.sessions.every((s,i)=>{
         if(!exact(s,["id","kind","created","taskCounts","queueCounts","paused","latest"])||!id(s.id)||sessionIds.has(s.id)||
            (i===0?(s.kind!=="primary"||s.id!==bot.primaryId):s.kind!=="task")||!count(s.created)||
            !exact(s.taskCounts,["running","cancelling","unknown"])||!Object.values(s.taskCounts).every(count)||
            !exact(s.queueCounts,["pending","blocked","unknown"])||!Object.values(s.queueCounts).every(count)||
            typeof s.paused!=="boolean"||!(s.latest===null||(exact(s.latest,["state","updated"])&&states.includes(s.latest.state)&&count(s.latest.updated))))return false;
         sessionIds.add(s.id);return true;
       });
     }))throw Error("Remote owner overview identity or bounded metadata mismatch");
  return value;
}
async function remoteConversationHistory(q){
  const identity=require("./server-identity.cjs"),fields=["nodeId","root","repoRoot","base","branch"],b=q.binding;
  const id=x=>typeof x==="string"&&x.length>0&&x.length<=160;
  if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
     !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||!Object.hasOwn(q,"expectedServer")||
     ![q.sessionId,q.botId].every(id)||!["primary","task"].includes(q.kind))
    throw Error("Verified current Server and exact conversation required for history");
  const binding=Object.fromEntries(fields.map(k=>[k,b[k]])),scope=identity.historyScope(binding,q.botId,q.sessionId);
  if(!identity.validHistoryBefore(q.before,scope))throw Error("Invalid scoped conversation history cursor");
  const {pin}=expectedCurrentServer(q);
  const result=await require("./remote-channel.cjs").request(pin,"primary.desktopHistory",
    {binding,id:q.sessionId,botId:q.botId,before:q.before});
  expectedCurrentServer(q);
  const exact=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  const sameCursor=(a,b)=>a===null?b===null:identity.validHistoryBefore(b,scope)&&b!==null&&a.turns===b.turns&&a.messages===b.messages;
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  const text=(v,limit)=>typeof v==="string"&&Buffer.byteLength(JSON.stringify(v))<=limit;
  const states=new Set(["queued","pending","running","cancelling","unknown","completed","received","failed","cancelled","rejected","dismissed"]);
  const page=(rows,key,allowed,next)=>{
    if(!Array.isArray(rows)||rows.length>identity.HISTORY_PAGE_LIMIT||new Set(rows.map(x=>x?.id)).size!==rows.length||
       (q.before&&q.before[key]===null&&rows.length))return false;
    if(rows.some((r,i)=>!exact(r,["rowKey","id","source","senderName","state","time","updated","body","result","clipped"])||
       !identity.historyKey(r.rowKey)||!id(r.id)||!allowed.includes(r.source)||!states.has(r.state)||!count(r.time)||!count(r.updated)||
       !text(r.senderName,256)||!text(r.body,identity.HISTORY_TEXT_BYTES)||!text(r.result,identity.HISTORY_TEXT_BYTES)||
       typeof r.clipped!=="boolean"||(i>0&&Number(rows[i-1].rowKey)>=Number(r.rowKey))||
       (q.before?.[key]!==undefined&&q.before[key]!==null&&Number(r.rowKey)>=Number(q.before[key]))))return false;
    return next===null||rows.length===identity.HISTORY_PAGE_LIMIT&&next===rows[0].rowKey;
  };
  if(!exact(result,["schema","binding","sessionId","botId","kind","before","limit","turns","messages","hasEarlier","nextBefore"])||
     result.schema!==1||!exact(result.binding,fields)||fields.some(k=>result.binding[k]!==binding[k])||
     result.sessionId!==q.sessionId||result.botId!==q.botId||result.kind!==q.kind||
     !sameCursor(q.before,result.before)||result.limit!==identity.HISTORY_PAGE_LIMIT||
     typeof result.hasEarlier!=="boolean"||result.hasEarlier!==(result.nextBefore!==null)||
     !identity.validHistoryBefore(result.nextBefore,scope)||
     !page(result.turns,"turns",["owner"],result.nextBefore?.turns??null)||
     !page(result.messages,"messages",["local","peer"],result.nextBefore?.messages??null)||
     (q.kind==="task"&&(result.messages.length||result.nextBefore?.messages)))
    throw Error("Remote conversation history scope or bounded page mismatch");
  return result;
}
async function remoteInboxConfiguration(q){
  const map={remotePrimaryInboxSettings:"primary.desktopInboxSettings",remotePrimaryInboxChange:"primary.desktopInboxChange",remotePrimaryInboxReceipt:"primary.desktopInboxReceipt"};
  const fields=["nodeId","root","repoRoot","base","branch"],b=q.binding,settings=q.op==="remotePrimaryInboxSettings",read=q.op==="remotePrimaryInboxReceipt";
  const id=x=>typeof x==="string"&&x.length>0&&x.length<=160,count=n=>Number.isSafeInteger(n)&&n>=0;
  const exact=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  let pin,data,binding;
  try{
    if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
       !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||!Object.hasOwn(q,"expectedServer")||![q.primaryId,q.botId].every(id))
      throw Error("Verified current Server and exact primary inbox workspace required");
    ({pin}=expectedCurrentServer(q));
    binding=Object.fromEntries(fields.map(k=>[k,b[k]]));
    data={binding,id:q.primaryId,botId:q.botId};
    if(!settings){
      if(typeof q.requestKey!=="string"||!/^ssh-inbox:[a-zA-Z0-9_.-]{1,120}$/.test(q.requestKey)||
         !["enable","pause"].includes(q.action)||!count(q.expectedRevision)||!count(q.expectedPending)||q.confirmed!==true)
        throw Error("Explicit confirmed inbox workspace configuration required");
      Object.assign(data,{key:q.requestKey,action:q.action,expectedRevision:q.expectedRevision,expectedPending:q.expectedPending,confirmed:true});
    }
  }catch(error){throw Error("REMOTE_REJECTED: "+error.message);}
  try{
    const value=await require("./remote-channel.cjs").request(pin,map[q.op],data);
    expectedCurrentServer(q);
    if(read&&value===null)return null;
    const scope=value?.schema===1&&value.id===data.id&&value.botId===data.botId&&exact(value.binding,fields)&&fields.every(k=>value.binding[k]===binding[k]);
    if(settings){
      if(!scope||!exact(value,["schema","binding","id","botId","revision","mode","pending","active","unknown","sealed"])||
         !["manual","active","paused","other"].includes(value.mode)||![value.revision,value.pending,value.active,value.unknown].every(count)||typeof value.sealed!=="boolean")
        throw Error("Remote inbox settings identity or metadata mismatch");
    }else{
      const expected={schema:1,id:data.id,botId:data.botId,key:data.key,action:data.action,expectedRevision:data.expectedRevision,
        expectedPending:data.expectedPending,confirmed:true,resultRevision:data.expectedRevision+1,mode:data.action==="enable"?"active":"paused"};
      if(!scope||!exact(value,[...Object.keys(expected),"binding"])||Object.entries(expected).some(([k,v])=>value[k]!==v))
        throw Error("Remote inbox configuration receipt mismatch");
    }
    return value;
  }catch(error){throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);}
}
async function remoteBotCreate(q){
  const read=q.op==="remoteBotCreateReceipt",identity=require("./server-identity.cjs");
  const fields=["nodeId","root","repoRoot","base","branch"],b=q.binding;
  const exact=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  const id=x=>typeof x==="string"&&/^[\w-]{1,100}$/.test(x);
  let pin,data,binding;
  try{
    if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
       !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||!Object.hasOwn(q,"expectedServer"))
      throw Error("Verified current Server and exact remote Git workspace required");
    ({pin}=expectedCurrentServer(q));binding=Object.fromEntries(fields.map(k=>[k,b[k]]));
    data={binding,key:q.requestKey,name:q.name,agent:q.agent,role:q.role,confirmed:q.confirmed};
    if(!identity.validRemoteBotCreate(data))throw Error("Explicit confirmed remote Bot creation intent required");
  }catch(error){throw Error("REMOTE_REJECTED: "+error.message);}
  try{
    const value=await require("./remote-channel.cjs").request(pin,read?"primary.desktopBotCreateReceipt":"primary.desktopBotCreate",data);
    expectedCurrentServer(q);
    if(read&&value===null)return null;
    const expected={schema:1,key:data.key,name:data.name,agent:data.agent,role:data.role,confirmed:true};
    if(!exact(value,[...Object.keys(expected),"binding","state","reason","botId","primaryId","createdAt"])||
       !exact(value.binding,fields)||fields.some(k=>value.binding[k]!==binding[k])||
       Object.entries(expected).some(([k,v])=>value[k]!==v)||!Number.isSafeInteger(value.createdAt)||value.createdAt<0||
       !(value.state==="created"?value.reason===null&&id(value.botId)&&id(value.primaryId)&&value.botId!==value.primaryId:
         value.state==="rejected"&&["workspace-changed","name-conflict"].includes(value.reason)&&value.botId===null&&value.primaryId===null))
      throw Error("Remote Bot creation receipt identity mismatch");
    return value;
  }catch(error){throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);}
}
async function remoteBotProfile(q){
 const map={remoteBotProfile:"primary.desktopBotProfile",remoteBotProfileChange:"primary.desktopBotProfileChange",remoteBotProfileReceipt:"primary.desktopBotProfileReceipt"};
 const read=q.op==="remoteBotProfile",receipt=q.op==="remoteBotProfileReceipt",fields=["nodeId","root","repoRoot","base","branch"],b=q.binding;
 const identity=require("./server-identity.cjs"),exact=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
 let pin,data,binding;
 try{
  if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
     !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||!Object.hasOwn(q,"expectedServer"))throw Error("Verified current Server and exact workspace required");
  ({pin}=expectedCurrentServer(q));binding=Object.fromEntries(fields.map(k=>[k,b[k]]));
  data={binding,id:q.primaryId,botId:q.botId,...(!read?{key:q.requestKey,revision:q.revision,name:q.name,role:q.role,confirmed:q.confirmed}:{})};
  if(!identity.validRemoteBotProfile(data,read))throw Error("Explicit remote profile intent required");
 }catch(error){throw Error("REMOTE_REJECTED: "+error.message);}
 try{
  const value=await require("./remote-channel.cjs").request(pin,map[q.op],data);expectedCurrentServer(q);
  if(receipt&&value===null)return null;
  const expected={schema:1,id:data.id,botId:data.botId};
  if(!value||!exact(value.binding,fields)||fields.some(k=>value.binding[k]!==binding[k])||Object.entries(expected).some(([k,v])=>value[k]!==v))
    throw Error("Remote profile identity mismatch");
  if(read){
   if(!exact(value,[...Object.keys(expected),"binding","revision","name","role","busy","sealed"])||
      !identity.validRemoteBotProfile({...value,key:"ssh-bot-profile:read",confirmed:true})||typeof value.busy!=="boolean"||typeof value.sealed!=="boolean")
     throw Error("Remote profile metadata mismatch");
  }else{
   const intent={key:data.key,revision:data.revision,name:data.name,role:data.role,confirmed:true};
   if(!exact(value,[...Object.keys(expected),...Object.keys(intent),"binding","state","reason","resultRevision"])||
      Object.entries(intent).some(([k,v])=>value[k]!==v)||!Number.isSafeInteger(value.resultRevision)||value.resultRevision<0||
      !(value.state==="updated"?value.reason===null&&[data.revision,data.revision+1].includes(value.resultRevision):
        value.state==="rejected"&&["profile-changed","workspace-changed","busy","name-conflict"].includes(value.reason)))
     throw Error("Remote profile receipt mismatch");
  }
  return value;
 }catch(error){throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);}
}
async function remoteIncomingDismiss(q){
  const map={remotePrimaryIncomingReview:"primary.desktopIncomingReview",remotePrimaryIncomingDismiss:"primary.desktopIncomingDismiss",
    remotePrimaryIncomingDismissReceipt:"primary.desktopIncomingDismissReceipt"};
  const fields=["nodeId","root","repoRoot","base","branch"],b=q.binding,review=q.op==="remotePrimaryIncomingReview",read=q.op==="remotePrimaryIncomingDismissReceipt";
  const id=x=>typeof x==="string"&&x.length>0&&x.length<=160,count=n=>Number.isSafeInteger(n)&&n>=0;
  const exact=(o,keys)=>!!o&&typeof o==="object"&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
  const bounded=(text,n)=>typeof text==="string"&&Buffer.byteLength(JSON.stringify(text))<=n;
  let pin,data,binding;
  try{
    if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
       !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||!Object.hasOwn(q,"expectedServer")||
       ![q.primaryId,q.botId,q.messageId].every(id))
      throw Error("Verified current Server and exact primary incoming message required");
    ({pin}=expectedCurrentServer(q));binding=Object.fromEntries(fields.map(k=>[k,b[k]]));
    data={binding,id:q.primaryId,botId:q.botId,messageId:q.messageId};
    if(!review){
      if(typeof q.requestKey!=="string"||!/^ssh-incoming-dismiss:[a-zA-Z0-9_.-]{1,120}$/.test(q.requestKey)||
         !count(q.expectedUpdated)||q.confirmed!==true)throw Error("Explicit confirmed incoming rejection required");
      Object.assign(data,{key:q.requestKey,expectedUpdated:q.expectedUpdated,confirmed:true});
    }
  }catch(error){throw Error("REMOTE_REJECTED: "+error.message);}
  try{
    const value=await require("./remote-channel.cjs").request(pin,map[q.op],data);expectedCurrentServer(q);
    if(read&&value===null)return null;
    const scope=value?.schema===1&&value.id===data.id&&value.botId===data.botId&&value.messageId===data.messageId&&
      exact(value.binding,fields)&&fields.every(k=>value.binding[k]===binding[k]);
    if(review){
      if(!scope||!exact(value,["schema","binding","id","botId","messageId","state","sourceKind","sourceName","body","clipped","created","updated","sealed"])||
         value.state!=="pending"||!["local","peer"].includes(value.sourceKind)||!bounded(value.sourceName,256)||!bounded(value.body,4096)||
         typeof value.clipped!=="boolean"||!count(value.created)||!count(value.updated)||typeof value.sealed!=="boolean")
        throw Error("Remote incoming review scope or bounded evidence mismatch");
    }else{
      const expected={schema:1,id:data.id,botId:data.botId,messageId:data.messageId,key:data.key,expectedUpdated:data.expectedUpdated,confirmed:true,
        state:"failed",disposition:"owner-dismissed",taskId:null};
      if(!scope||!exact(value,[...Object.keys(expected),"binding","resultUpdated"])||Object.entries(expected).some(([k,v])=>value[k]!==v)||
         !count(value.resultUpdated)||value.resultUpdated<=data.expectedUpdated)throw Error("Remote incoming rejection receipt mismatch");
    }
    return value;
  }catch(error){throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);}
}
async function remoteTaskHistory(q){
  const fields=["nodeId","root","repoRoot","base","branch"],b=q.binding;
  if(!q.target||!b||q.root!==b.root||!b.nodeId||!b.root||!b.repoRoot||typeof b.branch!=="string"||
     !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||!Object.hasOwn(q,"expectedServer")||
     !["sessionId","botId","taskId"].every(k=>typeof q[k]==="string"&&q[k].length>0&&q[k].length<=160)||
     (q.before!==null&&(!Number.isSafeInteger(q.before)||q.before<1)))
    throw Error("Verified current Server, exact task scope and valid cursor required");
  const {pin}=expectedCurrentServer(q);
  const data={binding:Object.fromEntries(fields.map(k=>[k,b[k]])),sessionId:q.sessionId,botId:q.botId,taskId:q.taskId,before:q.before};
  const result=await require("./remote-channel.cjs").request(pin,"primary.taskStateHistory",data);
  expectedCurrentServer(q);
  const states=new Set(["queued","running","cancelling","unknown","completed","failed","cancelled"]);
  const keys=(obj,allowed)=>!!obj&&Object.keys(obj).length===allowed.length&&allowed.every(k=>Object.hasOwn(obj,k));
  if(!keys(result,["taskId","currentState","available","completeHistory","events","hasEarlier","nextBefore","binding","sessionId","botId"])||
    !keys(result.binding,fields)||fields.some(k=>result.binding[k]!==b[k])||result.taskId!==q.taskId||result.botId!==q.botId||
    result.sessionId!==q.sessionId||!states.has(result.currentState)||typeof result.available!=="boolean"||
    typeof result.completeHistory!=="boolean"||typeof result.hasEarlier!=="boolean"||
    !Array.isArray(result.events)||result.events.length>20||
    result.events.some((e,i,a)=>!keys(e,["seq","fromState","state","observedAt"])||!Number.isSafeInteger(e.seq)||e.seq<1||
      (i>0&&e.seq<=a[i-1].seq)||(q.before!==null&&e.seq>=q.before)||!states.has(e.state)||
      (e.fromState!==null&&!states.has(e.fromState))||!Number.isSafeInteger(e.observedAt)||e.observedAt<0)||
    (!result.available&&(result.completeHistory||result.events.length||result.hasEarlier))||
    (result.hasEarlier?(!result.events.length||result.nextBefore!==result.events[0].seq):result.nextBefore!==null))
      throw Error("Remote task history response scope or evidence mismatch");
  return result;
}
// Only an exact proof-guarded current view exposes this additional summary.
function validIncomingQueue(value){
  const keys=(obj,names)=>!!obj&&Object.keys(obj).length===names.length&&names.every(k=>Object.hasOwn(obj,k));
  const reasons={manual:["legacy-provenance","inbox-disabled","inbox-paused"],blocked:["execution-unknown"],
    queued:["recipient-busy","waiting-executor"],unreachable:["peer-binding-unavailable","recipient-missing","recipient-remote",
      "inbox-workspace-mismatch","workspace-unavailable","executor-unavailable"]};
  return value===null||keys(value,["total","limit","rows"])&&value.limit===20&&Number.isSafeInteger(value.total)&&value.total>=0&&
    Array.isArray(value.rows)&&value.rows.length===Math.min(value.total,20)&&new Set(value.rows.map(r=>r?.id)).size===value.rows.length&&
    value.rows.every(r=>keys(r,["id","sourceKind","sourceName","created","delivery","reasonCode"])&&
      typeof r.id==="string"&&r.id.length>0&&r.id.length<=160&&["local","peer"].includes(r.sourceKind)&&
      typeof r.sourceName==="string"&&r.sourceName.length<=80&&Number.isSafeInteger(r.created)&&r.created>=0&&
      Object.hasOwn(reasons,r.delivery)&&reasons[r.delivery].includes(r.reasonCode));
}
function remoteQueueOrder(q){
  const read=q.op==="remotePrimaryQueueMutationReceipt",binding=q.binding;
  const before=()=>{
    const policy=expectedCurrentServer(q);
    if(!q.expectedServer||!policy.pin||!policy.required||!binding||q.root!==binding.root)
      throw Error("Verified matching Server pin required for queue ordering");
    return policy.pin;
  };
  let pin;
  try{pin=before();}catch(error){throw Error("REMOTE_REJECTED: "+error.message);}
  const action=read?q.action:q.op==="remotePrimaryQueueEdit"?"edit":q.op==="remotePrimaryQueueDelete"?"delete":undefined,change=action!==undefined,edit=action==="edit";
  if((!read&&q.action!==undefined&&q.action!==action)||(change&&!["edit","delete"].includes(action))||(edit&&(typeof q.body!=="string"||!q.body.trim()||Buffer.byteLength(q.body)>16384)))
    throw Error("REMOTE_REJECTED: Invalid queue mutation intent");
  const data={binding:{nodeId:binding.nodeId,root:binding.root,repoRoot:binding.repoRoot,base:binding.base,branch:binding.branch},
    id:q.primaryId,botId:q.botId,key:q.requestKey,expectedRevision:q.expectedRevision,queueId:q.queueId,
    ...(change?{action,...(edit?{bodyDigest:require("node:crypto").createHash("sha256").update(q.body).digest("hex"),...(!read?{body:q.body}:{})}:{})}:{anchorId:q.anchorId,position:q.position})};
  if(![data.id,data.botId,data.key,data.queueId,...(!change?[data.anchorId]:[])].every(v=>typeof v==="string"&&v.length>0&&v.length<=160)||
     !Number.isSafeInteger(data.expectedRevision)||data.expectedRevision<0||(!change&&!["before","after"].includes(data.position)))
    throw Error("REMOTE_REJECTED: Invalid queue mutation intent");
  return require("./remote-channel.cjs").request(pin,read?"primary.queueMutationReceipt":edit?"primary.queueEdit":change?"primary.queueDelete":"primary.queueMove",data).then(value=>{
    before(); // do not accept an acknowledgement from an obsolete pin/mode
    if(read&&value===null)return null;
    const expected={sessionId:data.id,botId:data.botId,nodeId:binding.nodeId,root:binding.root,key:data.key,
      expectedRevision:data.expectedRevision,queueId:data.queueId,...(change?{action,...(edit?{bodyDigest:data.bodyDigest}:{})}:{anchorId:data.anchorId,position:data.position})};
    if(!value||Object.entries(expected).some(([k,v])=>value[k]!==v)||
       !value.binding||Object.keys(data.binding).some(k=>value.binding[k]!==data.binding[k])||
       !Number.isSafeInteger(value.resultRevision)||value.resultRevision!==data.expectedRevision+(edit?2:1)||Object.hasOwn(value,"body")||!Array.isArray(value.orderIds)||value.orderIds.length>32||
       !value.orderIds.every(v=>typeof v==="string"&&v.length>0&&v.length<=160)||
       new Set(value.orderIds).size!==value.orderIds.length)throw Error("Remote queue mutation acknowledgement mismatch");
    const member=id=>value.orderIds.includes(id);
    if(change?(member(data.queueId)||(edit?typeof value.replacementId!=="string"||!member(value.replacementId)||value.replacementKey!=="ssh-replacement:"+data.key.slice("ssh-change:".length):Object.hasOwn(value,"replacementId")||Object.hasOwn(value,"replacementKey"))):!member(data.queueId)||!member(data.anchorId))
      throw Error("Remote queue mutation membership mismatch");
    return value;
  }).catch(error=>{throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);});
}
function remoteConflictClosure(q){
  const read=q.op==="remotePrimaryQueueConflictReceipt",binding=q.binding;
  const before=()=>{
    const policy=expectedCurrentServer(q);
    if(!q.expectedServer||!policy.pin||!policy.required||!binding||q.root!==binding.root)
      throw Error("Verified matching Server pin required for provider conflict closure");
    return policy.pin;
  };
  let pin;
  try{pin=before();}catch(error){throw Error("REMOTE_REJECTED: "+error.message);}
  const data={binding:{nodeId:binding.nodeId,root:binding.root,repoRoot:binding.repoRoot,base:binding.base,branch:binding.branch},
    id:q.primaryId,botId:q.botId,key:q.requestKey,expectedRevision:q.expectedRevision,queueId:q.queueId,taskId:q.taskId,
    terminalSeq:q.terminalSeq,acknowledgedUnknown:q.acknowledgedUnknown};
  if(![data.id,data.botId,data.key,data.queueId,data.taskId].every(v=>typeof v==="string"&&v.length>0&&v.length<=160)||
     !/^ssh-conflict:[a-zA-Z0-9_.-]{1,120}$/.test(data.key)||!Number.isSafeInteger(data.expectedRevision)||data.expectedRevision<0||
     !Number.isSafeInteger(data.terminalSeq)||data.terminalSeq<1||data.acknowledgedUnknown!==true)
    throw Error("REMOTE_REJECTED: Invalid explicit provider conflict reconciliation intent");
  return require("./remote-channel.cjs").request(pin,read?"primary.queueConflictReceipt":"primary.queueConflictClose",data).then(value=>{
    before();if(read&&value===null)return null;
    const expected={action:"closeProviderConflict",sessionId:data.id,botId:data.botId,nodeId:binding.nodeId,root:binding.root,key:data.key,
      expectedRevision:data.expectedRevision,queueId:data.queueId,taskId:data.taskId,terminalSeq:data.terminalSeq,acknowledgedUnknown:true,
      resultRevision:data.expectedRevision+2,state:"failed",originalResult:"unknown",paused:true};
    if(!value||Object.entries(expected).some(([k,v])=>value[k]!==v)||!value.binding||
      Object.keys(data.binding).some(k=>value.binding[k]!==data.binding[k])||Object.keys(value).length!==Object.keys(expected).length+1)
      throw Error("Remote provider conflict acknowledgement mismatch");
    return value;
  }).catch(error=>{throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);});
}
function request(q) {
  if(Object.hasOwn(q,"expectedServer")&&!["remoteServerStatus","remotePrimaryCatalog","remotePrimaryOverview","remotePrimaryHistory","remotePrimaryInboxSettings","remotePrimaryInboxChange","remotePrimaryInboxReceipt","remotePrimaryIncomingReview","remotePrimaryIncomingDismiss","remotePrimaryIncomingDismissReceipt","remoteBotCreate","remoteBotCreateReceipt","remoteBotProfile","remoteBotProfileChange","remoteBotProfileReceipt","remotePrimaryView","remotePeerOutbox","remotePeerGet","remoteMaintenanceCandidateStatus","remoteTaskStateHistory","remotePrimaryQueueMove","remotePrimaryQueueEdit","remotePrimaryQueueDelete","remotePrimaryQueueMutationReceipt","remotePrimaryQueueConflictClose","remotePrimaryQueueConflictReceipt"].includes(q.op))
    throw Error("Expected Server pin is restricted to recovery reads");
  if(q.op?.startsWith("engine."))return require("./engine-manager.cjs").request(q,command);
  if(q.op==="remotePrimaryOverview")return remotePrimaryOverview(q);
  if(["remoteBotCreate","remoteBotCreateReceipt"].includes(q.op))return remoteBotCreate(q);
  if(["remoteBotProfile","remoteBotProfileChange","remoteBotProfileReceipt"].includes(q.op))return remoteBotProfile(q);
  if(["remotePrimaryInboxSettings","remotePrimaryInboxChange","remotePrimaryInboxReceipt"].includes(q.op))return remoteInboxConfiguration(q);
  if(q.op==="remoteTaskStateHistory")return remoteTaskHistory(q);
  if(q.op==="remotePrimaryHistory")return remoteConversationHistory(q);
  if(["remotePrimaryIncomingReview","remotePrimaryIncomingDismiss","remotePrimaryIncomingDismissReceipt"].includes(q.op))return remoteIncomingDismiss(q);
  if(["remotePrimaryQueueConflictClose","remotePrimaryQueueConflictReceipt"].includes(q.op))return remoteConflictClosure(q);
  if(["remotePrimaryQueueMove","remotePrimaryQueueEdit","remotePrimaryQueueDelete","remotePrimaryQueueMutationReceipt"].includes(q.op))return remoteQueueOrder(q);
  if(Object.hasOwn(maintenanceOps,q.op))return remoteMaintenanceOwner(q);
  if (["remoteServerStatus","remoteServerUpgradeStatus","remoteServerTrust","remoteServerInstall","remoteServerUpgrade","remoteServerPreviousEnable","remoteServerPreviousDisable","remoteServerResetUnpaired"].includes(q.op))return setupServer(q);
  if (q.op === "service" && q.method === "extension.probe")
    return require("./extensions.cjs").probe(q.data,require("./service.cjs").service);
  if (q.op === "service" && ["diagnostics.summary","diagnostics.read"].includes(q.method))
    return require("./diagnostics.cjs").summary(q.data,require("./service.cjs").service,q.method);
  if (q.op === "service" && q.method === "daemon.refresh") {
    if (q.target || q.data?.target || ["UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME","UWA_BOT_TOKEN"].some(key=>Object.hasOwn(process.env,key)))
      throw Error("只有本机所有者可以更新本地服务");
    return require("./daemon-client.cjs").ensure().then(()=>true);
  }
  if (q.op === "service" && q.method?.startsWith("schedule.")) {
    const {service}=require("./service.cjs");
    if (q.method==="schedule.wake") {
      return service("schedule.active") ? require("./daemon-client.cjs").ensure().then(()=>true) : false;
    }
    if (["schedule.create","schedule.resume","schedule.run","schedule.update"].includes(q.method))
      return require("./daemon-client.cjs").ensure().then(()=>service(q.method,q.data));
  }
  if (q.op === "service") return require("./service.cjs").service(q.method, q.data);
  if (Object.hasOwn(remotePeerOps,q.op)) return remotePeer(q);
  const primaryOps={remotePrimaryCatalog:"catalog",remoteTaskCreate:"task-create",remotePrimaryView:"view",remotePrimaryEnqueue:"enqueue",
    remotePrimaryWithdraw:"withdraw",remotePrimaryStop:"stop",remotePrimaryResume:"resume"};
  if (Object.hasOwn(primaryOps,q.op)) {
    const binding=q.binding,verb=primaryOps[q.op];
    if(!q.target || !binding || q.root!==binding.root || !binding.nodeId || !binding.repoRoot ||
       !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(binding.base||""))
      throw Error("Verified committed SSH workspace required; reconnect before remote primary operation");
    if(verb!=="catalog" && (typeof q.primaryId!=="string"||typeof q.botId!=="string"))
      throw Error("Observed remote Bot and primary identity required");
    const args=verb==="catalog"?["session","catalog"]:["session",verb,q.primaryId,"--bot="+q.botId];
    args.push("--binding-json="+JSON.stringify(binding));
    if(verb==="task-create")args.push("--key="+q.requestKey);
    if(verb==="enqueue")args.push("--body="+q.body,"--key="+q.requestKey);
    if(["withdraw","stop"].includes(verb))args.push("--queue-id="+q.queueId);
    async function transport(){
      let policy;
      try{policy=expectedCurrentServer(q);}catch(error){error.known=true;throw error;}
      const pin=policy.pin;
      if(!pin){
        if(policy.required)throw Object.assign(Error("Previously paired Uwa Server requires independent key verification; legacy transport disabled"),{known:true});
        return require("./remote-daemon.cjs").remoteRpc(q.target,q.port,args,binding.nodeId);
      }
      const methods={catalog:"primary.desktopCatalog",view:"primary.desktopView","task-create":"primary.desktopTaskCreate",
        enqueue:"primary.queueEnqueue",withdraw:"primary.queueWithdraw",stop:"primary.queueStop",resume:"primary.queueResume"};
      const data={binding:{nodeId:binding.nodeId,root:binding.root,repoRoot:binding.repoRoot,base:binding.base,branch:binding.branch}};
      if(verb!=="catalog"){data.id=q.primaryId;data.botId=q.botId;}
      if(verb==="enqueue"||verb==="task-create")data.key=q.requestKey;
      if(verb==="enqueue")data.body=q.body;
      if(verb==="withdraw"||verb==="stop")data.queueId=q.queueId;
      const channel=require("./remote-channel.cjs");
      const result=await (previousMode(q,pin)?channel.requestKnownPredecessor(pin,methods[verb],data):channel.request(pin,methods[verb],data));
      return {nodeId:binding.nodeId,result};
    }
    return transport().then(response=>{
      const view=response.result;
      if(response.nodeId!==binding.nodeId)throw Error("Remote primary node identity mismatch");
      if(["catalog","view"].includes(verb)){
        if(Object.hasOwn(q,"expectedServer"))expectedCurrentServer(q);
        if(!view?.binding||["nodeId","root","repoRoot","base","branch"].some(field=>view.binding[field]!==binding[field]) ||
          (verb==="view" && (view.id!==q.primaryId||view.botId!==q.botId)))
          throw Error("Remote primary identity mismatch");
        if(verb==="view"){
          if(Object.hasOwn(q,"expectedServer")){
            if(!Object.hasOwn(view,"incomingQueue")||!validIncomingQueue(view.incomingQueue)||
               (view.kind==="task"?view.incomingQueue!==null:view.incomingQueue===null))
              throw Error("Remote primary incoming queue evidence mismatch");
            if(!Number.isSafeInteger(view.queueRevision)||view.queueRevision<0||view.queueChanges!==true||
              view.queueConflictClosure!==(view.kind!=="task")||!Array.isArray(view.queue)||
              view.queue.some(r=>!Object.hasOwn(r,"providerConflict")||(r.providerConflict!==null&&
                (r.state!=="unknown"||r.taskId!==r.providerConflict?.taskId||typeof r.taskId!=="string"||
                 !Number.isSafeInteger(r.providerConflict?.terminalSeq)||r.providerConflict.terminalSeq<1||Object.keys(r.providerConflict).length!==2))))
              throw Error("Remote primary queue revision or provider conflict evidence mismatch");
            if(!Array.isArray(view.turns)||view.turns.some(t=>(Object.hasOwn(t,"providerConflictClosed")||Object.hasOwn(t,"originalResult"))&&
              (t.state!=="failed"||t.providerConflictClosed!==true||t.originalResult!=="unknown")))
              throw Error("Remote provider closure history evidence mismatch");
            if(!Array.isArray(view.messages)||view.messages.some(m=>Object.hasOwn(m,"ownerDismissed")&&
              (m.ownerDismissed!==true||m.state!=="failed"||m.taskId!==null||m.error!=="Owner dismissed without execution")))
              throw Error("Remote incoming owner rejection history evidence mismatch");
          }else {delete view.incomingQueue;delete view.queueRevision;delete view.queueChanges;delete view.queueConflictClosure;
            if(Array.isArray(view.queue))for(const row of view.queue)delete row.providerConflict;
            if(Array.isArray(view.turns))for(const turn of view.turns){delete turn.providerConflictClosed;delete turn.originalResult;}
            if(Array.isArray(view.messages))for(const m of view.messages)delete m.ownerDismissed;} // old/unverified clients cannot infer capabilities.
        }
      }else if(verb==="task-create"){
        if(view?.primaryId!==q.primaryId||view.botId!==q.botId||view.nodeId!==binding.nodeId||
          view.root!==binding.root||view.requestKey!==q.requestKey||typeof view.id!=="string"||
          !view.binding||["nodeId","root","repoRoot","base","branch"].some(field=>view.binding[field]!==binding[field])||!["created","rejected"].includes(view.state))
          throw Error("Remote task creation acknowledgement mismatch");
      }else if(verb==="resume"){
        if(view?.id!==q.primaryId||!view.resumed)throw Error("Remote primary resume acknowledgement mismatch");
      }else if(view?.sessionId!==q.primaryId||view.botId!==q.botId||view.nodeId!==binding.nodeId||view.root!==binding.root||
        (verb==="enqueue"&&view.requestKey!==q.requestKey)||(verb!=="enqueue"&&view.id!==q.queueId))
        throw Error("Remote primary queue acknowledgement mismatch");
      return view;
    }).catch(error=>{
      // IPC serialization preserves the error message, not arbitrary fields.
      // Only a definite remote rejection permits the sender to abandon intent.
      if(!["catalog","view"].includes(verb))throw Error((error.known&&!error.uncertain?"REMOTE_REJECTED: ":"REMOTE_UNCONFIRMED: ")+error.message);
      if(Object.hasOwn(q,"expectedServer"))throw Error((recoveryTransient(error)?"SSH_RECOVERY_TRANSIENT: ":"SSH_RECOVERY_STOP: ")+String(error.message||error));
      throw error;
    });
  }
  if (q.op === "opencodeModels") {
    const [bin, args] = command(q, true, ["opencode", "models"]);
    if (q.target) args[args.indexOf("-tt")] = "-T";
    return new Promise((resolve, reject) => {
      execFile(
        bin,
        args,
        {
          cwd: q.target ? undefined : q.root,
          windowsHide: true,
          timeout: 30000,
          maxBuffer: 2 * 1024 * 1024,
          env: { ...process.env, NO_COLOR: "1" },
        },
        (err, out) => {
          if (err) return reject(Error("无法读取 OpenCode 模型列表"));
          const ids = out
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => /^[\w.-]+\/[^\s/]+(?:\/[^\s/]+)*$/.test(line));
          resolve([...new Set(ids)].sort());
        },
      );
    });
  }
  if (!q.target) return local(q);
  const scope=searchScope(q);
  if(q.op==="cancelSearch"){
    if(scope)remoteSearches.get(scope)?.();
    return true;
  }
  return new Promise((resolve, reject) => {
    const [bin, args] = command(q);
    if(scope)remoteSearches.get(scope)?.();
    let cancelled=false;
    const cancel=()=>{
      cancelled=true;
      remoteSearches.delete(scope);
      proc.kill();
      resolve(q.op==="search"?[]:{files:[],truncated:false});
    };
    const proc = execFile(
      bin,
      args,
      { timeout: 35000, maxBuffer: 16000000, windowsHide: true },
      (err, out, stderr) => {
        if(cancelled)return;
        if(scope && remoteSearches.get(scope)===cancel)remoteSearches.delete(scope);
        if (err) return reject(Error(stderr || err.code));
        try {
          resolve(JSON.parse(out));
        } catch {
          reject(Error("无法解析远端输出，请检查 shell 启动脚本"));
        }
      },
    );
    if(scope)remoteSearches.set(scope,cancel);
    proc.stdin.on("error", () => {});
    proc.stdin.end(JSON.stringify(q));
  });
}
function launch(q, output) {
  if (q.agent && !agents.includes(q.agent)) throw Error("未知工具");
  const prompt = q.prompt?.startsWith("-") ? " " + q.prompt : q.prompt;
  const flags = { gemini: ["-i"], opencode: ["--prompt"] };
  const args = q.agent
    ? [q.agent, ...(prompt ? [...(flags[q.agent] || []), prompt] : [])]
    : ["bash", "-l"];
  const [bin, argv] = command(q, true, args, !!(q.verify || q.forward));
  if (q.verify && q.target) {
    argv[argv.indexOf("-oStrictHostKeyChecking=yes")] =
      "-oStrictHostKeyChecking=ask";
    argv[argv.indexOf("-oBatchMode=yes")] = "-oBatchMode=no";
    argv[argv.length - 1] = "echo 'SSH OK'";
  }
  if (q.forward) {
    const { local, remote } = q.forward;
    if (
      !q.target ||
      ![local, remote].every((n) => /^[1-9]\d{0,4}$/.test(n) && +n <= 65535)
    )
      throw Error("端口无效");
    argv.splice(argv.indexOf("-oClearAllForwardings=yes"), 1);
    argv.splice(
      argv.indexOf("-tt"),
      4,
      "-N",
      "-T",
      "-oExitOnForwardFailure=yes",
      "-L",
      "127.0.0.1:" + local + ":127.0.0.1:" + remote,
      "--",
      q.target,
    );
    output(
      "正在建立转发 127.0.0.1:" +
        local +
        " → " +
        q.target +
        ":" +
        remote +
        "\r\n保持此会话打开，关闭时停止转发。\r\n",
    );
  }
  return spawnTerminal(bin, argv, {
    name: "xterm-256color",
    cwd: q.target ? require("os").homedir() : q.root,
    cols: q.cols,
    rows: q.rows,
    env: { ...process.env, TERM: "xterm-256color" },
  });
}
// node-pty 1.1 leaves the input pipe and ConPTY reader worker alive after a
// normal exit on Windows. Dispose them after its final output has drained.
// During the drain interval exitCode is set but onExit hasn't fired yet.
function spawnTerminal(bin, argv, options) {
  // The bundled ConPTY pairs its input pipe and process lifetime. The older
  // system path asks a helper to attach to a console it has already closed.
  const pty = require("node-pty").spawn(bin, argv,
    process.platform==="win32" ? {useConptyDll:true,...options} : options);
  const agent = process.platform === "win32" && pty._agent;
  if (!agent) return pty;
  let stopped = false, pendingSize, ready = false;
  const ended = () => stopped || agent.exitCode !== undefined;
  agent.inSocket?.on("error", error => {
    if (!ended() && error.code !== "EPIPE") console.error("Terminal input:", error.message);
  });
  pty.onExit(() => {
    stopped = true;
    agent.inSocket?.destroy();
    agent._conoutSocketWorker?.dispose();
  });
  // node-pty defers resizes until its first data event. A short-lived
  // command can exit in the meantime, throwing inside its deferred callback.
  const first = pty.onData(() => {
    first.dispose();
    queueMicrotask(() => {
      ready = true;
      if (pendingSize && !ended()) pty.resize(...pendingSize);
      pendingSize = undefined;
    });
  });
  return {
    onData: pty.onData,
    onExit: pty.onExit,
    write(data) { if (!ended()) pty.write(data); },
    resize(cols, rows) {
      if (ended() || !Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) return;
      if (ready) pty.resize(cols, rows);
      else pendingSize = [cols, rows];
    },
    kill() {
      if (ended()) return;
      stopped = true;
      pty.kill();
    },
  };
}
module.exports = { request, launch, command, spawnTerminal };
