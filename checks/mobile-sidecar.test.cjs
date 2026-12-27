// Exercise the same backend IPC as Tauri without a live provider or tunnel.
const assert=require("node:assert/strict");
const {test}=require("node:test");
const {spawn}=require("node:child_process");
const {once}=require("node:events");
const readline=require("node:readline");
const os=require("node:os"),fs=require("node:fs"),path=require("node:path"),http=require("node:http");

test("Tauri sidecar verifies and retains the exact phone uploads before queue admission",
  {timeout:25000},async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-mobile-sidecar-"));
    const dir=path.join(root,"state");
    const previous=process.env.UWA_STATE_DIR;
    process.env.UWA_STATE_DIR=dir;
    const child=spawn(process.execPath,[path.resolve(__dirname,"../sidecar.cjs")],
      {windowsHide:true,stdio:["pipe","pipe","inherit"],
        env:{...process.env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,UWA_STATE_DIR:dir}});
    const messages=new Map();
    const closed=once(child,"exit");
    t.after(async()=>{
      if (child.exitCode==null) child.stdin.end();
      const timer=setTimeout(()=>child.kill(),3000);
      await closed;clearTimeout(timer);
      if (previous===undefined) delete process.env.UWA_STATE_DIR;
      else process.env.UWA_STATE_DIR=previous;
      fs.rmSync(root,{recursive:true,force:true,maxRetries:6});
    });
    readline.createInterface({input:child.stdout}).on("line",line=>{
      const {id,value,error}=JSON.parse(line);
      const {resolve,reject}=messages.get(id);
      messages.delete(id);
      if (error) reject(Error(error)); else resolve(value);
    });
    let sequence=0,status,cookie;
    const desktop=(method,data={})=>new Promise((resolve,reject)=>{
      const id=++sequence;
      messages.set(id,{resolve,reject});
      child.stdin.write(JSON.stringify({id,method:"mobile",data:{method,data:{instance:status?.instance,...data}}})+"\n");
    });
    const socket=http.createServer();
    socket.listen(0,"127.0.0.1");await once(socket,"listening");
    const port=socket.address().port;
    await new Promise(resolve=>socket.close(resolve));
    const origin="https://phone.example.invalid";
    const workspace={root,key:"sidecar-test",name:"移动端联调"};
    status=await desktop("start",{quick:false,origin,workspace,port,write:true});
    function request(action,data) {
      const file=Buffer.isBuffer(data);
      const raw=file ? data : Buffer.from(JSON.stringify(data));
      return new Promise((resolve,reject)=>{
        const req=http.request({host:"127.0.0.1",port,path:"/api/"+action,method:"POST",agent:false,
          headers:{host:new URL(origin).host,origin,"x-forwarded-proto":"https","x-uwa-mobile":"1",
            "content-type":file?"application/octet-stream":"application/json","content-length":raw.length,
            ...(file?{"x-uwa-name":"sample.mp4","x-uwa-group":"session"}:{}),...(cookie?{cookie}:{})}},res=>{
          const bytes=[];
          if (res.headers["set-cookie"]) cookie=res.headers["set-cookie"][0].split(";")[0];
          res.on("data",block=>bytes.push(block));
          res.once("error",reject);
          res.once("end",()=>resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(bytes))}));
        });
        req.once("error",reject);req.end(raw);
      });
    }
    const library=require("../attachments.cjs");
    const {createAttachmentState}=await import("../attachments-state.js");
    const state=createAttachmentState({bridge:null,notice:()=>{}});
    const ticket=await desktop("pair");
    assert.equal((await request("pair",{token:ticket.code})).status,200);
    async function upload() {
      const receive=request("upload",fs.readFileSync(path.join(__dirname,"attachments-preview.mp4")));
      const job=await desktop("poll");
      assert.equal(job.action,"canUpload");
      assert(await desktop("answer",{id:job.id,ok:true,value:{allowed:true}}));
      const response=await receive;
      assert.equal(response.status,200);
      assert.equal(response.body.type,"video/mp4");
      return response.body;
    }
    const item=await upload();
    const payload={id:"session",requestId:"a".repeat(32),text:"带附件的消息",attachments:[item.id]};
    const pending=request("send",payload);
    const job=await desktop("poll");
    assert.deepEqual(job.data.attachments,[item]);
    assert.equal(await desktop("claim",{id:job.id}),true);
    await state.status.prepare(workspace,job.data.attachments,{published:true});
    assert.equal(await library.discard(workspace,item.id),false);
    assert.deepEqual(await library.metadata(workspace,item.id),item);
    await desktop("answer",{id:job.id,ok:true,value:{queued:true}});
    assert.equal((await pending).status,200);
    const changed=await upload();
    const again=request("send",{...payload,attachments:[changed.id],requestId:"b".repeat(32)});
    const blocked=await desktop("poll");
    assert.equal(await library.discard(workspace,changed.id),true);
    assert.equal(await desktop("claim",{id:blocked.id}),false);
    assert.equal((await again).status,409);
    assert.equal(await desktop("answer",{id:blocked.id,ok:true,value:{queued:true}}),false);
    const stop=await desktop("stop");
    assert.equal(stop.active,false);
    assert.deepEqual(await library.metadata(workspace,item.id),item);
  });
