import {projectAiAsset,redactAiText} from "@apicc/core";
import type {McpSource,McpProjectRead} from "../mcp/source.js";
import {apis,caseId,catalog,type CatalogFilter} from "./catalog.js";

export async function agentList(source:McpSource, project:McpProjectRead,signal:AbortSignal,filter:CatalogFilter={}) {
  if (!source.agents) return [];
  const view=await source.agents(project.projectId,signal);
  return view.agents.map(a=>({kind:"agents",id:a.id,name:redactAiText(a.name),status:a.availability,
    executable:a.acceptingJobs && a.availability==="available" && Boolean(a.runtime) && a.configuration.status==="applied",
    default:a.id===view.defaultAgentId, lastSeenAt:a.lastSeenAt,scriptsAllowed:a.scriptsAllowed,
    configuration:a.configuration.status,policyVersion:a.policyVersion,stressCapacity:a.stressCapacity}))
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
    for (const { api, locator } of apis(project)) {
      if (args.assetId === `api:${api.contract.id}`) return { data: { ...projectAiAsset(project.snapshot, { kind: "api", locator }), cases: api.cases.map(saved => ({ id: saved.id, name: redactAiText(saved.name), scope: redactAiText(saved.scope) })) }, revision: project.revision };
      for (const saved of api.cases) if (args.assetId === caseId(api.contract.id, saved.id, saved.scope)) return { data: projectAiAsset(project.snapshot, { kind: "case", locator: { ...locator, caseId: saved.id, scope: saved.scope } }), revision: project.revision };
    }
    for (const kind of ["models", "components", "workflows", "datasets", "suites", "environments"] as const) {
      const asset = project.snapshot.project[kind]?.find(item => args.assetId === `${kind}:${item.id}`);
      if (asset) return { data: projectAiAsset(project.snapshot, { kind, id: asset.id }), revision: project.revision };
    }
    throw new Error("asset-unavailable");
}
