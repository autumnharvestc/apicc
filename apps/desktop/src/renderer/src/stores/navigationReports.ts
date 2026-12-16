import type { WorkflowRunResult } from "@apicc/core";
import type { WorkbenchPosition } from "./workbenchPosition.js";
import { toRaw } from "vue";

type Snapshot = { result: WorkflowRunResult; location?: string };
const reports = new WeakMap<WorkbenchPosition, Map<string, Snapshot>>();
export function retainReport(scope: WorkbenchPosition, snapshot: Snapshot) {
  const key = JSON.stringify([snapshot.result.workflowId, snapshot.result.invocationId || crypto.randomUUID()]);
  const cache = reports.get(scope) ?? new Map<string,Snapshot>();
  cache.set(key, { ...snapshot, result: toRaw(snapshot.result) });
  while (cache.size > 2) cache.delete(cache.keys().next().value!);
  reports.set(scope, cache);
  return key;
}
export function recallReport(scope: WorkbenchPosition, key: string) { return reports.get(scope)?.get(key); }
export function clearReports(scope: WorkbenchPosition) {
  reports.delete(scope);
  scope.workflowReport = "";
}
export function reportForWorkflow(scope: WorkbenchPosition,key:string,id:string) {
  return recallReport(scope,key)?.result.workflowId === id;
}
export function reportAvailable(scope: WorkbenchPosition, key: string) { return !!recallReport(scope, key); }
