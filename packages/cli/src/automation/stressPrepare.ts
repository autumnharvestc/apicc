import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { compileStressPlan, createUserPluginHost, getEffectiveCaseRequest, normalizeStressOrigin,
  resolveExecutionEnvironment, StressPlanSchema, type StressPlan, type StressProgress } from "@apitern/core";
import { resolveStressExecutionConfig, validStressTrial } from "@apitern/execution/contract";
import { executionCapabilityFor } from "../mcp/executionCapabilities.js";
import { prepareCliStressPlan } from "../stressPlanCommand.js";
import type { OperationContext } from "./operations.js";
import { planDetails, selectedPlan, stressDigest } from "./stressCatalog.js";
import type { StressSelector } from "./stressVault.js";

function trialPlan(original: StressPlan) {
  const plan = structuredClone(original);
  delete plan.stopPolicy;
  delete plan.thresholds;
  plan.warmupMs = plan.thinkTimeMs = plan.pacingMs = 0;
  plan.gracefulStopMs = Math.min(30000, plan.gracefulStopMs || 30000);
  plan.maxRps = Math.min(5, plan.maxRps ?? 5);
  plan.maxRequestConcurrency = 1;
  const rows = plan.scenarios, keyed = rows?.[0]?.keyFlow;
  plan.maxVus = keyed ? rows!.length : 1;
  plan.load = { kind: "constant-vus", vus: plan.maxVus };
  plan.termination = keyed ? {} : { maxIterations: rows?.length ?? 1 };
  if (rows) {
    const created = rows.filter(row => row.keyFlow?.action === "publish").length;
    for (const row of rows) {
      row.weight = 1;
      if (keyed) row.schedule = { maxVus: 1, delayMs: 0, load: { kind: "constant-vus", vus: 1 },
        termination: { maxIterations: row.keyFlow!.action === "consume" ? created : 1 } };
      else delete row.schedule;
    }
  }
  if (!validStressTrial(plan, 1)) throw new Error("stress-trial-incompatible");
  return StressPlanSchema.parse(plan);
}

function targets(ctx: OperationContext, plan: StressPlan) {
  const compiled = compileStressPlan(ctx.project.snapshot, plan);
  const origins = new Set<string>();
  for (const target of compiled.targets) for (const selection of target.requests) {
    const request = getEffectiveCaseRequest(selection.asset, selection.testCase);
    const base = request.baseUrl || resolveExecutionEnvironment(ctx.project.snapshot.project, selection.collectionId, plan.environmentId).baseUrl;
    if (!base || base.includes("{{")) throw new Error("stress-destination-unresolved");
    origins.add(normalizeStressOrigin(base));
  }
  if (!origins.size || origins.size > 64) throw new Error("stress-destination-unresolved");
  return { origins: [...origins].sort(), schedule: compiled.schedule };
}

async function allocations(ctx: OperationContext, spec: StressSelector, plan: StressPlan, runId: string) {
  if (spec.location.kind === "local") {
    if (ctx.remote) throw new Error("stress-agent-required");
    if (ctx.source.identity.kind === "online" && spec.workerCount !== 1) throw new Error("stress-online-local-single-worker");
    return [{ plan, agentId: undefined, policyVersion: undefined, sessionId: undefined }];
  }
  const ids = [spec.location.agentId, ...(spec.location.peerAgentIds ?? [])];
  if (ctx.source.identity.kind !== "online" || new Set(ids).size !== ids.length) throw new Error("stress-agent-unavailable");
  const view = await ctx.source.agents!(ctx.project.projectId, ctx.signal);
  const selected = ids.map(id => {
    const agent = view.agents.find(item => item.id === id);
    if (!agent || agent.availability !== "available" || !agent.runtime || agent.configuration.status !== "applied" ||
        !agent.runtime.capabilities.includes("task:stress")) throw new Error("stress-agent-unavailable");
    return agent;
  });
  const count = selected.length;
  const policy = ctx.project.snapshot.project.stressPolicy;
  const rps = Math.floor(plan.maxRps ?? Math.min(policy.maxRps ?? Infinity, ...selected.map(agent => agent.policy.maxStressRps)));
  const concurrency = plan.maxRequestConcurrency ?? Math.min(plan.maxVus, policy.maxConcurrency ?? 1000);
  if (count > 1 && (plan.load.kind !== "constant-vus" || plan.load.vus < count || plan.scenarios?.some(s => s.schedule)
      || plan.lifecycle?.setup || plan.lifecycle?.teardown || plan.stopPolicy || plan.thresholds?.minRps !== undefined
      || rps < count || concurrency < count || (plan.termination.maxIterations ?? count) < count
      || selected.some(agent => plan.maxVus > agent.policy.maxStressVus || concurrency > agent.policy.maxStressRequestConcurrency || rps > agent.policy.maxStressRps)))
    throw new Error("stress-fleet-incompatible");
  return selected.map((agent, index) => {
    const split = (total: number) => Math.floor(total / count) + Number(index < total % count);
    const part = count === 1 ? plan : StressPlanSchema.parse({
      ...plan, partition: { id: runId, count, index }, maxVus: split(plan.maxVus),
      load: { kind: "constant-vus", vus: split(plan.load.kind === "constant-vus" ? plan.load.vus : 0) },
      maxRequestConcurrency: split(concurrency), maxRps: split(rps),
      termination: { ...plan.termination, ...(plan.termination.maxIterations && { maxIterations: split(plan.termination.maxIterations) }) },
    });
    resolveStressExecutionConfig(part, { workerCount: spec.workerCount }, { ...agent.stressConfiguration, policy: agent.policy });
    return { plan: part, agentId: agent.id, sessionId: agent.runtime!.sessionId, policyVersion: agent.policyVersion };
  });
}

export async function prepareStress(ctx: OperationContext, raw: StressSelector, runId: string, onProgress?: (event: StressProgress) => void) {
  const { project, signal } = ctx;
  const saved = await selectedPlan(ctx, raw);
  const spec = { ...raw, version: saved.version };
  if (spec.mode === "trial" && (spec.workerCount !== 1 || spec.location.kind === "agent" && spec.location.peerAgentIds))
    throw new Error("stress-trial-single-worker");
  const plan = spec.mode === "trial" ? trialPlan(saved.plan) : saved.plan;
  if (spec.environmentId) plan.environmentId = spec.environmentId;
  if (plan.environmentId && !project.snapshot.project.environments.some(env => env.id === plan.environmentId))
    throw new Error("stress-environment-unavailable");
  if (spec.workerCount > plan.maxVus) throw new Error("stress-capacity-exceeded");
  const { origins, schedule } = targets(ctx, plan);
  const parts = await allocations(ctx, spec, plan, runId);
  const capability = executionCapabilityFor(ctx.source);
  const maxIterations = schedule.scenarioSchedules ? schedule.scenarioSchedules.every(row => row.termination.maxIterations)
    ? schedule.scenarioSchedules.reduce((sum, row) => sum + row.termination.maxIterations!, 0) : null : schedule.maxIterations;
  const projection = {
    ...spec, name: saved.name, ...planDetails(plan), origins, definitionRevision: project.snapshot.definitionRevision,
    maxIterations, durationMs: schedule.durationMs, timeoutMs: spec.timeoutMs, canStop: true,
    requestCount: null, requestCountReason: "requests-depend-on-iterations-and-workflow-paths",
    charges: spec.mode === "trial" ? "real-trial-requests" : "real-load-requests",
  };
  const processes = spec.workerCount === 1 ? 1 : spec.workerCount + 1;
  if (capability.kind === "local") {
    const root = capability.root;
    const projectPath = "groups/" + project.groupId + "/projects/" + project.projectId;
    const local = await prepareCliStressPlan(ctx.registry, root, projectPath, plan, ctx, signal);
    const { prepared, execution } = local;
    if (prepared.snapshot.definitionRevision !== project.snapshot.definitionRevision) throw new Error("stress-plan-changed");
    const hostVersion = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;
    const pluginSnapshot = await (ctx.pluginSnapshot?.() ?? createUserPluginHost({ registry: ctx.registry, enabled: false, hostVersion }).snapshot());
    const versions = prepared.run.credentialBindings.versions;
    const preview = { ...projection, materials: { credentialCount: Object.keys(versions).length, hasData: !!prepared.run.preparedTestData?.digest },
      shards: [{ index: 0, processes, maxIterations, maxVus: schedule.maxVus, ...execution.compiled.schedule.effective }] };
    const digest = stressDigest([project.preferenceKey, project.revision, preview, versions, prepared.run.preparedTestData?.digest, prepared.network?.identity, pluginSnapshot.digest]);
    return { kind: "local" as const, digest, preview, spec, root, projectPath, local, pluginSnapshot, plan, async discard() {} };
  }
  const context = capability.contextFor(project.projectId);
  const member = capability.member;
  const tickets = await member.prepareStress(parts.map(part => ({
    context, expectedVersion: project.binding.kind === "online" ? project.binding.projectVersion : "",
    runId: randomUUID(), location: part.agentId ? { kind: "agent", agentId: part.agentId } : { kind: "local" },
    target: { kind: "stress", plan: part.plan }, environmentId: plan.environmentId,
    runConfig: { jobTimeoutMs: spec.timeoutMs, stress: { ...(spec.mode === "trial" && { trial: true }), workerCount: spec.workerCount, confirmedTargetOrigins: origins } },
    materials: { projectId: project.projectId, credentials: [], attachments: [] }, localOnlyRefIds: [],
  })), signal, onProgress);
  const discard = async () => { await Promise.allSettled(tickets.map(ticket => member.discardPrepared(ticket))); };
  try {
    const shards = tickets.map(({ summary }, index) => {
      const part = parts[index]!;
      if (!summary.stress || part.agentId && (summary.stress.sessionId !== part.sessionId || summary.policyVersion !== part.policyVersion))
        throw new Error("stress-plan-changed");
      return { index, processes, agentId: part.agentId, policyVersion: summary.policyVersion, configVersion: summary.stress.configVersion,
        maxVus: part.plan.maxVus, maxIterations: parts.length === 1 ? maxIterations : part.plan.termination.maxIterations ?? null,
        maxRps: summary.stress.maxRps, maxRequestConcurrency: summary.stress.maxRequestConcurrency };
    });
    const preview = { ...projection, shards, materials: { credentialCount: Object.keys(tickets[0]!.summary.materialVersions).length, hasData: !!tickets[0]!.summary.stress?.dataDigest } };
    const digest = stressDigest([project.preferenceKey, capability.generation, project.revision, preview, parts, tickets.map(({ summary: { runId: _, snapshotId: _snap, ...fixed } }) => fixed)]);
    return { kind: "online" as const, digest, preview, spec, plan, member, tickets, context, discard,
      targetDigests: parts.map(part => stressDigest(part.plan)) };
  } catch (error) { await discard(); throw error; }
}
export type PreparedStress = Awaited<ReturnType<typeof prepareStress>>;
