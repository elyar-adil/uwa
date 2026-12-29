#!/usr/bin/env bash
# Exact published runtimes, disposable loopback SSH identities, zero model calls.
# Existing exact release Git objects and the verified public P24 setup bytes.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
published=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-p24-release.XXXXXX")
trap 'rm -rf "$published"' EXIT
if [[ "${UWA_UPGRADE_NEW_ONLY:-0}" != 1 ]]; then python checks/p24-release-runtime.py --output "$published/windows"; fi
run_case() (
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-prior-proof.XXXXXX")
# The executable fixture is CommonJS even when a runner uses a temp root under
# this repository (type: module); do not accidentally launch an ESM stub.
printf '{"type":"commonjs"}\n' > "$temp/package.json"
pid=
cleanup(){
  if [[ -f "$temp/client" && -f "$temp/old/cli.cjs" ]]; then
    UWA_SSH_CONFIG="$temp/client" node "$temp/old/cli.cjs" service stop --ssh uwa-ci >/dev/null 2>&1 || \
      HOME="$temp/home" UWA_STATE_DIR="$temp/home/.uwa/service" node "$temp/old/cli.cjs" service stop >/dev/null 2>&1 || true
  fi
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir "$temp/old"
old_revision="$1"
version="$2"
variant="${3:-}"
echo "BEGIN actual historical SSH fixture $version $variant exact source $old_revision"
git -C "${UWA_UPGRADE_SOURCE_REPO:-.}" archive "$old_revision" | tar -x -C "$temp/old"
if [[ -n "$variant" ]]; then
  mkdir "$temp/other"
  if [[ "$variant" == windows-crlf ]]; then
    cp -a "$temp/old/." "$temp/other/"
    cp -a "$published/windows/." "$temp/old/"
  elif [[ "$variant" == canonical-mac-linux ]]; then
    cp -a "$published/windows/." "$temp/other/"
  else
    exit 1
  fi
fi
mkdir -m 700 "$temp/home" "$temp/bin"
ln -s "$(command -v node)" "$temp/bin/node"
printf 'export PATH=%q:$PATH\n' "$temp/bin" > "$temp/home/.profile"
cat > "$temp/bin/opencode" <<'FIXTURE'
#!/usr/bin/env node
const fs=require("node:fs");
let prompt="";
process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
  fs.appendFileSync("upgrade-provider-trace","start\n");
  console.log(JSON.stringify({type:"step_start",sessionID:"upgrade-fixture"}));
  if(prompt.includes("HOLD_UPGRADE_FIXTURE"))setInterval(()=>{},1000);
  else console.log(JSON.stringify({type:"text",sessionID:"upgrade-fixture",part:{text:"fixture reply"}}));
});
FIXTURE
chmod 700 "$temp/bin/opencode"

ssh-keygen -q -t ed25519 -N '' -f "$temp/client-key"
ssh-keygen -q -t ed25519 -N '' -f "$temp/host-key"
ssh-keygen -q -t ed25519 -N '' -f "$temp/wrong-key"
cp "$temp/client-key.pub" "$temp/authorized"
chmod 600 "$temp/authorized"
cat > "$temp/force" <<EOF
#!/bin/sh
export HOME='$temp/home'
export PATH='$temp/bin':\$PATH
exec sh -c "\$SSH_ORIGINAL_COMMAND"
EOF
chmod 700 "$temp/force"
port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
cat > "$temp/sshd_config" <<EOF
Port $port
ListenAddress 127.0.0.1
HostKey $temp/host-key
PidFile $temp/sshd.pid
AuthorizedKeysFile $temp/authorized
AllowUsers $(id -un)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PubkeyAuthentication yes
UsePAM no
AllowTcpForwarding no
PermitTunnel no
X11Forwarding no
ForceCommand $temp/force
EOF
/usr/sbin/sshd -D -e -f "$temp/sshd_config" > "$temp/sshd.log" 2>&1 &
pid=$!
sleep 1
if ! kill -0 "$pid" 2>/dev/null; then cat "$temp/sshd.log"; exit 1; fi
printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$temp/host-key.pub")" > "$temp/known_hosts"
printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$temp/wrong-key.pub")" > "$temp/wrong_hosts"
cat > "$temp/client" <<EOF
Host uwa-ci
    HostName 127.0.0.1
    User $(id -un)
    Port $port
    IdentityFile $temp/client-key
    IdentitiesOnly yes
    UserKnownHostsFile $temp/known_hosts
    GlobalKnownHostsFile /dev/null
EOF
export UWA_SSH_CONFIG="$temp/client"
export UWA_STATE_DIR="$temp/client-state"

node "$temp/old/cli.cjs" service start --ssh uwa-ci > "$temp/start"
HOME="$temp/home" UWA_STATE_DIR="$temp/home/.uwa/service" node "$temp/old/cli.cjs" server key > "$temp/key"
remote_node=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/key")
fingerprint=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["fingerprint"])' "$temp/key")
node "$temp/old/cli.cjs" server trust --ssh uwa-ci --node "$remote_node" --fingerprint "$fingerprint" > "$temp/pin"
repo="$temp/home/upgrade repo"
mkdir "$repo"
git -C "$repo" init -q --initial-branch=main
git -C "$repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm fixture
node "$temp/old/cli.cjs" bot create --name UpgradeFixture --engine opencode --inbox-root "$repo" --ssh uwa-ci > "$temp/bot"
bot=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/bot")
node "$temp/old/cli.cjs" session primary "$bot" --root "$repo" --ssh uwa-ci --node "$remote_node" > "$temp/primary"
node - "$temp" "$repo" "$version" "$variant" <<'NODE'
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),{execFileSync}=require("node:child_process");
const [dir,root,version,variant]=process.argv.slice(2),read=f=>JSON.parse(fs.readFileSync(path.join(dir,f),"utf8"));
const oldDir=path.join(dir,"old"),oldChannel=require(path.join(oldDir,"remote-channel.cjs"));
const channel=require("./remote-channel.cjs"),remote=require("./remote-daemon.cjs"),identity=require("./server-identity.cjs"),backend=require("./backend.cjs");
const prior=read("start"),pin=read("pin"),botId=read("bot").result.id,primaryId=read("primary").result.id;
const binding={nodeId:pin.nodeId,root,repoRoot:root,branch:"main",base:execFileSync("git",["-C",root,"rev-parse","HEAD"],{encoding:"utf8"}).trim()};
const scope={binding,id:primaryId,botId},endpoint={target:"uwa-ci",root,binding,serverRequired:true};
const inspect=()=>backend.request({...endpoint,op:"remoteServerUpgradeStatus"});
const old=(method,data={})=>oldChannel.request(pin,method,data);
const runtimeDir=path.join(dir,"home",".uwa","remote-runtime"),file=path.join(runtimeDir,"worker.py");
const snapshot=()=>Object.fromEntries(fs.readdirSync(runtimeDir).sort().map(name=>[name,crypto.createHash("sha256").update(fs.readFileSync(path.join(runtimeDir,name))).digest("hex")]));
const before=snapshot(),keyBefore=read("key");
const wait=async fn=>{const end=Date.now()+12000;while(Date.now()<end){const x=await fn();if(x)return x;await new Promise(r=>setTimeout(r,80));}throw Error("Timed out waiting for upgrade fixture");};
(async()=>{
  assert.notEqual(remote.runtimeFingerprint(),prior.runtime);
  const descriptor=remote.knownUpgradeRuntime(prior.runtime);
  if(version==="baseline-6d23372"){
    assert.equal(descriptor,null);
    const frames=channel.stats.requests;
    const health=await backend.request({...endpoint,op:"remoteServerStatus"});
    assert.equal(health.state,"degraded");
    await assert.rejects(backend.request({...endpoint,op:"remotePrimaryCatalog"}),/runtime|version|integrity/i);
    const report=await inspect();
    assert.equal(report.authenticated,false);assert.equal(report.reason,"unknown-runtime");assert(!report.proof);
    const {matchingOldClient}=await import("./ssh-connect.js");
    assert.equal(matchingOldClient(endpoint,{...health,upgradeObservation:report}),null);
    assert.equal(channel.stats.requests,frames,"unpublished mismatched bytes cannot execute application frames");
    assert.deepEqual(snapshot(),before);
    assert(!fs.existsSync(path.join(dir,"home",".uwa","remote-upgrade.json")));
    console.log("PASS exact prior main 6d23372 is not guessed to be a published matching client");
    return;
  }
  assert.equal(descriptor.version,version);
  if(version==="2.0.26")assert.deepEqual(descriptor.matchingVersions,["2.0.25","2.0.26"]);
  if(variant){
    assert.equal(descriptor.packageVariant,variant);
    const otherDir=path.join(dir,"other"),otherRemote=require(path.join(otherDir,"remote-daemon.cjs")),otherChannel=require(path.join(otherDir,"remote-channel.cjs"));
    try{
      assert.notEqual(otherRemote.runtimeFingerprint(),prior.runtime);
      const same=await old("server.status",{});assert.equal(same.runtime,prior.runtime);assert.equal(same.active,0);
      await assert.rejects(otherRemote.remoteService("status","uwa-ci",null),/runtime|version|integrity/i);
      await assert.rejects(otherChannel.request(pin,"server.status",{}),/runtime|version|integrity|manifest/i);
      const again=await old("server.status",{});assert.equal(again.runtime,prior.runtime);assert.equal(again.active,0);
      assert.deepEqual(snapshot(),before);
      console.log("PASS actual public P24 same-variant signed read and cross-variant ordinary/signed refusal",variant);
    }finally{otherChannel.closeAll();}
  }
  assert.equal(remote.runtimeFingerprint(descriptor.manifest),prior.runtime);
  assert.deepEqual(before,descriptor.manifest);
  const frames=channel.stats.requests;
  await assert.rejects(backend.request({...endpoint,op:"remotePrimaryCatalog"}),/runtime|version|integrity/i);
  assert.equal(channel.stats.requests,frames,"normal application remains closed");
  const report=await inspect();
  assert.equal(report.authenticated,true);assert.equal(report.version,version);assert.equal(report.runtime,prior.runtime);
  if(version==="2.0.26")assert.deepEqual(report.matchingVersions,["2.0.25","2.0.26"]);
  assert.equal(report.active,0);assert(!report.upgradeSupported&&!report.quiescenceVerified);
  assert.equal(report.workspaceVerified,true);
  assert.deepEqual(report.proof,{pin:{nodeId:pin.nodeId,fingerprint:pin.fingerprint,created:pin.created},target:endpoint.target,port:"",root,binding});
  const {matchingOldClient,openMatchingOldClient}=await import("./ssh-connect.js");
  const health=await backend.request({...endpoint,op:"remoteServerStatus"}),state={...health,upgradeObservation:report};
  const release=matchingOldClient(endpoint,state);
  assert.equal(release.tag,"v"+version+"-preview."+({"2.0.18":19,"2.0.19":20,"2.0.20":21,"2.0.21":22,"2.0.22":23,"2.0.23":24,"2.0.24":25,"2.0.26":27,"2.0.27":28}[version]));
  const opened=[],open=(...a)=>opened.push(a);
  if(variant){
    assert.equal(release.variant,variant);
    const base="https://github.com/elyar-adil/uwa/releases/download/v2.0.23-preview.24/";
    const expected=variant==="windows-crlf"?[["win-x64",base+"Uwa_2.0.23_x64-setup.exe"]]:[["mac-arm64",base+"Uwa-tauri-mac-arm64.zip"],["linux-x64",base+"Uwa_2.0.23_amd64.deb"]];
    assert.deepEqual(release.assets,expected.map(([platform,url])=>({platform,url})));
    assert.equal(openMatchingOldClient(endpoint,state,endpoint,state,open),false);
    for(const platform of ["mac-arm64","linux-x64","win-x64"])assert.equal(openMatchingOldClient(endpoint,state,endpoint,state,open,platform),expected.some(a=>a[0]===platform));
    assert.deepEqual(opened,expected.map(([platform,url])=>[url,release.tag,platform]));
  }else{
    assert(openMatchingOldClient(endpoint,state,endpoint,state,open));
    assert.deepEqual(opened,[["https://github.com/elyar-adil/uwa/releases/tag/"+release.tag,release.tag]]);
  }
  assert.equal(channel.stats.requests-frames,version==="2.0.18"?2:3);
  assert.equal(matchingOldClient({...endpoint,binding:{...binding,base:"a".repeat(40)}},state),null);
  await assert.rejects(backend.request({...endpoint,binding:{...binding,base:"a".repeat(40)},op:"remoteServerUpgradeStatus"}),/workspace identity\/base mismatch/);
  if(version==="2.0.18"){assert.equal(report.reason,"legacy-no-maintenance-fence");assert.equal(report.blockers,null);}
  else{assert.equal(report.reason,"awaiting-process-barrier");assert(Object.values(report.blockers).every(n=>n===0));}
  const after=channel.stats.requests,other=crypto.generateKeyPairSync("ed25519").publicKey.export({format:"pem",type:"spki"});
  await assert.rejects(channel.probeUpgradeRuntime({...pin,publicKey:other,fingerprint:identity.fingerprint(other)}),/signature|mismatch/i);
  await assert.rejects(channel.probeUpgradeRuntime({...pin,nodeId:crypto.randomUUID()}),/node/i);
  assert.equal(channel.stats.requests,after,"wrong key/node must fail before an application frame");
  const original=fs.readFileSync(file);
  fs.appendFileSync(file,"\n# harmless disposable tampered file\n");
  try{
    const tampered=await inspect();assert.equal(tampered.authenticated,false);assert.equal(tampered.reason,version==="2.0.27"?"unknown-large-runtime":"unknown-runtime");assert(!tampered.proof);assert.equal(matchingOldClient(endpoint,{...health,upgradeObservation:tampered}),null);
    assert.equal(channel.stats.requests,after,"unknown digest cannot execute old code");
  }finally{fs.writeFileSync(file,original);}
  if(version==="2.0.27"){
    // The known larger runtime also rejects same-length modified bytes;
    // exact size alone never permits an authenticated old-runtime channel.
    const sameLength=Buffer.from(original);sameLength[0]^=1;fs.writeFileSync(file,sameLength);
    try{
      const unknown=await inspect();assert.equal(unknown.authenticated,false);assert.equal(unknown.reason,"unknown-large-runtime");
      assert(!unknown.proof);assert.equal(channel.stats.requests,after);
    }finally{fs.writeFileSync(file,original);}
  }
  const extra=path.join(runtimeDir,"fixture-extra");
  fs.writeFileSync(extra,"extra",{mode:0o600,flag:"wx"});
  try{
    const unknown=await inspect();assert.equal(unknown.authenticated,false);assert.equal(unknown.reason,"unknown-inventory");
    assert.equal(channel.stats.requests,after);
  }finally{fs.unlinkSync(extra);}
  if(version!=="2.0.18"){
    const queued=await old("primary.queueEnqueue",{...scope,key:"upgrade-hold",body:"HOLD_UPGRADE_FIXTURE"});
    const running=await wait(async()=>{const v=await old("primary.desktopView",scope);return v.queue.find(q=>q.id===queued.id&&q.state==="running");});
    await wait(async()=>{
      const current=(await old("primary.desktopView",scope)).turns.find(t=>t.id===running.taskId);
      if(current&&["failed","cancelled","unknown","completed"].includes(current.state)&&!fs.existsSync(path.join(root,"upgrade-provider-trace"))){
        const env={...process.env,HOME:path.join(dir,"home"),UWA_STATE_DIR:path.join(dir,"home",".uwa","service")};
        const log=execFileSync(process.execPath,[path.join(oldDir,"cli.cjs"),"task","events",running.taskId],{env,encoding:"utf8"});
        throw Error("Historical fixture provider did not begin real hold: "+JSON.stringify({state:current.state,error:current.error,fixtureEvents:JSON.parse(log)}).slice(0,3000));
      }
      return fs.existsSync(path.join(root,"upgrade-provider-trace"));
    });
    const active=await inspect();
    assert.equal(active.reason,"active-or-unconfirmed-work");assert(active.active>=1&&active.blockers.tasks>=1);
    assert.equal((await old("primary.desktopView",scope)).queue.find(q=>q.id===queued.id).taskId,running.taskId);
    assert.equal(fs.readFileSync(path.join(root,"upgrade-provider-trace"),"utf8"),"start\n");
    await old("primary.queueStop",{...scope,queueId:queued.id});
    await wait(async()=>{const v=await old("primary.desktopView",scope);return v.turns.find(t=>t.id===running.taskId&&t.state==="cancelled");});
    const m=await old("maintenance.status",{}),oldProofs=oldChannel.stats.proofs;
    assert(Object.values(m.blockers).every(n=>n===0));
    const sealed=await old("maintenance.seal",{nodeId:pin.nodeId,runtime:prior.runtime,key:"upgrade-discovery-seal",expectedLastEpoch:m.lastEpochId});
    assert(sealed.admissionSealed);assert(!sealed.quiescenceVerified&&!sealed.upgradeSupported);
    await assert.rejects(old("primary.queueEnqueue",{...scope,key:"must-not-admit",body:"MUST NOT EXECUTE"}),/maintenance|sealed|admission/i);
    assert.equal(oldChannel.stats.proofs,oldProofs,"same pre-authenticated channel fenced at application admission");
    const sealedDbFile=path.join(dir,"home",".uwa","service","state.sqlite");
    const sealedDigest=()=>crypto.createHash("sha256").update(fs.readFileSync(sealedDbFile)).digest("hex");
    const sealedDb=sealedDigest();
    const absent=await inspect();assert.equal(absent.admissionSealed,true);assert.equal(absent.candidate.state,"absent");
    assert.equal(sealedDigest(),sealedDb,"read-only inspection preserves sealed SQLite bytes");
    if(["2.0.20","2.0.21","2.0.22","2.0.23","2.0.24","2.0.26","2.0.27"].includes(version)){
      // Explicit fixture-only owner stage through the OLD supported protocol,
      // never through inspection or Connect. The synthetic candidate cannot
      // be treated as trusted source and must not run its execution sentinel.
      // Exact historical Preview 22 fixture remains below the OLD receiver's
      // legacy raw limit even as the current enrolled v2 runtime grows.
      const files=require("./checks/legacy-bounded-candidate.cjs")();
      const sentinel=path.join(dir,"candidate-executed");
      files["nodes.cjs"]+="\nrequire('node:fs').writeFileSync("+JSON.stringify(sentinel)+",'unexpected');\n";
      const candidateManifest=Object.fromEntries(Object.entries(files).map(([n,text])=>[n,crypto.createHash("sha256").update(text,"utf8").digest("hex")]));
      const candidateRuntime=remote.runtimeFingerprint(candidateManifest);
      const fields={nodeId:pin.nodeId,runtime:prior.runtime,serverFingerprint:pin.fingerprint,epochId:sealed.epoch.id,key:"upgrade-discovery-inactive",sourceRevision:"a".repeat(40),candidateRuntime,manifest:candidateManifest,files};
      assert(Object.values(files).reduce((n,text)=>n+Buffer.byteLength(text),0)<=350*1024,"legacy raw bundle limit must remain intact");
      assert(Buffer.byteLength(JSON.stringify({id:crypto.randomUUID(),method:"maintenance.candidateStage",data:fields}))<400*1024);
      const raw=Object.values(files).reduce((n,text)=>n+Buffer.byteLength(text),0);
      const oversized={...files,"nodes.cjs":files["nodes.cjs"]+"x".repeat(351*1024-raw)};
      const oversizeManifest=Object.fromEntries(Object.entries(oversized).map(([n,text])=>[n,crypto.createHash("sha256").update(text,"utf8").digest("hex")]));
      const oversize={...fields,files:oversized,manifest:oversizeManifest,candidateRuntime:remote.runtimeFingerprint(oversizeManifest)};
      assert(Buffer.byteLength(JSON.stringify({id:crypto.randomUUID(),method:"maintenance.candidateStage",data:oversize}))<400*1024,"raw cap refusal must reach the old signed application");
      await assert.rejects(old("maintenance.candidateStage",oversize),/bounded bundle size/);
      assert.equal((await inspect()).candidate.state,"absent");
      assert.equal(sealedDigest(),sealedDb);
      const stage=await old("maintenance.candidateStage",fields);assert.equal(stage.state,"validated-inactive");assert.equal(stage.executed,false);
      const staged=await inspect();assert.equal(staged.reason,"inactive-stage-awaiting-process-barrier");
      assert.deepEqual(staged.candidate,{state:"validated-inactive",runtime:candidateRuntime,epochId:sealed.epoch.id});
      assert(!Object.hasOwn(staged.candidate,"manifest")&&!Object.hasOwn(staged.candidate,"key"));
      assert(!fs.existsSync(sentinel),"inspection never executes candidate");
      const stagedFile=path.join(dir,"home",".uwa","maintenance-candidates",sealed.epoch.id,"nodes.cjs"),stagedBytes=fs.readFileSync(stagedFile);
      fs.appendFileSync(stagedFile,"\n// fixture tamper");
      try{
        const unconfirmed=await inspect();assert.equal(unconfirmed.candidate.state,"unconfirmed");assert(!unconfirmed.upgradeSupported);
      }finally{fs.writeFileSync(stagedFile,stagedBytes);}
      assert(!fs.existsSync(sentinel));
      assert.equal(sealedDigest(),sealedDb,"stage file and read-only candidate inspection preserve sealed SQLite bytes");
    }
    await old("maintenance.release",{nodeId:pin.nodeId,runtime:prior.runtime,id:sealed.epoch.id});
    // Fixture-only process/lease expiration. Make an isolated tracked
    // admission without a provider launch, then expire its lease through
    // the production task.list path; no real work is replayed or inferred.
    const env={...process.env,HOME:path.join(dir,"home"),UWA_STATE_DIR:path.join(dir,"home",".uwa","service")};
    execFileSync(process.execPath,["-e",`const s=require(${JSON.stringify(path.join(oldDir,"service.cjs"))});const path=require("node:path");const r=s.trackedRun({botId:${JSON.stringify(botId)},root:${JSON.stringify(root)},agent:"opencode",prompt:"fixture-only orphan"},()=>{},()=>({kill(){}}));const {fixtureDbTransaction}=require(${JSON.stringify(path.resolve("./checks/fixture-db-transaction.cjs"))});const result=fixtureDbTransaction(path.join(process.env.UWA_STATE_DIR,"state.sqlite"),db=>db.prepare("UPDATE tasks SET updated=0 WHERE id=?").run(r.id));if(result.changes!==1)throw Error("Fixture orphan expiration must update exactly one task");process.exit(0);`],{env,encoding:"utf8"});
    const unknown=JSON.parse(execFileSync(process.execPath,[path.join(oldDir,"cli.cjs"),"task","list"],{env,encoding:"utf8"}));
    assert(unknown.some(t=>t.state==="unknown"));
    const unknownStatus=await inspect();assert.equal(unknownStatus.reason,"active-or-unconfirmed-work");assert(unknownStatus.blockers.tasks>=1);
    assert(!unknownStatus.upgradeSupported&&!unknownStatus.quiescenceVerified);
  }
  await assert.rejects(backend.request({...endpoint,op:"remotePrimaryCatalog"}),/runtime|version|integrity/i);
  assert.deepEqual(snapshot(),before);
  const afterStatus=JSON.parse(execFileSync(process.execPath,[path.join(oldDir,"cli.cjs"),"service","status","--ssh","uwa-ci"],{encoding:"utf8"}));
  assert.equal(afterStatus.pid,prior.pid);assert.equal(afterStatus.runtime,prior.runtime);
  const keyAfter=JSON.parse(execFileSync(process.execPath,[path.join(oldDir,"cli.cjs"),"server","key"],{env:{...process.env,HOME:path.join(dir,"home"),UWA_STATE_DIR:path.join(dir,"home",".uwa","service")},encoding:"utf8"}));
  assert.equal(keyAfter.fingerprint,keyBefore.fingerprint);
  assert(!fs.existsSync(path.join(dir,"home",".uwa","remote-upgrade.json")));
  assert(!fs.existsSync(path.join(dir,"home",".uwa","remote-runtime.previous")));
  console.log("PASS",version,variant,"actual signed read-only upgrade inspection, wrong key/node + unknown bytes fail before payload, no current fallback, active runtime/key/PID preserved"+(version==="2.0.18"?"":", actual active/unknown blockers and preauthenticated application seal")+(["2.0.20","2.0.21","2.0.22","2.0.23","2.0.24","2.0.26","2.0.27"].includes(version)?", inactive candidate and tamper status":""));
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{channel.closeAll();oldChannel.closeAll();});
NODE
if [[ -n "$variant" && "${UWA_P24_GUI:-1}" == 1 ]]; then
  # A printed assertion line is not a completed GUI gate. The owned process
  # group must exit cleanly before removing its profile or reporting PASS.
  profile="$temp/p24-gui-profile"
  mkdir -m 700 "$profile"
  echo "BEGIN actual Preview24 GUI $variant"
  UWA_P24_MATCHING_ROOT="$repo" UWA_P24_MATCHING_VARIANT="$variant" UWA_P24_MATCHING_PROFILE="$profile" \
    timeout --signal=TERM --kill-after=5s 100s xvfb-run -a node_modules/.bin/electron --no-sandbox checks/p24-matching-desktop.cjs
  echo "PASS actual Electron exact authenticated Preview24 matching platform links only $variant (process exited zero)"
fi
if [[ "${UWA_NEW_MATCHING_GUI:-0}" == 1 && ( "$old_revision" == 45a0b9690408db37e8cb6c2834693e538dd48037 || "$old_revision" == e32e9744c7e0413f3bd0eb5b3e43c1f3ddb8a635 ) ]]; then
  profile="$temp/new-matching-gui-profile"
  mkdir -m 700 "$profile"
  export UWA_NEW_MATCHING_ROOT="$repo" UWA_NEW_MATCHING_VERSION="$version" UWA_NEW_MATCHING_PROFILE="$profile"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    timeout --signal=TERM --kill-after=5s 100s node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/preview26-28-matching-desktop.cjs
  else
    timeout --signal=TERM --kill-after=5s 100s xvfb-run -a node_modules/.bin/electron --no-sandbox checks/preview26-28-matching-desktop.cjs
  fi
  echo "PASS actual matching published runtime GUI process exited zero $version"
fi
echo "END actual historical SSH fixture assertions $version $variant; owner cleanup follows"
)
if [[ "${UWA_UPGRADE_NEW_ONLY:-0}" == 1 ]]; then
  run_case 915232bd8b9db4626275c46454b3e68dc3b83788 2.0.26
  run_case 45a0b9690408db37e8cb6c2834693e538dd48037 2.0.26
  run_case e32e9744c7e0413f3bd0eb5b3e43c1f3ddb8a635 2.0.27
else
run_case b8b9f27ce16cf236fa45714e2c53822da18e785d 2.0.18
run_case f63730d58b477d97e971bc958d40fba061210755 2.0.19
run_case f1cd9cf34c26e5388ae241cf0ac2bbdd2ab1aa02 2.0.20
run_case 3cc670415e28fec4700f5dc6589136df45fe9603 2.0.21
run_case c75931d66e8c469fba3e359abcf010123cc873ea 2.0.22
run_case 0548c67d69b4138b20a7b9ae8c3188d16c09b24a 2.0.23 canonical-mac-linux
run_case 0548c67d69b4138b20a7b9ae8c3188d16c09b24a 2.0.23 windows-crlf
run_case 7643d5c6b1e2470007bf7be2e7e2ee8d2c5ee21d 2.0.24
run_case 6d23372d5b1c27fd05a8512eae04d75e61369367 baseline-6d23372
fi
