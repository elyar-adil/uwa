"""Chrome rendered against the production UI and a disposable, read-only diagnostics fixture."""
import json
import os
import shutil
import subprocess
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


class Silent(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(page, root):
    def shot(name):
        if os.getenv("UWA_DIAG_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_DIAG_SHOTS"], "diag-" + name + ".png"),
                            animations="disabled")

    def fit():
        for selector in [".preferences", ".preferences nav", ".diag-settings", ".diag-heading", ".diag-metrics",
                         ".diag-bars", ".diag-usage", ".diag-section"]:
            assert page.eval_on_selector(selector, "el=>el.scrollWidth<=el.clientWidth+1"), selector
        assert page.locator(".diag-settings i[data-lucide]").count() == 0

    def button(title):
        return page.locator(".diag-settings").get_by_role("button", name=title, exact=True)

    page.wait_for_selector("[data-card-id=Milo]")
    page.click("#settings")
    page.click("[aria-controls=diagnostics-settings]")
    page.wait_for_selector(".diag-empty")
    fit()
    shot("empty")
    page.evaluate("window.outdated=2")
    button("刷新诊断").click()
    page.get_by_text("服务待更新",exact=True).wait_for()
    page.click(".diag-health summary")
    assert "2 个活动任务" in page.locator(".diag-health").inner_text()
    assert not button("更新本机服务").count()
    page.evaluate("window.outdated=0")
    button("刷新诊断").click()
    page.get_by_text("服务待更新",exact=True).wait_for()
    page.click(".diag-health summary")
    fit()
    shot("outdated")
    button("更新本机服务").click()
    page.get_by_text("服务未启动",exact=True).wait_for()
    assert page.evaluate("window.refreshes===1")
    page.evaluate("() => window.fixture({op:'seed'})")
    button("刷新诊断").click()
    page.wait_for_selector(".diag-issue")
    fit()
    shot("light")
    assert page.locator(".diag-day").count() == 7
    assert page.locator(".diag-issue").count() == 4
    assert "PRIVATE" not in page.inner_text(".diag-settings")
    page.locator(".diag-day").last.focus()
    page.keyboard.press("ArrowLeft")
    page.wait_for_selector(".diag-tooltip")
    assert page.locator(".diag-day").nth(5).evaluate("e=>document.activeElement===e")
    shot("tooltip")
    page.keyboard.press("Escape")
    page.wait_for_selector(".diag-tooltip", state="hidden")
    button("30 天").click()
    page.wait_for_selector(".diag-day:nth-child(30)")
    fit()
    shot("month")
    page.click(".diag-usage summary")
    page.click(".diag-health summary")
    page.wait_for_selector(".diag-health[open]")
    page.locator(".diag-health").scroll_into_view_if_needed()
    shot("health")
    button("复制脱敏摘要").click()
    button("摘要已复制").wait_for()
    text=page.evaluate("navigator.clipboard.readText()")
    assert text==page.evaluate("window.copiedSummary")
    assert "Uwa" in text and "输出" in text
    for value in ["PRIVATE",root,"Milo","task-","fixture-bot","fixture-session"]:
        assert value not in text
    page.locator(".diag-issue summary").first.click()
    page.locator(".diag-issue").first.scroll_into_view_if_needed()
    shot("issue")
    button("查看更多").click()
    page.locator(".diag-issue").nth(4).wait_for()
    page.locator(".diag-engine summary").first.click()
    page.locator(".diag-footnote").scroll_into_view_if_needed()
    fit()
    shot("engines")
    page.emulate_media(color_scheme="dark",reduced_motion="reduce")
    page.set_viewport_size({"width":560,"height":590})
    page.locator(".diag-settings").evaluate("el=>el.scrollTop=0")
    fit()
    shot("narrow")
    page.set_viewport_size({"width":380,"height":540})
    fit()
    shot("compact")
    page.evaluate("window.failCopy=true")
    button("复制脱敏摘要").click()
    page.wait_for_selector(".diag-copy-fallback")
    page.locator(".diag-copy-fallback").scroll_into_view_if_needed()
    assert page.locator(".diag-copy-fallback").input_value()==text
    assert page.locator(".diag-copy-fallback").evaluate("e=>e.selectionEnd===e.value.length")
    assert page.evaluate("window.copyAttempts")==2
    shot("manual-copy")
    page.click("[aria-controls=general-settings]")
    page.wait_for_selector(".diag-settings",state="hidden")
    page.evaluate("window.failDiagnostics=true")
    page.click("[aria-controls=diagnostics-settings]")
    page.wait_for_selector(".diag-error")
    shot("error")
    page.evaluate("window.failDiagnostics=false")
    button("重试").click()
    page.wait_for_selector(".diag-issue")
    page.set_viewport_size({"width":1100,"height":760})
    page.locator(".diag-issue summary").first.click()
    button("打开活动中心").click()
    page.wait_for_selector(".activity-center")
    page.wait_for_selector(".preferences",state="hidden")
    selected=page.locator(".execution-inbox > input").input_value()
    assert selected.startswith("task-")
    page.wait_for_selector("[data-task-id='"+selected+"']")


with tempfile.TemporaryDirectory(prefix="uwa-diagnostics-") as temp, ThreadingHTTPServer(
    ("127.0.0.1", 0), partial(Silent,directory=os.getenv("UWA_DIST","dist"))
) as server, sync_playwright() as playwright:
    root=str(Path(temp).resolve())
    Thread(target=server.serve_forever,daemon=True).start()
    env={**os.environ,"UWA_STATE_DIR":str(Path(root)/"state"),"UWA_FIXTURE_ROOT":root}
    for key in ["UWA_BOT_TOKEN","UWA_EXPECTED_RUNTIME","UWA_EXPECTED_NODE"]:
        env.pop(key,None)
    node=subprocess.Popen(["node","--no-warnings","-e", """
      const {service}=require('./service.cjs'), {request}=require('./backend.cjs');
      service('bot.create',{id:'Milo',name:'Milo',agent:'codex',avatar:1,color:1,inboxRoot:null});
      function seed(){
        const {DatabaseSync}=require('node:sqlite'),path=require('node:path');
        const db=new DatabaseSync(path.join(process.env.UWA_STATE_DIR,'state.sqlite'));
        const task=db.prepare("INSERT INTO tasks(id,botId,agent,root,origin,state,started,updated,error,providerSession,exitCode) VALUES(?,'Milo',?,?,?, ?,?,?,'PRIVATE','fixture-session',?)");
        const event=db.prepare("INSERT INTO task_events(taskId,time,event) VALUES(?,?,?)");
        db.exec("BEGIN");
        for(let i=0;i<95;i++){
          const day=i<30?i%7:i%30, date=new Date();
          date.setDate(date.getDate()-day);
          const start=+date-60000, id='task-'+i;
          const status= i%17===0?'unknown':i%5===0?'failed':i%13===0?'cancelled':'completed';
          task.run(id,['codex','claude','gemini','opencode'][i%4],process.env.UWA_FIXTURE_ROOT,
            i%3===0?'schedule':'desktop',status,start,start+i*913,status==='failed'?1:null);
          if(i%5)event.run(id,start+1,JSON.stringify({tokens:3200+i,usage:{input:20002+i,output:3200+i}}));
          event.run(id,start+10,JSON.stringify({done:true,error:status==='failed'?'PRIVATE network timeout':null}));
        }
        db.exec("COMMIT"); db.close();
      }
      require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{
        try{
          const q=JSON.parse(line);
          if(q.op==='seed'){seed(); console.log(JSON.stringify({value:true}));return;}
          if(q.op!=='service'||!q.method.startsWith('diagnostics.')&&
            !['bot.list','bot.import','primary.ensure','primary.read','bot.whoami','task.list','message.list','delegate.list','schedule.summary','schedule.list'].includes(q.method))
            throw Error('Unexpected request');
          console.log(JSON.stringify({value:await request(q)}));
        }catch(e){console.log(JSON.stringify({error:e.message}));}
      });
    """],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,encoding="utf-8",env=env)

    def bridge(q):
        node.stdin.write(json.dumps(q)+"\n")
        node.stdin.flush()
        result=json.loads(node.stdout.readline())
        if "error" in result:
            raise RuntimeError(result["error"])
        return result["value"]

    browser=playwright.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page=browser.new_page(viewport={"width":1100,"height":760},color_scheme="light")
    page.set_default_timeout(20000)
    errors=[]
    page.on("pageerror",lambda error:errors.append(str(error)))
    page.expose_function("fixture",bridge)
    page.add_init_script("""if(window===top) {
      const root="""+json.dumps(root)+""";
      window.uwa={onAction(){},workspace:async()=>root,request:async q=>{
        if(q.op==='info')return {root,agents:['codex']};
        if(q.op==='service'){
          if(q.method==='daemon.refresh'){window.refreshes=(window.refreshes||0)+1;delete window.outdated;return true;}
          if(q.method==='diagnostics.summary' && 'outdated' in window){
            const data=await window.fixture(q);
            data.health={state:"outdated",active:window.outdated,pending:0};
            return data;
          }
          if(q.method.startsWith('diagnostics.')&&window.failDiagnostics) throw Error("当前工作区读取失败");
          return window.fixture(q);
        }
        return [];
      }};
      window.copyAttempts=0;
      Object.defineProperty(navigator,"clipboard",{value:{
        async writeText(t){
          window.copyAttempts++;
          if(window.failCopy) throw Error("denied");
          window.copiedSummary=t;
        },
        async readText(){return window.copiedSummary;}
      }});
    }""")
    try:
        page.goto("http://127.0.0.1:%d/"%server.server_port)
        check(page,root)
        assert not errors,errors
        print("PASS diagnostic trends, scopes, privacy, keyboard, issues, narrow navigation and activity handoff")
    except Exception:
        print("Errors",errors)
        if os.getenv("UWA_DIAG_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_DIAG_SHOTS"],"diag-failure.png"))
        raise
    finally:
        browser.close()
        node.stdin.close()
        node.wait(timeout=8)
        server.shutdown()
