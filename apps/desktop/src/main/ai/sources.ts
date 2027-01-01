import { createProjectSnapshot, aiPersonalProjectKey, findProjectApi, getSourceApiRevision, createDebugHistoryOwnerKey, compareStressReports, createEvidenceBudget, type AiBusinessRequest, type AiReadableReport, type AiSourceBinding, type ProjectSnapshot, type RunResult, type DebugHistoryReadResult } from "@apitern/core";
import { createHash, randomUUID } from "node:crypto";
import { captureAiPolicy, type AiPolicyResolver } from "@apitern/execution/client";
import { compareStressExecutions, summarizeStressExecution } from "@apitern/execution/client/stressComparison";
import { realpathSync, lstatSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readScopedRun, readScopedStressRun } from "../runs.js";
import { aiReportDigest } from "../../shared/ai/reportDigest.js";
import type { AiPrepareInput, AiReportRef, AiSourceRef } from "../../shared/ai/contract.js";
import { planSelection } from "../../shared/ai/plan.js";
import type { ProjectLocator } from "../../shared/locations.js";
import type { createSession, DraftWriteContext } from "../session.js";
import type { OnlineSession } from "../online/session.js";
import type { createOnlineExecutionHost } from "../online/execution.js";
import type { OnlineProjectView, OnlineLocalResult, OnlineReport, OnlineJob } from "../../shared/online/execution.js";

export interface CapturedAiSource {
  policy?: AiPolicyResolver;
  snapshot: ProjectSnapshot; source: AiSourceBinding; projectKey: string; business: AiBusinessRequest;
  currentDraft?: { locator: import("@apitern/core").AiApiLocator; contract: import("@apitern/core").ApiContract; documentation?: string; editRevision: number;
    assertionCase?: NonNullable<AiPrepareInput["currentDraft"]>["assertionCase"];
    requestCase?: NonNullable<AiPrepareInput["currentDraft"]>["requestCase"] };
  assertCurrent(signal: AbortSignal): Promise<void>;
}
export interface DesktopAiSourceOptions {
  session: ReturnType<typeof createSession>; online?: OnlineSession;
  onlineExecution?: ReturnType<typeof createOnlineExecutionHost>;
  readDebugHistory?: (historyId: string, ownerKey: string) => Promise<DebugHistoryReadResult>;
}
type CurrentReport = { context: DraftWriteContext; project: ProjectLocator; report: RunResult; digest: string; id: string };
type ReportCapture = { reportId: string; digest:string; report: AiReadableReport; execution?: ReturnType<typeof summarizeStressExecution>; assertCurrent(signal: AbortSignal): Promise<void> };
export function createDesktopAiSources(options: DesktopAiSourceOptions) {
  // A capture always reads, checks and hashes the actual reports again. Retain
  // just the last opaque pair of display identifiers for this window. They are
  // not grants, choice tickets, reports or a shortcut around authorisation.
  const previousSelection=new WeakMap<object,{key:string;current:string;baseline?:string}>();
  const reports = new WeakMap<object, CurrentReport>(), pending = new WeakMap<object, object>(), closed = new WeakSet<object>();
  async function rememberReport(owner: object | undefined, context: DraftWriteContext, project: ProjectLocator, report: RunResult, publicValue: unknown): Promise<void> {
    if (!owner || closed.has(owner)) return;
    const marker = {}; pending.set(owner, marker); reports.delete(owner);
    try {
      options.session.assertDraftWriteContext(context);
      const digest = await aiReportDigest(publicValue);
      options.session.assertDraftWriteContext(context);
      if (closed.has(owner) || pending.get(owner) !== marker) return;
      reports.set(owner, { context: { ...context }, project: structuredClone(project), report: structuredClone(report), digest, id: randomUUID() });
    } catch { /* AI registration never changes completed execution or its verdict. */ }
  }
  function clearOwner(owner: object) { closed.add(owner); reports.delete(owner); pending.delete(owner);previousSelection.delete(owner); }
  async function loadReport(ref: AiReportRef, sourceRef: AiSourceRef, snapshot: ProjectSnapshot, signal: AbortSignal, owner?: object, comparison = false): Promise<ReportCapture> {
    signal.throwIfAborted();
    if (sourceRef.kind === "local" && ref.kind === "current") {
      const record = owner ? reports.get(owner) : undefined;
      if (!record || record.digest !== ref.expectedReportDigest || !isDeepStrictEqual(record.project, sourceRef.project)) throw new Error("ai-current-report-unavailable");
      const check = async (s: AbortSignal) => {
        s.throwIfAborted(); const current = options.session.captureDraftWriteContext();
        if (!owner || closed.has(owner) || reports.get(owner) !== record || current.root !== record.context.root || current.generation !== record.context.generation) throw new Error("ai-current-report-changed");
      };
      await check(signal); return { reportId: record.id,digest:record.digest,report: structuredClone(record.report), assertCurrent: check };
    }
    const read = async (s: AbortSignal, capture: Pick<ReportCapture, "execution">): Promise<AiReadableReport> => {
      s.throwIfAborted();
      if (sourceRef.kind === "local" && ref.kind === "debug") {
        const identity = ref.owner.sourceKind === "free" ? ref.owner.project : ref.owner.mode === "request" ? ref.owner.locator : ref.owner.case;
        if (identity.workspaceId !== sourceRef.project.workspaceId || identity.groupId !== sourceRef.project.groupId || identity.projectId !== sourceRef.project.projectId || !options.readDebugHistory) throw new Error("ai-debug-report-unowned");
        const result = await options.readDebugHistory(ref.historyId, createDebugHistoryOwnerKey(realpathSync(options.session.captureDraftWriteContext().root), ref.owner));
        s.throwIfAborted(); if (!result.record || result.record.formatVersion !== 2) throw new Error("ai-debug-report-unavailable");
        return result.record.result;
      }
      if (sourceRef.kind === "local" && (ref.kind === "stress" || ref.kind === 'run')) {
        const root = realpathSync(options.session.captureDraftWriteContext().root), runs = join(root, ".apicc", "runs"), file = join(runs, ref.file);
        // A valid sidecar alone does not authorize following a symlink outside the workspace.
        for (const path of [file, `${file}.scope`]) {
          const stat = lstatSync(path, { throwIfNoEntry: false });
          if (!stat) throw new Error(ref.kind === 'run' ? 'ai-report-unattributable' : 'ai-report-path-unavailable');
          const child = relative(runs, path);
          if (!child || child.startsWith("..") || isAbsolute(child) || stat.isSymbolicLink() || dirname(realpathSync(path)) !== runs) throw new Error("ai-report-path-unavailable");
        }
        if (ref.kind === 'stress') {
          try { return readScopedStressRun(root, sourceRef.project, ref.file, { maxBytes: createEvidenceBudget().reportBytes }); }
          catch {
            // Archive ownership includes the hash of the exact file. Keep the
            // failure in the report domain, never report invalid AI settings.
            throw new Error('ai-report-unattributable: 压测报告归属未证明或内容已改变');
          }
        }
        const report = readScopedRun(root, sourceRef.project, ref.file, createEvidenceBudget().reportBytes, ref.archiveDigest);
        if (ref.workflowId && report.workflowId !== ref.workflowId ||
          ref.invocationId && report.executionIdentity?.invocationId !== ref.invocationId) throw new Error("ai-report-changed");
        return report;
      }
      if (sourceRef.kind === "online" && ref.kind === "debug" && options.online && options.onlineExecution) {
        if (ref.owner.sourceKind !== "asset" || ref.owner.mode !== "request") throw new Error("ai-debug-report-unowned");
        const { locator } = ref.owner;
        const binding = options.online.captureExecution(sourceRef.context);
        // Reuse the authenticated account, server, project and API partition on every recapture.
        const read = await options.onlineExecution.handle({ operation: "debugHistoryGet", context: sourceRef.context,
          historyId: ref.historyId, locator }, { signal: s }) as DebugHistoryReadResult;
        s.throwIfAborted(); binding.assertCurrent();
        if (read.record?.formatVersion !== 2 || read.record.historyId !== ref.historyId) throw new Error("ai-debug-report-unavailable");
        const { source } = read.record.result;
        if (source.sourceKind !== "asset" || !("locator" in source) || source.locator.apiId !== locator.apiId ||
            source.locator.projectId !== locator.projectId || source.locator.workspaceId !== locator.workspaceId ||
            source.locator.groupId !== locator.groupId) throw new Error("ai-debug-report-unowned");
        return read.record.result;
      }
      if (sourceRef.kind === "online" && ref.kind === "online" && options.online && options.onlineExecution) {
        const binding = options.online.captureExecution(sourceRef.context);
        const value = await options.onlineExecution.handle({ operation: "report", context: sourceRef.context, runId: ref.runId, location: ref.location }, { signal: s, owner }) as OnlineLocalResult | OnlineReport;
        s.throwIfAborted(); binding.assertCurrent();
        const output = value.output;
        if (!output || output.kind === "stress-failure") throw new Error("ai-online-report-unavailable");
        if (comparison && output.kind === "stress") {
          // Recompute compatibility from the host's records, not the renderer's comparison badge.
          if (ref.location.kind === "agent" && "executionId" in value) {
            const job = await options.onlineExecution.handle({operation:"status", context:sourceRef.context, runId:ref.runId, location:ref.location}, {signal:s, owner}) as OnlineJob;
            s.throwIfAborted(); binding.assertCurrent();
            if (!("task" in job) || job.reportState !== "archived" || job.jobId !== ref.runId || job.agentId !== ref.location.agentId
              || job.executionId !== value.executionId || job.task.contractProjectId !== snapshot.project.id
              || job.stressMetadata?.location.kind !== "agent" || job.stressMetadata.location.agentId !== job.agentId
              || job.stressMetadata.executor.id !== job.agentId
              || job.task.jobId !== job.jobId || job.task.executionId !== job.executionId) throw new Error("ai-comparison-unavailable");
            capture.execution = summarizeStressExecution({report:output.result,agent:job.stressMetadata});
          } else if (ref.location.kind === "local" && "runId" in value && value.runId === ref.runId) {
            capture.execution = summarizeStressExecution({report:output.result,local:value.localStress});
          }
          if (!capture.execution || capture.execution.location !== ref.location.kind) throw new Error("ai-comparison-unavailable");
        }
        if (output.kind === "workflow") { if (!output.result.report) throw new Error("ai-online-report-unavailable"); return output.result.report; }
        return output.result;
      }
      throw new Error("ai-report-source-mismatch");
    };
    const capture: Pick<ReportCapture, "execution"> = {};
    const report = await read(signal,capture), digest = await aiReportDigest(report), reportId = randomUUID();
    return { reportId,digest,report: structuredClone(report), ...capture, async assertCurrent(s) {
      const next: Pick<ReportCapture, "execution"> = {};
      if (await aiReportDigest(await read(s,next)) !== digest || !isDeepStrictEqual(next,capture)) throw new Error("ai-report-changed");
      s.throwIfAborted();
    } };
  }
  function projectKey(source: AiSourceRef) {
    if (source.kind === "online") {
      const binding = options.online?.captureExecution(source.context);
      if (!binding) throw new Error("online-ai-source-unavailable");
      return aiPersonalProjectKey({ kind: "online", serverUrl: binding.serverId, memberId: binding.userId, ...source.context.scope });
    }
    if (!options.session.locateProject(source.project)) throw new Error("ai-project-unavailable");
    return aiPersonalProjectKey({ kind: "local", root: realpathSync(options.session.captureDraftWriteContext().root), ...source.project });
  }
  return { rememberReport, clearOwner, projectKey, async capture(input: AiPrepareInput, signal: AbortSignal, owner?: object): Promise<CapturedAiSource> {
    signal.throwIfAborted();
    const selection = structuredClone(input.selection), sourceRef = selection.source;
    let snapshot: ProjectSnapshot, source: AiSourceBinding, projectKey: string, checkSource: (s: AbortSignal) => Promise<void>;
    let onlineDraftRevision: string | undefined;
    let onlineSession:number|undefined;
    let policy: AiPolicyResolver | undefined;
    if (sourceRef.kind === "online") {
      if (!options.online || !options.onlineExecution) throw new Error("online-ai-source-unavailable");
      const binding = options.online.captureExecution(sourceRef.context), context = sourceRef.context;
      onlineSession=binding.generation;
      policy = captureAiPolicy(binding,context.scope,options.online.controlFetch,{restrictionHints:true});
      const view = await options.onlineExecution.handle({ operation: "assets", context }, { signal }) as OnlineProjectView;
      signal.throwIfAborted(); binding.assertCurrent(); if (!view.project) throw new Error("online-ai-project-unreadable");
      snapshot = createProjectSnapshot(view.project);
      onlineDraftRevision = view.assets.manifestHash;
      source = { kind: "online", bindingId: randomUUID(), projectId: snapshot.project.id, definitionRevision: snapshot.definitionRevision, editRevision: 0,
        serverIdentity: createHash("sha256").update(binding.serverId).digest("hex"), memberIdentity: createHash("sha256").update(`${binding.serverId}\n${binding.userId}`).digest("hex"),
        workspaceId: context.scope.workspaceId, groupId: context.scope.groupId, serverProjectId: context.scope.projectId, projectVersion: view.assets.version };
      projectKey = aiPersonalProjectKey({ kind: "online", serverUrl: binding.serverId, memberId: binding.userId, ...context.scope });
      checkSource = async s => {
        s.throwIfAborted(); binding.assertCurrent();
        const current = await options.onlineExecution!.handle({ operation: "assets", context }, { signal: s }) as OnlineProjectView;
        s.throwIfAborted(); binding.assertCurrent();
        if (!current.project || current.assets.version !== view.assets.version || createProjectSnapshot(current.project).definitionRevision !== snapshot.definitionRevision) throw new Error("ai-source-changed");
      };
    } else {
      const context = options.session.captureDraftWriteContext(), root = realpathSync(context.root), project = options.session.locateProject(sourceRef.project)?.project;
      if (!project) throw new Error("ai-project-unavailable"); snapshot = createProjectSnapshot(project);
      source = { kind: "local", bindingId: randomUUID(), projectId: snapshot.project.id, definitionRevision: snapshot.definitionRevision, editRevision: context.generation,
        rootIdentity: createHash("sha256").update(process.platform === "win32" ? root.toLowerCase() : root).digest("hex") };
      projectKey = aiPersonalProjectKey({ kind: "local", root, ...sourceRef.project });
      checkSource = async s => { s.throwIfAborted(); const now = options.session.captureDraftWriteContext();
        if (now.root !== context.root || now.revision !== context.revision || now.generation !== context.generation || !options.session.locateProject(sourceRef.project)) throw new Error("ai-source-changed"); };
    }
    const selectedBusiness = selection.business, reportChecks: ReportCapture[] = [];
    let business: AiBusinessRequest;
    if (selectedBusiness.purpose === "report-analysis") {
      const report = await loadReport(selectedBusiness.report, sourceRef, snapshot, signal, owner, !!selectedBusiness.baseline); reportChecks.push(report);
      let baselineProof:ReportCapture|undefined;
      let comparison: Extract<AiBusinessRequest, { purpose: "report-analysis" }>["comparison"];
      if (selectedBusiness.baseline) {
        const baseline = await loadReport(selectedBusiness.baseline, sourceRef, snapshot, signal, owner, true); reportChecks.push(baseline);
        baselineProof=baseline;
        if (!("totalRequests" in report.report) || !("totalRequests" in baseline.report)) throw new Error("ai-comparison-unavailable");
        if (sourceRef.kind==="online" && !compareStressExecutions(
          {report:baseline.report,execution:baseline.execution}, {report:report.report,execution:report.execution}
        ).directlyComparable) throw new Error("ai-comparison-unavailable");
        comparison = { baselineReportId: baseline.reportId, baseline: baseline.report, judgment: compareStressReports(baseline.report, report.report) };
      }
      if(owner){
        signal.throwIfAborted();
        if(closed.has(owner))throw new Error("ai-report-source-mismatch");
        const key=createHash("sha256").update(JSON.stringify([
          sourceRef,projectKey,source.definitionRevision,source.editRevision,onlineSession,onlineDraftRevision,
          source.kind==="online" ? source.projectVersion : undefined,
          selectedBusiness.report.kind==="current" ? report.reportId : undefined,
          selectedBusiness.report,report.digest,report.execution,selectedBusiness.baseline,baselineProof?.digest,baselineProof?.execution,
        ])).digest("hex");
        const prior=previousSelection.get(owner);
        if(prior?.key===key){
          report.reportId=prior.current;
          if(comparison && prior.baseline)comparison={...comparison,baselineReportId:prior.baseline};
        } else {
          previousSelection.set(owner,{key,current:report.reportId,baseline:comparison?.baselineReportId});
        }
      }
      business = { purpose: "report-analysis", reportId: report.reportId, report: report.report, comparison, evidenceSelection: input.evidenceSelection, instruction: input.instruction };
    } else if (selectedBusiness.purpose === "assertion-suggestion" && selectedBusiness.basis.kind === "observation") {
      const report = await loadReport(selectedBusiness.basis.report, sourceRef, snapshot, signal, owner); reportChecks.push(report);
      if (!("cases" in report.report)) throw new Error("ai-observation-unavailable");
      business = { purpose: "assertion-suggestion", target: selectedBusiness.target, basis: { kind: "observation", reportId: report.reportId, report: report.report, caseIndex: selectedBusiness.basis.caseIndex }, instruction: input.instruction, limit: input.limit };
    } else business = selectedBusiness.purpose === "case-suggestion" ? { ...selectedBusiness, instruction: input.instruction, limit: input.limit } : { purpose: selectedBusiness.purpose, target: selectedBusiness.target, basis: { kind: "contract" }, instruction: input.instruction, limit: input.limit };
    let currentDraft: CapturedAiSource["currentDraft"];
    if (input.planning && input.generation) throw new Error("ai-generation-purpose");
    if (input.planning) {
      // preparePlan resolves every reference against this captured snapshot.
      // No path via draft overlays, body choices or a different AI purpose.
      if (!isDeepStrictEqual(selection, planSelection(sourceRef, input.planning)) || input.currentDraft || input.contractReview ||
          input.choicesId || input.excludeFields || input.bodySelection.length || input.evidenceSelection || input.limit)
        throw new Error("ai-plan-invalid-selection");
    } else if (business.purpose !== "report-analysis") {
      const selected = findProjectApi(snapshot.project, business.target.apiId);
      if (!selected || selected.collection.id !== business.target.collectionId || !isDeepStrictEqual(selected.folders.map(f => f.id), business.target.folderIds)) throw new Error("ai-target-unavailable");
      if (input.currentDraft) {
        const draftRevision = source.kind === "online" ? onlineDraftRevision : getSourceApiRevision(structuredClone(selected.api) as import("@apitern/core").ApiAsset);
        if (input.currentDraft.contract.id !== business.target.apiId || input.currentDraft.sourceApiRevision !== draftRevision) throw new Error("ai-draft-source-changed");
        const { assertionCase, requestCase } = input.currentDraft;
        if (assertionCase && (business.purpose!=="assertion-suggestion" || business.basis.kind!=="contract"
            || assertionCase.id!==business.target.caseId || assertionCase.scope!==business.target.scope
            || requestCase && (assertionCase.id!==requestCase.caseId || assertionCase.scope!==requestCase.scope)))
          throw new Error("ai-draft-source-changed");
        if (requestCase && !input.generation && !assertionCase) throw new Error("ai-generation-purpose");
        currentDraft = { locator: business.target, contract: structuredClone(input.currentDraft.contract), documentation: input.currentDraft.documentation,
          ...(assertionCase ? {assertionCase:structuredClone(assertionCase)} : {}),
          requestCase: structuredClone(input.currentDraft.requestCase), editRevision: source.editRevision };
      }
    } else if (input.currentDraft) throw new Error("ai-report-does-not-overlay-draft");
    return { snapshot, source, projectKey, business, currentDraft, policy, async assertCurrent(s) { await checkSource(s); for (const report of reportChecks) await report.assertCurrent(s); } };
  } };
}
export type DesktopAiSources = ReturnType<typeof createDesktopAiSources>;
