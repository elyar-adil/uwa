"""Run against dist with Playwright. All provider and service calls are local fixtures."""
import json
import os
import shutil
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(
    ("127.0.0.1", 0), partial(Handler, directory="dist")
) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740}, color_scheme="light")
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.set_default_timeout(12000)
    page.set_default_navigation_timeout(25000)
    page.add_init_script("""if (window === top) {
      const profiles = ["Milo", "Luna"].map((name,i) => ({
        name, id:"bot"+i, agent:i?"claude":"codex", inboxRoot:null, color:i, avatar:i
      }));
      window.calls = [];
      window.profiles = profiles;
      window.tasks = [];
      window.uwa = {
        onAction(){}, workspace:async()=>"/demo",
        open(q,cb){calls.push(q);window.cb=cb;return "fixture"},
        request:async({op,root,method,data})=>{
          if(op==="info")return {root,agents:["codex","claude","opencode","gemini"]};
          if(op==="list")return [["hello.js",false],["Luna.md",false]];
          if(op==="opencodeModels")return ["demo/chat"];
          if(op==="service"){
            if(method==="bot.import"||method==="bot.list")return profiles;
            if(method==="bot.get")return profiles.find(b=>b.id===data.id);
            if(method==="task.list")return window.tasks;
            if(method==="task.acknowledgeInterrupted"){window.tasks=[];return {state:"failed"}}
            if(method==="bot.create"){profiles.push(data);return data}
            if(method==="bot.update"){
              const old=profiles.find(b=>b.id===data.id);
              return Object.assign(old, data);
            }
            if(method==="primary.ensure"||method==="primary.read")
              return {id:"main-"+data.botId,nodeId:"node",turns:[],messages:[]};
          }
          return [];
        }
      };
    }""")
    page.goto("http://127.0.0.1:%d/" % server.server_port)
    harness = page.locator(".harness select")
    model = page.locator("#modelBar summary")
    first = page.locator("[data-card-id=bot0]")

    def send(message):
        page.fill("#brief", message)
        page.click("#dispatch")
        page.wait_for_selector("#stopDispatch", state="visible")
        assert harness.is_disabled()
        return page.evaluate("calls.at(-1)")

    def finish(message):
        page.evaluate("""text => {
          cb({text,session:"session-"+calls.length});cb({done:true})
        }""", message)
        page.wait_for_selector("#stopDispatch", state="hidden")

    try:
        first.locator(".primary-thread button").click()
        page.click(".chat-intro button:first-child")
        assert page.eval_on_selector("#brief","el=>el.value") and not page.evaluate("calls.length")
        assert send("了解项目")["agent"] == "codex"
        finish("请继续。")
        page.fill("#brief", "保留草稿")
        harness.press("Enter")
        page.get_by_role("button", name="OpenCode", exact=True).click()
        assert page.eval_on_selector("#brief","el=>el.value") == "保留草稿"
        model.click()
        page.get_by_role("button", name="demo/chat").click()
        q = send("1. 梳理入口\n2. 加下载按钮")
        assert q["agent"] == "opencode" and q["model"] == "demo/chat"
        assert q["botId"] == "bot0" and q["sessionId"] == "main-bot0" and not q.get("session")
        assert not page.locator(".activity-thread,.activity-bar").count()
        page.evaluate('cb({progress:"正在查看界面结构。"})')
        page.locator(".primary-progress",has_text="正在查看界面结构").wait_for()
        assert not page.locator(".activity-thread,.activity-bar").count()
        report = [
            {"title":"梳理入口", "state":"done", "note":"入口在 app.js"},
            {"title":"加下载按钮", "state":"waiting", "note":"确认配色"},
        ]
        finish("已梳理入口。\n```uwa-activities\n" + json.dumps(report) + "\n```")
        assert page.locator(".activity-thread").count()==2
        page.locator(".activity-open",has_text="加下载按钮").click()
        page.wait_for_selector(".activity-context")
        assert page.eval_on_selector("#brief","el=>el.value") == ""
        assert "确认配色" in page.inner_text(".log") and "梳理入口" not in page.inner_text(".log")
        page.fill("#brief","活动草稿")
        assert "uwa-activities" not in page.inner_text(".log")
        page.reload()
        page.wait_for_selector(".activity-context")
        assert harness.input_value() == "opencode" and model.inner_text() == "demo/chat"
        assert page.eval_on_selector("#brief","el=>el.value") == "活动草稿"
        page.set_viewport_size({"width": 920, "height": 600})
        page.emulate_media(color_scheme="dark")
        page.locator("[data-card-id=bot1] .primary-thread button").click()
        assert harness.input_value() == "claude" and page.locator(".activity-bar").count() == 0
        first.locator(".activity-open",has_text="加下载按钮").click()
        page.click(".activity-context button")
        page.wait_for_selector(".msg.user:focus")
        for agent in ["gemini", "claude", "codex"]:
            harness.select_option(agent)
            assert model.inner_text() == "默认模型"
        harness.select_option("opencode")
        assert model.inner_text() == "demo/chat"
        assert "确认配色" in send("关于「加下载按钮」，用蓝色")["prompt"]
        finish("已更新。\n```uwa-activities\n" + json.dumps([
            {"title":"加下载按钮", "state":"done", "note":"已换成蓝色"}
        ]) + "\n```")
        assert "2/2" in page.inner_text(".activity-bar")
        assert page.locator(".activity-thread").count()==2
        for detail in ["按钮放到 OpenCode 旁边","图标再小一点"]:
            q2=send(detail)
            known=json.JSONDecoder().raw_decode(q2["prompt"].split("已有活动（仅供参考）",1)[1])[0]
            item=next(row for row in known if row["title"]=="加下载按钮")
            page.evaluate('row=>cb({activityPlan:{id:row.id,title:row.title},progress:"核对布局"})',item)
            page.locator(".activity-open",has_text="核对布局").wait_for()
            assert page.locator(".activity-thread").count()==2
            finish("已调整。\n```uwa-activities\n"+json.dumps([{**item,"note":detail}])+"\n```")
            assert page.locator(".activity-thread").count()==2
        first.locator(".activity-open",has_text="加下载按钮").click()
        page.wait_for_selector(".activity-context")
        assert page.eval_on_selector("#brief","el=>el.value")=="活动草稿"
        assert page.locator(".tabItem").count()==3
        page.click(".activity-context button")
        page.wait_for_selector(".msg.user:focus")
        first.locator(".newThread").click()
        assert harness.input_value() == "codex"
        harness.select_option("claude")
        isolated = send("独立任务")
        assert isolated["botId"] == q["botId"] and isolated["agent"] == "claude"
        assert isolated["sessionId"] != q["sessionId"] and "确认配色" not in isolated["prompt"]
        finish("独立结果")
        harness.select_option("gemini")
        next_turn = send("继续")
        assert not next_turn.get("session") and "独立结果" in next_turn["prompt"]
        assert next_turn["sessionId"] == isolated["sessionId"]
        finish("完成")
        page.click("#new")
        page.click("#createGroup")
        members = page.locator("[aria-label='添加群成员']")
        for name in ["bot0", "bot1"]:
            members.select_option(name)
        page.click("#modal .primary")
        target = page.locator("[aria-label='选择要调整引擎和模型的成员']")
        target.select_option(label="Luna")
        harness.select_option("opencode")
        target.select_option(label="Milo")
        assert harness.input_value() == "codex"
        assert send("请@Luna看看项目")["agent"] == "opencode"
        finish("好的")
        page.click(".room-bar [title='设置本次协作']")
        page.select_option("#room-owner", label="Luna")
        page.fill("#fields textarea", "请记录依赖版本")
        page.click("#modal .primary")
        page.wait_for_selector(".roomMembers button:first-child:has-text('Luna')")
        page.reload()
        page.wait_for_selector(".roomMembers button:first-child:has-text('Luna')")
        q = send("查看依赖")
        assert q["botId"] == "bot1" and "请记录依赖版本" in q["prompt"]
        finish("已检查")
        page.click(".room-bar [title='设置本次协作']")
        page.click("[aria-label='移出本次会话 Luna']")
        page.click("#modal .primary")
        page.wait_for_selector(".roomMembers button:first-child:has-text('Milo')")
        assert page.locator(".roomMembers button").count() == 1
        assert page.locator("#roomLog .reply").count() == 2
        assert send("检查项目")["botId"] == "bot0"
        finish("检查完毕")
        page.click(".room-bar [title='设置本次协作']")
        page.select_option("[aria-label='邀请成员加入本次会话']", label="Luna")
        page.click("#modal .primary")
        page.wait_for_selector(".roomMembers button:has-text('Luna')")
        assert page.locator("#roomLog .reply").count() == 3
        assert send("请@Luna总结")["botId"] == "bot1"
        finish("结论")
        page.click("#new")
        page.click("#createBot")
        page.fill("#fields input[name=name]", "Rio")
        defaults = page.locator("#fields .bot-defaults")
        defaults.locator("select").select_option("opencode")
        defaults.locator("summary").click()
        defaults.get_by_role("button", name="demo/chat").click()
        defaults.locator("select").select_option("claude")
        assert defaults.locator("summary").inner_text() == "默认模型"
        defaults.locator("select").select_option("opencode")
        assert defaults.locator("summary").inner_text() == "demo/chat"
        page.click("#modal .primary")
        page.wait_for_selector("#modal",state="hidden")
        assert send("首次任务")["model"] == "demo/chat"
        finish("收到")
        card = page.locator(".bot-card").filter(has=page.locator("[title='Rio · Bot 设置']"))
        card.locator(".botAvatar").click()
        settings = page.locator(".botSettings form:not(.memoryEditor)")
        settings.locator("[name=bot-engine]").select_option("claude")
        settings.locator(".bot-defaults summary").click()
        settings.get_by_role("button", name="Sonnet").click()
        settings.locator(".primary").click()
        page.wait_for_selector("#toast:text('Bot 设置已保存')")
        card.locator(".newThread").click()
        assert harness.input_value() == "claude" and model.inner_text() == "Sonnet"
        assert send("新任务采用默认值")["model"] == "sonnet"
        finish("完成")
        card.locator(".primary-thread button").click()
        assert harness.input_value() == "opencode" and model.inner_text() == "demo/chat"
        a = card.locator(".newThread").bounding_box()
        b = card.locator(".removeThread").first.bounding_box()
        assert abs(a["x"]+a["width"]/2-b["x"]-b["width"]/2) < 1, (a,b)
        assert not page.locator(".projectPath, #classic, #location").count()
        first.locator(".primary-thread button").click()
        page.fill("#brief", "@hell")
        page.locator("#suggestions button").click()
        assert page.eval_on_selector("#brief","el=>el.value") == "@hello.js "
        page.fill("#brief", "@Lu")
        page.wait_for_selector("#suggestions .avatar")
        page.press("#brief","ArrowDown")
        page.press("#brief","ArrowUp")
        page.press("#brief","Enter")
        assert page.eval_on_selector("#brief","el=>el.value") == "@Luna"
        assert not page.is_visible("#suggestions")
        assert page.inner_text("#brief .bot-mention") == "@Luna"
        assert page.locator("#brief .bot-mention .avatar").count() == 1
        assert not page.locator(".mention-bar").count()
        page.keyboard.press("Backspace")
        assert page.eval_on_selector("#brief","el=>el.value") == ""
        page.fill("#brief", "请@Lu")
        page.wait_for_selector("#suggestions .avatar")
        page.press("#brief", "Tab")
        page.keyboard.insert_text("第一行")
        page.keyboard.press("Shift+Enter")
        page.keyboard.insert_text("第二行")
        assert page.eval_on_selector("#brief","el=>el.value") == "请@Luna第一行\n第二行"
        assert page.locator("#brief .bot-mention .avatar").count() == 1
        page.keyboard.press("ControlOrMeta+a")
        page.keyboard.insert_text("多行\n\n@Luna 保留空行")
        assert page.eval_on_selector("#brief","el=>el.value") == "多行\n\n@Luna 保留空行"
        assert send("@Luna 改用 OpenCode 的 demo/chat")["botId"] == "bot0"
        finish('请确认设置。\n```uwa-bot\n{"action":"update","name":"Luna","agent":"opencode","model":"demo/chat"}\n```')
        assert page.evaluate("profiles[1].agent") == "claude"
        page.locator(".bot-proposal button").click()
        page.wait_for_selector(".bot-proposal button:text('已应用')")
        assert page.evaluate("profiles[1].model") == "demo/chat"
        assert "uwa-bot" in send("创建一位文稿助手")["prompt"]
        finish('请确认。\n```uwa-bot\n{"action":"create","name":"文稿助手","agent":"codex","role":"文稿润色"}\n```')
        assert not page.evaluate("profiles.some(p=>p.name==='文稿助手')")
        page.locator(".bot-proposal button").last.click()
        page.wait_for_selector(".bot-proposal button:text('已创建')")
        assert page.evaluate("profiles.at(-1).role") == "文稿润色"
        assert "uwa-bot" not in page.inner_text(".log")
        page.fill("#brief", "请@")
        cdp = page.context.new_cdp_session(page)
        cdp.send("Input.imeSetComposition", dict(text="wen", selectionStart=3, selectionEnd=3))
        assert not page.is_visible("#suggestions")
        page.keyboard.insert_text("文")
        page.wait_for_selector("#suggestions .avatar")
        page.keyboard.press("Tab")
        page.keyboard.insert_text("帮我检查")
        assert page.eval_on_selector("#brief", "el=>el.value") == "请@文稿助手帮我检查"
        assert page.inner_text("#brief .bot-mention") == "@文稿助手"
        cdp.detach()
        page.evaluate("""tasks=[{id:"lost",agent:"opencode",origin:"desktop",started:1,updated:2,
          botId:"bot0",sessionId:"main-bot0",state:"unknown"}]; window.dispatchEvent(new Event('focus'))""")
        page.click(".interrupted-task button")
        page.keyboard.press("Escape")
        page.wait_for_selector(".owner-confirm",state="hidden")
        assert page.evaluate("tasks.length")==1
        page.click(".interrupted-task button")
        page.click(".owner-confirm [data-decision=confirm]")
        page.wait_for_selector(".interrupted-task",state="hidden")
        assert not page.evaluate("tasks.length")
        invitation = send("请@Luna帮我看一眼")
        assert invitation["botId"] == "bot0" and invitation["sessionId"] == "main-bot0"
        finish("好的，请@Milo查看。")
        assert page.locator(".log .user mark").last.inner_text() == "@Luna"
        assert page.locator(".log .reply mark").last.inner_text() == "@Milo"
        page.click("#settings")
        for theme in ["light", "dark", "system"]:
            page.click(f".theme-previews button[value={theme}]")
            assert page.evaluate("localStorage.theme") == theme
            assert page.evaluate("document.body.classList.contains('light')") == (theme == "light")
        for width in (920, 560):
            page.set_viewport_size({"width":width, "height":590})
            for tab in ("plugin-settings", "update-settings", "general-settings"):
                page.click(f".preferences nav [aria-controls={tab}]")
                assert page.is_visible("#"+tab)
                assert page.eval_on_selector("#"+tab, "el => el.scrollWidth <= el.clientWidth")
        page.keyboard.press("Escape")
        assert not errors, errors
        print("PASS activities, drafts, harness switching, room targeting, Chinese IME mentions, Bot proposals, interruption recovery and preferences")
    finally:
        browser.close()
        server.shutdown()
