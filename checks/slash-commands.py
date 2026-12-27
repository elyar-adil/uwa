"""Production composer in isolated Chromium. No real provider, screen capture, or uploads."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import shutil
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(page):
    def shot(name):
        if os.getenv("UWA_SHOTS"):
            path = Path(os.environ["UWA_SHOTS"])
            path.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=path / ("slash-" + name + ".png"), animations="disabled")

    def fit():
        assert page.evaluate("""()=>{
          const list=document.querySelector(".slash-list"),popup=document.querySelector(".slash-menu");
          const parent=document.querySelector("#team").getBoundingClientRect();
          const active=list.querySelector("[aria-selected=true]").getBoundingClientRect();
          const box=popup.getBoundingClientRect(),view=list.getBoundingClientRect();
          return [list,popup].every(n=>n.scrollWidth<=n.clientWidth+1) &&
            box.top>=parent.top-1 && box.bottom<=innerHeight && box.left>=0 && box.right<=innerWidth+1 &&
            active.top>=view.top-1 && active.bottom<=view.bottom+1;
        }"""
        )

    brief = page.locator("#brief")
    menu = page.locator(".slash-menu")
    active = menu.locator("[aria-selected=true]")
    kb = page.keyboard

    def type_command(text):
        brief.focus()
        kb.press("Control+End")
        kb.type("/")
        if text:
            kb.insert_text(text)

    def value(text=""):
        expect(brief).to_have_js_property("value", text)

    def select(text, name, key="Enter"):
        type_command(text)
        expect(active).to_have_attribute("data-command", name)
        if key == "click":
            active.click()
        else:
            kb.press(key)
        expect(menu).to_be_hidden()

    def clear():
        brief.fill("")
        brief.focus()

    page.locator("[data-card-id=b0] .newThread").click()
    expect(brief).to_be_visible()
    tab = page.locator(".tabItem .tab-open").first
    label = tab.get_attribute("title")
    type_command("")
    expect(active).to_have_attribute("data-command", "new")
    expect(menu.locator("[data-command=skill]")).to_have_count(1)
    expect(tab).to_have_attribute("title", label)
    expect(page.locator("#dispatch")).to_have_attribute("aria-disabled", "true")
    expect(menu).not_to_contain_text("无权使用")
    expect(menu).not_to_contain_text("其他工具")
    expect(brief).to_be_focused()
    fit()
    shot("light")
    kb.press("ArrowDown")
    expect(active).to_have_attribute("data-command", "model")
    kb.press("ArrowUp")
    kb.press("ArrowUp")
    expect(active).to_have_attribute("data-command", "skill")
    fit()
    kb.press("Escape")
    expect(menu).to_be_hidden()
    value("/")
    expect(tab).to_contain_text("/")
    expect(page.locator("#dispatch")).to_have_attribute("aria-disabled", "false")
    clear()
    type_command("model")
    expect(tab).to_have_attribute("title", label)
    kb.press("Shift+Enter")
    expect(menu).to_be_hidden()
    value("/model\n")
    clear()
    for text in ["/usr/local/bin", "/tmp", "/etc", "/home", "/Users", "foo/bar", "https://app.local/page", "// note", "/**/", "./src/view.ts"]:
        kb.type(text)
        expect(menu).to_be_hidden()
        value(text)
        clear()
    type_command("modle")
    expect(menu).to_contain_text("没有匹配")
    expect(menu).to_contain_text("Esc")
    kb.press("Enter")
    value("/modle")
    expect(menu).to_be_hidden()
    assert not page.evaluate("sent.length")
    clear()
    type_command("compact")
    expect(menu).to_contain_text("没有匹配")
    kb.press("Escape")
    value("/compact")
    expect(page.locator("#dispatch")).to_have_attribute("aria-disabled", "false")
    clear()
    type_command("modelx")
    expect(menu).to_contain_text("没有匹配")
    kb.press("Backspace")
    expect(active).to_have_attribute("data-command", "model")
    kb.press("Escape")
    clear()
    brief.fill("\x60\x60\x60js\n")
    kb.press("Control+End")
    type_command("model")
    expect(menu).to_be_hidden()
    value("\x60\x60\x60js\n/model")
    clear()
    brief.evaluate("""el=>{
      el.value="/new";el.setSelectionRange(4);
      el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertFromPaste",data:"/new"}));
    }""")
    expect(menu).to_be_hidden()
    value("/new")
    clear()
    kb.insert_text("请帮我检查这份清单。")
    kb.press("Shift+Enter")
    select("model", "model", "Tab")
    value("请帮我检查这份清单。\n")
    page.locator("#modelBar .model-picker[open] input").wait_for()
    kb.press("Escape")
    select("模型", "model", "click")
    page.locator("#modelBar .model-picker[open] input").wait_for()
    kb.press("Escape")
    select("engine", "engine")
    page.locator(".engine-menu[open]").wait_for()
    kb.press("Escape")
    select("engines", "engines")
    page.locator("dialog.engine-manager[open] .engine-download").wait_for()
    kb.press("Escape")
    value("请帮我检查这份清单。\n")
    select("附件", "attach", "click")
    expect(page.locator(".attachment-chip")).to_contain_text("审查清单.txt")
    value("请帮我检查这份清单。\n")
    select("截图", "screenshot")
    assert page.evaluate("captures") == 1
    value("请帮我检查这份清单。\n")
    select("schedule", "schedule")
    page.locator("dialog.schedules[open]").wait_for()
    page.get_by_role("button", name="关闭定时任务", exact=True).click()
    select("mcp", "skills")
    page.locator("dialog.preferences[open] #extension-settings").wait_for()
    page.locator(".preferences header button").click()
    select("commands", "commands")
    page.locator(".command-palette[open][data-mode=commands]").wait_for()
    kb.press("Escape")
    select("搜索", "history")
    page.locator(".command-palette[open][data-mode=history]").wait_for()
    kb.press("Escape")
    value("请帮我检查这份清单。\n")
    page.evaluate("document.body.classList.remove('light')")
    page.set_viewport_size({"width": 920, "height": 600})
    type_command("")
    expect(menu).to_be_visible()
    fit()
    shot("dark")
    kb.press("Control+Enter")
    expect(menu).to_be_visible()
    # Playwright skips aria-disabled controls. Exercise a real mouse anyway.
    page.locator("#dispatch").click(force=True)
    expect(menu).to_be_visible()
    assert not page.evaluate("sent.length")
    value("请帮我检查这份清单。\n/")
    kb.press("Escape")
    kb.press("Backspace")
    type_command("审查")
    expect(active).to_have_attribute("data-command", "skill")
    shot("skill")
    kb.press("Enter")
    value("请帮我检查这份清单。\n请按「代码审查」技能处理 ")
    expect(page.locator(".attachment-chip")).to_have_count(1)
    kb.press("Shift+Enter")
    select("new", "new")
    value("")
    expect(page.locator(".attachment-chip")).to_have_count(0)
    page.locator(".tabItem .tab-open").first.click()
    value("请帮我检查这份清单。\n请按「代码审查」技能处理 \n")
    expect(page.locator(".attachment-chip")).to_have_count(1)
    page.set_viewport_size({"width": 460, "height": 610})
    if page.locator("#collapse[aria-expanded=true]").count():
        page.locator("#collapse").click()
    page.locator("body.leftOff").wait_for()
    type_command("")
    expect(menu).to_be_visible()
    fit()
    shot("narrow")
    kb.press("Escape")
    page.reload()
    value("请帮我检查这份清单。\n请按「代码审查」技能处理 \n/")
    expect(menu).to_be_hidden()
    page.set_viewport_size({"width": 1160, "height": 740})
    if page.locator("#collapse[aria-expanded=false]").count():
        page.locator("#collapse").click()
    clear()
    type_command("")
    brief.evaluate("""el=>{
      el.dispatchEvent(new CompositionEvent("compositionstart",{bubbles:true}));
      el.value="/mo";el.setSelectionRange(3);
      el.dispatchEvent(new InputEvent("input",{bubbles:true,isComposing:true}));
      el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,isComposing:true}));
      el.value="/模型";el.setSelectionRange(3);
      el.dispatchEvent(new CompositionEvent("compositionend",{data:"模型",bubbles:true}));
      el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
      el.dispatchEvent(new KeyboardEvent("keyup",{key:"Enter",bubbles:true}));
    }""")
    expect(active).to_have_attribute("data-command", "model")
    value("/模型")
    kb.press("Enter")
    page.locator("#modelBar .model-picker[open]").wait_for()
    kb.press("Escape")
    clear()
    select("mention", "mention")
    expect(page.locator("#suggestions")).to_be_visible()
    kb.press("Escape")
    clear()
    page.evaluate("window.hold=true")
    type_command("")
    expect(menu).to_be_visible()
    page.locator("[data-card-id=b1] .newThread").click()
    page.evaluate("()=>{hold=false;resume()}")
    expect(menu).to_be_hidden()
    value("")
    type_command("")
    expect(menu).to_contain_text("无权使用")
    expect(menu).not_to_contain_text("代码审查")
    kb.press("Escape")
    assert not page.evaluate("sent.length")


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST", "dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740}, color_scheme="light", reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    page.add_init_script("""if(window===top) {
      const people=["Milo","Luna"].map((name,i)=>({id:"b"+i,name,agent:"codex",avatar:i,color:i,inboxRoot:null}));
      window.sent=[];window.captures=0;window.hold=false;
      window.uwa={
        onAction(){},workspace:async()=>"/demo",open(q){sent.push(q);return "unexpected"},
        attachments:{async request({op}){
          if(op==="pick")return [{id:"1234567890abcdef1234567890abcdef",name:"审查清单.txt",
            size:50,type:"application/octet-stream",source:"picker"}];
          if(op==="capture"){captures++;return null;}
          if(op==="discard")return;
          throw Error("Unexpected attachment operation "+op);
        }},
        async request({op,root,method,data,agent}){
          if(op==="info")return {root,agents:["codex","claude"]};
          if(op==="engine.inspect")return {source:"missing",version:null,path:null,agent};
          if(["engine.update","engine.install","engine.check"].includes(op))sent.push(op);
          if(op==="fileIndex")return {files:[]};
          if(method==="bot.list" || method==="bot.import")return people;
          if(method==="primary.read" || method==="primary.ensure")
            return {id:data.root+"-"+data.botId,nodeId:"node",turns:[],messages:[]};
          if(method==="extension.list"){
            if(hold)await new Promise(r=>window.resume=r);
            return {root:data.root,bots:people,items:[
              {id:"one",name:"代码审查",description:"检查边界情况并列出风险",kind:"skill",grants:[{botId:"b0"}]},
              {id:"two",name:"无权使用",description:"另一位成员的技能",kind:"skill",grants:[{botId:"b1"}]},
              {id:"three",name:"其他工具",kind:"mcp",grants:[],toolCount:0}
            ]};
          }
          if(["schedule.create","schedule.run","primary.enqueue","extension.assign","extension.save"].includes(method))sent.push(method);
          return [];
        }
      };
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        exercise(page)
        assert not errors, errors
        print("PASS slash commands, keyboard, IME, paths, code, paste, skills, attachments, draft retention and no sends")
    except Exception:
        print(errors, page.inner_text("body")[-600:], flush=True)
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.environ["UWA_SHOTS"]) / "slash-failure.png", animations="disabled")
        raise
    finally:
        browser.close()
        server.shutdown()
