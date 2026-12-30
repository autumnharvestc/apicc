import { z } from "zod";
import { AgentConfigSchema, PolicyConfigSchema, PositiveIntegerSchema, ConfigVersionSchema } from "./config.js";
import { EntityIdSchema, OpaqueIdSchema, HashSchema, TaskEnvelopeV1Schema, ScriptDispatchShape, ScriptRequirementSchema, checkScriptGrant } from "./task.js";
import { StressPhaseSchema, StressRequestsSchema, StressCompletenessSchema } from "@apitern/core/schema";
import { StressCompiledBindingSchema,StressProcessObservationSchema } from "./stress.js";

const nonNegative = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const JobMessageIdentityShape = { messageId: OpaqueIdSchema, jobId: EntityIdSchema, executionId: EntityIdSchema };
export const StressProgressMessageSchema = z.object({ ...JobMessageIdentityShape, kind: z.literal("stress-progress"), sequence: PositiveIntegerSchema,
  observedAt: z.string().datetime(), runId: OpaqueIdSchema, state: z.enum(["preparing", "ready", "running", "stopping", "finished"]),
  phase: StressPhaseSchema.nullable(), stageId: z.string().min(1).nullable(), atMs: z.number().finite().nonnegative(),
  activeVus: nonNegative, startedIterations: nonNegative, completedIterations: nonNegative, droppedIterations: nonNegative,
  scenarios: z.array(z.object({ index: nonNegative.max(15), started: nonNegative, passed: nonNegative, failed: nonNegative,
    aborted: nonNegative }).strict()).min(1).max(16).optional(),
  requests: StressRequestsSchema, completeness: StressCompletenessSchema,processObservation:StressProcessObservationSchema.optional(),
}).strict().superRefine((progress, ctx) => {
  if (progress.completedIterations > progress.startedIterations) ctx.addIssue({ code: "custom", path: ["completedIterations"], message: "completed iterations exceed started iterations" });
  if (progress.scenarios) {
    let started = 0, completed = 0;
    for (const [index, row] of progress.scenarios.entries()) {
      if (row.index !== index || row.passed + row.failed + row.aborted > row.started)
        ctx.addIssue({ code: "custom", path: ["scenarios", index], message: "invalid scenario identity or cumulative counts" });
      started += row.started;
      completed += row.passed + row.failed;
    }
    if (started !== progress.startedIterations || completed !== progress.completedIterations)
      ctx.addIssue({ code: "custom", path: ["scenarios"], message: "scenario iteration totals disagree" });
  }
  const requests = progress.requests;
  if (requests.completed > requests.started || requests.eligibleCompleted > requests.completed || requests.failed > requests.eligibleCompleted) ctx.addIssue({ code: "custom", path: ["requests"], message: "invalid cumulative request counts" });
});
export type StressProgressMessage = z.infer<typeof StressProgressMessageSchema>;
const credentialVersions = z.record(OpaqueIdSchema, OpaqueIdSchema);
export const JobPhaseSchema = z.enum(["preparing", "running", "finalizing", "uploading"]);
export const StartRejectionReasonSchema = z.enum(["submitter_unavailable", "forbidden", "project_forbidden", "agent_unavailable", "agent_not_associated", "script_mode_denied", "script_grant_missing", "script_grant_changed", "credential_version_conflict", "credential_missing", "policy_changed", "agent_capacity", "shared_capacity", "resource_capacity", "debug_session_expired"]);
export const AgentCommandV1Schema = z.discriminatedUnion("kind", [
  z.object({ ...JobMessageIdentityShape, kind: z.literal("cancel"), reason: z.string().min(1) }).strict(),
  z.object({ ...JobMessageIdentityShape, kind: z.literal("start-rejected"), reasonCode: StartRejectionReasonSchema }).strict(),
  z.object({ ...JobMessageIdentityShape, kind: z.literal("start-permit"), permitId: EntityIdSchema, policyVersion: ConfigVersionSchema, effectivePolicy: PolicyConfigSchema, ...ScriptDispatchShape, credentialVersions }).strict().superRefine(checkScriptGrant),
  z.object({ messageId: OpaqueIdSchema, kind: z.literal("apply-config"), configVersion: ConfigVersionSchema, config: AgentConfigSchema }).strict(),
]);
export const AgentMessageV1Schema = z.discriminatedUnion("kind", [
  StressProgressMessageSchema,
  z.object({ ...JobMessageIdentityShape, kind: z.literal("accepted") }).strict(),
  z.object({ ...JobMessageIdentityShape, kind: z.literal("start-request"), stressBinding: StressCompiledBindingSchema.optional(), inputsDigest: HashSchema, policyVersion: ConfigVersionSchema, ...ScriptDispatchShape, scriptRequirements: z.array(ScriptRequirementSchema), credentialVersions }).strict().superRefine((m, ctx) => {
    checkScriptGrant(m, ctx);
    if (m.executionProfile === "no-script" && m.scriptRequirements.length) ctx.addIssue({ code: "custom", path: ["scriptRequirements"], message: "no-script profile has script requirements" });
  }),
  z.object({ ...JobMessageIdentityShape, kind: z.literal("started"), permitId: EntityIdSchema, startedAt: z.string().datetime() }).strict(),
  z.object({ ...JobMessageIdentityShape, kind: z.literal("progress"), sequence: PositiveIntegerSchema, phase: JobPhaseSchema, observedAt: z.string().datetime(), completedRequests: nonNegative, failedRequests: nonNegative }).strict().refine(m => m.failedRequests <= m.completedRequests, "failed requests exceed completed requests"),
  z.object({ ...JobMessageIdentityShape, kind: z.literal("completed"), verdict: z.enum(["passed", "failed", "cancelled", "timed-out", "interrupted", "rejected"]), finishedAt: z.string().datetime(), executionReleased: z.literal(true), evidenceComplete: z.boolean(), reportHash: HashSchema.optional(), reportBytes: nonNegative.optional(), reasonCode: OpaqueIdSchema.optional(),processObservation:StressProcessObservationSchema.optional() }).strict().refine(m => (m.reportHash === undefined) === (m.reportBytes === undefined), "report hash and bytes must be supplied together"),
  z.object({ ...JobMessageIdentityShape, kind: z.literal("cancel-confirmed"), finishedAt: z.string().datetime(), executionReleased: z.literal(true), evidenceComplete: z.boolean() }).strict(),
]);
export const TaskDeliveryV1Schema = z.object({ messageId: OpaqueIdSchema, task: TaskEnvelopeV1Schema }).strict();
export const ControlBatchV1Schema = z.object({ deliveries: z.array(TaskDeliveryV1Schema), commands: z.array(AgentCommandV1Schema) }).strict();
export const ControlExchangeSchema = z.object({ sessionId: OpaqueIdSchema, appliedConfigVersion: ConfigVersionSchema, availableSlots: nonNegative, availableSharedDebugSlots: nonNegative, acknowledgements: z.array(OpaqueIdSchema) }).strict().refine(v => v.availableSharedDebugSlots <= v.availableSlots, "shared slots are a subset of total slots");
export const MessageAcknowledgementSchema = z.object({ acknowledged: z.array(OpaqueIdSchema) }).strict();
export type JobMessageIdentity = z.infer<z.ZodObject<typeof JobMessageIdentityShape>>;
export type AgentCommandV1 = z.infer<typeof AgentCommandV1Schema>;
export type AgentMessageV1 = z.infer<typeof AgentMessageV1Schema>;
export type TaskDeliveryV1 = z.infer<typeof TaskDeliveryV1Schema>;
export type ControlBatchV1 = z.infer<typeof ControlBatchV1Schema>;
export type ControlExchange = z.infer<typeof ControlExchangeSchema>;
export interface AgentControlTransport {
  exchange(input: ControlExchange, signal: AbortSignal): Promise<ControlBatchV1>;
  send(messages: readonly AgentMessageV1[], signal: AbortSignal): Promise<{ acknowledged: string[] }>;
}
