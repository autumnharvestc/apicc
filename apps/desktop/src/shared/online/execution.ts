import { OnlineExecutionContextSchema, ExecutionLocationSchema, OnlineProjectViewSchema, OnlineJobSchema, OnlineReportSchema, OnlineLocalResultSchema } from "@apitern/execution/client/memberTypes";
export { OnlineExecutionContextSchema, ExecutionLocationSchema, OnlineProjectViewSchema, OnlineJobSchema, InvocationOutputSchema, OnlineReportSchema, OnlineLocalStressSchema, OnlineLocalResultSchema, type OnlineExecutionContext, type ExecutionLocation, type OnlineProjectView, type OnlineJob, type OnlineReport, type OnlineLocalResult } from "@apitern/execution/client/memberTypes";
export { FullOnlineJobSchema, MinimalOnlineJobSchema, isFullOnlineJob, onlineJobScope, type FullOnlineJob } from '@apitern/execution/client/memberTypes';
import { z } from "zod";
import { ApiAssetSchema, ApiRequestSchema, ContractProjectSchema, JsonValueSchema, SecretRefSchema, ResponseBindingSchema, DebugIdentitySchema, DebugHistoryPageSchema, DebugHistoryReadResultSchema } from "@apitern/core/schema";
import { ProjectSaveConflictSchema, ProjectSaveOperationSchema } from "@apitern/core/collaboration/project-save";
import { CredentialMutationResultSchema, CredentialStatusResultSchema } from "../credentials.js";
import { ProjectRelativePathSchema, AttachmentPathsSchema, MaterialRefSchema } from "@apitern/execution/contract";
import { EntityIdSchema, ServerProjectScopeSchema, TaskTargetSchema, RunConfigSchema, CandidateMaterialSelectionSchema, AssetDeltaSchema, FixedNetworkInputSchema, ProjectExecutionAgentsSchema, ConfigVersionSchema, CredentialMetadataSchema, AttachmentMetadataSchema, AttachmentWriteSchema } from "@apitern/execution/contract";

const base = { context: OnlineExecutionContextSchema };
const uuid = z.string().uuid();
const onlineAssetName = z.string().trim().min(1).max(128);
export const OnlineDirectoryTargetSchema = z.union([
  z.object({ kind: z.literal("project-default"), expectedCollectionId: uuid.nullable() }).strict(),
  z.object({ kind: z.literal("container"), collectionId: uuid, folderIds: z.array(uuid) }).strict(),
]);
export type OnlineDirectoryTarget = z.infer<typeof OnlineDirectoryTargetSchema>;
export const OnlineDirectoryNodeTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("collection"), collectionId: uuid }).strict(),
  z.object({ kind: z.literal("folder"), collectionId: uuid, folderIds: z.array(uuid).min(1) }).strict(),
  z.object({ kind: z.literal("api"), collectionId: uuid, folderIds: z.array(uuid), apiId: uuid }).strict(),
]);
export type OnlineDirectoryNodeTarget = z.infer<typeof OnlineDirectoryNodeTargetSchema>;
export const OnlineDirectoryChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create-module"), collectionId: uuid, name: onlineAssetName }).strict(),
  z.object({ kind: z.literal("rename-default"), collectionId: uuid, name: onlineAssetName }).strict(),
  z.object({ kind: z.literal("create-folder"), collectionId: uuid, folderIds: z.array(uuid), folderId: uuid, name: onlineAssetName }).strict(),
  z.object({ kind: z.literal("rename-node"), target: OnlineDirectoryNodeTargetSchema, name: onlineAssetName }).strict(),
  z.object({ kind: z.literal("delete-node"), target: OnlineDirectoryNodeTargetSchema }).strict(),
  z.object({ kind: z.literal("create-api"), apiId: uuid, caseId: uuid, defaultNonce: uuid,
    copy: ApiAssetSchema.optional(), copySourceId:uuid.optional(), target: OnlineDirectoryTargetSchema, name: onlineAssetName, request: ApiRequestSchema, responses: z.array(ResponseBindingSchema).optional() }).strict(),
]);
export type OnlineDirectoryChange = z.infer<typeof OnlineDirectoryChangeSchema>;
export const OnlineDirectoryWriteSchema = z.object({ ...base, operation: z.literal("directoryWrite"), expectedVersion: ConfigVersionSchema,
  expectedContractProjectId: uuid.nullable(), initialProjectId: uuid, projectName: onlineAssetName, change: OnlineDirectoryChangeSchema, verifyOnly: z.literal(true).optional() }).strict();
export type OnlineDirectoryWrite = z.infer<typeof OnlineDirectoryWriteSchema>;
export const OnlineAssetEditWriteSchema = z.object({ ...base, operation: z.literal("saveAssetEdit"), intentId: uuid,
  baseVersion: ConfigVersionSchema, contractProjectId: uuid, change: ProjectSaveOperationSchema, verifyOnly: z.literal(true).optional() }).strict();
export type OnlineAssetEditWrite = z.infer<typeof OnlineAssetEditWriteSchema>;
const suiteIdentity = { suiteRunId: uuid, suiteId: uuid, projectId: uuid };
// No report body, output path or server path crosses this boundary from the renderer.
export const SuiteExportSourceSchema = z.union([
  z.object({ ...suiteIdentity, location: z.object({ kind: z.literal("local") }).strict(), runId: uuid }).strict(),
  z.object({ ...suiteIdentity, location: z.object({ kind: z.literal("agent"), agentId: EntityIdSchema }).strict(),
    runId: EntityIdSchema, executionId: EntityIdSchema }).strict(),
]);
export type SuiteExportSource = z.infer<typeof SuiteExportSourceSchema>;
export const SuiteExportResultSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("cancelled") }).strict(),
  z.object({ state: z.literal("ready"), ticket: uuid }).strict(),
  z.object({ state: z.literal("saved"), folder: z.string().min(1) }).strict(),
]);
export const OnlineExecutionInputSchema = z.discriminatedUnion("operation", [
  z.object({ ...base, operation: z.literal("prepareSuiteExport"), source: SuiteExportSourceSchema, locale: z.enum(["zh-CN","en"]).optional() }).strict(),
  z.object({ ...base, operation: z.literal("finishSuiteExport"), ticket: uuid, save: z.boolean() }).strict(),
  z.object({ ...base, operation: z.literal("debugHistoryList"), locator: DebugIdentitySchema, offset: z.number().int().min(0).max(10000).default(0) }).strict(),
  z.object({ ...base, operation: z.literal("debugHistoryGet"), locator: DebugIdentitySchema, historyId: uuid }).strict(),
  z.object({ ...base, operation: z.literal("assets") }).strict(),
  z.object({ ...base, operation: z.literal("save"), delta: AssetDeltaSchema }).strict(),
  z.object({ ...base, operation: z.literal("saveProject"), project: ContractProjectSchema, expectedVersion: ConfigVersionSchema,
    directoryOnly: z.literal(true).optional() }).strict(),
  OnlineDirectoryWriteSchema,
  OnlineAssetEditWriteSchema,
  z.object({ ...base, operation: z.literal("publish"), project: ContractProjectSchema }).strict(),
  z.object({ ...base, operation: z.literal("publishNew"), name: z.string().min(1).max(128), project: ContractProjectSchema }).strict(),
  z.object({ ...base, operation: z.literal("agents") }).strict(),
  z.object({ ...base, operation: z.literal("datasetImport"), content: z.string().max(10 * 1024 * 1024), format: z.enum(["csv", "json"]) }).strict(),
  z.object({ ...base, operation: z.literal("datasetExport"), expectedVersion:z.string().min(1), datasetId: z.string().uuid(), format: z.enum(["csv", "json"]) }).strict(),
  z.object({ ...base, operation: z.literal("materials"), withUsage: z.boolean().optional() }).strict(),
  z.object({ ...base, operation: z.literal("jobAttachmentPaths"), jobId: EntityIdSchema }).strict(),
  z.object({ ...base, operation: z.literal("attachmentUpload"), attachment: AttachmentWriteSchema }).strict(),
  z.object({ ...base, operation: z.literal("attachmentRemove"), refId: MaterialRefSchema, expectedVersion: EntityIdSchema }).strict(),
  z.object({ ...base, operation: z.literal("saveAttachmentBindings"), expectedVersion: ConfigVersionSchema, attachmentPaths: AttachmentPathsSchema }).strict(),
  z.object({ ...base, operation: z.literal("credential"), action: z.enum(["status", "put", "remove"]), ref: SecretRefSchema, storage: z.enum(["project", "local"]), contractProjectId: z.string().uuid(), expectedVersion: ConfigVersionSchema.optional(), value: z.string().optional() }).strict(),
  z.object({ ...base, operation: z.literal("run"), fleetApproval: z.string().min(1).max(16384).optional(), peerAgentIds: z.array(EntityIdSchema).min(1).max(7).optional(), runId: z.string().uuid(), location: ExecutionLocationSchema, target: TaskTargetSchema, expectedVersion: ConfigVersionSchema, environmentId: z.string().uuid().optional(), debugSessionId: z.string().min(1).optional(), runConfig: RunConfigSchema, materials: CandidateMaterialSelectionSchema, localOnlyRefIds: z.array(z.string()), network: FixedNetworkInputSchema.optional() }).strict(),
  z.object({ ...base, operation: z.literal("stressBatch"), jobId: EntityIdSchema }).strict(),
  z.object({ ...base, operation: z.literal("list"), limit: z.number().int().min(1).max(100), beforeJobId: EntityIdSchema.optional() }).strict(),
  z.object({ ...base, operation: z.literal("findIntent"), agentId: EntityIdSchema, intentId: uuid }).strict(),
  z.object({ ...base, operation: z.enum(["status", "cancel", "report"]), location: ExecutionLocationSchema, runId: z.string().min(1) }).strict(),
]);
export type OnlineExecutionInput = z.infer<typeof OnlineExecutionInputSchema>;
export const AttachmentBindingsSchema = z.object({ version: ConfigVersionSchema, attachmentPaths: AttachmentPathsSchema }).strict();
export const AttachmentUsesSchema = z.array(z.object({ kind: z.enum(["job","schedule"]), id: EntityIdSchema, attachmentPaths: AttachmentPathsSchema }).strict());
export const OnlineMaterialsMetadataSchema = z.object({
  credentials: z.array(CredentialMetadataSchema), attachments: z.array(AttachmentMetadataSchema),
  capabilities: z.array(z.string()).optional(), defaults: AttachmentBindingsSchema.optional(), uses: AttachmentUsesSchema.optional(),
}).strict();
export const OnlineDatasetContentSchema = z.object({ columns: z.array(z.string()), rows: z.array(z.record(z.string(), JsonValueSchema)) }).strict();
export const OnlinePublishResultSchema = z.object({ scope: ServerProjectScopeSchema, view: OnlineProjectViewSchema }).strict();
const RemovalReferencesSchema = z.array(z.object({ kind: z.enum(["workflow", "suite", "stress-plan"]), id: z.string(), name: z.string() }).strict());
export const OnlineDirectoryResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("saved"), view: OnlineProjectViewSchema, path: z.string(), recovered: z.boolean() }).strict(),
  z.object({ status: z.enum(["version-conflict", "target-missing", "ambiguous-default", "legacy-layout", "unknown", "identity-conflict", "name-conflict"]),
    view: OnlineProjectViewSchema.optional() }).strict(),
  z.object({ status: z.literal("referenced"), view: OnlineProjectViewSchema,
    references: RemovalReferencesSchema }).strict(),
]);
export type OnlineDirectoryResult = z.infer<typeof OnlineDirectoryResultSchema>;
export const OnlineAssetSaveRejectionSchema = z.enum(["session-expired", "authorization", "removed", "scope", "identity", "quota", "invalid", "unsupported", "unavailable", "intent",
  "script-edit-required", "script-classification-disabled", "script-classification-unavailable"]);
export const OnlineAssetEditResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("saved"), view: OnlineProjectViewSchema, disposition: z.enum(["written", "converged", "recovered"]) }).strict(),
  z.object({ status: z.literal("conflict"), conflict: ProjectSaveConflictSchema, view: OnlineProjectViewSchema, references: RemovalReferencesSchema.optional() }).strict(),
  z.object({ status: z.enum(["busy", "read-only"]), view: OnlineProjectViewSchema.optional() }).strict(),
  z.object({ status: z.literal("unknown"), view: OnlineProjectViewSchema.optional(), reason: OnlineAssetSaveRejectionSchema.optional() }).strict(),
  z.object({ status: z.literal("rejected"), reason: OnlineAssetSaveRejectionSchema }).strict(),
]);
export type OnlineAssetSaveRejection = z.infer<typeof OnlineAssetSaveRejectionSchema>;
export type OnlineAssetEditResult = z.infer<typeof OnlineAssetEditResultSchema>;
export const PreparationRefusalSchema=z.object({kind:z.literal("not-submitted"),reason:z.enum(["agent-incompatible","agent-unavailable","runtime-mismatch","local-material-required","debug-session-expired","version_conflict","script-admission-denied","preparation-failed","credential-unavailable","attachment-unavailable"]),paths:z.array(ProjectRelativePathSchema).max(12).optional()}).strict();
export const JobAttachmentPathsSchema = z.object({ jobId: EntityIdSchema, attachmentPaths: AttachmentPathsSchema }).strict();
export const OnlineExecutionResultSchema = z.union([PreparationRefusalSchema,DebugHistoryPageSchema, DebugHistoryReadResultSchema, OnlineProjectViewSchema, ProjectExecutionAgentsSchema, OnlineJobSchema, z.array(OnlineJobSchema), OnlineLocalResultSchema, OnlineReportSchema, OnlineMaterialsMetadataSchema, AttachmentBindingsSchema, JobAttachmentPathsSchema, AttachmentMetadataSchema, CredentialMutationResultSchema, CredentialStatusResultSchema, OnlinePublishResultSchema, OnlineDirectoryResultSchema, OnlineAssetEditResultSchema, OnlineDatasetContentSchema, SuiteExportResultSchema, z.string()]);
export type OnlineExecutionResult = z.infer<typeof OnlineExecutionResultSchema>;
export interface OnlineExecutionPort { onlineExecution(input: OnlineExecutionInput): Promise<unknown> }
