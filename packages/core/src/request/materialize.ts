import type { DeepReadonly, ProjectAssetContextReadView } from "../assets/context.js";
import type { ApiContract, ApiRequest, AuthBinding, HttpMethod, InlineAuthBinding, SecretRef } from "../contract/model.js";
import type { CredentialBindings } from "../credentials/types.js";
import type { KeyValuePair, ProjectGlobals } from "../domain/model.js";
import { hasUrlDotSegment, normalizeResolvedBaseUrl, renderQueryValue, resolvePathVariables, validateRequestAddress } from "./address.js";
import { materializeBody, type RuntimeBody } from "./body.js";
import { materializeParameters, RequestMaterializationError, type MaterializedParameter } from "./parameters.js";
import { effectiveAuth, parameterLayers, pathPrefixes, withPathPrefixes } from "./containerSettings.js";
import { protocolHeaders, type InstalledProtocol } from "../contract/enterprise.js";
import { isControlHeader } from "../protocol/controlHeaders.js";

export interface MaterializeInputs {
  approvedProtocol?: InstalledProtocol;
  resolve(template: string): string;
  /** Interactive request debugging must not silently send a placeholder as data. */
  requireResolvedAddress?: boolean;
  envBaseUrl?: string;
  globals: Partial<ProjectGlobals>;
  credentials: CredentialBindings;
}

export type RuntimeAuth =
  | { kind: "none" }
  | { kind: "bearer"; token: string }
  | { kind: "basic"; username: string; password: string }
  | { kind: "apikey"; name: string; placement: "header" | "query"; value: string };

interface MaterializedCommon {
  url: string;
  headers: Record<string, string>;
  query: KeyValuePair[];
  auth: RuntimeAuth;
  cookieHeaderMode?: "none" | "explicit" | "parameters";
}

export type MaterializedRequest =
  | (MaterializedCommon & { protocol: "http"; method: HttpMethod; body?: RuntimeBody })
  | (MaterializedCommon & { protocol: "websocket"; message?: string })
  | (MaterializedCommon & { protocol: "soap"; method: "POST"; envelope: string; soapAction?: string });

export function materializeRequest(
  contract: DeepReadonly<ApiContract>,
  context: ProjectAssetContextReadView,
  inputs: MaterializeInputs,
  effectiveRequest: DeepReadonly<ApiRequest> = contract.request,
): MaterializedRequest {
  const chain = context.getContainerSettings?.(contract.id) ?? [];
  const binding = effectiveAuth(chain, effectiveRequest);
  const gate = context.checkGate("execution", contract.id, effectiveRequest);
  if (!gate.ok) {
    throw Object.assign(
      new RequestMaterializationError("ASSET_EXECUTION_BLOCKED", "The request has unresolved asset dependencies."),
      { diagnostics: gate.diagnostics },
    );
  }

  const request = effectiveRequest;
  const resolveAddress = (template: string): string => {
    const value = inputs.resolve(template);
    if (inputs.requireResolvedAddress && value.includes("{{")) {
      throw new RequestMaterializationError("REQUEST_ADDRESS_UNRESOLVED", "The request address contains an unresolved variable.");
    }
    return value;
  };
  const resolveQuery = (value: string) => renderQueryValue(value, resolveAddress, part => part);
  const pathParams = materializeParameters(request.pathParams, "path", context, resolveAddress);
  const rawPath = materializePath(request.path, pathParams, resolveAddress);
  const prefixes = pathPrefixes(chain, request).map(item => resolvePathVariables(item.value, resolveAddress));
  if (prefixes.length && validateRequestAddress({ baseUrl: "", path: rawPath, protocol: request.protocol })) {
    throw new RequestMaterializationError("REQUEST_URL_INVALID", "The request path is invalid.");
  }
  const path = withPathPrefixes(rawPath, prefixes);
  const requestBaseUrl = resolveAddress(request.baseUrl);
  const baseUrl = requestBaseUrl !== ""
    ? requestBaseUrl
    : inputs.envBaseUrl === undefined ? requestBaseUrl : resolveAddress(inputs.envBaseUrl);
  const url = joinRequestUrl(baseUrl, path, request.protocol, prefixes.some(value => /[^/]/.test(value)));
  const queryParams = materializeParameters(request.query, "query", context, resolveQuery);
  const headerParams = materializeParameters(request.headers, "header", context, inputs.resolve);
  const cookieParams = materializeParameters(request.cookies, "cookie", context, inputs.resolve);
  const merge = (kind: "query" | "headers", parameters: MaterializedParameter[], resolve: (template: string) => string) => {
    const rows = parameters.map(({ name, value, enabled }) => ({ key: name, value, enabled }));
    return parameterLayers(kind, inputs.globals[kind] ?? [], chain, rows, request, id => context.getComponent(id))
      .filter(item => item.enabled || (kind === "query" && item.index === chain.length))
      .map(({ key, value, enabled, index }) => ({ key, value: index === chain.length ? value : resolve(value), enabled }));
  };
  const query = merge("query", queryParams, resolveQuery);
  const headerRows = merge("headers", headerParams, inputs.resolve);
  const explicitCookieHeader = headerRows.find(row => row.key.toLowerCase() === "cookie")?.value;
  const headers = Object.fromEntries(headerRows.filter(row => row.key.toLowerCase() !== "cookie").map(row => [row.key, row.value]));
  let cookieHeaderMode: MaterializedCommon["cookieHeaderMode"];
  if (explicitCookieHeader !== undefined) {
    headers.Cookie = explicitCookieHeader;
    cookieHeaderMode = "explicit";
  } else {
    const cookies = mergeCookies(cookieParams, inputs.globals.cookies ?? [], inputs.resolve);
    if (cookies !== undefined) {
      headers.Cookie = cookies;
      cookieHeaderMode = "parameters";
    }
  }
  const auth = materializeAuth(binding, context, inputs);
  const common: MaterializedCommon = { url, headers, query, auth, ...(cookieHeaderMode === undefined ? {} : { cookieHeaderMode }) };

  switch (request.protocol) {
    case "http": {
      if (request.enterprise) {
        if (Object.keys(headers).some(isControlHeader))
          throw new RequestMaterializationError("ENTERPRISE_PROTOCOL_CONFLICT", "请求头与企业协议保留字段冲突");
        Object.assign(headers, protocolHeaders(request.enterprise, inputs.approvedProtocol));
      }
      const body = materializeBody(request.body, inputs.globals.body ?? [], inputs.resolve);
      return body === undefined
        ? { protocol: "http", method: request.method, ...common }
        : { protocol: "http", method: request.method, ...common, body };
    }
    case "websocket":
      return request.message === undefined
        ? { protocol: "websocket", ...common }
        : { protocol: "websocket", ...common, message: inputs.resolve(request.message) };
    case "soap":
      return request.soapAction === undefined
        ? { protocol: "soap", method: "POST", ...common, envelope: inputs.resolve(request.envelope) }
        : { protocol: "soap", method: "POST", ...common, envelope: inputs.resolve(request.envelope), soapAction: inputs.resolve(request.soapAction) };
  }
}

function materializePath(pathTemplate: string, parameters: MaterializedParameter[], resolve: (template: string) => string): string {
  let path = resolvePathVariables(pathTemplate, resolve);
  for (const parameter of parameters) {
    const token = `{${parameter.name}}`;
    const hasValue = parameter.enabled && parameter.value.length > 0;
    if (parameter.required && !hasValue) {
      throw new RequestMaterializationError("REQUEST_PATH_PARAMETER_MISSING", "A required path parameter has no value.");
    }
    path = path.replaceAll(token, hasValue ? encodeURIComponent(parameter.value) : "");
  }
  return path;
}

function joinRequestUrl(rawBaseUrl: string, path: string, protocol: ApiRequest["protocol"], prefixed: boolean): string {
  if (hasUrlDotSegment(path)) {
    throw new RequestMaterializationError("REQUEST_PATH_DOT_SEGMENT", "The request path contains a segment that URL normalization would remove.");
  }
  const baseUrl = normalizeResolvedBaseUrl(rawBaseUrl, protocol);
  if (!baseUrl || validateRequestAddress({ baseUrl, path, protocol })) {
    throw new RequestMaterializationError("REQUEST_URL_INVALID", "The request address is invalid for this protocol.");
  }
  let base: URL;
  try { base = new URL(baseUrl); }
  catch { throw new RequestMaterializationError("REQUEST_URL_INVALID", "The request base URL is invalid."); }
  if (path === "") return base.href;

  const relativePath = path.replace(/^\/+/, "");
  const basePath = base.pathname.replace(/\/+$/, "");
  base.pathname = prefixed ? withPathPrefixes(path, [basePath]) : `${basePath}/${relativePath}`;
  return base.href;
}

function mergeCookies(
  parameters: MaterializedParameter[],
  globals: readonly KeyValuePair[],
  resolve: (template: string) => string,
): string | undefined {
  const values = new Map<string, string>();
  for (const cookie of globals) {
    if (cookie.enabled && cookie.key.length > 0) {
      const key = resolve(cookie.key);
      if (key.length > 0) values.set(key, resolve(cookie.value));
    }
  }
  for (const parameter of parameters) {
    if (parameter.enabled) values.set(parameter.name, parameter.value);
    else values.delete(parameter.name);
  }
  return values.size === 0 ? undefined : [...values].map(([name, value]) => `${name}=${value}`).join("; ");
}

function materializeAuth(auth: DeepReadonly<AuthBinding>, context: ProjectAssetContextReadView, inputs: MaterializeInputs): RuntimeAuth {
  let definition: DeepReadonly<InlineAuthBinding>;
  if (auth.kind === "componentRef") {
    const component = context.getComponent(auth.componentId);
    if (!component || component.kind !== "auth") {
      throw new RequestMaterializationError("ASSET_REFERENCE_INVALID", "The authentication reference is unavailable.");
    }
    definition = component.definition;
  } else {
    definition = auth;
  }

  switch (definition.kind) {
    case "none":
      return { kind: "none" };
    case "bearer":
      return { kind: "bearer", token: resolveCredential(definition.token, inputs.credentials) };
    case "basic":
      return {
        kind: "basic",
        username: inputs.resolve(definition.username),
        password: resolveCredential(definition.password, inputs.credentials),
      };
    case "apikey":
      return {
        kind: "apikey",
        name: inputs.resolve(definition.name),
        placement: definition.placement,
        value: resolveCredential(definition.value, inputs.credentials),
      };
  }
}

function resolveCredential(ref: DeepReadonly<SecretRef>, credentials: CredentialBindings): string {
  if (ref.policy !== "test-auto") {
    throw new RequestMaterializationError("CREDENTIAL_POLICY_UNSUPPORTED", "The credential policy is not supported for this request.");
  }
  const value = credentials.resolve(ref);
  if (/\{\{\s*[A-Za-z0-9_.$-]+\s*\}\}/.test(value)) {
    throw new RequestMaterializationError("AUTH_SECRET_UNRESOLVED", "A credential resolved to an unresolved placeholder.");
  }
  return value;
}
