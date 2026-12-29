import test from "node:test";
import assert from "node:assert/strict";
import { describeDraft, draftRestorer, discardBotDrafts } from "../draft-tabs.js";
import { savedChatTabs } from "../tab-order.js";
const engines={codex:"Codex",claude:"Claude Code"};
const profiles=[{id:"one",name:"Milo",agent:"codex",color:2,memory:"private",avatar:8},
  {id:"two",name:"Tom",remote:true,agent:"claude"}];
const workspace="local";
const restore=draftRestorer({workspace,profiles,engines,head:"base",hasContent:()=>true});
const tab={id:"draft:1234567890ab",mode:"solo",profile:profiles[0],harness:"claude",model:"sonnet",
  harnessModels:{codex:"custom",claude:"sonnet",other:"never"},secret:"never"};

test("new chat tabs reopen with live identities and a scoped model selection",()=>{
  const row=describeDraft(tab,workspace);
  assert(!JSON.stringify(row).includes("private"));
  const recovered=restore(row);
  assert.equal(recovered.profile,profiles[0]);
  assert.equal(recovered.harness,"claude");
  assert.equal(recovered.model,"sonnet");
  assert.deepEqual(recovered.harnessModels,{codex:"custom",claude:"sonnet"});
  const g={id:"foo",mode:"solo",bots:[{id:"b"}]};
  const saved=savedChatTabs(JSON.stringify({tabs:[{id:g.id},row,row],active:row.id}),[g],restore);
  assert.deepEqual(saved,{tabs:[{group:g,focus:"b"},{draft:recovered}],active:row.id});
});

test("empty, malformed, transferred, remote and deleted drafts do not revive",()=>{
  const row=describeDraft(tab,workspace);
  for(const patch of [{profileId:"two"},{profileId:"gone"},{agent:"other"},{workspace:"other"},{mode:"room"}])
    assert.equal(restore({...row,draft:{...row.draft,...patch}}),undefined);
  assert.equal(restore({...row,id:"a:b"}),undefined);
  assert.equal(draftRestorer({workspace,profiles,engines,hasContent:()=>false})(row),undefined);
  assert.equal(describeDraft({...tab,group:{id:"sent"}},workspace),undefined);
});

test("project roles stay editable, permissions and names come from local profiles",()=>{
  const member={profileId:"one",agent:"claude",name:"Alias",role:"Test",memory:"Project",model:"x"};
  const temp={name:"Review",role:"Review",agent:"codex",color:5};
  const row=describeDraft({...tab,mode:"lead",teamId:"a",teamName:"fast",isolated:true,roster:[member,temp]},workspace);
  assert.equal(restore(row).roster[0].name,"Milo");
  assert.equal(restore(row).roster[0].memory,"Project");
  assert.equal(restore(row).roster[1].name,temp.name);
  assert.equal(restore(row).isolated,true);
  row.draft.roster[0].profileId="two";
  assert.equal(restore(row),undefined);
});

test("deletion clears private drafts even in inactive workspaces",()=>{
  const storage={"uwa.open-tabs:local":JSON.stringify({tabs:[describeDraft(tab,workspace),{id:"g"}],active:tab.id}),
    "uwa.open-tabs:else":"broken",getItem(k){return this[k]},setItem(k,v){this[k]=v;}};
  const removed=[];
  discardBotDrafts(storage,"one",id=>removed.push(id));
  assert.deepEqual(removed,[tab.id]);
  assert.deepEqual(JSON.parse(storage["uwa.open-tabs:local"]),{tabs:[{id:"g"}],active:null});
});

test("deleting a member retains the team draft, other dependencies and attachments in an inactive workspace",()=>{
  const team=[{profileId:"one",slotId:"aaaaaaaaaaaa",agent:"codex",memory:"removed"},
    {name:"Review",agent:"claude",slotId:"bbbbbbbbbbbb",after:["aaaaaaaaaaaa","cccccccccccc"]},
    {name:"Docs",agent:"codex",slotId:"cccccccccccc"}];
  const row=describeDraft({...tab,mode:"parallel",teamId:"demo",roster:team},workspace);
  const storage={"uwa.open-tabs:local":JSON.stringify({tabs:[row],active:row.id}),"team:local":JSON.stringify(team),
    getItem(k){return this[k]},setItem(k,v){this[k]=v;}};
  discardBotDrafts(storage,"one",()=>assert.fail("do not discard the shared draft"));
  const {tabs,active}=JSON.parse(storage["uwa.open-tabs:local"]);
  assert.equal(active,tab.id);
  const recovered=restore(tabs[0]);
  assert.deepEqual(recovered.roster.map(b=>b.name),["Review","Docs"]);
  assert.deepEqual(recovered.roster[0].after,["cccccccccccc"]);
  assert.ok(!JSON.stringify(storage).includes("removed"));
});

test("exact chosen worktree baseline survives draft restoration; corrupt choice never silently becomes default HEAD",()=>{
  const worktreeBase={root:"/workspace",repoRoot:"/workspace",commonDir:"/workspace/.git",nodeId:null,ref:"refs/heads/release",sha:"a".repeat(40)};
  const selected={...tab,mode:"parallel",teamId:"demo",roster:[{name:"Review",agent:"codex"}],isolated:true,worktreeBase};
  const row=describeDraft(selected,workspace);assert.deepEqual(restore(row).worktreeBase,worktreeBase);
  const broken={...row,draft:{...row.draft,worktreeBase:{...worktreeBase,sha:"HEAD~1"}}};
  assert.equal(restore(broken).worktreeBase,null);
  assert.equal(restore(describeDraft({...selected,worktreeBase:undefined},workspace)).worktreeBase,undefined);
});
