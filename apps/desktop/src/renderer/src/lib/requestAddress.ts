import type { ApiRequest } from "@apitern/core";
import { parseRequestAddress, validateRequestAddress } from "@apitern/core/request/address";

type Query = ApiRequest["query"];
type Loaded = Extract<ReturnType<typeof parseRequestAddress>, { ok:true }>;

export function applyAddress(request: ApiRequest, address: Loaded, merge: boolean) {
  if (address.baseUrl !== undefined) request.baseUrl = address.baseUrl;
  request.path = address.path;
  if (!address.hasQuery) return;
  if (merge) {
    request.query.push(...address.query);
    return;
  }
  const retained: Query = [];
  const prior = new Map<string, Query>();
  for (const item of request.query) {
    if (item.kind !== "inline" || item.enabled === false) retained.push(item);
    else {
      const entries = prior.get(item.name) ?? [];
      entries.push(item);
      prior.set(item.name, entries);
    }
  }
  // Keep IDs and schema metadata by occurrence, including repeated names.
  request.query = [...address.query.map(item => {
    const old = prior.get(item.name)?.shift();
    if (!old) return item;
    return { ...old, value:item.value };
  }), ...retained];
}

export function splitPath(request: ApiRequest, strategy?: "merge" | "replace") {
  if (!request.path.includes("?") && !/^[a-z][a-z0-9+.-]*:\/\//i.test(request.path)) return;
  const parsed = parseRequestAddress(request.path, request.protocol);
  if (!parsed.ok) return;
  if (!strategy && ((parsed.hasQuery && request.query.some(item => item.enabled !== false)) ||
    (parsed.baseUrl && request.baseUrl && parsed.baseUrl !== request.baseUrl))) return;
  applyAddress(request, parsed, strategy === "merge");
}

export function addressError(request?: ApiRequest | null) {
  return request ? validateRequestAddress(request) : undefined;
}

export function protocolBaseUrl(baseUrl: string, next: ApiRequest["protocol"]) {
  return next === "websocket"
    ? baseUrl.replace(/^http(s?):\/\//i, (_, secure: string) => secure ? "wss://" : "ws://")
    : baseUrl.replace(/^ws(s?):\/\//i, (_, secure: string) => secure ? "https://" : "http://");
}
