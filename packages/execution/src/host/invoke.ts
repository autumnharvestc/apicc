import { CollectionRunError, SuiteRunner, WorkflowRunner, runDebugExecution, createHttpSession, prepareTestData, bindPreparedTestData, validateSuiteData, testDataSelectionsForRequests, collectCredentialMarkersForRequests, selectCredentialRequests, suiteToRunResult, workflowToRunResult, type CredentialBindings, type PreparedTestData, type PreparedRequestFiles, type PreparedNetworkRun, type HttpSession, type DebugResult, type RunResult, type WorkflowRunResult, type CaseOutcome } from "@apitern/core";
import { createExecutionRegistry } from "./registry.js";
import { authorizeProtocols, type ProtocolRelease } from "@apitern/core";
import { selectedProtocolReleases } from "./protocols.js";
import type { ExecutionRegistry } from "./registry.js";
import { assertPreparedExecution, type PreparedExecution, type DebugSessionScope } from "./prepare.js";
import { createHostOutput } from "./output.js";
import { bindPreparedStressExecution, createExecutionEvidenceCollector, type StressReportV2 } from "@apitern/core";
import { runNodeStressPlan, NodeStressRunError, type NodeStressRunOptions } from "./nodeStressWorker.js";
import { stressPlanProjectionDigest } from "./stressPlanProjection.js";

export interface ExecutionMaterials { credentialBindings: CredentialBindings; preparedTestData?: PreparedTestData; preparedRequestFiles?: PreparedRequestFiles; network?: PreparedNetworkRun; workspaceRoot?: string; debugSession?: { scope: DebugSessionScope; session: HttpSession } }
export type InvocationOutput = { kind: "debug"; result: DebugResult } | { kind: "suite"; result: RunResult } | { kind: "workflow"; result: WorkflowRunResult } | { kind: "stress"; result: StressReportV2 } | { kind: "stress-failure"; result?: never; error: string; started: boolean; requests: { started: number; completed: number } } | { kind: "failure"; targetKind: PreparedExecution["target"]["kind"]; result: RunResult; error: string };
function sameSessionScope(left: DebugSessionScope, right: DebugSessionScope): boolean {
  return left.serverId === right.serverId && left.submittedByUserId === right.submittedByUserId && left.debugSessionId === right.debugSessionId
    && left.scope.workspaceId === right.scope.workspaceId && left.scope.groupId === right.scope.groupId && left.scope.projectId === right.scope.projectId;
}
/** One call owns its registry, observations and variable state. */
export type InvocationRegistryFactory = (options: { profile: PreparedExecution["profile"]; scriptTimeoutMs?: number }) => ExecutionRegistry | Promise<ExecutionRegistry>;
export async function invokeExecution(prepared: PreparedExecution, materials: ExecutionMaterials, options: { signal?: AbortSignal; protocols?: readonly ProtocolRelease[]; registryFactory?: InvocationRegistryFactory; stress?: Omit<NodeStressRunOptions, "signal" | "confirmedTargetOrigins"> } = {}): Promise<InvocationOutput> {
  assertPreparedExecution(prepared);
  const protocols = selectedProtocolReleases(prepared, options.protocols);
  if (materials.debugSession && (prepared.target.kind !== "debug" || !prepared.debugSessionScope || !sameSessionScope(materials.debugSession.scope, prepared.debugSessionScope))) throw new Error("Debug session scope mismatch");
  if (prepared.debugSessionScope && !materials.debugSession) throw new Error("Selected debug session is unavailable");
  const credentialBindings = materials.credentialBindings; const network = materials.network;
  let markers: string[]; let data: PreparedTestData;
  try {
    if (!materials.preparedTestData && prepared.selections.some(selection => selection.testCase?.dataDriver && !("kind" in selection.testCase.dataDriver))) throw new Error("File data drivers require prepared input materials");
    const requests = selectCredentialRequests(prepared.snapshot, prepared.selections);
    markers = [...collectCredentialMarkersForRequests(prepared.snapshot.project, requests, credentialBindings), ...(network?.outputMarkers ?? [])];
    data = materials.preparedTestData ?? await prepareTestData(prepared.snapshot, prepared.suitePlan?.selections ?? testDataSelectionsForRequests(prepared.snapshot, prepared.selections, prepared.environmentId), { workspaceRoot: process.cwd() });
    data = bindPreparedTestData(prepared.snapshot, data);
    if (prepared.suitePlan?.rerun) validateSuiteData(prepared.suitePlan, data);
  } catch (error) {
    if (prepared.target.kind === "stress") return { kind: "stress-failure", error: "Stress fixed input materials are unavailable or invalid", started: false, requests: { started: 0, completed: 0 } };
    throw error;
  }
  const run = { snapshot: prepared.snapshot, credentialBindings, preparedTestData: data, preparedRequestFiles: materials.preparedRequestFiles, network };
  if (prepared.target.kind === "stress") {
    const evidence = createExecutionEvidenceCollector({ projectId: prepared.snapshot.project.id, definitionRevision: prepared.snapshot.definitionRevision, environmentId: prepared.environmentId, dataDigest: data.digest }, markers,
      { privateMarkers: true, maxSamples: prepared.stressPlan!.metricPlan.evidence.maxSamples, limits: prepared.evidenceLimits });
    let registry: ExecutionRegistry | undefined;
    try {
      if ((options.stress?.workers?.count ?? 1) !== prepared.stressRunConfig!.workerCount) throw new Error("Stress worker host does not match the fixed run configuration");
      const execution = bindPreparedStressExecution(prepared.stressPlan!, run);
      registry = await (options.registryFactory ?? createExecutionRegistry)({ profile: prepared.profile, scriptTimeoutMs: prepared.scriptTimeoutMs });
      const result = await runNodeStressPlan(execution, { registry, evidence, trial: prepared.stressRunConfig!.trial, workspaceRoot: materials.workspaceRoot, requestSettings: prepared.requestSettings }, { ...options.stress, confirmedTargetOrigins: prepared.stressRunConfig!.confirmedTargetOrigins, signal: options.signal ?? new AbortController().signal });
      const digest = stressPlanProjectionDigest(execution.compiled.plan, result);
      if (digest) result.planProjectionDigest = digest;
      return { kind: "stress", result: prepared.stressRunConfig!.trial ? { ...result, load: { ...result.load, trial: true } } : result };
    } catch (error) {
      return { kind: "stress-failure", error: evidence.boundary().redactText(error instanceof Error ? error.message : String(error)), started: error instanceof NodeStressRunError && error.started,
        requests: error instanceof NodeStressRunError ? error.requests : { started: 0, completed: 0 } };
    } finally { await registry?.close(); }
  }
  const output = createHostOutput({ projectId: prepared.snapshot.project.id, definitionRevision: prepared.snapshot.definitionRevision, environmentId: prepared.environmentId, dataDigest: data.digest }, markers, prepared.evidenceLimits);
  const registry = await (options.registryFactory ?? createExecutionRegistry)({ profile: prepared.profile, scriptTimeoutMs: prepared.scriptTimeoutMs });
  if(protocols.length) authorizeProtocols(registry,prepared.snapshot.project.id,protocols);
  const observed: CaseOutcome[] = []; let started = 0; let completed = 0; let httpExchanges = 0;
  const observeHttp = (event: import("@apitern/core").HttpHopObservation) => { if (event.type === "request") httpExchanges++; };
  const observe = (execution: Parameters<typeof output.collector.observe>[0], identity: Parameters<typeof output.collector.observe>[1]) => { observed.push(execution.outcome); started += Number(execution.requestStarted === true); completed += Number(execution.requestCompleted === true); output.collector.observe(execution, identity); };
  let session: HttpSession | undefined;
  let terminalRun: RunResult | undefined;
  let terminalFailure: Pick<CollectionRunError, "message" | "failureKind"> | undefined;
  try {
    if (prepared.target.kind === "debug") {
      session = materials.debugSession?.session ?? createHttpSession();
      return { kind: "debug", result: await runDebugExecution(prepared.debugPlan!, run, { registry, signal: options.signal, workspaceRoot: materials.workspaceRoot, credentialMarkers: markers, httpSession: session, requestSettings: prepared.requestSettings, evidenceLimits: prepared.evidenceLimits, observeCaseExecution: observe, observeHttp,
        observeRunResult: (value, failure) => { terminalRun = value; terminalFailure = failure; } }) };
    }
    if (prepared.target.kind === "suite") {
      terminalRun = suiteToRunResult(await new SuiteRunner({ registry }).run(run, prepared.suitePlan!, { signal: options.signal, workspaceRoot: materials.workspaceRoot, requestSettings: prepared.requestSettings, observeContainerConsole: output.collector.observeContainerConsole, observeCaseExecution: observe, observeHttp }));
      return { kind: "suite", result: output.projectRun(terminalRun) };
    }
    const result = await new WorkflowRunner({ registry }).run(run, prepared.target.workflowId, { environmentId: prepared.environmentId, inputs: prepared.target.inputs, maxConcurrency:prepared.target.maxConcurrency, timeoutMs:prepared.target.timeoutMs, signal: options.signal, workspaceRoot: materials.workspaceRoot, requestSettings: prepared.requestSettings, observeContainerConsole: output.collector.observeContainerConsole, observeCaseExecution: observe, observeHttp });
    terminalRun = workflowToRunResult(result);
    return { kind: "workflow", result: output.projectWorkflow(result) };
  } catch (error) {
    const text = output.collector.boundary().redactText(error instanceof Error ? error.message : String(error));
    const partial: RunResult = terminalRun ?? (error instanceof CollectionRunError ? error.partialResult : { collectionId: prepared.snapshot.project.id, collectionName: "Execution failure", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), total: observed.length, passed: observed.filter(row => row.passed).length, failed: observed.filter(row => !row.passed).length, cases: observed });
    const result = output.projectFailure({ ...partial, requestFacts: partial.requestFacts ?? { requestStarted: started, requestCompleted: completed, httpExchanges }, warnings: [...(partial.warnings ?? []), text, ...(terminalFailure ? [`${terminalFailure.failureKind}: ${terminalFailure.message}`] : [])] });
    return { kind: "failure", targetKind: prepared.target.kind, error: result.warnings?.find(warning => warning === text) ?? result.warnings?.[0] ?? "Execution failed", result };
  } finally { try { if (session && !materials.debugSession) await session.close(); } finally { await registry.close(); } }
}
