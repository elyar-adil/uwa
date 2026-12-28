import test from "node:test";
import assert from "node:assert/strict";
import {catalogIdentityChanges, applyMemberIdentityChanges, hasMemberIdentityChanges} from "../member-identity.js";

const profile = {id:"same", name:"Local", agent:"opencode"};
function historical(mode="solo") {
  return {id:"old", p:{root:"/local"}, time:1, mode, title:"Old history",
    profile:{...profile, extra:"historical profile", model:"old-model"},
    bots:[{id:"old-member",profileId:"same",name:"Local",agent:"opencode",
      color:0,avatar:2,role:"assignment role",memory:"historical memory",
      model:"saved-model",state:"已完成",log:[{kind:"reply",body:"LOCAL_ONLY",time:1}],
      messageQueue:[{id:"held",state:"unknown",text:"hold",models:{"old-member":"saved-model"}}]}]};
}

test("catalog bootstrap, default normalization and same-id remote profiles never rewrite historic chats",()=>{
  const g=historical(), old=structuredClone(g);
  const normalized={...profile,memory:"",memoryPolicy:"manual",inboxRoot:"/local"};
  for(const changes of [
    catalogIdentityChanges([profile],[normalized],true),
    catalogIdentityChanges([profile],[normalized]),
    catalogIdentityChanges([], [normalized]),
    catalogIdentityChanges([profile],[{...normalized,name:"Remote",remote:{nodeId:"other"}}]),
    catalogIdentityChanges([profile],[{...normalized,name:"Imported",color:3}],true),
  ]){
    assert.equal(hasMemberIdentityChanges(g,changes),false);
    assert.equal(applyMemberIdentityChanges(g,changes),false);
    assert.deepEqual(g,old);
  }
});
test("only genuine defined identity deltas update local member and historic profile fields",()=>{
  const g=historical(), old=structuredClone(g);
  const prior={...profile,role:"old catalog role",memory:"old catalog memory"};
  const next={...profile,name:"Renamed",role:"",memory:"new preference",avatar:4,
    agent:"codex",model:"new-default-model",inboxRoot:"/newroot"};
  const changes=catalogIdentityChanges([prior],[next]);
  assert.equal(hasMemberIdentityChanges(g,changes),true);
  assert.equal(applyMemberIdentityChanges(g,changes),true);
  const patch={name:"Renamed",role:"",memory:"new preference",avatar:4};
  assert.deepEqual(g,{...old,profile:{...old.profile,...patch},bots:[{...old.bots[0],...patch}]});
  assert.equal(hasMemberIdentityChanges(g,changes),false);
  assert.equal(applyMemberIdentityChanges(g,changes),false);
  const remote={...historical(),p:{root:"/local",target:"remote"}}, primary={...historical(),primary:true};
  for(const isolated of [remote,primary]){
    const original=structuredClone(isolated);
    assert.equal(applyMemberIdentityChanges(isolated,changes),false);
    assert.deepEqual(isolated,original);
  }
});
test("collaborative assignment role/memory stay project-specific, room clear has established fallback",()=>{
  const relay=historical("relay"), room=historical("room");
  const patch=catalogIdentityChanges([{...profile,role:"old",memory:"old"}],[{...profile,name:"Renamed",role:"",memory:"new"}]);
  assert.equal(applyMemberIdentityChanges(relay,patch),true);
  assert.equal(relay.bots[0].name,"Renamed");
  assert.equal(relay.bots[0].role,"assignment role");
  assert.equal(relay.bots[0].memory,"historical memory");
  assert.equal(applyMemberIdentityChanges(room,patch),true);
  assert.equal(room.bots[0].role,"参与群聊，按用户要求完成任务。");
  assert.equal(room.bots[0].memory,"new");
});
