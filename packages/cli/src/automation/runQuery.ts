import {createHash} from "node:crypto";
import {z} from "zod";
import type {McpSource,McpProjectRead,McpRun} from "../mcp/source.js";
import {scopeFailure} from "./scope.js";
import {targetCatalog} from "./catalog.js";
import {createPager} from "../mcp/pagination.js";
import {projectReportPage} from "../mcp/reportSections.js";

const text=z.string().min(1).max(256).optional();
export const runFilters=z.object({name:text,kind:text,actor:text,location:z.enum(["local","agent"]).optional(),agent:text,
  state:text,verdict:text,from:z.string().datetime({offset:true}).optional(),to:z.string().datetime({offset:true}).optional()});
export type RunFilters=z.infer<typeof runFilters>;
export function runTargetKey(target:{kind:string;workflowId?:string;suiteId?:string;invocation?:unknown}){
  const item=target.invocation as {case?:{apiId?:string;caseId?:string;scope?:string}}|undefined;
  const saved=item?.case;
  const id=target.workflowId??target.suiteId??(saved&&[saved.apiId,saved.caseId,saved.scope]);
  return id&&createHash("sha256").update(JSON.stringify([target.kind,id])).digest("hex");
}
const word=(v:unknown)=>typeof v==="string"?v:undefined;
export function verdict(summary:Record<string,unknown>|undefined){
  if(!summary)return;
  const state=word(summary.verdict)??word(summary.status);
  if(state&&["failed","passed","aborted","cancelled","skipped"].includes(state))return state;
  if(Number(summary.failed)>0)return "failed";
  if(Number(summary.passed)>0)return "passed";
}
export function describeRuns(source:McpSource,project:McpProjectRead,rows:McpRun[]):McpRun[]{
  const targets=new Map<string,string>();
  if(rows.some(row=>row.targetKey&&!row.name))for(const a of targetCatalog(source,project)){
    const key=runTargetKey(a.kind==="case"?{kind:"debug",invocation:{case:a.locator}}:a.kind==="workflows"?
      {kind:"workflow",workflowId:a.id}:{kind:"suite",suiteId:a.id});
    if(key)targets.set(key,a.name);
  }
  return rows.map(row=>{
    const name=row.name??(row.targetKey?targets.get(row.targetKey):undefined);
    return {...row,...(name&&{name,nameSource:row.nameSource??"current-project"}),
      ...(row.location?.kind==="agent"?{currentManifestHash:project.manifestHash}
        :{currentDefinitionRevision:project.snapshot.definitionRevision})};
  });
}
export async function filterRuns(source:McpSource,project:McpProjectRead,rows:McpRun[],raw:RunFilters|undefined,signal:AbortSignal){
  rows=describeRuns(source,project,rows);
  if(!raw||!Object.keys(raw).length)return rows;
  const f=runFilters.parse(raw),match:McpRun[]=[];
  if(f.from&&f.to&&Date.parse(f.from)>Date.parse(f.to))throw Error("invalid-time-range");
  const pager=createPager();
  try{
    for(const row of rows){
      signal.throwIfAborted();
      const {location}=row;
      if(f.state&&f.state!==row.state||f.location&&f.location!==location?.kind||
        f.agent&&(location?.kind!=="agent"||location.agentId!==f.agent)||f.actor&&row.actor!==f.actor)continue;
      const name=row.name;
      if(f.name&&!name?.toLowerCase().includes(f.name.toLowerCase()))continue;
      let facts=row;
      if((f.verdict&&!row.verdict||f.kind&&!row.kind||(f.from||f.to)&&!row.startedAt&&!row.submittedAt)&&row.reportState==="archived"){
        try{
          const report=await source.getReport(row.runId,{},signal,project.projectId,project.groupId);
          if(report.project.preferenceKey!==project.preferenceKey)throw Error("project-scope-mismatch");
          const summary=projectReportPage(report,{section:"summary",limit:1},pager).items[0];
          facts={...row,kind:row.kind??word(summary?.kind),verdict:row.verdict??verdict(summary),
            startedAt:row.startedAt??report.report?.startedAt};
        }catch(error){
          signal.throwIfAborted();
          const problem=scopeFailure(error instanceof Error?error.message:"",(error as {status?:number}|null)?.status);
          // A denied or unbound report is not proof that no matching execution exists.
          if(!problem)throw error;
          if(!["report-expired","report-not-retained","report-not-archived"].includes(problem.code))throw Error(problem.code);
        }
      }
      if(f.kind&&facts.kind!==f.kind||f.verdict&&facts.verdict!==f.verdict)continue;
      const time=facts.submittedAt?Date.parse(facts.submittedAt):typeof facts.startedAt==="number"?facts.startedAt:Date.parse(facts.startedAt??"");
      if((f.from||f.to)&&!Number.isFinite(time)||f.from&&time<Date.parse(f.from)||f.to&&time>Date.parse(f.to))continue;
      match.push({...facts,name});
    }
    return match;
  }finally{pager.clear();}
}
