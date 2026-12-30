import {z} from "zod";
import {SyncStampSchema,SyncHashSchema,SyncRevisionSchema,SyncRollbackChangesSchema, type SyncPolicyValues} from "@apitern/core/sync";
import type {SecretStore,createNetworkProfileHost} from "@apitern/core";
const uuid=z.string().uuid();
export interface SessionView {readOnly:boolean}
export interface LocalSyncSession {
  readonly root?:string|null;
  locateProject(location:ProjectLocator):unknown;
  captureDraftWriteContext():{root:string;generation:number};
  runSyncContext<T>(context:{root:string;generation:number},
    operation:(view:SessionView,assertDirectory:()=>Promise<void>)=>Promise<T>):Promise<T>;
}
export interface ProjectLocator {workspaceId:string;groupId:string;projectId:string}
type NetworkHost=Awaited<ReturnType<typeof createNetworkProfileHost>>;
export interface SyncMaterials {
  sourceAccess(locator:ProjectLocator):Promise<{secretStore:SecretStore;host:NetworkHost;scope:NetworkHost["scope"]["project"]}>;
}
export interface SyncHostSettings { revision?: string; maxRedirects: number; policy: SyncPolicyValues; git: 'available' | 'missing'; ssh: 'available' | 'missing' }
const BindingActionSchema = z.enum(['pause', 'resume', 'detach', 'move']);
export type BindingAction = z.infer<typeof BindingActionSchema>;
export const SyncBindingImpactSchema = z.object({
  sourceId: uuid, sourceRevision: SyncRevisionSchema, digest: SyncHashSchema, apiKeys: z.array(z.string()),
  exclusiveMappings: z.number().int().nonnegative(), historyCount: z.number().int().nonnegative(),
  scheduleEnabled: z.boolean(), activeChecks: z.number().int().nonnegative(),
}).strict();
export type SyncBindingImpact = z.infer<typeof SyncBindingImpactSchema>;
export const SyncRollbackPreviewSchema = z.object({
  sourceId: uuid, historyId: uuid, digest: SyncHashSchema, historyDigest: SyncHashSchema.optional(), stamp: SyncStampSchema, changes: SyncRollbackChangesSchema,
}).strict();
export type SyncRollbackPreview = z.infer<typeof SyncRollbackPreviewSchema>;
export const SyncMaterialStatusSchema = z.object({ refId: z.string(), kind: z.enum(['credential','network-profile']), status: z.enum(['available','registered','missing','unavailable']), version: z.string().nullable() }).strict();
export type SyncMaterialStatus = z.infer<typeof SyncMaterialStatusSchema>;
