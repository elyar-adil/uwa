import {test} from "node:test";
import assert from "node:assert/strict";
import {primaryHistory,combineHistory} from "../primary-history.js";

const turns=(...ids)=>ids.map(id=>({id,body:String(id),state:"completed"}));
const batch=(ids,cursor=null,peers=[],messageCursor=null)=>({
  id:"main",nodeId:"node",turns:turns(...ids),messages:turns(...peers),
  nextBefore:cursor||messageCursor?{turns:cursor,messages:messageCursor}:null
});
const group={primary:true,primaryNode:"node",id:"main",bots:[{}],p:{root:"/sample"},profile:{id:"profile"}};
test("first empty poll preserves a mounted local transcript and still caches its result",async()=>{
  const responses=[batch(["mine"]),batch([]),batch([],null,["peer"]),batch([])];
  let renders=0;
  const {refresh,views}=primaryHistory({localIds:()=>new Set(["mine"]),changed:()=>renders++,
    read:async()=>responses.shift()});
  await refresh(group);
  assert.deepEqual(views.get("main"),{messages:[],turns:[],nextBefore:null});
  await refresh(group);
  assert.equal(renders,0);
  await refresh(group);
  assert.equal(renders,1);
  await refresh(group);
  assert.equal(renders,2);
  assert.deepEqual(views.get("main").messages,[]);
});
test("the first older-page control renders even when every new turn is local",async()=>{
  let renders=0;
  const {refresh,views}=primaryHistory({localIds:()=>new Set(["mine"]),changed:()=>renders++,
    read:async(_method,q)=>q.before?batch(["earlier"]):batch(["mine"],"9")});
  await refresh(group);
  assert.equal(renders,1);
  assert.equal(views.get(group.id).nextBefore.turns,"9");
  await refresh(group,{earlier:true});
  assert.equal(renders,2);
  assert.equal(views.get(group.id).nextBefore,null);
  assert.deepEqual(views.get(group.id).turns,turns("earlier"));
});
test("bounded primary loads preserve expanded rows, consume each cursor independently and ignore duplicate records",()=>{
  const local=new Set(["mine"]);
  let view=combineHistory(null,batch(["d","e","mine"],"4",["p"],"8"),false,local);
  assert.deepEqual(view.turns,turns("d","e"));
  view=combineHistory(view,batch(["c","d"],"3",["earlier"]),true,local);
  assert.deepEqual(view.turns,turns("c","d","e"));
  const same=combineHistory(view,batch(["d","e","mine"],"4",["p"],"8"),false,local);
  assert.equal(same,view);
  view=combineHistory(view,batch(["e","f"],"5",["p"],"8"),false,local);
  assert.deepEqual(view.turns,turns("c","d","e","f"));
  assert.deepEqual(view.nextBefore,{turns:"3",messages:null});
  view=combineHistory(view,batch(["x","y"],"20",["p"],"8"),false,local);
  assert.deepEqual(view.turns,turns("x","y"));
  assert.equal(view.nextBefore.turns,"20");
  assert.deepEqual(view.messages,turns("earlier","p"));
});
test("concurrent primary reads share one poll; exact jump searches older turns and preserves result on subsequent poll",async()=>{
  const reads=[];
  let renders=0;
  const {refresh,views}=primaryHistory({localIds:()=>new Set(["mine"]),changed:()=>renders++,
    read:async(method,q)=>{
      assert.equal(method,"primary.read");assert.equal(q.limit,60);
      assert.deepEqual(q.omitTaskIds,["mine"]);
      reads.push(q.before);
      return !q.before?batch(["e"],"5"):q.before.turns==="5"?batch(["d"],"4"):batch(["c"]);
    }});
  await Promise.all([refresh(group),refresh(group)]);
  assert.equal(reads.length,1);
  assert.equal(await refresh(group,{taskId:"c"}),true);
  assert.deepEqual(views.get("main").turns,turns("c","d","e"));
  assert.equal(views.get("main").nextBefore,null);
  await refresh(group);
  assert.equal(renders,2);
  assert.equal(await refresh(group,{taskId:"missing"}),false);
  assert.equal(renders,2);
});
test("no history from a stale navigation, mismatched primary or stalled cursor",async()=>{
  let active=true;
  const {refresh,views}=primaryHistory({localIds:()=>new Set(),changed:()=>{},read:async()=>{
    active=false;return batch(["b"],"2");
  }});
  await refresh(group,{active:()=>active});
  assert.equal(views.size,0);
  await assert.rejects(refresh({...group,primaryNode:"another"}),/身份/);
  await refresh(group);
  await assert.rejects(refresh(group,{earlier:true}),/游标/);
  assert.deepEqual(views.get("main").turns,turns("b"));
});
