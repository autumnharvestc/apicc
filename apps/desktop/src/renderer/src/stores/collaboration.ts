import { reactive } from 'vue';
import type { ApiccApi } from '../../../shared/types.js';
import type { OnlineExecutionContext } from '../../../shared/online/execution.js';
import type { PendingSharingOperation, CollaborationInput, CollaborationResult } from '../../../shared/online/collaboration.js';
import type { CollaborationHistoryMetadata } from '@apicc/execution/client';
type HistoryQuery = Extract<CollaborationInput, { operation: 'history' }>['input'];
type HistoryRef = Extract<CollaborationInput, { operation: 'read-history' }>['input'];
type ResultOf<S extends CollaborationResult['stage']> = Extract<CollaborationResult, { stage: S }>;
type PublicationQuery = Extract<CollaborationInput, { operation: 'publications' }>['input'];
type GrantQuery = Omit<Extract<CollaborationInput, { operation: 'grants' }>['input'], 'publicationId'>;
type DirectoryState = 'unread' | 'loading' | 'loaded' | 'failed' | 'denied';
type Grant = ResultOf<'grant'>['grant'];
interface CollaborationState {
  context: OnlineExecutionContext | null; visible: boolean; access: ResultOf<'access'>['access'] | null;
  error: string; busy: boolean; result: CollaborationResult | null; preview: ResultOf<'local' | 'server'> | null;
  history: CollaborationHistoryMetadata[]; historyCursor: string | null; historyBody: ResultOf<'history-body'>['history'] | null;
  publication: ResultOf<'publication'>['publication'] | null; memberCopied: boolean;
  activity: ResultOf<'audit'|'mock-logs'> | null; activityPublicationId: string;
  readActivity(publicationId?: string, cursor?: string): Promise<void>; closeActivity(): void;
  readRelated(context: OnlineExecutionContext, version: string, apiId: string,
    cursors?: { history?: string; publications?: string }): Promise<{
      history: ResultOf<'history'>['page'] | null; publications: ResultOf<'publications'>['page'] | null;
    }>;
  readCurrentRevision(): Promise<string | undefined>;
  readOrigin(): Promise<ResultOf<'origin'>['origin'] | null>;
  readPublication(publicationId: string): Promise<void>; closePublication(): void; copyMember(): Promise<void>; openPolicy(): Promise<void>;
  publicationState: DirectoryState; grantState: DirectoryState;
  previousPublications(): Promise<void>; previousGrants(): Promise<void>;
  publicationParents: PublicationQuery[]; grantParents: GrantQuery[];
  publications: ResultOf<'publications'>['page']['items']; publicationsCursor: string | null;
  grants: ResultOf<'grants'>['page']['items']; grantsCursor: string | null; selectedPublicationId: string;
  availableGrantId: string; copiedGrantId: string;
  grantRefreshRequired: boolean; grantBusy: boolean; grantPending: boolean;
  grantConstraints: ResultOf<'grants'>['page']['constraints'] | null;
  activate(context: OnlineExecutionContext): Promise<void>; close(): Promise<void>; invalidateSessionConfirmations(): void;
  pending: PendingSharingOperation[];
  reconcile(kind: 'publication' | 'grant', intentId?: string): Promise<void>;
  createGrant(audience: 'members' | 'external', durationMs: number, downloadAllowed: boolean): Promise<void>;
  grantCommand(command: 'copy' | 'rotate' | 'revoke', row: Grant): Promise<void>;
  tryMock(input: Extract<CollaborationInput,{operation:'try-mock'}>['input']): Promise<ResultOf<'trial'>|undefined>;
  setMock(publicationId: string, enabled: boolean, expectedRevision: number): Promise<void>;
  loadGrants(publicationId: string, input?: GrantQuery, back?: boolean): Promise<void>; nextGrants(): Promise<void>;
  loadPublications(input?: PublicationQuery, back?: boolean, recheckAccess?: boolean): Promise<void>; nextPublications(): Promise<void>;
  selectArchive(context: OnlineExecutionContext, jobId: string, title: string): Promise<void>;
  selectLocal(context: OnlineExecutionContext, source: Extract<CollaborationInput, { operation: 'preview-local' }>['source'], title: string): Promise<void>;
  selectOnline(input: Extract<CollaborationInput, { operation: 'preview-online' }>['input']): Promise<void>;
  confirmUpload(expectedId?: string): Promise<void>; confirmPublication(expectedId?: string): Promise<void>; cancelPreview(): Promise<void>;
  historyParents: HistoryQuery[]; historyState: DirectoryState;
  loadHistory(input?: HistoryQuery, back?:boolean): Promise<void>; previousHistory(): Promise<void>; nextHistory(): Promise<void>; readHistory(input: HistoryRef): Promise<void>;
}
export function createCollaborationStore(api: Pick<ApiccApi, 'onlineCollaboration'> & Partial<Pick<ApiccApi, 'projectRevision'>>) {
  const errorCode = (error: unknown): string => {
    const message = error instanceof Error ? error.message : '';
    return message.match(/\b(?:execution-requires-https|collaboration-[a-z-]+|collaboration_[a-z_]+|PUBLICATION_[A-Z_]+|grant_policy_disabled|grant_publication_disabled|grant_revision_conflict|publication_revision_conflict|publication_deadline_exceeded|preview_expired|forbidden|publication_source_changed|publication_policy_changed|publication_access_changed|source_revision_conflict|source_digest_mismatch)\b/)?.[0] ?? 'collaboration-request-failed';
  };
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  let generation = 0;
  let grantGeneration = 0;
  let managementGeneration = 0, readerGeneration = 0;
  let directoryRead = 0, grantRead = 0, activityRead = 0;
  let historyRead = 0, historyDetailRead = 0;
  let historyQuery: HistoryQuery = {};
  let publicationQuery: Extract<CollaborationInput, { operation: 'publications' }>['input'] = {};
  let grantQuery: Omit<Extract<CollaborationInput, { operation: 'grants' }>['input'], 'publicationId'> = {};
  const stamp = (): { generation: number; context: string } => ({ generation, context: JSON.stringify(store.context) });
  const current = (value: ReturnType<typeof stamp>) => value.generation === generation && value.context === JSON.stringify(store.context);
  // Grant ownership survives selecting another preview, but never a session/context reset.
  const grantStamp = () => ({ generation: grantGeneration, context: JSON.stringify(store.context) });
  const grantCurrent = (value: ReturnType<typeof grantStamp>) => value.generation === grantGeneration && value.context === JSON.stringify(store.context);
  function clearGrantSelection() {
    ++grantRead; ++managementGeneration; grantQuery = {};
    store.availableGrantId = store.copiedGrantId = '';
    store.grants = []; store.grantsCursor = null; store.grantConstraints = null;
    store.grantRefreshRequired = false; store.selectedPublicationId = '';
    store.grantParents = []; store.grantState = 'unread';
    if (store.result?.stage !== 'published') store.result = null;
  }
  function resetPermissionViews() {
    clearGrantSelection();
    store.closePublication();
    store.closeActivity();
    ++historyRead; ++historyDetailRead; historyQuery = {}; store.historyParents = []; store.historyState = 'unread';
    store.history = []; store.historyCursor = null; store.historyBody = null;
  }
  function clearFrames() {
    ++directoryRead; publicationQuery = {}; store.publicationParents = []; store.publicationState = 'unread';
    resetPermissionViews(); grantGeneration++;
    store.publications = []; store.publicationsCursor = null; store.grantBusy = false;
    store.pending = []; store.access = null; store.result = null;
  }
  async function owned(input: CollaborationInput, management?: number, operationCurrent?: () => boolean): Promise<CollaborationResult | undefined> {
    const token = stamp();
    const outcome = await (async () => { try { return { ok: true as const, value: await api.onlineCollaboration(input) }; } catch (error) { return { ok: false as const, error }; } })();
    if (!(operationCurrent ? operationCurrent() : current(token)) || management !== undefined && management !== managementGeneration) return;
    if (!outcome.ok) { store.error = errorCode(outcome.error); throw new Error(store.error); }
    return outcome.value;
  }
  async function refreshGrantDirectory(publicationId: string, includeGrants: boolean) {
    // Legacy servers have no per-publication counts. Their explicit refresh remains available.
    if (!store.publications.some(row => row.id === publicationId && row.activeExternalGrants !== undefined)) return;
    if (store.publicationState === 'loading') return;
    const token = stamp(), selection = managementGeneration;
    await store.loadPublications(publicationQuery).catch(() => {});
    if (includeGrants && current(token) && selection === managementGeneration && store.selectedPublicationId === publicationId) {
      await store.loadGrants(publicationId, grantQuery).catch(() => {});
    }
  }
  async function readPending() {
    const token = grantStamp();
    const result = await api.onlineCollaboration({ operation: 'pending-operations', context: plain(store.context!) });
    if (grantCurrent(token) && result.stage === 'idle') store.pending = result.pending ?? [];
  }
  async function confirm(operation: 'confirm-upload' | 'confirm-publication', expectedId?: string) {
    if (!expectedId || expectedId !== store.preview?.candidateId) throw new Error('collaboration-source-changed');
    if (store.busy) return;
    const token = generation, context = plain(store.context!); store.busy = true;
    try {
      const result = await api.onlineCollaboration({ operation, context, candidateId: expectedId });
      if (token !== generation) return;
      if (operation === 'confirm-upload') store.preview = result as ResultOf<'local' | 'server'>;
      else {
        store.result = result; store.preview = null;
        if (result.stage === 'published' && !store.access && store.visible) {
          const fresh = await owned({ operation: 'access', context, input: {} }).catch(() => undefined);
          if (token !== generation) return;
          if (fresh?.stage === 'access') store.access = fresh.access;
        }
        if (result.stage === 'published' && store.access) {
          const published = result.publication;
          await store.loadPublications().catch(() => {});
          if (generation === token && store.publications.some(row => row.id === published.id && row.digest === published.digest)) {
            store.publication = published;
          }
        }
      }
    } catch (error) {
      if (token === generation) {
        store.preview = null; store.error = errorCode(error);
        if (store.error === 'collaboration-publication-pending') await readPending();
      }
      throw new Error(errorCode(error));
    } finally { if (token === generation) store.busy = false; }
  }
  const store: CollaborationState = reactive({
    context: null as OnlineExecutionContext | null,
    visible: false,
    async activate(context: OnlineExecutionContext) {
      generation++; clearFrames(); store.preview = null; store.context = plain(context); store.visible = true;
      const token = stamp();
      store.error = '';
      try {
      const initial = await owned({ operation: 'activate', context: plain(context) });
      if (initial?.stage === 'idle' && current(token)) store.pending = initial.pending ?? [];
      if (!current(token)) return;
      const result = await owned({ operation: 'access', context: plain(context), input: {} });
      if (!result || !current(token)) return;
      store.access = (result as Extract<CollaborationResult, { stage: 'access' }>).access;
      if (store.access.capabilities.includes('history.read')) await store.loadHistory().catch(() => {});
      if (!current(token)) return;
      await store.loadPublications();
      } catch { /* The visible collaboration panel owns finite localized recovery. */ }
    },
    async close() { store.visible = false; await store.cancelPreview(); },
    invalidateSessionConfirmations() {
      store.visible = false;
      if (store.context) void store.cancelPreview().catch(() => {});
      clearFrames();
      store.error = '';
      store.context = null;
    },
    access: null as Extract<CollaborationResult, { stage: 'access' }>['access'] | null,
    error: '', busy: false, result: null as CollaborationResult | null,
    preview: null as Extract<CollaborationResult, { stage: 'local' | 'server' }> | null,
    history: [] as CollaborationHistoryMetadata[], historyCursor: null as string | null,
    historyBody: null as Extract<CollaborationResult, { stage: 'history-body' }>['history'] | null,
    publicationState: 'unread', grantState: 'unread', publicationParents: [], grantParents: [],
    publication: null, memberCopied: false,
    closePublication() {
      ++readerGeneration;
      store.publication = null; store.memberCopied = false;
    },
    async readPublication(publicationId: string) {
      store.closePublication();
      const expected = store.publications.find(row => row.id === publicationId);
      if (!expected || !store.context) return;
      const token = readerGeneration;
      const result = await owned({ operation: 'read-publication', context: plain(store.context), input: { publicationId } });
      if (token !== readerGeneration || result?.stage !== 'publication') return;
      const copy = result.publication;
      if (copy.id !== expected.id || copy.digest !== expected.digest || copy.kind !== expected.kind) {
        store.error = 'publication_revision_conflict'; return;
      }
      store.publication = copy;
    },
    activity: null, activityPublicationId: '',
    closeActivity() { ++activityRead; store.activity = null; store.activityPublicationId = ''; },
    async readActivity(publicationId = '', cursor?: string) {
      store.closeActivity();
      const permitted = () => store.access?.capabilities.includes(publicationId ? 'mock.logs.read' : 'audit.read') &&
        (!publicationId || store.publications.some(row => row.id === publicationId && row.kind === 'mock'));
      if (!permitted() || !store.context) return;
      const seq = activityRead, token = grantStamp(), context = plain(store.context);
      const valid = () => seq === activityRead && grantCurrent(token) && !!permitted();
      const page = cursor ? { cursor } : {};
      const result = await owned(publicationId
        ? { operation: 'mock-logs', context, input: { publicationId, ...page } }
        : { operation: 'audit', context, input: page }, undefined, valid);
      if (!valid()) return;
      if (result?.stage === 'mock-logs' && publicationId &&
          result.page.items.every(row => row.publicationId === publicationId)) {
        store.activity = result; store.activityPublicationId = publicationId;
      } else if (result?.stage === 'audit' && !publicationId) store.activity = result;
    },
    async readRelated(context: OnlineExecutionContext, version: string, apiId: string,
      cursors: { history?: string; publications?: string } = {}) {
      const target = plain(context);
      const [history, publications] = await Promise.all([
        api.onlineCollaboration({ operation:'history', context:target,
          input:{ version, apiId, source:'server-report', definition:'1', ...(cursors.history ? { cursor:cursors.history } : {}) } }).catch(() => null),
        api.onlineCollaboration({ operation:'publications', context:target,
          input:{ version, apiId, kind:'document', ...(cursors.publications ? { cursor:cursors.publications } : {}) } }).catch(() => null),
      ]);
      return {
        history:history?.stage === 'history' ? history.page : null,
        publications:publications?.stage === 'publications' ? publications.page : null,
      };
    },
    async readCurrentRevision() {
      const copy = store.publication, token = readerGeneration;
      if (copy?.source.kind !== 'document' || !store.context || !api.projectRevision) return;
      // The editor may be holding an older base while there are unsaved edits.
      // Revision summaries are ordered newest-first and do not load project files.
      const result = await api.projectRevision({operation:'list', scope:{kind:'online',context:plain(store.context)}});
      if (token === readerGeneration && store.publication === copy) return result.entries?.[0]?.version;
    },
    async readOrigin() {
      const copy = store.publication, token = readerGeneration;
      if (!copy || !store.context) return null;
      const result = await owned({operation: 'read-origin', context: plain(store.context), input:{publicationId:copy.id}});
      if (token !== readerGeneration || result?.stage !== 'origin') return null;
      if (result.origin.publicationId === copy.id && result.origin.digest === copy.digest) return result.origin;
      store.error = 'publication_revision_conflict'; return null;
    },
    async openPolicy() {
      if (store.context) await owned({operation:'open-policy',context:plain(store.context)});
    },
    async copyMember() {
      const copy = store.publication;
      if (!copy || copy.kind === 'mock' || !store.context) return;
      store.memberCopied = false;
      const token = readerGeneration;
      const result = await owned({operation: 'copy-member', context: plain(store.context), input: { publicationId: copy.id }});
      if (token === readerGeneration && result?.stage === 'copied') store.memberCopied = true;
    },
    publications: [] as Extract<CollaborationResult, { stage: 'publications' }>['page']['items'],
    publicationsCursor: null as string | null,
    grants: [] as Extract<CollaborationResult, { stage: 'grants' }>['page']['items'],
    grantsCursor: null as string | null,
    selectedPublicationId: '',
    availableGrantId: '', copiedGrantId: '',
    grantRefreshRequired: false, grantBusy: false, pending: [] as PendingSharingOperation[],
    get grantPending() {
      return store.pending.some(row => row.command === 'create' && row.target === store.selectedPublicationId
        || row.command === 'rotate' && store.grants.some(grant => grant.id === row.target));
    },
    async reconcile(kind: 'publication' | 'grant', intentId?: string) {
      if (kind === 'grant' && store.grantBusy) return;
      const token = kind === 'grant' ? grantStamp() : stamp();
      const isCurrent = () => kind === 'grant' ? grantCurrent(token) : current(token);
      if (kind === 'grant') store.grantBusy = true;
      try {
      const result = await owned({ operation: `reconcile-${kind}`, context: plain(store.context!),
        ...(intentId ? { input: { intentId } } : {}) }, undefined, isCurrent);
      if (result) {
        store.result = result; store.error = '';
        store.pending = store.pending.filter(row => row.intentId !== intentId);
        if (kind === 'grant' && store.selectedPublicationId) store.grantRefreshRequired = true;
      }
      } finally { if (isCurrent() && kind === 'grant') store.grantBusy = false; }
    },
    async createGrant(audience: 'members' | 'external', durationMs: number, downloadAllowed: boolean) {
      if (store.grantBusy || store.grantPending) return;
      if (!store.grantConstraints || !Number.isSafeInteger(durationMs) || durationMs < 60000 || durationMs > store.grantConstraints!.maxShareDurationMs.value) { store.error = 'collaboration-grant-input-invalid'; throw new Error(store.error); }
      if (store.grantState === 'loading' || store.publicationState === 'loading') return;
      const publication = store.publications.find(row => row.id === store.selectedPublicationId);
      if (!publication) { store.error = 'publication_revision_conflict'; return; }
      const token = grantStamp(); store.grantBusy = true;
      try {
      const result = await owned({ operation: 'create-grant', context: plain(store.context!), input: { publicationId: publication.id, purpose: publication.kind === 'mock' ? 'call' : 'view', audience, downloadAllowed, expectedRevision: publication.revision, durationMs } }, managementGeneration, () => grantCurrent(token));
      if (!result) return; store.result = result;
      store.copiedGrantId = '';
      if (result.stage === 'grant') store.availableGrantId = result.keyAvailable ? result.grant.id : '';
      if (store.result.stage === 'grant') store.grants = [store.result.grant, ...store.grants.filter(row => row.id !== (store.result as Extract<CollaborationResult, { stage: 'grant' }>).grant.id)];
      if (result.stage === 'grant' && audience === 'external') await refreshGrantDirectory(publication.id, false);
      } catch (error) {
        if (grantCurrent(token)) {
          const code = errorCode(error);
          if (code === 'collaboration-grant-pending') await readPending();
          else if (['grant_policy_disabled','grant_publication_disabled','forbidden'].includes(code)) {
            store.grantConstraints = null;
            if (code === 'grant_publication_disabled') {
              await store.loadPublications(publicationQuery).catch(() => {});
            }
            if (grantCurrent(token) && store.selectedPublicationId === publication.id)
              await store.loadGrants(publication.id, grantQuery).catch(() => {});
          }
        }
        throw error;
      }
      finally { if (grantCurrent(token)) store.grantBusy = false; }
    },
    grantConstraints: null as Extract<CollaborationResult, { stage: 'grants' }>['page']['constraints'] | null,
    async grantCommand(command: 'copy' | 'rotate' | 'revoke', row: Extract<CollaborationResult, { stage: 'grant' }>['grant']) {
      if (command !== 'copy' && (store.grantBusy || (command === 'rotate' && store.grantPending))) return;
      const token = command === 'rotate' ? grantStamp() : stamp();
      const isCurrent = () => command === 'rotate' ? grantCurrent(token) : current(token);
      const grantOwner = grantStamp();
      if (command === 'copy') store.copiedGrantId = '';
      if (command !== 'copy') store.grantBusy = true;
      try {
      const input = command === 'copy' ? { grantId: row.id } : { grantId: row.id, expectedRevision: row.revision };
      const result = await owned({ operation: `${command}-grant`, context: plain(store.context!), input } as CollaborationInput, managementGeneration, isCurrent);
      if (!result) return; store.result = result;
      store.copiedGrantId = '';
      if (result.stage === 'grant') store.availableGrantId = result.keyAvailable ? result.grant.id : '';
      if (result.stage === 'copied') store.copiedGrantId = row.id;
      if (store.result.stage === 'grant') store.grants = store.grants.map(value => value.id === row.id ? (store.result as Extract<CollaborationResult, { stage: 'grant' }>).grant : value);
      else if (store.result.stage === 'revoked') {
        store.availableGrantId = ''; store.grants = []; store.grantsCursor = null; store.grantConstraints = null; store.grantRefreshRequired = true;
        await refreshGrantDirectory(row.publicationId, true);
      }
      } catch (error) { if (isCurrent() && command === 'copy') store.availableGrantId = '';
      if (isCurrent() && errorCode(error) === 'collaboration-grant-pending') await readPending(); throw error; }
      finally { if (command !== 'copy' && grantCurrent(grantOwner)) store.grantBusy = false; }
    },
    async tryMock(input: Extract<CollaborationInput,{operation:'try-mock'}>['input']) {
      const {grantId} = input;
      const row = store.grants.find(item => item.id === grantId);
      if (!row || grantId !== store.availableGrantId || row.purpose !== 'call' || !store.context ||
          row.publicationId !== store.selectedPublicationId || !store.publications.some(p => p.id === row.publicationId && p.enabled)) return;
      const result = await owned({ operation:'try-mock', context:plain(store.context), input }, managementGeneration);
      if (result?.stage === 'trial' && grantId === store.availableGrantId && store.grants.includes(row)) return result;
    },
    async setMock(publicationId: string, enabled: boolean, expectedRevision: number) {
      const result = await owned({ operation: 'set-mock', context: plain(store.context!), input: { publicationId, enabled, expectedRevision } }); if (!result) return; store.result = result;
      if (result.stage === 'published') store.publications = store.publications.map(row => row.id === publicationId ? { ...row, enabled: result.publication.enabled, revision: result.publication.revision } : row);
    },
    async loadGrants(publicationId: string, input: typeof grantQuery = {}, back = false) {
      if (store.selectedPublicationId !== publicationId) clearGrantSelection();
      store.selectedPublicationId = publicationId;
      const token = stamp(), seq = ++grantRead;
      const valid = () => current(token) && seq === grantRead && store.selectedPublicationId === publicationId;
      store.availableGrantId = store.copiedGrantId = '';
      store.grantState = 'loading';
      try {
        const result = await owned({ operation: 'grants', context: plain(store.context!), input: { publicationId, ...plain(input) } }, managementGeneration, valid);
        if (!valid() || result?.stage !== 'grants') return;
        if (back) store.grantParents.pop();
        else if (input.cursor && input.cursor !== grantQuery.cursor) store.grantParents.push(grantQuery);
        else if (!input.cursor) store.grantParents = [];
        grantQuery = plain(input);
        store.grants = result.page.items.filter(row => row.publicationId === publicationId);
        store.grantConstraints = result.page.constraints; store.grantsCursor = result.page.nextCursor;
        store.grantRefreshRequired = false; store.grantState = 'loaded';
      } catch (e) {
        if (valid()) {
          store.grantState = store.error === 'forbidden' ? 'denied' : 'failed';
          store.grants = []; store.grantConstraints = null; store.grantsCursor = null;
        }
        throw e;
      }
    },
    async nextGrants() {
      if (store.grantsCursor && store.selectedPublicationId) await store.loadGrants(store.selectedPublicationId, {...grantQuery, cursor:store.grantsCursor});
    },
    async previousGrants() {
      const previous = store.grantParents.at(-1);
      if (previous && store.selectedPublicationId) await store.loadGrants(store.selectedPublicationId, previous, true);
    },
    async loadPublications(input: typeof publicationQuery = {}, back = false, recheckAccess = false) {
      const seq = ++directoryRead;
      let token = stamp();
      const valid = () => current(token) && seq === directoryRead;
      store.publicationState = 'loading';
      try {
        if (recheckAccess) {
          const reply = await owned({operation:'access',context:plain(store.context!),input:{}}, undefined, valid);
          if (!valid() || reply?.stage !== 'access') return;
          const previous = store.access;
          const next = reply.access;
          if (previous?.effectiveRole !== next.effectiveRole ||
              previous?.accessRevision !== next.accessRevision ||
              previous?.membershipEpoch !== next.membershipEpoch ||
              previous?.capabilities.some(c => !next.capabilities.includes(c))) {
            resetPermissionViews();
            // Cancellation invalidates late previews synchronously, including the main-process candidate.
            void store.cancelPreview();
            token = stamp();
          }
          store.access = next;
        }
        const result = await owned({ operation: 'publications', context: plain(store.context!), input: plain(input) }, undefined, valid);
        if (!valid() || result?.stage !== 'publications') return;
        if (back) store.publicationParents.pop();
        else if (input.cursor && input.cursor !== publicationQuery.cursor) store.publicationParents.push(publicationQuery);
        else if (!input.cursor) store.publicationParents = [];
        publicationQuery = plain(input);
        const page = result.page;
        store.publications = page.items;
        store.publicationsCursor = page.nextCursor;
        store.publicationState = 'loaded';
        if (store.selectedPublicationId && !page.items.some(row => row.id === store.selectedPublicationId)) clearGrantSelection();
        if (store.publication && !page.items.some(row => row.id === store.publication?.id && row.digest === store.publication.digest)) store.closePublication();
      } catch (e) {
        if (valid()) {
          store.publicationState = store.error === 'forbidden' ? 'denied' : 'failed';
          store.publications = []; store.publicationsCursor = null;
          if (store.error === 'forbidden' || recheckAccess) {
            resetPermissionViews();
            void store.cancelPreview();
            store.access = null;
          } else {
            clearGrantSelection(); store.closePublication();
          }
        }
        throw e;
      }
    },
    async nextPublications() {
      if (store.publicationsCursor) await store.loadPublications({...publicationQuery, cursor:store.publicationsCursor});
    },
    async previousPublications() {
      const previous = store.publicationParents.at(-1);
      if (previous) await store.loadPublications(previous, true);
    },
    async selectArchive(context: OnlineExecutionContext, jobId: string, title: string) {
      if (JSON.stringify(store.context) !== JSON.stringify(context)) clearFrames();
      const token = ++generation;
      store.context = plain(context); store.error = ''; store.preview = null; store.busy = false;
      const result = await owned({operation:'access',context:plain(context),input:{}});
      if (token !== generation || result?.stage !== 'access') return;
      store.access = result.access;
      if (!store.access.accountEnabled || !store.access.member || !store.access.effectiveRole
          || !store.access.capabilities.includes('history.read') || !store.access.capabilities.includes('publication.manage')) {
        store.error = 'forbidden'; return;
      }
      await store.selectOnline({title,includeEvidence:false,source:{kind:'server-report',jobId}});
    },
    async selectLocal(context: OnlineExecutionContext, source: Extract<CollaborationInput, { operation: 'preview-local' }>['source'], title: string) {
      if (JSON.stringify(store.context) !== JSON.stringify(context)) clearFrames();
      const token = ++generation; store.context = plain(context); store.preview = null; store.error = ''; store.busy = false;
      try { const result = await api.onlineCollaboration({ operation: 'preview-local', context: plain(context), source: plain(source), title }); if (token === generation) store.preview = result as ResultOf<'local' | 'server'>; }
      catch (error) { if (token === generation) store.error = errorCode(error); throw new Error(errorCode(error)); }
    },
    async confirmUpload(expectedId = store.preview?.candidateId) { await confirm('confirm-upload', expectedId); },
    async selectOnline(input: Extract<CollaborationInput, { operation: 'preview-online' }>['input']) {
      const token = ++generation; store.preview = null; store.error = '';
      const result = await owned({ operation: 'preview-online', context: plain(store.context!), input: plain(input) });
      if (result && token === generation) store.preview = result as ResultOf<'local' | 'server'>;
    },
    async confirmPublication(expectedId = store.preview?.candidateId) { await confirm('confirm-publication', expectedId); },
    async cancelPreview() {
      store.availableGrantId = store.copiedGrantId = '';
      const token = ++generation;
      store.preview = null; store.busy = false;
      try { await api.onlineCollaboration({ operation: 'cancel-preview', context: plain(store.context!) }); }
      catch (error) { if (generation === token) store.error = errorCode(error); }
    },
    historyParents: [], historyState: 'unread',
    async loadHistory(input: HistoryQuery = {}, back = false) {
      const token = stamp(), ticket = ++historyRead;
      const valid = () => current(token) && ticket === historyRead;
      ++historyDetailRead; store.historyBody = null; store.historyState = 'loading';
      try {
        const result = await owned({ operation:'history', context:plain(store.context!), input:plain(input) }, undefined, valid);
        if (!valid() || result?.stage !== 'history') return;
        if (back) store.historyParents.pop();
        else if (input.cursor && input.cursor !== historyQuery.cursor) store.historyParents.push(historyQuery);
        else if (!input.cursor) store.historyParents = [];
        historyQuery = plain(input);
        store.history = result.page.items; store.historyCursor = result.page.nextCursor;
        store.historyState = 'loaded';
      } catch (error) {
        if (!valid()) return;
        store.history = []; store.historyCursor = null;
        store.historyState = store.error === 'forbidden' ? 'denied' : 'failed';
        throw error;
      }
    },
    async nextHistory() {
      if (store.historyCursor) await store.loadHistory({ ...historyQuery, cursor:store.historyCursor });
    },
    async previousHistory() {
      const previous = store.historyParents.at(-1);
      if (previous) await store.loadHistory(previous, true);
    },
    async readHistory(input: HistoryRef) {
      const token = stamp(), ticket = ++historyDetailRead;
      const valid = () => current(token) && ticket === historyDetailRead;
      store.historyBody = null;
      const result = await owned({ operation:'read-history', context:plain(store.context!), input:plain(input) }, undefined, valid);
      if (!valid() || result?.stage !== 'history-body') return;
      if (result.history.id !== input.id || result.history.source !== input.source) {
        store.error = 'collaboration-source-changed'; return;
      }
      store.historyBody = result.history;
    },
  } as object) as CollaborationState;
  return store;
}
export type CollaborationStore = ReturnType<typeof createCollaborationStore>;
