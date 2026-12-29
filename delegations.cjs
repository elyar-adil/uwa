// A local, explicitly enabled parent may delegate to one worker at a time.
// A detached clone isolates the user's current worktree and never pushes.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { createHash } = require("node:crypto");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const maxBuffer = 2 * 1024 * 1024;
const bounded = (s, n) => String(s || "").slice(0, n);
function execute(record, parent, api, limits = {}) {
  const controller = new AbortController();
  let worker,
    workspace,
    workerFinished = false,
    checkStarted = false,
    checkFinished = false,
    cancelled = false,
    timedOut = false;
  const deadline = setTimeout(
    () => {
      timedOut = true;
      controller.abort();
      worker?.kill();
    },
    limits.totalMs ?? 5 * 60 * 1000,
  );
  const env = {};
  for (const key of [
    "PATH",
    "Path",
    "HOME",
    "USER",
    "USERPROFILE",
    "SystemRoot",
    "SYSTEMROOT",
    "TMPDIR",
    "TMP",
    "TEMP",
    "LANG",
    "LC_ALL",
    "COMSPEC",
    "PATHEXT",
  ])
    if (process.env[key] !== undefined) env[key] = process.env[key];
  function command(file, args, cwd, timeout = 60000, lifecycle=null) {
    return new Promise((resolve) => {
      const executeFile=lifecycle?(file,args,options,callback)=>require("./bots.cjs").managedExecFile(file,args,options,lifecycle,callback):execFile;
      const processHandle=executeFile(
        file,
        args,
        {
          cwd,
          env,
          timeout,
          maxBuffer,
          windowsHide: true,
          signal: controller.signal,
        },
        (error, stdout, stderr) => {
          resolve({
            exitCode: error
              ? Number.isInteger(error.code)
                ? error.code
                : null
              : 0,
            stdout,
            stderr,
            error: error?.message || null,
          });
        },
      );
      if(lifecycle)processHandle.stdin?.end();
    });
  }
  async function git(cwd, ...args) {
    const r = await command("git", args, cwd);
    if (r.exitCode !== 0)
      throw Error(
        "Git operation failed: " + bounded(r.stderr || r.error, 1000),
      );
    return r.stdout;
  }
  async function snapshot(base) {
    await git(workspace, "add", "-N", "--", ".");
    const diff = await git(
      workspace,
      "diff",
      "--binary",
      "--no-ext-diff",
      base,
      "--",
    );
    const head = (await git(workspace, "rev-parse", "HEAD")).trim();
    return { diff, head, diffSha256: hash(diff) };
  }
  async function run() {
    let result = null;
    try {
      if (parent.target) throw Error("Remote delegation not supported yet");
      const repo = (
        await git(parent.root, "rev-parse", "--show-toplevel")
      ).trim();
      const base = (await git(repo, "rev-parse", "--verify", "HEAD")).trim();
      if (parent.base && parent.base !== base)
        throw Error(
          "Remote workspace base changed; reconcile pinned SHA before dispatch",
        );
      const stateDir =
        process.env.UWA_STATE_DIR || path.join(os.homedir(), ".uwa", "service");
      const folder = path.join(stateDir, "delegated-workspaces");
      fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
      workspace = fs.mkdtempSync(path.join(folder, record.id + "-"));
      await git(
        repo,
        "clone",
        "--no-hardlinks",
        "--no-checkout",
        "--",
        repo,
        workspace,
      );
      await git(workspace, "remote", "remove", "origin");
      await git(workspace, "checkout", "--detach", base);
      if (controller.signal.aborted)
        throw Error("Cancelled before worker launch");
      const bot = api.getBot(record.recipientId);
      const prompt = [
        "You are " + bot.name + ". " + (bot.role || "Developer") + ".",
        bot.memory,
        "Complete the delegated task in this isolated Git checkout. Do not push, merge into the original repository, or touch paths outside this checkout. Report actual changes and verification.",
        record.body,
      ]
        .filter(Boolean)
        .join("\n\n");
      let reply = "";
      const event = await new Promise((resolve, reject) => {
        let confirmationTimer;
        const abort = () => {
          confirmationTimer = setTimeout(
            () => reject(Error("Worker termination unconfirmed")),
            limits.confirmMs ?? 6000,
          );
        };
        controller.signal.addEventListener("abort", abort, { once: true });
        worker = api.start(
          {
            botId: bot.id,
            agent: bot.agent,
            model: bot.model,
            root: workspace,
            prompt,
            origin: "delegation",
            allowDelegation: false,
          },
          (event) => {
            if (event.text) reply = bounded(reply + event.text, 64000);
            if (event.done) {
              clearTimeout(confirmationTimer);
              controller.signal.removeEventListener("abort", abort);
              resolve(event);
            }
          },
        );
        api.record(record.id, null, null, worker.id);
      });
      workerFinished = true;
      if (controller.signal.aborted)
        throw Error("Cancelled during worker execution");
      const before = await snapshot(base);
      result = {
        base,
        workspace,
        childTaskId: worker.id,
        workerExitCode: event.exitCode ?? null,
        workerReply: reply,
        ...before,
        checkArgv: record.checkArgv,
        checkExitCode: null,
      };
      if (event.error) throw Error("Worker failed");
      checkStarted = true;
      const check = await command(
        record.checkArgv[0],
        record.checkArgv.slice(1),
        workspace,
        limits.checkMs ?? 120000,
        api.verificationLifecycle?.(worker.id),
      );
      checkFinished = check.exitCode !== null;
      result.checkExitCode = check.exitCode;
      result.checkOutput = bounded(check.stdout + "\n" + check.stderr, 16000);
      const after = await snapshot(base);
      result = { ...result, ...after };
      if (check.exitCode !== 0)
        throw Error("Verification failed or did not complete");
      if (before.diffSha256 !== after.diffSha256 || before.head !== after.head)
        throw Error("Verification changed the workspace; result needs review");
      api.record(record.id, result, null, null);
    } catch (error) {
      const aborted = controller.signal.aborted;
      const unconfirmed =
        (aborted && worker && !workerFinished) ||
        (checkStarted && !checkFinished);
      api.record(
        record.id,
        result,
        timedOut ? "Delegation time budget exhausted" : error.message,
        null,
        unconfirmed ? "unknown" : aborted && cancelled ? "cancelled" : "failed",
      );
    }
  }
  return {
    id: record.id,
    done: run().finally(() => clearTimeout(deadline)),
    cancel() {
      cancelled = true;
      controller.abort();
      worker?.kill();
    },
  };
}
module.exports = { execute };
