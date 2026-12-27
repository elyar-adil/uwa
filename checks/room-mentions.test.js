import test from "node:test";
import assert from "node:assert/strict";
import { botMentions, fileMention, memberAddress, mentionQuery, roomRoute } from "../room.js";
import { finishQueuedRun, queueModels, recoverQueues } from "../chat-queue.js";

const bots = ["Milo","Lu","Luna","Lu Chen","小舟"].map((name,id) => ({id,name}));
const names = route => route.recipients.map(b => b.name);

test("avatar insertion preserves Chinese spacing while keeping the selected member distinct", () => {
  const luna = bots[2];
  assert.equal(memberAddress(bots,luna,"请","检查"),"@Luna");
  assert.equal(memberAddress(bots,luna,"请@Lu","@小舟"),"@Luna");
  assert.equal(memberAddress(bots,luna,"ask","today")," @Luna ");
  assert.equal(memberAddress(bots,luna,"","."),"@Luna");
  assert.deepEqual(names(roomRoute(bots,"Please ask @luna.")),["Luna"]);
  const members = [...bots,{id:8,name:"Luna组"}];
  const address = memberAddress(members,luna,"请","组队");
  assert.equal(address,"@Luna ");
  assert.deepEqual(names(roomRoute(members,"请"+address+"组队")),["Luna"]);
});

test("changing room recipients keeps existing queued models and snapshots the new members", () => {
  const a={id:"a",model:""}, b={id:"b",model:"old"}, c={id:"c",model:"review"};
  const original=queueModels([a,b]);
  a.model="changed";b.model="new";
  const revised=queueModels([a,c],original);
  c.model="edited";
  assert.deepEqual(original,{a:"",b:"old"});
  assert.deepEqual(revised,{a:"",c:"review"});
  assert.deepEqual(queueModels([b,c],revised),{b:"new",c:"review"});
});

test("an interrupted member can be checked immediately while another reply is in progress", () => {
  const [a,b] = ["a","b"].map(id=>({id,pendingRun:{id:"first",room:true}}));
  const turn={id:"first",state:"sending",recipients:["a","b"],results:{a:"starting",b:"starting"}};
  const next={id:"next",state:"pending",recipients:["a"]};
  const room={mode:"room",bots:[a,b],roomQueue:[turn,next]};
  finishQueuedRun(room,a,"unknown");
  assert.equal(turn.state,"unknown");
  assert.ok(a.pendingRun && b.pendingRun);
  finishQueuedRun(room,a,"failed");
  assert.equal(a.pendingRun,undefined);
  assert.equal(turn.results.b,"starting");
  assert.equal(room.roomQueue[0],turn);
  recoverQueues(room);
  finishQueuedRun(room,b,"success");
  assert.deepEqual(room.roomQueue,[next]);
  assert.ok(room.queuePaused);
});

test("room routing and inline chips agree on case, offsets and adjacent Chinese text", () => {
  const text = "😄请@luna@小舟一起问@LU CHEN，再通知@Luna";
  const route = roomRoute(bots,text);
  assert.deepEqual(names(route),["Luna","小舟","Lu Chen"]);
  assert.deepEqual(route.issues,[]);
  assert.deepEqual(botMentions(bots,text).map(m => text.slice(m.start,m.end)),
    ["@luna","@小舟","@LU CHEN","@Luna"]);
  assert.equal(mentionQuery(bots,"请@luna@小"),"小");
});

test("case collisions require an exact spelling and unknown names need confirmation", () => {
  const members = [...bots,{id:5,name:"luna"}];
  assert.deepEqual(names(roomRoute(members,"@luna看一下")),["luna"]);
  assert.deepEqual(names(roomRoute(members,"@Luna看一下")),["Luna"]);
  const route = roomRoute(members,"@LUNA@小舟，@Leo");
  assert.deepEqual(route.issues,[
    {token:"@LUNA",reason:"ambiguous"},
    {token:"@Leo",reason:"unknown"},
  ]);
  assert.deepEqual(names(route),["小舟"]);
  assert.deepEqual(botMentions(members,"@LUNA"),[]);
  const unknown = roomRoute(members,"请@不存在帮忙");
  assert.equal(unknown.issues[0].reason,"unknown");
  assert.deepEqual(names(unknown),["Milo"]);
});

test("literal examples, quotes, links and fenced code cannot direct a room turn", () => {
  const text = [
    "例子 `请@Luna帮忙` 和 [@Lu](https://example.org) 以及 \\@Milo",
    "> 引用 @Luna", "  > @Unknown", "「@Luna检查项目」", "“请@Lu帮忙”",
    "```js", "@Luna", "```", "~~~", "请@Milo", "~~~", "请@小舟分析上面的消息",
  ].join("\n");
  const route = roomRoute(bots,text);
  assert.deepEqual(names(route),["小舟"]);
  assert.deepEqual(route.issues,[]);
  for (const prefix of ["> 请@Lu","输入 `@Lu","~~~js\n@Lu","\\@Lu","a@Lu"])
    assert.equal(mentionQuery(bots,prefix),null);
  assert.equal(mentionQuery(bots,"~~~js\n@Lu\n~~~\n请@Lu"),"Lu");
});

test("multiline pasted code, quotations and links protect literal addresses", () => {
  const snippets = [
    "    @Luna\r\n    def example():\r\n        @Another",
    "\t@Luna\n\tprint('ok')",
    "“请\n@Luna\n帮忙”",
    "「示例\n请@Lu看一下」",
    "``example ` @Luna `\n@Missing``",
    "行内 `跨行示例\n@Luna`",
    "[示例\n@Luna](https://example.org)",
    "~~~~\r\n@Luna\r\n~~~\r\n@Unknown\r\n~~~~",
  ];
  for (const snippet of snippets) {
    const text = snippet + "\r\n𠀀@小舟看看";
    const route = roomRoute(bots, text);
    assert.deepEqual(names(route),["小舟"],snippet);
    assert.deepEqual(route.issues,[],snippet);
    assert.equal(route.found[0].start, text.lastIndexOf("@"));
    const end = snippet.indexOf("@") + 2;
    assert.equal(mentionQuery(bots, snippet.slice(0,end),snippet.slice(end)),null,snippet);
  }
});

test("completed mentions stop file queries without swallowing longer member or file names", () => {
  assert.equal(mentionQuery(bots,"请@Luna帮我看看"), null);
  assert.equal(mentionQuery(bots,"请@Lu"), "Lu");
  assert.equal(mentionQuery([...bots,{name:"Luna组"}],"请@Luna组"), "Luna组");
  assert.equal(mentionQuery(bots,"请@Luna.md"), "Luna.md");
  assert.equal(mentionQuery(bots,"@./Luna检查.md"), "./Luna检查.md");
  assert.equal(memberAddress(bots,bots[2],"请","test @Luna"), "@Luna ");
});

test("large adjacent mention drafts preserve every offset and deduplicate recipients", () => {
  const text = "@Luna@小舟".repeat(12500);
  const route = roomRoute(bots,text);
  assert.equal(route.found.length,25000);
  assert.equal(route.found.at(-1).end,text.length);
  assert.deepEqual(route.issues,[]);
  assert.deepEqual(names(route),["Luna","小舟"]);
});

test("emails and paths don't select a member or flag unknown recipients", () => {
  const route = roomRoute(bots,"team@Luna.dev @Luna.md @./Lu @src/@Lu @./小舟说明.md @src/demo.ts @Luna/file.js");
  assert.deepEqual(route.issues,[]);
  assert.deepEqual(route.found,[]);
  assert.deepEqual(names(route),["Milo"]);
});

test("Chinese instructions touching filenames keep their intended recipients", () => {
  for (const text of ["@Luna帮我看app.js","请@luna修复src/main.js","@Luna检查README.md"]) {
    const route = roomRoute(bots,text);
    assert.deepEqual(names(route),["Luna"]);
    assert.deepEqual(route.issues,[]);
    assert.equal(route.found[0].end,text.indexOf("@") + 5);
  }
  assert.deepEqual(names(roomRoute(bots,"请@Luna检查app.js并让@小舟看看src/main.js")),["Luna","小舟"]);
});

test("file completion qualifies matching names and prefixes before persisting plain text", () => {
  for (const [file,expected] of [
    ["Luna说明.md","./Luna说明.md "],
    ["小舟说明.md","./小舟说明.md "],
    ["luna","./luna "],
    ["README","./README "],
    ["Luna.md","Luna.md "],
  ]) {
    const reference = fileMention(bots,"",file,false);
    assert.equal(reference,expected);
    const route = roomRoute(bots,"请@Lu检查@" + reference);
    assert.deepEqual(names(route),["Lu"]);
    assert.deepEqual(route.issues,[]);
  }
  assert.equal(fileMention(bots,"","Luna",true),"Luna/");
  assert.equal(fileMention(bots,"src/","小舟说明.md",false),"src/小舟说明.md ");
});
