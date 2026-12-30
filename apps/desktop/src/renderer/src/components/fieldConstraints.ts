import { checkConstraintInput, type ConstraintOptions, type SchemaNode } from "@apitern/core/schema";
import { fieldType, type FieldType } from "./schemaTree.js";

const labels = {
  string: ["字符串","String"], integer: ["整数","Integer"], number: ["数值","Number"], boolean: ["布尔","Boolean"],
  null: ["空值","Null"], array: ["数组","Array"], object: ["对象","Object"], modelRef: ["模型引用","Model"],
  oneOf: ["单一组合","One of"], anyOf: ["任一组合","Any of"], allOf: ["全部组合","All of"],
} as const;

export const typeLabel = (type: FieldType, zh: boolean) => labels[type][zh ? 0 : 1];

const rules: Record<string, string[]> = {
  default: ["默认值","Default"], normal: ["合法值","Valid value"], minimum: ["最小合法值","First valid value"], maximum: ["最大合法值","Last valid value"],
  below: ["低于下限","Below minimum"], above: ["高于上限","Above maximum"], type: ["类型不符","Wrong type"],
  negative: ["负数","Negative"], fraction: ["小数","Fraction"], multipleOf: ["非指定倍数","Not a multiple"],
  minLength: ["短于最短长度","Too short"], maxLength: ["超出最长长度","Too long"], pattern: ["不匹配正则","Pattern mismatch"],
  empty: ["空字符串","Empty string"], enum: ["枚举值","Enum value"], outside: ["枚举外","Outside enum"],
  minItems: ["元素数量不足","Too few items"], maxItems: ["元素数量超限","Too many items"], uniqueItems: ["重复元素","Duplicate item"],
  null: ["空值","Null"], missing: ["不传","Omit"],
};
export function candidateLabel(key: string, zh: boolean) {
  if (key.startsWith("sample:")) return (zh ? "示例 " : "Example ") + key.slice(7);
  return rules[key]?.[zh ? 0 : 1] ?? (zh ? "候选值" : "Candidate");
}

function interval(min: number | undefined, max: number | undefined, zh: boolean) {
  if (min !== undefined && max !== undefined) return min + (zh ? "～" : "–") + max;
  if (min !== undefined) return "≥ " + min;
  if (max !== undefined) return "≤ " + max;
}

export function fieldRules(node: SchemaNode, zh: boolean) {
  const clauses = [];
  if (node.kind === "scalar" && ["number", "integer"].includes(node.type)) {
    const lowerOpen = node.exclusiveMinimum !== undefined && node.exclusiveMinimum >= (node.minimum ?? -Infinity);
    const upperOpen = node.exclusiveMaximum !== undefined && node.exclusiveMaximum <= (node.maximum ?? Infinity);
    if (lowerOpen) clauses.push("> " + node.exclusiveMinimum);
    clauses.push(interval(lowerOpen ? undefined : node.minimum, upperOpen ? undefined : node.maximum, zh));
    if (upperOpen) clauses.push("< " + node.exclusiveMaximum);
    if (node.multipleOf !== undefined) clauses.push((zh ? "倍数 " : "Multiple of ") + node.multipleOf);
  }
  const size = node.kind === "array" ? interval(node.minItems, node.maxItems, zh) : interval(node.minLength, node.maxLength, zh);
  if (size) clauses.push(size + (node.kind === "array" ? (zh ? " 项" : " items") : (zh ? " 字符" : " characters")));
  if (node.uniqueItems) clauses.push(zh ? "去重" : "Unique");
  if (node.pattern !== undefined) clauses.push("/" + node.pattern + "/");
  if (node.enum) clauses.push((zh ? "枚举 · " : "Enum · ") + node.enum.length);
  if (node.nullable) clauses.push(zh ? "可空" : "Nullable");
  if (node.default !== undefined) clauses.push(zh ? "有默认值" : "Default set");
  if (node.examples?.length || node.parameterExamples?.length) clauses.push(zh ? "有示例" : "Examples");
  if (node.unsupported?.length) clauses.push(zh ? "部分规则无法验证" : "Some rules unsupported");
  return clauses.filter(Boolean).join(" · ");
}

export function fieldWarning(node: SchemaNode, value: string | undefined, options: ConstraintOptions, zh: boolean) {
  if (value === undefined) return options.required ? (zh ? "缺少必填值" : "Required value missing") : "";
  const result = checkConstraintInput(node, value, options);
  if (result.valid) return "";
  const rule = result.reason;
  if (rule === "protected") return zh ? "变量解析后才能判断" : "Check after variable resolution";
  if (rule === "reference") return zh ? "无法解析模型引用" : "Model reference cannot be resolved";
  if (rule === "transport") return zh ? "请检查当前值的传输格式" : "Check the wire format";
  if (result.valid === undefined) return zh ? "当前规则无法静态判断" : "Cannot validate this value before sending";
  if (rule === "type" || rule === "kind") return (zh ? "需要" : "Expected ") + typeLabel(fieldType(node), zh);
  if (rule === "enum") return zh ? "不在枚举范围内" : "Value outside enum";
  const detail = fieldRules(node, zh);
  return (zh ? "不符合约束" : "Outside constraints") + (detail ? " · " + detail : "");
}
