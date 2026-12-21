import type {AdminClient} from "./client.js";
import { z } from "zod";
import { AdminRoleSchema } from "./contract.js";

export const MemberExecutionSchema = z.object({
  role: AdminRoleSchema.nullable(), reason: z.string(), task: z.boolean(),
  schedule: z.boolean(), editScripts: z.boolean(),
  agents: z.array(z.object({
    name: z.string(),
    availability: z.enum(["available","revoked","not-accepting","disconnected","runtime-missing","stale"]),
    approval: z.enum(["blocked","missing","versions","project"])
  }).strict())
}).strict();

export async function readExecutionAccess(client:AdminClient,workspace:string,project:string,user:string) {
  const path = "/workspaces/"+encodeURIComponent(workspace)+"/projects/"+encodeURIComponent(project)+"/execution-access/"+encodeURIComponent(user);
  return MemberExecutionSchema.parse(await client.request({method:"GET",path,schema:MemberExecutionSchema}));
}

export type MemberExecution = z.infer<typeof MemberExecutionSchema>;
