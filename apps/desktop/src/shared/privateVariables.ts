import {z} from "zod";
import {OnlineExecutionContextSchema} from "@apitern/execution/client/memberTypes";
const name=z.string().trim().min(1).max(512);
const target={
  locator:z.object({workspaceId:name,groupId:name,projectId:name}).strict(),
  online:OnlineExecutionContextSchema.optional(),root:z.string().optional(),environmentId:name.optional()
};
export const PrivateInputSchema=z.discriminatedUnion("action",[
  z.object({...target,action:z.literal("list")}).strict(),
  z.object({...target,action:z.literal("remove"),name}).strict(),
  z.object({...target,action:z.literal("set"),name,value:z.string().min(1).max(8192)}).strict()
]);
export type PrivateInput=z.infer<typeof PrivateInputSchema>;
export const PrivateKeysSchema=z.array(name);
