"""Run against the built desktop UI, using only in-memory project fixtures."""
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory="dist")) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1180, "height": 740}, color_scheme="light")
    page.set_default_timeout(8000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.add_init_script("""if (window === top) {
      localStorage.projects ||= JSON.stringify(["/src/atlas", "/src/orbit", "/src/zen"].map(root=>({root})));
      const bots=[{name:"Milo",id:"milo",agent:"codex",color:0,avatar:0,inboxRoot:null}];
      window.reads=[]; window.terminals=[]; window.connections=[]; window.serverOps=[];
      window.uwa={
        mac:localStorage.mac==="true",
        onAction(){}, send(){}, close(){throw Error("Unexpected terminal close")},
        open(q){terminals.push(q.root);return terminals.length},
        async request({op,method,data,root}){
          if (op.startsWith("remoteServer")) {serverOps.push(op);return {state:"setup"}}
          if (op==="info"){
            connections.push(root);
            if (window.offline===root) throw Error("项目暂不可用");
            if (window.waitFor===root) await new Promise(resolve=>{
              window.release=resolve; document.body.dataset.waiting=root;
            });
            return {root,agents:["codex"],head:"abc"};
          }
          if (method==="bot.import"||method==="bot.list") return bots;
          if (method==="primary.ensure"||method==="primary.read")
            return {id:data.root+"-milo",nodeId:"local",messages:[],turns:[]};
          if (op==="list") return [["note.txt",false]];
          if (op==="read") {reads.push(root);return {body:root,version:"v1"}}
          return [];
        }
      };
    }""")
    page.goto(f"http://127.0.0.1:{server.server_port}")
    projects = page.locator("#projects .workspace-open")
    brief = page.locator("#brief")
    add = page.locator("[data-card-id=milo] .newThread")
    next_key = "Control+Shift+ArrowRight"
    prev_key = "Control+Shift+ArrowLeft"

    def selected(name):
        expect(page.locator("#projectName")).to_have_text(name)
        expect(page.locator('#projects [aria-current=true] u')).to_contain_text(name)
        assert projects.evaluate_all("items=>items.map(b=>b.querySelector('u').firstChild.textContent)") == ["atlas","orbit","zen"]
        assert page.evaluate("JSON.parse(localStorage.projects)[0].root") == "/src/" + name

    def menu():
        if not page.locator("#project-menu").evaluate("el=>el.open"):
            page.click("#project-menu summary")

    def check_layout(label):
        assert page.evaluate("""() => {
          const nav=document.querySelector(".sidebar-nav"), side=document.querySelector("#botSidebar");
          const r=nav.getBoundingClientRect();
          return r.left>=0 && r.right<=side.getBoundingClientRect().right &&
            r.top>=document.querySelector(".window-chrome").getBoundingClientRect().bottom &&
            r.bottom<=document.querySelector(".sidebar-heading").getBoundingClientRect().top &&
            nav.scrollWidth<=nav.clientWidth && document.body.scrollWidth<=innerWidth;
        }""")
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.environ["UWA_SHOTS"]) / f"switch-{label}.png")

    selected("atlas")
    add.click()
    brief.fill("atlas draft")
    brief.press("End")
    page.keyboard.press(prev_key)
    assert page.evaluate("getSelection().toString()") == "draft"
    check_layout("desktop")
    page.locator("#project-menu summary").focus()
    assert page.evaluate("""() => [ {repeat:true}, {isComposing:true} ].every(extra =>
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{
        key:'ArrowRight',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true,...extra
      })))""")
    assert page.evaluate("connections") == ["/src/atlas"]
    for name in ("orbit", "zen", "atlas"):
        page.keyboard.press(next_key)
        selected(name)
    page.keyboard.press(prev_key)
    selected("zen")
    add.click()
    expect(brief).to_have_js_property("value", "")
    brief.fill("zen draft")
    menu()
    projects.first.click()
    selected("atlas")
    expect(brief).to_have_js_property("value", "atlas draft")
    page.click("#side")
    page.click("#tree button")
    expect(page.locator(".ace_editor")).to_be_visible()
    page.keyboard.type("unsaved")
    expect(page.locator(".tabItem.current")).to_contain_text("●")
    menu()
    projects.nth(1).click()
    selected("orbit")
    page.click("#shell")
    expect(page.locator(".terminal .xterm")).to_be_visible()
    menu()
    projects.first.click()
    selected("atlas")
    expect(page.locator(".ace_editor")).to_be_visible()
    expect(page.locator(".ace_line").first).to_contain_text("unsaved")
    assert page.evaluate("reads") == ["/src/atlas"]
    menu()
    projects.nth(1).click()
    selected("orbit")
    expect(page.locator(".terminal .xterm")).to_be_visible()
    assert page.evaluate("terminals") == ["/src/orbit"]
    page.keyboard.press("Control+Shift+p")
    search = page.locator(".command-query input")
    search.fill("zen")
    search.press("Enter")
    selected("zen")
    expect(brief).to_have_js_property("value", "zen draft")
    page.evaluate("window.offline='/src/orbit'")
    menu()
    projects.nth(1).click()
    expect(page.locator("#toast")).to_contain_text("项目暂不可用")
    selected("zen")
    page.evaluate("window.offline=null;window.waitFor='/src/orbit'")
    menu()
    projects.nth(1).click()
    expect(page.locator("body")).to_have_attribute("data-waiting", "/src/orbit")
    expect(projects.nth(1)).to_have_attribute("aria-busy", "true")
    menu()
    projects.last.click()
    expect(page.locator("#projects [aria-busy]")).to_have_count(0)
    page.evaluate("release();delete document.body.dataset.waiting")
    selected("zen")
    menu()
    projects.nth(1).click()
    expect(page.locator("body")).to_have_attribute("data-waiting", "/src/orbit")
    menu()
    projects.first.click()
    selected("atlas")
    page.evaluate("release()")
    page.locator(".tabItem .tab-open").first.click()
    expect(brief).to_have_js_property("value", "atlas draft")
    selected("atlas")
    assert "连接已取消或替换" not in page.locator("#toast").inner_text()
    page.emulate_media(color_scheme="dark")
    page.set_viewport_size({"width": 420, "height": 640})
    if page.locator("#botSidebar").is_hidden():
        page.click("#collapse")
    check_layout("narrow")
    menu()
    projects.last.click()
    selected("zen")
    expect(page.locator("#botSidebar")).to_be_hidden()
    expect(brief).to_have_js_property("value", "zen draft")
    # Same Bot and activity IDs, distinct local primary IDs. Seed the cache as
    # it would look after a restart, without opening any additional workspace.
    page.set_viewport_size({"width": 1180, "height": 820})
    page.evaluate("""async () => {
      const db=await new Promise(resolve=>{
        const request=indexedDB.open("orbit-team");
        request.onsuccess=()=>resolve(request.result);
      });
      await new Promise(resolve=>{
        const tx=db.transaction("tasks","readwrite"), table=tx.objectStore("tasks");
        for(const name of ["zen","atlas"]){
          const load=table.get("/src/"+name+"-milo");
          load.onsuccess=()=>{
            const g=load.result;
            g.activities=[{id:"same", title:"核对发布版本",state:name==="zen"?"open":"waiting",note:name,updated:12}];
            g.bots[0].log=[{kind:"user",time:1,body:name+" 发布",activityIds:["same"]}];
            table.put(g);
          };
        }
        tx.oncomplete=resolve;
      });
      db.close();
    }""")
    page.reload()
    if page.locator("#botSidebar").is_hidden():
        page.click("#collapse")
    activities=page.locator("[data-card-id=milo] .activity-open")
    expect(activities).to_have_count(2)
    expect(page.locator("[data-card-id=milo]")).to_have_count(1)
    assert page.evaluate("connections")==["/src/zen"]
    expect(activities.first).to_contain_text("/src/atlas")
    assert activities.first.locator(".activity-state").evaluate("e=>e.scrollWidth<=e.clientWidth")
    activities.first.click()
    expect(page.locator(".activity-goal")).to_contain_text("atlas 发布")
    assert page.evaluate("connections")==["/src/zen","/src/atlas"]
    page.fill("#brief","atlas activity draft")
    activities.filter(has_text="/src/zen").click()
    expect(page.locator(".activity-goal")).to_contain_text("zen 发布")
    expect(brief).to_have_js_property("value","")
    activities.filter(has_text="/src/atlas").click()
    expect(brief).to_have_js_property("value","atlas activity draft")
    page.locator("[data-card-id=milo] .botName").click()
    expect(page.locator(".primary-thread.selected-thread")).to_be_visible()
    # Check the macOS modifier and a same-path SSH project without a real host.
    page.evaluate("""() => {
      localStorage.projects=JSON.stringify([{root:"/src/zen"},{root:"/src/zen",target:"buildbox"}]);
      localStorage.mac="true";
    }""")
    page.set_viewport_size({"width": 1180, "height": 740})
    page.reload()
    page.locator(".threadLine",has_text="zen draft").locator(".thread").click()
    expect(brief).to_have_js_property("value", "zen draft")
    expect(projects).to_have_count(2)
    expect(projects.last).to_contain_text("buildbox")
    page.locator("#project-menu summary").focus()
    page.keyboard.press("Meta+Shift+ArrowRight")
    expect(projects.last).to_have_attribute("aria-current", "true")
    expect(brief).to_be_hidden()
    assert page.evaluate("serverOps") == ["remoteServerStatus"]
    page.keyboard.press("Meta+Shift+ArrowLeft")
    expect(brief).to_have_js_property("value", "zen draft")
    assert not errors, errors
    browser.close()
    server.shutdown()
    print("PASS project switching, shortcuts, drafts, editor, terminal, errors, layout")
