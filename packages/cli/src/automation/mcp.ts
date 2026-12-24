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
import {scopeErrors} from "./scope.js";
import {enabled,perform} from "./operations.js";
import {textDetail,outputSchema} from "./toolResult.js";

export function registerOperations(server:McpServer,source:McpSource,opts:McpServerOptions,limit:number){
  const registry=opts.registry??createDefaultRegistry();
  for(const operation of operations){
    if(operation.cliOnly||!enabled(operation,opts)) continue;
    const {name,description,access}=operation;
    const args=z.object({...operation.input.shape,projectRef:z.string().min(1).optional(),projectId:z.string().min(1).optional()}).strict();
    server.registerTool(name,{description,inputSchema:args,outputSchema,annotations:{readOnlyHint:access==="read",destructiveHint:access!=="read"}},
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
            ...(["unknown","conflict","rejected","failed"].includes(String(data.status))?{isError:true}:{})};
          boundedJson(result,limit);
          return result;
        }catch(error){
          const id=error instanceof Error?error.message:"";
          const code=scopeErrors.has(id)||/^(?:change|stress|proposal|confirmation)-[a-z-]{1,52}$/.test(id)?id:
            changed?"receipt_too_large":error instanceof z.ZodError?"invalid_input":"operation_unavailable";
          const message=scopeErrors.get(id)??(changed?"回执过大，请先查询原操作，勿重复提交。":"请核对项目权限、版本和参数。");
          return {isError:true,content:[{type:"text" as const,text:[code+" · "+message,textDetail(receipt)].filter(Boolean).join("\n")}],
            structuredContent:{schemaVersion:1,source:source.identity,data:{error:code,message,...receipt}}};
        }
      });
  }
}
