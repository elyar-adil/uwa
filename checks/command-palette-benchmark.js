// node checks/command-palette-benchmark.js
// Warm ranking cost only, excluding filesystem, rendering and input delay.
import assert from "node:assert/strict";
import {performance} from "node:perf_hooks";
import {topFiles} from "../command-palette.js";

const index=Array.from({length:50000},(_,i)=>{
  const id=String(i).padStart(5,"0");
  const name=i%3?"index.ts":"command-palette-"+id+".ts";
  const key="root/foo/bar/feature-"+id+"/components/search/ui/"+name;
  return {key,name,path:key};
});
const ranks=new Map(index.slice(-25).map((item,i)=>["file:"+item.path,25-i]));
for(const query of ["index.ts","cpa","i","q","component","feature-09853/components/search/ui/index.ts","未命中"]){
  const samples=[];
  for(let i=-5;i<20;i++) {
    const start=performance.now();
    const rows=topFiles(index,query,50,ranks);
    const elapsed=performance.now()-start;
    assert.ok(rows.every((r,n)=>!n || rows[n-1].score>=r.score));
    if(query.includes("/"))assert.ok(rows[0].path.endsWith(query));
    else if(query==="q" || query==="未命中")assert.equal(rows.length,0);
    else assert.equal(rows.length,50);
    if(i>=0)samples.push(elapsed);
  }
  samples.sort((a,b)=>a-b);
  console.log(JSON.stringify({files:index.length,query,samples:samples.length,
    medianMs:+((samples[9]+samples[10])/2).toFixed(2),p95Ms:+samples[18].toFixed(2)}));
}
