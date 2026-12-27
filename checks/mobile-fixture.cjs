// Local-only HTTPS reverse proxy and desktop simulator for mobile-browser.py.
// No request is made to Cloudflare, a model provider, or another machine.
const https=require("node:https");
const http=require("node:http");
const fs=require("node:fs");
const path=require("node:path");
const readline=require("node:readline");
const {once}=require("node:events");
const {Readable}=require("node:stream");
const qrcode=require("qrcode");
const {createMobile}=require("../mobile.cjs");
const files=require("../attachments.cjs");

async function main() {
  const base=path.resolve(process.argv[2]);
  if (!fs.existsSync(path.join(base,"mobile-fixture"))) throw Error("Expected isolated browser fixture");
  const {createProjection}=await import("../mobile-projection.js");
  const {workspaceKey}=await import("../workspace-identity.js");
  const {choiceText}=await import("../bot-questions.js");
  process.env.UWA_STATE_DIR=path.join(base,"state");
  const p={root:base},workspace={root:base,key:workspaceKey(p),name:"春日计划 · 界面与工作流"};
  const bridge=createMobile({stateDir:process.env.UWA_STATE_DIR});
  const {desktop}=bridge;
  const tls={key:fs.readFileSync(path.join(base,"key.pem")),cert:fs.readFileSync(path.join(base,"cert.pem"))};
  let status;
  const proxy=https.createServer(tls,(req,res)=>{
    const upstream=http.request({method:req.method,path:req.url,
      host:"127.0.0.1",port:status?.port,agent:false,
      headers:{...req.headers,"x-forwarded-proto":"https"}},reply=>{
      res.writeHead(reply.statusCode,reply.headers);reply.pipe(res);
    });
    upstream.on("error",()=>{if (!res.headersSent) res.writeHead(502);res.end();});
    res.on("close",()=>{if (!res.writableFinished) upstream.destroy();});
    req.pipe(upstream);
  });
  proxy.listen(0,"127.0.0.1");await once(proxy,"listening");
  const origin="https://127.0.0.1:"+proxy.address().port;
  const probe=http.createServer();
  probe.listen(0,"127.0.0.1");await once(probe,"listening");
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const start=write=>desktop("start",{workspace,origin,port,write,quick:false});
  status=await start(true);
  const now=Date.now();
  const question={id:"q1",question:"新工作台的发布范围怎么选？",time:now,
    multiple:false,allowText:true,options:[
      {label:"先邀请小范围用户",description:"收集反馈后逐步扩大范围",recommended:true},
      {label:"直接开放公测",description:"所有用户都能体验新版本"},
    ]};
  const user=(body,time=now-15_000)=>({kind:"user",body,time});
  const reply=(body,time=now-8000)=>({kind:"reply",body,time});
  const main={id:"primary",name:"Milo",avatar:0,agent:"codex",state:"已完成",decisions:[question],
    log:[user("请梳理今天的发布清单。"),reply("**已经完成 3 项检查。**\n\n启动和文件预览已通过，接下来需要确定公测范围。")]};
  const active={id:"active",name:"Luna",avatar:1,agent:"claude",state:"运行中",
    log:[user("帮我整理官网移动端的排版。"),reply("正在检查小屏幕上的可读性与按钮间距。")]};
  const long={id:"long",name:"Pico",avatar:4,agent:"opencode",state:"已完成",
    log:Array.from({length:108},(_,i)=>reply("第 "+i+" 行 · 对齐了登录表单、按钮和说明文本。",now-100000*(110-i)))};
  const media={id:"media",name:"Finn",avatar:5,agent:"claude",state:"已完成",log:[user("把这些素材发给我。")]};
  const fileList=[];
  for (const file of ["photo.png","video.mp4","readme.txt"]) {
    const filename=path.join(base,file);
    if (!fs.existsSync(filename)) continue;
    const data=fs.readFileSync(filename);
    const item=await files.importStream(workspace,{stream:Readable.from([data]),size:data.length,name:file,source:"bot"});
    fileList.push(item);
  }
  media.log.push({...reply("这里有预览图和演示视频。",now-16000),attachments:fileList});
  const room={id:"room",name:"Yuki",avatar:6,agent:"gemini",state:"已完成",log:[user("准备本周的主题。",now-480000)]};
  const groups=[
    {id:"primary",p,bots:[main],primary:true,title:"主会话",mode:"solo",time:now,activities:[
      {id:"a1",title:"核对移动端文案",state:"open",note:"还需继续检查英文版。",updated:now-20_000},
      {id:"a2",title:"发布说明",state:"done",note:"已整理更新清单。",updated:now-60_000},
    ]},
    {id:"active",p,bots:[active],title:"完善移动体验",mode:"solo",time:now-25_000},
    {id:"long",p,bots:[long],title:"长标题示例 · 检查各种屏宽下的导航和异常状态的布局" + "x".repeat(120),mode:"solo",time:now-95_000},
    {id:"media",p,bots:[media],title:"预览文件和视频",mode:"solo",time:now-250_000},
    {id:"room",p,bots:[room],teamName:"创意小组",mode:"room",time:now-480_000},
  ];
  let token={stop(){active.state="已停止";token=null;}};
  const render=createProjection({
    workspace:()=>workspace,groups:()=>groups,busy:b=>b===active && !!token,
    runFor:b=>b===active ? token : null,primaryTasks:()=>[],
    schedules:async()=>[{id:"schedule1",name:"工作日早报",label:"工作日 · 09:00",enabled:true,nextAt:now+86_400_000},
      {id:"schedule2",name:"每周总结",label:"每周五 · 17:00",enabled:false,lastStatus:"上次已完成"}],
    send:async(g,b,{text,attachments,choice,requestId})=>{
      if (choice) text=choiceText(b.decisions.find(q=>q.id===choice.id),choice);
      b.log.push({...user(text,Date.now()),attachments,decisionId:choice?.id,mobileId:requestId});
      b.log.push(reply("收到，接下来会继续处理。",Date.now()+1));
      return {queued:true};
    },
  });
  async function poll(instance) {
    while (true) {
      const job=await desktop("poll",{instance});
      if (!job) break;
      if (job.idle) continue;
      try {
        const value=await render(job,()=>desktop("claim",{id:job.id,instance}));
        await desktop("answer",{id:job.id,instance,ok:true,value});
      } catch (err) {await desktop("answer",{id:job.id,instance,ok:false,message:err.message});}
    }
  }
  void poll(status.instance);
  async function emit() {
    const data=await desktop("pair",{instance:status.instance});
    const png=await qrcode.toDataURL(data.url,{width:480});
    process.stdout.write(JSON.stringify({url:data.url,code:data.code,origin,png})+"\n");
  }
  const input=readline.createInterface({input:process.stdin});
  await emit();
  for await (const command of input) {
    if (command==="exit") break;
    if (command==="revoke") {
      for (const d of (await desktop("status")).devices) await desktop("revoke",{id:d.id});
    }
    if (command==="read") {
      await desktop("stop");
      status=await start(false);
      void poll(status.instance);
    }
    if (command==="many") {
      for (let i=0;i<80;i++) groups.push({...groups[2],id:"more-"+i,title:"样例 "+i,
        bots:[{...long,id:"pico-"+i,log:[reply("归档记录",i+1)]}],time:i+1});
    }
    if (command==="append") {
      long.log.push(user("继续检查长记录。",Date.now()),reply("已同步新消息。",Date.now()+1));
    }
    await emit();
  }
  input.close();process.stdin.destroy();
  bridge.shutdown();proxy.close();proxy.closeAllConnections();
}
main().catch(err=>{console.error(err);process.exit(1);});
