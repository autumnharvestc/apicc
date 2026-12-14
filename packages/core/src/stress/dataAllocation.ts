import type { ProjectSnapshot } from "../assets/snapshot.js";
import type { PreparedTestData } from "../testing/dataModel.js";
import { readPreparedCaseData } from "../testing/data.js";
import type { CompiledStressPlan, CompiledStressTarget } from "./execution.js";
import type { StressPlan } from "./plan.js";
import type { StressLoadSummary } from "./reportV2.js";
import { stressScenarioIndex, stressVuOwner } from "./scenarios.js";

/** Fail before dispatch. A workflow's node selection is independent of the case row allocator. */
export function checkAllocationTargets(snapshot: ProjectSnapshot, plan: StressPlan, targets: readonly CompiledStressTarget[]) {
  if (!plan.dataAllocation && !plan.partition) return;
  const directSources = new Set<string>(), nodeSources = new Set<string>();
  for (const target of targets) for (const request of target.requests) {
    const driver = request.testCase.dataDriver;
    const direct = target.role === "target" && !target.workflowId;
    if (plan.partition && driver && (!direct || !plan.dataAllocation || !("kind" in driver)))
      throw new Error("Stress data allocation across agents requires a direct case with an allocated project dataset");
    if (driver && plan.dataAllocation) {
      const key = "kind" in driver ? "dataset:" + driver.datasetId : "file:" + driver.sourcePath;
      if ((direct ? nodeSources : directSources).has(key))
        throw new Error("Stress data allocation cannot share a source with independent workflow node selection");
      (direct ? directSources : nodeSources).add(key);
    }
    if (!direct || !plan.dataAllocation) continue;
    if (!driver) throw new Error("Stress data allocation requires a data source for every direct case");
    if ("kind" in driver) {
      const matching = snapshot.project.datasets?.filter(dataset => dataset.id === driver.datasetId);
      if (matching?.length !== 1 || matching[0]!.rows.length < (plan.partition?.count ?? 1))
        throw new Error("Stress data allocation requires one nonempty dataset with at least one row per agent");
    }
  }
}

/** Only small numeric source references leave preparation. Never put file paths or cells in the report. */
export function bindAllocation(compiled: CompiledStressPlan, snapshot: ProjectSnapshot, prepared: PreparedTestData) {
  const { plan } = compiled;
  if (!plan.dataAllocation) return;
  const { count: stride, index: offset } = plan.partition ?? { count: 1, index: 0 };
  const datasets = new Map<string, number>();
  const nodes = new Set<string>();
  const rows: number[] = [];
  const sources: (number | null)[] = [];
  for (const target of compiled.targets) {
    const direct = target.role === "target" && !target.workflowId;
    if (!direct && target.role === "target") sources.push(null);
    for (const selection of target.dataSelections) {
      const source = readPreparedCaseData(snapshot, prepared, selection.locator);
      if (!source) {
        if (direct) throw new Error("Stress data allocation is missing its prepared source");
        continue;
      }
      const key = source.kind === "file" && process.platform === "win32" ? source.key.toLowerCase() : source.key;
      if (!direct) { nodes.add(key); continue; }
      if (source.rows.length < stride) throw new Error("Stress data allocation requires at least one prepared row per agent");
      if (!datasets.has(key)) {
        datasets.set(key, rows.length);
        rows.push(Math.ceil((source.rows.length - offset) / stride));
      }
      sources.push(datasets.get(key)!);
    }
  }
  if ([...nodes].some(key => datasets.has(key)))
    throw new Error("Stress data allocation cannot share a source with independent workflow node selection");
  if (!rows.length || sources.length !== (plan.scenarios?.length ?? 1))
    throw new Error("Stress data allocation does not match the case selection");
  return Object.freeze({ ...plan.dataAllocation, stride, offset, sources: Object.freeze(sources), rows: Object.freeze(rows),
    scenarioVuCounts: compiled.metricPlan.scenarioVuCounts, scenarios: plan.scenarios, partition: plan.partition });
}

export type BoundAllocation = NonNullable<ReturnType<typeof bindAllocation>>;

/** New counters for every run including trials. Only admitted launches (including warmup) claim rows. */
export function createRowAllocator(binding: BoundAllocation) {
  const { mode, exhaustion, sources, scenarios, offset, stride } = binding;
  const pools = binding.rows.map(size => ({ size, next: 0, fixed: new Map<string, number>() }));
  const summary: NonNullable<StressLoadSummary["dataAllocation"]> = { availableRows: binding.rows.reduce((n, size) => n + size, 0), distinctRows: 0,
    warmupAssignments: 0, measurementAssignments: 0 };
  return {
    summary,
    claim(vuId: string, iterationId: string, warmup: boolean): number | null | undefined {
      const index = binding.scenarioVuCounts ? stressVuOwner(binding.scenarioVuCounts, vuId)
        : scenarios ? stressScenarioIndex(scenarios, iterationId, binding.partition) : 0;
      const source = sources[index];
      if (source === null) return undefined; // Workflow nodes retain their own row selection.
      if (source === undefined) throw new Error("Stress data allocation source missing");
      const pool = pools[source]!;
      let row = pool.fixed.get(vuId);
      if (row === undefined) {
        if (pool.next >= pool.size && exhaustion === "stop") {
          summary.exhaustedAt = { phase: warmup ? "warmup" : "measurement", ...(scenarios && { scenario: index }) };
          return null;
        }
        if (pool.next < pool.size) summary.distinctRows++;
        // Interleave agents, then wrap inside this agent's slice even for uneven row counts.
        row = offset + stride * (pool.next++ % pool.size);
        if (mode === "per-vu") pool.fixed.set(vuId, row);
      }
      if (warmup) summary.warmupAssignments++; else summary.measurementAssignments++;
      return row;
    },
  };
}
