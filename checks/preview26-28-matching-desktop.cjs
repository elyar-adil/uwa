// Actual Electron renderer and signed read-only SSH. Shell URL opening is
// captured; no installer is launched, copied or activated by this fixture.
const {app,shell}=require("electron"),fs=require("node:fs"),path=require("node:path"),assert=require("node:assert/strict");
const root=process.env.UWA_NEW_MATCHING_ROOT,version=process.env.UWA_NEW_MATCHING_VERSION,profile=process.env.UWA_NEW_MATCHING_PROFILE;
assert(root&&["2.0.26","2.0.27"].includes(version));
assert.equal(profile,path.join(path.dirname(path.dirname(root)),"new-matching-gui-profile"));
const info=fs.lstatSync(profile);assert(info.isDirectory()&&!info.isSymbolicLink());app.setPath("userData",profile);
const channel=require("../remote-channel.cjs"),opened=[];
shell.openExternal=async url=>{opened.push(url);};
let window,finished=false;
const deadline=setTimeout(()=>{console.error("Matching published runtime GUI timeout",version);process.exit(1);},90000);
process.once("exit",()=>clearTimeout(deadline));
const finish=(code,error)=>{if(finished)return;finished=true;if(error)console.error(error);
  try{channel.closeAll();if(window&&!window.isDestroyed())window.destroy();}catch(e){console.error(e);code=1;}
  app.exit(code);
};
app.on("browser-window-created",(_,w)=>{
  if(window){finish(1,Error("Unexpected extra fixture window"));return;}window=w;
  const js=s=>w.webContents.executeJavaScript(s),literal=JSON.stringify;
  const wait=async expr=>{const end=Date.now()+30000;while(!await js(expr)){if(Date.now()>end)throw Error(expr+"\n"+await js("document.body.innerText.slice(0,1800)"));await new Promise(r=>setTimeout(r,80));}};
  w.webContents.once("did-finish-load",async()=>{
    try{
      await js("document.querySelector('#ssh').click()");
      await wait("document.querySelector('#modal input[name=target]')&&document.querySelector('dialog').open");
      await js(`{const f=document.querySelector('#modal');f.elements.target.value="uwa-ci";f.elements.root.value=${literal(root)};f.requestSubmit()}`);
      await wait("!document.querySelector('dialog').open");
      await wait("document.querySelector('.remote-server-panel')?.dataset.serverState==='degraded'");
      const label=version==="2.0.26"?"Preview 26 / 27 字节相同":"已验证旧版 Server 2.0.27";
      await wait(`document.querySelector('.remote-server-description')?.innerText.includes(${literal(label)})`);
      const text=await js("document.querySelector('.remote-server-description').innerText");
      assert(text.includes("暂不支持安全自动升级"));
      if(version==="2.0.26"){assert(text.includes("推荐匹配 Preview 27 客户端"));assert(!text.includes("已验证旧版 Server 2.0.26"));}
      const buttons=".remote-server-actions button";
      const actual=await js(`[...document.querySelectorAll(${literal(buttons)})].map(b=>b.innerText).filter(t=>t.startsWith("匹配客户端 "))`);
      assert.deepEqual(actual,["匹配客户端 "+version]);
      assert(!await js(`[...document.querySelectorAll(${literal(buttons)})].some(b=>b.innerText.includes("安装 / 启动")||b.innerText.includes("维护升级"))`));
      const q=`[...document.querySelectorAll(${literal(buttons)})].find(b=>b.innerText===${literal("匹配客户端 "+version)}&&!b.disabled)`;
      await wait(`!!(${q})`);await js(`(${q}).click()`);
      const expected="https://github.com/elyar-adil/uwa/releases/tag/"+(version==="2.0.26"?"v2.0.26-preview.27":"v2.0.27-preview.28");
      const end=Date.now()+5000;while(!opened.length&&Date.now()<end)await new Promise(r=>setTimeout(r,25));
      assert.deepEqual(opened,[expected]);
      console.log("PASS actual Electron exact signed historical runtime matching URL and no auto-upgrade",version);
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
