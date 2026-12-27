// Explicit owner-paired, one-way peer routes. A Bot credential can only
// submit to its own approved route; the SSH address/private signing key are
// never returned through Bot APIs. This is an application/owner boundary,
// not a sandbox against arbitrary OS-user processes.
const {randomUUID,randomBytes,generateKeyPairSync,createPublicKey,createPrivateKey,createHash,diffieHellman,hkdfSync,createCipheriv,createDecipheriv,createHmac,timingSafeEqual,sign,verify}=require("node:crypto");
const schema=`
CREATE TABLE IF NOT EXISTS peer_routes (
  id TEXT PRIMARY KEY, direction TEXT NOT NULL, descriptor TEXT NOT NULL,
  privateKey TEXT, recipientPublicKey TEXT, recipientPrivateKey TEXT, target TEXT, port TEXT, enabled INTEGER NOT NULL, created INTEGER NOT NULL
);
-- Remote owner offer admission is keyed before returning a descriptor.
-- A lost reply cannot generate a second active route for the same request.
CREATE TABLE IF NOT EXISTS peer_desktop_offers (
  requestKey TEXT PRIMARY KEY, request TEXT NOT NULL, routeId TEXT NOT NULL UNIQUE REFERENCES peer_routes(id), serverFingerprint TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS peer_outbox (
  id TEXT PRIMARY KEY, routeId TEXT NOT NULL REFERENCES peer_routes(id), requestKey TEXT NOT NULL,
  senderTaskId TEXT NOT NULL, packet TEXT NOT NULL, sealed TEXT NOT NULL, receiptKey TEXT NOT NULL, state TEXT NOT NULL,
  receipt TEXT, error TEXT, nextAt INTEGER NOT NULL, attempted INTEGER NOT NULL,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(routeId,requestKey)
);
CREATE INDEX IF NOT EXISTS peer_outbox_due ON peer_outbox(state,nextAt,created);
CREATE INDEX IF NOT EXISTS peer_outbox_route ON peer_outbox(routeId);
CREATE TABLE IF NOT EXISTS peer_inbound (
  id TEXT PRIMARY KEY, routeId TEXT NOT NULL REFERENCES peer_routes(id), packet TEXT NOT NULL, sealed TEXT NOT NULL, receiptKey TEXT NOT NULL,
  state TEXT NOT NULL, reason TEXT, created INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS peer_inbound_key ON peer_inbound(routeId,json_extract(packet,'$.envelope.key'));
`;
const idPattern=/^[\w-]{1,100}$/;
const keyPattern=/^[\w.-]{1,160}$/;
const gitPattern=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const terminal=new Set(["completed","received","failed","unknown","rejected","cancelled"]);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function validId(s){return typeof s==="string"&&idPattern.test(s);}
function binding(b){
  if(!b||!validId(b.nodeId)||!gitPattern.test(b.base||"")||
      !["root","repoRoot","branch"].every(k=>typeof b[k]==="string"&&b[k].length<=4096&&!b[k].includes("\0"))||
      !b.root||!b.repoRoot)throw Error("Invalid peer Git identity binding");
  return {nodeId:b.nodeId,root:b.root,repoRoot:b.repoRoot,base:b.base,branch:b.branch};
}
function endpoint(e,source=false){
  if(!e||!validId(e.botId)||!validId(e.primaryId))throw Error("Invalid peer endpoint identity");
  const out={...binding(e),botId:e.botId,primaryId:e.primaryId};
  if(source){
    if(typeof e.name!=="string"||!e.name.trim()||e.name.length>100||/[\r\n\0]/.test(e.name))throw Error("Invalid peer sender name");
    out.name=e.name;
  }
  return out;
}
function descriptor(d){
  if(!d||d.version!==1||!validId(d.id)||typeof d.publicKey!=="string"||d.publicKey.length>256)
    throw Error("Invalid peer route descriptor");
  let key;
  try{key=createPublicKey(d.publicKey);}catch{throw Error("Invalid peer verification key");}
  if(key.asymmetricKeyType!=="ed25519")throw Error("Invalid peer verification key");
  const source=endpoint(d.source,true),destination=endpoint(d.destination);
  if(source.nodeId===destination.nodeId)throw Error("Peer route requires distinct nodes");
  return {version:1,id:d.id,source,destination,publicKey:key.export({format:"pem",type:"spki"})};
}
function route(db,id,direction){
  const r=db.prepare("SELECT * FROM peer_routes WHERE id=? AND direction=?").get(id,direction);
  if(!r)throw Error("Peer route not found or not authorized");
  return {...r,descriptor:JSON.parse(r.descriptor)};
}
function owner(actor){if(actor)throw Error("Bot credential cannot administer peer routes");}
function sourceScope(db,d,actor,deps,revision=false){
  if(actor&&(actor.botId!==d.source.botId||actor.nodeId!==d.source.nodeId||deps.messageActorRoot(db,actor)!==d.source.root))
    throw Error("Peer route sender scope denied");
  const current=deps.desktopPrimaryBinding(db,d.source,revision);
  const bot=deps.getProfile(db,d.source.botId);
  if(bot.remote)throw Error("Peer sender must be an actual registered Bot");
  deps.primaryForRun(db,{botId:bot.id,root:current.root,sessionId:d.source.primaryId,primary:true});
  return current;
}
function destinationIdentity(db,d,deps,revision=false){
  const current=deps.desktopPrimaryBinding(db,d.destination,revision);
  deps.primaryForRun(db,{botId:d.destination.botId,root:current.root,sessionId:d.destination.primaryId,primary:true});
  return current;
}
function destinationScope(db,d,deps,revision=false){
  const current=destinationIdentity(db,d,deps,revision);
  const bot=deps.getProfile(db,d.destination.botId);
  if(bot.remote)throw Error("Peer recipient must be an actual registered Bot");
  return {current,bot};
}
function publicRoute(r,ownerView=false){
  return {...r.descriptor,enabled:!!r.enabled,activated:!!r.recipientPublicKey,
    ...(ownerView&&r.recipientPublicKey?{recipientPublicKey:r.recipientPublicKey,recipientKeyFingerprint:keyFingerprint(r.recipientPublicKey)}:{})};
}
function publicEncryptionKey(pem){
  if(typeof pem!=="string"||pem.length>256)throw Error("Destination encryption key required");
  let key;
  try{key=createPublicKey(pem);}catch{throw Error("Invalid destination encryption key");}
  if(key.asymmetricKeyType!=="x25519")throw Error("Invalid destination encryption key");
  return key;
}
function keyFingerprint(pem){
  return createHash("sha256").update(publicEncryptionKey(pem).export({format:"der",type:"spki"})).digest("hex");
}
function envelopeKeys(privateKey,publicKey,routeId,id){
  const shared=diffieHellman({privateKey,publicKey});
  const salt=createHash("sha256").update("uwa-peer-route:v1:"+routeId).digest();
  const keys=Buffer.from(hkdfSync("sha256",shared,salt,Buffer.from("uwa-peer-packet:v1:"+id),64));
  return {cipherKey:keys.subarray(0,32),receiptKey:keys.subarray(32).toString("hex")};
}
const aad=(routeId,id)=>Buffer.from(JSON.stringify([1,routeId,id]));
function sealPacket(packet,pem){
  const {routeId,id}=packet.envelope,recipient=publicEncryptionKey(pem);
  if(!validId(routeId)||!validId(id))throw Error("Invalid peer envelope identity");
  const ephemeral=generateKeyPairSync("x25519");
  const keys=envelopeKeys(ephemeral.privateKey,recipient,routeId,id);
  const body=Buffer.from(JSON.stringify(packet));
  if(body.length>65536)throw Error("Signed peer envelope exceeds 64 KiB");
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",keys.cipherKey,iv);
  cipher.setAAD(aad(routeId,id));
  const ciphertext=Buffer.concat([cipher.update(body),cipher.final()]);
  return {sealed:{version:1,routeId,id,ephemeralPublic:ephemeral.publicKey.export({format:"pem",type:"spki"}),
    iv:iv.toString("hex"),ciphertext:ciphertext.toString("hex"),tag:cipher.getAuthTag().toString("hex")},receiptKey:keys.receiptKey};
}
function openPacket(sealed,privatePem){
  if(!sealed||sealed.version!==1||!validId(sealed.routeId)||!validId(sealed.id)||
      typeof sealed.iv!=="string"||!/^[a-f0-9]{24}$/.test(sealed.iv)||
      typeof sealed.tag!=="string"||!/^[a-f0-9]{32}$/.test(sealed.tag)||
      typeof sealed.ciphertext!=="string"||sealed.ciphertext.length>131072||!/^(?:[a-f0-9]{2})+$/.test(sealed.ciphertext))
    throw Error("Invalid sealed peer envelope");
  const key=publicEncryptionKey(sealed.ephemeralPublic);
  const canonical={version:1,routeId:sealed.routeId,id:sealed.id,ephemeralPublic:key.export({format:"pem",type:"spki"}),
    iv:sealed.iv,ciphertext:sealed.ciphertext,tag:sealed.tag};
  if(!same(sealed,canonical))throw Error("Invalid sealed peer envelope");
  let keys,packet;
  try{
    keys=envelopeKeys(createPrivateKey(privatePem),key,sealed.routeId,sealed.id);
    const decipher=createDecipheriv("aes-256-gcm",keys.cipherKey,Buffer.from(sealed.iv,"hex"));
    decipher.setAAD(aad(sealed.routeId,sealed.id));
    decipher.setAuthTag(Buffer.from(sealed.tag,"hex"));
    packet=JSON.parse(Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext,"hex")),decipher.final()]).toString());
  }catch{throw Error("Peer envelope encryption/authentication invalid");}
  if(packet?.envelope?.routeId!==sealed.routeId||packet?.envelope?.id!==sealed.id)
    throw Error("Sealed peer envelope identity mismatch");
  return {packet,receiptKey:keys.receiptKey};
}
function receiptMac(value,key){
  return createHmac("sha256",Buffer.from(key,"hex")).update("uwa-peer-receipt:v1:").update(JSON.stringify(value)).digest("hex");
}
function authenticateReceipt(value,key){
  if(!value||typeof value.auth!=="string"||!/^[a-f0-9]{64}$/.test(value.auth))throw Error("Peer receipt authentication missing");
  const {auth,...clear}=value;
  const expected=receiptMac(clear,key);
  if(!timingSafeEqual(Buffer.from(auth,"hex"),Buffer.from(expected,"hex")))throw Error("Peer receipt authentication invalid");
}

function packetFor(d,raw){
  if(!raw||!raw.envelope||typeof raw.signature!=="string"||!/^[a-f0-9]{128}$/.test(raw.signature))
    throw Error("Invalid signed peer envelope");
  const e=raw.envelope;
  if(e.version!==1||e.routeId!==d.id||!validId(e.id)||!validId(e.senderTaskId)||typeof e.key!=="string"||!keyPattern.test(e.key)||
      typeof e.body!=="string"||!e.body.trim()||Buffer.byteLength(e.body)>16384||
      !Number.isSafeInteger(e.created)||e.created<=0||!Number.isInteger(e.depth)||e.depth<1||e.depth>4||
      !same(e.source,d.source)||!same(e.destination,d.destination))
    throw Error("Peer envelope does not match authorized route");
  const canonical={version:1,id:e.id,routeId:d.id,source:d.source,destination:d.destination,
    senderTaskId:e.senderTaskId,key:e.key,body:e.body,created:e.created,depth:e.depth};
  if(!same(e,canonical)||!verify(null,Buffer.from(JSON.stringify(canonical)),d.publicKey,Buffer.from(raw.signature,"hex")))
    throw Error("Peer envelope signature invalid");
  return {envelope:canonical,signature:raw.signature};
}
function receipt(db,row,r){
  const d=r.descriptor,m=db.prepare("SELECT * FROM messages WHERE id=?").get(row.id);
  const mr=m?db.prepare("SELECT taskId,result FROM message_routes WHERE messageId=?").get(row.id):null;
  const value={id:row.id,routeId:r.id,source:d.source,destination:d.destination,
    primarySessionId:d.destination.primaryId,state:m?(m.state==="pending"?"accepted":m.state):row.state,
    taskId:mr?.taskId||null,result:typeof mr?.result==="string"?mr.result.slice(0,16384):null,
    clipped:typeof mr?.result==="string"&&mr.result.length>16384,error:m?.error||row.reason||null};
  return {...value,auth:receiptMac(value,row.receiptKey)};
}
function outboundView(row){
  const e=JSON.parse(row.packet).envelope;
  return {id:row.id,routeId:row.routeId,key:row.requestKey,source:e.source,destination:e.destination,
    senderTaskId:row.senderTaskId,body:e.body,state:row.state,attempted:!!row.attempted,
    receipt:row.receipt?JSON.parse(row.receipt):null,error:row.error,created:row.created,updated:row.updated};
}
function authorizedOut(db,row,actor,deps){
  if(!row)throw Error("Peer message not found");
  const r=route(db,row.routeId,"out");
  if(actor&&(actor.botId!==r.descriptor.source.botId||actor.nodeId!==r.descriptor.source.nodeId||
     deps.messageActorRoot(db,actor)!==r.descriptor.source.root))throw Error("Peer message access denied");
  return r;
}
function acceptedInbound(db,sealed,deps){
  const r=route(db,sealed?.routeId,"in"),d=r.descriptor;
  const opened=openPacket(sealed,r.recipientPrivateKey);
  const packet=packetFor(d,opened.packet),e=packet.envelope;
  // Historical receipts stay readable for the exact owner-authorized route
  // after the receiver profile is deleted; deletion never creates a new Bot
  // or reassigns its retained primary. Only a new admission requires the
  // current profile and current inbox authorization.
  const current=destinationIdentity(db,d,deps,true);
  const prior=db.prepare("SELECT * FROM peer_inbound WHERE id=?").get(e.id);
  if(prior){
    if(prior.routeId!==r.id||prior.packet!==JSON.stringify(packet)||prior.sealed!==JSON.stringify(sealed))
      throw Error("Peer message ID reused with different signed envelope");
    return receipt(db,prior,r);
  }
  // The receiving side also reserves the signed route/key atomically.
  // Even a validly signed packet from a restored sender DB cannot create
  // a second execution by changing the original message UUID.
  if(db.prepare("SELECT id FROM peer_inbound WHERE routeId=? AND json_extract(packet,'$.envelope.key')=?").get(r.id,e.key))
    throw Error("Peer route key already reserved for another message ID");
  // A distinct sender namespace cannot be a local Bot profile ID.
  const senderId="peer:"+r.id;
  // Reserve a permanent negative receipt for a known, signed but stale or
  // disabled destination. A delayed exact packet cannot execute later.
  let reason=null,bot;
  try{bot=deps.getProfile(db,d.destination.botId);}catch{reason="Peer recipient no longer exists";}
  if(!r.enabled)reason="Peer route disabled";
  else if(!bot||bot.remote||bot.inboxRoot!==d.destination.root)reason=reason||"Recipient inbox no longer authorized";
  else if(current.base!==d.destination.base||current.branch!==d.destination.branch)reason="Pinned peer Git revision changed";
  if(db.prepare("SELECT id FROM messages WHERE id=?").get(e.id))throw Error("Peer message ID collides with another conversation");
  const now=Date.now();
  db.prepare("INSERT INTO peer_inbound VALUES (?,?,?,?,?,?,?,?)").run(e.id,r.id,JSON.stringify(packet),JSON.stringify(sealed),opened.receiptKey,reason?"rejected":"accepted",reason,now);
  if(!reason){
    db.prepare("INSERT INTO messages VALUES (?,?,?,?,?,?,?,?,?)").run(e.id,senderId,bot.id,e.id,e.body,"pending",now,now,null);
    db.prepare("INSERT INTO message_routes (messageId,senderTaskId,root,nodeId,depth) VALUES (?,?,?,?,?)")
      .run(e.id,e.senderTaskId,d.destination.root,d.destination.nodeId,e.depth);
    // Never materialize a new main during delivery. Only the approved,
    // observed primary can receive the exact signed envelope.
    db.prepare("INSERT INTO primary_messages VALUES (?,?)").run(e.id,d.destination.primaryId);
  }
  return receipt(db,db.prepare("SELECT * FROM peer_inbound WHERE id=?").get(e.id),r);
}
function inboundDescriptor(db,id){
  const row=db.prepare("SELECT * FROM peer_inbound WHERE id=?").get(id);
  if(!row||row.state!=="accepted")return null;
  const r=route(db,row.routeId,"in");
  return {row,r,d:r.descriptor};
}
function provenance(db,id){
  const v=inboundDescriptor(db,id);
  if(!v)return null;
  return sourceOf(v.r.id,v.row.packet);
}
function sourceOf(routeId,packet){
  const e=JSON.parse(packet).envelope;
  return {routeId,nodeId:e.source.nodeId,root:e.source.root,botId:e.source.botId,
    name:e.source.name,taskId:e.senderTaskId,primarySessionId:e.destination.primaryId};
}
function routeError(db,r,d,deps){
  try{
    if(!r.enabled)throw Error("Peer route disabled");
    const {bot}=destinationScope(db,d,deps);
    if(bot.inboxRoot!==d.destination.root)throw Error("Recipient inbox no longer authorized");
  }catch(error){return String(error.message).slice(0,800);}
  return null;
}
function inboundError(db,id,deps){
  const v=inboundDescriptor(db,id);
  if(!v)return null;
  const reason=routeError(db,v.r,v.d,deps);
  if(reason)return reason;
  const link=db.prepare("SELECT sessionId FROM primary_messages WHERE messageId=?").get(id);
  return link?.sessionId===v.d.destination.primaryId ? null : "Peer primary identity changed";
}
// For one owner or task history projection. No private route keys, transport
// addresses or sealed packets are loaded. Scope checks are reused only within
// this read, and execution admission always validates the route independently.
function historySources(db,ids,deps,sidebar=false){
  const routes=new Map(), sources=new Map();
  if(!ids.length)return sources;
  const records=db.prepare(`SELECT i.id,r.id AS routeId,r.enabled,r.descriptor,m.state,p.sessionId
    ${sidebar?"":",i.packet"} FROM peer_inbound i
    JOIN messages m ON m.id=i.id LEFT JOIN primary_messages p ON p.messageId=i.id
    LEFT JOIN peer_routes r ON r.id=i.routeId AND r.direction='in'
    WHERE i.state='accepted' AND i.id IN (SELECT value FROM json_each(?))`);
  for(const row of records.iterate(JSON.stringify(ids))){
    if(!row.routeId)throw Error("Peer route not found or not authorized");
    let reason=null;
    if(row.state==="pending"){
      if(!routes.has(row.routeId)){
        const descriptor=JSON.parse(row.descriptor);
        routes.set(row.routeId,{primaryId:descriptor.destination.primaryId,reason:routeError(db,row,descriptor,deps)});
      }
      const cached=routes.get(row.routeId);
      reason=cached.reason || (cached.primaryId===row.sessionId ? null : "Peer primary identity changed");
    }
    sources.set(row.id,{reason,source:sidebar?null:sourceOf(row.routeId,row.packet)});
  }
  return sources;
}
// These narrow owner operations are the only peer management requests
// exposed over the authenticated persistent Server channel. The binding is
// checked by the actual node in this same service transaction; a listing or
// receipt from another workspace is never returned to this caller.
function scopedOwnerRoute(db,id,current){
  if(!validId(id))throw Error("Invalid peer route ID");
  const row=db.prepare("SELECT * FROM peer_routes WHERE id=?").get(id);
  if(!row)throw Error("Peer route not found in this workspace");
  const d=JSON.parse(row.descriptor);
  const own=row.direction==="out"?d.source:d.destination;
  if(!["nodeId","root","repoRoot"].every(k=>own[k]===current[k]))
    throw Error("Peer route not found in this workspace");
  return {...row,descriptor:d};
}
const exactBinding=(a,b)=>["nodeId","root","repoRoot","base","branch"].every(k=>a?.[k]===b[k]);
const outboxStates=new Set(["pending","accepted","running","reconcile",...terminal]);
const outboxCursor=value=>typeof value==="string"&&/^[1-9]\d{0,18}$/.test(value)&&BigInt(value)<=9223372036854775807n;
const outboxPageStart=value=>value==="latest"||outboxCursor(value);
const exactKeys=(value,keys)=>!!value&&typeof value==="object"&&!Array.isArray(value)&&
  Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const outboxRowKeys=["id","routeId","cursor","senderTaskId","receiverTaskId","state","attempted","hasReceipt","hasError","created","updated"];
function validOutboxPage(page,expected){
  // Also used by the desktop's local IPC transport before accepting a reply:
  // allow precisely this small metadata contract, not unexpected envelope,
  // receipt-auth, body, result or private fields.
  if(!exactKeys(page,["binding","routeId","source","before","nextBefore","rows"])||
     !exactKeys(page.binding,["nodeId","root","repoRoot","base","branch"])||
     !exactBinding(page.binding,expected.binding)||page.routeId!==expected.routeId||
     page.before!==expected.before||!outboxPageStart(page.before)||
     !Array.isArray(page.rows)||page.rows.length>20)return false;
  try{
    if(!same(endpoint(page.source,true),page.source)||
       !["nodeId","root","repoRoot"].every(k=>page.source[k]===expected.binding[k]))return false;
  }catch{return false;}
  let prior=page.before==="latest"?9223372036854775808n:BigInt(page.before);
  const ids=new Set();
  for(const r of page.rows){
    if(!exactKeys(r,outboxRowKeys)||r.routeId!==page.routeId||!validId(r.id)||ids.has(r.id)||
       !validId(r.senderTaskId)||(r.receiverTaskId!==null&&(!validId(r.receiverTaskId)||!r.hasReceipt))||
       !outboxStates.has(r.state)||!outboxCursor(r.cursor)||BigInt(r.cursor)>=prior||
       !["attempted","hasReceipt","hasError"].every(k=>typeof r[k]==="boolean")||
       !["created","updated"].every(k=>Number.isSafeInteger(r[k])&&r[k]>0))return false;
    prior=BigInt(r.cursor);ids.add(r.id);
  }
  return page.nextBefore===null||(page.rows.length===20&&page.nextBefore===page.rows.at(-1).cursor);
}

function scopedServerPin(db,target,port,nodeId){
  // The remote SOURCE owner's trust store, never the desktop's SSH alias.
  // A future resident delivery channel must use this pin, not legacy RPC.
  const pin=db.prepare("SELECT nodeId,fingerprint FROM server_pins WHERE target=? AND port=?").get(target,String(port||""));
  if(!pin||pin.nodeId!==nodeId)throw Error("Source owner must independently pin this destination Server from its own SSH account");
  return pin;
}
function desktopOwner(db,method,data,actor,deps){
  owner(actor);
  const current=deps.desktopPrimaryBinding(db,data.binding);
  switch(method){
    case "peer.desktopRoutes":{
      const rows=db.prepare("SELECT * FROM peer_routes ORDER BY rowid").all().map(r=>({...r,descriptor:JSON.parse(r.descriptor)}));
      return rows.filter(r=>{
        const e=r.direction==="out"?r.descriptor.source:r.descriptor.destination;
        return ["nodeId","root","repoRoot"].every(k=>e[k]===current[k]);
      }).map(r=>({...publicRoute(r,true),direction:r.direction,target:r.target,port:r.port}));
    }
    case "peer.desktopOffer":{
      const q=data.route;
      if(!q||!exactBinding(q.source,current)||typeof data.key!=="string"||!keyPattern.test(data.key))
        throw Error("Exact source workspace and durable peer offer key required");
      if(typeof q.target!=="string"||!/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(q.target)||
         (q.port&&(!/^[1-9]\d{0,4}$/.test(q.port)||+q.port>65535)))throw Error("Invalid source-owned SSH destination");
      const source=endpoint({...q.source,name:deps.getProfile(db,q.source.botId).name},true);
      const destination=endpoint(q.destination),target=q.target,port=String(q.port||"");
      if(source.nodeId===destination.nodeId)throw Error("Peer route requires distinct nodes");
      const request=JSON.stringify({source,destination,target,port});
      const prior=db.prepare("SELECT * FROM peer_desktop_offers WHERE requestKey=?").get(data.key);
      if(prior){
        if(prior.request!==request)throw Error("Peer offer request key reused for different identity");
        const r=scopedOwnerRoute(db,prior.routeId,current);
        return publicRoute(r,true);
      }
      const pin=scopedServerPin(db,target,port,destination.nodeId);
      const d=service(db,"peer.offer",{route:{source,destination,target,port}},null,deps);
      db.prepare("INSERT INTO peer_desktop_offers VALUES (?,?,?,?)").run(data.key,request,d.id,pin.fingerprint);
      return publicRoute(scopedOwnerRoute(db,d.id,current),true);
    }
    case "peer.desktopAuthorize":{
      const d=descriptor(data.route);
      if(!exactBinding(d.destination,current))throw Error("Approved primary does not match this destination workspace");
      return service(db,"peer.authorize",{route:d},null,deps);
    }
    case "peer.desktopActivate":{
      const d=descriptor(data.route),r=scopedOwnerRoute(db,d.id,current);
      if(r.direction!=="out"||!exactBinding(d.source,current))throw Error("Approval does not match this source workspace");
      const offered=db.prepare("SELECT serverFingerprint FROM peer_desktop_offers WHERE routeId=?").get(r.id);
      if(!offered||scopedServerPin(db,r.target,r.port,d.destination.nodeId).fingerprint!==offered.serverFingerprint)
        throw Error("Source-owned destination Server pin is absent or changed; use a new explicit offer");
      return service(db,"peer.activate",{route:data.route,fingerprint:data.fingerprint},null,deps);
    }
    case "peer.desktopRevoke":{
      const r=scopedOwnerRoute(db,data.id,current);
      // Old revisions can be revoked without silently binding to a new Git
      // revision, but identity/root/repository and node must still match.
      return service(db,"peer.revoke",{id:r.id},null,deps);
    }
    case "peer.desktopOutbox":{
      if(!exactKeys(data,["binding","routeId","before"])||!outboxPageStart(data.before))
        throw Error("Valid peer outbox route and cursor required");
      const r=scopedOwnerRoute(db,data.routeId,current);
      if(r.direction!=="out")throw Error("Peer outgoing route not found in this workspace");
      // Route-only index + monotonic rowid cursor: no scan through another
      // route's records, no offset drift from same-timestamp inserts. SQL
      // never returns packet/body, request key, sealed data or receipt MAC.
      const columns="SELECT CAST(rowid AS TEXT) AS cursor,id,routeId,senderTaskId,state,attempted,receipt IS NOT NULL AS hasReceipt,error IS NOT NULL AS hasError,json_extract(receipt,'$.taskId') AS receiverTaskId,created,updated FROM peer_outbox WHERE routeId=?";
      const rows=(data.before==="latest"?
        db.prepare(columns+" ORDER BY rowid DESC LIMIT 21").all(r.id):
        db.prepare(columns+" AND rowid < CAST(? AS INTEGER) ORDER BY rowid DESC LIMIT 21").all(r.id,data.before));
      const pageRows=rows.slice(0,20).map(row=>({...row,attempted:!!row.attempted,hasReceipt:!!row.hasReceipt,hasError:!!row.hasError}));
      const page={binding:current,routeId:r.id,source:r.descriptor.source,before:data.before,
        nextBefore:rows.length>20?pageRows.at(-1).cursor:null,rows:pageRows};
      if(!validOutboxPage(page,{binding:current,routeId:r.id,before:data.before}))throw Error("Peer outbox metadata invalid");
      return page;
    }
    case "peer.desktopGet":{
      const row=db.prepare("SELECT * FROM peer_outbox WHERE id=?").get(data.id);
      if(!row)throw Error("Peer message not found in this workspace");
      const r=scopedOwnerRoute(db,row.routeId,current);
      if(r.direction!=="out")throw Error("Peer message not found in this workspace");
      return outboundView(row);
    }
    default:throw Error("Unknown scoped peer owner operation");
  }
}
function service(db,method,data,actor,deps){
  if(method.startsWith("peer.desktop"))return desktopOwner(db,method,data,actor,deps);
  const now=Date.now();
  if(method==="peer.offer"){
    owner(actor);
    const q=data.route;
    if(!q||typeof q.target!=="string"||!/^([\w.-]+@)?[a-zA-Z0-9_][\w.-]*$/.test(q.target)||
       (q.port&&(!/^[1-9]\d{0,4}$/.test(q.port)||+q.port>65535)))throw Error("Owner-pinned SSH destination required");
    const bot=deps.getProfile(db,q.source?.botId);
    const s=endpoint({...q.source,name:bot.name},true),dest=endpoint(q.destination);
    const keys=generateKeyPairSync("ed25519");
    const d=descriptor({version:1,id:randomUUID(),source:s,destination:dest,publicKey:keys.publicKey.export({format:"pem",type:"spki"})});
    sourceScope(db,d,null,deps);
    db.prepare("INSERT INTO peer_routes VALUES (?,?,?,?,?,?,?,?,?,?)").run(d.id,"out",JSON.stringify(d),
      keys.privateKey.export({format:"pem",type:"pkcs8"}),null,null,q.target,q.port||null,1,now);
    return d;
  }
  if(method==="peer.authorize"){
    owner(actor);
    const d=descriptor(data.route);
    const {bot}=destinationScope(db,d,deps);
    if(bot.inboxRoot!==d.destination.root)throw Error("Recipient has not enabled inbox for the approved workspace");
    const prior=db.prepare("SELECT * FROM peer_routes WHERE id=?").get(d.id);
    if(prior){
      if(prior.direction!=="in"||prior.descriptor!==JSON.stringify(d)||!prior.enabled)
        throw Error("Peer route ID already used or revoked");
      return publicRoute({...prior,descriptor:d},true);
    }
    const keys=generateKeyPairSync("x25519"),publicKey=keys.publicKey.export({format:"pem",type:"spki"});
    db.prepare("INSERT INTO peer_routes VALUES (?,?,?,?,?,?,?,?,?,?)").run(d.id,"in",JSON.stringify(d),null,
      publicKey,keys.privateKey.export({format:"pem",type:"pkcs8"}),null,null,1,now);
    return publicRoute({descriptor:d,enabled:1,recipientPublicKey:publicKey},true);
  }
  if(method==="peer.activate"){
    owner(actor);
    const approval=data.route?.result||data.route;
    const d=descriptor(approval),r=route(db,d.id,"out");
    if(!r.enabled||approval.enabled!==true||approval.activated!==true||!same(d,r.descriptor)||
      (data.route?.result&&data.route.nodeId!==d.destination.nodeId))throw Error("Peer approval does not match the offered route");
    sourceScope(db,d,null,deps);
    const scoped=db.prepare("SELECT serverFingerprint FROM peer_desktop_offers WHERE routeId=?").get(r.id);
    if(scoped&&scopedServerPin(db,r.target,r.port,d.destination.nodeId).fingerprint!==scoped.serverFingerprint)
      throw Error("Source-owned destination Server pin changed; this route cannot downgrade");
    const key=publicEncryptionKey(approval.recipientPublicKey).export({format:"pem",type:"spki"});
    const fingerprint=keyFingerprint(key);
    // The source owner must independently verify this exact public-key
    // fingerprint with the intended recipient owner. Do not silently pin a
    // key fetched over a possibly rebound SSH alias.
    if(typeof data.fingerprint!=="string"||!/^[a-f0-9]{64}$/.test(data.fingerprint)||
       data.fingerprint!==fingerprint||approval.recipientKeyFingerprint!==fingerprint)
      throw Error("Independently verified destination key fingerprint required");
    if(r.recipientPublicKey&&r.recipientPublicKey!==key)throw Error("Destination key changed; pair a new route");
    db.prepare("UPDATE peer_routes SET recipientPublicKey=? WHERE id=?").run(key,r.id);
    return publicRoute({...r,recipientPublicKey:key},true);
  }
  if(method==="peer.routes"){
    const rows=db.prepare("SELECT * FROM peer_routes ORDER BY rowid").all().map(r=>({...r,descriptor:JSON.parse(r.descriptor)}));
    if(!actor)return rows.map(r=>({...publicRoute(r,true),direction:r.direction,target:r.target,port:r.port}));
    return rows.filter(r=>r.direction==="out"&&r.enabled&&r.recipientPublicKey&&r.descriptor.source.botId===actor.botId&&
      r.descriptor.source.nodeId===actor.nodeId&&r.descriptor.source.root===deps.messageActorRoot(db,actor)).map(r=>publicRoute(r));
  }
  if(method==="peer.revoke"){
    owner(actor);
    if(!db.prepare("UPDATE peer_routes SET enabled=0 WHERE id=?").run(data.id).changes)throw Error("Peer route not found");
    return {id:data.id,revoked:true,activeExecutionsUnchanged:true};
  }
  if(method==="peer.send"){
    if(!actor)throw Error("A Bot credential is required to send a peer message");
    const r=route(db,data.id,"out"),d=r.descriptor;
    if(typeof data.key!=="string"||!keyPattern.test(data.key)||typeof data.body!=="string"||!data.body.trim()||Buffer.byteLength(data.body)>16384)
      throw Error("Valid peer message key and body (1–16384 bytes) required");
    const existing=db.prepare("SELECT * FROM peer_outbox WHERE routeId=? AND requestKey=?").get(r.id,data.key);
    if(existing){
      authorizedOut(db,existing,actor,deps);
      if(JSON.parse(existing.packet).envelope.body!==data.body)throw Error("Peer message key reused with different body");
      return outboundView(existing);
    }
    if(!r.enabled)throw Error("Peer route disabled");
    if(!r.recipientPublicKey)throw Error("Peer destination owner encryption approval not activated");
    sourceScope(db,d,actor,deps);
    const depth=(db.prepare("SELECT depth FROM message_routes WHERE taskId=?").get(actor.taskId)?.depth||0)+1;
    if(depth>4)throw Error("Automatic inbox chain limit reached");
    const count=db.prepare("SELECT (SELECT COUNT(*) FROM message_routes WHERE senderTaskId=?)+(SELECT COUNT(*) FROM peer_outbox WHERE senderTaskId=?) AS n").get(actor.taskId,actor.taskId).n;
    if(count>=20)throw Error("Per-task message limit reached");
    const e={version:1,id:randomUUID(),routeId:r.id,source:d.source,destination:d.destination,
      senderTaskId:actor.taskId,key:data.key,body:data.body,created:now,depth};
    const packet={envelope:e,signature:sign(null,Buffer.from(JSON.stringify(e)),r.privateKey).toString("hex")};
    const sealed=sealPacket(packet,r.recipientPublicKey);
    db.prepare("INSERT INTO peer_outbox VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(e.id,r.id,data.key,actor.taskId,JSON.stringify(packet),
      JSON.stringify(sealed.sealed),sealed.receiptKey,"pending",null,null,now,0,now,now);
    return outboundView(db.prepare("SELECT * FROM peer_outbox WHERE id=?").get(e.id));
  }
  if(method==="peer.get"){
    const row=db.prepare("SELECT * FROM peer_outbox WHERE id=?").get(data.id);
    authorizedOut(db,row,actor,deps);return outboundView(row);
  }
  if(method==="peer.deliver"){
    owner(actor);return acceptedInbound(db,data.packet,deps);
  }
  if(method==="peer.receipt"){
    owner(actor);
    const r=route(db,data.routeId,"in");
    destinationIdentity(db,r.descriptor,deps,true);
    const row=db.prepare("SELECT * FROM peer_inbound WHERE id=? AND routeId=?").get(data.id,r.id);
    return row?receipt(db,row,r):null;
  }
  if(method==="peer.next"){
    owner(actor);
    const rows=db.prepare("SELECT * FROM peer_outbox WHERE state IN ('pending','accepted','running','reconcile','unknown') AND nextAt<=? ORDER BY nextAt,rowid LIMIT 32").all(now);
    for(const row of rows){
      const r=route(db,row.routeId,"out");
      let dispatch=row.state==="pending";
      if(dispatch){
        let error=null;
        try{if(!r.enabled)throw Error("Peer route disabled");sourceScope(db,r.descriptor,null,deps);}
        catch(e){error=String(e.message).slice(0,800);}
        if(error){
          if(!row.attempted){
            db.prepare("UPDATE peer_outbox SET state='rejected',error=?,updated=? WHERE id=?").run(error,now,row.id);
            continue;
          }
          // A previous SSH call may already have committed remotely. Query
          // only; never submit a stale/disabled envelope after uncertainty.
          db.prepare("UPDATE peer_outbox SET state='reconcile',error=?,updated=? WHERE id=?").run(error,now,row.id);
          dispatch=false;
        }
      }
      db.prepare("UPDATE peer_outbox SET nextAt=?,attempted=1 WHERE id=?").run(now+3000,row.id);
      const scoped=db.prepare("SELECT serverFingerprint FROM peer_desktop_offers WHERE routeId=?").get(r.id);
      return {id:row.id,routeId:r.id,dispatch,target:r.target,port:r.port,nodeId:r.descriptor.destination.nodeId,
        ...(scoped?{serverFingerprint:scoped.serverFingerprint}:{}),
        packet:dispatch?JSON.parse(row.sealed):null};
    }
    return null;
  }
  if(method==="peer.record"){
    owner(actor);
    const row=db.prepare("SELECT * FROM peer_outbox WHERE id=?").get(data.id);
    if(!row||(terminal.has(row.state)&&row.state!=="unknown"))return null;
    const r=route(db,row.routeId,"out"),d=r.descriptor,v=data.receipt;
    if(v===undefined){
      db.prepare("UPDATE peer_outbox SET error=?,nextAt=?,updated=? WHERE id=?")
        .run("Remote peer receipt unconfirmed; reconcile the same message ID",now+5000,now,row.id);
      return null;
    }
    if(v===null){
      // Receipt-only query after stale/disabled or already accepted state.
      // No receipt is not definitive absence when a prior transport may
      // still commit. Never submit again through this query path.
      db.prepare("UPDATE peer_outbox SET state='reconcile',error=?,nextAt=?,updated=? WHERE id=?")
        .run("Remote receipt not yet available; no new submission will be made",now+30000,now,row.id);
      return null;
    }
    authenticateReceipt(v,row.receiptKey);
    if(v.id!==row.id||v.routeId!==r.id||!same(v.source,d.source)||!same(v.destination,d.destination)||
       v.primarySessionId!==d.destination.primaryId||(!terminal.has(v.state)&&!["accepted","running"].includes(v.state)))
      throw Error("Remote peer receipt identity mismatch");
    db.prepare("UPDATE peer_outbox SET state=?,receipt=?,error=?,nextAt=?,updated=? WHERE id=?")
      .run(v.state,JSON.stringify(v),v.error||null,now+(v.state==="unknown"?15000:2000),now,row.id);
    return outboundView(db.prepare("SELECT * FROM peer_outbox WHERE id=?").get(row.id));
  }
  throw Error("Unknown peer operation");
}
module.exports={schema,service,inboundError,provenance,historySources,sealPacket,validOutboxPage,outboxPageStart};
