import { botMentions } from "./room.js";

// The editor stores plain text. Inline, non-editable marks contribute exactly
// their @name to selections, drafts, clipboard text and provider requests.
export function installMentionEditor(editor, candidates, badge) {
  function position(node, offset) {
    if (!editor.contains(node)) return editor.textContent.length;
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.setEnd(node, offset);
    return range.toString().length;
  }
  function selection() {
    const s = window.getSelection();
    const a = position(s.anchorNode,s.anchorOffset), b = position(s.focusNode,s.focusOffset);
    return [Math.min(a,b), Math.max(a,b)];
  }
  function point(n) {
    for (const [index,node] of [...editor.childNodes].entries()) {
      const length = node.textContent.length;
      if (n <= length) {
        if (node.nodeType === Node.TEXT_NODE) return [node, Math.max(0,n)];
        return [editor, index + Number(n > 0)];
      }
      n -= length;
    }
    return [editor,editor.childNodes.length];
  }
  function select(start,end = start) {
    const range = document.createRange();
    range.setStart(...point(start));
    range.setEnd(...point(end));
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(range);
  }
  Object.defineProperties(editor, {
    value: {
      get: () => editor.textContent,
      set(value) {
        editor.textContent = value;
        if (value.endsWith("\n")) editor.append(document.createElement("br"));
        if (document.activeElement === editor) select(value.length);
      },
    },
    placeholder: {
      get: () => editor.getAttribute("aria-placeholder"),
      set: value => editor.setAttribute("aria-placeholder",value),
    },
    selectionStart: {get: () => selection()[0]},
    selectionEnd: {get: () => selection()[1]},
  });
  editor.setSelectionRange = select;
  editor.setRangeText = (text,start,end) => {
    const old = editor.value;
    editor.focus();
    editor.value = old.slice(0,start) + text + old.slice(end);
    select(start + text.length);
  };
  // Keep the native selection, composition and undo stack when chips have
  // not changed. Measuring a Range from the start for each mark was quadratic.
  function unchanged(text, hits) {
    let offset = 0, index = 0, trailingBreak = false;
    for (const node of editor.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        offset += node.length;
      } else if (node.nodeName === "MARK") {
        const hit = hits[index++];
        if (!hit || hit.start !== offset || node.dataset.bot !== String(hit.bot.id) ||
            node.title !== "@" + hit.bot.name ||
            node.textContent !== text.slice(hit.start,hit.end)) return false;
        offset = hit.end;
      } else if (node.nodeName === "BR" && node === editor.lastChild) {
        trailingBreak = true;
      } else return false;
    }
    return hits.length === index && trailingBreak === text.endsWith("\n");
  }
  function render() {
    const text = editor.value;
    const hits = text.includes("@") ? botMentions(candidates(),text) : [];
    if (unchanged(text,hits)) return;
    const saved = document.activeElement === editor && selection();
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const {bot,start,end} of hits) {
      if (start > offset) fragment.append(text.slice(offset,start));
      const mark = document.createElement("mark");
      mark.contentEditable = "false";
      mark.className = "bot-mention";
      mark.dataset.bot = bot.id;
      mark.title = "@" + bot.name;
      badge(mark,bot);
      mark.append(text.slice(start,end));
      fragment.append(mark);
      offset = end;
    }
    if (offset < text.length) fragment.append(text.slice(offset));
    if (text.endsWith("\n")) fragment.append(document.createElement("br"));
    editor.replaceChildren(fragment);
    if (saved) select(...saved);
  }
  // Native plaintext-only handles paste, undo and IME. A single newline text
  // node keeps offsets consistent on engines that insert <br> on Shift+Enter.
  editor.addEventListener("beforeinput", e => {
    if (e.isComposing || !["insertParagraph","insertLineBreak"].includes(e.inputType)) return;
    e.preventDefault();
    const [start,end] = selection();
    editor.setRangeText("\n",start,end);
    editor.dispatchEvent(new Event("input",{bubbles:true}));
  });
  // Chromium can add a placeholder DIV/BR or leave the caret before a
  // trailing newline. Keep native paste and undo when the result is correct.
  // Otherwise recover the exact plaintext from this paste, not innerText
  // (which includes layout breaks around the non-editable chips).
  let paste;
  editor.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text/plain")?.replace(/\r\n?/g,"\n");
    if (!text?.includes("\n")) return;
    const old = editor.value, [start,end] = selection();
    paste = {text:old.slice(0,start) + text + old.slice(end), caret:start + text.length};
    setTimeout(() => { paste = undefined; }, 0);
  });
  editor.addEventListener("input", e => {
    if (paste && !e.isComposing && e.inputType === "insertFromPaste") {
      const {text,caret} = paste;
      paste = undefined;
      if (editor.value !== text || editor.querySelector(":scope > div")) editor.value = text;
      select(caret);
      return;
    }
    if (e.isComposing || !editor.querySelector(":scope > div")) return;
    const s = window.getSelection();
    let text = "", caret;
    for (const [i,node] of [...editor.childNodes].entries()) {
      if (i && node.nodeName === "DIV") text += "\n";
      if (node.contains(s.focusNode))
        caret = text.length + position(s.focusNode,s.focusOffset) - position(node,0);
      text += node.textContent;
    }
    editor.value = text;
    select(caret ?? text.length);
  });
  editor.addEventListener("compositionend", () => queueMicrotask(render));
  return render;
}
