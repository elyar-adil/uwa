// Actual SSH fixture; invoked by remote-ssh-ci.sh with two independent remote
// owner HOMEs and host keys. All paths and agent invocations are disposable.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const backend = require("../backend.cjs");
const [temp, node1] = process.argv.slice(2);
const repo = path.join(temp, "desktop workspace");
const home2 = path.join(temp, "home2");
const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
const call = (config, op, extra={}) => backend.request({...config, op, ...extra});
const read = (file) => fs.readFileSync(path.join(repo,file),"utf8");
function terminal(config, marker, expected) {
  // The unprivileged SSH fixture cannot allocate a *remote* tty on Linux:
  // OpenSSH writes system login records and aborts for non-root sshd. Exercise
  // the identical generated PTY command/guard over real SSH, disabling only
  // remote tty negotiation. Existing Electron tests exercise native local PTY.
  const [bin, args]=backend.command(config,true,["bash","-lc","printf '%s' \"$(pwd)\" > "+marker]);
  assert(args.includes("-tt"));
  args[args.indexOf("-tt")]="-T";
  const result=spawnSync(bin,args,{encoding:"utf8",timeout:15000});
  assert.ifError(result.error);
  if(expected){
    assert.equal(result.status,0,result.stderr);
    assert.equal(read(marker),repo);
  }else{
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/Pinned (SSH node identity mismatch|workspace Git base or branch changed)/);
    assert(!fs.existsSync(path.join(repo,marker)));
  }
}
(async()=>{
  fs.mkdirSync(repo);
  git("init","-q","--initial-branch=main");
  git("config","user.email","fixture@example.invalid");
  git("config","user.name","Fixture");
  fs.writeFileSync(path.join(repo,"README"),"first\n");
  git("add","README"); git("commit","-qm","initial");
  const route1={target:"uwa-ci",root:repo}, route2={target:"uwa-ci-2",root:repo};
  const legacy=await call(route2,"info");
  assert.equal(legacy.binding,null);
  await call(route2,"create",{path:"legacy"});
  const old=(await call(route2,"read",{path:"legacy"})).version;
  await call(route2,"save",{path:"legacy",version:old,body:"legacy"});
  assert.equal(read("legacy"),"legacy");
  fs.unlinkSync(path.join(repo,"legacy"));
  const env={...process.env,HOME:home2};
  delete env.UWA_STATE_DIR;delete env.UWA_BOT_TOKEN;
  const node2=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,"../cli.cjs"),"bot","whoami"],{encoding:"utf8",env})).nodeId;
  assert.notEqual(node1,node2);
  await assert.rejects(call(route2,"create",{path:"unbound"}),/reconnect to a pinned workspace/);
  const info=await call(route1,"info");
  const other=await call(route2,"info");
  assert.equal(info.binding.nodeId,node1);
  assert.equal(other.binding.nodeId,node2);
  assert.equal(other.binding.root,info.binding.root);
  assert.equal(other.binding.base,info.binding.base);
  assert.equal(info.binding.repoRoot,repo);
  const q={...route1,binding:info.binding};
  const wrong={...q,target:route2.target};
  for(const [op,extra] of [
    ["info",{}],["read",{path:"README"}],["create",{path:"wrong"}],
    ["save",{path:"README",version:"invalid",body:"wrong"}],["stage",{}],
    ["commit",{message:"wrong"}],["worktree",{id:"abcdef123456"}]
  ]) await assert.rejects(call(wrong,op,extra),/node identity mismatch/);
  assert.equal(read("README"),"first\n");
  assert(!fs.existsSync(path.join(repo,"wrong")));
  await require("./worktree-baseline-ssh.cjs")({temp,node1,node2,aliases:[route1.target,route2.target]});
  await require("./worktree-usage-ssh.cjs")({temp,node1,node2,aliases:[route1.target,route2.target]});
  const alias=await call({...q,target:"uwa-ci-alias"},"info");
  assert.deepEqual(alias.binding,info.binding);
  const nested=path.join(repo,"nested");
  fs.mkdirSync(nested);
  const sub=await call({...route1,root:nested},"info");
  assert.equal(sub.binding.repoRoot,repo);
  await assert.rejects(call({...route1,root:nested,binding:sub.binding},"commit",{message:"nested commit"}),/worktree root/);
  fs.rmdirSync(nested);
  const unborn=path.join(temp,"unborn desktop repo");
  fs.mkdirSync(unborn);
  execFileSync("git",["init","-q","--initial-branch=main"],{cwd:unborn});
  const empty=await call({...route1,root:unborn},"info");
  assert.equal(empty.binding.base,"");
  assert.equal(empty.binding.branch,"main");
  await call({...route1,root:unborn,binding:empty.binding},"create",{path:"new.txt"});
  assert(fs.existsSync(path.join(unborn,"new.txt")));

  const outside=path.join(temp,"outside");
  fs.mkdirSync(outside);fs.writeFileSync(path.join(outside,"secret"),"secret");
  fs.symlinkSync(outside,path.join(repo,"outside-link"));
  await assert.rejects(call(q,"create",{path:"outside-link/intrusion"}),/路径超出项目范围/);
  assert(!fs.existsSync(path.join(outside,"intrusion")));
  await assert.rejects(call({...q,root:outside},"create",{path:"wrong-root"}),/workspace root changed/);
  await assert.rejects(call(q,"create",{path:".git/wrong"}),/Git metadata/);
  fs.unlinkSync(path.join(repo,"outside-link"));
  await terminal(wrong,"wrong-pty",false);
  await terminal(q,"shell-proof",true);
  fs.unlinkSync(path.join(repo,"shell-proof"));
  const file=await call(q,"read",{path:"README"});
  await call(q,"save",{path:"README",version:file.version,body:"second\n"});
  await assert.rejects(call(q,"save",{path:"README",version:file.version,body:"clobber"}),/外部修改/);
  await call(q,"create",{path:"created"});
  await call(q,"stage");
  const commit=await call(q,"commit",{message:"desktop commit"});
  assert.equal(commit.info.binding.nodeId,node1);
  assert.equal(commit.info.binding.base,git("rev-parse","HEAD"));
  assert.notEqual(commit.info.binding.base,q.binding.base);
  const next={...q,binding:commit.info.binding};
  for(const [op,extra] of [
    ["read",{path:"README"}],["save",{path:"README",body:"stale",version:file.version}],
    ["create",{path:"stale"}],["stage",{}],["commit",{message:"stale"}],
    ["worktree",{id:"abcdef123456"}]
  ]) await assert.rejects(call(q,op,extra),/Git base or branch changed/);
  await terminal(q,"stale-pty",false);
  const id="abcdef123456";
  const work=await call(next,"worktree",{id});
  assert.equal(work.binding.nodeId,node1);
  assert.equal(work.binding.root,work.root);
  fs.writeFileSync(path.join(work.root,"README"),"third\n");
  const review=await call({...next,...work},"review",{base:work.base});
  assert.match(review,/\+third/);
  const params={id,base:work.base,sourceBinding:work.binding};
  const preview=await call(next,"integrate",params);
  await assert.rejects(call(next,"integrate",{...params,sourceBinding:{...work.binding,nodeId:node2},hash:preview.hash}),/source worktree changed/);
  const merged=await call(next,"integrate",{...params,hash:preview.hash});
  assert(merged.applied);assert.equal(read("README"),"third\n");
  git("restore","README");
  // Changing just the branch at the same HEAD also blocks a stale operation.
  git("switch","-qc","other-branch");
  await assert.rejects(call(next,"create",{path:"wrong-branch"}),/Git base or branch changed/);
  git("switch","-q","main");
  assert.equal(git("status","--porcelain"),"");
  assert(!fs.existsSync(path.join(repo,"stale")));
  assert(!fs.existsSync(path.join(repo,"wrong-branch")));
  fs.writeFileSync(path.join(temp,"desktop-pinned.json"),JSON.stringify({repo,node1,node2}));
  console.log("PASS: actual two-node SSH desktop file/Git/PTY launch guard (no remote tty allocation); wrong node/root/base/branch, symlink, metadata and stale file write rejected; legacy upgrade requires reconnect");
})().catch(e=>{console.error(e);process.exitCode=1;});
