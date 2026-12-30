import { z } from "zod";
import type { ChangeItem } from "@apitern/execution/host";
import { ProjectLocatorSchema } from "./locations.js";
import { OnlineExecutionContextSchema } from "./online/execution.js";

const scope=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("local"),root:z.string().min(1),locator:ProjectLocatorSchema}).strict(),
  z.object({kind:z.literal("online"),context:OnlineExecutionContextSchema}).strict(),
]);
const id=z.string().uuid();
export const AutomationProposalSchema=z.discriminatedUnion("operation",[
  z.object({scope,operation:z.literal("list")}).strict(),
  z.object({scope,operation:z.literal("discard"),id}).strict(),
  z.object({scope,operation:z.literal("reconcile"),id}).strict(),
  z.object({scope,operation:z.literal("apply"),id,confirmation:z.string().regex(/^[0-9a-f]{64}$/)}).strict(),
]);
export type ProposalCommand=z.infer<typeof AutomationProposalSchema>;
export type ProposalSummary={
  id:string; revision:string; created:string; status:"draft"|"unknown"|"applied"|"conflict";
  changes:ChangeItem[]; confirmation?:string; sourceProjectId?:string; sourceRevision?:string;
};
export type ProposalReview={projectName:string;projectId:string;revision:string;proposals:ProposalSummary[]};
