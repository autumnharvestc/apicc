import type { ApiAsset, ApiTestCase, ComponentAsset, HttpRequest, JsonValue, ModelAsset, ParameterBinding, SchemaNode } from "../contract/model.js";
import { stableJson, validateSchemaValue, type ResponseChoice } from "../assert/schemaValue.js";
import { isCredentialFieldName } from "../import/schemaMapping.js";
import { isFormFileMediaType } from "../contract/formBody.js";
import { graphqlOperationKey, hasProtectedInput, matchesGraphqlVariables, protectedInputKey } from "../contract/graphql.js";
import { xmlCandidates } from "./xmlPlan.js";
import { uploadCandidates } from "./uploadPlan.js";
import { inspectUploadFiles, isUploadSample } from "../contract/upload.js";
import { jsonMediaType, textMediaType } from "../request/containerSettings.js";
import { hasUnsafeNumber, samples, scalarSeeds, textInput, type Sample, type ConstraintOptions, canTransmit } from "./constraintSamples.js";
export { checkConstraintInput, constraintSamples, hasUnsafeNumber, numericBounds,
  type ConstraintOptions, type ConstraintResult, type ConstraintSample } from "./constraintSamples.js";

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

type Path = (string | number)[];
type Root = {
  schema: SchemaNode;
  field: string;
  value: JsonValue;
  required: boolean;
  optionalOmission?: boolean;
  location?: ConstraintOptions["location"];
  apply: (candidate: HttpRequest, next: JsonValue | undefined) => void;
};
export const parameterGroups = ["pathParams", "query", "headers", "cookies"] as const;
const locations = { pathParams: "path", query: "query", headers: "header", cookies: "cookie" } as const;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const limit = 128;

// Keep literal keys such as "a[*]" distinct from array indexes in plans and sync reviews.
export function contractChildPath(parent: string, key: string): string {
  return /^[A-Za-z_$][\w$-]*$/.test(key) ? parent + "." + key : parent + "[" + JSON.stringify(key) + "]";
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
      if (hasProtectedInput(v)) { note(field, "protected"); return false; }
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
        if (protectedInputKey(key)) { note(contractChildPath(field, key), "protected"); continue; }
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

  // Never rebuild an object containing protected siblings from a generated seed.
  // Only its non-sensitive leaves may change, keeping the source values intact.
  function bodySeed(schema: SchemaNode, field: string, preferred: JsonValue[], examples: JsonValue[] = []) {
    const current = preferred[0];
    if (current !== undefined && hasProtectedInput(current)) {
      note(field, "protected");
      if (check(current, schema).pass) return current;
      return;
    }
    return seed(schema, field, [...preferred, ...examples]);
  }

  const roots: Root[] = [];
  let xml: { content: string; schema: SchemaNode } | undefined;
  let blocked = false;
  let unboundFile = false;
  const cookieHeader = [...request.headers].reverse().find(binding =>
    parameterDefinition(binding, resources)?.name.toLowerCase() === "cookie");
  for (const group of parameterGroups) request[group].forEach((binding, index) => {
    const definition = parameterDefinition(binding, resources);
    if (!definition) { note(binding.id, "reference"); blocked = true; return; }
    const { name, schema, required } = definition;
    const field = group + "." + name;
    if (group === "cookies" && cookieHeader && cookieHeader.enabled !== false) { note(field, "transport"); return; }
    if (group === "headers" && name.toLowerCase() === "content-type") {
      note(field, "preserved");
      return;
    }
    if (isCredentialFieldName(name) || binding.value?.includes("{{")) {
      note(field, "protected");
      if (required && (!binding.value || binding.enabled === false)) blocked = true;
      return;
    }
    const node = resolve(schema, field);
    const preferred: JsonValue[] = [];
    if (binding.value !== undefined) {
      const parsed = textInput(node, binding.value);
      if (parsed !== undefined) preferred.push(parsed);
      else note(field, "invalidSeed");
    }
    if (preferred.some(hasUnsafeNumber)) { note(field, "unsupported"); blocked = true; return; }
    const value = seed(schema, field, preferred);
    const location = locations[group];
    const invalidWire = binding.enabled !== false && binding.value !== undefined && !canTransmit(binding.value, location);
    if (value == null || typeof value === "object" || !canTransmit(value, location) || invalidWire) {
      note(field, "transport");
      if (invalidWire || group === "pathParams" && required) blocked = true;
      return;
    }
    if (group === "pathParams" && required && binding.value === undefined) binding.value = String(value);
    roots.push({ schema, field, value, required, location, apply(candidate, next) {
      const target = candidate[group][index]!;
      target.enabled = next !== undefined;
      if (next !== undefined) target.value = String(next);
    } });
    note(field, "wireText");
  });
  if (request.body.kind === "json") {
    const { content, schema, required, mediaType, mediaExamples } = request.body;
    if (mediaType !== undefined && !jsonMediaType(mediaType) && !request.headers.some(b => b.kind === "inline" && b.name.toLowerCase() === "content-type" && b.value === mediaType && b.enabled)) {
      note(mediaType, "transport"); return plan;
    }
    if (schema) {
      const preferred: JsonValue[] = [];
      if (content.trim()) {
        if (content.includes("{{")) { note("body", "protected"); return plan; }
        try { preferred.push(JSON.parse(content)); } catch { note("body", "invalidSeed"); }
        if (preferred.some(hasUnsafeNumber)) { note("body", "unsupported"); return plan; }
      }
      const value = bodySeed(schema, "body", preferred, mediaExamples?.map(e => e.value));
      if (value === undefined) return plan;
      if (preferred[0] !== value) request.body.content = JSON.stringify(value);
      roots.push({ schema, field: "body", value, required: required ?? false, apply(candidate, next) {
        if (next === undefined) candidate.body = { kind: "none" };
        else if (candidate.body.kind === "json") candidate.body.content = JSON.stringify(next);
      } });
    } else note("body", "seed");
  } else if (request.body.kind === "urlencoded" || request.body.kind === "multipart") {
    const body = request.body;
    const fields = body.kind === "urlencoded" ? body.fields : body.entries;
    const schema = body.schema && resolve(body.schema, "body");
    const names = new Set<string>();
    const repeated = new Set<string>();
    for (const row of fields) {
      if (names.has(row.name)) repeated.add(row.name);
      names.add(row.name);
    }
    if (schema?.kind === "object") {
      for (const name of Object.keys(schema.properties)) if (!names.has(name)) note(contractChildPath("body", name), "transport");
    } else note(body.kind === "multipart" ? "multipart/form-data" : "application/x-www-form-urlencoded", "preserved");
    fields.forEach((row, index) => {
      const field = contractChildPath("body", row.name);
      if ("file" in row) {
        const missing = row.enabled && !row.file.path.trim() && !isUploadSample(row.file);
        if (missing) { note(field, "fileMissing"); unboundFile = true; }
        if (row.enabled && row.contentType !== undefined && !isFormFileMediaType(row.contentType)) { note(field, "transport"); blocked = true; }
        else if (!missing) note(field, "preserved");
        return;
      }
      if (repeated.has(row.name)) { note(field, "duplicate"); return; }
      if (isCredentialFieldName(row.name) || row.value.includes("{{")) { note(field, "protected"); return; }
      if (schema?.kind !== "object" || !Object.hasOwn(schema.properties, row.name)) { note(field, "preserved"); return; }
      const child = schema.properties[row.name];
      const node = resolve(child, field);
      if (node?.kind !== "scalar" || node.type === "null") { note(field, "transport"); return; }
      const current = textInput(node, row.value);
      const value = seed(child, field, current === undefined ? [] : [current]);
      if (value == null || typeof value === "object") { note(field, "transport"); return; }
      roots.push({ schema: child, field, value, required: schema.required.includes(row.name), location: "form", apply(candidate, next) {
        const body = candidate.body;
        const target = body.kind === "urlencoded" ? body.fields[index] : body.kind === "multipart" ? body.entries[index] : undefined;
        if (!target || !("value" in target)) return;
        // A disabled row masks an inherited URL-encoded value. Deleting the row would send it again.
        target.enabled = next !== undefined;
        if (next !== undefined) target.value = String(next);
      } });
      note(field, "wireText");
    });
  } else if (request.body.kind === "binary") {
    if (!request.body.file.path.trim() && !isUploadSample(request.body.file)) { note("body", "fileMissing"); unboundFile = true; }
    if (!isFormFileMediaType(request.body.contentType)) { note("body", "transport"); blocked = true; }
    else note(request.body.contentType, "preserved");
  } else if (request.body.kind === "graphql") {
    const { query, operationName, variables, variableSchemas } = request.body;
    if ([query, operationName, variables].some(value => value?.includes("{{"))) note("GraphQL", "protected");
    else {
      try {
        const data = variables?.trim() ? JSON.parse(variables) as JsonValue : {};
        const key = graphqlOperationKey(request.body);
        const source = variableSchemas && key !== undefined && Object.hasOwn(variableSchemas, key) ? variableSchemas[key] : undefined;
        const schema = source && resolve(source, "body.variables");
        if (!data || typeof data !== "object" || Array.isArray(data) || hasUnsafeNumber(data)) {
          note("GraphQL", "transport"); blocked = true;
        } else if (schema?.kind === "object" && !matchesGraphqlVariables(request.body, schema, node => resolve(node, "body.variables"))) {
          note("GraphQL", "graphqlChanged");
        } else if (schema?.kind === "object") {
          for (const [name, child] of Object.entries(schema.properties)) {
            const field = contractChildPath("body.variables", name);
            if (protectedInputKey(name)) { note(field, "protected"); continue; }
            const current = Object.hasOwn(data, name) ? [data[name]] : [];
            const value = bodySeed(child, field, current);
            if (value === undefined) continue;
            roots.push({ schema: child, field, value, required: schema.required.includes(name), optionalOmission: true, apply(candidate, next) {
              if (candidate.body.kind !== "graphql") return;
              const payload = { ...data, [name]: next };
              candidate.body.variables = JSON.stringify(payload);
            } });
          }
        } else note("GraphQL", "preserved");
      } catch { note("GraphQL", "transport"); blocked = true; }
    }
  } else if (request.body.kind === "text" || request.body.kind === "xml") {
    const { kind, content, schema, required, mediaType } = request.body;
    const media = textMediaType(kind, mediaType);
    if (!media) { note("body", "transport"); blocked = true; }
    else if (content.includes("{{")) note(media, "protected");
    else if (kind === "xml" && schema) xml = { content, schema };
    else if (kind === "text" && schema) {
      const node = resolve(schema, "body");
      if (node?.kind === "scalar" && node.type === "string") {
        const value = seed(schema, "body", [content]);
        if (typeof value === "string") roots.push({ field: "body", value, schema, required: !!required, location: "form", apply(candidate, next) {
          if (next === undefined) candidate.body = { kind: "none" };
          else if (candidate.body.kind === "text") candidate.body.content = String(next);
        } });
      } else note(media, "unsupported");
    } else note(media, "preserved");
  }
  const upload = request.body.kind === "binary" || request.body.kind === "multipart" ? request.body : undefined;
  if (upload) {
    const files = upload.kind === "binary" ? [upload.file] : upload.entries.flatMap(entry => entry.enabled && entry.kind === "file" ? [entry.file] : []);
    const inspection = inspectUploadFiles(files);
    if (inspection.error) { note("body", inspection.error === "limit" ? "limit" : "mixedFiles"); blocked = true; }
  }
  if (blocked || !roots.length && !xml && !upload) { note("request", "seed"); return plan; }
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
        if (protectedInputKey(k)) { note(contractChildPath(field, k), "protected"); continue; }
        if (Object.hasOwn(value, k)) visit(root, child, value[k]!, [...path, k], contractChildPath(field, k), node.required.includes(k));
      }
    }
    if (node.kind === "array" && Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        if (index >= 64 || rows.length >= limit || visitedFields >= 128) { note(field, "limit"); break; }
        visit(root, node.items, item, [...path, index], field + "[" + index + "]", false);
      }
    }
    if (hasProtectedInput(value)) { note(field, "protected"); return; }
    const origin = schema.kind === "modelRef" ? context.getModel(schema.modelId)?.name ?? field : field;
    const examples = schema.parameterExamples ?? (!path.length && !root.location && request.protocol === "http" && request.body.kind === "json" ? request.body.mediaExamples : undefined);
    const entries: Sample[] = [
      ...(root.optionalOmission && node.default !== undefined ? [["default", node.default] as Sample] : []),
      ...(examples ?? []).slice(0,10).map(e => ["sample:" + e.name, e.value] as Sample),
      ...samples(node, value, required || !path.length && !!root.optionalOmission, () => node.kind === "array" ? seed(node.items, field + "[0]") : undefined),
    ];
    if (root.location && typeof value !== "string") entries.push(["empty", ""]);
    for (const [rule, input] of entries) {
      if (rows.length >= limit) { note(field, "limit"); break; }
      if (input !== undefined && hasUnsafeNumber(input)) { note(field, "unsupported"); continue; }
      if (input !== undefined && JSON.stringify(input).length > 65536) { note(field, "limit"); continue; }
      if (input !== undefined && hasProtectedInput(input)) { note(field, "protected"); continue; }
      if (root.location && (!canTransmit(input, root.location) || rule === "type" && typeof value === "string")) continue;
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
      const reason = next === undefined ? required ? "required" : undefined : result?.pass ? undefined : result?.schemaPath?.split(".").at(-1) ?? "unsupported";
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
      root.apply(candidate, next);
      add(field, rule, origin, input, reason, candidate);
    }
  }
  if (upload) {
    if (request.headers.some(binding => binding.enabled !== false && parameterDefinition(binding, resources)?.name.toLowerCase() === "content-type")) {
      note("body", "transport");
    } else uploadCandidates(upload, key => contractChildPath("body", key), note, (field, rule, input, reason, body) => {
      const candidate = copy(request);
      candidate.body = copy(body);
      add(field, rule, field, input, reason, candidate);
      if (rows.length >= (roots.length && !unboundFile ? limit / 2 : limit)) { note(field, "limit"); return false; }
      return true;
    });
    if (unboundFile || !roots.length) { if (!rows.length) note("request", "seed"); return plan; }
  }
  if (xml) xmlCandidates(xml.content, xml.schema, resources, note, (field, rule, input, reason, content) => {
    if (rows.length >= (roots.length ? limit / 2 : limit)) { note(field, "limit"); return false; }
    if (content.length > 131072) { note(field, "limit"); return true; }
    const candidate = copy(request) as HttpRequest;
    if (candidate.body.kind === "xml") candidate.body.content = content;
    add(field, rule, field, input, reason, candidate);
    return true;
  });
  if (!roots.length) return plan;
  const first = roots.find(r => !r.location && !hasProtectedInput(r.value)) ?? roots.find(r => r.location);
  if (first) {
    const baseline = first.value && typeof first.value === "object" && !Array.isArray(first.value) ?
      Object.entries(first.value).find(([,v]) => typeof v === "number") : undefined;
    const initial = copy(request);
    if (first.location || first.optionalOmission) first.apply(initial, first.value);
    add(baseline ? contractChildPath(first.field, baseline[0]) : first.field, "baseline", first.field, baseline ? baseline[1] : first.value, undefined, initial);
  }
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
