import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import type { StressProgress, StressReportV2 } from "@apitern/core";
import { isFullOnlineJob, OnlineJobSchema, onlineJobScope, type OnlineJob } from "@apitern/execution/client";
import { z } from "zod";
import { stressDigest } from "./stressCatalog.js";
import { runNodeStressPlan } from "@apitern/execution/host";
import { executionCapabilityFor } from "../mcp/executionCapabilities.js";
import type { McpSource } from "../mcp/source.js";
import type { OperationContext } from "./operations.js";
import type { PreparedStress } from "./stressPrepare.js";
import { compareSummaries, stressSummary, type StressSummary } from "./stressSummary.js";
import { type StressRecord, stressVault } from "./stressVault.js";

interface Shard {
  index: number;
  state: string;
  agentId?: string;
  jobId?: string;
  executionId?: string;
  intentId?: string;
  targetDigest?: string;
  policyVersion?: string;
  reportState?: string;
  cancelState?: string;
  progress?: object;
  summary?: StressSummary;
  reason?: string;
}
interface Status { state: string; shards: Shard[]; partialFailure: boolean }
interface Owned { controller: AbortController; finished: Promise<void> }
function outcome(status: Status) {
  if (status.state === "unknown" || status.partialFailure) return "unknown";
  if (status.state !== "ended") return status.state;
  const summaries = status.shards.map(shard => shard.summary);
  if (summaries.some(result => !result || !result.complete)) return "unknown";
  return summaries.every(result => result?.verdict === "passed") ? "succeeded" : "failed";
}
const live = new WeakMap<McpSource, Map<string, Owned>>();
export async function closeStress(source: McpSource) {
  const active = [...(live.get(source)?.values() ?? [])];
  for (const row of active) row.controller.abort();
  await Promise.allSettled(active.map(row => row.finished));
  live.delete(source);
}

function common(row: StressRecord) {
  const { version, planRef, location, mode } = row.spec;
  return { runId: row.runId, mode, planRef, version, location };
}
function scenarioProgress(rows: StressProgress["scenarios"], sampledAt?: number) {
  if (!rows) return null;
  return rows.map(({ index, started, passed, failed, aborted }) => {
    const completed = passed + failed;
    return { index, started, passed, failed, aborted, completed, active: started - completed - aborted,
      iterationsPerSecond: sampledAt && sampledAt > 0 ? completed * 1000 / sampledAt : null };
  });
}

function progress(sample: StressProgress, elapsed: number) {
  return {
    phase: sample.phase, stage: sample.stageId, activeVus: sample.activeVus, elapsedMs: elapsed,
    iterations: { started: sample.startedIterations, completed: sample.completedIterations, dropped: sample.droppedIterations },
    requests: sample.requests, rps: elapsed > 0 ? sample.requests.completed * 1000 / elapsed : null,
    atMs: sample.atMs, resources: { coordinatorMemoryBytes: process.memoryUsage().rss }, scenarios: scenarioProgress(sample.scenarios, sample.atMs),
  };
}
async function localRun(ctx: OperationContext, prepared: PreparedStress, signal: AbortSignal, onProgress: (sample: StressProgress) => void): Promise<StressReportV2> {
  if (prepared.kind === "online") {
    const ticket = prepared.tickets[0]!;
    const { member, context } = prepared;
    const started = await member.start(ticket, ticket.summary.runId, signal);
    const stop = () => { void member.stopOwnedLocalRun(ticket).catch(() => {}); };
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    try {
      const report = await member.report(context, started.location, started.runId, new AbortController().signal);
      if (report.output?.kind !== "stress") throw new Error("stress-result-unavailable");
      return report.output.result;
    } finally {
      signal.removeEventListener("abort", stop);
      await member.releaseLocalResult(ticket).catch(() => {});
    }
  }
  const { root, projectPath, plan, pluginSnapshot, spec, preview, local: { execution, prepared: materials, evidence } } = prepared;
  const workers = spec.workerCount > 1 ? {
    count: spec.workerCount, timeoutMs: spec.timeoutMs,
    argsFor: (id: { runId: string; workerId: string }) => [fileURLToPath(new URL("../bin.js", import.meta.url)),
      "--no-plugins", "stress-plan-worker", "--run-id", id.runId, "--worker-id", id.workerId],
    configuration: { kind: "plan", root, projectPath, plan, definitionRevision: materials.snapshot.definitionRevision,
      credentialVersions: materials.run.credentialBindings.versions, networkIdentity: materials.network!.identity,
      preparedTestData: materials.run.preparedTestData, confirmedTargetOrigins: preview.origins,
      pluginRuntimeVersion: 1, pluginRuntimeSnapshot: pluginSnapshot },
  } : undefined;
  return runNodeStressPlan(execution, { registry: ctx.registry, evidence, workspaceRoot: root, ...(spec.mode === "trial" && { trial: true }) },
    { signal, workers, onProgress, confirmedTargetOrigins: preview.origins });
}

export async function launch(ctx: OperationContext, row: StressRecord, prepared: PreparedStress, last: { sample?: StressProgress }) {
  const vault = stressVault(ctx);
  const shards: Shard[] = prepared.preview.shards.map((shard, index) => ({ ...shard, index, state: "preparing",
    ...(row.spec.location.kind === "agent" && prepared.kind === "online" && {
      intentId: index ? row.runId + "-" + index : row.runId, targetDigest: prepared.targetDigests[index],
    }) }));
  const status: Status = { state: "preparing", shards, partialFailure: false };
  ctx.signal.throwIfAborted();
  vault.start(row, status);
  ctx.onDispatch?.({ runId: row.runId });
  if (row.spec.location.kind === "agent") {
    if (prepared.kind !== "online") throw new Error("stress-agent-required");
    const { member, tickets } = prepared;
    try {
      const jobs = tickets.length > 1 ? await member.startStressBatch(tickets, row.runId, ctx.signal)
        : [(await member.start(tickets[0]!, row.runId, ctx.signal)).job!];
      for (const [i, job] of jobs.entries()) {
        const shard = shards[i]!;
        if (job.agentId !== shard.agentId) throw new Error("stress-agent-mismatch");
        Object.assign(shard, { jobId: job.jobId, executionId: job.executionId, state: job.state });
      }
      status.state = jobs.every(job => job.state === "ended") ? "ended" : jobs.some(job => job.state === "running") ? "running" : "queued";
    } catch {
      status.state = "unknown";
      for (const shard of shards) shard.state = "unknown";
    }
    vault.save(row.runId, status, false);
    return { ...common(row), ...status, status: outcome(status), approvalId: row.approvalId };
  }
  const shard = shards[0]!;
  const controller = new AbortController();
  const started = Date.now();
  const onStop = () => controller.abort();
  if (ctx.cli) ctx.signal.addEventListener("abort", onStop, { once: true });
  const timer = setTimeout(onStop, prepared.spec.timeoutMs);
  const pulse = () => {
    if (last.sample) shard.progress = progress(last.sample, Date.now() - started);
    try { if (vault.save(row.runId, status, false)) onStop(); } catch { onStop(); }
  };
  const poll = setInterval(pulse, 250);
  status.state = shard.state = "running";
  const owned = live.get(ctx.source) ?? new Map<string, Owned>();
  live.set(ctx.source, owned);
  pulse();
  const finished = localRun(ctx, prepared, controller.signal, sample => { last.sample = sample; }).then(report => {
    if (report.projectId !== ctx.project.snapshot.project.id) throw new Error("stress-result-scope");
    shard.summary = stressSummary(report);
  }).catch(() => {
    shard.reason = controller.signal.aborted ? "cancelled-without-report" : "stress-result-unavailable";
    status.partialFailure = true;
  }).finally(() => {
    clearTimeout(timer); clearInterval(poll); ctx.signal.removeEventListener("abort", onStop);
    owned.delete(row.runId);
    if (last.sample) shard.progress = progress(last.sample, Date.now() - started);
    status.state = shard.state = "ended";
    vault.save(row.runId, status, true);
  });
  owned.set(row.runId, { controller, finished });
  void finished.catch(() => {});
  if (ctx.cli) await finished;
  return { ...common(row), ...status, status: outcome(status), approvalId: row.approvalId };
}

function jobProgress(job: OnlineJob) {
  if (!isFullOnlineJob(job) || !job.progress) return;
  const observed = z.number().nonnegative().optional();
  const count = z.number().int().nonnegative();
  const sample = z.object({
    phase: z.enum(["setup", "vu-setup", "warmup", "measurement", "drain", "vu-teardown", "teardown"]).nullish(),
    elapsedMs: observed, atMs: observed, activeVus: observed, completedIterations: observed, startedIterations: observed,
    droppedIterations: observed, rps: observed, cpuPercent: observed, memoryBytes: observed,
    requests: z.object({ started: observed, completed: observed, eligibleCompleted: observed, failed: observed }).optional(),
    stageId: z.string().max(128).nullish(),
    scenarios: z.array(z.object({ index: count.max(15), started: count, passed: count, failed: count, aborted: count }).strict())
      .min(1).max(16).optional(),
    processObservation: z.object({ completeness: z.enum(["complete", "partial"]), started: count, exited: count, peak: count }).optional(),
  }).safeParse(job.progress).data;
  if (!sample) return;
  const { stageId, scenarios, processObservation, ...values } = sample;
  if (scenarios && (scenarios.some((s, i) => s.index !== i || s.passed + s.failed + s.aborted > s.started)
    || scenarios.reduce((n, s) => n + s.started, 0) !== sample.startedIterations
    || scenarios.reduce((n, s) => n + s.passed + s.failed, 0) !== sample.completedIterations)) return;
  return { ...values, stage: stageId, scenarios: scenarioProgress(scenarios, sample.atMs),
    rps: values.rps ?? (values.atMs && values.requests?.completed !== undefined ? values.requests.completed * 1000 / values.atMs : null),
    ...(processObservation && { resources: { processes: processObservation } }) };

}

async function remoteStatus(ctx: OperationContext, row: StressRecord, stop: boolean, status: Status) {
  const capability = executionCapabilityFor(ctx.source);
  if (capability.kind !== "online" || row.spec.location.kind !== "agent") throw new Error("stress-run-unavailable");
  const { member } = capability, context = capability.contextFor(ctx.project.projectId);
  const required = [row.spec.location.agentId, ...(row.spec.location.peerAgentIds ?? [])];
  if (status.shards.length !== required.length) throw new Error("stress-batch-mismatch");
  await Promise.all(status.shards.map(async (shard, i) => {
    const agentId = required[i]!;
    if (agentId !== shard.agentId) throw new Error("stress-agent-mismatch");
    const location = { kind: "agent" as const, agentId };
    delete shard.summary;
    delete shard.progress;
    delete shard.reportState;
    try {
      const intentId = i ? row.runId + "-" + i : row.runId;
      const found = shard.jobId ? await member.status(context, location, shard.jobId, ctx.signal) : await member.findIntent(context, intentId, ctx.signal);
      if (!found || !("jobId" in found) || found.agentId !== agentId || (shard.executionId && shard.executionId !== found.executionId)
        || (shard.jobId && shard.jobId !== found.jobId)) throw new Error("stress-job-unavailable");
      if (isFullOnlineJob(found)) {
        const target = found.task.target;
        if (found.task.contractProjectId !== ctx.project.snapshot.project.id || target.kind !== "stress" ||
          stressDigest(target.plan) !== shard.targetDigest ||
          (required.length > 1 && (target.plan.partition?.id !== row.runId || target.plan.partition.index !== i || target.plan.partition.count !== required.length)))
          throw new Error("stress-job-unavailable");
      }
      const job = found;
      Object.assign(shard, { jobId: job.jobId, executionId: job.executionId, state: job.state, cancelState: job.cancelState, progress: jobProgress(job) });
      delete shard.reason;
      if (isFullOnlineJob(job)) {
        shard.reportState = job.reportState;
        if (job.reportState === "archived") {
          const report = await member.report(context, location, job.jobId, ctx.signal);
          if (report.output?.kind === "stress") shard.summary = stressSummary(report.output.result);
          else shard.reason = "stress-result-unavailable";
        }
      }
    } catch {
      shard.state = "unknown"; shard.reason = stop ? "stop-unconfirmed" : "status-unavailable";
    }
  }));
  if (required.length > 1) {
    try {
      const request = capability.projectRequest?.(ctx.project.projectId, ctx.signal);
      const first = status.shards.find(item => item.jobId);
      if (!request || !first?.jobId) throw new Error("stress-batch-mismatch");
      const ledger = await request("GET", "jobs/" + first.jobId + "/stress-batch", undefined, z.array(OnlineJobSchema).max(8));
      for (const shard of status.shards) {
        const match = ledger.filter(job => {
          const scope = onlineJobScope(job);
          const target = isFullOnlineJob(job) ? job.task.target : undefined;
          return target?.kind === "stress" && target.plan.partition?.id === row.runId && target.plan.partition.index === shard.index &&
            target.plan.partition.count === required.length && stressDigest(target.plan) === shard.targetDigest &&
            job.jobId === shard.jobId && job.agentId === shard.agentId && job.executionId === shard.executionId &&
            scope.workspaceId === context.scope.workspaceId && scope.groupId === context.scope.groupId && scope.projectId === context.scope.projectId;
        });
        if (match.length !== 1) shard.reason ??= "incomplete-batch";
      }
      if (ledger.length > required.length) throw new Error("stress-batch-mismatch");
    } catch {
      for (const shard of status.shards) shard.reason ??= "incomplete-batch";
    }
  }
  // No cancellation until both the live job and (for fleets) the server ledger corroborate ownership.
  if (stop) await Promise.all(status.shards.map(async shard => {
    if (shard.reason || shard.state === "ended" || !shard.jobId || !shard.agentId || shard.cancelState !== "none") return;
    try {
      const stopped = await member.cancel(context, { kind: "agent", agentId: shard.agentId }, shard.jobId, ctx.signal);
      if (!("jobId" in stopped) || stopped.jobId !== shard.jobId || stopped.executionId !== shard.executionId ||
        stopped.agentId !== shard.agentId || (stopped.state !== "ended" && stopped.cancelState === "none"))
        throw new Error("stress-job-unavailable");
      shard.cancelState = stopped.cancelState;
      shard.state = stopped.state;
    } catch { shard.reason = "stop-unconfirmed"; }
  }));
  status.partialFailure = status.shards.some(item => !!item.reason);
  status.state = status.partialFailure ? "unknown" : status.shards.every(item => item.state === "ended") ? "ended"
    : stop ? "stopping" : status.shards.some(item => item.state === "running") ? "running" : "queued";
  // Agent receipts stay queryable, but a saved terminal observation never replaces fresh member authorization.
  stressVault(ctx).save(row.runId, status, status.state === "ended");
}

export async function stressStatus(ctx: OperationContext, runId: string, stop = false) {
  const vault = stressVault(ctx);
  let row = vault.find("runId", runId);
  if (stop && row.stage === "started") ctx.onDispatch?.({ runId });
  if (row.spec.location.kind === "agent") {
    const status = row.status! as Status;
    await remoteStatus(ctx, row, stop, status);
    return { ...common(row), ...status };
  }
  if (stop && row.stage === "started") {
    vault.stop(runId);
    const active = live.get(ctx.source)?.get(runId);
    if (active) { active.controller.abort(); await active.finished; }
    const until = Date.now() + 5000;
    while ((row = vault.find("runId", runId)).stage !== "ended" && Date.now() < until) await delay(100, undefined, { signal: ctx.signal });
  }
  const status = row.status! as Status;
  if (row.stage === "started" && Date.now() - row.heartbeat > 5000) {
    status.state = "unknown"; status.partialFailure = true;
    for (const shard of status.shards) { shard.state = "unknown"; shard.reason = "owner-unreachable"; }
  }
  return { ...common(row), ...status };
}

export async function stressCompare(ctx: OperationContext, runId: string, baselineId: string) {
  async function summaries(id: string) {
    if (id.startsWith("report:") || id.startsWith("local:")) {
      const selected = await ctx.source.getReport(id, {}, ctx.signal, ctx.project.projectId, ctx.project.groupId);
      if (!selected.report || !("iterations" in selected.report)) throw new Error("stress-result-unavailable");
      return [stressSummary(selected.report)];
    }
    const status = await stressStatus(ctx, id);
    if (status.state !== "ended" || !status.shards.every(shard => shard.summary)) throw new Error("stress-result-unavailable");
    return status.shards.map(shard => shard.summary!);
  }
  return { runId, baselineId, ...compareSummaries(await summaries(baselineId), await summaries(runId)) };
}
