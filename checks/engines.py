"""No network, real renderer and synthetic engine transport."""
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright, expect


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory="dist")) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    url = "http://127.0.0.1:%d/" % server.server_port
    errors = []
    page = browser.new_page(viewport={"width": 1152, "height": 768}, color_scheme="light")
    page.set_default_timeout(6000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""if(window===top) {
      const profiles = location.search ? [] : [{id:'milo',name:'Milo',agent:'codex',avatar:0,color:0}];
      const path='C:\\\\Users\\\\测试用户\\\\.uwa\\\\bin\\\\opencode.exe';
      window.calls=[];window.agents=[];window.fail=true;
      window.uwa={onAction(){},workspace:async()=>'/demo',open(){throw Error("should not send")},
        request:async q=>{
          const {op,method,data,agent}=q;
          if(op==='info')return {root:'/demo',agents:[...agents]};
          if(op==='opencodeModels')return ['test/model'];
          if(op==='service'){
            if(method==="bot.list"||method==="bot.import")return profiles;
            if(method==="bot.create"){profiles.push(data);return data;}
            if(method==="primary.ensure"||method==="primary.read")
              return {id:"main-"+data.botId,nodeId:"node",messages:[],turns:[]};
          }
          if(!op.startsWith("engine."))return [];
          calls.push(q);
          const installed=agents.includes(agent);
          const row={agent,path:installed?path:null,source:installed?(agent==="opencode"?"uwa":"npm"):"missing",
            version:installed?(window.version||"1.8.3"):null};
          if(op==='engine.inspect')return row;
          if(op==='engine.check')return {...row,ticket:'token',destination:path,latest:installed?'1.10.1':'1.8.3',
            downloadBytes:79000000,installedBytes:213000000};
          if(op==='engine.apply'){
            if(!q.confirm || q.ticket!=="token")throw Error("missing confirmation");
            window.index=0;return {job:agent};
          }
          if(op==='engine.progress'){
            if(fail){fail=false;return {done:true,error:'连接中断，请重试'}}
            if(!index++)return {stage:"download",received:40000000,total:79000000};
            if(installed)window.version="1.10.1";
            else agents.push(agent);
            return {done:true,result:{agent,path,version:window.version||"1.8.3",source:"uwa"}};
          }
          throw Error(op);
        }
      }
    }""")

    def shot(name):
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_SHOTS"], "engines-" + name + ".png"), animations="disabled")

    def click(selector):
        page.locator(selector).first.click()

    def verify_fit(selector):
        for element in page.locator(selector).all():
            assert element.evaluate("""el=> {
              const r=el.getBoundingClientRect();
              return el.scrollWidth<=el.clientWidth+1&&r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1;
            }"""), element.inner_text()

    def complete():
        expect(page.locator(".engine-review progress")).to_be_visible()
        expect(page.locator(".engine-review .primary")).to_have_text("完成")
        click(".engine-review .primary")

    try:
        page.goto(url)
        page.wait_for_selector(".primary-thread button")
        click("#new")
        click("#createBot")
        page.fill("#field-name", "新朋友")
        select = page.locator("#fields select[name=engine]")
        select.press("Enter")
        page.wait_for_selector(".engine-menu .engine-download")
        assert not page.evaluate("calls.length")
        verify_fit(".engine-menu,.engine-option")
        shot("menu-light")
        click(".engine-menu .engine-download")
        expect(page.locator(".engine-review")).to_contain_text("75.3 MB")
        shot("confirm")
        click(".engine-review .engine-actions button:first-child")
        assert not page.evaluate("calls.some(q=>q.op==='engine.apply')")
        expect(page.locator("#field-name")).to_have_value("新朋友")
        click("#fields .engine-download")
        click(".engine-review .primary")
        expect(page.locator(".engine-notice")).to_contain_text("连接中断")
        click(".engine-review .primary")
        expect(page.locator(".engine-review .primary")).to_have_text("下载并安装")
        click(".engine-review .primary")
        complete()
        expect(select).to_have_value("opencode")
        expect(page.locator("#field-name")).to_have_value("新朋友")
        click("#modal .primary")
        expect(page.locator("#modelBar .harness select")).to_have_value("opencode")
        click("#modelBar summary")
        page.get_by_role("button", name="test/model",exact=True).click()
        page.fill("#brief", "先保留这条草稿")
        click("#settings")
        click("[aria-controls=engine-settings]")
        page.wait_for_selector("#engine-settings .engine-line:has-text('1.8.3')")
        expect(page.locator("#engine-settings .engine-account")).to_have_text("账号状态未核实 · 模型权限未确认")
        expect(page.locator("#engine-settings .engine-line:has-text('Codex')")).to_contain_text("未安装")
        assert not page.evaluate("calls.some(q=>q.op.includes('auth')||q.op.includes('login'))")
        assert page.evaluate("calls.filter(q=>q.op==='engine.check').length") == 3
        click(".engine-check")
        page.wait_for_selector("[aria-label='更新 OpenCode']")
        shot("manage-light")
        verify_fit("dialog.preferences,.preferences nav,#engine-settings,.engine-line")
        click("[aria-label='更新 OpenCode']")
        click(".engine-review .primary")
        complete()
        expect(page.locator("#engine-settings")).to_contain_text("1.10.1")
        page.set_viewport_size({"width": 500, "height": 610})
        page.evaluate("document.body.classList.remove('light')")
        verify_fit("dialog.preferences,.preferences nav,#engine-settings,.engine-line")
        shot("manage-dark")
        page.keyboard.press("Escape")
        expect(page.locator("#brief")).to_have_js_property("value","先保留这条草稿")
        page.set_viewport_size({"width": 920, "height": 630})
        page.reload()
        click("[data-card-id=milo] .primary-thread button")
        page.fill("#brief","先保留草稿")
        expect(page.locator("#dispatch")).to_be_disabled()
        click("#modelBar .engine-download")
        page.evaluate("window.fail=false")
        click(".engine-review .primary")
        complete()
        expect(page.locator("#modelBar .harness select")).to_have_value("opencode")
        expect(page.locator("#dispatch")).to_be_enabled()
        expect(page.locator("#brief")).to_have_js_property("value","先保留草稿")
        page.evaluate("localStorage.clear()")
        page.goto(url + "/?first")
        page.wait_for_selector(".welcome-actions")
        shot("welcome")
        click(".welcome-actions .primary")
        page.wait_for_selector("#fields .engine-download")
        expect(select).to_have_value("auto")
        assert not page.evaluate("calls.length")
        page.evaluate("window.fail=false")
        click("#fields .engine-download")
        click(".engine-review .primary")
        complete()
        expect(select).to_have_value("opencode")
        click("#modal .primary")
        expect(page.locator("#modelBar .harness select")).to_have_value("opencode")
        shot("newcomer")
        assert not errors, errors
        print("PASS engine menu, no implicit downloads, retry, install, model list, source-aware update and chat draft")
    except Exception:
        print(errors)
        shot("failure")
        raise
    finally:
        browser.close()
        server.shutdown()
