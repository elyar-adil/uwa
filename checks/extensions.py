"""Real local service + browser UI. Build first. Only child processes in a disposable workspace."""
import json
import os
import shutil
import subprocess
import tempfile
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(page, root):
    def shot(name):
        if os.getenv("UWA_EXT_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_EXT_SHOTS"], name + ".png"), animations="disabled")

    def button(label, selector=".ext-dialog"):
        return page.locator(selector).get_by_role("button", name=label, exact=True)

    def fit(selector=".ext-dialog"):
        assert page.eval_on_selector(selector, "el => el.scrollWidth <= el.clientWidth + 1")
        if selector == ".ext-dialog":
            assert page.eval_on_selector(".ext-pane", "el => el.scrollWidth <= el.clientWidth + 1")
            assert page.eval_on_selector(".ext-actions", "el => el.scrollWidth <= el.clientWidth + 1")
            assert page.locator(".ext-dialog i[data-lucide]").count() == 0
        if selector == ".ext-settings":
            assert page.eval_on_selector(".preferences nav", "el => el.scrollWidth <= el.clientWidth + 1")

    def file(filename, body):
        page.set_input_files(".ext-bar input[type=file]",
                             dict(name=filename, mimeType="text/plain", buffer=body.encode()))

    def confirm(ok=True):
        page.click(".owner-confirm [data-decision=" + ("confirm" if ok else "cancel") + "]")
        page.wait_for_selector(".owner-confirm", state="hidden")

    def close():
        page.click(".ext-dialog .ext-head button")
        page.wait_for_selector(".ext-dialog", state="hidden")

    page.wait_for_selector("[data-card-id=Milo]")
    page.click("#settings")
    page.click("[aria-controls=extension-settings]")
    page.wait_for_selector(".ext-settings .ext-empty")
    fit(".ext-settings")
    shot("empty")
    button("新建", ".ext-settings").click()
    page.get_by_label("技能正文", exact=True).wait_for()
    fit()
    shot("skill-new")
    button("保存").click()
    page.wait_for_selector(".ext-dialog .ext-output:not(:empty)")
    page.wait_for_selector(".ext-field input[aria-invalid=true]:focus")
    fit()
    shot("skill-invalid")
    close()
    file("SKILL.md", "---\nname: 检查流程\ndescription: >-\n  每次修改后\n  核查测试\n---\n# 验证\n\n- 运行测试\n- <script>alert(1)</script>")
    button("预览").click()
    assert page.inner_text(".ext-markdown h1") == "验证"
    assert page.locator(".ext-markdown script").count() == 0
    fit()
    shot("skill-preview")
    button("返回编辑").click()
    page.get_by_label("技能正文", exact=True).fill("# 新步骤\n- 开始验证")
    page.keyboard.press("Escape")
    confirm(False)
    page.keyboard.press("Control+s")
    button("启用技能").wait_for()
    assert "新步骤" in page.inner_text(".ext-markdown")
    shot("skill-saved")
    button("启用技能").click()
    assert root in page.inner_text(".owner-confirm")
    shot("skill-confirm")
    confirm(False)
    button("启用技能").click()
    confirm()
    button("停用技能").wait_for()
    close()
    page.wait_for_selector('.ext-switch[aria-checked=true]')
    page.wait_for_selector(".ext-inspect:focus")
    page.select_option(".ext-scope select", "Luna")
    page.wait_for_selector('.ext-switch[aria-checked=false]')
    page.locator(".ext-switch").click()
    button("启用技能").click()
    confirm()
    button("停用技能").wait_for()
    button("编辑").click()
    page.get_by_label("名称", exact=True).fill("检查任务")
    button("保存").click()
    confirm()
    button("启用技能").wait_for()
    close()
    page.select_option(".ext-scope select", "Milo")
    page.wait_for_selector('.ext-switch[aria-checked=false]')
    button("MCP", ".ext-settings").click()
    sample = {"mcpServers": {
        "本地工具": {"command": shutil.which("node"), "args": [str(Path("checks/extensions-server.cjs").resolve())],
                     "env": {"FIXTURE_MCP_OPTION": "must-not-be-shown"}},
        "远端工具": {"url": "https://invalid.example"},
    }}
    file("mcp.json", json.dumps(sample))
    page.wait_for_selector(".ext-import:disabled")
    fit()
    shot("mcp-import")
    page.locator(".ext-dialog .ext-import:enabled").click()
    assert "must-not-be-shown" not in page.locator(".ext-dialog").inner_text()
    assert page.get_by_label("环境变量名", exact=True).input_value() == "FIXTURE_MCP_OPTION"
    fit()
    shot("mcp-edit")
    button("保存").click()
    button("检测连接").click()
    assert root in page.inner_text(".owner-confirm")
    shot("mcp-confirm")
    confirm(False)
    button("检测连接").click()
    confirm()
    page.locator(".ext-tool input[value=echo]").check()
    page.get_by_label("筛选工具", exact=True).fill("第二页")
    assert page.locator(".ext-tool:visible").count() == 1
    page.get_by_label("筛选工具", exact=True).fill("")
    page.locator(".ext-tool summary").first.click()
    page.wait_for_selector(".ext-tool pre")
    fit()
    shot("mcp-tools")
    button("授权 1 项").click()
    page.wait_for_selector(".owner-confirm")
    shot("mcp-grant")
    confirm()
    page.wait_for_selector(".ext-context .ext-on")
    close()
    page.wait_for_selector('.ext-switch[aria-checked=true]')
    page.emulate_media(color_scheme="dark", reduced_motion="reduce")
    page.set_viewport_size({"width": 560, "height": 590})
    fit(".ext-settings")
    shot("mcp-narrow")
    page.locator(".ext-inspect").click()
    button("重新检测").wait_for()
    fit()
    assert page.locator(".ext-context .ext-path").is_visible()
    shot("tools-narrow")
    page.set_viewport_size({"width": 380, "height": 540})
    fit()
    shot("tools-compact")
    page.set_viewport_size({"width": 560, "height": 590})
    close()
    page.locator(".ext-switch").click()
    page.wait_for_selector('.ext-switch[aria-checked=false]')
    page.locator(".ext-inspect").click()
    button("删除").click()
    page.wait_for_selector(".owner-confirm")
    shot("mcp-delete")
    confirm()
    page.wait_for_selector(".ext-settings .ext-empty")
    page.click("[aria-controls=general-settings]")
    page.wait_for_selector(".ext-settings", state="hidden")
    page.click("[aria-controls=extension-settings]")
    page.wait_for_selector(".ext-settings .ext-empty")

    # Exercise a real pending connection in the same long-lived backend.
    fixture = sample["mcpServers"]["本地工具"]
    file("mcp.json", json.dumps({**fixture, "name": "本地服务" * 18, "description": "连接说明" * 20,
                                 "args": [*fixture["args"], "hang"]}))
    button("保存").click()
    button("检测连接").click()
    confirm()
    button("取消检测").wait_for()
    fit()
    shot("mcp-progress")
    page.keyboard.press("Escape")
    page.wait_for_selector(".ext-progress", state="hidden", timeout=8000)
    button("检测连接").wait_for()
    assert "已取消检测" in page.inner_text(".ext-head")
    assert not page.inner_text(".ext-dialog .ext-output")
    button("编辑").click()
    args = page.get_by_label("启动参数 · JSON 数组", exact=True)
    args.fill(json.dumps([*fixture["args"], "invalid"]))
    button("保存").click()
    button("检测连接").click()
    confirm()
    page.wait_for_selector(".ext-dialog .ext-output:not(:empty)")
    assert "JSON-RPC" in page.inner_text(".ext-dialog .ext-output")
    fit()
    shot("mcp-error")
    button("编辑").click()
    args.fill(json.dumps([*fixture["args"], "empty"]))
    button("保存").click()
    button("检测连接").click()
    confirm()
    button("重新检测").wait_for()
    assert "未提供工具" in page.inner_text(".ext-dialog")
    fit()
    shot("mcp-empty")
    close()
    page.wait_for_selector(".ext-inspect:focus")
    fit(".ext-settings")
    shot("mcp-long")
    page.click(".preferences header button")
    page.set_viewport_size({"width": 1100, "height": 760})
    page.reload()
    page.wait_for_selector("[data-card-id=Milo]")
    page.click("#settings")
    page.click("[aria-controls=extension-settings]")
    page.wait_for_selector(".ext-inspect[aria-label=检查任务]")
    assert "每次修改后 核查测试" in page.inner_text(".ext-inspect")
    page.click(".preferences header button")
    page.click("[data-card-id=Luna] .botAvatar")
    button("Skills 和 MCP", ".bot-settings-links").click()
    page.locator(".ext-scope select option[value=Luna]:checked").wait_for(state="attached")
    page.wait_for_selector(".ext-inspect")
    fit(".ext-settings")
    shot("bot-entry")
    page.click(".preferences header button")
    # The real fixture has no running tasks, so both profiles can be removed.
    for bot_id in ["Milo", "Luna"]:
        page.evaluate("id=>window.serviceFixture({op:'service',method:'bot.delete',data:{id}})", bot_id)
    page.click("#settings")
    page.click("[aria-controls=extension-settings]")
    page.wait_for_selector(".ext-settings .ext-hint")
    fit(".ext-settings")
    shot("no-bots")
    assert page.locator(".ext-switch").count() == 0


with tempfile.TemporaryDirectory(prefix="uwa-extension-ui-") as temp, ThreadingHTTPServer(
    ("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST", "dist"))
) as server, sync_playwright() as playwright:
    root = str(Path(temp).resolve())
    Thread(target=server.serve_forever, daemon=True).start()
    env = {**os.environ, "UWA_STATE_DIR": str(Path(root) / "state"), "FIXTURE_MCP_OPTION": "sample"}
    node = subprocess.Popen(["node", "--no-warnings", "-e", """
        const {service}=require('./service.cjs'), {request}=require('./backend.cjs');
        const probes=new Map();
        for(const name of ['Milo','Luna']) service('bot.create',{id:name,name,agent:'codex',avatar:1,color:1,inboxRoot:null});
        require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{
          try{
            const q=JSON.parse(line);
            if(q.op==='probeStatus'){
              const result=probes.get(q.probeId);
              if(result) probes.delete(q.probeId);
              console.log(JSON.stringify(result||{value:{pending:true}}));
              return;
            }
            if(q.op!=='service'||!q.method.startsWith('extension.')&&
               !['bot.list','bot.import','bot.delete','primary.ensure','primary.read','bot.whoami','task.list','message.list','memory.list'].includes(q.method))
                throw Error('Unexpected request');
            if(q.method==='extension.probe'&&!q.data.cancel){
              request(q).then(value=>probes.set(q.data.probeId,{value}),e=>probes.set(q.data.probeId,{error:e.message}));
              console.log(JSON.stringify({value:{pending:true}}));
              return;
            }
            console.log(JSON.stringify({value:await request(q)}));
          }catch(e){console.log(JSON.stringify({error:e.message}));}
        });
    """], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8", env=env)

    def bridge(q):
        node.stdin.write(json.dumps(q) + "\n")
        node.stdin.flush()
        result = json.loads(node.stdout.readline())
        if "error" in result:
            raise RuntimeError(result["error"])
        return result["value"]

    browser = playwright.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1100, "height": 760}, color_scheme="light")
    page.set_default_timeout(25000)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.expose_function("serviceFixture", bridge)
    page.add_init_script("""if (window === top) {
      const root = """ + json.dumps(root) + """;
      window.uwa = {
        onAction(){}, workspace:async()=>root,
        request:async q=>{
          if(q.op==='info')return {root,agents:['codex']};
          if(q.op==='service'){
            let result=await window.serviceFixture(q);
            while(q.method==='extension.probe'&&result?.pending){
              await new Promise(resolve=>setTimeout(resolve,40));
              result=await window.serviceFixture({op:'probeStatus',probeId:q.data.probeId});
            }
            return result;
          }
          return [];
        }
      }
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        check(page, root)
        assert not errors, errors
        print("PASS local Skills and MCP imports, preview, permissions, real stdio discovery and persistence")
    except Exception:
        print("Errors",errors)
        if os.getenv("UWA_EXT_SHOTS"):
            page.screenshot(path=os.path.join(os.environ["UWA_EXT_SHOTS"], "failure.png"))
        raise
    finally:
        browser.close()
        node.stdin.close()
        node.wait(timeout=8)
        server.shutdown()
