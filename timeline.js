import "./timeline.css";
import {trackReadingBottom} from "./reading-position.js";
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function part(parent, name) {
  const node = document.createElement("div");
  node.className = name;
  parent.append(node);
  return node;
}

// The timeline lives outside the replaceable message nodes, so even a
// completed stream can replace the log without losing pointer capture.
export function chatTimelines(board) {
  const host = board.parentElement;
  const controls = new Map();
  function bind(group) {
    const stale = new Set(controls.keys());
    for (const chat of board.querySelectorAll(".lane > .log")) {
      const key = group + ":" + chat.id;
      stale.delete(key);
      if (!controls.has(key)) controls.set(key, timeline(host));
      controls.get(key).attach(chat);
    }
    for (const key of stale) {
      controls.get(key).destroy();
      controls.delete(key);
    }
  }
  return bind;
}

function timeline(host) {
  const rail = part(host, "morphRail"),
    track = part(rail, "morphTrack"),
    thumb = part(track, "morphThumb"),
    ticks = part(rail, "morphTicks"),
    preview = part(rail, "morphPreview"),
    wheel = part(preview, "morphWheel"),
    count = part(preview, "morphCount");
  const items = Array.from({ length: 9 }, () => part(wheel, "morphItem"));
  preview.setAttribute("aria-hidden", "true");
  rail.tabIndex = 0;
  rail.setAttribute("role", "scrollbar");
  rail.setAttribute("aria-label", "消息导航");
  rail.setAttribute("aria-valuemin", "0");
  rail.setAttribute("aria-valuemax", "100");
  let chat,
    drag = false,
    hover = false,
    amount = 0,
    frame = 0,
    last = 0,
    grab = 0,
    positions = [],
    edges = [],
    marks = [],
    data = [],
    idx = 0,
    focus = 0,
    clientY = 0,
    height = 0,
    total = 0,
    viewport = 0,
    pinned = false;
  const maxScroll = () => Math.max(0, total - viewport);
  const resize = new ResizeObserver(() => measure(true));
  const changes = new MutationObserver(() => {
    observe();
    measure(false);
  });
  function observe() {
    resize.disconnect();
    resize.observe(chat);
    resize.observe(host);
    for (const el of chat.children) resize.observe(el);
    for (const el of chat.parentElement.children)
      if (el !== chat) resize.observe(el);
  }
  function measure(keepBottom) {
    const bounds = chat.getBoundingClientRect(),
      parent = host.getBoundingClientRect();
    if (!bounds.height) return;
    rail.classList.toggle("compact", bounds.width < 860);
    const pane = chat.closest(".lanes")?.getBoundingClientRect() || parent;
    const oldTotal = total,
      oldView = viewport;
    total = chat.scrollHeight;
    viewport = chat.clientHeight;
    const bottom = Math.min(
      bounds.bottom,
      host.querySelector("#compose:not([hidden])")?.getBoundingClientRect()
        .top ?? bounds.bottom,
    );
    height = Math.max(0, bottom - bounds.top);
    rail.hidden =
      !maxScroll() ||
      height < 20 ||
      bounds.right > pane.right + 1 ||
      bounds.right < pane.left + 40;
    // A lane can be outside the horizontal viewport while its reply grows.
    // Only the navigation rail is hidden. Preserve that lane's own reading
    // position and follow output only when it was already at the bottom.
    if (
      keepBottom &&
      pinned &&
      !drag &&
      (oldTotal !== total || oldView !== viewport)
    )
      chat.scrollTop = maxScroll();
    if (rail.hidden) {
      pinned = trackReadingBottom(chat,chat.scrollTop,maxScroll());
      if (hover || drag) {
        drag = false;
        leave();
      }
      return;
    }
    Object.assign(rail.style, {
      right: parent.right - bounds.right + 6 + "px",
      top: bounds.top - parent.top + "px",
      height: height + "px",
    });
    preview.style.width =
      Math.min(500, Math.max(0, bounds.right - parent.left - 65)) + "px";
    const h = Math.min(300, height - 10);
    preview.style.height = h + "px";
    let turns = [...chat.querySelectorAll(":scope > .msg.user")];
    if (!turns.length) turns = [...chat.querySelectorAll(":scope > .msg")];
    if (!turns.length) turns = [chat];
    data = turns.map((t) => t.textContent.trim().replace(/\s+/g, " "));
    positions = turns.map(
      (t) => t.getBoundingClientRect().top - bounds.top + chat.scrollTop,
    );
    positions[0] = 0;
    edges = [0, ...positions.slice(1), total];
    if (marks.length !== data.length) {
      for (const name of ranges.keys()) highlight(name, 0, 0);
    }
    while (marks.length > data.length) marks.pop().remove();
    while (marks.length < data.length) marks.push(part(ticks, "morphTick"));
    marks.forEach((mark, i) => {
      mark.style.top = ((edges[i] + edges[i + 1]) * 50) / total + "%";
      mark.style.setProperty(
        "--segment",
        ((edges[i + 1] - edges[i]) * height) / total + 0.5 + "px",
      );
    });
    thumb.style.height = (height * viewport) / total + "px";
    if (hover || drag) move({ clientY }, drag);
    sync();
  }
  function nearest(y) {
    let lo = 0,
      hi = positions.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (positions[mid] <= y) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  // Touch only the changed ranges, even for very long histories.
  const ranges = new Map();
  function highlight(name, first, end) {
    const [oldFirst, oldEnd] = ranges.get(name) ?? [0, 0];
    for (let i = oldFirst; i < oldEnd; i++)
      if (i < first || i >= end) marks[i]?.classList.remove(name);
    for (let i = first; i < end; i++)
      if (i < oldFirst || i >= oldEnd) marks[i].classList.add(name);
    ranges.set(name, [first, end]);
  }
  function sync() {
    if (!total) return;
    const a = clamp(chat.scrollTop, 0, maxScroll());
    pinned = trackReadingBottom(chat,a,maxScroll());
    thumb.style.transform = "translateY(" + (a * height) / total + "px)";
    rail.setAttribute(
      "aria-valuenow",
      Math.round((a / Math.max(1, maxScroll())) * 100),
    );
    if (hover || drag || amount) {
      const bottom = a + viewport;
      const lastVisible = nearest(bottom);
      highlight(
        "visible",
        nearest(a),
        lastVisible + Number(edges[lastVisible] < bottom),
      );
    }
  }
  function paint() {
    highlight("selected", idx, idx + 1);
    highlight(
      "near",
      Math.max(0, Math.floor(focus - 3) + 1),
      Math.min(data.length, Math.ceil(focus + 3)),
    );
    items.forEach((item, k) => {
      const i = k + idx - 4,
        d = i - focus;
      if (item.textContent !== (data[i] ?? ""))
        item.textContent = data[i] ?? "";
      item.style.transform =
        "translateY(" +
        d * 48 +
        "px) scale(" +
        Math.max(0.85, 1 - Math.abs(d) * 0.025) +
        ")";
      item.style.opacity = Math.max(0, 1 - Math.abs(d) * 0.23);
      item.classList.toggle("current", i === idx);
    });
    count.textContent = idx + 1 + " / " + data.length;
  }
  function animate(now) {
    let target = hover || drag ? 1 : 0;
    let dt = last ? Math.min(32, now - last) : 16;
    last = now;
    amount = reduced.matches
      ? target
      : amount + (target - amount) * Math.min(1, dt / 32);
    if (Math.abs(target - amount) < 0.015) amount = target;
    rail.style.setProperty("--open", amount);
    if (amount !== target) {
      frame = requestAnimationFrame(animate);
    } else {
      frame = 0;
      last = 0;
      if (!target) {
        rail.classList.remove("expanded");
        sync();
      }
    }
  }
  function morph() {
    if (!frame) {
      last = 0;
      frame = requestAnimationFrame(animate);
    }
  }
  function pointer(e) {
    let r = rail.getBoundingClientRect();
    return clamp((e.clientY - r.top) / r.height, 0, 1);
  }
  function move(e, commit) {
    clientY = e.clientY;
    const rect = rail.getBoundingClientRect();
    const previewHeight = Math.min(300, height - 10);
    const y = clamp((clientY - rect.top) / rect.height, 0, 1) * total;
    if (commit) {
      chat.scrollTop = clamp(y - grab, 0, maxScroll());
      sync();
    }
    idx = nearest(y);
    focus =
      idx +
      clamp((y - edges[idx]) / Math.max(1, edges[idx + 1] - edges[idx]), 0, 1) -
      0.5;
    focus = clamp(focus, 0, data.length - 1);
    paint();
    preview.style.top =
      clamp(
        clientY - rect.top - previewHeight / 2,
        5,
        height - previewHeight - 5,
      ) + "px";
  }
  function enter(e) {
    hover = true;
    rail.classList.add("expanded");
    sync();
    preview.classList.add("show");
    move(e, false);
    morph();
  }
  function leave() {
    hover = false;
    if (!drag) {
      preview.classList.remove("show");
      morph();
    }
  }
  rail.onpointerenter = enter;
  rail.onpointermove = (e) => {
    if (hover || drag) move(e, drag);
  };
  rail.onpointerdown = (e) => {
    if (e.button !== 0 || drag) return;
    e.preventDefault();
    hover = true;
    drag = true;
    rail.classList.add("expanded");
    sync();
    preview.classList.add("show");
    let y = pointer(e) * chat.scrollHeight;
    grab =
      y >= chat.scrollTop && y <= chat.scrollTop + chat.clientHeight
        ? y - chat.scrollTop
        : chat.clientHeight / 2;
    rail.setPointerCapture(e.pointerId);
    move(e, true);
    morph();
  };
  rail.onpointerup = (e) => {
    if (!drag) return;
    move(e, true);
    drag = false;
    let r = rail.getBoundingClientRect();
    hover =
      e.clientX >= r.left &&
      e.clientX <= r.right &&
      e.clientY >= r.top &&
      e.clientY <= r.bottom &&
      e.pointerType !== "touch";
    if (rail.hasPointerCapture(e.pointerId))
      rail.releasePointerCapture(e.pointerId);
    if (!hover) leave();
  };
  rail.onpointerleave = leave;
  rail.onpointercancel = () => {
    drag = false;
    leave();
  };
  rail.onlostpointercapture = () => {
    if (drag) {
      drag = false;
      leave();
    }
  };
  rail.onkeydown = (e) => {
    if (
      ["ArrowDown", "ArrowUp", "Home", "End", "PageDown", "PageUp"].includes(
        e.key,
      )
    ) {
      e.preventDefault();
      let n = nearest(chat.scrollTop);
      chat.scrollTop =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? maxScroll()
            : e.key === "PageDown"
              ? chat.scrollTop + chat.clientHeight
              : e.key === "PageUp"
                ? chat.scrollTop - chat.clientHeight
                : positions[
                    clamp(
                      n + (e.key === "ArrowDown" ? 1 : -1),
                      0,
                      data.length - 1,
                    )
                  ];
      sync();
    }
  };
  rail.setAttribute("aria-orientation", "vertical");
  rail.onwheel = (e) => {
    e.preventDefault();
    chat.scrollTop +=
      e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport : 1);
    sync();
  };
  function detach() {
    changes.disconnect();
    resize.disconnect();
    chat?.removeEventListener("scroll", sync);
    chat?.closest(".lanes")?.removeEventListener("scroll", reposition);
  }
  function reposition() {
    measure(true);
  }
  return {
    attach(log) {
      detach();
      chat = log;
      rail.setAttribute("aria-controls", chat.id);
      chat.addEventListener("scroll", sync, { passive: true });
      chat
        .closest(".lanes")
        ?.addEventListener("scroll", reposition, { passive: true });
      changes.observe(chat, { childList: true });
      observe();
      measure(false);
    },
    destroy() {
      detach();
      drag = false;
      cancelAnimationFrame(frame);
      rail.remove();
    },
  };
}
