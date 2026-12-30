import {createDebugHistoryOwnerKey,createDebugHistoryStore,defaultDebugHistoryRoot,redactAiText} from "@apitern/core";
import {homedir} from "node:os";
import {join} from "node:path";
import {realpathSync} from "node:fs";
import {z} from "zod";
import {catalog} from "./catalog.js";
import type {Operation,OperationContext} from "./operations.js";
import {projectReference} from "./scope.js";
import {debugSummary} from "../mcp/reportSections.js";
import {resumeRuns} from "./pages.js";
import {stressVault} from "./stressVault.js";
import {runFilters} from "./runQuery.js";

const ref=z.string().min(1).max(160);
const select=z.object({assetRef:ref,historyId:z.string().uuid()});
function privateHistory(c:OperationContext,assetRef:string){
  if(c.remote||c.source.identity.kind!=="local"||!c.workspace)throw Error("operation-forbidden");
  const row=[...catalog(c.source,c.project)].find(x=>x.assetRef===assetRef);
  if(!row?.collectionId||!row.folderIds||!(row.kind==="api"||row.kind==="case"))throw Error("target-unavailable");
  const locator={workspaceId:c.project.workspaceId,groupId:c.project.groupId,projectId:c.project.snapshot.project.id,
    collectionId:row.collectionId,folderIds:[...row.folderIds],apiId:row.locator?.apiId??row.id};
  const identity=row.locator?{sourceKind:"asset" as const,mode:"case" as const,case:{...locator,caseId:row.locator.caseId,scope:row.locator.scope}}:
    {sourceKind:"asset" as const,mode:"request" as const,locator};
  const app=c.debugHistoryAppDataDirectory??(process.platform==="win32"?process.env.APPDATA||join(homedir(),"AppData","Roaming"):
    process.platform==="darwin"?join(homedir(),"Library","Application Support"):process.env.XDG_CONFIG_HOME||join(homedir(),".config"));
  return {owner:createDebugHistoryOwnerKey(realpathSync(c.workspace),identity),
    store:createDebugHistoryStore({root:defaultDebugHistoryRoot(app)})};
}
export const historyOperations:Operation[]=[
  {name:"history-list",description:"按来源查记录。assetRef 查本地私有调试，origin=local-stress 查本机压测。远程仅读授权服务记录。",access:"read",
    input:runFilters.extend({origin:z.enum(["local-stress","private-debug","runs"]).optional(),assetRef:ref.optional(),offset:z.number().int().min(0).max(10000).optional(),
      limit:z.number().int().min(1).max(100).default(30),cursor:z.string().optional()}),
    async execute(ctx,{origin,assetRef,offset,limit,cursor,...filters}){
      const projectRef=projectReference(ctx.source,ctx.project);
      if(origin==="local-stress"){
        if(ctx.remote||assetRef||cursor||Object.keys(filters).length)throw Error("operation-invalid-filter");
        return {projectRef,origin,...stressVault(ctx).listLocal(offset??0,limit)};
      }
      if(origin==="private-debug"&&!assetRef||assetRef&&origin==="runs")throw Error("operation-invalid-filter");
      if(assetRef){
        if(cursor||Object.keys(filters).some(k=>!["name","from","to"].includes(k)))throw Error("operation-invalid-filter");
        const {owner,store}=privateHistory(ctx,assetRef);
        const prefs=await store.getPreferences();
        const page=await store.listOwned(owner,{offset,limit,text:filters.name,from:filters.from&&new Date(filters.from).toISOString(),
          to:filters.to&&new Date(filters.to).toISOString()});
        return {projectRef,origin:"private-debug",assetRef,preferences:prefs,items:page.items.map(
          ({historyId,runId,result,createdAt,mode,total,passed,failed,exchangeTotal})=>({historyId,runId,result,createdAt,mode,total,passed,failed,exchangeTotal})),
          nextOffset:page.nextOffset,diagnosticCount:page.diagnostics.length};
      }
      if(offset!==undefined)throw Error("operation-invalid-filter");
      const project=ctx.project;
      const read=(opts:import("../mcp/source.js").McpPage)=>ctx.source.listRuns(project.projectId,{...opts,filters},ctx.signal,project.groupId);
      const page=ctx.cli?await resumeRuns(JSON.stringify(["history",projectRef,project.revision,filters,limit]),{cursor,limit},read):await read({cursor,limit});
      const online=ctx.source.identity.kind==="online";
      const sources={
        privateDebug:!ctx.remote&&!online?{operation:"history-list",requires:"assetRef",retention:"preferences"}:null,
        localStress:ctx.remote?null:{operation:"history-list",origin:"local-stress",retentionDays:7},
        shared:online&&(!ctx.remote||ctx.remoteTools?.includes("publications-list"))
          ?{operation:"publications-list",kinds:["report","debug-history"],retention:"service-policy"}:null,
      };
      return {projectRef,sources,origin:online?"service":"local-runs",...page,
        items:page.items.map(r=>({...r,storage:r.location?.kind==="agent"||r.view==="active-status"?"service":
          r.reportId?.startsWith("result:")?"private-result":"local-archive",origin:r.kind==="stress"?"stress":r.kind==="debug"?"debug-task":"run",
          retentionUntil:r.retentionUntil??null,reportState:r.reportState??"unknown"}))};
    }},
  {name:"history-get",access:"read",localOnly:true,noRemote:true,input:select,description:"查看私有调试的执行摘要和断言结论，不返回请求或响应正文",
    async execute(c,{assetRef,historyId}){
      const {store,owner}=privateHistory(c,assetRef),{record}=await store.getOwned(historyId,owner);
      if(!record)throw Error("target-unavailable");
      const {runId,mode,startedAt,finishedAt,run,outcomes,exchangeTotal}=record.result;
      return {projectRef:projectReference(c.source,c.project),assetRef,historyId,origin:"private-debug",runId,mode,
        startedAt,finishedAt,...debugSummary(record.result),passed:run.passed,failed:run.failed,exchangeTotal,items:outcomes.map(r=>({
          name:redactAiText(r.caseName),passed:r.passed,assertions:r.assertions.map(a=>({pass:a.pass}))}))};
    }},
  {name:"history-delete",access:"write",localOnly:true,noRemote:true,input:select,description:"仅清理指定接口或用例的一条本机私有调试历史",
    async execute(c,{assetRef,historyId}){
      const {store,owner}=privateHistory(c,assetRef);
      if(!await store.deleteOwned(historyId,owner))throw Error("target-unavailable");
      return {projectRef:projectReference(c.source,c.project),assetRef,historyId,status:"deleted"};
    }}
];
