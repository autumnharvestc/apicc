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

export type MemberExecution = z.infer<typeof MemberExecutionSchema>;
