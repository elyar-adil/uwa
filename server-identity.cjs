// Owner-local key and host-alias pins. Never read a private key through the
// task-bound service. No automatic trust or key replacement after mismatch.
const {createPublicKey,createHash,generateKeyPairSync,randomBytes,diffieHellman,hkdfSync,createCipheriv,createDecipheriv,sign,verify}=require("node:crypto");
const schema=`
CREATE TABLE IF NOT EXISTS server_identity (
  id INTEGER PRIMARY KEY CHECK(id=1), nodeId TEXT NOT NULL, publicKey TEXT NOT NULL, privateKey TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS server_pins (
  target TEXT NOT NULL, port TEXT NOT NULL, nodeId TEXT NOT NULL,
  publicKey TEXT NOT NULL, fingerprint TEXT NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY(target,port)
);
CREATE TABLE IF NOT EXISTS server_pin_history (
  target TEXT NOT NULL, port TEXT NOT NULL, PRIMARY KEY(target,port)
);
`;
const PROTOCOL=1;
const READS=["maintenance.candidateStatus","maintenance.status","server.status","node.info","workspace.inspect","primary.desktopCatalog","primary.desktopOverview","primary.desktopHistory","primary.desktopInboxSettings","primary.desktopInboxReceipt","primary.desktopIncomingReview","primary.desktopIncomingDismissReceipt","primary.desktopBotCreateReceipt","primary.desktopBotProfile","primary.desktopBotProfileReceipt","primary.desktopView","primary.taskStateHistory","primary.queueMutationReceipt","primary.queueConflictReceipt","peer.desktopRoutes","peer.desktopGet","peer.desktopOutbox","peer.deliveryReceipt"];
const MUTATIONS=["maintenance.candidateStage","maintenance.seal","maintenance.release","maintenance.providerGroupRecheck","primary.desktopTaskCreate","primary.desktopInboxChange","primary.desktopIncomingDismiss","primary.desktopBotCreate","primary.desktopBotProfileChange","primary.queueEnqueue","primary.queueWithdraw","primary.queueStop","primary.queueResume","primary.queueMove","primary.queueEdit","primary.queueDelete","primary.queueConflictClose","peer.desktopOffer","peer.desktopAuthorize","peer.desktopActivate","peer.desktopRevoke","peer.delivery"];
const CAPABILITIES=[...READS,...MUTATIONS].sort();
// Cursor scope is a correlation guard, not an authentication credential.
const HISTORY_PAGE_LIMIT=10,HISTORY_TEXT_BYTES=4096;
const historyScope=(binding,botId,sessionId)=>createHash("sha256").update(JSON.stringify(
  [binding.nodeId,binding.root,binding.repoRoot,binding.base,binding.branch,botId,sessionId])).digest("hex");
const historyKey=value=>typeof value==="string"&&/^[1-9]\d{0,15}$/.test(value)&&Number.isSafeInteger(Number(value));
function validHistoryBefore(value,scope){
  if(value===null)return true;
  return !!value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).length===3&&
    ["scope","turns","messages"].every(k=>Object.hasOwn(value,k))&&value.scope===scope&&
    [value.turns,value.messages].every(k=>k===null||historyKey(k))&&(value.turns!==null||value.messages!==null);
}
function validRemoteBotCreate(q){
  return !!q&&typeof q.key==="string"&&/^ssh-bot-create:[a-zA-Z0-9_.-]{1,120}$/.test(q.key)&&
    typeof q.name==="string"&&q.name===q.name.trim()&&q.name.length>0&&q.name.length<=80&&!/[@\u0000-\u001f\u007f]/.test(q.name)&&
    ["codex","claude","gemini","opencode"].includes(q.agent)&&typeof q.role==="string"&&q.role===q.role.trim()&&q.role.length<=120&&
    !/[\u0000-\u001f\u007f]/.test(q.role)&&q.confirmed===true;
}
function validRemoteBotProfile(q,read=false){
 return !!q&&[q.id,q.botId].every(v=>typeof v==="string"&&/^[\w-]{1,100}$/.test(v))&&
   (read||(/^ssh-bot-profile:[a-zA-Z0-9_.-]{1,120}$/.test(q.key||"")&&Number.isSafeInteger(q.revision)&&q.revision>=0&&
   typeof q.name==="string"&&q.name===q.name.trim()&&q.name.length>0&&q.name.length<=80&&!/[@\u0000-\u001f\u007f]/.test(q.name)&&
   typeof q.role==="string"&&q.role===q.role.trim()&&q.role.length<=120&&!/[\u0000-\u001f\u007f]/.test(q.role)&&q.confirmed===true));
}
const TRANSFER_CAPABILITIES=["maintenance.transferBegin","maintenance.transferChunk","maintenance.transferFinish","maintenance.transferStatus"];
const transferScope=s=>s&&same(Object.keys(s).sort(),["epochId","generation","nodeId","runtime","serverFingerprint"])&&nonce(s.runtime)&&nonce(s.serverFingerprint)&&nonce(s.generation)&&
  /^[a-f0-9-]{36}$/.test(s.nodeId||"")&&/^[a-f0-9-]{36}$/.test(s.epochId||"");
function transferProof(db,s,q){
  if(!transferScope(s)||!nonce(q.clientNonce))throw Error("Invalid transfer challenge");
  const key=ownKey(db,s.nodeId);
  if(fingerprint(key.publicKey)!==s.serverFingerprint)throw Error("Transfer key mismatch");
  x25519Public(q.clientPublicKey);x25519Public(q.serverPublicKey);
  const hello={protocol:2,scope:"maintenance-transfer-v2",...s,capabilities:TRANSFER_CAPABILITIES,
    clientNonce:q.clientNonce,serverNonce:randomBytes(32).toString("hex"),clientPublicKey:q.clientPublicKey,serverPublicKey:q.serverPublicKey,daemonReady:true};
  return {hello,signature:sign(null,Buffer.from(JSON.stringify(hello)),key.privateKey).toString("hex")};
}
function verifyTransferHello(message,pin,scope,clientNonce,clientPublicKey){
  const h=message?.hello,s=message?.signature;
  if(!transferScope(scope)||!h||!same(Object.keys(message).sort(),["hello","signature"])||
     !same(Object.keys(h).sort(),["capabilities","clientNonce","clientPublicKey","daemonReady","epochId","generation","nodeId","protocol","runtime","scope","serverFingerprint","serverNonce","serverPublicKey"])||
     h.protocol!==2||h.scope!=="maintenance-transfer-v2"||
     !["nodeId","runtime","serverFingerprint","generation","epochId"].every(k=>h[k]===scope[k])||
     h.nodeId!==pin.nodeId||h.serverFingerprint!==pin.fingerprint||fingerprint(pin.publicKey)!==pin.fingerprint||
     h.clientNonce!==clientNonce||h.clientPublicKey!==clientPublicKey||!nonce(h.serverNonce)||h.daemonReady!==true||
     !same(h.capabilities,TRANSFER_CAPABILITIES)||typeof s!=="string"||!/^[a-f0-9]{128}$/.test(s))
    throw Error("Transfer proof scope/key/version/capability mismatch");
  x25519Public(h.serverPublicKey);
  if(!verify(null,Buffer.from(JSON.stringify(h)),publicKey(pin.publicKey),Buffer.from(s,"hex")))throw Error("Transfer signature mismatch");
  return h;
}
const id=s=>typeof s==="string"&&/^[\w-]{1,100}$/.test(s);
const nonce=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function publicKey(value){
  if(typeof value!=="string"||value.length>256)throw Error("Invalid server public key");
  let key;
  try{key=createPublicKey(value);}catch{throw Error("Invalid server public key");}
  if(key.asymmetricKeyType!=="ed25519")throw Error("Invalid server public key");
  return key;
}
function x25519Public(value){
  if(typeof value!=="string"||value.length>256)throw Error("Invalid channel ephemeral key");
  let key;
  try{key=createPublicKey(value);}catch{throw Error("Invalid channel ephemeral key");}
  if(key.asymmetricKeyType!=="x25519"||key.export({format:"pem",type:"spki"})!==value)throw Error("Invalid channel ephemeral key");
  return key;
}
const fingerprint=value=>createHash("sha256").update(publicKey(value).export({format:"der",type:"spki"})).digest("hex");
function endpoint(data){
  const {target,nodeId}=data,port=data.port==null?"":String(data.port);
  if(typeof target!=="string"||!/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(target)||!id(nodeId)||
     (port&&(!/^[1-9]\d{0,4}$/.test(port)||+port>65535)))throw Error("Invalid pinned server endpoint");
  return {target,port,nodeId};
}
function ownKey(db,nodeId,create=false){
  let r=db.prepare("SELECT * FROM server_identity WHERE id=1").get();
  if(r&&r.nodeId!==nodeId)throw Error("Server key belongs to a different node identity");
  if(!r&&create){
    const pair=generateKeyPairSync("ed25519");
    db.prepare("INSERT INTO server_identity VALUES (1,?,?,?)").run(nodeId,
      pair.publicKey.export({format:"pem",type:"spki"}),pair.privateKey.export({format:"pem",type:"pkcs8"}));
    r=db.prepare("SELECT * FROM server_identity WHERE id=1").get();
  }
  if(!r)throw Error("Remote server identity not initialized; owner must verify server key");
  return r;
}
function service(db,method,data,actor,deps){
  if(actor)throw Error("Bot credential cannot administer remote server identity");
  if(method==="server.key"){
    const nodeId=deps.nodeId(db),key=ownKey(db,nodeId,true);
    return {nodeId,publicKey:key.publicKey,fingerprint:fingerprint(key.publicKey),protocol:PROTOCOL};
  }
  if(method==="server.handshake"){
    const nodeId=deps.nodeId(db),runtime=deps.runtime();
    if(data.nodeId!==nodeId||data.runtime!==runtime||!nonce(data.clientNonce))
      throw Error("Remote server challenge identity or runtime mismatch");
    const key=ownKey(db,nodeId);
    x25519Public(data.clientPublicKey);x25519Public(data.serverPublicKey);
    const hello={protocol:PROTOCOL,nodeId,runtime,capabilities:CAPABILITIES,serverFingerprint:fingerprint(key.publicKey),
      clientNonce:data.clientNonce,serverNonce:randomBytes(32).toString("hex"),
      clientPublicKey:data.clientPublicKey,serverPublicKey:data.serverPublicKey,daemonReady:true};
    return {hello,signature:sign(null,Buffer.from(JSON.stringify(hello)),key.privateKey).toString("hex")};
  }
  if(method==="server.pins")return db.prepare("SELECT * FROM server_pins ORDER BY rowid").all();
  const e=endpoint(data);
  const prior=db.prepare("SELECT * FROM server_pins WHERE target=? AND port=?").get(e.target,e.port);
  if(method==="server.lookup"||method==="server.policy"){
    if(prior&&prior.nodeId!==e.nodeId)throw Error("SSH alias already pinned to another server node; explicitly verify a new pin");
    if(method==="server.policy")return {pin:prior||null,required:!!prior||!!db.prepare("SELECT 1 FROM server_pin_history WHERE target=? AND port=?").get(e.target,e.port)};
    return prior||null;
  }
  if(method==="server.pin"){
    const key=publicKey(data.publicKey).export({format:"pem",type:"spki"}),fp=fingerprint(key);
    if(!nonce(data.fingerprint)||fp!==data.fingerprint)throw Error("Independently verified server fingerprint required");
    if(prior){
      if(prior.nodeId!==e.nodeId||prior.publicKey!==key||prior.fingerprint!==fp)
        throw Error("Server pin changed; explicitly unpin and verify the intended new key");
      db.prepare("INSERT OR IGNORE INTO server_pin_history VALUES (?,?)").run(e.target,e.port);
      return prior;
    }
    db.prepare("INSERT INTO server_pins VALUES (?,?,?,?,?,?)").run(e.target,e.port,e.nodeId,key,fp,Date.now());
    db.prepare("INSERT OR IGNORE INTO server_pin_history VALUES (?,?)").run(e.target,e.port);
    return db.prepare("SELECT * FROM server_pins WHERE target=? AND port=?").get(e.target,e.port);
  }
  if(method==="server.unpin"){
    if(!prior||prior.nodeId!==e.nodeId)throw Error("No matching verified server pin");
    db.prepare("INSERT OR IGNORE INTO server_pin_history VALUES (?,?)").run(e.target,e.port);
    db.prepare("DELETE FROM server_pins WHERE target=? AND port=?").run(e.target,e.port);
    return {nodeId:e.nodeId,target:e.target,port:e.port,removed:true};
  }
  throw Error("Unknown server identity operation");
}
function verifyHello(message,pin,runtime,clientNonce,clientPublicKey,expectedCapabilities=CAPABILITIES){
  const h=message?.hello,s=message?.signature;
  if(!h||h.protocol!==PROTOCOL||h.nodeId!==pin.nodeId||h.runtime!==runtime||h.clientNonce!==clientNonce||
     !nonce(h.serverNonce)||h.clientPublicKey!==clientPublicKey||h.daemonReady!==true||!same(h.capabilities,expectedCapabilities)||
     typeof s!=="string"||!/^[a-f0-9]{128}$/.test(s)||fingerprint(pin.publicKey)!==pin.fingerprint||
     (expectedCapabilities.includes("maintenance.candidateStage")&&h.serverFingerprint!==pin.fingerprint))
    throw Error("Remote server handshake node/key/version/capability mismatch");
  x25519Public(h.serverPublicKey);
  if(!verify(null,Buffer.from(JSON.stringify(h)),publicKey(pin.publicKey),Buffer.from(s,"hex")))
    throw Error("Remote server signature did not match independently pinned key");
  return h;
}
// A proof forwarded through a different SSH endpoint cannot expose body
// plaintext: the signed hello binds both ephemeral keys and nonces, then
// each direction has a distinct AES-GCM key and monotonically increasing
// sequence. Any replay, reordering or modification closes the channel.
const MAX_CLEAR=400*1024,MAX_FRAMES=4096;
function channelCrypto(privateKey,otherPublicKey,hello,role){
  if(role!=="client"&&role!=="server")throw Error("Invalid server channel role");
  const transcript=createHash("sha256").update(JSON.stringify(hello)).digest();
  const shared=diffieHellman({privateKey,publicKey:x25519Public(otherPublicKey)});
  const keys=Buffer.from(hkdfSync("sha256",shared,transcript,Buffer.from("uwa-server-channel/v1/frames"),64));
  const tx=role==="client"?keys.subarray(0,32):keys.subarray(32);
  const rx=role==="client"?keys.subarray(32):keys.subarray(0,32);
  const txDir=role==="client"?"c2s":"s2c",rxDir=role==="client"?"s2c":"c2s";
  let sent=0,received=0;
  const iv=seq=>{const b=Buffer.alloc(12);b.writeBigUInt64BE(BigInt(seq),4);return b;};
  const aad=(dir,seq)=>Buffer.from(JSON.stringify([1,transcript.toString("hex"),dir,seq]));
  return {
    encode(value){
      const clear=Buffer.from(JSON.stringify(value));
      if(clear.length>MAX_CLEAR||sent>=MAX_FRAMES)throw Error("Server encrypted frame/request budget exceeded");
      const seq=++sent,cipher=createCipheriv("aes-256-gcm",tx,iv(seq));
      cipher.setAAD(aad(txDir,seq));
      const ciphertext=Buffer.concat([cipher.update(clear),cipher.final()]);
      return {seq,ciphertext:ciphertext.toString("hex"),tag:cipher.getAuthTag().toString("hex")};
    },
    decode(frame){
      if(!frame||Object.keys(frame).sort().join(",")!=="ciphertext,seq,tag"||
         frame.seq!==received+1||frame.seq>MAX_FRAMES||typeof frame.tag!=="string"||!/^[a-f0-9]{32}$/.test(frame.tag)||
         typeof frame.ciphertext!=="string"||frame.ciphertext.length>MAX_CLEAR*2||!/^(?:[a-f0-9]{2})+$/.test(frame.ciphertext))
        throw Error("Invalid or replayed server encrypted frame");
      const decipher=createDecipheriv("aes-256-gcm",rx,iv(frame.seq));
      decipher.setAAD(aad(rxDir,frame.seq));
      decipher.setAuthTag(Buffer.from(frame.tag,"hex"));
      let value;
      try{value=JSON.parse(Buffer.concat([decipher.update(Buffer.from(frame.ciphertext,"hex")),decipher.final()]).toString());}
      catch{throw Error("Server encrypted frame authentication failed");}
      received++;return value;
    }
  };
}
module.exports={schema,service,validRemoteBotCreate,validRemoteBotProfile,HISTORY_PAGE_LIMIT,HISTORY_TEXT_BYTES,historyScope,historyKey,validHistoryBefore,CAPABILITIES,READS,MUTATIONS,PROTOCOL,TRANSFER_CAPABILITIES,transferScope,transferProof,verifyTransferHello,fingerprint,verifyHello,channelCrypto,x25519Public,MAX_CLEAR,MAX_FRAMES};
