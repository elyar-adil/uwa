#!/usr/bin/env bash
# Two disposable OpenSSH accounts. No real host, SSH config, or model.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-scoped-peer.XXXXXX")
chmod 700 "$temp"
printf '{"type":"commonjs"}\n' > "$temp/package.json"
pids=()
cleanup(){
  touch "$temp/b/repo/incoming-dismiss-release" "$temp/b/repo/inbox-config-release" "$temp/a/probe-release" "$temp/a/verification-release" "$temp/a/repo/overview-release" "$temp/a/repo/group-release" "$temp/b/repo/group-release" "$temp/a/repo/history-release-RECOVER" "$temp/a/repo/history-release-CANCEL" "$temp/a/repo/incoming-release-LOCAL" "$temp/b/repo/incoming-release-PEER" 2>/dev/null || true
  for alias in desktop-a desktop-b; do
    UWA_STATE_DIR="$temp/desktop-state" UWA_SSH_CONFIG="$temp/desktop-config" node cli.cjs service stop --ssh "$alias" >/dev/null 2>&1 || true
  done
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; done
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir -m 700 "$temp/a" "$temp/b" "$temp/bin" "$temp/source-ssh" "$temp/desktop-state"
ln -s "$(command -v node)" "$temp/bin/node"
for key in desktop source host-a host-b; do ssh-keygen -q -t ed25519 -N '' -f "$temp/$key"; done
cp "$temp/desktop.pub" "$temp/a-authorized"
cat "$temp/desktop.pub" "$temp/source.pub" > "$temp/b-authorized"
chmod 600 "$temp/"*-authorized
for name in a b; do
  mkdir "$temp/$name/repo"
  git -C "$temp/$name/repo" init -q --initial-branch=main
  git -C "$temp/$name/repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm base
  port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1]);s.close()')
  printf '%s\n' "$port" > "$temp/port-$name"
  extra=
  if [[ "$name" == a ]]; then
    extra="export UWA_SSH_CONFIG='$temp/source-config' UWA_PEER_FIXTURE='$temp'; export PATH='$temp/source-ssh:$temp/bin':\$PATH"
  fi
  cat > "$temp/$name-force" <<EOF
#!/bin/sh
export HOME='$temp/$name'
export PATH='$temp/bin':\$PATH
$extra
exec sh -c "\$SSH_ORIGINAL_COMMAND"
EOF
  chmod 700 "$temp/$name-force"
  printf 'export PATH=%q:$PATH\n%s\n' "$temp/bin" "$extra" > "$temp/$name/.profile"
  cat > "$temp/$name-sshd" <<EOF
Port $port
ListenAddress 127.0.0.1
HostKey $temp/host-$name
PidFile $temp/$name.pid
AuthorizedKeysFile $temp/$name-authorized
AllowUsers $(id -un)
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PubkeyAuthentication yes
UsePAM no
AllowTcpForwarding no
PermitTunnel no
X11Forwarding no
ForceCommand $temp/$name-force
EOF
  /usr/sbin/sshd -D -e -f "$temp/$name-sshd" > "$temp/$name-sshd.log" 2>&1 &
  pids+=("$!")
  sleep 1
  if ! kill -0 "${pids[-1]}" 2>/dev/null; then cat "$temp/$name-sshd.log"; exit 1; fi
  printf '[127.0.0.1]:%s %s\n' "$port" "$(cat "$temp/host-$name.pub")" >> "$temp/known-hosts"
  cat >> "$temp/desktop-config" <<EOF
Host desktop-$name
    HostName 127.0.0.1
    User $(id -un)
    Port $port
    IdentityFile $temp/desktop
    IdentitiesOnly yes
    UserKnownHostsFile $temp/known-hosts
    GlobalKnownHostsFile /dev/null
EOF
done
cat > "$temp/source-config" <<EOF
Host source-owned-b
    HostName 127.0.0.1
    User $(id -un)
    Port $(cat "$temp/port-b")
    IdentityFile $temp/source
    IdentitiesOnly yes
    UserKnownHostsFile $temp/known-hosts
    GlobalKnownHostsFile /dev/null
EOF
cat > "$temp/source-ssh/ssh" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),path=require("node:path"),{spawn}=require("node:child_process");
const dir=process.env.UWA_PEER_FIXTURE,strict=fs.existsSync(path.join(dir,"only-persistent"));
const channel=process.argv.at(-1).slice(-30).includes("--channel");
const log=type=>fs.appendFileSync(path.join(dir,"source-transport.jsonl"),JSON.stringify({type})+"\n");
// Fixture-only observation on the isolated receiver's real SQLite account.
// There can be a receipt-only reconciliation from an older revoked route.
// A generic encrypted reply must not satisfy the new-message ACK-loss test.
function intendedAcceptance(){
  const marker=path.join(dir,"drop-reply-id");
  if(!fs.existsSync(marker))return true;
  const id=fs.readFileSync(marker,"utf8");
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error("Invalid fixture target message ID");
  const db=new (require("node:sqlite").DatabaseSync)(path.join(dir,"b",".uwa","service","state.sqlite"),{readOnly:true});
  try{
    db.exec("PRAGMA busy_timeout=3000");
    return !!db.prepare("SELECT 1 FROM peer_inbound WHERE id=? AND state='accepted'").get(id);
  }finally{db.close();}
}

log(channel?"channel":"legacy");
if(strict&&!channel){log("forbidden-legacy");process.exit(92);}
if(strict&&fs.existsSync(path.join(dir,"offline"))){log("offline");process.exit(255);}
const child=spawn("/usr/bin/ssh",process.argv.slice(2),{stdio:["pipe","pipe","pipe"]});
let buffer="",first=true,targetAcceptanceBefore=null;
process.stdin.setEncoding("utf8").on("data",chunk=>{
  // Simulate losing the real SSH transport even if the resident source
  // already owns a persistent authenticated connection. Do not forward
  // the next encrypted frame while offline.
  if(strict&&fs.existsSync(path.join(dir,"offline"))){log("offline");ended=true;child.kill();return;}
  if(channel){
    buffer+=chunk;let at;
    while((at=buffer.indexOf("\n"))>=0){
      const line=buffer.slice(0,at);buffer=buffer.slice(at+1);
      const frame=JSON.parse(line);
      if(first){first=false; if(frame.method!=="channel"){log("bad-greeting");child.kill();process.exit(93);}}
      else{
        if(Object.keys(frame).sort().join(",")!=="ciphertext,seq,tag"||line.includes("SCOPED_PEER_BODY")){log("plaintext");child.kill();process.exit(94);}
        log("encrypted-frame");
        targetAcceptanceBefore=fs.existsSync(path.join(dir,"drop-reply-id"))?intendedAcceptance():null;
      }
    }
  }
  child.stdin.write(chunk);
}).on("end",()=>child.stdin.end());
child.stdin.on("error",()=>{});
let out="",ended=false;
child.stdout.setEncoding("utf8").on("data",chunk=>{
  if(ended)return;
  out+=chunk;let at;
  while((at=out.indexOf("\n"))>=0){
    const line=out.slice(0,at);out=out.slice(at+1);
    let response;try{response=JSON.parse(line);}catch{}
    const flag=path.join(dir,"drop-reply");
    if(channel&&response?.ciphertext&&fs.existsSync(flag)&&fs.existsSync(path.join(dir,"drop-reply-id"))&&
       (targetAcceptanceBefore!==false||!intendedAcceptance()))log("drop-deferred-other-reply");
    else if(channel&&response?.ciphertext&&fs.existsSync(flag)){
      fs.unlinkSync(flag);log("lost-reply");
      const marker=path.join(dir,"drop-reply-id");
      if(fs.existsSync(marker)){fs.unlinkSync(marker);log("lost-intended-accepted-reply");}
      targetAcceptanceBefore=null;
      // For the GUI proof, hold subsequent reconnections offline after
      // the real target response is discarded, making that exact durable
      // pending/unknown state observable before restoring the link.
      if(fs.existsSync(path.join(dir,"drop-reply-offline")))fs.writeFileSync(path.join(dir,"offline"),"1");
      ended=true;child.kill();return;
    }
    process.stdout.write(line+"\n");
  }
});
child.stderr.resume();
process.on("SIGTERM",()=>{child.kill();process.exit(143)});
child.on("error",()=>process.exit(1));child.on("exit",code=>{if(!ended&&out)process.stdout.write(out);process.exit(ended?255:(code??1));});
NODE
chmod 700 "$temp/source-ssh/ssh"
cat > "$temp/bin/opencode" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process");
const uwa=(...args)=>JSON.parse(cp.execFileSync("uwa",args,{encoding:"utf8"}));
// Model-independent deterministic CLI must honor actual explicit --session
// just as a continuation provider would. Different fixture markers are not
// different conversations. Contradictory-ID behavior is exercised separately
// by the actual server-ssh/provider continuity regressions.
const resumeIndex=process.argv.indexOf("--session"),requested=resumeIndex<0?null:process.argv[resumeIndex+1];
function session(fresh){
  if(requested!==null&&!/^[\w-]{1,160}$/.test(requested))throw Error("Invalid fixture continuation ID");
  const reported=requested||fresh;
  fs.appendFileSync("provider-session-trace.jsonl",JSON.stringify({fixture:fresh,requested,reported})+"\n");return reported;
}
if(process.argv.includes("--version")){
  const home=require("node:os").homedir(),path=require("node:path");
  if(fs.existsSync(path.join(home,"bot-create-probe-monitor")))fs.appendFileSync(path.join(home,"bot-create-unexpected-probe"),"version\n");
  if(fs.existsSync(path.join(home,"probe-enable"))){
    const held=path.join(home,"probe-held"),release=path.join(home,"probe-release");
    const source=`const fs=require("node:fs");fs.writeFileSync(${JSON.stringify(held)},String(process.pid));
      const timer=setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)})){clearInterval(timer);process.exit(0);}},20);`;
    cp.spawn(process.execPath,["-e",source],{stdio:"ignore"}).unref();
  }
  console.log("2.0.0");return;
}
let prompt="";
process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{
  if(prompt.includes("PAGE_TASK_")){
    console.log(JSON.stringify({type:"text",sessionID:session("page-history-task"),part:{text:"PAGE_TASK_REPLY"}}));return;
  }
  if(prompt.includes("DISMISS_PEER_SEND")){
    const routes=uwa("peer","routes");if(routes.length!==1)throw Error("Expected explicitly authorized fixture peer");
    const msg=uwa("peer","send",routes[0].id,"--body","DISMISS_PEER","--key","incoming-dismiss-peer");
    fs.writeFileSync("incoming-dismiss-peer-id",msg.id);
    console.log(JSON.stringify({type:"text",sessionID:session("incoming-dismiss-source"),part:{text:"peer submitted"}}));return;
  }
  const dismissMessage=prompt.match(/sent message [^:\n]+:\s*DISMISS_(LOCAL|KEEP_HOLD|PEER)(?:\s|$)/);
  if(dismissMessage){
    const marker=dismissMessage[1];fs.appendFileSync("incoming-dismiss-runs",marker+"\n");
    if(marker!=="KEEP_HOLD"){fs.writeFileSync("incoming-dismiss-unexpected",marker);throw Error("Rejected fixture unexpectedly launched");}
    console.log(JSON.stringify({type:"text",sessionID:session("incoming-dismiss-keep"),part:{text:"KEEP_REPLY"}}));
    fs.writeFileSync("incoming-dismiss-held","1");
    const timer=setInterval(()=>{if(fs.existsSync("incoming-dismiss-release"))clearInterval(timer);},50);return;
  }
  if(prompt.includes("INBOX_CONFIG_SEND")){
    const routes=uwa("peer","routes");if(routes.length!==1)throw Error("Expected independent explicit owner route only");
    const msg=uwa("peer","send",routes[0].id,"--body","INBOX_CONFIG_PEER","--key","inbox-config-peer");
    fs.writeFileSync("inbox-config-peer-id",msg.id);
    console.log(JSON.stringify({type:"text",sessionID:session("inbox-config-source"),part:{text:"peer sent"}}));return;
  }
  const configMessage=prompt.match(/sent message [^:\n]+:\s*INBOX_CONFIG_(HOLD|SECOND|PEER)(?:\s|$)/);
  if(configMessage){
    const marker=configMessage[1];fs.appendFileSync("inbox-config-runs",marker+"\n");
    console.log(JSON.stringify({type:"text",sessionID:session("inbox-config-"+marker),part:{text:"INBOX_CONFIG_REPLY_"+marker}}));
    if(marker==="HOLD"){fs.writeFileSync("inbox-config-held","1");const timer=setInterval(()=>{if(fs.existsSync("inbox-config-release"))clearInterval(timer);},50);}
    return;
  }
  if(prompt.includes("OVERVIEW_HOLD")){
    const service=require(process.env.HOME+"/.uwa/remote-runtime/service.cjs").service;
    require("node:assert/strict").throws(()=>service("primary.desktopOverview",{},{credential:process.env.UWA_BOT_TOKEN}),/Bot credential cannot perform owner operation/);
    fs.writeFileSync("overview-held","1");
    console.log(JSON.stringify({type:"text",sessionID:session("overview-hold"),part:{text:"OVERVIEW_HOLD"}}));
    const timer=setInterval(()=>{if(fs.existsSync("overview-release"))clearInterval(timer);},50);return;
  }
  if(prompt.includes("OVERVIEW_PENDING_PRIVATE")){
    fs.writeFileSync("overview-unexpected","1");console.log(JSON.stringify({type:"text",sessionID:session("overview-pending"),part:{text:"unexpected fixture execution"}}));return;
  }
  if(prompt.includes("MAINT_GROUP")){
    const c=cp.spawn(process.execPath,["-e",`const fs=require("node:fs");fs.writeFileSync("group-held",String(process.pid));
      const timer=setInterval(()=>{if(fs.existsSync("group-release")){clearInterval(timer);process.exit(0);}},25);`],{stdio:"ignore"});
    c.unref();
    console.log(JSON.stringify({type:"text",sessionID:session("maintenance-group"),part:{text:"MAINT_GROUP"}}));return;
  }
  if(prompt.includes("MAINT_HOLD")){
    fs.writeFileSync("maintenance-hold","1");
    console.log(JSON.stringify({type:"text",sessionID:session("maintenance-hold"),part:{text:"MAINT_HOLD"}}));
    setTimeout(()=>{},30000);return;
  }
  const auxiliary=prompt.match(/MAINT_(PROBE|VERIFY)/);
  if(auxiliary){
    console.log(JSON.stringify({type:"text",sessionID:session("maintenance-aux-"+auxiliary[1]),part:{text:auxiliary[0]}}));return;
  }
  const history=prompt.match(/HISTORY_(COMPLETE|CANCEL|RECOVER)/);
  if(history){
    const name=history[1];
    const denied=cp.spawnSync("uwa",["server","call","--ssh","desktop-a","--node","fixture","--method","primary.taskStateHistory","--data-json","{}"],{encoding:"utf8"});
    if(denied.status===0||!/Bot credential cannot manage remote server channels/.test((denied.stdout||"")+(denied.stderr||"")))
      throw Error("actual Bot credential unexpectedly allowed owner history");
    const service=require(process.env.HOME+"/.uwa/remote-runtime/service.cjs").service;
    require("node:assert/strict").throws(()=>service("primary.taskStateHistory",{},{credential:process.env.UWA_BOT_TOKEN}),/Bot credential cannot perform owner operation/);
    console.log(JSON.stringify({type:"text",sessionID:session("history-"+name),part:{text:"HISTORY_REPLY_"+name}}));
    // Readiness means the actual credential checks completed, before the
    // disposable fixture advances the lease timestamp.
    fs.appendFileSync("history-starts",name+"\n");
    if(name==="COMPLETE")return;
    const timer=setInterval(()=>{if(fs.existsSync("history-release-"+name))clearInterval(timer);},100);
    return;
  }
  const incomingSend=prompt.match(/INCOMING_SEND_(FIRST|SECOND)_([a-f0-9-]{36})/);
  if(incomingSend){
    const [,name,recipient]=incomingSend,count=name==="FIRST"?20:1;
    fs.appendFileSync("incoming-sender-starts",name+"\n");
    const rows=[];
    const service=require(process.env.HOME+"/.uwa/remote-runtime/service.cjs").service;
    require("node:assert/strict").throws(()=>service("primary.desktopView",{},{credential:process.env.UWA_BOT_TOKEN}),/Bot credential cannot perform owner operation/);
    for(let i=0;i<count;i++)rows.push(uwa("message","send",recipient,"--body","INCOMING_PRIVATE_"+name+"_"+i,"--key","incoming-"+name+"-"+i).id);
    fs.writeFileSync("incoming-sent-"+name+".json",JSON.stringify(rows));
    console.log(JSON.stringify({type:"text",sessionID:session("incoming-send-"+name),part:{text:"INCOMING_SENT_"+name}}));return;
  }
  const incomingHold=prompt.match(/(?:^|\n)Current owner message:\nINCOMING_HOLD_(LOCAL|PEER)(?:\n|$)/);
  if(incomingHold){
    const name=incomingHold[1];fs.appendFileSync("incoming-hold-starts",name+"\n");
    console.log(JSON.stringify({type:"text",sessionID:session("incoming-hold-"+name),part:{text:"INCOMING_HOLD_READY_"+name}}));
    const timer=setInterval(()=>{if(fs.existsSync("incoming-release-"+name))clearInterval(timer);},100);
    return;
  }
  const fairOwner=prompt.match(/PEER_FAIR_OWNER_[ACD]/);
  if(fairOwner){fs.appendFileSync("rank-peer-fair-order",fairOwner[0]+"\n");console.log(JSON.stringify({type:"text",sessionID:session("scoped-receiver"),part:{text:"REPLY_"+fairOwner[0]}}));return;}
  const send=prompt.match(/SCOPED_SEND_([A-Z]+)/);
  if(send){
    const routes=uwa("peer","routes");
    if(routes.length!==1||routes[0].target||routes[0].privateKey)throw Error("unexpected task route exposure");
    const denied=cp.spawnSync("uwa",["server","call","--ssh","source-owned-b","--node",routes[0].destination.nodeId,
      "--method","peer.desktopOutbox","--data-json",JSON.stringify({routeId:routes[0].id,before:"latest"})],{encoding:"utf8"});
    if(denied.status===0||!/Bot credential cannot manage remote server channels/.test((denied.stdout||"")+(denied.stderr||"")))
      throw Error("actual task credential unexpectedly allowed owner outbox");
    const body="SCOPED_PEER_BODY_"+send[1],key="scoped-send-"+send[1];
    const msg=uwa("peer","send",routes[0].id,"--body",body,"--key",key);
    if(uwa("peer","send",routes[0].id,"--body",body,"--key",key).id!==msg.id)throw Error("duplicate");
    fs.writeFileSync("sent-"+send[1]+".json",JSON.stringify(msg));
    console.log(JSON.stringify({type:"text",sessionID:session("scoped-source"),part:{text:"Tracked "+msg.id}}));
  }else{
    const body=prompt.match(/SCOPED_PEER_BODY_[A-Z]+/)[0];
    fs.appendFileSync("received-order",body+"\n");
    if(body==="SCOPED_PEER_BODY_FIRST")fs.appendFileSync("rank-peer-fair-order",body+"\n");
    console.log(JSON.stringify({type:"text",sessionID:session("scoped-receiver"),part:{text:"REPLY_"+body}}));
  }
});
NODE
chmod 700 "$temp/bin/opencode"
export UWA_SSH_CONFIG="$temp/desktop-config" UWA_STATE_DIR="$temp/desktop-state"
if [[ "${UWA_WORKTREE_BASELINE_ONLY:-0}" == 1 ]]; then
  node cli.cjs service start --ssh desktop-a >/dev/null
  node cli.cjs service start --ssh desktop-b >/dev/null
  node cli.cjs bot create --name Baseline-A --engine opencode --ssh desktop-a >/dev/null
  node cli.cjs bot create --name Baseline-B --engine opencode --ssh desktop-b >/dev/null
  node - "$temp" <<'NODE'
const backend=require("./backend.cjs"),path=require("node:path");
const [temp]=process.argv.slice(2);
(async()=>{
  const aliases=["desktop-a","desktop-b"];
  const [a,b]=await Promise.all(aliases.map((target,i)=>backend.request({op:"info",target,root:path.join(temp,i===0?"a":"b","repo")})));
  if(!a.binding||!b.binding||a.binding.nodeId===b.binding.nodeId)throw Error("Distinct real nodes required");
  await require("./checks/worktree-baseline-ssh.cjs")({temp,node1:a.binding.nodeId,node2:b.binding.nodeId,aliases});
})().catch(e=>{console.error(e);process.exitCode=1;});
NODE
  exit 0
fi
if [[ "${UWA_WORKTREE_USAGE_ONLY:-0}" == 1 ]]; then
  node cli.cjs service start --ssh desktop-a >/dev/null
  node cli.cjs service start --ssh desktop-b >/dev/null
  node cli.cjs bot create --name Usage-A --engine opencode --ssh desktop-a >/dev/null
  node cli.cjs bot create --name Usage-B --engine opencode --ssh desktop-b >/dev/null
  node - "$temp" <<'NODE'
const backend=require("./backend.cjs"),path=require("node:path");
const [temp]=process.argv.slice(2);
(async()=>{
  const aliases=["desktop-a","desktop-b"];
  const [a,b]=await Promise.all(aliases.map((target,i)=>backend.request({op:"info",target,root:path.join(temp,i===0?"a":"b","repo")})));
  if(!a.binding||!b.binding||a.binding.nodeId===b.binding.nodeId)throw Error("Distinct real nodes required");
  await require("./checks/worktree-usage-ssh.cjs")({temp,node1:a.binding.nodeId,node2:b.binding.nodeId,aliases});
})().catch(e=>{console.error(e);process.exitCode=1;});
NODE
  exit 0
fi
if [[ "${UWA_REMOTE_CONVERSATION_HISTORY_ONLY:-0}" == 1 ]]; then
  node checks/remote-conversation-history-ssh.cjs "$temp"
  npm run build
  export UWA_CONVERSATION_HISTORY_FIXTURE="$temp/conversation-history.json"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/remote-conversation-history-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/remote-conversation-history-desktop.cjs
  fi
  exit 0
fi
if [[ "${UWA_REMOTE_INBOX_SETTINGS_ONLY:-0}" == 1 ]]; then
  node checks/remote-inbox-settings-ssh.cjs "$temp"
  npm run build
  export UWA_REMOTE_INBOX_FIXTURE="$temp/inbox-settings.json" UWA_FIXTURE_NODE="$(command -v node)"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/remote-inbox-settings-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/remote-inbox-settings-desktop.cjs
  fi
  exit 0
fi
if [[ "${UWA_REMOTE_INCOMING_DISMISS_ONLY:-0}" == 1 ]]; then
  node checks/remote-incoming-dismiss-ssh.cjs "$temp"
  npm run build
  export UWA_INCOMING_DISMISS_FIXTURE="$temp/incoming-dismiss.json" UWA_FIXTURE_NODE="$(command -v node)"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/remote-incoming-dismiss-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/remote-incoming-dismiss-desktop.cjs
  fi
  exit 0
fi
if [[ "${UWA_REMOTE_BOT_CREATE_ONLY:-0}" == 1 ]]; then
  node checks/remote-bot-create-ssh.cjs "$temp"
  npm run build
  export UWA_REMOTE_BOT_CREATE_FIXTURE="$temp/remote-bot-create.json" UWA_FIXTURE_NODE="$(command -v node)"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/remote-bot-create-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/remote-bot-create-desktop.cjs
  fi
  exit 0
fi
if [[ "${UWA_REMOTE_BOT_PROFILE_ONLY:-0}" == 1 ]]; then
  node checks/remote-bot-profile-ssh.cjs "$temp"
  npm run build
  export UWA_REMOTE_BOT_PROFILE_FIXTURE="$temp/remote-bot-profile.json" UWA_FIXTURE_NODE="$(command -v node)"
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/remote-bot-profile-desktop.cjs
  else
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/remote-bot-profile-desktop.cjs
  fi
  exit 0
fi
node checks/scoped-peer-ssh.cjs "$temp"

if [[ "${UWA_SCOPED_PEER_GUI:-0}" == 1 || "${UWA_REMOTE_OVERVIEW_GUI:-0}" == 1 ]]; then
  npm run build
  export UWA_SCOPED_PEER_FIXTURE="$temp/desktop-fixture.json" UWA_FIXTURE_NODE="$(command -v node)"
  if [[ "${UWA_REMOTE_OVERVIEW_GUI:-0}" == 1 ]]; then
    if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/remote-overview-desktop.cjs
    else xvfb-run -a node_modules/.bin/electron --no-sandbox checks/remote-overview-desktop.cjs; fi
  fi
  if [[ "${UWA_SCOPED_PEER_GUI:-0}" == 1 ]]; then
  if [[ "${UWA_HEADLESS:-0}" == 1 ]]; then
    if [[ "${UWA_MAINTENANCE_GUI:-0}" == 1 ]]; then node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/maintenance-desktop.cjs; fi
    node_modules/.bin/electron --no-sandbox --disable-gpu --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/scoped-peer-desktop.cjs
  else
    if [[ "${UWA_MAINTENANCE_GUI:-0}" == 1 ]]; then xvfb-run -a node_modules/.bin/electron --no-sandbox checks/maintenance-desktop.cjs; fi
    xvfb-run -a node_modules/.bin/electron --no-sandbox checks/scoped-peer-desktop.cjs
  fi
  fi
fi
