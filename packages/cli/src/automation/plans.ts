import {createHash} from "node:crypto";
import {z} from "zod";
import {compileWorkflowPlan,prepareTestData,resolveSuitePlan,validateSuiteData,validateWorkflowRunOptions,
  testDataSelectionsForRequests,workflowPlanRequests,redactAiText,resolveExecutionEnvironment,selectEffectiveCases,type JsonValue} from "@apitern/core";
import {ExecutionLocationSchema} from "@apitern/execution/contract";
import {apis,catalog,caseId,resolveTarget} from "./catalog.js";
import type {Operation} from "./operations.js";
import {projectReference} from "./scope.js";
import type {McpProjectRead,McpSource} from "../mcp/source.js";
import type {McpSavedTarget,McpPrepareInput} from "../mcp/execution.js";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";

const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const planOptions=z.object({inputs:z.record(z.string(),z.json()).optional(),
  maxConcurrency:z.number().int().min(1).max(32).optional(),timeoutMs:z.number().int().min(1).max(3600000).optional(),
  datasetId:z.string().uuid().optional()}).strict();
export type PlanOptions=z.infer<typeof planOptions>;
export function configuredTarget(source:McpSource,p:McpProjectRead,targetRef:string,options:PlanOptions):McpSavedTarget{
  const saved=resolveTarget(source,p,targetRef);
  const {inputs,maxConcurrency,timeoutMs,datasetId}=planOptions.parse(options);
  // Saved case clients may also carry the invocation-level environment. Do
  // not accept any override of the saved request, locator, or execution scope.
  if(saved.kind==="debug" && inputs!==undefined){
    const inner=z.object({environmentId:z.string().min(1).max(512)}).strict().safeParse(inputs);
    if(!inner.success || maxConcurrency!==undefined || timeoutMs!==undefined || datasetId!==undefined)
      throw Error("target-unavailable");
    return {...saved,invocation:{...saved.invocation,environmentId:inner.data.environmentId}};
  }
  if((saved.kind!=="workflow"&&(inputs!==undefined||maxConcurrency!==undefined||timeoutMs!==undefined))||
    (saved.kind!=="suite"&&datasetId!==undefined))throw Error("target-unavailable");
  if(saved.kind==="workflow")return {...saved,...inputs&&{inputs:inputs as Record<string,JsonValue>},
    ...maxConcurrency&&{maxConcurrency},...timeoutMs&&{timeoutMs}};
  if(saved.kind==="suite"&&datasetId)return {...saved,datasetId};
  return saved;
}

// Locate a stale explicit reference with the same owner and effective-case rules
// used by the runner. Keep user-supplied IDs, values and raw compiler text private.
function planProblem(p:McpProjectRead,id:string,environmentId:string|undefined,error:unknown):never {
  if(error instanceof Error && error.name==="WorkflowPlanError"){
    if("code" in error && error.code==="retry-side-effects")throw Error("workflow-repeat-approval-required");
    throw Error("workflow-plan-invalid");
  }
  const suite=p.snapshot.project.suites?.find(item=>item.id===id);
  if(suite?.selection.kind==="explicit"){
    const key=(row:{apiId:string;collectionId:string;folderIds:readonly string[]})=>
      JSON.stringify([row.collectionId,row.folderIds,row.apiId]);
    const found=new Map([...apis(p)].map(row=>[key(row.locator),row.api]));
    const effective=environmentId??suite.environmentId;
    for(const [index,entry] of suite.selection.entries.entries()){
      if(entry.kind==="workflow"){
        try {compileWorkflowPlan(p.snapshot,entry.workflowId,{environmentId:effective,allowDraft:true});}
        catch {throw Error("suite-invalid-workflow-"+(index+1));}
      }else{
        const api=found.get(key(entry));
        const chain=resolveExecutionEnvironment(p.snapshot.project,entry.collectionId,effective).chain;
        if(!api||selectEffectiveCases(api.cases,chain,entry.caseId).length!==1)
          throw Error("suite-invalid-case-"+(index+1));
      }
    }
  }
  throw Error("suite-plan-invalid");
}

type Scope={environmentId?:string;location:McpPrepareInput["location"]};
export async function previewPlan(source:McpSource,p:McpProjectRead,target:McpSavedTarget,scope:Scope){
  if(target.kind==="debug")return;
  const {snapshot}=p,cap=executionCapabilityFor(source);
  if(cap.kind==="local"&&scope.location.kind==="agent")throw Error("local-source-agent-not-supported");
  const {environmentId,location}=scope;
  const id=target.kind==="suite"?target.suiteId:target.workflowId;
  const plan=target.kind==="suite"?(()=>{
    try {return resolveSuitePlan(snapshot,id,{environmentId,datasetId:target.datasetId,allowDraft:true});}
    catch(error){return planProblem(p,id,environmentId,error);}
  })():undefined;
  const workflowIds=plan?plan.entries.flatMap(e=>e.workflowId?[e.workflowId]:[]):[id];
  const effective=plan?.environmentId??environmentId;
  const workflows=workflowIds.map(w=>{
    try{return compileWorkflowPlan(snapshot,w,{environmentId:effective,allowDraft:true});}
    catch(error){return planProblem(p,id,effective,error);}
  });
  const unique=new Map(workflows.flatMap(w=>w.workflows.map(item=>[item.id,item] as const)));
  const draftIds=[...unique.values()].filter(w=>w.status==="draft").map(w=>w.id);
  const root=target.kind==="workflow"?unique.get(id):undefined;
  if(root&&target.kind==="workflow")validateWorkflowRunOptions(root,target);
  const selections=plan?.selections??testDataSelectionsForRequests(snapshot,workflowPlanRequests(snapshot,workflows[0]!),effective);
  // The service may inspect embedded project data. Never resolve a project file against gateway or user cwd.
  if(cap.kind!=="local"){
    const available=new Map([...apis(p)].map(r=>[r.locator.apiId,r.api]));
    for(const s of selections){
      const {apiId,caseId,scope}=s.locator;
      const saved=available.get(apiId)?.cases.find(row=>row.id===caseId&&row.scope===scope);
      if(!saved)throw Error("target-unavailable");
      const driver=saved.dataDriver;
      if(driver&&!("kind" in driver))throw Error("mcp-local-input-material-unavailable");
    }
  }
  const data=await prepareTestData(snapshot,selections,{workspaceRoot:cap.kind==="local"?cap.root:process.cwd()});
  const suite=plan?validateSuiteData(plan,data):undefined;
  const rows=new Map([...catalog(source,p,{kind:"case"})].map(r=>[r.assetId,r]));
  const items=selections.map(({locator:l},index)=>{
    const row=rows.get(caseId(l.apiId,l.caseId,l.scope));
    if(!row)throw Error("target-unavailable");
    return {index,targetRef:row.targetRef,name:row.name,apiName:row.apiName,scope:l.scope};
  });
  const projectRef=projectReference(source,p);
  const key=target.kind==="suite"?[id,target.datasetId]:[id,target.inputs,target.maxConcurrency,target.timeoutMs];
  const approval=hash([projectRef,p.revision,target.kind,key,effective,location.kind,location.kind==="agent"?location.agentId:null,data.digest,draftIds]);
  return {projectRef,revision:p.revision,environmentId:effective??null,location,kind:target.kind,items,
    ...(suite&&{outerRows:suite.outerRows,entries:suite.entries,plannedExecutions:suite.plannedExecutions,failFast:plan!.failFast}),
    ...(root&&target.kind==="workflow"&&{maxConcurrency:target.maxConcurrency??root.limits.maxConcurrency,
      timeoutMs:target.timeoutMs??root.limits.timeoutMs,inputNames:Object.keys(target.inputs??{}),bounds:workflows[0]!.conservativeExecutions}),
    nodes:[...unique.values()].reduce((n,w)=>n+w.nodes.length,0),
    workflows:[...unique.values()].map(w=>({id:w.id,name:redactAiText(w.name),status:w.status,
      nodes:w.nodes.map(n=>({id:n.id,kind:n.kind}))})),
    sources:data.sources.map(s=>({rows:s.rows.length,legacyEmptyFallback:s.legacyEmptyFallback})),digest:data.digest,
    requiresApproval:draftIds.length!==0,...draftIds.length&&{approval,draftIds}};
}
export async function approvedPlan(source:McpSource,p:McpProjectRead,target:McpSavedTarget,scope:Scope,approval?:string){
  const plan=await previewPlan(source,p,target,scope);
  if(target.kind==="debug")return {target,plan};
  if(plan?.requiresApproval&&approval!==plan.approval){
    if(approval||target.allowDraft)throw Error("confirmation-mismatch");
    return {plan};
  }
  if(!plan?.requiresApproval&&(target.allowDraft||approval))throw Error("confirmation-mismatch");
  return {plan,target:plan?.requiresApproval?{...target,allowDraft:true as const}:target};
}
export const planOperations:Operation[]=(["suite","workflow"] as const).map(kind=>({
  name:kind+"-preview",access:"read",description:kind==="suite"?"核对测试套件的实际用例、数据行和工作流范围":"核对工作流输入、并发、超时、子流程和草稿授权范围",
  input:planOptions.extend({targetRef:z.string().min(1),location:ExecutionLocationSchema,environmentId:z.string().optional()}),
  async execute(c,{targetRef,location,environmentId,...options}){
    if(c.remote&&location.kind!=="agent")throw Error("operation-forbidden");
    const target=configuredTarget(c.source,c.project,targetRef,options);
    if(target.kind!==kind)throw Error("target-unavailable");
    return (await previewPlan(c.source,c.project,target,{location,environmentId}))!;
  }
}));
