import test from 'node:test';
import assert from 'node:assert/strict';
import {remoteQueueMovable,remoteQueueDrop} from '../remote-queue-drag.js';
const binding={nodeId:'node',root:'/repo',repoRoot:'/repo',base:'a'.repeat(40),branch:'main'};
const q=(id,more={})=>({id,state:'pending',taskId:null,binding:{...binding},body:id,...more});
const view=()=>({kind:'primary',binding:{...binding},queueRevision:12,queue:[q('running',{state:'running',taskId:'task'}),q('a'),q('b'),q('c')],admissionSealed:false});
test('remote drag returns exact source/anchor and captured revision without mutating authoritative view',()=>{
  const v=view(),old=structuredClone(v);
  assert.deepEqual(remoteQueueDrop(v,'c','a','before'),{entry:v.queue[3],anchor:v.queue[1],position:'before',revision:12});
  assert.deepEqual(remoteQueueDrop(v,'a','c','after'),{entry:v.queue[1],anchor:v.queue[3],position:'after',revision:12});
  assert.deepEqual(v,old);assert(remoteQueueMovable(v,'a'));assert(!remoteQueueMovable(v,'running'));
  for(const [src,anchor,pos] of [['a','b','before'],['b','a','after'],['a','a','before'],['a','missing','after'],['a','running','before'],['a','b','invalid']])
    assert.equal(remoteQueueDrop(v,src,anchor,pos),null,[src,anchor,pos].join(','));
});
test('remote drag rejects every queue barrier, stale binding and unavailable protocol state',()=>{
  for(const barrier of [q('b',{state:'blocked'}),q('b',{state:'unknown'}),q('b',{taskId:'already-admitted'}),q('b',{binding:{...binding,nodeId:'foreign'}}),q('b',{binding:{...binding,base:'b'.repeat(40)}})]){
    const v=view();v.queue[2]=barrier;
    assert.equal(remoteQueueDrop(v,'a','c','after'),null);assert(!remoteQueueMovable(v,'a'));assert(!remoteQueueMovable(v,'c'));
  }
  for(const patch of [{kind:'task'},{queueRevision:undefined},{queueRevision:1.5},{queueRevision:-1},{admissionSealed:true},{binding:{}},{binding:null},{binding:{...binding,base:'bad'}},{queue:null}]){
    const v={...view(),...patch};assert(!remoteQueueMovable(v,'a'));assert.equal(remoteQueueDrop(v,'c','a','before'),null);
  }
});
