const messages: Record<string, [string,string]> = {
  "ai-auth-rejected": ["认证未通过，请检查供应商凭据。", "Authentication failed. Check the provider credential."],
  "ai-access-denied": ["当前凭据没有此操作权限。", "This credential does not grant access to this operation."],
  "ai-target-unavailable": ["供应商没有开放所选接口或模型。目录不可用时可手动添加。", "Endpoint or model unavailable. If discovery is unavailable, add models manually."],
  "ai-directory-unavailable": ["此协议不支持目录读取，请手动添加模型。", "Directory access is unavailable for this protocol. Add models manually."],
  "ai-rate-limited": ["供应商限流，请稍后重试。", "The provider is rate limiting requests. Try again later."],
  "ai-discovery-response-invalid": ["供应商返回的模型列表无法识别，可重试或手动添加。", "Invalid model directory response. Retry or add models manually."],
  "ai-request-failed": ["请求未完成，请检查地址与网络状态。", "Request failed. Check the address and network connection."],
  "ai-purpose-disabled": ["此用途已停用，请先检查用途分配。", "This feature is disabled. Review assignments first."],
  "stream-limit": ["供应商返回的内容超过限制。", "The provider response exceeded the size limit."],
};
export const settingsError = (code: string, en: boolean) => Object.hasOwn(messages, code) ? messages[code]?.[en ? 1 : 0] : undefined;
