"""History paging, race handling, focus and exact local transcript links."""
import os
import shutil
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(page):
    def until(code):
        deadline=time.monotonic()+8
        while not page.evaluate(code):
            assert time.monotonic()<deadline,code
            page.wait_for_timeout(40)

    def shot(name):
        if os.getenv("UWA_HISTORY_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_HISTORY_SHOTS"],"history-"+name+".png"),
                            animations="disabled")

    def fit():
        for selector in [".execution-inbox",".activity-center",".execution-tree",".history-messages"]:
            assert page.eval_on_selector(selector,"el=>el.scrollWidth<=el.clientWidth+1"),selector

    page.wait_for_selector("[data-card-id=Luna]")
    page.click("#inbox")
    tasks=page.locator(".execution-tree > [data-task-id]")
    rows=page.locator(".bot-message-receipt")
    search=page.locator(".execution-inbox > input")
    expect(tasks).to_have_count(20)
    expect(rows).to_have_count(15)
    expect(tasks.first).to_have_attribute("data-task-id","job-79")
    expect(rows.first).to_have_attribute("data-message","message-79")
    assert not page.evaluate("requests.some(q=>!q.data.activity || q.data.before)")
    fit()
    shot("tasks")
    page.click("[aria-label=更早的执行记录]")
    expect(tasks.first).to_have_attribute("data-task-id","job-59")
    expect(rows.first).to_have_attribute("data-message","message-79")
    assert page.evaluate("requests.some(q=>q.method==='task.list' && q.data.before==='60')")
    page.get_by_role("button",name="更早的Bot 消息").click()
    expect(rows.first).to_have_attribute("data-message","message-64")
    expect(tasks.first).to_have_attribute("data-task-id","job-59")
    first=rows.first
    first.locator("summary").click()
    first.locator("summary").focus()
    first.locator(".history-body").evaluate("el=>el.scrollTop=165")
    page.wait_for_timeout(150)
    before=first.bounding_box()["y"]
    assert first.locator(".history-body").evaluate("el=>el.scrollTop")==165
    page.evaluate("window.changed=true")
    expect(first.locator(".history-sender")).to_contain_text("失败",timeout=6000)
    expect(first.locator("details")).to_have_attribute("open","")
    expect(first.locator("summary")).to_be_focused()
    assert first.locator(".history-body").evaluate("el=>el.scrollTop")==165
    assert abs(first.bounding_box()["y"]-before)<3
    fit()
    shot("messages")
    page.get_by_role("button",name="较新的Bot 消息").click()
    expect(rows.first).to_have_attribute("data-message","message-79")
    page.get_by_role("button",name="更早的Bot 消息").click()
    expect(rows.first).to_have_attribute("data-message","message-64")
    expect(rows.first.locator("details")).to_have_attribute("open","")
    assert rows.first.locator(".history-body").evaluate("el=>el.scrollTop")==165
    search.fill("slow")
    until("window.delayed.length===2")
    search.fill("job-3")
    expect(tasks).to_have_count(1)
    expect(tasks.first).to_have_attribute("data-task-id","job-3")
    page.evaluate("window.delayed.splice(0).forEach(f=>f())")
    page.wait_for_timeout(160)
    expect(tasks).to_have_count(1)
    expect(tasks.first).to_have_attribute("data-task-id","job-3")
    expect(rows).to_have_count(0)
    tasks.first.locator("summary").first.click()
    tasks.first.locator(".history-jump").click()
    page.wait_for_selector(".msg.reply.located:focus:has-text('完成执行 3')")
    assert page.evaluate("primaryReads.some(d=>d.before?.turns==='20')")
    page.click("#inbox")
    search.fill("message-4")
    expect(rows).to_have_count(1)
    expect(rows.first).to_have_attribute("data-message","message-4")
    rows.first.locator(".history-jump").click()
    page.wait_for_selector(".msg.peer.located:focus:has-text('来信 4')")
    page.click("#inbox")
    search.fill("foreign")
    expect(tasks).to_have_count(1)
    expect(rows).to_have_count(1)
    expect(page.locator(".history-jump")).to_have_count(0)
    search.fill("error")
    page.wait_for_selector(".history-messages .history-status:visible")
    expect(tasks).to_have_count(1)
    assert "PRIVATE" not in page.inner_text(".execution-inbox")
    page.evaluate("window.recovered=true")
    page.click(".history-messages .history-retry")
    expect(rows).to_have_count(1)
    page.emulate_media(color_scheme="dark",reduced_motion="reduce")
    page.set_viewport_size({"width":380,"height":560})
    fit()
    shot("compact")
    search.fill("slow")
    until("window.delayed.length===2")
    page.click("[aria-label=关闭活动中心]")
    page.evaluate("window.delayed.splice(0).forEach(f=>f())")
    page.click("#inbox")
    expect(tasks).to_have_count(20)
    expect(rows).to_have_count(15)
    expect(page.locator(".execution-inbox")).to_have_count(1)
    assert not page.evaluate("sent.length")


with ThreadingHTTPServer(("127.0.0.1",0),partial(Quiet,directory=os.getenv("UWA_DIST","dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever,daemon=True).start()
    browser=p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page=browser.new_page(viewport={"width":1120,"height":760},color_scheme="light")
    page.set_default_timeout(11000)
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.add_init_script(r"""if(window===top){
      window.requests=[];window.primaryReads=[];window.delayed=[];window.sent=[];
      const profiles=["Milo","Luna"].map((name,i)=>({name,id:name,agent:"codex",inboxRoot:null,color:i,avatar:i}));
      const tasks=Array.from({length:80},(_,i)=>({id:"job-"+i,botId:"Luna",root:"/demo",origin:"cli",
        agent:"codex",sessionId:"demo-Luna",state:"completed",started:i+100,updated:i+101,
        body:"执行 "+i,result:"完成执行 "+i}));
      const messages=tasks.map((t,i)=>({id:"message-"+i,senderId:"Milo",senderName:"Milo",recipientId:"Luna",
        primarySessionId:"demo-Luna",root:"/demo",state:"completed",delivery:"completed",
        created:i+100,updated:i+101,body:"来信 "+i+(i===64?"\n"+"长段落内容\n".repeat(250):""),result:"回复 "+i}));
      window.uwa={
        onAction(){},workspace:async()=>"/demo",open(q){sent.push(q);throw Error("unexpected run");},
        async request({op,method,data,root}){
          if(op==="info")return {root,agents:["codex"],head:"abc"};
          if(method==="bot.import"||method==="bot.list")return profiles;
          const session={id:"demo-"+data?.botId,nodeId:"node"};
          if(method==="primary.ensure")return session;
          if(method==="primary.read"){
            primaryReads.push(data);
            if(data.botId!=="Luna")return {...session,messages:[],turns:[]};
            const end=Number(data.before?.turns || 80),at=Math.max(0,end-data.limit);
            return {...session,turns:tasks.slice(at,end),messages:messages.slice(at,end),
              nextBefore:at?{messages:String(at),turns:String(at)}:null,hasEarlier:!!at};
          }
          if(!["task.list","message.list"].includes(method) || data?.sidebar)return [];
          requests.push({method,data});
          if(data.query==="slow")await new Promise(resolve=>delayed.push(resolve));
          const isTask=method==="task.list",key=isTask?"tasks":"messages";
          if(data.query==="error" && !isTask && !window.recovered) throw Error("PRIVATE");
          let list=isTask?tasks:messages;
          if(data.query==="foreign")list=[{...list[1],root:"/different"}];
          else if(data.query==="error")list=[list[1]];
          else if(data.query && data.query!=="slow") list=list.filter(row=>row.id===data.query);
          const end=Number(data.before||list.length),at=Math.max(0,end-data.limit);
          let page=list.slice(at,end);
          if(window.changed && !isTask) page=page.map(m=>m.id==="message-64"?
            {...m,updated:555,state:"failed",delivery:"failed",error:"检查服务状态"}:m);
          return {[key]:isTask?page.reverse():page,delegations:[],childTasks:[],hasEarlier:!!at,nextBefore:at?String(at):null};
        }
      };
    }""")
    try:
        page.goto("http://127.0.0.1:%d/"%server.server_port)
        check(page)
        assert not errors,errors
        print("PASS activity history cursors, delayed results, reading position, scoped jumps and partial failures")
    except Exception:
        print("Errors",errors)
        if os.getenv("UWA_HISTORY_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_HISTORY_SHOTS"],"history-failure.png"))
        raise
    finally:
        browser.close()
        server.shutdown()
