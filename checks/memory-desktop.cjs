// Actual Electron Bot settings and service DB through the product UI.
const {app}=require("electron");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const assert=require("node:assert/strict");
const root=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-memory-gui-"));
app.setPath("userData",root);
process.env.UWA_STATE_DIR=path.join(root,"state");
const {service}=require("../service.cjs");
const bot=service("bot.create",{name:"MemoryFixture",agent:"opencode",memory:"Identity preference"});
const peer=service("bot.create",{name:"PeerFixture",agent:"codex"});
service("memory.put",{botId:peer.id,key:"peer",body:"PEER_HIDDEN"});
const deadline=setTimeout(()=>{console.error("Memory GUI timeout");app.exit(1)},45000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code);
  async function wait(code){
    const until=Date.now()+10000;
    while(!(await js(code))){
      if(Date.now()>until)throw Error("UI did not reach "+code+"\n"+await js("document.body.innerText.slice(-1800)"));
      await new Promise(r=>setTimeout(r,80));
    }
  }
  const decide=require("./owner-decision.cjs")(js,wait);
  c.once("did-finish-load",async()=>{
    try{
      await wait("!!document.querySelector('button[title=\"MemoryFixture · Bot 设置\"]')");
      await js("document.querySelector('button[title=\"MemoryFixture · Bot 设置\"]').click()");
      await wait("!!document.querySelector('form.memoryEditor input[name=memory-key]')");
      await wait("document.querySelector('.memoryList').textContent.includes('没有找到个人记忆')");
      assert(!await js("document.querySelector('.memoryList').textContent.includes('PEER_HIDDEN')"));
      await js(`{
        const f=document.querySelector("form.memoryEditor");
        for(const [key,value] of [["memory-key","work-style"],["memory-body","GUI_PRIVATE"],["memory-source","owner note"]]){
          const input=f.elements[key];input.value=value;input.dispatchEvent(new Event("input"));
        }
        f.requestSubmit();
      }`);
      await wait("!!document.querySelector('.memoryList button[data-memory-id]')");
      let record=service("memory.list",{botId:bot.id})[0];
      assert.equal(record.body,"GUI_PRIVATE");assert.equal(record.source,"owner note");assert.equal(record.version,1);
      await js(`{
        const f=document.querySelector("form.memoryEditor");
        f.elements["memory-body"].value="GUI_UPDATED";
        f.elements["memory-body"].dispatchEvent(new Event("input"));
        f.requestSubmit();
      }`);
      await wait("document.querySelector('.memoryList button').title.includes('版本 2')");
      record=service("memory.get",{botId:bot.id,id:record.id});
      assert.equal(record.body,"GUI_UPDATED");assert.equal(record.version,2);
      await js(`{
        const f=document.querySelector(".botSettings form:not(.memoryEditor)");
        f.elements["bot-engine"].value="codex";
        f.elements["memory-policy"].value="inject";
        f.requestSubmit();
      }`);
      await wait("document.querySelector('#toast').textContent==='Bot 设置已保存'");
      const switched=service("bot.get",{id:bot.id});
      assert.equal(switched.agent,"codex");
      assert.equal(switched.memoryPolicy,"inject");
      assert.equal(switched.memory,"Identity preference");
      assert.equal(service("memory.get",{botId:bot.id,id:record.id}).body,"GUI_UPDATED");
      await js("document.querySelector('[data-memory-delete]').click()");
      await wait("document.activeElement.matches('dialog.owner-confirm [data-decision=cancel]')");
      assert.equal(await js("document.querySelector('.owner-confirm h2').innerText"),"删除这条个人记忆？");
      c.sendInputEvent({type:"keyDown",keyCode:"Escape"});
      c.sendInputEvent({type:"keyUp",keyCode:"Escape"});
      await wait("!document.querySelector('dialog.owner-confirm')");
      assert.equal(service("memory.list",{botId:bot.id}).length,1);
      await js("document.querySelector('[data-memory-delete]').click()");await decide(true);
      await wait("document.querySelector('.memoryList').textContent.includes('没有找到个人记忆')");
      assert.equal(service("memory.list",{botId:bot.id}).length,0);
      assert.equal(service("memory.list",{botId:peer.id})[0].body,"PEER_HIDDEN");
      console.log("PASS: actual Electron personal memory create/edit/delete, peer isolation, policy and engine switch preserve identity");
      clearTimeout(deadline);app.exit(0);
    }catch(e){console.error(e);clearTimeout(deadline);app.exit(1);}
  });
});
require("../main.cjs");
