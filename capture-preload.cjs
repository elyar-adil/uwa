const {ipcRenderer:ipc,contextBridge}=require("electron");
const action=(kind,rect)=>ipc.send("capture:action",kind,rect);
contextBridge.exposeInMainWorld("capture",{
  select:()=>action("select"),
  confirm:rect=>action("confirm",rect),
  cancel:()=>action("cancel"),
  ready:()=>action("ready"),
  onReset:callback=>{ipc.on("capture:reset",()=>callback());},
});
ipc.once("capture:frame",(_event,{width,height},bytes)=>{
  try{
    const canvas=document.getElementById("screen");
    canvas.width=width;
    canvas.height=height;
    const pixels=new Uint8ClampedArray(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let i=0;i<pixels.length;i+=4){
      const b=pixels[i];
      pixels[i]=pixels[i+2];
      pixels[i+2]=b;
      pixels[i+3]=255;
    }
    canvas.getContext("2d",{alpha:false}).putImageData(new ImageData(pixels,width,height),0,0);
    window.dispatchEvent(new Event("capture-frame"));
  } catch {
    action("error");
  }
});
