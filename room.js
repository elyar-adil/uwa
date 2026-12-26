// Match whole names, including spaces, without matching email addresses or file paths.
export function botMentions(bots, text) {
  const candidates = [...bots].sort((a, b) => b.name.length - a.name.length);
  const found = [];
  for (const match of text.matchAll(/(?:^|[\s，。！？、：；（])@/gu)) {
    const rest = text.slice(match.index + match[0].length);
    const bot = candidates.find(
      ({ name }) =>
        rest.startsWith(name) &&
        /^(?:$|[\s,，。:：!！?？、；;）])/u.test(rest.slice(name.length)),
    );
    if (bot) {
      const start = match.index + match[0].length - 1;
      found.push({bot, start, end:start + 1 + bot.name.length});
    }
  }
  return found;
}
export function roomRecipients(bots, text) {
  const found = new Set(botMentions(bots,text).map(m => m.bot));
  return found.size ? [...found] : bots.slice(0,1);
}
