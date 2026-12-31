import { shallowReactive } from 'vue';
import { SyncCandidateViewSchema, SyncFixedDetailSchema, SyncDecisionsSchema, SyncReceiptSchema, SyncSourceSchema, SyncHistoryEntrySchema, type SyncCandidateView, type SyncFixedDetail, type SyncFixedDetailRequest, type SyncDecisions, type SyncReceipt, type SyncSource, type SyncHistoryEntry } from '@apitern/core/sync/shared';
import { SyncCheckAcceptedSchema, SyncCheckStatusSchema, SyncCheckLookupSchema, SchedulePreviewSchema, syncErrorCodeValues, type SyncCheckStatus, type SyncCheckLookup } from '@apitern/execution/contract';
import { ProjectCollaborationAccessSchema } from '@apitern/execution/client/collaboration';
import { IpcChannel } from '../../../shared/channels.js';
import type { ProjectLocator } from '../../../shared/locations.js';
import { projectSessionKey as localKey } from './localIdentity.js';
import { SyncBindingImpactSchema, type BindingAction, type SyncBindingImpact, SyncRollbackPreviewSchema, SyncIntentOutcomeSchema, type SyncRollbackPreview, SyncHostSettingsSchema, SyncScheduleViewSchema, SyncPolicyViewSchema, SyncMaterialStatusSchema, type SynchronizationInput, type SynchronizationPort, type SyncScope, type SyncHostSettings, type SyncScheduleView, type SyncPolicyView, type SyncMaterialStatus } from '../../../shared/synchronization.js';
import type { z } from 'zod';
const key = (scope: SyncScope | null) => JSON.stringify(scope);
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const detailErrorCodes = new Set<string>(syncErrorCodeValues);
const inspectionOperations = new Set<SynchronizationInput['operation']>(['sources', 'check', 'candidate', 'detail', 'history', 'materials', 'settings', 'policy', 'access', 'checks', 'checkStatus', 'schedule', 'previewSchedule']);
const synchronizationErrorPrefix = `Error invoking remote method '${IpcChannel.Synchronization}': `;
const failureCode = (text: string) => {
  const detail = /SYNC_DETAIL:([A-Za-z0-9_-]+)/.exec(text)?.[1];
  if (detail) return detailErrorCodes.has(detail) ? detail : 'SYNC_REQUEST_FAILED';
  return /SYNC_(?:REJECTED|UNCERTAIN):([a-zA-Z0-9_-]+)/.exec(text)?.[1] ?? text;
};
const message = (error: unknown) => error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : error instanceof Error ? failureCode(error.message) : 'SYNC_REQUEST_FAILED';
export type SyncSourceDraft = {
  revision: string; alias: string; kind: SyncSource['kind']; moduleId: string; url: string; repositoryUrl: string; ref: string; filePath: string;
  authRef: string; networkProfileRef: string; privateKeyRef: string; knownHostsRef: string; passphraseRef: string;
};
type LocalScope = Extract<SyncScope, { kind: 'local' }>;
const newDrafts = () => shallowReactive(new Map<string, SyncSourceDraft>());
const newLocalProject = () => shallowReactive({
  drafts: newDrafts(), checks: shallowReactive(new Map<string, string>()), writes: 0,
});
const projectWrites = new Set<SynchronizationInput['operation']>(['saveSource', 'changeBinding', 'apply', 'rollback', 'saveSettings']);
type PreviewOwner = {
  token: number; preview: number; sourceId: string; candidateId: string | null;
  inspection?: { kind: SyncReceipt['kind']; inspected: string; version: string; projectId: string };
};
type Intent = {
  owner?: PreviewOwner; scope: SyncScope; sourceId: string; intentId: string; identity: string;
  kind: SyncReceipt['kind']; projectId?: string; receipt: SyncReceipt | null; pending: boolean;
};
export function createSynchronizationStore(api: SynchronizationPort, refresh: () => Promise<void> = async () => undefined, storage: Storage | null = typeof localStorage === 'undefined' ? null : localStorage) {
  let generation = 0, previewGeneration = 0, lookupGeneration = 0, detailGeneration = 0, detailOwner: symbol | undefined, activation: Promise<unknown> = Promise.resolve(), timer: ReturnType<typeof setTimeout> | undefined;
  // Undefined follows latest success only until a preview is selected; null owns pending manual admission.
  let ruleGeneration = 0;
  let previewCheck: string | null | undefined;
  const intents = new Map<string, Intent>();
  // The active preview can disappear before a local request settles. Track the
  // owner's outstanding work independently, and never cache an online editor.
  const localProjects = shallowReactive(new Map<string, ReturnType<typeof newLocalProject>>());
  function localProject({ root, locator }: LocalScope) {
    const id = localKey(root, locator);
    let project = localProjects.get(id);
    if (!project) {
      project = newLocalProject();
      localProjects.set(id, project);
    }
    return project;
  }
  function activeLocal(id: string): boolean {
    return store.scope?.kind === 'local' && localKey(store.scope.root, store.scope.locator) === id;
  }
  function releaseIdle(id: string) {
    const project = localProjects.get(id);
    if (project && !project.drafts.size && !project.checks.size && !project.writes && !activeLocal(id)) localProjects.delete(id);
  }
  function beginLocalWrite(scope: LocalScope) {
    const project = localProject(scope);
    project.writes++;
    return () => {
      project.writes--;
      releaseIdle(localKey(scope.root, scope.locator));
    };
  }
  const persistenceKey = 'apicc.sync.pending-intents.v1';
  try {
    const pending = JSON.parse(storage?.getItem(persistenceKey) ?? '[]');
    if (Array.isArray(pending)) for (const entry of pending.slice(0, 32)) {
      const scope = entry.scope as SyncScope;
      const { sourceId, intentId, identity } = entry;
      if (!scope || typeof intentId !== 'string' || typeof sourceId !== 'string' || typeof identity !== 'string') continue;
      const kind = entry.kind ?? (identity.startsWith('rollback:') ? 'rollback' : 'apply');
      const projectId = entry.projectId ?? (scope.kind === 'local' ? scope.locator.projectId : undefined);
      intents.set(key(scope), { scope, sourceId, intentId, identity, kind, projectId, receipt: null, pending: false });
    }
  } catch { /* Memory ownership remains authoritative for this window. */ }
  const persist = () => { try { storage?.setItem(persistenceKey, JSON.stringify([...intents.values()].filter(i => !i.receipt).map(({ scope, sourceId, intentId, identity, kind, projectId }) => ({ scope, sourceId, intentId, identity, kind, projectId })))); } catch { store.persistenceError = 'SYNC_INTENT_STORAGE_UNAVAILABLE'; } };
  const stop = () => { if (timer) clearTimeout(timer); timer = undefined; };
  const current = (token: number, scope: SyncScope) => token === generation && key(scope) === key(store.scope);
  const previewCurrent = (token: number, preview: number, scope: SyncScope, sourceId: string) => current(token, scope) && preview === previewGeneration && sourceId === store.sourceId;
  const ownsPreview = (intent: Intent) => !!intent.owner && previewCurrent(intent.owner.token, intent.owner.preview, intent.scope, intent.owner.sourceId) && (store.candidate?.candidate.id ?? null) === intent.owner.candidateId;
  const request = async (input: SynchronizationInput) => {
    const finish = input.scope.kind === 'local' && projectWrites.has(input.operation) ? beginLocalWrite(input.scope) : undefined;
    try {
      await activation;
      return await api.synchronization(copy({ ...input, locale: store.locale }));
    }
    catch (error) {
      if (inspectionOperations.has(input.operation) && error instanceof Error && error.message.startsWith(synchronizationErrorPrefix)) {
        const wrapped = error.message.slice(synchronizationErrorPrefix.length);
        const code = wrapped.startsWith('Error: ') ? wrapped.slice('Error: '.length)
          : input.operation === 'check' && wrapped.startsWith('SourceHostError: ') ? wrapped.slice('SourceHostError: '.length) : undefined;
        if (code && (detailErrorCodes.has(code) || (input.operation === 'check' && code === 'SYNC_CANDIDATE_STALE'))) throw new Error(code);
      }
      throw error;
    } finally { finish?.(); }
  };
  const savedChoices = new Map<string, { view: SyncCandidateView; entries: SyncDecisions['entries'] }>();
  const ruleDrafts = new Map<string, { generation: string; until?: string; rule: SyncSource['schedule']['rule'] }>();
  function rememberChoices() {
    if (!store.candidate || store.candidate.candidate.sourceId !== store.sourceId) return;
    savedChoices.set(store.sourceId, { view: store.candidate, entries: store.decisions });
  }
  function showCandidate(view: SyncCandidateView) {
    const candidate = view.candidate, saved = savedChoices.get(store.sourceId);
    if (candidate.sourceId !== store.sourceId) throw Error('SYNC_CANDIDATE_MISMATCH');
    store.candidate = view;
    store.keepConfirmed = false;
    store.decisions = [];
    if (!saved) return;
    const previous = saved.view.candidate;
    if (candidate.candidateDigest === previous.candidateDigest) store.decisions = saved.entries;
    else if (JSON.stringify(candidate.stamp) === JSON.stringify(previous.stamp)) {
      // The change identity binds B/L/R. New correspondence, diagnostics or
      // dependencies require a fresh decision even when the label is unchanged.
      const evidence = (value: typeof candidate, id: string) => JSON.stringify([
        value.changes.find(c => c.changeId === id), value.conflicts.filter(c => c.changeId === id),
        value.referenceImpacts, value.diagnostics,
      ]);
      store.decisions = saved.entries.filter(entry => entry.decision !== 'map-existing'
        && candidate.changes.some(change => change.changeId === entry.changeId)
        && evidence(candidate, entry.changeId) === evidence(previous, entry.changeId));
    }
    rememberChoices();
  }
  const clearPreview = () => {
    rememberChoices();
    store.confirmationEpoch++;
    store.localCheckOutcome = '';
    previewGeneration++; detailGeneration++; previewCheck = undefined; stop(); store.candidate = null; store.replacementCandidateId = ''; store.decisions = []; store.keepConfirmed = false; store.error = ''; store.busy = false; store.checkStatus = null; store.lookup = null; store.schedule = null; store.preview = null; store.scheduleError = ''; store.scheduleBusy = false; store.fixedDetails = {}; store.detailErrors = {}; store.detailChangeId = '';
  };
  const observeLookup = (lookup: SyncCheckLookup) => { store.lookup = lookup; const latest = lookup.sourceId === store.sourceId ? lookup.latestSuccess?.candidateId : null; if (store.candidate && latest) store.replacementCandidateId = latest === store.candidate.candidate.id ? '' : latest; };
  // The editor can accept an intermediate revision after several successful syncs.
  // Inspection follows this live same-source chain. Rollback confirmation
  // instead uses the independently revalidated version of its fixed preview.
  let acknowledged: { versions: Set<string>; version: string; sourceId: string; projectId: string } | undefined;
  function inspectionVersion(): string {
    if (acknowledged && (acknowledged.sourceId !== store.sourceId || !acknowledged.versions.has(store.assetVersion))) {
      acknowledged = undefined;
    }
    return acknowledged?.version ?? store.assetVersion;
  }
  function acknowledge(intent: Intent, result: SyncReceipt) {
    const inspection = intent.owner?.inspection, stamp = result.afterStamp;
    if (!inspection || stamp.kind !== 'online' || !ownsPreview(intent)
      || inspection.kind !== result.kind || inspection.projectId !== result.projectId || stamp.projectId !== result.projectId
      || inspection.inspected !== inspectionVersion() || BigInt(stamp.assetVersion) !== BigInt(inspection.version) + 1n) return;
    const versions = acknowledged?.versions ?? new Set([inspection.inspected]);
    versions.add(inspection.version);
    versions.add(stamp.assetVersion);
    acknowledged = { versions, version: stamp.assetVersion, sourceId: intent.sourceId, projectId: result.projectId };
  }
  async function publish(intent: Intent) {
    if (key(store.scope) !== key(intent.scope) || intents.get(key(intent.scope)) !== intent) return;
    store.receipt = intent.receipt; store.intentId = intent.intentId; store.intentSourceId = intent.sourceId; store.applying = intent.pending;
    if (!intent.receipt) return;
    acknowledge(intent, intent.receipt);
    savedChoices.delete(intent.sourceId);
    store.confirmationEpoch++;
    if (ownsPreview(intent)) { store.error = ''; store.candidate = null; store.decisions = []; store.keepConfirmed = false; }
    store.refreshError = '';
    try { await refresh(); } catch (error) { if (key(store.scope) === key(intent.scope)) store.refreshError = message(error); }
    if (key(store.scope) === key(intent.scope)) {
      try { await store.loadHistory(); } catch { /* A committed receipt is independent from history refresh. */ }
    }
  }
  function acceptReceipt(intent: Intent, result: SyncReceipt) {
    if (result.intentId !== intent.intentId || result.sourceId !== intent.sourceId || result.kind !== intent.kind
      || result.projectId !== intent.projectId || result.afterStamp.projectId !== result.projectId
      || result.afterStamp.kind !== intent.scope.kind
      || (intent.scope.kind === 'local' && result.projectId !== intent.scope.locator.projectId)) throw Error('SYNC_RECEIPT_MISMATCH');
    // A later lookup can lag a known commit. Never turn it back into a pending write.
    if (!intent.receipt) { intent.receipt = result; persist(); }
  }
  async function lookupReceipt(intent: Intent) {
    try { const result = SyncReceiptSchema.nullable().parse(await api.synchronization({ scope: intent.scope, operation: 'operation', intentId: intent.intentId }));
      if (result && !intent.projectId && intent.scope.kind === 'online') {
        // Legacy online intents only stored a server identifier, not the contract UUID.
        const history = SyncHistoryEntrySchema.array().parse(await api.synchronization({ scope: intent.scope, operation: 'history' }));
        const match = history.find(row => row.id === result.historyId && row.intentId === intent.intentId
          && row.sourceId === intent.sourceId && row.operationKind === intent.kind);
        if (match) intent.projectId = match.projectId;
      }
      if (result) acceptReceipt(intent, result);
      if (!intent.receipt && ownsPreview(intent)) store.error = 'SYNC_OPERATION_UNKNOWN';
    } catch (error) { if (ownsPreview(intent)) store.error = message(error); }
  }
  async function reconcile(intent: Intent) {
    if (intent.pending) return;
    intent.pending = true;
    try { await lookupReceipt(intent); } finally { intent.pending = false; }
    await publish(intent);
  }
  async function submit(input: Extract<SynchronizationInput, { operation: 'apply' | 'rollback' }>, identity: string, projectId: string) {
    const scopeKey = key(input.scope), prior = intents.get(scopeKey);
    if (prior && !prior.receipt) { await reconcile(prior); return; }
    if (prior?.identity === identity && prior.receipt) return;
    const intent: Intent = { owner: { token: generation, preview: previewGeneration, sourceId: input.sourceId, candidateId: store.candidate?.candidate.id ?? null }, scope: copy(input.scope), sourceId: input.sourceId, intentId: input.intentId, identity, kind: input.operation, projectId, receipt: null, pending: true };
    if (intent.owner && input.scope.kind === 'online') {
      const inspected = inspectionVersion();
      // The rollback preview may have rechecked an intervening version. Only
      // a matching commit receipt can advance the next inspection past it.
      const rechecked = input.operation === 'rollback' && !!input.previewDigest && BigInt(input.expectedAssetVersion) > BigInt(inspected);
      if ((input.expectedAssetVersion === inspected || rechecked) && (!acknowledged || acknowledged.projectId === projectId)) {
        intent.owner.inspection = { kind: input.operation, version: input.expectedAssetVersion, inspected, projectId };
      }
    }
    intents.set(scopeKey, intent); persist(); store.applying = true; store.receipt = null; store.intentId = intent.intentId; store.intentSourceId = intent.sourceId;
    try { acceptReceipt(intent, SyncReceiptSchema.parse(await request(input))); }
    catch (error) {
      if (error instanceof Error && /SYNC_REJECTED:[a-zA-Z0-9_-]+/.test(error.message)) {
        if (intents.get(scopeKey) === intent) intents.delete(scopeKey); persist();
        if (key(store.scope) === scopeKey) { store.intentId = ''; store.intentSourceId = ''; store.applying = false; if (ownsPreview(intent)) store.error = message(error); }
        return;
      }
      await lookupReceipt(intent);
    }
    finally { intent.pending = false; }
    await publish(intent);
  }
  const store = shallowReactive({
    archivedSources: [] as SyncSource[], bindingBusy: false, sourceDrafts: newDrafts(), ruleDrafts, confirmationEpoch: 0, sessionEpoch: 0,
    localDraftReveal: null as { id: string } | null,
    beginLocalWrite,
    localProjectState(root: string, locator: ProjectLocator) {
      const project = localProjects.get(localKey(root, locator));
      return { dirty: !!project?.drafts.size, running: !!project?.checks.size, saving: !!project?.writes };
    },
    discardLocalProjectDrafts(root: string, locator: ProjectLocator, draftId?: string): boolean {
      const id = localKey(root, locator), project = localProjects.get(id);
      if (!project) return draftId === undefined;
      if (project.checks.size || project.writes) return false;
      if (draftId === undefined) project.drafts.clear();
      else if (!project.drafts.delete(draftId)) return false;
      if (activeLocal(id) && (draftId === undefined || store.localDraftReveal?.id === draftId)) {
        store.localDraftReveal = null;
      }
      releaseIdle(id);
      return true;
    },
    revealLocalDraft(root: string, locator: ProjectLocator, draftId?: string): boolean {
      if (!activeLocal(localKey(root, locator))) return false;
      const id = draftId ?? store.sourceDrafts.keys().next().value;
      if (!id || !store.sourceDrafts.has(id)) return false;
      if (id !== 'new') store.selectSource(id);
      store.localDraftReveal = { id };
      return true;
    },
    invalidateSessionConfirmations() {
      if (store.scope?.kind !== 'online') return;
      // Retain decisions only as candidates for comparison with the server's latest success.
      generation++;
      store.sessionEpoch++;
      store.invalidateSchedulePreview();
      clearPreview();
      store.capabilities = null;
      store.materials = [];
      store.history = [];
      store.archivedSources = [];
      store.policy = null;
    },
    locale: 'zh-CN' as 'zh-CN' | 'en', scope: null as SyncScope | null, sources: [] as SyncSource[], sourceId: '', candidate: null as SyncCandidateView | null,
    detailChangeId: '', fixedDetails: {} as Record<string, SyncFixedDetail>, detailErrors: {} as Record<string, string>, detailBusy: [] as string[],
    history: [] as SyncHistoryEntry[], decisions: [] as SyncDecisions['entries'], keepConfirmed: false, receipt: null as SyncReceipt | null,
    error: '', refreshError: '', persistenceError: '', busy: false, applying: false, visible: false, assetVersion: '0', intentId: '', intentSourceId: '',
    settings: null as SyncHostSettings | null, policy: null as SyncPolicyView | null, materials: [] as SyncMaterialStatus[], capabilities: null as string[] | null,
    checkStatus: null as SyncCheckStatus | null, lookup: null as SyncCheckLookup | null, replacementCandidateId: '', schedule: null as SyncScheduleView | null,
    preview: null as z.infer<typeof SchedulePreviewSchema> | null, scheduleError: '', scheduleBusy: false,
    get selectedSource(): SyncSource | null { return store.sources.find(s => s.id === store.sourceId) ?? null; },
    get candidateSuperseded(): boolean { return !!store.candidate && !!store.replacementCandidateId && store.replacementCandidateId !== store.candidate.candidate.id; },
    get blockReason(): string {
      if (store.applying) return 'SYNC_OPERATION_PENDING'; if (!store.candidate) return 'SYNC_CANDIDATE_REQUIRED';
      if (store.candidateSuperseded) return 'SYNC_CANDIDATE_SUPERSEDED';
      if (!store.candidate.applicable) return store.candidate.reasonCode ?? 'SYNC_CANDIDATE_STALE';
      if (store.candidate.candidate.diagnostics.some(d => d.severity === 'error')) return 'SYNC_DIAGNOSTICS_BLOCKED';
      if (store.candidate.candidate.changes.some(c => !store.decisions.some(d => d.changeId === c.changeId))) return 'SYNC_DECISION_REQUIRED';
      const candidate = store.candidate.candidate;
      if (store.decisions.some(entry => entry.decision === 'map-existing' && !candidate.mappingTargets?.some(target => {
        const change = candidate.changes.find(c => c.changeId === entry.changeId);
        return change?.operation === 'add' && target.id === entry.existingEntityId && target.kind === change.entityKind &&
          (target.kind !== 'component' || target.componentKind === change.path.split('/')[1]);
      }))) return 'SYNC_MAPPING_DECISION_INVALID';
      if (!SyncDecisionsSchema.safeParse({ formatVersion: 1, candidateDigest: store.candidate.candidate.candidateDigest, entries: store.decisions }).success) return 'SYNC_MAPPING_DECISION_INVALID';
      if (store.decisions.some(d => d.decision === 'keep-current') && !store.keepConfirmed) return 'SYNC_KEEP_CONFIRM_REQUIRED';
      if (store.scope?.kind === 'online' && !store.capabilities?.includes('sync.apply')) return 'forbidden';
      return '';
    },
    activate(scope: SyncScope | null) {
      if (key(scope) === key(store.scope)) return;
      const previousScope = store.scope;
      generation++; acknowledged = undefined; clearPreview(); savedChoices.clear(); ruleDrafts.clear();
      store.localDraftReveal = null;
      if (previousScope?.kind === 'online') store.sourceDrafts.clear();
      store.sourceDrafts = scope?.kind === 'local' ? localProject(scope).drafts : newDrafts();
      store.sources = []; store.archivedSources = []; store.bindingBusy = false; store.history = []; store.materials = []; store.policy = null; store.settings = null; store.capabilities = null; store.sourceId = ''; store.receipt = null; store.refreshError = ''; store.applying = false; store.intentId = ''; store.intentSourceId = ''; store.scheduleBusy = false;
      const intent = intents.get(key(scope)); if (intent) { store.receipt = intent.receipt; store.applying = intent.pending; store.intentId = intent.intentId; store.intentSourceId = intent.sourceId; }
      activation = scope ? api.synchronization({ scope: copy(scope), operation: 'activate' }).catch(error => { if (key(scope) === key(store.scope)) store.error = message(error); throw error; }) : previousScope ? api.synchronization({ scope: copy(previousScope), operation: 'deactivate' }).catch(() => undefined) : Promise.resolve();
      void activation.catch(() => undefined);
      // The panel watches scope synchronously and starts its reads immediately.
      store.scope = scope ? copy(scope) : null;
      if (previousScope?.kind === 'local') releaseIdle(localKey(previousScope.root, previousScope.locator));
    },
    selectSource(id: string) { if (id === store.sourceId) return; acknowledged = undefined; clearPreview(); store.sourceId = id; if (store.visible) void store.loadSource(); },
    setVisible(visible: boolean) { store.visible = visible; if (!visible) { stop(); store.confirmationEpoch++; store.keepConfirmed = false; } else if (store.checkStatus) schedulePoll(); },
    async loadMaterials() {
      if (!store.scope) return;
      const scope = copy(store.scope), token = generation;
      const access = store.capabilities;
      if (scope.kind === 'online' && !access?.includes('material.read')) { store.materials=[]; return; }
      try {
        const rows = SyncMaterialStatusSchema.array().parse(await request({ scope, operation: 'materials' }));
        if (current(token, scope) && access === store.capabilities) store.materials = rows;
      } catch (error) {
        if (current(token, scope) && access === store.capabilities) store.materials=[];
        throw error;
      }
    },
    async load() {
      if (!store.scope) return; const scope = copy(store.scope), token = generation; store.busy = true;
      try {
        const sources = SyncSourceSchema.array().parse(await request({ scope, operation: 'sources' }));
        if (!current(token, scope)) return;
        store.sources = sources;
        if (!sources.some(s => s.id === store.sourceId) && !(scope.kind === 'local' && store.sourceDrafts.has(store.sourceId))) {
          const checks = scope.kind === 'local' ? localProject(scope).checks : undefined;
          store.selectSource(sources.find(source => checks?.has(source.id))?.id ?? sources[0]?.id ?? '');
        }
        if (scope.kind === 'online') { store.capabilities=null; store.materials=[]; }
        const reads = [store.loadHistory(), scope.kind === 'local' && store.loadMaterials(),
          scope.kind === 'local' ? (async () => { const value = SyncHostSettingsSchema.parse(await request({ scope, operation: 'settings' })); if (current(token, scope)) store.settings = value; })() : (async () => {
            const [policy, access] = await Promise.all([request({ scope, operation: 'policy' }), request({ scope, operation: 'access' })]); if (!current(token, scope)) return; store.policy = SyncPolicyViewSchema.parse(policy); store.capabilities = ProjectCollaborationAccessSchema.parse(access).capabilities;
            await store.loadMaterials();
          })()];
        const results = await Promise.allSettled(reads); if (current(token, scope)) { const failure = results.find(r => r.status === 'rejected'); if (failure?.status === 'rejected') store.error = message(failure.reason); }
        if (current(token, scope)) await store.loadSource();
        const intent = intents.get(key(scope)); if (intent && !intent.receipt && !intent.pending && current(token, scope)) await reconcile(intent);
      } catch (error) { if (current(token, scope)) store.error = message(error); }
      finally { if (current(token, scope)) store.busy = false; }
    },
    async loadHistory() {
      if (!store.scope) return;
      const scope = copy(store.scope), token = generation;
      const result = SyncHistoryEntrySchema.array().parse(await request({ scope, operation: 'history' }));
      if (!current(token, scope)) return;
      store.history = result;
      if (result.some(h => !store.sources.some(s => s.id === h.sourceId))) {
        const records = SyncSourceSchema.array().parse(await request({ scope, operation: 'archivedSources' }));
        if (current(token, scope)) store.archivedSources = records;
      }
    },
    async openPolicy() {
      if (store.scope?.kind === 'online' && store.capabilities?.includes('sync.manage')) await request({ operation: 'openPolicy', scope: copy(store.scope) });
    },
    async bindingImpact(): Promise<SyncBindingImpact> {
      if (!store.scope || !store.selectedSource) throw Error('SYNC_SOURCE_NOT_FOUND');
      const scope = copy(store.scope), token = generation, source = store.selectedSource;
      const impact = SyncBindingImpactSchema.parse(await request({ scope, operation: 'bindingImpact', sourceId: source.id }));
      if (!current(token, scope) || source.id !== store.sourceId || impact.sourceId !== source.id || impact.sourceRevision !== store.selectedSource?.revision)
        throw Error('SYNC_SOURCE_REVISION_CHANGED');
      return { ...impact, activeChecks: store.localCheckId ? 1 : impact.activeChecks };
    },
    async changeBinding(impact: SyncBindingImpact, action: BindingAction, moduleId?: string) {
      if (!store.scope || store.bindingBusy || store.applying || store.sourceId !== impact.sourceId ||
        impact.sourceRevision !== store.selectedSource?.revision) throw Error('SYNC_SOURCE_REVISION_CHANGED');
      const scope = copy(store.scope), token = generation, sourceId = store.sourceId;
      store.bindingBusy = true;
      try {
        const result = SyncSourceSchema.nullable().parse(await request({ scope, operation: 'changeBinding', sourceId, action, digest: impact.digest, moduleId }));
        if (!current(token, scope)) return;
        if (store.sourceId === sourceId) clearPreview();
        if (!result || result.id !== sourceId) store.archivedSources = [...store.archivedSources, ...store.sources.filter(s => s.id === sourceId)];
        store.sources = [...store.sources.filter(s => s.id !== sourceId), ...(result ? [result] : [])];
        savedChoices.delete(sourceId); ruleDrafts.delete(sourceId);
        if (store.sourceId === sourceId) {
          if (result?.id === sourceId) await store.loadSource();
          else store.selectSource(result?.id ?? store.sources[0]?.id ?? '');
        }
      } finally { if (current(token, scope)) store.bindingBusy = false; }
    },
    async locateFailure(target:import('./operationsLocation.js').SyncLocation) {
      if(store.scope?.kind!=='online'||store.busy||store.applying||store.decisions.length)return false;
      const scope=copy(store.scope),token=generation,preview=previewGeneration,previous=store.sourceId;
      const valid=()=>previewCurrent(token,preview,scope,previous)&&!store.busy&&!store.applying&&!store.decisions.length;
      const sources=SyncSourceSchema.array().parse(await request({scope,operation:'sources'}));
      if(!valid()||!sources.some(row=>row.id===target.id&&row.revision===target.revision))return false;
      const status=SyncCheckStatusSchema.parse(await request({scope,operation:'checkStatus',checkId:target.check}));
      if(!valid()||status.sourceId!==target.id||status.checkId!==target.check||!['failed','lost'].includes(status.state))return false;
      store.sources=sources;store.selectSource(target.id);
      return true;
    },
    async refresh() { if (!store.scope) return; clearPreview(); await store.load(); },
    async loadSource() {
      if (!store.scope || !store.sourceId) return; const scope = copy(store.scope), token = generation, preview = previewGeneration, sourceId = store.sourceId, lookupRequest = ++lookupGeneration;
      const owns = () => previewCurrent(token, preview, scope, sourceId) && lookupRequest === lookupGeneration;
      if (scope.kind === 'local') {
        const saved = savedChoices.get(sourceId);
        if (saved && !store.candidate && previewCheck === undefined) {
          try {
            const result = SyncCandidateViewSchema.parse(await request({ scope, operation: 'candidate', candidateId: saved.view.candidate.id }));
            if (owns() && !store.candidate) showCandidate(result);
          } catch (error) { if (owns()) store.error = message(error); }
        }
        return;
      }
      try { const lookup = SyncCheckLookupSchema.parse(await request({ scope, operation: 'checks', sourceId })); if (!owns()) return; observeLookup(lookup); store.checkStatus = lookup.current ?? lookup.latestAttempt;
        const schedule = SyncScheduleViewSchema.parse(await request({ scope, operation: 'schedule', sourceId })); if (!owns()) return; store.schedule = schedule;
        const candidateId = !store.candidate && previewCheck === undefined ? lookup.latestSuccess?.candidateId : null; if (candidateId) { const candidate = SyncCandidateViewSchema.parse(await request({ scope, operation: 'candidate', candidateId })); if (owns() && !store.candidate && previewCheck === undefined) showCandidate(candidate); }
        if (owns()) schedulePoll();
      } catch (error) { if (owns()) store.error = message(error); }
    },
    async check() {
      if (!store.scope || !store.sourceId || store.localCheckId) return;
      const scope = copy(store.scope), sourceId = store.sourceId, token = generation;
      const schedule = scope.kind === 'online' && store.schedule?.sourceId === sourceId ? store.schedule : null;
      const previous=scope.kind==='online'&&store.candidate ? {candidate:store.candidate,decisions:store.decisions,fixedDetails:store.fixedDetails,
        replacementCandidateId:store.replacementCandidateId,detailChangeId:store.detailChangeId} : undefined;
      clearPreview(); previewCheck = null; store.schedule = schedule; const preview = previewGeneration; store.busy = true;
      const intentId = crypto.randomUUID();
      const checks = scope.kind === 'local' ? localProject(scope).checks : undefined;
      checks?.set(sourceId, intentId);
      try { const result = await request({ scope, operation: 'check', sourceId, expectedSourceRevision: store.selectedSource?.revision ?? '0', expectedAssetVersion: inspectionVersion(), intentId }); if (!previewCurrent(token, preview, scope, sourceId)) return;
        if (scope.kind === 'local') {
          showCandidate(SyncCandidateViewSchema.parse(result));
          store.localCheckOutcome = 'succeeded';
        } else { const accepted = SyncCheckAcceptedSchema.parse(result); previewCheck = accepted.checkId; await store.readCheck(accepted.checkId); }
      } catch (error) {
        if (!previewCurrent(token, preview, scope, sourceId)) return;
        store.error = message(error);
        if(previous && store.error === 'SYNC_CANDIDATE_STALE') {
          Object.assign(store,previous,{keepConfirmed:false});
          store.candidate={...previous.candidate,applicable:false,reasonCode:null};
        }
        if (scope.kind === 'local') store.localCheckOutcome = store.error === 'SYNC_CANCELLED' ? 'cancelled' : 'failed';
      }
      finally {
        if (scope.kind === 'local' && checks?.get(sourceId) === intentId) {
          checks.delete(sourceId);
          releaseIdle(localKey(scope.root, scope.locator));
        }
        if (previewCurrent(token, preview, scope, sourceId)) store.busy = false;
      }
    },
    get localCheckId(): string {
      const scope = store.scope;
      return scope?.kind === 'local' ? localProjects.get(localKey(scope.root, scope.locator))?.checks.get(store.sourceId) ?? '' : '';
    },
    localCheckOutcome: '' as '' | 'succeeded' | 'failed' | 'cancelled',
    async readCheck(checkId = store.checkStatus?.checkId) {
      if (!checkId || store.scope?.kind !== 'online') return; const scope = copy(store.scope), token = generation, preview = previewGeneration, sourceId = store.sourceId;
      try { const status = SyncCheckStatusSchema.parse(await request({ scope, operation: 'checkStatus', checkId })); if (!previewCurrent(token, preview, scope, sourceId)) return;
        if(status.sourceId!==sourceId||status.checkId!==checkId)throw Error('SYNC_CANDIDATE_STALE');
        store.checkStatus = status;
        if (status.state === 'failed') {
          // Admission rechecks policy server-side. Refresh the displayed limits
          // before reporting this attempt, without replacing a newer scope's view.
          const previousPolicy = store.policy;
          try {
            const policy = SyncPolicyViewSchema.parse(await request({ scope, operation: 'policy' }));
            if (!previewCurrent(token, preview, scope, sourceId) || store.checkStatus !== status) return;
            if (store.policy === previousPolicy) store.policy = policy;
          } catch (cause) {
            if (!previewCurrent(token, preview, scope, sourceId) || store.checkStatus !== status) return;
            if (store.policy === previousPolicy) { store.policy = null; store.error = message(cause); }
          }
        }
        if (status.candidateId && !store.candidate && (previewCheck === undefined || previewCheck === checkId)) { const candidate = SyncCandidateViewSchema.parse(await request({ scope, operation: 'candidate', candidateId: status.candidateId })); if (previewCurrent(token, preview, scope, sourceId) && !store.candidate && (previewCheck === undefined || previewCheck === checkId)) showCandidate(candidate); }
        const lookupRequest = ++lookupGeneration;
        try {
          const lookup = SyncCheckLookupSchema.parse(await request({ scope, operation: 'checks', sourceId })); if (!previewCurrent(token, preview, scope, sourceId) || lookupRequest !== lookupGeneration) return; observeLookup(lookup);
        } catch (error) { if (!previewCurrent(token, preview, scope, sourceId) || lookupRequest !== lookupGeneration) return; store.lookup = null; store.error = message(error); }
        schedulePoll();
      } catch (error) { if (previewCurrent(token, preview, scope, sourceId)) store.error = message(error); }
    },
    async cancel() { const checkId = store.localCheckId || store.checkStatus?.checkId; if (!store.scope || !checkId) return; const scope = copy(store.scope), token = generation, preview = previewGeneration; const result = await request({ scope, operation: 'cancel', checkId }); if (current(token, scope) && preview === previewGeneration && scope.kind === 'online') store.checkStatus = SyncCheckStatusSchema.parse(result); },
    selectDetailChange(changeId: string) {
      if (!store.candidate?.candidate.changes.some(change => change.changeId === changeId) || store.detailChangeId === changeId) return;
      detailGeneration++; store.detailChangeId = changeId; store.fixedDetails = {}; store.detailErrors = {};
    },
    async loadDetail(changeId: string, side: SyncFixedDetailRequest['side']) {
      if (!store.scope || !store.candidate) return; const scope = copy(store.scope), token = generation, preview = previewGeneration, sourceId = store.sourceId, candidate = store.candidate.candidate;
      if (!candidate.changes.some(change => change.changeId === changeId)) return;
      store.selectDetailChange(changeId); const reader = detailGeneration;
      const requestValue = { formatVersion: 1 as const, candidateId: candidate.id, candidateDigest: candidate.candidateDigest, changeId, side };
      const detailKey = `${candidate.id}:${changeId}:${side}`; if (detailOwner || store.fixedDetails[detailKey]) return;
      const owner = Symbol('fixed-detail'); detailOwner = owner;
      const owns = () => reader === detailGeneration && store.detailChangeId === changeId && previewCurrent(token, preview, scope, sourceId) && store.candidate?.candidate.id === candidate.id && store.candidate.candidate.candidateDigest === candidate.candidateDigest;
      store.detailBusy = [detailKey]; store.detailErrors = { ...store.detailErrors, [detailKey]: '' };
      try {
        const detail = SyncFixedDetailSchema.parse(await request({ scope, operation: 'detail', request: requestValue })); if (!owns()) return;
        const change = candidate.changes.find(change => change.changeId === changeId);
        if (!change || detail.candidateId !== candidate.id || detail.candidateDigest !== candidate.candidateDigest || detail.changeId !== changeId || detail.side !== side || detail.entityId !== change.entityId || detail.entityKind !== change.entityKind || detail.assetPath !== change.path || detail.fieldPath !== change.fieldPath) throw Error('SYNC_CANDIDATE_MISMATCH');
        store.fixedDetails = { ...store.fixedDetails, [detailKey]: detail };
      } catch (error) { if (owns()) store.detailErrors = { ...store.detailErrors, [detailKey]: message(error) }; }
      finally { if (detailOwner === owner) { detailOwner = undefined; store.detailBusy = []; } }
    },
    decide(entry: SyncDecisions['entries'][number]) { store.decisions = [...store.decisions.filter(d => d.changeId !== entry.changeId), entry]; store.keepConfirmed = false; },
    async apply() {
      if (!store.candidate && (store.receipt || store.intentId)) return; if (store.blockReason) throw Error(store.blockReason);
      const candidate = store.candidate!.candidate, decisions = SyncDecisionsSchema.parse({ formatVersion: 1, candidateDigest: candidate.candidateDigest, entries: store.decisions });
      const identity = JSON.stringify(['apply', candidate.id, candidate.candidateDigest, [...decisions.entries].sort((a,b) => a.changeId.localeCompare(b.changeId))]);
      await submit({ scope: copy(store.scope!), operation: 'apply', sourceId: candidate.sourceId, candidateId: candidate.id, candidateDigest: candidate.candidateDigest, decisions, expectedSourceRevision: candidate.stamp.sourceRevision, expectedAssetVersion: candidate.stamp.kind === 'online' ? candidate.stamp.assetVersion : '0', intentId: crypto.randomUUID() }, identity, candidate.stamp.projectId);
    },
    async previewRollback(history: SyncHistoryEntry): Promise<SyncRollbackPreview> {
      const source = store.selectedSource;
      if (!store.scope || source?.id !== history.sourceId || store.applying) throw Error('SYNC_ROLLBACK_STAMP_MISMATCH');
      const scope = copy(store.scope), token = generation, preview = previewGeneration, epoch = store.confirmationEpoch;
      const value = SyncRollbackPreviewSchema.parse(await request({ scope, operation: 'previewRollback', sourceId: history.sourceId,
        historyId: history.id, expectedSourceRevision: source.revision, expectedAssetVersion: inspectionVersion(), intentId: crypto.randomUUID() }));
      if (!previewCurrent(token, preview, scope, source.id) || epoch !== store.confirmationEpoch ||
        value.historyId !== history.id || value.sourceId !== source.id || value.stamp.kind !== scope.kind ||
        value.stamp.projectId !== history.projectId || value.stamp.sourceRevision !== source.revision ||
        (value.historyDigest !== undefined && value.historyDigest !== history.integritySha256) ||
        (value.stamp.definitionRevision !== history.after.definitionRevision && value.historyDigest !== history.integritySha256) ||
        (value.stamp.kind === 'online' && history.afterStamp.kind === 'online' && BigInt(value.stamp.assetVersion) < BigInt(history.afterStamp.assetVersion))) throw Error('SYNC_ROLLBACK_STAMP_MISMATCH');
      return value;
    },
    async rollback(history: SyncHistoryEntry, preview?: SyncRollbackPreview) {
      if (!store.scope || store.applying) return;
      if (preview && (preview.sourceId !== store.sourceId || preview.historyId !== history.id ||
        preview.stamp.sourceRevision !== store.selectedSource?.revision || preview.stamp.projectId !== history.projectId))
        throw Error('SYNC_ROLLBACK_STAMP_MISMATCH');
      await submit({ scope: copy(store.scope), operation: 'rollback', sourceId: history.sourceId, historyId: history.id,
        expectedSourceRevision: preview?.stamp.sourceRevision ?? store.sources.find(s => s.id === history.sourceId)?.revision ?? history.afterStamp.sourceRevision,
        expectedAssetVersion: preview?.stamp.kind === 'online' ? preview.stamp.assetVersion : inspectionVersion(),
        ...(preview ? { previewDigest: preview.digest } : {}), intentId: crypto.randomUUID() }, `rollback:${history.id}`, history.projectId);
    },
    async resolveIntent() {
      const id = key(store.scope), intent = intents.get(id);
      if (!intent || intent.pending || intent.receipt || intent.scope.kind !== 'online') return;
      intent.pending = true; store.applying = true;
      try {
        const result = SyncIntentOutcomeSchema.parse(await request({ scope: intent.scope, operation: 'resolveIntent', intentId: intent.intentId }));
        if (result.intentId !== intent.intentId) throw Error('SYNC_RECEIPT_MISMATCH');
        if (result.status === 'not-committed') {
          intents.delete(id); persist();
          if (key(store.scope) === id) { store.intentId = ''; store.intentSourceId = ''; store.error = ''; store.confirmationEpoch++; }
        } else if (intent.projectId) acceptReceipt(intent, result);
        else await lookupReceipt(intent);
      } finally {
        intent.pending = false;
        if (key(store.scope) === id) store.applying = false;
      }
      await publish(intent);
    },
    async reconcile() { const intent = intents.get(key(store.scope)); if (intent) await reconcile(intent); },
    async saveSource(source: SyncSource, expectedRevision: string) {
      if (!store.scope) return;
      const scope = copy(store.scope), token = generation, sourceId = store.sourceId;
      const drafts = store.sourceDrafts, draftId = expectedRevision === '0' ? 'new' : source.id;
      const submitted = drafts.get(draftId);
      clearPreview();
      const preview = previewGeneration;
      const saved = SyncSourceSchema.parse(await request({ scope, operation: 'saveSource', source, expectedRevision, expectedAssetVersion: inspectionVersion(), intentId: crypto.randomUUID() }));
      if (saved.id === source.id && drafts.get(draftId) === submitted) drafts.delete(draftId);
      if (scope.kind === 'local') releaseIdle(localKey(scope.root, scope.locator));
      if (!current(token, scope)) return;
      store.sources = [...store.sources.filter(s => s.id !== saved.id), saved];
      if (previewCurrent(token, preview, scope, sourceId)) {
        if (sourceId === saved.id) await store.loadSource();
        else store.selectSource(saved.id);
      }
    },
    async saveSettings(value: Pick<SyncHostSettings, 'maxRedirects' | 'policy'>) { if (store.scope?.kind !== 'local') return; const scope = copy(store.scope), token = generation; const settings = SyncHostSettingsSchema.parse(await request({ scope, operation: 'saveSettings', ...value })); if (current(token, scope)) { store.settings = settings; clearPreview(); } },
    async configureTool(tool: 'git' | 'ssh') { if (store.scope?.kind !== 'local') return; const scope = copy(store.scope), token = generation; const settings = SyncHostSettingsSchema.parse(await request({ scope, operation: 'configureTools', tool })); if (current(token, scope)) store.settings = settings; },
    invalidateSchedulePreview() { ruleGeneration++; store.preview = null; },
    async saveSchedule(enabled: boolean, rule: SyncSource['schedule']['rule'], validUntilUtc?: string, keepDraft = false) {
      if (store.scope?.kind !== 'online' || !store.schedule || store.scheduleBusy || store.selectedSource?.paused) return; const scope = copy(store.scope), token = generation, preview = previewGeneration, sourceId = store.sourceId, original = store.schedule; store.scheduleBusy = true; store.scheduleError = '';
      if (!enabled) { rule = copy(original.rule); validUntilUtc = undefined; }
      else if (keepDraft) { rule = copy(original.rule); validUntilUtc = original.validUntilUtc; }
      const sentRule = copy(rule);
      try {
        let result: SyncScheduleView;
        try {
          result = SyncScheduleViewSchema.parse(await request({ scope, operation: 'saveSchedule', sourceId,
            expectedSourceRevision: original.sourceRevision, expectedGeneration: original.generation, enabled, rule:sentRule, validUntilUtc }));
        } catch {
          try { result = SyncScheduleViewSchema.parse(await request({ scope, operation: 'schedule', sourceId })); }
          catch { throw Error('SYNC_SCHEDULE_OUTCOME_UNKNOWN'); }
          if (result.generation === original.generation && result.sourceRevision === original.sourceRevision && result.enabled === original.enabled) {
            if (previewCurrent(token, preview, scope, sourceId)) {
              store.schedule = result;
              store.scheduleError = result.enabled ? "schedule-still-enabled" : "schedule-still-disabled";
            }
            return;
          }
          if (result.generation !== (BigInt(original.generation) + 1n).toString() || result.enabled !== enabled ||
            result.subjectUserId !== scope.context.ownerId || result.validUntilUtc !== (enabled ? validUntilUtc : original.validUntilUtc) ||
            JSON.stringify(result.rule) !== JSON.stringify(sentRule)) throw Error('SYNC_SCHEDULE_OUTCOME_UNKNOWN');
        }
        if (previewCurrent(token, preview, scope, sourceId)) {
          const draft = ruleDrafts.get(sourceId);
          if (draft?.generation === original.generation && (!enabled || keepDraft ||
            JSON.stringify(draft.rule) !== JSON.stringify(sentRule) || (draft.until || undefined) !== validUntilUtc)) {
            ruleDrafts.set(sourceId, { ...draft, generation:result.generation });
          } else ruleDrafts.delete(sourceId);
          store.invalidateSchedulePreview();
          store.schedule = result;
          store.sources = store.sources.map(s => s.id === sourceId ? { ...s, revision: result.sourceRevision, schedule: { enabled: result.enabled, rule: result.rule } } : s);
          store.candidate = null; store.decisions = []; store.keepConfirmed = false;
        }
      } catch (error) { if (previewCurrent(token, preview, scope, sourceId)) store.scheduleError = message(error); }
      finally { if (previewCurrent(token, preview, scope, sourceId)) store.scheduleBusy = false; }
    },
    async previewSchedule(rule: SyncSource['schedule']['rule']) { if (store.scope?.kind !== 'online' || !store.sourceId) return; const scope = copy(store.scope), token = generation, preview = previewGeneration, sourceId = store.sourceId; const edit = ++ruleGeneration; const result = SchedulePreviewSchema.parse(await request({ scope, operation: 'previewSchedule', sourceId, rule, afterUtc: new Date().toISOString() })); if (edit === ruleGeneration && previewCurrent(token, preview, scope, sourceId)) store.preview = result; },
  });
  function schedulePoll() { stop(); if (store.visible && store.scope?.kind === 'online' && store.checkStatus && ['queued','running','waiting','cancelling'].includes(store.checkStatus.state)) timer = setTimeout(() => { void store.readCheck(); }, 1000); }
  return store;
}
