// Run with Electron on Linux after npm run build. No provider calls.
const { app, dialog } = require("electron");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  assert = require("node:assert/strict");
if (process.platform !== "linux") throw Error("Linux test only");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-e2e-"));
const repo = path.join(root, "repo");
fs.mkdirSync(repo);
const git = (...args) =>
  require("child_process").execFileSync("git", args, { cwd: repo });
git("init", "-q");
git(
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.invalid",
  "commit",
  "--allow-empty",
  "-qm",
  "initial",
);
app.setPath("userData", root);
process.env.UWA_STATE_DIR = path.join(root, "service");
dialog.showOpenDialog = async (_, opts) => ({
  filePaths: [opts.title ? root : repo],
  canceled: false,
});
fs.writeFileSync(path.join(repo, "hello.js"), "// hello");
fs.writeFileSync(
  path.join(root, "codex"),
  `#!/usr/bin/env node
let p=''
process.stdin.setEncoding('utf8').on('data',s=>p+=s).on('end',()=>{
 const text=p.includes('JSON 字符串')?'["实现功能","编写测试"]':p.includes("汇总交付物")?'集成测试汇总':'任务完成'
 if(text==='任务完成')require('fs').writeFileSync('result.txt',process.cwd())
 console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text}}))
})
`,
  { mode: 0o755 },
);
fs.writeFileSync(
  path.join(root, "opencode"),
  [
    "#!/usr/bin/env node",
    'if (process.argv[2] === "models") console.log("openai/gpt-test\\nanthropic/claude-test");',
    'else {let prompt="";process.stdin.setEncoding("utf8").on("data",s=>prompt+=s).on("end",()=>{if(prompt.includes("SLOW_GUI")){setInterval(()=>{},1000);return;}require("fs").writeFileSync("result.txt",process.cwd()); console.log(JSON.stringify({type:"text",part:{text:"## 任务完成\\n\\n- **已验证**\\n\\n<script>blocked</script>"}}))})}',
  ].join("\n"),
  { mode: 0o755 },
);
process.env.PATH = root + ":" + process.env.PATH;
const cli = (...args) => JSON.parse(require("node:child_process").execFileSync(process.execPath, [path.join(__dirname,"../cli.cjs"),...args], { encoding:"utf8", env:{...process.env,ELECTRON_RUN_AS_NODE:"1"} }));
const timeout = setTimeout(() => {
  console.error("Timeout");
  app.exit(1);
}, 35000);
app.on("browser-window-created", (_, w) => {
  const c = w.webContents;
  c.on("console-message", (_, d) => console.log(d.message));
  const js = (code) => c.executeJavaScript(code);
  async function wait(code) {
    const deadline = Date.now() + 5000;
    while (!(await js(code))) {
      if (Date.now() > deadline)
        throw Error(
          "UI did not reach " +
            code +
            "\n" +
            (await js("document.body.innerText.slice(-1200)")),
        );
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  let stage = 0;
  c.on("did-finish-load", async () => {
    try {
      if (stage === 0) {
        await wait("document.body.classList.contains('starting')");
        if (process.env.UWA_SHOTS)
          await js(
            "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))",
          );
        if (process.env.UWA_SHOTS)
          fs.writeFileSync(
            path.join(process.env.UWA_SHOTS, "welcome.png"),
            (await c.capturePage()).toPNG(),
          );
        await js(
          "document.querySelector('#plugin-git').click();document.querySelector('[data-action=init]').click();document.querySelector('#modal input').value='fresh';document.querySelector('#modal').requestSubmit()",
        );
        await wait("document.querySelector('#projectName').title.endsWith('/fresh') && !document.querySelector('dialog').open");
        assert.equal(await js("document.querySelectorAll('#records .contact').length"),0);
        await js("document.querySelector('#openLocal').click()");
        await wait("document.querySelector('#projectName').title.endsWith('/repo')");
        const createBot=async engine=>{
          await js(`document.querySelector('#createBot').click();document.querySelector('#fields select').value='${engine}';document.querySelector('#modal').requestSubmit()`);
          await wait("!document.querySelector('dialog').open");
        };
        await createBot("opencode");
        await js("document.querySelector('#records .bot-card .newThread').click()");
        await wait("!!document.querySelector('#soloEngine')");
        const [created] = cli("bot", "list");
        assert.equal(created.agent, "opencode");
        assert.equal(await js("document.querySelector('#records .botName').textContent.trim()"), created.name);
        // Linux now has a real custom caption strip inside the draggable header.
        // Verify its hit regions and actual clearance, not the former native strip's fixed width.
        const chrome = await js(`(()=>{
          const header=document.querySelector("main > header"), side=document.querySelector("#side"),
            strip=header.querySelector(".window-controls"), buttons=[...strip.querySelectorAll("button")];
          const region=e=>{const r=e.getBoundingClientRect();return {
            left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,
            drag:getComputedStyle(e).webkitAppRegion,disabled:!!e.disabled,id:e.id,
            insideHeader:header.contains(e),hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button")===e
          }};
          return {viewport:innerWidth,header:region(header),side:region(side),strip:region(strip),buttons:buttons.map(region)};
        })()`);
        assert.equal(chrome.header.drag,"drag");
        assert.equal(chrome.side.drag,"no-drag");
        assert(chrome.side.hit&&!chrome.side.disabled,"The workspace side control must be hittable");
        assert.equal(chrome.strip.drag,"no-drag");
        assert(chrome.strip.insideHeader && chrome.strip.width>0 && chrome.strip.height>0 &&
          chrome.strip.right<=chrome.viewport && chrome.side.right+8<=chrome.strip.left,
          "Workspace controls must be separate from the actual caption strip: "+JSON.stringify(chrome));
        assert.deepEqual(chrome.buttons.map(b=>b.id),["winMin","winMax","winClose"]);
        assert(chrome.buttons.every((b,i)=>b.insideHeader && b.drag==="no-drag" && b.hit && !b.disabled &&
          b.width>0 && b.height>0 && b.left>=chrome.strip.left && b.right<=chrome.strip.right &&
          b.top>=chrome.strip.top && b.bottom<=chrome.strip.bottom &&
          (i===0 || chrome.buttons[i-1].right<=b.left)),
          "Caption controls must be visible, separate and independently hittable: "+JSON.stringify(chrome));
        const toggleRect=await js('JSON.stringify(document.querySelector("#collapse").getBoundingClientRect())');
        await js('window.__fixtureToggle=document.querySelector("#collapse");window.__fixtureToggle.click()');
        assert(await js('document.body.classList.contains("leftOff") && document.querySelector("#collapse")===window.__fixtureToggle && window.__fixtureToggle.getAttribute("aria-expanded")==="false"'));
        assert.equal(await js('JSON.stringify(document.querySelector("#collapse").getBoundingClientRect())'),toggleRect);
        await js('document.querySelector("#collapse").click()');
        assert(await js('!document.body.classList.contains("leftOff")'));
        if (process.env.UWA_SHOTS)
          await js(
            "new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))",
          );
        if (process.env.UWA_SHOTS)
          fs.writeFileSync(
            path.join(process.env.UWA_SHOTS, "local.png"),
            (await c.capturePage()).toPNG(),
          );
        await js(
          "document.querySelector('#brief').value='@hell';document.querySelector('#brief').dispatchEvent(new Event('input'))",
        );
        await wait("!!document.querySelector('#suggestions button')");
        await js("document.querySelector('#suggestions button').click()");
        assert.equal(
          await js("document.querySelector('#brief').value"),
          "@hello.js ",
        );
        assert(await js("!document.querySelector('#soloEngine').disabled && document.querySelector('#soloEngine').value === 'opencode'"));
        await js("document.querySelector('#soloModel summary').click()");
        await wait(
          "document.querySelector('.model-options')?.textContent.includes('anthropic/claude-test')",
        );
        await js(
          "Array.from(document.querySelectorAll('.model-options button')).find(b=>b.textContent==='anthropic/claude-test').click()",
        );
        assert.equal(
          await js("document.querySelector('#soloModel').value"),
          "anthropic/claude-test",
        );
        await js("document.querySelector('#dispatch').click()");
        await wait("document.body.innerText.includes('任务完成')");
        await wait("document.querySelector('#dispatch').dataset.icon==='arrow-up'");
        const [execution] = cli("task", "list");
        assert.equal(execution.botId, created.id);
        assert.equal(execution.state, "completed");
        assert.equal(execution.origin, "desktop");
        assert.equal(await js("document.querySelectorAll('.lane').length"), 1);
        assert(
          await js(
            "!!document.querySelector('.markdown h2') && !!document.querySelector('.markdown li strong') && !document.querySelector('.markdown script')",
          ),
        );
        assert.equal(
          fs.readFileSync(path.join(repo, "result.txt"), "utf8"),
          fs.realpathSync(repo),
        );
        fs.unlinkSync(path.join(repo, "result.txt"));
        assert.equal(
          await js(
            "document.querySelectorAll('#records .contact').length",
          ),
          1,
        );
        await js("document.querySelector('#chatTools button').click()");
        assert(
          await js(
            "document.querySelector('#chatMenu').matches(':popover-open') && document.querySelector('#chatMenu').innerText.includes('换引擎')",
          ),
        );
        await js("document.querySelector('#chatMenu').hidePopover()");
        await js("document.querySelector('#project-menu summary').click()");
        assert(
          await js(
            "document.querySelector('#projects button').getBoundingClientRect().height>0",
          ),
        );
        await js("document.querySelector('#project-menu summary').click()");
        if (process.env.UWA_SHOTS)
          fs.writeFileSync(
            path.join(process.env.UWA_SHOTS, "chat.png"),
            (await c.capturePage()).toPNG(),
          );
        await js(
          "document.querySelector('#brief').value='OpenCode draft'",
        );
        await createBot("codex");
        assert.equal(await js("document.querySelector('#brief').value"), "");
        await js(
          "document.querySelector('#brief').value='Codex draft';document.querySelector('#records .threadLine:not(.primary-thread) .thread').click()",
        );
        assert.equal(
          await js("document.querySelector('#brief').value"),
          "OpenCode draft",
        );
        assert(await js("!!document.querySelector('.markdown h2')"));
        await createBot("codex");
        await createBot("codex");
        await js(`document.querySelector('#createGroup').click();
          const [members,workflow]=document.querySelectorAll('#fields select');
          for(let i=0;i<3;i++){members.selectedIndex=2;members.dispatchEvent(new Event('change'))}
          workflow.value='lead';document.querySelector('#modal').requestSubmit()`);
        await wait('document.querySelectorAll(".role").length===3');
        await js(
          "document.querySelector('#brief').value='工作流集成测试';document.querySelector('#dispatch').click()",
        );
        await wait('document.querySelectorAll(".flow-plan .flow-assignment textarea").length===2');
        const assignments=await js(`Array.from(document.querySelectorAll(".flow-plan .flow-assignment")).map(card=>({id:card.dataset.step,name:card.querySelector(".flow-member strong").textContent,value:card.querySelector("textarea").value}))`);
        assert.equal(new Set(assignments.map(a=>a.id)).size,2);
        assert.equal(new Set(assignments.map(a=>a.name)).size,2);
        assert.deepEqual(assignments.map(a=>a.value),["实现功能","编写测试"]);
        assert(await js('document.querySelector(".flow-plan .flow-plan-foot small").innerText.includes("独立工作树") && !document.querySelector(".flow-approve").disabled'));
        const beforeApproval=path.join(root,".uwa-worktrees");
        assert(!fs.existsSync(beforeApproval) || fs.readdirSync(beforeApproval).every(id=>!fs.existsSync(path.join(beforeApproval,id,"result.txt"))),"No worker result may be produced before approval");
        await js('document.querySelector(".flow-plan .flow-approve").click()');
        await wait('document.body.innerText.includes("集成测试汇总")');
        const trees = path.join(root, ".uwa-worktrees");
        assert.equal(
          fs
            .readdirSync(trees)
            .filter((id) => fs.existsSync(path.join(trees, id, "result.txt")))
            .length,
          2,
        );
        assert(!fs.existsSync(path.join(repo, "result.txt")));
        stage++;
        c.reload();
        return;
      }
      await wait('!!document.querySelector("#records button.active")');

      await wait('document.body.innerText.includes("集成测试汇总")');
      // Workflow approval intentionally selects all workers; that focus is durable.
      const restored=await js(`Array.from(document.querySelectorAll("#board .lane > .log")).map(log=>({id:log.id,text:log.innerText}))`);
      assert.equal(restored.length,3);
      assert.equal(new Set(restored.map(log=>log.id)).size,3);
      assert.equal(restored.filter(log=>log.text.includes("集成测试汇总")).length,1);
      assert.equal(restored.filter(log=>!log.text.includes("集成测试汇总")&&log.text.includes("任务完成")).length,2);
      await js("document.querySelector('#scope select').selectedIndex=1;document.querySelector('#scope select').dispatchEvent(new Event('change'))");
      await wait('document.querySelectorAll("#board .lane").length===1');
      assert(
        await js(
          "document.querySelector('.log').id === 'log-'+document.querySelector('#scope select').value",
        ),
      );
      assert(
        await js(
          "!document.querySelector('.log').innerText.includes('集成测试汇总')",
        ),
      );
      const headless = cli("bot", "create", "--name", "Headless", "--engine", "opencode");
      await wait("Array.from(document.querySelectorAll('#records .botName')).some(b => b.textContent.includes('Headless'))");
      const completed = cli("bot", "start", headless.id, "--root", repo, "--prompt", "Test CLI from desktop");
      assert.equal(completed.state, "completed");
      await js("document.querySelector('#inbox').click()");
      await wait(`document.querySelector('.inbox').textContent.includes('${completed.id}')`);
      await js("document.querySelector('.inbox').close()");
      await js("Array.from(document.querySelectorAll('#records .botName')).find(b=>b.textContent.includes('Headless')).closest('.bot-card').querySelector('.newThread').click()");
      await wait("!!document.querySelector('#soloEngine')");
      await js("document.querySelector('#brief').value='SLOW_GUI'; document.querySelector('#dispatch').click()");
      await wait("!document.querySelector('#stopDispatch').hidden");
      await js("document.querySelector('#stopDispatch').click()");
      await wait("document.querySelector('#stopDispatch').hidden && document.body.innerText.includes('已停止')");
      assert.equal(cli("task","list")[0].state,"cancelled");
      cli("service","stop");
      clearTimeout(timeout);
      console.log(
        "PASS welcome, local, mentions, single agent, approval, parallel worktrees, synthesis, durable history, CLI ↔ GUI shared state, confirmed GUI cancellation",
      );
      app.exit(0);
    } catch (error) {
      console.error(error);
      app.exit(1);
    }
  });
});
require("../main.cjs");
