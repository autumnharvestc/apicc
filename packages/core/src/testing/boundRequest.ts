import type { DeepReadonly, ProjectSnapshot } from "../assets/snapshot.js";
import type { SchemaNode } from "../contract/schemaNode.js";
import type { DataDriver, TestCase } from "../domain/common.js";

type ColumnBinding = NonNullable<Extract<DataDriver, { kind: "dataset" }>["bindings"]>[number];

// Keep the original token as the leaf value: "{{count}}" and {{count}} have different
// wire types. Quoted literals cannot spoof bare placeholders, even via JSON escapes.
function templateTree(content: string): unknown {
  const keys: Set<string>[] = [];
  const tokens = /"(?:[^"\\]|\\[\s\S])*"(\s*:)?|\{\{\s*[\w.$-]+\s*\}\}|[{}]/g;
  const normalized = content.replace(tokens, (token, colon: string | undefined) => {
    if (token === "{") { keys.push(new Set()); return token; }
    if (token === "}") { keys.pop(); return token; }
    if (colon) {
      const name = JSON.parse(token.slice(0, -colon.length)) as string;
      const names = keys.at(-1);
      if (!names || names.has(name)) throw Error("duplicate JSON field");
      names.add(name);
      return token;
    }
    if (token.startsWith('"')) JSON.parse(token); // reject malformed string literals
    return JSON.stringify(token);
  });
  return JSON.parse(normalized);
}

function matches(value: unknown, column: string): boolean {
  return typeof value === "string" && /^\{\{\s*([\w.$-]+)\s*\}\}$/.exec(value)?.[1] === column;
}

function jsonField(value: unknown, schema: DeepReadonly<SchemaNode> | undefined, path: string[], binding: ColumnBinding): boolean {
  for (const name of path) {
    if (!name || schema?.kind !== "object" || !Object.hasOwn(schema.properties, name)
      || !value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, name)) return false;
    schema = schema.properties[name];
    value = (value as Record<string, unknown>)[name];
  }
  if (schema?.kind !== "scalar" || schema.type !== binding.type || typeof value !== "string") return false;
  if (binding.type !== "string") return matches(value, binding.column);
  return value.startsWith('"') && value.endsWith('"') && matches(value.slice(1, -1), binding.column);
}

/** Check the actual override. A matching dataset alone does not establish that the
 * selected field still consumes it. Never repair a stale target during execution. */
export function hasBoundTargets(snapshot: ProjectSnapshot, testCase: DeepReadonly<TestCase>, bindings: readonly ColumnBinding[]): boolean {
  return validTargets(testCase.requestOverride, bindings, id => snapshot.context.getComponent(id));
}

/** Editors need the same template checks before saving. The host also resolves
 * component references so a renamed header cannot shadow a bound parameter. */
export function hasValidCaseBindings(
  testCase: Pick<DeepReadonly<TestCase>, "requestOverride" | "dataDriver">,
  components?: ProjectSnapshot["project"]["components"],
): boolean {
  const driver = testCase.dataDriver;
  if (!driver || !("kind" in driver) || !driver.bindings?.length) return true;
  return validTargets(testCase.requestOverride, driver.bindings, id => components?.find(item => item.id === id));
}

function validTargets(
  request: DeepReadonly<TestCase>["requestOverride"],
  bindings: readonly ColumnBinding[],
  getComponent: ProjectSnapshot["context"]["getComponent"],
): boolean {
  if (request?.protocol !== "http") return false;
  const { body } = request;
  const seen = new Set<string>();
  let root: unknown;
  for (const binding of bindings) {
    const { column, field, type } = binding;
    const dot = field.indexOf(".");
    const part = field.slice(0, dot);
    const key = field.slice(dot + 1);
    const identity = part === "headers" ? field.toLowerCase() : field;
    if (dot <= 0 || !key || seen.has(identity)) return false;
    seen.add(identity);
    if (part === "json") {
      if (body.kind !== "json") return false;
      if (root === undefined) {
        try { root = templateTree(body.content); } catch { return false; }
      }
      if (!jsonField(root, body.schema, key.split("."), binding)) return false;
      continue;
    }
    if (part === "form") {
      if (body.kind !== "urlencoded" && body.kind !== "multipart") return false;
      const fields = body.kind === "urlencoded" ? body.fields : body.entries;
      const found = fields.filter(row => row.enabled && row.name === key);
      const row = found[0];
      if (found.length !== 1 || !row || !("value" in row) || !matches(row.value, column)) return false;
      const schema = body.schema;
      if (schema && schema.kind !== "object") return false;
      const property = schema && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
      if (property ? property.kind !== "scalar" || property.type !== type : type !== "string") return false;
      continue;
    }
    if (part !== "path" && part !== "query" && part !== "headers") return false;
    const rows = part === "path" ? request.pathParams : request[part];
    // A disabled path parameter can erase the token, and a later disabled header
    // can suppress the selected header. Count those shadows as ambiguous too.
    const found = rows.filter(row => {
      if (part === "query" && row.enabled === false) return false;
      const component = row.kind === "componentRef" ? getComponent(row.componentId) : undefined;
      const name = row.kind === "inline" ? row.name : component?.kind === "parameter" ? component.definition.name : undefined;
      return part === "headers" ? name?.toLowerCase() === key.toLowerCase() : name === key;
    });
    const row = found[0];
    if (found.length !== 1 || row?.kind !== "inline" || !row.enabled || row.schema.kind !== "scalar"
      || row.schema.type !== type || !matches(row.value, column)) return false;
    if (part === "path" && !request.path.split(/\{\{\s*[\w.$-]+\s*\}\}/).some(segment => segment.includes("{" + key + "}"))) return false;
  }
  return true;
}
