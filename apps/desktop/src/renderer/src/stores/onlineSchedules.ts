import { shallowReactive } from 'vue';
import { ScheduleOptionsSchema, SchedulePageSchema, ScheduleViewSchema, type ScheduleOptions, type ScheduleView, type ScheduleSave } from '@apitern/execution/contract';
import { OnlineSchedulePreparationSchema, OnlineScheduleReviewSchema, type OnlineSchedulingPort, type OnlineSchedulePreparationInput } from '../../../shared/online/scheduling.js';
import type { OnlineExecutionContext } from '../../../shared/online/execution.js';
import { SchedulePreviewSchema, type ScheduleRule, type ScheduleUpdate } from '@apitern/execution/contract';
import { ScheduleHistoryPageSchema, type ScheduleHistoryPage } from '@apitern/execution/contract';
import { NotificationPageSchema, NotificationHistoryPageSchema, NotificationReadSchema, type NotificationPage, type NotificationHistoryPage } from '@apitern/execution/contract';
import { ScheduleMaterialOptionsSchema } from '@apitern/execution/contract';
import type { OnlineSchedulePreparation } from '../../../shared/online/scheduling.js';
import { OnlineOriginalJobIdentitySchema } from '../../../shared/online/scheduling.js';
export type OnlineRunPane = 'launch' | 'records' | 'schedules' | 'notifications';
export type NotificationPosition = { eventId: string; scrollTop: number; pages: number; unavailable?: boolean };
export type ScheduleEditorDraft = { context: OnlineExecutionContext; id: string; version: string | null; baseline: string; baselineValues?: Record<string, unknown>; values: Record<string, unknown>; defaultsOnly?: boolean; rebase?: boolean; needsPreview?: boolean };
type ProjectOwner = { baseUrl?: string; ownerId?: string; workspaceId: string; projectId: string };

export function createOnlineSchedulesStore(api: OnlineSchedulingPort) {
  let generation = 0;
  let selectionGeneration = 0;
  let previewGeneration = 0; let refreshGeneration = 0;
  let notificationGeneration = 0;
  let listSequence = 0;
  let optionsSequence = 0;
  type Mutation = { defaultsDraft?: string };
  const mutations = new Map<string, Mutation>();
  const acknowledgedReads = new Set<string>();
  const editorDrafts = shallowReactive(new Map<string, ScheduleEditorDraft>());
  const key = (context: OnlineExecutionContext | null) => JSON.stringify(context);
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const current = (token: number, context: OnlineExecutionContext) => token === generation && store.visible && key(context) === key(store.context);
  const store = shallowReactive({
    readEditorDraft(context: OnlineExecutionContext, id: string) { const value = editorDrafts.get(JSON.stringify([context, id])); return value ? plain(value) : null; },
    writeEditorDraft(draft: ScheduleEditorDraft, dirty: boolean) {
      if (!store.visible || key(draft.context) !== key(store.context)) return;
      const id = JSON.stringify([draft.context, draft.id]);
      // A later off/on is a new choice, even if it ends up checked again.
      if (!dirty || draft.values.useProjectAttachments !== true) detachDefaults(draft.context, id);
      if (dirty) editorDrafts.set(id, plain({ ...draft, needsPreview: editorDrafts.get(id)?.needsPreview }));
      else editorDrafts.delete(id);
    },
    get requiresPreview(): boolean {
      const id = JSON.stringify([store.context, store.selected?.id ?? '']);
      return !!editorDrafts.get(id)?.needsPreview && !store.previewResult;
    },
    invalidateSession(serverId: string, ownerId: string) {
      const matches = (context: OnlineExecutionContext) => context.serverId === serverId && context.ownerId === ownerId;
      for (const [id, draft] of editorDrafts) {
        if (matches(draft.context)) editorDrafts.set(id, { ...draft, needsPreview: true });
      }
      if (!store.context || !matches(store.context)) return;
      generation++;
      store.recheckOptions = !!store.options || !!store.selected || store.requiresPreview;
      store.options = null;
      store.materialOptions = null;
      store.invalidateRefresh();
      store.invalidatePreview();
    },
    recheckOptions: false,
    discardEditorDraft(context: OnlineExecutionContext, id: string) {
      const draftKey = JSON.stringify([context, id]);
      detachDefaults(context, draftKey);
      editorDrafts.delete(draftKey);
    },
    draftNames(owner: ProjectOwner) { return [...editorDrafts.values()].filter(row => owns(row,owner)).map(row=>String(row.values.name || "")); },
    hasProjectDrafts(owner: ProjectOwner) { return [...editorDrafts.values()].some(row => owns(row, owner)); },
    evictProjectDrafts(owner: ProjectOwner) { for (const row of editorDrafts.values()) if (owns(row, owner)) store.discardEditorDraft(row.context, row.id); },
    clearEditorDrafts(preserveDrafts = false) { if (!preserveDrafts) editorDrafts.clear(); mutations.clear(); generation++; listSequence++; store.context = null; store.visible = false; store.selected = null; store.options = null; store.busy = false; },
    context: null as OnlineExecutionContext | null, visible: false, options: null as ScheduleOptions | null, items: [] as ScheduleView[], selected: null as ScheduleView | null, busy: false, error: '',
    previewResult: null as import('zod').z.infer<typeof SchedulePreviewSchema> | null,
    history: null as ScheduleHistoryPage | null,
    notifications: null as NotificationPage | null, notificationHistory: null as NotificationHistoryPage | null,
    notificationPages: 0,
    returnTo: null as null | { context: OnlineExecutionContext; position: NotificationPosition; targetProjectId: string; destination?: {scheduleId:string} | {jobId:string; executionId:string} },
    restorePosition: null as NotificationPosition | null,
    paneRequest: null as null | { context: OnlineExecutionContext; pane: OnlineRunPane },
    navigationIntent: 0,
    contextVersion: 0,
    nextBeforeId: null as string | null, materialOptions: null as import('zod').z.infer<typeof ScheduleMaterialOptionsSchema> | null,
    refreshCandidate: null as { preparation: OnlineSchedulePreparation; id: string; version: string } | null,
    async originalJob(context: OnlineExecutionContext, jobId: string, executionId: string) {
      return OnlineOriginalJobIdentitySchema.parse(await api.onlineScheduling({ operation: 'originalJob', context, jobId, executionId }));
    },
    activate(context: OnlineExecutionContext | null, visible = true) {
      if (key(context) === key(store.context) && visible === store.visible) return;
      store.contextVersion++; store.recheckOptions = false;
      if (!context || !store.context || context.serverId !== store.context.serverId || context.ownerId !== store.context.ownerId || context.scope.workspaceId !== store.context.scope.workspaceId) {
        store.returnTo = null; store.paneRequest = null; store.restorePosition = null; store.navigationIntent++;
      }
      generation++; store.context = context ? plain(context) : null; store.visible = visible;
      notificationGeneration++; acknowledgedReads.clear();
      store.options = null; store.items = []; store.selected = null; store.error = ''; store.busy = mutations.has(key(context));
      store.previewResult = null; store.refreshCandidate = null;
      store.history = null;
      store.notifications = null; store.notificationHistory = null; store.notificationPages = 0;
      store.nextBeforeId = null; store.materialOptions = null;
    },
    async load(context: OnlineExecutionContext) {
      store.activate(context); const token = generation, request = ++listSequence, authority = ++optionsSequence;
      const listCurrent = () => current(token, context) && request === listSequence;
      store.busy = mutations.has(key(context)); store.error = '';
      let authorityLoaded = false;
      try {
        const options = ScheduleOptionsSchema.parse(await api.onlineScheduling({ operation: 'options', context }));
        if (!current(token, context) || authority !== optionsSequence) return;
        store.options = options;
        store.recheckOptions = false;
        authorityLoaded = true;
        const page = SchedulePageSchema.parse(await api.onlineScheduling({ operation: 'list', context, limit: 25 }));
        if (listCurrent()) {
          store.items = page.items; store.nextBeforeId = page.nextBeforeId;
          // Consuming a one-time trigger advances the cursor without changing the edit version.
          const selected = store.selected;
          if (selected?.rule.kind === 'once' && selected.nextPlannedAtUtc) {
            const finished = page.items.find(item => item.id === selected.id && item.version === selected.version &&
              item.workspaceId === selected.workspaceId && item.projectId === selected.projectId && !item.nextPlannedAtUtc && item.evaluatedThroughUtc);
            if (finished) store.selected = finished;
          }
        }
      } catch (error) { if (current(token, context) && (authorityLoaded ? request === listSequence : authority === optionsSequence)) store.error = error instanceof Error ? error.message : String(error); }
    },
    async loadMore() {
      const context = store.context && plain(store.context); const beforeId = store.nextBeforeId; if (!context || !beforeId) return; const token = generation;
      const version = listSequence;
      const live = () => current(token, context) && version === listSequence && beforeId === store.nextBeforeId;
      try { const page = SchedulePageSchema.parse(await api.onlineScheduling({ operation: 'list', context, limit: 25, beforeId })); if (live()) { store.items = [...store.items, ...page.items]; store.nextBeforeId = page.nextBeforeId; } }
      catch (error) { if (live()) store.error = error instanceof Error ? error.message : String(error); }
    },
    async loadMaterialOptions() {
      const context = store.context && plain(store.context); if (!context) return; const token = generation;
      try { const result = ScheduleMaterialOptionsSchema.parse(await api.onlineScheduling({ operation: 'materialOptions', context })); if (current(token, context)) store.materialOptions = result; }
      catch (error) { if (current(token, context)) store.error = error instanceof Error ? error.message : String(error); }
    },
    async remove() {
      const context = store.context && plain(store.context); const row = store.selected; if (!context || !row) return; const token = generation;
      if (!store.options?.canManageSchedules) { store.error = 'schedule-permission-denied'; return; }
      try { await api.onlineScheduling({ operation: 'remove', context, id: row.id, expectedVersion: row.version }); if (current(token, context)) { store.items = store.items.filter(item => item.id !== row.id); if (store.selected?.id === row.id) { store.selected = null; store.history = null; store.notificationHistory = null; store.refreshCandidate = null; } } }
      catch (error) { if (current(token, context)) store.error = error instanceof Error ? error.message : String(error); }
    },
    async locateOccurrence(target:import('./operationsLocation.js').ScheduleLocation) {
      const context=store.context&&plain(store.context);
      if(!context||store.busy)return false;
      const token=generation,selection=++selectionGeneration;
      const valid=()=>current(token,context)&&selection===selectionGeneration&&!store.busy;
      const row=ScheduleViewSchema.parse(await api.onlineScheduling({operation:'detail',context,id:target.id}));
      if(!valid()||row.id!==target.id||row.version!==target.version||row.projectId!==context.scope.projectId||row.workspaceId!==context.scope.workspaceId)return false;
      const seen=new Set<string>();
      let beforeId:string|undefined;
      do{
        const page:ScheduleHistoryPage=ScheduleHistoryPageSchema.parse(await api.onlineScheduling({operation:'history',context,id:row.id,limit:100,...(beforeId?{beforeId}:{})}));
        if(!valid()||page.scheduleId!==row.id||page.projectId!==row.projectId||page.workspaceId!==row.workspaceId)return false;
        const item=page.items.find(o=>o.id===target.occurrence);
        if(item){
          if(item.revision!==target.revision||item.subjectUserId!==target.user)return false;
          const options=ScheduleOptionsSchema.parse(await api.onlineScheduling({operation:'options',context}));
          if(!valid())return false;
          store.clearSelection();store.error='';store.options=options;store.selected=row;
          store.history={...page,items:[item],nextBeforeId:null,missedWindows:[],nextMissedBeforeId:null};
          return true;
        }
        beforeId=page.nextBeforeId||undefined;
        if(beforeId&&seen.has(beforeId))return false;
        if(beforeId)seen.add(beforeId);
      }while(beforeId);
      return false;
    },
    async inspect(id: string) {
      const context = store.context && plain(store.context); if (!context) return;
      store.clearSelection(); const token = generation; const selection = selectionGeneration;
      store.error = '';
      try {
        const row = ScheduleViewSchema.parse(await api.onlineScheduling({ operation: 'detail', context, id }));
        if (row.id !== id || row.workspaceId !== context.scope.workspaceId || row.projectId !== context.scope.projectId) throw new Error('fixed-input-mismatch');
        if (current(token, context) && selection === selectionGeneration) store.selected = row;
      } catch (error) { if (current(token, context) && selection === selectionGeneration) store.error = error instanceof Error ? error.message : String(error); }
    },
    clearSelection() { selectionGeneration++; store.selected = null; store.history = null; store.notificationHistory = null; store.invalidateRefresh(); store.invalidatePreview(); },
    invalidateRefresh() { refreshGeneration++; store.refreshCandidate = null; },
    invalidatePreview() { previewGeneration++; store.previewResult = null; },
    async loadHistory(paging: { beforeId?: string; missedBeforeId?: string } = {}) {
      const row = store.selected; const context = store.context && plain(store.context); if (!row || !context) return;
      const token = generation, selection = selectionGeneration;
      const live = () => current(token, context) && selection === selectionGeneration && store.selected?.id === row.id;
      try {
        const result = ScheduleHistoryPageSchema.parse(await api.onlineScheduling({ operation: 'history', context, id: row.id, limit: 25, ...paging }));
        if(result.scheduleId!==row.id||result.workspaceId!==context.scope.workspaceId||result.projectId!==context.scope.projectId)throw Error('fixed-input-mismatch');
        if (live()) {
          const prior = store.history;
          store.history = prior && paging.beforeId ? { ...result, items: [...prior.items, ...result.items], missedWindows: prior.missedWindows, nextMissedBeforeId: prior.nextMissedBeforeId } : prior && paging.missedBeforeId ? { ...result, items: prior.items, nextBeforeId: prior.nextBeforeId, missedWindows: [...prior.missedWindows, ...result.missedWindows] } : result;
        }
      }
      catch (error) { if (live()) store.error = error instanceof Error ? error.message : String(error); }
    },
    async loadNotifications(beforeId?: string) {
      const context = store.context && plain(store.context); if (!context) return;
      const token = generation; const intent = ++notificationGeneration;
      store.error = '';
      try {
        const page = NotificationPageSchema.parse(await api.onlineScheduling({ operation: 'notifications', context, limit: 25, ...(beforeId ? { beforeId } : {}) }));
        if (current(token, context) && intent === notificationGeneration) {
          if (beforeId && page.nextBeforeId && BigInt(page.nextBeforeId) >= BigInt(beforeId)) {
            store.error = 'notification-cursor-stalled';
            return false;
          }
          const seen = new Set(beforeId ? store.notifications?.items.map(item => item.id) : []);
          const items = page.items.filter(event => event.workspaceId === context.scope.workspaceId && !seen.has(event.id)).map(event => acknowledgedReads.has(event.id) ? { ...event, read: true } : event);
          store.notifications = { ...page, items: beforeId && store.notifications ? [...store.notifications.items, ...items] : items };
          store.notificationPages = beforeId ? store.notificationPages + 1 : 1;
          return true;
        }
      } catch (error) {
        if (current(token, context) && intent === notificationGeneration) {
          const denied = /forbidden|unauthorized|access[-_]lost|permission|session[-_]expired|\b40[13]\b/i.test(String(error));
          if (denied || !beforeId) { store.notifications = null; store.notificationPages = 0; }
          store.error = denied ? 'notification-access-denied' : 'notification-query-failed';
          return false;
        }
      }
    },
    async markRead(id: string) {
      const context = store.context && plain(store.context); if (!context) return;
      const token = generation;
      try {
        const result = NotificationReadSchema.parse(await api.onlineScheduling({ operation: 'markNotificationRead', context, id }));
        if (current(token, context)) {
          acknowledgedReads.add(result.id);
          if (store.notifications) store.notifications = { ...store.notifications, items: store.notifications.items.map(event => event.id === result.id ? { ...event, read: true } : event) };
        }
      }
      catch (error) { if (current(token, context)) store.error = error instanceof Error ? error.message : String(error); }
    },
    async loadNotificationHistory(paging: { beforeId?: string; sourceBeforeId?: string } = {}) {
      const row = store.selected; const context = store.context && plain(store.context); if (!row || !context) return;
      const token = generation, selection = selectionGeneration;
      const live = () => current(token, context) && selection === selectionGeneration && store.selected?.id === row.id;
      try {
        const page = NotificationHistoryPageSchema.parse(await api.onlineScheduling({ operation: 'notificationHistory', context, id: row.id, limit: 25, ...paging }));
        if (page.scheduleId !== row.id || page.workspaceId !== context.scope.workspaceId || page.projectId !== context.scope.projectId) throw Error("fixed-input-mismatch");
        if (live()) {
          const prior = store.notificationHistory;
          store.notificationHistory = prior && paging.beforeId ? { ...prior, items: [...prior.items, ...page.items], nextBeforeId: page.nextBeforeId, pauseSource: page.pauseSource } : prior && paging.sourceBeforeId ? { ...prior, sources: [...prior.sources, ...page.sources], nextSourceBeforeId: page.nextSourceBeforeId, pauseSource: page.pauseSource } : page;
        }
      }
      catch (error) { if (live()) store.error = error instanceof Error ? error.message : String(error); }
    },
    async preview(rule: ScheduleRule) {
      const context = store.context && plain(store.context); if (!context) return;
      const token = generation; const intent = ++previewGeneration; store.previewResult = null; store.error = '';
      try { const result = SchedulePreviewSchema.parse(await api.onlineScheduling({ operation: 'preview', context, input: { rule: plain(rule), afterUtc: new Date().toISOString() } })); if (current(token, context) && intent === previewGeneration) store.previewResult = result; }
      catch (error) { if (current(token, context) && intent === previewGeneration) store.error = error instanceof Error ? error.message : String(error); }
    },
    async update(patch: Omit<ScheduleUpdate, 'expectedVersion'>, commitForm = false) {
      if (commitForm && store.requiresPreview) return;
      const context = store.context && plain(store.context); const row = store.selected; if (!context || !row) return;
      const token = generation; if (!current(token, context)) return;
      if (!store.options?.canManageSchedules) { store.error = 'schedule-permission-denied'; return; }
      const operation = beginMutation(context); if (!operation) return;
      const draftKey = JSON.stringify([context, row.id]);
      const submitted = editorDrafts.get(draftKey);
      if (patch.refreshExecution && patch.execution && patch.execution === store.refreshCandidate?.preparation.execution &&
          submitted?.version === row.version && submitted.values.useProjectAttachments === true) {
        operation.defaultsDraft = draftKey;
      }
      store.error = '';
      try {
        const result = ScheduleViewSchema.parse(await api.onlineScheduling({ operation: 'update', context, id: row.id, input: { ...plain(patch), expectedVersion: row.version } }));
        if (!mutationCurrent(context, operation)) return;
        if (result.id !== row.id || result.workspaceId !== context.scope.workspaceId || result.projectId !== context.scope.projectId) throw Error('fixed-input-mismatch');
        const draft = editorDrafts.get(draftKey);
        if (commitForm) store.discardEditorDraft(context, row.id);
        else if (draft && draft.version === row.version) {
          // Refresh commits this attachment source only. Rebase unrelated edits onto the returned snapshot.
          const consumed = operation.defaultsDraft === draftKey;
          if (consumed && draft.defaultsOnly) store.discardEditorDraft(context, row.id);
          else {
            const values = consumed ? { ...draft.values, useProjectAttachments: false } : draft.values;
            editorDrafts.set(draftKey, { ...draft, values, version: result.version, rebase: true });
          }
        }
        if (key(context) === key(store.context) && store.visible && store.selected?.id === row.id && store.selected.version === row.version) { listSequence++; store.selected = result; store.items = store.items.map(item => item.id === result.id ? result : item); store.refreshCandidate = null; }
      } catch (error) { if (current(token, context)) store.error = error instanceof Error ? error.message : String(error); }
      finally { finishMutation(context, operation); }
    },
    async reviewSaved() {
      const row = store.selected, context = store.context && plain(store.context), token = generation;
      if (!context || !row || !current(token, context) || !store.options?.canManageSchedules ||
          row.workspaceId !== context.scope.workspaceId || row.projectId !== context.scope.projectId) throw Error('schedule-permission-denied');
      const summary = OnlineScheduleReviewSchema.parse(await api.onlineScheduling({ operation: 'review', context, id: row.id, expectedVersion: row.version }));
      if (!current(token, context) || !store.options?.canManageSchedules || store.selected !== row ||
          summary.id !== row.id || summary.version !== row.version || summary.snapshotId !== row.execution.snapshotId ||
          summary.snapshotVersion !== row.snapshotVersion || summary.manifestHash !== row.manifestHash) throw Error('fixed-input-mismatch');
      return summary;
    },
    async prepareRefresh(input: OnlineSchedulePreparationInput) {
      const row = store.selected; const context = store.context && plain(store.context); if (!row || !context) return;
      const token = generation; const intent = ++refreshGeneration; store.refreshCandidate = null; store.error = '';
      if (!store.options?.canManageSchedules) { store.error = 'schedule-permission-denied'; return; }
      try {
        const { context: _, ...preparation } = input;
        const result = OnlineSchedulePreparationSchema.parse(await api.onlineScheduling({ operation: 'prepare', context, input: { ...plain(preparation), previous: { execution: row.execution, snapshotVersion: row.snapshotVersion, manifestHash: row.manifestHash } } }));
        if (current(token, context) && intent === refreshGeneration && store.selected?.id === row.id && store.selected.version === row.version) store.refreshCandidate = { preparation: result, id: row.id, version: row.version };
      } catch (error) { if (current(token, context) && intent === refreshGeneration) store.error = error instanceof Error ? error.message : String(error); }
    },
    async confirmRefresh() {
      const candidate = store.refreshCandidate; if (!candidate || candidate.id !== store.selected?.id || candidate.version !== store.selected.version) return;
      await store.update({ execution: candidate.preparation.execution, refreshExecution: true, enabled: false });
    },
    async create(input: Omit<ScheduleSave, 'execution'>, preparation: OnlineSchedulePreparationInput,
      review?: (materials: ScheduleSave['execution']['materials']) => boolean) {
      if (store.requiresPreview) return;
      const context = plain(preparation.context); const token = generation;
      if (!current(token, context)) return;
      if (!store.options?.canManageSchedules) { store.error = 'schedule-permission-denied'; return; }
      const operation = beginMutation(context); if (!operation) return;
      store.error = '';
      try {
        const { context: _, ...prepareInput } = preparation;
        const prepared = OnlineSchedulePreparationSchema.parse(await api.onlineScheduling({ operation: 'prepare', context, input: prepareInput }));
        if (!current(token, context) || !mutationCurrent(context, operation)) return;
        if (!store.options?.canManageSchedules || (review ? !review(prepared.execution.materials) : prepared.execution.materials.attachments.length > 0)) return;
        const result = ScheduleViewSchema.parse(await api.onlineScheduling({ operation: 'save', context, input: { ...input, execution: prepared.execution } }));
        if (!mutationCurrent(context, operation)) return;
        store.discardEditorDraft(context, '');
        if (key(context) === key(store.context) && store.visible) { listSequence++; store.items = [result, ...store.items]; if (!store.selected) store.selected = result; }
      } catch (error) { if (current(token, context)) store.error = error instanceof Error ? error.message : String(error); }
      finally { finishMutation(context, operation); }
    },
  });
  function detachDefaults(context: OnlineExecutionContext, draftKey: string) {
    const operation = mutations.get(key(context));
    if (operation?.defaultsDraft === draftKey) delete operation.defaultsDraft;
  }
  function beginMutation(context: OnlineExecutionContext) { const id = key(context); if (mutations.has(id)) return null; const operation: Mutation = {}; mutations.set(id, operation); if (key(store.context) === id) store.busy = true; return operation; }
  function mutationCurrent(context: OnlineExecutionContext, operation: object) { return mutations.get(key(context)) === operation; }
  function finishMutation(context: OnlineExecutionContext, operation: object) { if (mutationCurrent(context, operation)) mutations.delete(key(context)); if (key(context) === key(store.context)) store.busy = mutations.has(key(context)); }
  function owns(row: ScheduleEditorDraft, owner: ProjectOwner) {
    return row.context.serverId === owner.baseUrl?.replace(/\/$/, '') + '/api/v1' && row.context.ownerId === owner.ownerId
      && row.context.scope.workspaceId === owner.workspaceId && row.context.scope.projectId === owner.projectId;
  }
  return store;
}
export type OnlineSchedulesStore = ReturnType<typeof createOnlineSchedulesStore>;
