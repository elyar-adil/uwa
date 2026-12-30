import test from "node:test";
import assert from "node:assert/strict";
test("Matching old client is exact signed workspace/pin scoped, fixed URL, and stale clicks are inert",async()=>{
  const {matchingOldClient,openMatchingOldClient}=await import("../ssh-connect.js");
  const remote=await import("../remote-daemon.cjs");
  const p={target:"fixture",port:2222,root:"/repo",serverRequired:true,binding:{nodeId:"node",root:"/repo",repoRoot:"/repo",base:"c".repeat(40),branch:"main"}};
  const pin={nodeId:"node",fingerprint:"a".repeat(64),created:1};
  for(const [version,tag,runtime] of [
    ["2.0.18","v2.0.18-preview.19","2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2"],
    ["2.0.19","v2.0.19-preview.20","398eaf8ffb9d3d65b7d3b63b3d3c375a90d14a73a2a59e58ab98d24507cb1198"],
    ["2.0.20","v2.0.20-preview.21","d796416730e22bb434c120e93f3ffa8bdcff3a2cb75c1f9bbcba469a4a0aefd8"],
    ["2.0.21","v2.0.21-preview.22","71d2e5dce44d7736054bece4fad85bd33890f5c1f1dc4a38589b846d8153f0c8"],
    ["2.0.22","v2.0.22-preview.23","f7c2a46cee0650611d6114f6ca8f2e1857eb89dc6f748d5d442ad57e0d731150"],
    ["2.0.24","v2.0.24-preview.25","ce459cff3ca4e9f67d596a4320a4a8e39a4ee1a4a505ee3d07ae0306e5b78fdc"]
  ]){
    assert.equal(remote.default.knownUpgradeRuntime(runtime).version,version);
    const o={state:"verified-older",authenticated:true,workspaceVerified:true,version,runtime,nodeId:pin.nodeId,upgradeSupported:false,quiescenceVerified:false,
      proof:{pin:{...pin},target:p.target,port:"2222",root:p.root,binding:{...p.binding}},url:"https://evil.invalid/"};
    const status={state:"degraded",required:true,pin,upgradeObservation:o},url="https://github.com/elyar-adil/uwa/releases/tag/"+tag;
    assert.deepEqual(matchingOldClient(p,status),{version,tag,url});
    const opened=[];const open=(...args)=>opened.push(args);
    assert.equal(openMatchingOldClient(p,status,p,status,open),true);
    assert.deepEqual(opened,[[url,tag]]);
    const altered=[{...status,busy:true},{...status,required:false},{...status,state:"ready"},{...status,previousSelected:true},
      {...status,pin:{...pin,fingerprint:"b".repeat(64)}},{...status,pin:{...pin,created:2}},
      ...[{authenticated:false},{workspaceVerified:false},{runtime:"f".repeat(64)},{version:"2.0.99"},{nodeId:"foreign"},{proof:null}].map(change=>({...status,upgradeObservation:{...o,...change}}))];
    for(const changed of altered)assert.equal(matchingOldClient(p,changed),null);
    for(const changed of [{...p,target:"foreign"},{...p,port:22},{...p,root:"/foreign"},...Object.entries({nodeId:"foreign",root:"/foreign",repoRoot:"/foreign",branch:"other",base:"f".repeat(40)}).map(([k,v])=>({...p,binding:{...p.binding,[k]:v}}))]){
      assert.equal(matchingOldClient(changed,status),null);
      assert.equal(openMatchingOldClient(p,status,changed,status,open),false);
    }
    assert.equal(openMatchingOldClient(p,status,p,{...status},open),false);
    p.binding.base="f".repeat(40);
    assert.equal(openMatchingOldClient(p,status,p,status,open),false);
    p.binding.base="c".repeat(40);
    assert.deepEqual(opened,[[url,tag]]);
  }
});

test("Exact published Preview24 variants offer only independently fixed matching platform assets",async()=>{
  const {matchingOldClient,openMatchingOldClient}=await import("../ssh-connect.js");
  const remote=(await import("../remote-daemon.cjs")).default;
  // The published Preview24 capability contract is historical, not a
  // subtraction from the changing current-runtime capability list.
  const publishedCaps=["maintenance.candidateStage","maintenance.candidateStatus","maintenance.release","maintenance.seal","maintenance.status","node.info","peer.delivery","peer.deliveryReceipt","peer.desktopActivate","peer.desktopAuthorize","peer.desktopGet","peer.desktopOffer","peer.desktopOutbox","peer.desktopRevoke","peer.desktopRoutes","primary.desktopCatalog","primary.desktopTaskCreate","primary.desktopView","primary.queueEnqueue","primary.queueMove","primary.queueMutationReceipt","primary.queueResume","primary.queueStop","primary.queueWithdraw","primary.taskStateHistory","server.status","workspace.inspect"];
  const p={target:"fixture",port:2222,root:"/repo",serverRequired:true,binding:{nodeId:"node",root:"/repo",repoRoot:"/repo",base:"c".repeat(40),branch:"main"}};
  const pin={nodeId:"node",fingerprint:"a".repeat(64),created:1},tag="v2.0.23-preview.24",base="https://github.com/elyar-adil/uwa/releases/download/"+tag+"/";
  for(const [variant,runtime,assets] of [
    ["canonical-mac-linux","ebfeebec23e3558cf3279ea9f1dd9865469a5de0fe1aef31c6ea633942304c82",[{platform:"mac-arm64",url:base+"Uwa-tauri-mac-arm64.zip"},{platform:"linux-x64",url:base+"Uwa_2.0.23_amd64.deb"}]],
    ["windows-crlf","2cd24b88b409b0b60dc366d7e6792d7823899a4bcc952020dd702a150ebc4511",[{platform:"win-x64",url:base+"Uwa_2.0.23_x64-setup.exe"}]]
  ]){
    const descriptor=remote.knownUpgradeRuntime(runtime);
    assert.equal(descriptor.packageVariant,variant);assert.equal(descriptor.version,"2.0.23");
    assert.equal(remote.runtimeFingerprint(descriptor.manifest),runtime);
    assert.deepEqual(descriptor.capabilities,publishedCaps);
    for(const method of ["primary.queueEdit","primary.queueDelete","primary.queueConflictClose","primary.queueConflictReceipt"])
      assert(!descriptor.capabilities.includes(method));
    const o={state:"verified-older",authenticated:true,workspaceVerified:true,version:"2.0.23",runtime,nodeId:pin.nodeId,upgradeSupported:false,quiescenceVerified:false,
      proof:{pin:{...pin},target:p.target,port:"2222",root:p.root,binding:{...p.binding}},url:"https://evil.invalid/",platform:"untrusted"};
    const status={state:"degraded",required:true,pin,upgradeObservation:o},opened=[],open=(...a)=>opened.push(a);
    assert.deepEqual(matchingOldClient(p,status),{version:"2.0.23",tag,variant,assets});
    assert.equal(openMatchingOldClient(p,status,p,status,open),false,"ambiguous/no platform is refused");
    for(const platform of ["mac-arm64","linux-x64","win-x64","unknown"]){
      const asset=assets.find(a=>a.platform===platform);
      assert.equal(openMatchingOldClient(p,status,p,status,open,platform),!!asset);
    }
    assert.deepEqual(opened,assets.map(a=>[a.url,tag,a.platform]));
    for(const changes of [{authenticated:false},{workspaceVerified:false},{runtime:"a".repeat(64)},{version:"2.0.99"},{nodeId:"foreign"},{proof:null},{upgradeSupported:true}]){
      const bad={...status,upgradeObservation:{...o,...changes}};assert.equal(matchingOldClient(p,bad),null);
      assert.equal(openMatchingOldClient(p,bad,p,bad,open,assets[0].platform),false);
    }
    assert.equal(openMatchingOldClient(p,status,p,{...status},open,assets[0].platform),false);
    assert.equal(openMatchingOldClient(p,status,{...p},status,open,assets[0].platform),false);
    p.binding.base="f".repeat(40);assert.equal(openMatchingOldClient(p,status,p,status,open,assets[0].platform),false);p.binding.base="c".repeat(40);
    assert.deepEqual(opened,assets.map(a=>[a.url,tag,a.platform]));
  }
});

test("Preview26/27 identical published runtime prefers the newest matching client without claiming the installed version",async()=>{
  const {matchingOldClient,openMatchingOldClient}=await import("../ssh-connect.js");
  const p={target:"fixture",port:2222,root:"/repo",serverRequired:true,binding:{nodeId:"node",root:"/repo",repoRoot:"/repo",base:"c".repeat(40),branch:"main"}};
  const pin={nodeId:"node",fingerprint:"a".repeat(64),created:1};
  const shared={state:"verified-older",authenticated:true,workspaceVerified:true,version:"2.0.26",runtime:"408511aad8cd1e2317ce06cc3b991019fd94be3f526a479c398c50c68e7d0fc2",nodeId:pin.nodeId,upgradeSupported:false,quiescenceVerified:false,
    matchingVersions:["2.0.25","2.0.26"],proof:{pin:{...pin},target:p.target,port:"2222",root:p.root,binding:{...p.binding}},url:"https://evil.invalid/"};
  const status={state:"degraded",required:true,pin,upgradeObservation:shared},tag="v2.0.26-preview.27",url="https://github.com/elyar-adil/uwa/releases/tag/"+tag,opened=[];
  assert.deepEqual(matchingOldClient(p,status),{version:"2.0.26",tag,url,matchingVersions:["2.0.25","2.0.26"]});
  assert(openMatchingOldClient(p,status,p,status,(...a)=>opened.push(a)));assert.deepEqual(opened,[[url,tag]]);
  for(const altered of [{matchingVersions:[]},{matchingVersions:["2.0.26","2.0.25"]},{matchingVersions:["2.0.26","2.0.27"]},{matchingVersions:undefined},{version:"2.0.25"},{runtime:"f".repeat(64)}]){
    assert.equal(matchingOldClient(p,{...status,upgradeObservation:{...shared,...altered}}),null);
  }
  const latest={...shared,version:"2.0.27",runtime:"af6e2396e4d12c164b88fd8483c72fc6baa751dc0b35623b12430a34a4cc5c8c"};delete latest.matchingVersions;
  const v28={...status,upgradeObservation:latest},tag28="v2.0.27-preview.28",url28="https://github.com/elyar-adil/uwa/releases/tag/"+tag28;
  assert.deepEqual(matchingOldClient(p,v28),{version:"2.0.27",tag:tag28,url:url28});
  assert.equal(matchingOldClient(p,{...v28,upgradeObservation:{...latest,matchingVersions:shared.matchingVersions}}),null);
  assert(openMatchingOldClient(p,v28,p,v28,(...a)=>opened.push(a)));assert.deepEqual(opened,[[url,tag],[url28,tag28]]);
});

test('Unpaired byte observation never impersonates signed status; exact official link and explicit safe reset review',async()=>{
 const {matchingUnpairedClient,openMatchingUnpairedClient,canResetUnpaired,prepareServerOnConnect}=await import('../ssh-connect.js');
 const p={target:'fixture',port:2222,root:'/repo',serverRequired:false,binding:{nodeId:'node',root:'/repo',repoRoot:'/repo',base:'c'.repeat(40),branch:'main'}};
 const runtime='2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2',tag='v2.0.18-preview.19',url='https://github.com/elyar-adil/uwa/releases/tag/'+tag;
 const counts=Object.fromEntries('profiles tasks primary_sessions memories server_identity primary_queue messages delegations worker_jobs delegation_waiters remote_task_sessions server_pins server_pin_history peer_routes peer_outbox peer_inbound task_credentials'.split(' ').map(k=>[k,0]));
 const o={kind:'unpaired-byte-observation',authenticated:false,nodeId:'node',known:true,version:'2.0.18',runtime,scope:{target:p.target,port:'2222',root:p.root,binding:{...p.binding}},url:'https://evil.invalid/'};
 const resetReview={eligible:true,nodeId:'node',oldRuntime:runtime,reviewToken:'a'.repeat(64),blockers:[],backupBytes:100,counts};
 const status={state:'incompatible',required:false,unpairedObservation:o,resetReview},opened=[];
 assert.deepEqual(matchingUnpairedClient(p,status),{version:'2.0.18',tag,url});assert(canResetUnpaired(p,status));
 assert(openMatchingUnpairedClient(p,status,p,status,(...a)=>opened.push(a)));assert.deepEqual(opened,[[url,tag]]);
 assert.equal(openMatchingUnpairedClient(p,status,p,{...status},()=>assert.fail()),false);
 for(const changes of [{authenticated:true},{known:false},{nodeId:'wrong'},{runtime:'f'.repeat(64)},{version:'2.0.19'},{scope:null}]){const s={...status,unpairedObservation:{...o,...changes}};assert.equal(matchingUnpairedClient(p,s),null);assert.equal(canResetUnpaired(p,s),false);}
 for(const changes of [{required:true},{pin:{nodeId:'node'}},{busy:true}]){const s={...status,...changes};assert.equal(matchingUnpairedClient(p,s),null);assert.equal(canResetUnpaired(p,s),false);}
 for(const changes of [{eligible:false},{reviewToken:'bad'},{blockers:['active']},{counts:{}},{counts:{...counts,peer_routes:1}}])assert.equal(canResetUnpaired(p,{...status,resetReview:{...resetReview,...changes}}),false);
 const ops=[];const prepared=await prepareServerOnConnect(p,{request:async(_,op)=>{ops.push(op);return status;},stage(){},wait:v=>v,assertActive(){}});assert.deepEqual(ops,['remoteServerStatus']);assert.equal(prepared.installed,false);assert.equal(prepared.prompt,false);assert.equal(prepared.status,status);
});
