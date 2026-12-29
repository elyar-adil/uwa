// Persistent, owner-authorized SSH stdio channel into the installed Uwa
// server runtime. No public listener; resident daemon keeps running when
// this short-lived transport closes. No application payload before proof.
const fs=require("node:fs"),path=require("node:path");
const {spawn}=require("node:child_process"),{randomBytes,randomUUID,generateKeyPairSync}=require("node:crypto");
const identity=require("./server-identity.cjs");
const {service}=require("./service.cjs");
const MAX_LINE=1024*1024,MAX_PENDING=32,MAX_CHANNELS=8,IDLE_MS=60000;
const HANDSHAKE_MS=20000,REQUEST_MS=15000;
const pool=new Map(),stats={opens:0,proofs:0,requests:0};
const known=(message,transport=false)=>Object.assign(Error(message),{known:true,transport});
const uncertain=message=>Object.assign(Error(message),{uncertain:true,transport:true});
function lines(stream,receive,fail){
  let buffer="",closed=false;
  stream.setEncoding("utf8");
  stream.on("data",chunk=>{
    if(closed)return;
    buffer+=chunk;
    let i;
    try{
      while((i=buffer.indexOf("\n"))>=0){
        const line=buffer.slice(0,i);buffer=buffer.slice(i+1);
        if(Buffer.byteLength(line)>MAX_LINE)throw Error("Server channel frame too large");
        receive(JSON.parse(line));
        if(closed)return;
      }
      if(Buffer.byteLength(buffer)>MAX_LINE)throw Error("Server channel frame too large");
    }catch(error){closed=true;fail(error);}
  });
  stream.on("end",()=>{if(!closed&&buffer.length){closed=true;fail(Error("Truncated server channel frame"));}});
  stream.on("error",error=>{if(!closed){closed=true;fail(error);}});
  return ()=>{closed=true;buffer="";};
}
function statusCompatible(runtime,status){
  if(!status||status.runtime!==runtime)throw Error("Installed server and resident daemon runtime versions do not match; reconcile before restart");
  return status;
}
async function liveStatus(runtime){
  return statusCompatible(runtime,await require("./daemon-client.cjs").request("status"));
}
const object=x=>x&&typeof x==="object"&&!Array.isArray(x);
function select(data,fields){
  if(!object(data)||Object.keys(data).some(k=>!fields.includes(k)))throw Error("Invalid typed server request fields");
  return data;
}
function scoped(data,expected,fields){
  select(data,["binding",...fields]);
  if(!object(data.binding)||Object.keys(data.binding).some(k=>!["nodeId","root","repoRoot","base","branch"].includes(k))||
      data.binding.nodeId!==expected)throw Error("Server request requires exact pinned workspace binding");
  return data;
}
const PRIMARY_FIELDS={
  "primary.desktopCatalog":[],
  "primary.desktopOverview":[],
  "primary.desktopView":["id","botId"],
  "primary.desktopTaskCreate":["id","botId","key"],
  "primary.queueEnqueue":["id","botId","key","body"],
  "primary.queueWithdraw":["id","botId","queueId"],
  "primary.queueStop":["id","botId","queueId"],
  "primary.queueResume":["id","botId"],
};
const PEER_FIELDS={
  "peer.desktopRoutes":[],
  "peer.desktopGet":["id"],
  "peer.desktopOutbox":["routeId","before"],
  "peer.desktopOffer":["route","key"],
  "peer.desktopAuthorize":["route"],
  "peer.desktopActivate":["route","fingerprint"],
  "peer.desktopRevoke":["id"]
};
async function dispatch(method,data,node,runtime,channelFingerprint){
  if(!identity.CAPABILITIES.includes(method))throw Error("Server operation not allowed");
  service("bot.whoami",{},{expectedNode:node});
  if(require("./remote-daemon.cjs").runtimeFingerprint()!==runtime)
    throw Error("Installed server runtime changed during the verified channel; reconnect");
  const live=await liveStatus(runtime);
  if(method==="server.status"){
    select(data,[]);
    const gate=service("maintenance.peek",{},{maintenanceOwner:true,expectedNode:node});
    return {nodeId:node,runtime,active:live.active,daemon:"running",admissionSealed:gate.admissionSealed,
      maintenanceEpoch:gate.admissionSealed?gate.epoch.id:null,upgradeSupported:false};
  }
  if(method==="maintenance.candidateStage"||method==="maintenance.candidateStatus"){
    const fields=["nodeId","runtime","serverFingerprint","epochId",...(method==="maintenance.candidateStage"?["key","sourceRevision","candidateRuntime","manifest","files"]:[])];
    select(data,fields);
    if(data.nodeId!==node||data.runtime!==runtime||data.serverFingerprint!==channelFingerprint)
      throw Error("Exact same-session candidate node/runtime/Server fingerprint required");
    return service(method,data,{maintenanceOwner:true,expectedNode:node,channelFingerprint});
  }
  if(method==="maintenance.status"||method==="maintenance.seal"||method==="maintenance.release"||method==="maintenance.providerGroupRecheck"){
    // Only this already-authenticated current-runtime channel can invoke a
    // remote owner admission command. Never expose runtime replacement.
    const fields=method==="maintenance.status"?[]:method==="maintenance.seal"?["nodeId","runtime","key","expectedLastEpoch"]:method==="maintenance.release"?["nodeId","runtime","id"]:["nodeId","runtime"];
    select(data,fields);
    if(method!=="maintenance.status"&&(data.nodeId!==node||data.runtime!==runtime))
      throw Error("Exact verified maintenance node and runtime required");
    if(method==="maintenance.seal"&&(!Object.hasOwn(data,"expectedLastEpoch")||
       (data.expectedLastEpoch!==null&&!/^[a-f0-9-]{36}$/.test(data.expectedLastEpoch))))
      throw Error("Exact observed maintenance epoch required");
    return service(method,data,{maintenanceOwner:true,expectedNode:node});
  }
  if(method==="node.info"||method==="workspace.inspect"){
    select(data,method==="node.info"?[]:["root"]);
    const value=method==="node.info"?require("./nodes.cjs").nodeInfo():require("./nodes.cjs").workspaceInfo(data.root);
    if(value.nodeId!==node)throw Error("Remote server node identity changed");
    return value;
  }
  if(method==="peer.delivery"||method==="peer.deliveryReceipt"){
    // The recipient owner has authorized the sealed route independently.
    // Envelope authentication/receipt lookup checks the exact destination
    // node, root, Git revision, primary ID and signed durable message key.
    const receipt=method==="peer.deliveryReceipt";
    select(data,receipt?["id","routeId"]:["packet"]);
    if(receipt?typeof data.id!=="string"||typeof data.routeId!=="string":!object(data.packet))
      throw Error("Invalid typed peer transport request");
    return service(receipt?"peer.receipt":"peer.deliver",data,{expectedNode:node});
  }
  if(Object.hasOwn(PEER_FIELDS,method)){
    const fields=PEER_FIELDS[method],q=scoped(data,node,fields);
    if(fields.some(k=>k==="route"?(!object(q[k])):(typeof q[k]!=="string"||!q[k])))
      throw Error("Missing typed scoped peer request field");
    // Actual workspace/route identity and owner authorization are repeated
    // inside the SQLite transaction. Never expose peer.send or raw admin.
    return service(method,q,{expectedNode:node});
  }
  if(method==="primary.desktopHistory"){
    const q=scoped(data,node,["id","botId","before"]);
    if(![q.id,q.botId].every(k=>typeof k==="string"&&k.length>0&&k.length<=160)||
       !identity.validHistoryBefore(q.before,identity.historyScope(q.binding,q.botId,q.id)))
      throw Error("Invalid typed scoped conversation history cursor");
    return service(method,q,{expectedNode:node,conversationHistoryOwner:true});
  }
  if(["primary.desktopInboxSettings","primary.desktopInboxChange","primary.desktopInboxReceipt"].includes(method)){
    const read=method==="primary.desktopInboxSettings",q=scoped(data,node,["id","botId",...(!read?["key","action","expectedRevision","expectedPending","confirmed"]:[])]);
    if(![q.id,q.botId].every(v=>typeof v==="string"&&v.length>0&&v.length<=160)||
       (!read&&(!/^ssh-inbox:[a-zA-Z0-9_.-]{1,120}$/.test(q.key||"")||!["enable","pause"].includes(q.action)||
       !Number.isSafeInteger(q.expectedRevision)||q.expectedRevision<0||!Number.isSafeInteger(q.expectedPending)||q.expectedPending<0||q.confirmed!==true)))
      throw Error("Explicit typed scoped inbox configuration required");
    return service(method,q,{expectedNode:node,inboxSettingsOwner:true});
  }
  if(["primary.desktopIncomingReview","primary.desktopIncomingDismiss","primary.desktopIncomingDismissReceipt"].includes(method)){
    const review=method==="primary.desktopIncomingReview",q=scoped(data,node,["id","botId","messageId",...(!review?["key","expectedUpdated","confirmed"]:[])]);
    if(![q.id,q.botId,q.messageId].every(v=>typeof v==="string"&&v.length>0&&v.length<=160)||
       (!review&&(!/^ssh-incoming-dismiss:[a-zA-Z0-9_.-]{1,120}$/.test(q.key||"")||
       !Number.isSafeInteger(q.expectedUpdated)||q.expectedUpdated<0||q.confirmed!==true)))
      throw Error("Explicit typed scoped incoming rejection required");
    return service(method,q,{expectedNode:node,incomingDismissOwner:true});
  }
  if(["primary.desktopBotCreate","primary.desktopBotCreateReceipt"].includes(method)){
    const q=scoped(data,node,["key","name","agent","role","confirmed"]);
    if(!identity.validRemoteBotCreate(q))throw Error("Explicit typed remote Bot creation required");
    return service(method,q,{expectedNode:node,remoteBotCreateOwner:true});
  }
  if(["primary.desktopBotProfile","primary.desktopBotProfileChange","primary.desktopBotProfileReceipt"].includes(method)){
    const read=method==="primary.desktopBotProfile",q=scoped(data,node,["id","botId",...(!read?["key","revision","name","role","confirmed"]:[])]);
    if(!identity.validRemoteBotProfile(q,read))throw Error("Explicit typed remote Bot profile required");
    return service(method,q,{expectedNode:node,remoteBotProfileOwner:true});
  }
  if(method==="primary.taskStateHistory"){
    const q=scoped(data,node,["sessionId","botId","taskId","before"]);
    if(!["sessionId","botId","taskId"].every(k=>typeof q[k]==="string"&&q[k].length>0&&q[k].length<=160)||
       (q.before!==null&&(!Number.isSafeInteger(q.before)||q.before<1)))
      throw Error("Invalid typed remote task history request");
    return service(method,q,{expectedNode:node});
  }
  if(["primary.queueConflictClose","primary.queueConflictReceipt"].includes(method)){
    const q=scoped(data,node,["id","botId","key","expectedRevision","queueId","taskId","terminalSeq","acknowledgedUnknown"]);
    if(![q.id,q.botId,q.key,q.queueId,q.taskId].every(v=>typeof v==="string"&&v.length>0&&v.length<=160)||
       !Number.isSafeInteger(q.expectedRevision)||q.expectedRevision<0||!Number.isSafeInteger(q.terminalSeq)||q.terminalSeq<1||q.acknowledgedUnknown!==true)
      throw Error("Invalid typed explicit provider conflict reconciliation");
    return service(method,q,{expectedNode:node,queueConflictOwner:true});
  }
  if(["primary.queueMove","primary.queueEdit","primary.queueDelete","primary.queueMutationReceipt"].includes(method)){
    const change=Object.hasOwn(data,"action"),edit=data.action==="edit",read=method==="primary.queueMutationReceipt";
    const q=scoped(data,node,["id","botId","key","expectedRevision","queueId",...(change?["action",...(edit?["bodyDigest",...(!read?["body"]:[])]:[])]:["anchorId","position"])]);
    if(![q.id,q.botId,q.key,q.queueId,...(!change?[q.anchorId]:[])].every(v=>typeof v==="string"&&v.length>0&&v.length<=160)||
       !Number.isSafeInteger(q.expectedRevision)||q.expectedRevision<0)throw Error("Invalid typed remote queue mutation request");
    return service(method,q,{expectedNode:node,queueOrderOwner:true});
  }
  const fields=PRIMARY_FIELDS[method],q=scoped(data,node,fields);
  if(fields.some(k=>typeof q[k]!=="string"||!q[k]))throw Error("Missing typed server request field");
  // The authoritative service repeats node/root/repository/branch/HEAD,
  // Bot and primary/task identity checks and durable key admission.
  return service(method,q,{expectedNode:node,...(method==="primary.desktopView"?{incomingQueueOwner:true}:method==="primary.desktopOverview"?{overviewOwner:true}:{})});
}
async function serve(clientNonce,clientPublicKey,leaseFD){
  const expected=process.env.UWA_EXPECTED_NODE,runtime=require("./remote-daemon.cjs").runtimeFingerprint();
  if(!expected||process.env.UWA_EXPECTED_RUNTIME!==runtime||!/^[a-f0-9]{64}$/.test(clientNonce||""))
    throw Error("Invalid remote server bootstrap challenge");
  const owner=service("bot.whoami",{},{expectedNode:expected});
  const live=await liveStatus(runtime);
  const transfer=leaseFD!==undefined;
  if(transfer&&(!Number.isSafeInteger(leaseFD)||leaseFD<3||live.active!==0))throw Error("Transfer requires a live idle daemon and inherited lease");
  const scope=transfer?{nodeId:owner.nodeId,runtime,serverFingerprint:process.env.UWA_TRANSFER_FINGERPRINT,generation:process.env.UWA_TRANSFER_GENERATION,epochId:process.env.UWA_TRANSFER_EPOCH}:null;
  const transferLease=actual=>{
    if(!scope||!Object.keys(scope).every(k=>actual[k]===scope[k]))throw Error("Transfer leased generation scope changed");
    return require("./remote-daemon.cjs").enrolledTransfer(scope,require("./service.cjs").serviceDir(),leaseFD);
  };
  const context={expectedNode:expected,maintenanceOwner:true,transferLease};
  identity.x25519Public(clientPublicKey);
  const ephemeral=generateKeyPairSync("x25519"),serverPublicKey=ephemeral.publicKey.export({format:"pem",type:"spki"});
  const challenge={clientNonce,clientPublicKey,serverPublicKey};
  const proof=transfer?service("maintenance.transferHandshake",{...scope,challenge},context):
    service("server.handshake",{nodeId:owner.nodeId,runtime,...challenge},{expectedNode:expected});
  const crypto=identity.channelCrypto(ephemeral.privateKey,clientPublicKey,proof.hello,"server");
  process.stdout.write(JSON.stringify(proof)+"\n");
  let closing=false,stopLines=()=>{},active=0;
  const seen=new Set();
  process.stdout.on("error",()=>{closing=true;stopLines();});
  const send=value=>{
    if(closing)return;
    if(Buffer.byteLength(JSON.stringify(value))>identity.MAX_CLEAR)
      value={id:value.id,error:"Server response exceeds bounded frame",uncertain:true};
    try{process.stdout.write(JSON.stringify(crypto.encode(value))+"\n");}catch{close();}
  };
  const close=()=>{closing=true;stopLines();process.stdin.destroy();process.exitCode=1;};
  stopLines=lines(process.stdin,frame=>{
    if(closing)return;
    let r;
    try{r=crypto.decode(frame);}catch{close();return;}
    if(!object(r)||Object.keys(r).some(k=>!["id","method","data"].includes(k))||
       typeof r.id!=="string"||!/^[a-f0-9-]{36}$/.test(r.id)||typeof r.method!=="string"||!object(r.data)){
      close();return;
    }
    if(seen.has(r.id)||seen.size>=identity.MAX_FRAMES||active>=MAX_PENDING){
      send({id:r.id,error:"Server channel request budget/duplicate ID; reconnect"});return;
    }
    seen.add(r.id);active++;
    // Each request completes independently, including a bounded local
    // daemon status check. Owner service transactions remain serialized.
    const invokeTransfer=async()=>{
      if(!identity.TRANSFER_CAPABILITIES.includes(r.method))throw Error("Transfer channel operation denied");
      if(require("./remote-daemon.cjs").runtimeFingerprint()!==runtime||(await liveStatus(runtime)).active!==0)
        throw Error("Active or changed transfer runtime");
      select(r.data,["nodeId","runtime","serverFingerprint","generation","epochId","payload"]);
      if(!Object.keys(scope).every(k=>r.data[k]===scope[k])||!object(r.data.payload))throw Error("Transfer scope mismatch");
      return service(r.method,r.data,context);
    };
    void (transfer?invokeTransfer():dispatch(r.method,r.data,owner.nodeId,runtime,proof.hello.serverFingerprint)).then(value=>send({id:r.id,value}))
      .catch(error=>send({id:r.id,error:String(error.message||error).slice(0,1000),...((error.maintenanceFence||error.uncertain)?{uncertain:true}:{})}))
      .finally(()=>{active--;});
  },close);
  process.stdin.on("end",()=>{closing=true;stopLines();});
}

function open(pin,key,predecessor=null,compatibility=false,frameBudget=identity.MAX_FRAMES,upgradeInspection=false,transfer=null){
  if(pool.size>=MAX_CHANNELS)throw known("Too many active remote server channels");
  const remote=require("./remote-daemon.cjs"),runtime=predecessor?.runtime||remote.runtimeFingerprint(),clientNonce=randomBytes(32).toString("hex");
  const ephemeral=generateKeyPairSync("x25519"),clientPublicKey=ephemeral.publicKey.export({format:"pem",type:"spki"});
  const script=fs.readFileSync(path.join(__dirname,"remote-bootstrap.py"),"utf8");
  const [bin,args]=require("./backend.cjs").command({target:pin.target,port:pin.port||null,root:"."},true,
    ["python3","-c",script,transfer?"--transfer-channel":"--channel"],true);
  args[args.indexOf("-tt")]="-T";
  const child=spawn(bin,args,{stdio:["pipe","pipe","pipe"],windowsHide:true});
  stats.opens++;
  const pending=new Map();
  let ready=false,closed=false,hello=null,crypto,idleTimer,handshake,stopLines=()=>{},resolveReady,rejectReady;
  let sent=0,drained=false,drainPromise,resolveDrain;
  const readyPromise=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
  // Avoid a process-level unhandled rejection if spawn fails before first await.
  readyPromise.catch(()=>{});
  function fail(error){
    if(closed)return;
    closed=true;clearTimeout(handshake);clearTimeout(idleTimer);stopLines();
    if(pool.get(key)===channel)pool.delete(key);
    if(!ready)rejectReady(error.known?error:known(error.message||"Server proof failed",!!error.transport));
    for(const [id,entry] of pending){clearTimeout(entry.timer);entry.reject(uncertain("Remote server request unconfirmed; reconcile the same durable ID/key"));}
    pending.clear();resolveDrain?.(drained);child.stdin.destroy();child.kill();
  }
  function idle(){
    clearTimeout(idleTimer);
    if(!pending.size){
      if(sent>=frameBudget){drained=true;resolveDrain?.(true);}
      idleTimer=setTimeout(()=>fail(known("Idle server channel closed",true)),IDLE_MS);idleTimer.unref();
    }
  }
  const channel={
    get closed(){return closed;},get proof(){return hello;},get active(){return pending.size;},
    get exhausted(){return sent>=frameBudget;},get idle(){return ready&&!closed&&!pending.size;},
    waitDrained(){
      if(closed)return Promise.resolve(drained);
      if(!pending.size){drained=true;return Promise.resolve(true);}
      // Every pending submitted request already has REQUEST_MS timeout. A
      // disconnect/timeout resolves this shared waiter false, without replay.
      return drainPromise||=new Promise(resolve=>{resolveDrain=resolve;});
    },
    close(){fail(known("Remote server channel closed",true));},
    async request(method,data){
      if(transfer){if(!identity.TRANSFER_CAPABILITIES.includes(method))throw known("Transfer channel operation denied");}
      else if(upgradeInspection){
        if(!predecessor||!upgradeInspectionReads.has(method)||!predecessor.capabilities.includes(method))
          throw known("Upgrade inspection channel is read-only");
      }else if(predecessor&&(!compatibility?(method!=="server.status"||Object.keys(data).length):!previousOps.has(method)))
        throw known("Known predecessor channel operation is outside explicit compatibility scope");
      await readyPromise;
      if(closed){
        if(drained&&sent>=frameBudget)throw beforeRollover();
        throw known("Verified server channel closed before request",true);
      }
      // Calls can race while waiting for proof. Check and reserve the frame
      // synchronously here, before encode/write: this error means no payload
      // was submitted for this call (including mutations).
      if(sent>=frameBudget)throw beforeRollover();
      if(pending.size>=MAX_PENDING)throw known("Too many pending remote server calls");
      const id=randomUUID(),clear={id,method,data};
      if(Buffer.byteLength(JSON.stringify(clear))>identity.MAX_CLEAR)throw known("Remote server request too large");
      sent++;
      let frame;
      try{frame=JSON.stringify(crypto.encode(clear));}catch(error){fail(known(error.message,true));throw known(error.message,true);}
      clearTimeout(idleTimer);stats.requests++;
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>fail(uncertain("Remote server request timed out; reconcile")),REQUEST_MS);
        pending.set(id,{resolve,reject,timer});
        child.stdin.write(frame+"\n",err=>{if(err)fail(uncertain("Remote server connection lost after submission"));});
      });
    }
  };
  // Drain remote diagnostics without logging application payloads or secrets.
  child.stderr.resume();
  child.on("error",()=>fail(known("SSH server channel unavailable",true)));
  child.on("exit",()=>fail(known("SSH server channel disconnected",true)));
  child.stdin.on("error",()=>fail(known("SSH server channel disconnected",true)));
  stopLines=lines(child.stdout,msg=>{
    if(!ready){
      if(msg.error){fail(known("Remote server handshake refused: "+String(msg.error).slice(0,600)));return;}
      try{
        hello=transfer?identity.verifyTransferHello(msg,pin,transfer,clientNonce,clientPublicKey):identity.verifyHello(msg,pin,runtime,clientNonce,clientPublicKey,predecessor?.capabilities);
        crypto=identity.channelCrypto(ephemeral.privateKey,hello.serverPublicKey,hello,"client");
      }catch(error){fail(known(error.message));return;}
      ready=true;stats.proofs++;clearTimeout(handshake);resolveReady(hello);idle();return;
    }
    try{msg=crypto.decode(msg);}catch(error){fail(uncertain(error.message));return;}
    const entry=pending.get(msg?.id);
    if(!entry){fail(uncertain("Unknown remote server response ID"));return;}
    pending.delete(msg.id);clearTimeout(entry.timer);
    if(msg.error)entry.reject(msg.uncertain?uncertain(String(msg.error)):known(String(msg.error).slice(0,1000)));
    else if(Object.hasOwn(msg,"value"))entry.resolve(msg.value);
    else entry.reject(uncertain("Invalid remote server response"));
    idle();
  },()=>fail(ready?uncertain("Invalid server channel response"):known("Invalid remote server handshake")));
  handshake=setTimeout(()=>fail(known("Server handshake timed out before any application request",true)),HANDSHAKE_MS);
  const greeting={method:"channel",manifest:predecessor?.manifest||remote.runtimeManifest(),expectedNode:pin.nodeId,clientNonce,clientPublicKey};
  if(transfer)Object.assign(greeting,{method:"transfer-channel",expectedFingerprint:transfer.serverFingerprint,expectedGeneration:transfer.generation,epochId:transfer.epochId});
  child.stdin.write(JSON.stringify(greeting)+"\n",err=>{if(err)fail(known("Server handshake unavailable",true));});
  pool.set(key,channel);
  return channel;
}
// Only a local pre-encode check can issue this sentinel. A response error
// from the remote server can never be promoted to "not submitted".
const beforeRollover=()=>Object.assign(known("Server channel frame budget reached before submission"),{beforeRollover:true,notSubmitted:true});
const drainFailed=()=>Object.assign(known("Previous server channel could not drain; new request was not submitted. Reconcile the original outstanding requests."),{notSubmitted:true});
async function retire(channel){
  if(!await channel.waitDrained())throw drainFailed();
  channel.close();
}
async function channelFor(pin,key,predecessor=null,compatibility=false,frameBudget=identity.MAX_FRAMES){
  // One pooled channel per exact pin/mode/budget, even while draining. New
  // callers cannot close a channel with submitted requests still pending.
  for(let attempt=0;attempt<MAX_CHANNELS;attempt++){
    const current=pool.get(key);
    if(current&&!current.closed){
      if(!current.exhausted)return current;
      await retire(current);
      continue;
    }
    if(pool.size>=MAX_CHANNELS){
      const idle=[...pool.values()].find(c=>c.idle);if(idle)idle.close();
    }
    return open(pin,key,predecessor,compatibility,frameBudget);
  }
  throw Object.assign(known("Server channel rollover capacity busy; new request was not submitted"),{notSubmitted:true});
}
async function throughChannel(get,method,data){
  let rolloverRetried=false,readRetried=false;
  for(;;){
    const ch=await get();
    try{return await ch.request(method,data);}
    catch(error){
      if(error.beforeRollover&&!rolloverRetried){
        // Another caller reserved the last frame first. This call has not
        // encoded or written a frame. Wait specifically for that old channel's
        // outcome before allowing one fresh same-pin pre-submission acquire.
        rolloverRetried=true;await retire(ch);continue;
      }
      // Preserve the existing one automatic read reconnect; submitted
      // mutations (even with a durable key) are never automatically replayed.
      if(identity.READS.includes(method)&&error.transport&&!readRetried){
        readRetried=true;ch.close();continue;
      }
      throw error;
    }
  }
}
// Explicit maintenance preflight, never used as a fallback by normal
// application calls. The exact prior runtime and complete capability list
// are checked by the pinned Ed25519 proof before the sole status read.
// No upgrade authorization is exposed; this does NOT prove quiescence.
async function probeKnownPredecessor(pin){
  if(!pin||typeof pin.fingerprint!=="string")throw known("Verified prior Server pin required");
  const predecessor=require("./remote-daemon.cjs").PRIOR_218;
  const key=JSON.stringify(["previous-proof",pin.target,pin.port||"",pin.nodeId,pin.fingerprint,randomUUID()]);
  const ch=open(pin,key,predecessor);
  try{
    const result=await ch.request("server.status",{});
    if(result?.nodeId!==pin.nodeId||result.runtime!==predecessor.runtime||result.daemon!=="running"||
       !Number.isSafeInteger(result.active)||result.active<0)throw known("Prior Server status identity mismatch");
    return {state:"verified-predecessor",nodeId:pin.nodeId,version:predecessor.version,runtime:result.runtime,
      active:result.active,upgradeSupported:false,quiescenceVerified:false};
  }finally{ch.close();}
}
// A separate, narrowly typed read-only upgrade inspection transport. The
// SSH digest observation is untrusted until an exact *local published*
// manifest and the independently pinned same-session Server key agree.
// Neither inspecting nor reading an inactive candidate authorizes a seal,
// promotion, restart, or any legacy application fallback.
const upgradeInspectionReads=new Set(["server.status","workspace.inspect","maintenance.status","maintenance.candidateStatus"]);
const maintenanceCountFields=["tasks","queues","messages","delegations","workers","peerOutbound","peerInbound","credentials","waiters","finalEvents"];
const upgradeCount=x=>Number.isSafeInteger(x)&&x>=0;
const upgradeId=x=>typeof x==="string"&&/^[a-f0-9-]{36}$/.test(x);
const upgradeHex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
async function probeUpgradeRuntime(pin,workspace=null){
  if(!pin||typeof pin.nodeId!=="string"||!upgradeHex(pin.fingerprint))
    throw known("Verified Server pin required for upgrade inspection");
  const remote=require("./remote-daemon.cjs");
  const unsupported={nodeId:pin.nodeId,upgradeSupported:false,quiescenceVerified:false};
  let observation;
  try{observation=await remote.inspectInstalledRuntime(pin.target,pin.port||null,pin.nodeId);}
  catch(error){
    // The low-level bounded exact-read operation still rejects unfamiliar
    // large bytes. Present that specific rejection as an unverified status;
    // do not proceed to a signed channel, or swallow node/file safety errors.
    if(error.known===true&&["Installed runtime does not match exact current sizes","Installed runtime does not match exact current manifest"].includes(error.message))
      return {...unsupported,state:"unverified",authenticated:false,reason:"unknown-large-runtime"};
    throw error;
  }
  const descriptor=observation.state==="observed"?remote.knownUpgradeRuntime(observation.runtime):null;
  if(!descriptor)return {...unsupported,state:"unverified",authenticated:false,
    reason:observation.state==="observed"?"unknown-runtime":observation.state};
  // Never open a general application channel using the observed digest.
  const key=JSON.stringify(["upgrade-inspection",pin.target,pin.port||"",pin.nodeId,pin.fingerprint,descriptor.runtime,randomUUID()]);
  const ch=open(pin,key,descriptor,false,identity.MAX_FRAMES,true);
  const base={...unsupported,state:"verified-older",authenticated:true,version:descriptor.version,runtime:descriptor.runtime,
    ...(descriptor.matchingVersions?{matchingVersions:[...descriptor.matchingVersions]}:{})};
  const exact=value=>value?.nodeId===pin.nodeId&&value.runtime===descriptor.runtime;
  try{
    const live=await ch.request("server.status",{});
    if(!exact(live)||live.daemon!=="running"||!upgradeCount(live.active))
      throw known("Upgrade inspection running runtime or node mismatch");
    const report={...base,active:live.active};
    // The separate signed, read-only inspection proves the selected worktree
    // base as well as the node before the desktop may offer a matching client.
    if(workspace){
      const observed=await ch.request("workspace.inspect",{root:workspace.root});
      if(observed?.nodeId!==pin.nodeId||observed.root!==workspace.root||observed.base!==workspace.base)
        throw known("Upgrade inspection workspace identity/base mismatch");
      report.workspaceVerified=true;
    }
    if(!descriptor.capabilities.includes("maintenance.status"))return {...report,reason:"legacy-no-maintenance-fence",
      admissionSealed:null,blockers:null,candidate:null};
    const maintenance=await ch.request("maintenance.status",{});
    if(!exact(maintenance)||maintenance.upgradeSupported!==false||maintenance.quiescenceVerified!==false||
       typeof maintenance.admissionSealed!=="boolean"||
       !object(maintenance.blockers)||Object.keys(maintenance.blockers).length!==maintenanceCountFields.length||
       maintenanceCountFields.some(k=>!upgradeCount(maintenance.blockers[k]))||
       (maintenance.admissionSealed?(!upgradeId(maintenance.epoch?.id)||maintenance.epoch?.nodeId!==pin.nodeId||
       maintenance.epoch.runtime!==descriptor.runtime||maintenance.epoch.state!=="sealed"||maintenance.state!=="sealed"):
       maintenance.epoch!==null||maintenance.state!=="open"))
      throw known("Upgrade inspection maintenance report mismatch");
    const blockers=Object.fromEntries(maintenanceCountFields.map(k=>[k,maintenance.blockers[k]]));
    const blocked=live.active>0||Object.values(blockers).some(v=>v!==0);
    const result={...report,admissionSealed:maintenance.admissionSealed,blockers,candidate:null,
      reason:blocked?"active-or-unconfirmed-work":"awaiting-process-barrier"};
    if(maintenance.admissionSealed&&!blocked&&descriptor.capabilities.includes("maintenance.candidateStatus")){
      const data={nodeId:pin.nodeId,runtime:descriptor.runtime,serverFingerprint:pin.fingerprint,epochId:maintenance.epoch.id};
      // Read an already existing, explicitly sealed inactive stage. Do not
      // create an epoch or candidate while the current protocol cannot switch.
      try{
        const candidate=await ch.request("maintenance.candidateStatus",data);
        if(!exact(candidate)||candidate.serverFingerprint!==pin.fingerprint||candidate.epochId!==data.epochId||
           candidate.upgradeSupported!==false||candidate.quiescenceVerified!==false||
           !["absent","validated-inactive"].includes(candidate.state)||
           (candidate.state==="validated-inactive"&&(!upgradeHex(candidate.candidateRuntime)||candidate.executed!==false||
           !object(candidate.manifest)||Object.keys(candidate.manifest).length!==Object.keys(descriptor.manifest).length||
           Object.keys(descriptor.manifest).some(k=>!upgradeHex(candidate.manifest[k]))||
           remote.runtimeFingerprint(candidate.manifest)!==candidate.candidateRuntime)))
          throw known("Inactive candidate scope or evidence mismatch");
        // A candidate read can race an explicit owner release. Never report
        // an inactive stage as belonging to a different or no-longer-live
        // epoch. It is still not a proof of OS/process quiescence.
        const afterwards=await ch.request("maintenance.status",{});
        if(!exact(afterwards)||afterwards.upgradeSupported!==false||afterwards.quiescenceVerified!==false||
           afterwards.admissionSealed!==true||afterwards.state!=="sealed"||afterwards.epoch?.id!==data.epochId||
           afterwards.epoch.nodeId!==pin.nodeId||afterwards.epoch.runtime!==descriptor.runtime||
           !object(afterwards.blockers)||Object.keys(afterwards.blockers).length!==maintenanceCountFields.length||
           maintenanceCountFields.some(k=>afterwards.blockers[k]!==0))
          return {...report,admissionSealed:null,blockers:null,candidate:{state:"unconfirmed"},reason:"maintenance-state-changed"};
        result.candidate={state:candidate.state,...(candidate.state==="validated-inactive"?{runtime:candidate.candidateRuntime}:{}),epochId:data.epochId};
        if(candidate.state==="validated-inactive")result.reason="inactive-stage-awaiting-process-barrier";
      }catch{result.admissionSealed=null;result.blockers=null;result.candidate={state:"unconfirmed"};result.reason="inactive-stage-unconfirmed";}
    }
    return result;
  }finally{ch.close();}
}
// Separate, explicitly selected desktop compatibility transport. Never
// negotiated by the normal channel or used by resident peer traffic.
const previousOps=new Set(["server.status","primary.desktopCatalog","primary.desktopView","primary.desktopTaskCreate","primary.queueEnqueue","primary.queueWithdraw","primary.queueStop","primary.queueResume"]);
// Internal requester factory permits a smaller frame budget for deterministic
// fixtures; it cannot raise the protocol's hard crypto limit or capability set.
function createRequester(frameBudget=identity.MAX_FRAMES){
  if(!Number.isSafeInteger(frameBudget)||frameBudget<1||frameBudget>identity.MAX_FRAMES)
    throw known("Invalid server channel frame budget");
  return {
    async request(pin,method,data={}){
      if(!pin||!identity.CAPABILITIES.includes(method))throw known("Verified server pin and typed operation required");
      const expected={...pin};
      const key=JSON.stringify([expected.target,expected.port||"",expected.nodeId,expected.fingerprint,frameBudget]);
      return throughChannel(()=>channelFor(expected,key,null,false,frameBudget),method,data);
    },
    async requestKnownPredecessor(pin,method,data={}){
      if(!pin||!previousOps.has(method))throw known("Exact verified predecessor and old primary operation required");
      const predecessor=require("./remote-daemon.cjs").PRIOR_218,expected={...pin};
      const key=JSON.stringify(["previous-explicit",expected.target,expected.port||"",expected.nodeId,expected.fingerprint,frameBudget]);
      return throughChannel(()=>channelFor(expected,key,predecessor,true,frameBudget),method,data);
    }
  };
}
const {request,requestKnownPredecessor}=createRequester();
function openTransfer(pin,scope){
  const runtime=require("./remote-daemon.cjs").runtimeFingerprint();
  if(!pin||!identity.transferScope(scope)||scope.nodeId!==pin.nodeId||scope.serverFingerprint!==pin.fingerprint||scope.runtime!==runtime)
    throw known("Exact current enrolled transfer identity required");
  const expected={...pin},s={...scope};
  const assertPin=()=>{
    const latest=service("server.lookup",{target:expected.target,port:expected.port,nodeId:expected.nodeId});
    if(!latest||!["nodeId","publicKey","fingerprint","created"].every(k=>latest[k]===expected[k]))throw known("Transfer owner pin changed");
  };
  assertPin();
  const channel=open(expected,JSON.stringify(["transfer",expected.target,expected.port||"",expected.fingerprint,s.generation,s.epochId,randomUUID()]),null,false,identity.MAX_FRAMES,false,s);
  return {async request(method,payload){
    assertPin();
    if(!identity.TRANSFER_CAPABILITIES.includes(method)||!object(payload))throw known("Invalid typed transfer operation");
    const result=await channel.request(method,{...s,payload});
    try{assertPin();}catch{channel.close();throw uncertain("Transfer pin changed; reconcile exact durable intent");}
    return result;
  },close:()=>channel.close()};
}
function closeAll(){for(const ch of [...pool.values()])ch.close();}
process.on("exit",closeAll);
if(require.main===module){
  if(!["--serve","--serve-transfer"].includes(process.argv[2]))process.exit(2);
  serve(process.argv[3],process.argv[4],process.argv[2]==="--serve-transfer"?Number(process.argv[5]):undefined).catch(error=>{
    process.stdout.write(JSON.stringify({error:String(error.message||error).slice(0,1000)})+"\n");
    process.exitCode=1;
  });
}
module.exports={request,openTransfer,probeKnownPredecessor,probeUpgradeRuntime,requestKnownPredecessor,createRequester,closeAll,stats};
