import { AttachmentBindingsSchema, AttachmentUsesSchema, PreparationRefusalSchema } from "../../shared/online/execution.js";
import { ProjectCollaborationAccessSchema } from "@apitern/execution/client/collaboration";
import { createSuiteExporter } from "./suiteExport.js";
import { suiteTaskMatches } from "../../shared/online/suiteIdentity.js";
import { applicablePrivateVariables, type DebugIdentity } from "@apitern/core";
import { privateStore, remoteAddress } from "../privateVariables.js";
import { z } from "zod";
import { fleetApproval, prepareFleet } from "../../shared/online/stressFleet.js";
import { createHash } from "node:crypto";
import { createSystemSecretStore, defaultCredentialPrivateRoot, prepareTestData, testDataSelectionsForRequests, prepareNetworkRun, type SecretStore, type NetworkTLSSettings, type PreparedNetworkRun } from "@apitern/core";
import { ProjectAssetsSchema, ExecutionSnapshotSchema, ProjectExecutionAgentsSchema, SubmitJobSchema, PolicyConfigSchema, StressRunConfigSchema, runtimeCompatibilityIdForRuntime, logicalNetworkPath, resolveEffectiveConfig, defaultAgentConfig } from "@apitern/execution/contract";
import { AttachmentPreparationError } from "@apitern/execution/contract";
import { prepareProjectFiles, assertStressExecutionDeadline, createOnlineProjectSecretStore, prepareRunCredentials, withRunCredentials, withDeclaredInputFiles, selectRunMaterials, createInputBudget } from "@apitern/execution/host";
import { createMemberExecutionClient, createMemberMaterialsClient, ExecutionHttpError, recheckLocalExecutionAccess } from "@apitern/execution/client";
import { readBuildIdentity } from "@apitern/execution/buildIdentity";
import { OnlineExecutionInputSchema, OnlineJobSchema, OnlineLocalResultSchema, OnlineReportSchema, type OnlineExecutionInput, type OnlineLocalResult, type OnlineReport } from "../../shared/online/execution.js";
import type { OnlineSession } from "./session.js";
import { createExecutionRequest, adaptMemberExecutionError, OnlineApiError } from "./client.js";
import { readOnlineProject, assertAssetsScope, isBlankOnlineProject, onlineDirectoryDelta, onlineProjectDelta } from "./projectAssets.js";
import { prepareOnlineDirectoryWrite, recoverOnlineDirectoryWrite } from "./directory.js";
import { createOnlineAssetEditor } from "./collaborativeSave.js";
import { encodeContractProjectFiles } from "@apitern/core";
import { createOnlineLocalCredentialStore } from "./projectCredentials.js";
import type { PluginsRuntime } from "../plugins/runtime.js";
import { importDatasetContent, exportDatasetContent } from "../datasetExchange.js";
import { runDesktopStress, UserStressStop, type DesktopStressConfiguration } from './stressProcess.js';
import { FullOnlineJobSchema, InvocationOutputSchema, onlineJobScope, type FullOnlineJob } from '../../shared/online/execution.js';
import { createOnlineDebugHistory } from './debugHistory.js';
import type { createDesktopDebugHistoryStore } from '../debugHistory.js';

type LocalRun = { context: string; generation: number; projectId?: string; abort: AbortController; completion: Promise<OnlineLocalResult>; result?: OnlineLocalResult; failure?: OnlineReport; started: boolean; settled: boolean };
export function createOnlineExecutionHost(deps: { session: OnlineSession; protocolHomeDir?: string; fetch?: typeof fetch; localStore?: () => SecretStore; plugins?: PluginsRuntime; debugHistory?: () => ReturnType<typeof createDesktopDebugHistoryStore>; debugHistoryPreferences?: ReturnType<typeof createDesktopDebugHistoryStore>['getPreferences'];
  pickSuiteDirectory?: (locale:"zh-CN"|"en")=>Promise<string>;
  assertLocalOwner?: (owner: object, context: OnlineExecutionInput["context"], runId: string) => void;
  localRunLifetime?: (runId: string, retained: boolean) => void;
  saveRecovery?: import("../saveRecovery.js").SaveRecovery }) {
  const suiteExports = createSuiteExporter();
  const history = deps.debugHistory && createOnlineDebugHistory(deps.debugHistory, deps.debugHistoryPreferences);
  async function rememberDebug<T>(context: OnlineExecutionInput['context'], value: T, owner?:DebugIdentity): Promise<T> {
    const local = OnlineLocalResultSchema.safeParse(value);
    const report = local.success ? undefined : OnlineReportSchema.safeParse(value);
    const output = local.success ? local.data.output : report?.success ? report.data.output : undefined;
    if (history && output?.kind === 'debug') {
      try { await history.remember(context, output.result,owner); }
      catch {
        output.result.warnings.push('debug-history-save-failed');
        return (local.success ? local.data : report?.success ? report.data : value) as T;
      }
    }
    return value;
  }
  const saveAssetEdit = createOnlineAssetEditor(deps.fetch, deps.saveRecovery);
  const localRuns = new Map<string, LocalRun>();
  let closed = false;
  const trimHistory = () => { const terminal = [...localRuns].filter(([, run]) => run.settled); for (const [id] of terminal.slice(0, Math.max(0, terminal.length - 100))) localRuns.delete(id); };
  const contextKey = (input: OnlineExecutionInput) => JSON.stringify(input.context);
  // Versioned address adaptation only: Core's private credential scope requires UUIDs.
  const addressUuid = (purpose: string, identity: string[]) => {
    const bytes = createHash("sha256").update(JSON.stringify(["apicc-online-personal-v1", purpose, ...identity])).digest().subarray(0, 16);
    bytes[6] = (bytes[6]! & 0x0f) | 0x80; bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = bytes.toString("hex"); return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const localScope = (input: OnlineExecutionInput, projectId: string) => {
    const { ownerId, scope } = input.context;
    const serverId = new URL(input.context.serverId).href.replace(/\/$/, "");
    return { workspaceId: addressUuid("server-owner", [serverId, ownerId]), groupId: addressUuid("remote-project", [serverId, ownerId, scope.workspaceId, scope.groupId, scope.projectId]), projectId };
  };
  let localStore: SecretStore | undefined;
  const getLocalStore = () => localStore ??= deps.localStore?.() ?? createSystemSecretStore({ privateRoot: defaultCredentialPrivateRoot() });
  const privateVariables=(context:OnlineExecutionInput["context"],projectId:string)=>privateStore(deps.session).capture(remoteAddress(context,projectId));
  // Both local runners are addressed through the same status/cancel/report channel.
  const retainedMemberRuns = new Set<string>();
  const member = createMemberExecutionClient({ ...deps, localStore: getLocalStore, privateVariables,
    localRunLifetime(id, retained) {
      if (retained) retainedMemberRuns.add(id); else retainedMemberRuns.delete(id);
      deps.localRunLifetime?.(id, retained);
    },
  });

  // Stress retains its desktop process orchestration; ordinary member execution uses the shared client.
  async function runStress(input: Extract<OnlineExecutionInput,{operation:'run'}>, batch?: {
    snapshot: z.infer<typeof ExecutionSnapshotSchema>; view: z.infer<typeof ProjectExecutionAgentsSchema>;
    collect: (submission: z.infer<typeof SubmitJobSchema>) => void;
  }) {
    const binding = deps.session.captureExecution(input.context);
    const path = `workspaces/${input.context.scope.workspaceId}/projects/${input.context.scope.projectId}`;
    const assertJob = (job: z.infer<typeof OnlineJobSchema>) => {
      const scope=onlineJobScope(job);
      if(scope.workspaceId!==input.context.scope.workspaceId||scope.groupId!==input.context.scope.groupId||scope.projectId!==input.context.scope.projectId||input.location.kind==='agent'&&job.agentId!==input.location.agentId)throw new Error('online-project-scope-mismatch');
      return job;
    };
          const admittedAt = performance.now();
          if (closed) throw new Error("local-run-unavailable-no-backend-handoff");
          if (localRuns.has(input.runId)) throw new Error("run-already-started");
          const abort = new AbortController();
          let run: LocalRun | undefined; let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
          let processObservation:import('@apitern/execution/contract').StressProcessObservation|undefined;
          let deadline = input.runConfig.jobTimeoutMs === undefined ? undefined : admittedAt + input.runConfig.jobTimeoutMs;
          const checkAlive = () => { if (deadline !== undefined && performance.now() >= deadline && !abort.signal.aborted) abort.abort(new Error("job-timeout")); abort.signal.throwIfAborted(); };
          const armDeadline = () => { if (deadlineTimer) clearTimeout(deadlineTimer); if (deadline === undefined || abort.signal.aborted) return; const remaining = deadline - performance.now(); if (remaining <= 0) abort.abort(new Error("job-timeout")); else deadlineTimer = setTimeout(armDeadline, Math.min(remaining, 2147483647)); };
          // Explicit input budget already bounds admission. Authority can only refine the same origin.
          armDeadline();
          const completion = Promise.resolve().then(async () => {
          checkAlive();
          if (input.materials.projectId !== input.context.scope.projectId) throw new Error("online-project-scope-mismatch");
          const request = createExecutionRequest(binding, deps.fetch, abort.signal);
          const view = batch?.view ?? await request("GET", `${path}/execution-agents`, undefined, ProjectExecutionAgentsSchema);
          const agentId = input.location.kind === "agent" ? input.location.agentId : undefined;
          const agent = agentId ? view.agents.find(agent => agent.id === agentId) : undefined;
          if (input.location.kind === "agent" && (!agent || agent.availability !== "available" || !agent.runtime || agent.configuration.status !== "applied")) throw new Error("agent-unavailable");
          const policy = PolicyConfigSchema.parse(agent?.policy ?? view.policy);
          if (input.target.kind === 'stress' && !agent && (input.runConfig.stress?.workerCount ?? 1) > policy.maxStressWorkers) throw new Error('stress-worker-policy-exceeded');
          const effective = resolveEffectiveConfig({ policy, run: input.runConfig });
          // Client preparation is bounded here; this is not the server agent task's deadline.
          deadline = admittedAt + effective.jobTimeoutMs; armDeadline(); checkAlive();
          const snapshot = batch?.snapshot ?? await request("POST", `${path}/execution-snapshots`, { expectedVersion: input.expectedVersion }, ExecutionSnapshotSchema);
          checkAlive();
          assertAssetsScope(snapshot.assets, input.context);
          if (snapshot.createdByUserId !== binding.userId || snapshot.assets.version !== input.expectedVersion) throw new Error("fixed-input-mismatch");
          if (run && snapshot.assets.contractProjectId) run.projectId = snapshot.assets.contractProjectId;
          const identity = await readBuildIdentity();
          checkAlive();
          // Reject an unknown local host before allocating a persistent HTTP session.
          let runtimeCompatibilityId = agent?.runtime?.runtimeCompatibilityId ?? "";
          if (!agent) try { runtimeCompatibilityId = runtimeCompatibilityIdForRuntime(process.versions.node, process.versions.v8, identity.scriptApiId); } catch { throw new Error(`runtime-mismatch: Node ${process.versions.node}; V8 ${process.versions.v8}`); }
          const prepareInput = { target: input.target, environmentId: input.environmentId, requestSettings: input.runConfig.requestSettings, scriptTimeoutMs: effective.policy.scriptTimeoutMs, maxScriptTimeoutMs: policy.maxScriptTimeoutMs, evidenceLimits: { bodyBytes: policy.bodyPreviewBytes, valueBytes: policy.valuePreviewBytes, caseBytes: policy.caseEvidenceBytes, reportBytes: policy.reportBytes, workflowMetadataBytes: policy.workflowMetadataBytes },
            ...(input.target.kind === 'stress' && agent ? { stressConfig: { configuration: { ...agent.stressConfiguration, policy }, run: StressRunConfigSchema.parse(input.runConfig.stress ?? {}) } } : {}),
            ...(input.target.kind === 'stress' && !agent ? { stressRun: StressRunConfigSchema.parse(input.runConfig.stress ?? {}), stressCompileOptions: { numericMemoryBytes: policy.stressMetricMemoryBytes, evidenceMaxSamples: policy.stressEvidenceMaxSamples } } : {}),
          };
          let prepared = await prepareProjectFiles(snapshot.assets, { ...prepareInput, profile: "trusted-core-script" });
          checkAlive();
          const hasScripts = prepared.scriptRequirements.length > 0;
          if (!hasScripts) prepared = await prepareProjectFiles(snapshot.assets, { ...prepareInput, profile: "no-script" });
          checkAlive();
          if (!agent && prepared.prepared.stressPlan) {
            const schedule = prepared.prepared.stressPlan.schedule;
            if (schedule.maxVus > policy.maxStressVus || schedule.effective.maxRequestConcurrency > policy.maxStressRequestConcurrency || schedule.effective.maxRps !== null && schedule.effective.maxRps > policy.maxStressRps) throw new Error('stress-local-budget-exceeded');
          }
          if (agent) {
            if (identity.coreBuildId !== agent.runtime!.coreBuildId || identity.scriptApiId !== agent.runtime!.scriptApiId || prepared.prepared.requiredCapabilities.some(capability => !agent.runtime!.capabilities.includes(capability))) throw new Error("runtime-mismatch");
            const rejected = prepared.scriptRequirements.filter(script => !agent.scriptsAllowed || agent.scriptGrant.version === "0" || agent.scriptGrant.scope !== "project" && !agent.scriptGrant.scripts.some(grant => grant.scriptId === script.scriptId && grant.contentHash === script.contentHash));
            if (rejected.length) throw new Error(`script-admission-denied: ${rejected.map(script => `${script.scriptId}@${script.contentHash}`).join(", ")}`);
          }
          checkAlive();
            const materialsClient = createMemberMaterialsClient({ baseUrl: binding.serverId, token: binding.token, fetch: deps.fetch ?? globalThis.fetch });
            const location = { workspaceId: input.context.scope.workspaceId, groupId: input.context.scope.groupId, projectId: snapshot.assets.contractProjectId! };
            const contractScope = { workspaceId: location.workspaceId, groupId: location.groupId, projectId: location.projectId };
            const materialBinding = { serverId: binding.serverId, userId: binding.userId, scope: input.context.scope, contractScope, snapshotId: snapshot.snapshotId };
            // Request/transport credentials are selected by actual Core preparation, not by an
            // empty or overbroad renderer list. This bundle stages only declared ordinary files.
            const { materials, uploads, network: selectedNetwork } = selectRunMaterials(prepared.prepared, input.materials, policy, input.network);
            input.materials = materials;
            input.network = selectedNetwork;
            const remoteMaterials = await materialsClient.loadLocal(snapshot.snapshotId, materials, abort.signal);
            checkAlive();
            binding.assertCurrent();
            const budget = createInputBudget({ assets: snapshot.assets, materials: remoteMaterials, paths: input.materials.attachmentPaths ?? {}, network: input.network, sampleBytes: uploads.sampleBytes }, policy);
            const projectStore = createOnlineProjectSecretStore(materialBinding, async (_binding, selection) => { binding.assertCurrent(); const result = await materialsClient.loadLocal(snapshot.snapshotId, selection, abort.signal); binding.assertCurrent(); budget.remember(result.credentials); return result; });
            const store = budget.track(createOnlineLocalCredentialStore({ contractScope, projectStore, localStore: input.localOnlyRefIds.length ? getLocalStore() : projectStore, localOnlyRefIds: input.localOnlyRefIds, localScope: localScope(input, contractScope.projectId) }));
            const result = await withDeclaredInputFiles(remoteMaterials, input.materials.attachmentPaths ?? {}, { totalInputBytes: policy.totalInputBytes, minFreeDiskBytes: defaultAgentConfig.minFreeDiskBytes, sampleBytes: uploads.sampleBytes }, async files => {
              checkAlive();
              for (const path of uploads.paths) files.pathFor(path);
              for (const selected of prepared.prepared.selections) { const driver = selected.testCase?.dataDriver; if (driver && !('kind' in driver)) files.pathFor(driver.sourcePath); }
              const data = await prepareTestData(prepared.prepared.snapshot, prepared.prepared.suitePlan?.selections ?? testDataSelectionsForRequests(prepared.prepared.snapshot, prepared.prepared.selections, prepared.prepared.environmentId), { workspaceRoot: files.workspaceRoot });
              checkAlive();
              let network: PreparedNetworkRun | undefined;
              let fixedNetwork: DesktopStressConfiguration['network'];
              if (input.network) {
                const fixed = structuredClone(input.network); const mapTLS = (tls: NetworkTLSSettings | undefined) => { if (tls?.caCertificatePaths) tls.caCertificatePaths = tls.caCertificatePaths.map(path => files.pathFor(logicalNetworkPath(path))); if (tls?.clientCertificatePaths) tls.clientCertificatePaths = tls.clientCertificatePaths.map(path => files.pathFor(logicalNetworkPath(path))); };
                for (const profile of fixed.configuration.profiles) { for (const binding of profile.targetTlsBindings) mapTLS(binding.tls); if (profile.kind === "proxy") mapTLS(profile.proxyTLS); }
                network = await prepareNetworkRun({ scope: { canonicalRoot: files.workspaceRoot, project: contractScope, ...(prepared.prepared.environmentId ? { environmentId: prepared.prepared.environmentId } : {}) }, secretStore: store, store: { load: async () => ({ revision: fixed.revision, configuration: fixed.configuration }), save: async () => { throw new Error("fixed-network-read-only"); } }, selection: fixed.selection, signal: abort.signal });
                if (!agent && input.target.kind === 'stress') {
                  const values: Record<string, string> = {};
                  for (const [refId, version] of Object.entries(network.credentialVersions)) values[refId] = await store.resolve(contractScope, { id: refId, policy: 'test-auto' }, version);
                  fixedNetwork = { ...fixed, scope: contractScope, identity: network.identity, credentialVersions: { ...network.credentialVersions }, values };
                }
              }
              const credentials = await prepareRunCredentials(prepared.prepared, materialBinding, store);
              try { checkAlive(); budget.check(); } catch (error) { credentials.dispose(); throw error; }
              for (const [refId, version] of Object.entries(network?.credentialVersions ?? {})) if (credentials.versions[refId] && credentials.versions[refId] !== version) { credentials.dispose(); throw new Error('CREDENTIAL_VERSION_CONFLICT'); }
              const versions = { ...credentials.versions, ...network?.credentialVersions };
              if (agent) {
                try {
                  const fixedMaterials = { ...input.materials, credentials: Object.entries(versions).map(([refId, version]) => ({ refId, version })) };
                  const submission = SubmitJobSchema.parse({ intentId: input.runId, agentId: agent.id, snapshotId: snapshot.snapshotId, target: input.target, environmentId: input.environmentId, debugSessionId: input.debugSessionId, runConfig: input.runConfig, materials: fixedMaterials, network: input.network,
                    preparation: { scope: input.context.scope, manifestHash: snapshot.assets.manifestHash, scriptPlanDigest: prepared.scriptPlanDigest, ...(prepared.prepared.stressBinding ? { stressBinding: prepared.prepared.stressBinding } : {}), ...(hasScripts ? { scriptGrantVersion: agent.scriptGrant.version } : {}), scriptRequirements: prepared.scriptRequirements, executionProfile: hasScripts ? "trusted-core-script" : "no-script", dispatchKind: "dedicated-task", requiredCoreBuildId: identity.coreBuildId, requiredCapabilities: prepared.prepared.requiredCapabilities, runtimeCompatibilityId } });
                  binding.assertCurrent(); checkAlive();
                  if (batch) { batch.collect(submission); return; }
                  return assertJob(await request("POST", `${path}/jobs`, submission, OnlineJobSchema));
                } finally { credentials.dispose(); }
              }
              for (const [refId, version] of Object.entries(network?.credentialVersions ?? {})) if (await store.version(contractScope, { id: refId, policy: 'test-auto' }) !== version) { credentials.dispose(); throw new Error('CREDENTIAL_VERSION_CONFLICT'); }
              return withRunCredentials(credentials, async credentialBindings => {
                budget.check();
                const pluginSnapshot = await deps.plugins?.snapshot();
                binding.assertCurrent(); checkAlive();
                  const remainingMs = deadline! - performance.now(); assertStressExecutionDeadline(prepared.prepared, remainingMs);
                  const values = Object.fromEntries(Object.keys(credentialBindings.versions).map(refId => [refId, credentialBindings.resolve({ id: refId, policy: 'test-auto' })]));
                  const { stressConfig: _agentConfig, ...fixedPrepare } = prepareInput;
                  if (run) run.started = true;
                  return runDesktopStress({ protocolVersion: 1, identity: { context: input.context, runId: input.runId, snapshotId: snapshot.snapshotId, manifestHash: snapshot.assets.manifestHash, coreBuildId: identity.coreBuildId, scriptApiId: identity.scriptApiId, runtimeCompatibilityId, scriptPlanDigest: prepared.scriptPlanDigest }, assets: snapshot.assets, prepare: { ...fixedPrepare, profile: prepared.prepared.profile }, deadlineAt: Date.now() + remainingMs, cancelGraceMs: policy.cancelGraceMs, workspaceRoot: files.workspaceRoot, preparedTestData: data, privateVariables:applicablePrivateVariables(prepared.prepared.snapshot.project,privateVariables(input.context,contractScope.projectId),prepared.prepared.environmentId), credentials: { scope: contractScope, versions: { ...credentialBindings.versions }, values }, ...(fixedNetwork ? { network: fixedNetwork } : {}), ...(pluginSnapshot ? { pluginSnapshot } : {}) }, abort.signal,value=>{processObservation=value;});
              });
            });
            // A user stop can return a final, partial report during the child's
            // grace period. The IPC channel already checked the outer run ID.
            // Deadlines, owner shutdown and unverified output remain failures.
            if (!closed && !agent && abort.signal.reason instanceof UserStressStop) {
              const stopped = InvocationOutputSchema.safeParse(result);
              if (!stopped.success || stopped.data.kind !== "stress" || stopped.data.result.verdict.status !== "aborted"
                || stopped.data.result.projectId !== prepared.prepared.snapshot.project.id
                || stopped.data.result.definitionRevision !== prepared.prepared.snapshot.definitionRevision) checkAlive();
            } else checkAlive();
            if (agent) return result as z.infer<typeof OnlineJobSchema>;
            const workerCount = prepared.prepared.stressRunConfig?.workerCount;
            return OnlineLocalResultSchema.parse({ ...(Object.keys(input.materials.attachmentPaths ?? {}).length ? { attachmentPaths: input.materials.attachmentPaths } : {}), location: { kind: "local" }, runId: input.runId, snapshotId: snapshot.snapshotId, manifestHash: snapshot.assets.manifestHash, runtimeCompatibilityId, scriptTimeoutMs: effective.policy.scriptTimeoutMs, ...(workerCount ? { localStress: { workerCount, processBudget: workerCount === 1 ? 1 : workerCount + 1, runtime: { coreBuildId: identity.coreBuildId, scriptApiId: identity.scriptApiId, nodeVersion: process.versions.node, v8Version: process.versions.v8, runtimeCompatibilityId },...(processObservation?{processObservation}:{}) } } : {}), output: JSON.parse(JSON.stringify(result)) });
          }).then(result => { if (run) run.result = OnlineLocalResultSchema.parse(result); return result; }, error => {
            if (run) {
              const rawCode = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : error instanceof Error ? error.message.split(":", 1)[0]! : "";
              const reasonCode = /^[a-z][a-z0-9_-]{0,95}$/.test(rawCode) ? rawCode : run.started ? "local-execution-failed" : "local-preparation-failed";
              run.failure = OnlineReportSchema.parse({ executionId: input.runId, verdict: abort.signal.reason instanceof Error && abort.signal.reason.message === "local-run-cancelled" ? "cancelled" : reasonCode === "job-timeout" ? "timed-out" : "failed", executionFact: run.started ? "uncertain" : "not-started", reasonCode,...(processObservation?{processObservation}:{}) });
            }
            throw error;
          }).finally(() => { if (deadlineTimer) clearTimeout(deadlineTimer); if (run) { run.settled = true; trimHistory(); } });
          // Register before the microtask can enter its first asynchronous admission operation.
          if (input.location.kind === "local") { run = { context: contextKey(input), generation: binding.generation, abort, completion: completion as Promise<OnlineLocalResult>, started: false, settled: false }; localRuns.set(input.runId, run); }
          // A finished process still owns a real receipt after sign-out. Fence
          // delivery to the old caller separately from recording that result.
          return completion.finally(() => binding.assertCurrent());
  }
  return {
    hasActiveLocalStress: () => Array.from(localRuns.values()).some(run => !run.settled),
    clearSuiteExports: suiteExports.clearOwner,
    async close() { closed = true; await member.close(); for (const run of localRuns.values()) run.abort.abort(new Error("local-run-cancelled")); await Promise.allSettled([...localRuns.values()].map(run => run.completion)); localRuns.clear(); },
    async handle(raw: OnlineExecutionInput, trusted: { signal?: AbortSignal; preparationStatus?:boolean; owner?: object } = {}): Promise<unknown> {
      // Material/identity checks deliberately precede any request to the server.
      const binding = deps.session.captureExecution(raw.context);
      if (raw.operation === "run" && raw.location.kind === "agent" && raw.localOnlyRefIds.length) throw new Error("local-material-required");
      const input = OnlineExecutionInputSchema.parse(raw);
      const request = createExecutionRequest(binding, deps.fetch);
      const path = `workspaces/${input.context.scope.workspaceId}/projects/${input.context.scope.projectId}`;
      const assertLocalOwner = (runId: string) => {
        binding.assertCurrent();
        if (closed || !trusted.owner || !deps.assertLocalOwner) throw Error("suite-export-unavailable");
        deps.assertLocalOwner(trusted.owner, input.context, runId);
      };
      const historyRevision = async () => {
        const access = await request("GET", path + "/access", undefined, ProjectCollaborationAccessSchema).catch(error => {
          // Unknown server error codes lose their status across the IPC boundary.
          if (error instanceof OnlineApiError && [401, 403].includes(error.status)) throw Error("forbidden");
          throw error;
        });
        if (!access.accountEnabled || !access.member || !access.capabilities.includes("history.read")) throw Error("forbidden");
        return [access.accessRevision, access.membershipEpoch].join("/");
      };
      const projectAgents = () => request("GET", `${path}/execution-agents`, undefined, ProjectExecutionAgentsSchema);
      const memberMaterials = () => createMemberMaterialsClient({ baseUrl: binding.serverId, token: binding.token, fetch: deps.fetch ?? globalThis.fetch });
      async function materialResponse<T>(pending: Promise<T>): Promise<T> {
        // Electron forwards the error message but can drop extra properties such as the server code.
        const result = await pending.catch(error => {
          binding.assertCurrent();
          throw adaptMemberExecutionError(error);
        });
        binding.assertCurrent();
        return result;
      }
      const assertJob = (job: z.infer<typeof FullOnlineJobSchema>) => {
        if (job.task.scope.workspaceId !== input.context.scope.workspaceId || job.task.scope.groupId !== input.context.scope.groupId || job.task.scope.projectId !== input.context.scope.projectId || ("location" in input && input.location.kind === "agent" && job.agentId !== input.location.agentId)) throw new Error("online-project-scope-mismatch");
        return job;
      };
      switch (input.operation) {
        case "finishSuiteExport": {
          if (!trusted.owner) throw Error("suite-export-unavailable");
          return suiteExports.finish(trusted.owner,input.context,input.ticket,input.save);
        }
        case "prepareSuiteExport": {
          const { source, context }=input;
          const choose = deps.pickSuiteDirectory;
          if (!trusted.owner || !choose) throw Error("suite-export-unavailable");
          let revision:string|undefined;
          return suiteExports.prepare(trusted.owner,context,source,{
            choose:()=>choose(input.locale ?? "zh-CN"),
            assertCurrent() {
              binding.assertCurrent();
              if (closed) throw Error("suite-export-unavailable");
              if (source.location.kind==="local") assertLocalOwner(source.runId);
            },
            async check(){
              const current=await historyRevision();
              if (revision!==undefined && current!==revision) throw Error("suite-export-unavailable");
              revision=current;
            },
            async read(){
              const signal=AbortSignal.timeout(30000);
              let task:FullOnlineJob["task"]|undefined;
              if ("executionId" in source) {
                const job=await member.status(context,source.location,source.runId,signal);
                if (!("task" in job)) throw Error("forbidden");
                if (job.jobId!==source.runId || job.executionId!==source.executionId
                    || job.jobId!==job.task.jobId || job.executionId!==job.task.executionId
                    || job.task.contractProjectId!==source.projectId || job.task.target.kind!=="suite"
                    || job.task.target.suiteId!==source.suiteId) throw Error("suite-export-unavailable");
                if (job.reportState!=="archived") throw Error("job_not_found");
                task=job.task;
              } else {
                // Unlike an agent history read, the local receipt never goes to the server.
                const assets=await request("GET",path+"/assets",undefined,ProjectAssetsSchema);
                assertAssetsScope(assets,context);
                if (assets.contractProjectId!==source.projectId) throw Error("suite-export-unavailable");
              }
              const receipt=await member.report(context,source.location,source.runId,signal);
              if ("executionId" in source ? !("executionId" in receipt) || receipt.executionId!==source.executionId
                : !("runId" in receipt) || receipt.runId!==source.runId) throw Error("suite-export-unavailable");
              if (receipt.output?.kind!=="suite" || task && !suiteTaskMatches(receipt.output.result,task)) throw Error("suite-export-unavailable");
              return receipt.output.result;
            },
          });
        }
        case 'debugHistoryList': case 'debugHistoryGet': {
          if (!history) throw new Error('online-debug-history-unavailable');
          const assets = await request('GET', `${path}/assets`, undefined, ProjectAssetsSchema);
          assertAssetsScope(assets, input.context);
          if (input.locator.projectId !== assets.contractProjectId || input.locator.workspaceId !== input.context.scope.workspaceId
            || input.locator.groupId !== input.context.scope.groupId) throw new Error('online-project-scope-mismatch');
          const value = input.operation === 'debugHistoryList' ? await history.list(input.context, input.locator, input.offset)
            : await history.read(input.context, input.locator, input.historyId);
          binding.assertCurrent();
          return value;
        }
        case "saveAssetEdit":
          return saveAssetEdit(input, binding, path);
        case "assets": {
          try {
            const view = await member.assets(input.context, trusted.signal ?? new AbortController().signal);
            return isBlankOnlineProject(view.assets) ? { ...view, problems: [] } : view;
          } catch (error) {
            if (error instanceof ExecutionHttpError && error.status === 401) throw new Error("online-not-signed-in");
            if (error instanceof ExecutionHttpError && [403, 404, 410].includes(error.status)) {
              binding.invalidateTree();
              throw new Error(error.status === 403 ? "online-project-access-lost" : "online-project-gone");
            }
            throw error;
          }
        }
        case "directoryWrite": {
          const fetchView = async () => readOnlineProject(await request("GET", `${path}/assets`, undefined, ProjectAssetsSchema), input.context);
          const before = await fetchView();
          if (input.verifyOnly) {
            const recovered = recoverOnlineDirectoryWrite(before, input);
            if (!recovered) return { status: "unknown", view: before };
            binding.invalidateTree();
            return recovered;
          }
          const prepared = prepareOnlineDirectoryWrite(before, input);
          if ("status" in prepared) {
            if (prepared.status === "saved" || prepared.status === "version-conflict") binding.invalidateTree();
            return prepared;
          }
          const delta = onlineDirectoryDelta(prepared.project, before);
          if (!delta.changes.length && !delta.deletes.length) return { status: "saved", view: before, path: prepared.path, recovered: false };
          try {
            const raw = await request("PUT", `${path}/assets`, delta, ProjectAssetsSchema);
            binding.invalidateTree();
            const view = await readOnlineProject(raw, input.context);
            if (!recoverOnlineDirectoryWrite(view, input)) throw new Error("online-write-receipt-unconfirmed");
            return { status: "saved", view, path: prepared.path, recovered: false };
          } catch (error) {
            if (error instanceof OnlineApiError && error.status >= 400 && error.status < 500 && error.status !== 409) throw error;
            binding.invalidateTree();
            try {
              const view = await fetchView();
              const recovered = recoverOnlineDirectoryWrite(view, input);
              if (recovered) return recovered;
              if (error instanceof OnlineApiError && error.status === 409) return { status: "version-conflict", view };
              return { status: "unknown", view };
            } catch {
              return { status: "unknown" };
            }
          }
        }
        case "save": {
          const current = await request("GET", `${path}/assets`, undefined, ProjectAssetsSchema); assertAssetsScope(current, input.context);
          if (current.format !== "contract-files-v1" || current.contractProjectId !== input.delta.contractProjectId) throw new Error("legacy-format-read-only");
          const stored = await request("PUT", `${path}/assets`, input.delta, ProjectAssetsSchema);
          binding.invalidateTree();
          return readOnlineProject(stored, input.context);
        }
        case "saveProject": {
          const current = await request("GET", `${path}/assets`, undefined, ProjectAssetsSchema); assertAssetsScope(current, input.context);
          if (current.version !== input.expectedVersion) throw new Error("version_conflict");
          // Compare both definitions after decoding. Unchanged YAML may contain comments or custom formatting.
          // Initializing a blank project remains exclusive to directoryWrite and publish.
          const before = input.directoryOnly ? await readOnlineProject(current, input.context) : undefined;
          if (before && !before.project) throw new Error("legacy-format-read-only");
          const delta = before ? onlineDirectoryDelta(input.project, before) : onlineProjectDelta(input.project, current);
          if (before) {
            binding.assertCurrent();
            if (!delta.changes.length && !delta.deletes.length) return before;
          }
          if (history && delta.deletes.length) {
            await history.noteMoves(input.context, input.project.id, delta.deletes, delta.changes.map(file=>file.path));
            binding.assertCurrent();
          }
          const stored = await request("PUT", `${path}/assets`, delta, ProjectAssetsSchema);
          binding.invalidateTree();
          return readOnlineProject(stored, input.context);
        }
        case "publish": {
          const current = await request("GET", `${path}/assets`, undefined, ProjectAssetsSchema); assertAssetsScope(current, input.context);
          if (current.files.length || current.format !== null || current.version !== "0") throw new Error("publish-requires-empty-project");
          const delta = { format: "contract-files-v1", contractProjectId: input.project.id, expectedVersion: "0", changes: [...encodeContractProjectFiles(input.project).files].map(([path, content]) => ({ path, content })), deletes: [] };
          const stored = await request("PUT", `${path}/assets`, delta, ProjectAssetsSchema);
          binding.invalidateTree();
          return readOnlineProject(stored, input.context);
        }
        case "publishNew": {
          // Creating a new entity is explicit; the existing project's files are never a target.
          await request("GET", `${path}/assets`, undefined, ProjectAssetsSchema);
          const created = await request("POST", `workspaces/${input.context.scope.workspaceId}/projects`, { groupId: input.context.scope.groupId, name: input.name }, z.object({ id: z.string().regex(/^[1-9]\d*$/), groupId: z.string(), name: z.string(), createdAt: z.string() }).strict());
          binding.invalidateTree();
          const scope = { ...input.context.scope, groupId: created.groupId, projectId: created.id };
          const targetPath = `workspaces/${scope.workspaceId}/projects/${scope.projectId}/assets`;
          const empty = await request("GET", targetPath, undefined, ProjectAssetsSchema);
          assertAssetsScope(empty, { ...input.context, scope });
          if (empty.files.length || empty.format !== null || empty.version !== "0") throw new Error(`publish-requires-empty-project: ${created.id}`);
          const delta = { format: "contract-files-v1", contractProjectId: input.project.id, expectedVersion: "0", changes: [...encodeContractProjectFiles(input.project).files].map(([path, content]) => ({ path, content })), deletes: [] };
          try {
            const stored = await request("PUT", targetPath, delta, ProjectAssetsSchema);
            binding.invalidateTree();
            return { scope, view: await readOnlineProject(stored, { ...input.context, scope }) };
          }
          catch (error) { throw new Error(`publish-created-project-save-failed: ${created.id}; ${error instanceof Error ? error.message : "execution-request-failed"}`); }
        }
        case "agents": return projectAgents();
        case "datasetImport": case "datasetExport": {
          const view = await readOnlineProject(await request("GET", `${path}/assets`, undefined, ProjectAssetsSchema), input.context);
          if (!view.project) throw new Error("legacy-format-read-only");
          if (input.operation === "datasetImport") return importDatasetContent(input.content, input.format);
          if (view.assets.version !== input.expectedVersion) throw new Error("version_conflict");
          const dataset = view.project.datasets?.find(dataset => dataset.id === input.datasetId);
          if (!dataset) throw new Error("dataset-not-found");
          return exportDatasetContent(dataset, input.format);
        }
        case "jobAttachmentPaths": {
          const rows = await request("GET", path + "/attachment-uses?jobId=" + input.jobId, undefined, AttachmentUsesSchema);
          return { jobId:input.jobId, attachmentPaths:rows.find(item => item.kind === "job" && item.id === input.jobId)?.attachmentPaths ?? {} };
        }
        case "materials": {
          const { capabilities } = await request("GET", path + "/access", undefined, ProjectCollaborationAccessSchema);
          if (!capabilities.includes("material.read")) return { capabilities, credentials: [], attachments: [] };
          const client = memberMaterials(); const signal = new AbortController().signal;
          const credentials = await materialResponse(client.listCredentials(input.context.scope, signal));
          const attachments = await materialResponse(client.listAttachments(input.context.scope, signal));
          const defaults = await request("GET", path + "/attachment-bindings", undefined, AttachmentBindingsSchema);
          const uses = input.withUsage && capabilities.includes("history.read")
            ? await request("GET", path + "/attachment-uses", undefined, AttachmentUsesSchema) : undefined;
          return { capabilities, credentials, attachments, defaults, uses };
        }
        case "attachmentRemove":
          await materialResponse(memberMaterials().removeAttachment(input.context.scope, input.refId, input.expectedVersion, new AbortController().signal));
          return { ok: true };
        case "saveAttachmentBindings":
          return request("PUT", path + "/attachment-bindings", { expectedVersion: input.expectedVersion, attachmentPaths: input.attachmentPaths }, AttachmentBindingsSchema);
        case "attachmentUpload":
          return materialResponse(memberMaterials().putAttachment(input.context.scope, input.attachment, new AbortController().signal));
        case "credential": {
          const assets = await request("GET", `${path}/assets`, undefined, ProjectAssetsSchema); assertAssetsScope(assets, input.context);
          if (assets.contractProjectId !== input.contractProjectId || assets.format !== "contract-files-v1") throw new Error("online-project-scope-mismatch");
          if (input.ref.policy !== "test-auto") throw new Error("CREDENTIAL_POLICY_UNSUPPORTED");
          if (input.storage === "local") {
            const store = getLocalStore(); const scope = localScope(input, input.contractProjectId);
            if (input.action === "status") { const status = await store.status(scope, input.ref); binding.assertCurrent(); return { ok: true, status }; }
            if (input.action === "put") { if (input.value === undefined) throw new Error("credential-value-required"); await store.put(scope, input.ref, input.value); }
            else await store.remove(scope, input.ref);
          } else {
            const client = memberMaterials(); const signal = new AbortController().signal;
            if (input.action === "status") {
              const metadata = (await materialResponse(client.listCredentials(input.context.scope, signal))).find(ref => ref.refId === input.ref.id);
              return { ok: true, status: metadata?.status ?? "missing", version: metadata?.version ?? "0" };
            }
            // A write must carry the revision the operator reviewed, including zero for create-only.
            const { expectedVersion } = input;
            if (!expectedVersion || input.action === "remove" && expectedVersion === "0") throw new Error("credential-version-required");
            try {
              if (input.action === "put") {
                if (input.value === undefined) throw new Error("credential-value-required");
                await materialResponse(client.putCredential(input.context.scope, input.ref.id, { expectedVersion, value: input.value }, signal));
              } else await materialResponse(client.removeCredential(input.context.scope, input.ref.id, expectedVersion, signal));
            } catch (error) {
              if (!(error instanceof OnlineApiError) || error.code !== "credential_version_conflict") throw error;
              return { ok: false, error: { code: "CREDENTIAL_VERSION_CONFLICT", refId: input.ref.id, message: error.code } };
            }
          }
          binding.assertCurrent(); return { ok: true };
        }
        case "findIntent": {
          const job = await member.findIntent(input.context, input.intentId, trusted.signal ?? new AbortController().signal);
          binding.assertCurrent();
          if (job && job.agentId !== input.agentId) throw new Error("online-project-scope-mismatch");
          return job ? [job] : [];
        }
        case "list": return (await request("GET", `${path}/jobs?limit=${input.limit}${input.beforeJobId ? `&beforeJobId=${input.beforeJobId}` : ""}`, undefined, z.array(FullOnlineJobSchema))).map(assertJob);
        case "status": case "cancel": case "report": {
          const signal = trusted.signal ?? new AbortController().signal;
          if(input.location.kind==='local'&&localRuns.has(input.runId)) {
            const run=localRuns.get(input.runId)!;
            if(run.context!==contextKey(input))throw new Error('local-run-unavailable-no-backend-handoff');
            // The same server/account may have lost project or history access
            // while locked. Never project an old run onto a replaced project.
            const recheck = run.generation !== binding.generation;
            if (recheck && input.operation === "cancel" && !run.settled) {
              await recheckLocalExecutionAccess(binding,input.context,run.projectId,signal,deps.fetch,true);
              binding.assertCurrent();
            }
            if(input.operation==='cancel'&&!run.settled)run.abort.abort(new UserStressStop());
            const receipt = run.result ?? run.failure ?? run.completion.catch(() => run.failure!);
            const deliver = async (value: OnlineLocalResult | OnlineReport) => {
              signal.throwIfAborted();
              binding.assertCurrent();
              if (recheck) await recheckLocalExecutionAccess(binding,input.context,run.projectId,signal,deps.fetch);
              signal.throwIfAborted();
              binding.assertCurrent();
              return value;
            };
            if (input.operation === 'report' && trusted.signal) {
              signal.throwIfAborted(); let detach = () => {};
              try {
                return await Promise.race([Promise.resolve(receipt).then(deliver), new Promise<never>((_resolve, reject) => {
                  const cancelRead = () => reject(signal.reason); detach = () => signal.removeEventListener('abort', cancelRead);
                  signal.addEventListener('abort', cancelRead, { once: true }); if (signal.aborted) cancelRead();
                })]);
              } finally { detach(); }
            }
            return deliver(await receipt);
          }
          // Legacy local status waits for its original result; the member API exposes nonblocking status.
          if (input.operation === "status" && input.location.kind === "agent")
            return member.status(input.context,input.location,input.runId,signal);
          const value = input.operation === "cancel"
            ? await member.cancel(input.context,input.location,input.runId,signal, { retainAbortedDebug: input.location.kind === "local" })
            : await member.report(input.context,input.location,input.runId,signal);
          // The member client's local cache has no live server authorization.
          // Inspect the actual payload, including terminal cancel/status replies.
          const output = "output" in value && value.output;
          if (input.location.kind === "local" && output && (output.kind === "suite" || output.kind === "failure" && output.targetKind === "suite")) {
            const runId = input.runId;
            assertLocalOwner(runId);
            const revision = await historyRevision();
            assertLocalOwner(runId);
            const assets = await request("GET", path + "/assets", undefined, ProjectAssetsSchema);
            assertAssetsScope(assets, input.context);
            const projectId = output.result.suite?.projectId ?? output.result.projectId;
            if (!projectId || assets.contractProjectId !== projectId || output.result.projectId && output.result.projectId !== projectId)
              throw Error("run-record-unavailable");
            if (await historyRevision() !== revision) throw Error("forbidden");
            signal.throwIfAborted();
            assertLocalOwner(runId);
            return value;
          }
          return input.operation === "cancel" ? value : rememberDebug(input.context, value);
        }
        case "stressBatch": {
          const jobs=await request("GET","jobs/"+input.jobId+"/stress-batch",undefined,z.array(FullOnlineJobSchema).max(8));
          if(!jobs.some(job=>job.jobId===input.jobId)) throw new Error("fixed-input-mismatch");
          return jobs.map(assertJob);
        }
        case "run": {
          if (input.location.kind === "local" &&
              (localRuns.has(input.runId) || (input.target.kind === "stress" && retainedMemberRuns.has(input.runId))))
            throw new Error("run-already-started");
          const attachmentRefusal = (error: unknown) => {
            if (trusted.preparationStatus && error instanceof AttachmentPreparationError)
              return { kind: "not-submitted", reason: "attachment-unavailable", paths: error.paths };
            throw error;
          };
          if (input.target.kind==="stress" && input.target.plan.partition) throw new Error("fleet-incompatible");
          if (input.peerAgentIds) {
            if (input.location.kind!=="agent" || input.target.kind!=="stress" || input.runConfig.stress?.trial ||
                !input.runConfig.stress?.confirmedTargetOrigins.length) throw new Error("fleet-incompatible");
            const ids=[input.location.agentId,...input.peerAgentIds];
            const view=await projectAgents();
            const snapshot=await request("POST",path+"/execution-snapshots",{expectedVersion:input.expectedVersion},ExecutionSnapshotSchema);
            const {project}=await readOnlineProject(snapshot.assets,input.context);
            if (!project) throw new Error("online-project-unavailable");
            const plans=prepareFleet(project,view,ids,input.target.plan,input.runId,input.runConfig.stress.workerCount);
            if (input.fleetApproval!==fleetApproval(view,ids,plans,input.runConfig.stress.workerCount))
              throw new Error("stress-confirmation-required");
            const submissions:z.infer<typeof SubmitJobSchema>[]=[];
            // Seal materials, capabilities, target origins and snapshot for every peer before submitting any task.
            for (const [index,plan] of plans.entries()){
              binding.assertCurrent();
              try { await runStress({...input, location:{kind:"agent",agentId:ids[index]!},target:{kind:"stress",plan}},{
                snapshot,view,collect: job=>submissions.push({...job,intentId:index ? input.runId+"-"+index : input.runId})
              }); } catch (error) { return attachmentRefusal(error); }
            }
            binding.assertCurrent();
            if (submissions.length!==ids.length) throw new Error("fixed-input-mismatch");
            const jobs=await request("POST",path+"/stress-batches",submissions,z.array(OnlineJobSchema).length(ids.length));
            for (const [index,job] of jobs.entries()) {
              const scope=onlineJobScope(job);
              if (scope.workspaceId!==input.context.scope.workspaceId || scope.projectId!==input.context.scope.projectId
                || scope.groupId!==input.context.scope.groupId || job.agentId!==ids[index]) throw new Error("fixed-input-mismatch");
            }
            return jobs;
          }
          if(input.target.kind==='stress')return runStress(input).catch(attachmentRefusal);
          const { operation: _operation, ...memberInput } = input;
          const signal = new AbortController().signal;
          try {
          let prepared;
          try { prepared=await member.prepare({...memberInput,target:input.target},signal); }
          catch(error){
            // Only a failure before start is a verified refusal. Preserve uncertainty once dispatch is possible.
            if (error instanceof AttachmentPreparationError) return attachmentRefusal(error);
            const text=error instanceof ExecutionHttpError ? error.code : error instanceof Error ? error.message : "";
            const reason=text==="runtime-mismatch"&&input.location.kind==="agent"?"agent-incompatible":
              text?.startsWith("runtime-mismatch:")?"runtime-mismatch":
              text?.startsWith("script-admission-denied")?"script-admission-denied":
              text==="Declared input file is unavailable"||text==="Undeclared or duplicate attachment"?"attachment-unavailable":
              /credential|secret-unavailable/i.test(text??"")?"credential-unavailable":text;
            const refused=PreparationRefusalSchema.safeParse({kind:"not-submitted",reason});
            if(trusted.preparationStatus)return refused.success ? refused.data : {kind:"not-submitted",reason:"preparation-failed"};
            throw error;
          }
          const started = await member.start(prepared,input.runId,signal);
          if(input.location.kind==='agent')return started.job!;
          const result = await member.report(input.context,input.location,input.runId,signal);
          if(!('output' in result))throw new Error(result.reasonCode??'local-execution-failed');
          return rememberDebug(input.context, result, input.target.kind==="debug" && "locator" in input.target.invocation ? input.target.invocation.locator : undefined);
          } catch (error) {
            if (error instanceof AttachmentPreparationError) return attachmentRefusal(error);
            throw adaptMemberExecutionError(error);
          }
        }
      }
    },
  };
}
