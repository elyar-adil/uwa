import test from "node:test";
import assert from "node:assert/strict";
import { effortMap, effortLevels, memberEffort, resolveEffort } from "../effort.js";
import { queueEfforts, queueModels, queuedEffort } from "../chat-queue.js";
import { describeDraft, draftRestorer } from "../draft-tabs.js";

test("efforts are scoped to engines, explicit OpenCode models and supported values",()=>{
  assert.deepEqual(effortLevels("codex"),["low","medium","high","xhigh"]);
  assert.deepEqual(effortLevels("claude"),["low","medium","high","xhigh","max"]);
  assert.deepEqual(effortLevels("opencode"),["low","medium","high","xhigh"]);
  assert.deepEqual(effortLevels("gemini"),[]);
  assert.deepEqual(effortMap({codex:"max",claude:"max",gemini:"high",other:"xhigh"}),{codex:"max",claude:"max"});
  assert.deepEqual(effortLevels("codex","gpt-6.3-astra").slice(-2),["max","ultra"]);
  assert.equal(resolveEffort("codex","gpt-6.3-astra","ultra"),"ultra");
  assert.equal(resolveEffort("codex","gpt-5.5","ultra"),"");
  assert.equal(resolveEffort("codex","gpt-6-luna","ultra"),"");
  assert.equal(resolveEffort("codex","gpt-6-luna","max"),"max");
  assert.equal(queuedEffort({models:{me:"gpt-6.3-astra"},efforts:{me:"ultra"}},{id:"me",agent:"codex",model:"gpt-5.5"}),"ultra");
  assert.equal(resolveEffort("opencode","","high"),"");
  assert.equal(resolveEffort("opencode","unqualified","high"),"");
  assert.equal(resolveEffort("opencode","provider/model#medium","high"),"");
  assert.equal(resolveEffort("opencode","provider/model","high"),"high");
  assert.equal(resolveEffort("codex","custom","xhigh"),"xhigh");
  assert.equal(resolveEffort("codex","custom","max"),"");
});

test("queued members keep original settings after later edits and recipients are resolved independently",()=>{
  const a={id:"a",agent:"codex",efforts:{}};
  const b={id:"b",agent:"opencode",model:"provider/model",efforts:{opencode:"xhigh"}};
  const c={id:"c",agent:"claude",efforts:{claude:"max"}};
  const entry={models:queueModels([a,b]),efforts:queueEfforts([a,b])};
  a.efforts.codex="high";b.model="";b.efforts.opencode="low";
  assert.equal(queuedEffort(entry,a),"");
  assert.equal(queuedEffort(entry,b),"xhigh");
  assert.deepEqual(queueEfforts([a,b,c],entry.efforts),{a:"",b:"xhigh",c:"max"});
  assert.deepEqual(queueEfforts([a,c],entry.efforts),{a:"",c:"max"});
  assert.equal(queuedEffort({},a),"");
  assert.equal(memberEffort(a),"high");
});

test("valid per-engine selection survives reload in empty and team drafts",()=>{
  const workspace="local",engines={codex:"Codex",claude:"Claude"};
  const restore=draftRestorer({workspace,profiles:[],engines,hasContent:()=>false});
  const owner={name:"Milo",agent:"codex",efforts:{codex:"high",claude:"max",bad:"low"}};
  const tab={...owner,mode:"solo",id:"draft:1234567890ab"};
  const row=describeDraft(tab,workspace);
  assert.deepEqual(restore(row).efforts,{codex:"high",claude:"max"});
  assert.equal(restore(describeDraft({...tab,efforts:{}},workspace)),undefined);
  const team=describeDraft({...tab,mode:"lead",teamId:"a",roster:[owner]},workspace);
  assert.deepEqual(restore(team).roster[0].efforts,{codex:"high",claude:"max"});
});
