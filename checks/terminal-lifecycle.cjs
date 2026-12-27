// Check a real ConPTY process, including its exit-to-output-drain interval.
const { spawnTerminal } = require("../backend.cjs");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const os = require("node:os");

async function check() {
  const windows = process.platform === "win32";
  const count = name => process.getActiveResourcesInfo().filter(k => k.toLowerCase() === name).length;
  // Touch stdio before sampling: it can allocate process-wide sockets lazily.
  console.log("Terminal lifecycle on",process.platform);
  const ports = count("messageport"), pipes = count("pipewrap");
  const rss = [process.memoryUsage().rss];
  for (let n = 0; n < 5; n++) {
    const pty = spawnTerminal(windows ? process.env.ComSpec : "/bin/echo",
      windows ? ["/d", "/c", "echo", "UwaPTY"] : ["UwaPTY"], { cwd: os.tmpdir() });
    let output = "";
    pty.onData(text => output += text);
    const done = new Promise(resolve => pty.onExit(resolve));
    if (windows) {
      pty.resize(88, 24);
      await wait(150);
      pty.resize(91, 30);
    }
    const {exitCode} = await done;
    assert.equal(exitCode, 0);
    assert.match(output, /UwaPTY/);
    if (windows) {
      pty.resize(90,24);
      pty.write("late");
      pty.kill();
    }
    rss.push(process.memoryUsage().rss);
  }
  for (const kill of [false,true]) {
    // A silent command can be stopped before ConPTY has delivered a single
    // data event. Closing or resizing its tab must not depend on that event.
    const pty=spawnTerminal(process.execPath,["-e",kill?"setInterval(()=>{},1000)":"process.exit(0)"],{cwd:os.tmpdir()});
    const done=new Promise(resolve=>pty.onExit(resolve));
    pty.onData(()=>{});
    pty.resize(84,25);
    if(kill) {
      await wait(100);
      pty.kill();
    }
    const {exitCode}=await done;
    if (!kill) assert.equal(exitCode,0);
    if(windows) { pty.kill(); pty.resize(81,23); }
  }
  if (windows) {
    for (let i = 0; i < 80 && (count("messageport") > ports || count("pipewrap") > pipes); i++)
      await wait(50);
    assert.ok(count("messageport") <= ports, "ConPTY reader workers still referenced");
    assert.ok(count("pipewrap") <= pipes, "ConPTY pipes still open");
  }
  console.log("PASS 5 natural exits, silent exit and cancellation, worker and pipe counts recovered, RSS (MiB)",
    rss.map(n=>Math.round(n/1048576)));
}
const timeout = setTimeout(() => { console.error("Terminal test timed out"); process.exit(2); }, 30000);
check().then(()=>clearTimeout(timeout), error => { console.error(error); process.exit(1); });
