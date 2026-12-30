import { toRaw } from "vue";
import type { ModelAsset, SchemaNode } from "@apitern/core/schema";

export const fieldTypes = ["string", "integer", "number", "boolean", "null", "object", "array", "modelRef", "allOf", "oneOf", "anyOf"] as const;
export type FieldType = typeof fieldTypes[number];
export type ControlDraft = { value: string; error: string };
export type Drafts = Record<string, ControlDraft>;

export interface SchemaRow {
  key: string;
  path: string;
  depth: number;
  node: SchemaNode;
  parent?: SchemaRow;
  name?: string;
  index?: number;
  expandable: boolean;
}

export const propertyKey = (scope: string, name: string) =>
  `${scope}.properties.${encodeURIComponent(name).replace(/\./g, "%2E")}`;
export const within = (key: string, scope: string) => scope === key || key.startsWith(scope + ".");
export const fieldType = (node: SchemaNode): FieldType => node.kind === "scalar" ? node.type : node.kind;
export const cloneNode = (node: SchemaNode) => structuredClone(toRaw(node));

/** Keys match the design/asset stores. Display paths are never parsed back into keys. */
export function schemaRows(root?: SchemaNode, scope = "$"): SchemaRow[] {
  const rows: SchemaRow[] = [];
  function visit(node: SchemaNode, key: string, path: string, parent?: SchemaRow, name?: string, index?: number) {
    const row = { key, path, node, parent, name, index, depth: parent ? parent.depth + 1 : 0, expandable: false };
    rows.push(row);
    const before = rows.length;
    if (node.kind === "object") {
      for (const [childName, child] of Object.entries(node.properties)) {
        const part = /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(childName) ? "." + childName : "[" + JSON.stringify(childName) + "]";
        visit(child, propertyKey(key, childName), path + part, row, childName);
      }
      if (typeof node.additionalProperties === "object") {
        visit(node.additionalProperties, key + ".additionalProperties", path + ".*", row);
      }
    } else if (node.kind === "array") {
      visit(node.items, key + ".items", path + "[]", row);
    } else if ("variants" in node) {
      node.variants.forEach((child, i) => visit(child, key + ".variants." + i, path + "<" + node.kind + " " + (i + 1) + ">", row, undefined, i));
    }
    row.expandable = rows.length > before;
  }
  if (root) visit(root, scope, "$");
  return rows;
}

/** Clone once per command and resolve by parent links, including names containing dots. */
export function resolveRow(root: SchemaNode, row: SchemaRow): SchemaNode {
  if (!row.parent) return root;
  const parent = resolveRow(root, row.parent);
  if (parent.kind === "array") return parent.items;
  if (parent.kind === "object") {
    if (row.name !== undefined && Object.hasOwn(parent.properties, row.name)) return parent.properties[row.name]!;
    if (row.name === undefined && typeof parent.additionalProperties === "object") return parent.additionalProperties;
  }
  if ("variants" in parent && row.index !== undefined) return parent.variants[row.index]!;
  throw new Error("Unknown schema path");
}

export function replaceNode(node: SchemaNode, next: SchemaNode) {
  for (const key of Object.keys(node)) Reflect.deleteProperty(node, key);
  Object.assign(node, next);
}

export function renameProperty(parent: SchemaNode, name: string, next: string) {
  if (parent.kind !== "object" || name === next) return;
  parent.properties = Object.fromEntries(Object.entries(parent.properties).map(([k,v]) => [k === name ? next : k, v]));
  parent.required = parent.required.map(k => k === name ? next : k);
}

export function changeType(node: SchemaNode, type: FieldType, modelId?: string): SchemaNode {
  if (fieldType(node) === type) return node;
  const { description, examples, default: fallback, nullable, enum: values, parameterExamples, unsupported } = node;
  const annotations = Object.fromEntries(Object.entries({
    description, examples, default: fallback, nullable, enum: values, parameterExamples, unsupported,
  }).filter(([,v]) => v !== undefined));
  const first: SchemaNode = { kind: "scalar", type: "string" };
  switch (type) {
    case "object": return { ...annotations, kind: type, properties: {}, required: [], additionalProperties: false };
    case "array": return { ...annotations, kind: type, items: first };
    case "modelRef": return { ...annotations, kind: type, modelId: modelId ?? "" };
    case "oneOf": case "anyOf": case "allOf":
      return { ...annotations, kind: type, variants: "variants" in node ? node.variants : [first] };
    case "integer": case "number":
      if (node.kind === "scalar" && (node.type === "integer" || node.type === "number")) return { ...node, type };
  }
  return { ...annotations, kind: "scalar", type };
}

export function losesRules(node: SchemaNode, next: SchemaNode) {
  return (node.kind === "modelRef" && next.kind !== "modelRef")
    || (node.kind === "object" && (Object.keys(node.properties).length > 0 || node.additionalProperties !== false || node.required.length > 0))
    || Object.keys(node).some(k => !["kind","type","properties","required","additionalProperties"].includes(k) && !Object.hasOwn(next, k));
}

/** Inspect references independently of tree expansion. Never dereference into editable rows. */
export function referenceIssues(models: ModelAsset[], ownerModelId?: string) {
  const links = new Map<string, string[]>();
  const cache = new Map<string, "missing" | "cycle" | undefined>();
  function check(id: string, seen = new Set<string>()): "missing" | "cycle" | undefined {
    if (seen.has(id) || id === ownerModelId) return "cycle";
    if (cache.has(id)) return cache.get(id);
    const model = models.find(m => m.id === id);
    if (!model) return "missing";
    if (!links.has(id)) links.set(id, schemaRows(model.schema).flatMap(({ node }) => node.kind === "modelRef" ? [node.modelId] : []));
    seen.add(id);
    let result;
    for (const child of links.get(id)!) {
      result = check(child, seen);
      if (result) break;
    }
    seen.delete(id);
    cache.set(id, result);
    return result;
  }
  return check;
}

export const bounds = {
  minimum: ["下界（含）", "Minimum"], maximum: ["上界（含）", "Maximum"],
  exclusiveMinimum: ["下界（不含）", "Exclusive minimum"], exclusiveMaximum: ["上界（不含）", "Exclusive maximum"],
  multipleOf: ["倍数", "Multiple of"], minLength: ["最短字符数", "Minimum length"], maxLength: ["最长字符数", "Maximum length"],
  minItems: ["最少元素数", "Minimum items"], maxItems: ["最多元素数", "Maximum items"],
} as const;
export type Bound = keyof typeof bounds;
export function applicableBounds(n: SchemaNode): Bound[] {
  if (n.kind === "array") return ["minItems", "maxItems"];
  if (n.kind !== "scalar") return [];
  if (n.type === "number" || n.type === "integer") return ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"];
  return n.type === "string" ? ["minLength", "maxLength"] : [];
}

export function constraintSummary(n: SchemaNode, zh: boolean) {
  const parts = [];
  for (const [key, mark] of [["minimum","≥"], ["maximum","≤"], ["exclusiveMinimum",">"], ["exclusiveMaximum","<"],
    ["multipleOf", zh ? "倍数 " : "× "], ["minLength", zh ? "字符 ≥" : "Length ≥"], ["maxLength", zh ? "字符 ≤" : "Length ≤"],
    ["minItems", zh ? "项 ≥" : "Items ≥"], ["maxItems", zh ? "项 ≤" : "Items ≤"]] as const) {
    if (n[key] !== undefined) parts.push(mark + n[key]);
  }
  if (n.enum) parts.push((zh ? "枚举 " : "Enum ") + n.enum.slice(0, 3).map(v => JSON.stringify(v)).join(", ") + (n.enum.length > 3 ? "…" : ""));
  if (n.pattern) parts.push("/" + n.pattern + "/");
  if (n.uniqueItems) parts.push(zh ? "不重复" : "Unique");
  if (n.nullable) parts.push(zh ? "可空" : "Nullable");
  if (n.default !== undefined) parts.push((zh ? "默认 " : "Default ") + JSON.stringify(n.default));
  if (n.description) parts.push(n.description);
  return parts.join(" · ");
}
