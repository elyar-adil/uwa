const {test,afterEach,beforeEach}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");
const net=require("node:net");
const http=require("node:http");
const {EventEmitter,once}=require("node:events");
const {PassThrough}=require("node:stream");
const {setTimeout:pause}=require("node:timers/promises");
const {address,port,projects,sshArgs,createServices,documentRoot,deviceViewport}=require("../preview.cjs");
let root,site,project,remote,registry,services;
const identity={root:"/srv/demo",target:"tester@configured-host",port:2222,binding:{nodeId:"selected-project"}};
beforeEach(()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-view-"));
  site=path.join(root,"www");
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site,"index.html"),"<h1>Demo</h1>");
  fs.writeFileSync(path.join(site,"styles.css"),"body{color:#333}");
  registry=projects();
  registry.remember({op:"info",root},{root});
  registry.remember({op:"info",...identity},identity);
  project=registry.resolve({root});
  remote=registry.resolve(identity);
  services=createServices();
});
afterEach(()=>{
  services.stopAll();
  fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
});
test("address parser accepts only typed web locations and defaults localhost to HTTP",()=>{
  assert.equal(address(" localhost:8080 "),"http://localhost:8080/");
  assert.equal(address("127.0.0.1:8080/index?q=a b"),"http://127.0.0.1:8080/index?q=a%20b");
  assert.equal(address("[::1]:3000"),"http://[::1]:3000/");
  assert.equal(address("example.org/path"),"https://example.org/path");
  assert.equal(address("https://example.org:443/test#hash"),"https://example.org/test#hash");
  for (const bad of [""," ","//example.org","file:///file.txt","data:text/html,hi","uwa-media://local/123","javascript:alert(0)",
      "https://user:pw@example.org","http:///host","http://example.org\n","http://127.0.0.1:65536","C:\\project\\index.html"])
    assert.throws(()=>address(bad),bad);
});
test("device viewports allow only a known size and an explicit rotation",()=>{
  assert.equal(deviceViewport(""),null);
  assert.deepEqual(deviceViewport("phone"),{width:390,height:844});
  assert.deepEqual(deviceViewport("tablet",true),{width:1024,height:768});
  assert.deepEqual(deviceViewport("laptop","yes"),{width:1366,height:768});
  assert.deepEqual(deviceViewport("laptop",true),{width:768,height:1366});
  for (const forged of ["__proto__",["phone"],{width:100000,height:20000},"unknown"])
    assert.throws(()=>deviceViewport(forged),/尺寸/);
});
test("ports and SSH projects are explicitly scoped to validated workspaces",()=>{
  assert.equal(port("",true),0);
  assert.equal(port("65535"),65535);
  for (const value of [0,"0003",[],true,65536,12.5,"9000-9010","80:127.0.0.1:80"]) assert.throws(()=>port(value));
  for (const change of [{root:"/"},{target:"other"},{port:2200},{binding:null}])
    assert.throws(()=>registry.resolve({...identity,...change}));
  for(const target of ["","-p","host bad","host:3000"])assert.throws(()=>sshArgs({target},80));
  const args=sshArgs(remote,"3000");
  assert.deepEqual(args.slice(-6),["-p","2222","-W","127.0.0.1:3000","--",identity.target]);
  for (const flag of ["-T","-oClearAllForwardings=yes","-oBatchMode=yes","-oStrictHostKeyChecking=yes","-oForwardAgent=no"])
    assert.ok(args.includes(flag));
  registry.clear();
  assert.throws(()=>registry.resolve({root}));
});
function read(item,file="/",extra={},method="GET",access=true) {
  const headers=access?{"X-Uwa-Preview":services.grant(item.id,item.url)}:{};
  return new Promise((resolve,reject)=>{
    const req=http.request({host:"127.0.0.1",port:item.local,path:file,method,headers:{...headers,...extra}},response=>{
      let body="";
      response.on("data",chunk=>body+=chunk);
      response.on("end",()=>resolve({status:response.statusCode,headers:response.headers,body}));
    });
    req.on("error",reject);
    req.end();
  });
}
test("live preview serves only the selected document root, using scoped access and no cache",async()=>{
  const item=await services.start(project,{mode:"live",path:"./www",local:""});
  assert.equal(item.path,"www/index.html");
  assert.match(item.url,/^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal(services.visit(item.id),item.url+"index.html");
  assert.ok(!JSON.stringify(services.snapshot()).includes(services.grant(item.id,item.url)));
  assert.equal(services.grant(item.id,"https://example.org"),null);
  const index=await read(item);
  assert.equal(index.status,200);
  assert.equal(index.body,"<h1>Demo</h1>");
  assert.equal(index.headers["cache-control"],"no-store");
  assert.equal(index.headers["referrer-policy"],"no-referrer");
  assert.match(index.headers["content-type"],/^text\/html/);
  const style=await read(item,"/styles.css?q=1",{},"HEAD");
  assert.equal(style.status,200);
  assert.equal(style.body,"");
  assert.match(style.headers["content-type"],/^text\/css/);
  assert.equal((await read(item,"/",{},"GET",false)).status,403);
  assert.equal((await read(item,"/",{Host:"example.org"})).status,403);
  assert.equal((await read(item,"/",{Origin:"https://example.org"})).status,403);
  assert.equal((await read(item,"/",{"sec-fetch-site":"cross-site"})).status,403);
  const external=new URL(services.visit(item.id,true));
  assert.match(external.hostname,/^preview-[a-f0-9]{32}\.localhost$/);
  assert.equal((await read(item,external.pathname,{Host:external.host},"GET",false)).status,200);
  assert.equal((await read(item,"/",{},"POST")).status,405);
  fs.writeFileSync(path.join(site,"video.mp4"),"0123456789");
  const video=await read(item,"/video.mp4",{Range:"bytes=3-6"});
  assert.equal(video.status,206);
  assert.equal(video.headers["content-range"],"bytes 3-6/10");
  assert.equal(video.body,"3456");
  assert.equal((await read(item,"/video.mp4",{Range:"bytes=10-"})).status,416);
});
test("denies hidden data, configuration, paths outside the selected site, and linked files",async()=>{
  fs.writeFileSync(path.join(root,"outside.html"),"not in www");
  fs.linkSync(path.join(root,"outside.html"),path.join(site,"linked.html"));
  const outside=path.join(root,"unrelated");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside,"index.html"),"another directory");
  fs.symlinkSync(outside,path.join(site,"linked"),process.platform==="win32"?"junction":"dir");
  const forbidden=[".env",".secret.html","credentials.json","package.json","config.json","app.js.map",
    "private-key.json","private.html","key.pem","id_rsa","file.txt","agent.cjs","secret-worker.js","token.json"];
  for (const file of forbidden) fs.writeFileSync(path.join(site,file),"internal");
  for (const folder of ["../","www/linked/","www/linked.html","www/.secret.html","www/..",".www","www/styles.css",site])
    await assert.rejects(documentRoot(project,folder),/网页文件/);
  await assert.rejects(documentRoot(remote,"www"));
  const item=await services.start(project,{mode:"live",path:"www/index.html"});
  for (const file of [...forbidden,"../outside.html","%2e%2e/outside.html","%2e%2e%5coutside.html",
    "%2esecret.html","linked/index.html","linked.html","invalid%","%00","missing.html"]) {
    const reply=await read(item,"/"+file);
    assert.equal(reply.status,404,file);
    assert.ok(!reply.body.includes(root));
  }
});
test("only requested files trigger debounced Live View updates, teardown releases the loopback port",async()=>{
  const item=await services.start(project,{mode:"live",path:"www"});
  await read(item);
  let count=0;
  services.events.on("reload",()=>count++);
  fs.writeFileSync(path.join(site,"unused.css"),"html{}");
  await pause(250);
  assert.equal(count,0);
  await read(item,"/styles.css");
  const refreshed=once(services.events,"reload",{signal:AbortSignal.timeout(3500)});
  for (let i=0;i<3;i++) fs.writeFileSync(path.join(site,"styles.css"),"html{opacity:."+i+"}");
  const [reload]=await refreshed;
  assert.equal(reload.id,item.id);
  await pause(240);
  assert.equal(count,1);
  await assert.rejects(services.start(project,{mode:"live",path:"www",local:item.local}),/占用/);
  assert.ok(services.stop(item.id));
  assert.ok(!services.stop(item.id));
  fs.writeFileSync(path.join(site,"index.html"),"closed");
  await pause(230);
  assert.equal(count,1);
  assert.deepEqual(services.snapshot(),[]);
  const again=await services.start(project,{mode:"live",path:"www",local:item.local});
  assert.equal(again.local,item.local);
  services.stopAll();
  assert.throws(()=>services.visit(again.id));
});
test("lazy SSH stdio forwarding carries binary data and closes both sides on stop",async()=>{
  const spawned=[];
  services=createServices({spawnSSH:(bin,args,options)=>{
    const child=new EventEmitter();
    const pipe=new PassThrough();
    Object.assign(child,{stdin:pipe,stdout:pipe,exitCode:null,kill(){this.killed=true;this.stdin.destroy();}});
    spawned.push({bin,args,options,child});
    return child;
  }});
  await assert.rejects(services.start(project,{mode:"ssh",remote:4000}),/SSH/);
  const item=await services.start(remote,{mode:"ssh",remote:"4000"});
  assert.equal(spawned.length,0);
  assert.equal(item.state,"listening");
  const connecting=once(services.events,"change",{signal:AbortSignal.timeout(3000)});
  const socket=net.connect(item.local,"127.0.0.1");
  await Promise.all([once(socket,"connect"),connecting]);
  assert.equal(services.snapshot()[0].state,"connecting");
  const message=Buffer.from([0,255,3,88,16]);
  const response=once(socket,"data",{signal:AbortSignal.timeout(3000)});
  socket.write(message);
  assert.deepEqual((await response)[0],message);
  assert.equal(services.snapshot()[0].connections,1);
  assert.equal(services.snapshot()[0].state,"connected");
  assert.equal(spawned[0].bin,"ssh");
  assert.deepEqual(spawned[0].args,sshArgs(remote,4000));
  assert.equal(spawned[0].options.windowsHide,true);
  const closed=once(socket,"close",{signal:AbortSignal.timeout(3000)});
  services.stopAll();
  await closed;
  assert.equal(spawned[0].child.killed,true);
  assert.deepEqual(services.snapshot(),[]);
});
test("failed SSH channels stay actionable and never disclose local diagnostic details",async()=>{
  services=createServices({spawnSSH:()=>{
    const child=new EventEmitter();
    Object.assign(child,{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.killed=true;}});
    process.nextTick(()=>child.emit("error",Error("private host diagnostic")));
    return child;
  }});
  const item=await services.start(remote,{mode:"ssh",remote:"4000"});
  const socket=net.connect(item.local,"127.0.0.1");
  const ended=new Promise(resolve=>socket.on("close",resolve));
  socket.on("error",()=>{});
  await ended;
  const [status]=services.snapshot();
  assert.equal(status.state,"error");
  assert.match(status.error,/SSH/);
  assert.ok(!JSON.stringify(status).includes("private host diagnostic"));
  assert.equal(services.stop(item.id),true);
});
test("stopAll cancels a concurrent listener creation before it can outlive the window",async()=>{
  const pending=services.start(project,{mode:"live",path:"www"});
  services.stopAll();
  await assert.rejects(pending,/取消/);
  assert.equal(services.snapshot().length,0);
});
