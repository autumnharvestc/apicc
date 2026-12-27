import type { DeepReadonly } from "../assets/context.js";
import type { TestCase } from "../domain/common.js";
import type { PluginRegistry } from "../plugin/registry.js";
import type { HttpHopObservation } from "../plugin/types.js";
import type { HttpSession } from "../http/session.js";
import { captureProjectExecutionRun, CollectionRunError, CollectionRunner, type RunnerOptions } from "../runner/runner.js";
import { type ExtractionRuntimeState } from "../testing/extraction.js";
import { findProjectApi } from "./references.js";
import type { Workflow, WorkflowNode } from "./model.js";
import type { CaseOutcome, RunResult } from "../report/types.js";
import type { ProjectExecutionRun } from "../runner/runner.js";
import { runWorkflowV2 } from "./v2Runner.js";
import { type WorkflowInvocationIdentity, type WorkflowNodeIdentity } from "./trace.js";
import type { WorkflowFailure } from "./policy.js";
import { validateWorkflowRunOptions } from "./plan.js";
import type { WorkflowPolicyEvent } from "./trace.js";
import type { WorkflowNodeObservation } from "./trace.js";
import { assertPreparedWorkflowExecution, type PreparedWorkflowExecution } from "./prepared.js";
import type { RequestSettingsOverride } from "../request/settings.js";
import { assertScriptRequirements, workflowScriptRequirements } from "../runner/scriptRequirements.js";

export type NodeState = "passed" | "failed" | "skipped" | "noop";
export type NodeSkipReason = "condition-pruned" | "upstream-failed" | "fail-fast" | "reference-missing" | "reference-invalid" | "unreachable" | "aborted";

export interface NodeResult extends Partial<WorkflowNodeIdentity> {
  nodeId: string;
  label?: string;
  kind: WorkflowNode["kind"];
  state: NodeState;
  durationMs?: number;
  facts?: {
    matched?: boolean;
    op?: string;
    field?: string;
    left?: string;
    right?: string;
    nextId?: string;
    assignments?: Array<{ name: string; value: string }>;
    references?: string[];
    delayMs?: number;
  };
  outcomes?: CaseOutcome[];
  outcome?: CaseOutcome;
  error?: string;
  skipReason?: NodeSkipReason;
  failureKind?: CaseOutcome["failureKind"];
  /** Internal policy facts; C1 projects these with the common output boundary. */
  primaryError?: WorkflowFailure;
  secondaryErrors?: WorkflowFailure[];
  recoveredError?: WorkflowFailure;
  attempts?: Array<{ attempt: number; state: "passed" | "failed"; error?: WorkflowFailure }>;
  policyEvents?: WorkflowPolicyEvent[];
  policyInvocations?: Array<{ role: "onError" | "finally"; result: WorkflowRunResult }>;
  childInvocations?: WorkflowRunResult[];
  branches?: Array<WorkflowInvocationIdentity & { branchId: string; state: "passed" | "failed" | "cancelled"; winner: boolean; cause?: import("./policy.js").WorkflowFailureCause; cleanupFailed?: boolean }>;
}

export interface WorkflowRunResult extends Partial<WorkflowInvocationIdentity> {
  reportingMode?: "workflow-invocation-v2";
  requestFacts?: import("../report/types.js").RequestFacts;
  trace?: import("./trace.js").WorkflowTrace;
  report?: import("../report/types.js").RunResult;
  workflowId: string;
  workflowName: string;
  environmentName?: string;
  definitionRevision?: string;
  status: Workflow["status"];
  nodeResults: NodeResult[];
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  verdict?: "passed" | "failed" | "aborted";
  warnings: string[];
  startedAt: string;
  finishedAt: string;
}

export interface WorkflowRunnerOptions {
  registry: PluginRegistry;
  environmentId?: string;
  failFast?: boolean;
  workspaceRoot?: string;
  httpSession?: HttpSession;
  observeHttp?: (event: HttpHopObservation) => void | Promise<void>;
}

export interface WorkflowRunOptions extends Pick<RunnerOptions, "observeContainerConsole" | "shouldCaptureConsole" | "readonlyInput" | "beforeSend" | "requestGate" | "resolveProtocol" | "resolveSdkProtocol"> {
  requestSettings?: RequestSettingsOverride;
  /** Host monotonic clock, shared with load observations when supplied. */
  monotonicNow?: () => number;
  environmentId?: string;
  workspaceRoot?: string;
  httpSession?: HttpSession;
  observeHttp?: (event: HttpHopObservation, identity?: { workflowId: string; nodeId: string } & Partial<WorkflowNodeIdentity>) => void | Promise<void>;
  signal?: AbortSignal;
  preparedRowIndex?: number;
  observeCaseExecution?: WorkflowCaseObserver;
  onNodeStart?: (workflowId: string, nodeId: string) => void;
  observeNodeExecution?: (observation: WorkflowNodeObservation) => void;
  /** Host-only declared output boundary, consumed immediately by lifecycle owners. */
  observeOutputs?: (outputs: Readonly<Record<string, import("../contract/schemaNode.js").JsonValue>>) => void;
  inputs?: Readonly<Record<string, import("../contract/schemaNode.js").JsonValue>>;
  invocationId?: string;
  maxConcurrency?: number;
  timeoutMs?: number;
}

export type WorkflowCaseObserver = (execution: Parameters<NonNullable<RunnerOptions["observeCaseExecution"]>>[0], identity: Parameters<NonNullable<RunnerOptions["observeCaseExecution"]>>[1] & { nodeId: string } & Partial<WorkflowNodeIdentity>) => void | Promise<void>;

export class WorkflowRunner {
  constructor(private opts: WorkflowRunnerOptions) {}

  async run(execution: ProjectExecutionRun, workflowId: string, options: WorkflowRunOptions = {}): Promise<WorkflowRunResult> {
    const selectedExecution = captureProjectExecutionRun(execution);
    const project = selectedExecution.snapshot.project;
    const workflow = project.workflows.find((candidate) => candidate.id === workflowId);
    if (!workflow) throw new Error(`配置错误: 项目快照中不存在工作流 ${workflowId}`);
    validateWorkflowRunOptions(workflow, options);
    assertScriptRequirements(this.opts.registry, workflowScriptRequirements(selectedExecution.snapshot, workflowId, options.environmentId ?? this.opts.environmentId));
    return runWorkflowV2(selectedExecution, workflowId, this.opts, options);
  }

  async runPrepared(prepared: PreparedWorkflowExecution, options: WorkflowRunOptions = {}): Promise<WorkflowRunResult> {
    assertPreparedWorkflowExecution(prepared);
    const environmentId = options.environmentId ?? this.opts.environmentId ?? prepared.plan.environmentId;
    if (environmentId !== prepared.plan.environmentId) throw new Error("Prepared workflow environment mismatch");
    options = { ...options, environmentId };
    const root = prepared.plan.workflows.find((flow) => flow.id === prepared.plan.rootWorkflowId)!;
    validateWorkflowRunOptions(root, options);
    assertScriptRequirements(this.opts.registry, workflowScriptRequirements(prepared.run.snapshot, root.id, environmentId));
    return runWorkflowV2(prepared.run, root.id, this.opts, options, prepared.plan);
  }
}

/** request 节点路径：CollectionRunner 完整语义（脚本/断言/变量/环境）。 */
export async function runSingleNode(
  runner: CollectionRunner,
  execution: ProjectExecutionRun,
  location: NonNullable<ReturnType<typeof findProjectApi>>,
  caseDef: DeepReadonly<TestCase>,
  environmentId: string | undefined,
  bridge: { get(): Record<string, string>; set(v: Record<string, string>): void; extractions: ExtractionRuntimeState },
  httpOptions: Pick<RunnerOptions, "observeContainerConsole" | "shouldCaptureConsole" | "workspaceRoot" | "httpSession" | "preparedRowIndex" | "observeCaseExecution" | "readonlyInput" | "beforeSend" | "requestGate" | "resolveProtocol" | "resolveSdkProtocol"> & { observeHttp?: (event: HttpHopObservation) => void | Promise<void> },
): Promise<{ outcomes: CaseOutcome[]; warnings: string[] }> {
  const apiId = location.api.contract.id;
  // CollectionRunner also has legacy pre-execution diagnostic rows (including rows with
  // a locator). Only the executeCase observation establishes a new workflow's actual row.
  const actual: CaseOutcome[] = [];
  const actualResult = (result: RunResult): RunResult => ({ ...result, cases: actual, total: actual.length,
    passed: actual.filter((outcome) => outcome.passed).length, failed: actual.filter((outcome) => !outcome.passed).length });
  let result: RunResult;
  try {
    result = await runner.runPrepared(execution, location.collection.id, {
      environmentId,
      runtimeBridge: bridge,
      workspaceRoot: httpOptions.workspaceRoot,
      httpSession: httpOptions.httpSession,
      observeHttp: httpOptions.observeHttp,
      shouldCaptureConsole: httpOptions.shouldCaptureConsole,
      observeContainerConsole: httpOptions.observeContainerConsole,
      readonlyInput: httpOptions.readonlyInput, beforeSend: httpOptions.beforeSend, requestGate: httpOptions.requestGate, resolveProtocol: httpOptions.resolveProtocol, resolveSdkProtocol: httpOptions.resolveSdkProtocol,
      preparedRowIndex: httpOptions.preparedRowIndex,
      observeCaseExecution: async (value, identity) => { actual.push(value.outcome); await httpOptions.observeCaseExecution?.(value, identity); },
      caseSelection: { apiId, caseId: caseDef.id, scope: caseDef.scope, folderIds: location.folders.map((folder) => folder.id) },
    });
  } catch (error) {
    if (error instanceof CollectionRunError) throw new CollectionRunError(error.message, actualResult(error.partialResult), error.failureKind, error.scriptStage);
    throw error;
  }
  if (result.cases.length !== actual.length) {
    const observed = new Set(actual); const diagnostic = result.cases.find((outcome) => !observed.has(outcome));
    throw new CollectionRunError(diagnostic?.error ?? "用例未产生实际执行行", actualResult(result), diagnostic?.failureKind ?? "config");
  }
  if (actual.length > 0) return { outcomes: actual, warnings: result.warnings ?? [] };
  // No executeCase row was produced; retain the failure on the node, not as a synthetic HTTP case.
  throw new CollectionRunError(`用例不适用于当前环境（scope=${caseDef.scope}），已按失败处理`, result, "config");
}
