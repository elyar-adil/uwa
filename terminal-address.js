// Inspect rendered text only. A port is a suggestion, never an instruction
// to connect. Paths, credentials, host aliases and query strings are not
// forwarded to the preview.
export function terminalPort(text) {
  let port;
  const pattern=/(?:^|[\s(\["'<>])(?:http:\/\/)?(?:localhost|127\.0\.0\.1):([1-9]\d{0,4})(?=$|[\s/?#)\]"'<>])/gi;
  for (const match of text.matchAll(pattern)) {
    const n=Number(match[1]);
    if (n<=65535) port=n;
  }
  return port;
}

// Let xterm handle ANSI escapes, cursor moves and split byte sequences.
// Completed lines are inspected once, with a trailing check for a URL
// printed without a newline. Never retain a second copy of the output.
export function observeTerminalPort(term,onPort) {
  let timer;
  function inspect(offset) {
    const b=term.buffer.active;
    if (b.type!=="normal") return;
    let i=b.baseY+b.cursorY-offset;
    let line=b.getLine(i);
    if (!line) return;
    let text=line.translateToString(true);
    for(let n=0;n<3 && line.isWrapped && i>0;n++) {
      line=b.getLine(--i);
      if (!line) break;
      text=line.translateToString(false)+text;
    }
    if (!text.includes(":")) return;
    const port=terminalPort(text);
    if(port) onPort(port);
  }
  const end=term.onLineFeed(()=>{
    const b=term.buffer.active;
    if(!b.getLine(b.baseY+b.cursorY)?.isWrapped) inspect(1);
  });
  const tail=term.onWriteParsed(()=>{
    clearTimeout(timer);
    timer=setTimeout(()=>inspect(0),200);
  });
  return ()=>{clearTimeout(timer);end.dispose();tail.dispose();};
}
