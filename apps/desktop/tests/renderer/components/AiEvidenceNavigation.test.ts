import { expect, it } from "vitest";
import type { AiEvidence, CaseOutcome } from "@apitern/core";
import { debugEvidence, reportCaseIndex, stressSection } from "../../../src/renderer/src/ai/evidenceNavigation.js";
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
it("selects the original authorised report row including invocation and retry, never an equal definition or another record",()=>{
  const make=(attempt:number,invocationId:string):CaseOutcome=>({
    apiId:"orders",apiName:"Orders",caseId:"status",caseName:"OK",scope:"base",passed:false,
    durationMs:10,row:1,suiteRow:3,entryId:"entry",assertions:[],attempt,invocationId,nodeVisitId:"visit",
  });
  const cases=[make(1,"a"),make(2,"a"),make(2,"b")];
  const selected=evidence("case-outcome","cases[1]",cases[1]);
  const approved=[selected];
  expect(reportCaseIndex(selected,approved,cases)).toBe(1);
  expect(reportCaseIndex(selected,[],cases)).toBeUndefined();
  expect(reportCaseIndex({...selected,location:"cases[0]"},approved,cases)).toBeUndefined();
  expect(reportCaseIndex(selected,approved,[cases[0]!,cases[2]!,cases[1]!])).toBeUndefined();
  expect(reportCaseIndex(selected,approved,[cases[1]!,cases[0]!])).toBeUndefined();
  const child=evidence("response-status","cases[1].evidence.response.status",409);
  expect(reportCaseIndex(child,[child],cases)).toBeUndefined();
  expect(reportCaseIndex(child,[child,selected],cases)).toBe(1);
  const contradiction=evidence("execution-identity","cases[1].evidence.identity",{projectId:"foreign"});
  expect(reportCaseIndex(child,[child,selected,contradiction],cases)).toBeUndefined();
});
