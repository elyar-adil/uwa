"""Run against a Vite build. Profiles, model output and all IPC are local fixtures."""
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(
    ("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST", "dist"))
) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740})
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.set_default_timeout(4000)
    page.add_init_script("""if (window === top) {
      const profiles = [
        {name:"Milo",id:"one",role:"old-role",memory:"old-memory",agent:"opencode",model:"demo/A"},
        {name:"Luna",id:"two",role:"reviewer",memory:"details",agent:"codex",model:"review-model"}
      ].map((bot,i)=>({...bot,avatar:i,color:i,inboxRoot:null}));
      window.calls = [];
      window.uwa = {
        onAction(){}, workspace:async()=>"/demo",
        open(q,cb){calls.push(q);window.cb=cb;return "fixture"},
        request:async({op,root,method,data})=>{
          if(op==="info")return {root,agents:["codex","opencode"]};
          if(op==="opencodeModels")return ["demo/A","demo/B"];
          if(op==="service"){
            if(method==="bot.import"||method==="bot.list")return profiles;
            if(method==="bot.update")return Object.assign(profiles.find(b=>b.id===data.id),data);
            if(method==="primary.ensure"||method==="primary.read")
              return {id:"main-"+data.botId,nodeId:"node",turns:[],messages:[]};
          }
          return [];
        }
      };
    }""")

    def dispatch(text):
        page.fill("#brief", text)
        page.click("#dispatch")

    def request(index):
        for _ in range(80):
            q = page.evaluate("i=>calls[i]", index)
            if q:
                return q
            page.wait_for_timeout(35)
        raise AssertionError((index, errors, page.inner_text("body")[-500:]))

    def finish():
        page.evaluate("cb({text:'ok'});cb({done:true})")

    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        first = page.locator("[data-card-id=one]")
        first.locator(".botAvatar").click()
        page.fill(".botSettings [placeholder='例如，产品设计师']", "planner")
        page.fill(".botSettings [placeholder='描述希望 Bot 遵循的沟通方式和工作习惯']", "brief")
        page.click(".botSettings [aria-label='头像 4']")
        page.click(".botSettings .bot-actions .primary")
        page.wait_for_selector("#toast:has-text('Bot 设置已保存')")
        first.locator(".primary-thread button").click()
        dispatch("first")
        q = request(0)
        assert q["botId"] == "one" and q["model"] == "demo/A"
        assert "职责：planner" in q["prompt"] and "工作偏好：brief" in q["prompt"]
        assert "old-role" not in q["prompt"]
        assert page.evaluate("""async () => new Promise(resolve=>{
            const open=indexedDB.open('orbit-team');
            open.onsuccess=()=>{
                const q=open.result.transaction('tasks').objectStore('tasks').get('main-one');
                q.onsuccess=()=>{resolve(q.result.bots[0].avatar);open.result.close()};
            };
        })""") == 3
        dispatch("second")
        page.wait_for_selector(".queueEntry[data-state=pending]")
        page.locator("#modelBar summary").press("Enter")
        page.get_by_role("button", name="demo/B", exact=True).click()
        finish()
        assert request(1)["model"] == "demo/A"
        finish()
        page.wait_for_selector("#stopDispatch", state="hidden")
        dispatch("third")
        assert request(2)["model"] == "demo/B"
        finish()
        page.click("#new")
        page.click("#createGroup")
        page.select_option("[aria-label='群模式']", "relay")
        page.select_option("[aria-label='添加群成员']", "one")
        page.click("#modal .primary")
        page.select_option("#board .caption select", "two")
        assert page.locator(".deck .role textarea").evaluate_all(
            "els=>els.map(e=>e.value)") == ["planner", "reviewer"]
        page.locator(".deck .role button[title*='编辑本次项目记忆']").first.click()
        assert page.locator("#fields input[name=name]").count() == 0
        page.click("#cancel")
        dispatch("relay")
        q = request(3)
        assert q["botId"] == "one" and q["model"] == "demo/A" and not q["allowDelegation"]
        assert "职责：planner" in q["prompt"] and "工作偏好：brief" in q["prompt"]
        finish()
        q = request(4)
        assert q["botId"] == "two" and q["model"] == "review-model" and not q["allowDelegation"]
        assert "职责：reviewer" in q["prompt"] and "工作偏好：details" in q["prompt"]
        finish()
        assert not errors, errors
        print("PASS primary profile updates, per-turn model isolation and named relay members")
    finally:
        browser.close()
        server.shutdown()
