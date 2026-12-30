import type { SyncCandidate, SyncCandidateView, SyncFixedDetailRequest, SyncFixedDetail, SyncDecisions, SyncHistoryEntry, SyncPolicyValues, SyncReceipt, SyncSource, SourceMaterialLease, SyncStorageLimits, WriteFaultInjector } from "@apitern/core/sync";
import type { SourceHostOptions } from "../../source-host/index.js";
import type { LocalSyncSession } from "./contracts.js";

export interface LocalSyncLocation { groupId: string; projectId: string }
export interface LocalSyncAuthorization { generation: string; actor: { id: string; name: string } }
export interface LocalSyncReadSlot { release(): void; retain(): void }
export interface LocalSyncAdmission { acquire(projectKey: string, projectLimit: number, hostLimit: number): LocalSyncReadSlot }
/** Main-only trusted ports. Secrets, route identities and tool/private roots never enter a project DTO. */
export interface LocalSyncDependencies {
  session: LocalSyncSession;
  sourceHost: Omit<SourceHostOptions, "cache" | "onContent" | "maxRedirects"> & { maxRedirects: number };
  acquireMaterial(source: SyncSource, signal: AbortSignal): Promise<SourceMaterialLease>;
  authorize(projectId: string, signal?: AbortSignal): Promise<LocalSyncAuthorization>;
  readCoreBuildId(): Promise<string>;
  policy?: SyncPolicyValues;
  storageLimits?: SyncStorageLimits;
  now?: () => number;
  writeFault?: WriteFaultInjector;
  admission?: LocalSyncAdmission;
}
export interface LocalSync {
  archivedSources(location: LocalSyncLocation): Promise<SyncSource[]>;
  bindingImpact(location: LocalSyncLocation, sourceId: string): Promise<import("./contracts.js").SyncBindingImpact>;
  changeBinding(location: LocalSyncLocation, sourceId: string, action: import("./contracts.js").BindingAction, digest: string, moduleId?: string): Promise<SyncSource | null>;
  sources(location: LocalSyncLocation): Promise<SyncSource[]>;
  saveSource(location: LocalSyncLocation, source: SyncSource, expectedRevision: string): Promise<SyncSource>;
  check(location: LocalSyncLocation, sourceId: string, signal?: AbortSignal): Promise<SyncCandidateView>;
  detail(location: LocalSyncLocation, request: SyncFixedDetailRequest): Promise<SyncFixedDetail>;
  candidate(location: LocalSyncLocation, candidateId: string): Promise<SyncCandidateView>;
  apply(location: LocalSyncLocation, candidate: Pick<SyncCandidate, "id" | "candidateDigest">, decisions: SyncDecisions, intentId: string): Promise<SyncReceipt>;
  previewRollback(location: LocalSyncLocation, historyId: string): Promise<import("./contracts.js").SyncRollbackPreview>;
  rollback(location: LocalSyncLocation, historyId: string, intentId: string, previewDigest?: string): Promise<SyncReceipt>;
  operation(location: LocalSyncLocation, intentId: string): Promise<SyncReceipt | null>;
  history(location: LocalSyncLocation): Promise<SyncHistoryEntry[]>;
}
