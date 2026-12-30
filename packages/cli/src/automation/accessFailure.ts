import { ExecutionHttpError } from "@apitern/execution/client";

export class ProfileAccessError extends Error {
  constructor(readonly reason: "login-required" | "session-expired" | "session-changed", message: string) {
    super(message);
  }
}

const hints = {
  "login-required": "尚未登录或无法取得凭据，请先登录指定的在线配置。",
  "session-expired": "登录已过期或授权被撤销。请重新登录或取得新授权，再查询原任务，勿重复提交。",
  "session-changed": "登录身份或项目授权已变化，请重新连接并从当前项目查询原任务。",
  "forbidden": "当前权限不足，无法读取所选资料。",
  "offline": "无法连接在线服务，请检查网络并在恢复后查询原任务。",
  "service-unavailable": "在线服务暂不可用，请稍后查询原任务。",
  "not-found": "找不到当前授权范围内的资源，请重新选择项目或核对原引用。",
  "quota-exceeded": "当前请求超过服务预算或配额，请缩小选择或等待额度恢复。",
  "policy-denied": "当前操作受项目策略限制，请核对执行策略和授权。",
};
type AccessReason = keyof typeof hints;
const policyCodes = new Set(["policy_changed", "policy_denied", "script_mode_denied",
  "script_grant_missing", "script_grant_changed", "agent_not_associated"]);

function reason(error: unknown): AccessReason | undefined {
  if (error instanceof ProfileAccessError) return error.reason;
  if ((error instanceof TypeError && error.message === "fetch failed") ||
      (error instanceof Error && error.message === "execution-control-timeout")) return "offline";
  if (!(error instanceof ExecutionHttpError)) return;
  if (error.status === 401) return "session-expired";
  if (error.status === 404) return "not-found";
  if (error.status === 429 || error.status === 413) return "quota-exceeded";
  if (error.status >= 500) return "service-unavailable";
  if (policyCodes.has(error.code ?? "")) return "policy-denied";
  if (error.status === 403) return "forbidden";
}

/** Classify only control-plane failures. Never copy a response body, cause or supplier code. */
export function accessFailure(error: unknown) {
  const code = reason(error);
  return code ? {code, message: hints[code]} : undefined;
}
