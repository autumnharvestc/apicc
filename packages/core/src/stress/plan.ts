import { z } from "zod";
import { JsonValueSchema, StringRecordSchema } from "../contract/schemaNode.js";
import type { DeepReadonly } from "../assets/snapshot.js";
import { sameStressTarget } from "./scenarios.js";

const count = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const nonnegative = z.number().finite().nonnegative();
const duration = count.max(604800000);
const boundedDelay = z.number().int().min(0).max(3600000);
const name = z.string().min(1);
const inputs = StringRecordSchema(JsonValueSchema);
export const StressTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("case"), collectionId: name, apiId: name, caseId: name }).strict(),
  z.object({ kind: z.literal("workflow"), workflowId: name, inputs: inputs.optional() }).strict(),
]);
export const StressLoadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("constant-vus"), vus: count.max(1000) }).strict(),
  z.object({ kind: z.literal("constant-arrival"), rate: z.number().finite().positive() }).strict(),
  z.object({ kind: z.literal("stages"), executor: z.enum(["vus", "arrival"]), startTarget: nonnegative,
    stages: z.array(z.object({ id: name, durationMs: duration, target: nonnegative }).strict()).min(1).max(32) }).strict(),
]);
const lifecycleFields = { workflowId: name, inputs: inputs.optional() };
const setup = z.object({ ...lifecycleFields, outputs: StringRecordSchema(name).optional() }).strict();
const teardown = z.object(lifecycleFields).strict();
export const StressLifecycleSchema = z.object({ setup: setup.optional(), vuSetup: setup.optional(), vuTeardown: teardown.optional(), teardown: teardown.optional() }).strict();
const rateLimit = z.number().finite().min(0).max(1);
export const StressStopPolicySchema = z.object({
  windowSeconds: count.max(300), consecutiveWindows: count.max(30), minSamples: count.max(1_000_000),
  maxFailureRate: rateLimit.optional(), maxP95Ms: z.number().finite().positive().max(604800000).optional(),
  maxDropRate: rateLimit.optional(), maxCpuPercent: z.number().finite().positive().max(10000).optional(),
}).strict();
const termination = z.object({ durationMs: duration.optional(), maxIterations: count.optional() }).strict();
export const StressScenarioScheduleSchema = z.object({
  load: StressLoadSchema, delayMs: z.number().int().min(0).max(604800000), maxVus: count.max(1000), termination,
}).strict();
export type StressScenarioSchedule = z.infer<typeof StressScenarioScheduleSchema>;

export function stressScheduleDurationMs(schedule: DeepReadonly<Pick<StressScenarioSchedule, "load" | "termination">>): number | null {
  return schedule.load.kind === "stages" ? schedule.load.stages.reduce((sum, stage) => sum + stage.durationMs, 0)
    : schedule.termination.durationMs ?? null;
}

export const StressKeyValueSchema = z.union([
  // Literal URL substitutions must not alias an encoded version of a different key.
  z.string().min(1).max(256).regex(/^[A-Za-z0-9_~.-]+$/).refine(value => value !== "." && value !== ".."),
  z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
]);
export class StressKeyConfigurationError extends Error {
  constructor(readonly reason: "key-extract" | "key-reference" | "key-workflow" | "key-dataset", readonly scenario: string,
    readonly variable: string, detail: string) {
    super(`场景「${scenario}」· ${variable} · ${detail}`);
  }
}
export const StressKeyFlowSchema = z.object({
  phase: count.max(16), action: z.enum(["publish", "borrow", "consume"]),
  variable: z.string().regex(/^(?!(?:prototype|constructor|__proto__)$)[A-Za-z_][A-Za-z0-9_]{0,63}$/),
}).strict();
export type StressKeyFlow = z.infer<typeof StressKeyFlowSchema>;

export const StressPlanWireSchema = z.object({
  formatVersion: z.literal(1), target: StressTargetSchema, load: StressLoadSchema,
  scenarios: z.array(z.object({ name: name.max(80), weight: count.max(100), target: StressTargetSchema,
    keyFlow: StressKeyFlowSchema.optional(), schedule: StressScenarioScheduleSchema.optional() }).strict()).min(1).max(16).optional(),
  /** Derived at dispatch, never persisted as an editable plan. */
  partition: z.object({ id: z.string().uuid(), index: z.number().int().min(0).max(7), count: count.min(2).max(8) }).strict().optional(),
  maxVus: count.max(1000).default(1),
  termination: termination.default({}),
  warmupMs: boundedDelay.default(0), thinkTimeMs: boundedDelay.default(0), pacingMs: boundedDelay.default(0),
  gracefulStopMs: z.number().int().min(0).max(300000).default(30000),
  maxRequestConcurrency: count.max(1000).optional(), maxRps: z.number().finite().positive().optional(),
  environmentId: name.optional(), connectionMode: z.enum(["pooled", "fresh"]).default("pooled"),
  thresholds: z.object({ maxErrorRate: z.number().finite().min(0).max(1).optional(),
    maxAssertionFailureRate: z.number().finite().min(0).max(1).optional(), maxP95Ms: nonnegative.optional(), minRps: nonnegative.optional() }).strict().optional(),
  stopPolicy: StressStopPolicySchema.optional(),
  dataAllocation: z.object({ mode: z.enum(["global", "per-vu"]), exhaustion: z.enum(["stop", "cycle"]) }).strict().optional(),
  lifecycle: StressLifecycleSchema.optional(), dataPolicy: z.enum(["vu-round-robin", "node-selection"]).optional(),
}).strict();
export const StressPlanSchema = StressPlanWireSchema.superRefine((plan, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const independent = plan.scenarios?.some(s => s.schedule !== undefined);
  if (plan.dataAllocation) {
    if (plan.dataPolicy !== undefined) issue(["dataAllocation"], "Choose either data allocation or the legacy data policy");
    if (!(plan.scenarios ?? [plan]).some(item => item.target.kind === "case"))
      issue(["dataAllocation"], "Data allocation requires a direct case target");
  }
  if (plan.scenarios) {
    const scenarios = plan.scenarios;
    const phased = scenarios.some(s => s.keyFlow);
    if (phased) {
      if (!independent || plan.warmupMs || plan.dataAllocation)
        issue(["scenarios"], "Key phases require independent loads without warmup or static data allocation");
      let previous = 0, capacity = 0;
      for (const [i, { keyFlow: flow, schedule }] of scenarios.entries()) {
        const path = ["scenarios", i, "keyFlow"];
        if (!flow || flow.phase < previous || flow.phase > previous + 1)
          issue(path, "Every scenario must belong to a consecutive, ordered key phase");
        if (!flow) continue;
        if (flow.phase === 1) {
          if (flow.action !== "publish") issue(path, "First phase must create keys");
          capacity += schedule?.termination.maxIterations ?? Infinity;
        } else if (flow.action === "publish" || (flow.action === "consume" && (i !== scenarios.length - 1 || flow.phase === previous)))
          issue(path, "Borrow after creation and consume only in a dedicated final phase");
        previous = flow.phase;
      }
      if (previous < 2 || capacity < 1 || capacity > 100000)
        issue(["scenarios"], "Limit creation to 100000 iterations and include at least one subsequent key phase");
    }
    if (independent) {
      if (plan.partition) issue(["partition"], "Independent scenarios cannot be partitioned across machines");
      let total = 0, latest: number | null = 0, plannedSlots = 0;
      for (const [i, scenario] of scenarios.entries()) {
        const schedule = scenario.schedule;
        if (!schedule || scenario.weight !== 1) issue(["scenarios", i], "Independent scenarios require a schedule and weight 1 for every target");
        if (!schedule) continue;
        total += schedule.maxVus;
        plannedSlots += validateLoad(schedule, (path, message) => issue(["scenarios", i, "schedule", ...path], message));
        const span = stressScheduleDurationMs(schedule);
        if (span !== null && span + schedule.delayMs > 604800000) issue(["scenarios", i, "schedule"], "Delayed load exceeds seven days");
        latest = latest === null || span === null ? null : Math.max(latest, schedule.delayMs + span);
      }
      if (plannedSlots > Number.MAX_SAFE_INTEGER) issue(["scenarios"], "Total slot count exceeds safe integer capacity");
      if (total !== plan.maxVus || plan.load.kind !== "constant-vus" || plan.load.vus !== total)
        issue(["maxVus"], "Independent VU capacity must equal the sum of scenario capacities");
      if (plan.termination.maxIterations !== undefined || (plan.termination.durationMs ?? null) !== (phased ? null : latest))
        issue(["termination"], "Independent duration must equal the latest scheduled end, or be omitted for unbounded duration");
    } else if (scenarios.length < 2) issue(["scenarios"], "Weighted plans require at least two scenarios");
    if (scenarios.some(s => s.name.trim() !== s.name) || new Set(scenarios.map(s => s.name)).size !== scenarios.length)
      issue(["scenarios"], "Scenario names must be trimmed and unique");
    if (!scenarios[0] || !sameStressTarget(plan.target, scenarios[0].target))
      issue(["scenarios", 0], "First scenario must match the primary target");
    const ids = scenarios.map(({ target }) => target.kind === "workflow" ? JSON.stringify([target.workflowId])
      : JSON.stringify([target.collectionId, target.apiId, target.caseId]));
    if (new Set(ids).size !== ids.length) issue(["scenarios"], "Scenario targets must be unique");
    if (plan.dataPolicy || [plan.lifecycle?.setup, plan.lifecycle?.vuSetup].some(s => Object.keys(s?.outputs ?? {}).length))
      issue(["scenarios"], "Mixed scenarios require no legacy data policy and no setup output mappings");
  }
  if (plan.partition && plan.partition.index >= plan.partition.count) issue(["partition"], "Invalid stress partition index");
  const policy = plan.stopPolicy;
  if (policy && [policy.maxFailureRate, policy.maxP95Ms, policy.maxDropRate, policy.maxCpuPercent].every(v => v === undefined))
    issue(["stopPolicy"], "Choose at least one automatic stop rule");
  const loads = independent ? plan.scenarios!.map(s => s.schedule?.load) : [plan.load];
  if (policy?.maxDropRate !== undefined && !loads.some(load => load?.kind === "constant-arrival" || load?.kind === "stages" && load.executor === "arrival"))
    issue(["stopPolicy", "maxDropRate"], "Dropped slots apply only to arrival loads");
  if (!independent) validateLoad(plan, issue);
  if (plan.dataPolicy !== undefined && plan.dataPolicy !== (plan.target.kind === "case" ? "vu-round-robin" : "node-selection")) issue(["dataPolicy"], "Data policy must match the target kind");
}).meta({ apiccJsonWireSchema: StressPlanWireSchema });

function validateLoad(plan: Omit<StressScenarioSchedule, "delayMs">, issue: (path: (string | number)[], message: string) => void) {
  const load = plan.load;
  let slots = 0;
  if (load.kind === "stages") {
    if (plan.termination.durationMs !== undefined) issue(["termination", "durationMs"], "Stage durations are the only duration source");
    if (load.stages.reduce((sum, stage) => sum + stage.durationMs, 0) > 604800000) issue(["load", "stages"], "Measurement duration exceeds seven days");
    if (new Set(load.stages.map((stage) => stage.id)).size !== load.stages.length) issue(["load", "stages"], "Stage IDs must be unique");
    if (load.startTarget === 0 && load.stages.every((stage) => stage.target === 0)) issue(["load"], "Load cannot be entirely zero");
    const targets = [load.startTarget, ...load.stages.map((stage) => stage.target)];
    if (load.executor === "vus" && targets.some((value) => !Number.isSafeInteger(value) || value > plan.maxVus)) issue(["load"], "VU targets must be integers within maxVus");
    if (load.executor === "arrival") {
      let previous = load.startTarget;
      for (const stage of load.stages) { slots += (previous / 2 + stage.target / 2) * (stage.durationMs / 1000); previous = stage.target; }
      if (!Number.isFinite(slots) || slots > Number.MAX_SAFE_INTEGER) issue(["load"], "Arrival slot integral exceeds safe integer capacity");
    }
  } else {
    if (plan.termination.durationMs === undefined && plan.termination.maxIterations === undefined) issue(["termination"], "A constant load requires durationMs or maxIterations");
    if (load.kind === "constant-vus" && load.vus > plan.maxVus) issue(["load", "vus"], "VU target exceeds maxVus");
    if (load.kind === "constant-arrival") {
      if (plan.termination.durationMs === undefined) issue(["termination", "durationMs"], "Arrival load requires durationMs");
      slots = load.rate * ((plan.termination.durationMs ?? 0) / 1000);
      if (!Number.isFinite(slots) || slots > Number.MAX_SAFE_INTEGER) issue(["load", "rate"], "Arrival slot integral exceeds safe integer capacity");
    }
  }
  return plan.termination.maxIterations ?? Math.ceil(slots);
}
export const SavedStressPlanSchema = z.object({ formatVersion: z.literal(1), id: name, name,
  updatedAt: z.number().finite().nonnegative(), plan: StressPlanSchema.refine(plan => !plan.partition, { message: "Execution partitions cannot be saved", path: ["partition"] }) }).strict();
export type StressPlan = z.infer<typeof StressPlanSchema>;
export type SavedStressPlan = z.infer<typeof SavedStressPlanSchema>;
export type StressTarget = z.infer<typeof StressTargetSchema>;
export type StressLoad = z.infer<typeof StressLoadSchema>;
export type StressLifecycle = z.infer<typeof StressLifecycleSchema>;
export type StressPhase = "setup" | "vu-setup" | "warmup" | "measurement" | "drain" | "vu-teardown" | "teardown";
export type StressLifecycleRole = "setup" | "vuSetup" | "vuTeardown" | "teardown";
/** Worker-compatible budgets; numeric formats and histogram parameters remain fixed. */
export const StressMetricBudgetsSchema = z.object({
  memory: z.object({ maxNumericBytes: z.number().int().min(1048576).max(67108864) }).strict(),
  evidence: z.object({ maxSamples: z.number().int().min(1).max(20),
    bodyBytes: count, valueBytes: count, caseBytes: count, reportBytes: count,
    workflowMetadataBytes: count.optional(),
  }).strict().refine(value => Math.max(value.bodyBytes, value.valueBytes) <= value.caseBytes && value.caseBytes <= value.reportBytes
    && (value.workflowMetadataBytes === undefined || value.workflowMetadataBytes <= value.reportBytes), "Invalid stress evidence budget hierarchy"),
}).strict();
export interface StressMetricPlan {
  /** Disjoint, contiguous VU ranges for independent scenarios. Workers need no load curve. */
  readonly scenarioVuCounts?: readonly number[];
  readonly partition?: { readonly count: number; readonly index: number };
  readonly stableEndpointKeys?: readonly string[];
  readonly scenarios?: readonly { readonly name: string; readonly weight: number }[];
  readonly stableNodeKeys: readonly { readonly workflowId: string; readonly nodeId: string; readonly key: string }[];
  readonly histogram: { readonly minValueMs: 0.001; readonly gamma: 1.01; readonly bucketCount: 4608; readonly exactLimit: 256 };
  readonly timeline: { readonly initialBucketWidthMs: 1000; readonly maxBuckets: 120 };
  readonly node: { readonly maxKeys: 512; readonly otherKey: "other" };
  readonly error: { readonly maxKeys: 128; readonly otherKey: "other" };
  readonly evidence: { readonly maxSamples: number; readonly bodyBytes: number; readonly valueBytes: number; readonly caseBytes: number; readonly reportBytes: number; readonly workflowMetadataBytes?: number };
  readonly memory: { readonly maxNumericBytes: number };
}
export interface StressSchedule {
  readonly keyFlows?: readonly Readonly<StressKeyFlow>[];
  readonly scenarioSchedules?: readonly DeepReadonly<StressScenarioSchedule>[];
  readonly stopPolicy?: DeepReadonly<StressPlan["stopPolicy"]>;
  readonly load: DeepReadonly<StressLoad>;
  readonly durationMs: number | null; readonly maxIterations: number | null; readonly maxVus: number;
  readonly warmupMs: number; readonly thinkTimeMs: number; readonly pacingMs: number; readonly gracefulStopMs: number;
  readonly metricPlan: StressMetricPlan;
  readonly requested: { readonly maxRequestConcurrency: number | null; readonly maxRps: number | null };
  readonly effective: { readonly maxRequestConcurrency: number; readonly maxRps: number | null };
}
