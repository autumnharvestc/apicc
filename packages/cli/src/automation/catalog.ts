import { getEffectiveCaseRequest,resolveExecutionEnvironment,redactAiText, type AiApiLocator, type ApiAsset, type ContractFolder } from "@apicc/core";
import type { DeepReadonly } from "@apicc/core/assets/context";
import type { McpPrepareInput, McpSavedTarget } from "../mcp/execution.js";
import type { McpProjectRead, McpSource } from "../mcp/source.js";
import { targetReference } from "./scope.js";

type ApiRow = { api: DeepReadonly<ApiAsset>; apiPath: string; locator: AiApiLocator; directory: string[] };
export function* apis(project: McpProjectRead): Generator<ApiRow> {
  const prefix = "groups/" + project.groupId + "/projects/" + project.projectId;
  function* descend(container: DeepReadonly<ContractFolder>, path: string, collectionId: string,
                    folderIds: string[], directory: string[]): Generator<ApiRow> {
    const names = [...directory,redactAiText(container.name)];
    for (const api of container.apis) yield { api, apiPath: path+"/apis/"+api.contract.id, directory:names,
      locator:{ collectionId, folderIds, apiId:api.contract.id } };
    for (const child of container.folders)
      yield* descend(child,path+"/folders/"+child.id,collectionId,[...folderIds,child.id],names);
  }
  for (const collection of project.snapshot.project.collections)
    yield* descend(collection,prefix+"/collections/"+collection.id,collection.id,[],[]);
}
export const caseId = (apiId:string,id:string,scope:string) =>
  ["case",apiId,encodeURIComponent(id),encodeURIComponent(scope)].join(":");

export interface CatalogFilter {
  kind?: string; name?: string; method?: string; path?: string; tag?: string; status?: string;
  directory?: string; executable?: boolean;
}
export interface CatalogItem {
  assetId:string; assetRef?:string; kind:string; id:string; name:string; targetRef?:string;
  apiName?:string; apiPath?:string; directory?:string[]; method?:string; path?:string;
  tags?:string[]; status?:string; locator?:AiApiLocator & {caseId:string;scope:string};
}
export function matches(row: CatalogItem, query: CatalogFilter) {
  const contains = (s:string | undefined,q:string | undefined) => !q || Boolean(s?.toLowerCase().includes(q.toLowerCase()));
  return (!query.kind || query.kind===row.kind) && contains(row.name,query.name)
    && (!query.method || query.method.toUpperCase()===row.method?.toUpperCase())
    && contains(row.path,query.path) && contains(row.directory?.join("/"),query.directory)
    && (!query.tag || row.tags?.includes(query.tag)) && (!query.status || row.status===query.status)
    && (query.executable===undefined || query.executable===Boolean(row.targetRef));
}

export function* catalog(source: McpSource, project: McpProjectRead, filter: CatalogFilter = {}): Generator<CatalogItem> {
  const ref = (id:string) => targetReference(source,project,id);
  const referenced = (row:CatalogItem) => ({...row,assetRef:ref(row.assetId).replace("target:","asset:")});
  for (const {api,apiPath,locator,directory} of apis(project)) {
    const {id,metadata,request} = api.contract;
    const common = {apiPath,directory,method:"method" in request ? request.method : request.protocol,
      path:redactAiText(request.path),tags:metadata.tags.map(t=>redactAiText(t)),status:metadata.status};
    const summary = {...common,id,assetId:"api:"+id,kind:"api",name:redactAiText(metadata.name)};
    if(matches(summary,filter)) yield referenced(summary);
    for (const saved of api.cases) {
      const assetId=caseId(id,saved.id,saved.scope);
      const row={...common,id:saved.id,assetId,kind:"case",name:redactAiText(saved.name),
        apiName:summary.name,locator:{...locator,caseId:saved.id,scope:saved.scope},targetRef:ref(assetId)};
      if(matches(row,filter)) yield referenced(row);
    }
  }
  for (const kind of ["models","components","workflows","datasets","suites","environments"] as const) {
    for(const item of project.snapshot.project[kind] ?? []) {
      const assetId=kind+":"+item.id;
      const row={id:item.id,assetId,kind,name:redactAiText(item.name),
        ...((kind==="workflows" || kind==="suites") ? {targetRef:ref(assetId)} : {})};
      if(matches(row,filter)) yield referenced(row);
    }
  }
}

export function resolveTarget(source: McpSource, project: McpProjectRead, ref:string): McpSavedTarget {
  for(const row of catalog(source,project,{executable:true})) {
    if(row.targetRef!==ref) continue;
    if(row.kind==="suites") return {kind:"suite",suiteId:row.id,allowDraft:false};
    if(row.kind==="workflows") return {kind:"workflow",workflowId:row.id};
    if(row.locator) {
      const {caseId,scope,collectionId,apiId,folderIds} = row.locator;
      const locator={workspaceId:project.workspaceId,groupId:project.groupId,projectId:project.snapshot.project.id,
        collectionId,apiId,folderIds:[...folderIds]};
      return {kind:"debug",invocation:{mode:"case",locator,case:{...locator,caseId,scope}}};
    }
  }
  throw new Error("target-unavailable");
}

export function selectTarget(source:McpSource, project:McpProjectRead, ref?:string, target?:McpSavedTarget) {
  if (!ref && !target) throw new Error("target-unavailable");
  if (!ref) return target!;
  const saved = resolveTarget(source,project,ref);
  if (!target) return saved;
  if (saved.kind==="debug" && target.kind==="debug") {
    const {case:expected, locator}=saved.invocation;
    const isMatch=(candidate:typeof locator)=>Object.entries(locator).every(([key,value]) =>
      JSON.stringify(candidate[key as keyof typeof locator])===JSON.stringify(value));
    const actual=target.invocation.case;
    if (isMatch(target.invocation.locator) && isMatch(actual)
      && expected.caseId===actual.caseId && expected.scope===actual.scope) return target;
  }
  if (saved.kind==="suite" && target.kind==="suite" && target.suiteId===saved.suiteId) return target;
  if (saved.kind==="workflow" && target.kind==="workflow" && target.workflowId===saved.workflowId) return target;
  throw new Error("target-unavailable");
}

/** A preview shows the declared origin only. Never include URL credentials or resolved personal variables. */
export function selectionFacts(project:McpProjectRead,input:McpPrepareInput) {
  const target=input.target;
  const outer=input.environmentId;
  const inner=target.kind==="debug"?target.invocation.environmentId:undefined;
  const environmentSource=outer!==undefined?(inner!==undefined?"both":"outer"):(inner!==undefined?"inner":"none");
  if(target.kind!=="debug") return {environmentSource};
  const locator=target.invocation.case;
  for(const {api} of apis(project)){
    if(api.contract.id!==locator.apiId) continue;
    const saved=api.cases.find(row=>row.id===locator.caseId && row.scope===locator.scope);
    if(!saved) break;
    const request=getEffectiveCaseRequest(api,saved);
    const resolved=resolveExecutionEnvironment(project.snapshot.project,locator.collectionId,outer??inner);
    const address=request.baseUrl||resolved.baseUrl;
    let destination="unresolved";
    if(address && !address.includes("{{")){
      try { const url=new URL(address);
        if(["http:","https:","ws:","wss:"].includes(url.protocol)) destination=url.origin;
      } catch { /* leave unresolved for runtime templates */ }
    }
    return {environmentSource,destination,requestSelection:saved.requestOverride?"case-override":"definition",
      originSource:request.baseUrl?"request":"environment",protocol:request.protocol,method:"method" in request?request.method:undefined,
      dataDriver:saved.dataDriver?"kind" in saved.dataDriver?"dataset":"file":"none",
      setupCount:saved.preOperations.length,teardownCount:saved.postOperations.length,assertions:saved.assertions.length};
  }
  return {environmentSource};
}

// Normalize once at the authority boundary, before any snapshot, material or execution session.
export function checkedInput(project:McpProjectRead, input:McpPrepareInput):McpPrepareInput {
  const target=input.target;
  if(input.expectedRevision !== undefined && project.revision !== input.expectedRevision) throw new Error("target-unavailable");
  if(target.kind!=="debug") return input;
  const {invocation}=target;
  for(const id of [invocation.locator,invocation.case]) {
    if(id.workspaceId!==project.workspaceId || id.groupId!==project.groupId || id.projectId!==project.snapshot.project.id)
      throw new Error("mcp-target-scope-mismatch");
  }
  if(input.environmentId!==undefined && invocation.environmentId!==undefined && input.environmentId!==invocation.environmentId)
    throw new Error("mcp-environment-conflict");
  const environmentId=input.environmentId ?? invocation.environmentId;
  if(environmentId===undefined) return input;
  if(!project.snapshot.project.environments.some(e=>e.id===environmentId)) throw new Error("mcp-environment-unavailable");
  return {...input,environmentId,target:{...target,invocation:{...invocation,environmentId}}};
}
