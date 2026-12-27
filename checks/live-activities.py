"""Exercise public progress from a second client and the foreground desktop."""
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


with ThreadingHTTPServer(("127.0.0.1", 0),partial(Handler,directory="dist")) as server, sync_playwright() as p:
    Thread(target=server.serve_forever,daemon=True).start()
    browser=p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page=browser.new_page(viewport={"width":1140,"height":780},color_scheme="light")
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.set_default_timeout(10000)
    page.add_init_script("""if(window===top){
      const bots=[{id:"luna",name:"Luna",agent:"codex",avatar:1,color:1,inboxRoot:null}];
      window.calls=[];
      window.uwa={
        onAction(){},workspace:async()=>"/workspace/测试项目/a-very-long-workspace-name-for-narrow-screens",
        open(q,cb){calls.push(q);window.cb=cb;return "test"},
        request:async({op,root,method,data})=>{
          if(op==="info")return {root,agents:["codex"]};
          if(method==="bot.list"||method==="bot.import")return bots;
          const turn=localStorage.turn && JSON.parse(localStorage.turn);
          if(method==="primary.ensure"||method==="primary.read")
            return {id:"main",nodeId:"local",messages:[],turns:turn?[turn]:[]};
          if(method==="task.list"&&turn)return [{id:turn.id,origin:"cli",state:turn.state,
            sessionId:"main",botId:"luna",root:await window.uwa.workspace(),agent:"codex"}];
          return [];
        }
      };
    }""")
    page.goto("http://127.0.0.1:%d/"%server.server_port)
    now=page.evaluate("Date.now()")
    goal="让工作目录支持键盘复制"
    turn=dict(id="via-cli",body=goal,origin="cli",state="running",agent="codex",model="gpt-6.3-astra",
              effort="xhigh",started=now-130000,updated=now,result="",progressHistory=[],edits=2,commands=5)

    def update(text=None):
        if text:
            turn["progress"]=text
            turn["progressHistory"].append({"text":text,"time":now-130000+len(turn["progressHistory"])*55000})
        page.evaluate("t=>{localStorage.turn=JSON.stringify(t);window.dispatchEvent(new Event('focus'))}",turn)

    def capture(name):
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.environ["UWA_SHOTS"])/(name+".png"))

    page.wait_for_selector(".primary-thread button")
    update("我在检查工作目录的展示方式。")
    page.click(".primary-thread button")
    page.locator(".primary-thread .primary-progress",has_text=turn["progress"]).wait_for()
    assert not page.locator(".bot-activities,.activity-bar").count()
    turn["activityPlan"]=[{"title":goal}]
    update()
    page.wait_for_selector(".activity-bar .processing-spinner")
    page.wait_for_selector(".bot-activities")
    page.set_viewport_size({"width":420,"height":750})
    location=page.locator(".run-location")
    assert location.get_attribute("title").endswith(page.evaluate("uwa.workspace()"))
    assert location.evaluate("e=>e.querySelector('bdi').scrollWidth>e.querySelector('bdi').clientWidth")
    assert page.locator(".activity-bar").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.set_viewport_size({"width":1140,"height":780})
    page.fill("#brief","保留这条草稿")
    update("复制入口已接好，正在检查键盘操作。")
    page.locator(".activity-bar",has_text=turn["progress"]).wait_for()
    entry=page.locator(".activity-open",has_text=goal)
    entry.click()
    page.locator(".activity-context",has_text=goal).wait_for()
    assert not page.locator(".activity-panel, .activity-launch").count()
    assert page.locator(".activity-thread").count()==1
    assert not page.locator(".activity-thread [aria-label^='移除']").count()
    assert not page.evaluate("calls.length")
    assert page.eval_on_selector("#brief","e=>e.value")==""
    page.fill("#brief","独立聊天的草稿")
    page.click(".activity-origin .progress-trail summary")
    update("窄屏测试通过，正在验证剪贴板拒绝时的反馈。")
    page.locator(".activity-origin details[open] li").nth(2).wait_for()
    entry.filter(has_text=turn["progress"]).wait_for()
    capture("activities-running")
    page.click("#inbox")
    page.click("[data-filter=running]")
    result=page.locator(".activity-results button")
    assert result.count()==1 and turn["progress"] in result.inner_text()
    result.click()
    page.wait_for_selector(".activity-context")
    assert page.eval_on_selector("#brief","e=>e.value")=="独立聊天的草稿"
    assert page.locator(".tabItem").count()==2
    turn.pop("progress")
    turn.update(state="failed",retryAtExit=True,result="工作目录复制已支持键盘操作。")
    update()
    page.locator(".activity-origin .trail-warning",has_text="重连").wait_for()
    page.click(".log .progress-trail summary")
    assert page.locator(".log .progress-trail li").count()==3
    assert "5 条命令" in page.inner_text(".log")
    assert "2 次修改" in page.inner_text(".log")
    assert not page.locator(".log .processing-spinner").count()
    capture("activities-receipt")
    page.reload()
    page.locator(".activity-context",has_text="待核对").wait_for()
    page.wait_for_selector(".activity-origin .trail-warning")
    assert page.eval_on_selector("#brief","e=>e.value")=="独立聊天的草稿"
    assert not page.evaluate("calls.length")
    page.click(".activity-context button")
    page.wait_for_selector(".msg.user.located")
    assert page.eval_on_selector("#brief","e=>e.value")=="保留这条草稿"
    page.click(".activity-bar")
    page.wait_for_selector(".activity-context")
    assert page.eval_on_selector("#brief","e=>e.value")=="独立聊天的草稿"
    assert not page.evaluate("calls.length")
    page.fill("#brief","核对交接结果")
    page.click("#dispatch")
    page.wait_for_function("()=>calls.length===1")
    q=page.evaluate("calls[0]")
    assert "工作目录复制已支持键盘操作" in q["prompt"]
    assert q["model"]==turn["model"] and q["effort"]==turn["effort"]
    assert not q.get("session") and not q.get("primary") and q["sessionId"]!="main"
    page.evaluate("()=>{cb({text:'已核对。'});cb({done:true})}")
    page.click(".primary-thread button")
    entry.hover()
    page.locator(".activity-thread [aria-label^='移除']").click()
    page.reload()
    page.wait_for_selector(".msg.reply .trail-warning")
    assert not page.locator(".bot-activities").count()
    assert page.locator(".threadLine:not(.primary-thread)",has_text=goal).count()==1
    assert not page.evaluate("calls.length")

    page.fill("#brief","复查工作目录")
    page.click("#dispatch")
    page.wait_for_function("()=>calls.length===1")
    page.evaluate("""()=>{cb({activityPlan:{title:"复查工作目录"}});cb({progress:"查到了两个目录。"});cb({progress:"我在核对测试结果。"});}""")
    page.locator(".activity-bar",has_text="核对测试结果").wait_for()
    page.click(".activity-bar")
    page.locator(".activity-origin .run-progress",has_text="核对测试结果").wait_for()
    page.fill("#brief","再次核对")
    page.evaluate("()=>{cb({text:'复查结束。'});cb({done:true})}")
    page.locator(".activity-context",has_text="待继续").wait_for()
    assert page.locator(".activity-thread").count()==1
    assert page.locator(".activity-origin li").count()==2
    page.reload()
    page.locator(".activity-context",has_text="待继续").wait_for()
    assert page.eval_on_selector("#brief","e=>e.value")=="再次核对"
    assert not page.evaluate("calls.length")
    page.click(".primary-thread button")
    page.fill("#brief","检查剪贴板读写权限")
    page.click("#dispatch")
    page.wait_for_function("()=>calls.length===1")
    page.evaluate('cb({activityPlan:{title:"检查剪贴板读写权限"},progress:"正在核对权限。"})')
    page.locator(".activity-open",has_text="正在核对权限").wait_for()
    page.click("#inbox")
    page.click("[data-filter=running]")
    assert result.count()==1
    result.filter(has_text="检查剪贴板读写权限").click()
    page.locator(".activity-context",has_text="检查剪贴板读写权限").wait_for()
    assert page.get_attribute("#dispatch","aria-label")=="加入队列"
    page.fill("#brief","请补充回归测试")
    page.click("#dispatch")
    page.locator(".queuePause",has_text="主会话正在处理").wait_for()
    assert page.evaluate("calls.length")==1
    page.evaluate("()=>{cb({text:'已核对读写权限。'});cb({done:true})}")
    page.wait_for_function("()=>calls.length===2")
    q=page.evaluate("calls[1]")
    assert q["sessionId"]!="main" and not q.get("session") and not q.get("primary")
    assert "请补充回归测试" in q["prompt"] and "已核对读写权限。" in q["prompt"]
    page.evaluate("()=>{cb({text:'已补测试。'});cb({done:true})}")
    page.locator(".log",has_text="已补测试").wait_for()
    page.click(".primary-thread button")
    page.fill("#brief","核对授权记录")
    page.click("#dispatch")
    page.wait_for_function("()=>calls.length===3")
    page.evaluate('cb({activityPlan:{title:"核对授权记录"},progress:"核对中"})')
    page.locator(".activity-open",has_text="核对授权记录").click()
    page.locator(".activity-context",has_text="核对授权记录").wait_for()
    page.fill("#brief","核对完成后补文档")
    page.click("#dispatch")
    page.locator(".queuePause",has_text="主会话正在处理").wait_for()
    page.evaluate("()=>cb({done:true,error:'请求失败'})")
    page.locator(".queuePause",has_text="请先核对主会话").wait_for()
    assert page.evaluate("calls.length")==3
    assert not errors,errors
    print("PASS sidebar, activity chat, drafts, receipt, reload, queued follow-up and failure hold")
    browser.close()
    server.shutdown()
