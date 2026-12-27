"""Reload a first-message draft in Chromium with isolated projects and no real providers."""
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST","dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740}, color_scheme="light")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(15000)
    page.add_init_script("""if(window===top) {
      window.calls=[];window.uploading=false;
      const profiles=["Milo","Luna"].map((name,i)=>({name,id:"b"+i,agent:"codex",color:i,avatar:i,inboxRoot:null}));
      const file={id:"1234567890abcdef1234567890abcdef",name:"账单.txt",size:123,
        type:"application/octet-stream",source:"picker"};
      window.uwa={
        workspace:async()=>"/demo", pick:async()=>window.selectedRoot, onAction(){},
        open(q,cb){window.calls.push(q);window.finish=()=>{cb({text:"完成"});cb({done:true})};return "id";},
        attachments:{async request({op,scope,id}){
          if(op==="pick") return [file];
          if(op==="publish"){
            if(window.deny)throw Error("测试发布失败");
            if(window.hold)await new Promise(resolve=>{window.resumeSend=resolve;window.uploading=true});
            if(scope.root!=="/demo"||id!==file.id)throw Error("附件归属错误");
            return file;
          }
          if(op==="discard")return;
          throw Error("unexpected attachment request: "+op);
        }},
        async request({op,method,root,data}){
          if(op==="info") return {root,agents:["codex","claude"],head:"abc"};
          if(method==="bot.import" || method==="bot.list")return profiles;
          if(method==="primary.ensure"||method==="primary.read")
            return {id:data.root+"-"+data.botId,nodeId:"node",messages:[],turns:[]};
          return [];
        }
      };
    }""")
    page.goto("http://127.0.0.1:%d/" % server.server_port)
    tabs = page.locator(".tabItem")
    brief = page.locator("#brief")
    add = page.locator("[data-card-id=b0] .newThread")
    add.click()
    page.fill("#brief","写到一半\n第一项")
    page.locator("#soloEngine").select_option("claude")
    page.locator("#soloModel summary").click()
    page.get_by_role("button",name="Sonnet",exact=True).click()
    page.click("#addAttachment")
    page.wait_for_selector(".attachment-chip")
    add.click()
    page.fill("#brief","第二个还未发送")
    expect(tabs.last).to_contain_text("第二个还未发送")
    add.click()
    tabs.first.locator(".tab-open").click()
    page.reload()
    expect(tabs).to_have_count(2)
    expect(brief).to_have_js_property("value", "写到一半\n第一项")
    expect(page.locator("#soloEngine")).to_have_value("claude")
    expect(page.locator("#soloModel summary")).to_have_text("Sonnet")
    expect(page.locator(".attachment-chip")).to_contain_text("账单.txt")
    assert not page.evaluate("calls.length")
    tabs.last.locator(".tab-close").click()
    page.click("[data-decision=cancel]")
    tabs.last.locator(".tab-open").click()
    expect(brief).to_have_js_property("value", "第二个还未发送")
    tabs.last.locator(".tab-close").click()
    page.click("[data-decision=confirm]")
    expect(tabs).to_have_count(1)
    page.evaluate("()=>{selectedRoot='/other';document.querySelector('#openLocal').click()}")
    expect(page.locator("#projectName")).to_have_text("other")
    expect(tabs).to_have_count(0)
    add.click()
    expect(brief).to_have_js_property("value", "")
    page.click("#addAttachment")
    expect(page.locator(".attachment-chip")).to_have_count(1)
    page.reload()
    expect(page.locator(".attachment-chip")).to_have_count(1)
    expect(tabs).to_have_count(1)
    expect(brief).to_have_js_property("value", "")
    page.evaluate("()=>{selectedRoot='/demo';document.querySelector('#openLocal').click()}")
    expect(brief).to_have_js_property("value", "写到一半\n第一项")
    expect(tabs).to_have_count(1)
    page.evaluate("()=>{window.deny=true}")
    page.click("#dispatch")
    expect(page.locator("#toast")).to_contain_text("测试发布失败")
    expect(brief).to_have_js_property("value", "写到一半\n第一项")
    assert not page.evaluate("calls.length")
    page.evaluate("()=>{window.deny=false;window.hold=true}")
    page.click("#dispatch")
    expect(page.locator("#dispatch")).to_be_disabled()
    tabs.first.locator(".tab-close").click()
    expect(page.locator("#toast")).to_contain_text("正在保存")
    page.fill("#brief","后续内容")
    add.click()
    page.fill("#brief","不要替换我")
    page.evaluate("()=>resumeSend()")
    page.wait_for_selector(".thread-running")
    expect(brief).to_have_js_property("value", "不要替换我")
    assert page.evaluate("calls.length") == 1
    sent = page.evaluate("calls[0]")
    assert sent["root"]=="/demo" and sent["agent"]=="claude" and sent["model"]=="sonnet"
    assert sent["attachments"][0]["name"]=="账单.txt"
    page.evaluate("()=>finish()")
    page.wait_for_selector(".thread-running",state="hidden")
    tabs.first.locator(".tab-open").click()
    expect(brief).to_have_js_property("value", "后续内容")
    page.reload()
    expect(brief).to_have_js_property("value", "后续内容")
    expect(tabs).to_have_count(2)
    assert not page.evaluate("calls.length")
    assert not errors,errors
    browser.close()
    server.shutdown()
    print("PASS first-message text, attachments, isolated workspaces, reload, async queue rollback and tab switching")
