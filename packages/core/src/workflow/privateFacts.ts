import type { WorkflowRunResult } from "./runner.js";
import { isCredentialFieldName } from "../import/schemaMapping.js";

// Host-only values. They must not become enumerable fields on a node or report.
// All child calls share this set until final projection, including concurrent branches.
export const workflowMarkers = new WeakMap<WorkflowRunResult, ReadonlySet<string>>();

export function credentialName(name: string) {
  return isCredentialFieldName(name.replace(/([a-z])([A-Z])/g,"$1_$2"));
}
export function rememberPrivate(markers:Set<string>, value:unknown, privateValue:boolean) {
  if (value && typeof value === "object") {
    for (const [key,child] of Object.entries(value)) rememberPrivate(markers, child, privateValue || credentialName(key));
  } else if (privateValue && value != null && String(value)) {
    const raw = String(value);
    markers.add(raw);
    // The platform encoder also replaces unpaired surrogates without throwing.
    markers.add(new URLSearchParams([["",raw]]).toString().slice(1).replaceAll("+","%20"));
  }
}
