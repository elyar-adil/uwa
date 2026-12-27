"""Combined attachment draft, explicit effort and /clear in isolated Chromium."""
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


def run(page):
    brief = page.locator("#brief")
    effort = page.locator("#modelBar .effort-trigger")
    model = page.locator("#modelBar .model-picker")
    chip = page.locator(".attachment-chip")
    active_option = page.locator(".slash-option[aria-selected=true]")
    kb = page.keyboard

    def shot(name):
        if os.getenv("UWA_SHOTS"):
            path = Path(os.environ["UWA_SHOTS"])
            path.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=path / ("clear-combination-" + name + ".png"), animations="disabled")

    def count():
        return page.evaluate("calls.length")

    def reached(n):
        page.wait_for_function("n=>calls.length===n", arg=n)
        return page.evaluate("calls.at(-1)")

    def finish(index, text):
        page.evaluate("([i,text])=>{callbacks[i]({text});callbacks[i]({done:true})}", [index, text])

    primary = page.locator("[data-card-id=b0] .primary-thread button")
    primary.wait_for()
    primary.click()
    expect(effort).to_be_visible()

    # Explicit non-default model and reasoning effort on the existing chat.
    model.locator("summary").click()
    page.get_by_role("button", name="gpt-5.4-mini", exact=True).click()
    expect(model.locator("summary")).to_have_text("gpt-5.4-mini")

    brief.focus()
    kb.type("/effort")
    expect(active_option).to_have_attribute("data-command", "effort")
    kb.press("Enter")
    menu = page.locator("dialog.effort-menu[open]")
    expect(menu).to_be_visible()
    menu.locator('[data-effort="high"]').click()
    expect(effort).to_have_attribute("data-effort", "high")
    expect(brief).to_have_js_property("value", "")
    assert count() == 0

    # Real history in the original primary conversation.
    brief.fill("旧会话目标")
    page.click("#dispatch")
    first = reached(1)
    assert first["sessionId"] == "main-b0" and first["primary"] is True
    assert first["primaryInput"] == "旧会话目标"
    assert (first["agent"], first["model"], first["effort"]) == ("codex", "gpt-5.4-mini", "high")
    finish(0, "旧会话已完成")
    expect(page.locator(".log")).to_contain_text("旧会话已完成")

    # Keep both text and a file as unsent draft material.
    draft = "原会话草稿\n继续核对"
    brief.fill(draft)
    page.click("#addAttachment")
    expect(chip).to_have_count(1)
    expect(chip).to_contain_text("原会话附件.txt")
    shot("draft")
    assert count() == 1

    # /clear starts a fresh isolated conversation without sending anything.
    brief.focus()
    kb.press("Control+End")
    kb.press("Shift+Enter")
    kb.type("/clear")
    expect(active_option).to_have_attribute("data-command", "clear")
    kb.press("Enter")
    expect(page.locator("#toast")).to_contain_text("已开始独立会话")
    expect(page.locator("#soloEngine")).to_have_value("codex")
    expect(page.locator("#title")).to_have_text("Milo")
    expect(brief).to_have_js_property("value", "")
    expect(chip).to_have_count(0)
    expect(model.locator("summary")).to_have_text("gpt-5.4-mini")
    expect(effort).to_have_attribute("data-effort", "high")
    shot("cleared")
    assert count() == 1

    # Sending in the new conversation carries only the new message and settings.
    brief.fill("独立任务内容")
    page.click("#dispatch")
    isolated = reached(2)
    assert isolated["sessionId"] not in ("main-b0", "main-b0:main-b0")
    assert not isolated.get("primary") and not isolated.get("primaryInput") and not isolated.get("session")
    assert isolated["botId"] == "b0"
    assert (isolated["agent"], isolated["model"], isolated["effort"]) == ("codex", "gpt-5.4-mini", "high")
    assert not isolated.get("attachments"), isolated.get("attachments")
    prompt = isolated["prompt"]
    assert "独立任务内容" in prompt
    for leaked in ("原会话草稿", "继续核对", "旧会话目标", "原会话附件.txt"):
        assert leaked not in prompt, leaked
    finish(1, "独立回答")
    expect(page.locator(".log")).to_contain_text("独立回答")

    # Return to the original conversation: draft, file and settings remain.
    primary = page.locator("[data-card-id=b0] .primary-thread button")
    primary.click()
    expect(page.locator(".log")).to_contain_text("旧会话已完成")
    expect(page.locator("#soloEngine")).to_have_count(0)
    assert page.eval_on_selector("#brief", "el=>el.value").strip() == draft
    expect(chip).to_have_count(1)
    expect(chip).to_contain_text("原会话附件.txt")
    expect(model.locator("summary")).to_have_text("gpt-5.4-mini")
    expect(effort).to_have_attribute("data-effort", "high")
    assert count() == 2

    # The returned draft is still editable without disturbing its attachment.
    before_edit = page.eval_on_selector("#brief", "el=>el.value")
    brief.focus()
    kb.press("Control+End")
    kb.press("Shift+Enter")
    kb.type("补充内容")
    edited = page.eval_on_selector("#brief", "el=>el.value")
    assert edited == before_edit + "\n补充内容"
    assert edited.strip().startswith(draft) and edited.strip().endswith("补充内容")
    expect(chip).to_have_count(1)
    expect(chip).to_contain_text("原会话附件.txt")
    shot("returned")
    page.wait_for_timeout(120)

    # Reload while on the original conversation, then inspect both conversations.
    page.reload()
    primary = page.locator("[data-card-id=b0] .primary-thread button")
    primary.wait_for()
    expect(page.locator(".log")).to_contain_text("旧会话已完成")
    expect(page.locator("#soloEngine")).to_have_count(0)
    expect(brief).to_have_js_property("value", edited)
    expect(chip).to_have_count(1)
    expect(chip).to_contain_text("原会话附件.txt")
    expect(model.locator("summary")).to_have_text("gpt-5.4-mini")
    expect(effort).to_have_attribute("data-effort", "high")
    assert count() == 0

    page.locator(".tabItem .tab-open", has_text="独立任务内容").click()
    expect(page.locator("#modelBar .harness select")).to_have_value("codex")
    expect(page.locator(".log")).to_contain_text("独立回答")
    expect(page.locator(".log")).not_to_contain_text("旧会话目标")
    expect(brief).to_have_js_property("value", "")
    expect(chip).to_have_count(0)
    expect(model.locator("summary")).to_have_text("gpt-5.4-mini")
    expect(effort).to_have_attribute("data-effort", "high")
    assert count() == 0


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=os.getenv("UWA_DIST", "dist"))) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"))
    page = browser.new_page(viewport={"width": 1160, "height": 740}, color_scheme="light", reduced_motion="reduce")
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(15000)
    page.add_init_script("""if (window === top) {
      window.calls = []; window.callbacks = [];
      const profiles = ["Milo", "Luna"].map((name, i) => ({ name, id: "b" + i, agent: "codex",
        model: "gpt-5.5", color: i, avatar: i, inboxRoot: null }));
      const file = { id: "1234567890abcdef1234567890abcdef", name: "原会话附件.txt", size: 321,
        type: "application/octet-stream", source: "picker" };
      window.uwa = {
        onAction() {}, workspace: async () => "/demo",
        open(q, cb) { calls.push(q); callbacks.push(cb); return "fixture" + calls.length; },
        attachments: { async request({ op, scope, id }) {
          if (op === "pick") return [file];
          if (op === "publish") {
            if (!scope || scope.root !== "/demo" || id !== file.id) throw Error("附件归属错误");
            return file;
          }
          if (op === "discard") return;
          if (op === "media") throw Error("unexpected media preview");
          throw Error("unexpected attachment operation " + op);
        } },
        async request({ op, root, method, data }) {
          if (op === "info") return { root, agents: ["codex", "claude", "gemini", "opencode"] };
          if (method === "bot.list" || method === "bot.import") return profiles;
          if (method === "primary.ensure" || method === "primary.read")
            return { id: "main-" + data.botId, nodeId: "node", messages: [], turns: [] };
          return [];
        }
      };
    }""")
    try:
        page.goto("http://127.0.0.1:%d/" % server.server_port)
        run(page)
        assert not errors, errors
        print("PASS attachment draft, explicit effort, /clear isolation, return and reload")
    except Exception:
        print(errors, page.inner_text("body")[-900:], flush=True)
        if os.getenv("UWA_SHOTS"):
            page.screenshot(path=Path(os.environ["UWA_SHOTS"]) / "clear-combination-failure.png", animations="disabled")
        raise
    finally:
        browser.close()
        server.shutdown()
