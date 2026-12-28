#!/usr/bin/env bash
# Targeted persistent authenticated Server channel acceptance, using real unprivileged OpenSSH and disposable fixture accounts.
# Does not alter system SSH configuration, user credentials or any real project.
set -Eeuo pipefail
trap 'echo "server targeted fixture failed at line $LINENO" >&2' ERR
cd "$(dirname "$0")/.."
# OpenSSH StrictModes rejects authorized_keys below world-writable /tmp
# on hosted Ubuntu. Keep fixture keys under the runner-owned temp directory.
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-ssh.XXXXXX")
pid=
pid2=
task=
local_task=
local_state=
peer_state=
remote_job=
remote_node=
cleanup() {
  if [[ -n "$peer_state" ]]; then UWA_STATE_DIR="$peer_state" node cli.cjs service stop >/dev/null 2>&1 || true; fi
  if [[ -n "$local_state" ]]; then
    if [[ -n "$local_task" ]]; then UWA_STATE_DIR="$local_state" node cli.cjs bot stop "$local_task" >/dev/null 2>&1 || true; fi
    sleep 1
    UWA_STATE_DIR="$local_state" node cli.cjs service stop >/dev/null 2>&1 || true
  fi
  if [[ -f "$temp/client" ]]; then
    if [[ -n "$remote_job" && -n "$remote_node" ]]; then
      UWA_SSH_CONFIG="$temp/client" node cli.cjs worker cancel "$remote_job" --ssh uwa-ci --node "$remote_node" >/dev/null 2>&1 || true
      sleep 1
    fi
    if [[ -n "$task" ]]; then
      UWA_SSH_CONFIG="$temp/client" node cli.cjs bot stop "$task" --ssh uwa-ci >/dev/null 2>&1 || true
      sleep 1
    fi
    UWA_SSH_CONFIG="$temp/client" node cli.cjs service stop --ssh uwa-ci >/dev/null 2>&1 || true
  fi
  if [[ -n "$pid2" ]]; then UWA_SSH_CONFIG="$temp/client" node cli.cjs service stop --ssh uwa-ci-2 >/dev/null 2>&1 || true; fi
  if [[ -n "$pid2" ]]; then kill "$pid2" 2>/dev/null || true; wait "$pid2" 2>/dev/null || true; fi
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir -m 700 "$temp/home" "$temp/bin"
ln -s "$(command -v node)" "$temp/bin/node"
printf 'export PATH=%q:$PATH\n' "$temp/bin" > "$temp/home/.profile"
ssh-keygen -q -t ed25519 -N '' -f "$temp/client-key"
ssh-keygen -q -t ed25519 -N '' -f "$temp/host-key"
ssh-keygen -q -t ed25519 -N '' -f "$temp/wrong-key"
cp "$temp/client-key.pub" "$temp/authorized"
chmod 600 "$temp/authorized"
cat > "$temp/force" <<EOF
#!/bin/sh
export HOME='$temp/home'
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
cp "$temp/client" "$temp/bad-client"
sed -i "s|$temp/known_hosts|$temp/wrong_hosts|" "$temp/bad-client"
if UWA_SSH_CONFIG="$temp/bad-client" node cli.cjs service start --ssh uwa-ci > "$temp/bad-result"; then
  echo "Host key mismatch was not rejected"; exit 1
fi
grep -qi 'host key' "$temp/bad-result"
test ! -e "$temp/home/.uwa"
export UWA_SSH_CONFIG="$temp/client"
# Guided desktop API uses an explicit install authorization and verifies an
# unregistered endpoint in both probe and start before mutation.
UWA_STATE_DIR="$temp/guided-client" node - <<'NODE' > "$temp/first"
const assert=require("node:assert/strict"),backend=require("./backend.cjs");
(async()=>{
  const q={op:"remoteServerInstall",target:"uwa-ci",root:"~"};
  await assert.rejects(backend.request(q),/authorization/);
  const result=await backend.request({...q,authorized:true});
  console.log(JSON.stringify(result));
})().catch(e=>{console.error(e);process.exitCode=1});
NODE
node cli.cjs service start --ssh uwa-ci > "$temp/second"
node cli.cjs service status --ssh uwa-ci > "$temp/status"
python3 - "$temp" <<'PY'
import json
from pathlib import Path
import sys
p=Path(sys.argv[1])
a,b,c=[json.loads((p/f).read_text()) for f in ('first','second','status')]
assert a['installed'] and not b['installed']
assert a['pid']==b['pid']==c['pid']
assert a['runtime']==b['runtime']==c['runtime']
runtime=p/'home/.uwa/remote-runtime'
assert runtime.stat().st_mode & 0o777 == 0o700
d=json.loads((p/'home/.uwa/service/daemon.json').read_text())
port=f"{d['port']:04X}"
for line in Path('/proc/net/tcp').read_text().splitlines()[1:]:
    fields=line.split()
    if fields[1].endswith(':'+port) and fields[3]=='0A':
        assert fields[1].startswith('0100007F:'),line
        break
else:
    raise AssertionError('daemon loopback listener not found')
PY
# An actual installed oversized current bundle is observable only as its
# exact local manifest. The old generic cap and signed proof remain separate.
node - "$temp" <<'NODE'
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const remote=require("./remote-daemon.cjs"),channel=require("./remote-channel.cjs");
const {execFileSync}=require("node:child_process"),base=process.argv[2];
const first=JSON.parse(fs.readFileSync(path.join(base,"first"))),runtime=path.join(base,"home/.uwa/remote-runtime");
const owner=(...args)=>JSON.parse(execFileSync(process.execPath,["cli.cjs",...args],{env:{...process.env,HOME:path.join(base,"home"),UWA_STATE_DIR:path.join(base,"home/.uwa/service")},encoding:"utf8"}));
(async()=>{
  const manifest=remote.runtimeManifest(),size=Object.keys(manifest).reduce((n,f)=>n+fs.statSync(path.join(runtime,f)).size,0);
  assert(size<=1024*1024,"current bundle must fit the exact inspection ceiling");
  const observed={nodeId:first.nodeId,state:"observed",runtime:remote.runtimeFingerprint(manifest)};
  const key=owner("server","key"),frames=channel.stats.requests;
  assert.deepEqual(await remote.inspectInstalledRuntime("uwa-ci",null,first.nodeId),observed);
  if(size>400*1024){
    const file=path.join(runtime,"worker.py"),before=fs.readFileSync(file);
    try{
      fs.appendFileSync(file,"\n");
      await assert.rejects(remote.inspectInstalledRuntime("uwa-ci",null,first.nodeId),/exact current sizes/);
      const changed=Buffer.from(before);changed[0]^=1;fs.writeFileSync(file,changed);
      await assert.rejects(remote.inspectInstalledRuntime("uwa-ci",null,first.nodeId),/exact current manifest/);
    }finally{fs.writeFileSync(file,before);}
    assert.deepEqual(await remote.inspectInstalledRuntime("uwa-ci",null,first.nodeId),observed);
  }
  assert.equal(channel.stats.requests,frames,"digest inspection cannot send authenticated application frames");
  assert.equal((await remote.remoteService("status","uwa-ci",null)).pid,first.pid);
  assert.deepEqual(owner("server","key"),key);
  console.log("PASS installed runtime exact read-only observation through real SSH",size);
})().catch(e=>{console.error(e);process.exitCode=1});
NODE
if [[ "${UWA_EXACT_DISCOVERY_ONLY:-0}" == 1 ]]; then exit 0; fi
# A second real SSH listener has a distinct host key and private service HOME.
# Both can see the same fixture path; their node identities must remain separate.
mkdir -m 700 "$temp/home2"
ssh-keygen -q -t ed25519 -N '' -f "$temp/host-key2"
cat > "$temp/force2" <<EOF
#!/bin/sh
export HOME='$temp/home2'
exec sh -c "\$SSH_ORIGINAL_COMMAND"
EOF
chmod 700 "$temp/force2"
port2=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
sed -e "s|Port $port|Port $port2|" -e 's|host-key$|host-key2|' -e 's|sshd.pid$|sshd2.pid|' -e 's|/force$|/force2|' "$temp/sshd_config" > "$temp/sshd_config2"
/usr/sbin/sshd -D -e -f "$temp/sshd_config2" > "$temp/sshd2.log" 2>&1 &
pid2=$!
sleep 1
if ! kill -0 "$pid2" 2>/dev/null; then cat "$temp/sshd2.log"; exit 1; fi
printf '[127.0.0.1]:%s %s\n' "$port2" "$(cat "$temp/host-key2.pub")" >> "$temp/known_hosts"
sed -e 's|Host uwa-ci$|Host uwa-ci-alias|' "$temp/client" > "$temp/alias"
sed -e 's|Host uwa-ci$|Host uwa-ci-2|' -e "s|Port $port$|Port $port2|" "$temp/client" > "$temp/second-alias"
cat "$temp/alias" "$temp/second-alias" >> "$temp/client"
# Dedicated default auto-Connect test: node 1 already has a matching
# runtime; node 2 is genuinely fresh. No user host/credential involved.
if [[ "${UWA_AUTO_CONNECT_GUI:-0}" == 1 ]]; then
  test ! -e "$temp/home2/.uwa"
  mkdir "$temp/auto repo" "$temp/auto-bin"
  git -C "$temp/auto repo" init -q --initial-branch=main
  git -C "$temp/auto repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm base
  cat > "$temp/auto-bin/ssh" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process"),path=require("node:path");
const host=process.argv.at(-2),mode=process.env.UWA_AUTO_CONNECT_CASE||"unset";
// Persistent Server transport is streaming, not an EOF-delimited RPC.
// Its actual final command argument ends in --channel.
if(process.argv.at(-1).slice(-30).includes("--channel")){
 fs.appendFileSync(path.join(process.env.UWA_AUTO_CONNECT_DIR,"auto-events.jsonl"),JSON.stringify({mode,host,type:"channel",bundle:false})+"\n");
 const child=cp.spawn("/usr/bin/ssh",process.argv.slice(2),{stdio:"inherit"});
 process.on("SIGTERM",()=>{child.kill();process.exit(143);});
 child.on("error",()=>process.exit(1));child.on("exit",code=>process.exit(code??1));return;
}
const input=fs.readFileSync(0);let q={};try{q=JSON.parse(input.toString())}catch{}
const type=q.op||q.method||"other";
fs.appendFileSync(path.join(process.env.UWA_AUTO_CONNECT_DIR,"auto-events.jsonl"),JSON.stringify({mode,host,type,bundle:!!q.files})+"\n");
const startup=mode.startsWith("startup-");
const delay=type==="info"?(startup?4200:1300):type==="probe"?1200:type==="start"?1300:0;
setTimeout(()=>{
 const result=cp.spawnSync("/usr/bin/ssh",process.argv.slice(2),{input,maxBuffer:4*1024*1024});
 if(startup&&type==="info")fs.appendFileSync(path.join(process.env.UWA_AUTO_CONNECT_DIR,"auto-events.jsonl"),JSON.stringify({mode,host,type:"info-complete",status:result.status,bundle:false})+"\n");
 process.stdout.write(result.stdout||"");process.stderr.write(result.stderr||"");
 process.exit(result.status??1);
},delay);
NODE
  chmod 700 "$temp/auto-bin/ssh"
  export UWA_AUTO_CONNECT_DIR="$temp" UWA_FIXTURE_NODE="$(command -v node)"
  export UWA_AUTO_CONNECT_FIXTURE="$temp/auto-connect-fixture.json"
  python3 - "$temp" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]);old=json.loads((p/"first").read_text())
(p/"auto-connect-fixture.json").write_text(json.dumps(dict(dir=str(p),root=str(p/"auto repo"),pid1=old["pid"],node1=old["nodeId"])))
PYCODE
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    PATH="$temp/auto-bin:$PATH" node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/ssh-auto-connect-desktop.cjs
  else
    PATH="$temp/auto-bin:$PATH" xvfb-run -a node_modules/.bin/electron --no-sandbox checks/ssh-auto-connect-desktop.cjs
  fi
  exit 0
fi
node cli.cjs bot create --name RemoteFixture --engine opencode --ssh uwa-ci > "$temp/bot"
bot=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/bot")
remote_node=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["nodeId"])' "$temp/bot")
primary_root="$temp/home/primary workspace"
mkdir "$primary_root"
git -C "$primary_root" init -q --initial-branch=main
git -C "$primary_root" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm primary-base
node cli.cjs bot update "$bot" --inbox-root "$primary_root" --ssh uwa-ci --node "$remote_node" >/dev/null
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/primary-first"
primary_id=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["result"]["id"])' "$temp/primary-first")
HOME="$temp/home2" node -e 'require("./service.cjs").service("bot.import",{profiles:[{id:process.argv[1],name:"RemoteFixture",agent:"opencode"}]})' "$bot"
node cli.cjs service start --ssh uwa-ci-2 >/dev/null
remote_node2=$(node cli.cjs bot whoami --ssh uwa-ci-2 | python3 -c 'import json,sys;print(json.load(sys.stdin)["nodeId"])')
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/primary-node2"
cat > "$temp/bin/opencode" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs");
let prompt="";
process.stdin.setEncoding("utf8").on("data",v=>prompt+=v).on("end",()=>{
  const guiConflict=prompt.match(/(?:^|\n)Current owner message:\nGUI_PROVIDER_CLOSURE_(ESTABLISH|HOLD|LATER)(?:\n|$)/);
  if(guiConflict){
    const index=process.argv.indexOf("--session");
    fs.appendFileSync("gui-provider-closure-order",JSON.stringify({marker:"GUI_PROVIDER_CLOSURE_"+guiConflict[1],resume:index<0?null:process.argv[index+1],pid:process.pid})+"\n");
    if(guiConflict[1]==="ESTABLISH"){
      console.log(JSON.stringify({type:"text",sessionID:"gui-established-provider",part:{text:"GUI_PROVIDER_ESTABLISHED"}}));return;
    }
    if(guiConflict[1]==="HOLD"){
      const timer=setInterval(()=>{if(fs.existsSync("release-gui-provider-closure")){
        clearInterval(timer);console.log(JSON.stringify({type:"step_start",sessionID:"wrong-gui-provider"}));
        console.log(JSON.stringify({type:"text",sessionID:"wrong-gui-provider",part:{text:"wrong GUI provider output"}}));setInterval(()=>{},1000);
      }},50);return;
    }
    console.log(JSON.stringify({type:"text",sessionID:"gui-new-provider-after-closure",part:{text:"GUI_PROVIDER_EXPLICIT_RESUME"}}));return;
  }
  const conflict=prompt.match(/(?:^|\n)Current owner message:\nPROVIDER_CONFLICT_(HOLD|LATER)(?:\n|$)/);
  if(conflict){
    const index=process.argv.indexOf("--session");
    fs.appendFileSync("provider-conflict-order",JSON.stringify({marker:"PROVIDER_CONFLICT_"+conflict[1],resume:index<0?null:process.argv[index+1],pid:process.pid})+"\n");
    if(conflict[1]==="HOLD"){
      const timer=setInterval(()=>{if(fs.existsSync("release-provider-conflict")){
        clearInterval(timer);
        console.log(JSON.stringify({type:"step_start",sessionID:"wrong-remote-session"}));
        console.log(JSON.stringify({type:"text",sessionID:"wrong-remote-session",part:{text:"wrong remote output"}}));
        setInterval(()=>{},1000);
      }},50);
      return;
    }
    console.log(JSON.stringify({type:"text",sessionID:"fresh-after-owner-closure",part:{text:"NEW_CONTEXT_AFTER_EXPLICIT_RESUME"}}));return;
  }
  const changed=prompt.match(/CHANGE_FIXTURE_[A-Z_]+/);
  if(changed){fs.appendFileSync("change-order",changed[0]+"\n");console.log(JSON.stringify({type:"text",sessionID:"server-receiver",part:{text:"CHANGE_REPLY"}}));return;}
  const guiChange=prompt.match(/GUI_CHANGE_[A-Z_]+/);
  if(guiChange){const marker=guiChange[0];fs.appendFileSync("gui-change-order",marker+"\n");
    const reply=()=>console.log(JSON.stringify({type:"text",sessionID:"server-receiver",part:{text:"GUI_CHANGE_REPLY_"+marker}}));
    if(marker==="GUI_CHANGE_HOLD"){const timer=setInterval(()=>{if(fs.existsSync("release-gui-change")){clearInterval(timer);reply();}},75);}else reply();return;}
  const guiRank=prompt.match(/GUI_RANK_(HOLD|A|B|C)/);
  if(guiRank){const marker=guiRank[0];fs.appendFileSync("gui-rank-order",marker+"\n");
    const reply=()=>console.log(JSON.stringify({type:"text",sessionID:"server-receiver",part:{text:"GUI_RANK_REPLY_"+marker}}));
    if(guiRank[1]==="HOLD"){const timer=setInterval(()=>{if(fs.existsSync("release-gui-rank")){clearInterval(timer);reply();}},75);}else reply();return;}
  const rank=prompt.match(/RANK_FIXTURE_[ABC]/);
  if(rank){fs.appendFileSync("rank-order",rank[0]+"\n");console.log(JSON.stringify({type:"text",sessionID:"server-receiver",part:{text:"RANK_REPLY"}}));return;}
  const gui=prompt.includes("GUI_RECOVER_HOLD");
  if(!gui&&!prompt.includes("SERVER_HOLD"))throw Error("Unexpected fixture prompt");
  const order=gui?"gui-recovery-order":"server-order",release=gui?"release-gui-recovery":"release-server";
  fs.appendFileSync(order,"start\n");
  const timer=setInterval(()=>{if(fs.existsSync(release)){
    clearInterval(timer);fs.appendFileSync(order,"done\n");
    console.log(JSON.stringify({type:"text",sessionID:"server-receiver",part:{text:gui?"GUI_RECOVERY_REPLY":"SERVER_REPLY"}}));
  }},75);
});
NODE
chmod 700 "$temp/bin/opencode"
mkdir "$temp/channel-bin"
cat > "$temp/channel-bin/ssh" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),path=require("node:path"),{spawn}=require("node:child_process");
const fixture=process.env.UWA_SERVER_FIXTURE,scenario=process.env.UWA_CHANNEL_CASE||"unset";
const child=spawn("/usr/bin/ssh",process.argv.slice(2),{stdio:["pipe","pipe","pipe"]});
const event=type=>fs.appendFileSync(path.join(fixture,"channel-events.jsonl"),JSON.stringify({scenario,type})+"\n");
let input="",out="",channel=null,ended=false;
function inspect(line){
  const q=JSON.parse(line);
  if(channel===null){
    channel=q.method==="channel";
    event(channel?"greeting":"legacy");
  }else if(channel){
    if(Object.keys(q).sort().join(",")!=="ciphertext,seq,tag"||line.includes("SERVER_HOLD")||line.includes("MUST_NOT_LEAVE")){
      event("plaintext");child.kill();process.exit(91);
    }
    event("frame");
  }
}
process.stdin.setEncoding("utf8").on("data",chunk=>{
  if(ended)return;
  input+=chunk;
  let i;
  while((i=input.indexOf("\n"))>=0){const line=input.slice(0,i);input=input.slice(i+1);if(line)inspect(line);}
  child.stdin.write(chunk);
}).on("end",()=>{if(input.trim())inspect(input);child.stdin.end();});
child.stdout.setEncoding("utf8").on("data",chunk=>{
  if(ended)return;
  out+=chunk;let i;
  while((i=out.indexOf("\n"))>=0){
    const line=out.slice(0,i);out=out.slice(i+1);
    let response;try{response=JSON.parse(line);}catch{}
    if(channel&&response?.hello)event("proof");
    const flag=path.join(fixture,"channel-drop-"+scenario);
    if(channel&&response?.ciphertext&&fs.existsSync(flag)){
      fs.unlinkSync(flag);event("drop");ended=true;child.kill();process.exitCode=255;return;
    }
    // The rollover fixture intentionally withholds only the last old-channel
    // response. Its ciphertext is unchanged; release or actual client timeout.
    const hold=path.join(fixture,"channel-hold-"+scenario);
    if(channel&&response?.ciphertext&&fs.existsSync(hold)&&String(response.seq)===fs.readFileSync(hold,"utf8").trim()){
      event("hold");
      const timer=setInterval(()=>{if(ended||!fs.existsSync(hold)){clearInterval(timer);if(!ended)process.stdout.write(line+"\n")}},20);
      continue;
    }
    process.stdout.write(line+"\n");
  }
});
child.stderr.resume();child.stdin.on("error",()=>{});
process.stdout.on("error",()=>{child.kill();process.exit(0);});
process.on("SIGTERM",()=>{child.kill();process.exit(143);});
child.on("error",()=>process.exit(1));
child.on("exit",code=>{if(!ended&&out)process.stdout.write(out);process.exit(ended?255:(code??1));});
NODE
chmod 700 "$temp/channel-bin/ssh"
# Fixture owner verifies the actual server fingerprint directly in its private
# service home; this does not trust a fingerprint returned by an arbitrary alias.
HOME="$temp/home" node cli.cjs server key > "$temp/receiver-key.json"
HOME="$temp/home2" node cli.cjs server key > "$temp/foreign-key.json"
sed -e "s|Port $port$|Port $port2|" "$temp/client" > "$temp/rebound-client"
offline_port=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1]); s.close()')
sed -e "s|Port $port$|Port $offline_port|" "$temp/client" > "$temp/offline-client"
export UWA_STATE_DIR="$temp/server-client-state"
export UWA_SERVER_FIXTURE="$temp"
export PATH="$temp/channel-bin:$PATH"
python3 - "$temp" "$primary_root" "$remote_node" "$remote_node2" "$bot" "$primary_id" <<'PYCODE'
import json,sys,subprocess
from pathlib import Path
p=Path(sys.argv[1]);root=sys.argv[2]
b=dict(nodeId=sys.argv[3],root=root,repoRoot=root,base=subprocess.check_output(["git","-C",root,"rev-parse","HEAD"],text=True).strip(),branch="main")
(p/"server-fixture.json").write_text(json.dumps(dict(binding=b,node2=sys.argv[4],botId=sys.argv[5],primaryId=sys.argv[6],root=root,dir=str(p))))
PYCODE
if [[ "${UWA_SERVER_GUI:-0}" == 1 ]]; then
  export UWA_SERVER_SETUP_FIXTURE="$temp/server-fixture.json"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/server-setup-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/server-setup-desktop.cjs
  fi
fi
node checks/server-channel-ssh.cjs "$temp/server-fixture.json"
