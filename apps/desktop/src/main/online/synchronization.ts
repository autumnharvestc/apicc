import { z } from 'zod';
import { hash } from '@apitern/core/sync';
import { createMemberExecutionRequest, ExecutionHttpError } from '@apitern/execution/client';
import { ProjectCollaborationAccessSchema } from '@apitern/execution/client/collaboration';
import { SyncSourceSchema, SyncSourceSaveInputSchema, SyncCandidateViewSchema, SyncFixedDetailSchema, SyncReceiptSchema, SyncHistoryEntrySchema, SyncApplicationInputSchema, SyncRollbackRequestSchema, SyncCheckRequestSchema, SyncCheckAcceptedSchema, SyncCheckStatusSchema, SyncCheckLookupSchema, CredentialMetadataSchema, SchedulePreviewSchema, syncErrorCodeValues } from '@apitern/execution/contract';
import { SyncBindingImpactSchema, SyncRollbackPreviewSchema, SyncIntentOutcomeSchema, SynchronizationInputSchema, SyncScheduleViewSchema, SyncPolicyViewSchema, type SynchronizationInput } from '../../shared/synchronization.js';
import type { OnlineSession } from './session.js';
import { onlineWriteRefusalCodes } from '../sync/writeRefusals.js';
const staleCheckCodes = ["SYNC_PROJECT_ASSETS_CHANGED", "SYNC_SOURCE_REVISION_CHANGED"];
const detailErrorCodes = new Set<string>(syncErrorCodeValues);

/** Remote materials and source reads never fall back to the current computer. */
export async function handleOnlineSynchronization(deps: { session: OnlineSession; fetch?: typeof fetch; openExternal?: (url: string) => Promise<void> }, raw: SynchronizationInput): Promise<unknown> {
  const input = SynchronizationInputSchema.parse(raw); if (input.scope.kind !== 'online') throw Error('SYNC_CONTEXT_CHANGED');
  const binding = deps.session.captureExecution(input.scope.context), scope = input.scope.context.scope;
  const previewCodes = [...onlineWriteRefusalCodes, 'sync_history_not_found', 'sync_source_not_found', 'sync_history_integrity_mismatch'];
  const errorCodes = input.operation === 'previewRollback' ? previewCodes : input.operation === 'check' ? staleCheckCodes : input.operation === 'detail' ? syncErrorCodeValues : input.operation === 'apply' || input.operation === 'rollback' ? onlineWriteRefusalCodes : undefined;
  const request = createMemberExecutionRequest(binding, deps.fetch, undefined, errorCodes ? { errorCodes } : undefined), project = `workspaces/${scope.workspaceId}/projects/${scope.projectId}`, path = `${project}/sync`;
  const expected = 'intentId' in input && 'expectedSourceRevision' in input ? { formatVersion: 1 as const, intentId: input.intentId, expectedSourceRevision: input.expectedSourceRevision, expectedAssetVersion: input.expectedAssetVersion } : undefined;
  try {
    switch (input.operation) {
      case 'activate': return null;
      case 'openPolicy': {
        const permissions = await request('GET', `${project}/access`, undefined, ProjectCollaborationAccessSchema);
        binding.assertCurrent();
        if (!permissions.capabilities.includes('sync.manage')) throw Error('forbidden');
        if (!deps.openExternal) throw Error('SYNC_OPERATION_UNAVAILABLE');
        const origin = binding.serverId.replace(/\/api\/v1$/, '');
        await deps.openExternal(`${origin}/${project}/sync-policy`);
        return null;
      }
      case 'archivedSources': return request('GET', `${path}/sources/archived`, undefined, z.array(SyncSourceSchema));
      case 'bindingImpact': return request('GET', `${path}/sources/${input.sourceId}/binding`, undefined, SyncBindingImpactSchema);
      case 'changeBinding': return request('PUT', `${path}/sources/${input.sourceId}/binding`,
        { formatVersion: 1, action: input.action, digest: input.digest, moduleId: input.moduleId ?? null }, SyncSourceSchema.nullable());
      case 'sources': return request('GET', `${path}/sources`, undefined, z.array(SyncSourceSchema));
      case 'saveSource': return request(input.expectedRevision === '0' ? 'POST' : 'PUT', `${path}/sources${input.expectedRevision === '0' ? '' : '/' + input.source.id}`, SyncSourceSaveInputSchema.parse({ formatVersion: 1, intentId: input.intentId, expectedSourceRevision: input.expectedRevision, expectedAssetVersion: input.expectedAssetVersion, source: input.source }), SyncSourceSchema);
      case 'check': return await request('POST', `${path}/sources/${input.sourceId}/checks`, SyncCheckRequestSchema.parse(expected), SyncCheckAcceptedSchema);
      case 'checks': return request('GET', `${path}/checks?sourceId=${input.sourceId}`, undefined, SyncCheckLookupSchema);
      case 'checkStatus': return request('GET', `${path}/checks/${input.checkId}`, undefined, SyncCheckStatusSchema);
      case 'cancel': return request('POST', `${path}/checks/${input.checkId}/cancel`, {}, SyncCheckStatusSchema);
      case 'detail': { const detail = await request('GET', `${path}/candidates/${input.request.candidateId}/changes/${input.request.changeId}/details?side=${input.request.side}`, undefined, SyncFixedDetailSchema); if (detail.candidateId !== input.request.candidateId || detail.candidateDigest !== input.request.candidateDigest || detail.changeId !== input.request.changeId || detail.side !== input.request.side) throw Error('SYNC_CANDIDATE_MISMATCH'); return detail; }
      case 'candidate': return request('GET', `${path}/candidates/${input.candidateId}`, undefined, SyncCandidateViewSchema);
      case 'apply': {
        const decisions = { ...input.decisions, entries: [...input.decisions.entries].sort((a, b) => a.changeId < b.changeId ? -1 : a.changeId > b.changeId ? 1 : 0) };
        const body = SyncApplicationInputSchema.parse({ ...expected, sourceId: input.sourceId, candidateId: input.candidateId, candidateDigest: input.candidateDigest, decisions: input.decisions, decisionsDigest: hash(['apicc-sync-decisions-v1', decisions]) });
        return request('POST', `${path}/applications`, body, SyncReceiptSchema);
      }
      case 'resolveIntent': return request('POST', `${path}/operations/${input.intentId}/resolve`, {}, SyncIntentOutcomeSchema);
      case 'previewRollback': return await request('POST', `${path}/rollbacks/preview`, SyncRollbackRequestSchema.parse({ ...expected, sourceId: input.sourceId, historyId: input.historyId }), SyncRollbackPreviewSchema);
      case 'rollback': return request('POST', `${path}/rollbacks`, SyncRollbackRequestSchema.parse({ ...expected, sourceId: input.sourceId, historyId: input.historyId, previewDigest: input.previewDigest }), SyncReceiptSchema);
      case 'operation': try { return await request('GET', `${path}/operations/${input.intentId}`, undefined, SyncReceiptSchema); } catch (error) { if (error instanceof ExecutionHttpError && error.status === 404) return null; throw error; }
      case 'history': return request('GET', `${path}/history`, undefined, z.array(SyncHistoryEntrySchema));
      case 'schedule': return request('GET', `${path}/sources/${input.sourceId}/schedule`, undefined, SyncScheduleViewSchema);
      case 'saveSchedule': return request('PUT', `${path}/sources/${input.sourceId}/schedule`, { formatVersion: 1, expectedSourceRevision: input.expectedSourceRevision, expectedGeneration: input.expectedGeneration, enabled: input.enabled, rule: input.rule, validUntilUtc: input.validUntilUtc }, SyncScheduleViewSchema);
      case 'previewSchedule': return request('POST', `${path}/sources/${input.sourceId}/schedule/preview`, { formatVersion: 1, rule: input.rule, afterUtc: input.afterUtc }, SchedulePreviewSchema);
      case 'policy': return request('GET', `${path}/policy`, undefined, SyncPolicyViewSchema);
      case 'access': return request('GET', `${project}/access`, undefined, ProjectCollaborationAccessSchema);
      case 'materials': { const credentials = await request('GET', `${project}/credentials`, undefined, z.array(CredentialMetadataSchema)); return credentials.map(c => ({ refId: c.refId, kind: 'credential', status: c.status, version: c.version })); }
      default: throw Error('SYNC_OPERATION_UNAVAILABLE');
    }
  } catch (error) {
    binding.assertCurrent();
    // Electron preserves Error.message, not arbitrary custom properties. This
    // marker describes a read failure and never classifies a durable write.
    if (input.operation === 'previewRollback' && error instanceof ExecutionHttpError && error.code && previewCodes.includes(error.code)) throw Error(error.code);
    if (input.operation === 'check' && error instanceof ExecutionHttpError && error.status === 409
        && staleCheckCodes.includes(error.code ?? '')) throw Error('SYNC_CANDIDATE_STALE');
    if (input.operation === 'detail' && error instanceof ExecutionHttpError && error.status !== 401 && error.status !== 403 && error.code && detailErrorCodes.has(error.code)) throw Error(`SYNC_DETAIL:${error.code}`);
    throw error;
  }
}
