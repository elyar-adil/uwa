// Actual Electron renderer/IPC and Settings. Public GitHub metadata response
// is fixture-injected before automatic startup check; no external downloads.
const {app,shell}=require("electron"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),assert=require("node:assert/strict");
const marker=require("../release-preview.json"),base=marker.version.split(".").map(Number);
const preview=`v${base[0]}.${base[1]}.${base[2]+2}-preview.12`,stable=`v${base[0]}.${base[1]}.${base[2]+1}`;
const prefix="https://github.com/elyar-adil/uwa/releases";
function release(tag){const version=tag.slice(1).split("-")[0];return {tag_name:tag,draft:false,prerelease:tag.includes("-preview."),html_url:prefix+"/tag/"+tag,
  assets:["Uwa-tauri-mac-arm64.zip",`Uwa_${version}_x64-setup.exe`,`Uwa_${version}_amd64.deb`,"SHA256SUMS.txt"].map(name=>({name,state:"uploaded",size:99,browser_download_url:prefix+"/download/"+tag+"/"+name}))};}
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"uwa-update-gui-"));
app.setPath("userData",temp);app.setPath("home",temp);
process.env.UWA_STATE_DIR=path.join(temp,"service");
const opened=[];
shell.openExternal=async url=>{opened.push(url);};
let done=false;
function finish(code,error){if(done)return;done=true;clearTimeout(timer);if(error)console.error(error);fs.rmSync(temp,{recursive:true,force:true});app.exit(code);}
const timer=setTimeout(()=>finish(1,Error("Update GUI timeout")),60000);
app.on("browser-window-created",(_,w)=>{
  const c=w.webContents,js=code=>c.executeJavaScript(code),literal=JSON.stringify;
  async function wait(code){const end=Date.now()+12000;while(!await js(code)){if(Date.now()>end)throw Error(code+"\n"+await js("document.body.innerText.slice(0,2000)"));await new Promise(r=>setTimeout(r,80));}}
  const state=name=>wait(`document.querySelector('.update-status')?.dataset.updateState===${literal(name)}`);
  c.once("did-finish-load",async()=>{
    try{
      console.log("update fixture: renderer loaded");
      const wrong=release("v999.0.0");wrong.assets[0].browser_download_url="https://attacker.invalid/file";
      await js(`(()=>{
        window.__updateCalls=[];window.__updateMode="ok";const realNow=Date.now;
        window.__advance=ms=>{Date.now=()=>realNow()+ms};
        window.fetch=async (url,options)=>{
          window.__updateCalls.push({url,credentials:options.credentials,redirect:options.redirect});
          if(window.__updateMode==="offline")throw Error("offline fixture");
          if(window.__updateMode==="rate")return new Response("",{status:429,headers:{"Retry-After":"1200"}});
          return new Response(JSON.stringify(url.endsWith("/latest")?${literal(release(stable))}:${literal([wrong,release(preview),release(stable)])}),{status:200});
        };
      })()`);
      console.log("update fixture: fetch injected");
      await wait("document.body.innerText.includes('从哪里开始')");
      await wait("document.querySelector('#settings').classList.contains('update-available')");
      assert.equal(opened.length,0,"automatic update detection must not open/download anything");
      await js("document.querySelector('#settings').click()");
      await wait("document.querySelector('dialog.preferences').open");
      await js("document.querySelector('[aria-controls=update-settings]').click()");
      await state("available");
      console.log("update fixture: startup candidate");
      assert(await js(`document.querySelector('.update-current').innerText===${literal(marker.tag)}`));
      assert(await js(`document.querySelector('.update-status').innerText.includes(${literal(preview)})`));
      assert(await js("document.querySelector('.update-stamp').innerText.includes('_amd64.deb')"));
      assert.equal(await js("window.__updateCalls.length"),1);
      assert.equal(await js("window.__updateCalls[0].credentials"),"omit");
      assert.equal(await js("window.__updateCalls[0].redirect"),"error");
      await js("document.querySelector('[data-update-check]').click()");
      await new Promise(r=>setTimeout(r,150));assert.equal(await js("window.__updateCalls.length"),1);
      await js("{const s=document.querySelector('.update-channel select');s.value='stable';s.dispatchEvent(new Event('change',{bubbles:true}))}");
      await wait(`document.querySelector('.update-status').innerText.includes(${literal(stable)})`);
      await state("available");assert.equal(await js("window.__updateCalls.length"),2);
      assert(await js("window.__updateCalls[1].url.endsWith('/releases/latest')"));
      assert.equal(opened.length,0);
      console.log("update fixture: stable channel");
      // Download/release browsing is only an explicit user click and opens a
      // trusted official exact link, never runs or downloads in the updater.
      await js("document.querySelector('[data-update-release]').click()");
      for(let i=0;i<20&&!opened.length;i++)await new Promise(r=>setTimeout(r,80));
      assert.deepEqual(opened,[prefix+"/tag/"+stable]);
      console.log("update fixture: official link opened");
      await js("document.querySelector('[data-update-package]').click()");
      for(let i=0;i<20&&opened.length<2;i++)await new Promise(r=>setTimeout(r,80));
      assert.deepEqual(opened,[prefix+"/tag/"+stable,prefix+"/download/"+stable+"/Uwa_"+stable.slice(1)+"_amd64.deb"]);
      await js("window.__advance(31000);window.__updateMode='offline';document.querySelector('[data-update-check]').click()");await state("error");
      assert.equal(await js("window.__updateCalls.length"),3);
      console.log("update fixture: offline");
      await js("window.__advance(62000);window.__updateMode='rate';document.querySelector('[data-update-check]').click()");await state("error");
      assert.equal(await js("window.__updateCalls.length"),4);
      console.log("update fixture: rate limit");
      await js("{const s=document.querySelector('.update-channel select');s.value='preview';s.dispatchEvent(new Event('change',{bubbles:true}))}");await state("error");
      await new Promise(r=>setTimeout(r,150));assert.equal(await js("window.__updateCalls.length"),4);
      assert.equal(opened.length,2,"never automatically download, restart or open after detection");
      console.log("PASS actual Electron startup update detection, platform IPC asset, stable/preview settings, explicit official link, offline/rate-limit behavior without automatic download");
      finish(0);
    }catch(e){finish(1,e);}
  });
});
require("../main.cjs");
