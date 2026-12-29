const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {execFileSync}=require("node:child_process");
const {local}=require("../local.cjs");

function fixture(t,nested=false) {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-trees-test-"));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:12,retryDelay:100}));
  const repo=path.join(base,"workspace with spaces");
  const root=nested ? path.join(repo,"subfolder") : repo;
  const git=(...args)=>execFileSync("git",["-c","user.name=Fixture","-c","user.email=test@example.invalid",...args],
    {cwd:repo,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
  fs.mkdirSync(root,{recursive:true});
  git("init","-q","--initial-branch=main");
  git("config","core.autocrlf","false");
  fs.writeFileSync(path.join(root,"README.md"),"one\n");
  fs.writeFileSync(path.join(repo,".gitignore"),"*.ignored\n");
  git("add",".");git("commit","-qm","start");
  const id="0123456789ab",call=(op,data={})=>local({op,root,id,...data});
  const work=()=>call("worktree");
  return {base,repo,root,id,git,call,work};
}

test("registered worktree, clean interrupted creation, read-only recovery and source integrity",async t=>{
  const {repo,work,git,call,id}=fixture(t);
  const baseline=git("rev-parse","HEAD");
  assert.deepEqual((await call("worktrees")).items,[]);
  const created=await work();
  assert.equal(created.base,baseline);
  assert.equal(created.branch,"uwa/"+id);
  assert.equal(git("status","--porcelain"),"");
  assert.equal(git("-C",created.root,"status","--porcelain"),"");
  await assert.rejects(work(),/工作树已存在/);
  const record=git("worktree","list","--porcelain");
  const known=[{id,...created}];
  const item=(await call("worktrees",{known})).items[0];
  assert.equal(item.state,"ready",JSON.stringify(item));
  assert.equal(item.recorded,true);
  assert.equal(item.changes,0);
  assert.equal(item.untracked,0);
  assert.deepEqual(await call("worktreeRecover"),created);
  assert.deepEqual((await call("worktreeInspect",{known:known[0],mode:"open",head:item.head})).workspace,created);
  assert.equal((await call("worktreeInspect",{mode:"diff",head:item.head})).diff,"");
  assert.equal(git("worktree","list","--porcelain"),record);
  assert.equal(fs.existsSync(path.join(repo,"README.md")),true);
  await assert.rejects(call("worktreeInspect",{head:"a".repeat(40)}));
  await assert.rejects(call("worktreeRecover",{id:"../../unexpected"}));
  await assert.rejects(call("worktree",{id:"../../unexpected"}));
  await assert.rejects(call("worktreeInspect",{known:{id,root:repo,branch:created.branch,base:baseline}}));
});

test("preserve modifications including ignored, untracked and committed content; never auto-resume",async t=>{
  const {work,git,call}=fixture(t);
  const created=await work(), read=()=>call("worktreeInspect");
  const change=(name,body)=>fs.writeFileSync(path.join(created.root,name),body);
  change("local.ignored","kept");
  assert.equal((await read()).ignored,1);
  await assert.rejects(call("worktreeRecover"),/无法安全找回/);
  fs.unlinkSync(path.join(created.root,"local.ignored"));
  change("README.md","second\n");
  change("文件 名.txt","not staged");
  const dirty=await read();
  assert.equal(dirty.changes,1);assert.equal(dirty.tracked,1);assert.equal(dirty.untracked,1);
  await assert.rejects(call("worktreeRecover"));
  const review=await call("worktreeInspect",{mode:"diff",head:dirty.head});
  assert.match(review.diff,/\+second/);assert.doesNotMatch(review.diff,/not staged/);
  git("-C",created.root,"add",".");git("-C",created.root,"commit","-qm","saved change");
  const committed=await read();
  assert.equal(committed.tracked,0);assert.equal(committed.changes,2);
  assert.equal(committed.untracked,0);assert.notEqual(committed.head,created.base);
  await assert.rejects(call("worktreeRecover"));
  await assert.rejects(call("worktreeInspect",{mode:"diff",head:dirty.head}));
  assert.match((await call("worktreeInspect",{mode:"diff",head:committed.head})).diff,/not staged/);
});

test("wrong branch, missing tree, locked tree, unverified registration and other repositories are retained",async t=>{
  const {work,git,call,id,repo,base}=fixture(t);
  const created=await work();
  git("worktree","lock",created.root);
  assert((await call("worktreeInspect")).locked);
  await assert.rejects(call("worktreeRecover"));
  git("worktree","unlock",created.root);
  git("-C",created.root,"switch","-qc","different");
  const mismatch=(await call("worktrees")).items[0];
  assert.equal(mismatch.state,"blocked");
  assert.equal(mismatch.current,"different");
  await assert.rejects(call("worktreeRecover"));
  git("-C",created.root,"switch","-q",created.branch);
  const marker=path.join(repo,".git","worktrees",id,"uwa-origin.json");
  const prior=JSON.parse(fs.readFileSync(marker,"utf8"));
  fs.writeFileSync(marker,JSON.stringify({...prior,source:base}));
  assert.equal((await call("worktrees")).items[0].state,"blocked");
  await assert.rejects(call("worktreeInspect",{mode:"open"}));
  fs.unlinkSync(marker);
  assert.equal((await call("worktreeInspect",{known:{id,...created}})).recorded,false);
  await assert.rejects(call("worktreeRecover"));
  fs.renameSync(created.root,created.root+"-moved");
  assert.equal((await call("worktrees")).items[0].state,"missing");
  await assert.rejects(call("worktreeRecover"));
  assert(fs.existsSync(created.root+"-moved"));
});

test("foreign and redirected directories are never adopted, including a shared sibling directory",async t=>{
  const {base,work,call,id,git}=fixture(t);
  const bucket=path.join(base,".uwa-worktrees");
  const outside=path.join(base,"foreign");
  fs.mkdirSync(outside);
  fs.symlinkSync(outside,bucket,process.platform==="win32"?"junction":"dir");
  await assert.rejects(work(),/路径|仓库/);
  assert.deepEqual(fs.readdirSync(outside),[]);
  fs.unlinkSync(bucket);
  fs.mkdirSync(bucket);
  fs.mkdirSync(path.join(bucket,id));
  await assert.rejects(work(),/已存在/);
  await assert.rejects(call("worktreeRecover"));
  assert.equal(git("branch","--list","uwa/"+id),"");
  fs.rmdirSync(path.join(bucket,id));
  const created=await work();
  fs.renameSync(created.root,created.root+"-protected");
  fs.symlinkSync(outside,created.root,process.platform==="win32"?"junction":"dir");
  assert.equal((await call("worktrees")).items[0].state,"blocked");
  await assert.rejects(call("worktreeInspect",{mode:"open"}));
  await assert.rejects(call("worktreeRecover"));
  assert.deepEqual(fs.readdirSync(outside),[]);
});

test("nested projects retain the source subdirectory and cannot recover from another source scope",async t=>{
  const {work,call,repo,id}=fixture(t,true);
  const created=await work();
  assert.equal(path.basename(created.root),"subfolder");
  assert.equal((await call("worktreeInspect")).root,created.root);
  assert.deepEqual(await call("worktreeRecover"),created);
  await assert.rejects(local({op:"worktreeRecover",id,root:repo}));
  assert.equal((await call("worktrees")).items[0].state,"ready");
});

test("legacy Orbit branches can be reviewed from an exact existing receipt but never auto-recovered",async t=>{
  const {git,call,id,base}=fixture(t);
  const folder=path.join(base,".orbit-worktrees",id);
  git("worktree","add","-qb","orbit/"+id,folder,"HEAD");
  const known={id,root:folder,branch:"orbit/"+id,base:git("rev-parse","HEAD")};
  const row=(await call("worktrees",{known:[known]})).items[0];
  assert.equal(row.state,"ready");
  assert.equal(row.base,known.base);
  assert.equal(row.prefix,"orbit");
  await assert.rejects(call("worktreeRecover",{prefix:"orbit"}));
  assert.equal((await call("worktreeInspect",{known,mode:"diff",prefix:"orbit"})).diff,"");
});

test("integration requires a registered checkout from this repo and the recorded baseline",async t=>{
  const {work,call,git,id,repo}=fixture(t);
  const created=await work();
  const patch=()=>call("integrate",{base:created.base});
  const source=path.join(created.root,"README.md");
  fs.writeFileSync(source,"updated\n");
  assert.match((await patch()).patch,/\+updated/);
  git("-C",created.root,"commit","-qam","changes");
  await assert.rejects(call("integrate",{base:git("-C",created.root,"rev-parse","HEAD")}),/仓库身份/);
  fs.renameSync(created.root,created.root+"-preserved");
  git("clone","--quiet",repo,created.root);
  git("-C",created.root,"switch","-qc","uwa/"+id);
  fs.writeFileSync(source,"different checkout\n");
  await assert.rejects(patch(),/仓库身份/);
  assert.equal(fs.readFileSync(path.join(repo,"README.md"),"utf8"),"one\n");
  assert.equal(git("status","--short"),"");
});

test("page bounds, invalid markers and unrelated non-Uwa worktrees",async t=>{
  const {work,call,git,id,repo,base}=fixture(t);
  const created=await work();
  git("worktree","add","--quiet","--detach",path.join(base,"external"),"HEAD");
  const known=Array.from({length:18},(_,i)=>{
    const item=String(i+1).padStart(12,"0");
    return {id:item,root:path.join(base,".uwa-worktrees",item),branch:"uwa/"+item,base:created.base};
  });
  const first=await call("worktrees",{known}),second=await call("worktrees",{known,page:1});
  assert.equal(first.total,19);
  assert.equal(first.items.length,16);
  assert.equal(second.items.length,3);
  assert.equal(first.items.filter(row=>row.state==="missing").length,16);
  const marker=path.join(repo,".git","worktrees",id,"uwa-origin.json");
  fs.writeFileSync(marker,"null");
  await assert.rejects(call("worktreeInspect",{mode:"open"}));
  assert.equal((await call("worktrees")).items[0].state,"blocked");
});

test("explicit baseline choices bind repository and exact commit, reject moved refs without mutating source",async t=>{
  const {repo,git,call,id}=fixture(t);
  const oldest=git("rev-parse","HEAD");git("branch","release",oldest);
  fs.writeFileSync(path.join(repo,"README.md"),"second\n");git("add",".");git("commit","-qm","second");
  const head=git("rev-parse","HEAD");fs.writeFileSync(path.join(repo,"README.md"),"dirty\n");
  const choices=(await call("worktreeBaselines")).choices;
  const branch=choices.find(x=>x.ref==="refs/heads/release"),commit=choices.find(x=>x.ref===null&&x.sha===oldest);
  assert.equal(branch.sha,oldest);assert.equal(choices[0].sha,head);assert(commit);
  const source=git("status","--porcelain");
  git("branch","-f","release",head);
  await assert.rejects(call("worktree",{selection:branch}),/提交已变化/);
  assert.equal((await call("worktrees")).items.length,0);
  await assert.rejects(call("worktree",{selection:{...commit,repoRoot:path.dirname(repo)}}),/工作区已变化/);
  await assert.rejects(call("worktree",{selection:{...commit,sha:"f".repeat(40)}}),/当前 HEAD 历史/);
  const created=await call("worktree",{selection:commit});assert.equal(created.base,oldest);
  assert.equal(git("-C",created.root,"rev-parse","HEAD"),oldest);
  assert.equal(fs.readFileSync(path.join(created.root,"README.md"),"utf8"),"one\n");
  assert.equal(git("status","--porcelain"),source);assert.equal(fs.readFileSync(path.join(repo,"README.md"),"utf8"),"dirty\n");
  assert.equal(git("branch","--show-current"),"main");
  await assert.rejects(call("worktreeRecover"),/无法安全找回/);
  await assert.rejects(call("worktreeRecover",{selection:{...commit,sha:head}}),/无法安全找回/);
  assert.deepEqual(await call("worktreeRecover",{selection:commit}),created);
  assert.equal((await call("worktreeInspect",{id})).base,oldest);
});

test("an exact historical baseline without the selected nested project directory cannot leave a worktree",async t=>{
  const {repo,git,call}=fixture(t);
  const old=git("rev-parse","HEAD");
  const nested=path.join(repo,"future");fs.mkdirSync(nested);fs.writeFileSync(path.join(nested,"README"),"new project\n");
  git("add",".");git("commit","-qm","add nested workspace");
  const q=(op,extra={})=>local({op,root:nested,id:"aabbccddeeff",...extra});
  const choice=(await q("worktreeBaselines")).choices.find(v=>v.ref===null&&v.sha===old);assert(choice);
  await assert.rejects(q("worktree",{selection:choice}));
  assert.equal((await q("worktrees")).items.length,0);
  assert.equal((await call("worktrees")).items.length,0);
});

test("explicit checkout usage counts unique regular file bytes, ignored content and sparse allocation, never follows links",async t=>{
  const {repo,git,call,work}=fixture(t),created=await work();
  const file=path.join(created.root,"large.dat");
  fs.writeFileSync(file,Buffer.alloc(4096));fs.truncateSync(file,1234567);
  fs.writeFileSync(path.join(created.root,"build.ignored"),Buffer.alloc(1234));
  fs.mkdirSync(path.join(created.root,"nested"));fs.writeFileSync(path.join(created.root,"nested","child"),"abc");
  let linked=false,symlinked=false;
  try{fs.linkSync(file,path.join(created.root,"alias.dat"));linked=true;}catch(e){if(!["EPERM","ENOTSUP","EXDEV","EACCES"].includes(e.code))throw e;}
  try{fs.symlinkSync(repo,path.join(created.root,"outside"),"dir");symlinked=true;}catch(e){if(!["EPERM","ENOTSUP","EACCES"].includes(e.code))throw e;}
  const tracked=["README.md",".gitignore","large.dat","build.ignored","nested/child"];
  const stats=tracked.map(name=>fs.statSync(path.join(created.root,name),{bigint:true}));
  const logical=stats.reduce((n,st)=>n+st.size,0n);
  const blocks=stats.reduce((n,st)=>n+(st.blocks||0n)*512n,0n);
  const read=()=>call("worktreeUsage",{head:created.base});
  const before=git("status","--porcelain"),treeBefore=git("worktree","list","--porcelain");
  const usage=await read();assert.equal(usage.complete,true,JSON.stringify(usage));
  assert.equal(usage.logicalBytes,String(logical));assert.equal(usage.files,tracked.length);
  assert.equal(usage.hardlinkAliases,linked?1:0);assert.equal(usage.links,symlinked?1:0);
  assert.equal(usage.allocatedBytes,process.platform==="win32"?null:String(blocks));
  assert.equal(usage.root,created.root);assert.equal(usage.head,created.base);assert.equal(usage.base,created.base);
  assert.equal(git("status","--porcelain"),before);assert.equal(git("worktree","list","--porcelain"),treeBefore);
  assert.equal(fs.statSync(file).size,1234567);
  await assert.rejects(call("worktreeUsage",{head:"f".repeat(40)}));
  assert.equal((await call("worktrees")).items[0].head,created.base);
  assert.equal(Object.hasOwn((await call("worktrees")).items[0],"logicalBytes"),false,"catalogue must not auto-scan");
  const {scanCheckoutUsage}=require("../local.cjs");
  const bounded=await scanCheckoutUsage(created.root,{maxEntries:2,maxMs:5000,maxDepth:64});
  assert.equal(bounded.complete,false);assert(bounded.reasons.includes("entries"));assert.equal(bounded.entries,2);
  const timeLimited=await scanCheckoutUsage(created.root,{maxMs:0});assert.equal(timeLimited.complete,false);assert(timeLimited.reasons.includes("time"));
  const depthLimited=await scanCheckoutUsage(created.root,{maxDepth:0});assert.equal(depthLimited.complete,false);assert(depthLimited.reasons.includes("depth"));
  if(symlinked)await assert.rejects(scanCheckoutUsage(path.join(created.root,"outside")));
});


test("Linux metadata usage does not alias undecodable filename bytes with a valid replacement character",{skip:process.platform!=="linux"},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-usage-bytes-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const invalid=Buffer.concat([Buffer.from(root+"/bad"),Buffer.from([0xff])]);
  fs.writeFileSync(invalid,"1234");
  fs.writeFileSync(path.join(root,"bad\uFFFD"),"valid");
  const {scanCheckoutUsage}=require("../local.cjs");
  const x=await scanCheckoutUsage(root);
  assert.equal(x.logicalBytes,"9");assert.equal(x.files,2);assert.equal(x.complete,true);
});
