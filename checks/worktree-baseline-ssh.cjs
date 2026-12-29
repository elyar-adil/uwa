const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const backend=require("../backend.cjs");
module.exports=async function proof({temp,node1,node2,aliases}){
  const call=(config,op,extra={})=>backend.request({...config,op,...extra});
  // Independent pinned Git selection through the exact shipped Python worker
  // over genuine SSH. The source remains dirty and no other node can reuse a
  // baseline choice, even for the fixture's identical filesystem path.
  const baseRepo=path.join(temp,"baseline selection repo");
  fs.mkdirSync(baseRepo);
  const baseGit=(...args)=>execFileSync("git",["-c","user.name=Fixture","-c","user.email=fixture@example.invalid",...args],{cwd:baseRepo,encoding:"utf8"}).trim();
  baseGit("init","-q","--initial-branch=main");
  const sourceFile=path.join(baseRepo,"README");
  fs.writeFileSync(sourceFile,"old\n");baseGit("add",".");baseGit("commit","-qm","old");
  const oldBase=baseGit("rev-parse","HEAD");baseGit("branch","release",oldBase);
  fs.writeFileSync(sourceFile,"new\n");baseGit("add",".");baseGit("commit","-qm","new");
  fs.writeFileSync(sourceFile,"dirty\n");
  const baselineRoute1={target:aliases[0],root:baseRepo},baselineRoute2={target:aliases[1],root:baseRepo};
  baselineRoute1.binding=(await call(baselineRoute1,"info")).binding;
  baselineRoute2.binding=(await call(baselineRoute2,"info")).binding;
  const choices=(await call(baselineRoute1,"worktreeBaselines")).choices;
  const selectedBranch=choices.find(x=>x.ref==="refs/heads/release"),selectedCommit=choices.find(x=>x.ref===null&&x.sha===oldBase);
  assert.equal(selectedBranch.sha,oldBase);assert.equal(selectedCommit.nodeId,node1);
  baseGit("branch","-f","release","HEAD");
  const baselineId="1122334455aa";
  await assert.rejects(call(baselineRoute1,"worktree",{id:baselineId,selection:selectedBranch}),/提交已变化/);
  await assert.rejects(call(baselineRoute2,"worktree",{id:baselineId,selection:selectedCommit}),/工作区已变化/);
  assert.deepEqual((await call(baselineRoute1,"worktrees")).items,[]);
  const exactTree=await call(baselineRoute1,"worktree",{id:baselineId,selection:selectedCommit});
  assert.equal(exactTree.base,oldBase);assert.equal(exactTree.binding.nodeId,node1);
  assert.equal(fs.readFileSync(path.join(exactTree.root,"README"),"utf8"),"old\n");
  assert.equal(fs.readFileSync(sourceFile,"utf8"),"dirty\n");assert.equal(baseGit("branch","--show-current"),"main");
  await assert.rejects(call(baselineRoute1,"worktreeRecover",{id:baselineId}),/无法安全找回/);
  assert.deepEqual(await call(baselineRoute1,"worktreeRecover",{id:baselineId,selection:selectedCommit}),exactTree);
  console.log("PASS actual pinned SSH worker baseline scope, moved ref refusal, historical checkout and exact recovery");
};
