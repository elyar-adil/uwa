const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const backend=require("../backend.cjs"),{scanCheckoutUsage}=require("../local.cjs");
module.exports=async function proof({temp,node1,node2,aliases}){
  const call=(config,op,extra={})=>backend.request({...config,op,...extra});
  const repo=path.join(temp,"usage fixture repo");fs.mkdirSync(repo);
  const git=(...args)=>execFileSync("git",["-c","user.name=Fixture","-c","user.email=fixture@example.invalid",...args],{cwd:repo,encoding:"utf8"}).trim();
  git("init","-q","--initial-branch=main");fs.writeFileSync(path.join(repo,"README"),"old\n");git("add",".");git("commit","-qm","initial");
  const routeA={target:aliases[0],root:repo},routeB={target:aliases[1],root:repo};
  routeA.binding=(await call(routeA,"info")).binding;routeB.binding=(await call(routeB,"info")).binding;
  assert.equal(routeA.binding.nodeId,node1);assert.equal(routeB.binding.nodeId,node2);
  const id="1122334455bb",base=routeA.binding.base,created=await call(routeA,"worktree",{id});
  const large=path.join(created.root,"large");fs.writeFileSync(large,"x");fs.truncateSync(large,1234567);
  fs.linkSync(large,path.join(created.root,"alias"));fs.symlinkSync(repo,path.join(created.root,"outside"),"dir");
  fs.writeFileSync(Buffer.concat([Buffer.from(created.root+"/bad"),Buffer.from([0xff])]),"1234");
  fs.writeFileSync(path.join(created.root,"bad\uFFFD"),"valid");
  const expected=await scanCheckoutUsage(created.root);
  const read=extra=>call(routeA,"worktreeUsage",{id,head:base,...extra});
  const actual=await read();assert(actual.complete);assert(expected.complete);
  for(const key of ["logicalBytes","allocatedBytes","entries","files","dirs","hardlinkAliases","links","special","mounts","errors"])
    assert.equal(actual[key],expected[key],key);
  assert.equal(actual.logicalBytes,String(1234567+4+9));assert.equal(actual.hardlinkAliases,1);assert.equal(actual.links,1);
  assert.equal(git("status","--porcelain"),"");
  assert.equal(actual.root,created.root);assert.equal(actual.head,base);
  await assert.rejects(read({head:"f".repeat(40)}),/仓库身份/);
  await assert.rejects(call({...routeA,target:aliases[1]},"worktreeUsage",{id,head:base}),/node identity mismatch/);
  await assert.rejects(call(routeB,"worktreeUsage",{id,head:base}),/仓库身份/);
  assert(!Object.hasOwn((await call(routeA,"worktrees")).items[0],"logicalBytes"));
  console.log("PASS actual pinned SSH worktree usage equals local metadata scan, sparse hardlink/link scope, wrong node/head denied, no passive scan");
};
