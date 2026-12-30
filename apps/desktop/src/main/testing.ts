import { displayCollections } from "../shared/directoryOrder.js";
import { workflowArchive } from "./workflowArchive.js";
import { createExecutionEvidenceCollector, createProjectSnapshot, compileWorkflowPlan, workflowPlanRequests, parseDatasetContent, prepareTestData, readPreparedCaseData, resolveSuitePlan, suiteCaseRequests, suiteToRunResult, SuiteRunner, validateSuiteData, validateSuiteExecution, type PluginRegistry } from "@apitern/core";
import { writeRunScope } from "./runs.js";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { CollectionRunner, WorkflowRunner, createEventBus, createHttpSession, testDataSelectionsForRequests, resolveExecutionEnvironment, selectEffectiveCases, type CredentialRequestSelection, type RunResult } from "@apitern/core";
import { EvidenceInvocationSchema, testingWorkflows, testingEnvironments, type EvidenceInvocation, type EvidenceTarget } from "../shared/testing.js";
import { DatasetExchangeInputSchema, DatasetExportInputSchema, SuiteInvocationSchema, TestingReadInputSchema, stressLinks, suiteCaseChoices, type TestingApi, type TestingAssets, type SuiteInvocation } from "../shared/testing.js";
import type { createSession } from "./session.js";
import type { DebugCredentialHost } from "./credentialHost.js";
import { createCollectionEvidence, createExecutionOutputBoundary, persistExecutionJson } from "./executionOutput.js";
import { validateWorkflowRunOptions } from "@apitern/core";
import { importDatasetContent, exportDatasetContent } from "./datasetExchange.js";
import type { ProjectLocator } from "../shared/locations.js";

/** Host-only orchestration. The captured plan/data stay here for C1 evidence projection. */
export function createTestingController(session: ReturnType<typeof createSession>, registrySource: () => Promise<PluginRegistry>, credentials: DebugCredentialHost,
  storage?: { persist(path: string, result: RunResult, archiveProject?: ProjectLocator): { value: RunResult; warning?: string }; render?: boolean }) {
  const active = new Map<string, { owner: object; input: SuiteInvocation; abort: AbortController }>();
  const evidenceRuns = new Map<string, { owner: object; input: EvidenceInvocation; abort: AbortController }>();
  const defaultOwner = {};
  const plain = <T>(value: T): T => structuredClone(value);
  function listTestingAssets(raw: Parameters<TestingApi["listTestingAssets"]>[0]): Promise<TestingAssets> {
    const input = TestingReadInputSchema.parse(raw);
    if (session.root !== input.root) throw new Error("Testing root context changed");
    const found = session.locateProject(input.project);
    if (!found || !session.revision) throw new Error("Testing project not found");
    const project = found.project;
    const cases = suiteCaseChoices(project, input.project);
    return Promise.resolve(plain({ context: { ...input, revision: session.revision }, definitionRevision: createProjectSnapshot(project).definitionRevision,
      readOnly: session.readOnly, datasets: project.datasets ?? [], suites: project.suites ?? [], cases, stressLinks:stressLinks(project),
      environments: testingEnvironments(project), collections: displayCollections(project).map(({ id, name }) => ({ id, name })), workflows: testingWorkflows(project) }));
  }
  function check(input: SuiteInvocation) {
    session.assertTestingContext(input.context, input.locator);
    const current = session.captureDraftWriteContext();
    return () => { session.assertDraftWriteContext(current); session.assertTestingContext(input.context, input.locator); };
  }
  async function prepare(input: SuiteInvocation) {
    const ensureCurrent = check(input);
    const project = session.locateProject(input.context.project)!.project;
    const snapshot = createProjectSnapshot(project);
    let plan = resolveSuitePlan(snapshot, input.locator.suiteId, input.overrides);
    const data = await prepareTestData(snapshot, plan.selections, { workspaceRoot: input.context.root });
    ensureCurrent();
    if (data.sources.some(source => source.kind === "file" && source.diagnostics.some(issue => issue.code === "DATA_READ_FAILED"))) {
      throw new Error("run-launch-source-unavailable");
    }
    const preview = validateSuiteData(plan, data);
    const registry = await registrySource();
    ensureCurrent();
    plan = validateSuiteExecution(snapshot, plan, registry);
    // The data hash alone cannot distinguish two suites, environments or options
    // using the same selected cases. Only the per-click invocation ID can vary.
    const previewDigest = createHash("sha256").update(JSON.stringify([
      input.context, input.locator, input.evidenceMode, plan, data.digest,
    ])).digest("hex");
    return { snapshot, plan, data, preview, previewDigest, registry, ensureCurrent };
  }
  const api: TestingApi = {
    inspectEvidence,
    rerunEvidence: (input) => rerunEvidence(input),
    cancelEvidence: (input) => cancelEvidence(input),
    listTestingAssets,
    async assertionOperators() {
      return (await registrySource()).listAsserts().map(({ op, descriptor }) => plain({ op, ...(descriptor ? { descriptor } : {}) }));
    },
    async saveDataset(input) {
      // Validate the same size/type limits as imported and executed datasets, while allowing empty drafts.
      parseDatasetContent(new TextEncoder().encode(JSON.stringify(input.asset.rows)), "json");
      await session.saveDataset(input);
      return listTestingAssets({ root: input.context.root, project: input.context.project });
    },
    async saveSuite(input) { await session.saveSuite(input); return listTestingAssets({ root: input.context.root, project: input.context.project }); },
    async deleteTestingAsset(input) { await session.deleteTestingAsset(input); return listTestingAssets({ root: input.context.root, project: input.context.project }); },
    async importDataset(raw) {
      const input = DatasetExchangeInputSchema.parse(raw);
      session.assertTestingContext(input.context);
      return importDatasetContent(input.content, input.format);
    },
    async exportDataset(raw) {
      const input = DatasetExportInputSchema.parse(raw);
      session.assertTestingContext(input.context, input.locator);
      const dataset = session.locateProject(input.context.project)?.project.datasets?.find((item) => item.id === input.locator.datasetId);
      if (!dataset) throw new Error("Dataset not found");
      return exportDatasetContent(dataset, input.format);
    },
    async previewSuite(raw) {
      const { preview, data, previewDigest } = await prepare(SuiteInvocationSchema.parse(raw));
      return { ...plain(preview), dataDigest: data.digest, previewDigest };
    },
    runSuite: (input) => runSuite(input),
    cancelSuite: (input) => cancelSuite(input),
  };
  async function runSuite(raw: SuiteInvocation, owner = defaultOwner) {
    const input = SuiteInvocationSchema.parse(raw);
    check(input);
    if (active.has(input.invocationId)) throw new Error("Suite invocation already active");
    const abort = new AbortController();
    active.set(input.invocationId, { owner, input, abort });
    let boundary = createExecutionOutputBoundary([]);
    try {
      const { snapshot, plan, data, previewDigest, registry, ensureCurrent } = await prepare(input);
      if (data.sources.some(source => source.kind === "file") && (!input.expectedDataDigest || !input.expectedPreviewDigest)) {
        throw new Error("run-launch-preview-required");
      }
      if ((input.expectedDataDigest && input.expectedDataDigest !== data.digest)
        || (input.expectedPreviewDigest && input.expectedPreviewDigest !== previewDigest)) throw new Error("run-launch-preview-changed");
      if (abort.signal.aborted) throw new Error("Suite invocation cancelled");
      const prepared = await credentials.prepareRunForRequests(input.context.project, snapshot, suiteCaseRequests(snapshot, plan), { workspaceRoot: input.context.root, environmentId: plan.environmentId, signal: abort.signal });
      boundary = createExecutionOutputBoundary(prepared.markers);
      ensureCurrent();
      const evidence = createExecutionEvidenceCollector({ projectId: snapshot.project.id, definitionRevision: snapshot.definitionRevision, environmentId: plan.environmentId, dataDigest: data.digest, datasetId: plan.datasetId }, prepared.markers, { mode: input.evidenceMode });
      const result = await new SuiteRunner({ registry }).run({ ...prepared.run, preparedTestData: data }, plan, { workspaceRoot: input.context.root, signal: abort.signal,
        observeContainerConsole: evidence.observeContainerConsole, observeCaseExecution: (execution, identity) => evidence.observe(execution, { ...identity, workflowId: plan.entries.find((entry) => entry.id === identity.entryId)?.workflowId }) });
      ensureCurrent();
      const report = evidence.projectRun(suiteToRunResult(result));
      const outDir = join(input.context.root, ".apicc", "runs");
      const filename = `suite-run-${result.suiteRunId}.json`, path = join(outDir, filename);
      const persisted = storage ? storage.persist(path, report, input.context.project) : persistExecutionJson(path, report, boundary, () => "安全 JSON 报告保存失败");
      const safe = persisted.value;
      if (!storage && !persisted.warning) writeRunScope(input.context.root, filename, input.context.project);
      if (persisted.warning) { safe.reportFailure = true; safe.warnings = [...(safe.warnings ?? []), persisted.warning]; }
      else if (storage?.render !== false) for (const format of plan.reporters) if (format !== "json") {
        try { const reporter = registry.getReporter(format); if (!reporter) throw new Error("报告格式未注册"); await reporter.render(safe, outDir, { alreadyProjected: true }); }
        catch { safe.reportFailure = true; safe.warnings = [...(safe.warnings ?? []), `${format} 报告渲染失败；安全 JSON 已保留`]; }
      }
      ensureCurrent();
      return { invocationId: input.invocationId, context: input.context, result: safe, ...(persisted.warning ? {} : { archiveFile: filename }) };
    } catch (error) { throw boundary.error(error); }
    finally { active.delete(input.invocationId); }
  }
  async function cancelSuite(raw: SuiteInvocation, owner = defaultOwner) {
    const input = SuiteInvocationSchema.parse(raw);
    const running = active.get(input.invocationId);
    if (!running || running.owner !== owner || JSON.stringify(running.input.context) !== JSON.stringify(input.context) || running.input.locator.suiteId !== input.locator.suiteId) return false;
    running.abort.abort();
    return true;
  }
  function evidenceTarget(raw: EvidenceInvocation) {
    const input = EvidenceInvocationSchema.parse(raw);
    session.assertTestingContext(input.context);
    if (input.identity.projectId !== input.context.project.projectId) throw new Error("历史证据不属于当前项目");
    const snapshot = createProjectSnapshot(session.locateProject(input.context.project)!.project);
    const selections: CredentialRequestSelection[] = [];
    const exact = (locator: NonNullable<EvidenceInvocation["identity"]["locator"]>) => {
      const collection = snapshot.project.collections.find((item) => item.id === locator.collectionId);
      let container: typeof collection | (NonNullable<typeof collection>["folders"][number]) = collection;
      for (const id of locator.folderIds) container = container?.folders.find((item) => item.id === id);
      const asset = container?.apis.find((item) => item.contract.id === locator.apiId);
      const testCase = asset && collection ? selectEffectiveCases(asset.cases, resolveExecutionEnvironment(snapshot.project, collection.id, input.identity.environmentId).chain, locator.caseId).find((item) => item.scope === locator.scope) : undefined;
      if (asset && testCase) selections.push({ asset, testCase });
      return !!asset && !!testCase;
    };
    let available = false;
    let workflowIds: readonly string[] = [];
    if (input.identity.workflowId) {
      const workflow = snapshot.project.workflows.find((item) => item.id === input.identity.workflowId);
      available = !!workflow && workflow.status !== "draft";
      if (available) {
        try {
          validateWorkflowRunOptions(workflow!);
          const plan = compileWorkflowPlan(snapshot, input.identity.workflowId, { environmentId: input.identity.environmentId });
          workflowIds = plan.workflowIds;
          selections.push(...workflowPlanRequests(snapshot, plan));
        }
        catch { available = false; }
      }
    } else if (input.identity.locator) available = exact(input.identity.locator);
    const caseTargets = available ? testDataSelectionsForRequests(snapshot, selections, input.identity.environmentId).map(item => item.locator) : [];
    return { input, snapshot, selections, target: { available, caseTargets, workflowIds, changed: snapshot.definitionRevision !== input.identity.definitionRevision, definitionRevision: snapshot.definitionRevision, ...(available ? {} : { reason: "当前精确资源已删除、scope 不匹配或工作流不可运行" }) } };
  }
  function prepareRerunData({ input, snapshot, selections }: ReturnType<typeof evidenceTarget>) {
    const selected = testDataSelectionsForRequests(snapshot, selections, input.identity.environmentId);
    return prepareTestData(snapshot, selected.map(item => ({ ...item, datasetId: input.identity.datasetId })), { workspaceRoot: input.context.root });
  }
  function checkRerunRow({ input, snapshot }: ReturnType<typeof evidenceTarget>, data: Awaited<ReturnType<typeof prepareRerunData>>) {
    const { workflowId, locator, suiteRow, rowIndex, datasetId } = input.identity;
    // A workflow entry uses its outer suite row. Its child may have a separate
    // case-level driver, which cannot select a single iteration of the workflow.
    const index = workflowId ? suiteRow : rowIndex ?? suiteRow;
    if (workflowId && index === undefined && !datasetId) return;
    const count = workflowId
      ? snapshot.project.datasets?.find(item => item.id === datasetId)?.rows.length
      : readPreparedCaseData(snapshot, data, locator!)?.rows.length;
    if ((!workflowId && suiteRow !== undefined && rowIndex !== undefined && rowIndex !== suiteRow)
      || (suiteRow !== undefined && !datasetId)
      || (index === undefined ? count !== undefined || !!datasetId : count === undefined || index >= count)) {
      throw new Error("evidence-row-unavailable");
    }
  }
  // The invocation ID changes at dispatch. The owner, selected historical row,
  // inspected definition and actual file/dataset contents must all stay identical.
  function evidencePreviewDigest({input,snapshot}:ReturnType<typeof evidenceTarget>,dataDigest:string) {
    return createHash("sha256").update(JSON.stringify([
      input.context,input.identity,snapshot.definitionRevision,dataDigest
    ])).digest("hex");
  }
  async function inspectEvidence(raw: EvidenceInvocation):Promise<EvidenceTarget> {
    const captured = evidenceTarget(raw);
    if (!captured.target.available) return plain(captured.target);
    let data:Awaited<ReturnType<typeof prepareRerunData>>;
    try {
      data=await prepareRerunData(captured);
      checkRerunRow(captured,data);
    } catch { return { ...captured.target, available:false, rowUnavailable:true }; }
    session.assertTestingContext(captured.input.context);
    const original=captured.input.identity.dataDigest;
    return plain({...captured.target,previewDigest:evidencePreviewDigest(captured,data.digest),
      dataChanged:!!original && original!==data.digest});
  }
  async function rerunEvidence(raw: EvidenceInvocation, owner = defaultOwner) {
    const captured = evidenceTarget(raw);
    const { input, snapshot, selections, target } = captured;
    if (!target.available) throw new Error(target.reason);
    if (evidenceRuns.has(input.invocationId)) throw new Error("Evidence invocation already active");
    const abort = new AbortController(); evidenceRuns.set(input.invocationId, { owner, input, abort });
    const current = session.captureDraftWriteContext();
    const ensureCurrent = () => { session.assertDraftWriteContext(current); session.assertTestingContext(input.context); };
    let output = createExecutionOutputBoundary([]); const httpSession = createHttpSession();
    let evidence: ReturnType<typeof createExecutionEvidenceCollector> | undefined;
    try {
      const data = await prepareRerunData(captured);
      ensureCurrent();
      checkRerunRow(captured, data);
      if(input.expectedPreviewDigest!==evidencePreviewDigest(captured,data.digest))
        throw new Error("evidence-preview-changed");
      if (abort.signal.aborted) throw new Error("evidence-cancelled");
      const prepared = await credentials.prepareRunForRequests(input.context.project, snapshot, selections, { workspaceRoot: input.context.root, environmentId: input.identity.environmentId, signal: abort.signal });
      output = createExecutionOutputBoundary(prepared.markers); ensureCurrent();
      const registry = await registrySource(); ensureCurrent();
      const identity = { ...input.identity, definitionRevision: snapshot.definitionRevision, dataDigest: data.digest };
      // A single-case rerun has its own invocation. WorkflowRunner supplies its own trace identities.
      evidence = input.identity.workflowId
        ? createExecutionEvidenceCollector(identity, prepared.markers, { mode: "summary" })
        : createCollectionEvidence(identity, prepared.markers, input.invocationId);
      const collected = evidence;
      const run = { ...prepared.run, preparedTestData: data };
      let result;
      if (input.identity.workflowId) {
        const workflow = await new WorkflowRunner({ registry }).run(run, input.identity.workflowId, { environmentId: input.identity.environmentId, workspaceRoot: input.context.root, signal: abort.signal, httpSession,
          preparedRowIndex: input.identity.suiteRow, observeContainerConsole: collected.observeContainerConsole, observeCaseExecution: (execution, identity) => collected.observe(execution, { ...identity, entryId: identity.nodeId }) });
        result = workflowArchive(evidence.projectWorkflow(workflow));
      } else {
        const locator = input.identity.locator!;
        result = evidence.projectRun(await new CollectionRunner({ registry, bus: createEventBus(), failFast: false, timeouts: { signal: abort.signal, connectTimeoutMs: 10000, totalTimeoutMs: 30000 } }).run(run, locator.collectionId,
          { workspaceRoot: input.context.root, environmentId: input.identity.environmentId, httpSession, caseSelection: locator, preparedRowIndex: input.identity.rowIndex ?? input.identity.suiteRow, observeContainerConsole: evidence.observeContainerConsole, observeCaseExecution: evidence.observe }));
      }
      if (abort.signal.aborted && !input.identity.workflowId) result.moduleStopped = true;
      if (target.changed) result.warnings = [...(result.warnings ?? []), "资源定义已变化；使用当前资源和当前凭据重跑"];
      ensureCurrent();
      const filename = "rerun-" + input.invocationId + ".json";
      const path = join(input.context.root, ".apicc", "runs", filename);
      const report = { ...result, projectId: snapshot.project.id, definitionRevision: snapshot.definitionRevision };
      const persisted = storage ? storage.persist(path, report, input.context.project) : persistExecutionJson(path, report, output, () => "安全 JSON 报告保存失败");
      const warning = persisted.warning || (!storage && !writeRunScope(input.context.root, filename, input.context.project) ? "重跑报告的项目归属信息保存失败" : undefined);
      ensureCurrent();
      if (warning) {
        persisted.value.reportFailure = true;
        persisted.value.warnings = [...(persisted.value.warnings ?? []), evidence.boundary().redactText(warning)];
      }
      return { ...persisted.value, ...(warning ? {} : { archiveFile: filename }) };
    } catch (error) {
      if (evidence) {
        if (error && typeof error === "object" && "partialResult" in error) error.partialResult = evidence.projectRun(error.partialResult as RunResult);
        throw createExecutionOutputBoundary(evidence.markers()).error(error);
      }
      throw output.error(error);
    }
    finally { await httpSession.close(); evidenceRuns.delete(input.invocationId); }
  }
  async function cancelEvidence(raw: EvidenceInvocation, owner = defaultOwner) {
    const input = EvidenceInvocationSchema.parse(raw); const active = evidenceRuns.get(input.invocationId);
    if (!active || active.owner !== owner || JSON.stringify(active.input) !== JSON.stringify(input)) return false;
    active.abort.abort(); return true;
  }
  function clearOwner(owner: object) { for (const run of [...active.values(), ...evidenceRuns.values()]) if (run.owner === owner) run.abort.abort(); }
  function abortActive() { for (const run of [...active.values(), ...evidenceRuns.values()]) run.abort.abort(); }
  return { ...api, runSuite, cancelSuite, rerunEvidence, cancelEvidence, clearOwner, abortActive };
}
