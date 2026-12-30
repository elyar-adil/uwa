#!/usr/bin/env bash
# Exact Preview19 recovery only on newly generated disposable loopback SSH.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
trap 'echo "unpaired reset proof failed at line $LINENO" >&2' ERR
temp=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/uwa-reset-proof.XXXXXX")
pid=
cleanup(){
  if [[ -f "$temp/client" && -f "$temp/old/cli.cjs" ]]; then
    UWA_SSH_CONFIG="$temp/client" node cli.cjs service stop --ssh uwa-ci >/dev/null 2>&1 || true
    UWA_SSH_CONFIG="$temp/client" node "$temp/old/cli.cjs" service stop --ssh uwa-ci >/dev/null 2>&1 || \
      HOME="$temp/home" UWA_STATE_DIR="$temp/home/.uwa/service" node "$temp/old/cli.cjs" service stop >/dev/null 2>&1 || true
  fi
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$temp"
}
trap cleanup EXIT
mkdir "$temp/old"
old_revision=b8b9f27ce16cf236fa45714e2c53822da18e785d
git archive "$old_revision" | tar -x -C "$temp/old"
mkdir -m 700 "$temp/home" "$temp/bin"
ln -s "$(command -v node)" "$temp/bin/node"
printf 'export PATH=%q:$PATH\n' "$temp/bin" > "$temp/home/.profile"
cat > "$temp/bin/opencode" <<'FIXTURE'
#!/usr/bin/env node
let text="";process.stdin.setEncoding("utf8").on("data",s=>text+=s).on("end",()=>{
  console.log(JSON.stringify({type:"text",sessionID:"prior-fixture",part:{text:"OLD_COMPAT_"+(text.includes("LONG_FIXTURE")?"STOP":text.includes("OLD_GUI_COMPAT")?"GUI_DONE":"DONE")}}));
  if(text.includes("LONG_FIXTURE"))setTimeout(()=>{},30000);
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
repo="$temp/home/workspace"
mkdir "$repo"; git -C "$repo" init -q --initial-branch=main
git -C "$repo" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm fixture
node "$temp/old/cli.cjs" bot create --name BackupFixture --engine opencode --inbox-root "$repo" --ssh uwa-ci > "$temp/bot"
if [[ "${UWA_RESET_GUI:-0}" == 1 ]]; then
  node "$temp/old/cli.cjs" service stop --ssh uwa-ci > "$temp/stopped"
  export UWA_RESET_FIXTURE="$temp" UWA_RESET_REPO="$repo"
  node_modules/.bin/electron --no-sandbox --headless --ozone-platform=headless --ozone-override-screen-size=1360,880 checks/unpaired-reset-desktop.cjs
else
  node checks/unpaired-reset-ssh.cjs "$temp" "$repo" "$(git -C "$repo" rev-parse HEAD)"
fi
