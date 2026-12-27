const readline = require("node:readline");
const { request, launch } = require("./backend.cjs");
const { runBot } = require("./bots.cjs");
const { trackedRun } = require("./service.cjs");
const { hosts, saveHost } = require("./ssh.cjs");
const { createProject } = require("./projects.cjs");
const sessions = new Map();
let closing=false;
const send = (message) => { if(!closing) process.stdout.write(JSON.stringify(message)+"\n"); };
process.stdout.on("error",()=>{closing=true;});
function stop(key) {
  const session = sessions.get(key);
  if (!session?.trackedTask) sessions.delete(key);
  session?.kill();
}
function open(key, data) {
  const output = (value) => send({ key, value });
  const done = () => {
    sessions.delete(key);
    output(null);
  };
  try {
    if (data.bot) {
      const runner=data.target ? (q,output)=>trackedRun(q,output,runBot) : require("./daemon-client.cjs").open;
      const child = runner(data, (event) => {
        if (sessions.get(key) !== child) return;
        output(event);
        if (event.done) done();
      });
      sessions.set(key, child);
    } else {
      const terminal = launch(data, output);
      sessions.set(key, terminal);
      terminal.onData(output);
      terminal.onExit(({ exitCode }) => {
        if (sessions.get(key) !== terminal) return;
        output("\r\n[进程退出 " + exitCode + "]");
        done();
      });
    }
  } catch (error) {
    output(data.bot ? { done: true, error: error.message } : error.message);
    done();
  }
}
let mobile;
const methods = {
  request, hosts, saveHost,
  mobile: ({ method, data }) => (mobile ||= require("./mobile.cjs")).desktop(method, data),
  createProject: ({ folder, data }) => createProject(folder, data),
  open: ({ key, data }) => open(key, data),
  stop: ({ key }) => stop(key),
  resume: ({key,id,cursor})=>{
    if(sessions.has(key))throw Error("Session already exists");
    const session=require("./daemon-client.cjs").attach(id,cursor,event=>{
      if(sessions.get(key)!==session)return;
      send({key,value:event});
      if(event.done){sessions.delete(key);send({key,value:null});}
    });
    sessions.set(key,session);
  },
  input: ({ key, data }) => {
    const terminal = sessions.get(key);
    if (typeof data.input === "string") terminal?.write?.(data.input);
    else if (data.cols > 0 && data.rows > 0) terminal?.resize?.(data.cols, data.rows);
  },
};
readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  let id;
  try {
    const message = JSON.parse(line);
    id = message.id;
    if (!Object.hasOwn(methods, message.method)) throw Error("Unknown desktop operation");
    send({ id, value: (await methods[message.method](message.data)) ?? null });
  } catch (error) {
    send({ id, error: error.message });
  }
}).on("close", () => {
  closing=true;
  mobile?.shutdown();
  for (const [key,session] of sessions) {
    if(session.detach){session.detach();sessions.delete(key);} else stop(key);
  }
  const deadline=setTimeout(()=>process.exit(0),7000);
  const wait=setInterval(()=>{if(!sessions.size){clearTimeout(deadline);clearInterval(wait);process.exit(0);}},100);
});
