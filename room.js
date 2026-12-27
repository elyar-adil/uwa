// A mention can touch Chinese prose. Latin identifiers, email addresses,
// paths and file extensions stay intact.
const separators = /[\p{Script=Han}\s，。！？、：；（）【】《》「」『』“”‘’…—,;:!?()\[\]{}]/u;
// Inspect at most one complete Unicode character, keeping DOM UTF-16 offsets.
// Testing the entire preceding draft for every @ is quadratic on pasted logs.
function boundary(text, at) {
  if (!at) return true;
  const start = at - (at > 1 && /[\uDC00-\uDFFF]/.test(text[at-1]) ? 2 : 1);
  return separators.test(text.slice(start, at));
}
const afterMention = new RegExp(`^(?:$|@|\\.(?=$|\\s)|${separators.source})`, "u");

export function canMentionAfter(bots, prefix) {
  return boundary(prefix,prefix.length) || botMentions(bots,prefix).at(-1)?.end === prefix.length;
}

// The same boundaries govern avatar clicks and typed mentions. A separator
// matters only for a Latin word, a path or a longer member name at the caret.
export function memberAddress(bots, bot, prefix, suffix) {
  const left = canMentionAfter(bots,prefix) ? "" : " ";
  const address = "@" + bot.name;
  const first = botMentions(bots,address + suffix)[0];
  const right = first?.start === 0 && first.bot === bot ? "" : " ";
  return left + address + right;
}

const mask = s => " ".repeat(s.length);

// Markdown code spans close only with an equally long backtick run. Index
// the next run of each size once, including spans crossing a soft line break.
function maskInlineCode(text) {
  if (!text.includes("`")) return text;
  const runs = [...text.matchAll(/`+/g)];
  const next = new Map(), close = [];
  for (let i = runs.length - 1; i >= 0; i--) {
    const size = runs[i][0].length;
    close[i] = next.get(size);
    next.set(size, i);
  }
  const parts = [];
  let cursor = 0;
  for (let i = 0; i < runs.length; i++) {
    const start = runs[i].index;
    if (start < cursor) continue;
    parts.push(text.slice(cursor, start));
    if (close[i] !== undefined) {
      i = close[i];
      cursor = runs[i].index + runs[i][0].length;
    } else {
      // Don't offer completions inside an unfinished inline code example.
      const end = text.indexOf("\n", start);
      cursor = end < 0 ? text.length : end;
    }
    parts.push(" ".repeat(cursor - start));
  }
  return parts.join("") + text.slice(cursor);
}

// Preserve UTF-16 offsets so the editor, message renderer and dispatch agree.
// Only a bare name in Chinese quotation marks is treated as a direct address.
function prose(bots, text) {
  let fence;
  const lines = text.split("\n").map(line => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence) && line.trim() === marker) fence = null;
      return mask(line);
    }
    if (marker) {
      fence = marker;
      return mask(line);
    }
    if (/^(?:\s*>| {4}| {0,3}\t)/.test(line)) return mask(line);
    return line;
  }).join("\n");
  return maskInlineCode(lines)
    .replace(/\\@|\[[^\[\]]*\]\([^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)/g, mask)
    .replace(/「[^「」]*」|『[^『』]*』|“[^“”]*”|‘[^‘’]*’|"[^"]*"|'[^'\n]*'/g, quote =>
      /^[「『“‘]@/.test(quote) && bots.some(b => b.name.toLowerCase() === quote.slice(2,-1).toLowerCase())
        ? quote : mask(quote));
}

export function mentionQuery(bots, prefix, suffix = "") {
  const at = prefix.lastIndexOf("@");
  if (at < 0) return null;
  const query = prefix.slice(at + 1);
  if (/\s/u.test(query) || prose(bots,prefix + suffix)[at] !== "@") return null;
  if (!canMentionAfter(bots,prefix.slice(0,at))) return null;
  // Once an address has been followed by prose, typing more prose shouldn't
  // start a directory lookup on every input. Keep prefixes of longer names.
  const folded = query.toLowerCase();
  if (bots.some(b => query.length > b.name.length &&
      query.slice(0,b.name.length).toLowerCase() === b.name.toLowerCase() &&
      afterMention.test(query.slice(b.name.length))) &&
      !bots.some(b => b.name.toLowerCase().startsWith(folded))) return null;
  return query;
}

export function roomRoute(bots, text) {
  const found = [], issues = [];
  const candidates = [...bots].sort((a,b) => b.name.length - a.name.length);
  const source = text.includes("@") ? prose(bots,text) : "";
  let previousEnd = -1;
  for (const {index:start} of source.matchAll(/@/g)) {
    if (start < previousEnd) continue;
    if (previousEnd !== start && !boundary(source,start)) continue;
    const rest = source.slice(start + 1);
    const token = /^[^\s@，。！？、：；（）【】《》「」『』“”‘’…—,;:!?()\[\]{}]*/u.exec(rest)[0];
    let matches = [];
    for (const bot of candidates) {
      if (matches.length && bot.name.length < matches[0].name.length) break;
      if (rest.slice(0,bot.name.length).toLowerCase() !== bot.name.toLowerCase() ||
          !afterMention.test(rest.slice(bot.name.length))) continue;
      matches.push(bot);
    }
    // Don't swallow "请@Luna检查app.js" as a file. The picker qualifies
    // ambiguous filenames with ./, and a dot or slash immediately after
    // the name already prevents a match.
    if (!matches.length && /[\\/]|\.[\p{L}\p{N}_-]/u.test(token)) continue;
    const exact = matches.filter(b => rest.startsWith(b.name));
    if (exact.length) matches = exact;
    const end = start + 1 + (matches[0]?.name.length ?? token.length);
    if (matches.length === 1) found.push({bot:matches[0],start,end});
    else if (token) issues.push({token:text.slice(start,end),reason:matches.length ? "ambiguous" : "unknown"});
    previousEnd = end;
  }
  const recipients = [...new Set(found.map(m => m.bot))];
  return {found, issues, recipients:recipients.length ? recipients : bots.slice(0,1)};
}

export function botMentions(bots, text) {
  return roomRoute(bots,text).found;
}

// Keep the plain-text draft unambiguous even after reopening the conversation.
// A picked "Luna说明.md" would otherwise read as @Luna followed by Chinese text.
export function fileMention(bots, base, file, isDir) {
  const path = base + file + (isDir ? "/" : " ");
  if (base) return path;
  const { found, issues } = roomRoute(bots, "@" + path);
  return found.length || issues.length ? "./" + path : path;
}

export function roomRecipients(bots, text) {
  return roomRoute(bots,text).recipients;
}
