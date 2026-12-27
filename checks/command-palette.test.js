import test from "node:test";
import assert from "node:assert/strict";
import {matchScore,parseQuery,topFiles} from "../command-palette.js";

function entry(path) {
  const key=path.toLowerCase();
  return {name:key.slice(key.lastIndexOf("/")+1),key,path};
}

test("quick open parses scopes, paths and line/column only in file-capable searches",()=>{
  for(const [input,mode,query,line,column=1] of [
    ["  >  SSH  ","commands","ssh"],
    ["#回归:12","history","回归:12"],
    ["@A\\B","bots","a\\b"],
    ["./src\\界面.TS:248:7","all","src/界面.ts",248,7],
    ["/ src/App.js:41","files","src/app.js",41],
    ["a.ts:0","all","a.ts:0"],
    ["a.ts:17:0","all","a.ts:17:0"],
    ["","all",""],
  ]) assert.deepEqual(parseQuery(input),{mode,query,line,column});
});

test("exact and word-start matches outrank partial and fuzzy names",()=>{
  const scores=["palette","palette.ts","command-palette.ts","mypalette.ts","p_a_l_e_t_t_e.ts","other.ts"]
    .map(v=>matchScore(v,"palette"));
  assert.ok(scores.every((n,i)=>!i || scores[i-1]>n));
  assert.ok(matchScore("command-palette","cpa")>0);
  assert.ok(matchScore("命令面板","命板")>0);
  assert.equal(matchScore("✨设置","✨配置"),-1);
  assert.equal(matchScore("x(y).ts","(")>0,true);
  assert.equal(matchScore("abc","a".repeat(1000)),-1);
  assert.equal(matchScore("abc",""),0);
});

test("the bounded file search ranks exact paths and keeps ties stable",()=>{
  const entries=["src/app.test.ts","other/app.ts","src/app.ts","api/a-pp.ts","app.tsx"].map(entry);
  assert.deepEqual(topFiles(entries,"app.ts",2).map(i=>i.path),["other/app.ts","src/app.ts"]);
  assert.equal(topFiles(entries,"src/app.ts",1)[0].path,"src/app.ts");
  assert.deepEqual(topFiles(entries,"",2).map(i=>i.path),["src/app.test.ts","other/app.ts"]);
  for(const limit of [0,NaN,1.5,-3])assert.deepEqual(topFiles(entries,"app",limit),[]);
  assert.ok(entries.every(v=>v.score===undefined));
});

test("recent matches beyond the initial batch survive the 50,000-file limit",()=>{
  const entries=Array.from({length:50000},(_,i)=>entry("module-"+i+"/index.ts"));
  const chosen=entries.at(-1);
  const results=topFiles(entries,"index.ts",50,new Map([["file:"+chosen.path,25]]));
  assert.equal(results.length,50);
  assert.equal(results[0].path,chosen.path);
  assert.equal(results[1].path,entries[0].path);
  assert.deepEqual(topFiles(entries,"absent"),[]);
  assert.equal(topFiles(entries,"module-49999/index.ts")[0].path,chosen.path);
});
