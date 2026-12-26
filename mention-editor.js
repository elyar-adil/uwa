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
  function render() {
    const text = editor.value;
    const hits = text.includes("@") ? botMentions(candidates(),text) : [];
    const marks = [...editor.querySelectorAll("mark")];
    const trailingBreak = text.endsWith("\n");
    if (marks.length === hits.length && editor.querySelectorAll("br").length === Number(trailingBreak) &&
        marks.every((mark,i) => mark.dataset.bot === hits[i].bot.id &&
          position(mark,0) === hits[i].start && mark.textContent === "@"+hits[i].bot.name)) return;
    const saved = document.activeElement === editor && selection();
    const fragment = document.createDocumentFragment();
    let offset = 0;
    for (const {bot,start,end} of hits) {
      if (start > offset) fragment.append(text.slice(offset,start));
      const mark = document.createElement("mark");
      mark.contentEditable = "false";
      mark.className = "bot-mention";
      mark.dataset.bot = bot.id;
      badge(mark,bot);
      mark.append(text.slice(start,end));
      fragment.append(mark);
      offset = end;
    }
    if (offset < text.length) fragment.append(text.slice(offset));
    if (trailingBreak) fragment.append(document.createElement("br"));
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
  // Chromium sometimes inserts one div per pasted line, with a placeholder
  // br for an empty line. Flatten these before draft persistence or matching.
  editor.addEventListener("input", e => {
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
