// The explicit SSH opener may prepare a matching runtime once. It never
// upgrades a mismatched runtime or starts an already-pinned server via legacy
// SSH. A version mismatch may be inspected read-only using the already pinned
// key, without enabling application fallback, sealing, or replacing files.
import {OFFICIAL,officialLink} from "./update-check.js";
export const endpointKey=p=>JSON.stringify([p.target,String(p.port||"")]);
const releases=Object.freeze({
  "2.0.18":Object.freeze(["2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2","v2.0.18-preview.19"]),
  "2.0.19":Object.freeze(["398eaf8ffb9d3d65b7d3b63b3d3c375a90d14a73a2a59e58ab98d24507cb1198","v2.0.19-preview.20"]),
  "2.0.20":Object.freeze(["d796416730e22bb434c120e93f3ffa8bdcff3a2cb75c1f9bbcba469a4a0aefd8","v2.0.20-preview.21"]),
  "2.0.21":Object.freeze(["71d2e5dce44d7736054bece4fad85bd33890f5c1f1dc4a38589b846d8153f0c8","v2.0.21-preview.22"]),
  "2.0.22":Object.freeze(["f7c2a46cee0650611d6114f6ca8f2e1857eb89dc6f748d5d442ad57e0d731150","v2.0.22-preview.23"]),
  "2.0.24":Object.freeze(["ce459cff3ca4e9f67d596a4320a4a8e39a4ee1a4a505ee3d07ae0306e5b78fdc","v2.0.24-preview.25"]),
  "2.0.26":Object.freeze(["408511aad8cd1e2317ce06cc3b991019fd94be3f526a479c398c50c68e7d0fc2","v2.0.26-preview.27"]),
  "2.0.27":Object.freeze(["af6e2396e4d12c164b88fd8483c72fc6baa751dc0b35623b12430a34a4cc5c8c","v2.0.27-preview.28"])
});
// Preview24's exact published Windows bytes differ from its Mac/Linux
// package bytes. Only the locally fixed matching platform assets are offered.
const p24Tag="v2.0.23-preview.24";
const p24Variants=Object.freeze({
  "ebfeebec23e3558cf3279ea9f1dd9865469a5de0fe1aef31c6ea633942304c82":Object.freeze({variant:"canonical-mac-linux",platforms:Object.freeze(["mac-arm64","linux-x64"])}),
  "2cd24b88b409b0b60dc366d7e6792d7823899a4bcc952020dd702a150ebc4511":Object.freeze({variant:"windows-crlf",platforms:Object.freeze(["win-x64"])})
});
const p24Assets=Object.freeze({"mac-arm64":"Uwa-tauri-mac-arm64.zip","linux-x64":"Uwa_2.0.23_amd64.deb","win-x64":"Uwa_2.0.23_x64-setup.exe"});
export function matchingOldClient(p,status){
  const o=status?.upgradeObservation,proof=o?.proof,b=p?.binding,pin=status?.pin;
  if(status?.state!=="degraded"||status.busy||status.required!==true||status.previousSelected||
     o?.state!=="verified-older"||o.authenticated!==true||o.workspaceVerified!==true||
     o.upgradeSupported!==false||o.quiescenceVerified!==false||
     !pin||!b||!proof?.pin||!proof.binding||!b.nodeId||!b.root||b.root!==b.repoRoot||
     !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(b.base||"")||typeof b.branch!=="string"||
     !/^[a-f0-9]{64}$/.test(pin.fingerprint||"")||pin.created==null||
     o.nodeId!==pin.nodeId||pin.nodeId!==b.nodeId||
     !exact(pin,proof.pin,["nodeId","fingerprint","created"])||
     proof.target!==p.target||proof.port!==String(p.port||"")||proof.root!==p.root||p.root!==b.root||
     !exact(b,proof.binding,["nodeId","root","repoRoot","base","branch"]))return null;
  const shared=o.version==="2.0.26";
  if(shared?(!Array.isArray(o.matchingVersions)||o.matchingVersions.length!==2||
      o.matchingVersions[0]!=="2.0.25"||o.matchingVersions[1]!=="2.0.26"):Object.hasOwn(o,"matchingVersions"))return null;
  if(o.version==="2.0.23"){
    if(!Object.hasOwn(p24Variants,o.runtime))return null;
    const v=p24Variants[o.runtime],assets=v.platforms.map(platform=>({platform,url:OFFICIAL+"/download/"+p24Tag+"/"+p24Assets[platform]}));
    return assets.every(a=>officialLink(a.url,p24Tag,a.platform))?{version:o.version,tag:p24Tag,variant:v.variant,assets}:null;
  }
  if(!Object.hasOwn(releases,o.version))return null;
  const [runtime,tag]=releases[o.version];
  const url=OFFICIAL+"/tag/"+tag;
  return o.runtime===runtime&&officialLink(url,tag)?{version:o.version,tag,url,...(shared?{matchingVersions:["2.0.25","2.0.26"]}:{})}:null;
}
// Never-paired discovery is deliberately separate from the authenticated
// predecessor path. It proves installed bytes only, not Server health or key.
function unpairedObservation(p,status){
  const o=status?.unpairedObservation,b=p?.binding,scope=o?.scope;
  if(status?.state!=="incompatible"||status.busy||status.required!==false||status.pin||status.previousSelected||p?.serverRequired||
     o?.kind!=="unpaired-byte-observation"||o.authenticated!==false||
     !b||!b.nodeId||!b.root||!scope?.binding||o.nodeId!==b.nodeId||
     scope.target!==p.target||scope.port!==String(p.port||"")||scope.root!==p.root||p.root!==b.root||
     !exact(scope.binding,b,["nodeId","root","repoRoot","base","branch"])||
     !/^[a-f0-9]{64}$/.test(o.runtime||""))return null;
  return o;
}
export function matchingUnpairedClient(p,status){
  const o=unpairedObservation(p,status);
  if(!o?.known||typeof o.version!=="string")return null;
  const shared=o.version==="2.0.26";
  if(shared?(!Array.isArray(o.matchingVersions)||o.matchingVersions.length!==2||
      o.matchingVersions[0]!=="2.0.25"||o.matchingVersions[1]!=="2.0.26"):Object.hasOwn(o,"matchingVersions"))return null;
  if(o.version==="2.0.23"){
    if(!Object.hasOwn(p24Variants,o.runtime))return null;
    const v=p24Variants[o.runtime],assets=v.platforms.map(platform=>({platform,url:OFFICIAL+"/download/"+p24Tag+"/"+p24Assets[platform]}));
    return assets.every(a=>officialLink(a.url,p24Tag,a.platform))?{version:o.version,tag:p24Tag,variant:v.variant,assets}:null;
  }
  if(!Object.hasOwn(releases,o.version))return null;
  const [runtime,tag]=releases[o.version],url=OFFICIAL+"/tag/"+tag;
  return o.runtime===runtime&&officialLink(url,tag)?{version:o.version,tag,url,...(shared?{matchingVersions:["2.0.25","2.0.26"]}:{})}:null;
}
export function openMatchingUnpairedClient(p,status,currentProject,currentStatus,open,platform){
  if(p!==currentProject||status!==currentStatus)return false;
  const release=matchingUnpairedClient(p,status);
  if(!release)return false;
  if(release.variant){
    const asset=release.assets.find(a=>a.platform===platform);
    if(!asset||!officialLink(asset.url,release.tag,asset.platform))return false;
    open(asset.url,release.tag,asset.platform);return true;
  }
  if(platform!==undefined)return false;
  open(release.url,release.tag);return true;
}
export function canResetUnpaired(p,status){
  const o=unpairedObservation(p,status),review=status?.resetReview;
  return !!o&&o.known===true&&o.version==="2.0.18"&&o.runtime===releases["2.0.18"][0]&&
    review?.eligible===true&&review.nodeId===o.nodeId&&review.oldRuntime===o.runtime&&
    /^[a-f0-9]{64}$/.test(review.reviewToken||"")&&Array.isArray(review.blockers)&&review.blockers.length===0&&
    Number.isSafeInteger(review.backupBytes)&&review.backupBytes>=0&&review.counts&&
    ["profiles","tasks","primary_sessions","memories","server_identity","primary_queue","messages","delegations","worker_jobs","delegation_waiters","remote_task_sessions"].every(k=>Number.isSafeInteger(review.counts[k])&&review.counts[k]>=0)&&
    ["server_pins","server_pin_history","peer_routes","peer_outbox","peer_inbound","task_credentials"].every(k=>review.counts[k]===0)&&
    Object.values(review.counts).every(v=>Number.isSafeInteger(v)&&v>=0);
}
// Re-read the identical state object/scope at click, never use an older link.
export function openMatchingOldClient(p,status,currentProject,currentStatus,open,platform){
  if(p!==currentProject||status!==currentStatus)return false;
  const release=matchingOldClient(p,status);
  if(!release)return false;
  if(release.variant){
    const asset=release.assets.find(a=>a.platform===platform);
    if(!asset||!officialLink(asset.url,release.tag,asset.platform))return false;
    open(asset.url,release.tag,asset.platform);return true;
  }
  if(platform!==undefined)return false;
  open(release.url,release.tag);
  return true;
}
const exact=(a,b,fields)=>fields.every(k=>a?.[k]===b?.[k]);
export function serverSnapshotFor(p){
  return {target:p.target,port:p.port,root:p.root,binding:p.binding?{...p.binding}:null,serverRequired:!!p.serverRequired};
}
const installs=new Map();
export const serverInstallInFlight=p=>installs.has(endpointKey(p));
export async function inspectServerOnConnect(observed,{request,stage,wait,assertActive}){
  const snapshot=serverSnapshotFor(observed);
  stage("检测 Uwa Server","核对已安装版本、服务状态与本地信任");
  let status=await wait(request(snapshot,"remoteServerStatus"),45000,false);
  assertActive();
  if(status.state==="incompatible"&&!status.required){
    stage("旧版 Server 不兼容","已保留原运行时和数据；匹配客户端下载或明确备份重置需由你选择");
    return status;
  }
  if(status.state==="degraded"&&status.required&&status.pin&&snapshot.binding?.nodeId&&
      /runtime|integrity|version/i.test(String(status.error||""))){
    stage("检查旧 Server 版本","只读核验固定身份、旧运行时与升级阻塞；不会暂停任务或更换文件");
    let inspection;
    try{inspection=await wait(request({...snapshot,serverRequired:true},"remoteServerUpgradeStatus"),80000,false);}
    catch{assertActive();}
    assertActive();
    if(inspection){
      const bound={...status,upgradeObservation:inspection};
      const matching=matchingOldClient(snapshot,bound);
      const explanation=matching?
        (matching.matchingVersions?"已验证旧版 Uwa Server 运行时（Preview 26 / 27 字节相同，无法区分原客户端）；推荐匹配 Preview 27。":"已验证旧版 Uwa Server "+inspection.version+"。")+
        (matching.variant==="windows-crlf"?"此 Preview 24 运行时仅匹配原 Windows x64 安装包，其他平台不支持；":matching.variant==="canonical-mac-linux"?"此 Preview 24 运行时仅匹配原 macOS ARM64 或 Linux x64 安装包，Windows Preview 24 不支持；":"")+
        (inspection.reason==="active-or-unconfirmed-work"?"存在运行中、待处理或未确认的任务；":
          inspection.reason==="inactive-stage-awaiting-process-barrier"?"已有未启用的候选版本；":
          inspection.reason==="inactive-stage-unconfirmed"?"候选版本需核对；":"")+
        "尚不能证明整个节点可安全升级。未暂停、安装或切换 Server。":
        "旧运行时尚未通过独立身份与已知版本验证；未升级。";
      status={...bound,error:String(status.error||"")+"\n"+explanation};
    }
  }
  return status;
}
export async function prepareServerOnConnect(observed,{request,stage,wait,assertActive}){
  const snapshot=serverSnapshotFor(observed);
  const status=await inspectServerOnConnect(observed,{request,stage,wait,assertActive});
  // Only the known unpaired, missing/matching path may install/start.
  // Errors, unknown versions, and any previously configured trust fail closed.
  if(status.state!=="setup"||status.required||status.error||observed.serverRequired)
    return {observed,status,prompt:false,installed:false};
  const key=endpointKey(snapshot);
  if(installs.has(key))throw Error("该 SSH 主机上一次安装仍未确认，请等待后重新连接；未提交重复安装。");
  stage("准备 Uwa Server","正在自动安装或复用匹配的私有 runtime，并启动驻留服务");
  let work;
  work=Promise.resolve().then(()=>request(snapshot,"remoteServerInstall",{authorized:true})).finally(()=>{
    if(installs.get(key)===work)installs.delete(key);
  });
  installs.set(key,work);
  const installed=await wait(work,80000,true);assertActive();
  if(!installed?.nodeId)throw Error("Server 安装未返回已确认节点，请重新连接核对");
  stage("核对远端节点","重新读取规范工作区与 Git 基线");
  const again=await wait(request({...observed,binding:snapshot.binding},"info"),45000,false);assertActive();
  const next={...observed,...again};
  if(next.binding?.nodeId!==installed.nodeId||next.root!==observed.root||
     (observed.binding&&!exact(next.binding,observed.binding,["nodeId","root","repoRoot","base","branch"]))||
     (!observed.binding&&!exact(next,observed,["head","branch","repository"])))
    throw Error("Server 已准备，但工作区或节点在重新连接时变化；请核对后重新连接。");
  stage("核对 Server 身份","确认版本，等待首次独立加密指纹验证");
  const checked=await wait(request(serverSnapshotFor(next),"remoteServerStatus"),45000,false);assertActive();
  return {observed:next,status:checked,prompt:checked.state==="setup"&&!checked.required&&!checked.error,installed:!!installed.installed};
}
