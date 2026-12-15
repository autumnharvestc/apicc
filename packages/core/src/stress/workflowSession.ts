import { stressScenarioIndex, stressVuOwner } from "./scenarios.js";
import { iterationResult, StressKeyBindingSchema } from "./keyBinding.js";
import { WorkflowRunner } from "../workflow/runner.js";
import { assertPreparedWorkflowExecution, prepareWorkflowExecution, type PreparedWorkflowExecution } from "../workflow/prepared.js";
import type { PluginRegistry } from "../plugin/registry.js";
import type { createExecutionEvidenceCollector } from "../report/evidence.js";
import { JsonValueSchema, StringRecordSchema, type JsonValue } from "../contract/schemaNode.js";
import { assertPreparedStressExecution, type PreparedStressExecution, type StressExecutionDeps, type StressIterationContext, type StressIterationResult, type StressLifecycleHostContext, type StressLifecycleResult, type StressMetricEvent, type StressVuHostContext, type StressVuSession } from "./execution.js";
import { createHttpClient, type ManagedProtocolClient } from "../http/client.js";
import { createHttpSession, type HttpSession } from "../http/session.js";
import type { ExecutableRequest, ProtocolClient } from "../plugin/types.js";
import { assertStressTargetAllowed, isLoopbackStressOrigin, normalizeStressPolicy, StressSafetyError } from "./safety.js";
import { createStressCaseVuSession } from "./caseSession.js";
import { createStressConsoleSampler, type StressConsoleSampler } from "./console.js";
import { validateWorkflowRunOptions } from "../workflow/plan.js";
import { assertScriptRequirements, collectionScriptRequirements, workflowScriptRequirements } from "../runner/scriptRequirements.js";
import { RequestSettingsOverrideSchema, type RequestSettingsOverride } from "../request/settings.js";

/** A parent run or VU owns these; a borrowing target/lifecycle never closes them. */
export interface StressSessionResources { readonly httpSession: HttpSession; readonly client: ManagedProtocolClient }
interface OwnedResources extends StressSessionResources { close(): Promise<void> }
async function createResources(createClient: () => ManagedProtocolClient | Promise<ManagedProtocolClient>): Promise<OwnedResources> {
  const httpSession = createHttpSession();
  let client: ManagedProtocolClient;
  try { client = await createClient(); } catch (error) { await httpSession.close(); throw error; }
  let closing: Promise<void> | undefined;
  return { httpSession, client, close() {
    return closing ??= (async () => {
      try { await client.close(); } finally { await httpSession.close(); }
    })();
  } };
}

export interface StressWorkflowSessionDeps {
  consoleSampler?: StressConsoleSampler;
  scenario?: number;
  registry: PluginRegistry;
  evidence: ReturnType<typeof createExecutionEvidenceCollector>;
  workspaceRoot?: string;
  requestSettings?: RequestSettingsOverride;
  resources?: StressSessionResources;
  createManagedClient?: (vuId: string) => ManagedProtocolClient | Promise<ManagedProtocolClient>;
}
export interface StressWorkflowSessionOptions {
  host: StressVuHostContext;
  initialInputs: Readonly<Record<string, JsonValue>>;
  beforeSend?: (request: ExecutableRequest) => void | Promise<void>;
}

async function executeObservedWorkflow(target: PreparedWorkflowExecution, deps: StressWorkflowSessionDeps, resources: StressSessionResources,
  host: StressLifecycleHostContext, inputs: Readonly<Record<string, JsonValue>>, signal: AbortSignal,
  beforeSend?: StressWorkflowSessionOptions["beforeSend"], context?: StressIterationContext): Promise<StressLifecycleResult> {
  const runner = new WorkflowRunner({ registry: deps.registry, workspaceRoot: deps.workspaceRoot });
  const begin = host.clock.now();
  const pending = new Set<string>();
  // A withdrawn gate permit cancels this iteration without aborting sibling HTTP
  // requests or teardown. The workflow runner otherwise treats a rejected node
  // as a failed business step, even if no request was admitted.
  let withdrawn = false;
  const rejected = (permit: AbortSignal) => (error: unknown): never => {
    // A node timeout or an any-success sibling cancellation belongs to the workflow.
    if (!permit.aborted && error instanceof Error && error.name === "AbortError") withdrawn = true;
    throw error;
  };
  const requestGate: StressLifecycleHostContext["gate"] = {
    enter: (request, permit) => host.gate.enter(request, permit).catch(rejected(permit)),
    beforeRedirect: (request, permit) => host.gate.beforeRedirect(request, permit).catch(rejected(permit)),
    recordTarget: target => host.gate.recordTarget?.(target),
  };
  const observe = context?.observe ?? host.observe;
  const phase = () => context?.phase ?? host.observation().phase;
  // The runner appends container cleanup to the last case after its observer runs. Defer reading
  // its counters until then, without retaining entire requests and responses for the full load test.
  let pendingLogs: Array<() => void> | undefined;
  const stamp = () => ({ ...(context?.observation ?? host.observation)(), stageId: context?.stageId ?? null,
    ...("vuId" in host ? { vuId: String(host.vuId) } : {}), ...(context ? { iterationId: context.iterationId } : {}) });
  let outputs: Readonly<Record<string, JsonValue>> = {};
  const withOwner = (selected: ProtocolClient | undefined): ProtocolClient | undefined => selected?.sdkProtocol ? {
    ...selected, sdkTransport: resources.client, execute: (input, options) => selected.execute(input, { ...options,
      runtime: { ...options.runtime, pluginTransport: options.runtime?.pluginTransport ?? resources.client,
        pluginRunId: options.runtime?.pluginRunId ?? host.runId, pluginVuId: options.runtime?.pluginVuId ?? ("vuId" in host ? String(host.vuId) : undefined) } }),
  } : undefined;
  try {
    const root = target.plan.workflows.find((flow) => flow.id === target.plan.rootWorkflowId)!;
    const binding = context?.keyBinding;
    const source = binding?.action === "publish" && root.executionVersion === 2 ? root.outputs[binding.variable] : undefined;
    let extracted: unknown, rows = 0, failed = false;
    const result = await runner.runPrepared(target, { environmentId: target.plan.environmentId, ...(root.executionVersion === 2 ? { inputs } : {}), signal,
      shouldCaptureConsole: deps.consoleSampler ? () => deps.consoleSampler!.reserve(phase()) : () => false,
      observeContainerConsole(capture, identity) {
        const workflowId = identity.workflowId ?? identity.invocationPath?.at(-1)?.workflowId ?? root.id;
        const node = target.plan.workflows.find(flow => flow.id === workflowId)?.nodes.find(item => item.id === identity.nodeId);
        deps.consoleSampler?.record({
          phase: phase(), scenario: deps.scenario, workflowId, nodeId: identity.nodeId, attempt: identity.attempt,
          vuId: "vuId" in host ? String(host.vuId) : undefined, iterationId: context?.iterationId,
          caseId: identity.locator?.caseId ?? (node?.kind === "request" ? node.caseId : undefined),
        }, capture);
      },
      readonlyInput: binding?.value === undefined ? undefined : { name: binding.variable, value: String(binding.value) },
      requestSettings: deps.requestSettings,
      httpSession: resources.httpSession,
      resolveSdkProtocol: (request) => withOwner(deps.registry.getSdkProtocol(request)),
      resolveProtocol: (request) => withOwner(deps.registry.getProtocol(request)) ?? (resources.client.canHandle(request) ? resources.client : undefined),
      beforeSend, requestGate, monotonicNow: () => host.clock.now(),
      observeOutputs: !context || context.keyBinding?.action === "publish" ? (value) => { outputs = value; } : undefined,
      observeHttp(event, identity) {
        const key = JSON.stringify([identity?.nodeVisitId ?? identity?.nodeId, identity?.attempt, event.hopIndex]);
        const nodeKey = JSON.stringify([identity?.workflowId ?? root.id, identity?.nodeId ?? ""]);
        if (event.type === "request") { pending.add(key); observe({ kind: "http", ...stamp(), started: 1, completed: 0, nodeKey }); }
        else if (pending.delete(key)) observe({ kind: "http", ...stamp(), started: 0, completed: 1, nodeKey });
      },
      observeCaseExecution(value, identity) {
        rows++;
        if (!value.outcome.passed) failed = true;
        if (source?.kind === "ref" && value.extractionsCommitted)
          extracted = value.extractionOutcomes?.find(item => item.name === source.path[0] && item.status === "extracted" && item.published)?.value;
        const workflowId = identity.invocationPath?.at(-1)?.workflowId ?? root.id;
        if (value.console) (pendingLogs ??= []).push(() => deps.consoleSampler?.record({
          phase: phase(), scenario: deps.scenario, workflowId, nodeId: identity.nodeId,
          attempt: identity.attempt, vuId: "vuId" in host ? String(host.vuId) : undefined, iterationId: context?.iterationId,
          caseId: value.outcome.caseId, caseName: value.outcome.caseName,
        }, value));
        deps.evidence.observe(value, { ...identity, workflowId, stressRunId: host.runId,
          ...("vuId" in host ? { vuId: String(host.vuId) } : {}), ...(context ? { iterationId: context.iterationId, stageId: context.stageId } : {}) }, !!context?.keyBinding);
        observe({ kind: "case", ...stamp(), nodeKey: JSON.stringify([workflowId, identity.nodeId]), ok: value.outcome.passed, status: value.response?.status ?? 0,
          requestStarted: value.requestStarted === true, requestCompleted: value.requestCompleted === true,
          failureKind: value.outcome.passed ? null : value.failureKind ?? value.outcome.failureKind ?? "config", requestTimeMs: value.requestTimeMs,
          scriptTimeMs: value.scriptTimeMs, iterationTimeMs: value.iterationTimeMs, locator: value.outcome.locator! });
      },
      observeNodeExecution(value) { observe({ kind: "node", ...stamp(), nodeKey: JSON.stringify([value.workflowId, value.nodeId]), state: value.state, durationMs: value.durationMs }); },
    });
    if (binding?.action === "publish" && outputs[binding.variable] !== extracted) outputs = {};
    const state = withdrawn ? "aborted" : binding && (rows !== 1 || failed) && result.verdict === "passed" ? "failed" : result.verdict ?? "failed";
    return { state, durationMs: host.clock.now() - begin, outputs: state === "passed" ? outputs : {},
      ...(state !== "passed" ? { failureKind: state === "aborted" ? "aborted" as const : result.nodeResults.find((node) => node.state === "failed")?.failureKind ?? "config" } : {}) };
  } catch (error) {
    return { state: withdrawn || signal.aborted ? "aborted" : "failed", durationMs: host.clock.now() - begin, outputs: {}, failureKind: withdrawn || signal.aborted ? "aborted" : "config" };
  } finally { pendingLogs?.forEach(record => record()); }
}

export function createStressWorkflowSession(target: PreparedWorkflowExecution, deps: StressWorkflowSessionDeps, options: StressWorkflowSessionOptions): StressVuSession {
  assertPreparedWorkflowExecution(target);
  const root = target.plan.workflows.find((flow) => flow.id === target.plan.rootWorkflowId)!;
  validateWorkflowRunOptions(root, root.executionVersion === 2 ? { inputs: options.initialInputs } : Object.keys(options.initialInputs).length ? { inputs: options.initialInputs } : {});
  let owned: Promise<OwnedResources> | undefined;
  const resources = () => deps.resources ? Promise.resolve(deps.resources) : owned ??= createResources(() => deps.createManagedClient?.(options.host.vuId) ?? createHttpClient());
  let running: Promise<StressIterationResult> | undefined;
  let closing: Promise<void> | undefined;
  return {
    execute(context) {
      if (running || closing) return Promise.reject(new Error("Stress workflow VU is busy or closed"));
      running = (async () => {
        const binding = context.keyBinding;
        const inputs = binding?.value === undefined ? options.initialInputs : { ...options.initialInputs, [binding.variable]: binding.value };
        const result = await executeObservedWorkflow(target, deps, await resources(), options.host, inputs, context.signal, options.beforeSend, context);
        return iterationResult(result.state, result.durationMs, binding, binding?.action === "publish" ? result.outputs[binding.variable] : undefined);
      })().finally(() => { running = undefined; });
      return running;
    },
    close() { return closing ??= (async () => { await running?.catch(() => {}); if (owned) await (await owned).close(); })(); },
  };
}

export interface PreparedStressHostDeps extends Omit<StressWorkflowSessionDeps, "resources" | "consoleSampler" | "scenario"> { trial?: true }
export interface PreparedStressHostOptions {
  requestSettings?: RequestSettingsOverride;
  confirmedTargetOrigins?: string[];
  authorizeRequest?: (request: ExecutableRequest) => void | Promise<void>;
}

/** Assemble existing prepared runners under one owner per VU and one separate run owner. */
export function createPreparedStressHost(prepared: PreparedStressExecution, deps: PreparedStressHostDeps, options: PreparedStressHostOptions = {}): Pick<StressExecutionDeps, "createVu" | "runLifecycle" | "closeRun" | "consoleSampler"> {
  assertPreparedStressExecution(prepared);
  const { compiled, run } = prepared;
  deps.evidence.configureStressBudget(compiled.metricPlan.evidence);
  const consoleSampler = createStressConsoleSampler(compiled.metricPlan.evidence, !!deps.trial, !!compiled.schedule.keyFlows);
  const requestSettings = RequestSettingsOverrideSchema.parse(options.requestSettings ?? deps.requestSettings ?? {});
  deps = { ...deps, requestSettings };
  for (const target of compiled.targets) {
    const requirements = target.workflowId ? workflowScriptRequirements(run.snapshot, target.workflowId, compiled.plan.environmentId)
      : target.requests.flatMap(selection => collectionScriptRequirements(run.snapshot, selection.collectionId, { environmentId: compiled.plan.environmentId, caseSelection: selection }));
    assertScriptRequirements(deps.registry, requirements);
  }
  const handles = new Map(compiled.workflowPlans.map((plan) => [plan.rootWorkflowId,
    prepareWorkflowExecution(run, plan.rootWorkflowId, { environmentId: plan.environmentId, compiledPlan: plan })]));
  const factory = (ownerId: string) => createResources(() => deps.createManagedClient?.(ownerId) ?? createHttpClient({ connectionMode: compiled.plan.connectionMode }));
  let runOwner: Promise<OwnedResources> | undefined;
  let runClose: Promise<void> | undefined;
  const authorize = (host: StressLifecycleHostContext) => async (request: ExecutableRequest) => {
    await options.authorizeRequest?.(request);
    if (request.protocol !== "http") throw new Error("Stress workflow requires HTTP");
    const policy = { ...run.snapshot.project.stressPolicy,
      trustedOrigins: [...(run.snapshot.project.stressPolicy.trustedOrigins ?? [])], deniedOrigins: [...(run.snapshot.project.stressPolicy.deniedOrigins ?? [])] };
    try {
      const decision = assertStressTargetAllowed({ url: request.url, policy, confirmedTargetOrigins: options.confirmedTargetOrigins,
        concurrency: compiled.schedule.effective.maxRequestConcurrency, maxRps: compiled.schedule.effective.maxRps ?? undefined });
      host.gate.recordTarget?.({ origin: decision.targetOrigin, confirmation: decision.confirmation, loopback: decision.loopback,
        policy: decision.confirmation === "project-policy" ? "trusted" : decision.appliedPolicy.maxConcurrency !== undefined || decision.appliedPolicy.maxRps !== undefined ? "explicit-limited" : "none", appliedPolicy: decision.appliedPolicy });
    } catch (error) {
      if (error instanceof StressSafetyError && error.targetOrigin) host.gate.recordTarget?.({ origin: error.targetOrigin, confirmation: "rejected", policy: error.code,
        loopback: isLoopbackStressOrigin(error.targetOrigin), appliedPolicy: normalizeStressPolicy(policy) });
      throw error;
    }
  };
  const lifecycle = (workflowId: string, resources: StressSessionResources, host: StressLifecycleHostContext, inputs: Readonly<Record<string, JsonValue>>, signal: AbortSignal) => {
    const target = handles.get(workflowId);
    if (!target) throw new Error("Lifecycle workflow is outside the fixed prepared closure");
    return executeObservedWorkflow(target, { ...deps, consoleSampler }, resources, host, inputs, signal, authorize(host));
  };
  return {
    consoleSampler,
    async createVu(vuId, initialInputs, host) {
      if (!host) throw new Error("Prepared stress VU requires a host context");
      const owner = await factory(vuId);
      const sessions: StressVuSession[] = [];
      const jars: HttpSession[] = [];
      const dispose = async (options: Parameters<StressVuSession["close"]>[0]) => {
        const closed = await Promise.allSettled(sessions.map(session => session.close(options)));
        const released = await Promise.allSettled(jars.map(jar => jar.close()));
        await owner.close();
        for (const result of [...closed, ...released]) if (result.status === "rejected") throw result.reason;
      };
      try {
        let inputs = initialInputs;
        const setup = compiled.plan.lifecycle?.vuSetup;
        if (setup) {
          const result = await lifecycle(setup.workflowId, owner, host, StringRecordSchema(JsonValueSchema).parse(setup.inputs ?? {}), host.signal);
          inputs = host.reportLifecycle("vuSetup", result);
          if (result.state !== "passed") throw new Error("VU setup failed");
        }
        const createSession = (target: typeof compiled.plan.target, inputs: typeof initialInputs, resources: StressSessionResources, scenario?: number): StressVuSession => {
          if (target.kind === "workflow") {
            const handle = handles.get(target.workflowId)!;
            return createStressWorkflowSession(handle, { ...deps, resources, consoleSampler, scenario }, { host, initialInputs: inputs, beforeSend: authorize(host) });
          } else {
            const engine = deps.registry.getScriptEngine("javascript");
            return createStressCaseVuSession({ run, fixedRun: true, collectionId: target.collectionId, apiId: target.apiId, caseId: target.caseId, environmentId: compiled.plan.environmentId }, {
              managedClient: resources.client, httpSession: resources.httpSession, workspaceRoot: deps.workspaceRoot, requestSettings, resolveProtocol: (request) => deps.registry.getProtocol(request),
              resolveSdkProtocol: (request) => deps.registry.getSdkProtocol(request),
              resolveAuth: (type) => deps.registry.getAuth(type), resolveAssert: (op) => deps.registry.getAssert(op), scriptEngine: engine,
            }, { workerId: Number(vuId), requireAllocation: !!compiled.plan.dataAllocation, host, evidence: deps.evidence, initialInputs: inputs, consoleSampler, scenario,
              concurrency: compiled.schedule.effective.maxRequestConcurrency, maxRps: compiled.schedule.effective.maxRps ?? undefined,
              confirmedTargetOrigins: options.confirmedTargetOrigins, authorizeRequest: authorize(host) });
          }
        };
        const scenarios = compiled.plan.scenarios;
        const counts = compiled.metricPlan.scenarioVuCounts;
        const owned = scenarios && counts ? scenarios[stressVuOwner(counts, vuId)] : undefined;
        const flow = owned?.keyFlow;
        if (!scenarios) sessions.push(createSession(compiled.plan.target, inputs, owner));
        else for (const scenario of owned ? [owned] : scenarios) {
          const { target } = scenario;
          // Inherit login cookies once, then isolate each scenario's cookies and script state.
          const httpSession = setup ? await owner.httpSession.fork() : createHttpSession();
          jars.push(httpSession);
          const values = target.kind === "workflow" ? StringRecordSchema(JsonValueSchema).parse(target.inputs ?? {}) : {};
          // Presence only for required V2 inputs. Every execution checks and replaces it.
          if (target.kind === "workflow" && flow && flow.action !== "publish") values[flow.variable] = null;
          sessions.push(createSession(target, values, { client: owner.client, httpSession }, scenarios.indexOf(scenario)));
        }
        let closing: Promise<void> | undefined;
        return { async execute(context) {
          const binding = context.keyBinding;
          if (context.vuId !== vuId || binding?.action !== flow?.action || binding?.variable !== flow?.variable ||
              (binding !== undefined && !StressKeyBindingSchema.safeParse(binding).success)) throw new Error("Invalid stress VU key binding");
          return sessions[scenarios && !counts ? stressScenarioIndex(scenarios, context.iterationId, compiled.plan.partition) : 0]!.execute(context);
        }, close(closeOptions) { return closing ??= (async () => {
          try {
            const step = compiled.plan.lifecycle?.vuTeardown;
            if (step && closeOptions.allowNetworkCleanup && !closeOptions.signal.aborted) {
              const result = await lifecycle(step.workflowId, owner, host, StringRecordSchema(JsonValueSchema).parse(step.inputs ?? {}), closeOptions.signal);
              host.reportLifecycle("vuTeardown", result);
            }
          } finally { await dispose(closeOptions); }
        })(); } };
      } catch (error) { await dispose({ reason: "setup-failed", signal: host.signal, allowNetworkCleanup: false }); throw error; }
    },
    async runLifecycle(role, inputs, signal, host) {
      if (!host || (role !== "setup" && role !== "teardown") || runClose) throw new Error("Invalid run lifecycle owner");
      const step = compiled.plan.lifecycle?.[role]; if (!step) throw new Error("Lifecycle step is not in the fixed plan");
      if (signal.aborted) return { state: "aborted", durationMs: 0, outputs: {}, failureKind: "aborted" };
      runOwner ??= factory("run");
      return lifecycle(step.workflowId, await runOwner, host, inputs, signal);
    },
    closeRun() { return runClose ??= (async () => { if (runOwner) await (await runOwner).close(); })(); },
  };
}
