const { test, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { buffer } = require("node:stream/consumers");
const library = require("../attachments.cjs");

let home, state, scope, alternate;
const env = ["UWA_STATE_DIR", "UWA_EXPECTED_NODE", "UWA_EXPECTED_RUNTIME"];
const initial = Object.fromEntries(env.map(k=>[k,process.env[k]]));
function remap(key,value) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}
function directory(name) {
  return fs.mkdtempSync(path.join(home, name));
}
beforeEach(()=>{
  home = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-attachments-"));
  scope = {root:directory("workspace-")};
  alternate = {root:directory("other-")};
  state = path.join(home,"state");
  for (const k of env) remap(k,k==="UWA_STATE_DIR"?state:undefined);
});
afterEach(()=>{
  for (const k of env) remap(k,initial[k]);
  fs.rmSync(home,{recursive:true,force:true,maxRetries:10,retryDelay:50});
});

const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000","hex");
const mp4 = Buffer.from("\x00\x00\x00\x1cftypisom\x00\x00\x02\x00isomiso2avc1mp41","binary");
function upload(name,bytes,source="paste",options={}) {
  const content = Buffer.from(bytes);
  return library.importStream(scope,{
    name,source,size:content.length,
    stream:Readable.from([content.subarray(0,2),content.subarray(2,9),content.subarray(9)]),
    ...options,
  });
}
async function bytes(id,range) {
  const {body} = await library.openStream(scope,id,{range});
  return body ? buffer(body) : Buffer.alloc(0);
}
function snapshotDir() {
  const base = path.join(state,"attachments");
  return path.join(base, fs.readdirSync(base)[0]);
}
function receiptPath(id) {
  return path.join(snapshotDir(),id,"receipt.json");
}
const report = items=>"\x60\x60\x60uwa-files\n"+JSON.stringify(items)+"\n\x60\x60\x60";
function delivery() {
  const d = library.delivery({...scope, prompt:"画一张图",returnFiles:true});
  const dir = /\.uwa-outputs\/[0-9a-f]{32}/.exec(d.prompt)?.[0];
  const folder = dir && path.join(scope.root,dir);
  const events = [];
  return {folder,events,send:d.observe(e=>events.push(e))};
}

test("receipt contains no host path, is scoped to one workspace and freezes selected bytes",async()=>{
  const selected = path.join(home,"作品计划.txt");
  fs.writeFileSync(selected,"original");
  const item = await library.importFile(scope,selected,"picker");
  assert.match(item.id,/^[a-f0-9]{32}$/);
  assert.deepEqual(item,{id:item.id,name:"作品计划.txt",type:"application/octet-stream",size:8,source:"picker"});
  fs.writeFileSync(selected,"modified");
  assert.equal(String(await bytes(item.id)),"original");
  assert.deepEqual(await library.metadata(scope,item.id),item);
  for (const other of [alternate,{root:"relative"},{...scope,target:"remote"}]) {
    await assert.rejects(library.metadata(other,item.id),/附件已失效/);
    await assert.rejects(library.openStream(other,item.id),/附件已失效/);
  }
  for (const id of [undefined,"",{},item.id.toUpperCase(), "../"+item.id, [item.id]])
    await assert.rejects(library.metadata(scope,id),/附件已失效/);
  const saved = path.join(home,"下载的文件.txt");
  fs.writeFileSync(saved,"old");
  await library.saveAs(scope,item.id,saved);
  assert.equal(fs.readFileSync(saved,"utf8"),"original");
  await assert.rejects(library.saveAs(scope,item.id,path.join(state,"state.sqlite")),/内部数据目录/);
  await assert.rejects(library.saveAs(scope,item.id,"relative.txt"),/保存位置/);
  assert.equal(fs.readdirSync(home).some(f=>f.startsWith(".uwa-download-")),false);
});

test("preview MIME depends on content across stream chunks and never trusts names or markup",async()=>{
  for (const [data,type] of [
    [png,"image/png"], [Buffer.from("ffd8ffe000104a464946","hex"),"image/jpeg"],
    ["GIF89a\x01\x00\x01\x00\x00\x00","image/gif"], ["RIFF....WEBPVP8 ","image/webp"],
    [mp4,"video/mp4"], ["<html><h1>Hi</h1></html>","application/octet-stream"],
    ["<svg></svg>","application/octet-stream"], ["....ftypheic....","application/octet-stream"],
    ["","application/octet-stream"],
  ]) {
    const item = await upload("misleading.png",data);
    assert.equal(item.type,type);
    assert.deepEqual(await bytes(item.id),Buffer.from(data));
    const {headers,status,body}=await library.openStream(scope,item.id,{method:"HEAD"});
    assert.equal(status,200);
    assert.equal(headers["Content-Length"],String(item.size));
    assert.equal(headers["Content-Type"],type);
    assert.equal(headers["X-Content-Type-Options"],"nosniff");
    assert.equal(headers["Cache-Control"],"no-store");
    assert.equal(body,null);
  }
});

test("MP4 reads honor exact, suffix, open-ended, clipped, and unsatisfiable ranges",async()=>{
  const content = Buffer.concat([mp4,Buffer.alloc(1024*1024,73)]);
  const item = await upload("视频.mp4",content);
  const end = content.length-1;
  for (const [range,start,last] of [
    ["bytes=0-0",0,0], ["bytes=1-16",1,16], ["bytes=18-",18,end],
    ["bytes=-101",content.length-101,end], ["bytes=1000000-5000000",1000000,end],
    ["BYTES=-9999999",0,end],
  ]) {
    const {status,headers,body}=await library.openStream(scope,item.id,{range});
    assert.equal(status,206);
    assert.equal(headers["Accept-Ranges"],"bytes");
    assert.equal(headers["Content-Range"],"bytes "+start+"-"+last+"/"+item.size);
    assert.equal(headers["Content-Length"],String(last-start+1));
    assert.deepEqual(await buffer(body),content.subarray(start,last+1));
    const head=await library.openStream(scope,item.id,{range,method:"HEAD"});
    assert.deepEqual(head,{headers,status,body:null});
  }
  for (const range of ["bytes=0-1,5-6","bytes=8-7","bytes="+item.size+"-","bytes=-0","items=1-","bytes=-","bytes=0-999999999999999999"]) {
    const {status,headers,body}=await library.openStream(scope,item.id,{range});
    assert.equal(status,416);
    assert.equal(headers["Content-Range"],"bytes */"+item.size);
    assert.equal(headers["Content-Length"],"0");
    assert.equal(body,null);
  }
  const empty = await upload("empty.txt","");
  assert.equal((await library.openStream(scope,empty.id,{range:"bytes=0-"})).status,416);
  const saved = path.join(home,"empty.txt");
  await library.saveAs(scope,empty.id,saved);
  assert.equal(fs.statSync(saved).size,0);
  await assert.rejects(library.openStream(scope,item.id,{method:"POST"}));
});

test("invalid names, oversize declarations, cut-short uploads and aborted streams leave no receipt",async()=>{
  for (const name of ["","..","..\\x","x/y","a:b","CON.txt","name. ","x\nz","a\u202ex","?".repeat(256)])
    await assert.rejects(upload(name,"x"),/文件名/);
  for (const size of [-1,0.5,library.MAX_BYTES+1]) await assert.rejects(upload("a","x","mobile",{size}),/512 MB/);
  await assert.rejects(upload("a","x","untrusted"),/来源/);
  await assert.rejects(upload("a","x","mobile",{size:2}),/不完整/);
  await assert.rejects(upload("a","xy","mobile",{size:1}),/长度/);
  await assert.rejects(upload("a","x","mobile",{signal:AbortSignal.abort()}),{name:"AbortError"});
  await assert.rejects(upload("a","xy","mobile",{
    stream:Readable.from((async function*(){yield Buffer.from("x");throw Error("lost");})()),
  }),/lost/);
  assert.deepEqual(fs.readdirSync(snapshotDir()),[]);
});

test("source-specific draft cleanup and simultaneous retain/discard never delete an admitted message",async()=>{
  const desktop = await upload("desktop.txt","x");
  const mobile = await upload("mobile.txt","y","mobile");
  const bot = await upload("bot.txt","z","bot");
  assert.equal(await library.discard(scope,desktop.id),false);
  assert.equal(await library.discardDraft(scope,mobile.id),false);
  for (const remove of [library.discard,library.discardDraft]) assert.equal(await remove(scope,bot.id),false);
  const [published,removed] = await Promise.all([library.publish(scope,mobile.id),library.discard(scope,mobile.id)]);
  assert.deepEqual(published,mobile);
  assert.equal(removed,false);
  assert.deepEqual(await library.publish(scope,mobile.id),mobile);
  const [discarded,pending] = await Promise.allSettled([library.discardDraft(scope,desktop.id),library.publish(scope,desktop.id)]);
  assert.equal(discarded.value,true);
  assert.equal(pending.status,"rejected");
  await assert.rejects(library.metadata(scope,desktop.id));
  const unused = await upload("unused.txt","gone","mobile");
  assert.equal(await library.discard(scope,unused.id),true);
  assert.equal(await library.discard(scope,unused.id),false);
});

test("provider flags point only to private copies, validate all receipts before retaining, reject remote use",async()=>{
  const image=await upload("待确认.png",png,"screenshot");
  const notes=await upload("笔记.txt","file data");
  const q={...scope,prompt:"读附件",agent:"codex",attachments:[image,notes]};
  for (const bad of [
    {...q,root:alternate.root}, {...q,target:"remote"}, {...q,attachments:[]},
    {...q,attachments:[image,image]}, {...q,attachments:[image,{...notes,name:"changed"}]},
    {...q,attachments:[image,{...notes,size:88}]}, {...q,attachments:Array(9).fill(notes)},
  ]) assert.throws(()=>library.providerInput(bad));
  assert.equal(fs.existsSync(path.join(snapshotDir(),image.id,"status")),false);
  for (const name of env.slice(1)) {
    remap(name,"remote");
    assert.throws(()=>library.providerInput(q),/本地/);
    assert.throws(()=>library.delivery({...q,returnFiles:true}),/本地/);
    remap(name,undefined);
  }
  for (const [agent,flag] of [["codex","--image"],["opencode","--file"],["gemini",null],["claude",null]]) {
    const {args,prompt}=library.providerInput({...q,agent});
    const files=JSON.parse(prompt.split("\n")[1]);
    assert.equal(files.length,2);
    assert.deepEqual(args,flag?[flag,files[0].path]:[]);
    assert.ok(prompt.endsWith("\n\n"+q.prompt));
    for (const [i,entry] of files.entries()) {
      assert.ok(entry.path.startsWith(snapshotDir()+path.sep));
      assert.equal(entry.name,q.attachments[i].name);
      assert.deepEqual(fs.readFileSync(entry.path),await bytes(q.attachments[i].id));
    }
  }
  assert.equal(await library.discardDraft(scope,image.id),false);
});

test("directories, linked sources, modified payloads, and malformed receipts are rejected",async()=>{
  const source=path.join(home,"input.txt"),alias=path.join(home,"alias.txt");
  fs.writeFileSync(source,"sample");
  fs.linkSync(source,alias);
  for (const file of [scope.root,source,alias]) await assert.rejects(library.importFile(scope,file,"drop"),/普通文件/);
  const item=await upload("receipt.txt","text");
  const file=receiptPath(item.id);
  const original=fs.readFileSync(file,"utf8");
  for (const data of ["{","null"," ".repeat(4097),
    ...[{id:"x"},{type:"text/html"},{name:"../invalid"},{source:"x"},{ino:-1}].map(change=>JSON.stringify({...JSON.parse(original), ...change})),
  ]) {
    fs.writeFileSync(file,data);
    await assert.rejects(library.metadata(scope,item.id),/失效/);
  }
  fs.writeFileSync(file,original);
  await assert.rejects(library.saveAs(scope,item.id,alias),/普通文件/);
  fs.appendFileSync(path.join(path.dirname(file),"content.txt"),"changed");
  await assert.rejects(library.openStream(scope,item.id),/失效/);
});

test("a final successful report delivers independent image and video snapshots before task completion",async()=>{
  const current=delivery(), next=delivery();
  assert.notEqual(current.folder,next.folder);
  assert.equal(fs.existsSync(current.folder),false);
  fs.mkdirSync(current.folder,{recursive:true});
  fs.writeFileSync(path.join(current.folder,"效果图.png"),png);
  fs.writeFileSync(path.join(current.folder,"演示.mp4"),mp4);
  const body="完成\n"+report(["效果图.png","演示.mp4"])+"\n";
  assert.equal(library.stripReport(body),"完成");
  current.send({text:body.slice(0,14)});
  current.send({text:body.slice(14)});
  current.send({tokens:12});
  await current.send({done:true});
  await current.send({done:true});
  const items=current.events.at(-2).attachments;
  assert.deepEqual(current.events.at(-1),{done:true});
  assert.deepEqual(items.map(a=>[a.type,a.source]),[["image/png","bot"],["video/mp4","bot"]]);
  fs.unlinkSync(path.join(current.folder,"演示.mp4"));
  assert.deepEqual(await bytes(items[1].id),mp4);
  assert.equal(await library.discardDraft(scope,items[0].id),false);
  assert.equal(current.events.length,5);
});

test("ordinary Markdown, earlier tool chatter, failed or cancelled tasks cannot publish files",async()=>{
  const text=report(["example.txt"]);
  for (const events of [
    [{text:"[view](file://example.txt)"},{done:true}],
    [{tool:{output:text}},{done:true}],
    [{text},{tool:"some work"},{done:true}],
    [{text},{error:"failed"},{done:true}],
    [{text},{done:true,error:"failed"}],
    [{text},{done:true,state:"cancelled"}],
    [{text:text+"\npostscript"},{done:true}],
  ]) {
    const current=delivery();
    for (const event of events) await current.send(event);
    assert.deepEqual(current.events,events);
  }
  assert.throws(()=>library.delivery({...scope,prompt:"x"}),/本地/);
  assert.throws(()=>library.delivery({...scope,prompt:"x",target:"remote",returnFiles:true}),/本地/);
});

test("a bot can deliver only bare, unique filenames from this turn, without links or redirects",async()=>{
  for (const names of [["../other"],["x/y"],[".env"],["id.pem"],["a","a"],[],Array.from({length:9},(_,n)=>String(n))]) {
    const current=delivery();
    current.send({text:report(names)});
    await current.send({done:true});
    assert.deepEqual(current.events.at(-2).attachments,[]);
    assert.match(current.events.at(-2).attachmentNotice,/未能接收/);
  }
  const current=delivery();
  fs.mkdirSync(current.folder,{recursive:true});
  const original=path.join(home,"unrelated.txt");
  fs.writeFileSync(original,"outside this output folder");
  fs.linkSync(original,path.join(current.folder,"link.txt"));
  fs.writeFileSync(path.join(current.folder,"valid.txt"),"file");
  current.send({text:report(["link.txt","missing.txt","valid.txt"])});
  await current.send({done:true});
  assert.deepEqual(current.events.at(-2).attachments.map(a=>a.name),["valid.txt"]);
  assert.match(current.events.at(-2).attachmentNotice,/2 个文件/);
  const symlink=delivery();
  fs.symlinkSync(alternate.root,symlink.folder,process.platform==="win32"?"junction":"dir");
  fs.writeFileSync(path.join(alternate.root,"outside.txt"),"outside");
  symlink.send({text:report(["outside.txt"])});
  await symlink.send({done:true});
  assert.deepEqual(symlink.events.at(-2).attachments,[]);
  fs.symlinkSync(scope.root,path.join(alternate.root,".uwa-outputs"),process.platform==="win32"?"junction":"dir");
  assert.equal(library.delivery({...alternate,prompt:"normal",returnFiles:true}).prompt,"normal");
});
