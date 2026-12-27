"""Exercise activity scheduling against a Vite build with local IPC fixtures."""
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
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
    page = browser.new_page(viewport={"width": 960, "height": 720})
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.set_default_timeout(7000)
    page.add_init_script("""if (window === top) {
      const profiles = [{name:"Luna", id:"one", agent:"opencode", model:"test/demo", role:"reviewer",
                         memory:"short", avatar:0, color:0, inboxRoot:null}];
      window.calls = [];
      window.callbacks = {};
      window.resumes = [];
      window.uwa = {
        onAction(){}, workspace:async()=>"/demo",
        open(q,cb){
          const task = {id:"task"+calls.length, sessionId:q.sessionId, botId:q.botId, state:"running",
            origin:"desktop", started:Date.now(), requestKey:q.requestKey};
          calls.push(q);
          localStorage.setItem(q.requestKey,JSON.stringify(task));
          callbacks[task.id]=cb;
          cb({taskId:task.id,seq:1});
          return task.id;
        },
        cancel(id){callbacks[id]({done:true,state:"cancelled",seq:2})},
        resume(id,cursor,cb){resumes.push([id,cursor]);callbacks[id]=cb;return id},
        request:async({op,root,method,data})=>{
          if(op==="info")return {root,agents:["opencode"]};
          if(op==="opencodeModels")return ["test/demo"];
          if(op==="service"){
            if(method==="bot.import"||method==="bot.list")return profiles;
            if(method==="task.request")return {requestKey:data.requestKey,task:JSON.parse(localStorage.getItem(data.requestKey))};
            if(method==="primary.ensure"||method==="primary.read")
              return {id:"main-one",nodeId:"node",turns:[],messages:[]};
          }
          return [];
        }
      };
      window.finish = (id,rows) => {
        const text = "结果\\n```uwa-activities\\n"+JSON.stringify(rows)+"\\n```";
        callbacks[id]({text,session:"provider-"+id,seq:2});
        callbacks[id]({done:true,seq:3});
      };
    }""")

    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        page.locator(".primary-thread button").click()
        page.click("#modelBar .effort-trigger")
        page.click("dialog.effort-menu [data-effort=high]")
        page.fill("#brief", "1. 检查入口\n2. 整理文档")
        page.click("#dispatch")
        page.wait_for_selector("#stopDispatch:visible")
        assert page.evaluate("calls.length") == 1
        page.evaluate("""finish("task0",[
          {title:"检查入口",state:"open",note:"明确调用位置"},
          {title:"整理文档",state:"open",note:"完善 README"}
        ])""")
        page.fill("#brief", "主会话草稿")
        page.locator(".activity-open",has_text="检查入口").evaluate("b=>{b.click();b.click()}")
        page.wait_for_selector(".activity-context")
        assert page.locator(".activity-panel, .activity-launch").count()==0
        assert page.locator(".tabItem").count()==2
        assert page.evaluate("calls.length") == 1
        for i, title in enumerate(["检查入口", "整理文档"], 1):
            page.locator(".activity-open",has_text=title).click()
            page.locator(".activity-context",has_text=title).wait_for()
            assert page.eval_on_selector("#brief","e=>e.value")==""
            page.fill("#brief", "仅执行" + title)
            page.click("#dispatch")
            page.wait_for_selector(f"[aria-label='停止 {title}']")
            assert page.evaluate("calls.length") == i+1
        calls = page.evaluate("calls")
        assert len({q["sessionId"] for q in calls}) == 3
        assert all(q["model"] == "test/demo" and q["botId"] == "one" and not q.get("session") for q in calls)
        assert all(q.get("effort") == "high" for q in calls)
        assert "仅执行检查入口" in calls[1]["prompt"] and "整理文档" not in calls[1]["prompt"]
        assert "仅执行整理文档" in calls[2]["prompt"] and "检查入口" not in calls[2]["prompt"]
        assert page.locator(".activity-thread").count()==2 and page.locator(".threadLine").count()==1
        assert not page.locator(".activity-preview").count()
        page.evaluate('callbacks.task2({progress:"已整理目录结构，正在核对使用说明。"})')
        page.locator(".activity-preview",has_text="正在核对使用说明").wait_for()
        page.emulate_media(color_scheme="dark")
        page.wait_for_function("""()=>{
          const strip=document.querySelector("#openTabs").getBoundingClientRect();
          const button=document.querySelector(".tabItem.current .tab-close").getBoundingClientRect();
          return button.right<=strip.right+1 && button.left>=strip.left-1;
        }""")
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.environ["UWA_SHOTS"])/"activities-parallel.png")
        page.emulate_media(color_scheme="light")
        page.click(".primary-thread button")
        assert "2 进行中" in page.inner_text(".activity-bar")
        page.locator(".activity-thread",has_text="检查入口").hover()
        page.click("[aria-label='停止 检查入口']")
        page.wait_for_selector("[data-state=review] .activity-open:has-text('检查入口')")
        page.wait_for_selector("[data-state=running] [aria-label='停止 整理文档']")
        page.reload()
        page.wait_for_selector(".activity-bar:has-text('1 进行中')")
        assert page.evaluate("resumes") == [["task2", 1]]
        assert not page.evaluate("calls.length")
        activity_id = calls[2]["sessionId"].split(":")[0].split("-")[-1]
        page.evaluate("""id=>finish("task2",[{id,title:"整理文档",state:"done",note:"文档已完成"}])""", activity_id)
        page.wait_for_selector(".activity-bar:has-text('1/2')")
        assert page.eval_on_selector("#brief", "e=>e.value") == "主会话草稿"
        page.wait_for_selector("[data-state=done] .activity-open:has-text('整理文档')")
        page.locator(".activity-open",has_text="整理文档").click()
        page.wait_for_selector(".activity-context")
        assert "仅执行整理文档" in page.inner_text(".log")
        assert "uwa-activities" not in page.inner_text(".log")
        page.fill("#brief", "继续")
        page.click("#dispatch")
        page.wait_for_selector("#stopDispatch:visible")
        assert page.evaluate("calls.length") == 1
        assert page.evaluate("calls[0].session") == "provider-task2"
        assert page.evaluate("calls[0].effort") == "high"
        assert page.evaluate("calls[0].sessionId") == calls[2]["sessionId"]
        assert not errors, errors
        print("PASS parallel activity launches, cancel, reload, session continuity, result and primary draft")
    finally:
        browser.close()
        server.shutdown()
