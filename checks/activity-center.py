"""Cross-workspace activity inbox with only local IndexedDB and service fixtures."""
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
) as server, sync_playwright() as playwright:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = playwright.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 960, "height": 640}, color_scheme="light")
    page.set_default_timeout(9000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script("""if (window === top) {
      const profiles = ["Milo","Luna"].map((name,i) => ({
        id:name,name,agent:"codex",inboxRoot:null,color:i,avatar:i
      }));
      window.sent = []; window.connections = [];
      window.uwa = {
        onAction(){}, workspace:async()=>"/demo",
        open(q,cb){sent.push(q); window.cb=cb; return "fixture"},
        request:async({op,root,method,data})=>{
          if(op==="info"){connections.push(root);return {root,agents:["codex"]}}
          if(method==="bot.list"||method==="bot.import")return profiles;
          if(method==="primary.ensure"||method==="primary.read")
            return {id:data.root+"-"+data.botId,nodeId:"node",turns:[],messages:[]};
          if(method==="message.list")return [
            {id:"msg1",senderId:"Milo",recipientId:"Luna",state:"completed",body:"备份完成"}
          ];
          if(method==="task.list")return [
            {id:"fixture1",botId:"Luna",state:"completed",origin:"cli",root:"/demo"}
          ];
          return [];
        }
      };
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        page.wait_for_selector("[data-card-id=Luna]")
        page.evaluate("""async () => {
          const db = await new Promise(resolve => {
            const req = indexedDB.open("orbit-team");
            req.onsuccess = () => resolve(req.result);
          });
          await new Promise(resolve => {
            const tx = db.transaction("tasks","readwrite");
            const table = tx.objectStore("tasks"), req = table.get("/demo-Luna");
            req.onsuccess = () => {
              const g = req.result;
              g.activities = [
                {id:"report",title:"检查依赖",state:"waiting",updated:1,note:"选取版本"},
                {id:"spec",title:"整理文档",state:"review",updated:2,note:"尚未核对"},
              ];
              g.bots[0].log = [{kind:"user",time:1,body:"请检查依赖并整理文档",activityIds:["report","spec"]}];
              table.put(g);
              table.put({...g,id:"child",primary:false,title:"整理文档",activities:[],
                activityOrigin:{primaryId:g.id,activityId:"spec"},
                activityResult:{state:"done",updated:3,note:"已更新 README"},
                bots:[{...g.bots[0],id:"child-bot",state:"已完成",
                  log:[{kind:"user",time:3,body:"文档专用会话"}]}]});
              table.put({id:"group",teamId:"team",teamName:"工程小组",mode:"room",
                title:"前端验收",p:{root:"/other"},time:5,queueCollapsed:true,
                roomQueue:[{id:"pending",state:"pending",created:5,text:"复测窄屏",recipients:["member"]}],
                bots:[{...g.bots[0],id:"member",log:[]}]});
            };
            tx.oncomplete = resolve;
          });
          db.close();
        }""")
        page.wait_for_load_state("networkidle")
        page.evaluate("""() => {
          const projects=JSON.parse(localStorage.projects);
          projects.push({root:"/other"},{root:"/other",target:"another-host"});
          localStorage.projects=JSON.stringify(projects);
        }""")
        page.reload()
        page.wait_for_selector("#attention:text('2')")
        badges = page.locator("#projectSwitcherList .project-activity")
        assert badges.all_text_contents() == ["1 待处理","1 待处理",""]
        assert not badges.last.is_visible()
        page.locator("[data-card-id=Luna] .newThread").click()
        page.fill("#brief","当前项目的草稿")
        if os.getenv("UWA_PROJECT_SHOT"):
            page.screenshot(path=os.environ["UWA_PROJECT_SHOT"])
        badges.nth(1).click()
        entries = page.locator(".activity-results button")
        assert entries.count() == 1 and "复测窄屏" in entries.inner_text()
        assert page.locator(".activity-workspace").inner_text() == "本地 · /other"
        assert page.locator(".execution-tree,.bot-message-receipt").count() == 0
        page.fill(".execution-inbox input", "整理文档")
        assert entries.count() == 0
        page.keyboard.press("Escape")
        assert page.locator("#brief").evaluate("e=>e.value") == "当前项目的草稿"
        assert page.evaluate("connections") == ["/demo"] and not page.evaluate("sent.length")
        page.click("#inbox")
        page.wait_for_selector(".bot-message-receipt summary")
        assert entries.count() == 3
        assert entries.filter(has_text="整理文档").count() == 1
        assert "已更新 README" in entries.filter(has_text="整理文档").inner_text()
        assert page.locator(".execution-tree [data-task-id=fixture1]").count() == 1
        if os.getenv("UWA_CENTER_SHOT"):
            page.screenshot(path=os.environ["UWA_CENTER_SHOT"])
        page.click(".bot-message-receipt summary")
        entries.filter(has_text="整理文档").focus()
        page.wait_for_timeout(2700)
        assert entries.filter(has_text="整理文档").evaluate("el=>el===document.activeElement")
        assert page.locator(".bot-message-receipt details[open]").count() == 1
        page.click(".activity-filters [data-filter=attention]")
        assert entries.count() == 2
        page.fill(".execution-inbox input", "选取版本")
        assert entries.count() == 1
        entries.click()
        page.wait_for_selector(".activity-context:has-text('检查依赖')")
        assert "选取版本" in page.inner_text(".log") and "整理文档" not in page.inner_text(".log")
        page.click(".activity-context button")
        page.wait_for_selector(".msg.user:focus:has-text('请检查依赖')")
        page.click("#inbox")
        page.click("[data-filter=done]")
        assert entries.count() == 1
        entries.click()
        page.wait_for_selector(".msg.user:has-text('文档专用会话')")
        page.emulate_media(color_scheme="dark")
        page.click("#inbox")
        page.fill(".execution-inbox input", "工程小组")
        assert entries.count() == 1
        assert "已暂停" in entries.inner_text()
        assert page.eval_on_selector(".execution-inbox","d=>d.scrollWidth<=d.clientWidth+1")
        page.keyboard.press("Escape")
        badges.nth(1).click()
        entries.click()
        page.wait_for_selector(".queueEntry[data-queue-id=pending]:focus")
        assert page.evaluate("connections") == ["/demo","/other"]
        assert "复测窄屏" in page.inner_text(".queueText")
        assert not page.evaluate("sent.length")
        page.click(".queuePause button:enabled")
        page.wait_for_selector("#stopDispatch:visible")
        assert page.evaluate("sent.length") == 1
        page.fill("#brief","继续检查主页")
        page.click("#dispatch")
        page.wait_for_selector(".queueEntry[data-state=pending]")
        page.wait_for_selector(".project-activity[data-state=running]")
        assert "1 项进行中，1 项排队中" in badges.nth(1).get_attribute("aria-label")
        badges.nth(1).click()
        assert entries.count() == 2
        page.keyboard.press("Escape")
        page.click("#inbox")
        page.click("[data-filter=running]")
        assert entries.count() == 1 and "复测窄屏" in entries.inner_text()
        page.click("[data-filter=queued]")
        assert entries.count() == 1 and "继续检查主页" in entries.inner_text()
        entries.click()
        page.wait_for_selector(".queueEntry[data-state=pending]:focus")
        assert page.evaluate("sent.length") == 1
        assert not errors, errors
        print("PASS activity filters and search, attention badge, focus, task, source and paused room navigation")
    finally:
        browser.close()
        server.shutdown()
