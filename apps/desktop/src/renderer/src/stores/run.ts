import { evidenceStop } from "./evidenceStop.js";
import { archiveReadFailureCode } from "../execution/archiveReadFailure.js";
import { createPinia, defineStore } from "pinia";
import type { DebugInvocation, EvidenceIdentity, RunResult } from "@apitern/core";
import type { CollectionLocator, ProjectLocator } from "../../../shared/locations.js";
import type { EvidenceDraftGuard, TestingContext } from "../../../shared/testing.js";
import type { RunCollectionInput } from "../../../shared/types.js";
import type { ApiccApi, ArchiveReadProof, RunSummaryDTO, StressReportDTO, StressRunSummaryDTO } from "../../../shared/types.js";

function copyLocator(locator: CollectionLocator): CollectionLocator {
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId, collectionId: locator.collectionId };
}

/** Collection runs capture their full target before any asynchronous work starts. */
export function useRunStore(api: ApiccApi, guardEvidence?: EvidenceDraftGuard) {
  type EvidenceExecution = { input?: import("../../../shared/testing.js").EvidenceInvocation; cancelled: boolean; completion: Promise<void>; cancel: () => Promise<boolean> };
  let activeEvidence: EvidenceExecution | null = null;
  type SavedCaseAttempt = { root: string; invocation: Extract<DebugInvocation, { mode: "case" }>; runId?: string; cancelled: boolean };
  let activeCase: SavedCaseAttempt | null = null;
  let activeModule: {root:string; locator:CollectionLocator; invocationId:string} | undefined;
  let collectionInFlight = false;
  let cleanup: Promise<void> = Promise.resolve();
  const stopEvidence = () => {
    const captured = activeEvidence; if (!captured) return cleanup;
    void captured.cancel();
    cleanup = captured.completion.catch(() => {});
    return cleanup;
  };
  return defineStore("run", {
    state: () => ({
      running: false,
      evidenceRunning: false,
      evidenceCancelUnconfirmed: false,
      owner: null as {root:string;project:ProjectLocator}|null,
      caseRunning: false,
      caseOwner: null as { root: string; project: ProjectLocator } | null,
      caseRunId: null as string | null,
      result: null as RunResult | null,
      resultEnvironmentId: undefined as string | null | undefined,
      summaries: [] as Array<RunSummaryDTO | StressRunSummaryDTO>,
      historyOpen: false,
      historyRequest: 0,
      historyFailure: undefined as ReturnType<typeof archiveReadFailureCode>,
      stressReport: null as StressReportDTO | null,
      target: null as CollectionLocator | null,
      targetRoot: null as string | null,
      generation: 0,
    }),
    actions: {
      setTarget(root: string | null, locator: CollectionLocator | null) {
        const next = root && locator ? copyLocator(locator) : null;
        if (this.targetRoot === root && JSON.stringify(this.target) === JSON.stringify(next)) return cleanup;
        const stopped = stopEvidence();
        this.generation += 1;
        this.targetRoot = root;
        this.target = next;
        this.summaries = [];
        this.historyFailure = undefined;
        this.stressReport = null;
        if (!next) this.historyOpen = false;
        this.result = null;
        this.resultEnvironmentId = undefined;
        this.running = activeEvidence !== null || collectionInFlight;
        return stopped;
      },
      async cancelCollection(root: string, invocationId: string) {
        if (!activeModule || activeModule.root !== root || activeModule.invocationId !== invocationId) return false;
        return api.cancelCollection({locator:activeModule.locator,invocationId});
      },
      async runCollection(root: string, locator: CollectionLocator, envName?: string, preview?: RunCollectionInput["preview"], invocationId?: string) {
        if (this.running || activeEvidence || collectionInFlight) return;
        const target = copyLocator(locator);
        this.setTarget(root, target);
        const generation = this.generation;
        collectionInFlight = true;
        this.owner={root,project:target};
        this.running = true;
        try {
          await cleanup; if (generation !== this.generation) return;
          if (invocationId) activeModule = {root,locator:target,invocationId};
          const result = await api.runCollection({ locator: target, ...(invocationId ? {invocationId} : {}), envName, ...(preview ? { preview } : {}) });
          if (generation === this.generation) {
            this.result = result;
            this.resultEnvironmentId = preview ? preview.environmentId ?? null : result.executionIdentity?.environmentId;
          }
          return result;
        } finally {
          activeModule = undefined;
          collectionInFlight = false;
          this.running = activeEvidence !== null;
        }
      },
      async runSavedCase(invocation: Extract<DebugInvocation, { mode: "case" }>, context: TestingContext) {
        if (activeCase) return;
        const attempt: SavedCaseAttempt = { root: context.root, invocation, cancelled: false };
        activeCase = attempt;
        this.caseRunning = true;
        this.caseOwner = {root: context.root, project: {...context.project}};
        this.caseRunId = null;
        try {
          const { runId } = await api.debugStart(invocation, context);
          attempt.runId = runId;
          this.caseRunId = runId;
          if (attempt.cancelled) await api.debugCancel({ runId });
          return await api.debugWait({ runId, includeHistoryId: true });
        } finally {
          if (activeCase === attempt) {
            activeCase = null;
            this.caseRunId = null;
            this.caseRunning = false;
            this.caseOwner = null;
          }
        }
      },
      async cancelSavedCase(root: string, project: import("../../../shared/locations.js").ProjectLocator) {
        const attempt = activeCase;
        if (!attempt || attempt.root !== root || attempt.invocation.locator.workspaceId !== project.workspaceId
          || attempt.invocation.locator.groupId !== project.groupId || attempt.invocation.locator.projectId !== project.projectId) return;
        attempt.cancelled = true;
        if (attempt.runId) await api.debugCancel({ runId: attempt.runId });
      },
      async loadHistory() {
        const generation = this.generation, request = ++this.historyRequest;
        const current = () => generation === this.generation && request === this.historyRequest;
        try {
          const values = await api.runsList();
          if (!current()) return;
          this.summaries = values.filter(value => !value.projectId || value.projectId === this.target?.projectId);
          this.historyFailure = undefined;
        } catch (error) {
          if (!current()) return;
          const reason = archiveReadFailureCode(error);
          if (!reason) throw error;
          this.historyFailure = reason;
        }
      },
      async openRun(file: string): Promise<RunResult | StressReportDTO | null> {
        const generation = this.generation; const projectId = this.target?.projectId;
        const run = await api.runsGet(file);
        if (!run || generation !== this.generation) return null;
        const owner = run.kind === "stress" ? run.report.projectId : run.projectId ?? run.suite?.projectId;
        if (owner && owner !== projectId) throw new Error("历史记录不属于当前项目");
        if (run.kind === "stress") this.stressReport = run;
        else { this.result = run; this.resultEnvironmentId = run.executionIdentity?.environmentId; }
        return run;
      },
      readCaseRuns(root:string, project:ProjectLocator) { return api.caseRunsList?.({root, project:{...project}}) ?? Promise.resolve([]); },
      readArchiveList() { return api.runsList(); },
      archiveReporter(input:import("../../../shared/types.js").ArchiveReporterInput) { return api.archiveReporter(input); },
      readArchive(file: string, proof?: ArchiveReadProof) { return proof ? api.runsGet(file, proof) : api.runsGet(file); },
      compareArchivedStress(project: ProjectLocator, baseFile: string, candidateFile: string) { return api.stressCompare(project, { baseFile, candidateFile }); },
      exportArchivedStress(project: ProjectLocator, file: string, baselineFile?: string) { return api.stressExport(project, { file, baselineFile, format: 'html' }); },
      async inspectEvidence(identity: EvidenceIdentity, archive?: { root: string; project: ProjectLocator }) {
        const project = archive?.project ?? this.target, root = archive?.root ?? this.targetRoot;
        if (!project || !root || identity.projectId !== project.projectId) throw new Error("历史证据不属于当前项目");
        const view = await api.listTestingAssets({ root, project: { workspaceId: project.workspaceId, groupId: project.groupId, projectId: project.projectId } });
        return api.inspectEvidence({ context: view.context, identity, invocationId: crypto.randomUUID() });
      },
      cancelEvidence(root: string, project: ProjectLocator) {
        const owner = this.owner;
        if (!owner || owner.root !== root || owner.project.workspaceId !== project.workspaceId
          || owner.project.groupId !== project.groupId || owner.project.projectId !== project.projectId) return;
        return activeEvidence?.cancel();
      },
      async rerunEvidence(identity: EvidenceIdentity, archive?: { root: string; project: ProjectLocator }, expectedPreviewDigest?:string) {
        const target = archive?.project ?? this.target, root = archive?.root ?? this.targetRoot;
        if (this.running || activeEvidence || !target || !root || identity.projectId !== target.projectId) return;
        const token = this.generation; const priorCleanup = cleanup;
        const capturedIdentity: EvidenceIdentity = JSON.parse(JSON.stringify(identity));
        const execution: EvidenceExecution = { cancelled: false, completion: Promise.resolve(),cancel:evidenceStop(async()=>{
          if(!execution.input){execution.cancelled=true;return true;}
          return api.cancelEvidence(execution.input);
        }) };
        const requestCancel=execution.cancel;
        execution.cancel=async()=>{
          const accepted=await requestCancel();
          if(activeEvidence===execution)this.evidenceCancelUnconfirmed=!accepted;
          return accepted;
        };
        let output: (RunResult & { archiveFile?: string }) | undefined;
        activeEvidence = execution;
        this.evidenceRunning = true;
        this.evidenceCancelUnconfirmed = false;
        this.owner={root,project:target};
        this.running = true;
        const current = () => activeEvidence === execution && !execution.cancelled && token === this.generation;
        execution.completion = (async () => {
          try {
            await priorCleanup; if (!current()) return;
            const view = await api.listTestingAssets({ root, project: { workspaceId: target.workspaceId, groupId: target.groupId, projectId: target.projectId } });
            if (!current()) return;
            const input = { context: view.context, identity: capturedIdentity, invocationId: crypto.randomUUID(),...(expectedPreviewDigest&&{expectedPreviewDigest}) };
            if (guardEvidence) {
              const scope = await api.inspectEvidence(input);
              if (!current()) return;
              guardEvidence(input, scope);
            }
            execution.input = input;
            const value = await api.rerunEvidence(input);
            if (current()) output = value;
            if (current() && !archive) { this.result = value; this.resultEnvironmentId = value.executionIdentity?.environmentId; }
          } finally { if (activeEvidence === execution) { activeEvidence = null; this.running = false; this.evidenceRunning = false; this.evidenceCancelUnconfirmed = false; } }
        })();
        await execution.completion;
        return output;
      },
    },
  })(createPinia());
}
