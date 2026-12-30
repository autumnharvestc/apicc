import {projectAiAsset,redactAiText,resolveExecutionEnvironment} from "@apitern/core";
import {readBuildIdentity} from "@apitern/execution/buildIdentity";
import {runtimeCompatibilityIdForRuntime} from "@apitern/execution/contract";
import type {McpSource,McpProjectRead} from "../mcp/source.js";
import {relations} from "./relations.js";
import {apis,caseId,catalog,type CatalogFilter} from "./catalog.js";

export async function agentList(source:McpSource, project:McpProjectRead,signal:AbortSignal,filter:CatalogFilter={}) {
  if (!source.agents) return [];
  const view=await source.agents(project.projectId,signal,{includeProjectLoad:true});
  if(!view.agents.length)return [];
  const host=await readBuildIdentity();
  signal.throwIfAborted();
  const saved=project.snapshot.project;
  // A saved binding is not proof that an individual request can reach its
  // destination from this agent. Do not resolve variables or return addresses.
  const environments=saved.environments.slice(0,32).map(({id,name})=>{
    const row={id,name:redactAiText(name)};
    try{
      const modulesWithBaseUrl=saved.collections.filter(c=>resolveExecutionEnvironment(saved,c.id,id,()=>({})).baseUrl).length;
      return {...row,modulesWithBaseUrl,status:"preflight-required"};
    }catch{return {...row,status:"invalid-inheritance"};}
  });
  return view.agents.map(a=>{
    const runtime=a.runtime;
    let runtimeCompatible=false;
    if(runtime&&runtime.coreBuildId===host.coreBuildId&&runtime.scriptApiId===host.scriptApiId)try{
      runtimeCompatible=runtimeCompatibilityIdForRuntime(runtime.nodeVersion,runtime.v8Version,runtime.scriptApiId)===runtime.runtimeCompatibilityId;
    }catch{ /* Unknown execution runtime. Keep the node visible for diagnosis. */ }
    return {kind:"agents",id:a.id,name:redactAiText(a.name),status:a.availability,
      executable:a.acceptingJobs && a.availability==="available" && runtimeCompatible && a.configuration.status==="applied",
      default:a.id===view.defaultAgentId,lastSeenAt:a.lastSeenAt,scriptsAllowed:a.scriptsAllowed,
      configuration:a.configuration.status,configVersion:a.configuration.configVersion,appliedConfigVersion:a.configuration.appliedConfigVersion,
      policyVersion:a.policyVersion,acceptingJobs:a.acceptingJobs,projectLoad:a.projectLoad??null,stressCapacity:a.stressCapacity,
      runtimeCompatible,capabilities:host.capabilities.filter(c=>runtime?.capabilities.includes(c)),
      environments,omittedEnvironments:saved.environments.length-environments.length,preflightRequired:true};
  })
    .filter(a=>(!filter.status||a.status===filter.status) && (filter.executable===undefined||a.executable===filter.executable)
        && (!filter.name||a.name.toLowerCase().includes(filter.name.toLowerCase())));
}

export function readAsset(source:McpSource,project:McpProjectRead,args:{assetRef?:string;assetId?:string}) {
    if(args.assetRef!==undefined) {
      const row=Array.from(catalog(source,project)).find(item=>item.assetRef===args.assetRef);
      if(!row || (args.assetId!==undefined && args.assetId!==row.assetId)) throw new Error("target-unavailable");
      args={...args,assetId:row.assetId};
    }
    if(!args.assetId) throw new Error("asset-unavailable");
    const links=relations(source,project,args.assetId);
    if(args.assetId.startsWith("collections:")||args.assetId.startsWith("folders:")){
      const row=Array.from(catalog(source,project)).find(a=>a.assetId===args.assetId);
      if(!row)throw new Error("target-unavailable");
      return {revision:project.revision,data:{...row,...links,apis:links.references.filter(a=>a.kind==="api"),folders:links.references.filter(a=>a.kind==="folders")}};
    }
    for (const { api, locator } of apis(project)) {
      if (args.assetId === `api:${api.contract.id}`) return { data: { ...links,...projectAiAsset(project.snapshot, { kind: "api", locator }), cases: api.cases.map(saved => ({ id: saved.id, name: redactAiText(saved.name), scope: redactAiText(saved.scope) })) }, revision: project.revision };
      for (const saved of api.cases) if (args.assetId === caseId(api.contract.id, saved.id, saved.scope)) return { data: {...links,...projectAiAsset(project.snapshot, { kind: "case", locator: { ...locator, caseId: saved.id, scope: saved.scope } })}, revision: project.revision };
    }
    for (const kind of ["models", "components", "workflows", "datasets", "suites", "environments"] as const) {
      const asset = project.snapshot.project[kind]?.find(item => args.assetId === `${kind}:${item.id}`);
      if (asset) return { data: {...links,...projectAiAsset(project.snapshot, { kind, id: asset.id })}, revision: project.revision };
    }
    throw new Error("asset-unavailable");
}
