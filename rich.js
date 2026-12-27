import { markViews } from "./rich-format.js";
import MarkdownIt from "markdown-it";
import math from "@vscode/markdown-it-katex";
import "katex/dist/katex.min.css";
import hljs from "highlight.js/lib/common";
import runtime from "./frame-runtime.txt?raw";
import { invoke } from "@tauri-apps/api/core";
import {
  createElement,
  Copy,
  Maximize2,
  Minimize2,
  Download,
  Code,
  Check,
} from "lucide";

export const richGuide =
  "默认使用 Markdown，可用表格、带语言的代码块、$行内公式$ 和 $$块公式$$。当可视化或交互能显著帮助理解时，在正文中插入以三个反引号加 uwa-ui 开始的独立围栏，内容是自包含的 HTML 片段，布局自行设计，可含 style、内联 SVG、canvas 和普通 script。使用 addEventListener，禁止外部依赖、网络、内联事件属性及访问父窗口；脚本直接运行。适配窄屏和深浅主题，使用 var(--fg)、var(--muted)、var(--panel)、var(--line)、var(--accent)。只用有依据的数据，来源链接放在围栏外的 Markdown 中。用户索取源代码时用普通代码块。";

const md = new MarkdownIt({ html: false, breaks: true, linkify: true }).use(
  math.default || math,
  { throwOnError: false, enableFencedBlocks: true },
);
md.disable("image");
const hash = document
  .querySelector('meta[http-equiv="Content-Security-Policy"]')
  .content.match(/'sha256-[^']+'/)[0];
function frameDocument(source, light) {
  return `<!doctype html><html class="${light ? "light" : ""}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src blob: ${hash};style-src 'unsafe-inline';img-src data:;object-src 'none';frame-src 'none';base-uri 'none';connect-src 'none';form-action 'none';worker-src 'none'"><meta name="referrer" content="no-referrer"><style>
 *{box-sizing:border-box} :root{color-scheme:dark;--fg:#edf0f4;--muted:#a6aebb;--panel:#222427;--line:#414449;--accent:#91bcff}
 :root.light{color-scheme:light;--fg:#1b2229;--muted:#636d79;--panel:#f4f6f9;--line:#dee2e8;--accent:#265eb9}
 body{margin:0;color:var(--fg);font:15px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}main{display:flow-root;padding:12px}svg,canvas,img{max-width:100%}input,button,select{font:inherit;accent-color:var(--accent)}button{cursor:pointer;color:inherit;border:1px solid var(--line);border-radius:8px;background:var(--panel);padding:5px 10px}
 </style></head><body><template>${encodeURIComponent(source)}</template><main></main><script>${runtime}</script></body></html>`;
}
function make(parent, tag, cls) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  parent.append(el);
  return el;
}
function action(parent, title, icon, click) {
  const b = make(parent, "button");
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.append(createElement(icon));
  b.onclick = async () => {
    try {
      await click(b);
    } catch {
      b.title = "操作失败，请重试";
      b.textContent = "重试";
    }
  };
  return b;
}
function copy(parent, text, title = "复制") {
  action(parent, title, Copy, async (b) => {
    await navigator.clipboard.writeText(text);
    b.replaceChildren(createElement(Check));
    setTimeout(() => b.replaceChildren(createElement(Copy)), 1300);
  });
}
async function save(file) {
  if (window.__TAURI_INTERNALS__) return invoke("export_view", { html: file });
  const a = document.createElement("a");
  a.download = "Uwa.html";
  a.href = URL.createObjectURL(new Blob([file], { type: "text/html" }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function theme(frame) {
  frame.contentWindow?.postMessage(
    { type: "uwa-theme", light: document.body.classList.contains("light") },
    "*",
  );
}
new MutationObserver(() =>
  document.querySelectorAll(".richView iframe").forEach(theme),
).observe(document.body, { attributes: true, attributeFilter: ["class"] });
window.addEventListener("message", (e) => {
  if (
    e.origin !== "null" ||
    !["uwa-size", "uwa-failure"].includes(e.data?.type)
  )
    return;
  const f = [...document.querySelectorAll(".richView iframe")].find(
    (f) => f.contentWindow === e.source,
  );
  if (!f) return;
  if (e.data.type === "uwa-failure") {
    f.parentElement.classList.add("failed");
    f.parentElement.querySelector("small").textContent =
      "交互脚本出错，已显示源码";
    f.hidden = true;
    f.nextElementSibling.hidden = false;
    return;
  }
  if (Number.isFinite(e.data.height))
    f.style.height = Math.min(960, Math.max(48, e.data.height + 2)) + "px";
});
function embed(pre, source) {
  const view = document.createElement("div");
  view.className = "richView";
  pre.replaceWith(view);
  const bar = make(view, "div", "richBar");
  make(bar, "small").textContent = "交互视图";
  const f = make(view, "iframe");
  f.title = "Bot 生成的交互视图";
  f.setAttribute("sandbox", "allow-scripts");
  f.referrerPolicy = "no-referrer";
  f.onload = () => theme(f);
  f.srcdoc = frameDocument(source, document.body.classList.contains("light"));
  pre.hidden = true;
  view.append(pre);
  action(bar, "切换源码", Code, () => {
    pre.hidden = !pre.hidden;
    f.hidden = !pre.hidden;
  });
  copy(bar, source, "复制源码");
  action(bar, "导出 HTML", Download, () => {
    const doc = document.createElement("iframe");
    doc.setAttribute("sandbox", "allow-scripts");
    doc.srcdoc = frameDocument(
      source,
      document.body.classList.contains("light"),
    );
    doc.style = "width:100%;height:100vh;border:0";
    return save(
      '<!doctype html><meta charset="utf-8"><title>Uwa</title><body style="margin:0;background:' +
        (document.body.classList.contains("light") ? "white" : "#161718") +
        '">' +
        doc.outerHTML,
    );
  });
  action(bar, "放大或还原", Maximize2, (b) => {
    const large = view.classList.toggle("enlarged");
    b.replaceChildren(createElement(large ? Minimize2 : Maximize2));
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape")
    document.querySelector(".richView.enlarged button:last-child")?.click();
});
export function renderReply(block, text, finished, questionBreak) {
  block.classList.add("markdown");
  const render=source=>{
    const tokens = md.parse(source, {});
    if (finished) markViews(tokens, source);
    return md.renderer.render(tokens, md.options, {});
  };
  if (Number.isInteger(questionBreak) && questionBreak>=0 && questionBreak<text.length) {
    block.innerHTML=render(text.slice(0,questionBreak));
    const rest=make(block,"div","question-followup");
    rest.innerHTML=render(text.slice(questionBreak+(questionBreak ? 2 : 0)));
  } else block.innerHTML=render(text);
  for (const a of block.querySelectorAll("a")) {
    const url = a.getAttribute("href");
    if (!/^https?:\/\//i.test(url)) {
      a.removeAttribute("href");
      continue;
    }
    a.title = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    if (window.__TAURI_INTERNALS__)
      a.onclick = (e) => {
        e.preventDefault();
        invoke("open_source", { url: a.href }).catch(() => {
          a.title = "无法打开来源";
        });
      };
  }
  for (const table of block.querySelectorAll("table")) {
    const wrap = document.createElement("div");
    wrap.className = "tableWrap";
    table.replaceWith(wrap);
    wrap.append(table);
  }
  for (const code of block.querySelectorAll("pre>code")) {
    const language = code.className.replace(/^language-/, "");
    const source = code.textContent;
    const pre = code.parentNode;
    if (code.dataset.embed === "true") {
      embed(pre, source);
      continue;
    }
    if (language && hljs.getLanguage(language) && source.length <= 40000)
      code.innerHTML = hljs.highlight(source, {
        language,
        ignoreIllegals: true,
      }).value;
    const bar = document.createElement("div");
    bar.className = "richBar";
    pre.prepend(bar);
    make(bar, "small").textContent = language || "代码";
    copy(bar, source, "复制代码");
  }
  if (finished) copy(make(block, "div", "replyActions"), text, "复制回答");
}
