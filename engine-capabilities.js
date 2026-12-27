// Engine discovery, catalogues and the last execution report are different
// facts. Never treat installation or a listed model as proof of account
// access. This module has no provider/credential access and never retries.
export const accountUnknown = "账号状态未核实";
export function installStatus(row) {
  if (!row || typeof row !== "object") return "unknown";
  if (row.source === "missing" && row.path === null) return "missing";
  if (!["npm","uwa","claude","opencode","brew","manual"].includes(row.source) ||
      typeof row.path !== "string" || !row.path) return "unknown";
  return typeof row.version === "string" && row.version ? "installed" : "version-unknown";
}

export function modelStatus(current, models, state) {
  if (state === "loading") return "正在读取模型…";
  if (state === "failed") return "模型读取失败 · 账号、权限和模型可用性未确认";
  if (state !== "loaded") return "模型和账号权限尚未确认";
  if (current && !models.includes(current)) return "当前模型未列出，保留原设置 · 实际可用性未确认";
  if (!models.length) return "模型目录为空 · 不代表未登录或无权限";
  return "目录已读取 · 账号权限、额度和档位仍需引擎确认";
}

// Only a structured report from an already requested execution is evidence
// here. Free-form CLI output cannot prove a particular authentication error;
// even an explicit authentication error does not prove the user is logged out.
export function reportedFailure(raw) {
  if (typeof raw !== "string" || raw.length>16000) return "";
  let envelope;
  try { envelope=JSON.parse(raw); } catch { return ""; }
  if (!envelope || !["error","turn.failed"].includes(envelope.type)) return "";
  const error=envelope.error;
  if (!error || typeof error!=="object" || Array.isArray(error)) return "";
  const code=error.code || error.type;
  if (["invalid_api_key","authentication_error","invalid_token"].includes(code)) return "auth-rejected";
  if (["permission_error","insufficient_permissions"].includes(code)) return "permission";
  if (code==="model_not_found" ||
      (code==="invalid_request_error" && error.param==="model")) return "model";
  if (code==="invalid_request_error" &&
      ["effort","reasoning.effort","reasoning_effort","output_config.effort"].includes(error.param)) return "effort";
  if (["rate_limit_error","rate_limit_exceeded","insufficient_quota"].includes(code)) return "limits";
  if (["overloaded_error","server_error","api_error"].includes(code)) return "transient";
  return "";
}
const reasons={
  "auth-rejected":"引擎报告认证失败 · 登录状态仍需核对",
  permission:"引擎报告权限不足 · 核对当前账号和项目",
  model:"引擎报告模型无法使用 · 核对模型与访问权限",
  effort:"引擎报告推理档位不适用 · 核对所选模型和档位",
  limits:"引擎报告额度或限流问题 · 请核对额度",
  transient:"引擎报告服务错误 · 请先核对运行结果",
};
export function failureHint(reason) {
  return Object.hasOwn(reasons,reason)?reasons[reason]:"";
}
