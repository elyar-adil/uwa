// A deterministic stdio peer, run only in disposable workspaces by the
// extension tests. No network, model or installed MCP software is involved.
const readline = require("node:readline");
const fs = require("node:fs");
const mode = process.argv[2] || "normal";
const input = readline.createInterface({input:process.stdin});
let ready = false, pong = false, version;
const message = packet => JSON.stringify({jsonrpc:"2.0", ...packet}) + "\r\n";
const send = packet => process.stdout.write(message(packet));
const tool = (name, description) => ({
  name, description,
  inputSchema:{type:"object", properties:{text:{type:"string"}}},
});
const status = file => fs.existsSync(file);
function serve({method,id,params,result}) {
  if (method === "notifications/cancelled") {
    fs.appendFileSync("cancelled.log",String(params.requestId));
    return;
  }
  if (method === "initialize") {
    if (mode === "invalid") return process.stdout.write("not JSON\n");
    if (mode === "huge") return process.stdout.write("x".repeat(2200000));
    if (mode === "exit") return process.exit(3);
    if (mode === "hang") {
      fs.writeFileSync("waiting","1");
      return;
    }
    if (mode === "wrong-id") return send({id:id+1,result:{}});
    version = mode === "unknown" ? "invalid-version" : params.protocolVersion;
    process.stderr.write("diagnostic only\n");
    // A bidirectional ping intentionally uses the same ID as initialize.
    send({id,method:"ping"});
    send({id,result:{protocolVersion:version,capabilities:mode === "no-tools" ? {} : {tools:{}},
      serverInfo:{name:"fixture",version:"1.0.0"}}});
    return;
  }
  if (!method && result) { pong = true; return; }
  if (method === "notifications/initialized") {ready = true; return;}
  if (!ready || !pong) return send({id,error:{code:-32600,message:"initialization missing"}});
  if (method === "tools/list") {
    if (mode === "repeat") return send({id,result:{tools:[],nextCursor:"repeat"}});
    if (mode === "duplicate") return send({id,result:{tools:[tool("echo"),tool("echo")]}});
    if (mode === "empty") return send({id,result:{tools:[]}});
    if (!params.cursor) {
      const title = status("different") ? "已改变" : "测试回显";
      const buffer = Buffer.from(message({id,result:{tools:[tool("echo",title)],nextCursor:"next"}}));
      const split = buffer.indexOf(Buffer.from(title))+1;
      process.stdout.write(buffer.subarray(0,split));
      setTimeout(() => process.stdout.write(buffer.subarray(split)),5);
      return;
    }
    if (params.cursor !== "next") return process.exit(4);
    const finish = () => {
      send({method:"notifications/message",params:{level:"info",data:"ready"}});
      send({id,result:{tools:[tool("other","第二页工具")],nextCursor:null}});
    };
    if (status("delay")) {
      fs.writeFileSync("listing","receiving");
      setTimeout(finish,500);
    } else finish();
    return;
  }
  if (method === "tools/call") {
    const args = params.arguments;
    fs.appendFileSync("calls.log",params.name+"\n");
    if (args.exit) return process.exit(3);
    if (args.hang) return;
    if (args.reject) return send({id,error:{code:-32602,message:"private diagnostic"}});
    if (args.serverError) return send({id,error:{code:-32603,message:"private diagnostic"}});
    if (args.invalid) return send({id,result:{content:"broken"}});
    return send({id,result:{
      isError:!!args.error,
      content:[{type:"text",text:args.text || ""}],
      structuredContent:{
        root:process.cwd(), configured:process.env.FIXTURE_MCP_OPTION,
        private:Object.keys(process.env).filter(key => /^(UWA_|ELECTRON_|FIXTURE_PRIVATE|NODE_OPTIONS)/i.test(key)),
      },
    }});
  }
  send({id,error:{code:-32601,message:"Unexpected request"}});
}
input.on("line",line => serve(JSON.parse(line)));
