const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "uwa-service-bench-")));
process.env.UWA_STATE_DIR = path.join(root, "state");
const {service, trackedRun, nextDaemonWork} = require("../service.cjs");

function measure(name, count, fn) {
  const latencies = [];
  const start = performance.now();
  for (let i = 0; i < count; i++) {
    const t = performance.now();
    fn(i);
    latencies.push(performance.now() - t);
  }
  latencies.sort((a, b) => a-b);
  const average = (performance.now()-start) / count;
  console.log(name, count, "calls, mean", average.toFixed(2),
    "ms, p50", latencies[Math.floor(count/2)].toFixed(2),
    "ms, p95", latencies[Math.floor(count*0.95)].toFixed(2), "ms");
}
try {
  const bot = service("bot.create", {name:"Fixture",agent:"opencode"});
  const file = path.join(process.env.UWA_STATE_DIR, "state.sqlite");
  const db = new DatabaseSync(file);
  try {
    db.exec("BEGIN IMMEDIATE");
    const stmt = db.prepare("INSERT INTO tasks (id,origin,agent,root,state,started,updated) VALUES (?,'desktop','opencode',?,'completed',1,1)");
    const msg = db.prepare("INSERT INTO messages VALUES (?,'sender','recipient',?,'old','received',1,1,null)");
    for(let n=0;n<10000;n++) {
      stmt.run("task-"+n,root);
      msg.run("msg-"+n,"message-"+n);
    }
    db.exec("COMMIT");
  } finally { db.close(); }

  const idle = () => {
    if (nextDaemonWork) {
      const { work, peerDue } = nextDaemonWork();
      assert.equal(work, null);
      assert.ok(!peerDue);
    } else {
      assert.equal(service("inbox.next"),null);
      assert.equal(service("primary.queueNext"),null);
      assert.equal(service("peer.next"),null);
    }
  };
  idle();
  measure("Idle daemon tick", 60, idle);
  let push;
  const handle = trackedRun({root,agent:bot.agent,botId:bot.id,prompt:"simulated stream"},()=>{},(_,emit)=>{
    push=emit;
    return {kill(){}};
  });
  try {
    push({session:"session"});
    measure("Stream event", 96, i=>push({text:"字"+i}));
    measure("Subscription poll", 60, ()=>service("task.events",{id:handle.id,after:9999}));
  } finally { push({done:true,exitCode:0}); }
  const {task, events} = service("task.events",{id:handle.id});
  assert.equal(task.state,"completed");
  assert.equal(events.length,98);
  assert.equal(events.at(-1).event.done,true);
  assert.ok(events.slice(1,-1).every((e,i)=>e.event.text==="字"+i));
} finally {
  fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
}
