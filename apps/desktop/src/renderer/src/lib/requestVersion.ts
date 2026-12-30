import type { ApiRequest, RequestSettingsOverride } from "@apitern/core";

import { canonical } from "../stores/diskDrafts.js";

// Keep HTTP-only settings for a switch back, without applying them to SOAP or WebSocket.
export function effectiveDebugSettings(request: ApiRequest | undefined, settings: RequestSettingsOverride = {}): RequestSettingsOverride {
  if (!request || request.protocol === "http") return settings;
  return Object.fromEntries(Object.entries(settings).filter(([key]) => key === "connectTimeoutMs" || key === "totalTimeoutMs"));
}

export function invocationSettings(request: ApiRequest, settings: RequestSettingsOverride) {
  const effective = effectiveDebugSettings(request,settings);
  return Object.keys(effective).length ? { settings: { ...effective } } : {};
}

// In-memory display hint only. Never copy credentials or file bodies into the history index.
export function requestVersion(request: ApiRequest | undefined, parameters: Record<string,string>,
  settings: RequestSettingsOverride = {}, environmentId?: string | null, privateVersion=0): number {
  const text = JSON.stringify(canonical([request, parameters, effectiveDebugSettings(request, settings), environmentId || null,...(privateVersion?[privateVersion]:[])]));
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value;
}
