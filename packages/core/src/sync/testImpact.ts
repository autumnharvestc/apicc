import type { ApiAsset, ApiTestCase, HttpRequest, JsonValue, SchemaNode } from "../contract/model.js";
import type { ContractProject } from "../contract/workspace.js";
import { stableJson, validateSchemaValue } from "../assert/schemaValue.js";
import { jsonPathMatchesSchemaField, normalizeSavedAssertionPath } from "../assert/selection.js";
import { constraintKeys } from "../contract/schemaNode.js";
import { isCredentialFieldName } from "../import/schemaMapping.js";
import { contractChildPath, hasUnsafeNumber, numericBounds, parameterDefinition, parameterGroups, planContractTests, requestInputKey } from "../testing/contractPlan.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { SyncTestImpact } from "./types.js";

type Location = { group: typeof parameterGroups[number]; id: string } | { group: "body"; path: (string | null)[] };
type Field = {
  path: string;
  schema: SchemaNode;
  rules: Record<string, unknown>;
  location?: Location;
  response?: { status: string; media: string };
};
type Resources = Pick<ContractProject, "models" | "components">;
type Review = { impacts: SyncTestImpact[]; additions: Map<string, { owner: ApiAsset; test: ApiTestCase; replace?: boolean }> };
const hash = (input: unknown) => bytesToHex(sha256(new TextEncoder().encode(stableJson(input))));

function fields(asset: ApiAsset, project: Resources) {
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

function classify(field: Field | undefined, input: JsonValue | undefined, project: Resources): string {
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
export function reviewContractTests(local: Resources, applied: Resources,
    before: ApiAsset[], after: ApiAsset[]): Review {
  const impacts: SyncTestImpact[] = [];
  let retained = 0;
  const additions: Review["additions"] = new Map();
  for (const api of before) {
    if (!api.cases.length) continue;
    const owner = after.find(a => a.contract.id === api.contract.id);
    const old = fields(api, local);
    const next = owner ? fields(owner, applied) : new Map<string,Field>();
    let generatedRows: Set<string> | undefined;
    function matchesGenerated(test: ApiTestCase, field: Field, rule: string, request: HttpRequest) {
      if (test.scope !== "base" || !test.requestOverride || test.tags?.length !== 2 || test.tags[0] !== "OpenAPI" ||
        test.tags[1] !== rule || test.extractors?.length || test.preOperations.length || test.postOperations.length) return false;
      if (!generatedRows) {
        const rows = planContractTests({ ...api, cases: [] }, local).rows;
        generatedRows = new Set(rows.map(row => hash([row.field, row.rule, requestInputKey(row.request)])));
      }
      return generatedRows.has(hash([field.path, rule, requestInputKey(request)]));
    }
    const seen = new Set(api.cases.flatMap(c => {
      const request = c.requestOverride ?? api.contract.request;
      return request.protocol === "http" ? [requestInputKey(request)] : [];
    }));
    const ordered = [...api.cases].sort((left, right) => Number(right.tags?.[0] === "OpenAPI") - Number(left.tags?.[0] === "OpenAPI"));
    for (const key of new Set([...old.keys(),...next.keys()])) {
      const a = old.get(key), b = next.get(key);
      const template = b ?? a!;
      const changed = [...new Set([...Object.keys(a?.rules ?? {}),...Object.keys(b?.rules ?? {})])]
        .filter(k => JSON.stringify(a?.rules[k]) !== JSON.stringify(b?.rules[k]));
      if (!changed.length) continue;
      for (const test of ordered) {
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
          const high = current === "above" || current === "upper";
          const oldBounds = numericBounds(a.schema), bounds = numericBounds(b.schema);
          const previous = high ? oldBounds.maximum : oldBounds.minimum;
          const limit = high ? bounds.maximum : bounds.minimum;
          if (previous === undefined || limit === undefined || hasUnsafeNumber(input) || hasUnsafeNumber(limit)) continue;
          const adjacent = limit + (high ? bounds.step : -bounds.step);
          if (hasUnsafeNumber(adjacent)) continue;
          impact.boundary = { previous, limit, adjacent };
          const rule = (role: string) => role === "upper" ? "maximum" : role === "lower" ? "minimum" : role;
          const replace = matchesGenerated(test, field, rule(current), request);
          // Keep manual tests intact and preserve the existing append-only sync action.
          // For a verified generated case, both choices refer to the same physical test.
          const choices = replace ? [limit, adjacent] : [current === "above" || current === "below" ? adjacent : limit];
          for (const suggestion of choices) {
            const role = suggestion === limit ? (high ? "upper" : "lower") : (high ? "above" : "below");
            if (classify(b, suggestion, applied) !== role) continue;
            const candidate = structuredClone(request);
            if (bindingInput(candidate, field, suggestion) === undefined) continue;
            const identity = requestInputKey(candidate);
            if (seen.has(identity)) continue;
            retained += JSON.stringify(candidate).length;
            if (retained > 8 * 1024 * 1024) throw Error("SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED");
            seen.add(identity);
            const changeId = hash([replace ? "test-replacement" : "test-suggestion", api.contract.id, key, test.id, b.rules, identity]);
            if (impact.changeId) {
              if (impacts.length >= 4096) throw Error("SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED");
              impacts.push({ ...impact, changeId, suggestion });
            } else {
              impact.suggestion = suggestion;
              impact.changeId = changeId;
              if (replace) impact.replace = true;
            }
            if (replace) {
              // A generated override carries its own schema snapshot. Keep it aligned
              // only when the user has not given the case a different schema.
              const previous = api.contract.request, updated = owner.contract.request;
              if (previous.protocol === "http" && field.location?.group === "body"
                && candidate.body.kind === "json" && previous.body.kind === "json" && updated.body.kind === "json"
                && updated.body.schema && stableJson(candidate.body.schema) === stableJson(previous.body.schema)) {
                candidate.body.schema = structuredClone(updated.body.schema);
              } else if (field.location && field.location.group !== "body") {
                const { group, id } = field.location;
                const binding = candidate[group].find(item => item.id === id);
                const old = previous[group].find(item => item.id === id);
                const next = updated[group].find(item => item.id === id);
                if (binding?.kind === "inline" && old?.kind === "inline" && next?.kind === "inline"
                  && stableJson(binding.schema) === stableJson(old.schema)) binding.schema = structuredClone(next.schema);
              }
              additions.set(changeId, { owner, replace: true, test: { ...test, requestOverride: candidate, tags: ["OpenAPI", rule(role)] } });
            } else {
              const id = [changeId.slice(0,8), changeId.slice(8,12), "4" + changeId.slice(13,16), "8" + changeId.slice(17,20), changeId.slice(20,32)].join("-");
              additions.set(changeId, { owner, test: { id, scope: "base", name: field.path + " · " + suggestion,
                requestOverride: candidate, parameters: {}, tags: ["OpenAPI", "sync"], preOperations: [], postOperations: [], assertions: [], extractors: [] } });
            }
          }
        }
      }
    }
  }
  return { impacts, additions };
}

export function applyTestChoices(review: Review, ids: readonly string[], updatesOnly = false) {
  const selected = new Set<string>();
  const changes = ids.map(id => {
    const change = review.additions.get(id);
    if (!change || updatesOnly && !change.replace) throw Error("SYNC_CANDIDATE_MISMATCH");
    const { owner, test, replace } = change;
    const target = JSON.stringify([owner.contract.id, test.id, test.scope]);
    const index = owner.cases.findIndex(item => item.id === test.id && item.scope === test.scope);
    if (selected.has(target) || (replace ? index < 0 : owner.cases.some(item => item.id === test.id))) throw Error("SYNC_CANDIDATE_MISMATCH");
    selected.add(target);
    return { owner, test, index };
  });
  for (const { owner, test, index } of changes) {
    if (index < 0) owner.cases.push(test);
    else owner.cases[index] = test;
  }
}

export function reviewEditedContract(before: ApiAsset, edited: ApiAsset, resources: Resources): SyncTestImpact[] {
  if (!before.cases.length || before.contract.id !== edited.contract.id ||
    stableJson(before.contract.request) === stableJson(edited.contract.request)) return [];
  return reviewContractTests(resources, resources, [before], [edited]).impacts.filter(row => row.boundary);
}

/** Rebuild from the unchanged saved cases. Never accept a replacement payload from the UI. */
export function applyEditedContractChoices(before: ApiAsset, edited: ApiAsset, resources: Resources, ids: readonly string[]) {
  if (before.contract.id !== edited.contract.id || !ids.length || ids.length > 128 ||
      stableJson(before.cases) !== stableJson(edited.cases)) throw Error("SYNC_CANDIDATE_MISMATCH");
  const next = structuredClone(edited);
  applyTestChoices(reviewContractTests(resources, resources, [before], [next]), ids, true);
  return next;
}
