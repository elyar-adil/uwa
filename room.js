// Chinese prose can touch either side of a mention. Keep Latin identifiers,
// email addresses and file extensions intact.
const separators = /[\p{Script=Han}\s，。！？、：；（）【】《》「」『』“”‘’…—,;:!?()\[\]{}]/u;
const beforeMention = new RegExp(`(?:^|${separators.source})$`, "u");
const afterMention = new RegExp(`^(?:$|@|${separators.source})`, "u");

export function canMentionAfter(bots, prefix) {
  return beforeMention.test(prefix) || botMentions(bots,prefix).at(-1)?.end === prefix.length;
}

export function mentionQuery(bots, prefix) {
  const at = prefix.lastIndexOf("@");
  if (at < 0) return null;
  const query = prefix.slice(at + 1);
  if (/\s/u.test(query)) return null;
  if (!canMentionAfter(bots,prefix.slice(0,at))) return null;
  return query;
}

export function botMentions(bots, text) {
  const candidates = [...bots].sort((a, b) => b.name.length - a.name.length);
  const found = [];
  for (const {index:start} of text.matchAll(/@/g)) {
    if (start < (found.at(-1)?.end ?? 0)) continue;
    if (!beforeMention.test(text.slice(0,start)) && found.at(-1)?.end !== start) continue;
    const rest = text.slice(start + 1);
    const bot = candidates.find(
      ({ name }) =>
        rest.startsWith(name) &&
        afterMention.test(rest.slice(name.length)),
    );
    if (bot) {
      found.push({bot, start, end:start + 1 + bot.name.length});
    }
  }
  return found;
}
export function roomRecipients(bots, text) {
  const found = new Set(botMentions(bots,text).map(m => m.bot));
  return found.size ? [...found] : bots.slice(0,1);
}
