import { autoUpdate, computePosition, flip, offset, shift, size } from "@floating-ui/dom";
import { effortHint, effortLabel, effortLevels, effortMap, resolveEffort } from "./effort.js";
import "./effort.css";

const notes={
  "":"由当前引擎和模型决定",
  low:"适合简单修改和快速问答",
  medium:"兼顾响应速度与推理深度",
  high:"适合复杂调试和代码审查",
  xhigh:"适合多步分析，耗时可能更长",
  max:"最大推理投入，适合高难度任务",
  ultra:"最高推理强度，Codex 可自动分派子任务",
};
function add(parent,tag,cls,text) {
  const el=document.createElement(tag);
  if(cls)el.className=cls;
  if(text)el.textContent=text;
  parent.append(el);
  return el;
}
function meter(node,level,count) {
  const bars=add(node,"span","effort-meter");
  bars.setAttribute("aria-hidden","true");
  for(let i=1;i<=count;i++)add(bars,"i",i<=level?"filled":"").style.height=3+Math.round(11*i/count)+"px";
}

export function effortControl(slot,{owner,engine,model,change,icon}) {
  slot.replaceChildren();
  let levels=effortLevels(engine,model.value);
  slot.hidden=!levels.length;
  if(slot.hidden)return;
  const trigger=add(slot,"button","effort-trigger");
  trigger.type="button";
  trigger.setAttribute("aria-haspopup","dialog");
  trigger.setAttribute("aria-expanded","false");
  let popup;
  function refresh() {
    levels=effortLevels(engine,model.value);
    const hint=effortHint(engine,model.value);
    const stored=owner.efforts?.[engine];
    const value=resolveEffort(engine,model.value,stored);
    const unavailable=stored && !value;
    trigger.replaceChildren();
    trigger.dataset.effort=value;
    if(value)meter(trigger,levels.indexOf(value)+1,levels.length);
    else trigger.append(icon("gauge"));
    add(trigger,"span","",hint || (value?effortLabel(value):unavailable?"默认档":"推理强度"));
    trigger.append(icon("chevron-down"));
    trigger.title=hint ? hint+(unavailable?"；原选择 "+effortLabel(stored)+" 已保留":"") : (unavailable?"已保留"+effortLabel(stored)+"档，当前模型的 Uwa 适配不支持该档；此时使用默认档。":"推理强度 · "+effortLabel(value)+" · 账号权限未确认");
    trigger.setAttribute("aria-label","推理强度 · "+(hint || effortLabel(value))+(unavailable?"；原选择已保留，当前模型不适用":""));
    trigger.disabled=!!hint;
  }
  refresh();
  trigger.onclick=()=>{
    if(trigger.disabled || !trigger.isConnected || popup?.open)return;
    const d=popup=add(document.body,"dialog","effort-menu");
    const head=add(d,"div","effort-heading","推理强度");
    add(head,"small","",engine==="claude"?"Claude Code":engine==="codex"?"Codex":"OpenCode");
    d.setAttribute("aria-label","选择推理强度");
    const options=["",...levels];
    const value=trigger.dataset.effort;
    const buttons=options.map((choice,i)=>{
      const button=add(d,"button","effort-option");
      button.type="button";
      button.dataset.effort=choice;
      button.setAttribute("aria-pressed",String(choice===value));
      if(choice)meter(button,i,levels.length);
      else button.append(icon("gauge"));
      const copy=add(button,"span","effort-copy");
      const name=add(copy,"span","effort-name",effortLabel(choice));
      if(choice)add(name,"code","",choice);
      add(copy,"small","",notes[choice]);
      if(choice===value)button.append(icon("check"));
      button.onclick=()=>{
        if(!trigger.isConnected || trigger.disabled || !d.open)return d.close();
        owner.efforts=effortMap({...owner.efforts,[engine]:choice});
        refresh();
        d.close();
        change();
      };
      return button;
    });
    const stored=owner.efforts?.[engine];
    add(d,"div","effort-note",stored&&!value?"原选择 "+effortLabel(stored)+" 已保留；当前模型使用默认档。选择新档位仅影响新消息。":"仅影响新消息。实际可用档位取决于引擎、模型和账号权限。");
    d.onpointerdown=e=>{
      const r=d.getBoundingClientRect();
      if(e.target===d && (e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom))d.close();
    };
    d.onkeydown=e=>{
      if(e.isComposing || e.metaKey || e.altKey || e.ctrlKey)return;
      const index=buttons.indexOf(document.activeElement);
      const target={ArrowUp:index-1,ArrowDown:index+1,Home:0,End:buttons.length-1}[e.key];
      if(target===undefined)return;
      e.preventDefault();e.stopPropagation();
      buttons[(target+buttons.length)%buttons.length].focus();
    };
    trigger.setAttribute("aria-expanded","true");
    d.showModal();
    buttons[options.indexOf(value)].focus({preventScroll:true});
    const stop=autoUpdate(trigger,d,async()=>{
      if(!trigger.isConnected)return d.close();
      const {x,y}=await computePosition(trigger,d,{strategy:"fixed",placement:"top-start",
        middleware:[offset(6),flip(),shift({padding:8}),size({padding:8,apply({availableHeight}){
          d.style.maxHeight=Math.max(0,availableHeight)+"px";
        }})]});
      Object.assign(d.style,{left:x+"px",top:y+"px"});
    });
    const observer=new MutationObserver(()=>{if(!trigger.isConnected)d.close();});
    observer.observe(document.body,{childList:true,subtree:true});
    d.onclose=()=>{
      observer.disconnect();stop();d.remove();
      trigger.setAttribute("aria-expanded","false");
    };
  };
  return refresh;
}
