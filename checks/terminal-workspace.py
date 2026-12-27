"""Production app with isolated synthetic terminal channels, no shell or SSH."""
import os
import shutil
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class Silent(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def shot(page, name):
    if os.getenv("UWA_TERM_SHOTS"):
        page.screenshot(path=os.path.join(os.environ["UWA_TERM_SHOTS"], "terminal-"+name+".png"),
                        animations="disabled")


def check(page):
    def until(predicate):
        deadline=time.monotonic()+8
        while not page.evaluate(predicate):
            assert time.monotonic()<deadline,predicate
            page.wait_for_timeout(30)

    page.wait_for_selector("[data-card-id=b0]")
    page.evaluate("document.querySelector('#shell').click()")
    panes=page.locator(".term-pane")
    first=panes.first
    expect(panes).to_have_count(1)
    expect(first.locator(".term-state")).to_have_text("运行中")
    assert page.evaluate("channels.length===1 && channels[0].q.root==='/demo' && !channels[0].q.agent")

    def write(index, data):
        page.evaluate("([i,d])=>channels[i].write(d)", [index,data])

    def fit():
        assert page.locator(".term-workspace").evaluate("el=>el.scrollHeight<=el.clientHeight+1")
        for node in page.locator(".term-head,.term-find:visible").all():
            assert node.evaluate("el=>el.scrollWidth<=el.clientWidth+1"),node.inner_text()
        for node in page.locator(".term-host").all():
            dims=node.evaluate("""el=>{
              const x=el.querySelector('.xterm-screen').getBoundingClientRect(),y=el.getBoundingClientRect();
              return [x.width,x.height,y.width,y.height,x.right-y.right,x.bottom-y.bottom];
            }""")
            assert dims[0]>40 and dims[1]>10 and dims[-1]<=1 and dims[-2]<=1,dims

    write(0,"\x1b[32m~/demo\x1b[0m  \x1b[36mmain\x1b[0m\r\n"
            "$ npm run dev\r\n\r\n  VITE   ready in 164 ms\r\n\r\n"
            "  \x1b[32m➜\x1b[0m  Local:   \x1b[36mhttp://local")
    expect(first.locator(".term-address")).to_be_hidden()
    write(0,"host:5173/\x1b[0m\r\n  ➜  press h + enter to show help\r\n")
    expect(first.locator(".term-address")).to_have_text(":5173")
    assert not page.evaluate("previews.length")
    fit()
    shot(page,"single")
    first.locator(".term-address").click()
    until("previews.some(q=>q.op==='go')")
    url=page.evaluate("previews.find(q=>q.op==='go').url")
    assert url.rstrip("/") in ("http://localhost:5173","http://127.0.0.1:5173"),url
    page.locator(".tabItem").last.locator(".tab-close").click()
    expect(first).to_be_visible()
    first.get_by_role("button",name="左右拆分").click()
    expect(panes).to_have_count(2)
    second=panes.nth(1)
    write(1,"\x1b[32m~/demo\x1b[0m  \x1b[36mmain\x1b[0m\r\n$ npm run test\r\n"
            "\x1b[32m✓\x1b[0m profile is cached\r\n\x1b[32m✓\x1b[0m Profile loads offline\r\n"
            "\x1b[32m✓\x1b[0m profile handles empty rows\r\n\r\n3 tests passed\r\n$ ")
    expect(second.locator(".term-address")).to_be_hidden()
    second.get_by_role("button",name="重命名面板").click()
    second.locator(".term-rename").fill("单元测试")
    page.keyboard.press("Enter")
    expect(second.locator(".term-name")).to_have_text("单元测试")
    second.locator(".term-name").dblclick()
    second.locator(".term-rename").fill("放弃编辑")
    page.keyboard.press("Escape")
    expect(second.locator(".term-name")).to_have_text("单元测试")
    page.keyboard.press("Control+Shift+f")
    query=second.locator(".term-query")
    expect(query).to_be_focused()
    query.fill("profile")
    count=second.locator(".term-matches")
    expect(count).to_have_text("1/3")
    page.keyboard.press("Enter")
    expect(count).to_have_text("2/3")
    page.keyboard.press("Shift+Enter")
    expect(count).to_have_text("1/3")
    second.get_by_role("button",name="区分大小写").click()
    expect(count).to_have_text("1/2")
    fit()
    shot(page,"search")
    query.fill("no such task")
    expect(count).to_have_text("无结果")
    page.keyboard.press("Escape")
    expect(query).to_be_hidden()
    assert not page.evaluate("channels.some(c=>c.inputs.length)")
    page.keyboard.type("one")
    first.locator(".term-name").click()
    page.keyboard.type("two")
    until("channels[0].inputs.join('')==='two' && channels[1].inputs.join('')==='one'")
    grip=page.locator(".term-grip").first
    box=grip.bounding_box()
    width=first.bounding_box()["width"]
    x=box["x"]+3
    y=box["y"]+30
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+58,y,steps=8)
    page.mouse.up()
    until("document.querySelector('.term-pane').clientWidth>"+str(width+30))
    grip.focus()
    page.keyboard.press("ArrowLeft")
    assert 50<int(grip.get_attribute("aria-valuenow"))<60
    grip.dblclick()
    expect(grip).to_have_attribute("aria-valuenow","50")
    second.get_by_role("button",name="上下拆分").click()
    expect(panes).to_have_count(3)
    third=panes.nth(2)
    write(2,"\x1b[32m~/demo\x1b[0m  \x1b[36mmain\x1b[0m\r\n$ git status --short\r\n"
            " \x1b[33mM\x1b[0m src/app.js\r\n \x1b[33mM\x1b[0m src/profile.js\r\n$ ")
    expect(page.locator(".term-selected")).to_have_count(1)
    until("channels[0].sizes.length && channels[1].sizes.length")
    fit()
    shot(page,"split")
    page.emulate_media(color_scheme="dark",reduced_motion="reduce")
    page.set_viewport_size({"width":945,"height":620})
    page.wait_for_timeout(200)
    fit()
    assert third.bounding_box()["height"]>170
    shot(page,"dark")
    third.locator(".term-close").click()
    page.click("[data-decision=cancel]")
    expect(panes).to_have_count(3)
    assert not page.evaluate("channels[2].closed")
    third.locator(".term-close").click()
    page.click("[data-decision=confirm]")
    expect(panes).to_have_count(2)
    assert page.evaluate("channels[2].closed===1")
    write(2,"PRIVATE-STALE")
    write(1,"\r\n[进程退出 0]")
    write(1,None)
    expect(second.locator(".term-state")).to_have_text("已退出")
    expect(second.locator(".term-restart")).to_be_visible()
    shot(page,"exit")
    second.locator(".term-restart").click()
    assert page.evaluate("channels.length===4 && channels[3].inputs.length===0")
    write(1,"PRIVATE-OLD")
    write(1,None)
    expect(second.locator(".term-state")).to_have_text("运行中")
    expect(second.locator(".term-name")).to_have_text("单元测试")
    write(3,"http://external.example:3000/ http://localhost:12@example.com/\r\n"
            "http://localhost:65536/ PRIVATE-MARKER\r\n")
    page.wait_for_timeout(300)
    expect(second.locator(".term-address")).to_be_hidden()
    write(3,"127.0.0.1:8080")
    expect(second.locator(".term-address")).to_have_text(":8080")
    assert "PRIVATE-OLD" not in second.inner_text()
    assert not page.evaluate("JSON.stringify(localStorage).includes('PRIVATE-')")
    page.set_viewport_size({"width":430,"height":530})
    page.wait_for_timeout(180)
    fit()
    shot(page,"compact")
    page.set_viewport_size({"width":1200,"height":760})
    write(3,None)
    second.locator(".term-close").click()
    expect(panes).to_have_count(1)
    assert page.locator(".term-grip").count()==0
    page.locator(".tabItem").last.locator(".tab-close").click()
    page.click("[data-decision=confirm]")
    expect(panes).to_have_count(0)
    assert page.evaluate("channels.map(c=>c.closed)")==[1,0,1,0]
    page.reload()
    page.wait_for_selector("[data-card-id=b0]")
    assert not page.evaluate("channels.length")


with ThreadingHTTPServer(("127.0.0.1",0),partial(Silent,directory=os.getenv("UWA_DIST","dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever,daemon=True).start()
    browser=p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page=browser.new_page(viewport={"width":1280,"height":800},color_scheme="light")
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.set_default_timeout(13000)
    page.add_init_script("""if(window===top) {
      window.channels=[];window.previews=[];
      window.uwa={
        workspace:async()=>"/demo",onAction(){},
        open(q,write){return channels.push({q,write,sizes:[],inputs:[],closed:0})-1;},
        send(i,data){if(data.input)channels[i].inputs.push(data.input);else channels[i].sizes.push(data);},
        close(i){channels[i].closed++;},
        preview:{onState(){},async request(q){
          previews.push(q);
          if(q.op==="create") return {phone:{width:390,height:844},tablet:{width:768,height:1024},laptop:{width:1280,height:800}};
        }},
        async request({op,method,root,data}){
          if(op==="info")return {root,agents:["codex"],head:"abc"};
          if(method==="bot.import"||method==="bot.list")return [{name:"Milo",id:"b0",agent:"codex",avatar:1,color:1}];
          if(method==="primary.ensure"||method==="primary.read")return {id:"primary",nodeId:"node",messages:[],turns:[]};
          return [];
        }
      };
    }""")
    try:
        page.goto("http://127.0.0.1:%d/"%server.server_port)
        check(page)
        assert not errors,errors
        print("PASS terminal splits, sizing, keyboard, search, loopback preview, exit, restart, closure and isolation")
    except Exception:
        print("Errors",errors)
        shot(page,"failure")
        raise
    finally:
        browser.close()
        server.shutdown()
