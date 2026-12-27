// npm run build && node checks/workflow-desktop.cjs --stress
// Exercise actual renderer IPC, task receipts and SQLite subscription polling.
// Timings are observations for this host. Correctness assertions are invariant.
const assert=require("node:assert/strict");
const {setTimeout:pause}=require("node:timers/promises");

function profile(values) {
  const sorted=values.toSorted((a,b)=>a-b);
  const value=p=>Number((sorted[Math.max(0,Math.ceil(p*sorted.length)-1)]||0).toFixed(1));
  return {n:sorted.length,p50:value(.5),p95:value(.95),max:value(1)};
}

function observe() {
  const frameGaps=[],longTasks=[],stats={updates:0,added:0,removed:0,laneMounts:0};
  let running=true,raf=0,last=performance.now();
  const start=last;
  const observeFrames=now=>{
    if (now>last) frameGaps.push(now-last);
    last=now;
    if(running)raf=requestAnimationFrame(observeFrames);
  };
  const longObserver=new PerformanceObserver(records=>{
    for(const entry of records.getEntries())longTasks.push(entry.duration);
  });
  longObserver.observe({entryTypes:["longtask"]});
  const dom=new MutationObserver(records=>{
    for(const r of records) {
      if(r.target.classList?.contains("lanes"))
        for(const el of r.addedNodes)if(el.classList?.contains("lane"))stats.laneMounts++;
      const parent=r.target.nodeType===Node.TEXT_NODE?r.target.parentElement:r.target;
      if(!parent?.closest(".lane .log"))continue;
      stats.updates++;
      stats.added+=r.addedNodes.length;
      stats.removed+=r.removedNodes.length;
    }
  });
  dom.observe(document.querySelector("#board"),{subtree:true,childList:true,characterData:true});
  raf=requestAnimationFrame(observeFrames);
  window.finishWorkflowStress=()=>{
    running=false;
    cancelAnimationFrame(raf);
    dom.disconnect();longObserver.disconnect();
    const end=performance.now();
    delete window.finishWorkflowStress;
    return {frameGaps,longTasks,stats,ms:Math.round(end-start)};
  };
}
function switchView(action,title) {
  let target;
  if(action==="all")target=document.querySelector(".flow-all");
  else if(action==="solo")target=document.querySelector("#records .primary-thread button.thread");
  else if(action==="team")target=[...document.querySelectorAll("#records button.thread")].find(n=>n.textContent.includes(title));
  else target=[...document.querySelectorAll(".flow-members button[data-state]")].find(n=>n.textContent===action);
  if(!target)throw Error("Cannot find "+action);
  const start=performance.now();
  target.click();
  const clicked=performance.now();
  return new Promise((resolve,reject)=>{
    const verify=()=>{
      const lanes=document.querySelectorAll(".lane .log");
      const flow=!!document.querySelector(".flow-card");
      if ((action==="solo")===flow || lanes.length!==(action==="all"?6:1)) {
        if(performance.now()-start>4000)return reject(Error("Switch timeout "+action));
        requestAnimationFrame(verify);
        return;
      }
      requestAnimationFrame(()=>resolve({
        action,sync:clicked-start,frame:performance.now()-start,lanes:lanes.length,
        flow,name:document.querySelector("#title").textContent,
        leak:action==="solo" && !!document.querySelector("#board").textContent.includes("Stream-lane-"),
      }));
    };
    requestAnimationFrame(verify);
  });
}
module.exports=async({page,names,bots,calls,attempts,service,git,evaluate,wait,show,
  click,newTeam,count,until,readGroup,reload,selected,shot})=>{
  const title="六成员并发输出与切换压力检查";
  await newTeam("parallel",title);
  const start=performance.now();
  await click("#dispatch");
  await count(6);
  assert.equal(new Set(calls.map(call=>call.data.root)).size,6);
  const launched=Math.round(performance.now()-start);
  await show(".flow-all");
  await click(".flow-all");
  await wait(()=>document.querySelectorAll(".lane .log").length===6);
  await pause(250);
  const order=bots.map(b=>calls.find(c=>c.data.botId===b.id));
  assert(order.every(Boolean));
  const rounds=120,expected=order.map(()=>"");
  const actions=["Luna","Mira","solo","team","all","Raven","Nova","all","Iris","Theo","solo","team","all"];
  const switches=[];
  const memory=()=>{
    const renderer=require("electron").app.getAppMetrics().find(p=>p.pid===page.getOSProcessId());
    return renderer?.memory?.workingSetSize ? Math.round(renderer.memory.workingSetSize/1024) : null;
  };
  const before=memory();
  await evaluate(observe);
  const began=performance.now();
  const timer=async action=>{
    const result=await evaluate(switchView,action,title);
    assert.equal(result.flow,action!=="solo",JSON.stringify(result));
    assert.equal(result.leak,false);
    assert.equal(result.lanes,action==="all"?6:1,JSON.stringify(result));
    if (names.includes(action)) assert.equal(result.name,action);
    switches.push(result);
  };
  let switched=0,tools=0,anchor;
  for (let round=0;round<rounds;round++) {
    const batchStart=performance.now();
    for(const [lane,entry] of order.entries()){
      const text="Stream-lane-"+lane+"-"+round+" · **校对第 "+(round+1)+" 段**，保留数据、核对记录和更新进度。\n"+
        (round%12===0?"\n\x60\x60\x60js\nconst point"+round+" = { lane: "+lane+", index: "+round+" };\n\x60\x60\x60\n\n":"");
      expected[lane]+=text;
      entry.send({text});
      if (round%30<2) {
        const id="read-"+lane+"-"+Math.floor(round/30);
        entry.send({tool:round%30===0?{id,name:"read",path:"README.md",status:"running"}:
          {id,name:"read",status:"completed",duration:40,output:"Local fixture "+lane}});
        tools++;
      }
    }
    if(round===9)await wait(()=>document.querySelectorAll(".lane .reply").length>=6);
    if (round>=12 && (round-12)%7===0 && switched<actions.length) await timer(actions[switched++]);
    if (round===100) {
      // Read older text in lane 1 and then pan to the right three lanes.
      // Further chunks should follow in all but the manually scrolled lane.
      anchor=await evaluate(async()=>{
        const pane=document.querySelector(".lanes");
        const first=pane.querySelector(".log");
        first.scrollTop=127;
        await new Promise(requestAnimationFrame);
        pane.scrollLeft=pane.scrollWidth;
        await new Promise(requestAnimationFrame);
        return {top:first.scrollTop,left:pane.scrollLeft,height:first.scrollHeight};
      });
      assert.ok(Math.abs(anchor.top-127)<=1);
      assert.ok(anchor.left>0);
    }
    const elapsed=performance.now()-batchStart;
    if(elapsed<34)await pause(Math.ceil(34-elapsed));
  }
  assert.equal(switched,actions.length);
  const emittedMs=Math.round(performance.now()-began);
  await wait(n=>[...document.querySelectorAll(".lane .log")].every((el,i)=>
    el.textContent.includes("Stream-lane-"+i+"-"+n)),rounds-1);
  const arrivedMs=Math.round(performance.now()-began);
  const reading=await evaluate(async()=>{
    // ResizeObserver and scroll events follow requestAnimationFrame.
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const [first,...other]=document.querySelectorAll(".lane .log");
    const top=first.scrollTop,height=first.scrollHeight;
    const gaps=other.map(el=>Math.round(el.scrollHeight-el.clientHeight-el.scrollTop));
    first.scrollTop=first.scrollHeight;
    await new Promise(requestAnimationFrame);
    return {top,height,gaps};
  });
  assert.ok(reading.height>anchor.height,"output must grow while reading earlier text");
  assert.ok(Math.abs(reading.top-anchor.top)<=1,"a horizontally hidden reader must not be pulled to the bottom");
  assert.ok(reading.gaps.every(gap=>Math.abs(gap)<=1),JSON.stringify(reading));
  const afterStreaming=memory();
  const stopStart=performance.now();
  for(const entry of order)entry.complete("");
  await wait(()=>document.querySelector(".flow-state")?.textContent==="等待验收");
  await wait(()=>document.querySelectorAll(".flow-members [data-state=done]").length===6);
  const completedMs=Math.round(performance.now()-stopStart);
  await pause(220);
  const measurements=await evaluate(()=>window.finishWorkflowStress());
  assert.ok(measurements.frameGaps.length>12);
  assert.ok(measurements.stats.updates>20);
  const after=memory();
  await shot("six-lanes");
  const verifyUI=async()=>{
    const lanes=await evaluate(()=>[...document.querySelectorAll(".lane .log")].map(el=>({
      lines:el.textContent.match(/Stream-lane-\d+-\d+/g)||[],
      calls:el.querySelectorAll(".toolLog").length,
      scroll:Math.round(el.scrollHeight-el.scrollTop-el.clientHeight),
    })));
    assert.equal(lanes.length,6);
    for(const [i,line] of lanes.entries()) {
      assert.deepEqual(line.lines,expected[i].match(/Stream-lane-\d+-\d+/g));
      assert.equal(line.calls,4);
    }
    return lanes.map(l=>l.scroll);
  };
  const bottomGap=await verifyUI();
  assert.ok(bottomGap.every(gap=>Math.abs(gap)<=1),JSON.stringify(bottomGap));
  assert.ok(Math.abs(await evaluate(()=>document.querySelector(".lanes").scrollLeft)-anchor.left)<=1);
  await until(async()=>{
    const saved=await readGroup(title);
    return saved?.workflow?.steps.every(s=>s.state==="done");
  },"persist all finished steps");
  const state=await readGroup(title);
  for(const [lane,member] of state.bots.entries()) {
    const messages=member.log.filter(m=>m.kind==="reply").map(m=>m.body).join("");
    assert.equal(messages,expected[lane]);
    const logs=member.log.filter(m=>m.kind==="tool");
    assert.equal(logs.length,4);
    assert.ok(logs.every(m=>m.tool.status==="completed"));
    assert.equal(member.work.root,order[lane].data.root);
  }
  const reloadStart=performance.now();
  await reload();
  await selected(title);
  await show(".flow-card");
  if (await evaluate(()=>!!document.querySelector(".flow-all")))await click(".flow-all");
  await wait(()=>document.querySelectorAll(".lane .log").length===6);
  assert.ok((await verifyUI()).every(gap=>Math.abs(gap)<=1));
  const reopenMs=Math.round(performance.now()-reloadStart);
  assert.equal(calls.length,6);
  assert.equal(new Set(attempts).size,6);
  assert.equal(attempts.length,6);
  assert.equal(service("task.list").length,6);
  assert.equal(git("status","--short"),"");
  return {members:6,textChunks:rounds*6,bytes:Buffer.byteLength(expected.join("")),toolEvents:tools,
    launchedMs:launched,emittedMs,arrivedMs,completedMs,reopenMs,
    switchSyncMs:profile(switches.map(x=>x.sync)),switchVisibleMs:profile(switches.map(x=>x.frame)),
    slowestSwitch:switches.toSorted((a,b)=>b.frame-a.frame)[0].action,
    frameGapMs:profile(measurements.frameGaps),longTasksMs:profile(measurements.longTasks),
    dom:measurements.stats,bottomGap,horizontalScroll:anchor.left,readerDrift:reading.top-anchor.top,
    rendererWorkingSetMB:{before,afterStreaming,after},
    measurementMs:measurements.ms};
};
