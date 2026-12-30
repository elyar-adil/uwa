const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{execFileSync,spawn}=require('node:child_process');
const backend=require('../backend.cjs'),service=require('../service.cjs').service,{DatabaseSync}=require('node:sqlite');
const [temp,root,base]=process.argv.slice(2),home=path.join(temp,'home'),uwa=path.join(home,'.uwa'),old=JSON.parse(fs.readFileSync(path.join(temp,'key'))),digest='2c8358a2e96be21c676d6f10071f10ad4f65b4f21f537a9254d86395008860b2';
const q={target:'uwa-ci',root,binding:{nodeId:old.nodeId,root,repoRoot:root,base,branch:'main'},serverRequired:false};
const call=(op,extra={})=>backend.request({...q,op,...extra});
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const inventory=p=>Object.fromEntries(fs.readdirSync(p,{recursive:true,withFileTypes:true}).filter(x=>x.isFile()).map(x=>{const f=path.join(x.parentPath,x.name);return [path.relative(p,f),hash(f)];}).sort());
(async()=>{
 const running=await call('remoteServerStatus');assert.equal(running.state,'incompatible'); assert.equal(running.unpairedObservation.runtime,digest);assert.equal(running.unpairedObservation.authenticated,false);assert.equal(running.resetReview.eligible,false);assert.equal(running.required,false);assert.equal(service('server.lookup',{target:q.target,nodeId:old.nodeId}),null);
 await assert.rejects(call('remoteServerInstall',{authorized:true}));
 execFileSync(process.execPath,[path.join(temp,'old','cli.cjs'),'service','stop','--ssh','uwa-ci'],{timeout:30000});
 const runtime=path.join(uwa,'remote-runtime'),state=path.join(uwa,'service');
 const held=spawn('python3',['-c',fs.readFileSync(path.join(temp,'old','remote-bootstrap.py'),'utf8')],{env:{...process.env,HOME:home},stdio:['pipe','ignore','ignore']});
 try{await new Promise((resolve,reject)=>{held.once('spawn',resolve);held.once('error',reject);});const blocked=await call('remoteServerStatus');assert.equal(blocked.resetReview.eligible,false);assert(blocked.resetReview.blockers.some(x=>x.includes('bootstrap')),JSON.stringify(blocked));}
 finally{held.kill();await new Promise(resolve=>held.once('close',resolve));}

 const altered=path.join(runtime,'cli.cjs'),original=fs.readFileSync(altered);fs.appendFileSync(altered,'\n// disposable unknown digest\n');
 const unknown=await call('remoteServerStatus');assert.equal(unknown.state,'incompatible');assert.equal(unknown.unpairedObservation?.known,false,JSON.stringify(unknown));assert.equal(unknown.resetReview.eligible,false);fs.writeFileSync(altered,original);
 const dbfile=path.join(state,'state.sqlite');
 const fixtures=[['primary_queue',"INSERT INTO primary_queue(id,sessionId,botId,nodeId,root,requestKey,binding,body,state,created,updated) VALUES('queued','s','b','n','/repo','r','{}','body','queued',1,1)"],['messages',"INSERT INTO messages(id,senderId,recipientId,requestKey,body,state,created,updated) VALUES('queued','a','b','r','body','pending',1,1)"],['delegations',"INSERT INTO delegations(id,parentTaskId,senderId,recipientId,requestKey,body,checkArgv,state,created,updated) VALUES('queued','p','a','b','r','body','[]','running',1,1)"],['worker_jobs',"INSERT INTO worker_jobs(id,fingerprint,request,state,updated) VALUES('queued','f','{}','unknown',1)"],['tasks',"INSERT INTO tasks(id,agent,origin,root,state,started,updated) VALUES('queued','opencode','primary','/repo','cancelling',1,1)"]];
 for(const [table,sql] of fixtures){let db=new DatabaseSync(dbfile);db.exec(sql);db.close();const before=inventory(state),blocked=await call('remoteServerStatus');assert.equal(blocked.resetReview.eligible,false,JSON.stringify(blocked));assert(blocked.resetReview.blockers.some(v=>v.includes(table)));assert.deepEqual(inventory(state),before);db=new DatabaseSync(dbfile);db.exec("DELETE FROM "+table+" WHERE id='queued'");db.close();}
 const localState=path.join(temp,'client-state/state.sqlite');let db=new DatabaseSync(localState);db.prepare("INSERT INTO server_pin_history(target,port) VALUES (?,?)").run('uwa-ci','');db.close();const prior=await call('remoteServerStatus');assert.equal(prior.required,true);assert.equal(prior.state,'repair');db=new DatabaseSync(localState);db.exec("DELETE FROM server_pin_history WHERE target='uwa-ci'");db.close();
 const status=await call('remoteServerStatus');assert.equal(status.state,'incompatible');assert.equal(status.resetReview.eligible,true,JSON.stringify(status.resetReview));assert.equal(status.resetReview.counts.profiles,1);
 const args={authorized:true,confirmedBackup:true,confirmedIdentityReset:true,expectedNode:old.nodeId,expectedOldRuntime:digest,reviewToken:status.resetReview.reviewToken};
 const r=inventory(runtime),s=inventory(state);
 await assert.rejects(call('remoteServerResetUnpaired',{...args,confirmedIdentityReset:false}));
 await assert.rejects(call('remoteServerResetUnpaired',{...args,reviewToken:'a'.repeat(64)}));
 assert.deepEqual(inventory(runtime),r); assert.deepEqual(inventory(state),s);
 // Fail closed on an actual injected backup-copy I/O exception in a local
 // copy of the bootstrap function, using only this disposable SSH account.
 console.log(execFileSync('python3',[path.join(__dirname,'unpaired-reset-backup-failure.py'),temp,JSON.stringify(args)],{env:{...process.env,HOME:home,UWA_STATE_DIR:state},timeout:30000,encoding:'utf8'}).trim());
 console.log('PASS unknown digest blocked, local prior pin-history blocked, queue/messages/delegation/worker/task unknown or active rows blocked without byte mutations');
 assert.deepEqual(inventory(runtime),r);assert.deepEqual(inventory(state),s);assert.equal(fs.existsSync(path.join(uwa,'remote-upgrade.json')),false);
 const result=await call('remoteServerResetUnpaired',args);assert.equal(result.state,'reset-complete');assert.notEqual(result.nodeId,old.nodeId);assert.notEqual(result.fingerprint,old.fingerprint);assert.equal(result.serviceStarted,false);assert.equal(fs.statSync(result.backupPath).mode&0o777,0o700);
 assert.deepEqual(inventory(path.join(result.backupPath,'remote-runtime')),r);assert.deepEqual(inventory(path.join(result.backupPath,'service')),s);assert.deepEqual(inventory(path.join(result.backupPath,'original-remote-runtime')),r);assert.deepEqual(inventory(path.join(result.backupPath,'original-service')),s);
 assert.equal(service('server.lookup',{target:q.target,nodeId:result.nodeId}),null);assert.equal(service('server.lookup',{target:q.target,nodeId:old.nodeId}),null);
 q.binding.nodeId=result.nodeId;const fresh=await call('remoteServerStatus');assert.equal(fresh.state,'setup'); const started=await call('remoteServerInstall',{authorized:true});assert.equal(started.nodeId,result.nodeId);
 const independent=JSON.parse(execFileSync(process.execPath,[path.join(__dirname,'../cli.cjs'),'server','key'],{encoding:'utf8',env:{...process.env,HOME:home,UWA_STATE_DIR:state}}));assert.equal(independent.fingerprint,result.fingerprint);
 await assert.rejects(call('remoteServerTrust',{fingerprint:'0'.repeat(64)}));assert.equal(service('server.lookup',{target:q.target,nodeId:result.nodeId}),null);
 const ready=await call('remoteServerTrust',{fingerprint:independent.fingerprint});assert.equal(ready.state,'ready',JSON.stringify(ready));assert.equal(ready.pin.nodeId,result.nodeId);
 console.log('PASS exact 16-file Prev19 real SSH incompatible diagnostic, running block, refused install/confirmation/stale token, whole-history byte-identical private backup, fresh identity, explicit start and independent fingerprint');require('../remote-channel.cjs').closeAll();
})().catch(e=>{console.error(e);require('../remote-channel.cjs').closeAll();process.exitCode=1;});
