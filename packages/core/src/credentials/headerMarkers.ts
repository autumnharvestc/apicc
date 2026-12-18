import { isCredentialFieldName } from "../import/schemaMapping.js";
import type { KeyValuePair } from "../domain/primitives.js";

/** Query parameters also occur in the final URL, including encoded delimiters. */
export function observeCredentialQuery(query: readonly KeyValuePair[], addMarker: (value: string) => void): void {
  for (const { key, value } of query) {
    if (!value || !isCredentialFieldName(key)) continue;
    addMarker(value);
    try { addMarker(encodeURIComponent(value)); } catch { /* The HTTP client rejects malformed Unicode. */ }
    addMarker(new URLSearchParams({ v: value }).toString().slice(2));
  }
}

// Use the same private boundary for requests, intermediate hops, and terminal responses.
export function observeCredentialHeader(name: string, value: string, addMarker: (value: string) => void): void {
  const normalized = name.toLowerCase();
  if (normalized === "cookie" || normalized === "set-cookie") {
    addMarker(value);
    const cookieSegments = normalized === "set-cookie" ? [value.split(";", 1)[0] ?? ""] : value.split(";");
    for (const segment of cookieSegments) {
      const equals = segment.indexOf("=");
      if (equals <= 0) continue;
      addMarker(segment.trim());
      addMarker(segment.slice(equals + 1).trim());
    }
    return;
  }

  if (isCredentialFieldName(normalized) || normalized === "x-api-key") addMarker(value);
  if (!["authorization", "proxy-authorization", "www-authenticate", "proxy-authenticate", "authentication-info", "proxy-authentication-info"].includes(normalized)) return;
  addMarker(value);
  const match = /^\s*([^\s]+)\s+(.+?)\s*$/.exec(value);
  if (!match) return;
  const scheme = match[1]!;
  const payload = match[2]!;
  addMarker(payload);
  if (scheme.toLowerCase() !== "basic" || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return;
  const bytes = Buffer.from(payload, "base64");
  const canonical = bytes.toString("base64").replace(/=+$/, "");
  if (canonical !== payload.replace(/=+$/, "")) return;
  const decoded = bytes.toString("utf8");
  if (!Buffer.from(decoded, "utf8").equals(bytes)) return;
  addMarker(decoded);
  const separator = decoded.indexOf(":");
  if (separator >= 0) {
    addMarker(decoded.slice(0, separator));
    addMarker(decoded.slice(separator + 1));
  }
}
