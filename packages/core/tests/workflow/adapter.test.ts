import { describe, expect, it } from "vitest";
import { workflowToRunResult } from "../../src/workflow/adapter.js";
import type { WorkflowRunResult } from "../../src/workflow/runner.js";
import { reportingUnits } from "../../src/report/units.js";

const sample: WorkflowRunResult = {
  workflowId: "wf", workflowName: "条件流", status: "enabled",
  nodeResults: [
    { nodeId: "n1", label: "one", kind: "request", state: "passed", outcome: { apiId: "a", apiName: "a", caseId: "t", caseName: "one-用例", passed: true, durationMs: 3, assertions: [] } },
    { nodeId: "n2", label: "占位", kind: "noop", state: "noop" },
    { nodeId: "n3", label: "skip", kind: "request", state: "skipped", skipReason: "condition-pruned" },
    { nodeId: "n4", label: "bad", kind: "request", state: "failed", outcome: { apiId: "a", apiName: "a", caseId: "t", caseName: "bad-用例", passed: false, durationMs: 1, assertions: [{ pass: false, message: "eq 失败" }] } },
  ],
  total: 4, passed: 2, failed: 1, skipped: 1,
  warnings: ["边 n2 → n3 条件不满足"], startedAt: "2026-09-02T00:00:00Z", finishedAt: "2026-09-02T00:00:01Z",
};

describe("workflowToRunResult", () => {
  it("reports a v2 invocation once while retaining every failed attempt and deduplicating aggregate aliases", () => {
    const identity = { invocationId: "child", parentInvocationId: "root", invocationPath: [{ workflowId: "wf" }, { workflowId: "leaf", nodeId: "loop", iteration: 0, handler: "onError" as const }], nodeVisitId: "visit", attempt: 1 };
    const first = { ...sample.nodeResults[3]!.outcome!, ...identity, nodeId: "request" };
    const last = { ...first, attempt: 2, passed: true };
    const child: WorkflowRunResult = { ...sample, ...identity, nodeResults: [{ ...identity, nodeId: "request", kind: "request", state: "passed", outcomes: [first, last] }], verdict: "passed", failed: 0 };
    const result = workflowToRunResult({ ...sample, invocationId: "root", invocationPath: [{ workflowId: "wf" }], verdict: "passed", failed: 0,
      nodeResults: [{ nodeId: "loop", kind: "loop", state: "passed", outcomes: [first, last], childInvocations: [child] }] });
    expect(result.reportingMode).toBe("workflow-invocation-v2");
    expect(result.cases.map((row) => [row.nodeId, row.attempt, row.passed])).toEqual([["request", 1, false], ["request", 2, true]]);
    expect(result.failed).toBe(1);
    expect(reportingUnits(result).summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
  });
  it("映射真实请求行并保留 noop/skipped 的节点身份与独立计数", () => {
    const r = workflowToRunResult(sample);
    expect(r.collectionName).toBe("条件流");
    expect(r.total).toBe(2);
    expect(r.cases).toHaveLength(2);
    expect(r.cases[0]!.caseName).toBe("one-用例");
    expect(r.cases[1]!.passed).toBe(false);
    expect(r.workflow).toMatchObject({ total: 4, passed: 2, failed: 1, skipped: 1 });
    expect(r.workflow?.entries[1]).toMatchObject({ entryId: "n2", label: "占位", state: "noop" });
    expect(r.workflow?.entries[2]).toMatchObject({ entryId: "n3", state: "skipped", skipReason: "condition-pruned" });
    expect(r.skipped).toBe(0);
    expect(r.failed).toBe(1);
    expect(r.cases[1]!.assertions.some((a) => !a.pass)).toBe(true);
    expect(reportingUnits(r).summary).toMatchObject({ total: 1, failed: 1, entryDiagnostics: 0 });
    expect(r.warnings).toEqual(["边 n2 → n3 条件不满足"]);
  });

  it("展开节点 outcomes 为完整数据行并按三态计数", () => {
    const r = workflowToRunResult({
      ...sample,
      nodeResults: [{
        nodeId: "rows", label: "批量", kind: "request", state: "failed",
        outcomes: [
          { apiId: "a", apiName: "同一接口", caseId: "c", caseName: "行一", row: 1, passed: true, durationMs: 1, assertions: [] },
          { apiId: "a", apiName: "同一接口", caseId: "c", caseName: "行二", row: 2, passed: false, durationMs: 1, assertions: [{ pass: false, message: "断言失败" }] },
          { apiId: "a", apiName: "同一接口", caseId: "c", caseName: "行三", row: 3, passed: true, durationMs: 1, assertions: [] },
        ],
      }, {
        nodeId: "empty", label: "占位", kind: "noop", state: "noop",
      }, {
        nodeId: "pruned", label: "裁剪", kind: "request", state: "skipped", skipReason: "condition-pruned",
      }],
      total: 0, passed: 0, failed: 0, skipped: 0,
    });

    expect(r.cases).toHaveLength(3);
    expect(r.cases.slice(0, 3).map((c) => c.row)).toEqual([1, 2, 3]);
    expect(r.cases.slice(0, 3).every((c) => c.nodeId === "rows")).toBe(true);
    expect(r.total).toBe(r.passed + r.failed + (r.skipped ?? 0));
    expect(r.passed).toBe(2);
    expect(r.failed).toBe(1);
    expect(r.skipped).toBe(0);
    expect(r.workflow?.entries[1]).toMatchObject({ entryId: "empty", state: "noop" });
    expect(r.workflow?.entries[2]).toMatchObject({ entryId: "pruned", state: "skipped" });
  });

  it("清理失败但请求行通过时保留两者并判定调用失败", () => {
    const r = workflowToRunResult({
      ...sample, invocationId: "cleanup", verdict: "failed", reportingMode: "workflow-invocation-v2",
      nodeResults: [{
        nodeId: "route", label: "路由", kind: "request", state: "failed",
        failureKind: "script", error: "清理脚本失败",
        outcomes: [{ apiId: "a", apiName: "请求", caseId: "c", caseName: "成功行", row: 7, passed: true, durationMs: 2, assertions: [] }],
      }],
      total: 0, passed: 0, failed: 0, skipped: 0,
    });

    expect(r.cases).toHaveLength(1);
    expect(r.cases[0]!.passed).toBe(true);
    expect(r.workflow?.entries[0]).toMatchObject({ entryId: "route", failureKind: "script", error: "清理脚本失败" });
    expect(r.failed).toBe(0);
    expect(reportingUnits(r).summary).toEqual({ total: 1, passed: 0, failed: 1, skipped: 0, entryDiagnostics: 0 });
  });

  it("支持单个 outcome并给相同接口的节点附带 nodeId", () => {
    const r = workflowToRunResult({
      ...sample,
      nodeResults: [
        { nodeId: "left", kind: "request", state: "passed", outcome: { apiId: "a", apiName: "同一接口", caseId: "c", caseName: "同一用例", row: 4, passed: true, durationMs: 1, assertions: [] } },
        { nodeId: "right", kind: "request", state: "passed", outcome: { apiId: "a", apiName: "同一接口", caseId: "c", caseName: "同一用例", row: 4, passed: true, durationMs: 1, assertions: [] } },
      ],
      total: 0, passed: 0, failed: 0, skipped: 0,
    });

    expect(r.cases.map((c) => c.nodeId)).toEqual(["left", "right"]);
    expect(r.cases.map((c) => c.row)).toEqual([4, 4]);
  });
});
