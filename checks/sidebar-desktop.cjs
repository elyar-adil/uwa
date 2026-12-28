// Exercise the real Electron desktop with an isolated synthetic workspace.
// npm ci && npm run build; xvfb-run -a electron --no-sandbox checks/sidebar-desktop.cjs
// Set UWA_SIDEBAR_SHOTS to an existing directory to capture actual UI PNGs.
const { app, dialog } = require("electron");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-sidebar-fixture-"));
for (const key of ["HOME","USERPROFILE","APPDATA","LOCALAPPDATA","XDG_CONFIG_HOME","XDG_CACHE_HOME"])
  process.env[key]=root;
for (const key of ["UWA_BOT_TOKEN","UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME"])
  delete process.env[key];
app.setPath("home",root);
app.setPath("appData",root);
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-features","CalculateNativeWinOcclusion");
app.disableHardwareAcceleration();
const repo = path.join(root, "atlas");
const website = path.join(root, "website");
fs.mkdirSync(website);
fs.mkdirSync(repo);
fs.mkdirSync(path.join(repo, "src"));
fs.writeFileSync(path.join(repo, "src/cache.cjs"), "exports.read = (cache, key) => cache.get(key);\n");
fs.writeFileSync(path.join(repo, "cache.test.cjs"), `const {test}=require('node:test'); const assert=require('node:assert/strict'); const {read}=require('./src/cache.cjs');
test('cache hit',()=>assert.equal(read(new Map([['id',42]]),'id'),42)); test('cache miss',()=>assert.equal(read(new Map(),'missing'),undefined));\n`);
fs.writeFileSync(path.join(repo, "README.md"), "# Atlas\nSynthetic project for UI acceptance.\n");
fs.writeFileSync(path.join(repo, "package.json"), '{"name":"atlas-fixture","scripts":{"test":"node --test"}}');
const git = (...args) => execFileSync("git", args, { cwd: repo });
git("init", "-q", "-b", "main"); git("add", "."); git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "Fixture");
const adapter = [
  "#!/usr/bin/env node",
  "const {spawnSync}=require('node:child_process');",
  "if(process.argv[2]==='models'){console.log('fixture/demo');process.exit(0)}",
  "if(process.argv.includes('--version')){console.log('fixture 1.0');process.exit(0)}",
  "let p='';process.stdin.setEncoding('utf8').on('data',s=>p+=s).on('end',()=>{",
  "  if(p.includes('检查缓存逻辑')||p.includes('核对登录页布局')){",
  "    const goal=p.includes('检查缓存逻辑')?'检查缓存逻辑':'核对登录页布局';",
  "    if(p.includes('检查缓存逻辑')&&p.includes('核对登录页布局'))throw Error('crossed activity contexts');",
  "    if(p.includes('补上缓存测试并更新文档')!==(goal==='检查缓存逻辑'))throw Error('project steps were separated');",
  "    require('node:fs').writeFileSync('assignment.txt',goal,{flag:'wx'});",
  "    const id=p.match(/\\x60{3}uwa-activities\\s+\\[\\{\"id\":\"([^\"]+)\"/)[1], fence=String.fromCharCode(96,96,96);",
  "    const text='OK\\n'+fence+'uwa-activities\\n'+JSON.stringify([{id,title:goal,state:'done',note:goal==='检查缓存逻辑'?'已核对缓存逻辑，补充了测试和使用说明。':'已核对登录页在桌面和窄屏下的布局。'}])+'\\n'+fence;",
  "    console.log(JSON.stringify({type:'text',part:{text}}));return;",
  "  }",
  "  if(p.includes('继续运行完整验证')){console.log(JSON.stringify({type:'text',part:{text:'正在执行完整验证…'}}));setInterval(()=>{},1000);return}",
  "  const r=spawnSync(process.execPath,['--test'],{encoding:'utf8'});",
  "  const text=r.status===0?'## 缓存行为已验证\\n\\n示例项目的缓存读取路径保持简洁，两个边界用例均通过。\\n\\n- 命中：返回已保存的值。\\n- 未命中：返回 `undefined`，由调用者处理。\\n\\n**实际校验**\\n\\n```sh\\nnode --test\\n# 2 tests passed · exit 0\\n```\\n\\n当前为隔离的演示工程，使用确定性测试适配器。':'验证失败：'+r.stderr;",
  "  console.log(JSON.stringify({type:'text',part:{text}}));process.exit(r.status||0);",
  "});",
].join("\n");
if(process.platform==="win32"){
  const gitBin=execFileSync("where.exe",["git.exe"],{encoding:"utf8",windowsHide:true}).trim().split(/\r?\n/)[0];
  const node=execFileSync("where.exe",["node.exe"],{encoding:"utf8",windowsHide:true}).trim().split(/\r?\n/)[0];
  assert(fs.existsSync(gitBin)&&fs.existsSync(node));
  fs.writeFileSync(path.join(root,"adapter.cjs"),adapter);
  fs.writeFileSync(path.join(root,"opencode.cmd"),'@echo off\r\n"'+node+'" "%~dp0adapter.cjs" %*\r\n');
  process.env.PATH=[root,path.dirname(gitBin),process.env.SystemRoot,path.join(process.env.SystemRoot,"System32")].join(path.delimiter);
  assert.equal(execFileSync("where.exe",["opencode"],{encoding:"utf8",windowsHide:true}).trim().toLowerCase(),path.join(root,"opencode.cmd").toLowerCase());
} else {
  fs.writeFileSync(path.join(root, "opencode"), adapter, { mode: 0o755 });
  process.env.PATH = root + path.delimiter + process.env.PATH;
}
process.env.UWA_STATE_DIR = path.join(root, "state");
app.setPath("userData", path.join(root, "ui"));
dialog.showOpenDialog = async () => ({ filePaths: [repo], canceled: false });
dialog.showErrorBox = (title, details) => { console.error(title, details); app.exit(1); };
const cli = (...args) => JSON.parse(execFileSync(process.execPath, [path.join(__dirname, "../cli.cjs"), ...args], {
  encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 7000,
}));
function cleanup() {
  try {
    for (const item of cli("task", "list").filter(t => ["running", "queued", "cancelling"].includes(t.state))) {
      try { cli("bot", "stop", item.id); } catch {}
    }
    for (let i=0;i<10;i++) {
      try { cli("service", "stop"); break; }
      catch { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,150); }
    }
  } catch {}
}
const timeout = setTimeout(() => { console.error("Sidebar fixture timeout"); cleanup(); app.exit(2); }, 90000);
app.on("browser-window-created", (_, w) => {
  w.setPosition(-16000,-16000);
  const c = w.webContents, js = (code) => c.executeJavaScript(code);
  c.setBackgroundThrottling(false);
  c.session.webRequest.onBeforeRequest({urls:["https://*/*"]},(_,done)=>done({cancel:true}));
  c.on("console-message", (_,event) => {if(event.level>=2) console.log("RENDERER",event.message)});
  async function wait(code) {
    const deadline = Date.now() + 10000;
    while (!(await js(code))) {
      if (Date.now() > deadline) throw new Error("UI did not reach " + code + "\n" + await js("document.body.innerText.slice(0,2400)"));
      await new Promise(r => setTimeout(r, 80));
    }
  }
  const frame = () => js("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))");
  async function resize(width,height) {
    // On Windows the frameless window still has a resize border. Electron's
    // setContentSize adds it on top of the requested viewport at some DPI.
    const min=w.getMinimumSize();
    w.setMinimumSize(Math.min(min[0],width-32),Math.min(min[1],height-32));
    let outerWidth=width,outerHeight=height;
    for(let attempt=0;attempt<4;attempt++){
      w.setSize(outerWidth,outerHeight);
      await frame();
      const [iw,ih]=await js("[innerWidth,innerHeight]");
      console.log("RESIZE",w.getBounds(),w.getContentBounds(),[iw,ih]);
      if(Math.abs(iw-width)<=1 && Math.abs(ih-height)<=1)break;
      outerWidth+=width-iw;outerHeight+=height-ih;
    }
    await wait(`Math.abs(innerWidth-${width})<=1 && Math.abs(innerHeight-${height})<=1`);
  }
  const card = name => `[...document.querySelectorAll('#records .bot-card')].find(x=>x.querySelector('.botName u,.groupName u')?.textContent===${JSON.stringify(name)})`;
  const selectThread = async (name, title) => {
    await wait(`${card(name)}.querySelectorAll('.thread').length>0`);
    await js(`[...${card(name)}.querySelectorAll('.thread')].find(b=>b.title===${JSON.stringify(title)}).click()`);
    await wait(`${card(name)}.querySelector('.thread.active')?.title===${JSON.stringify(title)}`);
  };
  const createBot = async (name,role) => {
    await js(`document.querySelector('#createBot').click();document.querySelector('#fields input[name=name]').value=${JSON.stringify(name)};document.querySelector('#fields input[name=role]').value=${JSON.stringify(role)};document.querySelector('#fields select').value='opencode';document.querySelector('#modal').requestSubmit()`);
    await wait(`!document.querySelector('dialog').open && !!${card(name)}`);
  };
  const send = async text => {
    await js(`{const b=document.querySelector('#brief');b.value=${JSON.stringify(text)};b.dispatchEvent(new Event('input',{bubbles:true}));b.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));}`);
  };
  const completed = () => wait("document.querySelector('#stopDispatch')?.hidden && document.querySelector('.log')?.textContent.includes('缓存行为已验证')");
  const theme = async value => {
    console.log("THEME",value);
    await js("document.querySelector('#settings').click()");
    await wait("document.querySelector('.preferences').open");
    await js(`{const s=document.querySelector('select[aria-label=外观]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))}`);
    await js("document.querySelector('.preferences').close()");
    await frame();
    await js("Promise.all(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished.catch(()=>{}))).then(()=>true)");
    assert.equal(await js("document.body.classList.contains('light')"), value === "light");
  };
  async function screenshot(name) {
    if (!process.env.UWA_SIDEBAR_SHOTS) return;
    await frame();
    const png = await c.capturePage();
    assert(!png.isEmpty());
    fs.writeFileSync(path.join(process.env.UWA_SIDEBAR_SHOTS, name+".png"), png.toPNG());
    console.log("CAPTURE",name,png.getSize());
  }
  async function verifyLayout(label) {
    const data = await js(`(()=>{const sidebar=document.querySelector('body>aside'), h=document.querySelector('.window-chrome'), header=document.querySelector('main>header'), logo=document.querySelector('.wordmark svg'), collapse=document.querySelector('#collapse'), rec=document.querySelector('#records'), tabs=document.querySelector('#openTabs'), body=document.body;const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};return {viewport:[innerWidth,innerHeight],sidebar:rect(sidebar),header:rect(header),titlebar:rect(h),logo:rect(logo),collapse:rect(collapse),records:[rec.scrollWidth,rec.clientWidth],tabs:[tabs.scrollWidth,tabs.clientWidth],threadLabels:[...rec.querySelectorAll('.thread u')].filter(x=>x.getBoundingClientRect().width>0).map(x=>x.getBoundingClientRect().width),draggable:getComputedStyle(header).webkitAppRegion,buttonDrag:getComputedStyle(collapse).webkitAppRegion};})()`);
    assert(data.collapse.right <= data.logo.left - 7,label+": brand and collapse overlap");
    assert(Math.abs((data.logo.top+data.logo.bottom)/2-(data.collapse.top+data.collapse.bottom)/2)<=0.5,label+": logo and toggle centerline");
    assert(Math.abs(data.titlebar.height-data.header.height)<=1,label+": titlebar misalignment");
    assert(data.records[0] <= data.records[1]+1,label+": sidebar horizontal overflow");
    assert(data.threadLabels.every(x=>x>=12),label+": unreadable thread label");
    assert.equal(data.draggable,"drag");assert.equal(data.buttonDrag,"no-drag");
    const cards = await js(`[...document.querySelectorAll('#records .bot-card')].map(card=>{const head=card.querySelector('.contact'), plus=head.querySelector('.newThread'), avatar=head.querySelector('.botAvatar,.groupTile'), name=head.querySelector('.botName u,.groupName u');const rect=e=>e.getBoundingClientRect();const p=rect(plus),a=rect(avatar),n=rect(name);return {name:name.textContent,clipped:name.scrollWidth>name.clientWidth,plus:p.width,plusHeight:p.height,plusRight:p.right,iconCenter:(p.top+p.bottom)/2,avatarCenter:(a.top+a.bottom)/2,nameRight:n.right,plusLeft:p.left,headerButtons:head.querySelectorAll('button').length,headerSvg:head.querySelectorAll('.newThread svg').length,visibleThreads:[...card.querySelectorAll('.thread')].every(t=>rect(t).height>0)}})`);
    assert(cards.every(x=>x.plus===30 && x.plusHeight===30 && Math.abs(x.iconCenter-x.avatarCenter)<1 && x.nameRight<=x.plusLeft-7 && x.visibleThreads),label+": card layout/always-visible history");
    assert(cards.every(x=>x.plusRight===cards[0].plusRight && x.headerSvg===1 && x.headerButtons<=3),label+": plus alignment and header controls");
    assert(cards.some(x=>x.name.includes("Long review") && x.clipped),label+": long-name truncation");
    const queue = await js(`(()=>{const q=document.querySelector('#sendQueue'),i=document.querySelector('#brief'),stop=document.querySelector('#stopDispatch'),send=document.querySelector('#dispatch'),l=q.querySelector('.queueList');const rect=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}};return {queue:rect(q),input:rect(i),send:rect(send),stop:rect(stop),list:[l.scrollHeight,l.clientHeight],pending:q.querySelectorAll('.queueEntry[data-state=pending]').length}})()`);
    assert.equal(queue.pending,3,label+": wrong pending count");
    assert(queue.queue.bottom <= queue.input.top+1,label+": queue overlaps input");
    assert(queue.input.bottom <= queue.stop.top+1 && queue.stop.right <= queue.send.left+1,label+": input/stop/send overlap");
    console.log("LAYOUT",label,JSON.stringify(data),"QUEUE",JSON.stringify(queue));
  }
  c.once("did-finish-load", async () => {
    try {
      await wait("document.body.classList.contains('starting')");
      assert.equal(await js("document.querySelector('.sidebar-heading strong').textContent"), "Bots");
      await js("document.querySelector('#openLocal').click()");
      await wait("document.querySelector('#projectName').textContent==='atlas'");
      await createBot("Luna","缓存实现");
      await wait(`${card("Luna")}.querySelector('.primary-thread.selected-thread')!==null`);
      await send("检查缓存模块"); await completed();
      await js(`${card("Luna")}.querySelector('.newThread').click()`);
      await wait("!!document.querySelector('#soloEngine')");
      const title = "梳理缓存命中与失效的边界条件";
      await send(title); await completed();
      await createBot("Koda · Long review name for truncation","代码审查");
      await js("document.querySelector('#openTabs .current .tab-close').click()");
      await createBot("Pico","验证测试");
      await js("document.querySelector('#openTabs .current .tab-close').click()");
      await js(`document.querySelector('#createGroup').click();document.querySelector('#fields input[name=name]').value='Atlas 工作群';const [member,workflow]=document.querySelectorAll('#fields select');for(let i=0;i<3;i++){member.selectedIndex=1;member.dispatchEvent(new Event('change'))}workflow.value='room';document.querySelector('#modal').requestSubmit()`);
      await wait("!!document.querySelector('.group-card .thread')");
      assert.equal(await js("document.querySelectorAll('.group-card .member-portraits .avatar').length"),3);
      await send("确认本轮开发分工");
      await wait("document.querySelector('#roomLog')?.textContent.includes('缓存行为已验证')");
      await wait("!document.querySelector('.group-card .running')");
      assert.equal(await js("document.querySelectorAll('#records .botName').length"),3);
      assert.equal(await js("document.querySelectorAll('#records .groupName').length"),1);
      assert.equal(await js("document.querySelector('.sidebar-section-heading strong').textContent"),"工作群");
      assert.equal(await js(`${card("Luna")}.querySelectorAll('.thread').length`),2);
      // Bot names open their existing primary, histories stay visible, and only
      // the trailing plus creates a conversation. Empty cards remain compact.
      const longName="Koda · Long review name for truncation";
      assert(await js(`${card(longName)}.querySelector('.botName').textContent===${JSON.stringify(longName)}`));
      assert(await js(`${card(longName)}.querySelectorAll('.thread').length===1 && !${card(longName)}.querySelector('.primary-thread .removeThread')`));
      assert(await js(`!${card("Luna")}.querySelector('[aria-expanded]') && ${card("Luna")}.querySelector('.botName').tagName==='BUTTON'`));
      const tabCount=await js("document.querySelectorAll('#openTabs .tabItem').length");
      await js(`${card("Luna")}.querySelector('.botName').click()`);
      await wait(`${card("Luna")}.querySelector('.primary-thread.selected-thread')!==null`);
      assert.equal(await js("document.querySelectorAll('#openTabs .tabItem').length"),tabCount);
      // Keyboard activation on avatar and plus, no dead header focus.
      await js(`${card("Pico")}.querySelector('.botAvatar').focus()`);
      c.sendInputEvent({type:"keyDown",keyCode:"Tab"}); c.sendInputEvent({type:"keyUp",keyCode:"Tab"});
      await wait(`document.activeElement===${card("Pico")}.querySelector('.botName')`);
      c.sendInputEvent({type:"keyDown",keyCode:"Tab"}); c.sendInputEvent({type:"keyUp",keyCode:"Tab"});
      await wait(`document.activeElement===${card("Pico")}.querySelector('.newThread')`);
      c.sendInputEvent({type:"keyDown",keyCode:"Space"});c.sendInputEvent({type:"char",keyCode:" "});c.sendInputEvent({type:"keyUp",keyCode:"Space"});
      await wait(`${card("Pico")}.querySelectorAll('.thread').length===2 && !!document.querySelector('#soloEngine')`);
      await js("document.querySelector('#openTabs .current .tab-close').click()");
      await wait(`${card("Pico")}.querySelectorAll('.thread').length===1`);
      await js(`${card("Pico")}.querySelector('.botAvatar').click()`);
      await wait("document.querySelector('.botSettings') && document.querySelector('#openTabs .current .tab-open').title.includes('Pico · 设置')");
      await js("document.querySelector('#openTabs .current .tab-close').click()");
      // Verify history selection, contextual tabs, destructive action confirmation.
      await selectThread("Luna","主会话");
      assert(await js("document.querySelector('#openTabs .current .tab-open').title.includes('Luna · 主会话')"));
      assert(await js(`!${card("Luna")}.querySelector('.primary-thread .removeThread') && document.querySelector('.lane .log').textContent.includes('缓存行为已验证')`));
      await selectThread("Luna",title);
      await js(`${card("Luna")}.querySelector('.threadLine.selected-thread .removeThread').click()`);
      await wait("document.querySelector('#modal h3').textContent==='删除会话？'");
      await js("document.querySelector('#cancel').click()");
      assert.equal(await js(`${card("Luna")}.querySelectorAll('.thread').length`),2);
      await selectThread("Luna",title);
      await send("继续运行完整验证");
      await wait(`${card("Luna")}.querySelector('.thread-running')!==null`);
      const queuedTexts=["请补查缓存未命中路径", "补充边界测试，不修改公共接口", "整理 diff 与测试结论"];
      for (const [i,text] of queuedTexts.entries()) {
        await send(text);
        await wait(`${card("Luna")}.querySelector('.thread-queue')?.textContent.trim()==='${i+1} 排队' && document.querySelectorAll('#sendQueue .queueEntry[data-state=pending]').length===${i+1}`);
      }
      assert(await js("document.querySelector('#sendQueue .queueHeader').textContent.includes('3 条待发送')"));
      assert.deepEqual(await js("[...document.querySelectorAll('#sendQueue .queueEntry[data-state=pending] .queueText')].map(x=>x.textContent)"),queuedTexts);
      assert(await js(`${card("Luna")}.querySelector('.thread-running .running')!==null && ${card("Luna")}.querySelector('.thread-queue')!==null`));
      assert.equal(await js(`${card("Luna")}.querySelectorAll('.thread').length`),2);
      assert(await js(`${card("Luna")}.querySelector('.thread-queue')?.textContent.trim()==='3 排队'`));
      // Actual screenshots at native Electron size in both themes; no photos or personal data.
      await resize(1360,880);
      await js("if(!document.body.classList.contains('rightOff'))document.querySelector('#side').click()");
      await theme("light"); await verifyLayout("light desktop"); await js("{const q=document.querySelector('#sendQueue .queueList');q.scrollTop=q.scrollHeight;const log=document.querySelector('.lane.focused .log');if(log)log.scrollTop=0}"); await screenshot("uwa-sidebar-light");
      await theme("dark"); await verifyLayout("dark desktop"); await js("{const q=document.querySelector('#sendQueue .queueList');q.scrollTop=q.scrollHeight;const log=document.querySelector('.lane.focused .log');if(log)log.scrollTop=0}"); await screenshot("uwa-sidebar-dark");
      // The right project inspector remains usable at wide widths.
      await js("document.querySelector('#side').click();document.querySelector('#files').click()");
      await wait("!document.body.classList.contains('rightOff')");
      await verifyLayout("wide inspector"); await js("{const q=document.querySelector('#sendQueue .queueList');q.scrollTop=q.scrollHeight;const log=document.querySelector('.lane.focused .log');if(log)log.scrollTop=0}"); await screenshot("uwa-sidebar-dark-inspector");
      await js("document.querySelector('#side').click()");
      await resize(920,600);
      await theme("light"); await verifyLayout("light 920x600"); await js("{const q=document.querySelector('#sendQueue .queueList');q.scrollTop=q.scrollHeight}"); await screenshot("uwa-sidebar-narrow");
      // The same single hit target, focus, branding and layout survive
      // collapse/expand on the actual desktop at both widths; then assert
      // the Mac CSS safe area without fabricating native macOS controls.
      const toggleState = () => js(`(()=>{const e=document.querySelector('#collapse'),mark=document.querySelector('.wordmark svg'),chrome=document.querySelector('.window-chrome'),head=document.querySelector('main>header');const rect=x=>{const r=x.getBoundingClientRect();return [r.x,r.y,r.width,r.height]};return {button:rect(e),mark:rect(mark),chrome:rect(chrome),aria:e.getAttribute('aria-expanded'),hidden:getComputedStyle(document.querySelector('#botSidebar')).display==='none',focus:document.activeElement===e,same:e===window.__fixtureSidebarToggle,count:document.querySelectorAll('#collapse,#expand').length,drag:getComputedStyle(chrome).webkitAppRegion,noDrag:getComputedStyle(e).webkitAppRegion,headPadding:parseFloat(getComputedStyle(head).paddingLeft),headLeft:head.getBoundingClientRect().left,hit:document.elementFromPoint(e.getBoundingClientRect().x+16,e.getBoundingClientRect().y+16)?.closest('#collapse')===e}})()`);
      async function fixedToggle(label,mac=false){
        await js("window.__fixtureSidebarToggle=document.querySelector('#collapse');window.__fixtureSidebarToggle.focus()");
        const first=await toggleState();
        assert.equal(first.count,1);assert.equal(first.aria,"true");assert(!first.hidden);assert(first.hit);
        assert.equal(first.drag,"drag");assert.equal(first.noDrag,"no-drag");
        assert.equal(first.headLeft,first.chrome[2]);
        assert.equal(await js("getComputedStyle(document.querySelector('.wordmark')).webkitAppRegion"),"drag");
        if(mac)assert(first.button[0]>=92 && first.mark[0]>=first.button[0]+40);
        assert.equal(first.button[1]+first.button[3]/2,26);
        assert.equal(first.mark[1]+first.mark[3]/2,26);
        c.sendInputEvent({type:"keyDown",keyCode:"Space"});c.sendInputEvent({type:"char",keyCode:" "});c.sendInputEvent({type:"keyUp",keyCode:"Space"});
        await wait("document.body.classList.contains('leftOff')");
        await frame();
        const second=await toggleState();
        assert.deepEqual(second.button,first.button);assert.deepEqual(second.mark,first.mark);
        assert(second.same && second.focus && second.hit && second.hidden);assert.equal(second.aria,"false");
        assert.equal(second.headLeft,second.chrome[2]);
        assert(second.headLeft+second.headPadding>=second.chrome[2]+11,label+": collapsed tabs overlap chrome");
        await screenshot(label+"-collapsed");
        c.sendInputEvent({type:"keyDown",keyCode:"Space"});c.sendInputEvent({type:"char",keyCode:" "});c.sendInputEvent({type:"keyUp",keyCode:"Space"});
        await wait("!document.body.classList.contains('leftOff')");
        const third=await toggleState();
        assert.deepEqual(third.button,first.button);assert.deepEqual(third.mark,first.mark);assert(third.same&&third.focus&&third.hit&&!third.hidden);
        console.log("FIXED TITLEBAR",label,JSON.stringify({first,second,third}));
      }
      await fixedToggle("uwa-titlebar-narrow");
      const {screen}=require("electron");
      const getPoint=screen.getCursorScreenPoint, isFocused=w.isFocused;
      const rect=w.getContentBounds();
      const mark=await js("document.querySelector('.wordmark svg').getBoundingClientRect().toJSON()");
      try {
        w.isFocused=()=>true;
        screen.getCursorScreenPoint=()=>({x:rect.x+mark.x+6,y:rect.y+mark.y+6});
        w.emit("focus");
        await wait("!!document.querySelector('.wordmark.illuminated')");
        await new Promise(r=>setTimeout(r,200));
        await screenshot("uwa-light-effect");
        const after=await js("document.querySelector('.wordmark svg').getBoundingClientRect().toJSON()");
        assert.deepEqual(after,mark);
        screen.getCursorScreenPoint=()=>({x:rect.x+420,y:rect.y+300});
        await wait("!document.querySelector('.wordmark.illuminated')");
      } finally {screen.getCursorScreenPoint=getPoint;w.isFocused=isFocused;}
      await resize(1360,880);
      await theme("dark");await fixedToggle("uwa-titlebar-wide");
      await js("document.body.classList.remove('overlay');document.body.classList.add('mac')");
      await frame();await screenshot("uwa-titlebar-mac-css-expanded");
      await fixedToggle("uwa-titlebar-mac-css",true);
      await js("document.body.classList.remove('mac');document.body.classList.add('overlay')");
      // Stop is separate from the send control, so a running task can be
      // stopped without losing the visible pending messages.
      await js("document.querySelector('#stopDispatch').click()");
      await wait("document.querySelector('#stopDispatch').hidden");
      dialog.showOpenDialog = async () => ({filePaths:[website],canceled:false});
      await js("document.querySelector('#openLocal').click()");
      await wait("document.querySelector('#projectName').textContent==='website'");
      await selectThread("Luna","主会话");
      await send("@atlas: 检查缓存逻辑\n@website: 核对登录页布局\n@atlas: 补上缓存测试并更新文档");
      await wait("document.querySelectorAll('.workspace-plan[open] section').length===2");
      assert(await js(`(()=>{
        const [first,second]=document.querySelectorAll(".workspace-plan section");
        const a=first.getBoundingClientRect(),b=second.getBoundingClientRect();
        return a.bottom<=b.top && a.height>100 && a.width>200 &&
          document.querySelector(".workspace-plan .primary").getBoundingClientRect().top>a.bottom;
      })()`));
      await frame();await new Promise(r=>setTimeout(r,180));
      await screenshot("workspace-assignment");
      assert(!fs.existsSync(path.join(repo,"assignment.txt"))&&!fs.existsSync(path.join(website,"assignment.txt")));
      await js("document.querySelector('.workspace-plan .primary').click()");
      await wait("document.querySelectorAll('.assignment-summary button[data-state=done]').length===2");
      assert.equal(fs.readFileSync(path.join(repo,"assignment.txt"),"utf8"),"检查缓存逻辑");
      assert.equal(fs.readFileSync(path.join(website,"assignment.txt"),"utf8"),"核对登录页布局");
      assert.equal(await js("document.querySelector('#projectName').textContent"),"website");
      assert(await js("document.querySelector('.assignment-summary').getBoundingClientRect().bottom<document.querySelector('#compose').getBoundingClientRect().top"));
      await wait("document.querySelectorAll('.activity-thread').length===2");
      assert.deepEqual(await js("[...document.querySelectorAll('.activity-workspace-name')].map(n=>n.textContent).sort()"),["atlas","website"]);
      await screenshot("workspace-assignment-results");
      await js("[...document.querySelectorAll('.assignment-summary button')].find(b=>b.querySelector('u').textContent==='检查缓存逻辑').click()");
      await wait("document.querySelector('#projectName').textContent==='atlas' && !!document.querySelector('.activity-context')");
      assert.equal(await js("document.querySelectorAll('.log .msg.user').length"),1);
      await js("document.querySelector('.activity-context button').click()");
      await wait("document.querySelector('#projectName').textContent==='website' && !!document.querySelector('.assignment-summary')");
      console.log("PASS confirmed workspace activities executed in their own real directories with separate prompts");
      console.log("PASS actual Electron Bots/Groups cards, history, Bot name navigation, keyboard create, always-visible histories, context tabs, delete confirmation, running+three queued messages with composer geometry, light/dark/viewport and Mac CSS safe area");
      clearTimeout(timeout);cleanup();app.exit(0);
    } catch(e) {console.error(e);clearTimeout(timeout);cleanup();app.exit(1);}
  });
});
require("../main.cjs");
