import { createDebugHistoryOwnerKey, workflowToRunResult, type DebugHistoryReadResult, type RunResult } from '@apitern/core';
import { realpathSync, lstatSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { createSession } from '../session.js';
import type { OnlineSession } from './session.js';
import { projectPublication, type PublicArtifactDto } from '@apitern/core/collaboration';
import { createHash, randomUUID } from 'node:crypto';
import { memberPublicationPath, createMemberCollaborationClient, ExecutionHttpError, CollaborationPreviewInputSchema, CollaborationGrantMetadataSchema, type CollaborationPreview } from '@apitern/execution/client';
import type { DraftWriteContext } from '../session.js';
import type { OnlineExecutionContext, OnlineLocalResult } from '../../shared/online/execution.js';
import { tryMock } from './mockTrial.js';
import { sharingJournal } from './pendingSharing.js';
import { type PendingSharingOperation, type CollaborationInput, CollaborationInputSchema, COLLABORATION_LOCAL_LIMITS } from '../../shared/online/collaboration.js';
import type { ProjectLocator } from '../../shared/locations.js';
import { readScopedRun, readScopedStressRun } from '../runs.js';

type OwnedLocalResult = { context: OnlineExecutionContext; result: OnlineLocalResult };
export function createCollaborationHost(deps: { pendingRoot: string; session: OnlineSession; localSession: ReturnType<typeof createSession>; fetch?: typeof fetch; readOnlineResult?(owner: object, runId: string): OwnedLocalResult | undefined | Promise<OwnedLocalResult | undefined>; readCurrentReport?(owner: object): { context: DraftWriteContext; project: ProjectLocator; report: RunResult; digest: string } | undefined; openExternal?(url:string): Promise<void>; writeClipboard?(text: string): void | Promise<void>; readDebugHistory(id: string, ownerKey: string): Promise<DebugHistoryReadResult> }) {
  const client = createMemberCollaborationClient(deps);
  type Candidate = { candidateId: string; title: string; artifact: PublicArtifactDto; preview?: CollaborationPreview; publicationIntentId: string;
    context: OnlineExecutionContext; binding: ReturnType<OnlineSession['captureExecution']>; localContext?: DraftWriteContext; generation: number; expiresAt: number; digest: string; readCurrent?: () => Promise<unknown>; attempted?: boolean };
  const candidates = new WeakMap<object, Candidate>();
  const generations = new WeakMap<object, number>();
  type Operation = { entry: PendingSharingOperation; context: OnlineExecutionContext; binding: ReturnType<OnlineSession['captureExecution']> };
  const grantOperations = new WeakMap<object, Operation>(), publicationOperations = new WeakMap<object, Operation>();
  const grantSecrets = new WeakMap<object, { grants: Map<string, { key?: string; grant: ReturnType<typeof CollaborationGrantMetadataSchema.parse> }>; binding: ReturnType<OnlineSession['captureExecution']>; context: OnlineExecutionContext }>();
  // A publication denial supersedes older reads and writes for that copy only.
  const publicationAccess = new WeakMap<object, { version: number; denied: Map<string, number> }>();
  function capturePublications(owner: object, context: OnlineExecutionContext) {
    const frame = publicationAccess.get(owner) ?? { version: 0, denied: new Map<string, number>() };
    publicationAccess.set(owner, frame);
    const version = frame.version, scope = JSON.stringify(context);
    const current = (id: string) => frame === publicationAccess.get(owner) && (frame.denied.get(scope + ':' + id) ?? 0) <= version;
    return {
      check(id: string) { if (!current(id)) throw changed(); },
      deny(id: string) {
        if (!current(id)) return;
        frame.denied.set(scope + ':' + id, ++frame.version);
        const cache = grantSecrets.get(owner);
        if (!cache || JSON.stringify(cache.context) !== scope) return;
        for (const [key, item] of cache.grants) if (item.grant.publicationId === id) cache.grants.delete(key);
        if (!cache.grants.size) grantSecrets.delete(owner);
      },
    };
  }
  const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
  const changed = () => new Error('collaboration-source-changed');
  function lookup(owner: object, context: OnlineExecutionContext, kind: 'grant' | 'publication', intentId?: string) {
    deps.session.captureExecution(context).assertCurrent();
    const matches = sharingJournal(deps.pendingRoot, context).list()
      .filter(row => (row.command === 'publication') === (kind === 'publication') && (!intentId || row.intentId === intentId));
    if (matches.length === 1) return matches[0]!;
    // Legacy callers without a selector may check a known success in the same live session only.
    const last = (kind === 'grant' ? grantOperations : publicationOperations).get(owner);
    if (!intentId && !matches.length && last && JSON.stringify(last.context) === JSON.stringify(context)) {
      try { last.binding.assertCurrent(); return last.entry; } catch { /* No previous-session fallback. */ }
    }
    throw new Error('collaboration-operation-unavailable');
  }
  async function reconcile(context: OnlineExecutionContext, entry: PendingSharingOperation) {
    const kind = entry.command === 'publication' ? 'publication' : 'grant';
    try {
      const receipt = await client.queryOperation(context, { kind, intentId: entry.intentId });
      if ('grantId' in receipt) {
        if (entry.command !== receipt.command || entry.command === 'rotate' && entry.target !== receipt.grantId) throw changed();
      } else if (receipt.state !== 'committed' || receipt.publicationIntentId !== entry.intentId || receipt.candidateDigest !== entry.target) throw changed();
      sharingJournal(deps.pendingRoot, context).finish(entry);
      return { stage: kind === 'publication' ? 'publication-reconciled' : 'grant-reconciled', receipt };
    } catch (error) {
      if (error instanceof ExecutionHttpError && [401, 403].includes(error.status)) throw error;
      throw new Error(kind === 'publication' ? 'collaboration-publication-pending' : 'collaboration-grant-pending');
    }
  }
  function checkWrite(error: unknown, operation: Operation) {
    if (error instanceof ExecutionHttpError && error.status >= 400 && error.status !== 408 && error.status < 500) {
      sharingJournal(deps.pendingRoot, operation.context).finish(operation.entry);
      throw error;
    }
    if (error instanceof Error && error.message === 'collaboration-source-changed') throw error;
    try { operation.binding.assertCurrent(); } catch { throw changed(); }
    return reconcile(operation.context, operation.entry);
  }
  async function candidateFor(input: any, owner: object) {
    const candidate = candidates.get(owner);
    if (!candidate || candidate.candidateId !== input.candidateId) throw new Error('collaboration-candidate-unavailable');
    if (Date.now() >= candidate.expiresAt) throw new Error('collaboration-candidate-expired');
    const check = () => {
      if (JSON.stringify(candidate.context) !== JSON.stringify(input.context) || candidate.generation !== generations.get(owner)) throw changed();
      try { candidate.binding.assertCurrent(); if (candidate.localContext) deps.localSession.assertDraftWriteContext(candidate.localContext); } catch { throw changed(); }
    };
    check(); const current = candidate.readCurrent ? await candidate.readCurrent() : undefined; check();
    if (candidate.readCurrent && (!current || fingerprint(current) !== candidate.digest)) throw changed();
    return candidate;
  }
  function clearOwner(owner: object) { generations.set(owner, (generations.get(owner) ?? 0) + 1); candidates.delete(owner); grantSecrets.delete(owner); publicationAccess.delete(owner); }
  async function handle(input: CollaborationInput, owner: object, publications: ReturnType<typeof capturePublications>): Promise<any> {
    if (input.operation === 'open-policy') {
      const binding = deps.session.captureExecution(input.context);
      const access = await client.readAccess(input.context, {});
      const allowed = access.member && access.accountEnabled && [access.workspaceRole, access.effectiveRole].some(role => role === 'OWNER' || role === 'ADMIN');
      const server = new URL(binding.serverId);
      if (!allowed || server.protocol !== 'https:' || !deps.openExternal) throw new Error('collaboration-policy-denied');
      const { workspaceId, projectId } = input.context.scope;
      binding.assertCurrent();
      await deps.openExternal(server.origin + '/workspaces/' + encodeURIComponent(workspaceId) + '/projects/' + encodeURIComponent(projectId) + '/collaboration#policy');
      return { stage: 'idle' };
    }
    if (input.operation === 'access') return { stage: 'access', access: await client.readAccess(input.context, input.input) };
    if (input.operation === 'history') return { stage: 'history', page: await client.listHistory(input.context, { ...input.input, definition:'1' }) };
    if (input.operation === 'read-history') return { stage: 'history-body', history: await client.readHistory(input.context, input.input) };
    if (input.operation === 'read-origin') return { stage: 'origin', origin: await client.readOrigin(input.context, input.input) };
    if (input.operation === 'read-publication' || input.operation === 'copy-member') {
      const publication = await client.readPublication(input.context, input.input);
      publications.check(input.input.publicationId);
      if (publication.id !== input.input.publicationId) throw changed();
      if (input.operation === 'read-publication') return { stage: 'publication', publication };
      if (!('artifact' in publication) || !deps.writeClipboard) throw new Error('collaboration-key-unavailable');
      const { workspaceId, projectId } = input.context.scope;
      await deps.writeClipboard(new URL(memberPublicationPath(workspaceId, projectId, publication.id), input.context.serverId).href);
      return { stage: 'copied' };
    }
    if (input.operation === 'publications') return { stage: 'publications', page: await client.listPublications(input.context, { ...input.input, summary:'1' }) };
    if (input.operation === 'grants') {
      const binding = deps.session.captureExecution(input.context), page = await client.listGrants(input.context, input.input);
      publications.check(input.input.publicationId);
      if (page.items.some(grant => grant.publicationId !== input.input.publicationId)) throw changed();
      grantSecrets.set(owner, { grants: new Map(page.items.map(grant => [grant.id, { grant }])), binding, context: structuredClone(input.context) });
      return { stage: 'grants', page };
    }
    if (input.operation === 'audit') return { stage: 'audit', page: await client.readAudit(input.context, input.input) };
    if (input.operation === 'mock-logs') return { stage: 'mock-logs', page: await client.readMockLogs(input.context, input.input) };
    if (input.operation === 'set-mock') return { stage: 'published', publication: await client.setMockEnabled(input.context, input.input) };
    if (input.operation === 'preview-online') {
      grantSecrets.delete(owner);
      const generation = (generations.get(owner) ?? 0) + 1; generations.set(owner, generation);
      const binding = deps.session.captureExecution(input.context), preview = await client.preview(input.context, input.input);
      if (generations.get(owner) !== generation) throw changed(); binding.assertCurrent();
      const candidateId = randomUUID();
      candidates.set(owner, { candidateId, title: input.input.title, artifact: 'artifact' in preview ? preview.artifact : undefined!, preview, publicationIntentId: randomUUID(), context: structuredClone(input.context), binding, generation, expiresAt: Date.parse(preview.expiresAt), digest: preview.candidateDigest });
      return { stage: 'server', candidateId, preview };
    }
    if (input.operation === 'reconcile-publication' || input.operation === 'reconcile-grant') {
      const kind = input.operation === 'reconcile-publication' ? 'publication' : 'grant';
      return reconcile(input.context, lookup(owner, input.context, kind, input.input?.intentId));
    }
    if (input.operation === 'copy-grant' || input.operation === 'try-mock') {
      const secret = grantSecrets.get(owner);
      const selected = secret?.grants.get(input.input.grantId);
      if (!secret || !selected || JSON.stringify(secret.context) !== JSON.stringify(input.context)) throw new Error('collaboration-key-unavailable');
      try { secret.binding.assertCurrent(); } catch { throw new Error('collaboration-key-unavailable'); }
      const { grant, key } = selected;
      if (input.operation === 'try-mock') {
        const result = await tryMock(grant, key ?? '', secret.binding, input.input);
        publications.check(grant.publicationId);
        if (secret !== grantSecrets.get(owner)) throw changed();
        return { stage:'trial', ...result };
      }
      if (!key && !grant.memberPath) throw new Error('collaboration-key-unavailable');
      await deps.writeClipboard?.(grant.memberPath ? new URL(memberPublicationPath(input.context.scope.workspaceId, input.context.scope.projectId, grant.publicationId), input.context.serverId).href : grant.purpose === 'call' ? `${grant.baseUrl}\nX-ApiTern-Mock-Key: ${key}` : `${grant.publicUrl}#key=${encodeURIComponent(key!)}`);
      return { stage: 'copied' };
    }
    if (input.operation === 'revoke-grant') {
      const previous = grantSecrets.get(owner);
      await client.revokeGrant(input.context, input.input);
      if (previous === grantSecrets.get(owner)) grantSecrets.delete(owner);
      return { stage: 'revoked' };
    }
    if (input.operation === 'create-grant' || input.operation === 'rotate-grant') {
      const operationIntent = randomUUID(), binding = deps.session.captureExecution(input.context), generation = generations.get(owner);
      const entry: PendingSharingOperation = { intentId: operationIntent, startedAt: Date.now(), ...(input.operation === 'create-grant'
        ? { command: 'create', target: input.input.publicationId } : { command: 'rotate', target: input.input.grantId }) };
      const operation = { entry, context: structuredClone(input.context), binding };
      sharingJournal(deps.pendingRoot, input.context).begin(entry);
      grantOperations.set(owner, operation);
      try {
        const result = input.operation === 'create-grant' ? await client.createGrant(input.context, { ...input.input, operationIntent }) : await client.rotateGrant(input.context, { ...input.input, operationIntent });
        const { key, ...metadata } = result, grant = CollaborationGrantMetadataSchema.parse(metadata);
        if (generation !== generations.get(owner)) throw changed();
        binding.assertCurrent();
        sharingJournal(deps.pendingRoot, input.context).finish(entry);
        publications.check(grant.publicationId);
        if (input.operation === 'create-grant' && grant.publicationId !== input.input.publicationId) throw changed();
        grantSecrets.set(owner, { grants: new Map([[grant.id, { key, grant }]]), binding, context: structuredClone(input.context) });
        return { stage: 'grant', grant, keyAvailable: !!key };
      } catch (error) {
        return checkWrite(error, operation);
      }
    }
    if (input.operation === 'activate' || input.operation === 'pending-operations') {
      deps.session.captureExecution(input.context).assertCurrent();
      if (input.operation === 'activate') { generations.set(owner, (generations.get(owner) ?? 0) + 1); grantSecrets.delete(owner); publicationAccess.delete(owner); }
      return { stage: 'idle', pending: sharingJournal(deps.pendingRoot, input.context).list() };
    }
    if (input.operation === 'cancel-preview') {
      const candidate = candidates.get(owner);
      clearOwner(owner);
      // Never cancel a publication whose write could still commit, or borrow a new login.
      if (candidate?.preview && !candidate.attempted && JSON.stringify(candidate.context) === JSON.stringify(input.context)) {
        try {
          candidate.binding.assertCurrent();
          await client.cancelPreview(candidate.context, { previewId: candidate.preview.id });
        } catch { throw new Error('collaboration-cancel-unconfirmed'); }
      }
      return { stage: 'idle' };
    }
    if (input.operation === 'confirm-upload') {
      const local = await candidateFor(input, owner);
      if (local.preview) throw new Error('collaboration-already-uploaded');
      const body = CollaborationPreviewInputSchema.parse({ title: local.title, includeEvidence: false, source: { kind: 'member-upload', artifact: local.artifact } });
      const preview = await client.preview(input.context, body);
      if (candidates.get(owner) !== local || generations.get(owner) !== local.generation) throw changed();
      try { local.binding.assertCurrent(); if (local.localContext) deps.localSession.assertDraftWriteContext(local.localContext); } catch { throw changed(); }
      const candidateId = randomUUID(); candidates.set(owner, { ...local, candidateId, preview, expiresAt: Date.parse(preview.expiresAt) });
      return { stage: 'server', candidateId, preview };
    }
    if (input.operation === 'confirm-publication') {
      const candidate = await candidateFor(input, owner), preview = candidate.preview!;
      if (!preview) throw new Error('collaboration-server-confirmation-required');
      if (candidate.attempted) throw new Error('collaboration-operation-already-attempted');
      candidate.attempted = true;
      const entry: PendingSharingOperation = { command: 'publication', intentId: candidate.publicationIntentId, target: preview.candidateDigest, startedAt: Date.now() };
      const operation = { entry, context: structuredClone(input.context), binding: candidate.binding };
      sharingJournal(deps.pendingRoot, input.context).begin(entry);
      publicationOperations.set(owner, operation);
      try {
        const publication = await client.commitPublication(input.context, { publicationIntentId: candidate.publicationIntentId, previewId: preview.id, candidateDigest: preview.candidateDigest, expectedPolicyRevision: preview.expectedPolicyRevision });
        if (candidate.generation !== generations.get(owner)) throw changed();
        candidate.binding.assertCurrent();
        sharingJournal(deps.pendingRoot, input.context).finish(entry);
        return { stage: 'published', publication };
      } catch (error) {
        return checkWrite(error, operation);
      }
    }
    if (input.operation !== 'preview-local') return { stage: 'pending' };
    grantSecrets.delete(owner);
    const generation = (generations.get(owner) ?? 0) + 1; generations.set(owner, generation);
    const binding = deps.session.captureExecution(input.context), localContext = input.source.kind === 'online-local' ? undefined : deps.localSession.captureDraftWriteContext();
    const source = input.source;
    const readSource = async () => {
      if (source.kind === 'online-local') {
        const current = await deps.readOnlineResult?.(owner, source.runId);
        if (!current || current.result.runId !== source.runId || JSON.stringify(current.context) !== JSON.stringify(input.context) || current.result.output.kind === 'stress-failure') throw new Error('collaboration-source-unavailable');
        return current.result.output;
      }
      if (source.kind === 'debug') {
        const identity = source.owner.sourceKind === 'free' ? source.owner.project : source.owner.mode === 'request' ? source.owner.locator : source.owner.case;
        if (identity.workspaceId !== source.project.workspaceId || identity.groupId !== source.project.groupId || identity.projectId !== source.project.projectId) throw new Error('collaboration-source-unavailable');
        return (await deps.readDebugHistory(source.historyId, createDebugHistoryOwnerKey(realpathSync(localContext!.root), source.owner))).record;
      }
      if (source.kind === 'current') {
        const current = deps.readCurrentReport?.(owner);
        if (!current || current.digest !== source.expectedReportDigest || current.project.workspaceId !== source.project.workspaceId || current.project.groupId !== source.project.groupId || current.project.projectId !== source.project.projectId) throw new Error('collaboration-source-unavailable');
        try { deps.localSession.assertDraftWriteContext(current.context); } catch { throw new Error('collaboration-source-unavailable'); }
        return current.report;
      }
      const runs = join(realpathSync(localContext!.root), '.apicc', 'runs'), file = join(runs, source.file), maxBytes = COLLABORATION_LOCAL_LIMITS.maxSourceBytes;
      for (const path of [file, `${file}.scope`]) {
        if (dirname(realpathSync(path)) !== runs || lstatSync(path).isSymbolicLink()) throw new Error('collaboration-source-unavailable');
        if (statSync(path).size > maxBytes) throw new Error('collaboration-source-budget-exceeded');
      }
      if (source.kind === 'run') return readScopedRun(localContext!.root, source.project, source.file, maxBytes);
      return readScopedStressRun(localContext!.root, source.project, source.file, { maxBytes });
    };
    const readCurrent = async () => {
      const value = await readSource();
      if (Buffer.byteLength(JSON.stringify(value)) > COLLABORATION_LOCAL_LIMITS.maxSourceBytes) throw new Error('collaboration-source-budget-exceeded');
      return value;
    };
    const value = await readCurrent(), digest = fingerprint(value);
    let report: import('@apitern/core/collaboration').ArchiveReport;
    if (source.kind === 'online-local') {
      const output = value as OnlineLocalResult['output'];
      if (output.kind === 'debug') report = { format: 'debug', body: { formatVersion: 2, historyId: randomUUID(), createdAt: output.result.startedAt, result: output.result } };
      else if (output.kind === 'stress') report = { format: 'stress', body: output.result };
      else if (output.kind === 'workflow') report = { format: 'run', body: workflowToRunResult(output.result) };
      else report = { format: 'run', body: (output as Extract<typeof output, { kind: 'suite' }>).result };
    } else report = source.kind === 'debug' ? { format: 'debug', body: value as import('@apitern/core').DebugHistoryRecord } : source.kind === 'current' || source.kind === 'run' ? { format: 'run', body: value as RunResult } : { format: 'stress', body: value as import('@apitern/core').ReadableStressReport };
    const projected = await projectPublication({ sourceKind: 'server-archive', title: input.title, source: { revision: digest, digest }, report, redaction: 'unavailable', privateMarkers: [] },
      { revision: 1, includeEvidence: false, maxFieldBytes: COLLABORATION_LOCAL_LIMITS.maxFieldBytes, maxEvidenceBytes: 8388608, maxArtifactBytes: COLLABORATION_LOCAL_LIMITS.maxArtifactBytes, extraSensitiveHeaders: [], extraSensitiveQuery: [], extraSensitiveFields: [], extraSensitivePointers: [] });
    const artifact: PublicArtifactDto = { ...projected, source: { ...projected.source, trust: 'member-claim' } };
    if (generations.get(owner) !== generation) throw changed();
    try { binding.assertCurrent(); if (localContext) deps.localSession.assertDraftWriteContext(localContext); } catch { throw changed(); }
    const candidateId = randomUUID(), expiresAt = Date.now() + 600000;
    candidates.set(owner, { candidateId, title: artifact.title, artifact, publicationIntentId: randomUUID(), context: structuredClone(input.context), binding, localContext, generation, expiresAt, digest, readCurrent });
    const upload = CollaborationPreviewInputSchema.parse({ title: artifact.title, includeEvidence: false, source: { kind: 'member-upload', artifact } });
    return { stage: 'local', candidateId, artifact, expiresAt: new Date(expiresAt).toISOString(), artifactBytes: Buffer.byteLength(JSON.stringify(artifact)), uploadBytes: Buffer.byteLength(JSON.stringify(upload)), localLimits: COLLABORATION_LOCAL_LIMITS, source: { kind: source.kind === 'online-local' ? 'online-local' : `local-${source.kind}`, location: 'local', selectionCount: 1, project: source.kind === 'online-local' ? input.context.scope : source.project } };
  }
  return { clearOwner, async handle(raw: unknown, owner?: object): Promise<any> {
    if (!owner || typeof owner !== 'object') throw new Error('collaboration-candidate-unavailable');
    const parsed = CollaborationInputSchema.safeParse(raw);
    if (!parsed.success) throw new Error('collaboration-invalid-input');
    const input = parsed.data, previous = grantSecrets.get(owner);
    const publications = capturePublications(owner, input.context);
    try {
      const result = await handle(input, owner, publications);
      // The publication ID is known only after commit or recovery of its receipt.
      // Check after journal settlement, including a query made by checkWrite.
      if (result.stage === 'published' || result.stage === 'publication') publications.check(result.publication.id);
      if (result.stage === 'publication-reconciled') publications.check(result.receipt.publicationId);
      return result;
    }
    catch (error) {
      if (error instanceof ExecutionHttpError) {
        const denied = error.status === 401 || error.status === 403;
        if (denied && (input.operation === 'read-publication' || input.operation === 'copy-member')) {
          publications.deny(input.input.publicationId);
        }
        const grant = input.operation === 'grants' || input.operation.endsWith('-grant') || input.operation === 'try-mock';
        if (denied && grant && previous && previous === grantSecrets.get(owner)
          && JSON.stringify(previous.context) === JSON.stringify(input.context)) grantSecrets.delete(owner);
        const read = ['access', 'publications', 'read-publication', 'copy-member', 'history', 'read-history'].includes(input.operation);
        const code = denied && (read || grant && error.code !== 'grant_policy_disabled')
          ? 'forbidden' : error.code ?? 'collaboration-request-failed';
        throw Object.assign(new Error(code), { code, status: error.status });
      }
      if (error instanceof Error && (/^collaboration-[a-z-]+$/.test(error.message) || /^PUBLICATION_[A-Z_]+$/.test(error.message) || ['online-session-changed','execution-requires-https'].includes(error.message))) throw error;
      throw new Error('collaboration-request-failed');
    }
  } };
}
