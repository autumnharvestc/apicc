import type { ApiRequest, RequestSettingsOverride } from "@apicc/core";

// In-memory display hint only. Never copy credentials or file bodies into the history index.
export function requestVersion(request: ApiRequest | undefined, parameters: Record<string,string>,
  settings: RequestSettingsOverride = {}, environmentId?: string | null): number {
  const text = JSON.stringify([request, parameters, settings, environmentId || null]);
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return value;
}
