"""Use a built renderer with local receipts, simulated lost IPC and real IndexedDB."""
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST", "dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740})
    page.set_default_timeout(10000)
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.add_init_script("""if(window === top){
      const profiles = ["Milo","Luna"].map(name=>({id:name,name,agent:"codex",inboxRoot:null}));
      const read = () => JSON.parse(localStorage.requests || "[]");
      window.callbacks = [];
      window.uwa = {
        onAction(){}, workspace:async()=>"/demo",
        open(q,cb){
          const rows=read();
          rows.push(q);localStorage.requests=JSON.stringify(rows);
          callbacks.push(cb);
          return "fixture"+rows.length;
        },
        resume(taskId,seq,cb){
          localStorage.resumed=JSON.stringify([...JSON.parse(localStorage.resumed||"[]"),taskId]);
          queueMicrotask(()=>{
            cb({taskId,seq:1,text:"recovered reply"});
            cb({taskId,seq:2,done:true,state:"completed"});
          });
          return "resume";
        },
        request:async({op,root,method,data})=>{
          if(op==="info")return {root,agents:["codex"]};
          if(op==="service"){
            if(method==="bot.import"||method==="bot.list")return profiles;
            if(method==="primary.ensure"||method==="primary.read")
              return {id:"main-"+data.botId,nodeId:"node",turns:[],messages:[]};
            if(method==="task.request"||method==="task.retireMissing"){
              const original=read().find(q=>q.requestKey===data.requestKey);
              const {requestKey,sessionId,botId,root}=data;
              if(!original||original.botId!==botId||original.sessionId!==sessionId||original.root!==root)
                throw Error("mismatched scope");
              if(method==="task.retireMissing"){
                localStorage.retired=JSON.stringify([...JSON.parse(localStorage.retired||"[]"),requestKey]);
                return {retired:requestKey};
              }
              const task=requestKey===localStorage.received?
                {id:"existing",botId,sessionId,root,origin:"desktop",state:"completed",started:Date.now()}:null;
              return {requestKey,task};
            }
          }
          return [];
        }
      };
    }""")

    def send(text):
        page.fill("#brief", text)
        page.click("#dispatch")

    def lost():
        page.wait_for_selector("#stopDispatch", state="visible")
        page.evaluate("callbacks.splice(0).forEach(cb=>cb(null))")
        page.wait_for_selector("[data-reconcile-request]")

    def retire():
        page.click("[data-reconcile-request]")
        page.click("[data-decision=cancel]")
        count = page.evaluate("JSON.parse(localStorage.retired||'[]').length")
        page.click("[data-reconcile-request]")
        page.click("[data-decision=confirm]")
        page.wait_for_selector("[data-reconcile-request]", state="detached")
        assert page.evaluate("JSON.parse(localStorage.retired).length") == count + 1

    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        page.wait_for_selector("[data-card-id=Milo]")
        page.click("#new")
        page.click("#createGroup")
        for bot in ["Milo","Luna"]:
            page.locator("[aria-label='添加群成员']").select_option(bot)
        page.click("#modal .primary")
        page.fill("#brief","请检查")
        page.eval_on_selector("#brief", "el => el.setSelectionRange(1,1)")
        page.click('.roomMembers button[title="@Luna"]')
        assert page.eval_on_selector("#brief","el=>el.value") == "请@Luna检查"
        assert not page.is_visible("#suggestions")
        page.click('.roomMembers button[title="@Milo"]')
        assert page.eval_on_selector("#brief","el=>el.value") == "请@Luna@Milo检查"
        # Simulate Chromium's extra block before a chip on multiline paste.
        # Keep the system clipboard untouched and verify the draft and caret.
        result = page.eval_on_selector("#brief", """el => {
          el.focus();
          el.setSelectionRange(1,1);
          const data = new DataTransfer();
          data.setData("text/plain", "示例\\r\\n\\r\\n    @Milo\\r\\n");
          el.dispatchEvent(new ClipboardEvent("paste", {clipboardData:data}));
          el.replaceChildren("请示例\\n\\n    @Milo\\n", document.createElement("div"), "@Luna@Milo检查");
          el.dispatchEvent(new InputEvent("input", {inputType:"insertFromPaste"}));
          return [el.value,el.selectionStart,el.querySelectorAll("mark").length,
            localStorage.getItem("uwa.chat.draft:"+el.dataset.context)];
        }""")
        expected = "请示例\n\n    @Milo\n"
        assert result == [expected+"@Luna@Milo检查",len(expected),2,expected+"@Luna@Milo检查"], result
        # Inserting a suggestion in front of a Latin word must still address
        # Luna, without replacing the suffix or forming a new identifier.
        page.fill("#brief","请review")
        page.eval_on_selector("#brief", "el => el.setSelectionRange(1,1)")
        page.keyboard.insert_text("@Lu")
        page.press("#brief","Tab")
        assert page.eval_on_selector("#brief","el=>el.value") == "请@Luna review"
        send("请@未注册成员检查")
        page.click("[data-decision=cancel]")
        assert page.eval_on_selector("#brief","el=>el.value") == "请@未注册成员检查"
        assert page.evaluate("callbacks.length") == 0
        send("@Milo @Luna 检查结构")
        page.click("[data-decision=confirm]")
        page.wait_for_selector("#stopDispatch[aria-label='全部停止']")
        assert page.evaluate("callbacks.length") == 2
        page.evaluate("callbacks.shift()(null)")
        page.wait_for_selector("[data-reconcile-request]")
        assert page.locator("[data-reconcile-request]").inner_text() == "核对 Milo"
        assert page.is_visible("#stopDispatch")
        lost()
        assert page.locator("[data-reconcile-request]").count() == 2
        send("    @Luna\n请@Milo检查结构")
        page.wait_for_selector(".queueEntry[data-state=pending] .queueRecipient:text('Milo')")
        page.click('[data-queue-action=edit]')
        page.fill('.queueEditor',"    @Milo\n请@luna检查结构")
        page.click('[data-queue-action=save-edit]')
        page.click("[data-decision=confirm]")
        page.wait_for_selector(".queueEntry[data-state=pending] .queueRecipient:text('Luna')")
        page.wait_for_selector(".queuePause button:disabled")
        page.evaluate("localStorage.received=JSON.parse(localStorage.requests).find(q=>q.botId==='Milo').requestKey")
        page.reload()
        page.wait_for_selector("#roomLog .msg.reply")
        assert page.locator("#roomLog .msg.user").count() == 1
        assert page.locator("[data-reconcile-request]").inner_text() == "核对 Luna"
        assert page.evaluate("JSON.parse(localStorage.resumed)") == ["existing"]
        retire()
        assert page.evaluate("JSON.parse(localStorage.requests).length") == 2
        page.click(".queuePause button:enabled")
        lost()
        assert page.evaluate("JSON.parse(localStorage.requests).at(-1).botId") == "Luna"
        page.reload()
        retire()
        assert page.evaluate("JSON.parse(localStorage.requests).length") == 3
        page.click("[data-card-id=Milo] .newThread")
        send("独立任务")
        lost()
        page.reload()
        retire()
        send("继续")
        page.wait_for_selector("#stopDispatch",state="visible")
        page.evaluate("callbacks[0]({done:true,state:'completed'})")
        page.wait_for_selector("#sendQueue",state="hidden")
        requests = page.evaluate("JSON.parse(localStorage.requests)")
        assert len(requests) == len(set(q["requestKey"] for q in requests)) == 5
        assert requests[-1]["sessionId"] == requests[-2]["sessionId"]
        assert page.evaluate("JSON.parse(localStorage.retired)") == [q["requestKey"] for q in requests[1:4]]
        assert not errors, errors
        print("PASS room and independent queue recovery, partial receipt, explicit resume, no replay")
    finally:
        browser.close()
        server.shutdown()
