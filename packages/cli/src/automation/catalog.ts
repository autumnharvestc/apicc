import { getEffectiveCaseRequest,inspectWorkflowClosure,resolveExecutionEnvironment,redactAiText,WorkflowPlanError, type AiApiLocator, type ApiAsset, type ContractFolder } from "@apitern/core";
import type { DeepReadonly } from "@apitern/core/assets/context";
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
  apiCount?:number;folderIds?:readonly string[];collectionId?:string;
  apiName?:string; apiPath?:string; directory?:string[]; method?:string; path?:string;
  tags?:string[]; status?:string; locator?:AiApiLocator & {caseId:string;scope:string};
}
const aliases = new Map([
  ["cases","case"],["apis","api"],["folder","folders"],["collection","collections"],
  ["suite","suites"],["environment","environments"],["dataset","datasets"],["workflow","workflows"],
  ["component","components"],["model","models"],["agent","agents"],
]);
export const catalogKind = (kind?:string) => kind && (aliases.get(kind) ?? kind);
const catalogTags = (tags: readonly string[], inherited: readonly string[] = []) =>
  [...new Set([...inherited,...tags.map(tag => redactAiText(tag))])];
export function matches(row: CatalogItem, query: CatalogFilter, executable = Boolean(row.targetRef)) {
  const contains = (s:string | undefined,q:string | undefined) => !q || Boolean(s?.toLowerCase().includes(q.toLowerCase()));
  return (!query.kind || catalogKind(query.kind)===row.kind) && contains(row.name,query.name)
    && (!query.method || query.method.toUpperCase()===row.method?.toUpperCase())
    && contains(row.path,query.path) && contains(row.directory?.join("/"),query.directory)
    && (!query.tag || row.tags?.includes(query.tag)) && (!query.status || row.status===query.status)
    && (query.executable===undefined || query.executable===executable);
}

export function assetPage<T extends {items:unknown[]}>(page:T,projectRef:string,filter:CatalogFilter) {
  const filtered = Object.entries(filter).some(([key,value])=>key!=="kind"&&value!==undefined&&value!==false&&value!=="");
  const next = filtered ? "请放宽筛选条件，或核对项目引用。"
    : filter.kind==="agents" ? "请在管理台核对该项目的代理分配和权限。"
    : "请核对项目和资产分类，或先在客户端创建或导入资产。";
  return {projectRef,...page,...(!page.items.length&&{next})};
}

export function* catalog(source: McpSource, project: McpProjectRead, filter: CatalogFilter = {}): Generator<CatalogItem> {
  const ref = (id:string) => targetReference(source,project,id);
  const referenced = (row:CatalogItem) => ({...row,assetRef:ref(row.assetId).replace("target:","asset:")});
  for (const {api,apiPath,locator,directory} of apis(project)) {
    const {id,metadata,request} = api.contract;
    const common = {apiPath,directory,...locator,method:"method" in request ? request.method : request.protocol,
      path:redactAiText(request.path),tags:catalogTags(metadata.tags),status:metadata.status};
    const summary = {...common,id,assetId:"api:"+id,kind:"api",name:redactAiText(metadata.name)};
    if(matches(summary,filter)) yield referenced(summary);
    for (const saved of api.cases) {
      const assetId=caseId(id,saved.id,saved.scope);
      const effective=getEffectiveCaseRequest(api,saved);
      const row={...common,id:saved.id,assetId,kind:"case",scope:saved.scope,name:redactAiText(saved.name),
        tags:catalogTags(saved.tags??[],common.tags),
        method:"method" in effective?effective.method:effective.protocol,path:redactAiText(effective.path),
        apiName:summary.name,locator:{...locator,caseId:saved.id,scope:saved.scope},targetRef:ref(assetId)};
      if(matches(row,filter)) yield referenced(row);
    }
  }
  function* visit(collectionId:string,node:DeepReadonly<ContractFolder>,folderIds:string[],parents:string[]):Generator<CatalogItem> {
    const name=redactAiText(node.name),directory=[...parents,name];
    const kind=folderIds.length?"folders":"collections";
    const row={id:node.id,assetId:kind+":"+node.id,kind,name,collectionId,folderIds,directory,apiCount:node.apis.length};
    if(matches(row,filter))yield referenced(row);
    for(const child of node.folders)yield* visit(collectionId,child,[...folderIds,child.id],directory);
  }
  if(!filter.kind||filter.kind==="collections"||filter.kind==="folders")
    for(const root of project.snapshot.project.collections)yield* visit(root.id,root,[],[]);
  // Only the executable filter needs this check. Core follows nested calls, rejects
  // recursion and requires draft approval without choosing an execution environment.
  const workflows = new Map<string,boolean>();
  function executableWorkflow(id:string) {
    if (!workflows.has(id)) {
      try {
        const closure = inspectWorkflowClosure(project.snapshot.project,id,{},"enablement");
        for (const child of closure.workflowIds) workflows.set(child,true);
      } catch (error) {
        if (!(error instanceof WorkflowPlanError)) throw error;
        workflows.set(id,false);
      }
    }
    return workflows.get(id)!;
  }
  for (const kind of ["models","components","workflows","datasets","suites","environments"] as const) {
    if (filter.kind && catalogKind(filter.kind)!==kind) continue;
    for(const item of project.snapshot.project[kind] ?? []) {
      const assetId=kind+":"+item.id;
      const row={id:item.id,assetId,kind,name:redactAiText(item.name),
        ...("tags" in item ? {tags:catalogTags(item.tags)} : {}),
        ...("status" in item ? {status:item.status} : {}),
        ...((kind==="workflows" || kind==="suites") ? {targetRef:ref(assetId)} : {})};
      let executable = Boolean(row.targetRef);
      if (filter.executable!==undefined) {
        if (kind==="workflows") executable = executableWorkflow(item.id);
        if ("selection" in item && item.selection.kind==="explicit")
          executable = item.selection.entries.every(entry=>entry.kind!=="workflow" || executableWorkflow(entry.workflowId));
      }
      if(matches(row,filter,executable)) yield referenced(row);
    }
  }
}

export function* targetCatalog(source: McpSource, project: McpProjectRead) {
  // Keep draft references available for preview, explicit approval and past runs.
  for (const row of catalog(source,project)) if (row.targetRef) yield row;
}

export function resolveTarget(source: McpSource, project: McpProjectRead, ref:string): McpSavedTarget {
  for(const row of targetCatalog(source,project)) if(row.targetRef===ref) return catalogTarget(project,row);
  throw new Error("target-unavailable");
}

/** Use only with rows resolved from this operation's project catalog. */
export function catalogTarget(project: McpProjectRead, row: CatalogItem): McpSavedTarget {
  if(row.kind==="suites") return {kind:"suite",suiteId:row.id,allowDraft:false};
  if(row.kind==="workflows") return {kind:"workflow",workflowId:row.id};
  if(row.locator) {
    const {caseId,scope,collectionId,apiId,folderIds} = row.locator;
    const locator={workspaceId:project.workspaceId,groupId:project.groupId,projectId:project.snapshot.project.id,
      collectionId,apiId,folderIds:[...folderIds]};
    return {kind:"debug",invocation:{mode:"case",locator,case:{...locator,caseId,scope}}};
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
    const driver=saved.dataDriver;
    const dataRows=target.invocation.rowIndex!==undefined||!driver?1:
      "kind" in driver?project.snapshot.project.datasets?.find(ds=>ds.id===driver.datasetId)?.rows.length??null:null;
    return {environmentSource,destination,dataRows,usesDraft:false,requestSelection:saved.requestOverride?"case-override":"definition",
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
