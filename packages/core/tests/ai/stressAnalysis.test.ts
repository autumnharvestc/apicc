import { describe, expect, it } from "vitest";
import { prepareAiContext, type AiContextInput } from "../../src/ai/context.js";
import { parseAnalysisOutput } from "../../src/ai/analysis.js";
import { createProjectSnapshot } from "../../src/assets/snapshot.js";
import { compareStressReports } from "../../src/stress/compare.js";
import { StressReportV2Schema, type StressReportV2 } from "../../src/stress/reportV2.js";
import { contractExecutionIds as ids, createContractExecutionProject } from "../helpers/contractExecutionFixtures.js";
import { stressReportFixture } from "../helpers/stressReport.js";

const snapshot = createProjectSnapshot(createContractExecutionProject("https://example.test"));
const baseInput = {
  purpose: "report-analysis" as const, snapshot, context: snapshot.context, bodySelection: [], reportId: "r1",
  source: { kind: "local" as const, bindingId: "owner", rootIdentity: "workspace", projectId: ids.project, definitionRevision: snapshot.definitionRevision, editRevision: 0 },
};
function preview(report: StressReportV2, options: Partial<Extract<AiContextInput, {purpose:"report-analysis"}>> = {}) {
  return prepareAiContext({ ...baseInput, report, ...options });
}

function make(options: { swapScene?: boolean; swapApi?: boolean; status?: number; threshold?: number; baseline?: boolean; reverse?: boolean } = {}): StressReportV2 {
  const original = stressReportFixture();
  const status = options.status ?? 503;
  const n = options.baseline ? 21 : 84;
  const totals = (eligibleCompleted: number, failed: number) => ({ started: eligibleCompleted, completed: eligibleCompleted, eligibleCompleted, failed });
  const requests = totals(13_800, n);
  const latency = (ms: number) => ({ availability: "available", value: {min:ms,avg:ms,max:ms,p50:ms,p90:ms,p95:ms,p99:ms} });
  const targets = [{kind:"workflow",workflowId:"browser"}, {kind:"workflow",workflowId:"create"}];
  const lanes = ["Browse","Create"].map((name, i) => ({name,weight:1,target:targets[i],schedule:{
    maxVus:1, delayMs:0, termination:{durationMs:1000}, load:{kind:"constant-vus",vus:1},
  }}));
  const scenarios = lanes.map(({name}, i) => {
    const started = i ? 4200 : 9600, failed = i === (options.swapScene ? 0 : 1) ? n : 0;
    return { name, started, passed: started-failed, failed, aborted:0, latency:latency(i ? 1012 : 200), observation:{
      requests:totals(started,failed), dropped:0, peakActiveVus:1, actualStartRate:{availability:"available",value:started},
      startOffsetMs:0,endOffsetMs:1000,stopReason:"duration",trend:[{startOffsetMs:0,endOffsetMs:1000,started,peakActiveVus:1}],
    }};
  });
  const endpoints = lanes.map((_, i) => {
    const failed = i === (options.swapApi ? 0 : 1) ? n : 0;
    return { label:"Orders", collectionId:"collection",apiId:i?"create":"browse",requests:totals(i?4200:9600,failed),
      caseFailures:failed, ungroupedFailures:0, latency:latency(i ? options.baseline ? 420 : 860 : 176),
      errors:failed ? [{ kind:"http",status,count:failed,requestFailures:failed }] : [] };
  });
  const counts = { ...original.caseRows.failures, http:n };
  return StressReportV2Schema.parse({ ...original, projectId:ids.project, runId:options.baseline?"before":"after",
    totalRequests:13800,ok:13800-n,failed:n,requests,eligibleCompletedAttempts:13800,eligibleFailureCounts:counts,failures:counts,
    statusDist:{"200":13800-n,[status]:n},errorKinds:{["HTTP_"+status]:n}, target:targets[0],
    plan:{...original.plan, target:targets[0],scenarios:lanes,maxVus:2,load:{kind:"constant-vus",vus:2},termination:{durationMs:1000},thresholds:{maxP95Ms:options.threshold??500}},
    verdict:{status:"failed", passed:false,violations:[{metric:"businessFailures",actual:n,expected:0,message:"Failed iterations"}]},
    load:{...original.load,maxVus:2}, iterations:{...original.iterations,planned:13800,started:13800,completed:13800,passed:13800-n,failed:n},
    caseRows:{total:13800,ok:13800-n,failed:n,failures:counts}, httpExchanges:{started:13800,completed:13800},
    scenarios,endpoints:options.reverse ? endpoints.reverse() : endpoints,
  });
}

describe("AI stress evidence is scoped to measurements, not configured weights",()=>{
  it.each([
    [{swapScene:true},"stress-scenario"], [{swapApi:true},"stress-endpoint"],
    [{status:504},"stress-distribution"], [{threshold:400},"stress-thresholds"],
  ] as const)("distinguishes %o without changing totals",(change,kind)=>{
    const a = preview(make()), b = preview(make(change));
    expect(a.source.report?.summary).toEqual(b.source.report?.summary);
    const byKind = (view:typeof a) => view.evidence.filter(e=>e.kind===kind);
    expect(byKind(a).length).toBeGreaterThan(0);
    expect(byKind(b)).not.toEqual(byKind(a));
    expect(a.messages).not.toEqual(b.messages);
    const filtered = preview(make(change),{evidenceSelection:[b.evidence.find(e=>e.kind==="stress-requests")!.id]});
    expect(filtered.evidence).toHaveLength(1);
    expect(filtered.messages.find(m=>m.role==="user")?.content).not.toContain(kind);
    expect(() => parseAnalysisOutput(JSON.stringify({conclusion:"ignored",observedFacts:[{evidenceIds:[byKind(a)[0]!.id]}],possibleCauses:[],checks:[],limitations:[]}),filtered.evidence)).toThrow("unknown-evidence");
  });
  it("aligns endpoints by identity, separates request and iteration P95 and validates both sides",()=>{
    const baseline=make({baseline:true,reverse:true}), report=make();
    const comparison={baseline,baselineReportId:"previous",judgment:compareStressReports(baseline,report)};
    const v=preview(report,{comparison});
    const ep=v.evidence.find(e=>e.location==="endpoints[1]")!;
    expect(ep.value).toMatchObject({ requests:{eligibleCompleted:4200,failed:84}, comparison:{
      baselineIndex:0, metrics:{p95Ms:{base:420,candidate:860,absolute:440,relative:440/420},
      errorRate:{base:0.005,candidate:0.02,absolute:0.015}} } });
    expect(v.evidence.find(e=>e.location==="scenarios[1]")?.value).toMatchObject({
      iterationLatency:{value:{p95:1012}}, observation:{requests:{failed:84}},comparison:{metrics:{iterationP95Ms:{candidate:1012}}} });
    expect(v.evidence.find(e=>e.location==="endpoints[0]")?.value).toMatchObject({comparison:{metrics:{errorRate:{relative:null}}}});
    const partial=preview(report,{comparison,evidenceSelection:[ep.id]});
    expect(partial.evidence[0]?.value).not.toHaveProperty("comparison");
    expect(partial.messages.find(m=>m.role==="user")?.content).not.toContain("previous");
  });
  it("keeps the selected ID and redacts a path from an endpoint label",()=>{
    const report=make();
    const one=preview(report), ep=one.evidence.find(e=>e.location==="endpoints[1]")!;
    expect(preview(report,{evidenceSelection:[ep.id]}).evidence).toEqual([ep]);
    report.endpoints![1]!.label="C:\\Users\\private\\order.log";
    const v=preview(report);
    expect(JSON.stringify(v.messages)).not.toContain("order.log");
    expect(JSON.stringify(v.messages)).not.toContain("C:\\");
  });
  it("keeps older reports readable without making up zeroes for groups",()=>{
    const report=stressReportFixture();report.projectId=ids.project;
    const v=preview(report);
    expect(v.evidence.some(e=>e.kind==="stress-endpoint" || e.kind==="stress-scenario")).toBe(false);
    expect(v.omitted).toEqual(expect.arrayContaining([{item:"endpoints",reason:"not-collected"},{item:"scenarios",reason:"not-collected"}]));
  });
  it("does not send workflow arguments, lifecycle mappings, addresses or environment identifiers with a plan",()=>{
    const report=make();
    report.plan.target={kind:"workflow",workflowId:"private-id",inputs:{customer:"private-main"}};
    report.plan.scenarios![0]!.target={kind:"workflow",workflowId:"private-id",inputs:{customer:"private-scenario"}};
    report.plan.environmentId="private-environment";
    report.plan.lifecycle={setup:{workflowId:"private-setup",inputs:{customer:"private-setup-input"},outputs:{account:"private-output"}}};
    report.endpoints![0]!.label="GET https://private-service.example.test/orders?key=private-key";
    const stageId="https://private-stage.example.test/schedule";
    const phase={phase:"measurement" as const,stageId,caseRows:report.caseRows,requests:report.requests,httpExchanges:report.httpExchanges};
    const point={startOffsetMs:0,endOffsetMs:1000,rps:report.rps,latency:report.latency,
      caseRows:report.caseRows,requests:report.requests,httpExchanges:report.httpExchanges};
    report.phases.push({...point,...phase,durationMs:1000});
    report.timeline.buckets.push({...point,sources:[phase]});
    report.nodes.push({workflowId:"private-workflow",key:"private-key",nodeId:"private-node",other:false,visits:1,
      passed:1,failed:0,skipped:0,aborted:0,requests:report.requests,requestLatency:report.latency,nodeLatency:report.latency});
    const before=JSON.stringify(report), v=preview(report);
    expect(JSON.stringify(v)).not.toMatch(/private-|customer|account/);
    expect(v.evidence.find(f=>f.kind==="stress-nodes")?.value).toMatchObject([{index:0,visits:1}]);
    expect(v.evidence.find(f=>f.kind==="stress-plan")?.value).toMatchObject({
      target:{kind:"workflow"},scenarios:[{name:"Browse",schedule:{load:{vus:1}}},{name:"Create",weight:1}],
      lifecycle:{setup:{configured:true}},
    });
    expect(JSON.stringify(report)).toBe(before);
  });
});
