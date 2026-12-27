// Local owner schedules. Candidate selection is a hint. A run only exists once
// the task, exact due occurrence and next due time commit in ONE transaction.
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const schema = `
  CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY, createKey TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL,
    root TEXT NOT NULL, botId TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    sessionId TEXT NOT NULL REFERENCES primary_sessions(id), name TEXT NOT NULL,
    body TEXT NOT NULL, spec TEXT NOT NULL, zone TEXT NOT NULL, enabled INTEGER NOT NULL,
    nextAt INTEGER, manualAt INTEGER, reason TEXT, updated INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS schedule_due ON schedules(nextAt) WHERE enabled=1;
  CREATE INDEX IF NOT EXISTS schedule_manual ON schedules(manualAt) WHERE manualAt IS NOT NULL;
  CREATE INDEX IF NOT EXISTS schedule_root ON schedules(root,botId);
  CREATE TABLE IF NOT EXISTS schedule_runs (
    taskId TEXT PRIMARY KEY REFERENCES tasks(id), scheduleId TEXT NOT NULL,
    due INTEGER NOT NULL, manual INTEGER NOT NULL, revision INTEGER NOT NULL,
    UNIQUE(scheduleId,revision,manual,due)
  );
  CREATE INDEX IF NOT EXISTS schedule_history ON schedule_runs(scheduleId);
  CREATE TRIGGER IF NOT EXISTS schedule_guard AFTER UPDATE OF state ON tasks
    WHEN NEW.origin='schedule' AND NEW.state IN ('unknown','failed','cancelled') AND NEW.state IS NOT OLD.state
    BEGIN
      UPDATE schedules SET enabled=0,manualAt=NULL,nextAt=NULL,revision=revision+1,
        reason=CASE NEW.state WHEN 'failed' THEN '上次执行失败，请检查后恢复'
        WHEN 'unknown' THEN '上次执行结果未知，请核对后恢复' ELSE '执行已停止' END,
        updated=CAST(unixepoch('subsec')*1000 AS INTEGER)
        WHERE id=(SELECT scheduleId FROM schedule_runs WHERE taskId=NEW.id);
    END;
`;
const {zone, rule, nextAt, label} = require("./schedule-rule.mjs");
function view(row) {
  const {spec,createKey,...rest}=row;
  const rule=JSON.parse(spec);
  return {...rest,...rule,enabled:!!row.enabled,label:label(rule)};
}
const listing=`SELECT s.*,t.id AS lastTaskId,t.state AS lastStatus,t.updated AS lastUpdated
  FROM schedules s LEFT JOIN tasks t ON t.id=(
    SELECT taskId FROM schedule_runs r WHERE r.scheduleId=s.id ORDER BY r.rowid DESC LIMIT 1
  )`;
function assignment(db,root,id) {
  const row=db.prepare(listing+" WHERE s.id=? AND s.root=?").get(id,root);
  if(!row)throw Error("当前工作区找不到这个定时任务");
  return row;
}
function clean(value,max,field) {
  if(typeof value!=="string" || !value.trim() || value.length>max || value.includes("\0"))
    throw Error("请填写"+field+"，最多 "+max+" 个字符");
  return value.trim();
}
function service(db,method,data,{canonicalInboxRoot,ensurePrimary,closeInterrupted,taskText}) {
  const now=Date.now();
  if (method==="schedule.active") return !!db.prepare("SELECT 1 FROM schedules WHERE enabled=1 OR manualAt IS NOT NULL LIMIT 1").get();
  if (method==="schedule.summary") {
    // Small global projection for the activity center. Never send task bodies
    // or transfer a schedule to a project simply because a path was renamed.
    return db.prepare(`SELECT s.id,s.sessionId,s.root,s.botId,s.name,s.enabled,s.reason,s.nextAt,s.manualAt,
      s.updated,t.id AS lastTaskId,t.state AS lastStatus,t.updated AS lastUpdated
      FROM schedules s LEFT JOIN tasks t ON t.id=(
        SELECT taskId FROM schedule_runs r WHERE r.scheduleId=s.id ORDER BY r.rowid DESC LIMIT 1
      ) ORDER BY s.updated DESC,s.rowid DESC`).all();
  }
  const root=canonicalInboxRoot(data.root);
  if(root!==data.root)throw Error("工作区路径已变化，请重新打开");
  if(method==="schedule.list")return db.prepare(listing+" WHERE s.root=? ORDER BY s.updated DESC,s.rowid DESC").all(root).map(view);
  const creating=method==="schedule.create";
  const row=creating?null:assignment(db,root,data.id);
  if (method==="schedule.history") {
    const events=db.prepare("SELECT event FROM task_events WHERE taskId=? ORDER BY seq");
    const final=db.prepare("SELECT event FROM task_events WHERE taskId=? ORDER BY seq DESC LIMIT 1");
    const history=db.prepare(`SELECT t.id,t.state,t.started,t.updated,t.error,t.exitCode,r.due,r.manual
      FROM schedule_runs r JOIN tasks t ON t.id=r.taskId
      WHERE r.scheduleId=? AND t.root=? AND t.botId=? AND t.origin='schedule'
      ORDER BY r.rowid DESC LIMIT 50`).all(row.id,root,row.botId);
    return history.map(item=>{
      if(item.state==="failed") {
        const event=JSON.parse(final.get(item.id)?.event||"{}");
        if(event.done && typeof event.error==="string" && event.error) item.error=event.error.slice(0,3000);
        else if(item.error?.startsWith("Agent execution failed"))item.error="执行失败，请在主会话中查看详情";
      }
      return {...item,result:taskText(events,item.id,4000)};
    });
  }
  if(row && data.revision!==row.revision) throw Error("任务已更新，请刷新后再操作");
  const id=row?.id || randomUUID();
  if (creating || method==="schedule.update") {
    const name=clean(data.name,100,"名称"),body=clean(data.body,32000,"任务说明"),spec=rule(data);
    if(/[\r\n]/.test(name))throw Error("名称不能换行");
    const botId=clean(data.botId,100,"Bot");
    if(row && botId!==row.botId)throw Error("更换 Bot 请新建任务");
    const primary=ensurePrimary(db,botId,root);
    const enabled=creating || data.enabled===true;
    const due=enabled?nextAt(spec,now):null;
    if(creating) {
      const key=clean(data.key,150,"请求编号");
      const prior=db.prepare("SELECT * FROM schedules WHERE createKey=?").get(key);
      if (prior) {
        if (prior.root!==root || prior.botId!==botId || prior.name!==name || prior.body!==body || prior.spec!==JSON.stringify(spec))
          throw Error("此创建请求已经使用");
        return view(assignment(db,root,prior.id));
      }
      if(db.prepare("SELECT count(*) AS n FROM schedules WHERE root=?").get(root).n>=200)throw Error("每个工作区最多 200 个定时任务");
      if(!due)throw Error("请选择未来的运行时间");
      db.prepare("INSERT INTO schedules VALUES(?,?,1,?,?,?,?,?,?,?,1,?,NULL,NULL,?)")
        .run(id,key,root,botId,primary.id,name,body,JSON.stringify(spec),zone(),due,now);
    } else {
      if(row.lastStatus==="unknown" || row.manualAt)throw Error("请先处理上一轮任务");
      if(enabled && !due)throw Error("请选择未来的运行时间");
      db.prepare(`UPDATE schedules SET name=?,body=?,spec=?,zone=?,enabled=?,nextAt=?,reason=NULL,updated=?,revision=revision+1 WHERE id=?`)
        .run(name,body,JSON.stringify(spec),zone(),Number(enabled),due,now,id);
    }
  } else if(method==="schedule.delete") {
    if(["running","cancelling","unknown"].includes(row.lastStatus))throw Error("请先结束或核对正在执行的任务");
    db.prepare("DELETE FROM schedules WHERE id=?").run(id);
    return true;
  } else if(method==="schedule.pause") {
    db.prepare("UPDATE schedules SET enabled=0,nextAt=NULL,manualAt=NULL,reason='已暂停',updated=?,revision=revision+1 WHERE id=?").run(now,id);
  } else if(method==="schedule.resume") {
    if(row.lastStatus==="unknown")throw Error("请先核对执行结果");
    const due=nextAt(JSON.parse(row.spec),now);
    if(!due)throw Error("原时间已过，请编辑任务并选择新的时间");
    db.prepare("UPDATE schedules SET enabled=1,nextAt=?,zone=?,reason=NULL,updated=?,revision=revision+1 WHERE id=?").run(due,zone(),now,id);
  } else if(method==="schedule.run") {
    if (row.manualAt || row.enabled && row.nextAt<=now || ["running","cancelling","unknown"].includes(row.lastStatus))
      throw Error("此任务已在等待、执行或需要核对");
    db.prepare("UPDATE schedules SET manualAt=?,updated=?,revision=revision+1 WHERE id=?").run(now,now,id);
  } else if(method==="schedule.reconcile") {
    if(row.lastStatus!=="unknown" || row.lastTaskId!==data.taskId ||
       db.prepare("SELECT 1 FROM local_chat_runners WHERE taskId=?").get(data.taskId))throw Error("无法确认执行已结束");
    closeInterrupted(db,data.taskId,"已核对中断记录，执行结果未知");
  } else throw Error("未知定时任务操作");
  return view(assignment(db,root,id));
}
function candidate(db,row,bot) {
  const manual=row.manualAt!==null, due=manual?row.manualAt:row.nextAt;
  const body="定时任务「"+row.name+"」\n"+row.body;
  return {scheduleId:row.id,scheduleRevision:row.revision,queuedAt:due,manual,primary:true,
    botId:row.botId,root:row.root,sessionId:row.sessionId,origin:"schedule",agent:bot.agent,model:bot.model||"",
    requestKey:"schedule:"+row.id+":"+row.revision+":"+due,primaryInput:body,
    prompt:["你的名字是"+bot.name+"。",bot.role,bot.memory,
      "这是工作区所有者确认的定时任务。仅执行下面这一轮，遵循原有权限，不要创建新的定时任务。汇报结果与需要用户处理的问题。",
      body].filter(Boolean).join("\n\n")};
}
function next(db,{getProfile,busyInboxBot,primaryForRun},now=Date.now()) {
  const rows=db.prepare(`SELECT * FROM schedules WHERE manualAt IS NOT NULL OR (enabled=1 AND nextAt<=?)
    ORDER BY coalesce(manualAt,nextAt),rowid`).all(now);
  for (const row of rows) {
    if (busyInboxBot(db,row.botId)) continue;
    try {
      if(row.zone!==zone())throw Error("电脑时区已变化，请确认时间后恢复");
      if(fs.realpathSync(row.root)!==row.root)throw Error("工作区路径已变化");
      primaryForRun(db,{primary:true,sessionId:row.sessionId,botId:row.botId,root:row.root});
      return candidate(db,row,getProfile(db,row.botId));
    } catch (error) {
      db.prepare("UPDATE schedules SET enabled=0,nextAt=NULL,manualAt=NULL,revision=revision+1,reason=?,updated=? WHERE id=?")
        .run(error.message.includes("时区")?error.message:"工作区或 Bot 不可用，请重新确认",now,row.id);
    }
  }
  return null;
}
function validate(db,q,now,deps) {
  const actual=next(db,deps,now);
  if (!actual || Object.keys(actual).some(k=>q[k]!==actual[k]) || q.target || q.inboxMessageId || q.primaryQueueId ||
      q.allowDelegation || q.attachments || q.returnFiles || q.expectedNode) throw Error("定时任务已变化或 Bot 正忙");
}
function claim(db,q,taskId,now) {
  const row=assignment(db,q.root,q.scheduleId);
  const following=q.manual ? row.nextAt : nextAt(JSON.parse(row.spec),now);
  db.prepare("INSERT INTO schedule_runs VALUES(?,?,?,?,?)").run(taskId,row.id,q.queuedAt,Number(q.manual),row.revision);
  db.prepare(`UPDATE schedules SET nextAt=?,manualAt=NULL,enabled=?,reason=?,updated=?,revision=revision+1 WHERE id=?`)
    .run(following,Number(following!==null),following!==null ? null : q.manual ? "已暂停" : "单次任务已触发",now,row.id);
}
module.exports={schema,rule,nextAt,service,next,validate,claim};
