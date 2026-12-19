import { parse } from "graphql/language/parser.js";
import type { OperationDefinitionNode, TypeNode } from "graphql/language/ast.js";
import { valueFromASTUntyped } from "graphql/utilities/valueFromASTUntyped.js";
import type { JsonValue, RequestBody, SchemaNode } from "./model.js";
import { isCredentialFieldName, redactCommonCredentialText } from "../import/schemaMapping.js";
import { hasUnsafeNumber } from "../testing/constraintSamples.js";
import { firstDifference } from "../assert/schemaValue.js";

type GraphqlBody = Extract<RequestBody, { kind: "graphql" }>;
function selectedOperation(body: GraphqlBody): OperationDefinitionNode | undefined {
  if (body.query.length > 131072) return;
  try {
    const document = parse(body.query, { noLocation: true, maxTokens: 10000 });
    const choices = document.definitions.filter((definition): definition is OperationDefinitionNode =>
      definition.kind === "OperationDefinition" && (!body.operationName || definition.name?.value === body.operationName));
    return choices.length === 1 ? choices[0] : undefined;
  } catch { return; }
}

/** The empty key is reserved for a single anonymous operation. */
export function graphqlOperationKey(body: GraphqlBody): string | undefined {
  const operation = selectedOperation(body);
  return operation && (operation.name?.value ?? "");
}

export function protectedInputKey(key: string) {
  return key.includes("{{") || isCredentialFieldName(key.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));
}

/** The same object may be a current value, an operation default or a generated sample. */
export function hasProtectedInput(value: JsonValue): boolean {
  const pending = [value];
  while (pending.length) {
    const next = pending.pop()!;
    if (typeof next === "string" && (next.includes("{{") || redactCommonCredentialText(next) !== next)) return true;
    if (next && typeof next === "object") for (const [key, item] of Object.entries(next)) {
      if (protectedInputKey(key)) return true;
      pending.push(item);
    }
  }
  return false;
}

/** Reject stale constraints before planning; optional variables may have no custom rules. */
export function matchesGraphqlVariables(
  body: GraphqlBody, schema: Extract<SchemaNode, { kind: "object" }>, resolve: (node: SchemaNode) => SchemaNode | undefined,
) {
  const operation = selectedOperation(body);
  if (!operation) return false;
  function matches(type: TypeNode, original: SchemaNode): boolean {
    const node = resolve(original);
    if (!node || !!(node.nullable || original.nullable) !== (type.kind !== "NonNullType")) return false;
    const inner = type.kind === "NonNullType" ? type.type : type;
    if (inner.kind === "ListType") return node.kind === "array" && matches(inner.type, node.items);
    switch (inner.name.value) {
      case "String": return node.kind === "scalar" && node.type === "string";
      case "Int": return node.kind === "scalar" && node.type === "integer";
      case "Float": return node.kind === "scalar" && node.type === "number";
      case "Boolean": return node.kind === "scalar" && node.type === "boolean";
      case "ID": return node.kind === "anyOf" && node.variants.length === 2 &&
        ["string", "integer"].every(type => node.variants.some(v => v.kind === "scalar" && v.type === type));
      // A named input/enum/scalar is user-defined; its members are not declared by the operation.
      default: return true;
    }
  }
  const names = new Set<string>();
  for (const definition of operation.variableDefinitions ?? []) {
    const name = definition.variable.name.value;
    if (names.has(name)) return false;
    names.add(name);
    const required = definition.type.kind === "NonNullType" && !definition.defaultValue;
    if (required !== schema.required.includes(name)) return false;
    if (!Object.hasOwn(schema.properties, name)) {
      if (required) return false;
      continue;
    }
    const node = schema.properties[name];
    if (!matches(definition.type, node)) return false;
    if (definition.defaultValue) {
      const fallback = valueFromASTUntyped(definition.defaultValue) as JsonValue;
      if (!protectedInputKey(name) && !hasProtectedInput(fallback) && firstDifference(fallback, node.default)) return false;
    }
  }
  return [...Object.keys(schema.properties), ...schema.required].every(name => names.has(name));
}

export function inferGraphqlVariables(body: GraphqlBody): { schema?: SchemaNode; issues: string[] } {
  const operation = selectedOperation(body);
  if (!operation) return { issues: ["operation"] };
  const issues: string[] = [];
  let variables: Record<string, JsonValue> = {};
  if (body.variables?.trim()) {
    try {
      const parsed = JSON.parse(body.variables);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { issues: ["variables"] };
      variables = parsed;
    } catch { return { issues: ["variables"] }; }
  }
  let remaining = 512;
  const fromValue = (value: JsonValue | undefined, depth: number): SchemaNode => {
    if (depth > 12 || --remaining < 0) throw Error("limit");
    if (Array.isArray(value)) return { kind: "array", items: fromValue(value[0], depth + 1) };
    if (value && typeof value === "object") return {
      kind: "object", required: [], additionalProperties: true, properties: Object.fromEntries(
        Object.entries(value).map(([name, sample]) => [name, fromValue(sample, depth + 1)])),
    };
    const type = typeof value === "number" ? Number.isInteger(value) ? "integer" : "number" : typeof value === "boolean" ? "boolean" : "string";
    return { kind: "scalar", type };
  };
  const fromType = (type: TypeNode, sample?: JsonValue, nullable = true): SchemaNode => {
    if (type.kind === "NonNullType") return fromType(type.type, sample, false);
    const annotations = nullable ? { nullable: true } : {};
    if (type.kind === "ListType") {
      return { kind: "array", items: fromType(type.type, Array.isArray(sample) ? sample[0] : undefined), ...annotations };
    }
    switch (type.name.value) {
      case "Int": return { kind: "scalar", type: "integer", minimum: -2147483648, maximum: 2147483647, ...annotations };
      case "Float": return { kind: "scalar", type: "number", ...annotations };
      case "Boolean": return { kind: "scalar", type: "boolean", ...annotations };
      case "String": return { kind: "scalar", type: "string", ...annotations };
      case "ID": return { kind: "anyOf", variants: [{ kind: "scalar", type: "string" }, { kind: "scalar", type: "integer" }], ...annotations };
      default:
        issues.push("custom · " + type.name.value);
        return { ...fromValue(sample, 0), ...annotations };
    }
  };
  const required: string[] = [];
  const properties = new Map<string, SchemaNode>();
  try {
    for (const definition of operation.variableDefinitions ?? []) {
      const name = definition.variable.name.value;
      if (properties.has(name)) return { issues: ["duplicate · " + name] };
      const fallback = definition.defaultValue ? valueFromASTUntyped(definition.defaultValue) as JsonValue : undefined;
      const sample = Object.hasOwn(variables, name) ? variables[name] : fallback;
      const schema = fromType(definition.type, sample);
      if (fallback !== undefined) {
        if (protectedInputKey(name) || hasUnsafeNumber(fallback) || hasProtectedInput(fallback)) issues.push("protected · " + name);
        else schema.default = JSON.parse(JSON.stringify(fallback));
      } else if (definition.type.kind === "NonNullType") required.push(name);
      properties.set(name, schema);
    }
  } catch { return { issues: ["limit"] }; }
  return { schema: { kind: "object", required, properties: Object.fromEntries(properties), additionalProperties: false }, issues };
}
