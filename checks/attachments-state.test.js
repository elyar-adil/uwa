import assert from "node:assert/strict";
import {test} from "node:test";
import {createAttachmentState,maxFile} from "../attachments-state.js";

const p={root:"/project"};
const receipt={id:"a".repeat(32),source:"mobile",name:"说明.txt",size:8,type:"application/octet-stream"};
function fixture() {
  const values=new Map(),notices=[];
  let writable=true;
  function commit(fn) {
    if (!writable) throw Error("quota");
    return fn();
  }
  const storage={
    getItem:key=>values.get(key) || null,
    setItem:(key,value)=>commit(()=>values.set(key,value)),
    removeItem:key=>commit(()=>values.delete(key)),
  };
  return {
    open:bridge=>createAttachmentState({bridge,storage:()=>storage,notice:text=>notices.push(text)}),
    writable:flag=>{writable=flag;},notices,
  };
}

test("attachment draft recovery includes untitled tabs and tracks failed changes across sessions",()=>{
  const f=fixture(), saved={...p,items:[receipt]};
  const old=f.open();
  old.set("new",saved);
  old.set("g:b",saved);
  const {draft,status,pending,set}=f.open();
  assert.equal(status.hasDraft("new"),true);
  assert.equal(status.hasDraft("unused"),false);
  assert.deepEqual(draft("g:b"),saved);
  assert.equal(status.pending(),false);
  pending.set("new",{});
  assert.equal(status.pending(),true);
  assert.equal(status.pending("new"),true);
  assert.equal(status.pending("g:b"),false);
  pending.delete("new");
  assert.equal(status.pending(),false);
  f.writable(false);
  set("one",saved);
  set("one",saved);
  set("two",saved);
  set("new",{items:[]});
  assert.equal(status.storageFailed,true);
  assert.equal(f.notices.length,3);
  assert.equal(status.hasDraft("one"),true);
  assert.equal(status.hasDraft("new"),false);
  f.writable(true);
  set("one",saved);
  set("two",{items:[]});
  assert.equal(status.storageFailed,true);
  set("new",{items:[]});
  assert.equal(status.storageFailed,false);
  assert.equal(f.open().status.hasDraft("new"),false);
  assert.equal(f.open().status.hasDraft("one"),true);
});
test("a shell without an Electron bridge accepts only validated published mobile receipts",async()=>{
  const {prepare}=fixture().open().status;
  await prepare(p,[receipt],{published:true});
  await assert.rejects(prepare(p,[receipt]),/本地/);
  await assert.rejects(prepare({...p,target:"remote"},[receipt],{published:true}),/本地/);
  for (const change of [
    {id:[receipt.id]},{name:""},{name:"../secret"},{name:"a:b"},{name:"con.txt"},{source:"picker"},
    {source:"unexpected"},{size:maxFile+1},{size:-1},{type:"text/html"},
  ]) await assert.rejects(prepare(p,[{...receipt,...change}],{published:true}),/附件/);
  const large=Array.from({length:3},(_,i)=>({...receipt,id:String(i).repeat(32),size:maxFile}));
  for (const wrong of [[receipt,receipt],new Array(1),[null],large,Array(9).fill(receipt),{}])
    await assert.rejects(prepare(p,wrong,{published:true}),/附件/);
});
test("Electron rechecks mobile receipts through the same publication path as native drafts",async()=>{
  const calls=[];
  const {prepare}=fixture().open({request:async message=>{calls.push(message);return receipt;}}).status;
  await prepare(p,[receipt],{published:true});
  assert.deepEqual(calls,[{op:"publish",scope:p,id:receipt.id}]);
  await assert.rejects(prepare(p,[{...receipt,name:"changed.txt"}]),/信息已变化/);
});
