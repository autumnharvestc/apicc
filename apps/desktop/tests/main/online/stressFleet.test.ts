import { expect, it } from "vitest";
import { StressPlanSchema } from "@apitern/core/schema";
import { partitionStress, aggregateFleet, fleetPassed } from "../../../src/shared/online/stressFleet.js";
const id = "a25e19b5-2bdc-4eda-94b3-955b6094a522";
const base = StressPlanSchema.parse({ formatVersion: 1, target: {kind:"workflow", workflowId:"flow"}, maxVus:7,
  load:{kind:"constant-vus",vus:5}, termination:{maxIterations:11}, maxRequestConcurrency:5, maxRps:7 });
const caps = { concurrency:5, rps:7 };
it("checks the final job and execution evidence even when the uploaded report passed", () => {
  const job = { cancelState: "none", summary: { verdict:"passed", evidenceComplete:true } };
  const uploaded = { executionFact:"started", verdict:"passed" };
  expect(fleetPassed(job, uploaded)).toBe(true);
  expect(fleetPassed({ ...job, cancelState:"confirmed" }, uploaded)).toBe(false);
  expect(fleetPassed({ ...job, summary:{...job.summary,verdict:"cancelled"} }, uploaded)).toBe(false);
  expect(fleetPassed({ ...job, summary:{verdict:"passed"} }, uploaded)).toBe(false);
  expect(fleetPassed(job,{...uploaded,executionFact:"uncertain"})).toBe(false);
});
it("conserves integer budgets and load across independent hosts", () => {
  const plans = partitionStress(base, id, 3, caps);
  expect(plans.map(p=>p.maxVus)).toEqual([3,2,2]);
  expect(plans.map(p=>p.load)).toEqual([2,2,1].map(vus=>({kind:"constant-vus",vus})));
  expect(plans.map(p=>p.termination.maxIterations)).toEqual([4,4,3]);
  expect(plans.map(p=>p.maxRequestConcurrency)).toEqual([2,2,1]);
  expect(plans.map(p=>p.maxRps)).toEqual([3,2,2]);
  expect(()=>partitionStress({...base,maxRps:1},id,2,caps)).toThrow();
  expect(plans.reduce((n,p)=>n+p.maxRps!,0)).toBeCloseTo(7);
  expect(plans.map(p=>p.partition?.index)).toEqual([0,1,2]);
  expect(base).not.toHaveProperty("partition");
  expect(() => partitionStress(plans[0]!,id,2,caps)).toThrow();
  expect(() => partitionStress({...base, lifecycle:{setup:{workflowId:"pay"}}},id,2,caps)).toThrow();
  expect(() => partitionStress({...base, termination:{maxIterations:1}},id,2,caps)).toThrow();
});
it("does not turn missing, skewed, failed or repeated shards into a pass", () => {
  const row = {index:0, requests:4, failed:0, completed:2, passed:true, start:1, end:201};
  const next = {...row,index:1,requests:3,start:5};
  expect(aggregateFleet(2,[row,next])).toMatchObject({state:"passed", requests:7, completed:4, spread:4});
  expect(aggregateFleet(2,[row]).state).toBe("incomplete");
  expect(aggregateFleet(2,[row,row]).state).toBe("incomplete");
  expect(aggregateFleet(2,[row,{...next,start:501,end:800}]).state).toBe("incomplete");
  expect(aggregateFleet(2,[row,{...next,passed:false}]).state).toBe("failed");
});
