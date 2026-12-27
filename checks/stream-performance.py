"""Exercise the built renderer with a long, local synthetic transcript.

Run with --baseline to collect measurements without enforcing the regression
checks against an earlier build. No calls leave the local fixture.
"""
import argparse
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


parser = argparse.ArgumentParser()
parser.add_argument("--baseline", action="store_true")
parser.add_argument("--dist", default="dist")
args = parser.parse_args()

with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=args.dist)) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740})
    page.set_default_timeout(12000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script("""if (window === top) {
      window.uwa = {
        onAction(){}, workspace:async()=>"/demo", open(q,cb){
          window.emit=cb; (window.byBot ||= {})[q.botId]=cb; return q.botId;
        },
        request:async({op,method,data})=>{
          if(op==="info")return {root:"/demo",agents:["codex"]};
          if(method==="bot.import"||method==="bot.list")
            return [{id:"one",name:"Milo",agent:"codex",inboxRoot:null,color:0,avatar:0},
                    {id:"two",name:"Luna",agent:"codex",inboxRoot:null,color:1,avatar:1}];
          if(method==="primary.ensure"||method==="primary.read")
            return {id:"main-"+data.botId,nodeId:"node",turns:[],messages:[]};
          return [];
        }
      };
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        page.click("[data-card-id=one] .primary-thread button")
        page.wait_for_selector(".chat-intro")
        page.evaluate("""async () => {
          const db = await new Promise(resolve => {
            const r = indexedDB.open("orbit-team"); r.onsuccess = () => resolve(r.result);
          });
          await new Promise(resolve => {
            const tx = db.transaction("tasks","readwrite");
            const table = tx.objectStore("tasks"), get = table.get("main-one");
            get.onsuccess = () => {
              const group=get.result, log=group.bots[0].log;
              for (let i=0;i<200;i++) {
                log.push({kind:"user",time:i*3,body:"第 "+i+" 轮，检查项目结构和依赖"});
                log.push({kind:"tool",time:i*3+1,tool:{name:"read",path:"src/main.js",output:"ok"}});
                log.push({kind:"reply",time:i*3+2,body:"已检查 **第 "+i+" 个模块**。\\n\\n- 项目入口\\n- 依赖关系\\n\\n```js\\nconst a = "+i+";\\n```"});
              }
              table.put(group);
            };
            tx.oncomplete = resolve;
          });
          db.close();
        }""")
        page.reload()
        page.wait_for_selector(".log .msg.reply")
        page.evaluate("window.historyNode=document.querySelector('.log .msg.reply')")
        page.fill("#brief","开始流式测试")
        page.click("#dispatch")
        page.wait_for_selector("#stopDispatch")
        page.evaluate("emit({taskId:'fixture',seq:1,text:'开始'})")
        page.wait_for_timeout(400)
        result = page.evaluate("""async () => {
          const log=document.querySelector(".log"), first=log.querySelector(".reply");
          const last=() => log.querySelector(".msg.reply:last-of-type");
          const counts={writes:0,removed:0}, times=[];
          const put=IDBObjectStore.prototype.put;
          IDBObjectStore.prototype.put=function(...args) {
            if(this.name==="tasks") counts.writes++;
            return put.apply(this,args);
          };
          const observer=new MutationObserver(rows=>{
            for(const row of rows) counts.removed+=row.removedNodes.length;
          });
          observer.observe(log,{childList:true});
          const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
          const tools=log.querySelector(".toolLog");
          tools.open=true;
          log.scrollTop=800;
          await wait(100);
          const startTop=log.scrollTop;
          let seq=1;
          for(let round=0;round<6;round++) {
            const start=performance.now();
            for(let i=0;i<16;i++) emit({taskId:"fixture",seq:++seq,text:"字"});
            const goal=seq-1;
            while(!last()?.textContent.includes("字".repeat(goal))) {
              if(performance.now()-start>3000) throw Error("Streaming update lost");
              await new Promise(requestAnimationFrame);
            }
            void log.offsetHeight;
            times.push(Math.round(performance.now()-start));
            await wait(60);
          }
          observer.disconnect();
          IDBObjectStore.prototype.put=put;
          return {...counts, stable:first.isConnected, expanded:log.querySelector(".toolLog").open,
            drift:Math.abs(log.scrollTop-startTop),times};
        }""")
        print("200 turns, 96 chunks, 6 batches, visible latency in ms", result)
        page.evaluate("""() => {
          emit({taskId:"fixture",seq:98,tool:{id:"mixed",name:"read",status:"running"}});
        }""")
        page.wait_for_selector(".toolLog:has-text('执行中')")
        page.evaluate("""() => {
          emit({taskId:"fixture",seq:99,tool:{id:"mixed",status:"completed",output:"found"}});
          emit({taskId:"fixture",seq:100,text:"after tool"});
          emit({taskId:"fixture",seq:100,text:"duplicate"});
        }""")
        page.wait_for_selector(".msg.reply:has-text('after tool')")
        if not args.baseline:
            assert page.evaluate("historyNode.isConnected")
            assert page.locator(".toolLog").last.locator(".toolInput").count() == 0
            assert "found" in page.locator(".toolLog").last.text_content()
        page.evaluate("emit({done:true,taskId:'fixture',seq:101,text:' tail'})")
        page.wait_for_selector("#stopDispatch",state="hidden")
        assert page.locator(".msg.reply").count()==202
        assert not errors, errors
        if not args.baseline:
            assert page.evaluate("historyNode.isConnected")
            assert result["stable"] and result["expanded"] and result["drift"]<2, result
            assert result["removed"]<=12 and result["writes"]<=12, result
            page.reload()
            page.wait_for_selector(".msg.reply:has-text('after tool tail')")
            assert "duplicate" not in page.locator(".log").inner_text()
            page.click("#new")
            page.click("#createGroup")
            for member in ["one", "two"]:
                page.select_option("[aria-label='添加群成员']", member)
            page.click("#modal .primary")
            page.fill("#brief","@Milo @Luna 合作")
            page.click("#dispatch")
            page.click("[data-decision=confirm]")
            page.wait_for_selector("#stopDispatch[aria-label='全部停止']")
            page.evaluate("""() => {
              byBot.one({taskId:'first',seq:1,text:'Milo:'});
              byBot.two({taskId:'second',seq:1,text:'Luna:'});
            }""")
            page.wait_for_selector("#roomLog .reply:has-text('Luna:')")
            page.evaluate("""() => {
              window.firstReply=document.querySelector('#roomLog .reply');
              byBot.two({taskId:'second',seq:2,text:'222'});
              byBot.one({taskId:'first',seq:2,text:'111'});
            }""")
            for body in ["Milo:111","Luna:222"]:
                page.wait_for_selector(f"#roomLog .reply:has-text('{body}')")
            assert page.evaluate("firstReply.isConnected")
            page.evaluate("""() => {
              byBot.one({taskId:'first',seq:3,done:true});
              byBot.two({taskId:'second',seq:3,done:true});
            }""")
            page.wait_for_selector("#stopDispatch",state="hidden")
            assert not errors, errors
    finally:
        browser.close()
        server.shutdown()
