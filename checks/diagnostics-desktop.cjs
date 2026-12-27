// node checks/diagnostics-desktop.cjs
// Exercise the actual preload, request handler and read-only worker in
// Electron. The only socket is a temporary status responder on loopback.
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const {once}=require("node:events");
const fs=require("node:fs");
const os=require("node:os");
const path=require("node:path");

if (process.versions.electron) {
  const {app}=require("electron");
  desktop().then(()=>{
    console.log("PASS diagnostics via Electron preload, IPC, worker, offline and live service status");
    app.exit(0);
  },error=>{console.error(error);app.exit(1);});
} else {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"uwa-diag-desktop-")));
  try {
    const userData=path.join(root,"ui");
    fs.mkdirSync(userData);
    const env={...process.env,HOME:root,USERPROFILE:root,APPDATA:root,LOCALAPPDATA:root,
      XDG_CONFIG_HOME:root,XDG_CACHE_HOME:root,UWA_DIAG_TEST:root,UWA_STATE_DIR:path.join(root,"state")};
    for (const key of ["ELECTRON_RUN_AS_NODE","UWA_EXPECTED_NODE","UWA_EXPECTED_RUNTIME","UWA_BOT_TOKEN"])
      delete env[key];
    const child=spawnSync(require("electron"),[__filename,"--user-data-dir="+userData],
      {encoding:"utf8",env,windowsHide:true,timeout:60000});
    assert.ifError(child.error);
    assert.equal(child.status,0,child.stderr+child.stdout);
    assert.match(child.stdout,/PASS diagnostics/);
    console.log(child.stdout.trim());
  } finally {
    fs.rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
}

async function desktop(){
  const {app,BrowserWindow,ipcMain}=require("electron");
  const root=process.env.UWA_DIAG_TEST;
  assert.ok(root && process.env.UWA_STATE_DIR===path.join(root,"state"));
  app.setPath("home",root);
  app.setPath("appData",root);
  app.setPath("userData",path.join(root,"ui"));
  app.disableHardwareAcceleration();
  await app.whenReady();
  const {request}=require("../backend.cjs");
  const {service,trackedRun}=require("../service.cjs");
  const bot=service("bot.create",{name:"PRIVATE-BOT",agent:"codex"});
  trackedRun({root,agent:"codex",botId:bot.id},()=>{},(_query,emit)=>{
    emit({usage:{mode:"total",input:200,output:17},tokens:17});
    emit({done:true,error:"PRIVATE-ERROR ETIMEDOUT",exitCode:1});
  });
  const win=new BrowserWindow({show:false,webPreferences:{preload:path.resolve(__dirname,"../preload.cjs"),
    contextIsolation:true,sandbox:true,nodeIntegration:false,backgroundThrottling:false}});
  ipcMain.handle("request",(event,q)=>{
    assert.equal(event.sender,win.webContents);
    assert.equal(q.op,"service");
    assert.ok(["diagnostics.summary","diagnostics.read"].includes(q.method));
    assert.equal(q.data.root,root);
    return request(q);
  });
  await win.loadURL("data:text/html,<title>Offline diagnostic test</title>");
  const query=(method="summary")=>win.webContents.executeJavaScript(
    "window.uwa.request("+JSON.stringify({op:"service",method:"diagnostics."+method,data:{root,days:7}})+")");
  const first=await query();
  assert.equal(first.totals.total,1);
  assert.equal(first.totals.input,200);
  assert.equal(first.totals.output,17);
  assert.equal(first.health.state,"offline");
  assert.equal(first.issues[0].reason,"network");
  assert.doesNotMatch(JSON.stringify(first),/PRIVATE|uwa-diag-desktop/);
  assert.deepEqual((await query("read")).issues,first.issues);
  const token=require("node:crypto").randomBytes(32).toString("hex");
  let runtime=require("../remote-daemon.cjs").runtimeFingerprint(),calls=0;
  const server=require("node:net").createServer(socket=>{
    let buffer="";
    socket.on("data",data=>{
      buffer+=data;
      if(!buffer.includes("\n")) return;
      const q=JSON.parse(buffer);
      assert.deepEqual(q,{token,method:"status",data:{}});
      calls++;
      socket.end(JSON.stringify({value:{active:2,pendingResults:1,runtime}}));
    });
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    const d={version:1,port:server.address().port,token};
    fs.writeFileSync(path.join(process.env.UWA_STATE_DIR,"daemon.json"),JSON.stringify(d),{mode:0o600});
    assert.deepEqual((await query()).health,{state:"online",active:2,pending:1});
    runtime="old";
    assert.equal((await query()).health.state,"outdated");
    assert.equal(calls,2);
  } finally {server.close();win.destroy();}
}
