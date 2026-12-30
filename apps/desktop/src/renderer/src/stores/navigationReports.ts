import type { WorkflowRunResult } from "@apitern/core";
import type { ApiccApi } from "../../../shared/types.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { OnlineExecutionStore } from "./onlineExecution.js";
import type { AiSourceRef, AiReportRef } from "../../../shared/ai/contract.js";
import type { WorkbenchPosition } from "./workbenchPosition.js";
import { toRaw, watch } from "vue";

export type OnlineWorkflowAnalysis = {
  executionId?: string;
  source: Extract<AiSourceRef, { kind: "online" }>;
  report: Extract<AiReportRef, { kind: "online" }>;
};
type Result = WorkflowRunResult & { archiveFile?: string; archiveDigest?: string };
type Snapshot = { result: Result; location?: string; online?: OnlineWorkflowAnalysis };
type Receipt = Pick<Result, "workflowId" | "invocationId" | "startedAt" | "archiveFile" | "archiveDigest"> & Omit<Snapshot,"result">;
const receipts = new WeakMap<WorkbenchPosition, Map<string, Receipt>>();
const reports = new WeakMap<WorkbenchPosition, Map<string, Snapshot>>();
export function retainReport(scope: WorkbenchPosition, snapshot: Snapshot) {
  const key = JSON.stringify([snapshot.result.workflowId, snapshot.result.invocationId || crypto.randomUUID()]);
  const { workflowId, invocationId, startedAt, archiveFile, archiveDigest } = snapshot.result;
  const index = receipts.get(scope) ?? new Map<string, Receipt>();
  index.delete(key);
  index.set(key, { workflowId, invocationId, startedAt, archiveFile, archiveDigest, location: snapshot.location,
    online: snapshot.online && JSON.parse(JSON.stringify(snapshot.online)) });
  while (index.size > 60) index.delete(index.keys().next().value!);
  receipts.set(scope,index);
  remember(scope,key,snapshot);
  return key;
}
function remember(scope: WorkbenchPosition, key: string, snapshot: Snapshot) {
  const cache = reports.get(scope) ?? new Map<string,Snapshot>();
  cache.delete(key);
  cache.set(key, { ...snapshot, result: toRaw(snapshot.result) });
  while (cache.size > 2) cache.delete(cache.keys().next().value!);
  reports.set(scope, cache);
}
export function recallReport(scope: WorkbenchPosition, key: string) { return reports.get(scope)?.get(key); }
export function clearReports(scope: WorkbenchPosition) {
  receipts.delete(scope);
  evictReports(scope);
}
function evictReports(scope: WorkbenchPosition) {
  reports.delete(scope);
  scope.workflowReport = "";
}
export function watchOnlineReportAccess(execution: Pick<OnlineExecutionStore, "historyRestriction" | "projectAccessLost" | "context">,
  positions: ReadonlyMap<string, { owner: string; position: WorkbenchPosition }>) {
  return watch([() => execution.historyRestriction, () => execution.projectAccessLost], ([restriction,lost],[prior]) => {
    if (!lost && (!restriction || restriction === prior)) return;
    // Evict inactive tabs too. A retained receipt can only be reopened through a fresh authorized read.
    for (const {position,owner} of positions.values()) {
      if (!owner.includes("://")) continue;
      if (lost) { clearReports(position); continue; }
      const context = execution.context;
      if (!context) continue;
      for (const [key,entry] of receipts.get(position) ?? []) {
        const source = entry.online?.source.context;
        if (!source || source.serverId !== context.serverId || source.ownerId !== context.ownerId ||
          source.scope.workspaceId !== context.scope.workspaceId || source.scope.groupId !== context.scope.groupId ||
          source.scope.projectId !== context.scope.projectId || restriction?.missing && entry.online?.report.runId !== restriction.missing) continue;
        reports.get(position)?.delete(key);
        if (position.workflowReport === key) position.workflowReport = "";
      }
    }
  }, {flush:"sync"});
}
export function reportForWorkflow(scope: WorkbenchPosition,key:string,id:string) {
  return recallReport(scope,key)?.result.workflowId === id;
}
export function reportAvailable(scope: WorkbenchPosition, key: string) { return !!recallReport(scope, key); }

// Keep at most two report payloads. Evicted visits use their captured archive
// receipt and never select the most recent task or trigger another execution.
export async function restoreWorkflowReport(scope: WorkbenchPosition, key: string, workflowId: string,
  api: Pick<ApiccApi, "runsGet">, project: ProjectLocator,
  online: Pick<OnlineExecutionStore, "hasHistoryContext" | "readWorkflowReport" | "captureHistoryAccess"> | null,
  valid: () => boolean): Promise<boolean> {
  const entry = receipts.get(scope)?.get(key);
  if (!entry || entry.workflowId !== workflowId || !valid()) return false;
  if (entry.online ? !online?.hasHistoryContext(entry.online.source.context) : !!online) return false;
  if (recallReport(scope,key)) return reportForWorkflow(scope,key,workflowId);
  if (!entry.invocationId) return false;
  let result: Result | undefined;
  if (entry.online) {
    const { source, report, executionId } = entry.online;
    if (!online || !executionId) return false;
    const authorized = online.captureHistoryAccess(report.runId);
    result = await online.readWorkflowReport(source.context,report.location,report.runId,executionId);
    if (!result || !authorized() || !online.hasHistoryContext(source.context)) return false;
  } else {
    const { archiveFile, archiveDigest } = entry;
    if (!archiveFile || !archiveDigest) return false;
    const run = await api.runsGet(archiveFile,{scope:{...project},digest:archiveDigest});
    if (!run || run.kind === "stress" || run.projectId !== project.projectId || !run.workflowDetail ||
      run.workflowId !== workflowId || run.executionIdentity?.invocationId !== entry.invocationId) return false;
    result = { ...run.workflowDetail, trace:run.trace, report:run, archiveFile, archiveDigest };
  }
  if (!valid() || receipts.get(scope)?.get(key) !== entry || result.workflowId !== workflowId ||
    result.invocationId !== entry.invocationId || result.startedAt !== entry.startedAt) return false;
  remember(scope,key,{result, location:entry.location, online:entry.online});
  return true;
}
