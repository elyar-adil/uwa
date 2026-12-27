import test from "node:test";
import assert from "node:assert/strict";
import { captureReading, restoreReading, readingId, localReadingId, markReading, createReadingPositions, trackReadingBottom } from "../reading-position.js";

// Deterministic geometry for pure helper edge cases. Real production DOM
// behavior is checked separately by reading-position-desktop.cjs.
function example(rows, height=100, top=0) {
  const log = {dataset:{},clientHeight:height,scrollTop:top,children:[],
    get scrollHeight(){return this.children.reduce((n,c)=>n+c.size,0)},
    getBoundingClientRect(){return {top:0,bottom:this.clientHeight,height:this.clientHeight}}};
  log.children=rows.map(([id,size])=>{
    const child={dataset:{},size,getBoundingClientRect(){
      let t=-log.scrollTop;
      for(const c of log.children){if(c===child)break;t+=c.size}
      return {top:t,bottom:t+size,height:size};
    }};
    markReading(child,id);return child;
  });
  return log;
}
const rows=[["a",100],["b",100],["c",100],["d",100],["e",100]];
test("streaming growth before a resize callback preserves intent when switching views",()=>{
  const log=example(rows,100,400);
  trackReadingBottom(log,400,400);
  log.children.at(-1).size+=160;
  assert.equal(captureReading(log).pinned,true);
  log.scrollTop=250;
  assert.equal(captureReading(log).pinned,false,"explicit upward scroll is respected before observers run");
  trackReadingBottom(log,250,560);
  log.scrollTop=400;
  assert.equal(captureReading(log).pinned,false,"a previous bottom is not a permanent bottom");
  restoreReading(log,{pinned:true});
  log.children.at(-1).size+=130;
  assert.equal(captureReading(log).pinned,true);
  restoreReading(log,{pinned:false,top:230});
  log.children.at(-1).size+=85;
  assert.equal(captureReading(log).pinned,false);
});
test("reading identity is not text, timestamp, position or another source",()=>{
  const a={body:"same",time:1},b={...a},id=localReadingId(a);
  a.body+=" streaming";
  assert.equal(localReadingId(a),id);assert.notEqual(localReadingId(b),id);
  assert.equal(readingId("peer",null),null);
  assert.notEqual(readingId("peer","x","message"),readingId("peer","x","receipt"));
  assert.notEqual(readingId("cli-turn","x","user"),readingId("peer","x","user"));
});
test("anchor survives late prepends and different geometry; fallback clamps",()=>{
  const original=example(rows,100,150),state=captureReading(original);
  assert.deepEqual(state,{pinned:false,top:150,id:"b",offset:-50});
  const prepended=example([["old",80],...rows],100);
  restoreReading(prepended,state);assert.equal(prepended.scrollTop,230);
  const resized=example([["a",160],...rows.slice(1)],160);
  restoreReading(resized,state);assert.equal(resized.scrollTop,210);
  const missing=example([["a",100],["c",100]],100);
  restoreReading(missing,state);assert.equal(missing.scrollTop,100);
  const dup=example([["b",40],...rows],100);
  restoreReading(dup,state);assert.equal(dup.scrollTop,150);
  const ambiguous=example([["b",60],["b",100],...rows.slice(2)],100,75);
  assert.deepEqual(captureReading(ambiguous),{pinned:false,top:75});
});
test("top restores, bottom follows, hidden geometry does not capture",()=>{
  const top=captureReading(example(rows));
  const updated=example(rows,110,200);restoreReading(updated,top);assert.equal(updated.scrollTop,0);
  const bottom=captureReading(example(rows,100,400));
  assert.equal(bottom.pinned,true);
  const appended=example([...rows,["new",100]],100);
  restoreReading(appended,bottom);assert.equal(appended.scrollTop,500);
  const hidden=example(rows,0,0);assert.equal(captureReading(hidden),null);
});
test("reading positions are exact scope tuples, hidden snapshots never overwrite, bounded retention",()=>{
  const positions=createReadingPositions(2);
  const save=(log,project,group,lane)=>{
    positions.restore(log,project,["group",group],lane);
    log.scrollTop=125;positions.rememberBoard({querySelectorAll:()=>[log]});
  };
  let a=example(rows);save(a,"project","A","roomLog");
  let b=example(rows);positions.restore(b,"project","B","roomLog");assert.equal(b.scrollTop,400);
  positions.restore(b,"project",["group","B"],"roomLog");b.scrollTop=225;
  positions.rememberBoard({querySelectorAll:()=>[b]});
  a.clientHeight=0;a.scrollTop=0;positions.rememberBoard({querySelectorAll:()=>[a]});
  let restored=example(rows);positions.restore(restored,"project",["group","A"],"roomLog");assert.equal(restored.scrollTop,125);
  restored=example(rows);positions.restore(restored,"project",["group","B"],"roomLog");assert.equal(restored.scrollTop,225);
  const other=example(rows);positions.restore(other,"other",["group","A"],"roomLog");assert.equal(other.scrollTop,400);
  const c=example(rows);save(c,"project","C","roomLog");
  const evicted=example(rows);positions.restore(evicted,"project",["group","A"],"roomLog");assert.equal(evicted.scrollTop,400);
});
