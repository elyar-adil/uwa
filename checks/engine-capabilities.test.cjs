// No credential inspection, network, or model calls. Even the execution
// adapter is exercised only with a synthetic engine in an isolated home.
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const {runBot}=require("../bots.cjs");
const {request}=require("../backend.cjs");

test("facts distinguish missing programs, unknown version and unverified account/model",async()=>{
  const {installStatus,modelStatus,accountUnknown}=await import("../engine-capabilities.js");
  assert.equal(installStatus({source:"missing",path:null,version:null}),"missing");
  assert.equal(installStatus({source:"manual",path:"/fake",version:null}),"version-unknown");
  assert.equal(installStatus({source:"manual",path:"/fake",version:"1.2.3"}),"installed");
  assert.equal(installStatus({source:"missing",path:"/fake",version:null}),"unknown");
  assert.match(accountUnknown,/未核实/);
  assert.match(modelStatus("missing/model",["other/model"],"loaded"),/未列出，保留原设置/);
  assert.match(modelStatus("",[],"loaded"),/不代表未登录/);
  assert.match(modelStatus("a/b",["a/b"],"loaded"),/仍需引擎确认/);
  assert.match(modelStatus("a/b",[],"failed"),/未确认/);
});
test("only a structured provider error is classified; no account or retry inference",async()=>{
  const {reportedFailure,failureHint}=await import("../engine-capabilities.js");
  const classify=error=>reportedFailure(JSON.stringify({type:"error",error}));
  assert.equal(classify({type:"authentication_error"}),"auth-rejected");
  assert.equal(classify({code:"model_not_found"}),"model");
  assert.equal(classify({type:"invalid_request_error",param:"reasoning.effort"}),"effort");
  assert.equal(classify({type:"permission_error"}),"permission");
  assert.equal(classify({code:"rate_limit_exceeded"}),"limits");
  assert.equal(classify({type:"overloaded_error"}),"transient");
  for(const raw of ["Not logged in; retry now", '{"type":"message","error":{"code":"invalid_api_key"}}',
    '{"type":"error","error":{"message":"401 not logged in"}}',
    '{"type":"error","error":{"type":"not_found_error"}}',
    '{"type":"error","error":{"type":"invalid_request_error","param":"input"}}',
    "x".repeat(16001)]) assert.equal(reportedFailure(raw),"");
  assert.match(failureHint("auth-rejected"),/登录状态仍需核对/);
  assert.equal(failureHint("constructor"),"");
});
test("actual backend and CLI adapter preserve the report and never re-run or probe auth",{timeout:20000},async t=>{
  const {installStatus,reportedFailure}=await import("../engine-capabilities.js");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-engine-facts-"));
  const env={...process.env};
  const win=process.platform==="win32";
  for(const k of ["HOME","USERPROFILE","UWA_STATE_DIR"])process.env[k]=root;
  // Keep only system shell lookup where required; no fallback real engine.
  process.env.PATH=win?root+path.delimiter+path.join(process.env.SystemRoot,"System32"):root;
  t.after(()=>{
    for(const key of ["HOME","USERPROFILE","UWA_STATE_DIR","PATH"])
      if(env[key]===undefined)delete process.env[key];else process.env[key]=env[key];
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  const inspect=()=>request({op:"engine.inspect",agent:"codex",root});
  assert.equal(installStatus(await inspect()),"missing");
  const adapter=path.join(root,"fake.cjs");
  fs.writeFileSync(adapter,[
    'const fs=require("node:fs"),path=require("node:path");',
    'const argv=process.argv.slice(2);',
    'fs.appendFileSync(path.join(__dirname,"calls"),JSON.stringify(argv)+"\\n");',
    'if(argv[0]==="--version"){console.log("codex-cli 1.2.3");}',
    'else if(argv[0]==="exec"){console.log(JSON.stringify({type:"error",error:{code:"invalid_api_key"}}));process.exitCode=1;}',
    'else {console.error("unexpected command");process.exitCode=3;}',
  ].join("\n"));
  if(win)fs.writeFileSync(path.join(root,"codex.cmd"),'@echo off\r\n"'+process.execPath+'" "'+adapter+'" %*\r\nexit /b %errorlevel%\r\n');
  else fs.writeFileSync(path.join(root,"codex"),'#!/bin/sh\nexec "'+process.execPath+'" "'+adapter+'" "$@"\n',{mode:0o700});
  assert.equal(installStatus(await inspect()),"installed");
  const last=await new Promise(resolve=>runBot({root,agent:"codex",prompt:"fixture",model:"test-model",effort:"high"},e=>{if(e.done)resolve(e)}));
  assert.equal(last.exitCode,1);
  assert.equal(reportedFailure(last.error),"auth-rejected");
  const calls=fs.readFileSync(path.join(root,"calls"),"utf8").trim().split("\n").map(JSON.parse);
  assert.deepEqual(calls.map(a=>a[0]),["--version","exec"]);
  assert.ok(calls[1].includes("test-model")&&calls[1].includes("high"));
});
