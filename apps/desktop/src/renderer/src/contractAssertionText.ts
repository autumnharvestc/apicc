import type { Assertion } from "@apicc/core";

export function responseSelection(row: Assertion, locale: string) {
  const list = row.options?.allowedResponses;
  if (row.op !== "schema" || !Array.isArray(list)) return "";
  return list.flatMap(item => {
    if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.status !== "string" || typeof item.media !== "string") return [];
    return [item.status + " · " + (item.media || (locale === "zh-CN" ? "无正文" : "No body"))];
  }).join(" / ");
}

export function inconclusive(code?: string) {
  return !!code && ["SCHEMA_UNSUPPORTED","SCHEMA_RESPONSE","SCHEMA_CONFIG","SCHEMA_REFERENCE","SCHEMA_LIMIT","REGEX_LIMIT","REGEX_CONFIG"].includes(code);
}

export function contractFailure(code: string | undefined, message: string, locale: string) {
  if (locale !== "zh-CN") return message;
  if (code === "SCHEMA_RESPONSE") return "无法唯一确定响应状态、媒体类型或对应的 JSON 结构";
  if (code === "SCHEMA_REFERENCE") return "响应引用的模型或组件不存在";
  if (code === "SCHEMA_UNSUPPORTED") return message.replace("unable to evaluate", "无法验证");
  if (code === "RESPONSE_MEDIA") return message.replace("Content-Type expected", "预期响应媒体类型为");
  if (code === "RESPONSE_STATUS") return message.replace(" expected ", "，预期 ");
  if (code === "RESPONSE_BODY") return message.includes("empty") ? "预期无正文" : "预期有 JSON 正文";
  if (code === "SCHEMA_MISMATCH") return message
    .replace("Missing required property", "缺少必填字段").replace("Value is outside enum", "取值不在枚举范围内")
    .replace("Expected unique items", "数组元素不得重复").replace("Additional property is forbidden", "不允许额外字段")
    .replace(/^Expected /, "预期类型为 ").replace(" expected ", " 预期满足 ");
  return message;
}
