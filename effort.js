const levels={
  codex:["low","medium","high","xhigh"],
  claude:["low","medium","high","xhigh","max"],
  opencode:["low","medium","high","xhigh"],
};

// Codex 0.180 bundled catalogue. Keep older/custom models on their base
// levels, and re-check the queued model rather than today's picker value.
const extended=[...levels.codex,"max","ultra"];
export function effortLevels(engine,model=""){
  if(engine==="codex"){
    if(/^gpt-6(?:\.2|\.3)?-astra$/.test(model))return extended;
    if(/^gpt-6(?:\.1|\.2)?-sol$/.test(model))return extended;
    if(model==="gpt-6-luna")return extended.slice(0,-1);
  }
  return Object.hasOwn(levels,engine)?levels[engine]:[];
}
export const effortLabel=value=>({low:"低",medium:"中",high:"高",xhigh:"特高",max:"最高",ultra:"超强"})[value] || "默认";

export function effortHint(engine,model) {
  if(engine!=="opencode")return "";
  if(!model?.trim())return "先选模型";
  if(model.includes("#"))return "模型已指定变体";
  if(!/^[\w.-]+\/[^\s#\0]+$/.test(model))return "先选模型";
  return "";
}

// Draft metadata and IndexedDB records can outlive the engine that wrote
// them. Only emit an effort supported by the actual engine and model.
export function resolveEffort(engine,model,value) {
  return effortLevels(engine,model).includes(value) && !effortHint(engine,model) ? value : "";
}
export function memberEffort({agent,model,efforts}) {
  return resolveEffort(agent,model,efforts?.[agent]);
}
export function effortMap(values) {
  return Object.fromEntries(Object.keys(levels).filter(key=>(key==="codex"?extended:levels[key]).includes(values?.[key]))
    .map(key=>[key,values[key]]));
}
