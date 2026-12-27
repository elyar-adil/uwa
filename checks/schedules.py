"""Production UI connected to the real temporary database. No providers or daemon are launched."""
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


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(page):
    def capture(name):
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.getenv("UWA_SHOTS")) / ("schedule-" + name + ".png"), animations="disabled")

    def button(name):
        return page.locator("dialog.schedules[open]").get_by_role("button", name=name, exact=True)

    def label(name):
        return page.locator("dialog.schedules[open]").get_by_label(name, exact=True)

    def fit():
        for key in ["dialog.schedules", ".sch-head", ".sch-content", ".sch-foot"]:
            assert page.eval_on_selector(key, "e => e.scrollWidth<=e.clientWidth+1"), key

    def confirm():
        page.click(".owner-confirm [data-decision=confirm]")

    def back():
        button("返回任务列表").click()

    def rows():
        return page.evaluate("()=>window.fixture({method:'schedule.list', data:{root}})")

    def close():
        button("关闭定时任务").click()
        page.wait_for_selector("dialog.schedules", state="hidden")

    page.wait_for_selector("[data-card-id=Milo]")
    page.click("#schedules")
    page.wait_for_selector(".sch-empty")
    capture("empty")
    button("新建定时任务").click()
    label("任务名称").fill("项目晨报")
    label("任务说明").fill("汇总昨天的改动，标明需要我确认的问题。")
    assert label("执行 Bot").input_value() == "Milo"
    assert "首次运行" in page.inner_text(".sch-upcoming")
    label("重复方式").select_option("once")
    label("日期").fill("2020-01-01")
    assert button("确认创建").is_disabled()
    label("重复方式").select_option("weekly")
    label("星期").select_option("1")
    label("执行时间").fill("08:30")
    fit()
    capture("edit")
    page.set_viewport_size({"width": 390, "height": 698})
    capture("edit-small")
    fit()
    page.set_viewport_size({"width": 920, "height": 600})
    page.emulate_media(color_scheme="dark")
    page.wait_for_timeout(220)
    capture("edit-dark")
    fit()
    page.keyboard.press("Escape")
    page.click(".owner-confirm [data-decision=cancel]")
    assert label("任务名称").input_value() == "项目晨报"
    assert not rows()
    button("确认创建").evaluate("b=>{b.click();b.click()}")
    page.wait_for_selector(".sch-row")
    first = rows()[0]
    assert len(rows()) == 1 and first["label"] == "每周一 08:30"
    page.set_viewport_size({"width": 1130, "height": 752})
    page.emulate_media(color_scheme="light")
    fit()
    capture("list")
    button("暂停").click()
    button("恢复").wait_for()
    assert not rows()[0]["enabled"]
    button("编辑").click()
    assert label("执行 Bot").is_disabled()
    label("任务说明").fill("汇总项目进展并给出建议。")
    button("保存修改").click()
    button("恢复").click()
    confirm()
    button("暂停").wait_for()
    assert rows()[0]["enabled"] and "建议" in rows()[0]["body"]
    button("立即运行").click()
    page.click(".owner-confirm [data-decision=cancel]")
    assert not rows()[0]["manualAt"]
    button("立即运行").click()
    confirm()
    button("取消等待并暂停").wait_for()
    assert rows()[0]["manualAt"]
    page.evaluate("()=>window.fixture({method:'fixture.finish'})")
    button("刷新").click()
    button("查看 项目晨报").click()
    page.wait_for_selector(".sch-run[open]")
    assert "本地报告已生成" in page.inner_text(".sch-run")
    capture("history")
    fit()
    button("在主会话查看").click()
    page.wait_for_selector(".log .msg.located")
    assert "本地报告已生成" in page.inner_text(".log .msg.located")
    assert "项目晨报" in page.inner_text(".log .schedule-input")
    capture("result")
    page.fill("#brief", "每周五帮我写工作总结")
    page.click("#dispatch")
    page.wait_for_selector("#stopDispatch",state="visible")
    assert "uwa-schedule" in page.evaluate("window.sent.prompt")
    proposal = {"name": "工作总结", "body": "周五汇总本周工作。", "frequency": "weekly", "weekday": 5, "time": "17:30"}
    page.evaluate("s=>{respond({text:s});respond({done:true})}",
                  "建议按下面的时间安排。\n\x60\x60\x60uwa-schedule\n" + json.dumps(proposal) + "\n\x60\x60\x60")
    page.wait_for_selector(".schedule-card")
    assert len(rows()) == 1
    capture("proposal")
    page.click(".schedule-card button")
    assert label("执行时间").input_value() == "17:30"
    assert label("任务说明").input_value() == "周五汇总本周工作。"
    close()
    assert len(rows()) == 1
    page.click(".schedule-card button")
    button("确认创建").click()
    page.locator(".sch-row").nth(1).wait_for()
    assert len(rows()) == 2
    fit()
    capture("list-two")
    # A second manual creation inside this dialog must never retarget the
    # original assistant card or overwrite its confirmed proposal.
    button("新建").click()
    label("任务名称").fill("手动新建")
    label("任务说明").fill("仅用于回归测试")
    button("确认创建").click()
    button("查看 手动新建").click()
    button("删除").click()
    confirm()
    button("查看 工作总结").wait_for()
    assert len(rows()) == 2
    close()
    page.reload()
    page.wait_for_selector(".schedule-card")
    assert "已创建" in page.inner_text(".schedule-card")
    page.click(".schedule-card button")
    page.wait_for_selector(".sch-history-empty")
    assert page.inner_text(".sch-titles h2") == "工作总结"
    button("删除").click()
    confirm()
    page.wait_for_selector(".sch-row")
    assert len(rows()) == 1
    close()
    page.keyboard.press("Control+Shift+p")
    page.fill(".command-query input", "定时任务")
    page.keyboard.press("Enter")
    button("编辑").click()
    label("任务名称").fill("我改过的晨报")
    page.evaluate("""async()=>{const [row]=await window.fixture({method:"schedule.list",data:{root}});
      await window.fixture({method:"schedule.pause",data:row});}""")
    button("保存修改").click()
    page.wait_for_selector(".sch-warning:not(:empty)")
    assert "更新" in page.inner_text(".sch-warning")
    assert not rows()[0]["enabled"]
    assert label("任务名称").input_value() == "我改过的晨报"
    capture("conflict")
    page.keyboard.press("Escape")
    confirm()
    page.wait_for_selector(".schedules", state="hidden")
    page.click("[data-card-id=Milo] .botAvatar")
    page.locator(".bot-settings-links").get_by_text("定时任务").click()
    button("查看 项目晨报").wait_for()
    assert label("筛选 Bot").input_value() == "Milo"
    button("立即运行").click()
    confirm()
    button("取消等待并暂停").wait_for()
    page.evaluate("()=>window.fixture({method:'fixture.fail'})")
    button("刷新").click()
    button("运行记录").click()
    page.wait_for_selector(".sch-run[data-state=failed]")
    assert "模拟任务错误" in page.inner_text(".sch-run[data-state=failed]")
    page.emulate_media(color_scheme="dark")
    page.wait_for_timeout(220)
    capture("failure-dark")
    close()
    page.wait_for_selector("#schedules.needs-attention", timeout=18000)
    page.click("#inbox")
    page.locator(".activity-results button", has_text="项目晨报").click()
    page.wait_for_selector(".sch-run[data-state=failed]")
    button("删除").click()
    confirm()
    page.wait_for_selector(".sch-empty")
    assert not rows()
    close()


with tempfile.TemporaryDirectory(prefix="uwa-time-ui-") as tmp, ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST", "dist"))) as server, sync_playwright() as p:
    root = str(Path(tmp).resolve())
    Thread(target=server.serve_forever, daemon=True).start()
    env = {**os.environ, "UWA_STATE_DIR": str(Path(root)/"state")}
    node = subprocess.Popen(["node", "--no-warnings", "-e", """
        const {service, nextDaemonWork, trackedRun} = require('./service.cjs');
        for(const name of ['Milo','Luna'])service('bot.create',{name,id:name,agent:'codex',avatar:0,color:0,inboxRoot:null});
        require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{
          try {
            const {method,data} = JSON.parse(line);
            let value=false;
            if(method==='fixture.finish'||method==='fixture.fail'){
              const q=nextDaemonWork().work;
              if(!q || q.origin!=='schedule' || !q.manual)throw Error('Expected manual fixture');
              trackedRun(q,()=>{},(_,cb)=>{
                if(method==='fixture.finish'){cb({text:'本地报告已生成'});cb({done:true,exitCode:0});}
                else cb({done:true,error:'模拟任务错误'});
                return {};
              });
            } else if(method!=='schedule.wake') value=service(method,data);
            console.log(JSON.stringify({value}));
          }catch(e){console.log(JSON.stringify({error:e.message}));}
        });
    """], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", env=env)

    def request(q):
        node.stdin.write(json.dumps(q) + "\n")
        node.stdin.flush()
        result = json.loads(node.stdout.readline())
        if "error" in result:
            raise RuntimeError(result["error"])
        return result["value"]

    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1130, "height": 752}, color_scheme="light")
    page.set_default_timeout(12000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.expose_function("fixture", request)
    page.add_init_script("""if(window===top) {
      window.root=""" + json.dumps(root) + """;
      window.uwa={onAction(){},workspace:async()=>root,open(q,cb){window.respond=cb;window.sent=q;return "fixture"},
        request:async q=>q.op==="info"?{root,agents:["codex"]}:q.op==="service"?fixture(q):[]};
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        check(page)
        assert not errors, errors
        print("PASS real SQLite schedule UI, clocks, manual runs, activity, proposals, conflicts, history and cancellation")
    except Exception:
        print("Errors", errors)
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.getenv("UWA_SHOTS")) / "schedule-error.png")
        raise
    finally:
        browser.close()
        node.stdin.close()
        node.wait(timeout=10)
        server.shutdown()
