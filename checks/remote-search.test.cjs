const {test} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {readFileSync} = require("node:fs");
const {inflateSync} = require("node:zlib");
const {PassThrough} = require("node:stream");
const cp = require("node:child_process");

test("SSH workspace transport remains well below the Windows process command limit",()=>{
  const {command}=require("../backend.cjs");
  const p={target:"demo@fixture",root:"/a/joe's 目录",port:2250,binding:{nodeId:"fixture",base:"a".repeat(40)}};
  for(const interactive of [false,true]){
    const [,args]=command(p,interactive,["bash","-l"]);
    assert(args.join(" ").length<16000);
    assert(args.includes("-oStrictHostKeyChecking=yes"));
    const worker=args.at(-1).match(/b64decode\("([A-Za-z0-9+/=]+)"\)/);
    assert(worker);
    assert.deepEqual(inflateSync(Buffer.from(worker[1],"base64")),readFileSync(path.resolve(__dirname,"../worker.py")));
  }
});

test("replaced SSH searches cancel only their own channel and ignore old callbacks",async t=>{
  const log=[];
  t.mock.method(cp,"execFile",(bin,args,options,callback)=>{
    assert.equal(bin,"ssh");
    const item={stdin:new PassThrough(),kill(){this.killed=true;},callback};
    log.push(item);
    return item;
  });
  delete require.cache[require.resolve("../backend.cjs")];
  const {request}=require("../backend.cjs");
  const search={root:"/a",target:"sample",channel:"one",binding:{nodeId:"test"},op:"search",query:"test"};
  const first=request(search);
  const others=[{target:"other"},{root:"/b"},{channel:"two"},{binding:{nodeId:"next"}},{port:2222},{op:"save"}]
    .map(params=>request({...search,...params}));
  const second=request({...search,query:"more"});
  assert.equal(log.length,8);
  assert.equal(log[0].killed,true);
  assert(!log.slice(1).some(x=>x.killed));
  assert.deepEqual(await first,[]);
  log[0].callback(Error("old result"),"",null);
  assert.equal(await request({...search,op:"cancelSearch"}),true);
  assert.deepEqual(await second,[]);
  assert.equal(log[7].killed,true);
  const latest=request({...search,op:"fileIndex"});
  log[7].callback(null,"[]");
  await request({...search,op:"cancelSearch"});
  assert.deepEqual(await latest,{files:[],truncated:false});
  assert.equal(log[8].killed,true);
  for(const x of log.slice(1,7)) {
    assert(!x.killed);
    x.callback(null,'["ok"]');
  }
  assert.deepEqual(await Promise.all(others),others.map(()=>["ok"]));
});
