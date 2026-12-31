import { RevisionInputSchema } from "./revisions.js";
import { AutomationProposalSchema } from "./automationProposals.js";
import { DirectoryChangeSchema } from "./directoryChange.js";
import { ContainerSettingsSaveSchema } from "./containerSettings.js";
import { PrivateInputSchema } from "./privateVariables.js";
import { SynchronizationInputSchema } from './synchronization.js';
import { OnlineConnectionInputSchema, OnlineIdentitySchema } from "./online/identity.js";
import { z } from "zod";
import { OnlineExecutionInputSchema,OnlineExecutionContextSchema } from "./online/execution.js";
import { RecoveryActionSchema } from "./saveRecovery.js";
import { CollaborationInputSchema } from './online/collaboration.js';
import { OnlineSchedulingInputSchema } from './online/scheduling.js';
import { StressCheckScopeSchema, StressPlanBaselineSchema, StressPlanSaveInputSchema, StressCompareInputSchema, StressExportInputSchema, StressReportFileSchema } from "./types.js";
import { StressPlanSchema } from "@apitern/core/schema";
import { EvidenceInvocationSchema, TestingContextSchema, TestingReadInputSchema, DatasetSaveInputSchema, SuiteSaveInputSchema, TestingDeleteInputSchema, DatasetExchangeInputSchema, DatasetExportInputSchema, SuiteInvocationSchema } from "./testing.js";
import {
  ApiAssetSchema,
  ApiRequestSchema,
  ApiTestCaseSchema,
  ComponentAssetSchema,
  ContractProjectSchema,
  HttpMethodSchema,
  InlineAuthBindingSchema,
  JsonValueSchema,
  StringRecordSchema,
  KeyValuePairSchema,
  ModelAssetSchema,
  OperationSchema,
  ResponseDefinitionSchema,
  SchemaNodeSchema,
  StressPolicySchema,
  DebugInvocationSchema,
  DebugFieldStateSchema,
  DebugHistoryListFilterSchema,
  DebugHistoryPreferencesSchema,
  WorkflowStatusSchema,
  WorkflowNodeSchema,
  WorkflowEdgeSchema,
  WorkflowSchema,
} from "@apitern/core/schema";
import {
  OnlineBaseUrlSchema,
  OnlineBatchEntrySchema,
  OnlineMappingEntrySchema,
  OnlinePathSchema,
  OnlineRegisterInputSchema,
  OnlineRoleSchema,
} from "./online/contract.js";
import {
  ApiLocatorSchema,
  ApiParentLocatorSchema,
  CaseLocatorSchema,
  CollectionLocatorSchema,
  ComponentLocatorSchema,
  EnvironmentLocatorSchema,
  FolderLocatorSchema,
  GroupLocatorSchema,
  ModelLocatorSchema,
  NodeLocatorSchema,
  ProjectLocatorSchema,
  RequestSaveTargetSchema,
  WorkflowImpactLocatorSchema,
  WorkflowLocatorSchema,
  WorkspaceLocatorSchema,
} from "./locations.js";
import { CredentialPutInputSchema, CredentialRefInputSchema } from "./credentials.js";
import { NetworkProfilesGetInputSchema, NetworkProfilesSaveInputSchema, NetworkSecretImportInputSchema } from "./network.js";
import {
  OAuthAuthorizationBeginInputSchema,
  OAuthAuthorizationSessionIdSchema,
  OAuthProfileActionInputSchema,
  OAuthProfileSaveInputSchema,
  OAuthProfileUnlinkInputSchema,
  OAuthProfilesGetInputSchema,
} from "./oauth.js";
import { IpcChannel, type IpcChannelName } from "./channels.js";
import { WorkspaceObservationInputSchema, WorkspaceRefreshInputSchema, localWorkspaceFailureMethodsByChannel, type LocalWorkspaceFailure, type LocalWorkspaceFailureChannel } from "./workspace-refresh.js";
import { AiSettingsWriteSchema, AiSourceRefSchema, AiCatalogImportSchema, AiPrepareSchema, AiStartSchema, AiCancelSchema, AiProbeSchema, AiDiscoverSchema, AiChoicesInputSchema, AiChoicesPageInputSchema } from "./ai/contract.js";
import { DesignExportInputSchema, DesignPreviewInputSchema } from "./design.js";
import {
  MockConfigSaveInputSchema,
  MockControlInputSchema,
  MockProjectCloseInputSchema,
  MockStartInputSchema,
} from "./mock.js";
import type {
  ApiccApi,
  ImportApplyInput,
  ImportPlanInput,
  ImportUndoInput,
  NodeCreateInput,
  StressRunInput,
} from "./types.js";
import type {
  Workflow as CoreWorkflow,
  WorkflowEdge as CoreWorkflowEdge,
  WorkflowNode as CoreWorkflowNode,
  WorkflowStatus as CoreWorkflowStatus,
} from "@apitern/core";

const StringMapSchema = z.record(z.string(), z.string());
type ExactType<Left, Right> =
  (<Value>() => Value extends Left ? 1 : 2) extends (<Value>() => Value extends Right ? 1 : 2)
    ? ((<Value>() => Value extends Right ? 1 : 2) extends (<Value>() => Value extends Left ? 1 : 2) ? true : false)
    : false;
type AssertExact<Value extends true> = Value;
export type WorkflowSchemaCoreParity = [
  AssertExact<ExactType<z.input<typeof WorkflowStatusSchema>, z.input<typeof import("@apitern/core").WorkflowStatusSchema>>>,
  AssertExact<ExactType<z.infer<typeof WorkflowStatusSchema>, CoreWorkflowStatus>>,
  AssertExact<ExactType<z.input<typeof WorkflowNodeSchema>, z.input<typeof import("@apitern/core").WorkflowNodeSchema>>>,
  AssertExact<ExactType<z.infer<typeof WorkflowNodeSchema>, CoreWorkflowNode>>,
  AssertExact<ExactType<z.input<typeof WorkflowEdgeSchema>, z.input<typeof import("@apitern/core").WorkflowEdgeSchema>>>,
  AssertExact<ExactType<z.infer<typeof WorkflowEdgeSchema>, CoreWorkflowEdge>>,
  AssertExact<ExactType<z.input<typeof WorkflowSchema>, z.input<typeof import("@apitern/core").WorkflowSchema>>>,
  AssertExact<ExactType<z.infer<typeof WorkflowSchema>, CoreWorkflow>>,
];
const CreateApiInputSchema = z.object({
  name: z.string(),
  protocol: z.enum(["http", "websocket", "soap"]).optional(),
  method: HttpMethodSchema.optional(),
  baseUrl: z.string().optional(),
  path: z.string().optional(),
}).strict();
const NodeCreateInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("group"), parent: WorkspaceLocatorSchema, name: z.string() }).strict(),
  z.object({ kind: z.literal("project"), parent: GroupLocatorSchema, name: z.string() }).strict(),
  z.object({ kind: z.literal("collection"), parent: ProjectLocatorSchema, name: z.string() }).strict(),
  z.object({ kind: z.literal("folder"), parent: ApiParentLocatorSchema, name: z.string() }).strict(),
  z.object({ kind: z.literal("api"), parent: ApiParentLocatorSchema, api: CreateApiInputSchema }).strict(),
]);
const EnvCreateInputSchema = z.object({
  locator: ProjectLocatorSchema,
  name: z.string(),
  extends: z.string().nullish(),
  variables: StringMapSchema.optional(),
  baseUrls: StringMapSchema.optional(),
}).strict();
const ProjectGlobalSettingsSchema = z.object({
  variables: StringMapSchema,
  query: z.array(KeyValuePairSchema),
  headers: z.array(KeyValuePairSchema),
  cookies: z.array(KeyValuePairSchema),
  body: z.array(KeyValuePairSchema),
}).strict();
const ContainerOperationsSchema = z.object({
  preOperations: z.array(OperationSchema),
  postOperations: z.array(OperationSchema),
}).strict();
const ContainerTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("collection"), locator: CollectionLocatorSchema }).strict(),
  z.object({ kind: z.literal("folder"), locator: FolderLocatorSchema }).strict(),
]);
const ContainerSaveInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("collection"), locator: CollectionLocatorSchema, operations: ContainerOperationsSchema.extend({ variables: StringMapSchema }).strict() }).strict(),
  z.object({ kind: z.literal("folder"), locator: FolderLocatorSchema, operations: ContainerOperationsSchema }).strict(),
]);
const CreateModelInputSchema = z.object({ name: z.string(), description: z.string(), schema: SchemaNodeSchema }).strict();
const CreateComponentInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("parameter"), name: z.string(), description: z.string(),
    definition: z.object({ location: z.enum(["path", "query", "header", "cookie"]), name: z.string(), schema: SchemaNodeSchema, required: z.boolean(), description: z.string() }).strict(),
  }).strict(),
  z.object({ kind: z.literal("auth"), name: z.string(), description: z.string(), definition: InlineAuthBindingSchema }).strict(),
  z.object({ kind: z.literal("response"), name: z.string(), description: z.string(), definition: ResponseDefinitionSchema }).strict(),
  z.object({ kind: z.literal("example"), name: z.string(), description: z.string(), definition: z.object({ name: z.string(), value: JsonValueSchema }).strict() }).strict(),
]);
const StressThresholdsSchema = z.object({
  maxErrorRate: z.number().finite().min(0).max(1).optional(),
  maxAssertionFailureRate: z.number().finite().min(0).max(1).optional(),
  maxP95Ms: z.number().finite().positive().optional(),
  minRps: z.number().finite().positive().optional(),
}).strict();
const StressOriginSchema = z.string().superRefine((value, ctx) => {
  try {
    const parsed = new URL(value);
    const authority = value.slice(value.indexOf("://") + 3);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:")
      || parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash
      || !/^[^/?#\s]+\/?$/.test(authority)) throw new Error("invalid origin");
  } catch {
    ctx.addIssue({ code: "custom", message: "必须是无路径、查询、片段和用户信息的 HTTP(S) origin" });
  }
}).transform((value) => {
  const parsed = new URL(value);
  return parsed.origin;
});
const StressOriginListSchema = z.array(StressOriginSchema).transform((values) => [...new Set(values)]);
const LegacyStressRunInputSchema = z.object({
  locator: ApiLocatorSchema,
  caseId: z.string(),
  envName: z.string().nullish(),
  concurrency: z.number().finite().int().positive().safe(),
  maxIterations: z.number().finite().int().positive().safe().nullish(),
  durationMs: z.number().finite().positive().max(Number.MAX_SAFE_INTEGER).nullish(),
  thresholds: StressThresholdsSchema.optional(),
  connectionMode: z.enum(["pooled", "fresh"]).optional(),
  confirmedTargetOrigins: StressOriginListSchema.optional(),
}).strict();
const StressRunInputSchema = z.union([LegacyStressRunInputSchema, z.object({ savedPlanId:z.string().uuid().optional(), savedPlanVersion:z.number().int().nonnegative().optional(), kind: z.literal("plan"), trial: z.literal(true).optional(), previewRevision: z.string().min(1).optional(), root: z.string().min(1), invocationId: z.string().uuid(), projectLocator: ProjectLocatorSchema, plan: StressPlanSchema, confirmedTargetOrigins: StressOriginListSchema.optional() }).strict()]);
const ImportPreviewInputSchema = z.object({ fileName: z.string(), content: z.string() }).strict();
const ImportPlanInputSchema = z.discriminatedUnion("mode", [
  z.object({ previewToken: z.string().uuid(), mode: z.literal("project"), target: GroupLocatorSchema, name: z.string() }).strict(),
  z.object({ previewToken: z.string().uuid(), mode: z.literal("module"), target: ProjectLocatorSchema, name: z.string(), sourceEnvironmentOptionToken: z.string().min(1).optional() }).strict(),
  z.object({
    previewToken: z.string().uuid(), mode: z.literal("merge"), target: CollectionLocatorSchema,
    sourceCollectionIds: z.array(z.string()).min(1),
    decisions: z.record(z.string(), z.object({ action: z.enum(["skip", "rename", "overwrite", "cancel"]), targetApiId: z.string().optional(), name: z.string().optional() }).strict()),
  }).strict(),
]);
const ImportApplyInputSchema = z.object({ planToken: z.string().uuid(), allowLossy: z.boolean() }).strict();
const ImportUndoInputSchema = z.object({ undoToken: z.string().uuid() }).strict();
const OnlineOwnerSchema = z.object({baseUrl:OnlineBaseUrlSchema,userId:z.string().min(1)}).strict();
const OptionalOwnerArgs = z.union([z.tuple([]),z.tuple([OnlineOwnerSchema])]);
const OnlineWorkspaceIdSchema = OnlineOwnerSchema.partial().extend({workspaceId:z.string().min(1)});
const OnlineWorkspaceOpenSchema = OnlineWorkspaceIdSchema.extend({ name: z.string().min(1), myRole: OnlineRoleSchema });
const OnlineFilesGetSchema = OnlineWorkspaceIdSchema.extend({ paths: z.array(z.string()).min(1).max(200) });
const OnlineFilePutSchema = OnlineWorkspaceIdSchema.extend({ path: OnlinePathSchema, content: z.string(), baseVersion: z.number().int().nonnegative() });
const OnlineFilesBatchSchema = OnlineWorkspaceIdSchema.extend({ files: z.array(OnlineBatchEntrySchema.strict()).min(1).max(200) });
const OnlineFileDeleteSchema = OnlineWorkspaceIdSchema.extend({ path: OnlinePathSchema, baseVersion: z.number().int().nonnegative() });
const OnlineMigrateScanSchema = z.object({ dir: z.string().min(1) }).strict();
const OnlineMigrateWriteSchema = z.object({
  dir: z.string().min(1),
  files: z.array(z.object({ path: OnlinePathSchema, content: z.string() }).strict()).min(1).max(200),
}).strict();
const OnlineProjectMappingSchema = OnlineWorkspaceIdSchema.extend({
  entries: z.array(OnlineMappingEntrySchema.strict()).min(1).max(200),
}).strict();
const AiSaveConfigSchema = z.object({ baseUrl: z.string().min(1), model: z.string().min(1), apiKey: z.string().optional() }).strict();
const AiSuggestSchema = z.object({ locator: ApiLocatorSchema, baseUrl: z.string().min(1), model: z.string().min(1) }).strict();
const AiTestConfigSchema = z.object({ baseUrl: z.string().min(1), model: z.string().min(1) }).strict();

export const IpcArgsSchemas = {
  [IpcChannel.EvidenceInspect]: z.tuple([EvidenceInvocationSchema]),
  [IpcChannel.EvidenceRerun]: z.tuple([EvidenceInvocationSchema]),
  [IpcChannel.EvidenceCancel]: z.tuple([EvidenceInvocationSchema]),
  [IpcChannel.TestingList]: z.tuple([TestingReadInputSchema]),
  [IpcChannel.AssertionOperators]: z.tuple([]),
  [IpcChannel.DatasetSave]: z.tuple([DatasetSaveInputSchema]),
  [IpcChannel.SuiteSave]: z.tuple([SuiteSaveInputSchema]),
  [IpcChannel.TestingDelete]: z.tuple([TestingDeleteInputSchema]),
  [IpcChannel.DatasetImport]: z.tuple([DatasetExchangeInputSchema]),
  [IpcChannel.DatasetExport]: z.tuple([DatasetExportInputSchema]),
  [IpcChannel.SuitePreview]: z.tuple([SuiteInvocationSchema]),
  [IpcChannel.SuiteRun]: z.tuple([SuiteInvocationSchema]),
  [IpcChannel.SuiteCancel]: z.tuple([SuiteInvocationSchema]),
  [IpcChannel.WsOpen]: z.tuple([z.string(), ProjectLocatorSchema.optional()]),
  [IpcChannel.WsResolveRoot]: z.tuple([z.string()]),
  [IpcChannel.WsRefresh]: z.tuple([WorkspaceRefreshInputSchema]),
  [IpcChannel.WsObserve]: z.tuple([WorkspaceObservationInputSchema]),
  [IpcChannel.WsCreate]: z.tuple([z.string(), z.string()]),
  [IpcChannel.WsPickDirectory]: z.tuple([]),
  [IpcChannel.WsValidate]: z.tuple([]),
  [IpcChannel.TreeGet]: z.tuple([]),
  [IpcChannel.NodeCreate]: z.tuple([NodeCreateInputSchema]),
  [IpcChannel.DirectoryInspect]: z.tuple([z.object({root:z.string().min(1),locator:ProjectLocatorSchema}).strict()]),
  [IpcChannel.ProjectRevision]: z.tuple([RevisionInputSchema]),
  [IpcChannel.AutomationProposal]: z.tuple([AutomationProposalSchema]),
  [IpcChannel.ContainerSettingsSave]: z.tuple([ContainerSettingsSaveSchema]),
  [IpcChannel.DirectoryApply]: z.tuple([z.object({ locator: ProjectLocatorSchema, source: ProjectLocatorSchema.optional(), root: z.string(), revision:z.string().min(1), change: DirectoryChangeSchema }).strict()]),
  [IpcChannel.NodeRename]: z.tuple([NodeLocatorSchema, z.string()]),
  [IpcChannel.NodeDelete]: z.tuple([NodeLocatorSchema]),
  [IpcChannel.EnvCreate]: z.tuple([EnvCreateInputSchema]),
  [IpcChannel.EnvVarsSave]: z.tuple([EnvironmentLocatorSchema, StringMapSchema]),
  [IpcChannel.EnvBaseUrlsSave]: z.tuple([EnvironmentLocatorSchema, StringMapSchema]),
  [IpcChannel.ContainerSave]: z.tuple([ContainerSaveInputSchema]),
  [IpcChannel.ContainerGet]: z.tuple([ContainerTargetSchema]),
  [IpcChannel.GlobalsSave]: z.tuple([ProjectLocatorSchema, ProjectGlobalSettingsSchema]),
  [IpcChannel.GlobalsGet]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.StressPolicySave]: z.tuple([ProjectLocatorSchema, StressPolicySchema]),
  [IpcChannel.ApiGet]: z.tuple([ApiLocatorSchema]),
  [IpcChannel.ApiSaveRecovery]: z.tuple([RecoveryActionSchema]),
  [IpcChannel.ApiCreateFromRequestDraft]: z.tuple([z.object({
    project: ProjectLocatorSchema,
    targetParent: RequestSaveTargetSchema,
    copy: ApiAssetSchema.optional(),copySourceId:z.string().uuid().optional(),
    name: z.string(),
    request: ApiRequestSchema,
    sourceProjectRevision: z.string().min(1),
    fields: z.array(DebugFieldStateSchema),
  }).strict()]),
  [IpcChannel.DebugProjectContext]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.ApiSave]: z.union([
    z.tuple([ApiLocatorSchema, ApiAssetSchema, z.string().min(1)]),
    z.tuple([ApiLocatorSchema, ApiAssetSchema, z.string().min(1), z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("append-contract-cases"), models: z.array(ModelAssetSchema), components: z.array(ComponentAssetSchema),
      }).strict(),
      z.object({
        kind: z.literal("update-contract-boundaries"), ids: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1).max(128),
      }).strict(),
    ])]),
  ]),
  [IpcChannel.ApiRequestDraftSave]: z.tuple([ApiLocatorSchema, ApiRequestSchema, z.string().min(1), z.array(DebugFieldStateSchema)]),
  [IpcChannel.CaseSave]: z.tuple([CaseLocatorSchema, ApiTestCaseSchema, z.string().min(1), z.array(DebugFieldStateSchema)]),
  [IpcChannel.CaseDraftSave]: z.tuple([CaseLocatorSchema, ApiTestCaseSchema, z.string().min(1), z.array(z.object({ caseId: z.string().min(1), scope: z.string().min(1) }).strict()), z.array(DebugFieldStateSchema)]),
  [IpcChannel.CaseDelete]: z.tuple([CaseLocatorSchema]),
  [IpcChannel.ModelList]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.ModelGet]: z.tuple([ModelLocatorSchema]),
  [IpcChannel.ModelCreate]: z.tuple([ProjectLocatorSchema, CreateModelInputSchema]),
  [IpcChannel.ModelSave]: z.tuple([ModelLocatorSchema, ModelAssetSchema]),
  [IpcChannel.ComponentList]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.ComponentGet]: z.tuple([ComponentLocatorSchema]),
  [IpcChannel.ComponentCreate]: z.tuple([ProjectLocatorSchema, CreateComponentInputSchema]),
  [IpcChannel.ComponentSave]: z.tuple([ComponentLocatorSchema, ComponentAssetSchema]),
  [IpcChannel.MockGet]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.MockConfigSave]: z.tuple([MockConfigSaveInputSchema]),
  [IpcChannel.MockStart]: z.tuple([MockStartInputSchema]),
  [IpcChannel.MockStop]: z.tuple([MockControlInputSchema]),
  [IpcChannel.MockReload]: z.tuple([MockControlInputSchema]),
  [IpcChannel.MockProjectClose]: z.tuple([MockProjectCloseInputSchema]),
  [IpcChannel.AssetReferences]: z.tuple([ProjectLocatorSchema, z.string()]),
  [IpcChannel.DebugSend]: z.tuple([z.object({ locator: ApiLocatorSchema, caseId: z.string(), envName: z.string().nullish() }).strict()]),
  [IpcChannel.DebugStart]: z.union([z.tuple([DebugInvocationSchema]), z.tuple([DebugInvocationSchema, TestingContextSchema])]),
  [IpcChannel.DebugWait]: z.tuple([z.object({ runId: z.string().min(1), includeHistoryId: z.literal(true).optional() }).strict()]),
  [IpcChannel.DebugCancel]: z.tuple([z.object({ runId: z.string().min(1) }).strict()]),
  [IpcChannel.DebugCookiesList]: z.tuple([z.object({ locator: ApiLocatorSchema, environmentId: z.string().min(1).optional() }).strict()]),
  [IpcChannel.DebugCookiesClear]: z.tuple([z.object({ locator: ApiLocatorSchema, environmentId: z.string().min(1).optional() }).strict()]),
  [IpcChannel.DebugPickFile]: z.tuple([]),
  [IpcChannel.DebugSaveProjected]: z.tuple([z.string().min(1), z.string()]),
  [IpcChannel.DebugHistoryList]: z.tuple([DebugHistoryListFilterSchema]),
  [IpcChannel.DebugHistoryGet]: z.tuple([z.string().uuid()]),
  [IpcChannel.DebugHistoryDelete]: z.tuple([z.string().uuid()]),
  [IpcChannel.DebugHistoryCleanup]: z.tuple([]),
  [IpcChannel.DebugHistoryPreferencesGet]: z.tuple([]),
  [IpcChannel.DebugHistoryPreferencesUpdate]: z.tuple([DebugHistoryPreferencesSchema]),
  [IpcChannel.DebugHistoryRestore]: z.tuple([z.object({
    historyId: z.string().uuid(),
    exchangeOrder: z.number().int().positive(),
    project: ProjectLocatorSchema.optional(),
  }).strict()]),
  [IpcChannel.DebugHistoryReplay]: z.tuple([z.union([
    z.string().uuid(),
    z.object({ historyId: z.string().uuid(), project: ProjectLocatorSchema }).strict(),
  ])]),
  [IpcChannel.CancelCollection]: z.tuple([z.object({ locator: CollectionLocatorSchema, invocationId: z.string().uuid() }).strict()]),
  [IpcChannel.RunCollection]: z.tuple([z.object({ invocationId: z.string().uuid().optional(), locator: CollectionLocatorSchema, envName: z.string().nullish(),
    preview: z.object({ root: z.string().min(1), revision: z.string().min(1), environmentId: z.string().optional() }).strict().optional() }).strict()]),
  [IpcChannel.PreviewCollection]: z.tuple([z.object({ root: z.string().min(1), locator: CollectionLocatorSchema, environmentId: z.string().optional() }).strict()]),
  [IpcChannel.CaseRunsList]: z.tuple([z.object({root:z.string().min(1),project:ProjectLocatorSchema}).strict()]),
  [IpcChannel.RunsList]: z.tuple([]),
  [IpcChannel.RunsGet]: z.union([z.tuple([z.string()]), z.tuple([StressReportFileSchema, z.object({ scope: ProjectLocatorSchema, digest: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict()])]),
  [IpcChannel.ArchiveReporter]: z.tuple([z.object({root:z.string().min(1),scope:ProjectLocatorSchema,file:StressReportFileSchema,
    digest:z.string().regex(/^[a-f0-9]{64}$/),reporterId:z.string().min(1).max(512).optional()}).strict()]),
  [IpcChannel.ProtocolMarket]: z.tuple([z.object({
    target:z.discriminatedUnion("mode",[
      z.object({mode:z.literal("local"),root:z.string().min(1),scope:ProjectLocatorSchema}).strict(),
      z.object({mode:z.literal("online"),context:OnlineExecutionContextSchema}).strict(),
    ]),change:z.object({action:z.enum(["install","upgrade","rollback","uninstall"]),digest:z.string().regex(/^[a-f0-9]{64}$/),
      issuer:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional(),
  }).strict()]),
  [IpcChannel.ImportPreview]: z.tuple([ImportPreviewInputSchema]),
  [IpcChannel.ImportPlan]: z.tuple([ImportPlanInputSchema]),
  [IpcChannel.ImportApply]: z.tuple([ImportApplyInputSchema]),
  [IpcChannel.ImportUndo]: z.tuple([ImportUndoInputSchema]),
  [IpcChannel.ProjectClone]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.ProjectMove]: z.tuple([ProjectLocatorSchema, GroupLocatorSchema]),
  [IpcChannel.DesignExport]: z.tuple([DesignExportInputSchema]),
  [IpcChannel.DesignPreview]: z.tuple([DesignPreviewInputSchema]),
  [IpcChannel.WfList]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.WfGet]: z.tuple([WorkflowLocatorSchema]),
  [IpcChannel.WfCreate]: z.tuple([z.object({ locator: ProjectLocatorSchema, template: WorkflowSchema.optional(), name: z.string() }).strict()]),
  [IpcChannel.WfDelete]: z.tuple([WorkflowLocatorSchema]),
  [IpcChannel.WfRename]: z.tuple([WorkflowLocatorSchema, z.string()]),
  [IpcChannel.WfSave]: z.tuple([WorkflowLocatorSchema, WorkflowSchema]),
  [IpcChannel.WfSetStatus]: z.tuple([WorkflowLocatorSchema, WorkflowStatusSchema]),
  [IpcChannel.WfImpact]: z.tuple([WorkflowImpactLocatorSchema]),
  [IpcChannel.WfRun]: z.tuple([z.object({ previewRevision: z.string().min(1).optional(), locator: WorkflowLocatorSchema, envName: z.string().nullish(), invocationId: z.string().uuid().optional(), root: z.string().min(1).optional(), inputs: StringRecordSchema(JsonValueSchema).optional() }).strict()]),
  [IpcChannel.WfProgress]: z.tuple([z.object({ locator: WorkflowLocatorSchema, invocationId: z.string().uuid(), root: z.string().min(1) }).strict()]),
  [IpcChannel.WfCancel]: z.tuple([z.object({ locator: WorkflowLocatorSchema, invocationId: z.string().uuid(), root: z.string().min(1) }).strict()]),
  [IpcChannel.StressRun]: z.tuple([StressRunInputSchema]),
  [IpcChannel.StressPreflight]: z.tuple([StressCheckScopeSchema, StressPlanSchema]),
  [IpcChannel.StressPlansList]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.StressRunsList]: z.tuple([ProjectLocatorSchema]),
  [IpcChannel.StressRunsGet]: z.tuple([ProjectLocatorSchema, StressReportFileSchema]),
  [IpcChannel.StressPlansGet]: z.tuple([ProjectLocatorSchema, z.string().uuid()]),
  [IpcChannel.StressPlansSave]: z.tuple([ProjectLocatorSchema, StressPlanSaveInputSchema]),
  [IpcChannel.StressPlansRemove]: z.tuple([ProjectLocatorSchema, z.string().uuid(), StressPlanBaselineSchema]),
  [IpcChannel.StressCompare]: z.tuple([ProjectLocatorSchema, StressCompareInputSchema]),
  [IpcChannel.StressExport]: z.tuple([ProjectLocatorSchema, StressExportInputSchema]),
  [IpcChannel.StressStop]: z.union([z.tuple([]), z.tuple([z.object({ runId: z.string().uuid(), root: z.string().min(1), projectLocator: ProjectLocatorSchema }).strict()])]),
  [IpcChannel.PrivateVariables]: z.tuple([PrivateInputSchema]),
  [IpcChannel.CredentialPut]: z.tuple([CredentialPutInputSchema]),
  [IpcChannel.CredentialRemove]: z.tuple([CredentialRefInputSchema]),
  [IpcChannel.CredentialStatus]: z.tuple([CredentialRefInputSchema]),
  [IpcChannel.OAuthProfilesGet]: z.tuple([OAuthProfilesGetInputSchema]),
  [IpcChannel.OAuthProfileSave]: z.tuple([OAuthProfileSaveInputSchema]),
  [IpcChannel.OAuthProfileUnlink]: z.tuple([OAuthProfileUnlinkInputSchema]),
  [IpcChannel.OAuthProfileAcquire]: z.tuple([OAuthProfileActionInputSchema]),
  [IpcChannel.OAuthProfileRefresh]: z.tuple([OAuthProfileActionInputSchema]),
  [IpcChannel.OAuthAuthorizeBegin]: z.tuple([OAuthAuthorizationBeginInputSchema]),
  [IpcChannel.OAuthAuthorizeStatus]: z.tuple([OAuthAuthorizationSessionIdSchema]),
  [IpcChannel.OAuthAuthorizeWait]: z.tuple([OAuthAuthorizationSessionIdSchema]),
  [IpcChannel.OAuthAuthorizeCancel]: z.tuple([OAuthAuthorizationSessionIdSchema]),
  [IpcChannel.NetworkProfilesGet]: z.tuple([NetworkProfilesGetInputSchema]),
  [IpcChannel.NetworkProfilesCheck]: z.tuple([NetworkProfilesSaveInputSchema.extend({environmentId:z.string().min(1).optional()})]),
  [IpcChannel.NetworkProfilesSave]: z.tuple([NetworkProfilesSaveInputSchema]),
  [IpcChannel.NetworkSecretImport]: z.tuple([NetworkSecretImportInputSchema]),
  [IpcChannel.OnlineRegister]: z.tuple([OnlineRegisterInputSchema.strict().extend({ baseUrl: OnlineBaseUrlSchema }).strict()]),
  [IpcChannel.OnlineLogin]: z.tuple([z.union([z.object({ baseUrl: OnlineBaseUrlSchema, remember:z.boolean().optional(), username: z.string(), password: z.string(),otp:z.string().regex(/^[0-9]{6}$/).optional() }).strict(),
    z.object({baseUrl:OnlineBaseUrlSchema,remember:z.boolean().optional(),method:z.literal("oidc"),provider:z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).optional()}).strict()])]),
  [IpcChannel.OnlineConnection]: z.tuple([OnlineConnectionInputSchema]),
  [IpcChannel.OnlineIdentity]: z.tuple([OnlineIdentitySchema]),
  [IpcChannel.OnlineAuthConfig]: z.tuple([OnlineBaseUrlSchema]),
  [IpcChannel.OnlineLogout]: OptionalOwnerArgs,
  [IpcChannel.OnlineResume]: z.tuple([z.object({ baseUrl: OnlineBaseUrlSchema }).strict()]),
  [IpcChannel.OnlineMe]: z.tuple([]),
  [IpcChannel.OnlineWorkspaceList]: OptionalOwnerArgs,
  [IpcChannel.OnlineWorkspaceCreate]: z.tuple([OnlineOwnerSchema.partial().extend({ name: z.string().min(1) })]),
  [IpcChannel.OnlineTreeGet]: z.tuple([OnlineWorkspaceIdSchema]),
  [IpcChannel.OnlineFilesGet]: z.tuple([OnlineFilesGetSchema]),
  [IpcChannel.OnlineFilePut]: z.tuple([OnlineFilePutSchema]),
  [IpcChannel.OnlineFilesBatch]: z.tuple([OnlineFilesBatchSchema]),
  [IpcChannel.OnlineFileDelete]: z.tuple([OnlineFileDeleteSchema]),
  [IpcChannel.OnlineWorkspaceOpen]: z.tuple([OnlineWorkspaceOpenSchema]),
  [IpcChannel.OnlineWorkspaceActivate]: z.tuple([OnlineWorkspaceIdSchema]),
  [IpcChannel.OnlineWorkspaceClose]: z.tuple([OnlineWorkspaceIdSchema.partial().optional()]),
  [IpcChannel.OnlineTreeView]: z.tuple([OnlineWorkspaceIdSchema.extend({fresh:z.boolean().optional()})]),
  [IpcChannel.OnlineMigrateScan]: z.tuple([OnlineMigrateScanSchema]),
  [IpcChannel.OnlineMigrateWrite]: z.tuple([OnlineMigrateWriteSchema]),
  [IpcChannel.OnlineProjectMapping]: z.tuple([OnlineProjectMappingSchema]),
  [IpcChannel.OnlineGroupsList]: z.tuple([OnlineWorkspaceIdSchema]),
  [IpcChannel.OnlineExecution]: z.tuple([OnlineExecutionInputSchema]),
  [IpcChannel.OnlineCollaboration]: z.tuple([CollaborationInputSchema]),
  [IpcChannel.Synchronization]: z.tuple([SynchronizationInputSchema]),
  [IpcChannel.OnlineScheduling]: z.tuple([OnlineSchedulingInputSchema]),
  [IpcChannel.AiSaveConfig]: z.tuple([AiSaveConfigSchema]),
  [IpcChannel.AiGetConfig]: z.tuple([]),
  [IpcChannel.AiSuggest]: z.tuple([AiSuggestSchema]),
  [IpcChannel.AiTestConfig]: z.tuple([AiTestConfigSchema]),
  [IpcChannel.AiSettingsRead]: z.tuple([AiSourceRefSchema.optional()]),
  [IpcChannel.AiSettingsWrite]: z.tuple([AiSettingsWriteSchema]),
  [IpcChannel.AiCatalogImport]: z.tuple([AiCatalogImportSchema]),
  [IpcChannel.AiCatalogReload]: z.tuple([]),
  [IpcChannel.AiConnectionTest]: z.tuple([AiProbeSchema]),
  [IpcChannel.AiDiscover]: z.tuple([AiDiscoverSchema]),
  [IpcChannel.AiPrepareAssistance]: z.tuple([AiPrepareSchema]),
  [IpcChannel.AiInspectChoices]: z.tuple([AiChoicesInputSchema]),
  [IpcChannel.AiReadChoicesPage]: z.tuple([AiChoicesPageInputSchema]),
  [IpcChannel.AiStart]: z.tuple([AiStartSchema]),
  [IpcChannel.AiCancel]: z.tuple([AiCancelSchema]),
  [IpcChannel.OpenPluginsHome]: z.tuple([]),
  [IpcChannel.PluginsList]: z.tuple([]),
} satisfies Record<IpcChannelName, z.ZodTypeAny>;

export type IpcArgsMap = { [Channel in IpcChannelName]: z.infer<(typeof IpcArgsSchemas)[Channel]> };
export type IpcInputArgsMap = { [Channel in IpcChannelName]: z.input<(typeof IpcArgsSchemas)[Channel]> };

type IpcArgsMatch = {
  // These existing public methods keep their scalar signatures while preload wraps
  // them in strict transport objects required by the existing main IPC handlers.
  [Channel in IpcChannelName]: Channel extends
    | typeof IpcChannel.OnlineTreeGet
    | typeof IpcChannel.OnlineWorkspaceActivate
    | typeof IpcChannel.OnlineTreeView
    | typeof IpcChannel.OnlineMigrateScan
    | typeof IpcChannel.OnlineGroupsList
    ? true
    : IpcArgsMap[Channel] extends Parameters<ApiccApi[(typeof resultMethodByChannel)[Channel]]> ? true : false;
};

const resultMethodByChannel = {
  ...localWorkspaceFailureMethodsByChannel,
  [IpcChannel.EvidenceInspect]: "inspectEvidence",
  [IpcChannel.EvidenceRerun]: "rerunEvidence",
  [IpcChannel.EvidenceCancel]: "cancelEvidence",
  [IpcChannel.TestingList]: "listTestingAssets",
  [IpcChannel.AssertionOperators]: "assertionOperators",
  [IpcChannel.TestingDelete]: "deleteTestingAsset",
  [IpcChannel.DatasetImport]: "importDataset",
  [IpcChannel.DatasetExport]: "exportDataset",
  [IpcChannel.SuitePreview]: "previewSuite",
  [IpcChannel.SuiteRun]: "runSuite",
  [IpcChannel.SuiteCancel]: "cancelSuite",
  [IpcChannel.WsPickDirectory]: "wsPickDirectory",
  [IpcChannel.WsValidate]: "wsValidate",
  [IpcChannel.TreeGet]: "treeGet",
  [IpcChannel.NodeCreate]: "nodeCreate",
  [IpcChannel.DirectoryInspect]: "directoryInspect",
  [IpcChannel.ProjectRevision]: "projectRevision",
  [IpcChannel.AutomationProposal]: "automationProposal",
  [IpcChannel.ContainerSettingsSave]: "containerSettingsSave",
  [IpcChannel.DirectoryApply]: "directoryApply",
  [IpcChannel.NodeRename]: "nodeRename",
  [IpcChannel.NodeDelete]: "nodeDelete",
  [IpcChannel.EnvCreate]: "envCreate",
  [IpcChannel.ContainerSave]: "containerSave",
  [IpcChannel.ContainerGet]: "containerGet",
  [IpcChannel.GlobalsGet]: "globalsGet",
  [IpcChannel.StressPolicySave]: "stressPolicySave",
  [IpcChannel.ApiGet]: "apiGet",
  [IpcChannel.ApiSaveRecovery]: "apiSaveRecovery",
  [IpcChannel.DebugProjectContext]: "debugProjectContext",
  [IpcChannel.CaseDelete]: "caseDelete",
  [IpcChannel.ModelList]: "modelList",
  [IpcChannel.ModelGet]: "modelGet",
  [IpcChannel.ModelCreate]: "modelCreate",
  [IpcChannel.ModelSave]: "modelSave",
  [IpcChannel.ComponentList]: "componentList",
  [IpcChannel.ComponentGet]: "componentGet",
  [IpcChannel.ComponentCreate]: "componentCreate",
  [IpcChannel.ComponentSave]: "componentSave",
  [IpcChannel.MockGet]: "mockGet",
  [IpcChannel.MockConfigSave]: "mockConfigSave",
  [IpcChannel.MockStart]: "mockStart",
  [IpcChannel.MockStop]: "mockStop",
  [IpcChannel.MockReload]: "mockReload",
  [IpcChannel.MockProjectClose]: "mockProjectClose",
  [IpcChannel.AssetReferences]: "assetReferences",
  [IpcChannel.DebugSend]: "debugSend",
  [IpcChannel.DebugStart]: "debugStart",
  [IpcChannel.DebugWait]: "debugWait",
  [IpcChannel.DebugCancel]: "debugCancel",
  [IpcChannel.DebugCookiesList]: "debugCookiesList",
  [IpcChannel.DebugCookiesClear]: "debugCookiesClear",
  [IpcChannel.DebugPickFile]: "debugPickFile",
  [IpcChannel.DebugSaveProjected]: "debugSaveProjected",
  [IpcChannel.DebugHistoryList]: "debugHistoryList",
  [IpcChannel.DebugHistoryGet]: "debugHistoryGet",
  [IpcChannel.DebugHistoryDelete]: "debugHistoryDelete",
  [IpcChannel.DebugHistoryCleanup]: "debugHistoryCleanup",
  [IpcChannel.DebugHistoryPreferencesGet]: "debugHistoryPreferencesGet",
  [IpcChannel.DebugHistoryPreferencesUpdate]: "debugHistoryPreferencesUpdate",
  [IpcChannel.DebugHistoryRestore]: "debugHistoryRestore",
  [IpcChannel.DebugHistoryReplay]: "debugHistoryReplay",
  [IpcChannel.RunCollection]: "runCollection",
  [IpcChannel.CancelCollection]: "cancelCollection",
  [IpcChannel.PreviewCollection]: "previewCollection",
  [IpcChannel.CaseRunsList]: "caseRunsList",
  [IpcChannel.RunsList]: "runsList",
  [IpcChannel.RunsGet]: "runsGet",
  [IpcChannel.ArchiveReporter]: "archiveReporter",
  [IpcChannel.ProtocolMarket]: "protocolMarket",
  [IpcChannel.ImportPreview]: "importPreview",
  [IpcChannel.ImportPlan]: "importPlan",
  [IpcChannel.ImportApply]: "importApply",
  [IpcChannel.ImportUndo]: "importUndo",
  [IpcChannel.ProjectClone]: "projectClone",
  [IpcChannel.ProjectMove]: "projectMove",
  [IpcChannel.DesignExport]: "designExport",
  [IpcChannel.DesignPreview]: "designPreview",
  [IpcChannel.WfList]: "wfList",
  [IpcChannel.WfGet]: "wfGet",
  [IpcChannel.WfCreate]: "wfCreate",
  [IpcChannel.WfDelete]: "wfDelete",
  [IpcChannel.WfRename]: "wfRename",
  [IpcChannel.WfImpact]: "wfImpact",
  [IpcChannel.WfRun]: "wfRun",
  [IpcChannel.WfProgress]: "wfProgress",
  [IpcChannel.WfCancel]: "wfCancel",
  [IpcChannel.StressRun]: "stressRun",
  [IpcChannel.StressPreflight]: "stressPreflight",
  [IpcChannel.StressPlansList]: "stressPlansList",
  [IpcChannel.StressRunsList]: "stressRunsList",
  [IpcChannel.StressRunsGet]: "stressRunsGet",
  [IpcChannel.StressPlansGet]: "stressPlansGet",
  [IpcChannel.StressPlansSave]: "stressPlansSave",
  [IpcChannel.StressPlansRemove]: "stressPlansRemove",
  [IpcChannel.StressCompare]: "stressCompare",
  [IpcChannel.StressExport]: "stressExport",
  [IpcChannel.StressStop]: "stressStop",
  [IpcChannel.PrivateVariables]: "privateVariables",
  [IpcChannel.CredentialPut]: "credentialPut",
  [IpcChannel.CredentialRemove]: "credentialRemove",
  [IpcChannel.CredentialStatus]: "credentialStatus",
  [IpcChannel.OAuthProfilesGet]: "oauthProfilesGet",
  [IpcChannel.OAuthProfileSave]: "oauthProfileSave",
  [IpcChannel.OAuthProfileUnlink]: "oauthProfileUnlink",
  [IpcChannel.OAuthProfileAcquire]: "oauthProfileAcquire",
  [IpcChannel.OAuthProfileRefresh]: "oauthProfileRefresh",
  [IpcChannel.OAuthAuthorizeBegin]: "oauthAuthorizeBegin",
  [IpcChannel.OAuthAuthorizeStatus]: "oauthAuthorizeStatus",
  [IpcChannel.OAuthAuthorizeWait]: "oauthAuthorizeWait",
  [IpcChannel.OAuthAuthorizeCancel]: "oauthAuthorizeCancel",
  [IpcChannel.NetworkProfilesGet]: "networkProfilesGet",
  [IpcChannel.NetworkProfilesCheck]: "networkProfilesCheck",
  [IpcChannel.NetworkProfilesSave]: "networkProfilesSave",
  [IpcChannel.NetworkSecretImport]: "networkSecretImport",
  [IpcChannel.OnlineRegister]: "onlineRegister",
  [IpcChannel.OnlineLogin]: "onlineLogin",
  [IpcChannel.OnlineIdentity]: "onlineIdentity",
  [IpcChannel.OnlineConnection]: "onlineConnection",
  [IpcChannel.OnlineAuthConfig]: "authConfig",
  [IpcChannel.OnlineLogout]: "onlineLogout",
  [IpcChannel.OnlineResume]: "onlineResume",
  [IpcChannel.OnlineMe]: "onlineMe",
  [IpcChannel.OnlineWorkspaceList]: "onlineWorkspaceList",
  [IpcChannel.OnlineWorkspaceCreate]: "onlineWorkspaceCreate",
  [IpcChannel.OnlineTreeGet]: "onlineTreeGet",
  [IpcChannel.OnlineFilesGet]: "onlineFilesGet",
  [IpcChannel.OnlineFilePut]: "onlineFilePut",
  [IpcChannel.OnlineFilesBatch]: "onlineFilesBatch",
  [IpcChannel.OnlineFileDelete]: "onlineFileDelete",
  [IpcChannel.OnlineWorkspaceOpen]: "onlineWorkspaceOpen",
  [IpcChannel.OnlineWorkspaceActivate]: "onlineWorkspaceActivate",
  [IpcChannel.OnlineWorkspaceClose]: "onlineWorkspaceClose",
  [IpcChannel.OnlineTreeView]: "onlineTreeView",
  [IpcChannel.OnlineMigrateScan]: "onlineMigrateScan",
  [IpcChannel.OnlineMigrateWrite]: "onlineMigrateWrite",
  [IpcChannel.OnlineProjectMapping]: "onlineProjectMapping",
  [IpcChannel.OnlineGroupsList]: "onlineGroupsList",
  [IpcChannel.OnlineExecution]: "onlineExecution",
  [IpcChannel.OnlineCollaboration]: 'onlineCollaboration',
  [IpcChannel.OnlineScheduling]: 'onlineScheduling',
  [IpcChannel.Synchronization]: 'synchronization',
  [IpcChannel.AiSaveConfig]: "aiSaveConfig",
  [IpcChannel.AiGetConfig]: "aiGetConfig",
  [IpcChannel.AiSuggest]: "aiSuggest",
  [IpcChannel.AiTestConfig]: "aiTestConfig",
  [IpcChannel.AiSettingsRead]: "aiSettingsRead",
  [IpcChannel.AiSettingsWrite]: "aiSettingsWrite",
  [IpcChannel.AiCatalogImport]: "aiCatalogImport",
  [IpcChannel.AiCatalogReload]: "aiCatalogReload",
  [IpcChannel.AiConnectionTest]: "aiConnectionTest",
  [IpcChannel.AiDiscover]: "aiDiscover",
  [IpcChannel.AiPrepareAssistance]: "aiPrepareAssistance",
  [IpcChannel.AiInspectChoices]: "aiInspectChoices",
  [IpcChannel.AiReadChoicesPage]: "aiReadChoicesPage",
  [IpcChannel.AiStart]: "aiStart",
  [IpcChannel.AiCancel]: "aiCancel",
  [IpcChannel.OpenPluginsHome]: "openPluginsHome",
  [IpcChannel.PluginsList]: "pluginsList",
} as const satisfies Record<IpcChannelName, keyof ApiccApi>;

type MismatchedIpcArgs = { [Channel in IpcChannelName]: IpcArgsMatch[Channel] extends true ? never : Channel }[IpcChannelName];
type AssertNoMismatchedIpcArgs<Value extends never> = Value;
type IpcArgsAreSynchronizedWithPreload = AssertNoMismatchedIpcArgs<MismatchedIpcArgs>;

export type IpcResultMap = {
  [Channel in IpcChannelName]: Awaited<ReturnType<ApiccApi[(typeof resultMethodByChannel)[Channel]]>>;
};

export type IpcTransportResultMap = {
  [Channel in IpcChannelName]: IpcResultMap[Channel] | (Channel extends LocalWorkspaceFailureChannel ? LocalWorkspaceFailure : never);
};
type LocalWorkspaceFailureMethod = (typeof resultMethodByChannel)[LocalWorkspaceFailureChannel];
export type ApiccBridge = {
  [Method in keyof ApiccApi]: Method extends LocalWorkspaceFailureMethod
    ? (...args: Parameters<Extract<ApiccApi[Method], (...args: never[]) => unknown>>) => Promise<Awaited<ReturnType<Extract<ApiccApi[Method], (...args: never[]) => unknown>>> | LocalWorkspaceFailure>
    : ApiccApi[Method];
};

export function parseIpcArgs<Channel extends IpcChannelName>(channel: Channel, rawArgs: unknown): IpcArgsMap[Channel] {
  const result = IpcArgsSchemas[channel].safeParse(rawArgs);
  if (!result.success) {
    const issue = result.error.issues[0];
    const location = issue ? `${issue.path.join(".") || "(root)"} ${issue.message}` : "未知错误";
    throw new Error(`[${channel}] 入参校验失败: ${location}`);
  }
  return result.data as IpcArgsMap[Channel];
}

export type { ImportApplyInput, ImportPlanInput, ImportUndoInput, NodeCreateInput, StressRunInput };
