import { expect, it } from "vitest";
import { StressPlanSchema } from "@apitern/core/schema";
import { validStressTrial } from "@apitern/execution/contract";
import { matchesStressTrial, toStressTrial } from "../../../src/shared/stressTrial.js";

it("trials preserve all key dependencies, give every lane one VU and cannot hide larger budgets", () => {
  const scenarios = ["publish", "publish", "borrow", "consume"].map((action, i) => ({
    name: String(i), target: { kind: "workflow", workflowId: String(i) }, weight: 1,
    keyFlow: { phase: Math.max(i, 1), action, variable: "orderId" },
    schedule: { load: { kind: "constant-vus", vus: 4 }, maxVus: 4, delayMs: 60, termination: { maxIterations: 500 } },
  }));
  const original = StressPlanSchema.parse({ formatVersion: 1, scenarios, target: scenarios[0]!.target, maxVus: 16,
    load: { kind: "constant-vus", vus: 16 } });
  expect(() => toStressTrial(original, [3])).toThrow("invalid-trial-selection");
  const trial = toStressTrial(original);
  expect(trial.scenarios!.map(row => row.schedule?.termination.maxIterations)).toEqual([1,1,1,2]);
  expect(trial.scenarios!.map(row => row.keyFlow)).toEqual(scenarios.map(s => s.keyFlow));
  expect(matchesStressTrial(trial, original)).toBe(true);
  expect(validStressTrial(trial, 1)).toBe(true);
  expect(validStressTrial(trial, 2)).toBe(false);
  trial.scenarios![1]!.schedule!.termination.maxIterations = 3;
  expect(validStressTrial(trial, 1)).toBe(false);
  expect(matchesStressTrial(trial, original)).toBe(false);
});
