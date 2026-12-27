// Local, owner-only projections. Diagnostics never launch a provider, start
// a daemon, upload records or include raw task bodies in the response.
const fs = require("node:fs");
const path = require("node:path");
const {Worker,isMainThread,parentPort,workerData} = require("node:worker_threads");
const {DatabaseSync} = require("node:sqlite");
const engines=["codex","claude","gemini","opencode"];
const states=["completed","failed","cancelled","running","cancelling","unknown"];
const known = value => Number.isSafeInteger(value) && value>=0;
const sampleLimit=2000;
const eventLimit=50000;

function scope(data) {
  if (process.env.UWA_EXPECTED_NODE || process.env.UWA_EXPECTED_RUNTIME || data?.target ||
      typeof data?.root!=="string" || !path.isAbsolute(data.root))
    throw Error("用量与诊断仅支持本地工作区");
  let root;
  try {
    root=fs.realpathSync(data.root);
    if (!fs.statSync(root).isDirectory()) throw Error();
  } catch { throw Error("工作区不可用，请重新打开本地目录"); }
  const days=data.days ?? 7;
  if (![7,30].includes(days)) throw Error("请选择近 7 天或 30 天");
  const now=Date.now(), start=new Date(now);
  start.setHours(0,0,0,0);
  start.setDate(start.getDate()-days+1);
  return {root,days,now,since:+start};
}

function dayKey(time) {
  const d=new Date(time), pad=n=>String(n).padStart(2,"0");
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
}
function counters() {
  return {total:0,completed:0,failed:0,cancelled:0,unknown:0,running:0,cancelling:0,
    durationMs:0,timed:0,input:null,output:null,withInput:0,withOutput:0};
}
function taskStats(item,row) {
  item.total++;
  item[states.includes(row.state)?row.state:"unknown"]++;
  if (["completed","failed","cancelled"].includes(row.state) && row.updated>=row.started &&
      known(row.updated-row.started)) {
    item.durationMs+=row.updated-row.started;
    item.timed++;
  }
}
function addUsage(item,record) {
  for (const [metric,count] of [["input","withInput"],["output","withOutput"]]) {
    const n=record[metric];
    if (!known(n)) continue;
    item[metric]=(item[metric]??0)+n;
    item[count]++;
  }
}
function usage(db,ids) {
  const counters=new Map();
  if (!ids.length) return {counters,truncated:false};
  // A usage record contains only counts, an optional step ID and the task ID.
  // Skip images, full tools and text replies without parsing them into JS.
  const events=db.prepare(`SELECT taskId,event FROM task_events
    WHERE taskId IN (SELECT value FROM json_each(?))
      AND length(CAST(event AS BLOB))<=2048 AND
      (instr(event,'"tokens"')>0 OR instr(event,'"usage"')>0)
    ORDER BY taskId,seq DESC LIMIT ?`).iterate(JSON.stringify(ids),eventLimit+1);
  let current, seen, total, steps, count=0;
  function finish() {
    if (!current) return;
    const result={};
    for (const key of ["input","output"])
      result[key]=total[key] ?? steps[key];
    counters.set(current,result);
  }
  for (const row of events) {
    if (current!==row.taskId) {
      finish();
      current=row.taskId; total={}; steps={}; seen=new Set();
    }
    if (++count>eventLimit) return {counters,truncated:true};
    let event;
    try { event=JSON.parse(row.event); } catch {continue;}
    const u=event?.usage;
    const input=known(u?.input)?u.input:undefined;
    const output=known(u?.output)?u.output:known(event?.tokens)?event.tokens:undefined;
    if (u?.mode==="step") {
      if (u.step && seen.has(u.step)) continue;
      if (u.step) seen.add(u.step);
      if (input!==undefined) steps.input=(steps.input??0)+input;
      if (output!==undefined) steps.output=(steps.output??0)+output;
    } else {
      // Previous app versions only persisted output in event.tokens. A
      // repeated final snapshot must never double count the same task.
      total.input??=input;
      total.output??=output;
    }
  }
  finish();
  return {counters,truncated:false};
}
function issueType(row) {
  if (row.state==="unknown") return "unconfirmed";
  const text=String(row.reason||"").slice(0,3000);
  if (/ENOENT|not found|not recognized|无法将.{0,96}识别|找不到.*命令|无法识别/i.test(text)) return "engine";
  if (/unauthori[sz]ed|not logged in|credential|authentication|sign in|401\b|登录|认证/i.test(text)) return "account";
  if (/429\b|quota|rate limit|额度|限流|usage limit/i.test(text)) return "limit";
  if (/EACCES|EPERM|permission denied|access denied|权限/i.test(text)) return "permission";
  if (/network|ETIMEDOUT|ECONN|ENOTFOUND|timed? ?out|连接超时|网络/i.test(text)) return "network";
  if (/100000|too many tokens|context length|context window|上下文过长/i.test(text)) return "context";
  if (/interrupted|后台服务已中断|中断记录/i.test(text)) return "interrupted";
  return "failed";
}
const local=`t.root=? AND t.target IS NULL AND t.started BETWEEN ? AND ?
  AND t.origin NOT IN ('desktop-remote-task','desktop-remote-primary')`;
function recent(db,{root,since,now},{before,limit=5}) {
  if (!Number.isInteger(limit)||limit<1||limit>30) throw Error("请选择 1 至 30 条问题记录");
  const args=[root,since,now];
  if (before!=null) {
    const match=typeof before==="string" && /^(\d{1,16}):([\w-]{1,160})$/.exec(before);
    if (!match || !known(Number(match[1]))) throw Error("无效的诊断记录游标");
    args.push(Number(match[1]),match[2]);
  }
  const rows=db ? db.prepare(`SELECT t.id,t.started,t.agent,t.state,t.exitCode,t.origin,
      coalesce((SELECT CASE WHEN length(CAST(event AS BLOB))<=16384 AND json_valid(event)
        THEN json_extract(event,'$.error') END FROM task_events WHERE taskId=t.id ORDER BY seq DESC LIMIT 1),t.error) AS reason
    FROM tasks t WHERE ${local} AND t.state IN ('failed','unknown')
    ${before!=null?"AND (t.started,t.id)<(?,?)":""} ORDER BY t.started DESC,t.id DESC LIMIT ?`).all(...args,limit+1) : [];
  const more=rows.length>limit;
  if (more) rows.pop();
  const last=rows.at(-1);
  return {issues:rows.map(row=>({
    id:row.id,time:row.started,agent:engines.includes(row.agent)?row.agent:"other",
    origin:["schedule","cli","delegation","bot-inbox"].includes(row.origin)?row.origin:"desktop",
    state:row.state,exitCode:Number.isInteger(row.exitCode)?row.exitCode:null,reason:issueType(row),
  })),nextBefore:more?last.started+":"+last.id:null};
}

function service(db,method,data) {
  const window=scope(data);
  if (method==="diagnostics.read") return recent(db,window,data);
  if (method!=="diagnostics.summary") throw Error("未知诊断操作");
  const {root,days,now,since}=window;
  const totals=counters(),trend=[],histogram=new Map(),byAgent=new Map(engines.map(name=>[name,counters()]));
  const cursor=new Date(since);
  for(let day=0;day<days;day++){
    const key=dayKey(cursor);
    const bucket={date:key,...counters()};
    histogram.set(key,bucket);
    trend.push(bucket);
    cursor.setDate(cursor.getDate()+1);
  }
  const sampled=new Map();
  const rows=db ? db.prepare(`SELECT t.id,t.agent,t.started,t.updated,t.state FROM tasks t
    WHERE ${local} ORDER BY t.started DESC,t.id DESC`).iterate(root,since,now) : [];
  for(const row of rows){
    const agent=engines.includes(row.agent)?row.agent:"other";
    if(!byAgent.has(agent)) byAgent.set(agent,counters());
    const items=[totals,byAgent.get(agent),histogram.get(dayKey(row.started))];
    for(const item of items) if(item) taskStats(item,row);
    if(sampled.size<sampleLimit) sampled.set(row.id,items);
  }
  const reports=usage(db,[...sampled.keys()]);
  for(const [id,record] of reports.counters)
    for(const item of sampled.get(id)) if(item) addUsage(item,record);
  return {days,now,since,totals,trend,byAgent:[...byAgent].map(([agent,row])=>({agent,...row})),
    sampled:sampled.size,limited:sampled.size<totals.total || reports.truncated,
    ...recent(db,window,{limit:4})};
}

async function installed(name) {
  if(name==="opencode" && require("./local.cjs").managedOpenCode())return true;
  return !!await require("./local.cjs").findExecutable(name);
}
async function health() {
  try {
    const {request}=require("./daemon-client.cjs");
    const status=await request("status");
    if(!Number.isInteger(status?.active)||!status.runtime) return {state:"unavailable"};
    const runtime=require("./remote-daemon.cjs").runtimeFingerprint();
    return {state:runtime===status.runtime?"online":"outdated",
      active:status.active,pending:known(status.pendingResults)?status.pendingResults:null};
  } catch(error) {
    return {state:error.code==="ENOENT"?"offline":"unavailable"};
  }
}
function assertPrivate(file,directory) {
  const stat=fs.lstatSync(file);
  if(!(directory ? stat.isDirectory():stat.isFile()) ||
      (process.platform!=="win32" && (stat.uid!==process.getuid() || stat.mode & 0o077)))
    throw Error("本地服务目录权限异常");
}
async function snapshot(data,method) {
  const dir=require("./service.cjs").serviceDir(), file=path.join(dir,"state.sqlite");
  let db,result;
  try {
    if (fs.existsSync(dir)) assertPrivate(dir,true);
    if (fs.existsSync(file)) {
      assertPrivate(file,false);
      db=new DatabaseSync(file,{readOnly:true});
      db.exec("PRAGMA busy_timeout=1000; PRAGMA query_only=ON");
      const sealed=db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='maintenance_epochs'").get() &&
        db.prepare("SELECT 1 FROM maintenance_epochs WHERE state='sealed' LIMIT 1").get();
      if (sealed) throw Error("本地服务正在维护，请稍后再试");
    }
    result=service(db,method,data);
  } finally {db?.close();}
  if (method==="diagnostics.summary"){
    await Promise.all(result.byAgent.map(async row=>{
      row.installed=row.agent==="other"?null:await installed(row.agent);
    }));
    result.health=await health();
  }
  return result;
}

// The renderer never opens SQLite. Own the read-only connection inside a
// short-lived worker so history scans and PATH checks do not block Electron.
const running=new Map();
async function summary(data,request,method="diagnostics.summary") {
  if (process.env.UWA_EXPECTED_NODE || process.env.UWA_EXPECTED_RUNTIME || process.env.UWA_BOT_TOKEN ||
      !["diagnostics.summary","diagnostics.read"].includes(method))
    throw Error("诊断仅限本地工作区所有者使用");
  const key=JSON.stringify([process.env.UWA_STATE_DIR,method,data]);
  if (running.has(key)) return running.get(key);
  if (running.size>=3) throw Error("正在读取诊断记录，请稍后重试");
  const work=new Promise((resolve,reject)=>{
    const worker=new Worker(__filename,{workerData:{data,method,diagnostics:true},execArgv:[],
      env:{...process.env,...(process.env.UWA_STATE_DIR?{UWA_STATE_DIR:process.env.UWA_STATE_DIR}:{})}});
    const timer=setTimeout(()=>{
      reject(Error("读取本地记录超时，请稍后刷新"));
      void worker.terminate();
    },12000);
    worker.once("message",message=>{
      clearTimeout(timer);
      if (message.error) reject(Error(message.error));
      else resolve(message.result);
    });
    worker.once("error",()=>{clearTimeout(timer);reject(Error("本地诊断进程不可用，请稍后刷新"));});
    worker.once("exit",()=>{clearTimeout(timer);reject(Error("本地诊断进程已退出"));});
  }).finally(()=>running.delete(key));
  running.set(key,work);
  return work;
}
module.exports={service,summary};
if(!isMainThread && workerData?.diagnostics===true && require.main===module){
  snapshot(workerData.data,workerData.method).then(result=>parentPort.postMessage({result}),error=>{
    const message=String(error.message);
    parentPort.postMessage({error:/^[\u4e00-\u9fff]/.test(message)?message:"无法读取本地任务记录，请稍后刷新"});
  });
}
