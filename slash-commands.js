import "./slash-commands.css";

const commands=[
  ["new","新会话","plus","保留当前草稿，另开对话","chat task 新建 聊天 任务"],
  ["model","选择模型","sliders-horizontal","切换之后消息使用的模型","models 切换 模型"],
  ["engine","切换引擎","cpu","查看当前会话可用的引擎","harness 引擎"],
  ["effort","推理强度","gauge","调整之后消息的推理强度","reason reasoning thinking 思考 推理 强度 深度"],
  ["attach","添加附件","file-plus","选择图片、视频或文件","file files image photo video 文件 图片 视频 上传 附件"],
  ["screenshot","截取屏幕","scissors-square-dashed-bottom","框选屏幕区域到草稿","shot capture 截图 截屏 屏幕"],
  ["schedule","定时任务","calendar-clock","查看计划或设置新的提醒","time cron timer reminder 日程 提醒 计划 定时"],
  ["mention","提及或引用","at-sign","选择 Bot 或引用项目文件","ref 提及 引用 成员"],
  ["skills","Skills 和 MCP","blocks","管理技能与工具权限","skill mcp tools extensions 扩展 技能 工具"],
  ["history","搜索会话","history","按消息内容定位原文","search find 历史 搜索 查找 消息 会话"],
  ["commands","命令面板","search","查找全部工作台功能","palette cmd help 帮助 功能 指令 快速打开"],
  ["clear","清空上下文","eraser","沿用当前 Bot 和模型，保留原会话","reset fresh 重置 清空 上下文"],
  ["engines","引擎管理","settings-2","检测版本、安装和更新","install update 安装 更新 管理"],
];

function node(parent,tag,cls,text) {
  const element=document.createElement(tag);
  element.className=cls;
  if(text)element.textContent=text;
  parent.append(element);
  return element;
}
function inFence(text) {
  let fence;
  for(const line of text.split("\n")) {
    const m=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
    if(!m)continue;
    if(!fence)fence=m[1];
    else if(m[1].startsWith(fence) && !m[2].trim())fence=null;
  }
  return !!fence;
}
function rank(item,query) {
  if(!query)return 0;
  if(item.id===query || item.label.toLowerCase()===query)return 4;
  if(item.id.startsWith(query) || item.label.toLowerCase().startsWith(query))return 3;
  const aliases=item.aliases.split(" ");
  if(aliases.includes(query))return 2;
  if(aliases.some(word=>word.startsWith(query)) || item.label.toLowerCase().includes(query))return 1;
  return 0;
}
// A second slash or any punctuation already exits completion. Single common
// filesystem roots also stand on their own as ordinary chat text.
const pathRoot=/^\/(?:bin|boot|dev|etc|home|lib(?:32|64)?|media|mnt|opt|proc|root|run|sbin|srv|sys|tmp|usr|var|users|volumes|applications|library|system)$/i;

export function installSlashCommands({brief,icon,context,actions,readSkills,notice,onDismiss}) {
  const composer=brief.closest("#compose"),team=composer.closest("#team");
  const menu=node(composer,"div","slash-menu");
  menu.hidden=true;
  const head=node(menu,"div","slash-head");
  const title=node(head,"div","slash-title","快捷指令");
  const keys=node(head,"div","slash-keys");
  for(const [key,label] of [["↑ ↓","选择"],["↵","确认"],["Esc","关闭"]]){
    node(keys,"kbd","",key);
    keys.append(label);
  }
  const list=node(menu,"div","slash-list");
  list.id="slash-options";
  list.setAttribute("role","listbox");
  list.setAttribute("aria-label","聊天快捷指令");
  let session,rows=[],selected=-1;
  function hide(){
    if(!session)return;
    const {slot}=session;
    session=null;
    rows=[];selected=-1;
    menu.hidden=true;
    list.replaceChildren();
    for(const attr of ["aria-controls","aria-activedescendant","aria-expanded","aria-autocomplete"])
      brief.removeAttribute(attr);
    queueMicrotask(()=>{
      if(!session && brief.dataset.context===slot)onDismiss?.();
    });
  }
  function valid(){
    return session && document.activeElement===brief && !brief.closest("[hidden]") &&
      brief.dataset.context===session.slot && context().project===session.project &&
      brief.value===session.text && brief.selectionStart===session.end && brief.selectionEnd===session.end;
  }
  function fit(){
    if(menu.hidden)return;
    const height=Math.floor(composer.getBoundingClientRect().top-team.getBoundingClientRect().top-18);
    menu.style.setProperty("--slash-room",Math.max(44,height)+"px");
    head.hidden=height<105;
  }
  const observer=new ResizeObserver(fit);
  observer.observe(composer);
  observer.observe(team);
  function choose(index,scroll=true) {
    if(!rows.length)return;
    list.children[selected]?.setAttribute("aria-selected","false");
    selected=(index+rows.length)%rows.length;
    const option=list.children[selected];
    option.setAttribute("aria-selected","true");
    brief.setAttribute("aria-activedescendant",option.id);
    if(scroll)option.scrollIntoView({block:"nearest"});
  }
  function execute(item) {
    if(!valid() || !rows.includes(item))return hide();
    const {start,end}=session;
    const run=item.skill?null:actions()[item.id];
    if(!item.skill && !run){hide();notice("当前会话已变化，请重新选择指令");return;}
    const insert=item.skill?"请按「"+item.label+"」技能处理 ":"";
    hide();
    brief.setRangeText(insert,start,end,"end");
    brief.dispatchEvent(new Event("input",{bubbles:true}));
    if(!run)return;
    try {Promise.resolve(run()).catch(notice);}catch(e){notice(e);}
  }
  function draw(keep=false) {
    if(!valid())return hide();
    const query=session.text.slice(session.start+1,session.end).toLowerCase();
    const prior=keep && rows[selected];
    rows=session.options.concat(session.skills);
    if(query)rows=rows.map(item=>({item,rank:rank(item,query)})).filter(row=>row.rank)
      .sort((a,b)=>b.rank-a.rank).map(row=>row.item);
    const scroll=list.scrollTop;
    list.replaceChildren();selected=-1;
    brief.removeAttribute("aria-activedescendant");
    menu.hidden=false;
    title.textContent=query?"匹配指令":"快捷指令";
    keys.hidden=!rows.length;
    brief.setAttribute("aria-controls",list.id);
    brief.setAttribute("aria-expanded","true");
    brief.setAttribute("aria-autocomplete","list");
    list.setAttribute("aria-busy",String(!!session.loading));
    for(const [i,item] of rows.entries()){
      const option=node(list,"button","slash-option");
      option.type="button";option.tabIndex=-1;
      option.id="slash-option-"+i;
      option.dataset.command=item.skill?"skill":item.id;
      option.setAttribute("role","option");
      option.setAttribute("aria-selected","false");
      option.title=item.label+" · "+item.description;
      option.append(icon(item.icon));
      const copy=node(option,"div","slash-copy");
      node(copy,"div","slash-label",item.label);
      node(copy,"small","slash-description",item.description);
      node(option,"div","slash-key",item.skill?"技能":"/"+item.id);
      option.onpointermove=e=>{if(e.movementX||e.movementY)choose(i,false);};
      option.onclick=e=>{
        // A document click would immediately dismiss the model picker we open.
        e.stopPropagation();
        execute(item);
      };
    }
    if(!rows.length){
      title.textContent=session.loading?"正在查找已启用的技能…":"没有匹配的快捷指令";
      node(list,"div","slash-wait","按 Esc 保留原文，再按发送快捷键。").setAttribute("role","status");
    }
    fit();
    const saved=prior?rows.indexOf(prior):-1;
    list.scrollTop=saved<0?0:scroll;
    choose(saved<0?0:saved,saved>=0);
  }
  async function skills(state) {
    try {
      const result=await readSkills(state.project);
      if(session!==state)return;
      state.skills=(result?.items||[]).filter(item=>item.kind==="skill" &&
        item.grants?.some(g=>g.botId===state.botId) && !/[\r\n@]/.test(item.name))
        .map(item=>({skill:true,id:item.name.toLowerCase(),label:item.name,icon:"book-open",
          description:item.description || "将使用此技能的请求插入草稿",aliases:"skill 技能"}));
    } catch {
      // Built-in commands remain usable while the local service is offline.
    } finally {
      if(session===state){
        state.loading=false;
        if(!state.composing && (state.skills.length || !rows.length))draw(true);
        else list.setAttribute("aria-busy","false");
      }
    }
  }
  function input(event) {
    if(session?.composing || event?.isComposing)return;
    const type=event?.inputType;
    if(event && !["insertText","insertCompositionText","deleteContentBackward","deleteContentForward"].includes(type))return hide();
    // A slash must originate from a direct text insertion. Never activate
    // from paste, drop, programmatic updates, undo, or a restored draft.
    if(!session && (type!=="insertText" || !event.data?.startsWith("/")))return;
    const text=brief.value,end=brief.selectionStart;
    if(brief.selectionEnd!==end || end<1 || (end<text.length && text[end]!=="\n"))return hide();
    const start=text.lastIndexOf("\n",end-1)+1;
    const token=text.slice(start,end);
    if(end-start>81 || !/^\/[\p{L}\p{N}\p{M}_-]*$/u.test(token) || pathRoot.test(token))return hide();
    if(session && (session.start!==start || session.slot!==brief.dataset.context))return hide();
    if(!session) {
      if(!brief.dataset.context || inFence(text.slice(0,start)))return;
      const {project,botId}=context(),enabled=actions();
      if(!project)return;
      const options=commands.filter(([id])=>enabled[id]).map(([id,label,icon,description,aliases])=>
        ({id,label,icon,description,aliases}));
      session={slot:brief.dataset.context,project,botId,start,end,text,options,skills:[],loading:!!botId};
      if(botId)void skills(session);
    }
    session.end=end;session.text=text;
    draw();
  }
  function keydown(e) {
    if(!session || menu.hidden)return false;
    if(!valid()){hide();return false;}
    if(e.key==="Escape"){e.preventDefault();e.stopPropagation();hide();return true;}
    if(e.key==="Enter" && !e.shiftKey) {
      e.preventDefault();e.stopPropagation();
      if(!rows.length)hide();
      else if(!e.metaKey && !e.ctrlKey && !e.altKey && !e.repeat && rows[selected])execute(rows[selected]);
      return true;
    }
    if(e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)return false;
    if(e.key==="Tab" || e.key==="ArrowDown" || e.key==="ArrowUp"){
      e.preventDefault();e.stopPropagation();
      if(!rows.length)hide();
      else if(e.key==="Tab"){if(!e.repeat && rows[selected])execute(rows[selected]);}
      else choose(selected+(e.key==="ArrowDown"?1:-1));
      return true;
    }
    return false;
  }
  brief.addEventListener("compositionstart",()=>{if(session)session.composing=true;});
  brief.addEventListener("compositionend",()=>{if(session)session.composing=false;});
  brief.addEventListener("blur",hide);
  brief.addEventListener("paste",hide);
  brief.addEventListener("drop",hide);
  menu.onmousedown=e=>e.preventDefault();
  document.addEventListener("selectionchange",()=>{
    if(session && !session.composing && !valid())hide();
  });
  document.addEventListener("pointerdown",e=>{
    if(!session || menu.contains(e.target) || brief.contains(e.target))return;
    if(e.target.closest("#dispatch"))e.preventDefault();
    else hide();
  },true);
  const changes=new MutationObserver(()=>{
    if(session && (brief.dataset.context!==session.slot || brief.closest("[hidden]")))hide();
  });
  for(const el of [brief,composer,team])changes.observe(el,{attributes:true,attributeFilter:["hidden","data-context"]});
  return {
    input,keydown,hide,
    get open(){return !!session && !menu.hidden;},
    get draftText(){
      if(!session || brief.dataset.context!==session.slot)return brief.value;
      return session.text.slice(0,session.start)+session.text.slice(session.end);
    }
  };
}
