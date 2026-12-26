// Actual renderer/IPC, independent trusted remote owner approval and two
// disposable SSH accounts. No user credentials or actual model providers.
const {app,dialog}=require("electron"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict"),{execFileSync}=require("node:child_process");
const f=JSON.parse(fs.readFileSync(process.env.UWA_PEER_GUI_FIXTURE,"utf8"));
const data=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-peer-routes-gui-"));
const home1=path.join(f.dir,"home"),home2=path.join(f.dir,"home2");
app.setPath("userData",data);app.setPath("home",home1);
process.env.UWA_STATE_DIR=path.join(home1,".uwa/service");
dialog.showOpenDialog=async()=>({filePaths:[f.root],canceled:false});
const service=require("../service.cjs").service,channel=require("../remote-channel.cjs");
const cli=(home,...args)=>JSON.parse(execFileSync(process.env.UWA_FIXTURE_NODE,[path.join(__dirname,"../cli.cjs"),...args],{encoding:"utf8",timeout:30000,env:{...process.env,HOME:home,UWA_STATE_DIR:path.join(home,".uwa/service")}}));
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function waitValue(fn,ms=30000){const end=Date.now()+ms;while(Date.now()<end){const x=await fn();if(x)return x;await pause(100);}throw Error("Timed out waiting for actual peer receipt");}
let finished=false;
function finish(code,error){
  if(finished)return;finished=true;clearTimeout(deadline);
  if(error)console.error(error);
  channel.closeAll();fs.rmSync(data,{recursive:true,force:true});app.exit(code);
}
const deadline=setTimeout(()=>finish(1,Error("Peer routes GUI timeout")),180000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=async x=>{try{return await c.executeJavaScript(x);}catch(e){throw Error("Renderer fixture expression failed: "+x+"; "+e.message);}},literal=JSON.stringify;
  const wait=async code=>{const end=Date.now()+20000;while(!await js(code)){if(Date.now()>end)throw Error("GUI did not reach "+code+"\n"+await js("document.body.innerText.slice(0,2600)"));await pause(100);}};
  const click=async label=>{const expr=`[...document.querySelectorAll('.peer-routes-dialog button')].find(b=>b.innerText===${literal(label)}&&!b.disabled)`;await wait(`!!(${expr})`);await js(`(${expr}).click()`);};
  const value=(selector,v)=>js(`{const x=document.querySelector(${literal(selector)});x.value=${literal(v)};x.dispatchEvent(new Event("change",{bubbles:true}));}`);
  const publicJSON=async()=>JSON.parse(await js("document.querySelector('.peer-routes-dialog textarea[readonly]').value"));
  const routePanel=async()=>{await js("document.querySelector('.peer-routes-entry button').click()");await wait("!!document.querySelector('.peer-routes-dialog h4')");};
  const close=async()=>{await click("关闭");await wait("!document.querySelector('.peer-routes-dialog')");};
  async function connect(target){
    await js("document.querySelector('#ssh').click()");
    await wait("document.querySelector('#modal input[name=target]')!==null && document.querySelector('dialog').open");
    await js(`{const x=document.querySelector('#modal');x.elements.target.value=${literal(target)};x.elements.root.value=${literal(f.root)};x.elements.compatibility.checked=true;x.requestSubmit()}`);
    await wait("!document.querySelector('#modal').closest('dialog').open");
  }
  async function local(){
    await js("document.querySelector('#openLocal').click()");
    await wait("document.querySelector('#connection').innerText==='本地工作区'");
    await wait("!!document.querySelector('.peer-routes-entry button')&&!document.querySelector('.peer-routes-entry button').disabled");
  }
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await js("document.querySelector('#plugin-peer-routes').click()");
      await local();await connect("uwa-ci-2");
      await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='setup'");
      // A registered but never-paired endpoint cannot be read via legacy
      // transport for forming a new explicit route.
      await local();await routePanel();await click("新建发信路由");
      await wait("document.querySelectorAll('.peer-routes-dialog select').length===2");
      await js("{const s=document.querySelectorAll('.peer-routes-dialog select')[1];s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}));}");
      await click("读取固定目标 Bots");
      await wait("document.querySelector('.peer-route-status').innerText.includes('先在其 SSH 工作区完成')");
      assert.equal(service("peer.routes").length,0);
      await close();await connect("uwa-ci-2");
      await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='setup'");
      const targetKey=cli(home2,"server","key");
      await js("[...document.querySelectorAll('.remote-server-actions button')].find(b=>b.innerText.includes('验证指纹')).click()");
      await js(`{const x=document.querySelector('#modal');x.elements.fingerprint.value=${literal(targetKey.fingerprint)};x.requestSubmit()}`);
      await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='ready'");
      await local();await routePanel();
      await wait("document.querySelector('.peer-route-body').innerText.includes('尚未配对')");
      await click("新建发信路由");await wait("document.querySelectorAll('.peer-routes-dialog select').length===2");
      await js("{const s=document.querySelectorAll('.peer-routes-dialog select')[1];s.value='0';s.dispatchEvent(new Event('change',{bubbles:true}));}");
      await click("读取固定目标 Bots");await wait("document.querySelectorAll('.peer-routes-dialog select').length===3");
      assert(await js(`document.querySelectorAll('.peer-routes-dialog select')[2].value===${literal(f.bot)}`));
      await click("明确授权并生成公开描述");await decide(false);
      await wait("!document.querySelector('.peer-routes-dialog button.primary').disabled");
      assert.equal(service("peer.routes").length,0);
      await click("明确授权并生成公开描述");await decide(true);
      await wait("!!document.querySelector('.peer-routes-dialog textarea[readonly]')");
      const offer=await publicJSON();
      assert.equal(offer.source.nodeId,f.node1);assert.equal(offer.destination.nodeId,f.node2);
      assert.equal(offer.source.primaryId,f.primary1);assert.equal(offer.destination.primaryId,f.primary2);
      assert.equal(offer.source.botId,offer.destination.botId);
      assert(!JSON.stringify(offer).includes("PRIVATE KEY")&&!Object.hasOwn(offer,"target"));
      assert(!service("peer.routes")[0].activated);
      const approval=cli(home1,"peer","authorize","--route-json",JSON.stringify(offer),"--ssh","uwa-ci-2","--node",f.node2);
      // Verify destination key independently on its own disposable owner DB.
      const verified=cli(home2,"peer","routes").find(r=>r.id===offer.id).recipientKeyFingerprint;
      await click("返回路由列表");await wait("!!document.querySelector('.peer-route-card')");
      await click("激活单向路由");await wait("!!document.querySelector('.peer-route-body textarea')&&!document.querySelector('.peer-route-body textarea').readOnly");
      assert.equal(await js("document.querySelector('.peer-routes-dialog input').value"),"");
      await value(".peer-routes-dialog textarea",JSON.stringify(approval));
      await click("验证并激活");await wait("document.querySelector('.peer-route-status').innerText.includes('独立核验')");
      assert(!service("peer.routes")[0].activated);
      await value(".peer-routes-dialog input","0".repeat(64));await click("验证并激活");await decide(true);
      await wait("document.querySelector('.peer-route-status').innerText.includes('fingerprint required')");
      assert(!service("peer.routes")[0].activated);
      await value(".peer-routes-dialog input",verified);await click("验证并激活");await decide(true);
      await wait("document.querySelector('.peer-route-state')?.dataset.state==='paired'");
      assert(service("peer.routes")[0].activated);
      cli(home1,"bot","start",f.bot,"--root",f.root,"--prompt","GUI_PEER_SEND_OUT","--background","--key","peer-gui-out-task");
      const sent=await waitValue(()=>fs.existsSync(path.join(f.root,"sent-OUT.json"))&&JSON.parse(fs.readFileSync(path.join(f.root,"sent-OUT.json"))));
      const received=await waitValue(()=>{const x=service("peer.get",{id:sent.id});return x.state==="completed"&&x;});
      assert.equal(received.receipt.primarySessionId,f.primary2);
      await click("按消息 ID 核对回执");await value(".peer-routes-dialog input",sent.id);await click("核对同一消息");
      await wait("document.querySelector('[data-receipt-state=completed]')!==null");
      assert(await js("document.querySelector('.peer-route-body').innerText.includes('GUI_PEER_REPLY_GUI_PEER_BODY_OUT')"));
      await click("返回路由列表");await wait("!!document.querySelector('.peer-route-card')");
      await click("发件记录");await wait("!!document.querySelector('.peer-outbox-row[data-state=completed]')");
      assert.equal(await js("document.querySelector('.peer-outbox-row').dataset.messageId"),sent.id);
      assert(!await js("document.querySelector('.peer-route-body input')"));
      await wait("!!document.querySelector('.peer-outbox-row:not(:disabled)')&&[...document.querySelectorAll('.peer-routes-dialog button')].some(b=>b.innerText==='刷新'&&!b.disabled)");
      await js("document.querySelector('.peer-outbox-row:not(:disabled)').click()");
      await wait("document.querySelector('[data-receipt-state=completed]')!==null");
      assert(await js("document.querySelector('.peer-route-body').innerText.includes('GUI_PEER_REPLY_GUI_PEER_BODY_OUT')"));
      await click("返回发件记录");await click("返回路由列表");
      await click("撤销");await decide(true);await wait("document.querySelector('.peer-route-state')?.dataset.state==='revoked'");
      assert(!service("peer.routes").find(r=>r.id===offer.id).enabled);
      // Remote source owner uses its own local CLI and independently owned
      // SSH configuration. Local GUI explicitly authorizes the recipient.
      const reverse=cli(home2,"peer","offer","--route-json",JSON.stringify({
        source:offer.destination,destination:offer.source,target:"uwa-ci"
      }));
      await click("批准来信路由");
      const wrong={...reverse,destination:{...reverse.destination,nodeId:f.node2}};
      await value(".peer-routes-dialog textarea",JSON.stringify(wrong));await click("审阅并批准");
      await wait("document.querySelector('.peer-route-status').innerText.length>0");
      assert(!service("peer.routes").some(r=>r.id===reverse.id));
      await value(".peer-routes-dialog textarea",JSON.stringify(reverse));await click("审阅并批准");await decide(true);
      await wait("!!document.querySelector('.peer-routes-dialog textarea[readonly]')");
      const inbound=await publicJSON();assert.equal(inbound.id,reverse.id);
      assert(!JSON.stringify(inbound).includes("PRIVATE KEY"));
      const localFingerprint=service("peer.routes").find(r=>r.id===reverse.id).recipientKeyFingerprint;
      cli(home2,"peer","activate","--route-json",JSON.stringify(inbound),"--fingerprint",localFingerprint);
      await close();
      // Actual remote-origin task runs on the remote resident daemon, not
      // through a renderer execution route. Reload the frontend during send.
      cli(home1,"bot","start",f.bot,"--root",f.root,"--prompt","GUI_PEER_SEND_IN","--background","--key","peer-gui-in-task","--ssh","uwa-ci-2","--node",f.node2);
      const reloaded=new Promise(resolve=>c.once("did-finish-load",resolve));c.reload();await reloaded;
      const inboundMessage=await waitValue(()=>fs.existsSync(path.join(f.root,"sent-IN.json"))&&JSON.parse(fs.readFileSync(path.join(f.root,"sent-IN.json"))));
      const receipt=await waitValue(()=>{const r=cli(home2,"peer","get",inboundMessage.id);return r.state==="completed"&&r;});
      assert.equal(receipt.receipt.primarySessionId,f.primary1);
      assert.equal(receipt.receipt.result,"GUI_PEER_REPLY_GUI_PEER_BODY_IN");
      const primary=service("primary.read",{botId:f.bot,root:f.root});
      assert(primary.messages.some(m=>m.id===inboundMessage.id&&m.peerSource.nodeId===f.node2));
      assert.equal(fs.readFileSync(path.join(f.root,"peer-gui-order"),"utf8"),"GUI_PEER_BODY_OUT\nGUI_PEER_BODY_IN\n");
      console.log("PASS actual local-owner Electron one-way route setup, independent approval/fingerprint, genuine primary receipt, revoke and remote-owner CLI source to GUI-authorized recipient");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
