import type { DebugFieldState, DebugResult } from "@apitern/core";
import { ApiRequestSchema } from "@apitern/core/schema";
import { safeAiValue } from "@apitern/core/ai/contract-view";
import type { ApiLocator } from "../../../shared/locations.js";
import { apiLocatorKey } from "../wf/wfBindings.js";
import type { RequestSource } from "./requestCapture.js";

type RestoreInput = Pick<DebugFieldState, "path" | "status"> & { name?: string };
export type HistoryRestore = {
  fields: RestoreInput[];
  complete(values: string[]): RequestSource | undefined;
};

// Only copy the projected template. Wire observations may contain redirects,
// resolved variables or truncated bodies and cannot stand in for missing intent.
export function prepareHistoryRestore(result: DebugResult, locator: ApiLocator): HistoryRestore | undefined {
  const { source, replay } = result;
  if (result.identityAvailable === false || replay.identityAvailable === false || result.mode !== "request" || replay.mode !== "request"
    || source.sourceKind !== "asset" || !replay.locator || apiLocatorKey(replay.locator) !== apiLocatorKey(locator)
    || apiLocatorKey(source.locator) !== apiLocatorKey(locator) || !replay.requestTemplate) return;
  const required = new Map(replay.fields.filter(field => field.needsInput).map(field => [field.path, field.status]));
  if (!replay.available && !required.size) return;

  const fields: RestoreInput[] = [];
  const setters: ((value: string) => void)[] = [];
  const request = ApiRequestSchema.parse(replay.requestTemplate);
  const parameters = { ...replay.parameters };
  // Find existing string slots in the private copy. Never interpret a history
  // field path as a writable path, or create an absent object or parameter.
  function collect(value: object, prefix: string) {
    const record = value as Record<string, unknown>;
    for (const [key, child] of Object.entries(record)) {
      const path = Array.isArray(value) ? `${prefix}[${key}]` : `${prefix}.${key}`;
      if (child && typeof child === "object") { collect(child, path); continue; }
      if (typeof child !== "string") continue;
      const name = prefix === "parameters" ? key : key === "value" && typeof record.name === "string" ? record.name : undefined;
      const sensitive = path.startsWith("request.cookies[") && key === "value" || String(safeAiValue(child, name)).includes("[REDACTED]");
      if (!required.has(path) && !sensitive) continue;
      fields.push({ path, status: required.get(path) ?? "redacted", name });
      required.delete(path);
      record[key] = "";
      setters.push(value => { record[key] = value; });
    }
  }
  collect(request, "request");
  collect(parameters, "parameters");
  if (required.size) return;
  return { fields, complete(values) {
    if (fields.some((_, index) => !values[index]?.trim() || /\[REDACTED\]|\*{4}/.test(values[index]!))) return;
    setters.forEach((set, index) => set(values[index]!));
    const parsed = ApiRequestSchema.safeParse(request);
    if (!parsed.success) return;
    return { request: parsed.data, parameters: { ...parameters }, ...(replay.settings ? { settings: { ...replay.settings } } : {}) };
  } };
}
