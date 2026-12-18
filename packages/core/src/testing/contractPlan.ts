import type { ApiAsset, ApiTestCase, ComponentAsset, HttpRequest, JsonValue, ModelAsset, ParameterBinding, SchemaNode } from "../contract/model.js";
import { stableJson, validateSchemaValue, type ResponseChoice } from "../assert/schemaValue.js";
import { isCredentialFieldName } from "../import/schemaMapping.js";

export interface ContractResources { models?: ModelAsset[]; components?: ComponentAsset[] }
export interface ContractRow {
  field: string;
  rule: string;
  source: string;
  input?: JsonValue;
  valid: boolean;
  reason?: string;
  request: HttpRequest;
  duplicate: boolean;
  choices?: ResponseChoice[];
  name?: string;
}
export interface ContractPlan {
  rows: ContractRow[];
  responses: (ResponseChoice & { description: string; supported: boolean })[];
  issues: string[];
}

type Group = "pathParams" | "query" | "headers" | "cookies";
type Path = (string | number)[];
type Sample = [rule: string, value: JsonValue | undefined];
export const parameterGroups = ["pathParams", "query", "headers", "cookies"] as const;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const limit = 128;

// Keep literal keys such as "a[*]" distinct from array indexes in plans and sync reviews.
export function contractChildPath(parent: string, key: string): string {
  return /^[A-Za-z_$][\w$-]*$/.test(key) ? parent + "." + key : parent + "[" + JSON.stringify(key) + "]";
}

// Rewriting one field serializes the whole JSON document, including unrelated IDs.
export function hasUnsafeNumber(value: JsonValue): boolean {
  const pending = [value];
  while (pending.length) {
    const item = pending.pop()!;
    if (typeof item === "number" && (!Number.isFinite(item) || (Number.isInteger(item) && !Number.isSafeInteger(item)))) return true;
    if (item && typeof item === "object") for (const child of Object.values(item)) pending.push(child);
  }
  return false;
}

export function requestInputKey(request: HttpRequest): string {
  const { body, ...wire } = request;
  const groups = parameterGroups.map(group => [group, request[group].filter(p => p.enabled !== false)
    .map(p => [p.kind === "inline" ? p.name : p.componentId, p.value])]);
  let payload: unknown = body;
  if (body.kind === "json") {
    try {
      const value = JSON.parse(body.content) as JsonValue;
      payload = hasUnsafeNumber(value) ? [body.kind, "raw", body.content] : [body.kind, value];
    }
    catch { payload = [body.kind, body.content]; }
  }
  return stableJson({ ...wire, ...Object.fromEntries(groups), body: payload });
}

export function parameterDefinition(binding: ParameterBinding, resources: ContractResources) {
  if (binding.kind === "inline") return binding;
  const component = resources.components?.find(c => c.id === binding.componentId);
  return component?.kind === "parameter" ? component.definition : undefined;
}

export function numericBounds(node: SchemaNode) {
  const lower = Math.max(node.minimum ?? -Infinity, node.exclusiveMinimum ?? -Infinity);
  const upper = Math.min(node.maximum ?? Infinity, node.exclusiveMaximum ?? Infinity);
  const integer = node.kind === "scalar" && node.type === "integer";
  const step = node.multipleOf ?? (integer ? 1 : 0.1);
  const round = (v: number) => Number(v.toPrecision(15));
  const minimum = !Number.isFinite(lower) ? undefined : node.multipleOf || integer
    ? round((node.exclusiveMinimum === lower ? Math.floor(round(lower / step)) + 1 : Math.ceil(round(lower / step))) * step)
    : node.exclusiveMinimum === lower ? round(lower + step) : lower;
  const maximum = !Number.isFinite(upper) ? undefined : node.multipleOf || integer
    ? round((node.exclusiveMaximum === upper ? Math.ceil(round(upper / step)) - 1 : Math.floor(round(upper / step))) * step)
    : node.exclusiveMaximum === upper ? round(upper - step) : upper;
  const middle = minimum !== undefined && maximum !== undefined ? round(Math.floor(round((minimum + maximum) / (2 * step))) * step) : undefined;
  return { minimum, maximum, middle, step };
}

function scalarSeeds(node: SchemaNode): JsonValue[] {
  if (node.kind !== "scalar") return [];
  switch (node.type) {
    case "integer":
    case "number": {
      const { minimum, maximum, middle, step } = numericBounds(node);
      return [middle, minimum, maximum, step, 1, 0, -1].filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    }
    case "boolean": return [true, false];
    case "null": return [null];
    case "string": {
      const length = Math.max(node.minLength ?? 0, node.maxLength === 0 ? 0 : 1);
      if (length > 4096) return [];
      const fixed = node.pattern?.match(/^\^([A-Za-z0-9_.-]+)\$$/)?.[1];
      const count = Number(node.pattern?.match(/\{(\d+)\}/)?.[1] ?? length);
      return [fixed, ...["a","A","1","中"].map(s => s.repeat(Math.min(4096, count))), "", "abc", "test@example.com"]
        .filter((v): v is string => v !== undefined);
    }
  }
}

function samples(node: SchemaNode, value: JsonValue, required: boolean, itemSeed: () => JsonValue | undefined): Sample[] {
  const result: Sample[] = [];
  if (node.kind === "scalar" && (node.type === "integer" || node.type === "number")) {
    const { minimum, maximum, step, middle } = numericBounds(node);
    if (middle !== undefined) result.push(["normal", middle]);
    if (minimum !== undefined) result.push(["minimum", minimum]);
    if (maximum !== undefined) result.push(["maximum", maximum]);
    if (minimum !== undefined) result.push(["below", Number((minimum - step).toPrecision(15))]);
    if (maximum !== undefined) result.push(["above", Number((maximum + step).toPrecision(15))]);
    if (minimum !== undefined && minimum >= 0) result.push(["negative", -1]);
    if (node.multipleOf) result.push(["multipleOf", Number(((minimum ?? 0) + step / 2).toPrecision(15))]);
    if (node.type === "integer") result.push(["fraction", 1.5]);
    result.push(["type", "abc"]);
  } else if (typeof value === "string") {
    const token = [...value][0] ?? "a";
    const length = (rule: string, size: number) => { if (size >= 0 && size <= 4096) result.push([rule, token.repeat(size)]); };
    if (node.minLength !== undefined) { length("minimum", node.minLength); length("minLength", node.minLength - 1); }
    if (node.maxLength !== undefined) { length("maximum", node.maxLength); length("maxLength", node.maxLength + 1); }
    if (node.pattern !== undefined) {
      for (const v of ["!", "0", "X", "a"]) result.push(["pattern", v.repeat(Math.max(1, [...value].length))]);
    }
    result.push(["empty", ""], ["type", 1]);
  } else if (Array.isArray(value) && node.kind === "array") {
    const first = value.length ? value[0] : node.maxItems !== undefined || node.uniqueItems ? itemSeed() : undefined;
    const size = (rule: string, n: number) => {
      if (n < 0 || n > 64 || (n > 0 && first === undefined)) return;
      const next = value.slice(0, n);
      while (next.length < n) {
        const i = next.length;
        next.push(!i || !node.uniqueItems ? first! : node.items.enum?.[i] ??
          (typeof first === "number" ? first + i : typeof first === "string" ? first + i : first!));
      }
      result.push([rule, next]);
    };
    if (node.minItems !== undefined) { size("minimum", node.minItems); size("minItems", node.minItems - 1); }
    if (node.maxItems !== undefined) { size("maximum", node.maxItems); size("maxItems", node.maxItems + 1); }
    if (node.uniqueItems && first !== undefined) result.push(["uniqueItems", [first, first, ...value.slice(2)]]);
    result.push(["type", "abc"]);
  } else result.push(["type", "abc"]);
  if (node.enum) {
    for (const v of node.enum.slice(0, 10)) result.push(["enum", v]);
    result.push(["outside", typeof value === "number" ? 987 : typeof value === "boolean" ? !value : "other"]);
  }
  result.push(["null", null]);
  if (required) result.push(["missing", undefined]);
  return result;
}

export function planContractTests(api: ApiAsset, resources: ContractResources = {}): ContractPlan {
  const plan: ContractPlan = { rows: [], issues: [], responses: [] };
  const { rows, issues, responses } = plan;
  const note = (field: string, code: string) => {
    const issue = code + " · " + field;
    if (!issues.includes(issue) && issues.length < 64) issues.push(issue);
  };
  for (const binding of api.contract.responses) {
    const ref = binding.kind === "componentRef" ? resources.components?.find(c => c.id === binding.componentId) : undefined;
    const response = binding.kind === "inline" ? binding : ref?.kind === "response" ? ref.definition : undefined;
    if (!response) { note(binding.id, "reference"); continue; }
    const status = binding.status ?? response.status;
    const { description } = response;
    if (!Object.keys(response.content).length) responses.push({ status, media: "", description, supported: true });
    for (const [media, content] of Object.entries(response.content)) {
      const supported = !!content.schema && /(?:\/|\+)json(?:\s*;|$)/i.test(media) && !content.schema.unsupported?.length;
      responses.push({ status, media, description, supported });
    }
  }
  if (JSON.stringify(api.contract.request).length > 131072) { note("request", "limit"); return plan; }
  const request = copy(api.contract.request);
  if (request.protocol !== "http") { note(request.protocol, "transport"); return plan; }
  const context = { getModel: (id: string) => resources.models?.find(m => m.id === id) };
  const check = (value: JsonValue, node: SchemaNode) => {
    try { return validateSchemaValue(value, node, context); }
    catch { return { pass: false, schemaPath: "unsupported" }; }
  };
  const resolve = (node: SchemaNode, field: string) => {
    const seen = new Set<string>();
    while (node.kind === "modelRef") {
      const next = context.getModel(node.modelId);
      if (!next || seen.has(node.modelId)) { note(field, "reference"); return undefined; }
      seen.add(node.modelId);
      node = next.schema;
    }
    return node;
  };
  let visits = 0;
  function seed(original: SchemaNode, field: string, preferred: JsonValue[] = [], depth = 0): JsonValue | undefined {
    if (++visits > 512 || depth > 12) { note(field, "limit"); return; }
    const node = resolve(original, field);
    if (!node || node.unsupported?.length) { note(field, "unsupported"); return; }
    if ((node.maxLength ?? 0) >= 4096 || (node.minLength ?? 0) > 4096 || (node.maxItems ?? 0) >= 64 || (node.minItems ?? 0) > 64) note(field, "limit");
    const fits = (v: JsonValue) => {
      if (hasUnsafeNumber(v)) { note(field, "unsupported"); return false; }
      const text = JSON.stringify(v);
      if (text.length > 65536) { note(field, "limit"); return false; }
      if (text.includes("{{")) { note(field, "protected"); return false; }
      return check(v, original).pass;
    };
    const explicit = [...preferred, ...(original.parameterExamples ?? []).map(e => e.value), ...(original.examples ?? [])];
    if (original !== node) explicit.push(...node.examples ?? []);
    for (const candidate of explicit) {
      if (fits(candidate)) return candidate;
      note(field, "invalidSeed");
    }
    if (node.default !== undefined && !fits(node.default)) note(field, "invalidSeed");
    const possible = [...node.enum ?? [], ...scalarSeeds(node)];
    if (node.default !== undefined) possible.push(node.default);
    if (node.nullable) possible.push(null);
    for (const value of possible) if (fits(value)) return value;
    if (node.kind === "object") {
      const entries: [string, JsonValue][] = [];
      for (const [key, child] of Object.entries(node.properties)) {
        if (visits > 512) break;
        const next = seed(child, contractChildPath(field, key), [], depth + 1);
        if (next !== undefined) entries.push([key, next]);
      }
      const value = Object.fromEntries(entries);
      if (fits(value)) return value;
    } else if (node.kind === "array" && (node.minItems ?? 0) <= 64) {
      const first = seed(node.items, field + "[0]", [], depth + 1);
      const size = Math.max(node.minItems ?? 0, node.maxItems === 0 ? 0 : 1);
      if (first !== undefined && JSON.stringify(first).length * size > 65536) { note(field,"limit"); return; }
      const value = first === undefined ? [] : Array.from({ length: size }, (_, i) => !i || !node.uniqueItems ? first :
        node.items.enum?.[i] ?? (typeof first === "number" ? first + i : typeof first === "string" ? first + i : first));
      if (fits(value)) return value;
    } else if (node.kind === "allOf" || node.kind === "anyOf" || node.kind === "oneOf") {
      const parts = node.variants.slice(0, 16).map(v => seed(v, field, [], depth + 1));
      for (const part of parts) if (part !== undefined && fits(part)) return part;
      const merged = Object.fromEntries(parts.flatMap(v => v && typeof v === "object" && !Array.isArray(v) ? Object.entries(v) : []));
      if (fits(merged)) return merged;
    }
    note(field, "seed");
    return;
  }

  type Root = { schema: SchemaNode; field: string; value: JsonValue; required: boolean; group?: Group; index?: number };
  const roots: Root[] = [];
  let blocked = false;
  for (const group of parameterGroups) request[group].forEach((binding, index) => {
    const definition = parameterDefinition(binding, resources);
    if (!definition) { note(binding.id, "reference"); blocked = true; return; }
    const { name, schema, required } = definition;
    const field = group + "." + name;
    if (isCredentialFieldName(name) || binding.value?.includes("{{")) {
      note(field, "protected");
      if (required && (!binding.value || binding.enabled === false)) blocked = true;
      return;
    }
    const node = resolve(schema, field);
    const preferred: JsonValue[] = [];
    if (binding.value !== undefined) {
      if (node?.kind === "scalar" && node.type === "string") preferred.push(binding.value);
      else { try { preferred.push(JSON.parse(binding.value)); } catch { note(field, "invalidSeed"); } }
    }
    if (preferred.some(hasUnsafeNumber)) { note(field, "unsupported"); blocked = true; return; }
    const value = seed(schema, field, preferred);
    if (value == null || typeof value === "object" || (group === "pathParams" && !value) && value !== 0 && value !== false) {
      note(field, "transport");
      if (required) blocked = true;
      else binding.enabled = false;
      return;
    }
    binding.enabled = true;
    binding.value = String(value);
    roots.push({ schema, field, value, required, group, index });
    note(field, "wireText");
  });
  if (request.body.kind === "json") {
    const { content, schema, required, mediaType, mediaExamples } = request.body;
    if (mediaType && mediaType !== "application/json" && !request.headers.some(b => b.kind === "inline" && b.name.toLowerCase() === "content-type" && b.value === mediaType && b.enabled)) {
      note(mediaType, "transport"); return plan;
    }
    if (schema) {
      const preferred: JsonValue[] = [];
      if (content.trim()) {
        if (content.includes("{{")) { note("body", "protected"); return plan; }
        try { preferred.push(JSON.parse(content)); } catch { note("body", "invalidSeed"); }
        if (preferred.some(hasUnsafeNumber)) { note("body", "unsupported"); return plan; }
      }
      const value = seed(schema, "body", [...preferred, ...mediaExamples?.map(e => e.value) ?? []]);
      if (value === undefined) return plan;
      request.body.content = JSON.stringify(value);
      roots.push({ schema, field: "body", value, required: required ?? false });
    } else note("body", "seed");
  } else if (request.body.kind !== "none") { note(request.body.kind, "transport"); return plan; }
  if (blocked || !roots.length) { note("request", "seed"); return plan; }
  if (JSON.stringify(request).length > 131072) { note("request","limit"); return plan; }
  const previous = new Set(api.cases.flatMap(c => {
    const r = c.requestOverride ?? api.contract.request;
    return r.protocol === "http" && !Object.keys(c.parameters).length ? [requestInputKey(r)] : [];
  }));
  const seen = new Set<string>();
  const add = (field: string, rule: string, origin: string, input: JsonValue | undefined, reason: string | undefined, candidate: HttpRequest) => {
    if (rows.length >= limit) { note(field, "limit"); return; }
    const key = requestInputKey(candidate);
    if (seen.has(key)) return;
    seen.add(key);
    rows.push({ field, rule, source: origin, ...(input === undefined ? {} : { input }), valid: !reason, ...(reason ? { reason } : {}), request: candidate, duplicate: previous.has(key) });
  };
  let visitedFields = 0;
  function visit(root: Root, schema: SchemaNode, value: JsonValue, path: Path, field: string, required: boolean) {
    if (++visitedFields > 128 || path.length > 12 || rows.length >= limit) { note(field, "limit"); return; }
    const node = resolve(schema, field);
    if (!node) return;
    if (node.kind === "object" && value && typeof value === "object" && !Array.isArray(value)) {
      for (const [k, child] of Object.entries(node.properties)) {
        if (Object.hasOwn(value, k)) visit(root, child, value[k]!, [...path, k], contractChildPath(field, k), node.required.includes(k));
      }
    }
    if (node.kind === "array" && Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        if (index >= 64 || rows.length >= limit || visitedFields >= 128) { note(field, "limit"); break; }
        visit(root, node.items, item, [...path, index], field + "[" + index + "]", false);
      }
    }
    const origin = schema.kind === "modelRef" ? context.getModel(schema.modelId)?.name ?? field : field;
    const examples = schema.parameterExamples ?? (!path.length && !root.group && request.protocol === "http" && request.body.kind === "json" ? request.body.mediaExamples : undefined);
    const entries: Sample[] = [
      ...(examples ?? []).slice(0,10).map(e => ["sample:" + e.name, e.value] as Sample),
      ...samples(node, value, required, () => node.kind === "array" ? seed(node.items, field + "[0]") : undefined),
    ];
    for (const [rule, input] of entries) {
      if (rows.length >= limit) { note(field, "limit"); break; }
      if (input !== undefined && hasUnsafeNumber(input)) { note(field, "unsupported"); continue; }
      if (input !== undefined && JSON.stringify(input).length > 65536) { note(field, "limit"); continue; }
      if (input !== undefined && JSON.stringify(input).includes("{{")) { note(field, "protected"); continue; }
      if (root.group && (input === null || typeof input === "object" || root.group === "pathParams" && (input === undefined || input === "") || rule === "type" && typeof value === "string")) continue;
      const candidate = copy(request) as HttpRequest;
      let next: JsonValue | undefined = input;
      if (path.length) {
        next = copy(root.value);
        let parent = next as Record<string, JsonValue>;
        for (const part of path.slice(0,-1)) parent = parent[part] as Record<string, JsonValue>;
        if (input === undefined) delete parent[path.at(-1)!];
        else parent[path.at(-1)!] = input;
      }
      const result = next === undefined ? undefined : check(next, root.schema);
      const reason = next === undefined ? "required" : result?.pass ? undefined : result?.schemaPath?.split(".").at(-1) ?? "unsupported";
      if (node.kind === "array" && Array.isArray(input)) {
        if ((rule === "minimum" || rule === "maximum") && reason) { note(field, "unsupported"); continue; }
        if (rule === "minItems" || rule === "maxItems" || rule === "uniqueItems") {
          // Size is checked before uniqueness and item constraints. Check those independently too.
          const remaining = { ...node };
          delete remaining[rule];
          if (reason !== rule || !check(input, remaining).pass) { note(field, "unsupported"); continue; }
        }
      }
      if (rule === "pattern" && reason !== "pattern" || rule === "outside" && !reason) continue;
      if (reason === "unsupported") { note(field, "unsupported"); continue; }
      if (root.group) {
        const target = candidate[root.group][root.index!]!;
        if (next === undefined) target.enabled = false;
        else target.value = String(next);
      } else if (candidate.body.kind === "json") {
        if (next === undefined) candidate.body = { kind: "none" };
        else candidate.body.content = JSON.stringify(next);
      }
      add(field, rule, origin, input, reason, candidate);
    }
  }
  const first = roots.find(r => !r.group) ?? roots[0]!;
  const baseline = first.value && typeof first.value === "object" && !Array.isArray(first.value) ?
    Object.entries(first.value).find(([,v]) => typeof v === "number") : undefined;
  add(baseline ? contractChildPath(first.field, baseline[0]) : first.field, "baseline", first.field, baseline ? baseline[1] : first.value, undefined, request);
  for (const root of roots) visit(root, root.schema, root.value, [], root.field, root.required);
  return plan;
}

export function contractAssertion(choices: ResponseChoice[], id: string): ApiTestCase["assertions"][number] {
  if (!choices.length) throw Error("No response selected");
  return { id, target: "bodyJson", match: "first", op: "schema",
    options: { useContractResponse: true, allowedResponses: choices.map(({ status, media }) => ({ status, media })) } };
}

export function adoptContractRows(rows: ContractRow[], nextId: () => string): ApiTestCase[] {
  const seen = new Set<string>();
  return rows.flatMap(row => {
    const key = requestInputKey(row.request);
    if (row.duplicate || seen.has(key)) return [];
    seen.add(key);
    return [{ id: nextId(), name: row.name || row.field + " · " + row.rule, scope: "base", requestOverride: copy(row.request),
      parameters: {}, tags: ["OpenAPI", row.rule.slice(0,64)], preOperations: [], postOperations: [], extractors: [],
      assertions: row.choices?.length ? [contractAssertion(row.choices, nextId())] : [] }];
  });
}
