import {z} from "zod";
import {homedir} from "node:os";
import {join} from "node:path";
import type {McpServer} from "@modelcontextprotocol/sdk/server/mcp.js";
import {createDefaultRegistry} from "@apicc/core";
import type {McpServerOptions} from "../mcp/server.js";
import type {McpSource} from "../mcp/source.js";
import {executionCapabilityFor} from "../mcp/executionCapabilities.js";
import {boundedJson} from "../mcp/pagination.js";
import {operations} from "./registry.js";
import {workspaceTransfer,workspaceTransferTools} from "./transfer.js";
import {isProjectLocked,scopeErrors,scopeFailure} from "./scope.js";
import {enabled,perform} from "./operations.js";
import {textDetail,outputSchema} from "./toolResult.js";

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
        let changed=false;
        let receipt:Record<string,unknown>={};
        try{
          const cap=executionCapabilityFor(source);
          const {projectRef,projectId,...raw}=input;
          const data=await perform(operation,{...opts,source,registry,onDispatch:ref=>{changed=true;receipt={...ref};},privateRoot:opts.privateRoot??join(homedir(),".apicc","mcp","execution"),
            workspace:cap.kind==="local"?cap.root:undefined,remote:opts.remote===true,signal:extra.signal},{projectRef,projectId},raw);
          changed=access!=="read";
          for(const key of ["proposalId","runId","ticketId","intentId","reportId","previewId","projectRef"])
            if(typeof data[key]==="string"&&data[key].length<=128)receipt[key]=data[key];
          const text=textDetail(data)||description;
          const result={content:[{type:"text" as const,text}],structuredContent:{schemaVersion:1,source:source.identity,data},
            ...(name!=="changes-get" && name!=="changes-reconcile" && ["unknown","conflict","rejected","failed"].includes(String(data.status))?{isError:true}:{})};
          boundedJson(result,limit);
          return result;
        }catch(error){
          const id=error instanceof Error?error.message:"";
          const problem=scopeFailure(id);
          const code=problem?.code??(scopeErrors.has(id)||/^(?:change|stress|proposal|confirmation|collection|version|sync|import|export|material|ai)-[a-z-]{1,52}$/.test(id)?id:
            changed?"receipt_too_large":error instanceof z.ZodError?"invalid_input":"operation_unavailable");
          const message=problem?.message??(changed?"回执过大，请先查询原操作，勿重复提交。":"请核对项目权限、版本和参数。");
          return {isError:true,content:[{type:"text" as const,text:[code+" · "+message,textDetail(receipt)].filter(Boolean).join("\n")}],
            structuredContent:{schemaVersion:1,source:source.identity,data:{error:code,message,...receipt}}};
        }
      });
  }
}
