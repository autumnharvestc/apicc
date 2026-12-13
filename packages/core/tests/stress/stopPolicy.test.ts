import { expect, it } from "vitest";
import { createStopMonitor } from "../../src/stress/stopPolicy.js";
import { StressPlanSchema } from "../../src/stress/plan.js";

const common = { windowSeconds: 1, consecutiveWindows: 2, minSamples: 4 };
it("resets on too few samples, a healthy window or a gap", () => {
  const monitor = createStopMonitor({ ...common, maxFailureRate: .5 }, 0);
  for (const [i, count] of [4, 2, 4, 4, 4, 4].entries()) {
    for (let j = 0; j < count; j++) monitor.complete(i !== 3 || j < 2, 10);
    const hit = monitor.check((i + 1) * 1000, 0, 0);
    if (i < 5) expect(hit).toBeUndefined();
    else expect(hit?.reason).toBe("iteration-failure");
  }
});
it("uses nearest-rank P95 without retaining a list of samples", () => {
  const monitor = createStopMonitor({ ...common, maxP95Ms: 100, consecutiveWindows: 1 }, 0);
  for (let j = 0; j < 20; j++) monitor.complete(false, j === 19 ? 101 : 100);
  expect(monitor.check(1000, 20, 0)).toBeUndefined();
  for (let j = 0; j < 20; j++) monitor.complete(false, j >= 18 ? 101 : 90);
  expect(monitor.check(2000, 40, 0)).toMatchObject({ reason: "iteration-p95", limit: 100, observed: .1, samples: 20 });
});
it("samples CPU by elapsed time and never infers multiple overloaded windows from a single pause", () => {
  let cpu = 1;
  const monitor = createStopMonitor({ ...common, maxCpuPercent: 90 }, 0, () => cpu);
  cpu += 3900;
  expect(monitor.check(4000, 0, 0)).toBeUndefined();
  cpu += 100;
  expect(monitor.check(5000, 0, 0)).toBeUndefined();
  cpu += 980;
  expect(monitor.check(6000, 0, 0)).toBeUndefined();
  cpu += 980;
  expect(monitor.check(7000, 0, 0)).toMatchObject({ reason: "coordinator-cpu", observed: 98, limit: 90 });
});
it("rejects empty, unbounded and invalid stop policies at the plan boundary", () => {
  const plan = { formatVersion: 1, target: { kind: "workflow", workflowId: "w" }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 3 } };
  expect(StressPlanSchema.safeParse({ ...plan, stopPolicy: { ...common, maxFailureRate: 0 } }).success).toBe(true);
  for (const fields of [{}, { maxFailureRate: 2 }, { maxP95Ms: -1 }, { windowSeconds: 0, maxP95Ms: 1 }, { maxCpuPercent: 0 }])
    expect(StressPlanSchema.safeParse({ ...plan, stopPolicy: { ...common, ...fields } }).success).toBe(false);
});
