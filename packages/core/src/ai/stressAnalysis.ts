import { endpointKey, type Endpoint } from "../stress/endpointSchema.js";
import { isStressReportV2 } from "../stress/compare.js";
import type { StressLatencyMetric, StressReportV2, StressRequests, ReadableStressReport } from "../stress/reportV2.js";
import type { AiContextInput } from "./context.js";
import { findProjectApi } from "../workflow/references.js";
import { redactAiText } from "./contractView.js";

type ReportInput = Extract<AiContextInput,{ purpose:"report-analysis" }>;
const p95 = (latency:StressLatencyMetric) => latency.availability==="available" ? latency.value.p95 : null;
const failed = (requests?:StressRequests) => requests?.eligibleCompleted ? requests.failed / requests.eligibleCompleted : null;
function difference(base:number|null,candidate:number|null) {
  const absolute = base===null || candidate===null ? null : candidate-base;
  const relative = !base || absolute===null ? null : absolute/base;
  return { base,candidate,absolute,relative:relative!==null && Number.isFinite(relative) ? relative : null };
}
function identity(row:Endpoint){return endpointKey(row.collectionId,row.apiId);}
function approvedLabel(raw:string) {
  // A custom name isn't a trusted contract path. Drop address, filesystem
  // and query details even when they contain no recognizable credential.
  return redactAiText(raw).split(/[?#]/,1)[0]!
    .replace(/(?:\w+:)?\/\/[^\s]+|(?:^|\s)\/[^\s]+|\b(?:\d{1,3}\.){3}\d{1,3}\b/g," [REDACTED]")
    .trim().slice(0,160);
}
export function stressField(report:StressReportV2,field:keyof StressReportV2){
  const stage=<T extends {stageId:string|null}>(row:T)=>({...row,stageId:row.stageId===null?null:approvedLabel(row.stageId)});
  switch(field){
    case "phases":return report.phases.map(stage);
    case "timeline":return {...report.timeline,buckets:report.timeline.buckets.map(row=>({...row,sources:row.sources.map(stage)}))};
    case "nodes":return report.nodes.map(({other,visits,passed,failed,aborted,skipped,requests,requestLatency,nodeLatency},index)=>
      ({index,other,visits,passed,failed,aborted,skipped,requests,requestLatency,nodeLatency}));
    default:return report[field];
  }
}
/** Do not serialize user inputs, output mappings, variable names, project
 * identifiers or environment IDs into the evidence for a configured plan. */
export function safeStressPlan(plan:StressReportV2["plan"]){
  const {formatVersion,maxVus,termination,warmupMs,thinkTimeMs,pacingMs,gracefulStopMs,
    maxRequestConcurrency,maxRps,connectionMode,thresholds,stopPolicy,dataAllocation,dataPolicy}=plan;
  const load=(value:typeof plan.load)=>value.kind==="stages"?
    {...value,stages:value.stages.map(s=>({...s,id:approvedLabel(s.id)}))}:value;
  const roles=["setup","vuSetup","vuTeardown","teardown"] as const;
  return {
    formatVersion,target:{kind:plan.target.kind},load:load(plan.load),maxVus,termination,
    warmupMs,thinkTimeMs,pacingMs,gracefulStopMs,maxRequestConcurrency,maxRps,
    connectionMode,thresholds,stopPolicy,dataAllocation,dataPolicy,
    ...(plan.lifecycle?{lifecycle:Object.fromEntries(roles.filter(role=>plan.lifecycle![role]).map(role=>[role,{configured:true}]))}:{}),
    ...(plan.scenarios?{scenarios:plan.scenarios.map(({name,weight,target,schedule,keyFlow})=>({
      name:approvedLabel(name),weight,target:{kind:target.kind},
      ...(schedule?{schedule:{...schedule,load:load(schedule.load)}}:{}),
      ...(keyFlow?{keyFlow:{phase:keyFlow.phase,action:keyFlow.action}}:{}),
    }))}:{}),
  };
}
/** A contract hint is never an observed URL. Don't resolve against a newer definition or send actual values. */
function endpointContract(input:ReportInput, report:StressReportV2, row:Endpoint) {
  if(!row.apiId || !row.collectionId || input.snapshot.definitionRevision!==report.definitionRevision) return;
  const found=findProjectApi(input.snapshot.project,row.apiId);
  if(!found || found.collection.id!==row.collectionId)return;
  const request=found.api.contract.request;
  if(request.protocol!=="http" || input.excludeFields?.includes("path"))return;
  const path=request.path.split(/[?#]/,1)[0]!;
  if(!/^\/(?!\/)/.test(path) || path.length>300 || /[\\\r\n]/.test(path))return;
  // Keep route vocabulary and structural parameters. Values, opaque slugs,
  // address fragments and literal segments following credentials stay out.
  const safePath=redactAiText(path).split("/").map((part,i,parts)=>{
    if(!part)return part;
    if(/^(?:token|key|auth|secret|password|session|access[-_]?token)$/i.test(parts[i-1]??""))return "{…}";
    if(/^\{[A-Za-z_][\w-]{0,31}\}$/.test(part)||/^:[A-Za-z_][\w-]{0,31}$/.test(part))return "{…}";
    return /^[a-zA-Z][a-zA-Z_-]{0,19}$|^v\d{1,3}$/.test(part)?part:"{…}";
  }).join("/");
  return { method: request.method, path: safePath };
}
/**
 * Keep per-observation facts independently selectable. Never use configured
 * weights to apportion failures, or assume a scenario denotes one endpoint.
 * Equality of scenario identity/order is already checked by compareStressReports.
 */
export function addStressObservations(input:ReportInput, report:ReadableStressReport, baseline:ReadableStressReport|undefined,
  add:(kind:string,location:string,value:unknown)=>void, omitted:{item:string;reason:string}[]) {
  const v2=isStressReportV2(report) ? report : undefined;
  const base=baseline && isStressReportV2(baseline) ? baseline : undefined;
  const missing = (item:string)=>omitted.push({item,reason:v2?"not-collected":"legacy-not-collected"});
  if(!v2?.scenarios) missing("scenarios");
  if(!report.endpoints) missing("endpoints");
  // These distributions have different denominators. A transport error is
  // not necessarily a timeout and may not have an HTTP status.
  add("stress-distribution","statusDist",{
    statusDist:report.statusDist, errorKinds:report.errorKinds,
    eligibleFailureCounts:report.eligibleFailureCounts, eligibleCompleted:v2?.requests.eligibleCompleted ?? report.eligibleCompletedAttempts,
  });
  const thresholds=report.thresholds ?? v2?.plan.thresholds;
  if(thresholds) add("stress-thresholds","thresholds",{thresholds});
  if(v2?.scenarios) for(const [index,row] of v2.scenarios.entries()) {
    const previous=base?.scenarios?.[index];
    const comparison=previous && previous.name===row.name ? {baselineIndex:index,metrics:{
      iterationP95Ms:difference(p95(previous.latency),p95(row.latency)),
      errorRate:difference(failed(previous.observation?.requests),failed(row.observation?.requests)),
      failedIterations:difference(previous.failed,row.failed),
    }} : undefined;
    const {started,passed,failed:failedIterations,aborted,latency,observation}=row;
    add("stress-scenario","scenarios["+index+"]",{
      index, name:approvedLabel(row.name), started,passed,failed:failedIterations,aborted,
      iterationLatency:latency, ...(observation?{observation}:{}),
      ...(comparison?{comparison}:{}),
    });
  }
  if(!report.endpoints) return;
  // Opaque ordinals preserve identity across reordering without exposing
  // collection keys, API IDs, or matching two rows by their display names.
  const identities=report.endpoints.map(identity).sort();
  const bases=new Map(base?.endpoints?.map((row,index)=>[identity(row),{row,index}]));
  for(const [index,row] of report.endpoints.entries()){
    const prev=row.apiId!==null && row.collectionId!==null ? bases.get(identity(row)) : undefined;
    const comparison=prev ? {baselineIndex:prev.index,metrics:{
      p95Ms:difference(p95(prev.row.latency),p95(row.latency)),
      errorRate:difference(failed(prev.row.requests),failed(row.requests)),
      requestFailures:difference(prev.row.requests.failed,row.requests.failed),
    }} : undefined;
    const contract=v2 && endpointContract(input,v2,row);
    add("stress-endpoint","endpoints["+index+"]",{
      index, endpoint:row.apiId===null?null:identities.indexOf(identity(row))+1,
      ...(row.label?{label:approvedLabel(row.label)}:{}),...(contract?{contract}:{}),
      requests:row.requests,caseFailures:row.caseFailures,latency:row.latency,
      ungroupedFailures:row.ungroupedFailures,errors:row.errors.map(({kind,status,count,requestFailures})=>({kind,status,count,requestFailures})),
      ...(comparison?{comparison}:{}),
    });
  }
}
