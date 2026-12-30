import {z} from "zod";
import {homedir} from "node:os";
import {join} from "node:path";
import type {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {createDefaultRegistry} from "@apitern/core";
import type {McpServerOptions} from "../mcp/server.js";
import type {McpSource} from "../mcp/source.js";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import {boundedJson} from "../mcp/pagination.js";
import {operations} from "./registry.js";
import {workspaceTransfer,workspaceTransferTools} from "./transfer.js";
import {isProjectLocked,scopeFailure} from "./scope.js";
import {enabled,perform} from "./operations.js";
import {textDetail,outputSchema} from "./toolResult.js";

// A claimed collection may already have completed children. Single-run
// diagnostics such as "not started" cannot describe the whole collection.
const collectionReasons=new Map([
  ["collection-changed","清单中的项目定义或固定输入已变化。"],
  ["collection-expired","清单准备票据已过期。"],
  ["collection-too-large","清单超过 500 项，请缩小范围。"],
  ["collection-empty","清单中没有可运行的项目。"],
  ["confirmation-mismatch","清单与确认信息不匹配。"],
  ["confirmation-required","尚未确认该清单。"],
  ["mcp-ticket-expired","当前分项的执行票据已过期。"],
  ["mcp-ticket-definition-changed","当前分项的已保存定义发生变化。"],
  ["mcp-ticket-unavailable","当前分项的执行票据不可用。"],
  ["mcp-material-changed","当前分项的附件或凭据版本已变化。"],
  ["mcp-attachment-unavailable","当前分项缺少可用的附件绑定。"],
  ["mcp-local-job-timeout-not-started","当前分项的准备或等待时间已耗尽。"],
  ["mcp-local-job-timeout","当前分项超过执行时限。"],
  ["mcp-local-credential-material-unavailable","当前分项的固定凭据不可用。"],
  ["mcp-local-test-data-material-unavailable","当前分项的数据源不可用。"],
  ["mcp-local-input-material-unavailable","当前分项的固定输入不可用。"],
]);
const collectionQuery="请在原项目用原 ticketId 调用 collection-status 核对整单及各分项状态，勿更换意图或重复提交。";

export function registerOperations(server:McpServer,source:McpSource,opts:McpServerOptions,limit:number){
  const registry=opts.registry??createDefaultRegistry();
  if(!opts.remote&&source.identity.kind==="local"&&!isProjectLocked(source)){
    for(const op of workspaceTransferTools){
      if(op.access!=="read"&&!opts.allowWrite)continue;
      server.registerTool(op.name,{description:op.description,inputSchema:op.input.strict(),outputSchema,
        annotations:{readOnlyHint:op.access==="read",destructiveHint:op.access!=="read"}},async(input,extra)=>{
          let dispatched=false;
          try{
            if(isProjectLocked(source))throw Error("project-scope-mismatch");
            const data=await workspaceTransfer({...opts,source,registry,signal:extra.signal,
              privateRoot:opts.privateRoot??join(homedir(),".apicc","mcp","execution"),remote:false,onDispatch:()=>{dispatched=true;},
              permissions:{read:true,run:false,stress:false,write:!!opts.allowWrite}},op.name,input);
            const result={content:[{type:"text" as const,text:textDetail(data)||op.description}],structuredContent:{schemaVersion:1,source:source.identity,data}};
            boundedJson(result,limit);return result;
          }catch{
            const error=dispatched?"先核对项目列表和原提案，勿重复提交。":"请检查分组、输入和工作区版本。";
            return {isError:true,content:[{type:"text" as const,text:error}],structuredContent:{schemaVersion:1,source:source.identity,data:{error}}};
          }
        });
    }
  }
  for(const operation of operations){
    if(operation.cliOnly||((operation.noRemote||operation.requiresAi)&&opts.remote)||
      (operation.localOnly&&executionCapabilityFor(source).kind!=="local")||!enabled(operation,opts)) continue;
    const {name,description,access}=operation;
    const args=z.object({...operation.input.shape,projectRef:z.string().min(1).optional(),projectId:z.string().min(1).optional()}).strict();
    server.registerTool(name,{description,inputSchema:args,outputSchema,annotations:{readOnlyHint:access==="read"&&!operation.requiresAi,destructiveHint:access!=="read"}},
      async(input,extra)=>{
        const collection=name.startsWith("collection-")||name==="rerun-preview";
        let changed=false,checkingOutput=false;
        let receipt:Record<string,unknown>={};
        try{
          const cap=executionCapabilityFor(source);
          const {projectRef,projectId,...raw}=input;
          const data=await perform(operation,{...opts,source,registry,onDispatch:ref=>{changed=true;receipt={...ref};},privateRoot:opts.privateRoot??join(homedir(),".apicc","mcp","execution"),
            workspace:cap.kind==="local"?cap.root:undefined,remote:opts.remote===true,signal:extra.signal},{projectRef,projectId},raw);
          changed||=access!=="read";
          for(const key of ["proposalId","runId","ticketId","intentId","reportId","previewId","projectRef"])
            if(typeof data[key]==="string"&&data[key].length<=128)receipt[key]=data[key];
          if(collection){
            if(typeof data.status==="string")receipt.status=data.status;
            if(typeof data.remaining==="number")receipt.remaining=data.remaining;
            if(name==="collection-execute"&&"intentId" in raw&&typeof raw.intentId==="string")receipt.intentId=raw.intentId;
          }
          const text=textDetail(data)||description;
          const result={content:[{type:"text" as const,text}],structuredContent:{schemaVersion:1,source:source.identity,data},
            ...(name!=="changes-get" && name!=="changes-reconcile" && ["unknown","conflict","rejected","failed"].includes(String(data.status))?{isError:true}:{})};
          checkingOutput=true;
          boundedJson(result,limit);
          return result;
        }catch(error){
          const id=error instanceof Error?error.message:"";
          const oversized=checkingOutput&&/^MCP 输出(?:嵌套)?超过预算；/.test(id);
          const batch=collection&&!!receipt.ticketId&&(name==="collection-execute"||name==="collection-status"||name==="collection-stop");
          const known=collection&&collectionReasons.get(id);
          const problem=known?{code:id,message:known}:scopeFailure(id);
          const legacy=!changed&&!collection&&/^(?:change|stress|proposal|confirmation|version|sync|import|export|material|ai)-[a-z-]{1,52}$/.test(id);
          const code=oversized&&(changed||batch)?"receipt_too_large":problem?.code??(legacy?id:
            changed?"outcome_unknown":error instanceof z.ZodError?"invalid_input":"operation_unavailable");
          let message=code==="receipt_too_large"?"回执超过输出预算。":problem?.message??
            (changed?"操作结果尚未确认。":"请核对项目权限、版本和参数。");
          if(batch){
            receipt.status??="unknown";
            receipt.safeToRetry=false;
            receipt.next="collection-status";
            message+=(oversized?"请提高输出预算后再查询。":"")+collectionQuery;
          }else if(changed)message+="请先核对原操作，勿重复提交。";
          const failure={isError:true,content:[{type:"text" as const,text:[code+" · "+message,textDetail(receipt)].filter(Boolean).join("\n")}],
            structuredContent:{schemaVersion:1,source:source.identity,data:{error:code,message,...receipt}}};
          if(batch){
            // At the minimum budget a long escaped intent may not fit twice.
            // Keep the exact intent in structured data instead of losing the receipt.
            try{boundedJson(failure,limit);}
            catch{failure.content[0]!.text=code+" · 请用 collection-status 核对原清单，勿重复提交。ticketId="+receipt.ticketId;}
          }
          return failure;
        }
      });
  }
}
