"""Playwright smoke test for the phone app and the GitHub Pages launcher.

Requires Node, openssl, and Playwright for Python. Optionally set UWA_BROWSER
to a local Chrome/Edge binary and --screenshots to a private output directory.
Only HTTPS loopback and intercepted fixture URLs are used.
"""
from argparse import ArgumentParser
import base64
from contextlib import contextmanager
import json
import mimetypes
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
MOBILE = ROOT / "mobile"
LAUNCH = "https://launcher.invalid/mobile/"


@contextmanager
def fixture():
    with tempfile.TemporaryDirectory(prefix="uwa-phone-") as folder:
        base = Path(folder)
        ssl = shutil.which("openssl") or r"C:\Program Files\Git\usr\bin\openssl.exe"
        subprocess.run([ssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout",
                        "key.pem", "-out", "cert.pem", "-days", "1", "-subj", "/CN=127.0.0.1",
                        "-addext", "subjectAltName=IP:127.0.0.1"], cwd=folder,
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        (base / "mobile-fixture").touch()
        (base / "readme.txt").write_text("Local fixture\n", encoding="utf-8")
        shutil.copyfile(MOBILE / "icon-192.png", base / "photo.png")
        shutil.copyfile(ROOT / "checks" / "attachments-preview.mp4", base / "video.mp4")
        env = dict(os.environ, UWA_STATE_DIR=str(base / "state"), HOME=folder,
                   USERPROFILE=folder, APPDATA=folder, LOCALAPPDATA=folder)
        with subprocess.Popen(["node", "checks/mobile-fixture.cjs", folder], cwd=ROOT, env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              text=True, encoding="utf-8") as process:
            def request(command=""):
                if command:
                    process.stdin.write(command + "\n")
                    process.stdin.flush()
                line = process.stdout.readline()
                if not line:
                    raise RuntimeError("Local proxy stopped before returning the test fixture")
                return json.loads(line)

            try:
                yield base, request
            finally:
                if process.poll() is None:
                    process.stdin.write("exit\n")
                    process.stdin.flush()
                    try:
                        process.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        raise
                assert process.returncode == 0


def run(browser, base, request, screenshots):
    ticket = request()
    origin = ticket["origin"]
    errors = []
    unexpected = []
    device = browser.new_context(
        viewport={"width": 390, "height": 844}, device_scale_factor=1,
        has_touch=True, is_mobile=True, ignore_https_errors=True, reduced_motion="reduce",
        color_scheme="light", locale="zh-CN", accept_downloads=True,
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 "
                   "(KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1")

    def route_local(route):
        url = route.request.url
        if url.startswith(origin + "/"):
            return route.continue_()
        if url.startswith(LAUNCH):
            rel = urlsplit(url).path[len("/mobile/"):] or "launch.html"
            if rel == "qr.png":
                raw = base64.b64decode(ticket["png"].split(",")[1])
                return route.fulfill(body=raw, content_type="image/png")
            if rel in {"launch.html", "phone.css", "connect.js", "manifest.webmanifest",
                       "icon-180.png", "icon-192.png", "icon-512.png",
                       "vendor/jsQR.js", "vendor/jsQR-LICENSE.txt"}:
                mime = ("text/javascript" if rel.endswith(".js") else
                        mimetypes.guess_type(rel)[0] or "application/octet-stream")
                return route.fulfill(path=MOBILE / rel, content_type=mime)
        unexpected.append(urlsplit(url).path)
        route.abort()

    # Intercept every request, including accidental requests to any third party.
    device.route("**/*", route_local)
    page = device.new_page()
    page.set_default_timeout(7500)
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda log: errors.append(log.text) if
            log.type == "error" and "Content Security Policy" in log.text else None)
    find = page.locator

    def check(name):
        overflow = page.evaluate("""() => [...document.querySelectorAll(
          'html,body,#app,#feed,#pair,#home,#thread,#log,.sheet,#composer,#messages,.choice,.tile,.pair-form'
        )].filter(n=>n.clientWidth && n.scrollWidth > n.clientWidth + 1)
        .map(n=>[n.id||n.className||n.nodeName,n.scrollWidth,n.clientWidth])""")
        assert not overflow, (name, overflow)
        assert not errors and not unexpected, (name, errors, unexpected)
        if screenshots:
            page.screenshot(path=screenshots / (name + ".png"), animations="disabled")

    def size(width=390, height=844, theme="light"):
        page.set_viewport_size({"width": width, "height": height})
        page.emulate_media(color_scheme=theme)

    def listing():
        expect(find("#items .tile").first).to_be_visible()
        expect(find("#home-alert")).to_be_hidden()
        expect(find("#space")).to_have_text("春日计划 · 界面与工作流")

    def back():
        find("#back").click()
        listing()

    def chat(title):
        find("#items .tile").filter(has_text=title).first.click()
        expect(find("#messages .bubble").first).to_be_visible()
        expect(find("#chat-alert")).to_be_hidden()

    # The launcher never posts pairing details. Feed the real QR code through
    # a synthetic MediaStream so that both QR detection and teardown run.
    page.add_init_script("""
        if (location.hostname === 'launcher.invalid') {
          delete window.BarcodeDetector;
          navigator.mediaDevices.getUserMedia = async () => {
            const img = new Image();
            img.src = './qr.png';
            await img.decode();
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 480;
            const draw = () => canvas.getContext('2d').drawImage(img,0,0);
            const stream = window.testStream = canvas.captureStream(10);
            const timer = setInterval(() => {
              if (stream.active) draw(); else clearInterval(timer);
            }, 100);
            draw();
            return stream;
          };
        }
    """)
    page.goto(LAUNCH)
    expect(find(".connect-card")).to_be_visible()
    check("launcher")
    find(".pair-form input").fill(ticket["url"])
    find(".pair-form button").click()
    expect(find("dialog .domain")).to_have_text(urlsplit(origin).netloc)
    find("dialog .icon").click()
    size(320, 568, "dark")
    check("launcher-small-dark")
    find(".pair-actions > .primary").click()
    expect(find("dialog .domain")).to_have_text(urlsplit(origin).netloc)
    assert page.evaluate("!!window.jsQR && !window.testStream.active")
    find("dialog .primary").click()
    listing()
    assert page.url == origin + "/"
    cookie = next(c for c in device.cookies() if c["name"] == "__Host-uwaMobile")
    assert cookie["httpOnly"] and cookie["secure"] and cookie["sameSite"] == "Strict"
    assert not page.evaluate("document.cookie || localStorage.length || sessionStorage.length")
    check("home-small-dark")
    page.reload()
    listing()
    for viewport in [(390, 844), (375, 812, "dark"), (430, 932), (844, 390), (834, 1112, "dark")]:
        size(*viewport)
        check("home-" + str(viewport[0]))
    size()
    find("#settings").click()
    expect(find(".sheet")).to_contain_text("可发送、停止和上传附件")
    check("settings")
    find(".sheet .primary").click()
    expect(find(".sheet")).to_contain_text("iPhone")
    check("install")
    find(".sheet .icon").click()
    find('[data-view="schedules"]').click()
    expect(find(".schedule")).to_have_count(2)
    check("schedules")
    find('[data-view="activities"]').click()
    expect(find("#items")).to_contain_text("核对移动端文案")
    check("activities")
    chat("核对移动端文案")
    expect(find("#draft")).to_have_value("关于「核对移动端文案」，")
    find("#draft").fill("")
    back()
    find('[data-view="sessions"]').click()
    chat("Milo")
    expect(find(".choice")).to_be_visible()
    expect(find(".choice input:checked")).to_have_count(0)
    expect(find(".choice [type=submit]")).to_be_disabled()
    check("choice")
    find(".choice .plain").click()
    expect(find(".choice")).to_contain_text("现在回答")
    find(".choice .plain").click()
    find(".choice label").first.click()
    find(".choice textarea").fill("请先准备十个邀请码。")
    size(320, 568, "dark")
    find("#log").evaluate("node=>node.scrollTop=node.scrollHeight")
    check("choice-small-dark")
    find(".choice [type=submit]").click()
    expect(find(".choice")).to_have_count(0)
    expect(find(".user").last).to_contain_text("我选择 先邀请小范围用户")
    expect(find(".user").last).to_contain_text("请先准备十个邀请码。")
    size()
    find("#draft").fill("请查看这两个附件。")
    find("#files").set_input_files([base / "photo.png", base / "readme.txt", base / "video.mp4"])
    expect(find(".upload")).to_have_count(3)
    expect(find("#send")).to_be_enabled()
    find(".upload").filter(has_text="video.mp4").locator("button").click()
    expect(find(".upload")).to_have_count(2)
    check("composer")
    find("#send").click()
    expect(find("#uploads")).to_be_hidden()
    expect(find(".user").last).to_contain_text("请查看这两个附件。")
    expect(find(".user .file-link")).to_contain_text("readme.txt")
    find(".user .photograph").click()
    expect(find(".large-photo")).to_be_visible()
    expect(find(".large-photo")).to_have_js_property("naturalWidth", 192)
    find(".sheet .icon").click()
    back()
    chat("预览文件和视频")
    player = find("video.movie")
    expect(player).to_be_visible()
    expect(player).to_have_js_property("videoWidth", 320)
    position = player.evaluate("""async v=>{
      v.muted=true;
      await v.play();
      const deadline=Date.now()+6000;
      while (v.currentTime<.25 && Date.now()<deadline) await new Promise(r=>setTimeout(r,80));
      v.pause();
      return v.currentTime;
    }""")
    assert position >= 0.25
    player.evaluate("v=>{v.currentTime=1.7}")
    expect(player).to_have_js_property("currentTime", 1.7)
    check("media")
    with page.expect_download() as dl:
        find(".file-link").click()
    assert dl.value.suggested_filename == "readme.txt"
    assert dl.value.path().read_bytes() == (base / "readme.txt").read_bytes()
    back()
    chat("创意小组")
    expect(find("#read-only")).to_be_visible()
    expect(find("#composer")).to_be_hidden()
    check("room")
    back()
    chat("完善移动体验")
    expect(find("#stop")).to_be_visible()
    expect(find("#draft")).to_have_attribute("placeholder", "加入发送队列")
    find("#stop").click()
    check("confirm-stop")
    find("dialog .plain").click()
    expect(find("#stop")).to_be_visible()
    find("#stop").click()
    find("dialog .danger").click()
    expect(find("#stop")).to_be_hidden()
    expect(find("#state")).to_contain_text("已停止")
    back()
    chat("长标题示例")
    expect(find(".bubble")).to_have_count(48)
    find("#earlier").click()
    expect(find(".bubble")).to_have_count(96)
    find("#earlier").click()
    expect(find(".bubble")).to_have_count(108)
    expect(find("#earlier")).to_be_hidden()
    expect(find(".bubble").first).to_contain_text("第 0 行")
    check("history")
    offset = find("#log").evaluate("n=>n.scrollTop")
    request("append")
    page.evaluate("window.dispatchEvent(new Event('online'))")
    expect(find(".bubble")).to_have_count(110)
    expect(find(".bubble").last).to_contain_text("已同步新消息")
    assert abs(find("#log").evaluate("n=>n.scrollTop") - offset) < 2
    assert len(set(find(".bubble").evaluate_all("nodes=>nodes.map(n=>n.dataset.msg)"))) == 110
    find("#latest").click()
    expect(find("#latest")).to_be_hidden()
    request("many")
    back()
    expect(find("#pages")).to_be_visible()
    find("#next").click()
    expect(find("#page-num")).to_have_text("2 / 3")
    find(".search input").fill("样例 72")
    expect(find(".tile")).to_have_count(1)
    expect(find(".tile")).to_contain_text("样例 72")
    find(".search input").fill("找不到的项目")
    expect(find(".blank")).to_be_visible()
    check("blank")
    # Reactivate after desktop revocation in the same browser's standalone view.
    ticket = request("revoke")
    page.evaluate("window.dispatchEvent(new Event('online'))")
    expect(find(".pair-error")).to_contain_text("已失效")
    expect(find("#messages")).to_be_empty()
    expect(find("#items")).to_be_empty()
    check("unpaired")
    find(".pair-form input").fill(ticket["code"][:5] + " " + ticket["code"][5:])
    find(".pair-form button").click()
    listing()
    request("read")
    page.reload()
    listing()
    chat("Milo")
    expect(find("#read-only")).to_be_visible()
    expect(find("#composer")).to_be_hidden()
    check("readonly")
    back()
    find("#settings").click()
    find(".sheet .danger").click()
    find(".sheet .danger").click()
    expect(find(".pair-error")).to_contain_text("已移除")
    assert not any(c["name"] == "__Host-uwaMobile" for c in device.cookies())
    device.close()
    assert not errors and not unexpected, (errors, unexpected)
    print("PASS phone HTTPS, Pages QR, touch layouts, history, choice, uploads, MP4, queue controls, revocation")


def main():
    parser = ArgumentParser()
    parser.add_argument("--screenshots", type=Path)
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    with fixture() as (base, request), sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv("UWA_BROWSER"), headless=True)
        try:
            run(browser, base, request, args.screenshots)
        finally:
            browser.close()


if __name__ == "__main__":
    main()
