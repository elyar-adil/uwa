from playwright.sync_api import sync_playwright
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
import shutil
import os


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(
    ("127.0.0.1", 0), partial(Handler, directory="dist")
) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    b = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    t = b.new_page(
        color_scheme=os.getenv("THEME", "light"),
        viewport={"width": 1280, "height": 810},
    )
    errors = []
    t.on("pageerror", lambda e: errors.append(e))
    t.set_default_timeout(3200)
    t.add_init_script(
        """if(window===top){const profiles=[];window.uwa={onAction(){},workspace:async()=>'/home/test/.uwa/workspace',mac:true,pick:async()=>{return '/demo'},open(q,cb){setTimeout(()=>{cb({text:'ok'});cb({done:true})},60)},request:async({op,root,method,data})=>{if(op==='info')return {root,agents:['claude','codex']};if(op==='service'){if(method==='bot.create'){profiles.push(data);return data;}if(method==='bot.import'||method==='bot.list')return profiles;if(method==='primary.ensure'||method==='primary.read')return {id:'main-'+data.botId,nodeId:'node',turns:[],messages:[]};}return [];}}}"""
    )
    t.goto("http://127.0.0.1:%d/" % server.server_port)
    t.wait_for_selector("#start")
    t.click("#new")
    t.click("#createBot")

    t.click("#modal .primary")
    t.wait_for_selector("#modelBar .harness select")

    t.evaluate(
        """()=>{window.callbacks=[];window.closedIds=[];uwa.open=(q,cb)=>callbacks.push(cb);uwa.close=id=>closedIds.push(id)}"""
    )
    for i in range(12):
        t.fill("#brief", f"第 {i+1} 轮 · 如何验证时间轴交互？")
        t.click("#dispatch")
        t.wait_for_selector("#stopDispatch",state="visible")
        assert t.evaluate("callbacks.length") == i + 1
        t.evaluate(
            "text=>callbacks.at(-1)({text})",
            "通过不同高度的消息验证滚动条与时间轴同步。\n" * (i % 5 + 1),
        )
        if i != 11:
            t.evaluate("callbacks.at(-1)({done:true})")
            t.wait_for_selector("#stopDispatch",state="hidden")
    t.wait_for_timeout(300)
    t.evaluate(
        """()=>{window.log=document.querySelector('.log');window.rail=document.querySelector('.morphRail');window.thumb=rail.querySelector('.morphThumb')}"""
    )
    assert t.locator(".morphRail").count() == 1
    assert t.locator(".morphTick").count() == 12
    print(
        "geometry",
        t.evaluate(
            "[log.scrollHeight,log.scrollTop,log.clientHeight,rail.clientHeight]"
        ),
    )
    assert t.evaluate("log.scrollHeight-log.scrollTop-log.clientHeight<2")
    r = t.locator(".morphRail").bounding_box()
    x = r["x"] + 30
    y = r["y"]
    h = r["height"]
    lengths = []
    for frac in [0, 0.12, 0.47, 0.8, 1]:
        t.evaluate("p=>log.scrollTop=(log.scrollHeight-log.clientHeight)*p", frac)
        t.wait_for_timeout(40)
        lengths.append(t.evaluate("parseFloat(getComputedStyle(thumb).height)"))
    print("lengths", lengths)
    assert max(lengths) == min(lengths) > 0
    t.mouse.move(x, y + h * 0.56)
    t.wait_for_timeout(240)
    print(t.inner_text(".morphItem.current"), t.inner_text(".morphCount"))
    assert t.inner_text(".morphItem.current").startswith("第 7 轮")
    if os.getenv("SCREENSHOT"):
        t.screenshot(path=os.environ["SCREENSHOT"])
    assert t.evaluate("rail.style.getPropertyValue('--open')==='1'")
    t.mouse.down()
    for p in [0.2, 0.8, 0.55]:
        t.mouse.move(x, y + h * p)
        assert t.evaluate(
            "p=>Math.abs(log.scrollTop-(p*log.scrollHeight-log.clientHeight/2))<6", p
        )
    t.mouse.up()
    t.mouse.move(500, 400)
    t.wait_for_timeout(220)
    reverse = t.evaluate(
        """async()=>{let out=[];for(const type of ['pointerenter','pointerleave','pointerenter','pointerleave']){
 rail.dispatchEvent(new PointerEvent(type,{clientY:200}));await new Promise(requestAnimationFrame);out.push(+rail.style.getPropertyValue('--open'))}return out}"""
    )
    print(reverse)
    assert (
        0 < reverse[0] < 1
        and reverse[1] <= reverse[0]
        and reverse[2] > reverse[1]
        and reverse[3] <= reverse[2]
    )
    t.wait_for_timeout(250)
    pos = t.evaluate("log.scrollTop")
    t.evaluate("callbacks.at(-1)({text:'新增内容'.repeat(500)})")
    t.wait_for_timeout(320)
    assert abs(t.evaluate("log.scrollTop") - pos) < 2
    t.evaluate("log.scrollTop=log.scrollHeight")
    t.wait_for_timeout(50)
    t.evaluate("callbacks.at(-1)({text:'新增内容'.repeat(500)})")
    t.wait_for_timeout(320)
    assert t.evaluate("log.scrollHeight-log.scrollTop-log.clientHeight<2")
    t.set_viewport_size({"width": 980, "height": 650})
    t.wait_for_timeout(250)
    print(
        "resize",
        t.evaluate(
            "[log.scrollHeight-log.scrollTop-log.clientHeight,rail.clientHeight]"
        ),
    )
    t.evaluate("log.lastElementChild.style.paddingBottom='440px'")
    t.wait_for_timeout(150)
    assert t.evaluate("log.scrollHeight-log.scrollTop-log.clientHeight<2")
    t.evaluate("log.prepend(log.querySelector('.user').cloneNode(true))")
    t.wait_for_timeout(100)
    assert t.locator(".morphTick").count() == 13
    t.evaluate("callbacks.at(-1)({done:true})")
    t.wait_for_timeout(100)
    assert t.locator(".morphTick").count() == 12
    assert t.evaluate(
        "()=>{const l=document.querySelector('.log');return l.scrollHeight-l.clientHeight-l.scrollTop<2}"
    )
    t.locator(".morphRail").focus()
    t.keyboard.press("Home")
    assert t.evaluate("document.querySelector('.log').scrollTop===0")
    t.keyboard.press("End")
    assert t.evaluate(
        "()=>{const l=document.querySelector('.log');return l.scrollHeight-l.clientHeight-l.scrollTop<2}"
    )
    assert not errors, errors
    print("passed")
    server.shutdown()
