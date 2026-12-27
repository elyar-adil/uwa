// No user directories, credentials, listeners other than 127.0.0.1, or
// cloudflared process. All "tunnels" here are local test doubles.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: wait } = require("node:timers/promises");
const { createMobile } = require("../mobile.cjs");
const { waitReady } = require("../mobile-tunnel.cjs");

function temp(t) {
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-mobile-test-"));
  if (!folder.startsWith(path.join(os.tmpdir(),"uwa-mobile-test-"))) throw Error("Unexpected test directory");
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true,maxRetries:5,retryDelay:80}));
  return folder;
}
function fixture(t) {
  const root=temp(t);
  const workspace={root,name:"测试工作区",key:JSON.stringify([null,null,root])};
  let now=Date.now(),starts=0,abort=0,exit;
  const stateDir=path.join(root,"state");
  const connector={
    component(){return {available:true,canInstall:false,version:"test"};},
    async quick({signal,onExit}){
      starts++;exit=onExit;
      signal.addEventListener("abort",()=>abort++);
      return "https://fixture.trycloudflare.com";
    },
  };
  const server=createMobile({stateDir,connector,now:()=>now});
  t.after(server.shutdown);
  let s,cookie;
  async function desktop(method,data={}) {
    return server.desktop(method,{instance:s?.instance,...data});
  }
  async function start(data={}) {
    s=await desktop("start",{workspace,write:true,quick:true,allowTunnel:true,...data});
    return s;
  }
  async function request(api,body={},options={}) {
    const raw=Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
    const method=options.method || "POST";
    return new Promise((resolve,reject)=>{
      const req=http.request({method,host:"127.0.0.1",port:s.port,path:api,agent:false,
        headers:{host:new URL(s.origin).host, "x-forwarded-proto":"https",origin:s.origin,
          "x-uwa-mobile":"1","content-type":Buffer.isBuffer(body)?"application/octet-stream":"application/json",
          "content-length":method==="POST"?raw.length:0,
          ...(cookie?{cookie}:{}),...options.headers}},res=>{
        const chunks=[];
        res.on("data",chunk=>chunks.push(chunk));
        res.on("end",()=>{
          const raw=Buffer.concat(chunks), text=raw.toString();
          const value=raw.length && res.headers["content-type"]?.startsWith("application/json")?JSON.parse(text):null;
          resolve({status:res.statusCode,value,text,raw,headers:res.headers});
        });
        res.on("error",reject);
      });
      req.setTimeout(4500,()=>req.destroy(Error("Test response timeout: "+api)));
      req.on("error",reject);
      req.end(method==="POST"?raw:undefined);
    });
  }
  async function pair() {
    const ticket=await desktop("pair");
    const result=await request("/api/pair",{token:new URL(ticket.url).hash.slice(5)});
    assert.equal(result.status,200);
    cookie=result.headers["set-cookie"][0].split(";")[0];
    return {ticket,result,cookie};
  }
  async function through(api,data,value,expected=api.slice(5),options={}) {
    const requestPromise=request(api,data,options);
    const next=await desktop("poll");
    assert.equal(next.key,workspace.key);
    assert.equal(next.action,expected);
    if (["send","stop"].includes(next.action)) assert.equal(await desktop("claim",{id:next.id}),true);
    await desktop("answer",{id:next.id,ok:true,value});
    return {response:await requestPromise,next};
  }
  return {root,stateDir,workspace,start,request,desktop,pair,through,server,
    advance(ms){now+=ms;},stats:()=>({starts,abort}),exit:()=>exit()};
}
const home={view:"sessions",page:0,search:""};
const send={id:"main-1",text:"继续",attachments:[],requestId:"2".repeat(32)};
test("mobile requires explicit transport, quick tunnel consent and desktop policy permission",async t=>{
  const f=fixture(t);
  await assert.rejects(f.desktop("start",{workspace:f.workspace}),/明确选择/);
  await assert.rejects(f.desktop("start",{workspace:f.workspace,quick:true}),/确认本次/);
  assert.deepEqual(f.stats(),{starts:0,abort:0});
  for (const policy of ["off","typo","fixed-only"]) {
    const instance=createMobile({stateDir:f.stateDir,policy,connector:{}});
    t.after(instance.shutdown);
    assert.equal((await instance.desktop("status")).active,false);
    await assert.rejects(instance.desktop("start",{workspace:f.workspace,quick:true,allowTunnel:true}),/禁用/);
    await assert.rejects(instance.desktop("install"),/禁用/);
    if(policy!=="fixed-only")await assert.rejects(instance.desktop("start",{workspace:f.workspace,quick:false}),/禁用/);
  }
  assert.equal(fs.existsSync(f.stateDir),false);
});
async function getPort() {
  const server=http.createServer();
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const port=server.address().port;
  await new Promise(resolve=>server.close(resolve));
  return port;
}

test("mobile is off by default; strict pair, origin, cookie, device revocation and shutdown",async t=>{
  const f=fixture(t);
  assert.equal((await f.desktop("status")).active,false);
  assert(!fs.existsSync(f.stateDir));
  assert.deepEqual(f.stats(),{starts:0,abort:0});
  const s=await f.start();
  assert(s.ready && s.write && s.quick);
  assert.equal((await f.request("/",{}, {method:"GET"})).status,200);
  const manifest=await f.request("/manifest.webmanifest",{}, {method:"GET"});
  assert.equal(JSON.parse(manifest.text).display,"standalone");
  for (const route of ["/api/home","/api/execute","/api/shell","/api/file/test/"+"3".repeat(32)])
    assert.equal((await f.request(route,home)).status,401);
  for (const route of ["/mobile.cjs","/stage.py","/tunnel.json","/../package.json","/vendor/../tunnel.json"])
    assert.equal((await f.request(route,{}, {method:"GET"})).status,404);
  for (const headers of [{host:"invalid.invalid"},{origin:"https://other.invalid"},
      {"x-forwarded-proto":"http"},{"x-uwa-mobile":"0"},{"sec-fetch-site":"cross-site"}])
    assert.equal((await f.request("/api/pair",{token:"1234567890"},{headers})).status,403);
  const {ticket,result}=await f.pair();
  const set=result.headers["set-cookie"][0];
  assert.match(set,/^__Host-uwaMobile=.*Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/);
  assert.equal((await f.request("/api/pair",{token:ticket.code})).status,401);
  assert.equal((await f.request("/api/shell",{id:"main-1",command:"echo"})).status,400);
  assert.equal((await f.request("/api/send",{...send,root:"not-a-project"})).status,400);
  assert.equal((await f.request("/api/send",{...send,attachments:[{id:"bad"}]})).status,400);
  const {response}=await f.through("/api/home",home,{items:[],total:0});
  assert.equal(response.value.workspace,"测试工作区");
  assert.equal(response.status,200);
  assert(!response.text.includes(f.root));
  const cached=await f.through("/api/home",home,{items:[],total:0},"home",{headers:{"if-none-match":response.headers.etag}});
  assert.equal(cached.response.status,204);
  const ask=f.request("/api/stop",{id:send.id,run:"3".repeat(32),requestId:"4".repeat(32)});
  const pending=await f.desktop("poll");
  await f.desktop("revoke",{id:response.value.device});
  assert.equal(await f.desktop("claim",{id:pending.id}),false);
  assert.equal((await ask).status,401);
  assert.equal((await f.request("/api/home",home)).status,401);
  const pendingPoll=f.desktop("poll");
  await f.desktop("stop");
  assert.equal(await pendingPoll,null);
  assert.deepEqual(f.stats(),{starts:1,abort:1});
  assert.equal((await f.desktop("status")).active,false);
});

test("one-use codes expire, refresh invalidates previous ticket, read-only cannot mutate",async t=>{
  const f=fixture(t);
  await f.start({write:false});
  const old=await f.desktop("pair");
  f.advance(125_000);
  assert.equal((await f.request("/api/pair",{token:old.code})).status,401);
  const first=await f.desktop("pair"),second=await f.desktop("pair");
  assert.equal((await f.request("/api/pair",{token:new URL(first.url).hash.slice(5)})).status,401);
  const reply=await f.request("/api/pair",{token:second.code});
  assert.equal(reply.status,200);
  const {ticket}=await f.pair();
  assert.equal((await f.request("/api/pair",{token:new URL(ticket.url).hash.slice(5)})).status,401);
  assert.equal((await f.request("/api/send",send)).status,403);
  assert.equal((await f.request("/api/upload",Buffer.from("file"))).status,403);
  const {next,response}=await f.through("/api/home",home,{items:[]});
  assert.equal(response.value.write,false);assert.equal(next.write,false);
  f.exit();
  const status=await f.desktop("status");
  assert.equal(status.ready,false);assert.equal(status.devices.length,0);
  assert.match(status.notice,/断开/);
});

test("named HTTPS origin retains hashed revocable grants only for the original workspace",async t=>{
  const f=fixture(t),port=await getPort();
  const cfg={quick:false,origin:"https://phone.example.invalid",port};
  for (const origin of ["http://desktop.invalid","https://name:pass@phone.invalid","https://phone.invalid/path"])
    await assert.rejects(f.start({...cfg,origin}));
  await f.start(cfg);
  const {cookie}=await f.pair();
  const record=JSON.parse(fs.readFileSync(path.join(f.stateDir,"mobile","devices.json"),"utf8"))[0];
  assert(!JSON.stringify(record).includes(cookie.split("=")[1]));
  await f.desktop("stop");
  await f.start({...cfg,workspace:{...f.workspace,key:"another"}});
  assert.equal((await f.request("/api/home",home)).status,401);
  await f.desktop("stop");
  await f.start({...cfg,write:false});
  assert.equal((await f.request("/api/send",send)).status,403);
  const read=await f.through("/api/home",home,{items:[]});
  assert.equal(read.response.value.write,false);
  assert.equal(read.next.write,false);
  await f.desktop("revoke",{id:record.id});
  assert.equal((await f.request("/api/home",home)).status,401);
  await f.desktop("stop");
  assert.equal((await f.desktop("status")).devices.length,0);
  assert.equal(f.stats().starts,0);
});

test("retry same mobile operation uses one desktop receipt; attachment authorization and bounded range",async t=>{
  const f=fixture(t);
  const prev=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=f.stateDir;
  t.after(()=>{if (prev===undefined) delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prev;});
  await f.start();
  await f.pair();
  const headers={"x-uwa-group":send.id,"x-uwa-name":encodeURIComponent("测试.mp4")};
  const file=Buffer.from("0000001c6674797069736f6d000000006d7034320000","hex");
  const {response:upload}=await f.through("/api/upload",file,{allowed:true},"canUpload",{headers});
  assert.equal(upload.status,200);
  const receipt=upload.value;
  assert.equal(receipt.type,"video/mp4");assert.equal(receipt.source,"mobile");
  const payload={...send,attachments:[receipt.id]};
  assert.equal((await f.request("/api/send",{...payload,id:"other",requestId:"4".repeat(32)})).status,409);
  const call1=f.request("/api/send",payload),call2=f.request("/api/send",payload);
  const job=await f.desktop("poll");
  assert.equal(job.data.attachments[0].id,receipt.id);
  assert.equal(job.data.attachments[0].name,"测试.mp4");
  assert.equal(job.data.requestId.length,32);
  assert.equal(await f.desktop("claim",{id:job.id}),true);
  assert.equal(await f.desktop("claim",{id:job.id}),false);
  await f.desktop("answer",{id:job.id,ok:true,value:{queued:true}});
  for (const result of await Promise.all([call1,call2]))
    assert.deepEqual(result.value,{queued:true});
  assert.equal((await f.request("/api/send",{...payload,text:"改写"})).status,409);
  const route="/api/file/"+send.id+"/"+receipt.id;
  const range=await f.through(route,{}, {allowed:true},"file",{method:"GET",headers:{Range:"bytes=4-11"}});
  assert.equal(range.response.status,206);assert.equal(range.response.text,"ftypisom");
  assert.equal(range.response.headers["content-type"],"video/mp4");
  const head=await f.through(route,{}, {allowed:true},"file",{method:"HEAD"});
  assert.equal(head.response.status,200);assert.equal(head.response.headers["content-length"],String(file.length));
  const hidden=await f.through(route,{}, {allowed:false},"file",{method:"GET"});
  assert.equal(hidden.response.status,404);
  assert.equal((await f.request("/api/logout",{})).status,200);
  assert.equal((await f.request("/api/home",home)).status,401);
});

test("phone renderer sends only projected fields; validates choices and exact running job identity",async t=>{
  const f=fixture(t);
  const {createProjection}=await import("../mobile-projection.js");
  let calls=[],stops=0,token={stop(){stops++;}},current=f.workspace;
  const question={id:"choose",question:"选择方式",multiple:false,allowText:false,
    options:[{label:"建议一",recommended:true},{label:"建议二"}]};
  const bot={name:"Milo",id:"a",agent:"codex",memory:"NOT-SHARED",decisions:[question],
    log:Array.from({length:120},(_,i)=>({kind:"reply",time:i+1,body:"行 "+i}))};
  bot.log.push({kind:"tool",tool:{name:"read",output:"NOT-SHARED",command:"NOT-SHARED"},time:130});
  const g={id:send.id,p:{root:f.root},mode:"solo",bots:[bot],primary:true};
  const room={...g,id:"room",mode:"room"};
  const groups=[g,room,{...g,id:"remote",p:{root:f.root,target:"ssh"}},{...g,id:"other",p:{root:"another"}}];
  const render=createProjection({workspace:()=>current,groups:()=>groups,busy:()=>!!token,runFor:()=>token,
    send:async(...args)=>{calls.push(args);return {queued:true};},schedules:async()=>[]});
  const run=(action,data,write=true)=>render({action,data,write,key:f.workspace.key,expires:Date.now()+10000});
  const list=await run("home",home);
  assert.deepEqual(list.items.map(r=>r.id),[g.id,room.id]);
  const chat=await run("chat",{id:g.id});
  assert.equal(chat.messages.length,48);assert.equal(chat.before,73);
  assert(!JSON.stringify(chat).includes("NOT-SHARED"));
  assert.equal(chat.choices[0].options[0].recommended,true);
  const older=await run("chat",{id:g.id,before:chat.before});
  assert.equal(older.messages.at(-1).body,"行 72");
  await assert.rejects(run("send",{...send,id:room.id}));
  await assert.rejects(run("send",send,false));
  await assert.rejects(run("send",{...send,choice:{id:question.id,selected:[0,1],text:""}}));
  await run("send",{...send,choice:{id:question.id,selected:[1],text:""}});
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],g);
  token={stop(){stops++;}};
  await assert.rejects(run("stop",{id:g.id,run:chat.run}));
  assert.equal(stops,0);
  const updated=await run("chat",{id:g.id});
  await run("stop",{id:g.id,run:updated.run});
  assert.equal(stops,1);
  current={...current,key:"changed"};
  await assert.rejects(run("home",home));
});

test("connector waits for an actual connection and only accepts a trycloudflare hostname",async t=>{
  let count=0,domain="local-test.trycloudflare.com";
  const server=http.createServer((req,res)=>{
    res.setHeader("Content-Type","application/json");
    if (req.url==="/ready") return res.end(JSON.stringify({readyConnections:++count>1 ? 1 : 0}));
    res.end(JSON.stringify({hostname:domain}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>server.close());
  const port=server.address().port;
  assert.equal(await waitReady(port,new AbortController().signal,5000),"https://"+domain);
  assert(count>=2);
  domain="wrong.invalid";
  await assert.rejects(waitReady(port,new AbortController().signal,200));
  const active=new AbortController();
  const task=waitReady(port,active.signal);
  await wait(5);active.abort();
  await assert.rejects(task);
});

test("stop immediately after start settles both desktop requests and leaves no listener",async t=>{
  const f=fixture(t),port=await getPort();
  const opening=f.start({quick:false,origin:"https://phone.example.invalid",port});
  const stop=f.desktop("stop");
  const result=await Promise.race([
    opening.then(()=>"opened",()=>"cancelled"),wait(800,"timeout",{ref:false}),
  ]);
  assert.equal(result,"cancelled");
  assert.equal((await stop).active,false);
  const reopened=await f.start({quick:false,origin:"https://phone.example.invalid",port});
  assert.equal(reopened.port,port);
});

test("an unclaimed admission leaves the mobile draft removable and allows a safe retry",async t=>{
  const f=fixture(t),prev=process.env.UWA_STATE_DIR;
  process.env.UWA_STATE_DIR=f.stateDir;
  t.after(()=>{if (prev===undefined) delete process.env.UWA_STATE_DIR;else process.env.UWA_STATE_DIR=prev;});
  const files=require("../attachments.cjs");
  await f.start();await f.pair();
  const headers={"x-uwa-group":send.id,"x-uwa-name":"note.txt"};
  const {response}=await f.through("/api/upload",Buffer.from("local"),{allowed:true},"canUpload",{headers});
  const id=response.value.id;
  const message={...send,attachments:[id]};
  for (let i=0;i<2;i++) {
    const pending=f.request("/api/send",message);
    const job=await f.desktop("poll");
    await f.desktop("answer",{id:job.id,ok:false,message:"会话正在更新"});
    assert.equal((await pending).status,409);
  }
  assert.equal((await f.request("/api/discard",{file:id})).status,200);
  await assert.rejects(files.metadata(f.workspace,id));
});

test("projectChat merges schedule and CLI turns for reads only and rechecks the active workspace",async t=>{
  const f=fixture(t),{createProjection}=await import("../mobile-projection.js");
  const log=[{kind:"reply",body:"桌面消息",time:1}];
  const bot={id:"one",name:"Milo",agent:"codex",log};
  const main={id:"one",p:{root:f.root},mode:"solo",primary:true,bots:[bot]};
  const other={...main,primary:false,id:"other"};
  let current=f.workspace, calls=0, switchAway=false, sent;
  const render=createProjection({workspace:()=>current,groups:()=>[main,other],busy:()=>false,runFor:()=>null,
    projectChat:async g=>{
      calls++;
      assert.equal(g,main);
      if (switchAway) current=null;
      return [...log,{kind:"reply",body:"定时任务结果",time:2},{kind:"reply",body:"CLI 结果",time:3}];
    },
    send:async(g,b)=>{sent=b;return {queued:true};}});
  const run=(action,data)=>render({action,data,write:true,key:f.workspace.key,expires:Date.now()+10000});
  assert.deepEqual((await run("chat",{id:main.id})).messages.map(m=>m.body),["桌面消息","定时任务结果","CLI 结果"]);
  assert.equal((await run("chat",{id:other.id})).messages.length,1);
  await run("send",{...send,id:main.id});
  assert.equal(sent,bot);assert.equal(bot.log.length,1);assert.equal(calls,1);
  switchAway=true;
  await assert.rejects(run("chat",{id:main.id}));
});
