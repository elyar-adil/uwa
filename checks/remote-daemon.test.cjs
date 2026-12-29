const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const cli = path.resolve(__dirname, "../cli.cjs");

test(
  "remote service CLI deploys once, reconnects and refuses unsafe runtime",
  { timeout: 30000, skip: process.platform !== "linux" },
  (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "uwa-remote-"));
    const home = path.join(temp, "home");
    fs.mkdirSync(home);
    const record = path.join(temp, "record");
    const bin = path.join(temp, "ssh");
    // A transport fixture executes the exact remote shell command and checks
    // SSH options. It is not a real SSH/host-key acceptance test.
    fs.writeFileSync(
      bin,
      `#!/usr/bin/env node
const fs=require("node:fs");
const {spawnSync}=require("node:child_process");
const argv=process.argv.slice(2), payload=fs.readFileSync(0);
fs.appendFileSync(process.env.UWA_TEST_RECORD,JSON.stringify({argv:argv.slice(0,-1),method:JSON.parse(payload).method,files:!!JSON.parse(payload).files})+"\\n");
const child=spawnSync("sh",["-c",argv.at(-1)],{input:payload,env:{...process.env,HOME:process.env.UWA_TEST_HOME},stdio:["pipe","inherit","inherit"]});
process.exit(child.status??1);
`,
      { mode: 0o755 },
    );
    const env = {
      ...process.env,
      PATH: temp + path.delimiter + process.env.PATH,
      UWA_TEST_RECORD: record,
      UWA_TEST_HOME: home,
    };
    delete env.UWA_BOT_TOKEN;
    const call = (method, status = 0, extra = []) => {
      const r = spawnSync(
        process.execPath,
        [cli, "service", method, "--ssh", "fixture", ...extra],
        { env, encoding: "utf8", timeout: 15000 },
      );
      assert.equal(r.status, status, r.stderr + r.stdout);
      return JSON.parse(r.stdout);
    };
    t.after(() => {
      try {
        call("stop");
      } catch {}
      fs.rmSync(temp, { recursive: true, force: true });
    });
    assert.match(call("status", 1).error, /not installed/);
    assert.equal(call("start", 1, ["--port", "0"]).error, "端口无效");
    const first = call("start");
    assert.equal(first.installed, true);
    const second = call("start");
    assert.equal(second.installed, false);
    assert.equal(first.pid, second.pid);
    assert.equal(first.runtime, second.runtime);
    assert.equal(call("status").pid, first.pid);
    const messages = fs
      .readFileSync(record, "utf8")
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.equal(messages.filter((x) => x.files).length, 1);
    for (const x of messages) {
      for (const option of [
        "-oBatchMode=yes",
        "-oStrictHostKeyChecking=yes",
        "-oClearAllForwardings=yes",
        "-oControlPath=none",
        "-T",
      ])
        assert.ok(x.argv.includes(option), option);
      assert.ok(!x.argv.includes("-L"));
    }
    const runtime = path.join(home, ".uwa", "remote-runtime");
    const descriptor = JSON.parse(
      fs.readFileSync(
        path.join(home, ".uwa", "service", "daemon.json"),
        "utf8",
      ),
    );
    assert.equal(descriptor.pid, first.pid);
    assert.equal(fs.statSync(runtime).mode & 0o777, 0o700);
    assert.equal(
      fs.statSync(path.join(runtime, "cli.cjs")).mode & 0o777,
      0o600,
    );
    const file = path.join(runtime, "worker.py");
    const original = fs.readFileSync(file);
    fs.appendFileSync(file, "\n# changed");
    assert.match(call("start", 1).error, /integrity mismatch/);
    fs.writeFileSync(file, original);
    assert.equal(call("status").pid, first.pid);
    assert.equal(call("stop").stopped, true);
    assert.ok(call("status", 1).error);
    assert.equal(call("start").installed, false);
    assert.equal(call("stop").stopped, true);
  },
);


test("upgrade inspection catalogue reconstructs only exact independently known published manifests",()=>{
  const {knownUpgradeRuntime,runtimeFingerprint,PRIOR_218}=require("../remote-daemon.cjs");
  const expected=[
    ["2.0.18",PRIOR_218.runtime],
    ["2.0.19","398eaf8ffb9d3d65b7d3b63b3d3c375a90d14a73a2a59e58ab98d24507cb1198"],
    ["2.0.20","d796416730e22bb434c120e93f3ffa8bdcff3a2cb75c1f9bbcba469a4a0aefd8"],
    ["2.0.21","71d2e5dce44d7736054bece4fad85bd33890f5c1f1dc4a38589b846d8153f0c8"],
    ["2.0.22","f7c2a46cee0650611d6114f6ca8f2e1857eb89dc6f748d5d442ad57e0d731150"]
  ];
  for(const [version,digest] of expected){
    const release=knownUpgradeRuntime(digest);assert.equal(release.version,version);
    assert.equal(runtimeFingerprint(release.manifest),digest);assert.equal(Object.keys(release.manifest).length,16);
    assert(release.capabilities.includes("server.status"));
  }
  const preview23=knownUpgradeRuntime(expected.at(-1)[1]);
  assert.equal(preview23.sourceRevision,"c75931d66e8c469fba3e359abcf010123cc873ea");
  assert.equal(knownUpgradeRuntime(expected.at(-2)[1]).sourceRevision,"3cc670415e28fec4700f5dc6589136df45fe9603");
  assert(!preview23.capabilities.includes("primary.queueMove")&&!preview23.capabilities.includes("maintenance.transferBegin"));
  assert.deepEqual(preview23.capabilities,knownUpgradeRuntime(expected.at(-2)[1]).capabilities);
  const preview25=knownUpgradeRuntime("ce459cff3ca4e9f67d596a4320a4a8e39a4ee1a4a505ee3d07ae0306e5b78fdc");
  assert.equal(preview25.sourceRevision,"7643d5c6b1e2470007bf7be2e7e2ee8d2c5ee21d");
  assert.equal(preview25.version,"2.0.24");assert.equal(runtimeFingerprint(preview25.manifest),preview25.runtime);
  assert.deepEqual(preview25.capabilities,knownUpgradeRuntime("ebfeebec23e3558cf3279ea9f1dd9865469a5de0fe1aef31c6ea633942304c82").capabilities);
  assert(!preview25.capabilities.includes("primary.queueEdit")&&!preview25.capabilities.includes("primary.queueDelete"));
  const actualPackages=require("./preview26-28-runtime-proof.json");
  assert.equal(actualPackages.length,3);
  for(const r of actualPackages){
    assert.equal(r.assets.length,3);assert.equal(new Set(r.assets.map(a=>a.platform)).size,3);
    assert(r.assets.every(a=>a.sidecarFiles===16&&a.exactGitBytes&&/^[a-f0-9]{64}$/.test(a.sha256)&&a.size>0));
    const descriptor=knownUpgradeRuntime(r.runtime);
    assert.equal(runtimeFingerprint(r.manifest),r.runtime);
    assert.deepEqual(descriptor.manifest,r.manifest);assert.deepEqual(descriptor.capabilities,r.capabilities);
    assert(!descriptor.capabilities.includes("maintenance.providerGroupRecheck"));
    assert(!descriptor.capabilities.includes("maintenance.transferBegin"));
  }
  const [p26,p27,p28]=actualPackages;
  assert.equal(p26.runtime,p27.runtime);assert.deepEqual(p26.manifest,p27.manifest);
  const shared=knownUpgradeRuntime(p26.runtime),latest=knownUpgradeRuntime(p28.runtime);
  assert.equal(shared.version,"2.0.26");assert.equal(shared.sourceRevision,p27.sourceRevision);
  assert.deepEqual(shared.matchingVersions,["2.0.25","2.0.26"]);
  assert.deepEqual(shared.matchingSourceRevisions,[p26.sourceRevision,p27.sourceRevision]);
  assert.equal(shared.capabilities.length,29);assert(!shared.capabilities.includes("primary.queueConflictClose"));
  assert.equal(latest.version,"2.0.27");assert.equal(latest.sourceRevision,p28.sourceRevision);
  assert.equal(latest.capabilities.length,31);assert(latest.capabilities.includes("primary.queueConflictClose"));
  assert(!latest.matchingVersions);
  assert.deepEqual(latest.byteSizes,p28.byteSizes);assert.equal(Object.values(latest.byteSizes).reduce((a,b)=>a+b,0),526966);
  assert.equal(knownUpgradeRuntime("f".repeat(64)),null);
  assert.equal(knownUpgradeRuntime(runtimeFingerprint()),null,"new current runtime is not an older release");
});
