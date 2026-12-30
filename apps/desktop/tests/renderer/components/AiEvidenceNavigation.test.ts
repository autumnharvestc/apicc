import { expect, it } from "vitest";
import type { AiEvidence } from "@apitern/core";
import { debugEvidence, stressSection } from "../../../src/renderer/src/ai/evidenceNavigation.js";
const evidence = (kind: string, location: string, value: unknown = null): AiEvidence =>
  ({ purpose: "report-analysis", id: "e", state: "collected", kind, location, value });
it("A12 maps captured response evidence to the actual nonsequential exchange order and assertions", () => {
  const actual = { exchanges: [{ order: 42 }], outcomes: [{ assertions: [{ pass: false }] }] };
  expect(debugEvidence(evidence("response-status", "exchanges[0].response.status"), actual)).toEqual({ panel: "exchanges", order: 42 });
  expect(debugEvidence(evidence("debug-outcome", "outcomes[0]"), actual)).toEqual({ panel: "assertions", index: 0 });
  expect(debugEvidence(evidence("response-status", "exchanges[1].response.status"), actual)).toBeUndefined();
  expect(debugEvidence(evidence("debug-exchange", "exchanges[0]", { order: 21 }), actual)).toBeUndefined();
});
it("A14 accepts only supported local stress sections", () => {
  expect(stressSection(evidence("stress-phases", "phases"))).toBe("stress-trend");
  expect(stressSection(evidence("stress-plan", "plan"))).toBe("stress-scenario-results");
  expect(stressSection(evidence("unsafe", "phases"))).toBeUndefined();
});
