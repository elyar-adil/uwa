(() => {
  "use strict";
  const el=id=>document.getElementById(id);
  const api=window.capture;
  const stage=el("stage"),screen=el("screen"),region=el("selection"),shade=el("shade");
  const hint=el("hint"),size=el("dimensions"),tools=el("tools");
  const loupe=el("loupe"),zoom=el("zoom").getContext("2d",{willReadFrequently:true});
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  const mac=/Mac/.test(navigator.platform);
  el("all-key").textContent=mac?"⌘ A":"Ctrl A";
  let selection,anchor,ready=false,finished=false,frame,last;
  function point(e) {
    return {x:clamp(Math.round(e.clientX*screen.width/innerWidth),0,screen.width),
      y:clamp(Math.round(e.clientY*screen.height/innerHeight),0,screen.height)};
  }
  function position(box,x,y,margin=8) {
    box.style.left=clamp(x,margin,innerWidth-box.offsetWidth-margin)+"px";
    box.style.top=clamp(y,margin,innerHeight-box.offsetHeight-margin)+"px";
  }
  function draw(rect){
    selection=rect?.width && rect?.height ? rect : null;
    const has=!!selection;
    region.hidden=size.hidden=!has;
    hint.hidden=has || !!anchor;
    shade.hidden=has;
    tools.hidden=!has || !!anchor;
    if(!has) return;
    const x=rect.x*innerWidth/screen.width,y=rect.y*innerHeight/screen.height;
    const w=rect.width*innerWidth/screen.width,h=rect.height*innerHeight/screen.height;
    Object.assign(region.style,{left:x+"px",top:y+"px",width:w+"px",height:h+"px"});
    region.classList.toggle("small",w<32 || h<32);
    size.textContent=rect.width+" × "+rect.height+" px";
    const labelTop=y>size.offsetHeight+12 ? y-size.offsetHeight-8 :
      h>size.offsetHeight+16 ? y+8 : y+h+8;
    position(size,x+(labelTop>y && labelTop<y+h?8:0),labelTop);
    if(!tools.hidden){
      const height=tools.offsetHeight;
      let top=y+h+10;
      if(top+height>innerHeight-8) {
        top=y-height-10;
        if(top<8) top=y+h-height-10;
        else if(labelTop<y && w<tools.offsetWidth+size.offsetWidth+8)
          position(size,x,y+8);
      }
      position(tools,x+w-tools.offsetWidth,top);
    }
  }
  function translate(rect,dx,dy){
    draw({...rect,x:clamp(rect.x+dx,0,screen.width-rect.width),
      y:clamp(rect.y+dy,0,screen.height-rect.height)});
  }
  function magnify(event){
    if(!ready || finished || selection && (!anchor || anchor.mode==="move")) {
      loupe.hidden=true;
      return;
    }
    const p=point(event);
    const x=Math.min(p.x,screen.width-1),y=Math.min(p.y,screen.height-1);
    zoom.imageSmoothingEnabled=false;
    zoom.fillStyle="#111821";
    zoom.fillRect(0,0,135,81);
    zoom.drawImage(screen,x-7,y-4,15,9,0,0,135,81);
    const rgb=zoom.getImageData(67,40,1,1).data;
    const hex="#"+[...rgb.slice(0,3)].map(n=>n.toString(16).padStart(2,"0")).join("").toUpperCase();
    zoom.fillStyle="#00000025";
    for(let i=0;i<135;i+=9) zoom.fillRect(i,0,1,81);
    for(let j=0;j<81;j+=9) zoom.fillRect(0,j,135,1);
    zoom.strokeStyle="#000a";
    zoom.lineWidth=3;
    zoom.strokeRect(62.5,35.5,10,10);
    zoom.lineWidth=1;
    zoom.strokeStyle="#ffffff";
    zoom.strokeRect(62.5,35.5,10,10);
    el("color").style.backgroundColor=hex;
    el("hex").textContent=hex;
    el("coords").textContent=x+", "+y;
    loupe.hidden=false;
    const left=event.clientX+loupe.offsetWidth+23>innerWidth ? event.clientX-loupe.offsetWidth-16:event.clientX+16;
    const top=event.clientY+loupe.offsetHeight+23>innerHeight ? event.clientY-loupe.offsetHeight-16:event.clientY+16;
    position(loupe,left,top);
  }
  function move(e){
    if(!anchor || anchor.pointer!==e.pointerId) return;
    const {x,y}=point(e);
    const dx=x-anchor.x,dy=y-anchor.y;
    const {rect,mode}=anchor;
    if(mode==="move") return translate(rect,dx,dy);
    let x0=anchor.x,y0=anchor.y,x1=x,y1=y;
    if(mode!=="new"){
      x0=rect.x; y0=rect.y;
      x1=x0+rect.width; y1=y0+rect.height;
      if(mode.includes("w")) x0=clamp(x0+dx,0,x1-1);
      if(mode.includes("n")) y0=clamp(y0+dy,0,y1-1);
      if(mode.includes("e")) x1=clamp(x1+dx,x0+1,screen.width);
      if(mode.includes("s")) y1=clamp(y1+dy,y0+1,screen.height);
    }
    draw({x:Math.min(x0,x1),y:Math.min(y0,y1),width:Math.abs(x1-x0),height:Math.abs(y1-y0)});
  }
  function end(){
    if(!anchor) return;
    const pointer=anchor.pointer;
    anchor=null;
    if(stage.hasPointerCapture(pointer)) stage.releasePointerCapture(pointer);
  }
  function reset(){
    end();
    draw(null);
    loupe.hidden=true;
    stage.focus({preventScroll:true});
  }
  function full(){
    if(!ready || finished) return;
    api.select();
    end();
    draw({x:0,y:0,width:screen.width,height:screen.height});
    loupe.hidden=true;
    stage.focus({preventScroll:true});
  }
  function confirm(){
    if(!selection || anchor || finished) return;
    finished=true;
    api.confirm(selection);
  }
  function cancel(){
    if(finished) return;
    finished=true;
    api.cancel();
  }
  function stopFrame(){
    cancelAnimationFrame(frame);
    frame=null;
    last=null;
  }
  stage.onpointerdown=e=>{
    if(!ready || finished || anchor || e.button!==0) return;
    e.preventDefault();
    api.select();
    stage.focus({preventScroll:true});
    stage.setPointerCapture(e.pointerId);
    const mode=e.target.dataset.handle || (e.target===region && selection?"move":"new");
    anchor={...point(e),pointer:e.pointerId,rect:selection,mode};
    stopFrame();
    move(e);
    magnify(e);
  };
  stage.onpointermove=e=>{
    last=e;
    if(frame) return;
    frame=requestAnimationFrame(()=>{
      frame=null;
      move(last);
      magnify(last);
    });
  };
  stage.onpointerup=e=>{
    if(anchor?.pointer!==e.pointerId || e.button!==0) return;
    stopFrame();
    move(e);
    end();
    draw(selection);
    loupe.hidden=true;
  };
  stage.onlostpointercapture=e=>{
    if(anchor?.pointer!==e.pointerId) return;
    const rect=anchor.rect;
    end();
    draw(rect);
    loupe.hidden=true;
  };
  stage.onpointerleave=()=>{if(!anchor){stopFrame();loupe.hidden=true;}};
  stage.ondblclick=e=>{
    if(!selection || e.button!==0) return;
    const {x,y}=point(e);
    if(x>=selection.x && y>=selection.y && x<selection.x+selection.width && y<selection.y+selection.height)
      confirm();
  };
  window.oncontextmenu=e=>{e.preventDefault();cancel();};
  window.onkeydown=e=>{
    if(e.key==="Escape") cancel();
    else if(e.key==="Enter" && !e.target.closest("button")) confirm();
    else if((mac?e.metaKey:e.ctrlKey) && e.key.toLowerCase()==="a") full();
    else {
      if(!selection || anchor) return;
      const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
      if(!delta) return;
      const step=e.shiftKey ? 10 : 1;
      translate(selection,delta[0]*step,delta[1]*step);
    }
    e.preventDefault();
  };
  el("all").onclick=full;
  el("confirm").onclick=confirm;
  el("cancel").onclick=cancel;
  el("reset").onclick=reset;
  api.onReset(reset);
  window.addEventListener("resize",()=>draw(selection));
  window.addEventListener("capture-frame",()=>{
    ready=true;
    reset();
    document.body.dataset.ready="true";
    api.ready();
  },{once:true});
})();
