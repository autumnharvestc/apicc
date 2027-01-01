import { privateRevision } from "../execution/privateRevision.js";
import { SuiteExportResultSchema, type SuiteExportSource, type OnlineExecutionInput } from "../../../shared/online/execution.js";
import { readStressLinks, rememberStressLink, recoverStressLinks } from "./onlineStressLinks.js";
import { JobAttachmentPathsSchema, PreparationRefusalSchema } from "../../../shared/online/execution.js";
import { requestVersion } from "../lib/requestVersion.js";
import { fleetApproval, fleetPassed, partitionStress, prepareFleet, type FleetMeasurement } from "../../../shared/online/stressFleet.js";
import { reactive, shallowReactive, ref, watch } from "vue";
import { ClientConfigSchema, ProjectExecutionAgentsSchema, StressRunConfigSchema, resolveStressExecutionConfig, type ProjectExecutionAgents, type TaskTarget, type AssetDelta } from "@apitern/execution/contract";
import type { ContractProject, SavedStressPlan, StressPlan, WorkflowRunResult } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";
import { debugTargetFacts, isAgentStressTrial } from "../execution/recordFacts.js";
import { readAgentReport, type DebugRunLink } from "./onlineDebugHistory.js";
import type { ApiccApi, StressPreflightResult } from "../../../shared/types.js";
import type { ApiLocator } from "../../../shared/locations.js";
import { toStressTrial, matchesStressTrial } from "../../../shared/stressTrial.js";
import { applyProjectSave, projectSaveDependencies, sameProjectSaveValue, type ProjectSaveConflict, type ProjectSaveIntent } from "@apitern/core/collaboration/project-save";
import type { PluginsListResult } from "../../../shared/plugins/contract.js";
import { OnlineProjectViewSchema, OnlineJobSchema, OnlineLocalResultSchema, OnlineReportSchema, OnlineMaterialsMetadataSchema, type OnlineExecutionContext, type ExecutionLocation, type OnlineExecutionPort, type OnlineProjectView, type OnlineJob, type OnlineLocalResult, type OnlineReport } from "../../../shared/online/execution.js";
import type { AttachmentWriteSchema } from "@apitern/execution/contract";
import { z } from "zod";
import { isFullOnlineJob, onlineJobScope } from '../../../shared/online/execution.js';
import { OnlineAssetEditResultSchema, type OnlineAssetEditResult, type OnlineAssetEditWrite, type OnlineAssetSaveRejection } from "../../../shared/online/execution.js";
import { projectChanges, projectSaveDetails, type OnlineProjectChange } from "./onlineProjectUpdates.js";
import type { DraftReview } from "./apiConflictReview.js";
import { projectDirectoryReceipt } from "./onlineDirectoryReceipt.js";
import type { OnlineDirectoryResult, OnlineDirectoryWrite } from "../../../shared/online/execution.js";
import { defaultExecutionCacheStorage, readExecutionCachePreferences, OnlineExecutionCachePreferencesSchema, ONLINE_EXECUTION_CACHE_SETTINGS_KEY,
  type ExecutionCacheStorage, type OnlineExecutionCachePreferences } from './onlineExecutionCachePreferences.js';
type ResultSelection = { kind: 'local'; runId: string; environmentId?: string } | { kind: 'agent'; runId: string } | { kind: 'agent'; job: OnlineJob };
type JobRef = Pick<OnlineJob,'agentId'|'jobId'|'executionId'>;
type HistoryRestriction = { job?: JobRef; missing?: string };
function jobReference({ agentId, jobId, executionId }: JobRef): JobRef { return { agentId, jobId, executionId }; }
// History can outlive the submitting window. Recover only plans whose
// explicit budgets and invariant fields agree with this exact shard.
function matchesPlan(actual: StressPlan, saved: StressPlan) {
  const tag = actual.partition;
  if (!tag) return sameProjectSaveValue(actual, saved);
  try {
    const expected = partitionStress(saved, tag.id, tag.count, {
      concurrency: saved.maxRequestConcurrency ?? 1000, rps: saved.maxRps ?? 1000,
    })[tag.index]!;
    if (saved.maxRequestConcurrency === undefined) expected.maxRequestConcurrency = actual.maxRequestConcurrency;
    if (saved.maxRps === undefined) expected.maxRps = actual.maxRps;
    return sameProjectSaveValue(actual, expected);
  } catch { return false; }
}
function submissionKey(target: TaskTarget, planId?: string): string {
  if (target.kind === "workflow") return JSON.stringify(["workflow",target.workflowId]);
  if (target.kind === "suite") return JSON.stringify(["suite",target.suiteId,target.rerun]);
  if (target.kind === "stress") return JSON.stringify(["stress",planId]);
  const invocation = target.invocation;
  if (invocation.mode === "free") return JSON.stringify(["free",invocation.draftId]);
  const { collectionId, folderIds, apiId } = invocation.locator;
  return JSON.stringify([invocation.mode, collectionId, folderIds, apiId,
    ...(invocation.mode === "case" ? [invocation.case.caseId, invocation.case.scope] : [])]);
}
export type RunRecord = { restoredStress?: true; context: OnlineExecutionContext; runId: string; submittedAt: string; target: {kind: TaskTarget['kind']; suiteId?: string; suiteVersion?: string; suiteSourceRunId?: string; stressPlanId?: string; stressVersion?: string; stressTrial?: true; rowIndex?:number; debugRequestLocator?: ApiLocator; debugCaseLocator?: ApiLocator; debugDraftId?: string; sentVersion?: number}; targetName?: string; location: ExecutionLocation; locationName?: string; environmentId?: string; environmentName?: string; pending: boolean; stopRequested?: boolean; result?: OnlineLocalResult; localReport?: OnlineReport; job?: OnlineJob; fleetJobs?: OnlineJob[]; agentRef?: JobRef; agentDebugLink?: DebugRunLink; error: string };
type CachedContext = { context: OnlineExecutionContext; visit: number; lastUsed: number; payloadBytes?: number; debugKeys: Set<string>;
  pending: Set<string>; displaced?: RunRecord; pendingRestriction?: HistoryRestriction;
  uncertain: Map<string, RunRecord>; jobs: Map<string, { jobId: string; executionId: string; agentId: string }>; jobCursor: number };
export interface OnlineExecutionCacheOptions { recheckRole?: (context: OnlineExecutionContext, isCurrent: () => boolean) => Promise<boolean>; storage?: ExecutionCacheStorage | null; now?: () => number; preferences?: OnlineExecutionCachePreferences; confirmNewSubmission?: (runId: string) => boolean }
export type OnlineAssetSaveFeedback = { status: "saving" | "superseded" | OnlineAssetEditResult["status"]; target: string; conflict?: ProjectSaveConflict;
  references?: Extract<OnlineAssetEditResult, { status: "conflict" }>["references"];
  review?: () => DraftReview | undefined;
  retryKind?: "api" | "case";
  reason?: OnlineAssetSaveRejection; disposition?: "written" | "converged" | "recovered";
  details?: { baseline?: unknown; submitted?: unknown; current?: unknown } };
type SaveRecord = { input: OnlineAssetEditWrite; feedback: OnlineAssetSaveFeedback;
  accessLost?: boolean;
  draftOwner?: object;
  review?: (view: OnlineProjectView, conflict: ProjectSaveConflict) => DraftReview | undefined;
  onSaved?: (view: OnlineProjectView) => void; result?: OnlineAssetEditResult };
type DirectoryFiles = OnlineProjectView["assets"]["files"];
type ProjectViewCache = { view: OnlineProjectView; latest: OnlineProjectView; project: ContractProject | null; saved: string; directoryFiles: DirectoryFiles; directoryDeletes: string[] };
export function createOnlineExecutionStore(api: OnlineExecutionPort & Partial<Pick<ApiccApi, "stressPreflight">> & { pluginsList?(): Promise<PluginsListResult> }, options: OnlineExecutionCacheOptions = {}) {
  let generation = 0; let timer: ReturnType<typeof setTimeout> | undefined;
  let listRead = 0, statusRead = 0, pageRead = 0;
  const listing = ref(false);
  // List reads also start from load() outside the records pane. A retry owns
  // only its own failure, even when a report has the very same error text.
  const listIssue = ref(""), executionIssue = ref("");
  const pageIssue = ref(""), statusIssue = ref("");
  const historyIssue = () => listIssue.value || pageIssue.value || statusIssue.value;
  const clearHistoryIssue = () => { listIssue.value = pageIssue.value = statusIssue.value = ""; };
  let materialRead = 0;
  const stressConfirmation = ref<{ intent: string; token: number; inherited: boolean }>();
  let confirmationSequence = 0;
  const selections = new Map<string, { location: ExecutionLocation; environmentId?: string; localOnlyRefIds: string[] }>();
  const debugSessions = new Map<string, string>();
  const runs = new Map<string, RunRecord>();
  const histories = new Map<string, RunRecord[]>();
  const checkingInterrupted = new WeakSet<RunRecord>();
  const contexts = shallowReactive(new Map<string, CachedContext>());
  const projectViews = new Map<string, ProjectViewCache>();
  const assetSaves = shallowReactive(new Map<string, Map<string, SaveRecord>>());
  let checking: { token: number; epoch: number; promise: Promise<boolean> } | undefined;
  let preview: OnlineProjectView | null = null;
  let memoSnapshot = "";
  let memoProject: ContractProject | null = null;
  const statusPageSize = 20;
  const storage = options.storage === undefined ? defaultExecutionCacheStorage() : options.storage;
  const initial = readExecutionCachePreferences(storage);
  const initialPreferences = options.preferences ? OnlineExecutionCachePreferencesSchema.parse(options.preferences) : initial.preferences;
  const now = options.now ?? (() => performance.now());
  const key = (context: OnlineExecutionContext | null) => context ? JSON.stringify([context.serverId, context.ownerId,
    context.scope.workspaceId, context.scope.groupId, context.scope.projectId]) : "null";
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const editableProject = (value: ContractProject | null): ContractProject | null => value ? reactive(plain(value) as object) as ContractProject : null;
  const stressPlanKey = (plan: StressPlan) => { const parsed = StressPlanSchema.safeParse(plan); return parsed.success ? JSON.stringify(parsed.data) : null; };
  function stressRunConfig(trial: boolean, origins: string[]) {
    return StressRunConfigSchema.parse({ ...(trial ? { trial: true, workerCount: 1 } : { workerCount: store.stressWorkerCount }),
      confirmedTargetOrigins: origins });
  }
  function stressIntent(plan: StressPlan, id: string | undefined, trial: boolean, indices?: number[]): string {
    const planKey = stressPlanKey(plan);
    if (planKey === null) return "";
    const matches = savedProject()?.stressPlans?.filter(item => (id === undefined || item.id === id) && stressPlanKey(item.plan) === planKey);
    if (matches?.length !== 1) return "";
    let approval = "";
    try { if (!trial) approval = store.fleetApproval(plan); }
    catch { return ""; }
    return JSON.stringify([store.context, store.view?.assets.version, store.location, matches[0]!.id, planKey,
      plan.environmentId ?? store.environmentId, trial, trial ? stressPlanKey(toStressTrial(plan, indices)) : null, trial ? 1 : store.stressWorkerCount, approval, store.stressConfirmedOrigins]);
  }
  const current = (token: number, context: OnlineExecutionContext) => generation === token && store.visible && key(context) === key(store.context);
  const sameScope = (view: OnlineProjectView, context: OnlineExecutionContext) => view.assets.workspaceId === context.scope.workspaceId
    && view.assets.groupId === context.scope.groupId && view.assets.projectId === context.scope.projectId;
  function savedProject() {
    if (memoSnapshot !== store.saved) {
      memoSnapshot = store.saved;
      memoProject = store.saved ? JSON.parse(store.saved) as ContractProject | null : null;
    }
    return memoProject;
  }
  let accessEpoch = 0;
  // Pending permission checks carry no asset payload. Keep them across LRU
  // eviction (including zero-cache mode) until revalidated or signed out.
  const pendingRoles = shallowReactive(new Map<string, Pick<OnlineExecutionContext, "serverId" | "ownerId">>());
  // History can be revoked independently of project access. A missing archive only invalidates that run.
  const historyEpoch = ref(0);
  const missingRuns = shallowReactive(new Map<string, number>());
  // Submission lifetimes span project switches. Only invalidate the actual
  // receipts in this project, including a completion still crossing IPC.
  const restrictedRuns = new WeakSet<RunRecord>();
  function historyAccess(runId?: string) {
    const owner = store.context, epoch = historyEpoch.value, missing = runId && missingRuns.get(runId);
    // A 404 prevents publishing this run. It cannot invalidate a later project
    // denial or a status-only response from another request for the same run.
    const project = () => !!owner && owner === store.context && !store.projectAccessLost && epoch === historyEpoch.value;
    const allowed = () => project() && (!runId || missing === missingRuns.get(runId));
    return { project, allowed };
  }
  function captureHistoryAccess(runId?: string): () => boolean {
    return historyAccess(runId).allowed;
  }
  function loseProjectAccess() {
    accessEpoch++;
    for (const record of assetSaves.get(key(store.context))?.values() ?? []) record.accessLost = true;
    store.projectAccessLost = true;
    restrictHistory(store.context);
    store.view = null; store.latestView = null; store.project = null; store.saved = "";
    store.projectedDirectoryFiles = [];
    store.projectedDirectoryDeletes = [];
    store.closeUpdatePreview(); store.saveFeedback = null;
  }
  function acceptProjectView(context: OnlineExecutionContext, view: OnlineProjectView, preserveDraft: boolean, authorizedRead = false) {
    // A cached write receipt is not evidence that this user can still read the project.
    if (store.projectAccessLost && !authorizedRead) return false;
    if (key(context) !== key(store.context) || !store.visible || !sameScope(view, context)) return false;
    const previous = store.view?.assets.version;
    if (previous !== undefined) {
      const nextVersion = BigInt(view.assets.version);
      const currentVersion = BigInt(previous);
      if (nextVersion < currentVersion) return false;
      if (preserveDraft && nextVersion === currentVersion) return true;
    }
    const dirty = preserveDraft && store.dirty;
    store.view = view;
    store.projectedDirectoryFiles = [];
    store.projectedDirectoryDeletes = [];
    store.projectAccessLost = false;
    if (!store.latestView || BigInt(view.assets.version) >= BigInt(store.latestView.assets.version)) store.latestView = view;
    store.directoryDraftConflict = dirty;
    if (!dirty) {
      store.project = editableProject(view.project);
    }
    store.saved = JSON.stringify(view.project);
    return true;
  }
  function observeProject(context: OnlineExecutionContext, view: OnlineProjectView, authorizedRead = false) {
    if (store.projectAccessLost && !authorizedRead) return false;
    if (!sameScope(view, context) || key(context) !== key(store.context) || !store.visible) return false;
    if (store.latestView && BigInt(view.assets.version) < BigInt(store.latestView.assets.version)) return true;
    if (store.view?.assets.contractProjectId && store.view.assets.contractProjectId !== view.assets.contractProjectId) {
      loseProjectAccess();
      store.projectReadIssue = "online-project-identity-changed";
      return false;
    }
    if (!view.project && view.assets.format === "contract-files-v1") {
      store.projectReadIssue = "online-project-content-unavailable";
      return false;
    }
    store.latestView = view;
    if (!store.view) return acceptProjectView(context, view, false, authorizedRead);
    if (!preview && view.project && !view.problems.length && sameProjectSaveValue(savedProject(), view.project)) {
      store.view = view; store.projectedDirectoryFiles = []; store.projectedDirectoryDeletes = [];
    }
    return true;
  }
  function saveRecords(context: OnlineExecutionContext) {
    const id = key(context);
    let records = assetSaves.get(id);
    if (!records) { records = shallowReactive(new Map<string, SaveRecord>()); assetSaves.set(id, records); }
    return records;
  }
  function setFeedback(record: SaveRecord) {
    if (key(record.input.context) === key(store.context)) store.saveFeedback = record.feedback;
  }
  function acceptAssetEdit(record: SaveRecord, result: Extract<OnlineAssetEditResult, { status: "saved" }>): boolean {
    const context = record.input.context;
    const prior = savedProject();
    if (!prior || prior.id !== record.input.contractProjectId || result.view.project?.id !== prior.id || !sameScope(result.view, context)) return false;
    const projected = applyProjectSave(prior, record.input.change, { projection: true });
    if (projected.status === "ready" && projected.changed) {
      if (!store.dirty) store.project = editableProject(projected.project);
      else if (store.project) {
        const withDraft = applyProjectSave(plain(store.project), record.input.change, { projection: true });
        if (withDraft.status === "ready") store.project = editableProject(withDraft.project);
        else store.directoryDraftConflict = true;
      }
      store.saved = JSON.stringify(projected.project);
    }
    observeProject(context, result.view);
    return true;
  }
  function deliverSaves(context: OnlineExecutionContext) {
    const records = assetSaves.get(key(context));
    if (!records || !store.visible || !store.view) return;
    for (const [subject, record] of records) {
      if (record.result?.status === "saved") {
        if (record.accessLost || BigInt(record.result.view.assets.version) < BigInt(store.view.assets.version)) {
          // A fresh read or another writer has already advanced the applied view.
          // Never replay the older change or acknowledge the draft against that view.
          record.feedback = { status: "superseded", target: record.feedback.target };
          records.delete(subject);
          setFeedback(record);
          continue;
        }
        if (acceptAssetEdit(record, record.result)) {
          records.delete(subject);
          record.onSaved?.(record.result.view);
        } else continue;
      }
      setFeedback(record);
    }
    if (!records.size) assetSaves.delete(key(context));
  }
  async function performAssetEdit(record: SaveRecord, verifyOnly: boolean): Promise<OnlineProjectView | null> {
    const { context } = record.input;
    record.feedback = { status: "saving", target: record.feedback.target, retryKind: record.feedback.retryKind };
    retain(context).payloadBytes = undefined;
    setFeedback(record);
    let result: OnlineAssetEditResult;
    try {
      result = OnlineAssetEditResultSchema.parse(await api.onlineExecution({ ...record.input, ...(verifyOnly ? { verifyOnly: true as const } : {}) }));
    } catch (error) {
      result = !verifyOnly && error instanceof Error && error.message.endsWith("online-session-changed")
        ? { status: "rejected", reason: "authorization" } : { status: "unknown" };
    }
    if (verifyOnly && result.status === "rejected") result = { status: "unknown", reason: result.reason };
    if (result.status === "saved" && (!sameScope(result.view, context) || result.view.project?.id !== record.input.contractProjectId
      || result.view.assets.contractProjectId !== record.input.contractProjectId || BigInt(result.view.assets.version) < BigInt(record.input.baseVersion))) {
      result = { status: "unknown" };
    }
    record.result = result;
    const feedback: OnlineAssetSaveFeedback = { status: result.status, target: record.feedback.target, retryKind: record.feedback.retryKind };
    if (result.status === "saved") feedback.disposition = result.disposition;
    if (result.status === "rejected" || result.status === "unknown") feedback.reason = result.reason;
    if (result.status === "conflict") {
      feedback.conflict = result.conflict;
      feedback.references = result.references;
      feedback.details = projectSaveDetails(record.input.change, result.conflict, result.view.project);
      const { view, conflict } = result;
      if (!result.references?.length && record.review && sameScope(view, context) && view.project?.id === record.input.contractProjectId) {
        feedback.review = () => {
          const current = () => record.feedback === feedback && store.saveFeedback === feedback
            && key(store.context) === key(context) && store.visible && !store.projectAccessLost;
          const review = current() && record.review?.(view, conflict);
          if (!review) return;
          return { ...review, apply: choices => {
            if (!current() || !review.apply(choices)) return false;
            store.dismissSaveFeedback();
            return true;
          } };
        };
      }
    }
    // A denied write does not establish read access. Fence this project, even
    // when the user switched away before the receipt. Its next visible read
    // will check the role before applying any cached write feedback.
    if ("reason" in result && result.reason === "authorization") {
      pendingRoles.set(key(context), { serverId: context.serverId, ownerId: context.ownerId });
      if (key(store.context) === key(context)) {
        accessEpoch++;
        if (store.visible && !store.projectAccessLost) await store.checkForUpdates();
      }
    }
    record.feedback = feedback;
    retain(context).payloadBytes = undefined;
    if (key(store.context) === key(context) && store.visible && "reason" in result &&
      (result.reason === "removed" || result.reason === "scope" || result.reason === "identity")) loseProjectAccess();
    if (!store.projectAccessLost && key(store.context) === key(context) && store.visible) {
      if (result.status !== "saved" && "view" in result && result.view) observeProject(context, result.view);
      deliverSaves(context);
      setFeedback(record);
    }
    prune();
    return result.status === "saved" && !record.accessLost && record.feedback.status !== "superseded" ? result.view : null;
  }
  const stop = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const schedule = () => {
    stop();
    if (store.visible && store.context && (store.jobs.some(job => job.state !== "ended" || !job.executionReleased || isFullOnlineJob(job) && job.reportState === "pending") || contexts.get(key(store.context))?.jobs.size)) timer = setTimeout(() => { void store.refreshActive(); }, store.statusRefreshMs);
  };
  type Paths = Record<string, { refId: string; version: string; hash: string }>;
  // A temporary binding can be edited after dispatch. Track explicit removals
  // and reselecting the same version, neither of which can be inferred by diff.
  let bindingRevision = 0;
  const bindingEdits = new Map<string, number>();
  function applyBindings(attachmentPaths: Paths, temporary: boolean): void {
    const unique = new Map(Object.values(attachmentPaths).map(item => [JSON.stringify([item.refId, item.version, item.hash]), item]));
    store.materials = { ...store.materials, attachments: [...unique.values()], attachmentPaths };
    store.temporaryBindings = temporary;
  }
  function consumeBindings(submitted: number): void {
    const next = new Map(Object.entries(plain(store.materialMetadata?.defaults?.attachmentPaths ?? {})));
    for (const [path, revision] of bindingEdits) {
      if (revision <= submitted) bindingEdits.delete(path);
      else if (Object.hasOwn(store.materials.attachmentPaths, path)) next.set(path, store.materials.attachmentPaths[path]!);
      else next.delete(path);
    }
    applyBindings(Object.fromEntries(next), bindingEdits.size > 0);
  }

  const store = shallowReactive({
    context: null as OnlineExecutionContext | null, location: { kind: "local" } as ExecutionLocation,
    environmentId: undefined as string | undefined, visible: false, jobs: [] as OnlineJob[], olderCursor:"", loadingOlder:false, hasOlderPage:false, statusRefreshMs: 2000,
    get listLoading(): boolean { return listing.value; },
    get listError(): string { return historyIssue(); },
    get historyReadKind() { return listIssue.value ? "list" as const : pageIssue.value ? "earlier" as const : "status" as const; },
    get error(): string { return executionIssue.value || historyIssue(); },
    set error(message: string) { executionIssue.value = message; },
    connection: "unknown" as "unknown" | "connected" | "disconnected", view: null as OnlineProjectView | null,
    latestView: null as OnlineProjectView | null, appliedUpdate: 0,
    projectedDirectoryFiles: [] as DirectoryFiles,
    projectedDirectoryDeletes: [] as string[],
    projectAccessLost: false,
    get recheckingAccess(): boolean { return pendingRoles.has(key(store.context)); },
    projectReadIssue: "" as "" | "online-project-content-unavailable" | "online-project-access-lost" | "online-project-gone" | "online-project-identity-changed" | "execution-requires-https",
    updatePreview: null as { version: string; changes: OnlineProjectChange[] } | null,
    saveFeedback: null as OnlineAssetSaveFeedback | null,
    agents: null as ProjectExecutionAgents | null, project: null as ContractProject | null, saved: "", directoryDraftConflict: false, busy: false, running: false,
    localResult: null as OnlineLocalResult | null, report: null as OnlineReport | null, selectedJobId: "",
    resultSelection: null as ResultSelection | null, submissions: [] as RunRecord[],
    historyRestriction: null as HistoryRestriction | null,
    captureHistoryAccess,
    async exportSuite(source: SuiteExportSource, locale:"zh-CN"|"en", signal:AbortSignal):Promise<string|undefined> {
      if (!store.context || !store.visible || store.projectAccessLost || signal.aborted) return;
      const context=plain(store.context), token=generation;
      const {allowed, project}=historyAccess(source.runId);
      const valid=()=>!signal.aborted && current(token,context) && allowed();
      try {
        const picker=SuiteExportResultSchema.parse(await api.onlineExecution({operation:"prepareSuiteExport",context,source:plain(source),locale}));
        if (picker.state==="cancelled") return;
        if (picker.state!=="ready") throw Error("suite-export-unavailable");
        const finish=(save:boolean)=>api.onlineExecution({operation:"finishSuiteExport",context,ticket:picker.ticket,save});
        const drop=()=>{ void finish(false).catch(()=>{}); };
        if (!valid()) { drop(); return; }
        signal.addEventListener("abort",drop,{once:true});
        try {
          const response=SuiteExportResultSchema.parse(await finish(true));
          if (!valid()) return;
          if (response.state!=="saved") throw Error("suite-export-unavailable");
          return response.folder;
        } finally { signal.removeEventListener("abort",drop); }
      } catch(error) {
        // Cancelling a picker or leaving its project only cancels publishing the result.
        const publish = valid();
        if (denied(error) && (project() || inactiveVisit(context, token))) {
          const agent="executionId" in source ? {jobId:source.runId,agentId:source.location.agentId,executionId:source.executionId} : undefined;
          clearDeniedHistory(error,agent,source.runId,context);
          // Revocation invalidates the action itself. Surface the reason in
          // the parent even when the selected report has already gone away.
          if (publish) store.error=locale==="en" ? "Report unavailable. Check access and refresh." : "当前报告不可用，请检查权限后刷新。";
        }
        if (publish) throw error;
      }
    },
    localPlugins: null as PluginsListResult | null, activeLocalRunId: "",
    cachePreferences: Object.freeze(initialPreferences), cachePreferenceDiagnostic: initial.diagnostic as string | null,
    cacheUsage: { currentContexts: 0, protectedContexts: 0, inactiveContexts: 0, inactivePayloadBytes: 0, overLimit: false },
    stressConfirmedOrigins: [] as string[], stressWorkerCount: 1, stressPeerIds: [] as string[],
    materialMetadata: null as z.infer<typeof OnlineMaterialsMetadataSchema> | null,
    temporaryBindings: false,
    localOnlyRefIds: [] as string[], materials: { credentials: [] as Array<{ refId: string; version: string }>, attachments: [] as Array<{ refId: string; version: string; hash: string }>, attachmentPaths: {} as Record<string, { refId: string; version: string; hash: string }> },
    get dirty(): boolean { return !!store.project && JSON.stringify(store.project) !== store.saved; },
    get directoryFiles(): DirectoryFiles {
      const projected = new Map(store.view?.assets.files.filter(file => !store.projectedDirectoryDeletes.some(prefix => file.path.startsWith(prefix))).map(file => [file.path, file]));
      for (const file of store.projectedDirectoryFiles) projected.set(file.path, file);
      return [...projected.values()];
    },
    confirmedProject(): ContractProject | null { return savedProject(); },
    editorProject(fresh: boolean): { view: OnlineProjectView; project: ContractProject } | null {
      if (store.projectAccessLost) return null;
      const latest = store.latestView;
      if (fresh && latest?.project && latest.project.id === store.view?.assets.contractProjectId) return { view: latest, project: latest.project };
      const confirmed = savedProject();
      return store.view && confirmed ? { view: store.view, project: confirmed } : null;
    },
    get hasProjectUpdates(): boolean {
      const latest = store.latestView?.project;
      return !!latest && !!store.view && !sameProjectSaveValue(savedProject(), latest);
    },
    get activeStressLocalRunId(): string { const run = runs.get(key(store.context)); return store.activeLocalRunId && run?.target.kind === 'stress' && run.runId === store.activeLocalRunId ? run.runId : ''; },
    activate(context: OnlineExecutionContext | null) {
      if (key(context) === key(store.context)) return;
      prune();
      if (store.context) {
        if (store.view && store.latestView) projectViews.set(key(store.context), { view: store.view, latest: store.latestView,
          project: store.project, saved: store.saved, directoryFiles: store.projectedDirectoryFiles, directoryDeletes: store.projectedDirectoryDeletes });
        selections.set(key(store.context), { location: plain(store.location), environmentId: store.environmentId, localOnlyRefIds: [...store.localOnlyRefIds] });
        const previous = retain(store.context); previous.lastUsed = now(); previous.payloadBytes = undefined;
      }
      bindingEdits.clear();
      clearHistoryIssue();
      generation++; stop(); listing.value = false; store.context = context ? plain(context) : null; store.jobs = []; store.olderCursor=""; store.loadingOlder=false; store.hasOlderPage=false; store.view = null; store.project = null; store.agents = null; store.saved = ""; store.directoryDraftConflict = false; store.error = ""; store.localResult = null; store.report = null; store.busy = false; store.running = false; store.connection = "unknown"; store.localOnlyRefIds = []; store.materials = { credentials: [], attachments: [], attachmentPaths: {} };
      store.temporaryBindings = false;
      store.latestView = null; store.projectedDirectoryFiles = []; store.projectedDirectoryDeletes = []; store.updatePreview = null; store.saveFeedback = null;
      store.projectAccessLost = false; store.projectReadIssue = ""; preview = null;
      missingRuns.clear();
      const cached = context && retain(context);
      if (cached) { cached.visit = generation; cached.lastUsed = now(); }
      store.historyRestriction = cached?.pendingRestriction ?? null;
      if (cached) cached.pendingRestriction = undefined;
      const cachedProject = projectViews.get(key(context));
      if (cachedProject) {
        projectViews.delete(key(context));
        store.view = cachedProject.view; store.latestView = cachedProject.latest; store.project = cachedProject.project; store.saved = cachedProject.saved;
        store.projectedDirectoryFiles = cachedProject.directoryFiles;
        store.projectedDirectoryDeletes = cachedProject.directoryDeletes;
      }
      store.invalidateStressConfirmation(); store.stressWorkerCount = 1;
      store.materialMetadata = null; store.activeLocalRunId = ''; store.selectedJobId = ''; store.resultSelection = null;
      store.submissions = histories.get(key(context)) ?? [];
      prune();
      const selection = selections.get(key(context)); store.location = selection?.location ?? { kind: "local" }; store.environmentId = selection?.environmentId;
      store.localOnlyRefIds = [...(selection?.localOnlyRefIds ?? [])];
      const run = runs.get(key(context)); if (run) { chooseRun(run); publishRun(run); }
    },
    selectLocation(location: ExecutionLocation) { store.location = plain(location); },
    invalidateStressConfirmation() { stressConfirmation.value = undefined; store.stressConfirmedOrigins = []; },
    fleetApproval(plan: StressPlan) {
      if (!store.agents || store.location.kind!=="agent" || !store.stressPeerIds.length) return "";
      return fleetApproval(store.agents,[store.location.agentId,...store.stressPeerIds],store.fleetPlans(plan),store.stressWorkerCount);
    },
    fleetPlans(plan: StressPlan) {
      if (!store.stressPeerIds.length) return [];
      const project = savedProject(), location = store.location;
      if (!project || !store.agents || location.kind !== "agent") throw new Error("stress-agent-unavailable");
      return prepareFleet(project,store.agents,[location.agentId,...store.stressPeerIds],plan,
        "00000000-0000-4000-8000-000000000001",store.stressWorkerCount);
    },
    stressLimits(plan: StressPlan, single = false) {
      const location = store.location;
      const agent = location.kind === "agent" ? store.agents?.agents.find(item => item.id === location.agentId) : undefined;
      const policy = agent?.policy ?? store.agents?.policy;
      const vuLimit = Math.min(policy?.maxStressVus ?? 1000, agent?.stressConfiguration?.agent.maxStressVus ?? 1000);
      let workerLimit = Math.min(plan.maxVus, policy?.maxStressWorkers ?? 1000);
      const unavailable = location.kind === "agent" && (!agent || agent.availability !== "available" || agent.configuration.status !== "applied"
        || !agent.runtime?.capabilities.includes("task:stress") || !agent.runtime.capabilities.includes("stress:local-workers-v1"));
      const project = savedProject(), projectPolicy = project?.stressPolicy;
      const targets = plan.scenarios?.map(s => s.target) ?? [plan.target];
      const parallelism = Math.max(...targets.map(target => {
        const workflow = target.kind === "workflow" && project?.workflows.find(item => item.id === target.workflowId);
        return workflow ? workflow.limits.maxConcurrency : 1;
      }));
      // Core derives defaults from the workflow. Local execution checks the compiled schedule against
      // policy afterwards, while the agent also caps default reservations at admission.
      const requestBudget = Math.min(policy?.maxStressRequestConcurrency ?? 1000, agent?.stressConfiguration?.agent.maxStressRequestConcurrency ?? 1000);
      const rpsBudget = Math.min(policy?.maxStressRps ?? Infinity, agent?.stressConfiguration?.agent.maxStressRps ?? Infinity);
      const requestLimit = plan.maxRequestConcurrency ?? Math.min(plan.maxVus * parallelism, projectPolicy?.maxConcurrency ?? 1000, agent ? requestBudget : 1000);
      const rpsLimit = plan.maxRps ?? Math.min(projectPolicy?.maxRps ?? Infinity, agent ? rpsBudget : Infinity);
      let exceeded = plan.maxVus > vuLimit || requestLimit > Math.min(requestBudget, projectPolicy?.maxConcurrency ?? 1000)
        || rpsLimit !== Infinity && rpsLimit > Math.min(rpsBudget, projectPolicy?.maxRps ?? Infinity);
      if (store.stressPeerIds.length && !single) {
        try {
          const parts = store.fleetPlans(plan);
          return { agent, unavailable, workerLimit: Math.min(...parts.map(p=>p.maxVus), policy?.maxStressWorkers ?? 1000),
            vuLimit: policy?.maxStressVus ?? 1000, requestLimit: parts.reduce((n,p)=>n+p.maxRequestConcurrency!,0),
            rpsLimit: parts.reduce((n,p)=>n+p.maxRps!,0), exceeded: false };
        } catch { return {agent, unavailable, workerLimit: 0, vuLimit, requestLimit, rpsLimit, exceeded:true}; }
      }
      if (agent) {
        try {
          workerLimit = resolveStressExecutionConfig(plan, { workerCount: 1 }, { ...agent.stressConfiguration, policy: agent.policy }).effectiveWorkerLimit;
        } catch { workerLimit = 0; exceeded = true; }
      }
      return { agent, unavailable, workerLimit, vuLimit, requestLimit, rpsLimit, exceeded };
    },
    async checkStressPlan(plan: StressPlan): Promise<StressPreflightResult> {
      const project = savedProject(), revision = store.view?.assets.version;
      if (!project || !revision || !api.stressPreflight) return { ok: false, reason: "invalid" };
      const environmentId = plan.environmentId ?? store.environmentId;
      const scope = { kind: "online-snapshot" as const, project: plain(project), revision };
      const check = (part: StressPlan) => api.stressPreflight!(scope, plain(environmentId ? { ...part, environmentId } : part));
      // All slices have the same source constraints. Check every actual slice and
      // retain the total plan as the confirmation summary.
      for (const part of store.fleetPlans(plan)) {
        const result = await check(part);
        if (!result.ok) return result;
      }
      return check(plan);
    },
    confirmStressOrigins(plan: StressPlan, origins: string[], id?: string, trial = false, indices?: number[]): number {
      store.invalidateStressConfirmation();
      StressPlanSchema.parse(plan);
      const run = stressRunConfig(trial, origins);
      if (!run.confirmedTargetOrigins.length) throw new Error('stress-confirmation-required');
      if (!stressIntent(plan, id, trial, indices) || store.dirty || store.hasProjectUpdates) throw new Error("save-before-running");
      const limits = store.stressLimits(trial ? toStressTrial(plan, indices) : plan, trial);
      if (limits.unavailable) throw new Error("stress-agent-unavailable");
      if (limits.exceeded || run.workerCount > limits.workerLimit) throw new Error("stress-capacity-exceeded");
      store.stressConfirmedOrigins = [...run.confirmedTargetOrigins];
      const token = ++confirmationSequence;
      stressConfirmation.value = { intent: stressIntent(plan, id, trial, indices), token, inherited: !plan.environmentId };
      return token;
    },
    isStressConfirmed(plan: StressPlan, id?: string, token?: number, trial = false, indices?: number[]): boolean {
      const current = stressConfirmation.value;
      return !!current && (token === undefined || token === current.token) && current.intent === stressIntent(plan, id, trial, indices);
    },
    newDebugSession() { debugSessions.delete(JSON.stringify([store.context, store.location])); },
    openUpdatePreview() {
      const before = savedProject(), latest = store.latestView?.project;
      if (!store.hasProjectUpdates || !before || !latest) return;
      preview = store.latestView;
      store.updatePreview = { version: preview!.assets.version, changes: projectChanges(before, latest) };
    },
    closeUpdatePreview() { preview = null; store.updatePreview = null; },
    applyUpdatePreview() {
      const context = store.context;
      if (!context || !preview?.project || !store.visible || !sameScope(preview, context)) return false;
      // A pinned preview may be older than a subsequent observation, but cannot replace a newer applied version.
      const applied = acceptProjectView(context, preview, true);
      if (applied) store.appliedUpdate++;
      store.closeUpdatePreview();
      return applied;
    },
    async verifyReviewSource(): Promise<boolean> {
      const context = store.context && plain(store.context);
      const snapshot = store.view?.assets;
      if (!context || !snapshot || !store.visible || store.projectAccessLost || store.recheckingAccess) return false;
      const token = generation;
      const valid = () => current(token, context) && !store.projectAccessLost && !store.recheckingAccess &&
        store.view?.assets.manifestHash === snapshot.manifestHash && store.view.assets.version === snapshot.version;
      if (store.latestView && store.latestView.assets.version !== snapshot.version) return false;
      if (!options.recheckRole || !await options.recheckRole(context, valid) || !valid()) return false;
      // Do not accept an in-flight read from before the approval. A newer
      // remote snapshot is for review, never an implicit draft replacement.
      accessEpoch++;
      return await store.checkForUpdates(snapshot) && valid() && store.latestView?.assets.version === snapshot.version &&
        store.latestView.assets.manifestHash === snapshot.manifestHash;
    },
    async checkForUpdates(approval?: OnlineProjectView["assets"]): Promise<boolean> {
      const context = store.context && plain(store.context);
      if (!context || !store.visible) return false;
      const token = generation;
      const epoch = accessEpoch;
      if (checking?.token === token && checking.epoch === epoch) return checking.promise;
      const promise = (async () => {
        try {
          const view = OnlineProjectViewSchema.parse(await api.onlineExecution({ operation: "assets", context }));
          if (!current(token, context) || epoch !== accessEpoch) return false;
          if (approval) {
            if (!sameScope(view, context) || view.assets.contractProjectId !== approval.contractProjectId ||
              (view.project && view.project.id !== approval.contractProjectId)) throw new Error("online-project-scope-mismatch");
            if (!view.project || view.problems.length) throw new Error("online-project-content-unavailable");
            // Polling can ignore stale receipts, but a new approval cannot
            // borrow the last cached success when this read is inconsistent.
            if (BigInt(view.assets.version) < BigInt(approval.version) ||
              (view.assets.version === approval.version && view.assets.manifestHash !== approval.manifestHash)) return false;
          }
          const pending = pendingRoles.get(key(context));
          const isCurrent = () => current(token, context) && epoch === accessEpoch && pendingRoles.get(key(context)) === pending;
          if (pending) {
            if (!sameScope(view, context)) throw new Error("online-project-scope-mismatch");
            if (options.recheckRole && !await options.recheckRole(context, isCurrent)) {
              // A concurrent directory refresh may supersede the role lookup.
              // Keep the fence and the existing explicit retry action together.
              if (isCurrent()) store.projectReadIssue = "online-project-content-unavailable";
              return false;
            }
            if (!isCurrent()) return false;
          }
          const accepted = observeProject(context, view, true);
          if (accepted) {
            store.projectReadIssue = "";
            if (pending && isCurrent()) pendingRoles.delete(key(context));
          }
          deliverSaves(context);
          return accepted;
        } catch (error) {
          if (current(token, context) && epoch === accessEpoch) {
            const message = error instanceof Error ? error.message : String(error);
            if (/(?:^|: )(?:online-project-access-lost|online-project-gone|forbidden|online-project-scope-mismatch)$/.test(message)) {
              loseProjectAccess();
              store.projectReadIssue = message.endsWith("online-project-gone") ? "online-project-gone" : "online-project-access-lost";
            } else if (!store.projectAccessLost) {
              store.projectReadIssue = message.endsWith("execution-requires-https") ? "execution-requires-https" : "online-project-content-unavailable";
            }
          }
          return false;
        }
      })().finally(() => { if (checking?.token === token && checking.epoch === epoch) checking = undefined; });
      checking = { token, epoch, promise };
      return promise;
    },
    caseWritePending(locator: ApiLocator, item: {caseId:string;scope:string}) {
      const context = store.context;
      if (!context) return false;
      // Keep this reactive even when another object's status replaces the current notice.
      void store.saveFeedback;
      return [...saveRecords(context).values()].some(record => {
        if (record.feedback.status !== "saving" && record.feedback.status !== "unknown") return false;
        const change = record.input.change;
        return change.kind === "case" && change.target.apiId === locator.apiId &&
          change.target.collectionId === locator.collectionId && sameProjectSaveValue(change.target.folderIds,locator.folderIds) &&
          (change.submitted.id === item.caseId && change.submitted.scope === item.scope ||
            change.deletes.some(row => row.caseId === item.caseId && row.scope === item.scope));
      });
    },
    protectedProjects(baseUrl:string, ownerId?:string) {
      const result = new Set<string>();
      for (const entry of contexts.values()) {
        const {serverId, ownerId:subject,scope} = entry.context;
        if (serverId!==baseUrl.replace(/\/$/,"")+"/api/v1" || (ownerId && ownerId!==subject)) continue;
        if (protectedContext(entry)) result.add(JSON.stringify([subject,scope.workspaceId,scope.projectId]));
      }
      return result;
    },
    releaseConnection(baseUrl:string, ownerId?:string) {
      for (const [id, subject] of pendingRoles) {
        if (subject.serverId === baseUrl.replace(/\/$/, "") + "/api/v1" && (!ownerId || subject.ownerId === ownerId)) pendingRoles.delete(id);
      }
      for (const [id,entry] of contexts) {
        if (entry.context.serverId===baseUrl.replace(/\/$/,"")+"/api/v1" && (!ownerId || entry.context.ownerId===ownerId)
          && !protectedContext(entry)) drop(id,entry);
      }
      prune();
    },
    hasUnresolvedAssetWrite(owner: { workspaceId: string; projectId: string; baseUrl?: string; ownerId?: string }, path?: string) {
      if (!owner.baseUrl || !owner.ownerId) return false;
      // A newer notification may replace saveFeedback while an earlier receipt is still missing.
      for (const records of assetSaves.values()) for (const record of records.values()) {
        if (record.feedback.status !== "saving" && record.feedback.status !== "unknown") continue;
        const { context, change } = record.input;
        if (context.serverId !== owner.baseUrl.replace(/\/$/, "") + "/api/v1" || context.ownerId !== owner.ownerId
          || context.scope.workspaceId !== owner.workspaceId || context.scope.projectId !== owner.projectId) continue;
        if (change.kind !== "api" && change.kind !== "case") continue;
        if (!path) return true;
        const { collectionId, folderIds, apiId } = change.target;
        if (path === [owner.projectId, "collections", collectionId, ...folderIds.flatMap(id => ["folders", id]), "apis", apiId, "api.yaml"].join("/")) return true;
      }
      return false;
    },
    async saveAssetEdit(change: ProjectSaveIntent, baseline: ContractProject, subject: string, target: string, onSaved?: (view: OnlineProjectView) => void, baseVersion?: string,
      review?: SaveRecord["review"], draftOwner?: object): Promise<OnlineProjectView | null> {
      const context = store.context && plain(store.context);
      if (!context || !store.visible || !store.view?.project || baseline.id !== store.project?.id) throw new Error("online-project-unavailable");
      if (store.recheckingAccess) return null;
      const records = saveRecords(context);
      const pending = [...records].find(([owner, record]) => {
        if (record.feedback.status !== "saving" && record.feedback.status !== "unknown") return false;
        if (owner === subject) return true;
        const previous = record.input.change;
        // A full API write carries the entire case list. It cannot overlap a
        // case write to that API, even while the first receipt needs verification.
        if ((previous.kind === "api" && change.kind === "case") || (previous.kind === "case" && change.kind === "api"))
          return sameProjectSaveValue(previous.target, change.target);
        if (previous.kind !== "case" || change.kind !== "case" || !sameProjectSaveValue(previous.target, change.target)) return false;
        if (!previous.baseline && !change.baseline) return true;
        const ids = new Set([change.submitted.id, ...change.deletes.map(row => row.caseId)]);
        return ids.has(previous.submitted.id) || previous.deletes.some(row => ids.has(row.caseId));
      })?.[1];
      if (pending) {
        if ((change.kind === "api" || change.kind === "case") && pending.input.change.kind !== change.kind)
          pending.feedback = { ...pending.feedback, retryKind: change.kind };
        setFeedback(pending);
        return null;
      }
      const fixed = plain(change);
      const input: OnlineAssetEditWrite = { context, operation: "saveAssetEdit", intentId: crypto.randomUUID(),
        baseVersion: baseVersion ?? store.view.assets.version, contractProjectId: baseline.id,
        change: fixed.kind === "workflow-create" ? fixed : { ...fixed, dependencies: projectSaveDependencies(baseline, fixed) } };
      const record = shallowReactive<SaveRecord>({ input, feedback: { status: "saving", target }, onSaved, review, draftOwner });
      records.set(subject, record);
      return performAssetEdit(record, false);
    },
    async verifyAssetSave() {
      const context = store.context;
      // A lookup by the original intent is still safe after a transient read failure.
      // Never start a new write until access has been revalidated.
      if (!context || !store.visible || store.projectAccessLost) return false;
      const record = [...(assetSaves.get(key(context))?.values() ?? [])].find(row => row.feedback === store.saveFeedback && row.feedback.status === "unknown");
      if (!record) return false;
      return performAssetEdit(record, true);
    },
    discardDraftFeedback(owner: object) {
      const context = store.context;
      if (!context) return;
      const records = assetSaves.get(key(context));
      if (!records) return;
      // Other editors can display the same API. Only the discarded buffer owns this review.
      for (const [subject, record] of records) {
        if (record.draftOwner !== owner || record.feedback.status === "saving" || record.feedback.status === "unknown") continue;
        if (record.feedback === store.saveFeedback) store.dismissSaveFeedback();
        else records.delete(subject);
      }
      if (!records.size) assetSaves.delete(key(context));
    },
    dismissSaveFeedback() {
      const context = store.context;
      if (!context || store.saveFeedback?.status === "unknown" || store.saveFeedback?.status === "saving") return;
      const records = assetSaves.get(key(context));
      if (records) for (const [subject, record] of records) if (record.feedback === store.saveFeedback) records.delete(subject);
      // Do not strand a blocked request when a later save's banner expires.
      store.saveFeedback = records ? [...records.values()].find(row => row.feedback.status === "unknown")?.feedback ?? null : null;
      retain(context).payloadBytes = undefined;
    },
    async load() {
      const context = store.context && plain(store.context); if (!context || !store.visible) return;
      const token = generation; store.busy = true;
      try {
        if (!await store.checkForUpdates()) return;
        if (!current(token, context)) return;
        const agents = ProjectExecutionAgentsSchema.parse(await api.onlineExecution({ operation: "agents", context }));
        if (!current(token, context)) return;
        store.agents = agents; store.connection = "connected"; store.error = "";
        if (api.pluginsList) { const summary = await api.pluginsList(); if (!current(token, context)) return; store.localPlugins = summary; }
        await store.reloadMaterials();
        await store.refresh();
      } catch (error) { if (current(token, context)) { store.error = String(error instanceof Error ? error.message : error); store.connection = "disconnected"; } }
      finally { if (current(token, context)) store.busy = false; }
    },
    async loadEarlier() {
      const context = store.context && plain(store.context), token = generation, beforeJobId = store.olderCursor;
      if (!context || !store.visible || listing.value || store.loadingOlder || !beforeJobId) return;
      const pageToken = ++pageRead, read = listRead;
      store.loadingOlder = true;
      // A single missing archive invalidates the old page, but cannot mask a
      // project-wide refusal from that same page request.
      const restriction = store.historyRestriction, authorized = captureHistoryAccess();
      try {
        const page = OnlineJobSchema.array().parse(await readHistory({ operation:"list", context, limit:statusPageSize, beforeJobId }));
        if (!current(token,context) || read !== listRead || restriction !== store.historyRestriction || beforeJobId !== store.olderCursor) return;
        pageIssue.value = "";
        const seen = new Set(store.jobs.map(row=>row.jobId));
        const appended:OnlineJob[]=[];
        for (const job of page) {
          if (seen.has(job.jobId)) continue;
          seen.add(job.jobId);
          appended.push(job);
          updateJob(job,false);
        }
        store.jobs = [...store.jobs,...appended];
        store.hasOlderPage = true;
        const cursor = page.at(-1)?.jobId;
        store.olderCursor = page.length === statusPageSize && cursor && cursor !== beforeJobId ? cursor : "";
        schedule();
      } catch (error) {
        if (current(token,context) && authorized() && (restriction === store.historyRestriction || denied(error))) {
          if (read !== listRead && (!denied(error) || missingJob(error))) return;
          clearDeniedHistory(error);
          pageIssue.value = error instanceof Error ? error.message : String(error);
          throw error;
        }
      } finally { if (token === generation && pageToken === pageRead) store.loadingOlder = false; }
    },
    async refresh() {
      const context = store.context && plain(store.context); if (!context || !store.visible) return;
      const token = generation, read = ++listRead, restriction = store.historyRestriction, authorized = captureHistoryAccess();
      listing.value = true;
      statusRead++; pageRead++; store.loadingOlder = false;
      const cursorAtStart = store.olderCursor;
      const beforeRead = new Map(store.jobs.map(job => [job.jobId, job]));
      try {
        const jobs = await readHistory({ operation: "list", context, limit: statusPageSize });
        if (!current(token, context) || read !== listRead || restriction !== store.historyRestriction || store.projectAccessLost) return;
        // A poll or cancellation may already have replaced an item while we
        // awaited this page. Never undo a newer transition for the same task.
        const byId = new Map(store.jobs.map(job => [job.jobId, job]));
        const head = OnlineJobSchema.array().parse(jobs).map(job => {
          const newer = byId.get(job.jobId);
          if (!newer || !isFullOnlineJob(job) || !isFullOnlineJob(newer)
            || !sameProjectSaveValue(job.task, newer.task)) return job;
          if (job.state === "ended" && job.reportState !== "pending") return job;
          if (newer.state === "ended" && newer.reportState !== "pending") return newer;
          return job.state !== "ended" && newer !== beforeRead.get(job.jobId) ? newer : job;
        });
        const last = head.at(-1)?.jobId;
        const overlap = store.hasOlderPage && head.length === statusPageSize ? store.jobs.findIndex(job=>job.jobId===last) : -1;
        if (overlap < 0) {
          store.hasOlderPage = false;
          store.olderCursor = head.length === statusPageSize && last ? last : "";
        }
        store.jobs = reactive((overlap < 0 ? head : [...head,...store.jobs.slice(overlap+1)]) as object) as OnlineJob[];
        store.connection = "connected";
        for (const job of head) updateJob(job, false);
        prune();
        listIssue.value = "";
        if (store.olderCursor !== cursorAtStart) pageIssue.value = "";
        if (!contexts.get(key(context))?.jobs.size && !store.jobs.some(job => job.state !== "ended" || !job.executionReleased
          || isFullOnlineJob(job) && job.reportState === "pending")) statusIssue.value = "";
      } catch (error) {
        if (current(token, context) && authorized() && (restriction === store.historyRestriction || denied(error))) {
          // An older reply can revoke access, but cannot report a missing
          // record or transport failure for a newer successful inventory.
          if (read !== listRead && (!denied(error) || missingJob(error))) return;
          clearDeniedHistory(error);
          listIssue.value = error instanceof Error ? error.message : String(error);
          store.connection = "disconnected";
        }
      } finally {
        if (token === generation && read === listRead) listing.value = false;
        if (current(token, context)) schedule();
      }
    },
    async refreshActive() {
      const context = store.context && plain(store.context); if (!context || !store.visible) return;
      const token = generation, read = ++statusRead;
      try {
        const cached = retain(context);
        const known = new Map([...cached.jobs]);
        for (const job of store.jobs.filter(job => job.state !== 'ended' || !job.executionReleased || isFullOnlineJob(job) && job.reportState === 'pending')) known.set(JSON.stringify([job.agentId, job.jobId, job.executionId]), job);
        const pendingJobs = [...known.values()], limit = Math.min(statusPageSize, pendingJobs.length);
        const cursor = cached.jobCursor; let statusError = '';
        for (let offset = 0; offset < limit; offset++) {
          const existing = pendingJobs[(cursor + offset) % pendingJobs.length]!;
          const authorized = captureHistoryAccess(existing.jobId);
          try {
            const raw = await readHistory({ operation: "status", context, runId: existing.jobId, location: { kind: "agent", agentId: existing.agentId } }, existing);
            if (!current(token, context) || !authorized()) return;
            if (read !== statusRead) {
              // Stale payloads cannot resurrect jobs. A downgraded projection still revokes detail access.
              applyLateStatus(raw, context, existing, token, authorized);
              return;
            }
            updateJob(OnlineJobSchema.parse(raw));
          } catch (error) {
            if (!current(token, context) || !authorized()) return;
            if (read !== statusRead) {
              if (denied(error) && !missingJob(error)) clearDeniedHistory(error, existing);
              return;
            }
            clearDeniedHistory(error, existing);
            statusError ||= error instanceof Error ? error.message : String(error);
          } finally {
            if (read === statusRead && current(token, context)) cached.jobCursor = (cursor + offset + 1) % pendingJobs.length;
          }
        }
        if (!pendingJobs.length) cached.jobCursor = 0;
        // Polling owns only its own warning. It must never mask a failed launch or report.
        statusIssue.value = statusError;
        store.connection = statusError ? 'disconnected' : 'connected';
      } catch (error) { if (read === statusRead && current(token, context)) { statusIssue.value = error instanceof Error ? error.message : String(error); store.connection = "disconnected"; } }
      finally { if (current(token, context)) schedule(); }
    },
    setVisible(visible: boolean) {
      if (visible === store.visible) return;
      store.visible = visible; generation++; stop(); listing.value = false; store.loadingOlder = false;
      if (!visible) clearHistoryIssue();
      else { const run = runs.get(key(store.context)); if (run) publishRun(run); schedule(); }
    },
    async jobAttachmentPaths(jobId:string) {
      const context = store.context && plain(store.context), token = generation;
      if (!context || !store.materialMetadata?.capabilities?.includes('material.read')) return {};
      const raw = await api.onlineExecution({ context, operation:'jobAttachmentPaths', jobId });
      const receipt=JobAttachmentPathsSchema.parse(raw);
      return current(token,context) && receipt.jobId===jobId ? receipt.attachmentPaths : {};
    },
    invalidateMaterialAccess() {
      materialRead++;
      store.materialMetadata = null;
    },
    async reloadMaterials(withUsage = false) {
      const context = store.context && plain(store.context); if (!context || !store.visible) return;
      const token = generation, load = ++materialRead;
      try {
        const raw = await api.onlineExecution({ context, operation: 'materials', ...(withUsage ? { withUsage } : {}) });
        if (!current(token, context) || load !== materialRead) return;
        const metadata = OnlineMaterialsMetadataSchema.parse(raw);
        if (metadata.capabilities && !metadata.capabilities.includes("history.read")) {
          restrictHistory(context,undefined,undefined,false,true);
        }
        if (!metadata.capabilities?.includes('material.read')) {
          store.materialMetadata = { capabilities: metadata.capabilities, credentials: [], attachments: [] };
          store.resetAttachmentPaths();
        } else {
          store.materialMetadata = metadata;
          if (!store.temporaryBindings) store.resetAttachmentPaths();
        }
      } catch (error) {
        if (!current(token, context) || load !== materialRead) return;
        store.materialMetadata = null;
        if (withUsage) restrictHistory(context,undefined,undefined,false,true);
        store.resetAttachmentPaths();
        throw error;
      }
    },
    async uploadAttachment(attachment: z.infer<typeof AttachmentWriteSchema>) {
      const context = store.context && plain(store.context); if (!context) return;
      const token = generation;
      await api.onlineExecution({ context, operation: 'attachmentUpload', attachment });
      if (current(token, context)) await store.reloadMaterials(true);
    },
    async removeAttachment(refId: string, expectedVersion: string) {
      const context = store.context && plain(store.context); if (!context) return;
      const token = generation;
      await api.onlineExecution({ context, operation: 'attachmentRemove', refId, expectedVersion });
      if (current(token, context)) await store.reloadMaterials(true);
    },
    async saveAttachmentBindings(attachmentPaths: Record<string,{refId:string;version:string;hash:string}>, expectedVersion: string) {
      const context = store.context && plain(store.context);
      if (!context || !store.materialMetadata?.capabilities?.includes('attachment.manage')) throw new Error('forbidden');
      const token = generation;
      await api.onlineExecution({ context, operation: 'saveAttachmentBindings', expectedVersion, attachmentPaths: plain(attachmentPaths) });
      if (current(token, context)) await store.reloadMaterials(true);
    },
    resetAttachmentPaths() {
      bindingEdits.clear();
      applyBindings(plain(store.materialMetadata?.defaults?.attachmentPaths ?? {}), false);
    },
    unbindAttachment(path:string) {
      const paths = { ...store.materials.attachmentPaths };
      delete paths[path];
      store.updateAttachmentPaths(paths, path);
    },
    bindAttachment(path: string, refId: string) {
      const attachment = store.materialMetadata?.attachments.find(item => item.refId === refId); if (!attachment) throw new Error('attachment-unavailable');
      const selected = { refId: attachment.refId, version: attachment.version, hash: attachment.hash };
      store.updateAttachmentPaths({ ...store.materials.attachmentPaths, [path]: selected }, path);
    },
    updateAttachmentPaths(attachmentPaths: Paths, editedPath?: string) {
      bindingRevision++;
      if (editedPath === undefined) {
        bindingEdits.clear();
        for (const path of Object.keys({ ...store.materialMetadata?.defaults?.attachmentPaths, ...attachmentPaths })) {
          bindingEdits.set(path, bindingRevision);
        }
      } else bindingEdits.set(editedPath, bindingRevision);
      applyBindings(attachmentPaths, true);
    },
    setRefreshMs(value: number) { ClientConfigSchema.shape.statusRefreshMs.max(2147483647).parse(value); store.statusRefreshMs = value; schedule(); },
    setCachePreferences(value: unknown) {
      const parsed = OnlineExecutionCachePreferencesSchema.safeParse(value);
      if (!parsed.success) throw new Error('online-cache-settings-invalid');
      try { if (!storage) throw new Error('Storage unavailable'); storage.setItem(ONLINE_EXECUTION_CACHE_SETTINGS_KEY, JSON.stringify(parsed.data)); }
      catch { store.cachePreferenceDiagnostic = 'online-cache-settings-save-failed'; throw new Error('online-cache-settings-save-failed'); }
      store.cachePreferences = Object.freeze(parsed.data); store.cachePreferenceDiagnostic = null; prune();
    },
    async save(delta: AssetDelta) {
      const context = store.context && plain(store.context); if (!context) return;
      if (store.directoryDraftConflict) throw new Error("online-directory-project-draft-conflict");
      const token = generation; const view = OnlineProjectViewSchema.parse(await api.onlineExecution({ operation: "save", context, delta: plain(delta) }));
      if (!current(token, context)) return;
      acceptProjectView(context, view, false);
    },
    cancellableStressJob(run: RunRecord) {
      return receiptJobs(run).find(job => job.canCancel && job.state !== "ended" && job.cancelState === "none");
    },
    stressPlanActive(item: SavedStressPlan): boolean {
      const active = (job: OnlineJob) => job.state !== "ended";
      return store.submissions.some(run => {
        if (run.target.stressPlanId !== item.id) return false;
        if (run.pending) return true;
        return receiptJobs(run).some(active);
      }) || store.jobs.some(job => active(job) && isFullOnlineJob(job) && job.task.target.kind === "stress"
        && (isAgentStressTrial(job) ? matchesStressTrial(job.task.target.plan, item.plan) : matchesPlan(job.task.target.plan, item.plan)));
    },
    async writeStressPlan(baseline: SavedStressPlan | undefined, next: SavedStressPlan | undefined, deleteVersion?: string): Promise<void> {
      const id = baseline?.id ?? next?.id, project = savedProject();
      if (!id || !project || !store.visible || store.projectAccessLost || !store.view || store.running) throw new Error("online-project-unavailable");
      const entries = project.stressPlans ?? [];
      const matches = entries.filter(item => item.id === id);
      if (store.dirty || store.hasProjectUpdates || store.directoryDraftConflict || matches.length > 1
        || !sameProjectSaveValue(matches[0], baseline) || (next && next.id !== id)
        || (!next && (deleteVersion !== store.view.assets.version || store.stressPlanActive(baseline!)))) throw new Error("version_conflict");
      const plans = next ? entries.map(item => item.id === id ? next : item) : entries.filter(item => item.id !== id);
      if (next && !baseline) plans.push(next);
      // Derive from the applied snapshot only. A new unrelated draft during the IPC must survive the receipt.
      try { await store.saveProject({ ...project, stressPlans: plans }, "api-buffer"); }
      catch (error) {
        if (/version_conflict/.test(String(error))) void store.checkForUpdates();
        throw error;
      }
      if (!sameProjectSaveValue(savedProject()?.stressPlans?.find(item => item.id === id), next)) throw new Error("version_conflict");
    },
    async saveProject(project: ContractProject, mode: "whole-draft" | "api-buffer" | "directory" = "whole-draft") {
      const context = store.context && plain(store.context); if (!context || !store.view) throw new Error("online-project-unavailable");
      if (mode === "whole-draft" && store.directoryDraftConflict) throw new Error("online-directory-project-draft-conflict");
      const token = generation; const view = OnlineProjectViewSchema.parse(await api.onlineExecution({
        operation: "saveProject", context, project: plain(project), expectedVersion: store.view.assets.version,
        ...(mode === "directory" ? { directoryOnly: true as const } : {}),
      }));
      if (!current(token, context)) throw new Error("online-session-changed");
      acceptProjectView(context, view, mode !== "whole-draft");
    },
    acceptDirectoryView(context: OnlineExecutionContext, view: OnlineProjectView): boolean {
      return acceptProjectView(context, view, true);
    },
    receiveDirectoryWrite(input: OnlineDirectoryWrite, result: OnlineDirectoryResult): boolean {
      const { context } = input;
      if (!result.view || !store.view || key(store.context) !== key(context) || !sameScope(result.view, context) || !store.visible) return false;
      if (result.status !== "saved") { observeProject(context, result.view); return false; }
      if (!result.recovered && input.expectedVersion === store.view.assets.version
          && BigInt(result.view.assets.version) === BigInt(input.expectedVersion) + 1n) {
        return acceptProjectView(context, result.view, true);
      }
      const projected = projectDirectoryReceipt(savedProject(), input, result);
      if (!projected) { observeProject(context, result.view); return false; }
      if (!store.dirty) store.project = editableProject(projected.project);
      else store.directoryDraftConflict = true;
      store.saved = JSON.stringify(projected.project);
      const files = new Map(store.projectedDirectoryFiles.filter(file => !projected.deletedPrefixes.some(prefix => file.path.startsWith(prefix))).map(file => [file.path, file]));
      for (const file of projected.files) files.set(file.path, file);
      store.projectedDirectoryFiles = [...files.values()];
      store.projectedDirectoryDeletes = [...new Set([...store.projectedDirectoryDeletes, ...projected.deletedPrefixes])];
      observeProject(context, result.view);
      return true;
    },
    async run(target: TaskTarget, savedPlanId?: string, trial = false, indices?: number[]) {
      const context = store.context && plain(store.context); if (!context || !store.view || !store.visible) throw new Error("online-project-unavailable");
      // Authorize the exact saved definition. Only admission and execution use the temporary load.
      let runTarget = target, savedPlan: SavedStressPlan | undefined;
      if (target.kind === "stress") {
        runTarget = trial ? { ...target, plan: toStressTrial(target.plan, indices) } : target;
        const limits = store.stressLimits(runTarget.plan, trial);
        if (limits.unavailable) throw new Error("stress-agent-unavailable");
        const planKey = stressPlanKey(target.plan);
        const matches = planKey === null ? undefined : savedProject()?.stressPlans?.filter(item =>
          (savedPlanId === undefined || item.id === savedPlanId) && stressPlanKey(item.plan) === planKey);
        if (matches?.length === 1) savedPlan = matches[0];
        if (!savedPlan || store.dirty) throw new Error("save-before-running");
        if (store.hasProjectUpdates || !store.isStressConfirmed(target.plan, savedPlan.id, undefined, trial, indices)) throw new Error("stress-confirmation-required");
        if (limits.exceeded || (trial ? 1 : store.stressWorkerCount) > limits.workerLimit) throw new Error("stress-capacity-exceeded");
      } else if (target.kind !== "debug" && store.dirty) throw new Error("save-before-running");
      if (store.location.kind === "agent" && store.localOnlyRefIds.length) throw new Error("local-material-required");
      if (runs.get(key(context))?.pending) throw new Error('online-run-in-progress');
      const suite = target.kind === "suite" ? savedProject()?.suites?.find(item => item.id === target.suiteId) : undefined;
      let override = target.kind === "stress" ? target.plan.environmentId ?? store.environmentId : store.environmentId;
      // A named environment belongs to the saved suite and the rerun identity.
      // Only UUID overrides can cross the online execution boundary.
      if (target.kind === "suite" && override !== undefined && !z.string().uuid().safeParse(override).success) {
        if (!override || override !== suite?.environmentId) throw new Error("run-launch-environment-unavailable");
        override = undefined;
      }
      const cached = retain(context);
      const identity = submissionKey(target, savedPlan?.id);
      const prior = cached.uncertain.get(identity);
      if (prior && !options.confirmNewSubmission?.(prior.runId)) {
        if (target.kind === "stress") store.invalidateStressConfirmation();
        chooseRun(prior);
        store.error = prior.error;
        return;
      }
      const stress = target.kind === 'stress' ? stressRunConfig(trial, store.stressConfirmedOrigins) : undefined;
      const peers = stress && !trial ? [...store.stressPeerIds] : [];
      if (stress) store.invalidateStressConfirmation();
      const runId = crypto.randomUUID(); const location = plain(store.location); const sessionKey = JSON.stringify([context, location]);
      const invocation = target.kind === 'debug' ? target.invocation : null;
      const targetName = invocation ? debugTargetFacts(invocation, context.scope, store.view.project ?? undefined).name
        : target.kind === 'workflow' ? store.project?.workflows.find(item => item.id === target.workflowId)?.name
        : target.kind === 'stress' ? savedPlan?.name : suite?.name;
      const environmentId = override ?? suite?.environmentId;
      const locationName = location.kind === 'agent' ? store.agents?.agents.find(agent => agent.id === location.agentId)?.name : undefined;
      const environmentName = store.project?.environments.find(env => env.id === environmentId)?.name;
      // A running case pins its endpoint path. Only ordinary requests participate in the request history lookup.
      const run: RunRecord = shallowReactive({ context, runId, submittedAt: new Date().toISOString(), target: { kind: target.kind,
        ...(invocation?.mode === "case" ? {debugCaseLocator:plain(invocation.locator),
          ...(invocation.rowIndex !== undefined ? {rowIndex:invocation.rowIndex} : {})} : {}),
        ...(target.kind === "suite" ? { suiteId: target.suiteId, suiteVersion: store.view.assets.version,
          ...(target.rerun ? { suiteSourceRunId: target.rerun.sourceRunId, rowIndex: target.rerun.suiteRow ?? target.rerun.rowIndex } : {}) } : {}), ...(savedPlan ? { stressPlanId: savedPlan.id, stressVersion: store.view.assets.version } : {}), ...(stress?.trial ? { stressTrial: true as const } : {}), ...(invocation && invocation.mode !== 'case'
        ? { sentVersion: requestVersion(invocation.request, invocation.parameters, invocation.settings, invocation.environmentId,location.kind==="local" && store.project ? privateRevision({root:"online:"+JSON.stringify(context),locator:{...context.scope,projectId:store.project.id}}) : 0),
          ...(invocation.mode === 'request' ? {debugRequestLocator: plain(invocation.locator)} : { debugDraftId: invocation.draftId }) }
        : {}) }, targetName, location, locationName, environmentId, environmentName, pending: true, error: '' });
      cached.pending.add(runId); cached.payloadBytes = undefined;
      // Bound the desktop results to the same terminal history limit as the execution host.
      // The one displaced receipt is still subject to revocation until admission is known.
      const previousHistory = histories.get(key(context)) ?? [];
      const history = [run, ...previousHistory];
      cached.displaced = history.length > 100 ? history.pop() : undefined;
      histories.set(key(context), history); store.submissions = [...history, ...store.submissions.filter(item => item.restoredStress)];
      runs.set(key(context), run); chooseRun(run); store.error = ''; publishRun(run);
      let refused=false, withheld=false;
      const submittedRevision = store.temporaryBindings ? bindingRevision : undefined;
      const submittedAssets = store.view.assets;
      try {
        const raw = await api.onlineExecution({ operation: "run", context, runId, location, ...(peers.length && target.kind==="stress" ? {peerAgentIds:peers,fleetApproval:store.fleetApproval(target.plan)} : {}), target: plain(runTarget), expectedVersion: store.view.assets.version,
          ...(override !== undefined ? {environmentId: override} : {}), ...(target.kind === 'debug' && debugSessions.has(sessionKey) ? { debugSessionId: debugSessions.get(sessionKey) } : {}), runConfig: stress ? { stress } : {}, materials: { projectId: context.scope.projectId, ...plain(store.materials) }, localOnlyRefIds: [...store.localOnlyRefIds] });
        const rejection=PreparationRefusalSchema.safeParse(raw);
        if(rejection.success){
          refused=true;
          const reason=rejection.data.reason;
          throw Error(rejection.data.paths?.length ? reason + ": " + rejection.data.paths.join(", ") : reason);
        }
        // The stopped request can return an authenticated report with the actual aborted exchange.
        if (location.kind === "local" && target.kind === "debug" && run.stopRequested && acceptStop(run, raw)) return;
        if (location.kind === 'local') {
          const result = OnlineLocalResultSchema.parse(raw);
          if (result.runId !== runId) throw new Error('fixed-input-mismatch');
          if (restrictedRuns.has(run)) { withheld = true; return; }
          run.result = result;
          if (result.debugSessionId) { debugSessions.set(sessionKey, result.debugSessionId); cached.debugKeys.add(sessionKey); }
        }
        else if (peers.length) {
          const jobs = OnlineJobSchema.array().length(peers.length+1).parse(raw);
          const ids = [location.agentId,...peers];
          for (const [i,job] of jobs.entries()) {
            if (job.agentId !== ids[i]) throw new Error("fixed-input-mismatch");
            observeJob(context,job);
          }
          run.fleetJobs = jobs; run.job = jobs[0]!; run.agentRef = jobReference(run.job);
          if (key(context) === key(store.context)) store.jobs = [...jobs,...store.jobs.filter(j=>!jobs.some(item=>item.jobId===j.jobId))];
        }
        else {
          const job = OnlineJobSchema.parse(raw);
          run.agentRef = jobReference(job);
          observeJob(context, job);
          if (restrictedRuns.has(run) && isFullOnlineJob(job)) { withheld = true; return; }
          if (!isFullOnlineJob(job)) restrictHistory(context, job, undefined, true);
          run.job = job;
          if (isFullOnlineJob(job) && job.task.debugSessionId) { debugSessions.set(sessionKey, job.task.debugSessionId); cached.debugKeys.add(sessionKey); }
        }
        const launchedPlan = runTarget.kind === "stress" && runTarget.plan;
        if (location.kind === "agent" && launchedPlan && savedPlan && submittedAssets.contractProjectId && run.job?.agentId === location.agentId
          && (run.fleetJobs ?? [run.job]).every(job => !isFullOnlineJob(job) || job.task.target.kind === "stress" && matchesPlan(job.task.target.plan, launchedPlan)))
          rememberStressLink(storage, run, submittedAssets.manifestHash, submittedAssets.contractProjectId);
      } catch (error) { const failure = error instanceof z.ZodError && error.issues.some(issue => issue.path.includes('output')) ? new Error('invalid-core-output') : error; run.error = failure instanceof Error ? failure.message : String(failure);
        // A rejected local invocation can already have a terminal receipt. Reconcile
        // against the original context, without changing the user's current selection.
        if (!refused && location.kind === "local" && (target.kind === "workflow" || target.kind === "stress" || target.kind==="debug" && target.invocation.mode==="case") && (run.stopRequested || run.error.includes("local-run-cancelled"))) {
          if (!run.localReport && !run.result) {
            try {
              const receipt = await api.onlineExecution({ operation: "report", context, location, runId });
              acceptStop(run, receipt);
            } catch { /* retain the uncertain submission for manual reconciliation */ }
          }
          if (run.localReport || run.result) { run.error = ""; return; }
          run.stopRequested = true;
        }
        if (/version_conflict/.test(run.error) && key(context) === key(store.context)) void store.checkForUpdates();
        throw failure;
      }
      finally {
        // A submitted run may finish through cancel/report instead of the nominal result path.
        // A rejected preparation or a newer binding must not lose the user's selection.
        const admitted = withheld || run.result || run.job || run.localReport?.output || run.localReport?.executionFact === "started";
        if (!refused && admitted && submittedRevision !== undefined && store.temporaryBindings && key(context) === key(store.context)) {
          consumeBindings(submittedRevision);
        }
        run.pending = false;
        cached.pending.delete(runId);
        cached.displaced = undefined;
        cached.payloadBytes = undefined;
        if (!refused && !withheld && !run.result && !run.job && (!run.localReport || run.localReport.executionFact === "uncertain")) cached.uncertain.set(identity,run);
        publishRun(run);
        if (refused && runs.get(key(context))===run) {
          histories.set(key(context),previousHistory);
          runs.delete(key(context));
          if(key(context)===key(store.context)){
            store.submissions=[...previousHistory,...store.submissions.filter(item => item.restoredStress)];
            const selected=store.resultSelection;
            if(selected && "runId" in selected && selected.runId===runId)store.resultSelection=null;
          }
        }
        prune();
      }
    },
    async cancelLocal() {
      if (!store.context || !store.activeLocalRunId) return;
      const context = plain(store.context), runId = store.activeLocalRunId;
      const run = runs.get(key(context));
      const stopping = run?.runId === runId && (run.target.kind === "workflow" || run.target.kind === "stress" || run.target.kind==="debug") ? run : undefined;
      if (stopping) stopping.stopRequested = true;
      try {
        const receipt = await api.onlineExecution({ operation: 'cancel', context, location: { kind: 'local' }, runId });
        if (stopping && !stopping.result && acceptStop(stopping, receipt)) publishRun(stopping);
      } catch (error) {
        if (stopping?.pending && !stopping.localReport) stopping.stopRequested = false;
        throw error;
      }
    },
    interruptedSelection(): RunRecord | undefined {
      const selected=store.resultSelection;
      if (!selected || !("runId" in selected) || !selected.runId || !store.context || !store.hasHistoryContext(store.context)) return;
      const run=store.submissions.find(item=>item.runId===selected.runId);
      if (!run || run.pending || run.result || run.job || run.localReport ||
        !/\bonline-(?:session-changed|not-signed-in)\b/.test(run.error) || key(run.context)!==key(store.context)) return;
      return run;
    },
    async recheckInterrupted():Promise<void> {
      const run=store.interruptedSelection();
      if (!run || checkingInterrupted.has(run)) return;
      checkingInterrupted.add(run);
      try {
        // Reuse only the read path. A missing report stays uncertain and cannot
        // authorize another run or clear the previous submission guard.
        await store.selectSubmission(run.runId);
      } catch { /* The explicit task-record action can retry after reconnection. */ }
      finally { checkingInterrupted.delete(run); }
    },
    async selectSubmission(runId: string) {
      const cached = store.context && contexts.get(key(store.context));
      const unresolved = cached && [...cached.uncertain].find(([,item]) => item.runId === runId);
      const run = store.submissions.find(item => item.runId === runId) ?? unresolved?.[1];
      if (!run || !store.hasHistoryContext(run.context)) throw new Error('run-record-unavailable');
      if (!run.pending && !run.result && !run.agentRef && (run.error || unresolved || restrictedRuns.has(run))) {
        chooseRun(run); store.error = run.error;
        const selection = store.resultSelection, token = generation, context = plain(run.context);
        const {allowed: authorized, project} = historyAccess(runId);
        const live = () => current(token,context) && authorized() && selection === store.resultSelection;
        if (run.location.kind === "agent") {
          let raw;
          try { raw = await api.onlineExecution({ operation:"findIntent", context, agentId:run.location.agentId, intentId:runId }); }
          catch (error) {
            const publish = live();
            if (project() || inactiveVisit(context, token)) clearDeniedHistory(error, undefined, undefined, context);
            if (publish) throw error;
            return;
          }
          if (!live()) {
            // Intent lookup has a fixed submitting agent but no known job ID yet.
            if (Array.isArray(raw) && raw.length === 1) applyLateStatus(raw[0], context, run.location, token, project);
            return;
          }
          const [job] = z.array(OnlineJobSchema).max(1).parse(raw);
          if (!job) return;
          const scope = onlineJobScope(job);
          if (job.agentId !== run.location.agentId || scope.workspaceId !== context.scope.workspaceId || scope.groupId !== context.scope.groupId || scope.projectId !== context.scope.projectId) throw new Error("fixed-input-mismatch");
          if (isFullOnlineJob(job) && job.task.target.kind === "stress" && job.task.target.plan.partition) {
            const siblings = await store.readStressBatch(job.jobId, true);
            if (!live()) return;
            run.fleetJobs = siblings.map(row => row.job);
          }
          run.job = job; run.agentRef = jobReference(job); run.error = "";
          if (unresolved && cached?.uncertain.get(unresolved[0]) === run) cached.uncertain.delete(unresolved[0]);
          await store.inspect(job); return;
        } else {
          let raw;
          try { raw = await readHistory({operation:"report", context, location:run.location, runId}); }
          catch (error) {
            if (!current(token,context) || !authorized()) return;
            const selected = selection === store.resultSelection;
            clearDeniedHistory(error, undefined, runId);
            if (selected) throw error;
            return;
          }
          if (!live()) return;
          const result = OnlineLocalResultSchema.safeParse(raw);
          if (!result.success) {
            const report = OnlineReportSchema.parse(raw);
            if (report.executionId !== runId) throw new Error("fixed-input-mismatch");
            assertSuiteReceipt(run, report.output);
            restrictedRuns.delete(run);
            run.localReport = report;
            store.report = report;
            store.error = run.error = "";
            const terminal = ["failed","cancelled","timed-out","passed"].includes(report.verdict) && report.executionFact !== "uncertain";
            if (terminal && unresolved && cached?.uncertain.get(unresolved[0]) === run) cached.uncertain.delete(unresolved[0]);
            return;
          }
          if (result.data.runId !== runId) throw new Error("fixed-input-mismatch");
          assertSuiteReceipt(run, result.data.output);
          restrictedRuns.delete(run);
          run.result = result.data; run.localReport = undefined;
        }
        run.error = "";
        if (unresolved && cached?.uncertain.get(unresolved[0]) === run) cached.uncertain.delete(unresolved[0]);
      }
      if (run.agentRef) {
        store.report = null; store.localResult = null; store.selectedJobId = '';
        store.resultSelection = { kind: 'agent', runId };
        await store.inspectJobStatus(run.context,run.agentRef,{submission:run});
        return;
      }
      chooseRun(run); store.localResult = run.result ?? null; store.error = run.error;
    },
    async inspectJobStatus(context: OnlineExecutionContext, expected: JobRef,
      options: { submission?: RunRecord; intentCurrent?: () => boolean; deferSelection?: boolean } = {}): Promise<boolean> {
      if (!store.hasHistoryContext(context)) throw new Error("run-record-unavailable");
      const token = generation, {allowed: authorized, project} = historyAccess(expected.jobId);
      const selection = options.submission && store.resultSelection;
      const live = () => current(token,context) && (options.intentCurrent?.() ?? true);
      const canPublish = () => live() && (!selection || selection === store.resultSelection);
      // Polling can downgrade the very same job without replacing its pending selection.
      const checkAccess = () => {
        if (authorized()) return true;
        if (!canPublish()) return false;
        if (selection) store.resultSelection = null;
        throw new Error("run-record-unavailable");
      };
      let raw;
      try {
        raw = await readHistory({operation:"status",context:plain(context),
          location:{kind:"agent",agentId:expected.agentId},runId:expected.jobId}, expected);
      } catch (error) {
        if (!checkAccess()) return false;
        const publish = canPublish();
        clearDeniedHistory(error,expected);
        if (publish) throw error;
        return false;
      }
      if (!checkAccess()) return false;
      if (!canPublish()) {
        // A downgrade affects this visit even when another report is now selected.
        applyLateStatus(raw, context, expected, token, project);
        return false;
      }
      const job = OnlineJobSchema.parse(raw);
      if (job.jobId !== expected.jobId || job.executionId !== expected.executionId || job.agentId !== expected.agentId)
        throw new Error("fixed-input-mismatch");
      const run = options.submission;
      if (run?.restoredStress && !restoredStressRuns([job]).some(item => item.runId === run.runId)) {
        // A status-only reply revokes the old task and its plan link even though it cannot restore the report.
        if (!isFullOnlineJob(job)) await store.inspect(job);
        throw new Error("run-record-unavailable");
      }
      await store.inspect(job,options.intentCurrent,options.deferSelection);
      if (!live()) return false;
      if (isFullOnlineJob(job) && !authorized()) throw new Error("run-record-unavailable");
      return true;
    },
    hasHistoryContext(context: OnlineExecutionContext): boolean {
      return store.visible && !store.projectAccessLost && key(context) === key(store.context);
    },
    // Returning to a workflow must not change the selected task or publish a late reply to another session.
    async readWorkflowReport(context: OnlineExecutionContext, location: ExecutionLocation, runId: string,
      executionId: string): Promise<WorkflowRunResult | undefined> {
      if (!store.hasHistoryContext(context)) return;
      const token = generation, authorized = captureHistoryAccess(runId);
      let raw;
      try { raw = await readHistory({operation:"report", context, location, runId}); }
      catch (error) {
        if (!current(token,context) || !authorized()) return;
        clearDeniedHistory(error, location.kind === "agent" ? {agentId:location.agentId,jobId:runId,executionId} : undefined,runId);
        throw error;
      }
      if (!current(token,context) || !authorized()) return;
      const local = location.kind === "local" && OnlineLocalResultSchema.safeParse(raw);
      const archived = local && local.success ? local.data : OnlineReportSchema.parse(raw);
      if (("runId" in archived ? archived.runId : archived.executionId) !== executionId || archived.output?.kind !== "workflow") return;
      return archived.output.result;
    },
    async readAgentArchive(job: OnlineJob): Promise<OnlineReport | undefined> {
      const context = store.context && plain(store.context);
      if (!context || !store.hasHistoryContext(context) || !isFullOnlineJob(job) || job.reportState !== "archived") return;
      if (!sameProjectSaveValue(job.task.scope,context.scope)) throw new Error("fixed-input-mismatch");
      const token = generation, authorized = captureHistoryAccess(job.jobId);
      const live = () => current(token,context) && authorized();
      try {
        const report = await readAgentReport({onlineExecution: readHistory},context,job,store.submissions,live);
        if (live()) return report;
      } catch (error) {
        if (!live()) return;
        clearDeniedHistory(error,job);
        throw error;
      }
    },
    async inspect(job: OnlineJob, intentCurrent: () => boolean = () => true, deferSelection = false) {
      const context = store.context && plain(store.context); if (!context) return;
      const scope = onlineJobScope(job);
      if (scope.workspaceId !== context.scope.workspaceId || scope.groupId !== context.scope.groupId || scope.projectId !== context.scope.projectId) throw new Error('fixed-input-mismatch');
      const token = generation;
      const select = () => {
        store.error = '';
        updateJob(job);
        store.selectedJobId = job.jobId; store.report = null; store.localResult = null;
        store.resultSelection = { kind: 'agent', job: plain(job) };
      };
      if (!deferSelection) select();
      if (!isFullOnlineJob(job) || job.reportState !== "archived") {
        if (deferSelection && intentCurrent()) select();
        return;
      }
      const authorized = captureHistoryAccess(job.jobId);
      const report = await store.readAgentArchive(job);
      if (!report || !authorized() || !intentCurrent() || !current(token,context) || (!deferSelection && store.selectedJobId !== job.jobId)) return;
      if (deferSelection) select();
      const selected = store.resultSelection;
      if (current(token, context) && selected?.kind === 'agent' && 'job' in selected && isFullOnlineJob(selected.job) && selected.job.reportState === 'archived' && selected.job.jobId === job.jobId && selected.job.executionId === job.executionId) {
        store.report = report;
      }
    },
    async readStressBatch(id: string, statusOnly = false) {
      const context = store.context && plain(store.context), token = generation;
      if (!context || !store.visible) throw new Error("online-project-unavailable");
      const restriction = store.historyRestriction, authorized = captureHistoryAccess();
      const live = () => current(token,context) && restriction === store.historyRestriction && !store.projectAccessLost;
      let reading = id;
      const read = async () => {
        const jobs = OnlineJobSchema.array().max(8).parse(await readHistory({operation:"stressBatch", context, jobId:id}));
        const anchor = jobs.find(job=>job.jobId===id);
        const group = anchor && isFullOnlineJob(anchor) && anchor.task.target.kind==="stress" ? anchor.task.target.plan.partition : null;
        if (!group || !anchor || !isFullOnlineJob(anchor)
          || [jobs.map(j=>j.jobId),jobs.map(j=>j.agentId),jobs.map(j=>j.executionId)].some(ids=>new Set(ids).size!==ids.length))
          throw new Error("fixed-input-mismatch");
        const seen = new Set<number>();
        const result = [];
        for (const job of jobs) {
          if (!live() || !isFullOnlineJob(job) || job.task.target.kind !== "stress"
            || !sameProjectSaveValue(job.task.scope,context.scope)) throw new Error("fixed-input-mismatch");
          const tag = job.task.target.plan.partition;
          if (tag?.id !== group.id || tag.count !== group.count || seen.has(tag.index)
            || job.task.snapshotId !== anchor.task.snapshotId || job.task.manifestHash !== anchor.task.manifestHash)
            throw new Error("fixed-input-mismatch");
          seen.add(tag.index);
          let measurement: FleetMeasurement | undefined;
          if (!statusOnly && job.state==="ended" && job.executionReleased && job.reportState==="archived") {
            let report;
            try {
              reading = job.jobId;
              report = OnlineReportSchema.parse(await readHistory({operation:"report",context,location:{kind:"agent",agentId:job.agentId},runId:job.jobId}));
            } catch (error) {
              if (denied(error)) throw error;
              result.push({job,index:tag.index,measurement:undefined});
              continue;
            }
            if (report.executionId !== job.executionId) throw new Error("fixed-input-mismatch");
            if (report.output?.kind==="stress") {
              const r=report.output.result;
              if (!sameProjectSaveValue(r.plan.partition,tag)) throw new Error("fixed-input-mismatch");
              measurement={index:tag.index,requests:r.httpExchanges.completed,failed:r.requests.failed,completed:r.iterations.completed,
                start:r.startedAt,end:r.finishedAt,passed:!r.incomplete && r.verdict.status==="passed" && fleetPassed(job, report)};
            }
          }
          result.push({job,index:tag.index,measurement});
        }
        if (!live()) throw new Error("online-project-unavailable");
        const ordered = result.sort((a,b)=>a.index-b.index);
        const siblings = ordered.map(row => row.job);
        for (const job of siblings) observeJob(context, job);
        for (const receipt of store.submissions) {
          if (siblings.some(job => sameProjectSaveValue(jobReference(job), receipt.agentRef))) receipt.fleetJobs = siblings;
        }
        return ordered;
      };
      try { return await read(); }
      catch (error) {
        if (current(token, context) && authorized()) clearDeniedHistory(error,undefined,reading);
        throw error;
      }
    },
    async cancel(job: OnlineJob) {
      const context = store.context && plain(store.context); if (!context) return;
      const token = generation, {allowed, project} = historyAccess(job.jobId);
      const raw = await api.onlineExecution({ operation: "cancel", context, runId: job.jobId, location: { kind: "agent", agentId: job.agentId } });
      if (!current(token, context) || !allowed()) {
        // A cancellation refusal is not a history refusal. Only a matching
        // status-only reply proves that this visit lost access to the task.
        applyLateStatus(raw, context, job, token, project);
        return;
      }
      updateJob(OnlineJobSchema.parse(raw)); schedule();
    },
  });
  function receiptJobs(run: RunRecord): OnlineJob[] {
    const prior = run.fleetJobs ?? (run.job ? [run.job] : []);
    return prior.map(receipt => {
      const latest = store.jobs.find(job => job.agentId === receipt.agentId
        && job.jobId === receipt.jobId && job.executionId === receipt.executionId);
      return !latest || receipt.state === "ended" && latest.state !== "ended" ? receipt : latest;
    });
  }
  function denied(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return /\b(?:forbidden|unauthorized|job_not_found)\b|HTTP (?:401|403|404)\b/.test(message);
  }
  // A late history reply cannot publish to the open view. It can still revoke the
  // previous visit's cache, but never an intervening visit to that same project.
  function inactiveVisit(context: OnlineExecutionContext, token: number) {
    const id = key(context);
    return id !== key(store.context) && (contexts.get(id)?.visit ?? Infinity) <= token;
  }
  function applyLateStatus(raw: unknown, context: OnlineExecutionContext, expected: JobRef | Pick<JobRef, "agentId">,
    token: number, project: () => boolean) {
    const active = project();
    if (!active && !inactiveVisit(context, token)) return;
    const status = OnlineJobSchema.safeParse(raw);
    if (!status.success || isFullOnlineJob(status.data) || !sameProjectSaveValue(status.data.scope, context.scope)
      || status.data.agentId !== expected.agentId) return;
    if ("jobId" in expected && (status.data.jobId !== expected.jobId || status.data.executionId !== expected.executionId)) return;
    if (active) {
      // Revocation is authoritative, an obsolete "running" state is not.
      const finished = store.jobs.some(job => job.jobId === status.data.jobId && job.executionId === status.data.executionId
        && job.agentId === status.data.agentId && job.state === "ended");
      if (finished && (status.data.state !== "ended" || status.data.canCancel)) restrictHistory(context, status.data);
      else updateJob(status.data);
    } else restrictHistory(context, status.data, undefined, true);
  }
  async function readHistory(input: OnlineExecutionInput, expected?: JobRef) {
    const { context } = input, token = generation;
    const runId = "runId" in input ? input.runId : input.operation === "stressBatch" ? input.jobId : undefined;
    const {allowed, project} = historyAccess(runId);
    try {
      const raw = await api.onlineExecution(input);
      if (input.operation === "status" && expected && (!current(token, context) || !allowed()))
        applyLateStatus(raw, context, expected, token, project);
      return raw;
    } catch (error) {
      if ((!current(token, context) || !allowed()) && (project() || inactiveVisit(context, token)))
        clearDeniedHistory(error, expected, runId, context);
      throw error;
    }
  }
  function missingJob(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return !/\b(?:forbidden|unauthorized)\b|HTTP (?:401|403)\b/.test(message)
      && /\bjob_not_found\b|HTTP 404\b/.test(message);
  }
  function clearDeniedHistory(error: unknown, ref?: JobRef, runId = ref?.jobId, context = store.context) {
    if (!denied(error)) return;
    const missing = missingJob(error);
    if (missing && !runId) return;
    restrictHistory(context, ref, missing ? runId : undefined);
  }
  function assertSuiteReceipt(run: RunRecord, output: OnlineReport["output"]) {
    if (run.target.kind !== "suite" || !output || output.kind === "failure" && output.targetKind === "suite") return;
    if (output.kind !== "suite" || output.result.collectionId !== run.target.suiteId ||
        !output.result.suite || output.result.suite.projectId !== store.view?.assets.contractProjectId)
      throw Error("fixed-input-mismatch");
  }
  function restrictVisibleHistory(restriction: HistoryRestriction, statusOnly: boolean) {
    const { job: ref, missing } = restriction;
    if (missing) missingRuns.set(missing,(missingRuns.get(missing) ?? 0) + 1);
    else {
      historyEpoch.value++;
      missingRuns.clear();
      store.olderCursor = "";
      store.hasOlderPage = false;
    }
    // A 403 applies to the project even when the failed request named one job.
    // Keep the original IDs and local selection so a refresh can reauthorize
    // that receipt without resubmitting it or replaying a cached output.
    store.historyRestriction = restriction;
    const selected = store.resultSelection;
    const selectedRef = selected?.kind !== "agent" ? undefined : "job" in selected ? selected.job
      : store.submissions.find(receipt => receipt.runId === selected.runId)?.agentRef;
    if (selected?.kind === "agent" && (!missing || selectedRef?.jobId === missing) && !(statusOnly && selectedRef?.jobId === ref?.jobId)) {
      store.resultSelection = null; store.selectedJobId = ''; store.report = null;
    }
    if (store.localResult?.output.kind === "suite" && (!missing || store.localResult.runId === missing))
      store.localResult = null;
    if (selected?.kind === "local" && store.report?.output?.kind === "suite" && (!missing || selected.runId === missing))
      store.report = null;
  }
  function restrictHistory(context: OnlineExecutionContext | null, ref?: JobRef, missing?: string, statusOnly = false, allOutputs = false) {
    const id = key(context), active = id === key(store.context), cached = contexts.get(id);
    const restriction = { job: ref && jobReference(ref), ...(missing ? {missing} : {}) };
    const affected = (job: JobRef) => !missing || job.jobId === missing;
    // Only the active status updater replaces the matching full job immediately.
    const remove = (job: OnlineJob) => affected(job) && !(statusOnly && (active && job.jobId === ref?.jobId || !isFullOnlineJob(job)));
    const selected = active ? store.resultSelection : null;
    if (active) {
      restrictVisibleHistory(restriction, statusOnly);
      if (allOutputs) { store.report=null;store.localResult=null; }
      store.jobs = store.jobs.filter(job => !remove(job));
    } else if (cached && (!missing || !cached.pendingRestriction || cached.pendingRestriction.missing)) {
      // Notify report views when this context returns, without invalidating the open project's reads.
      cached.pendingRestriction = restriction;
    }
    if (cached) cached.payloadBytes = undefined;
    const history = active ? store.submissions : histories.get(id) ?? [];
    const receipts = new Set([...history, ...(cached?.uncertain.values() ?? [])]);
    if (cached?.displaced) receipts.add(cached.displaced);
    for (const receipt of receipts) {
      if ((allOutputs || receipt.target.kind === "suite") && (!missing || receipt.runId === missing)) {
        if (receipt.location.kind === "local") {
          restrictedRuns.add(receipt);
          receipt.result = undefined;
          receipt.localReport = undefined;
          if (selected?.kind === "local" && selected.runId === receipt.runId) {
            store.localResult = null;
            store.report = null;
          }
        } else if (receipt.pending) restrictedRuns.add(receipt);
      }
      const identity = receipt.agentRef ?? receipt.job;
      if (identity && affected(identity)) receipt.agentDebugLink = undefined;
      if (receipt.job && remove(receipt.job)) receipt.job = undefined;
      if (receipt.fleetJobs?.some(remove)) receipt.fleetJobs = undefined;
    }
  }
  function updateJob(job: OnlineJob, replaceList = true) {
    if (!isFullOnlineJob(job)) restrictHistory(store.context,job,undefined,true);
    if (store.context) observeJob(store.context, job);
    const index = store.jobs.findIndex(row => row.jobId === job.jobId);
    if (replaceList && index >= 0) store.jobs = store.jobs.map((existing, i) => i === index ? job : existing);
    else if (replaceList && index < 0 && !isFullOnlineJob(job) && job.state !== 'ended') store.jobs = [job,...store.jobs];
    const same = (previous: OnlineJob) => previous.jobId === job.jobId && previous.executionId === job.executionId;
    const run = store.submissions.find(value => value.agentRef && value.agentRef.jobId === job.jobId && value.agentRef.executionId === job.executionId && value.agentRef.agentId === job.agentId);
    if (run) run.job = job;
    for (const receipt of store.submissions) {
      if (receipt.fleetJobs?.some(same)) receipt.fleetJobs = receipt.fleetJobs.map(previous => same(previous) ? job : previous);
    }
    const selected = store.resultSelection;
    if (selected?.kind === 'agent' && 'job' in selected && same(selected.job)) {
      store.resultSelection = { kind: 'agent', job };
      if (!isFullOnlineJob(job) || job.reportState !== 'archived') store.report = null;
    }
    prune();
  }
  function retain(context: OnlineExecutionContext): CachedContext {
    const id = key(context); let entry = contexts.get(id);
    if (!entry) { entry = { context: plain(context), visit: generation, lastUsed: now(), debugKeys: new Set(), pending: shallowReactive(new Set<string>()), uncertain: shallowReactive(new Map()), jobs: shallowReactive(new Map()), jobCursor: 0 }; contexts.set(id, entry); }
    return entry;
  }
  function observeJob(context: OnlineExecutionContext, job: OnlineJob) {
    const entry = retain(context); const id = JSON.stringify([job.agentId, job.jobId, job.executionId]);
    const released = job.state === 'ended' && job.executionReleased && isFullOnlineJob(job) && ['archived', 'expired'].includes(job.reportState);
    if (released) entry.jobs.delete(id); else entry.jobs.set(id, { jobId: job.jobId, executionId: job.executionId, agentId: job.agentId });
    entry.payloadBytes = undefined;
  }
  function protectedContext(entry: CachedContext) {
    const saves = assetSaves.get(key(entry.context));
    return entry.pending.size > 0 || entry.uncertain.size > 0 || entry.jobs.size > 0
      || !!saves && [...saves.values()].some(record => record.feedback.status === "saving" || record.feedback.status === "unknown");
  }
  function payloadBytes(id: string, entry: CachedContext) {
    return entry.payloadBytes ??= new TextEncoder().encode(JSON.stringify({ selection: selections.get(id), runs: histories.get(id), displaced: entry.displaced,
      project: projectViews.get(id), saves: [...(assetSaves.get(id)?.values() ?? [])],
      debugSessions: [...entry.debugKeys].map(debugKey => debugSessions.get(debugKey)) })).byteLength;
  }
  function drop(id: string, entry: CachedContext) {
    selections.delete(id); runs.delete(id); histories.delete(id); projectViews.delete(id); assetSaves.delete(id);
    for (const debugKey of entry.debugKeys) debugSessions.delete(debugKey); contexts.delete(id);
  }
  function prune() {
    const active = key(store.context), instant = now(), preferences = store.cachePreferences;
    const inactive = [...contexts].filter(([id, entry]) => id !== active && !protectedContext(entry)).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (let index = inactive.length - 1; index >= 0; index--) {
      const [id, entry] = inactive[index]!;
      if (instant - entry.lastUsed >= preferences.inactiveTtlMinutes * 60_000) { drop(id, entry); inactive.splice(index, 1); }
    }
    let bytes = inactive.reduce((sum, [id, entry]) => sum + payloadBytes(id, entry), 0);
    while (inactive.length > preferences.maxInactiveContexts || bytes > preferences.maxInactivePayloadMiB * 1024 * 1024) {
      const [id, entry] = inactive.shift()!; bytes -= payloadBytes(id, entry); drop(id, entry);
    }
    const protectedEntries = [...contexts].filter(([id, entry]) => id !== active && protectedContext(entry));
    const protectedBytes = protectedEntries.reduce((sum, [id, entry]) => sum + payloadBytes(id, entry), 0);
    store.cacheUsage = { currentContexts: store.context ? 1 : 0, protectedContexts: protectedEntries.length, inactiveContexts: inactive.length,
      inactivePayloadBytes: bytes, overLimit: protectedEntries.length > preferences.maxInactiveContexts || protectedBytes > preferences.maxInactivePayloadMiB * 1024 * 1024 };
  }
  function chooseRun(run: RunRecord) {
    store.report = run.localReport ?? null; store.localResult = null; store.selectedJobId = '';
    store.resultSelection = run.location.kind === 'local' ? { kind: 'local', runId: run.runId, ...(run.environmentId ? { environmentId: run.environmentId } : {}) } : run.job ? { kind: 'agent', job: run.job } : { kind: 'agent', runId: run.runId };
  }
  function acceptStop(run: RunRecord, value: unknown) {
    if (run.target.kind === "stress") {
      const local = OnlineLocalResultSchema.safeParse(value);
      if (local.success && local.data.runId === run.runId && local.data.output.kind === "stress"
        && local.data.output.result.verdict.status === "aborted") {
        run.result = local.data;
        run.localReport = undefined;
        run.error = "";
        return true;
      }
    }
    const parsed = OnlineReportSchema.safeParse(value);
    if (!parsed.success || parsed.data.executionId !== run.runId || parsed.data.verdict !== "cancelled") return false;
    // The cancel acknowledgement can arrive later than the report with the actual exchange.
    if (!run.localReport?.output || parsed.data.output) run.localReport = parsed.data;
    run.error = "";
    return true;
  }
  function publishRun(run: RunRecord) {
    // Lifecycle ownership outlives page visibility; only this context's latest run can settle it.
    if (key(store.context) !== key(run.context) || runs.get(key(run.context)) !== run) return;
    store.running = run.pending; store.activeLocalRunId = run.pending && run.location.kind === 'local' ? run.runId : '';
    if (!store.visible) return;
    if (run.job) {
      store.jobs = [run.job, ...store.jobs.filter(job => job.jobId !== run.job!.jobId)];
      schedule();
    }
    const selected = store.resultSelection;
    const ownsSelection = selected && ('runId' in selected ? selected.runId === run.runId : run.job && selected.job.jobId === run.job.jobId && selected.job.executionId === run.job.executionId);
    if (!ownsSelection) return;
    if (run.localReport) store.report = run.localReport;
    if (run.result) store.localResult = run.result;
    if (run.job) { store.resultSelection = { kind: 'agent', job: run.job }; store.selectedJobId = run.job.jobId; }
    store.error = run.error;
  }
  // Invalidate synchronously so editing a setting and immediately restoring it cannot revive consent.
  watch([() => JSON.stringify(store.location), () => key(store.context)], () => { store.stressPeerIds = []; }, {flush:"sync"});
  watch([() => JSON.stringify(store.stressPeerIds), () => store.stressWorkerCount, () => JSON.stringify(store.location), () => store.view?.assets.version,
    () => store.saved, () => store.visible, () => {
      const location = store.location;
      const agent = location.kind === "agent" ? store.agents?.agents.find(item => item.id === location.agentId) : undefined;
      return JSON.stringify([store.agents?.policyVersion, agent?.policyVersion, agent?.configuration.appliedConfigVersion,
        agent?.availability, agent?.runtime?.sessionId,store.stressPeerIds.map(id=>{
          const peer=store.agents?.agents.find(a=>a.id===id);
          return [peer?.policyVersion,peer?.configuration.appliedConfigVersion,peer?.availability,peer?.runtime?.sessionId];
        })]);
    }], () => store.invalidateStressConfirmation(), { flush: "sync" });
  watch(() => store.environmentId, () => {
    if (stressConfirmation.value?.inherited) store.invalidateStressConfirmation();
  }, { flush: "sync" });
  function restoredStressRuns(jobs: OnlineJob[]) {
    const context = store.context;
    if (!context || !store.visible || store.projectAccessLost || !jobs.length) return [];
    const links = readStressLinks(storage, context);
    if (!links.length) return [];
    const project = savedProject();
    return project ? recoverStressLinks(links, context, jobs, project.id, project.stressPlans ?? []) : [];
  }
  watch([() => store.jobs, () => store.saved, () => store.visible, () => store.projectAccessLost], () => {
    const restored = restoredStressRuns(store.jobs);
    if (!restored.length && !store.submissions.some(item => item.restoredStress)) return;
    const live = store.submissions.filter(item => !item.restoredStress);
    const existing = new Set(live.map(item => item.runId));
    store.submissions = [...live, ...restored.filter(item => !existing.has(item.runId))];
  }, { flush: "sync" });
  return store;
}
export type OnlineExecutionStore = ReturnType<typeof createOnlineExecutionStore>;
