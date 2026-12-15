import type { ApiRequest, InlineParameter } from "../contract/request.js";

export type RequestAddressError = "baseUrl" | "path" | "dotSegment" | "fragment" | "queryInPath" | "query" | "template";
type Address = Pick<ApiRequest, "protocol" | "baseUrl" | "path">;
type ParsedAddress =
  | { ok: true; baseUrl?: string; path: string; query: InlineParameter[]; hasQuery: boolean }
  | { ok: false; error: RequestAddressError };

const variable = /\{\{\s*[A-Za-z0-9_.$-]+\s*\}\}/g;
const originVariable = /^\{\{\s*[A-Za-z0-9_.$-]+\s*\}\}(?=\/|$)/;
const authority = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i;
const controls = /[\u0000-\u001F\u007F]/;

export function resolvePathVariables(path: string, resolve: (token: string) => string): string {
  return path.replace(variable, token => encodeURIComponent(resolve(token)));
}

function malformedTemplate(value: string): boolean {
  return /\{\{|\}\}/.test(value.replace(variable, ""));
}

export function hasUrlDotSegment(path: string): boolean {
  if (/[\t\n\r]/.test(path)) return true;
  return path.split("/").some(segment => /^\.{1,2}$/.test(segment.replace(/%2e/gi, ".")));
}

function baseError(base: string, protocol: Address["protocol"]): RequestAddressError | undefined {
  if (!base) return; // Inherit the selected environment.
  if (/[?\\]/.test(base) || controls.test(base)) return "baseUrl";
  const scheme = protocol === "websocket" ? "wss" : "https";
  const sample = base.replace(originVariable, scheme + "://example.test").replace(variable, "1234");
  const origin = sample.match(authority)?.[0];
  if (!origin || origin.endsWith("//") || origin.includes("@") || /\s/.test(origin)) return "baseUrl";
  const path = sample.slice(origin.length);
  if (hasUrlDotSegment(path)) return "dotSegment";
  if (/%(?![a-f0-9]{2})/i.test(path)) return "baseUrl";
  try {
    const parsed = new URL(sample);
    const allowed = protocol === "websocket" ? ["ws:", "wss:"] : ["http:", "https:"];
    if (!allowed.includes(parsed.protocol)) return "baseUrl";
  } catch {
    return "baseUrl";
  }
}

// Apply only to resolved HTTP(S) bases, never to editor input or saved definitions.
// Keep the authority and path intact until validation can reject unsafe input
// (e.g. dot segments or internal controls) before WHATWG URL normalizes it.
export function normalizeResolvedBaseUrl(value: string, protocol: Address["protocol"]): string {
  if (protocol === "websocket") return value;
  const whitespace = /[\t\n\r ]/;
  let start = 0, end = value.length;
  while (start < end && whitespace.test(value[start]!)) start++;
  while (end > start && whitespace.test(value[end - 1]!)) end--;
  return value.slice(start, end).replace(/^(https?:)[\\/]?(?=[^\\/])/i, "$1//");
}

export function validateRequestAddress({ baseUrl, path, protocol }: Address): RequestAddressError | undefined {
  if (baseUrl.includes("#") || path.includes("#")) return "fragment";
  if (malformedTemplate(baseUrl) || malformedTemplate(path)) return "template";
  if (path.includes("?")) return "queryInPath";
  if (path.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.includes("\\")
    || controls.test(path) || /%(?![a-f0-9]{2})/i.test(path)) return "path";
  if (hasUrlDotSegment(path)) return "dotSegment";
  return baseError(baseUrl, protocol);
}

function decodeQuery(text: string): string {
  return decodeURIComponent(text.replace(/\+/g, " "));
}

// Only raw {{tokens}} are active. In the editable value, a backslash quotes
// an encoded literal token. Double existing backslashes next to either kind.
function decodeQueryValue(raw: string): string {
  const parts = raw.split(new RegExp("(" + variable.source + ")"));
  return parts.map((part, index) => {
    if (index % 2) return part;
    const decoded = decodeQuery(part).replace(variable, (token, offset: number, text: string) =>
      trailingSlashes(text.slice(0, offset)) + "\\" + token);
    return index < parts.length - 1 ? decoded + trailingSlashes(decoded) : decoded;
  }).join("");
}

function trailingSlashes(text: string): string {
  let index = text.length;
  while (index && text[index - 1] === "\\") index--;
  return text.slice(index);
}

export function renderQueryValue(value: string, token: (part: string) => string, literal: (part: string) => string): string {
  let result = "", cursor = 0;
  for (const match of value.matchAll(variable)) {
    const before = value.slice(cursor, match.index);
    const count = trailingSlashes(before).length;
    result += literal(before.slice(0, before.length - Math.ceil(count / 2)));
    result += count % 2 ? literal(match[0]) : token(match[0]);
    cursor = match.index + match[0].length;
  }
  return result + literal(value.slice(cursor));
}

export function parseRequestAddress(
  value: string, protocol: ApiRequest["protocol"] = "http", mode: "full" | "path" = "path",
): ParsedAddress {
  // Split the source before WHATWG URL can normalize dot segments or encode braces.
  if (value.includes("#")) return { ok: false, error: "fragment" };
  const split = value.indexOf("?");
  const target = split < 0 ? value : value.slice(0, split);
  const baseUrl = target.match(authority)?.[0] ?? (mode === "full" ? target.match(originVariable)?.[0] : undefined);
  if (mode === "full" && !baseUrl) return { ok: false, error: "baseUrl" };
  const path = baseUrl ? target.slice(baseUrl.length) || "/" : target;
  const error = validateRequestAddress({ protocol, baseUrl: baseUrl ?? "", path });
  if (error) return { ok: false, error };
  const query: InlineParameter[] = [];
  const raw = split < 0 ? "" : value.slice(split + 1);
  if (malformedTemplate(raw)) return { ok: false, error: "template" };
  if (controls.test(raw)) return { ok: false, error: "query" };
  for (const pair of raw.split("&")) {
    if (!pair) continue;
    const equal = pair.indexOf("=");
    const key = equal < 0 ? pair : pair.slice(0, equal);
    if (!key || key.includes("{{")) return { ok: false, error: "query" };
    try {
      query.push({
        kind: "inline", id: crypto.randomUUID(), name: decodeQuery(key), value: equal < 0 ? "" : decodeQueryValue(pair.slice(equal + 1)),
        schema: { kind: "scalar", type: "string" }, required: false, enabled: true, description: "",
      });
    } catch {
      return { ok: false, error: "query" };
    }
  }
  return { ok: true, ...(baseUrl ? { baseUrl } : {}), path, query, hasQuery: split >= 0 };
}

export function formatRequestAddress(request: Pick<ApiRequest, "baseUrl" | "path" | "query">): string {
  const base = request.baseUrl.replace(/\/$/, "");
  const path = request.path.startsWith("/") ? request.path : "/" + request.path;
  const query = request.query.flatMap(row => row.kind === "inline" && row.enabled && row.name
    ? [encodeURIComponent(row.name) + "=" + renderQueryValue(row.value ?? "", part => part, encodeURIComponent)] : []);
  return base + path + (query.length ? "?" + query.join("&") : "");
}
