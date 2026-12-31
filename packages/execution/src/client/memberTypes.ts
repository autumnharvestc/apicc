import { z } from "zod";
import { AttachmentPathsSchema } from "../contract/materials.js";
import { ContractProjectSchema, JsonValueSchema, DebugResultSchema, DebugOutcomeSchema, StressReportV2Schema } from "@apitern/core/schema";
import type { SecretStore, UserPluginHost } from "@apitern/core";
import { EntityIdSchema, ServerProjectScopeSchema, TaskTargetSchema, RunConfigSchema, CandidateMaterialSelectionSchema, FixedNetworkInputSchema, ConfigVersionSchema, ProjectAssetsSchema, TaskEnvelopeV1Schema, StressExecutionMetadataSchema, RuntimeRegistrationSchema, StressProcessObservationSchema, StressCapacityWaitSchema, processObservationFitsBudget } from "../contract/index.js";
import type { InvocationOutput } from "../host/invoke.js";
export const OnlineExecutionContextSchema = z.object({ serverId: z.string().url(), ownerId: EntityIdSchema, scope: ServerProjectScopeSchema }).strict();
export type OnlineExecutionContext = z.infer<typeof OnlineExecutionContextSchema>;
export const ExecutionLocationSchema = z.discriminatedUnion("kind", [z.object({ kind: z.literal("local") }).strict(), z.object({ kind: z.literal("agent"), agentId: EntityIdSchema }).strict()]);
export type ExecutionLocation = z.infer<typeof ExecutionLocationSchema>;
export const OnlineProjectViewSchema = z.object({ assets: ProjectAssetsSchema, project: ContractProjectSchema.nullable(), problems: z.array(z.string()) }).strict();
export type OnlineProjectView = z.infer<typeof OnlineProjectViewSchema>;
export const FullOnlineJobSchema = z.object({ jobId: EntityIdSchema, executionId: EntityIdSchema, agentId: EntityIdSchema,
  state: z.enum(["queued", "preparing", "running", "ended"]), cancelState: z.enum(["none", "requested", "confirmed"]),
  executionReleased: z.boolean(), reportState: z.enum(["none", "pending", "archived", "expired"]), task: TaskEnvelopeV1Schema,
  reportKind: z.enum(['stress', 'stress-failure', 'stress-fault']).optional(),
  stressTrial: z.literal(true).optional(), stressMetadata: StressExecutionMetadataSchema.optional(), capacityWaitReason: z.string().min(1).max(512).optional(),capacityWait:StressCapacityWaitSchema.optional(),
  canCancel: z.boolean().optional(), scriptTimeoutMs: z.number().int().positive().safe().optional(),
  summary: z.record(z.string(), JsonValueSchema).optional(), progress: z.record(z.string(), JsonValueSchema).optional(),
}).strict();
export type FullOnlineJob = z.infer<typeof FullOnlineJobSchema>;
export const MinimalOnlineJobSchema = z.object({
  jobId: EntityIdSchema, executionId: EntityIdSchema, agentId: EntityIdSchema,
  state: z.enum(["queued", "preparing", "running", "ended"]), cancelState: z.enum(["none", "requested", "confirmed"]),
  executionReleased: z.boolean(), canCancel: z.boolean(), view: z.literal('active-status'), scope: ServerProjectScopeSchema,
}).strict();
export const OnlineJobSchema = z.union([FullOnlineJobSchema, MinimalOnlineJobSchema]);
export type OnlineJob = z.infer<typeof OnlineJobSchema>;
export function isFullOnlineJob(job: OnlineJob): job is FullOnlineJob { return 'task' in job; }
export function onlineJobScope(job: OnlineJob) { return isFullOnlineJob(job) ? job.task.scope : job.scope; }
// Validate the structures consumed by the viewers, without reproducing Core execution logic.
// Unknown JSON metadata remains intact for compatible historical results.
const count = z.number().int().nonnegative().safe();
const pathSegment = z.object({ workflowId: z.string(), nodeId: z.string().optional(), branchId: z.string().optional(), iteration: count.optional(), handler: z.enum(['onError', 'finally']).optional() }).passthrough();
const identity = { invocationId: z.string().optional(), parentInvocationId: z.string().optional(), invocationPath: z.array(pathSegment).optional(), nodeVisitId: z.string().optional(), attempt: count.optional() };
const outcome = z.object({ ...identity, apiId: z.string(), apiName: z.string(), caseId: z.string(), caseName: z.string(), passed: z.boolean(), skipped: z.boolean().optional(), durationMs: z.number().finite().nonnegative(), assertions: z.array(z.object({ pass: z.boolean(), message: z.string() }).passthrough()), error: z.string().optional(), evidence: DebugOutcomeSchema.shape.evidence }).passthrough();
const totals = { total: count, passed: count, failed: count, skipped: count.optional() };
const requestFacts = z.object({ requestStarted: count, requestCompleted: count, httpExchanges: count }).passthrough();
const failure = z.object({ code: z.string(), cause: z.string(), message: z.string() }).passthrough();
const trace = z.object({ events: z.array(z.object({ ...identity, type: z.string(), state: z.string().optional(), cause: z.string().optional(), code: z.string().optional(), message: z.string().optional(), iteration: count.optional(), attempt: count.optional(), childInvocation: z.object(identity).passthrough().optional() }).passthrough()), totalEvents: count, truncated: z.boolean() }).passthrough();
const entry = z.object({ entryId: z.string(), status: z.enum(['passed', 'failed', 'skipped', 'aborted']), error: z.string().optional() }).passthrough();
const runResult = z.object({ ...totals, collectionId: z.string(), collectionName: z.string(), startedAt: z.string(), finishedAt: z.string(), cases: z.array(outcome), warnings: z.array(z.string()).optional(), requestFacts: requestFacts.optional(), reportFailure: z.boolean().optional(),
  workflowUnits: z.array(z.object({ entryId: z.string(), workflowId: z.string(), verdict: z.enum(['passed', 'failed', 'skipped', 'aborted']), error: z.string().optional() }).passthrough()).optional(),
  reportingUnits: z.object({ ...totals, skipped: count, entryDiagnostics: count }).passthrough().optional(),
  suite: z.object({ ...totals, verdict: z.enum(['passed', 'failed', 'aborted']), entries: z.array(entry).optional() }).passthrough().optional(),
  workflow: z.object({ ...totals, verdict: z.enum(['passed', 'failed', 'aborted']).optional(), entries: z.array(entry) }).passthrough().optional(),
}).passthrough();
const workflowResult: z.ZodType = z.lazy(() => z.object({ ...identity, ...totals, environmentName: z.string().optional(), definitionRevision: z.string().optional(), workflowId: z.string(), workflowName: z.string(), status: z.string(), startedAt: z.string(), finishedAt: z.string(), verdict: z.enum(['passed', 'failed', 'aborted']).optional(), warnings: z.array(z.string()), requestFacts: requestFacts.optional(), trace: trace.optional(), report: runResult.optional(),
  nodeResults: z.array(z.object({ ...identity, nodeId: z.string(), kind: z.string(), state: z.enum(['passed', 'failed', 'skipped', 'noop']), label: z.string().optional(), error: z.string().optional(), outcomes: z.array(outcome).optional(), outcome: outcome.optional(), primaryError: failure.optional(), recoveredError: failure.optional(), secondaryErrors: z.array(failure).optional(),
    durationMs: z.number().finite().nonnegative().optional(),
    facts: z.object({
      matched: z.boolean().optional(), op: z.string().optional(), field: z.string().optional(),
      left: z.string().optional(), right: z.string().optional(), nextId: z.string().optional(), delayMs: z.number().nonnegative().optional(),
      references: z.array(z.string()).max(32).optional(),
      assignments: z.array(z.object({ name: z.string(), value: z.string() }).strict()).max(16).optional(),
    }).strict().optional(),
    attempts: z.array(z.object({ attempt: count, state: z.enum(['passed', 'failed']), error: failure.optional() }).passthrough()).optional(),
    branches: z.array(z.object({ ...identity, branchId: z.string(), state: z.string(), winner: z.boolean() }).passthrough()).optional(),
    policyEvents: z.array(z.object({ type: z.string(), cause: z.string().optional() }).passthrough()).optional(),
    childInvocations: z.array(workflowResult).optional(), policyInvocations: z.array(z.object({ role: z.enum(['onError', 'finally']), result: workflowResult }).passthrough()).optional(),
  }).passthrough()),
}).passthrough());
export const InvocationOutputSchema = z.custom<InvocationOutput>(value => {
  if (!JsonValueSchema.safeParse(value).success) return false;
  if (value && typeof value === 'object' && 'kind' in value) {
    if (value.kind === 'stress') return 'result' in value && StressReportV2Schema.safeParse(value.result).success;
    if (value.kind === 'stress-failure') return z.object({ kind: z.literal('stress-failure'), error: z.string(), started: z.boolean(), requests: z.object({ started: count, completed: count }).strict() }).strict().safeParse(value).success;
  }
  if (!value || typeof value !== "object" || !("kind" in value) || !("result" in value) || !value.result || typeof value.result !== "object") return false;
  const result = value.result as Record<string, unknown>;
  if (value.kind === "debug") return DebugResultSchema.safeParse(result).success;
  if (value.kind === "workflow") return workflowResult.safeParse(result).success;
  return (value.kind === "suite" || value.kind === "failure" && 'error' in value && typeof value.error === 'string' && 'targetKind' in value && ['debug', 'suite', 'workflow'].includes(String(value.targetKind))) && runResult.safeParse(result).success;
}, { message: 'invalid-core-output' });
export const OnlineReportSchema = z.object({ executionId: z.string().min(1), verdict: z.string(), executionFact: z.enum(["not-started", "started", "uncertain"]).optional(), reasonCode: z.string().optional(), pid: z.number().int().positive().optional(), output: InvocationOutputSchema.optional(),processObservation:StressProcessObservationSchema.optional() }).strict();
export type OnlineReport = z.infer<typeof OnlineReportSchema>;
export const OnlineLocalStressSchema = z.object({ workerCount: z.number().int().positive().max(1000), processBudget: z.number().int().positive().max(1001), runtime: RuntimeRegistrationSchema.pick({ coreBuildId: true, scriptApiId: true, nodeVersion: true, v8Version: true, runtimeCompatibilityId: true }),processObservation:StressProcessObservationSchema.optional() }).strict().refine(value => value.processBudget === (value.workerCount === 1 ? 1 : value.workerCount + 1), 'local stress process budget disagrees with worker count').refine(value=>!value.processObservation||processObservationFitsBudget(value.processObservation,value.processBudget),'observed local process topology exceeds the fixed budget');
export const OnlineLocalResultSchema = z.object({ location: z.object({ kind: z.literal("local") }).strict(), runId: z.string().uuid(), snapshotId: EntityIdSchema, manifestHash: z.string(), runtimeCompatibilityId: z.string(), scriptTimeoutMs: z.number().int().positive(), debugSessionId: z.string().optional(), localStress: OnlineLocalStressSchema.optional(), attachmentPaths: AttachmentPathsSchema.optional(), output: InvocationOutputSchema }).strict().superRefine((value, ctx) => {
  if (value.localStress && (!['stress', 'stress-failure'].includes(value.output.kind) || value.localStress.runtime.runtimeCompatibilityId !== value.runtimeCompatibilityId)) ctx.addIssue({ code: 'custom', path: ['localStress'], message: 'local stress metadata does not match the result identity' });
});
export type OnlineLocalResult = z.infer<typeof OnlineLocalResultSchema>;

export const MemberRunInputSchema = z.object({ context: OnlineExecutionContextSchema, runId: z.string().uuid(), location: ExecutionLocationSchema, target: z.discriminatedUnion('kind', [TaskTargetSchema.options[1], TaskTargetSchema.options[2], TaskTargetSchema.options[3]]), expectedVersion: ConfigVersionSchema, environmentId: z.string().uuid().optional(), debugSessionId: z.string().min(1).optional(), runConfig: RunConfigSchema, materials: CandidateMaterialSelectionSchema, localOnlyRefIds: z.array(z.string()), network: FixedNetworkInputSchema.optional() }).strict();
export type MemberRunInput = z.infer<typeof MemberRunInputSchema>;
export const MemberStressInputSchema = MemberRunInputSchema.extend({
  target: TaskTargetSchema.options[0], debugSessionId: z.never().optional(),
});
export type MemberStressInput = z.infer<typeof MemberStressInputSchema>;
export type MemberExecutionContext = OnlineExecutionContext;
export interface MemberSession {
  captureExecution(context: MemberExecutionContext): {
    serverId: string; userId: string; token(): string | Promise<string>; assertCurrent(): void;
    /** A host replacing its signed-in identity can recover local receipts after fresh authorization. */
    generation?: number;
  };
}
export interface MemberExecutionDependencies {
  /** Host-local identity follows actual cache admission/eviction, including failed preparation. */
  localRunLifetime?: (runId: string, retained: boolean) => void;
  protocolHomeDir?:string; privateVariables?:(context:MemberExecutionContext,projectId:string)=>readonly import("@apitern/core").PrivateVariable[]; session: MemberSession; fetch?: typeof fetch; localStore?: () => SecretStore; plugins?: Pick<UserPluginHost, 'snapshot'> }
declare const preparedMemberRun: unique symbol;
export interface MemberPreparationSummary {
  readonly runId:string; readonly location:ExecutionLocation; readonly snapshotId:string; readonly manifestHash:string;
  readonly assetVersion:string; readonly environmentId:string|null; readonly targetKind:MemberRunInput['target']['kind'] | 'stress';
  readonly stress?: Readonly<{ sessionId?: string; configVersion?: string; maxRequestConcurrency: number; maxRps: number | null; dataDigest?: string }>;
  readonly executionProfile:'no-script'|'trusted-core-script'; readonly policyVersion:string;
  readonly materialVersions:Readonly<Record<string,string>>; readonly scriptPlanDigest:string;
  readonly budgets:Readonly<{jobTimeoutMs:number;scriptTimeoutMs:number;cancelGraceMs:number;maxJobTimeoutMs:number;maxScriptTimeoutMs:number;totalInputBytes:number;reportBytes:number}>;
  /** agent-effective is the server's merged policy calculated for that agent, not the original agent configuration layer. */
  readonly sources:Readonly<{policy:'agent-effective'|'project-effective';jobTimeoutMs:'run'|'server-effective-policy';scriptTimeoutMs:'run'|'server-effective-policy'}>;
  readonly limitations:readonly ('policy-layer-provenance-unavailable'|'start-rechecks-current-authority')[];
}
export interface PreparedMemberRun { readonly [preparedMemberRun]: true; readonly summary: MemberPreparationSummary }
export interface MemberStartedRun { runId: string; location: ExecutionLocation; snapshotId: string; manifestHash: string; state: 'preparing' | 'running' | 'queued' | 'ended'; job?: OnlineJob }
export type MemberLocalStatus = { runId: string; location: { kind: 'local' }; state: 'preparing' | 'running' | 'ended' };
export interface MemberExecutionClient {
  assets(context: MemberExecutionContext, signal: AbortSignal): Promise<OnlineProjectView>;
  prepare(input: MemberRunInput, signal: AbortSignal): Promise<PreparedMemberRun & { summary: { targetKind: MemberRunInput["target"]["kind"] } }>;
  prepareStress(inputs: readonly MemberStressInput[], signal: AbortSignal, onProgress?: (progress: import("@apitern/core").StressProgress) => void): Promise<PreparedMemberRun[]>;
  startStressBatch(tickets: readonly PreparedMemberRun[], intentId: string, signal: AbortSignal): Promise<OnlineJob[]>;
  discardPrepared(prepared: PreparedMemberRun): Promise<void>;
  stopOwnedLocalRun(prepared: PreparedMemberRun): Promise<void>;
  releaseLocalResult(prepared: PreparedMemberRun): Promise<void>;
  start(prepared: PreparedMemberRun, intentId: string, signal: AbortSignal): Promise<MemberStartedRun>;
  findIntent(context: MemberExecutionContext, intentId: string, signal: AbortSignal): Promise<OnlineJob | null>;
  status(context: MemberExecutionContext, location: ExecutionLocation, runId: string, signal: AbortSignal): Promise<OnlineJob | MemberLocalStatus>;
  cancel(context: MemberExecutionContext, location: ExecutionLocation, runId: string, signal: AbortSignal, options?: { retainAbortedDebug?: boolean }): Promise<OnlineJob | OnlineLocalResult | OnlineReport>;
  report(context: MemberExecutionContext, location: ExecutionLocation, runId: string, signal: AbortSignal): Promise<OnlineReport | OnlineLocalResult>;
  close(): Promise<void>;
}

