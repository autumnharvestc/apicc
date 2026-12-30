import { bodyRevision, hasAssetBodyEdits, hasHiddenBodyEdits } from "../lib/requestBody.js";
import { reactive, shallowReactive, toRaw } from "vue";
import type { ApiRequest, ComponentAsset, ModelAsset } from "@apitern/core";

export interface ModelDraft { baseline: string; value: ModelAsset }
export interface ComponentDraft { baseline: string; text: string; value?: ComponentAsset }
export interface AssetControlDraft { value: string; error: string }
export interface AssetControlDraftOwner { controlDrafts?: Record<string, AssetControlDraft> }
export interface ProtocolDraftOwner {
  protocolBaseline?: string;
  inactiveProtocols?: Partial<Record<ApiRequest["protocol"], { request: string; baseline: string }>>;
}

const protocolBodies = new WeakMap<object, Extract<ApiRequest,{protocol:"http"}>["body"]>();
// Snapshot only the protocol being left. A generated protocol starts clean
// and the last saved request takes precedence over a generated baseline.
export function switchProtocolDraft(owner: ProtocolDraftOwner, current: ApiRequest, persisted: ApiRequest | undefined, template: ApiRequest): ApiRequest {
  const drafts = owner.inactiveProtocols ??= {};
  const request = JSON.stringify(current);
  drafts[current.protocol] = { request, baseline: persisted?.protocol === current.protocol
    ? JSON.stringify(persisted) : owner.protocolBaseline ?? request };
  if(current.protocol==="http")protocolBodies.set(toRaw(drafts.http!),toRaw(current.body));
  const previous = drafts[template.protocol];
  delete drafts[template.protocol];
  owner.protocolBaseline = previous?.baseline ?? JSON.stringify(template);
  if(!previous)return template;
  const next=JSON.parse(previous.request) as ApiRequest;
  const body=protocolBodies.get(toRaw(previous));
  if(next.protocol==="http" && body && JSON.stringify(next.body)===JSON.stringify(body))next.body=body;
  return next;
}

export function inactiveBodyRevision(owner: ProtocolDraftOwner) {
  const http = owner.inactiveProtocols?.http;
  const body = http && protocolBodies.get(toRaw(http));
  return body ? bodyRevision(body) : 0;
}

export function hasInactiveProtocolEdits(owner: ProtocolDraftOwner) {
  return Object.values(owner.inactiveProtocols ?? {}).some(draft => {
    if(draft.request !== draft.baseline)return true;
    const body=protocolBodies.get(toRaw(draft));
    return body && hasHiddenBodyEdits(body);
  });
}

export function hasOnlineEditorDrafts(owner: AssetControlDraftOwner & ProtocolDraftOwner & { api: unknown; snapshot: string; removed?: boolean }) {
  return !!owner.removed || (owner.api !== null && JSON.stringify(owner.api) !== owner.snapshot) || hasAssetControlDrafts(owner) || hasInactiveProtocolEdits(owner)
    || hasAssetBodyEdits(owner.api as import("@apitern/core").ApiAsset | null);
}
export interface ProjectAssetDrafts {
  models: Map<string, ModelDraft>;
  components: Map<string, ComponentDraft>;
  controlDrafts: Record<string, AssetControlDraft>;
  selectedModelId: string;
  selectedComponentKey: string;
  pending: Map<string, "save" | "delete">;
  activeSection?: "models" | "components";
}

export const assetDraftText = (asset: ModelAsset | ComponentAsset) => JSON.stringify(asset, null, 2);

export function createProjectAssetDrafts(): ProjectAssetDrafts {
  // Model roots and SchemaEditor replacements already carry shallow reactivity.
  // Keep that boundary so rendering a large schema does not recursively proxy it.
  return shallowReactive({
    models: shallowReactive(new Map<string, ModelDraft>()),
    // Vue's recursive UnwrapRef type cannot expand recursive SchemaNode unions.
    // The runtime Map still proxies both the draft text and its working copy.
    components: reactive(new Map<string, unknown>()) as Map<string, ComponentDraft>,
    controlDrafts: reactive({} as Record<string, AssetControlDraft>),
    selectedModelId: "", selectedComponentKey: "", pending: shallowReactive(new Map<string, "save" | "delete">()),
  });
}

export function hasProjectAssetDrafts(drafts: ProjectAssetDrafts | undefined): boolean {
  return !!drafts && ([...drafts.models.values()].some(draft => assetDraftText(draft.value) !== draft.baseline)
    || [...drafts.components.values()].some(draft => draft.text !== draft.baseline)
    || hasAssetControlDrafts(drafts));
}

const within = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}.`);

export function hasAssetControlDrafts(drafts: AssetControlDraftOwner, prefix?: string, invalidOnly = false): boolean {
  return Object.entries(drafts.controlDrafts ?? {}).some(([path, draft]) => (!prefix || within(path, prefix)) && (!invalidOnly || !!draft.error));
}

export function invalidApiControlDrafts(drafts: AssetControlDraftOwner, protocol: ApiRequest["protocol"]): boolean {
  return hasAssetControlDrafts(drafts, `request.${protocol}`, true) || hasAssetControlDrafts(drafts, "responses", true);
}

export function setAssetControlDraft(drafts: AssetControlDraftOwner, path: string, value: string, error: string | null): void {
  if (!path) return;
  if (!drafts.controlDrafts) drafts.controlDrafts = reactive({} as Record<string, AssetControlDraft>);
  if (value === "" && error === null) delete drafts.controlDrafts[path];
  else drafts.controlDrafts[path] = { value, error: error ?? "" };
}

export function clearAssetControlDrafts(drafts: AssetControlDraftOwner, prefix: string): void {
  if (!prefix || !drafts.controlDrafts) return;
  for (const path of Object.keys(drafts.controlDrafts)) if (within(path, prefix)) delete drafts.controlDrafts[path];
}

export function moveAssetControlDrafts(drafts: AssetControlDraftOwner, fromPrefix: string, toPrefix: string): void {
  if (!fromPrefix || !toPrefix || fromPrefix === toPrefix || !drafts.controlDrafts) return;
  const moved = Object.entries(drafts.controlDrafts).filter(([path]) => within(path, fromPrefix));
  for (const [path] of moved) delete drafts.controlDrafts[path];
  for (const [path, draft] of moved) drafts.controlDrafts[`${toPrefix}${path.slice(fromPrefix.length)}`] = draft;
}

export function discardProjectAssetDrafts(drafts: ProjectAssetDrafts): void {
  drafts.models.clear();
  drafts.components.clear();
  for (const path of Object.keys(drafts.controlDrafts)) delete drafts.controlDrafts[path];
}
