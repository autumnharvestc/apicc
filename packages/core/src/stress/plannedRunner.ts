import { assertPreparedStressExecution, type PreparedStressExecution, type StressExecutionDeps } from "./execution.js";
import { runStressSchedule } from "./loadScheduler.js";
import { StressReportV2Schema, type StressReportV2 } from "./reportV2.js";
import { validateWorkflowRunOptions } from "../workflow/plan.js";
import { createGeneratorMetricsCollector } from "./generatorMetrics.js";
import { endpointKey } from "./endpointSchema.js";
import { stressEnvironmentFingerprint } from "./environmentFingerprint.js";
import { JsonValueSchema, StringRecordSchema } from "../contract/schemaNode.js";

export async function runStressPlan(prepared: PreparedStressExecution, deps: StressExecutionDeps): Promise<StressReportV2> {
  assertPreparedStressExecution(prepared);
  const { compiled, run } = prepared;
  deps.evidence.configureStressBudget(compiled.metricPlan.evidence);
  const plan = compiled.plan;
  const environmentFingerprint = stressEnvironmentFingerprint(run.snapshot, compiled);
  // Keep the target name from the same immutable definition as the actual request.
  const targets = compiled.targets.filter(item => item.role === "target");
  function label(target: typeof plan.target, index: number) {
    const selected = targets[index]?.requests[0];
    return target.kind === "workflow" ? run.snapshot.project.workflows.find(item => item.id === target.workflowId)?.name
      : selected ? [run.snapshot.project.collections.find(item => item.id === target.collectionId)?.name,
        selected.asset.contract.metadata.name, selected.testCase.name].filter(Boolean).join(" / ") : undefined;
  }
  const targetLabel = plan.scenarios?.map(s => s.name).join(" · ") ?? label(plan.target, 0);
  const targetInputs = StringRecordSchema(JsonValueSchema).parse(plan.target.kind === "workflow" ? plan.target.inputs ?? {} : {});
  const validateTargetInputs = (inputs: Parameters<StressExecutionDeps["createVu"]>[1]) => {
    if (plan.target.kind === "case") { if (Object.values(inputs).some((value) => typeof value !== "string")) throw new Error("Case initial inputs must be strings"); }
    else {
      const workflow = compiled.workflowPlans[0]!.workflows.find((w) => w.id === compiled.workflowPlans[0]!.rootWorkflowId)!;
      validateWorkflowRunOptions(workflow, { inputs });
    }
  };
  const collector = createGeneratorMetricsCollector();
  let report: StressReportV2 | undefined;
  try {
  const summary = await runStressSchedule(compiled.schedule, { ...deps, execution: { allocation: prepared.allocation, targetInputs, lifecycle: plan.lifecycle, thresholds: plan.thresholds, validateTargetInputs } });
  const audit = deps.gate.audit?.();
  report = StressReportV2Schema.parse({ ...summary, formatVersion: 2, runId: deps.runId, projectId: compiled.projectId, definitionRevision: compiled.definitionRevision,
    ...(targetLabel ? { targetLabel } : {}), concurrency: compiled.schedule.maxVus, plan: compiled.plan, target: compiled.plan.target, environmentId: compiled.plan.environmentId ?? null,
    environmentFingerprint, connectionMode: compiled.plan.connectionMode, thresholds: compiled.plan.thresholds,
    eligibleCompletedAttempts: summary.requests.eligibleCompleted,
    measurementWindow: { startWallMs: summary.startedAt, endWallMs: summary.finishedAt, monotonicDurationMs: summary.durationMs, eligibleCompletedAttempts: summary.requests.eligibleCompleted },
    incomplete: Object.values(summary.completeness).some((part) => !part.complete),
    safety: { targetOrigins: audit?.targetOrigins ?? [], availability: audit?.incomplete ? "partial" : audit?.targetOrigins.length ? "available" : "unavailable",
      ...(!audit?.targetOrigins.length ? { unavailableReason: "没有样本携带目标安全采集" } : {}), run: { requestedConcurrency: compiled.schedule.requested.maxRequestConcurrency ?? compiled.schedule.effective.maxRequestConcurrency,
        effectiveConcurrency: compiled.schedule.effective.maxRequestConcurrency, requestedMaxRps: compiled.schedule.requested.maxRps, effectiveMaxRps: compiled.schedule.effective.maxRps, connectionMode: plan.connectionMode } },
    dataIdentity: { digest: run.preparedTestData?.digest ?? null, datasetIds: [...new Set([
      ...run.preparedTestData?.selections.flatMap(selection => selection.datasetId ? [selection.datasetId] : []) ?? [],
      ...compiled.targets.flatMap(target => target.requests.flatMap(({ testCase: { dataDriver } }) =>
        dataDriver && "kind" in dataDriver ? [dataDriver.datasetId] : [])),
    ])] } });
  report.generator = collector.stop();
  if (deps.consoleSampler) {
    if (deps.consoleSampler.trial) report.load.trial = true;
    report.consoleSamples = deps.consoleSampler.project(deps.evidence.boundary());
  }
  if (report.scenarios && plan.scenarios) {
    for (const [i, row] of report.scenarios.entries()) row.targetLabel = label(plan.scenarios[i]!.target, i);
  }
  // Bind names to the compiled snapshot. Never resolve old reports against today's project.
  if (report.nodes.length) {
    const observed = new Set(report.nodes.filter(row => !row.other).map(row => row.key));
    const labels: NonNullable<StressReportV2["nodeLabels"]> = [];
    for (const workflowPlan of compiled.workflowPlans) {
      const requests = new Map(workflowPlan.conservativeExecutions.terms.map(term =>
        [JSON.stringify([term.workflowId, term.nodeId]), workflowPlan.selections[term.selectionIndex]]));
      for (const workflow of workflowPlan.workflows) for (const [index, node] of workflow.nodes.entries()) {
        const key = JSON.stringify([workflow.id, node.id]);
        if (!observed.delete(key)) continue;
        const request = requests.get(key);
        const name = node.label?.trim() || (request && [request.asset.contract.metadata.name, request.testCase.name].filter(Boolean).join(" / "));
        labels.push({ key, workflow: workflow.name.trim() || undefined, node: name || undefined, step: index + 1 });
      }
    }
    if (labels.length) report.nodeLabels = labels;
  }
  if (report.endpoints?.length) {
    const names = new Map(compiled.targets.flatMap(target => target.requests.map(request =>
      [endpointKey(request.collectionId, request.apiId), request.asset.contract.metadata.name] as const)));
    for (const row of report.endpoints) {
      const name = names.get(endpointKey(row.collectionId, row.apiId));
      if (name) row.label = name;
    }
  }
  report = deps.evidence.projectStressReport(report); return report;
  } finally { collector.stop(); }
}
