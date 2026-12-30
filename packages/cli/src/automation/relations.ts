import {planReference} from "./stressCatalog.js";
import {projectReference} from "./scope.js";
import {redactAiText,referencesFromSuite,type SuiteAsset} from "@apitern/core";
import {workflowCalls} from "@apitern/core/workflow/references";
import type {McpProjectRead,McpSource} from "../mcp/source.js";
import {apis,catalog,caseId,type CatalogItem} from "./catalog.js";

// Edges are derived from this exact definition, including the owning interface for repeated case IDs.
export function relations(source:McpSource,project:McpProjectRead,id:string){
  const rows=Array.from(catalog(source,project));
  const byId=new Map(rows.map(r=>[r.assetId,r]));
  const uses=new Map<string,CatalogItem>(),refs=new Map<string,CatalogItem>();
  const positions=new Map<string,Set<string>>();
  const add=(from:string,to:string,nodeId?:string)=>{
    if(nodeId && (id===from||id===to)) {
      const other=id===from?to:from;
      const nodes=positions.get(other)??new Set<string>();
      nodes.add(redactAiText(nodeId));
      positions.set(other,nodes);
    }
    if(id===from && byId.has(to))refs.set(to,byId.get(to)!);
    if(id===to && byId.has(from))uses.set(from,byId.get(from)!);
  };
  const cases=new Map<string,string[]>();
  const edgeCase=(from:string,apiId:string|undefined,caseName:string,nodeId?:string)=>{
    for(const k of cases.get(caseName)??[]) {
      if(apiId && byId.get(k)?.locator?.apiId!==apiId)continue;
      add(from,k,nodeId);
    }
  };
  for(const {api,locator} of apis(project)){
    const aid=api.contract.id;
    const folderId=locator.folderIds.at(-1);
    add(folderId?"folders:"+folderId:"collections:"+locator.collectionId,"api:"+aid);
    for(const saved of api.cases){
      const key=caseId(aid,saved.id,saved.scope);
      const list=cases.get(saved.id)??[];
      list.push(key);cases.set(saved.id,list);
      add(key,"api:"+aid);
      const data=saved.dataDriver;
      if(data && "datasetId" in data)add(key,"datasets:"+data.datasetId);
    }
  }
  for(const folder of rows.filter(a=>a.kind==="folders")){
    const parent=folder.folderIds?.at(-2);
    add(parent?"folders:"+parent:"collections:"+folder.collectionId,folder.assetId);
  }
  for(const suite of project.snapshot.project.suites??[]){
    const from="suites:"+suite.id;
    for(const edge of referencesFromSuite(suite as SuiteAsset)){
      if(edge.expectedKind==="case")edgeCase(from,edge.caseLocator?.apiId,edge.targetId);
      else add(from,(edge.expectedKind==="contract"?"api":edge.expectedKind+"s")+":"+edge.targetId);
    }
  }
  for(const workflow of project.snapshot.project.workflows){
    const from="workflows:"+workflow.id;
    for(const node of workflow.nodes){
      for(const child of workflowCalls(node))add(from,"workflows:"+child.workflowId,node.id);
      if(node.kind==="request"){
        if(node.apiId)add(from,"api:"+node.apiId,node.id);
        if(node.caseId)edgeCase(from,node.apiId,node.caseId,node.id);
      }
    }
  }
  const brief=({kind,assetRef,id,name,assetId}:CatalogItem)=>({kind,assetRef,id,name,
    ...(positions.has(assetId)&&{nodeIds:[...positions.get(assetId)!]})});
  const links=Array.from(refs.values()).map(brief);
  const used=Array.from(uses.values()).map(brief);
  // Only saved library plans belong to the project. Do not scan a caller's files here.
  const owner=projectReference(source,project);
  const current=byId.get(id);
  const plans=(project.snapshot.project.stressPlans??[]).flatMap(saved=>{
    const {plan}=saved;
    const scenarioNumbers=(plan.scenarios??[plan]).flatMap(({target},idx)=>{
      if(target.kind==="workflow")return id==="workflows:"+target.workflowId?[idx+1]:[];
      if(current?.collectionId!==target.collectionId)return [];
      if(id==="api:"+target.apiId)return [idx+1];
      return current.kind==="case"&&current.locator?.apiId===target.apiId&&current.id===target.caseId?[idx+1]:[];
    });
    const stages=Object.entries(plan.lifecycle??{}).filter(([,flow])=>id==="workflows:"+flow.workflowId).map(([stage])=>stage);
    if(!scenarioNumbers.length&&!stages.length)return [];
    return [{kind:"stressPlans",name:redactAiText(saved.name).slice(0,160),planRef:planReference(owner,"library",saved.id),
      ...(scenarioNumbers.length&&{scenarioNumbers}),...(stages.length&&{stages})}];
  });
  return {references:links,usedBy:[...used,...plans]};
}
