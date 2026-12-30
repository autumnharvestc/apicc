import { toRaw } from "vue";
import { graphqlOperationKey } from "@apitern/core/schema";
import type { ApiAsset, MultipartEntry } from "@apitern/core";
import type { ApiRequest } from "@apitern/core";
type Body = Extract<ApiRequest,{protocol:"http"}>["body"];
export const bodyKinds = ["none","json","xml","text","graphql","urlencoded","multipart","binary"] as const;

function emptyBody(previous: Body, kind: string): Body {
  if (previous.kind === kind) return previous;
  switch(kind) {
    case "none": return {kind};
    case "json": case "xml": case "text": return {kind,content:""};
    case "graphql": return {kind,query:"",variables:""};
    case "urlencoded": return {kind,fields:[]};
    case "multipart": return {kind,entries:[]};
    case "binary": return {kind,file:{path:""},contentType:"application/octet-stream"};
    default: return previous;
  }
}

export function hasAlternateBody(request: ApiRequest | null | undefined): boolean {
  return request?.protocol === "http" && hasHiddenBodyEdits(request.body);
}
export function finishBodyEdit(request: ApiRequest): void {
  if(request.protocol !== "http")return;
  alternatives.delete(toRaw(request.body));
  operationDrafts.delete(toRaw(request.body));
  if(request.body.kind === "multipart") for(const entry of request.body.entries) alternateParts.delete(toRaw(entry));
}

type Control = {value: string; error: string};
export interface BodyControls {
  prefix: string;
  drafts: Record<string, Control>;
  clear: (path: string) => void;
  restore: (path: string, value: string, error: string | null) => void;
}
interface Draft {
  body: Body;
  initial: string;
  inputs: Array<[string, Control]>;
}

// The active body owns its alternate drafts. Cloning a request for persistence,
// invocation, a different editor or a successful reload deliberately leaves them behind.
const alternatives = new WeakMap<Body, Map<string, Draft>>();
const alternateParts = new WeakMap<MultipartEntry, {entry:MultipartEntry; initial:string; otherInitial:string}>();
const changes = new WeakMap<object, number>();
let revision = 0;
type GraphqlBody = Extract<Body, { kind: "graphql" }>;
const operationDrafts = new WeakMap<Body, Map<string, string | undefined>>();
const operationKey = (body: GraphqlBody) => graphqlOperationKey(body) ?? body.operationName ?? "";
export function selectGraphqlOperation(body: Body | null | undefined, name: string) {
  if (body?.kind !== "graphql") return;
  const raw = toRaw(body);
  const previous = operationKey(body);
  const next = operationKey({ ...body, operationName: name });
  if (previous !== next) {
    const cache = operationDrafts.get(raw) ?? new Map<string, string | undefined>();
    if (body.variables !== "") cache.set(previous, body.variables);
    else cache.delete(previous);
    const variables = cache.has(next) ? cache.get(next) : "";
    cache.delete(next);
    operationDrafts.set(raw, cache);
    changes.set(raw, ++revision);
    if (variables === undefined) delete body.variables;
    else body.variables = variables;
  }
  if (name) body.operationName = name;
  else delete body.operationName;
}
function hiddenVariables(body: Body) {
  return body.kind === "graphql" && [...(operationDrafts.get(toRaw(body))?.values() ?? [])].some(Boolean);
}
function changedPartDraft(entry: MultipartEntry) {
  const hidden = alternateParts.get(toRaw(entry));
  return hidden && partValue(hidden.entry) !== hidden.initial ? hidden.entry : undefined;
}
function hiddenPart(body: Body) {
  return body.kind === "multipart" && body.entries.some(changedPartDraft);
}
function partValue({kind, ...entry}:MultipartEntry) {
  const {id, name, enabled, ...value} = entry;
  return JSON.stringify(value);
}
export function bodyRevision(body:Body) {
  let current = changes.get(toRaw(body)) ?? 0;
  if (body.kind === "multipart") for (const entry of body.entries) current = Math.max(current,changes.get(toRaw(entry)) ?? 0);
  return current;
}
export function requestRevision(request?:ApiRequest) {
  return request?.protocol === "http" ? bodyRevision(request.body) : 0;
}
export function assetBodyRevision(asset:ApiAsset) {
  return [requestRevision(asset.contract.request),...asset.cases.map(c=>requestRevision(c.requestOverride))].join(",");
}
export function hasAssetBodyEdits(asset:ApiAsset|null|undefined) {
  return hasAlternateBody(asset?.contract?.request) || !!asset?.cases?.some(c=>hasAlternateBody(c.requestOverride));
}
// A successful merge may replace the live editor object. Preserve edits made
// while saving, but never put alternate bodies into the project or the IPC payload.
export function carryRequestBodyDrafts(from?: ApiRequest, to?: ApiRequest) {
  if(from?.protocol!=="http" || to?.protocol!=="http" || from.body.kind!==to.body.kind)return;
  const raw=toRaw(from.body), dest=toRaw(to.body);
  const variables = operationDrafts.get(raw);
  if (variables) operationDrafts.set(dest, variables);
  const cache=alternatives.get(raw);
  if(cache) {
    const active=cache.get(dest.kind);
    if(active)active.body=dest;
    alternatives.set(dest,cache);
  }
  changes.set(dest,bodyRevision(raw));
  if(raw.kind==="multipart" && dest.kind==="multipart") for(const entry of dest.entries) {
    const previous=raw.entries.find(e=>e.id===entry.id && e.kind===entry.kind);
    const part=previous && alternateParts.get(toRaw(previous));
    if(part)alternateParts.set(toRaw(entry),part);
  }
}
export function carryBodyDrafts(source: ApiAsset, next: ApiAsset) {
  carryRequestBodyDrafts(source.contract.request,next.contract.request);
  for(const item of next.cases) carryRequestBodyDrafts(source.cases.find(c=>c.id===item.id && c.scope===item.scope)?.requestOverride,item.requestOverride);
  return next;
}

export function editBodyKind(previous: Body, kind: string, controls?: BodyControls): Body {
  const fresh = emptyBody(previous, kind);
  if (fresh === previous) return previous;
  const raw = toRaw(previous);
  const cache = alternatives.get(raw) ?? new Map<string, Draft>();
  const inputs: Draft["inputs"] = [];
  if (controls) {
    for (const [path, input] of Object.entries(controls.drafts)) {
      if (path.startsWith(controls.prefix + ".")) inputs.push([path.slice(controls.prefix.length), { ...input }]);
    }
    controls.clear(controls.prefix);
  }
  cache.set(raw.kind, { body: raw, initial: cache.get(raw.kind)?.initial ?? JSON.stringify(raw), inputs });
  const next = cache.get(kind) ?? {body: fresh, initial: JSON.stringify(fresh), inputs: []};
  if (controls) for (const [suffix, input] of next.inputs) {
    controls.restore(controls.prefix + suffix, input.value, input.error || null);
  }
  next.inputs = [];
  cache.set(kind, next);
  alternatives.delete(raw);
  alternatives.set(next.body, cache);
  changes.set(next.body, ++revision);
  return next.body;
}

function changedBodyDraft(entry: Draft) {
  return hiddenPart(entry.body) || hiddenVariables(entry.body) || entry.inputs.length > 0 || entry.initial !== JSON.stringify(entry.body);
}

// The first switch captures the value *after* any edits already made in that
// field. A deleted API can still offer that content for copying, even if the
// cache has no earlier value to compare against. Keep dirty checks separate.
function hasBodyInput(body: Body): boolean {
  if (body.kind === "none") return false;
  if (body.kind === "graphql") return !!(body.query || body.variables || body.operationName || body.variableSchemas);
  if (body.kind === "binary") return !!(body.file.path || body.file.sampleBytes !== undefined || body.upload
    || body.contentType !== "application/octet-stream");
  if (body.schema || body.mediaType || body.mediaExamples || body.required) return true;
  return body.kind === "urlencoded" ? body.fields.length > 0 : body.kind === "multipart" ? body.entries.length > 0 : !!body.content;
}

function reviewPartDraft(row: MultipartEntry) {
  const entry = alternateParts.get(toRaw(row))?.entry;
  if (!entry) return;
  const populated = entry.kind === "text" ? entry.value : entry.file.path || entry.file.sampleBytes !== undefined
    || entry.filename || entry.contentType || entry.upload;
  return populated ? entry : changedPartDraft(row);
}

// Reviewing a deleted API must not switch the live body, move its controls or
// consume a cached draft. Only the detached preview belongs to the reader.
export function reviewBodyDrafts(current: Body, prefix: string) {
  const choices = [...(alternatives.get(toRaw(current))?.values() ?? [])]
    .filter(entry => entry.body.kind !== current.kind && (hasBodyInput(entry.body) || changedBodyDraft(entry)))
    .map(entry => ({
      body: entry.body,
      drafts: Object.fromEntries(entry.inputs.map(([suffix, value]) => [prefix + suffix, value])),
    }));
  choices.unshift({ body: current, drafts: {} });
  // Read the original object keys before cloning. Operations and form parts
  // have independent drafts even when the visible body kind never changes.
  const previews = choices.map(choice => {
    const { body } = choice;
    const variables = body.kind === "graphql"
      ? [...(operationDrafts.get(toRaw(body)) ?? [])].flatMap(([name, value]) => value ? [{ name, value }] : [])
      : [];
    const parts = body.kind === "multipart" ? body.entries.flatMap((row, index) => {
      const entry = reviewPartDraft(row);
      return entry ? [{ index, name: row.name, entry }] : [];
    }) : [];
    return { ...choice, variables, parts };
  });
  return JSON.parse(JSON.stringify(previews)) as typeof previews;
}

export function hasHiddenBodyEdits(body: Body): boolean {
  if (hiddenPart(body) || hiddenVariables(body)) return true;
  const cache = alternatives.get(toRaw(body));
  if (!cache) return false;
  for (const entry of cache.values()) {
    if (entry.body.kind !== body.kind && changedBodyDraft(entry)) return true;
  }
  return false;
}

export function changePartKind(previous: MultipartEntry, kind: "text" | "file"): MultipartEntry {
  if (previous.kind === kind) return previous;
  const raw = toRaw(previous);
  const common = {id: raw.id, enabled: raw.enabled, name: raw.name};
  const other = alternateParts.get(raw);
  const next: MultipartEntry = other ? { ...other.entry, ...common }
    : kind === "file" ? { ...common, kind, file: {path:""} } : { ...common, kind, value:"" };
  alternateParts.delete(raw);
  alternateParts.set(next, {entry:raw,initial:other?.otherInitial ?? partValue(raw),otherInitial:other?.initial ?? partValue(next)});
  changes.set(next, ++revision);
  return next;
}

export function bodyExampleText(kind: "text" | "json" | "xml", example: unknown): string | undefined {
  return kind === "json" ? JSON.stringify(example, null, 2) : typeof example === "string" ? example : undefined;
}
