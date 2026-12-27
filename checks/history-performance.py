"""Production UI, 1000 IndexedDB conversations plus paged service replies and receipts."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from threading import Thread
import os
import shutil
from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST","dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser=p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page=browser.new_page(viewport={"width":1160,"height":740})
    errors=[]
    page.on("pageerror",lambda e: errors.append(str(e)))
    page.set_default_timeout(10000)
    page.add_init_script("""if(window===top){
      const person={id:"one",agent:"codex",name:"Milo",avatar:0,color:0,inboxRoot:null};
      window.reads=[];
      const turns=Array.from({length:153},(_,i)=>({
        id:"turn-"+i,body:"检查任务 "+i,started:i*3,updated:i*3+1,state:"completed",
        result:i===3?"端口验证已完成":"结果编号 "+i,origin:i%2?"schedule":"cli"
      }));
      window.uwa={onAction(){},workspace:async()=>"/test",request:async({op,method,data})=>{
        if(op==="info")return {root:"/test",agents:["codex"]};
        if(op==="fileIndex")return {files:[]};
        if(method==="bot.import"||method==="bot.list")return [person];
        if(method==="primary.ensure")return {id:"main",nodeId:"test"};
        if(method==="primary.read"){
          reads.push(data);
          const end=data.before?Number(data.before.turns):turns.length;
          const start=Math.max(0,end-(data.limit||turns.length));
          return {id:"main",nodeId:"test",turns:turns.slice(start,end),messages:[],
            nextBefore:start?{turns:String(start),messages:null}:null};
        }
        return [];
      }};
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        page.click(".primary-thread .thread")
        page.wait_for_selector(".msg.reply")
        page.evaluate("""async()=>{
          const db=await new Promise(ok=>{const r=indexedDB.open('orbit-team');r.onsuccess=()=>ok(r.result)});
          await new Promise((resolve,reject)=>{
            const tx=db.transaction('tasks','readwrite');
            const store=tx.objectStore('tasks'),r=store.get('main');
            r.onsuccess=()=>{
              const g=r.result;
              delete g.primary;delete g.primaryNode;
              for(let i=0;i<1000;i++){
                g.id='thread-'+i;g.title="任务 #"+i;g.time=i;g.bots[0].id="member-"+i;
                g.bots[0].log=[{kind:"user",body:"需求 "+i,time:i},{kind:"reply",time:i+1,body:i===1?"早期报告关键字":"历史内容 "+i}];
                store.put(g);
              }
            };
            tx.oncomplete=resolve;tx.onabort=reject;
          });
          db.close();
        }""")
        page.reload()
        page.wait_for_selector(".msg.reply")
        stats=page.evaluate("""()=>({
          time:Math.round(performance.now()),nodes:document.querySelectorAll('#records *').length,
          threads:document.querySelectorAll('#records .threadLine').length,
          serviceTurns:document.querySelectorAll('.msg.reply').length
        })""")
        print("Startup with 1,000 conversations",stats)
        assert stats["threads"]==25 and stats["nodes"]<600
        assert stats["serviceTurns"]==60 and page.evaluate("reads.every(x=>x.limit===60)")
        page.click(".more-threads")
        expect(page.locator("#records .threadLine")).to_have_count(65)
        page.click(".more-threads:has-text('收起历史')")
        expect(page.locator("#records .threadLine")).to_have_count(25)
        page.evaluate("""()=>{
          const log=document.querySelector('.log');log.scrollTop=0;
          window.y=log.querySelector(".msg").getBoundingClientRect().top;
        }""")
        page.click(".history-earlier")
        expect(page.locator(".msg.reply")).to_have_count(120)
        delta=page.evaluate("""()=>Math.abs(document.querySelectorAll('.log .msg')[120].getBoundingClientRect().top-y)""")
        assert delta<2,delta
        page.keyboard.press("Control+p")
        page.locator(".command-palette input").fill("#端口验证")
        page.locator(".command-palette .command-name").filter(has_text="端口验证").first.click()
        expect(page.locator(".msg.located")).to_contain_text("端口验证已完成")
        expect(page.locator(".history-earlier")).to_have_count(0)
        expect(page.locator(".msg.reply")).to_have_count(153)
        page.keyboard.press("Control+p")
        page.locator(".command-palette input").fill("#早期报告")
        page.locator(".command-palette .command-name").filter(has_text="早期报告").first.click()
        expect(page.locator(".msg.located")).to_contain_text("早期报告关键字")
        expect(page.locator("#records .selected-thread")).to_contain_text("任务 #1")
        assert not errors,errors
        print("PASS bounded sidebar, history pagination, stable reading anchor and both local and schedule search jumps")
    except Exception:
        print(errors,page.inner_text("body")[-480:])
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_SHOTS"],"history-failure.png"))
        raise
    finally:
        browser.close()
        server.shutdown()
