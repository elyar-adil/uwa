import { closeTargets } from "./tab-order.js";

export function tabMenu(event, anchor, order, tab, close, icon) {
  event.preventDefault();
  document.getElementById("tab-menu")?.remove();
  const menu = document.createElement("div");
  menu.id = "tab-menu";
  menu.setAttribute("role","menu");
  menu.setAttribute("aria-label","标签操作");
  menu.popover = "auto";
  function dismiss(restore) {
    menu.remove();
    if (restore && anchor.isConnected) anchor.focus({preventScroll:true});
  }
  for (const [action,label,glyph] of [
    ["current","关闭标签","x"], ["other","关闭其他标签","panels-top-left"],
    ["left","关闭左侧标签","panel-left-close"], ["right","关闭右侧标签","panel-right-close"],
    ["all","关闭全部标签","copy-x"],
  ]) {
    const items = closeTargets(order,tab,action);
    const button = document.createElement("button");
    button.dataset.close = action;
    button.setAttribute("role","menuitem");
    button.setAttribute("aria-label",label);
    button.disabled = !items.length;
    button.append(icon(glyph),label);
    const count = document.createElement("small");
    if (action !== "current") count.textContent = items.length || "";
    button.append(count);
    button.onclick = () => { dismiss(true); close(items); };
    menu.append(button);
  }
  const rect = anchor.getBoundingClientRect();
  const x = event.clientX || rect.left, y = event.clientY || rect.bottom;
  document.body.append(menu);
  menu.showPopover();
  menu.style.left = Math.max(6,Math.min(innerWidth-menu.offsetWidth-6,x))+"px";
  menu.style.top = Math.max(6,Math.min(innerHeight-menu.offsetHeight-6,y))+"px";
  menu.ontoggle = e => { if(e.newState === "closed") dismiss(false); };
  const options = [...menu.querySelectorAll("button:enabled")];
  options[0].focus({preventScroll:true});
  menu.onkeydown = e => {
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      dismiss(true);
      return;
    }
    if (!["ArrowDown","ArrowUp","Home","End"].includes(e.key)) return;
    e.preventDefault();
    const i = options.indexOf(document.activeElement);
    const n = e.key === "Home" ? 0 : e.key === "End" ? options.length-1 :
      (i+(e.key === "ArrowDown"?1:-1)+options.length)%options.length;
    options[n].focus();
  };
}
