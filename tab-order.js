// Order live references without moving a tab into another workspace. Durable
// chat identities are stored separately from disposable editor/SSH/terminal tabs.
export function orderedTabs(previous,live) {
  const available=new Set(live),seen=new Set(),result=[];
  for(const tab of [...previous,...live])if(available.has(tab)&&!seen.has(tab)){seen.add(tab);result.push(tab);}
  return result;
}
export function moveTab(tabs,tab,to) {
  const from=tabs.indexOf(tab);
  if(from<0||!Number.isInteger(to)||to<0||to>=tabs.length||to===from)return false;
  tabs.splice(from,1);tabs.splice(to,0,tab);return true;
}
export function closeTargets(order, tab, action) {
  const index = order.indexOf(tab);
  if (index < 0) return [];
  if (action === "other") return order.filter(t => t !== tab);
  if (action === "right") return order.slice(index+1);
  if (action === "left") return order.slice(0,index);
  if (action === "all") return order.slice();
  return action === "current" ? [tab] : [];
}

// While the pointer stays on the strip the next tab takes exactly the
// vacated slot. Closing from the end aligns the remaining tabs to the right.
export function stickyTabs(strip) {
  let slots;
  function release(reveal = true) {
    if (!slots) return;
    slots = null;
    strip.style.removeProperty("width");
    strip.classList.remove("closing-tabs");
    for (const wrap of strip.children) {
      wrap.style.removeProperty("width");
      wrap.style.removeProperty("margin-inline-start");
    }
    if (reveal) strip.querySelector(".current")?.scrollIntoView({block:"nearest",inline:"nearest"});
  }
  function capture(index) {
    const count = strip.children.length;
    if (count < 2) return release(false);
    if (!slots) {
      const base = strip.getBoundingClientRect();
      slots = {
        index, width:base.width, scroll:strip.scrollLeft,
        left:base.x, rects:[...strip.children].map(el=>el.getBoundingClientRect()),
      };
    } else {
      const x = strip.children[index].getBoundingClientRect().right;
      slots.index = slots.rects.findIndex(rect => Math.abs(x-rect.right)<1);
      if (slots.index < 0) { release(false); capture(index); }
    }
  }
  function apply() {
    if (!slots) return false;
    const count = strip.children.length;
    if (!count || count > slots.rects.length) { release(false); return false; }
    const start = Math.max(0, slots.index + 1 - count);
    strip.classList.add("closing-tabs");
    strip.style.width = slots.width + "px";
    const first = slots.rects[start];
    for (let i = 0; i < count; i++) strip.children[i].style.width = slots.rects[start+i].width + "px";
    strip.firstElementChild.style.marginInlineStart = Math.max(0,first.x-slots.rects[0].x) + "px";
    strip.scrollLeft = slots.scroll + strip.getBoundingClientRect().left - slots.left;
    return true;
  }
  for (const event of ["pointerleave","pointercancel","dragstart","keydown","contextmenu"])
    strip.addEventListener(event, () => release());
  strip.addEventListener("wheel",()=>release(false),{passive:true});
  window.addEventListener("resize",()=>release());
  window.addEventListener("blur",()=>release());
  return {capture, apply, release};
}
export function savedChatTabs(raw,groups,restoreDraft) {
  const byId=new Map(groups.map(g=>[g.id,g])),seen=new Set(),tabs=[];
  let saved;try{saved=JSON.parse(raw||"null");}catch{return {tabs,active:null};}
  if(!Array.isArray(saved?.tabs))return {tabs,active:null};
  for(const row of saved.tabs){
    if (row?.draft && restoreDraft && !seen.has(row.id)) {
      const draft=restoreDraft(row);
      if (draft) { tabs.push({draft}); seen.add(row.id); }
      continue;
    }
    const group=byId.get(row?.id);if(!group||seen.has(group.id))continue;
    seen.add(group.id);
    const focus=(row.focus==="all"&&group.mode!=="solo"&&group.mode!=="room")||group.bots.some(b=>b.id===row.focus)?row.focus:group.bots[0]?.id;
    if(focus)tabs.push({group,focus});
  }
  return {tabs,active:tabs.some(t=>(t.group?.id||t.draft?.id)===saved.active)?saved.active:null};
}
