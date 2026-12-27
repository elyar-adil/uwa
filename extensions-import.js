// Imports are drafts only. Do not install software, expand variables, run
// scripts, read sibling files or treat imported statements as trust settings.
const object = v => v && typeof v === "object" && !Array.isArray(v);

export async function skillDraft(source, filename = "SKILL.md") {
  const markdown = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  let body = markdown, data = {};
  if (/^---[ \t]*\n/.test(markdown)) {
    const match = markdown.match(/^---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/);
    if (!match || match[1].length > 16384) throw Error("请检查 SKILL.md 文件头的结束标记和长度");
    const { parseDocument } = await import("yaml");
    const doc = parseDocument(match[1],{schema:"core",uniqueKeys:true});
    if (doc.errors.length || doc.warnings.length) throw Error("SKILL.md 文件头的 YAML 格式有误");
    try { data = doc.toJS({maxAliasCount:0}); }
    catch { throw Error("SKILL.md 文件头不能使用 YAML 别名"); }
    if (!object(data)) throw Error("请在 SKILL.md 文件头中填写名称和说明");
    body = markdown.slice(match[0].length);
  }
  if (!body.trim() || body.length > 32768 || body.includes("\0")) throw Error("技能正文应为 1 至 32,768 个字符");
  const fallback = body.match(/^#\s+(.+)$/m)?.[1] || filename.replace(/\.md$/i,"");
  return {
    kind:"skill",
    name:typeof data.name === "string" ? data.name : fallback,
    description:typeof data.description === "string" ? data.description.trim() : "",
    body:body.trim(),
  };
}

export function serverDrafts(source) {
  let data;
  try { data = JSON.parse(source.replace(/^\uFEFF/, "")); }
  catch { throw Error("无法解析 MCP 配置，请选择 UTF-8 JSON 文件"); }
  const definitions = data?.mcpServers ?? data?.mcp?.servers ?? data?.mcp ??
    (data?.command ? {[data.name || "MCP 服务"]:data} : null);
  if (!object(definitions) || !Object.keys(definitions).length || Object.keys(definitions).length > 200)
    throw Error("请选择包含本地 command 配置的 MCP JSON 文件");
  return Object.entries(definitions).map(([name,entry]) => {
    try {
      const cmd = entry?.command, args = Array.isArray(cmd) ? cmd.slice(1) : entry?.args ?? [];
      const command = Array.isArray(cmd) ? cmd[0] : cmd;
      if (!object(entry) || !["local","stdio",undefined].includes(entry.type) || entry.url || entry.httpUrl ||
          typeof command !== "string" || !command.trim() || !Array.isArray(args) ||
          !args.every(arg => typeof arg === "string" && !/[\n\r\0]/.test(arg)))
        throw Error("仅支持本机 stdio 服务，请检查命令和启动参数");
      const input = entry.env ?? entry.environment ?? {};
      const env = Array.isArray(input) ? input : Object.keys(input);
      if ((!Array.isArray(input) && !object(input)) || !env.every(key => typeof key === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(key)))
        throw Error("环境变量名无效");
      return {
        kind:"mcp", name, command, args, env, timeout:20,
        description:typeof entry.description === "string" ? entry.description : "",
      };
    } catch (error) { return {name, error:error.message}; }
  });
}
