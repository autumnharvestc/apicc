import { z } from "zod";
import { ApiLocatorSchema } from "./locations.js";
import { OnlineExecutionContextSchema } from "@apitern/execution/client/memberTypes";
import { PhysicalCaseSchema, ProjectApiTargetSchema } from "@apitern/core/collaboration/project-save";
import { ApiAssetSchema } from "@apitern/core/schema";

export const RecoveryScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("local"), root: z.string().min(1), locator: ApiLocatorSchema }).strict(),
  z.object({ kind: z.literal("online"), context: OnlineExecutionContextSchema, projectId: z.string().uuid(), target: ProjectApiTargetSchema }).strict(),
]);
export type RecoveryScope = z.infer<typeof RecoveryScopeSchema>;
export const RecoveryActionSchema = z.object({ scope: RecoveryScopeSchema, forget: z.string().uuid().optional() }).strict();
export type RecoveryAction = z.infer<typeof RecoveryActionSchema>;
export const PendingApiEditSchema = z.object({
  unit: z.union([z.literal("api"), z.literal("request"), PhysicalCaseSchema]),
  baseline: ApiAssetSchema, submitted: ApiAssetSchema,
}).strict();
export type PendingApiEdit = z.infer<typeof PendingApiEditSchema>;
export type InterruptedSave = PendingApiEdit & { id: string; latest: PendingApiEdit["baseline"]; matched: boolean };
