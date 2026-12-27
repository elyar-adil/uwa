// Reading state is strictly renderer-local and bounded. Store only element
// identities and geometry, never message text or workspace/session content.
const PINNED_DISTANCE = 55;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const maxScroll = log => Math.max(0, log.scrollHeight - log.clientHeight);
const visible = log => log.clientHeight > 0 && log.getBoundingClientRect().height > 0;
const identity = new WeakMap();
const pinnedAt = new WeakMap();
let sequence = 0;

// A stream can grow between the last measured frame and a tab switch. The
// resize observer has not moved the reader yet. Follow only if the scroll
// position is still the same one that was measured at the bottom.
export function trackReadingBottom(log, top, limit) {
  const pinned = limit - top < PINNED_DISTANCE;
  if (pinned) pinnedAt.set(log,top);
  else pinnedAt.delete(log);
  return pinned;
}

// Existing local messages are stable objects while rendered/streamed. Do not
// derive an identity from their mutable text, timestamp, or array position.
export function localReadingId(message) {
  if (!message || typeof message !== "object") return null;
  if (!identity.has(message)) identity.set(message, String(++sequence));
  return readingId("local", identity.get(message));
}
export function readingId(kind, id, section = "") {
  return typeof id === "string" && id.length ? JSON.stringify([kind,id,section]) : null;
}
export function markReading(node, id) {
  if (id) node.dataset.readingAnchor = id;
}
function uniqueAnchor(log, id) {
  if (!id) return null;
  let found = null;
  for (const child of log.children) {
    if (child.dataset.readingAnchor !== id) continue;
    if (found) return null; // ambiguous identity: use bounded scrollTop instead
    found = child;
  }
  return found;
}
export function captureReading(log) {
  if (!visible(log)) return null; // never overwrite a visible snapshot with hidden geometry
  const limit = maxScroll(log);
  const top = clamp(log.scrollTop, 0, limit);
  if (limit - top < PINNED_DISTANCE || Math.abs(top - pinnedAt.get(log)) <= 1)
    return {pinned:true,top};
  const bounds = log.getBoundingClientRect();
  for (const child of log.children) {
    const id = child.dataset.readingAnchor;
    if (!id) continue;
    const box = child.getBoundingClientRect();
    if (box.bottom <= bounds.top || box.top >= bounds.bottom) continue;
    if (!uniqueAnchor(log,id)) break;
    return {pinned:false,top,id,offset:box.top-bounds.top};
  }
  return {pinned:false,top};
}
export function restoreReading(log, state) {
  if (!visible(log)) return;
  const max = maxScroll(log);
  if (!state || state.pinned) {
    log.scrollTop = max;
    trackReadingBottom(log,max,max);
    return;
  }
  const anchor = uniqueAnchor(log,state.id);
  const desired = anchor
    ? log.scrollTop + anchor.getBoundingClientRect().top - log.getBoundingClientRect().top - state.offset
    : state.top;
  log.scrollTop = clamp(desired,0,max);
  trackReadingBottom(log,clamp(desired,0,max),max);
}
export function createReadingPositions(limit = 256) {
  const positions = new Map();
  function remember(log) {
    const scope = log.dataset.readingScope;
    if (!scope) return;
    const state = captureReading(log);
    if (!state) return;
    positions.delete(scope);
    positions.set(scope,state);
    if (positions.size > limit) positions.delete(positions.keys().next().value);
  }
  return {
    rememberBoard(board) {
      for (const log of board.querySelectorAll(".lane > .log")) remember(log);
    },
    restore(log, project, conversation, lane) {
      // Exact tuple, no global log id, no ambiguity from delimiter characters.
      const scope = JSON.stringify([project,conversation,lane]);
      log.dataset.readingScope = scope;
      restoreReading(log,positions.get(scope));
    }
  };
}
