"""Verify production effort controls and queue snapshots in a synthetic Chromium profile."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import re
from pathlib import Path
import shutil
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def run(page):
    trigger = page.locator("#modelBar .effort-trigger")
    menu = page.locator("dialog.effort-menu[open]")
    brief = page.locator("#brief")
    engine = page.locator("#soloEngine")
    kb = page.keyboard

    def choose(level):
        trigger.click()
        menu.locator('[data-effort="%s"]' % level).click()
        expect(trigger).to_have_attribute("data-effort", level)

    def shot(name):
        if os.getenv("UWA_SHOTS"):
            path = Path(os.environ["UWA_SHOTS"])
            path.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=path / ("effort-" + name + ".png"), animations="disabled")

    def fits():
        page.wait_for_function("""()=>{
          const d=document.querySelector("dialog.effort-menu[open]");
          const {x,y,right,bottom}=d.getBoundingClientRect();
          return x>=6 && y>=6 && right<=innerWidth-6 && bottom<=innerHeight-6 &&
            ![d,document.querySelector("#compose")].some(n=>n.scrollWidth>n.clientWidth+1);
        }""")

    def send(text):
        brief.fill(text)
        page.click("#dispatch")
        expect(brief).to_have_js_property("value", "")

    def reached(count):
        page.wait_for_function("n=>calls.length===n", arg=count)
        return page.evaluate("calls.at(-1)")

    def finish():
        page.evaluate("callbacks.shift()({done:true,state:'completed'})")

    add = page.locator("[data-card-id=b0] .newThread")
    add.click()
    expect(trigger).to_have_attribute("data-effort", "")
    brief.focus()
    kb.type("/effort")
    expect(page.locator(".slash-option[aria-selected=true]")).to_have_attribute("data-command", "effort")
    kb.press("Enter")
    expect(brief).to_have_js_property("value", "")
    expect(menu.locator("button")).to_have_count(5)
    fits()
    shot("light")
    kb.press("End")
    kb.press("Enter")
    expect(trigger).to_have_attribute("data-effort", "xhigh")
    assert not page.evaluate("calls.length")
    page.reload()
    expect(trigger).to_have_attribute("data-effort", "xhigh")
    def pick_model(name):
        page.locator("#soloModel summary").click()
        page.get_by_role("button", name=name, exact=True).click()
    pick_model("gpt-6.3-astra")
    choose("max")
    trigger.click()
    expect(menu.locator("button")).to_have_count(7)
    expect(menu).to_contain_text("自动分派子任务")
    fits()
    shot("astra")
    menu.locator('[data-effort="ultra"]').click()
    page.reload()
    expect(trigger).to_have_attribute("data-effort", "ultra")
    pick_model("gpt-5.5")
    expect(trigger).to_have_attribute("data-effort", "")
    expect(trigger).to_contain_text("默认档")
    expect(trigger).to_have_attribute("title", re.compile("已保留超强"))
    trigger.click()
    expect(menu).to_contain_text("原选择 超强 已保留")
    kb.press("Escape")
    pick_model("gpt-6.3-astra")
    expect(trigger).to_have_attribute("data-effort", "ultra")
    choose("xhigh")
    engine.select_option("claude")
    expect(trigger).to_have_attribute("data-effort", "")
    choose("max")
    page.evaluate("document.body.classList.remove('light')")
    page.set_viewport_size({"width": 920, "height": 600})
    trigger.click()
    expect(menu.locator("button")).to_have_count(6)
    expect(menu.locator("[aria-pressed=true]")).to_have_attribute("data-effort", "max")
    fits()
    shot("dark")
    kb.press("Escape")
    expect(menu).to_be_hidden()
    engine.select_option("gemini")
    expect(trigger).to_have_count(0)
    engine.select_option("opencode")
    expect(trigger).to_be_disabled()
    expect(trigger).to_have_text("先选模型")
    page.locator("#soloModel summary").click()
    page.get_by_role("button", name="provider/model", exact=True).click()
    choose("high")
    model=page.locator("#soloModel")
    model.locator("summary").click()
    page.evaluate("window.modelResult=[]")
    model.get_by_role("button",name="刷新模型").click()
    expect(model.locator(".hint")).to_contain_text("当前模型未列出，保留原设置")
    expect(model.locator("summary")).to_have_text("provider/model")
    page.evaluate("window.modelFailure=true")
    model.get_by_role("button",name="刷新模型").click()
    expect(model.locator(".hint")).to_contain_text("模型读取失败")
    expect(model.locator("summary")).to_have_text("provider/model")
    page.evaluate("window.modelFailure=false;window.modelResult=['provider/model']")
    model.get_by_role("button",name="刷新模型").click()
    expect(model.locator(".hint")).to_contain_text("目录已读取")
    kb.press("Escape")
    expect(trigger).to_have_attribute("data-effort","high")
    engine.select_option("claude")
    expect(trigger).to_have_attribute("data-effort", "max")
    engine.select_option("codex")
    expect(trigger).to_have_attribute("data-effort", "xhigh")
    engine.select_option("opencode")
    expect(trigger).to_have_attribute("data-effort", "high")
    send("第一条")
    first = reached(1)
    assert (first["agent"], first["model"], first["effort"]) == ("opencode", "provider/model", "high")
    choose("")
    send("使用默认值")
    choose("medium")
    send("使用中档")
    expect(page.locator(".queueEntry[data-state=pending]")).to_have_count(2)
    choose("low")
    finish()
    assert "effort" not in reached(2)
    finish()
    assert reached(3)["effort"] == "medium"
    finish()
    expect(page.locator("#sendQueue")).to_be_hidden()
    page.reload()
    expect(trigger).to_have_attribute("data-effort", "low")
    add.click()
    expect(trigger).to_have_attribute("data-effort", "")
    page.click("#new")
    page.click("#createGroup")
    for name in ("b0", "b1"):
        page.locator("[aria-label='添加群成员']").select_option(name)
    page.click("#modal .primary")
    config = page.locator(".member-config select")
    expect(config).to_be_visible()
    choose("high")
    config.select_option(label="Luna")
    expect(trigger).to_have_attribute("data-effort", "")
    choose("low")
    config.select_option(label="Milo")
    expect(trigger).to_have_attribute("data-effort", "high")
    brief.fill("@Milo @Luna 检查任务")
    page.click("#dispatch")
    page.click("[data-decision=confirm]")
    reached(2)
    assert page.evaluate("Object.fromEntries(calls.map(q=>[q.botId,q.effort]))") == {"b0": "high", "b1": "low"}
    finish()
    finish()
    expect(page.locator("#sendQueue")).to_be_hidden()
    page.click("#new")
    page.click("#createGroup")
    for name in ("b0", "b1"):
        page.locator("[aria-label='添加群成员']").select_option(name)
    page.locator("[aria-label='群模式']").select_option("parallel")
    page.click("#modal .primary")
    team = page.locator(".role .effort-trigger")
    expect(team).to_have_count(2)
    team.first.click()
    menu.locator("[data-effort=medium]").click()
    expect(team.first).to_have_attribute("data-effort", "medium")
    expect(team.last).to_have_attribute("data-effort", "")
    page.reload()
    expect(team.first).to_have_attribute("data-effort", "medium")
    add.click()
    choose("high")
    send("引擎认证拒绝")
    reached(1)
    send("保留下一条")
    page.evaluate("""callbacks.shift()({done:true,state:"failed",error:JSON.stringify({type:"error",error:{code:"invalid_api_key"}})})""")
    expect(page.locator(".engine-failure-hint")).to_contain_text("认证失败")
    expect(page.locator(".queueEntry[data-state=pending]")).to_have_count(1)
    assert page.evaluate("calls.length===1"), "A failed execution must not auto-send the next entry"
    expect(trigger).to_have_attribute("data-effort","high")
    assert page.evaluate("[...document.querySelectorAll('.role')].every(n=>n.scrollWidth<=n.clientWidth+1)")


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST", "dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740}, color_scheme="light", reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(9000)
    page.add_init_script("""if(window===top) {
      const bots=["Milo","Luna"].map((name,i)=>({name,id:"b"+i,agent:"codex",color:i,avatar:i,inboxRoot:null}));
      window.calls=[];window.callbacks=[];window.modelResult=["provider/model"];window.modelFailure=false;
      window.uwa={
        workspace:async()=>"/demo",onAction(){},
        open(q,cb){calls.push(q);callbacks.push(cb);return "fixture"+calls.length},
        async request({op,method,root,data}){
          if(op==="info")return {root,agents:["codex","claude","gemini","opencode"]};
          if(op==="opencodeModels"){if(modelFailure)throw Error("fixture timeout");return modelResult;}
          if(method==="bot.import" || method==="bot.list")return bots;
          if(method==="primary.ensure"||method==="primary.read")
            return {id:data.root+"-"+data.botId,nodeId:"node",messages:[],turns:[]};
          return [];
        }
      };
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        run(page)
        assert not errors, errors
        print("PASS /effort, keyboard, per-engine draft reload, OpenCode model gate, queue snapshots and independent room members")
    except Exception:
        print(errors, page.inner_text("body")[-700:], flush=True)
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.environ["UWA_SHOTS"]) / "effort-failure.png", animations="disabled")
        raise
    finally:
        browser.close()
        server.shutdown()
