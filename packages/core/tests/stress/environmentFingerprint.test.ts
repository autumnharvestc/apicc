import { describe, expect, it } from "vitest";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { compareStressReports } from "../../src/stress/compare.js";
import { stressEnvironmentFingerprint } from "../../src/stress/environmentFingerprint.js";
import { compileStressPlan } from "../../src/stress/execution.js";
import { renderStressHtml } from "../../src/stress/html.js";
import { StressPlanSchema } from "../../src/stress/plan.js";
import { parseStressReport } from "../../src/stress/reportV2.js";
import { contractExecutionIds as ids, createContractExecutionProject } from "../helpers/contractExecutionFixtures.js";
import { stressReportFixture } from "../helpers/stressReport.js";

function projectFixture() {
  const project = createContractExecutionProject("http://127.0.0.1");
  project.environments[0]!.extends = "shared";
  project.environments[0]!.baseUrls = {};
  project.environments.push({ id: "parent", name: "shared", variables: { token: "private-token", region: "north" },
    baseUrls: { [ids.collection]: "http://127.0.0.1" } });
  return project;
}
function reportFor(project: ReturnType<typeof projectFixture>, environmentId?: string) {
  const snapshot = createProjectSnapshot(project);
  const plan = StressPlanSchema.parse({ formatVersion: 1, environmentId,
    target: { kind: "workflow", workflowId: ids.workflow }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } });
  const environmentFingerprint = stressEnvironmentFingerprint(snapshot, compileStressPlan(snapshot, plan));
  return { ...stressReportFixture(), runId: snapshot.definitionRevision, plan, target: plan.target, projectId: project.id, definitionRevision: snapshot.definitionRevision,
    environmentId: environmentId ?? null, environmentFingerprint };
}

describe("stress environment identity", () => {
  it("compares the selected definition and inherited variables and URLs independently of unrelated revisions and key order", () => {
    const project = projectFixture();
    const base = reportFor(project, ids.environment);
    expect(base.environmentFingerprint).toMatch(/^[a-f0-9]{64}$/);
    project.environments[1]!.variables = { region: "north", token: "private-token" };
    project.environments.push({ id: "other", name: "other", variables: {}, baseUrls: {} });
    expect(compareStressReports(base, reportFor(project, ids.environment))).toMatchObject({ directlyComparable: true, notices: ["revision-changed"] });
    project.environments[1]!.variables.token = "replacement-token";
    const candidate = reportFor(project, ids.environment);
    const comparison = compareStressReports(base, candidate);
    expect(comparison).toMatchObject({ directlyComparable: false, mismatches: ["environment"], notices: ["revision-changed"] });
    const html = renderStressHtml(candidate, comparison);
    expect(html).toContain("环境不同（ID 或配置发生变化）");
    expect(html).toContain("Environment fingerprint");
    expect(html).not.toMatch(/private-token|replacement-token/);
    project.environments[1]!.baseUrls[ids.collection] = "http://127.0.0.1:9090";
    const changed = reportFor(project, ids.environment);
    expect(changed.environmentFingerprint).not.toBe(candidate.environmentFingerprint);
    project.environments[0]!.variables.region = "south";
    expect(reportFor(project, ids.environment).environmentFingerprint).not.toBe(changed.environmentFingerprint);
  });
  it("tracks project globals, variable layers and effective base URLs even without an explicit environment", () => {
    const project = projectFixture(), base = reportFor(project);
    project.environments[0]!.variables.region = "other";
    expect(reportFor(project).environmentFingerprint).toBe(base.environmentFingerprint);
    for (const change of [
      () => project.variables.foo = "bar",
      () => project.globals.query[0]!.value = "other",
      () => project.collections[0]!.variables.baseUrl = "http://127.0.0.1:9010",
      () => project.collections[0]!.folders[0]!.folders[0]!.apis[0]!.contract.request.baseUrl = "http://127.0.0.1:9020",
    ]) {
      const before = reportFor(project);
      change();
      expect(compareStressReports(before, reportFor(project))).toMatchObject({ directlyComparable: false, mismatches: ["environment"] });
    }
  });
  it("preserves deltas without inferring an environment match from missing, malformed or abbreviated evidence", () => {
    const base = stressReportFixture(), historical = structuredClone(base);
    delete historical.environmentFingerprint;
    for (const [a, b] of [[historical, base], [base, historical], [historical, historical]] as const)
      expect(compareStressReports(parseStressReport(a), parseStressReport({ ...b, runId: "candidate" }))).toMatchObject({
        directlyComparable: false, notices: ["environment-definition-not-compared"], mismatches: [], metrics: { rps: { absolute: 0 } },
      });
    expect(() => parseStressReport({ ...base, environmentFingerprint: "invalid" })).toThrow();
    expect(compareStressReports(base, { ...base, runId: "candidate", environmentFingerprint: "a".repeat(8) + "b".repeat(52) + "aaaa" }).directlyComparable).toBe(false);
  });
  it("keeps individual partitions distinct from one another and standalone runs", () => {
    const single = stressReportFixture(), part = structuredClone(single);
    part.plan.partition = { id: ids.project, count: 2, index: 0 };
    const next = structuredClone(part);
    next.plan.partition!.index = 1;
    for (const other of [next, single])
      expect(compareStressReports(parseStressReport(part), parseStressReport({ ...other, runId: "candidate" }))).toMatchObject({ directlyComparable: false, mismatches: ["data"] });
  });
});
