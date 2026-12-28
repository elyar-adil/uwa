"""Exercise owner-confirmed local workspace assignments against a Vite build with local IPC fixtures."""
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
      localStorage.projects ||= JSON.stringify([{root:"/src/atlas"},{root:"/src/website"},{root:"/src/tools",target:"build"}]);
      window.probes=[];
      window.calls = [];
      window.callbacks = {};
      window.resumes = [];
      window.uwa = {
        onAction(){},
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
          if(op==="info"){
            probes.push(root);
            return {root:root===window.moved?"/changed":root,agents:["opencode"]};
          }
          if(op==="opencodeModels")return ["test/demo"];
          if(op==="service"){
            if(method==="bot.import"||method==="bot.list")return profiles;
            if(method==="task.request")return {requestKey:data.requestKey,task:JSON.parse(localStorage.getItem(data.requestKey))};
            if(method==="primary.ensure"||method==="primary.read")
              return {id:data.id || "main-"+data.root.split("/").pop(),root:data.root,botId:data.botId,nodeId:"node",turns:[],messages:[]};
            if(method==="primary.verify")
              return {...data,nodeId:data.root===window.unverified?"other":"node"};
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
        dialog = page.locator(".workspace-plan[open]")
        start = dialog.locator(".primary")
        targets = dialog.locator("select:not(.plan-route)")
        goals = dialog.locator("textarea")
        brief = page.locator("#brief")
        review = page.locator(".assignment-summary")
        draft = "帮我检查 atlas 的启动入口，顺便看看 website 登录失败，不要提交"
        brief.fill(draft)
        page.click("#dispatch")
        dialog.wait_for()
        assert targets.evaluate_all("els=>els.map(x=>x.value)") == ["0","1"]
        assert goals.nth(1).input_value() == "顺便看看 website 登录失败，不要提交"
        assert page.evaluate("probes.every(p=>p==='/src/atlas') && !calls.length")
        page.set_viewport_size({"width":420, "height":640})
        assert dialog.evaluate("""d=>{
          const rect=d.getBoundingClientRect();
          const [a,b]=Array.from(d.querySelectorAll("section"),x=>x.getBoundingClientRect());
          return rect.left>=0 && rect.right<=innerWidth && d.scrollWidth<=d.clientWidth+1 &&
            a.bottom<=b.top && d.querySelector(".primary").getBoundingClientRect().right<=innerWidth;
        }""")
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.environ["UWA_SHOTS"])/"assignment-narrow.png", animations="disabled")
        goals.first.fill("不保留的编辑")
        page.keyboard.press("Escape")
        dialog.wait_for(state="hidden")
        assert brief.evaluate("e=>e.value") == draft
        page.set_viewport_size({"width":960,"height":720})
        brief.fill("检查 tools 目录")
        page.click("#dispatch")
        assert targets.first.input_value() == "" and start.is_disabled()
        assert targets.first.locator("option").count()==3
        dialog.locator(".plan-add").click()
        targets.nth(1).select_option("1")
        goals.nth(1).fill("第二项")
        dialog.locator("section button").first.click()
        assert start.is_enabled() and goals.first.input_value()=="第二项"
        dialog.locator(".plan-cancel").click()
        assert page.evaluate("!calls.length && !probes.includes('/src/tools')")
        brief.fill("说说 website 的界面")
        page.click("#dispatch")
        dialog.locator(".plan-ordinary").click()
        page.wait_for_selector("#stopDispatch:visible")
        assert page.evaluate("calls[0].root==='/src/atlas' && calls[0].prompt.includes('说说 website 的界面')")
        page.evaluate("""()=>{
          callbacks.task0({text:"PRIVATE_SOURCE",session:"private",seq:2});
          callbacks.task0({done:true,seq:3});
        }""")
        page.locator(".log",has_text="PRIVATE_SOURCE").wait_for()
        brief.fill(draft)
        page.click("#planActivities")
        goals.first.fill("检查启动脚本")
        goals.nth(1).fill("只修复登录页面")
        page.evaluate("window.moved='/src/website'")
        start.click()
        dialog.locator(".plan-feedback",has_text="目录已变化").wait_for()
        assert page.evaluate("calls.length") == 1 and not page.locator(".activity-thread").count()
        assert brief.evaluate("e=>e.value")==draft
        page.evaluate("""()=>{
          delete window.moved;
          const add=IDBObjectStore.prototype.add;
          IDBObjectStore.prototype.add=function(value){
            if (value.activityOrigin?.assignment?.index===1) {
              IDBObjectStore.prototype.add=add;
              this.transaction.abort();
              return;
            }
            return add.call(this,value);
          };
        }""")
        start.click()
        dialog.locator(".plan-feedback",has_text="无法保存整组").wait_for()
        assert page.evaluate("calls.length===1")
        assert page.evaluate("""async()=>{
          const req=indexedDB.open("orbit-team");
          return new Promise(ok=>{req.onsuccess=()=>{
            const db=req.result, q=db.transaction("tasks").objectStore("tasks").getAll();
            q.onsuccess=()=>{db.close();ok(!q.result.some(g=>g.activityOrigin))};
          }});
        }""")
        start.evaluate("b=>{b.click();b.click()}")
        page.wait_for_selector(".assignment-summary [data-state=running]:nth-of-type(2)")
        calls = page.evaluate("calls")
        assert len({q["sessionId"] for q in calls})==3
        assert not brief.evaluate("e=>e.value") and page.inner_text("#projectName")=="atlas"
        for i,q in enumerate(calls[1:],1):
            atlas = q["root"]=="/src/atlas"
            assert q["root"] in ("/src/atlas","/src/website")
            assert ("检查启动脚本" in q["prompt"])==atlas and ("只修复登录页面" in q["prompt"])!=atlas
            assert not q.get("session") and "PRIVATE_SOURCE" not in q["prompt"]
            if not atlas:
                page.evaluate("""([id,activity])=>finish(id,[{id:activity,title:"登录页面",state:"done",note:"SITE_DONE"}])""",
                    ["task"+str(i),q["sessionId"].split(":")[0].split("-")[-1]])
        review.locator("[data-state=done]",has_text="SITE_DONE").wait_for()
        page.locator(".activity-thread",has_text="atlas").hover()
        page.click("[aria-label='停止 atlas']")
        review.locator("[data-state=review]",has_text="已停止").wait_for()
        brief.fill("保留我的草稿")
        page.reload()
        review.locator("[data-state=done]",has_text="SITE_DONE").wait_for()
        assert review.locator("button").count()==2 and brief.evaluate("e=>e.value")=="保留我的草稿"
        assert not page.evaluate("calls.length")
        review.locator("[data-state=done]").click()
        page.wait_for_selector(".activity-context")
        assert page.inner_text("#projectName")=="website" and page.is_hidden("#planActivities")
        page.click(".activity-context button")
        review.wait_for()
        assert brief.evaluate("e=>e.value")=="保留我的草稿"
        brief.fill("继续")
        page.click("#dispatch")
        page.wait_for_selector("#stopDispatch:visible")
        assert page.evaluate("!calls[0].prompt.includes('SITE_DONE') && !calls[0].prompt.includes('只修复登录页面')")
        page.evaluate("callbacks.task0({done:true,seq:2})")
        page.wait_for_selector("#stopDispatch",state="hidden")
        brief.fill("@website: 修复头像\n@website: 补上回归测试，顺便更新文档")
        page.click("#dispatch")
        assert goals.count()==1 and goals.first.input_value()=="修复头像\n补上回归测试，顺便更新文档"
        assert "继续 · website" in dialog.inner_text()
        start.click()
        page.wait_for_function("n=>calls.length===n",arg=2)
        previous=next(q for q in calls if q["root"]=="/src/website")
        assert page.evaluate("calls[1].sessionId")==previous["sessionId"]
        assert page.evaluate("calls[1].session").startswith("provider-task")
        brief.fill("@website: 再检查移动端")
        page.click("#dispatch")
        start.click()
        dialog.wait_for(state="hidden")
        assert page.evaluate("calls.length")==2
        assert page.locator(".activity-thread").count()==2
        activity=previous["sessionId"].split(":")[0].split("-")[-1]
        page.evaluate('id=>finish("task1",[{id,title:"修复头像",state:"done",note:"已修复头像"}])',activity)
        page.wait_for_function("n=>calls.length===n",arg=3)
        assert page.evaluate("calls[2].sessionId")==previous["sessionId"]
        assert page.evaluate("calls[2].session==='provider-task1' && calls[2].prompt.includes('再检查移动端')")
        page.evaluate('id=>finish("task2",[{id,title:"移动端",state:"done",note:"移动端已通过"}])',activity)
        review.locator("[data-state=done]",has_text="移动端已通过").wait_for()
        assert page.locator(".activity-thread").count()==2
        # The Bot can identify a second independent goal in the same directory.
        brief.fill("@website: 跟进改版，另查线上故障")
        page.click("#dispatch")
        assert "移动端" in dialog.locator(".plan-route option").first.inner_text()
        start.click()
        page.wait_for_function("n=>calls.length===n",arg=4)
        page.evaluate("""id=>finish("task3",[
          {id,title:"界面改版",state:"done",note:"PRIVATE_UI"},
          {title:"线上故障",state:"waiting",note:"需要确认告警时间"}
        ])""",activity)
        review.locator("[data-state=waiting]",has_text="线上故障").wait_for()
        assert review.locator("button").count()==2 and page.locator(".activity-thread").count()==3
        review.locator("button",has_text="线上故障").click()
        page.locator(".activity-context",has_text="线上故障").wait_for()
        assert "需要确认告警时间" in page.inner_text(".log") and "PRIVATE_UI" not in page.inner_text(".log")
        assert page.evaluate("calls.length")==4
        brief.fill("早上九点")
        page.click("#dispatch")
        page.wait_for_selector("#stopDispatch:visible")
        assert page.evaluate("calls[4].prompt.includes('需要确认告警时间') && !calls[4].prompt.includes('PRIVATE_UI')")
        assert page.evaluate("calls[4].sessionId!==calls[3].sessionId && !calls[4].session")
        page.evaluate("""()=>finish("task4",[{id:calls[4].sessionId.split(":")[0].split("-").at(-1),
          title:"线上故障",state:"done",note:"告警已恢复"}])""")
        page.wait_for_selector("#stopDispatch",state="hidden")
        page.click(".activity-context button")
        review.locator("[data-state=done]",has_text="告警已恢复").wait_for()
        brief.fill("@website: 新需求")
        page.click("#dispatch")
        dialog.locator(".plan-route").select_option("")
        assert "新建 · website" in dialog.inner_text()
        dialog.locator(".plan-cancel").click()
        assert page.evaluate("calls.length")==5
        page.reload()
        review.locator("[data-state=done]",has_text="告警已恢复").wait_for()
        assert page.locator(".activity-thread").count()==3
        assert not page.evaluate("calls.length")
        page.evaluate("window.unverified='/src/website'")
        brief.fill("@missing: 再次核对")
        page.click("#dispatch")
        assert start.is_disabled()
        targets.first.select_option("1")
        start.click()
        review.locator("[data-state=review]",has_text="无法核对活动目录").wait_for()
        assert page.evaluate("calls.length===0 && !probes.includes('/src/tools')")
        assert not errors,errors
        print("PASS local planning, review, scope, failed preflight, independent stop, restart and identity checks")
    finally:
        browser.close()
        server.shutdown()
