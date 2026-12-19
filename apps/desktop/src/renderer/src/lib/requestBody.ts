import { toRaw } from "vue";
import type { ApiAsset, MultipartEntry } from "@apicc/core";
import type { ApiRequest } from "@apicc/core";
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
function hiddenPart(body: Body) {
  return body.kind === "multipart" && body.entries.some(entry => {
    const hidden = alternateParts.get(toRaw(entry));
    return !!hidden && partValue(hidden.entry) !== hidden.initial;
  });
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
export function carryBodyDrafts(source: ApiAsset, next: ApiAsset) {
  function carry(from?: ApiRequest, to?: ApiRequest) {
    if(from?.protocol!=="http" || to?.protocol!=="http" || from.body.kind!==to.body.kind)return;
    const raw=toRaw(from.body), dest=toRaw(to.body);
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
  carry(source.contract.request,next.contract.request);
  for(const item of next.cases) carry(source.cases.find(c=>c.id===item.id && c.scope===item.scope)?.requestOverride,item.requestOverride);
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

export function hasHiddenBodyEdits(body: Body): boolean {
  if (hiddenPart(body)) return true;
  const cache = alternatives.get(toRaw(body));
  if (!cache) return false;
  for (const entry of cache.values()) {
    if (entry.body.kind !== body.kind && (hiddenPart(entry.body) || entry.inputs.length || entry.initial !== JSON.stringify(entry.body))) return true;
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
