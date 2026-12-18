import type { ApiAsset, ApiTestCase, HttpRequest, JsonValue, SchemaNode } from "../contract/model.js";
import type { ContractProject } from "../contract/workspace.js";
import { validateSchemaValue } from "../assert/schemaValue.js";
import { jsonPathMatchesSchemaField, normalizeSavedAssertionPath } from "../assert/selection.js";
import { constraintKeys } from "../contract/schemaNode.js";
import { isCredentialFieldName } from "../import/schemaMapping.js";
import { contractChildPath, hasUnsafeNumber, numericBounds, parameterDefinition, parameterGroups, requestInputKey } from "../testing/contractPlan.js";
import { hash } from "./files.js";
import type { SyncTestImpact } from "./types.js";

type Location = { group: typeof parameterGroups[number]; id: string } | { group: "body"; path: (string | null)[] };
type Field = {
  path: string;
  schema: SchemaNode;
  rules: Record<string, unknown>;
  location?: Location;
  response?: { status: string; media: string };
};
type Review = { impacts: SyncTestImpact[]; additions: Map<string, { owner: ApiAsset; test: ApiTestCase }> };

function fields(asset: ApiAsset, project: ContractProject) {
  const out = new Map<string, Field>();
  const visit = (schema: SchemaNode, path: string, required: boolean, location?: Location,
      response?: Field["response"], trail = new Set<string>(), depth = 0) => {
    if (depth > 32 || out.size > 4096) throw Error("SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED");
    if (schema.kind === "modelRef") {
      if (trail.has(schema.modelId)) return;
      const model = project.models.find(m => m.id === schema.modelId);
      if (model) {
        visit(model.schema, path, required, location, response, new Set([...trail, model.id]), depth + 1);
        return;
      }
    }
    const rules: Record<string, unknown> = { required, kind: schema.kind };
    for (const key of [...constraintKeys, "nullable", "enum", "unsupported"] as const) if (schema[key] !== undefined) rules[key] = schema[key];
    if (schema.kind === "scalar") rules.type = schema.type;
    if (schema.kind === "object") rules.additionalProperties = schema.additionalProperties;
    if ("variants" in schema) rules.variants = schema.variants;
    const key = JSON.stringify([path, location && location.group !== "body" ? location.id : ""]);
    out.set(key, { path, schema, rules, ...(location ? { location } : {}), ...(response ? { response } : {}) });
    const child = (key: string | null) => location?.group === "body" ? { group: "body" as const, path: [...location.path,key] } : location;
    if (schema.kind === "object") for (const [key,node] of Object.entries(schema.properties)) {
      visit(node, contractChildPath(path, key), schema.required.includes(key), child(key), response, trail, depth + 1);
    }
    if (schema.kind === "array") visit(schema.items, path + "[*]", false, child(null), response, trail, depth + 1);
  };
  const request = asset.contract.request;
  if (request.protocol === "http" && request.body.kind === "json" && request.body.schema) {
    visit(request.body.schema, "body", request.body.required ?? false, { group: "body", path: [] });
  }
  for (const group of parameterGroups) for (const binding of request[group]) {
    const definition = parameterDefinition(binding, project);
    if (definition) visit(definition.schema, group + "." + definition.name, definition.required, { group, id: binding.id });
  }
  for (const binding of asset.contract.responses) {
    const component = binding.kind === "componentRef" && project.components.find(c => c.id === binding.componentId);
    const response = binding.kind === "inline" ? binding : component && component.kind === "response" ? component.definition : undefined;
    if (!response) continue;
    const status = binding.status ?? response.status;
    for (const [media, content] of Object.entries(response.content)) {
      if (content.schema) visit(content.schema, status + " " + media, true, undefined, { status, media });
    }
  }
  return out;
}

// Array schemas describe all elements. Expand against the selected case only after
// detecting a constraint change, so empty arrays never imply a missing first item.
function* concreteFields(template: Field, request: HttpRequest): Generator<[Field, JsonValue | undefined]> {
  const loc = template.location;
  if (loc?.group !== "body" || !loc.path.includes(null)) { yield [template, bindingInput(request, template)]; return; }
  if (request.body.kind !== "json") return;
  let root: JsonValue;
  try { root = JSON.parse(request.body.content); } catch { return; }
  const keys = loc.path;
  let visited = 0;
  function* walk(value: JsonValue | undefined, path: string, parts: string[]): Generator<[Field, JsonValue | undefined]> {
    if (++visited > 131072) throw Error("SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED");
    const key = keys[parts.length];
    if (key === undefined) {
      yield [{ ...template, path, location: { group: "body", path: parts } }, value];
    } else if (key === null) {
      if (!Array.isArray(value)) return;
      for (const [index, item] of value.entries()) yield* walk(item, path + "[" + index + "]", [...parts, String(index)]);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      yield* walk(Object.hasOwn(value, key) ? value[key] : undefined, contractChildPath(path, key), [...parts, key]);
    }
  }
  yield* walk(root, "body", []);
}

function bindingInput(request: HttpRequest, field: Field, replacement?: number): JsonValue | undefined {
  const loc = field.location;
  if (!loc) return undefined;
  if (loc.group === "body") {
    if (request.body.kind !== "json") return undefined;
    try {
      const root = JSON.parse(request.body.content) as JsonValue;
      if (replacement !== undefined && hasUnsafeNumber(root)) return undefined;
      let value = root;
      for (const [index, key] of loc.path.entries()) {
        if (key === null || !value || typeof value !== "object" || !Object.hasOwn(value,key)) return undefined;
        const record = value as Record<string,JsonValue>;
        if (replacement !== undefined && index === loc.path.length - 1) record[key] = replacement;
        value = record[key]!;
      }
      if (replacement !== undefined) request.body.content = JSON.stringify(loc.path.length ? root : replacement);
      return value;
    } catch { return undefined; }
  }
  const binding = request[loc.group].find(p => p.id === loc.id);
  if (!binding || binding.value === undefined || binding.enabled === false) return undefined;
  if (replacement !== undefined) binding.value = String(replacement);
  if (field.schema.kind === "scalar" && field.schema.type !== "string") {
    try { return JSON.parse(binding.value) as JsonValue; } catch { return binding.value; }
  }
  return binding.value;
}

function classify(field: Field | undefined, input: JsonValue | undefined, project: ContractProject): string {
  if (!field) return "removed";
  if (input === undefined) return field.rules.required ? "missing" : "optional";
  if (typeof input === "string" && input.includes("{{")) return "review";
  try {
    const result = validateSchemaValue(input, field.schema, { getModel: id => project.models.find(m => m.id === id) });
    if (typeof input === "number") {
      const { minimum,maximum,step } = numericBounds(field.schema);
      if (maximum !== undefined && input === maximum + step) return "above";
      if (minimum !== undefined && input === minimum - step) return "below";
      if (!result.pass) return "invalid";
      if (input === maximum) return "upper";
      if (input === minimum) return "lower";
    }
    return result.pass ? "valid" : "invalid";
  } catch { return "review"; }
}

function usesAssertion(test: ApiTestCase, field: Field) {
  return test.assertions.some(a => {
    if (a.options?.useContractResponse) {
      const chosen = a.options.allowedResponses;
      return !Array.isArray(chosen) || chosen.some(c => c && typeof c === "object" && !Array.isArray(c) &&
        c.status === field.response?.status && c.media === field.response?.media);
    }
    if (a.target !== "bodyJson") return false;
    const selector = field.path.slice((field.response?.status + " " + field.response?.media).length);
    if (!a.path || a.path === "$") return true;
    try { return jsonPathMatchesSchemaField(normalizeSavedAssertionPath(a) ?? a.path, "$" + selector); }
    catch { return false; }
  });
}

// The public candidate carries only bounded descriptions and a digest. Case bodies
// stay inside the fixed plan and are rebuilt after the user resolves each change.
export function reviewContractTests(local: ContractProject, applied: ContractProject,
    before: ApiAsset[], after: ApiAsset[]): Review {
  const impacts: SyncTestImpact[] = [];
  let retained = 0;
  const additions: Review["additions"] = new Map();
  for (const api of before) {
    if (!api.cases.length) continue;
    const owner = after.find(a => a.contract.id === api.contract.id);
    const old = fields(api, local);
    const next = owner ? fields(owner, applied) : new Map<string,Field>();
    const seen = new Set(api.cases.flatMap(c => {
      const request = c.requestOverride ?? api.contract.request;
      return request.protocol === "http" ? [requestInputKey(request)] : [];
    }));
    for (const key of new Set([...old.keys(),...next.keys()])) {
      const a = old.get(key), b = next.get(key);
      const template = b ?? a!;
      const changed = [...new Set([...Object.keys(a?.rules ?? {}),...Object.keys(b?.rules ?? {})])]
        .filter(k => JSON.stringify(a?.rules[k]) !== JSON.stringify(b?.rules[k]));
      if (!changed.length) continue;
      for (const test of api.cases) {
        const request = test.requestOverride ?? api.contract.request;
        if (request.protocol !== "http" || template.response && !usesAssertion(test, template)) continue;
        for (const [field, input] of concreteFields(template, request)) {
          if (!field.response && input === undefined && !a?.rules.required && !b?.rules.required) continue;
          const current = field.response ? "assertion" : classify(a, input, local);
          const state = field.response ? (b ? "assertion" : "removed") : classify(b, input, applied);
          const impact: SyncTestImpact = { apiId: api.contract.id, apiName: api.contract.metadata.name, caseId: test.id,
            name: test.name, field: field.path, keys: changed, current, next: state };
          if (impacts.length >= 4096) throw Error("SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED");
          impacts.push(impact);
          if (!owner || !a || !b || !["above","below","lower","upper"].includes(current) || current === state
            || (field.location?.group === "body" ? field.location.path.some(key => key !== null && isCredentialFieldName(key.replace(/\[\d+\]/g, "")))
              : field.path.replace(/\[\d+\]/g, "").split(".").some(isCredentialFieldName)) || b.schema.kind !== "scalar" || typeof input !== "number"
            || test.dataDriver || Object.keys(test.parameters).length || request.path !== owner.contract.request.path
            || owner.contract.request.protocol !== "http" || request.method !== owner.contract.request.method) continue;
          const { minimum,maximum,step } = numericBounds(b.schema);
          const suggestion = current === "above" || current === "upper" ?
            maximum === undefined ? undefined : maximum + (current === "above" ? step : 0) :
            minimum === undefined ? undefined : minimum - (current === "below" ? step : 0);
          if (suggestion === undefined || hasUnsafeNumber(input) || hasUnsafeNumber(suggestion) || classify(b,suggestion,applied) !== current) continue;
          const candidate = structuredClone(request);
          if (bindingInput(candidate, field, suggestion) === undefined) continue;
          const identity = requestInputKey(candidate);
          if (seen.has(identity)) continue;
          // A single large array can produce many fully independent request copies.
          retained += JSON.stringify(candidate).length;
          if (retained > 8 * 1024 * 1024) throw Error("SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED");
          seen.add(identity);
          const changeId = hash(["test-suggestion", api.contract.id, key, test.id, b.rules, identity]);
          const id = [changeId.slice(0,8), changeId.slice(8,12), "4" + changeId.slice(13,16), "8" + changeId.slice(17,20), changeId.slice(20,32)].join("-");
          impact.suggestion = suggestion;
          impact.changeId = changeId;
          additions.set(changeId, { owner, test: { id, scope: "base", name: field.path + " · " + suggestion,
            requestOverride: candidate, parameters: {}, tags: ["OpenAPI", "sync"], preOperations: [], postOperations: [], assertions: [], extractors: [] } });
        }
      }
    }
  }
  return { impacts, additions };
}
