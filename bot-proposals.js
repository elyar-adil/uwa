// The model supplies a suggestion, never an API operation or an authorization.
export const proposalGuide = [
  "用户明确要求创建 Bot 或调整已有 Bot 的默认引擎、模型时，给出简短说明，在末尾附一个 uwa-bot 代码块。如有 uwa-activities，放在活动代码块之前。不要直接改配置或声称已生效，用户点击卡片后才会应用。",
  "创建时根据用户需求拟定名称与具体职责。调整时 action 用 update，name 用对方的完整名称（去掉 @），省略 role。agent 可选 codex、claude、gemini、opencode，model 用 CLI 模型 ID 或空字符串表示默认。",
  '```uwa-bot\n{"action":"create","name":"小舟","role":"负责检查文稿，给出修改建议","agent":"codex","model":""}\n```',
].join("\n");

export function readProposal(text, profiles) {
  const start = text.lastIndexOf("```uwa-bot");
  if (start < 0 || (start && text[start - 1] !== "\n") || text.length - start > 6000) return;
  const match = /^```uwa-bot\r?\n([\s\S]+?)\r?\n```\s*$/.exec(text.slice(start));
  if (!match) return;
  let data;
  try { data = JSON.parse(match[1]); } catch { return; }
  const valid = (v, n) => typeof v === "string" && v.length <= n && !/[\0\r\n]/.test(v);
  if (!data || !["create", "update"].includes(data.action) ||
      !valid(data.name, 100) || !data.name.trim() || data.name.includes("@") ||
      !["codex", "claude", "gemini", "opencode"].includes(data.agent) ||
      !valid(data.model ?? "", 200)) return;
  const name = data.name.trim(), agent = data.agent;
  const proposal = {name, agent, model:(data.model ?? "").trim()};
  if (data.action === "create") {
    if (typeof data.role !== "string" || !data.role.trim() || data.role.length > 3000 || data.role.includes("\0")) return;
    proposal.role = data.role.trim();
  } else {
    const matches = profiles.filter(b => !b.remote && b.name === name);
    if (matches.length !== 1) return;
    const target = matches[0];
    proposal.id = target.id;
    proposal.before = {agent:target.agent, model:target.model || ""};
    if (data.model === undefined && agent === target.agent) proposal.model = proposal.before.model;
  }
  return {body:text.slice(0,start).trimEnd(), proposal};
}
