import {z} from "zod";
import {EntityIdSchema} from "@apitern/execution/contract";
import type {Operation} from "./operations.js";
import {team} from "./teamClients.js";
import {materialOperations} from "./teamMaterials.js";
import {documentOperations} from "./teamDocuments.js";
import {publicationOperations} from "./teamPublications.js";
import {scheduleOperations} from "./teamSchedules.js";

const directory=z.object({items:z.array(z.object({memberId:EntityIdSchema,username:z.string(),name:z.string(),
  role:z.enum(["OWNER","ADMIN","EDITOR","VIEWER"])})).max(100),nextOffset:z.number().int().nonnegative().optional()});
const origin=z.object({jobId:EntityIdSchema,projectId:EntityIdSchema,memberId:EntityIdSchema,agentId:EntityIdSchema,
  subjectId:z.string(),delegatorId:z.string(),source:z.string(),state:z.string(),executionId:z.string().optional()});

export const teamOperations:Operation[]=[
  {name:"team-access",access:"read",description:"核对当前项目、登录主体、有效角色及授权范围。",input:z.object({}),
    async execute(ctx){
      const c=await team(ctx);
      return {...c.scope,subjectId:c.subjectId,memberId:c.context.ownerId,role:c.access.effectiveRole,
        actions:c.actionScope??c.access.capabilities,tools:c.toolScope,accessRevision:c.access.accessRevision};
    }},
  {name:"team-members",access:"read",description:"按名称查找当前仍有项目访问权限的成员，返回可区分的成员编号。",
    input:z.object({name:z.string().max(120).optional(),offset:z.number().int().nonnegative().default(0),limit:z.number().int().min(1).max(100).default(30)}),
    async execute(ctx,args){
      const c=await team(ctx);
      const query=new URLSearchParams({name:args.name??"",offset:String(args.offset),limit:String(args.limit)});
      return c.request("GET",c.project+"automation/members?"+query,undefined,directory);
    }},
  {name:"team-job",access:"read",description:"核验指定任务的提交主体、执行代理及授权来源，不会重新提交。",input:z.object({jobId:EntityIdSchema}),
    async execute(ctx,{jobId}){
      const c=await team(ctx,"history.read");
      const result=await c.request("GET",c.project+"automation/jobs/"+jobId,undefined,origin);
      if(result.projectId!==c.scope.projectId||result.jobId!==jobId)throw new Error("project-scope-mismatch");
      return result;
    }},
  ...materialOperations,
  ...documentOperations,
  ...publicationOperations,
  ...scheduleOperations,
];
