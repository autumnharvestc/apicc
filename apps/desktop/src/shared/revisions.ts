import { z } from "zod";
import { ContractProjectSchema, type ContractProject } from "@apitern/core/schema";
import { ProjectLocatorSchema } from "./locations.js";
import { OnlineExecutionContextSchema } from "./online/execution.js";

const version = z.string().regex(/^[1-9]\d{0,18}$/);
const scope = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("local"),root:z.string().min(1),locator:ProjectLocatorSchema,library:z.literal(true).optional()}).strict(),
  z.object({kind:z.literal("online"),context:OnlineExecutionContextSchema}).strict()
]);
export const RevisionInputSchema = z.discriminatedUnion("operation",[
  z.object({operation:z.literal("resolveSnapshot"),scope,snapshotId:version,manifestHash:z.string().regex(/^[a-f0-9]{64}$/),contractProjectId:z.string().uuid()}).strict(),
  z.object({operation:z.literal("list"),scope}).strict(),
  z.object({operation:z.literal("recordRestore"),scope,manifestHash:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  z.object({operation:z.literal("read"),scope,version}).strict(),
  z.object({operation:z.literal("pin"),scope,version,name:z.string().trim().min(1).max(100),note:z.string().max(500)}).strict(),
  z.object({operation:z.literal("unpin"),scope,version,name:z.string().min(1).max(100)}).strict(),
  z.object({operation:z.literal("restore"),scope,version,expectedVersion:version,draft:ContractProjectSchema.optional(),planCopySource:z.string().uuid().optional()}).strict(),
]);
export const RevisionEntrySchema = z.object({
  version,actor:z.string().nullish(),createdAt:z.string().datetime(),source:z.string().max(36),sourceRef:z.string().nullish(),
  checkpoint:z.string().nullish(),note:z.string().nullish(),manifestHash:z.string().regex(/^[a-f0-9]{64}$/),retentionDays:z.number().int(),
}).strict();
export type RevisionInput = z.infer<typeof RevisionInputSchema>;
export type RevisionEntry = z.infer<typeof RevisionEntrySchema>;
export type PendingRestore = { source: string; previous: string; manifestHash: string };
export type RevisionResult = {pendingRestore?:PendingRestore; entries?:RevisionEntry[]; capacity?:boolean; project?:ContractProject; version?:string; sourceGroupId?:string; restoredView?:import("./online/execution.js").OnlineProjectView};
