import {
  checkConstraintInput, constraintSamples, type JsonValue, type ModelAsset, type SchemaNode,
} from "@apitern/core/schema";
import { isCredentialFieldName } from "@apitern/core/import/schema-mapping";
import { candidateLabel, fieldRules, typeLabel } from "./fieldConstraints.js";
import { fieldType } from "./schemaTree.js";

interface Span {
  start: number;
  end: number;
  children: Map<string, Span>;
  remove?: [number, number];
  protected?: boolean;
}

export interface JsonField {
  path: string;
  node?: SchemaNode;
  title: string;
  message: string;
  invalid: boolean;
  protected: boolean;
  range?: Span;
  object?: Span;
  name?: string;
  required?: boolean;
}

/** JSON.parse checks the syntax. Keep source offsets to avoid reserializing unrelated
 * business data, especially long integer identifiers, number formatting and templates. */
function offsets(text: string, zh: boolean) {
  const tokens = /"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g;
  const next = () => tokens.exec(text)!;
  function read(token: RegExpExecArray, depth: number): Span {
    if (depth > 128) throw new Error(zh ? "JSON 层级过深" : "JSON nesting limit exceeded");
    const span: Span = { start: token.index, end: tokens.lastIndex, children: new Map() };
    const object = token[0] === "{";
    if (!object && token[0] !== "[") {
      span.protected = token[0].startsWith('"') && JSON.parse(token[0]).includes("{{");
      return span;
    }
    let current = next();
    let comma: number | undefined;
    while (current[0] !== "}" && current[0] !== "]") {
      const start = current.index;
      const name: string = object ? JSON.parse(current[0]) : String(span.children.size);
      if (span.children.has(name)) throw new Error(zh ? "存在重名字段，无法安全替换" : "Duplicate field names prevent safe replacement");
      if (object) { next(); current = next(); }
      const child = read(current, depth + 1);
      span.children.set(name, child);
      if (child.protected || object && isCredentialFieldName(name)) span.protected = true;
      current = next();
      child.remove = [comma ?? start, comma === undefined && current[0] === "," ? tokens.lastIndex : child.end];
      if (current[0] === ",") { comma = current.index; current = next(); }
    }
    span.end = tokens.lastIndex;
    return span;
  }
  return read(next(), 0);
}

export function replaceJsonField(text: string, row: JsonField, value: JsonValue | undefined): string {
  const range = row.range;
  if (!range && value !== undefined && row.object && row.name !== undefined) {
    const offset = row.object.end - 1;
    const fragment = (row.object.children.size ? "," : "") + JSON.stringify(row.name) + ":" + JSON.stringify(value);
    return text.slice(0, offset) + fragment + text.slice(offset);
  }
  if (!range) return text;
  if (value === undefined) return range.remove ? text.slice(0, range.remove[0]) + text.slice(range.remove[1]) : text;
  return text.slice(0, range.start) + JSON.stringify(value) + text.slice(range.end);
}

function childPath(path: string, key: string) {
  return /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(key) ? path + "." + key : path + "[" + JSON.stringify(key) + "]";
}

function kind(value: JsonValue | undefined, zh: boolean) {
  if (value === null) return "null";
  if (value === undefined) return zh ? "缺失" : "Missing";
  if (Array.isArray(value)) return typeLabel("array", zh);
  if (typeof value === "boolean") return typeLabel("boolean", zh) + " · " + value;
  return typeLabel(typeof value === "number" ? "number" : typeof value === "string" ? "string" : "object", zh);
}

export function inspectJsonFields(text: string, schema: SchemaNode, models: ModelAsset[], zh: boolean) {
  const fields: JsonField[] = [];
  const value: JsonValue = JSON.parse(text);
  const root = offsets(text, zh);
  function visit(path: string, node: SchemaNode | undefined, value: JsonValue | undefined, range?: Span,
    name?: string, parent?: Span, required?: boolean, forbidden?: boolean, secret = false) {
    if (fields.length >= 100000) throw new Error(zh ? "字段过多，无法逐项校验" : "Too many fields for validation");
    const seen = new Set<string>();
    const original = node;
    while (node?.kind === "modelRef" && !seen.has(node.modelId)) {
      const id = node.modelId;
      seen.add(id);
      const model = models.find(item => item.id === id);
      if (!model) break;
      node = model.schema;
    }
    const title = kind(value, zh);
    const template = typeof value === "string" && value.includes("{{");
    const sensitive = secret || (name !== undefined && isCredentialFieldName(name));
    const row: JsonField = { path, node: original, name, object: parent, required, range, title, protected: sensitive || !!range?.protected, invalid: false, message: "" };
    fields.push(row);
    if (forbidden) {
      row.invalid = true;
      row.message = zh ? "不允许额外属性" : "Additional property not allowed";
    } else if (template) row.message = zh ? "变量解析后校验" : "Check after variable resolution";
    else if (value === undefined) {
      row.invalid = !!required;
      if (required) row.message = zh ? "缺少必填字段" : "Missing required field";
    } else if (node && original) {
      const result = checkConstraintInput(original, value, { resources: { models } });
      if (result.valid === undefined) {
        if (result.reason !== "protected" && (typeof value !== "object" || value === null || node.unsupported?.length || node.kind === "modelRef")) {
          row.message = zh ? "无法验证此字段" : "Validation unavailable";
        }
      } else if (!result.valid && (!result.path || result.path === "$" || node.kind === "array" && result.reason === "uniqueItems" && /^\$\[\d+\]$/.test(result.path) || "variants" in node)) {
        row.invalid = true;
        const details = fieldRules(node, zh);
        if (result.reason === "type" || result.reason === "kind") row.message = (zh ? "预期" : "Expected ") + typeLabel(fieldType(node), zh);
        else if (result.reason === "enum") row.message = zh ? "不在枚举范围内" : "Outside enum";
        else row.message = (zh ? "不符合约束" : "Outside constraints") + (details ? " · " + details : "");
        if (result.path && result.path !== "$") row.message = path + result.path.slice(1) + " " + row.message;
      }
    }
    if (!node) return;
    const summary = fieldRules(node, zh);
    if (summary) row.title += " · " + summary;
    if (node.kind === "array" && Array.isArray(value)) {
      value.forEach((item, i) => visit(path + "[" + i + "]", node.items, item, range?.children.get(String(i)), undefined, undefined, false, false, sensitive));
    } else if (node.kind === "object" && value && typeof value === "object" && !Array.isArray(value)) {
      const names = new Set([...Object.keys(node.properties), ...node.required, ...Object.keys(value)]);
      for (const key of names) {
        const defined = Object.hasOwn(node.properties, key);
        const spec = defined ? node.properties[key] : typeof node.additionalProperties === "object" ? node.additionalProperties : undefined;
        visit(childPath(path, key), spec, Object.hasOwn(value, key) ? value[key] : undefined, range?.children.get(key), key, range,
          node.required.includes(key), !defined && node.additionalProperties === false, sensitive);
      }
    }
  }
  visit("$", schema, value, root);
  return fields;
}

function containsCredential(input: JsonValue): boolean {
  return input !== null && typeof input === "object" &&
    Object.entries(input).some(([key,value]) => isCredentialFieldName(key) || containsCredential(value));
}

export function jsonChoices(row: JsonField, models: ModelAsset[], zh: boolean) {
  if (row.protected || !row.node || row.node.unsupported?.length) return [];
  const options = { resources: { models }, required: row.required };
  const samples = constraintSamples(row.node, options);
  if (row.node.kind === "scalar" && row.node.type === "boolean") {
    for (const value of [true, false]) samples.unshift({ value, valid: true, rule: String(value) });
  }
  if (row.range?.remove && row.name !== undefined && !row.required) samples.push({ rule: "missing", valid: true });
  return samples.filter(item => item.value === undefined ? !!row.range?.remove : !containsCredential(item.value)).map(item => ({
    key: item.rule,
    label: item.rule === "true" || item.rule === "false" ? typeLabel("boolean", zh) : candidateLabel(item.rule, zh),
    value: item.value,
  }));
}
