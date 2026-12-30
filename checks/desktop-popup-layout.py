"""Physical browser interaction with the built Uwa CSS and production UI modules.
The fixture uses neutral local data, not a running daemon or real SSH workspace.
Run npm run build first; optionally set UWA_BROWSER and UWA_LAYOUT_SHOTS.
"""
import json
import os
import shutil
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent.parent
css = next((root / "dist/assets").glob("index-*.css")).name
shots = Path(os.environ["UWA_LAYOUT_SHOTS"]) if os.getenv("UWA_LAYOUT_SHOTS") else None
if shots:
    shots.mkdir(parents=True, exist_ok=True)

html = r'''<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/dist/assets/CSS_FILE"><body class="light rightOff">
<header class="window-chrome"><span class="wordmark">Uwa</span></header>
<aside id="botSidebar"><div class="sidebar-heading"><strong>Bots</strong></div><div id="records"></div><div class="sidebar-footer"><details id="project-menu" open><summary><u>3d-modeling</u></summary><div class="project-actions"><div class="workspace-heading">工作空间</div><nav id="projects"></nav></div></details></div></aside><main></main>
<script type="module">
import {mountActivityHeader} from '/activity-header.js';
import {openRemoteOverviewUI} from '/remote-overview-ui.js';
const ns='http://www.w3.org/2000/svg';
const icon=name=>{const s=document.createElementNS(ns,'svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('fill','none');s.setAttribute('stroke','currentColor');s.setAttribute('stroke-linecap','round');s.setAttribute('stroke-linejoin','round');s.setAttribute('aria-hidden','true');const p=document.createElementNS(ns,'path');p.setAttribute('d',name==='x'?'M18 6 6 18M6 6l12 12':name==='calendar-clock'?'M8 2v4m8-4v4M3 10h18M3 5h18v15H3zM12 13v4l2 1':'M3 7h7l2 2h9v10H3z');s.append(p);return s};
const el=(parent,tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text)n.textContent=text;parent.append(n);return n};
window.calls={switches:0,activity:0,remove:0,schedule:0,reads:0,opens:0};
// Same three sibling controls and attributes as sidebar() in app.js.
for(const [i,name] of ['3d-modeling','a-long-workspace-name-that-must-ellipsize-with-a-count','archive'].entries()){
 const row=el(document.querySelector('#projects'),'div','row workspace-row');
 const b=el(row,'button','workspace-open'+(i===0?' selected':''));b.setAttribute('aria-current',String(i===0));b.append(icon('folder'));const u=el(b,'u','',name);el(u,'small','directoryLabel','本地 · /fixture/'+name);b.onclick=()=>calls.switches++;
 const badge=el(row,'button','project-activity');el(badge,'span','project-activity-count',i<2?'1':'');badge.hidden=i===2;badge.dataset.state=i===0?'attention':'queued';badge.setAttribute('aria-haspopup','dialog');badge.setAttribute('aria-label','查看工作空间活动');badge.onclick=()=>calls.activity++;
 const close=el(row,'button','workspace-remove');close.append(icon('x'));el(close,'u');close.setAttribute('aria-label','移除工作空间');close.onclick=()=>{calls.remove++;row.remove()};
}
window.showActivity=()=>{const d=el(document.body,'dialog','inbox execution-inbox activity-center-dialog');d.setAttribute('aria-label','活动中心');mountActivityHeader(d,{title:'活动中心',scope:'所有工作区',icon,onSchedule:()=>{calls.schedule++;d.close()},onClose:()=>d.close()});const search=el(d,'input');search.placeholder='搜索活动、工作群、项目或 Bot';const center=el(d,'section','activity-center');const filters=el(center,'div','activity-filters');for(const text of ['全部  1','需处理  1','运行中','排队中','待继续','已完成'])el(filters,'button','',text);const list=el(center,'div','activity-results');const item=el(list,'button');item.append(icon('folder'));const desc=el(item,'div');el(desc,'strong','','检查界面布局');el(desc,'small','','3d-modeling · 等待确认');d.onclose=()=>d.remove();d.showModal();search.focus();};
window.showOverview=(count)=>{const rows=Array.from({length:count},(_,i)=>({target:'fixture-only',root:'/fixture/ssh-'+i,binding:{nodeId:'fixture-node-'+i},label:i===0?'ssh-workspace · /fixture/modeling':'long-workspace-'+i+'-'+'X'.repeat(36)}));const entries=new Map();openRemoteOverviewUI({projects:()=>rows,status:p=>({entry:entries.get(p.root),ready:entries.has(p.root),visible:entries.has(p.root),canRead:true,note:'已验证的本地测试夹具'}),refresh:async p=>{calls.reads++;entries.set(p.root,{readAt:Date.now(),overview:{binding:{nodeId:p.binding.nodeId,root:p.root,base:'c'.repeat(40),branch:'main'},bots:[{id:'fixture-bot',name:'Fixture Bot '+ 'long-name'.repeat(5),primaryId:'primary',sessions:[{id:'primary',kind:'primary',taskCounts:{running:1,cancelling:0,unknown:0},queueCounts:{pending:0,blocked:0,unknown:0},paused:false}]}]}})},open:async()=>{calls.opens++},workspaceLabel:p=>p.label})};
window.fixtureReady=true;
</script></body></html>'''.replace("CSS_FILE", css)


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/fixture":
            data = html.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        else:
            super().do_GET()

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(root), **kwargs)


def rect(locator):
    value = locator.bounding_box()
    assert value, "missing visible geometry"
    return value


def point(page, locator, click=False):
    r = rect(locator)
    x, y = r["x"] + r["width"] / 2, r["y"] + r["height"] / 2
    page.mouse.move(x, y)
    if click:
        page.mouse.click(x, y)


def shot(locator, name):
    if shots:
        locator.screenshot(path=shots / (name + ".png"), animations="disabled")


def fill(row):
    return row.evaluate("el=>[getComputedStyle(el).backgroundColor,getComputedStyle(el).backgroundImage]")


def square(close):
    r = rect(close)
    assert r["width"] == r["height"] == 32, r
    glyph = rect(close.locator("svg"))
    assert abs(glyph["x"] + glyph["width"]/2 - r["x"] - 16) <= 1, (r, glyph)
    assert abs(glyph["y"] + glyph["height"]/2 - r["y"] - 16) <= 1, (r, glyph)
    assert close.evaluate("el=>getComputedStyle(el).aspectRatio") == "1 / 1"
    assert close.evaluate("el=>getComputedStyle(el).padding") == "0px"
    return r


def activity_header(page):
    dialog = page.locator(".activity-center-dialog")
    close = dialog.get_by_role("button", name="关闭活动中心")
    schedule = dialog.locator(".activity-dialog-schedule")
    title = dialog.locator(".activity-dialog-identity")
    page.mouse.move(5, 5)
    original = square(close)
    assert close.evaluate("el=>getComputedStyle(el).backgroundColor") == "rgba(0, 0, 0, 0)"
    point(page, close)
    assert square(close) == original
    schedule.focus()
    page.keyboard.press("Tab")
    assert close.evaluate("el=>el===document.activeElement && el.matches(':focus-visible')")
    assert square(close) == original
    assert close.evaluate("el=>getComputedStyle(el).backgroundColor") == "rgba(0, 0, 0, 0)"
    assert close.locator("u").count() == 0
    r, a, t = rect(close), rect(schedule), rect(title)
    assert abs(r["y"]+16 - a["y"]-a["height"]/2) <= 1
    assert t["x"]+t["width"] <= a["x"]+1
    assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth+1")
    return dialog, close


with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path=os.getenv("UWA_BROWSER") or shutil.which("chromium"), args=["--disable-gpu"])
    page = browser.new_page(viewport={"width":1040,"height":760}, color_scheme="light", reduced_motion="reduce")
    page.set_default_timeout(10000)
    errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
    page.goto(f"http://127.0.0.1:{server.server_port}/fixture")
    page.wait_for_function("window.fixtureReady===true")
    rows = page.locator(".workspace-row")
    assert rows.count()==3
    current, other, empty = rows.nth(0), rows.nth(1), rows.nth(2)
    for row in (current,other):
        fills=[]
        for cls in (".workspace-open",".project-activity",".workspace-remove"):
            point(page,row.locator(cls))
            assert row.locator(":scope > button").evaluate_all("bs=>bs.every(b=>getComputedStyle(b).backgroundColor==='rgba(0, 0, 0, 0)')")
            fills.append(fill(row))
        assert len({tuple(f) for f in fills})==1 and fills[0][0]!="rgba(0, 0, 0, 0)" and "linear-gradient" in fills[0][1],fills
    # The number has an independent hairline circle, not a filled button.
    # It remains inside the original clickable 34×26 activity target.
    for theme in ("light", "dark"):
        page.evaluate("(theme)=>{document.body.classList.remove('light','dark');document.body.classList.add(theme)}",theme)
        for row in (current,other):
            badge=row.locator(".project-activity")
            count=badge.locator(".project-activity-count")
            for number in ("1","9","12","99+","1"):
                count.evaluate("(el,value)=>el.textContent=value",number)
                r=rect(count); target=rect(badge)
                assert r["height"]==20 and (r["width"]==20 if len(number)==1 else 20<r["width"]<=target["width"]), (number,r,target)
                assert abs(r["x"]+r["width"]/2-target["x"]-target["width"]/2)<=.5
                assert abs(r["y"]+r["height"]/2-target["y"]-target["height"]/2)<=.5
                for mode in ("normal","hover","focus"):
                    if mode=="hover": point(page,badge)
                    elif mode=="focus": badge.focus()
                    else: page.mouse.move(5,5);badge.evaluate("el=>el.blur()")
                    assert count.evaluate("el=>{const s=getComputedStyle(el);return s.borderTopWidth==='1px'&&s.borderTopColor===s.color&&s.backgroundColor==='rgba(0, 0, 0, 0)'&&s.borderRadius==='999px'}")
                    assert rect(count)==r
            count.evaluate("el=>el.textContent='1'")
    page.evaluate("document.activeElement?.blur();document.body.classList.remove('dark');document.body.classList.add('light')")
    current.locator(".project-activity-count").evaluate("el=>el.textContent='1'")
    other.locator(".project-activity-count").evaluate("el=>el.textContent='99+'")
    point(page,other.locator(".workspace-open"))
    shot(page.locator("#project-menu .project-actions"),"workspace-badge-multiple")
    other.locator(".project-activity-count").evaluate("el=>el.textContent='1'")
    print("badge: exact 20×20 circles; double/multi-digit pill fits 34px target; transparent 1px stroke; light/dark normal/hover/focus verified",flush=True)
    point(page,other.locator(".workspace-open"))
    assert other.locator(".workspace-open u").evaluate("el=>el.scrollWidth>el.clientWidth")
    assert fill(empty)[1]=="none"
    shot(page.locator("#project-menu .project-actions"),"workspace-row")
    page.evaluate("document.body.classList.remove('light');document.body.classList.add('dark')")
    shot(page.locator("#project-menu .project-actions"),"workspace-badge-dark")
    page.evaluate("document.body.classList.remove('dark');document.body.classList.add('light')")
    point(page,other.locator(".project-activity"),True)
    assert page.evaluate("[calls.activity,calls.switches]")==[1,0]
    point(page,empty.locator(".workspace-remove"),True)
    assert rows.count()==2 and page.evaluate("[calls.remove,calls.switches]")==[1,0]
    print("workspace rows: real pointer hover and independent clicks verified",flush=True)
    page.evaluate("showActivity()")
    activity,close=activity_header(page)
    page.mouse.move(5,5);activity.locator("input").focus();shot(activity,"activity-center")
    page.set_viewport_size({"width":360,"height":480})
    activity,close=activity_header(page)
    shot(activity,"activity-center-narrow")
    point(page,close,True);expect(activity).to_have_count(0)
    page.evaluate("showActivity()")
    page.keyboard.press("Escape");expect(activity).to_have_count(0)
    page.evaluate("showActivity()")
    point(page,activity.locator(".activity-dialog-schedule"),True)
    assert page.evaluate("calls.schedule")==1;expect(activity).to_have_count(0)
    print("activity center: exact 32x32, centered icon, hover/focus, close/Escape/schedule, narrow verified",flush=True)
    page.set_viewport_size({"width":1040,"height":760})
    page.evaluate("showOverview(1)")
    overview=page.locator(".remote-overview-dialog");body=overview.locator(".remote-overview-body");header=overview.locator(".execution-inbox-header");intro=overview.locator(".remote-overview-intro");workspaces=overview.locator(".remote-overview-workspaces");bots=overview.locator(".remote-overview-bots")
    for node in (body,workspaces,bots): assert node.evaluate("el=>getComputedStyle(el).position")=="static"
    assert rect(header)["y"]+rect(header)["height"]<=rect(intro)["y"]+1
    assert rect(intro)["y"]+rect(intro)["height"]<=rect(body)["y"]+1
    assert rect(workspaces)["y"]+rect(workspaces)["height"]<=rect(bots)["y"]+1
    assert page.evaluate("[calls.reads,calls.opens]")==[0,0]
    shot(overview,"ssh-overview")
    point(page,overview.get_by_role("button",name="关闭"),True);expect(overview).to_have_count(0)
    page.set_viewport_size({"width":340,"height":420})
    page.evaluate("showOverview(18)")
    assert body.evaluate("el=>el.scrollHeight>el.clientHeight && el.scrollWidth<=el.clientWidth+1")
    before=rect(header);body.focus();page.keyboard.press("PageDown")
    page.wait_for_function("document.querySelector('.remote-overview-body').scrollTop>0")
    assert rect(header)==before
    page.wait_for_timeout(350)
    body.evaluate("el=>el.scrollTo({top:0,behavior:'instant'})")
    page.wait_for_function("document.querySelector('.remote-overview-body').scrollTop===0")
    read=workspaces.locator(".remote-overview-workspace").first.get_by_role("button",name="读取")
    r=rect(read); x,y=r["x"]+r["width"]/2,r["y"]+r["height"]/2
    assert read.evaluate("(el,p)=>el.contains(document.elementFromPoint(...p))",[x,y]), (r, page.evaluate("p=>document.elementFromPoint(...p)?.outerHTML",[x,y]))
    point(page,read,True)
    page.wait_for_function("calls.reads===1")
    expect(overview.locator(".remote-overview-bot")).to_have_count(1)
    assert page.evaluate("[calls.reads,calls.opens]")==[1,0]
    shot(overview,"ssh-overview-narrow")
    body.evaluate("el=>el.scrollTop=el.scrollHeight")
    assert rect(workspaces)["y"]+rect(workspaces)["height"]<=rect(bots)["y"]+1
    assert rect(header)==before
    shot(overview,"ssh-overview-scrolled")
    point(page,overview.get_by_role("button",name="关闭"),True);expect(overview).to_have_count(0)
    assert not errors,errors
    print(json.dumps({"workspace_rows":"pass","activity_close_32x32":"pass","remote_overview_flow_and_explicit_read":"pass","page_errors":errors},ensure_ascii=False),flush=True)
    browser.close()
