import { z } from "zod";
import type { DeepReadonly } from "../assets/snapshot.js";
import { AuthBindingSchema, type ApiRequest, type AuthBinding, type ParameterBinding } from "../contract/request.js";
import type { ContractCollection, ContractFolder, ContractProject } from "../contract/workspace.js";
import { KeyValuePairSchema, type KeyValuePair } from "../domain/primitives.js";
import type { TestCase } from "../domain/common.js";
import { environmentLayers } from "../domain/envChain.js";
import { renderQueryValue, validateRequestAddress } from "./address.js";
import { RequestSettingsOverrideSchema, resolveRequestSettings, type RequestSettingsOverride } from "./settings.js";

export const ContainerSettingsSchema = z.object({
  auth: AuthBindingSchema.optional(),
  headers: z.array(KeyValuePairSchema.extend({ key: z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/) })).optional(),
  query: z.array(KeyValuePairSchema.extend({ key: z.string().min(1), append: z.boolean().optional() })).optional(),
  pathPrefix: z.string().refine(path => !validateRequestAddress({ protocol: "http", baseUrl: "", path }), "Invalid path prefix").optional(),
  requestSettings: RequestSettingsOverrideSchema.optional(),
}).strict();
export type ContainerSettings = z.output<typeof ContainerSettingsSchema>;
type Container = DeepReadonly<ContractCollection | ContractFolder>;
type Project = DeepReadonly<ContractProject>;
type Request = DeepReadonly<ApiRequest>;
export type SettingsChain = readonly DeepReadonly<ContainerSettings>[];

const snapshotChains = new WeakMap<Project, Map<string, SettingsChain>>();

/** Only cache frozen snapshots. Renderer edits must always see current parents. */
export function settingsChainForApi(project: Project, apiId: string): SettingsChain {
  let chains = snapshotChains.get(project);
  if (!chains) {
    chains = new Map();
    const visit = (item: Container, inherited: SettingsChain) => {
      const chain = item.settings ? Object.freeze([...inherited, item.settings]) : inherited;
      for (const api of item.apis) chains!.set(api.contract.id, chain);
      for (const child of item.folders) visit(child, chain);
    };
    for (const collection of project.collections) visit(collection, Object.freeze([]));
    if (Object.isFrozen(project)) snapshotChains.set(project, chains);
  }
  return chains.get(apiId) ?? [];
}

function authSource(chain: SettingsChain, request?: Request): number {
  if (request && (request.auth.kind !== "none" || request.disableInheritedAuth)) return chain.length;
  for (let i = chain.length - 1; i >= 0; i--) if (chain[i]!.auth !== undefined) return i;
  return -1;
}

export function effectiveAuth(chain: SettingsChain, request: Request): DeepReadonly<AuthBinding> {
  return chain[authSource(chain, request)]?.auth ?? request.auth;
}

function applicable(settings: RequestSettingsOverride, protocol?: Request["protocol"]): RequestSettingsOverride {
  if (protocol === undefined || protocol === "http") return settings;
  const { connectTimeoutMs, totalTimeoutMs } = settings;
  return { ...(connectTimeoutMs === undefined ? {} : { connectTimeoutMs }), ...(totalTimeoutMs === undefined ? {} : { totalTimeoutMs }) };
}

/** Container fields may span several protocols. Only applicable fields reach an individual request. */
export function scopedRequestSettings(chain: SettingsChain, request: Request, testCase?: DeepReadonly<TestCase>,
  invocation?: RequestSettingsOverride, entryDefaults?: RequestSettingsOverride) {
  const settings = { ...entryDefaults };
  for (const layer of chain) Object.assign(settings, applicable(layer.requestSettings ?? {}, request.protocol));
  return resolveRequestSettings({ ...request.requestSettings, ...testCase?.requestSettingsOverride }, invocation, settings);
}

export function pathPrefixes(chain: SettingsChain, request?: Request) {
  const segments: { value: string; index: number }[] = [];
  chain.forEach(({ pathPrefix }, index) => {
    if (pathPrefix === undefined) return;
    if (pathPrefix === "") segments.length = 0;
    segments.push({ value: pathPrefix, index });
  });
  return request?.ignorePathPrefix ? [{ value: "", index: chain.length }] : segments;
}

/** Preserve encoded path segments. An already prefixed request must not receive a second copy. */
export function withPathPrefixes(path: string, prefixes: readonly string[]): string {
  const segments: string[] = [];
  function append(value: string) {
    if (!value) return;
    const next = value.split("/");
    let overlap = Math.min(segments.length, next.length);
    while (overlap > 0 && !next.every((part, i) => i >= overlap || segments[segments.length - overlap + i] === part)) overlap--;
    for (let i = overlap; i < next.length; i++) segments.push(next[i]!);
  }
  for (const value of prefixes) append(value.replace(/^\/+|\/+$/g, ""));
  if (!segments.length) return path;
  append(path.replace(/^\/+/, ""));
  return "/" + segments.join("/");
}

type Param = KeyValuePair & { append?: boolean };
type LayerParam = Param & { index: number; overridden: boolean };
type ParamKind = "headers" | "query";
const bodyDefaultLayer = -2;

// Imported media keys are untrusted metadata, not templates. Only forward a concrete JSON type.
export function jsonMediaType(media = "application/json"): string | undefined {
  if (/^[a-z0-9][a-z0-9!#$&^_.+-]*\/(?:[a-z0-9][a-z0-9!#$&^_.+-]*\+)?json$/i.test(media)) return media;
}

export function textMediaType(kind: "text" | "xml", media?: string): string | undefined {
  if (kind === "text") {
    if (media === undefined) return "text/plain";
    if (/^text\/[a-z0-9][a-z0-9!#$&^_.+-]*(?:;[ \t]*charset=[a-z0-9._-]+)?$/i.test(media)) return media;
  } else if (media === undefined) return "application/xml";
  else if (/^(?:text|application)\/(?:[a-z0-9][a-z0-9!#$&^_.+-]*\+)?xml$/i.test(media)) return media;
}

function declaredMediaType(request: Request) {
  if (request.protocol !== "http") return;
  const { body } = request;
  if (body.kind === "json") return jsonMediaType(body.mediaType);
  if (body.kind === "graphql") return "application/json";
  if ((body.kind === "text" || body.kind === "xml") && (body.schema || body.mediaType !== undefined)) {
    return textMediaType(body.kind, body.mediaType);
  }
}

/** Replace a whole lower-priority query group while retaining this layer's original interleaving. */
export function parameterLayers(kind: ParamKind, globals: readonly KeyValuePair[], chain: SettingsChain,
  params: readonly Param[], request?: Request, component?: (id: string) => Project["components"][number] | undefined): LayerParam[] {
  const normalize = (key: string) => kind === "headers" ? key.toLowerCase() : key;
  const layers = [globals.filter(row => row.key && row.enabled), ...chain.map(layer => layer[kind] ?? []), params];
  const appendQueryKeys = request?.appendQueryKeys ?? [];
  // Changing or explicitly disabling inherited authentication must not expose a previously shadowed manual value.
  const owner = authSource(chain, request);
  const shadowed = new Set<string>();
  if (owner >= 0 && (request?.disableInheritedAuth || chain.some(item => item.auth))) {
    if (kind === "headers") shadowed.add("authorization");
    for (const { auth } of chain.slice(0, owner)) {
      const ref = auth?.kind === "componentRef" && component?.(auth.componentId);
      const definition = ref && ref.kind === "auth" ? ref.definition : auth;
      if (definition?.kind === "apikey" && (definition.placement === "header" ? "headers" : "query") === kind) {
        shadowed.add(normalize(definition.name));
      }
    }
  }
  let result: LayerParam[] = [];
  // Merge before filtering disabled rows so an explicit opt-out survives materialization.
  const media = kind === "headers" && request && declaredMediaType(request);
  if (media && !globals.some(row => normalize(row.key) === "content-type")) {
    result.push({ key: "Content-Type", value: media, enabled: true, index: bodyDefaultLayer, overridden: false });
  }
  layers.forEach((rows, layerIndex) => {
    if (!rows.length) return;
    const index = layerIndex - 1;
    const replaces = new Set(rows.filter((row: Param) => kind === "headers" || !row.enabled ||
      !(index === chain.length ? appendQueryKeys.includes(row.key) : row.append)).map(row => normalize(row.key)));
    const inherited = new Set(result.map(row => normalize(row.key)));
    result = result.filter(row => !replaces.has(normalize(row.key)));
    const last = kind === "headers" ? new Map(rows.map((row, i) => [normalize(row.key), i])) : undefined;
    rows.forEach((row, i) => {
      const key = normalize(row.key);
      if (index < owner && shadowed.has(key)) return;
      if (last && last.get(key) !== i) return;
      result.push({ ...row, index, overridden: replaces.has(key) && inherited.has(key) });
    });
  });
  return result;
}

export interface ContainerPreviewRow {
  kind: "baseUrl" | "pathPrefix" | "path" | "auth" | ParamKind | "requestSettings" | "preOperations" | "postOperations";
  key: string;
  value: string;
  disabled: boolean;
  overridden?: boolean;
  generated?: boolean;
  source: { kind: "project" | "module" | "folder" | "api" | "case" | "environment" | "default"; id: string; name: string };
}

type Source = ContainerPreviewRow["source"];
const source = (kind: Source["kind"], item: { id: string; name: string }): Source => ({ kind, id: item.id, name: item.name });
const defaults: Source = { kind: "default", id: "", name: "" };
const masked = "[REDACTED]";
export const sensitiveParameterName = /(?:password|passwd|token|secret|cookie|authorization|api[-_]?key|private[-_]?key|credential|session[-_]?id)/i;

function previewParam(project: Project, binding: DeepReadonly<ParameterBinding>): Param {
  const component = binding.kind === "componentRef" ? project.components.find(item => item.id === binding.componentId) : undefined;
  const key = binding.kind === "inline" ? binding.name : component?.kind === "parameter" ? component.definition.name : "";
  return { key, value: binding.value ?? "", enabled: binding.enabled ?? true };
}

/** Pure definition preview. Do not run scripts, evaluate dynamic variables or resolve any credentials here. */
export function previewContainerSettings(input: {
  project: Project; collectionId: string; folderIds: readonly string[]; environmentId?: string;
  apiId?: string; request?: Request; testCase?: DeepReadonly<TestCase>;
}): ContainerPreviewRow[] {
  const { project, testCase } = input;
  const module = project.collections.find(item => item.id === input.collectionId);
  if (!module) return [];
  const containers: Container[] = [module];
  for (const id of input.folderIds) {
    const folder = containers.at(-1)!.folders.find(item => item.id === id);
    if (!folder) return [];
    containers.push(folder);
  }
  const api = containers.at(-1)!.apis.find(item => item.contract.id === input.apiId);
  if (input.apiId && !api && !input.request) return [];
  const request = input.request ?? testCase?.requestOverride ?? api?.contract.request;
  const chain = containers.map(item => item.settings ?? {});
  const sources = containers.map((item, index) => source(index ? "folder" : "module", item));
  const caseSource = testCase ? source("case", testCase) : defaults;
  const requestSource = testCase?.requestOverride && !input.request ? caseSource
    : source("api", { id: input.apiId ?? "", name: api?.contract.metadata.name ?? "" });
  const layerSource = (index: number) => index === bodyDefaultLayer ? defaults
    : index < 0 ? source("project", project) : sources[index] ?? requestSource;
  const rows: ContainerPreviewRow[] = [];
  const add = (kind: ContainerPreviewRow["kind"], key: string, value: string, owner: Source, disabled = false, overridden = false) => {
    rows.push({ kind, key, value, source: owner, disabled, overridden });
  };

  const environment = project.environments.find(item => item.id === input.environmentId);
  const address = environment && environmentLayers(environment, project).find(item => item.baseUrls[module.id] !== undefined);
  const base = request?.baseUrl || address?.baseUrls[module.id] || "";
  add("baseUrl", "baseUrl", /:\/\/[^/]*@|[?#]/.test(base) ? masked : base,
    request?.baseUrl ? requestSource : address ? source("environment", address) : defaults, false, Boolean(request?.baseUrl && address));
  const prefixes = pathPrefixes(chain, request);
  for (const segment of prefixes) add("pathPrefix", "pathPrefix", segment.value, layerSource(segment.index), !segment.value);
  if (request) add("path", "path", withPathPrefixes(request.path, prefixes.map(item => item.value)), requestSource);

  const index = authSource(chain, request);
  const binding = index === chain.length ? request?.auth : chain[index]?.auth;
  const authOwner = index < 0 ? defaults : layerSource(index);
  const component = binding?.kind === "componentRef" && project.components.find(item => item.id === binding.componentId);
  const auth = component && component.kind === "auth" ? component.definition : binding;
  add("auth", "auth", auth?.kind ?? "none", authOwner, auth?.kind === "none", index > 0 && chain.slice(0, index).some(item => item.auth));
  const generated = auth && auth.kind !== "none" && auth.kind !== "componentRef"
    ? auth.kind === "apikey" ? { kind: auth.placement === "header" ? "headers" : "query", key: auth.name } : { kind: "headers", key: "Authorization" }
    : undefined;

  for (const kind of ["headers", "query"] as const) {
    const params = parameterLayers(kind, project.globals[kind], chain, request?.[kind].map(item => previewParam(project, item)) ?? [],
      request, id => project.components.find(item => item.id === id));
    let collision = false;
    for (const row of params) {
      if (generated?.kind === kind && (kind === "query" ? row.key === generated.key : row.key.toLowerCase() === generated.key.toLowerCase())) {
        collision = true;
        continue;
      }
      const value = kind === "query" ? renderQueryValue(row.value, token => token, literal => literal) : row.value;
      const sensitive = sensitiveParameterName.test(row.key) || /^(?:basic|bearer)\s+/i.test(value);
      add(kind, row.key, sensitive ? masked : value, layerSource(row.index), !row.enabled, row.overridden);
    }
    if (generated?.kind === kind) rows.push({ kind, key: generated.key, value: masked, source: authOwner,
      disabled: false, overridden: collision, generated: true });
  }
  const settings = new Map<string, ContainerPreviewRow>();
  const setFields = (fields: RequestSettingsOverride, owner: Source) => {
    for (const [key, value] of Object.entries(applicable(fields, request?.protocol))) {
      if (value !== undefined) settings.set(key, { kind: "requestSettings", key, value: String(value), source: owner,
        disabled: false, overridden: settings.has(key) && settings.get(key)!.source.kind !== "default" });
    }
  };
  setFields(resolveRequestSettings(), defaults);
  chain.forEach((item, i) => setFields(item.requestSettings ?? {}, sources[i]!));
  setFields(request?.requestSettings ?? {}, requestSource);
  setFields(testCase?.requestSettingsOverride ?? {}, caseSource);
  rows.push(...settings.values());

  const owners = [...containers.map((item, i) => ({ item, owner: sources[i]! })), ...(testCase ? [{ item: testCase, owner: caseSource }] : [])];
  for (const kind of ["preOperations", "postOperations"] as const) {
    for (const { item, owner } of kind === "preOperations" ? owners : owners.slice().reverse()) {
      for (const operation of item[kind]) add(kind, operation.id, operation.type, owner);
    }
  }
  return rows;
}
