// node checks/workspace-benchmark.cjs [--files 6000] [--repeat 3] [--flat] [--index-only] [--baseline <old-local.cjs>]
// Synthetic disposable workspace. No provider, shell, personal files or network.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {monitorEventLoopDelay,performance}=require("node:perf_hooks");
const {setTimeout:pause}=require("node:timers/promises");

function argument(name,defaultValue) {
  const index=process.argv.indexOf("--"+name);
  return index<0 ? defaultValue : process.argv[index+1];
}
const files=Number(argument("files",6000)),repeats=Number(argument("repeat",3));
const baseline=argument("baseline",null), flat=process.argv.includes("--flat");
const indexOnly=process.argv.includes("--index-only");
assert(Number.isInteger(files) && files>=100 && files<=100000);
assert(Number.isInteger(repeats) && repeats>0 && repeats<=20);
const pad=n=>String(n).padStart(6,"0");
const rounded=n=>Math.round(n*10)/10;
const median=values=>{
  const sorted=values.toSorted((a,b)=>a-b),mid=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[mid] : rounded((sorted[mid]+sorted[mid-1])/2);
};
function populate(root) {
  const content="export const title = 'Local workspace';\n"+"// benchmark data 0123456789\n".repeat(28);
  for (let i=0;i<files;i++) {
    const folder=flat?root:path.join(root,"src-"+pad(Math.floor(i/100)));
    if (!flat && !(i%100)) fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder,pad(i)+".ts"),indexOnly?"":i===files-1 ? content+"// target-end\n" : content);
  }
  fs.mkdirSync(path.join(root,"node_modules"));
  fs.writeFileSync(path.join(root,"node_modules","ignore.js"),"target-end");
}

async function run(label,local,root) {
  const call=(op,data={})=>local({root,op,...data});
  const lag=monitorEventLoopDelay({resolution:5});
  lag.enable();
  await pause(20);
  const measure=async(operation,verify)=>{
    const times=[];
    for (let i=0;i<repeats;i++) {
      const start=performance.now(), result=await operation();
      times.push(rounded(performance.now()-start));
      verify(result);
    }
    return {medianMs:median(times),samplesMs:times};
  };
  const index=await measure(()=>call("fileIndex",{channel:"open"}),result=>{
    assert.equal(result.files.length,Math.min(50000,files));
    assert.equal(result.truncated,files>50000);
  });
  const scan=!indexOnly && await measure(()=>call("search",{channel:"text",query:"target-END"}),hits=>{
    assert.equal(hits.length,1);
    assert.equal(hits[0][1],30);
  });
  const early=!indexOnly && await measure(()=>call("search",{query:"benchmark data"}),hits=>assert.equal(hits.length,100));
  const cancel=!indexOnly && await measure(async()=>{
    const running=call("search",{query:"missing",channel:"abort"});
    await pause(3);
    await call("cancelSearch",{channel:"abort"});
    return running;
  },hits=>assert.equal(hits.length,0));
  await pause(20);
  lag.disable();
  console.log(JSON.stringify({label,files,flat,repeats,index,...indexOnly?{}:{scan,early,cancel,
    filesPerSecond:Math.round(files*1000/scan.medianMs)},
    eventLoopP99Ms:rounded(lag.percentile(99)/1e6),eventLoopMaxMs:rounded(lag.max/1e6),
    rssMiB:rounded(process.memoryUsage().rss/1048576)}));
}

async function main() {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-workspace-bench-"));
  try {
    populate(root);
    if (baseline) await run("baseline",require(path.resolve(baseline)).local,root);
    await run("current",require("../local.cjs").local,root);
  } finally {
    fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
