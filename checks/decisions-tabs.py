"""Desktop controls, with isolated IndexedDB and synthetic providers."""
import json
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


def capture(page, title):
    if os.getenv("UWA_SHOTS"):
        root = Path(os.environ["UWA_SHOTS"])
        root.mkdir(exist_ok=True, parents=True)
        page.screenshot(path=root / f"{title}.png")


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory="dist")) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1200, "height": 800}, color_scheme="light")
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.set_default_timeout(15000)
    page.set_default_navigation_timeout(35000)
    page.add_init_script("""if (window===top) {
        window.tasks=[]; window.calls=[]; window.copiedPaths=[];
        Object.defineProperty(navigator, "clipboard", {value: {
          writeText: async value => {
            if (window.failClipboard) throw Error("clipboard denied");
            window.copiedPaths.push(value);
          }
        }, configurable:true});
        const bots=["Milo","Luna","Max"].map((name,i)=>({name,id:"b"+i,agent:"codex",inboxRoot:null,avatar:i,color:i}));
        window.uwa={
          onAction(){},workspace:async()=>"/demo",
          open(q,cb){calls.push(q);window.cb=cb;return "fixture"},
          request:async({op,root,method,data,path})=>{
            if(op==="info")return {root,agents:["codex","opencode"]};
            if(op==="list"){window.listCalls=(window.listCalls||0)+1;return Array.from({length:20000},(_,i)=>["test"+i+".js",false]);}
            if(op==="fileIndex")return {files:["src/hello.js","docs/hello.md","参考资料/操作手册.md"]};
            if(op==="read"){window.lastOpened=path;return {body:"hello\\nnext\\n3",version:"123"};}
            if(op==="service"){
              if(["bot.list","bot.import"].includes(method))return bots;
              if(["primary.ensure","primary.read"].includes(method))
                return {id:"main-"+data.botId,nodeId:"node",turns:data.botId==="b1"&&localStorage.turn?[JSON.parse(localStorage.turn)]:[],messages:[]};
            }
            return [];
          }
        };
    }""")
    page.goto("http://127.0.0.1:%d/" % server.server_port)
    first = page.locator("[data-card-id=b0]")
    first.wait_for()
    for state in ("expanded","collapsed"):
        page.locator(".wordmark").hover()
        page.wait_for_timeout(260)
        capture(page, "chrome-"+state)
        assert page.evaluate("""()=>{
          const left=document.querySelector(".window-chrome"),right=document.querySelector("main>header");
          const a=left.getBoundingClientRect(), b=right.getBoundingClientRect();
          return a.right===b.left && a.bottom===b.bottom && getComputedStyle(left,"::after").backgroundColor===getComputedStyle(right,"::after").backgroundColor && getComputedStyle(left,"::after").height==="1px"
        }""")
        page.click("#collapse")
    avatar = first.locator(".botAvatar")
    avatar.hover()
    assert avatar.evaluate("el=>getComputedStyle(el).borderRadius") == "50%"
    first.locator(".primary-thread button").click()
    page.fill("#brief","请给我一些选择")
    page.click("#dispatch")
    page.wait_for_selector("#stopDispatch",state="visible")
    page.wait_for_selector(".log .processing-spinner")
    assert page.locator(".log .run-progress").evaluate("e=>e.offsetHeight<100 && getComputedStyle(e).position==='static'")
    page.evaluate("()=>cb({progress:'正在核对文档中的目录。'})")
    page.locator(".run-progress",has_text="正在核对文档中的目录。").wait_for()
    location = page.locator(".run-location")
    assert location.inner_text()=="/demo"
    assert location.get_attribute("aria-label")=="复制工作目录：/demo"
    assert location.get_attribute("title").endswith("/demo")
    location.focus()
    page.keyboard.press("Enter")
    page.wait_for_function("()=>window.copiedPaths?.at(-1)==='/demo'")
    assert page.evaluate("()=>window.copiedPaths") == ["/demo"]
    page.evaluate("()=>window.failClipboard=true")
    location.press("Enter")
    page.wait_for_function("()=>document.querySelector('#toast')?.textContent.includes('无法复制工作目录')")
    assert page.locator("#toast").inner_text().startswith("无法复制工作目录")
    page.set_viewport_size({"width":420,"height":750})
    assert page.locator(".run-progress").evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    page.set_viewport_size({"width":1200,"height":800})
    assert "uwa-question" in page.evaluate("calls[0].prompt")
    question = {"question":"文档中要包括什么内容？","multiple":True,"options":[
        {"label":"快速入门","description":"新用户跟着就能操作","recommended":True},
        {"label":"配置说明","description":"包括环境和参数说明"},
        {"label":"常见问题"}]}
    raw = "可以把重点放在以下部分。\n```uwa-question\n"+json.dumps(question, ensure_ascii=False)+"\n```\n\n选好后我会继续。"
    page.evaluate("""s=>{cb({text:s});cb({done:true})}""", raw)
    card = page.locator(".decision-card")
    card.wait_for()
    assert not page.locator(".log .processing-spinner").count()
    assert "uwa-question" not in page.inner_text(".log")
    assert page.locator(".decision-card + .question-followup").inner_text() == "选好后我会继续。"
    # An old desktop client cached the raw Markdown when the fence had trailing prose.
    page.evaluate("""s=>new Promise((resolve,reject)=>{
      const req=indexedDB.open("orbit-team");
      req.onsuccess=()=>{
        const tx=req.result.transaction("tasks","readwrite"),store=tx.objectStore("tasks");
        const get=store.get("main-b0");
        get.onsuccess=()=>{
          const g=get.result,b=g.bots[0],reply=b.log.findLast(m=>m.kind==="reply");
          delete b.decisions; delete reply.decision; delete reply.questionBreak;
          reply.body=s; store.put(g);
        };
        tx.oncomplete=()=>{req.result.close();resolve()};tx.onabort=()=>reject(tx.error);
      };
    })""", raw)
    page.reload()
    card.wait_for()
    assert page.locator(".decision-card + .question-followup").inner_text() == "选好后我会继续。"
    assert not page.evaluate("calls.length") and "uwa-question" not in page.inner_text(".log")
    assert card.locator("input:checked").count() == 0
    assert card.locator(".primary").is_disabled()
    page.fill("#brief", "用户尚未发送的草稿")
    card.get_by_text("稍后回答").click()
    page.wait_for_selector(".decision-card.compact")
    page.reload()
    page.wait_for_selector(".decision-card.compact")
    page.click("#inbox")
    page.click('[data-filter=attention]')
    page.locator(".activity-results button",has_text=question["question"]).click()
    card.get_by_text("现在回答").click()
    card.locator("label").first.click()
    card.locator("label").last.click()
    card.locator("textarea").fill("加入截图")
    capture(page,"question")
    card.locator(".primary").evaluate("b=>{b.click();b.click()}")
    page.wait_for_selector("#stopDispatch",state="visible")
    call = page.evaluate("calls[0]")
    assert call["sessionId"]=="main-b0" and call["primaryInput"].endswith("我选择 快速入门、常见问题\n加入截图"), call
    assert page.eval_on_selector("#brief","el=>el.value") == "用户尚未发送的草稿"
    page.evaluate("()=>{cb({text:'确定了'});cb({done:true})}")
    card.get_by_text("已回答").wait_for()
    page.fill("#brief", "")
    page.reload()
    card.get_by_text("已回答").wait_for()
    for i in range(1,3):
        page.click(f"[data-card-id=b{i}] .primary-thread button")
    plus = first.locator(".newThread")
    for _ in range(3):
        plus.click()
    tabs = page.locator(".tabItem")
    assert tabs.count()==6
    tabs.nth(1).click(button="right")
    capture(page, "tab-menu")
    page.keyboard.press("ArrowDown")
    assert page.evaluate("document.activeElement.dataset.close") == "other"
    page.keyboard.press("Escape")
    assert not page.locator("#tab-menu").count()

    def close_at(index, number):
        button = tabs.nth(index).locator(".tab-close")
        pos = button.bounding_box()
        x, y = pos["x"] + pos["width"] / 2, pos["y"] + pos["height"] / 2
        for i in range(number):
            count = tabs.count()
            hit = page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.closest('.tab-close')?.ariaLabel",[x,y])
            assert hit, (i,x,y,count, page.evaluate("Array.from(document.querySelectorAll('.tab-close'),e=>e.getBoundingClientRect().right)"))
            page.mouse.click(x,y)
            page.wait_for_timeout(40)
            assert tabs.count() == count-1
        page.mouse.move(20, 300)
        page.wait_for_selector(".closing-tabs",state="detached")
    close_at(2,3)
    close_at(-1,2)
    page.set_viewport_size({"width":930,"height":750})
    for _ in range(7):
        plus.click()
    close_at(-1,5)
    page.fill("#brief", "不要丢弃")
    tabs.first.click(button="right")
    page.click("[data-close=other]")
    page.wait_for_selector(".owner-confirm")
    page.keyboard.press("Escape")
    assert tabs.count()==3
    page.fill("#brief","")
    tabs.first.click(button="right")
    page.click("[data-close=other]")
    assert tabs.count()==1
    tabs.first.click(button="right")
    page.click("[data-close=all]")
    assert tabs.count() == 0
    assert not page.evaluate("window.listCalls")
    page.keyboard.press("Control+p")
    page.fill(".command-query input", "hlj:2")
    page.keyboard.press("Enter")
    page.wait_for_selector(".ace_editor")
    assert page.evaluate("lastOpened")=="src/hello.js"
    page.keyboard.press("Control+Shift+p")
    page.wait_for_timeout(240)
    assert page.locator(".command-query input").input_value()==""
    assert page.eval_on_selector(".command-query input","el=>getComputedStyle(el).outlineStyle")=="none"
    capture(page,"commands")
    page.emulate_media(color_scheme="dark")
    page.wait_for_timeout(240)
    capture(page,"commands-dark")
    page.emulate_media(color_scheme="light")
    page.fill(".command-query input", ">文件")
    page.wait_for_timeout(180)
    capture(page, "quick-open")
    page.locator(".command-result",has_text="浏览文件").first.click()
    page.wait_for_selector("#tree .more-files")
    assert page.locator("#tree button").count()==151
    page.click("#tree .more-files")
    assert page.locator("#tree button").count()==301
    page.keyboard.press("Control+p")
    page.fill(".command-query input","#一些选择")
    page.keyboard.press("Enter")
    page.wait_for_selector(".msg.located")
    assert page.locator(".msg.located").inner_text()=="请给我一些选择"
    page.keyboard.press("Control+p")
    page.fill(".command-query input","@luna")
    page.keyboard.press("Enter")
    page.wait_for_selector("[data-card-id=b1] .selected-thread")
    assert page.locator(".command-palette[open]").count()==0
    first.locator(".primary-thread button").click()
    card.get_by_text("已回答").wait_for()
    page.click("#modelBar .effort-trigger")
    page.click('dialog.effort-menu [data-effort="high"]')
    page.fill("#brief", "保留这条草稿")
    page.keyboard.press("Shift+Enter")
    page.keyboard.type("/clear")
    page.wait_for_selector('.slash-option[aria-selected=true][data-command="clear"]')
    page.keyboard.press("Enter")
    page.wait_for_selector(".decision-card",state="detached")
    assert page.eval_on_selector("#brief","el=>el.value")=="" and not page.evaluate("calls.length")
    assert page.get_attribute("#modelBar .effort-trigger","data-effort")=="high"
    page.fill("#brief", "独立问题")
    page.click("#dispatch")
    page.wait_for_function("()=>calls.length===1")
    isolated = page.evaluate("calls[0]")
    assert not isolated.get("primary") and not isolated.get("session") and isolated["sessionId"]!="main-b0"
    assert isolated["effort"]=="high" and isolated["botId"]=="b0"
    assert "请给我一些选择" not in isolated["prompt"] and "独立问题" in isolated["prompt"]
    page.evaluate("()=>{cb({text:'独立回答'});cb({done:true})}")
    first.locator(".primary-thread button").click()
    card.get_by_text("已回答").wait_for()
    assert page.eval_on_selector("#brief","el=>el.value").strip()=="保留这条草稿"
    page.evaluate("""s=>localStorage.turn=JSON.stringify({id:"via-cli",state:"completed",origin:"cli",
      body:"交接",result:s,started:10,updated:11})""", raw)
    page.reload()
    page.click("[data-card-id=b1] .primary-thread button")
    remote_card=page.locator('[data-decision="turn-via-cli"]')
    remote_card.wait_for()
    assert "uwa-question" not in page.inner_text(".log")
    remote_card.get_by_text("稍后回答").click()
    page.reload()
    remote_card.get_by_text("现在回答").click()
    remote_card.locator("label").first.click()
    remote_card.locator(".primary").click()
    page.wait_for_function("()=>calls.length===1")
    assert page.evaluate("calls[0].sessionId")=="main-b1"
    page.evaluate("()=>{cb({text:'收到'});cb({done:true})}")
    remote_card.get_by_text("已回答").wait_for()
    running={"id":"via-background","state":"running","origin":"cli","agent":"codex",
      "model":"demo-model","effort":"xhigh","started":page.evaluate("Date.now()-127000"),
      "updated":page.evaluate("Date.now()"),"body":"帮我检查合并前的测试覆盖。","result":""}
    page.evaluate("t=>localStorage.turn=JSON.stringify(t)",running)
    page.reload()
    page.click("[data-card-id=b1] .primary-thread button")
    status=page.locator(".msg.reply .run-progress")
    status.locator(".processing-spinner").wait_for()
    assert status.locator(".run-clock").inner_text().startswith("2:")
    assert status.locator(".run-location").inner_text()=="/demo"
    assert status.evaluate("e=>e.offsetHeight<100 && getComputedStyle(e).position==='static'")
    assert "Codex · demo-model · xhigh" in status.inner_text()
    assert "执行中" not in status.inner_text() and not status.locator(".processing-status small").count()
    running.update(progress="我在核对附件和草稿是否一起保留。",lastTool="read")
    page.evaluate("t=>localStorage.turn=JSON.stringify(t)",running)
    status.get_by_text(running["progress"]).wait_for()
    assert "read" in status.inner_text()
    capture(page,"progress-live")
    running.update(state="completed",result="检查完毕。")
    page.evaluate("t=>localStorage.turn=JSON.stringify(t)",running)
    page.locator(".msg.reply",has_text="检查完毕。").wait_for()
    assert not status.count() and not page.evaluate("calls.length")
    assert not errors, errors
    print("PASS decision recovery, CLI history, queue, activity, hover, stable tab targets and /clear")
    browser.close()
    server.shutdown()
