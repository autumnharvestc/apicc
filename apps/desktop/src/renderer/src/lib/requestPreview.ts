import type { ApiRequest, ContractProject, ParameterBinding, ParameterLocation } from "@apitern/core";
import { resolveExecutionEnvironment } from "@apitern/core/domain/execution-selection";
import { effectiveAuth, parameterLayers, pathPrefixes, type ContainerSettings } from "@apitern/core/schema";
import { isCredentialFieldName } from "@apitern/core/import/schema-mapping";
import { normalizeResolvedBaseUrl, renderQueryValue, validateRequestAddress } from "@apitern/core/request/address";

type Source = "parameter" | "environment" | "collection" | "project" | "dynamic" | "missing" | "cycle";
type Row = { key:string; scope:Source; name?:string };
type Layer = { scope: Source; values:Record<string,string>; name?:string };
const variables = /\{\{\s*([A-Za-z0-9_.$-]+)\s*\}\}/g;
const dynamic = new Set(["$timestamp","$isoTimestamp","$uuid","$randomInt"]);
const maxDepth = 32, maxExpansion = 8192, maxTokens = 4096;

function effectiveParameters(project: ContractProject, location: ParameterLocation, bindings: ParameterBinding[]) {
  return bindings.map(binding => {
    let name: string;
    if (binding.kind === "inline") name = binding.name;
    else {
      const component = project.components.find(item => item.id === binding.componentId);
      if (component?.kind !== "parameter" || component.definition.location !== location) throw Error("preview-unavailable");
      name = component.definition.name;
    }
    return { name, value: binding.value ?? "", enabled: binding.enabled !== false };
  });
}

export function previewRequest(request: ApiRequest, project: ContractProject, collection?: { id:string; variables:Record<string,string> },
  environmentId?:string, parameters:Record<string,string> = {}, settings: readonly ContainerSettings[] = []) {
  const environment = resolveExecutionEnvironment(project, collection?.id ?? "", environmentId);
  const layers: Layer[] = [{scope:"parameter",values:parameters}];
  if (environment.environment) {
    const parents = environment.chain.slice(1).map(name=>project.environments.find(env=>env.name===name)!);
    const chain = [environment.environment, ...parents];
    const base = collection && chain.find(env=>Object.hasOwn(env.baseUrls, collection.id));
    if (base) layers.push({scope:"environment",values:{baseUrl:base.baseUrls[collection.id]!},name:base.name});
    for (const env of chain) layers.push({scope:"environment",name:env.name,values:env.variables});
  }
  if (collection) layers.push({scope:"collection",values:collection.variables});
  layers.push({scope:"project",values:project.variables});
  const rows = new Map<string, Row>();
  const references = new Map<string,string | null>();
  let remaining = maxTokens;
  // Only the origin and inherited cookie names need an expanded string. Never turn an
  // overlong or unresolved expansion into a plausible-looking address by truncating it.
  function resolve(template: string, seen: string[] = []): string | null {
    let output: string | null = template.length > maxExpansion ? null : "";
    let cursor = 0;
    for (const match of template.matchAll(variables)) {
      if (--remaining < 0) throw Error("preview-limit");
      const key = match[1]!;
      let replacement = references.get(key);
      if (seen.includes(key)) {
        rows.set(key, {key, scope:"cycle"});
        replacement = null;
      } else if (replacement === undefined) {
        const layer = layers.find(item => Object.hasOwn(item.values, key));
        const scope = seen.length >= maxDepth ? "missing" : layer?.scope ?? (dynamic.has(key) ? "dynamic" : "missing");
        rows.set(key, {key, scope, ...(layer?.name && scope === layer.scope ? {name: layer.name} : {})});
        replacement = layer && seen.length < maxDepth ? resolve(layer.values[key]!, [...seen,key]) : null;
        references.set(key, replacement);
      }
      if (output === null || replacement === null || output.length + match.index - cursor + replacement.length > maxExpansion) output = null;
      else output += template.slice(cursor, match.index) + replacement;
      cursor = match.index + match[0].length;
    }
    return output === null || output.length + template.length - cursor > maxExpansion ? null : output + template.slice(cursor);
  }
  const explicit = resolve(request.baseUrl);
  const resolved = explicit === "" && environment.baseUrl ? resolve(environment.baseUrl) : explicit;
  const target = normalizeResolvedBaseUrl(resolved ?? "", request.protocol);
  const sensitive = [...rows.keys()].some(key => isCredentialFieldName(key.replace(/([a-z])([A-Z])/g,"$1-$2")));
  let origin = "";
  if (target && !sensitive && !target.includes("{{") && !validateRequestAddress({baseUrl:target,path:"",protocol:request.protocol})) {
    origin = new URL(target).origin;
  }

  // Follow request/materialize.ts, parameters.ts and body.ts. Descriptions, schemas,
  // attachment paths, credential references and literal query fragments are not templates.
  const globals = project.globals;
  for (const prefix of pathPrefixes(settings, request)) resolve(prefix.value);
  resolve(request.path);
  for (const item of request.pathParams) if (item.enabled !== false) resolve(item.value ?? "");
  function scanQuery(value: string) {
    renderQueryValue(value, token => { resolve(token); return ""; }, () => "");
  }
  const active = (kind: "headers" | "query") => parameterLayers(kind, globals[kind], settings,
    effectiveParameters(project, kind === "headers" ? "header" : "query", request[kind]).map(({name,value,enabled}) => ({ key:name,value,enabled })),
    request, id => project.components.find(item => item.id === id)).filter(item => item.enabled);
  for (const item of active("query")) scanQuery(item.value);
  const headers = active("headers");
  for (const item of headers) resolve(item.value);
  if (!headers.some(item => item.key.toLowerCase() === "cookie")) {
    const cookies = new Map<string,string>();
    for (const item of globals.cookies) {
      if (!item.enabled || !item.key) continue;
      const name = resolve(item.key) ?? item.key;
      if (name) cookies.set(name, item.value);
    }
    for (const item of effectiveParameters(project, "cookie", request.cookies)) {
      if (item.enabled) cookies.set(item.name, item.value);
      else cookies.delete(item.name);
    }
    for (const value of cookies.values()) resolve(value);
  }
  let auth = effectiveAuth(settings, request);
  if (auth.kind === "componentRef") {
    const id = auth.componentId;
    const component = project.components.find(item => item.id === id);
    if (component?.kind !== "auth") throw Error("preview-unavailable");
    auth = component.definition;
  }
  if (auth.kind === "basic") resolve(auth.username);
  else if (auth.kind === "apikey") resolve(auth.name);

  if (request.protocol === "websocket") resolve(request.message ?? "");
  else if (request.protocol === "soap") {
    resolve(request.envelope);
    resolve(request.soapAction ?? "");
  } else {
    const body = request.body;
    switch (body.kind) {
      case "json": case "xml": case "text": resolve(body.content); break;
      case "graphql":
        resolve(body.query);
        resolve(body.variables ?? "");
        resolve(body.operationName ?? "");
        break;
      case "multipart":
        for (const field of body.entries) if (field.enabled && field.kind === "text") resolve(field.value);
        break;
      case "urlencoded": {
        const reserved = new Set(body.fields.map(field => field.name));
        for (const field of body.fields) if (field.enabled) resolve(field.value);
        for (const field of globals.body) if (field.enabled && field.key && !reserved.has(field.key)) resolve(field.value);
        break;
      }
    }
  }
  return { origin, rows:[...rows.values()], environment:environment.environment?.name };
}
