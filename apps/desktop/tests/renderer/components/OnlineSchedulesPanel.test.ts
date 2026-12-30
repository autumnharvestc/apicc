// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { computed } from 'vue';
import { newWorkbenchPosition, workbenchPositionKey } from '../../../src/renderer/src/stores/workbenchPosition.js';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { ContractWorkspaceSchema } from '@apitern/core/schema';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import { createOnlineStore } from '../../../src/renderer/src/stores/online.js';
import { createOnlineProjectAdapter } from '../../../src/renderer/src/stores/onlineProjectAdapter.js';
import OnlineProjectAssets from '../../../src/renderer/src/components/online/OnlineProjectAssets.vue';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import type { ApiccApi } from '../../../src/shared/types.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scheduleOptions, schedulePreparation, scheduleView, scheduleAgents, workflowId } from '../../helpers/scheduling.js';
import { OnlineJobSchema } from '../../../src/shared/online/execution.js';
import { ProjectExecutionAgentsSchema } from '@apitern/execution/contract';

enableAutoUnmount(afterEach);
function projectFixture(saved: boolean | ReturnType<typeof scheduleView> = false, updateFailure: boolean | string = false, notificationCapture = 'history', historyCapture = 'history',
  navigation?: { position: ReturnType<typeof newWorkbenchPosition>; other: ReturnType<typeof scheduleView> }, attach = false) {
  const calls: Array<Record<string, any>> = [];
  const executionCalls: Array<Record<string, any>> = [];
  let statusGate: Promise<void> | undefined; let mismatchJob = false;
  let listNext: string | null = null;
  let historyPaging = false; let options = scheduleOptions(); let savedRow = typeof saved === 'boolean' ? scheduleView() : saved;
  let detailGate: Promise<void> | undefined;
  let updateGate: Promise<void> | undefined;
  let previewGate: Promise<void> | undefined; let prepareGate: Promise<void> | undefined;
  let previewNotices = ['schedule-min-interval']; let dstGapHistory = false;
  let twoReports = false;
  let reportIO: ((stage: 'originalJob' | 'status' | 'report', jobId: string) => Promise<void>) | undefined;
  const api = { assertionOperators: async () => [], onlineExecution: async (input: Record<string, any>) => {
    executionCalls.push(input);
    if (input.operation === 'list') return [];
    if (input.operation === 'status') { if (statusGate) await statusGate; await reportIO?.('status', input.runId); if (input.location.agentId !== '5') throw Error('online-project-scope-mismatch'); return OnlineJobSchema.parse({ jobId: mismatchJob ? '999' : input.runId, executionId: input.runId === '88' ? '89' : '79', agentId: '5', state: 'ended', cancelState: 'none', executionReleased: true, reportState: 'archived', task: { protocolVersion: 1, jobId: mismatchJob ? '999' : input.runId, executionId: input.runId === '88' ? '89' : '79', scope: { workspaceId: '11', groupId: '22', projectId: '33' }, submittedByUserId: '7', contractProjectId: '00000000-0000-4000-8000-000000000018', snapshotId: '66', manifestHash: 'a'.repeat(64), target: { kind: 'workflow', workflowId }, policyVersion: '0', requiredCoreBuildId: 'b'.repeat(64), scriptPlanDigest: 'c'.repeat(64), executionProfile: 'no-script', runtimeCompatibilityId: 'compatible', dispatchKind: 'dedicated-task', requiredCapabilities: ['task:workflow'] } }); }
    if (input.operation === 'report') { await reportIO?.('report', input.runId); return { executionId: input.runId === '88' ? '89' : '79', verdict: input.runId === '88' ? 'passed' : 'failed', executionFact: 'started' }; }
    throw Error('unexpected-execution-operation');
  }, onlineScheduling: async (input: Record<string, any>) => {
    calls.push(input);
    if (input.operation === 'originalJob') { await reportIO?.('originalJob', input.jobId); return { jobId: input.jobId, executionId: input.executionId, agentId: '5' }; }
    if (input.operation === 'options') return options;
    if (input.operation === 'list') return { items: saved && !input.beforeId ? [savedRow, ...(navigation ? [navigation.other] : [])] : [], nextBeforeId: input.beforeId ? null : listNext };
    if (input.operation === 'remove') return null;
    if (input.operation === 'notifications') return { items: [], nextBeforeId: null };
    if (input.operation === 'materialOptions') return { credentialValidation: 'metadata-only', credentials: [{ refId: 'api-token', version: '2', status: 'registered' }], attachments: [] };
    if (input.operation === 'detail') {
      if (navigation && input.id === navigation.other.id) return navigation.other;
      if (detailGate) await detailGate;
      return savedRow;
    }
    if (input.operation === 'review') {
      const env = savedRow.execution.environmentId;
      return { id: savedRow.id, version: savedRow.version, snapshotId: savedRow.execution.snapshotId, snapshotVersion: savedRow.snapshotVersion,
        manifestHash: savedRow.manifestHash, targetName: 'Workflow A', environment: env ? { id: env, name: 'Environment A' } : null,
        destinations: [{ source: env ? 'environment' : 'request', collectionId: project.collections[0]!.id, origin: 'https://old.example' }] };
    }
    if (input.operation === 'history') {
      const page = JSON.parse(readFileSync(resolve('../../server/src/test/resources/scheduling/' + historyCapture + '.json'), 'utf8'));
      if (dstGapHistory) page.missedWindows[0].reasonCode = 'dst-gap-skipped';
      if (twoReports) page.items = [...page.items, { ...page.items[0], id: '49', jobId: '88', executionId: '89' }];
      if (historyPaging) { page.nextBeforeId = input.beforeId ? null : '44'; page.nextMissedBeforeId = input.missedBeforeId ? null : '55'; if (input.beforeId) page.items = []; if (input.missedBeforeId) page.missedWindows = []; }
      return { ...page, workspaceId: '11', projectId: '33', scheduleId: input.id, items: page.items.map((row: any) => ({ ...row, workspaceId: '11', projectId: '33', scheduleId: input.id, materials: { ...row.materials, projectId: '33' } })) };
    }
    if (input.operation === 'notificationHistory') {
      const capture = notificationCapture === 'paging' || notificationCapture === 'not-ready' || notificationCapture === 'not-observed' ? 'history' : notificationCapture;
      const page = { ...JSON.parse(readFileSync(resolve('../../server/src/test/resources/notifications/' + capture + '.json'), 'utf8')), workspaceId: '11', projectId: '33', scheduleId: scheduleView().id };
      if (notificationCapture === 'paging') { page.nextBeforeId = input.beforeId ? null : '44'; page.nextSourceBeforeId = input.sourceBeforeId ? null : '55'; if (input.beforeId) page.items = []; if (input.sourceBeforeId) page.sources = []; }
      if (notificationCapture === 'not-ready' || notificationCapture === 'not-observed') { page.items = []; page.sources = [{ sourceId: 'occurrence/3', sourceVersion: '1', observationState: notificationCapture, eventId: null, inApp: null }]; }
      return page;
    }
    if (input.operation === 'prepare') {
      if (prepareGate) await prepareGate;
      const prepared = schedulePreparation();
      const selected = input.input.materials.attachmentPaths?.["case.csv"];
      if (selected) prepared.execution.materials = { ...prepared.execution.materials, attachmentPaths:{"case.csv":selected}, attachments:[selected] };
      return { ...prepared, execution: { ...prepared.execution, target: input.input.target } };
    }
    if (input.operation === 'save') { saved = true; return savedRow = { ...scheduleView(), ...input.input }; }
    if (input.operation === 'update' && updateGate) await updateGate;
    if (input.operation === 'update') { if (updateFailure) throw Error(typeof updateFailure === 'string' ? updateFailure : 'version_conflict'); const patch = input.input; const row = savedRow; return savedRow = { ...row, name: patch.name ?? row.name, rule: patch.rule ?? row.rule, policies: patch.policies ?? row.policies, notifications: patch.notifications ?? row.notifications, execution: patch.execution ?? row.execution, enabled: patch.enabled ?? row.enabled, version: '9007199254740996' }; }
    if (input.operation === 'preview') { if (previewGate) await previewGate; return { candidates: [{ plannedAtUtc: '2035-01-01T00:00:00.123456789Z', localTime: '2035-01-01T08:00:00.123456789', offset: '+08:00' }], notices: previewNotices, limits: { minIntervalMs: 60000 } }; }
    throw Error('unexpected scheduling operation');
  } } as unknown as ApiccApi;
  const online = createOnlineStore({ api });
  const execution = online.execution;
  const context = { serverId: 'https://control.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: '00000000-0000-4000-8000-000000000091', name: 'Saved workflow', status: 'enabled', nodes: [{ id: 'noop', kind: 'noop' }], edges: [] }];
  execution.activate(context); execution.setVisible(true); execution.project = project; execution.saved = JSON.stringify(project);
  execution.view = { project, problems: [], assets: { ...context.scope, format: 'contract-files-v1', contractProjectId: project.id, version: '1', manifestHash: 'a'.repeat(64), files: [] } };
  execution.agents = scheduleAgents();
  const adapter = createOnlineProjectAdapter(execution, api, () => false, () => true);
  const { i18n } = createI18nInstance(); i18n.global.locale.value = 'zh-CN';
  const view = mount(OnlineProjectAssets, { props: { online, adapter, localProjects: [], view: 'run' },
    ...(navigation || attach ? { attachTo: document.body } : {}),
    global: { plugins: [i18n], ...(navigation ? { provide: { [workbenchPositionKey]: computed(() => navigation.position) } } : {}) } });
  function managePermission(value: boolean) { options = { ...options, canManageSchedules: value }; }
  function savedInputs(inputs: Record<string, string>) { savedRow = { ...savedRow, execution: { ...savedRow.execution, target: { kind: 'workflow', workflowId, inputs } } }; }
  function delayUpdate(promise: Promise<void>) { updateGate = promise; }
  return { online, execution, context, project, i18n, view, calls, executionCalls, managePermission, savedInputs, delayUpdate, twoReports() { twoReports = true; }, reportIO(handler: NonNullable<typeof reportIO>) { reportIO = handler; }, notices(values: string[]) { previewNotices = values; }, dstGapHistory() { dstGapHistory = true; }, delayStatus(promise: Promise<void>) { statusGate = promise; }, delayDetail(promise: Promise<void>) { detailGate = promise; }, delayPreview(promise: Promise<void>) { previewGate = promise; }, delayPrepare(promise: Promise<void>) { prepareGate = promise; }, mismatchJob() { mismatchJob = true; }, listNext(id: string) { listNext = id; }, historyPaging() { historyPaging = true; }, customPolicy() { options = { ...scheduleOptions(), policy: { ...scheduleOptions().policy, queueTimeoutMs: 12345, maxQueueTimeoutMs: 20000, minIntervalMs: 65000 }, sources: { queueTimeoutMs: 'project', minIntervalMs: 'workspace', maxQueueTimeoutMs: 'workspace' } }; } };
}
async function openSchedules(f: ReturnType<typeof projectFixture>) { await f.view.findAll('nav.run-tabs button').find(b => b.text() === '定时任务')!.trigger('click'); await flushPromises(); }
async function inspectSaved(f: ReturnType<typeof projectFixture>) { await openSchedules(f); await f.view.get('[data-testid="schedule-open"]').trigger('click'); await flushPromises(); }

it('restores same-pane schedule details, nested history and focus while ignoring a later stale read', async () => {
  const a = { ...scheduleView(), name: 'Plan A' }, b = { ...scheduleView(), name: 'Plan B', id: '9' };
  const position = newWorkbenchPosition();
  const f = projectFixture(a, false, 'history', 'job-history', { position, other: b });
  let release!: () => void;
  try {
    await inspectSaved(f);
    await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    const history = f.view.get('[data-testid="schedule-history"]');
    (history.element as HTMLElement).scrollTop = 77;
    (history.element as HTMLElement).scrollLeft = 111;
    await history.trigger('scroll');
    const saved = { ...position.scheduleHistory! };
    const chooseB = async () => { await f.view.findAll('[data-testid="schedule-open"]')[1]!.trigger("click"); await flushPromises(); };
    await chooseB();
    expect(f.online.schedules.selected?.id).toBe(b.id);
    const restoreA = async () => {
      f.online.schedules.navigationIntent++;
      position.scheduleId = a.id; position.scheduleHistory = saved; position.scheduleRestore++;
      await flushPromises();
    };
    await restoreA();
    expect(f.view.get('.plan-heading h2').text()).toBe(a.name);
    expect(f.view.get('.plan-row[aria-current="true"]').text()).toContain(a.name);
    expect(f.online.schedules.history?.scheduleId).toBe(a.id);
    expect(document.activeElement).toBe(f.view.get('[data-testid="schedule-history"]').element);
    expect(document.activeElement?.scrollTop).toBe(77);
    expect(document.activeElement?.scrollLeft).toBe(111);
    await chooseB();
    f.delayDetail(new Promise<void>(resolve => { release = resolve; }));
    await restoreA();
    expect(f.online.schedules.selected).toBeNull();
    await chooseB();
    release(); await flushPromises();
    expect(f.view.get('.plan-heading h2').text()).toBe(b.name);
    expect(f.online.schedules.history).toBeNull();
    expect(f.calls.some(input => ['save','update','remove'].includes(input.operation))).toBe(false);
  } finally { release?.(); f.execution.setVisible(false); }
});

it('focuses the exact occurrence when returning from its report without reopening the job', async () => {
  const position = newWorkbenchPosition();
  const f = projectFixture(true, false, 'history', 'job-history', { position, other: { ...scheduleView(), id: '7' } });
  try {
    f.twoReports();
    await inspectSaved(f);
    await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    await f.view.findAll('[data-testid="schedule-original-report"]')[1]!.trigger('click'); await flushPromises();
    expect(position.scheduleHistory).toMatchObject({ occurrenceId: '49', jobId: '88', executionId: '89' });
    expect(f.execution.report?.executionId).toBe('89');
    await openSchedules(f);
    expect(document.activeElement?.getAttribute('data-occurrence')).toBe('49');
    expect(f.calls.filter(call => call.operation === 'originalJob')).toHaveLength(1);
  } finally { f.execution.setVisible(false); }
});

it('audit repair keeps a new schedule form across records navigation and cancels only that form draft', async () => {
  const f=projectFixture();
  try {
    await openSchedules(f);
    await f.view.get('[data-testid="schedule-name"]').setValue('Unfinished schedule');
    await f.view.get('[data-testid="schedule-zone"]').setValue('Europe/London');
    await f.view.findAll('nav.run-tabs button').find(button=>button.text()==='任务记录')!.trigger('click');await flushPromises();
    await openSchedules(f);
    expect((f.view.get('[data-testid="schedule-name"]').element as HTMLInputElement).value).toBe('Unfinished schedule');
    expect((f.view.get('[data-testid="schedule-zone"]').element as HTMLInputElement).value).toBe('Europe/London');
    await f.view.get('[data-testid="schedule-discard"]').trigger('click');await flushPromises();
    expect((f.view.get('[data-testid="schedule-name"]').element as HTMLInputElement).value).toBe('');
    expect(f.calls.some(call=>['save','update','remove'].includes(call.operation))).toBe(false);
  } finally {f.execution.setVisible(false);}
});

it('audit repair restores unsaved saved-schedule settings across remount and allows explicit cancel', async () => {
  const f=projectFixture(true);
  try {
    await inspectSaved(f);
    await f.view.get('[data-testid="schedule-zone"]').setValue('Europe/London');
    await f.view.findAll('nav.run-tabs button').find(button=>button.text()==='任务记录')!.trigger('click');await flushPromises();
    await openSchedules(f);
    expect((f.view.get('[data-testid="schedule-zone"]').element as HTMLInputElement).value).toBe('Europe/London');
    await f.view.get('[data-testid="schedule-discard"]').trigger('click');await flushPromises();
    expect((f.view.get('[data-testid="schedule-zone"]').element as HTMLInputElement).value).toBe(scheduleView().rule.timeZone);
    expect(f.calls.some(call=>call.operation==='update')).toBe(false);
  } finally {f.execution.setVisible(false);}
});
it("reviews only the fixed dependencies and isolates a one-run attachment during creation and refresh", async () => {
  const f = projectFixture(false, false, 'history', 'history', undefined, true);
  const a = {refId:"default-a",version:"1",hash:"a".repeat(64)};
  const b = {refId:"temporary-b",version:"2",hash:"b".repeat(64)};
  const c = {refId:"new-default-c",version:"3",hash:"c".repeat(64)};
  const metadata = (defaultFile:typeof a) => ({ credentials:[], attachments:[a,b,c].map(row=>({...row,size:1,kind:"file" as const})),
    defaults:{version:"1",attachmentPaths:{"case.csv":defaultFile,"unused.csv":c}} });
  try {
    f.execution.materialMetadata = metadata(a);
    f.execution.bindAttachment("case.csv",b.refId);
    await openSchedules(f);
    await f.view.get('[data-testid="schedule-name"]').setValue("Fixed files");
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:'+workflowId);
    await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    await f.view.get('[data-testid="schedule-save"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==="save")).toHaveLength(0);
    const review = f.view.get('[data-testid="schedule-attachment-review"]');
    expect(review.element.closest('details')?.open).toBe(true);
    expect(review.isVisible()).toBe(true);
    expect(document.activeElement).toBe(review.get('input').element);
    expect(review.text()).toContain("case.csv"); expect(review.text()).toContain("default-a");
    expect(review.text()).not.toMatch(/temporary-b|unused\.csv/);
    await review.get("input").setValue(true);
    await f.view.get('[data-testid="schedule-save"]').trigger('click'); await flushPromises();
    const saved = f.calls.filter(call=>call.operation==="save");
    expect(saved).toHaveLength(1);
    expect(saved[0]!.input.execution.materials.attachmentPaths).toEqual({"case.csv":a});
    f.execution.materialMetadata = metadata(c);
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==="prepare").at(-1)!.input.materials.attachmentPaths["case.csv"]).toEqual(a);
    await f.view.get('[data-testid="schedule-use-defaults"]').setValue(true); await flushPromises();
    expect(f.view.find('[data-testid="schedule-confirm-refresh"]').exists()).toBe(false);
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.view.get('[data-testid="schedule-snapshot-diff"]').text()).toContain("new-default-c");
    expect(f.execution.materials.attachmentPaths["case.csv"]).toEqual(b);
    expect(f.execution.temporaryBindings).toBe(true);
  } finally {f.execution.setVisible(false);}
});
async function prepareAttachmentRefresh(f: ReturnType<typeof projectFixture>) {
  const c = { refId: 'new-default-c', version: '3', hash: 'c'.repeat(64) };
  f.execution.materialMetadata = { credentials: [], attachments: [{ ...c, size: 5, kind: 'file' }],
    defaults: { version: '3', attachmentPaths: { 'case.csv': c } } };
  await inspectSaved(f);
  const defaults = f.view.get<HTMLInputElement>('[data-testid="schedule-use-defaults"]');
  expect(defaults.element.checked).toBe(false);
  await defaults.setValue(true);
  await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click');
  await flushPromises();
  expect(f.view.get('[data-testid="schedule-snapshot-diff"]').text()).toContain(c.refId);
  return { c, defaults, confirm: async () => {
    await f.view.get('[data-testid="schedule-confirm-refresh"]').trigger('click');
    await flushPromises();
  } };
}

it('CO-05 consumes the confirmed project defaults and allows enabling that fixed snapshot', async () => {
  const f = projectFixture(true);
  try {
    const { c, confirm } = await prepareAttachmentRefresh(f);
    await confirm();
    const saved = f.online.schedules.selected!;
    expect(saved.execution.materials.attachmentPaths).toEqual({ 'case.csv': c });
    expect(saved.enabled).toBe(false);
    expect(f.view.get('[data-testid="schedule-attachment-source"]').text()).toContain(c.refId);
    expect(f.view.get<HTMLInputElement>('[data-testid="schedule-use-defaults"]').element.checked).toBe(false);
    expect(f.online.schedules.readEditorDraft(f.context, saved.id)).toBeNull();
    await f.view.get('[data-testid="schedule-preview"]').trigger('click'); await flushPromises();
    const risk = f.view.get<HTMLInputElement>('[data-testid="schedule-risk-confirm"]');
    expect(risk.element.checked).toBe(false);
    expect(risk.element.disabled).toBe(false);
    await risk.setValue(true);
    await f.view.get('[data-testid="schedule-enable"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update').map(c => c.input)).toEqual([
      expect.objectContaining({ refreshExecution: true, enabled: false, execution: saved.execution }),
      { enabled: true, expectedVersion: saved.version },
    ]);
    expect(f.online.schedules.selected?.enabled).toBe(true);
  } finally { f.execution.setVisible(false); }
});

it('CO-05 leaves the project defaults selected for retry when confirmation fails', async () => {
  const f = projectFixture(true, true);
  try {
    const { defaults, confirm } = await prepareAttachmentRefresh(f);
    const previous = f.online.schedules.selected!;
    await confirm();
    expect(f.online.schedules.selected).toBe(previous);
    expect(f.online.schedules.error).toBe('version_conflict');
    expect(defaults.element.checked).toBe(true);
    expect(f.online.schedules.readEditorDraft(f.context, previous.id)?.values.useProjectAttachments).toBe(true);
    expect(f.view.get<HTMLInputElement>('[data-testid="schedule-risk-confirm"]').element.disabled).toBe(true);
  } finally { f.execution.setVisible(false); }
});

it.each(['name-before', 'name-during', 'select-again', 'other-project', 'other-project-clean'] as const)(
  'CO-05 keeps edits made around a delayed refresh (%s)', async scenario => {
    const f = projectFixture(true);
    let release!: () => void;
    f.delayUpdate(new Promise<void>(resolve => { release = resolve; }));
    try {
      const { c, defaults, confirm } = await prepareAttachmentRefresh(f);
      const store = f.online.schedules, id = store.selected!.id;
      const editName = () => f.view.get('[data-testid="schedule-name"]').setValue('Unrelated edit');
      if (scenario !== 'name-during' && scenario !== 'other-project-clean') await editName();
      await confirm();
      expect(store.busy).toBe(true);
      if (scenario === 'name-during') await editName();
      if (scenario === 'select-again') {
        await defaults.setValue(false);
        await defaults.setValue(true);
      }
      if (scenario === 'other-project' || scenario === 'other-project-clean') {
        const other = { ...f.context, scope: { ...f.context.scope, projectId: '44' } };
        const original = store.readEditorDraft(f.context, id)!;
        store.activate(other);
        store.writeEditorDraft({ ...original, context: other, values: { ...original.values, name: 'Other project' } }, true);
        const untouched = store.readEditorDraft(other, id);
        expect(untouched?.values).toMatchObject({ useProjectAttachments: true, name: 'Other project' });
        release(); await flushPromises();
        expect(store.context).toEqual(other);
        expect(store.selected).toBeNull();
        expect(store.readEditorDraft(other, id)).toEqual(untouched);
        if (scenario === 'other-project-clean') expect(store.readEditorDraft(f.context, id)).toBeNull();
        else expect(store.readEditorDraft(f.context, id)?.values).toMatchObject({ useProjectAttachments: false, name: 'Unrelated edit' });
        return;
      }
      release(); await flushPromises();
      expect(store.selected?.execution.materials.attachmentPaths).toEqual({ 'case.csv': c });
      expect(store.selected?.name).not.toBe('Unrelated edit');
      expect(f.view.get<HTMLInputElement>('[data-testid="schedule-name"]').element.value).toBe('Unrelated edit');
      expect(store.readEditorDraft(f.context, id)?.values).toMatchObject({ name: 'Unrelated edit', useProjectAttachments: scenario === 'select-again' });
      expect(f.view.get<HTMLInputElement>('[data-testid="schedule-risk-confirm"]').element.disabled).toBe(true);
      expect(f.view.get<HTMLButtonElement>('[data-testid="schedule-update"]').element.disabled).toBe(scenario === 'select-again');
    } finally { release(); f.execution.setVisible(false); }
  });

it('audit repair keeps an in-flight new schedule submission owned while its form is remounted', async () => {
  const f=projectFixture();let finish!:()=>void;const pending=new Promise<void>(done=>{finish=done;});f.delayPrepare(pending);
  try {
    await openSchedules(f);
    await f.view.get('[data-testid="schedule-name"]').setValue('Submitting schedule');
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:'+workflowId);
    await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    await f.view.get('[data-testid="schedule-save"]').trigger('click');await flushPromises();
    expect(f.online.schedules.busy).toBe(true);
    await f.view.findAll('nav.run-tabs button').find(button=>button.text()==='任务记录')!.trigger('click');await flushPromises();
    await openSchedules(f);
    expect(f.online.schedules.busy).toBe(true);
    expect(f.view.get('[data-testid="schedule-save"]').attributes('disabled')).toBeDefined();
    finish();await flushPromises();
    expect(f.calls.filter(call=>call.operation==='save')).toHaveLength(1);
    expect(f.online.schedules.selected?.name).toBe('Submitting schedule');
  } finally {finish();f.execution.setVisible(false);}
});

it('audit repair preserves unfinished workflow JSON across schedule navigation without treating it as a value', async () => {
  const f = projectFixture();
  f.project.workflows = [{ id: workflowId, name: 'Inputs', status: 'enabled', executionVersion: 2, inputs: { tenant: { required: true } }, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, nodes: [{ id: 'noop', kind: 'noop' }], edges: [] }];
  f.execution.saved = JSON.stringify(f.project);
  try {
    await openSchedules(f);
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + workflowId);
    await f.view.get('.run-inputs input').setValue('{unfinished');
    await f.view.findAll('nav.run-tabs button').find(button => button.text() === '任务记录')!.trigger('click'); await flushPromises();
    await openSchedules(f);
    expect((f.view.get('.run-inputs input').element as HTMLInputElement).value).toBe('{unfinished');
    expect(f.view.get('.run-inputs input').attributes('aria-invalid')).toBe('true');
    expect(f.view.get('[data-testid="schedule-save"]').attributes('disabled')).toBeDefined();
    expect(f.calls.some(call => ['save', 'prepare', 'update'].includes(call.operation))).toBe(false);
  } finally { f.execution.setVisible(false); }
});

it.each(['pause', 'refresh'] as const)('audit review retains unrelated schedule settings after a %s receipt', async mode => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f);
    await f.view.get('[data-testid="schedule-name"]').setValue('My unfinished name');
    if (mode === 'pause') await f.online.schedules.update({ enabled: false });
    else await f.online.schedules.update({ execution: f.online.schedules.selected!.execution, refreshExecution: true });
    await flushPromises();
    expect((f.view.get('[data-testid="schedule-name"]').element as HTMLInputElement).value).toBe('My unfinished name');
    expect(f.online.schedules.readEditorDraft(f.context, f.online.schedules.selected!.id)?.values.name).toBe('My unfinished name');
    await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises();
    expect(f.online.schedules.selected?.name).toBe('My unfinished name');
  } finally { f.execution.setVisible(false); }
});

it('shows an explicit empty result when server preview has no future trigger', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f);
    await f.view.get('[data-testid="schedule-preview"]').trigger('click'); await flushPromises();
    f.online.schedules.previewResult = { ...f.online.schedules.previewResult!, candidates: [], notices: [] };
    await flushPromises();
    expect(f.view.get('[data-testid="schedule-preview-results"]').text()).toContain('没有后续触发时间');
    expect(f.view.get('[data-testid="schedule-risk-confirm"]').attributes('disabled')).toBeDefined();
    expect(f.view.get('.risk').text()).toContain('未来');
    f.i18n.global.locale.value = 'en'; await flushPromises();
    expect(f.view.get('[data-testid="schedule-preview-results"]').text()).toContain('No future trigger times');
    expect(f.view.get('[data-testid="schedule-update"]').text()).toBe('Save');
  } finally { f.execution.setVisible(false); }
});

it.each([['passed','通过','Passed'],['failed','失败','Failed']] as const)('shows actual original-job %s in the history verdict cell in both languages',async(verdict,zh,en)=>{
  const f=projectFixture(true,false,'history','job-history');
  try{
    await inspectSaved(f);await f.view.get('[data-testid="schedule-history-open"]').trigger('click');await flushPromises();
    const page=f.online.schedules.history!;f.online.schedules.history={...page,items:page.items.map(row=>({...row,execution:{...row.execution,state:'ended',verdict}}))};await flushPromises();
    expect(f.view.get('[data-testid="schedule-history"] tbody tr').findAll('td')[4]!.text()).toBe(zh);
    f.i18n.global.locale.value='en';await flushPromises();expect(f.view.get('[data-testid="schedule-history"] tbody tr').findAll('td')[4]!.text()).toBe(en);
  }finally{f.execution.setVisible(false);}
});

it.each([
  ['network-error','通知网络连接失败','Notification network connection failed'],['timeout','通知请求总时限已过','Notification request deadline exceeded'],
  ['transport-busy','通知传输容量已满','Notification transport capacity is full'],['http-retryable','通知端点暂时失败（可重试状态）','Notification endpoint temporarily failed (retryable status)'],
  ['http-terminal','通知端点拒绝投递，不再重试','Notification endpoint rejected delivery; no retry'],['response-too-large','通知响应超过读取上限','Notification response exceeded the read limit'],
] as const)('explains actual outbound reason %s in notification history without losing delivery facts',async(reason,zh,en)=>{
  const f=projectFixture(true);
  try{
    await inspectSaved(f);await f.view.get('[data-testid="schedule-notification-history-open"]').trigger('click');await flushPromises();
    const page=f.online.schedules.notificationHistory!;f.online.schedules.notificationHistory={...page,items:page.items.map(event=>({...event,reasonCodes:[reason],deliveries:event.deliveries.map(d=>({...d,reasonCode:reason,status:302,attempts:1}))}))};await flushPromises();
    const text=()=>f.view.get('[data-testid="schedule-notification-history"] article').text();expect(text()).toContain(zh);expect(text()).not.toContain(reason);expect(text()).toContain('HTTP 302');
    f.i18n.global.locale.value='en';await flushPromises();expect(text()).toContain(en);expect(text()).toContain('HTTP 302');expect(text()).not.toContain(reason);
  }finally{f.execution.setVisible(false);}
});

// A locally scrolling history must remain reachable by keyboard, not require
// horizontal scrolling of the entire plan editor. Native geometry is checked too.
it('exposes the occurrence table as a labelled keyboard-reachable local scrolling region', async () => {
  const f = projectFixture(true, false, 'history', 'job-history');
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    const region = f.view.find('[role="region"][aria-label="触发历史"]');
    expect(region.exists()).toBe(true);
    expect((region.element as HTMLElement).tabIndex).toBe(0);
    expect(region.findAll('thead th')).toHaveLength(8);
    expect(region.get('[data-testid="schedule-original-report"]').text()).toBe('查看任务报告');
    f.i18n.global.locale.value = 'en'; await flushPromises();
    expect(f.view.find('[role="region"][aria-label="Occurrence history"]').exists()).toBe(true);
  } finally { f.execution.setVisible(false); }
});

it.each([
  ['intent_source_conflict', '任务来源冲突', 'Job source conflict'], ['credential_unavailable', '凭据不可用', 'Credential unavailable'],
  ['snapshot_version_conflict', '快照版本冲突', 'Snapshot version conflict'],
  ['execution-passed', '执行通过', 'Execution passed'], ['execution-failed', '执行失败', 'Execution failed'],
  ['execution-abnormal', '执行异常', 'Execution abnormal'], ['schedule-skipped', '计划触发已跳过', 'Scheduled trigger skipped'],
  ['schedule-rejected', '计划触发已拒绝', 'Scheduled trigger rejected'], ['schedule-cancelled', '计划触发已取消', 'Scheduled trigger cancelled'],
  ['schedule-deleted', '计划已删除', 'Schedule deleted'],
] as const)('localizes known notification history reason %s in both languages', async (reason, zh, en) => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-notification-history-open"]').trigger('click'); await flushPromises();
    const page = f.online.schedules.notificationHistory!;
    f.online.schedules.notificationHistory = { ...page, items: page.items.map(event => ({ ...event, reasonCodes: [reason] })) }; await flushPromises();
    expect(f.view.get('[data-testid="schedule-notification-history"] article').text()).toContain(zh);
    expect(f.view.get('[data-testid="schedule-notification-history"] article').text()).not.toContain(reason);
    f.i18n.global.locale.value = 'en'; await flushPromises();
    expect(f.view.get('[data-testid="schedule-notification-history"] article').text()).toContain(en);
  } finally { f.execution.setVisible(false); }
});

it('round1 originalJob report still opens agent A history after the saved plan changes to agent B', async () => {
  const f = projectFixture(true, false, 'history', 'job-history');
  try {
    await inspectSaved(f);
    const row = f.online.schedules.selected!;
    f.online.schedules.selected = { ...row, execution: { ...row.execution, agentId: '6' } };
    await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    expect(f.view.find('[data-testid="online-execution-report"]').exists()).toBe(true);
    expect(f.execution.report).toMatchObject({ executionId: '79', verdict: 'failed' });
    expect(f.executionCalls.filter(input => input.operation === 'status' || input.operation === 'report').map(input => input.location)).toEqual([{ kind: 'agent', agentId: '5' }, { kind: 'agent', agentId: '5' }]);
    expect(f.calls.filter(input => input.operation === 'prepare' || input.operation === 'save')).toEqual([]);
  } finally { f.execution.setVisible(false); }
});

// Producer ScheduleRuleCalculator returns these notices; the user must not interpret internal codes.
it.each(['originalJob', 'status', 'report'] as const)('round1 report intent keeps B when A has a late %s success or failure', async stage => {
  for (const failure of [false, true]) {
    const f = projectFixture(true, false, 'history', 'job-history'); f.twoReports(); let release!: () => void;
    const old = new Promise<void>(done => { release = done; });
    f.reportIO(async (current, jobId) => { if (current === stage && jobId === '78') { await old; if (failure) throw Error('obsolete-report-error'); } });
    try {
      await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
      await f.view.findAll('[data-testid="schedule-original-report"]')[0]!.trigger('click'); await flushPromises();
      await f.view.findAll('[data-testid="schedule-original-report"]')[1]!.trigger('click'); await flushPromises();
      expect(f.execution.report).toMatchObject({ executionId: '89', verdict: 'passed' });
      release(); await flushPromises();
      expect.soft(f.execution.report).toMatchObject({ executionId: '89', verdict: 'passed' });
      expect.soft(f.execution.selectedJobId).toBe('88');
      expect(f.execution.error).toBe('');
      expect(f.view.get('[data-testid="online-execution-report"]').text()).toContain('通过');
    } finally { release(); f.execution.setVisible(false); }
  }
});

it.each([
  ['originalJob', 'new'], ['status', 'new'], ['report', 'new'],
  ['originalJob', 'select'], ['status', 'select'], ['report', 'select'],
  ['originalJob', 'hidden'], ['status', 'hidden'], ['report', 'hidden'],
  ['originalJob', 'pane'], ['status', 'pane'], ['report', 'pane'],
  ['originalJob', 'unmount'], ['status', 'unmount'], ['report', 'unmount'],
] as const)('round1 report intent discards a pending %s after %s', async (stage, lifecycle) => {
  const f = projectFixture(true, false, 'history', 'job-history'); let release!: () => void;
  const old = new Promise<void>(done => { release = done; });
  f.reportIO(async current => { if (current === stage) await old; });
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    if (lifecycle === 'new') await f.view.findAll('button').find(button => button.text() === '新建计划')!.trigger('click');
    if (lifecycle === 'select') await f.online.schedules.inspect('9007199254740994');
    if (lifecycle === 'hidden') f.execution.setVisible(false);
    if (lifecycle === 'pane') await f.view.findAll('nav.run-tabs button').find(button => button.text() === '通知')!.trigger('click');
    if (lifecycle === 'unmount') f.view.unmount();
    await flushPromises(); release(); await flushPromises();
    expect(f.execution.report).toBeNull(); expect(f.execution.error).toBe('');
    if (stage !== 'report') expect(f.executionCalls.filter(input => input.operation === 'report')).toEqual([]);
  } finally { release(); f.execution.setVisible(false); }
});

it.each([
  ['dst-gap-skipped', '因夏令时跳变不存在的本地时刻已跳过', 'Nonexistent local times in the daylight-saving gap were skipped.'],
  ['dst-overlap-first', '夏令时重复的本地时刻仅触发第一次', 'Repeated local times in the daylight-saving overlap trigger only the first occurrence.'],
  ['dst-overlap-both', '夏令时重复的本地时刻将分别触发两次', 'Repeated local times in the daylight-saving overlap trigger both occurrences.'],
])('round1 DST preview explains %s in both languages', async (notice, zh, en) => {
  const f = projectFixture(); f.notices([notice]);
  try {
    await openSchedules(f); await f.view.get('[data-testid="schedule-preview"]').trigger('click'); await flushPromises();
    expect(f.view.text()).toContain(zh); expect(f.view.text()).not.toContain(notice);
    f.i18n.global.locale.value = 'en'; await flushPromises();
    expect(f.view.text()).toContain(en); expect(f.view.text()).not.toContain(notice);
  } finally { f.execution.setVisible(false); }
});
it('round1 DST gap missed-window reason is readable in both languages', async () => {
  const f = projectFixture(true); f.dstGapHistory();
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    const history = f.view.get('[data-testid="schedule-history"]');
    expect(history.text()).toContain('因夏令时跳变不存在的本地时刻已跳过'); expect(history.text()).not.toContain('dst-gap-skipped');
    f.i18n.global.locale.value = 'en'; await flushPromises();
    expect(history.text()).toContain('Nonexistent local times in the daylight-saving gap were skipped.');
  } finally { f.execution.setVisible(false); }
});

// Break caught: schedules are absent from the actual project navigation.
it('offers the schedules business page inside the saved online project', async () => {
  const f = projectFixture();
  try {
    expect(f.view.get('nav.run-tabs').text()).toContain('定时任务');
    await f.view.findAll('nav.run-tabs button').find(b => b.text() === '定时任务')!.trigger('click');
    await flushPromises();
    expect(f.view.text()).toContain('首次保存为暂停状态');
  } finally { f.execution.setVisible(false); }
});

it('opens a saved schedule with its fixed identity and readable snapshot summary without preparing it', async () => {
  const f = projectFixture(true);
  try {
    await openSchedules(f);
    expect(f.view.get('[data-testid="schedule-open"]').text()).toContain('每日回归');
    await f.view.get('[data-testid="schedule-open"]').trigger('click'); await flushPromises();
    expect(f.view.text()).toContain('快照版本'); expect(f.view.text()).toContain('9007199254740995');
    expect(f.view.get('[data-testid="schedule-fingerprint"]').attributes('title')).toBe('a'.repeat(64));
    expect(f.view.get('[data-testid="schedule-fingerprint"]').text().length).toBeLessThan(30);
    expect(f.calls.filter(c => c.operation === 'prepare' || c.operation === 'save')).toEqual([]);
    expect(f.view.find('pre').exists()).toBe(false);
  } finally { f.execution.setVisible(false); }
});

it('A02-7 requires updated permissions and a fresh preview for a retained rule after sign-in', async () => {
  const f = projectFixture();
  try {
    await openSchedules(f);
    await f.view.get('[data-testid="schedule-name"]').setValue('Keep this schedule');
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + workflowId);
    await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    await f.view.get('[data-testid="schedule-preview"]').trigger('click'); await flushPromises();
    expect(f.online.schedules.previewResult).not.toBeNull();
    const context = f.online.schedules.context!;
    f.online.schedules.invalidateSession(context.serverId, context.ownerId);
    expect(f.online.schedules.options).toBeNull();
    expect(f.online.schedules.previewResult).toBeNull();
    f.managePermission(false);
    await f.online.schedules.load(context); await flushPromises();
    expect(f.view.find('.plan-form').exists()).toBe(false);
    f.managePermission(true);
    await f.online.schedules.load(context); await flushPromises();
    expect((f.view.get('[data-testid="schedule-name"]').element as HTMLInputElement).value).toBe('Keep this schedule');
    expect(f.view.get('[data-testid="schedule-save"]').attributes('disabled')).toBeDefined();
    await f.view.get('[data-testid="schedule-preview"]').trigger('click'); await flushPromises();
    expect(f.view.get('[data-testid="schedule-save"]').attributes('disabled')).toBeUndefined();
    expect(f.calls.filter(call => call.operation === 'preview')).toHaveLength(2);
    expect(f.calls.filter(call => call.operation === 'save' || call.operation === 'prepare')).toHaveLength(0);
  } finally { f.execution.setVisible(false); }
});
it('offers a permission empty state and rechecks server options before exposing an editable schedule form', async () => {
  const f=projectFixture(); f.managePermission(false);
  try {
    await openSchedules(f);
    expect(f.view.get('[data-testid="schedule-permission-empty"]').text()).toContain('需要项目执行权限');
    expect(f.view.find('.plan-form').exists()).toBe(false);
    f.managePermission(true);
    await f.view.get('[data-testid="schedule-permission-recheck"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==='options')).toHaveLength(2);
    expect(f.view.find('[data-testid="schedule-permission-empty"]').exists()).toBe(false);
    expect(f.view.get('.plan-form').attributes('disabled')).toBeUndefined();
    await f.view.get('[data-testid="schedule-name"]').setValue('After grant');
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:'+workflowId);
    await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    await f.view.get('[data-testid="schedule-save"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==='save')).toHaveLength(1);
  } finally { f.execution.setVisible(false); }
});
it('keeps existing schedule details and original history readable without management permission', async () => {
  const f=projectFixture(true); f.managePermission(false);
  try {
    await openSchedules(f);
    expect(f.view.find('.plan-form').exists()).toBe(false);
    await f.view.get('[data-testid="schedule-open"]').trigger('click'); await flushPromises();
    expect(f.view.find('[data-testid="schedule-permission-empty"]').exists()).toBe(false);
    expect(f.view.get('.plan-form').attributes('disabled')).toBeDefined();
    await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    expect(f.view.find('[data-testid="schedule-history"]').exists()).toBe(true);
    expect(f.calls.some(call=>['save','update','prepare'].includes(call.operation))).toBe(false);
  } finally { f.execution.setVisible(false); }
});
it('keeps an unchanged fixed schedule editable and enabled when its current workflow adds a required input', async () => {
  const f=projectFixture(true);
  f.project.workflows=[{id:workflowId,name:'New definition',status:'enabled',executionVersion:2,inputs:{tenant:{required:true}},outputs:{},limits:{maxConcurrency:4,timeoutMs:300000},nodes:[{id:'noop',kind:'noop'}],edges:[]}];
  f.execution.saved=JSON.stringify(f.project);
  try {
    await inspectSaved(f);
    expect(f.view.get('[data-testid="schedule-update"]').attributes('disabled')).toBeUndefined();
    await f.view.get('[data-testid="schedule-name"]').setValue('Old fixed definition');
    await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==='update').at(-1)!.input).not.toHaveProperty('execution');
    await f.view.get('[data-testid="schedule-risk-confirm"]').setValue(true);
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeUndefined();
    await f.view.get('[data-testid="schedule-enable"]').trigger('click'); await flushPromises();
    expect(f.online.schedules.selected!.execution.target).toEqual({kind:'workflow',workflowId});
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==='prepare')).toHaveLength(0);
    const input=f.view.get('.run-inputs input');
    expect(f.view.get('.run-inputs').text()).toContain('请输入 tenant');
    await input.setValue('"new-snapshot-tenant"');
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==='prepare').at(-1)!.input.target).toEqual({kind:'workflow',workflowId,inputs:{tenant:'new-snapshot-tenant'}});
  } finally {f.execution.setVisible(false);}
});
it('preserves removed input values in a fixed schedule and identifies exactly what to clear before refreshing', async () => {
  const f=projectFixture(true); f.savedInputs({oldName:'old-value'});
  f.project.workflows=[{id:workflowId,name:'Changed definition',status:'enabled',executionVersion:2,inputs:{},outputs:{},limits:{maxConcurrency:4,timeoutMs:300000},nodes:[{id:'noop',kind:'noop'}],edges:[]}];
  f.execution.saved=JSON.stringify(f.project);
  try {
    await inspectSaved(f);
    const input=f.view.get<HTMLInputElement>('.run-inputs input');
    expect(input.element.value).toBe('"old-value"');
    expect(f.view.get('[data-testid="schedule-update"]').attributes('disabled')).toBeUndefined();
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.view.get('.run-inputs').text()).toContain('请清空');
    expect(input.attributes('aria-invalid')).toBe('true');
    expect(f.calls.filter(call=>call.operation==='prepare')).toHaveLength(0);
    expect(f.online.schedules.selected!.execution.target).toMatchObject({inputs:{oldName:'old-value'}});
    await input.setValue('');
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call=>call.operation==='prepare').at(-1)!.input.target).toEqual({kind:'workflow',workflowId});
  } finally {f.execution.setVisible(false);}
});
it('requires workflow inputs before saving and preserves exact JSON values across reopen and snapshot refresh', async () => {
  const f = projectFixture();
  f.project.workflows = [{ id: workflowId, name: 'Required-input workflow', status: 'enabled', executionVersion: 2, inputs: { tenant: { required: true }, options: { required: false } }, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, nodes: [{ id: 'noop', kind: 'noop' }], edges: [] }];
  f.execution.saved = JSON.stringify(f.project);
  const inputs = { tenant: 'tenant-a', options: { retries: 0, enabled: false, note: null } };
  try {
    await openSchedules(f);
    await f.view.get('[data-testid="schedule-name"]').setValue('Parameterized');
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + workflowId);
    await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    expect(f.view.get('[data-testid="schedule-save"]').attributes('disabled')).toBeDefined();
    const fields = f.view.findAll('.run-inputs input'); expect(fields).toHaveLength(2);
    await fields[0]!.setValue(JSON.stringify(inputs.tenant)); await fields[1]!.setValue(JSON.stringify(inputs.options));
    await f.view.get('[data-testid="schedule-save"]').trigger('click'); await flushPromises();
    expect(f.calls.find(call => call.operation === 'prepare')!.input.target).toEqual({ kind: 'workflow', workflowId, inputs });
    await f.view.get('[data-testid="schedule-open"]').trigger('click'); await flushPromises();
    expect(f.view.findAll<HTMLInputElement>('.run-inputs input').map(field => JSON.parse(field.element.value))).toEqual([inputs.tenant, inputs.options]);
    await f.view.get('[data-testid="schedule-name"]').setValue('Renamed only');
    await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call => call.operation === 'update').at(-1)!.input).not.toHaveProperty('execution');
    expect(f.online.schedules.selected!.execution.target).toEqual({ kind: 'workflow', workflowId, inputs });
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call => call.operation === 'prepare').at(-1)!.input.target).toEqual({ kind: 'workflow', workflowId, inputs });
    await f.view.get('[data-testid="schedule-confirm-refresh"]').trigger('click'); await flushPromises();
    expect(f.online.schedules.selected!.execution.target).toEqual({ kind: 'workflow', workflowId, inputs });
    await f.view.findAll('.run-inputs input')[1]!.setValue('{invalid-json');
    expect(f.view.get('[data-testid="schedule-update"]').attributes('disabled')).toBeDefined();
    expect(f.view.get('[data-testid="schedule-refresh-snapshot"]').attributes('disabled')).toBeDefined();
    await f.view.findAll('.run-inputs input')[1]!.setValue(JSON.stringify(inputs.options));
    await f.view.get('[data-testid="schedule-risk-confirm"]').setValue(true);
    await f.view.findAll('.run-inputs input')[0]!.setValue('"tenant-b"');
    expect(f.view.get('[data-testid="schedule-update"]').attributes('disabled')).toBeDefined();
    expect((f.view.get('[data-testid="schedule-risk-confirm"]').element as HTMLInputElement).checked).toBe(false);
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(call => call.operation === 'prepare').at(-1)!.input.target.inputs).toEqual({ ...inputs, tenant: 'tenant-b' });
  } finally { f.execution.setVisible(false); }
});

// Break caught: save must prepare a saved snapshot and POST once without enabling or executing.
it('saves a paused schedule through the actual project form despite unrelated edit-file readOnly', async () => {
  const f = projectFixture();
  try {
    await openSchedules(f);
    expect(f.view.get('[data-testid="schedule-save"]').text()).toBe(f.i18n.global.t('scheduling.savePaused'));
    await f.view.get('[data-testid="schedule-name"]').setValue('Daily');
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + workflowId);
    await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    await f.view.get('[data-testid="schedule-save"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'save'), f.view.text()).toHaveLength(1);
    expect(f.calls.find(c => c.operation === 'save')!.input).toMatchObject({ name: 'Daily', execution: { snapshotId: '66', agentId: '5' } });
    expect(f.calls.find(c => c.operation === 'save')!.input).not.toHaveProperty('enabled');
    expect(f.view.text()).toContain('已暂停');
  } finally { f.execution.setVisible(false); }
});

// Each blocker must remain independently visible before preparation can happen.
it.each([['draft', '请先保存项目草稿'], ['local', '仅本机材料不能用于服务端调度'], ['agent', '请选择代理']] as const)('blocks creation for %s with a readable reason', async (kind, reason) => {
  const f = projectFixture();
  try {
    if (kind === 'draft') f.execution.project!.name += ' changed';
    if (kind === 'local') f.execution.localOnlyRefIds = ['local-token'];
    await openSchedules(f);
    expect(f.view.text()).toContain(reason);
    const save = f.view.find('[data-testid="schedule-save"]');
    expect(save.exists()).toBe(true);
    expect(save.attributes('disabled')).toBeDefined();
    expect(f.calls.filter(c => c.operation === 'prepare' || c.operation === 'save')).toEqual([]);
  } finally { f.execution.setVisible(false); }
});

it('saves an ended one-time schedule paused and only enables the new version after confirmation', async () => {
  const ended = { ...scheduleView(), enabled: true, rule: { kind: 'once' as const, atUtc: '2020-01-01T00:00:00Z', timeZone: 'Asia/Shanghai' },
    evaluatedThroughUtc: '2020-01-01T00:00:00Z', lastAdmittedPlannedAtUtc: '2020-01-01T00:00:00Z' };
  const f = projectFixture(ended);
  try {
    await inspectSaved(f);
    expect(f.view.get('.plan-state').text()).toBe('已结束');
    const at = f.view.get<HTMLInputElement>('[data-testid="schedule-at"]');
    const future = '2035-05-01T00:00:00.123456789Z';
    await at.setValue(future);
    await f.view.get('[data-testid="schedule-discard"]').trigger('click');
    expect(at.element.value).toBe(ended.rule.atUtc);
    expect(f.calls.filter(c => c.operation === 'update')).toHaveLength(0);
    await at.setValue(future);
    expect(f.view.get('[data-testid="schedule-update"]').text()).toContain('暂停');
    await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update').map(c => c.input)).toEqual([
      { expectedVersion: ended.version, enabled: false, rule: { ...ended.rule, atUtc: future } },
    ]);
    expect(f.view.get('.plan-state').text()).toBe('已暂停');
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeDefined();
    await f.view.get('[data-testid="schedule-risk-confirm"]').setValue(true);
    await f.view.get('[data-testid="schedule-enable"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update').map(c => c.input).slice(1)).toEqual([
      { expectedVersion: '9007199254740996', enabled: true },
    ]);
  } finally { f.execution.setVisible(false); }
});

it('shows the same one-time completion in a refreshed list and an open detail without losing edits', async () => {
  const row = { ...scheduleView(), enabled: true, nextPlannedAtUtc: '2035-01-01T00:00:00.123456789Z' };
  const f = projectFixture(row);
  try {
    await inspectSaved(f);
    const name = f.view.get<HTMLInputElement>('[data-testid="schedule-name"]');
    await name.setValue('In progress');
    Object.assign(row, { nextPlannedAtUtc: null, evaluatedThroughUtc: row.nextPlannedAtUtc, lastAdmittedPlannedAtUtc: row.nextPlannedAtUtc });
    await f.online.schedules.load(f.context); await flushPromises();
    expect(f.view.get('[data-testid="schedule-open"]').text()).toContain('已结束');
    expect(f.view.get('.plan-state').text()).toBe('已结束');
    expect(name.element.value).toBe('In progress');
    expect(f.calls.filter(c => c.operation === 'update')).toHaveLength(0);
  } finally { f.execution.setVisible(false); }
});

it('expires a one-time confirmation while the panel stays open and blocks a past instant on reload', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date('2035-01-01T00:00:00Z'));
  const f = projectFixture(true);
  try {
    await inspectSaved(f);
    const risk = f.view.get<HTMLInputElement>('[data-testid="schedule-risk-confirm"]');
    await risk.setValue(true);
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000); await flushPromises();
    expect(risk.element.checked).toBe(false);
    expect(risk.attributes('disabled')).toBeDefined();
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeDefined();
    expect(f.view.get('.risk').text()).toContain('未来');
    f.i18n.global.locale.value = 'en';
    await f.view.get('[data-testid="schedule-open"]').trigger('click'); await flushPromises();
    expect(f.view.get('.risk').text()).toContain('future');
    expect(f.view.get('[data-testid="schedule-risk-confirm"]').attributes('disabled')).toBeDefined();
    expect(f.calls.filter(c => c.operation === 'update')).toHaveLength(0);
  } finally { f.execution.setVisible(false); vi.useRealTimers(); }
});

it('saves name and notifications only, preserving the untouched nanosecond rule and decimal version', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); expect(f.view.get('[data-testid="schedule-update"]').text()).toBe(f.i18n.global.t('runRecords.saveSettings'));
    await f.view.get('[data-testid="schedule-name"]').setValue('Renamed');
    await f.view.get('[data-testid="schedule-inapp"]').setValue(false);
    await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'prepare')).toEqual([]);
    expect(f.calls.find(c => c.operation === 'update')!.input).toEqual({ expectedVersion: '9007199254740995', name: 'Renamed', notifications: { inApp: false, eventKinds: ['failed', 'abnormal', 'expired', 'paused'], channelIds: [] } });
    expect(f.online.schedules.selected!.rule).toEqual({ kind: 'once', atUtc: '2035-01-01T00:00:00.123456789Z', timeZone: 'Asia/Shanghai' });
  } finally { f.execution.setVisible(false); }
});

it('uses only server preview candidates for daily weekly and six-field rules in an explicit zone', async () => {
  const f = projectFixture();
  try {
    await openSchedules(f); expect(f.view.text()).toContain('预览触发时间');
    await f.view.get('[data-testid="schedule-rule-mode"]').setValue('weekly');
    await f.view.get('[data-testid="schedule-weekday"]').setValue('MON');
    await f.view.get('[data-testid="schedule-time"]').setValue('09:30');
    await f.view.get('[data-testid="schedule-zone"]').setValue('America/New_York');
    await f.view.get('[data-testid="schedule-preview"]').trigger('click'); await flushPromises();
    expect(f.calls.find(c => c.operation === 'preview')!.input.rule).toEqual({ kind: 'cron', expression: '0 30 9 * * MON', timeZone: 'America/New_York', dstOverlap: 'first' });
    expect(f.view.get('[data-testid="schedule-preview-results"]').text()).toContain('+08:00');
    expect(f.view.get('[data-testid="schedule-preview-results"]').text()).toContain('123');
    expect(f.view.get('[data-testid="schedule-preview-results"]').findAll('li')).toHaveLength(1);
    f.i18n.global.locale.value = 'en'; await flushPromises(); expect(f.view.text()).toContain('Preview trigger times');
  } finally { f.execution.setVisible(false); }
});

it('converts editable policy seconds to wire milliseconds and explains missed overlap and queue semantics', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); expect(f.view.text()).toContain('排队截止（秒）');
    expect(f.view.text()).toContain('只补最近一次'); expect(f.view.text()).toContain('保留一个等待项');
    await f.view.get('[data-testid="schedule-queue-seconds"]').setValue('12.5');
    await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises();
    expect(f.calls.find(c => c.operation === 'update')!.input.policies.queueTimeoutMs).toBe(12500);
    expect(f.calls.find(c => c.operation === 'update')!.input).not.toHaveProperty('rule');
  } finally { f.execution.setVisible(false); }
});

it('opens pause options without writing, pauses only once on request and requires fresh confirmation to enable again', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f);
    await f.view.get('[data-testid="schedule-risk-confirm"]').setValue(true);
    await f.view.get('[data-testid="schedule-enable"]').trigger('click'); await flushPromises();
    expect(f.view.find('[data-testid="schedule-enable"]').exists()).toBe(false);
    await f.view.get('[data-testid="schedule-action-options"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update')).toHaveLength(1);
    await f.view.get('[data-testid="schedule-pause"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update').map(c => c.input)).toEqual([
      { expectedVersion: '9007199254740995', enabled: true },
      { expectedVersion: '9007199254740996', enabled: false },
    ]);
    expect(f.view.find('[data-testid="schedule-pause"]').exists()).toBe(false);
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeDefined();
  } finally { f.execution.setVisible(false); }
});

it('requires explicit risk confirmation before enabling and reauthorization explicitly pauses the new subject', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); expect(f.view.text()).toContain('启用前确认');
    const options = f.view.get('[data-testid="schedule-action-options"]');
    expect(options.text()).toBe('检查启用条件…');
    await options.trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update')).toHaveLength(0);
    expect(f.view.text()).toContain('出站请求');
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeDefined();
    await f.view.get('[data-testid="schedule-risk-confirm"]').setValue(true);
    await f.view.get('[data-testid="schedule-enable"]').trigger('click'); await flushPromises();
    expect(f.calls.find(c => c.operation === 'update')!.input).toEqual({ expectedVersion: '9007199254740995', enabled: true });
    expect(f.view.text()).toContain('7 → 7');
    expect(options.text()).toBe('查看暂停选项…');
    await options.trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update')).toHaveLength(1);
    await f.view.get('[data-testid="schedule-subject-confirm"]').setValue(true);
    await f.view.get('[data-testid="schedule-reauthorize"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'update').at(-1)!.input).toEqual({ expectedVersion: '9007199254740996', reauthorize: true, enabled: false });
  } finally { f.execution.setVisible(false); }
});

it('shows the actual snapshot origin separately from the current environment, invalidates consent and refuses a mismatched review', async () => {
  const fixed = scheduleView();
  fixed.execution.environmentId = '00000000-0000-4000-8000-000000000019';
  const f = projectFixture(fixed);
  const env = f.project.environments.find(item => item.id === fixed.execution.environmentId)!;
  env.name = 'Environment B';
  env.baseUrls[f.project.collections[0]!.id] = 'https://new.example/hidden-path';
  try {
    await inspectSaved(f);
    const actual = f.view.get('[data-testid="schedule-fixed-target"]');
    expect(actual.text()).toContain('Workflow A');
    expect(actual.text()).toContain('Environment A');
    expect(actual.text()).toContain('https://old.example');
    expect(actual.text()).not.toContain('new.example');
    const current = f.view.get('[data-testid="schedule-current-target"]');
    expect(current.text()).toContain('Environment B');
    expect(current.text()).toContain('https://new.example');
    expect(current.text()).not.toContain('hidden-path');
    const risk = f.view.get<HTMLInputElement>('[data-testid="schedule-risk-confirm"]');
    await risk.setValue(true);
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeUndefined();
    const assets = f.execution.view!.assets;
    f.execution.view = { ...f.execution.view!, assets: { ...assets, version: '2', manifestHash: 'd'.repeat(64) } };
    await flushPromises();
    expect(risk.element.checked).toBe(false);
    f.i18n.global.locale.value = 'en';
    await flushPromises();
    expect(actual.text()).toContain('Execution snapshot');
    f.online.schedules.selected = { ...fixed, version: '9007199254740996', snapshotVersion: '2' };
    await flushPromises();
    expect(f.view.find('[data-testid="schedule-fixed-target"]').exists()).toBe(false);
    expect(f.view.get('.risk').text()).toContain('Retry');
    expect(f.view.get('[data-testid="schedule-risk-confirm"]').attributes('disabled')).toBeDefined();
    expect(f.calls.some(c => c.operation === 'update' || c.operation === 'prepare')).toBe(false);
  } finally { f.execution.setVisible(false); }
});

it('prepares refresh differences from the fixed saved revision and updates only after explicit confirmation', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); expect(f.view.text()).toContain('刷新快照');
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    const diff = f.view.get('[data-testid="schedule-snapshot-diff"]');
    for (const label of ['目标', '环境', '脚本', '数据', '材料绑定', '网络', '运行时', '更新前', '更新后']) expect(diff.text()).toContain(label);
    expect(f.calls.find(c => c.operation === 'prepare')!.input.previous).toMatchObject({ snapshotVersion: '1', manifestHash: 'a'.repeat(64), execution: { snapshotId: '66' } });
    expect(f.calls.filter(c => c.operation === 'update')).toEqual([]);
    await f.view.get('[data-testid="schedule-confirm-refresh"]').trigger('click'); await flushPromises();
    expect(f.calls.find(c => c.operation === 'update')!.input).toMatchObject({ expectedVersion: '9007199254740995', refreshExecution: true, enabled: false, execution: { snapshotId: '66' } });
    expect(f.view.get('[data-testid="schedule-enable"]').attributes('disabled')).toBeDefined();
    expect(f.view.find('pre').exists()).toBe(false);
  } finally { f.execution.setVisible(false); }
});

it('keeps the schedule actions separate from the search controls while locating a plan', async () => {
  const f = projectFixture(true);
  try {
    await openSchedules(f);
    const actions = f.view.get('.schedule-list .schedule-actions');
    expect(actions.get('[data-testid="ops-toggle"]').attributes('aria-expanded')).toBe('false');
    expect(actions.get('button.primary').text()).not.toBe('');
    const search = f.view.get('.schedule-toolbar [data-testid="schedule-search"]');
    await search.setValue('filter');
    expect(f.view.get('.schedule-toolbar [data-testid="schedule-clear-search"]').isVisible()).toBe(true);
    await actions.get('[data-testid="ops-toggle"]').trigger('click');
    expect(actions.get('[data-testid="ops-location"]').isVisible()).toBe(true);
    await actions.get('[data-testid="ops-toggle"]').trigger('click');
    expect((search.element as HTMLInputElement).value).toBe('filter');
  } finally { f.execution.setVisible(false); }
});

it('clears only search while preserving the selected status filter', async () => {
  const f = projectFixture(true);
  try {
    await openSchedules(f); expect(f.view.find('[data-testid="schedule-clear-search"]').exists()).toBe(false);
    await f.view.get('[data-testid="schedule-filter"]').setValue('enabled');
    await f.view.get('[data-testid="schedule-search"]').setValue('missing');
    await f.view.get('[data-testid="schedule-clear-search"]').trigger('click'); await flushPromises();
    expect((f.view.get('[data-testid="schedule-search"]').element as HTMLInputElement).value).toBe('');
    expect((f.view.get('[data-testid="schedule-filter"]').element as HTMLSelectElement).value).toBe('enabled');
    expect(f.view.findAll('[data-testid="schedule-open"]')).toHaveLength(0);
  } finally { f.execution.setVisible(false); }
});

it('shows a bilingual version conflict without overwriting the saved row or the editable draft', async () => {
  const f = projectFixture(true, true);
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-name"]').setValue('My draft');
    await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises();
    expect(f.view.get('[role="alert"]').text()).toContain('版本冲突');
    expect(f.online.schedules.selected!.version).toBe('9007199254740995');
    expect((f.view.get('[data-testid="schedule-name"]').element as HTMLInputElement).value).toBe('My draft');
    f.i18n.global.locale.value = 'en'; await flushPromises(); expect(f.view.get('[role="alert"]').text()).toContain('Version conflict');
  } finally { f.execution.setVisible(false); }
});

it('reads original occurrence history with millisecond zone, delay, queue and genuinely uncollected actual facts', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); expect(f.view.get('[data-testid="schedule-history-open"]').text()).toBe('运行记录');
    await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    const history = f.view.get('[data-testid="schedule-history"]');
    for (const label of ['计划时间', '触发延迟', '排队', '实际运行', '执行结论', '归档', '通知', '未采集', '55000 ms', 'Asia/Shanghai']) expect(history.text()).toContain(label);
    expect(history.text()).toContain('.000'); expect(history.text()).toContain('错过窗口'); expect(history.text()).toContain('次数未精确采集');
    expect(history.find('time').attributes('title')).toBe('2035-01-01T00:03:00Z');
    expect(f.view.find('pre').exists()).toBe(false);
    f.i18n.global.locale.value = 'en'; await flushPromises();
    expect(history.text()).toContain('Not collected'); expect(history.text()).toContain('Planned time');
  } finally { f.execution.setVisible(false); }
});

it('reads source observation facts and external delivery failure from independent notification history', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); expect(f.view.text()).toContain('通知历史');
    await f.view.get('[data-testid="schedule-notification-history-open"]').trigger('click'); await flushPromises();
    const history = f.view.get('[data-testid="schedule-notification-history"]');
    for (const text of ['来源观察', '已记录事件', '站内关闭', 'Webhook', '投递失败', '通知待投递容量已满']) expect(history.text()).toContain(text);
    expect(history.get('.delivery-list').findAll('dd')[1]!.text()).toBe('0');
    expect(f.calls.find(c => c.operation === 'notificationHistory')).toEqual({ operation: 'notificationHistory', context: f.context, id: '9007199254740993', limit: 25 });
    expect(f.calls.filter(c => c.operation === 'history')).toEqual([]);
  } finally { f.execution.setVisible(false); }
});

it.each([
  ['history-expired', '安全详情已过期', '外部已确认'],
  ['history-in-app-disabled', '站内关闭', '未请求通知'],
  ['history-unselected', '该来源未选择通知', '不能当作送达成功'],
  ['history-pause-recorded', '当前暂停来源', '未请求通知'],
  ['history-pause-not-selected', '当前暂停来源', '该来源未选择通知'],
  ['history-pause-legacy-unknown', '当前暂停来源', '暂停来源版本无法恢复'],
  ['not-ready', '来源尚未具备终态事实', '不能判断通知成败'],
  ['not-observed', '来源尚未完成观察', '不能推断没有通知'],
])('renders actual notification provenance/retention facts from %s without inventing success', async (capture, first, second) => {
  const f = projectFixture(true, false, capture);
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-notification-history-open"]').trigger('click'); await flushPromises();
    const history = f.view.get('[data-testid="schedule-notification-history"]');
    expect.soft(history.text()).toContain(first!); expect(history.text()).toContain(second!);
    expect(history.text()).not.toContain('null'); expect(history.find('pre').exists()).toBe(false);
  } finally { f.execution.setVisible(false); }
});

it('pages original occurrences and missed windows independently while retaining prior facts', async () => {
  const f = projectFixture(true); f.historyPaging();
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises(); expect(f.view.text()).toContain('更多触发'); expect(f.view.text()).toContain('更多错过记录');
    await f.view.get('[data-testid="schedule-history-more"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(input => input.operation === 'history').at(-1)).toEqual({ operation: 'history', context: f.context, id: '9007199254740993', limit: 25, beforeId: '44' });
    expect(f.online.schedules.history!.missedWindows).toHaveLength(1);
    await f.view.get('[data-testid="schedule-missed-more"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(input => input.operation === 'history').at(-1)).toEqual({ operation: 'history', context: f.context, id: '9007199254740993', limit: 25, missedBeforeId: '55' });
    expect(f.online.schedules.history!.items).toHaveLength(1); expect(f.online.schedules.history!.nextBeforeId).toBeNull();
  } finally { f.execution.setVisible(false); }
});

it('reads effective policy defaults and sources with units instead of silently using unrelated constants', async () => {
  const f = projectFixture(); f.customPolicy();
  try {
    await openSchedules(f); expect(f.view.text()).toContain('生效额度与来源');
    expect(f.view.text()).toContain('65 秒'); expect(f.view.text()).toContain('20 秒'); expect(f.view.text()).toContain('项目策略'); expect(f.view.text()).toContain('工作区策略');
    expect((f.view.get('[data-testid="schedule-queue-seconds"]').element as HTMLInputElement).value).toBe('12.345');
  } finally { f.execution.setVisible(false); }
});

it('reopens the fixed saved schedule form after switching business pages without preparing or running it', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); await f.view.findAll('nav.run-tabs button').find(button => button.text() === '通知')!.trigger('click'); await flushPromises();
    await f.view.findAll('nav.run-tabs button').find(button => button.text() === '定时任务')!.trigger('click'); await flushPromises();
    expect((f.view.get('[data-testid="schedule-name"]').element as HTMLInputElement).value).toBe(scheduleView().name);
    expect(f.calls.filter(input => input.operation === 'prepare' || input.operation === 'save')).toEqual([]); expect(f.executionCalls).toEqual([]);
  } finally { f.execution.setVisible(false); }
});

it('starts a new paused schedule with current policy and notification defaults after editing a different schedule', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-inapp"]').setValue(false); await f.view.get('[data-testid="schedule-queue-seconds"]').setValue('12.5');
    await f.view.findAll('button').find(button => button.text() === '新建计划')!.trigger('click'); await flushPromises();
    expect((f.view.get('[data-testid="schedule-inapp"]').element as HTMLInputElement).checked).toBe(true);
    expect((f.view.get('[data-testid="schedule-queue-seconds"]').element as HTMLInputElement).value).toBe('300');
  } finally { f.execution.setVisible(false); }
});
it('keeps a new draft selected when an earlier detail lookup completes after New', async () => {
  const f = projectFixture(true); let release!: () => void; f.delayDetail(new Promise<void>(resolve => { release = resolve; }));
  try {
    await openSchedules(f); await f.view.get('[data-testid="schedule-open"]').trigger('click'); await flushPromises();
    await f.view.findAll('button').find(button => button.text() === '新建计划')!.trigger('click'); release(); await flushPromises();
    expect(f.online.schedules.selected).toBeNull();
  } finally { f.execution.setVisible(false); }
});
it('offers an initially collapsed full fingerprint and comparison values for inspection', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f); expect(f.view.text()).toContain('展开完整指纹');
    const full = f.view.get('[data-testid="schedule-full-fingerprint"]'); expect(full.attributes('open')).toBeUndefined(); expect(full.get('code').text()).toBe('a'.repeat(64));
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect(f.view.get('[data-testid="schedule-snapshot-diff"]').text()).toContain('完整比较值');
  } finally { f.execution.setVisible(false); }
});
it('discards a server preview that finishes after its rule or zone has changed', async () => {
  const f = projectFixture(); let release!: () => void; f.delayPreview(new Promise<void>(resolve => { release = resolve; }));
  try {
    await openSchedules(f); await f.view.get('[data-testid="schedule-preview"]').trigger('click'); await flushPromises();
    await f.view.get('[data-testid="schedule-zone"]').setValue('America/New_York'); release(); await flushPromises();
    expect(f.view.find('[data-testid="schedule-preview-results"]').exists()).toBe(false);
  } finally { f.execution.setVisible(false); }
});
it('discards a refresh preparation that finishes after its execution inputs changed', async () => {
  const f = projectFixture(true); let release!: () => void; f.delayPrepare(new Promise<void>(resolve => { release = resolve; }));
  const otherId = '00000000-0000-4000-8000-000000000092'; f.execution.project!.workflows.push({ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: otherId, name: 'Other', status: 'enabled', nodes: [{ id: 'noop', kind: 'noop' }], edges: [] }); f.execution.saved = JSON.stringify(f.execution.project);
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + otherId); release(); await flushPromises();
    expect(f.view.find('[data-testid="schedule-confirm-refresh"]').exists()).toBe(false);
  } finally { f.execution.setVisible(false); }
});
it.each([
  ['schedule-manage-required', '需要本项目定时任务管理权限'], ['schedule-permission-denied', '需要本项目定时任务管理权限'],
  ['schedule-capacity', '计划数量已达到生效上限'], ['schedule-policy-conflict', '计划设置超出生效策略'],
  ['agent-configuration-pending', '代理配置尚未应用'], ['schedule-misfire-skipped', '错过触发已按策略跳过'],
  ['channel-unavailable', '通知渠道当前不可用'], ['payload-too-large', '通知安全摘要超出大小上限'], ['payload-unavailable', '通知安全摘要不可用'],
  ['notification-http', '通知端点未确认投递'], ['notification-dispatch', '通知投递过程失败'],
] as const)('explains the current producer admission/delivery reason %s', async (reason, text) => {
  const f = projectFixture(); try { await openSchedules(f); f.online.schedules.error = reason; await flushPromises(); expect(f.view.get('[role="alert"]').text()).toContain(text); } finally { f.execution.setVisible(false); }
});

it('advances notification event and retained-source cursors independently without losing the other facts', async () => {
  const f = projectFixture(true, false, 'paging');
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-notification-history-open"]').trigger('click'); await flushPromises();
    expect(f.view.text()).toContain('更多事件'); expect(f.view.text()).toContain('更多来源');
    await f.view.get('[data-testid="schedule-notification-events-more"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'notificationHistory').at(-1)).toEqual({ operation: 'notificationHistory', context: f.context, id: '9007199254740993', limit: 25, beforeId: '44' });
    expect(f.online.schedules.notificationHistory!.sources).toHaveLength(1);
    await f.view.get('[data-testid="schedule-notification-sources-more"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(c => c.operation === 'notificationHistory').at(-1)).toEqual({ operation: 'notificationHistory', context: f.context, id: '9007199254740993', limit: 25, sourceBeforeId: '55' });
    expect(f.online.schedules.notificationHistory!.items).toHaveLength(1);
  } finally { f.execution.setVisible(false); }
});

it('opens the same original job report from schedule history repeatedly without creating or running any job', async () => {
  const f = projectFixture(true, false, 'history', 'job-history');
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    expect(f.view.get('[data-testid="schedule-history"]').text()).toContain('查看任务报告');
    await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    expect(f.view.get('[data-testid="online-execution-report"]').text()).toContain('失败');
    expect(f.view.get('[data-testid="run-pane-records"]').attributes('aria-current')).toBe('page');
    await openSchedules(f);
    expect(f.online.schedules.selected?.id).toBe('9007199254740993');
    expect(f.view.get('[data-testid="schedule-history"]').text()).toContain('查看任务报告');
    await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    expect(f.executionCalls.filter(input => input.operation !== 'list').map(input => [input.operation, input.runId])).toEqual([['status', '78'], ['report', '78'], ['status', '78'], ['report', '78']]);
    expect(f.executionCalls.filter(input => input.operation === 'list')).toHaveLength(2);
    for (const call of f.executionCalls.filter(input => input.operation === 'list')) expect(call).toMatchObject({context:f.context,limit:20});
    expect(f.calls.filter(input => input.operation === 'prepare' || input.operation === 'save')).toEqual([]);
  } finally { f.execution.setVisible(false); }
});

it('shows the original workflow, environment and start time only from its authorized snapshot or selected report', async () => {
  vi.stubGlobal('matchMedia', (media: string) => ({media,matches:false,addListener() {},removeListener() {}}));
  const f = projectFixture(true, false, 'history', 'job-history');
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    const selected = f.execution.resultSelection;
    if (selected?.kind !== 'agent' || !('job' in selected) || !('task' in selected.job)) throw Error('expected original archived job');
    const job=selected.job, recordedId=job.task.target.kind==='workflow'?job.task.target.workflowId:'';
    const originalView=f.execution.view!;
    f.execution.view={...originalView, assets:{...originalView.assets,manifestHash:'c'.repeat(64)}};
    const row=()=>f.view.get('[data-record="5/78/79"]'), title=()=>f.view.get('.record-detail h2');
    await flushPromises();
    expect(row().get('.record-link').text()).toBe('工作流 #78'); expect(title().attributes('title')).toBe(recordedId);
    expect(row().text()).toContain('未记录');
    const recordedProject={...f.project,id:job.task.contractProjectId,workflows:[{...f.project.workflows[0]!,id:recordedId,name:'Version-pinned workflow'}]};
    f.execution.view={...originalView,project:recordedProject, assets:{...originalView.assets,contractProjectId:job.task.contractProjectId,manifestHash:job.task.manifestHash}};
    await flushPromises(); expect(row().get('.record-link').text()).toBe('Version-pinned workflow');
    f.execution.view={...originalView,assets:{...originalView.assets,manifestHash:'b'.repeat(64)}};
    const startedAt='2035-01-02T03:04:05.678Z', finishedAt='2035-01-02T03:04:06.789Z';
    const output={kind:'workflow' as const,result:{workflowId:recordedId,workflowName:'06 V2 预期失败与报告',status:'enabled' as const,
      startedAt,finishedAt,total:1,passed:0,failed:1,skipped:0,warnings:[],nodeResults:[],
      report:{collectionId:recordedId,collectionName:'Recorded run',envName:'原执行环境',startedAt,finishedAt,total:1,passed:0,failed:1,cases:[]}}};
    f.execution.report={executionId:'other',verdict:'failed',output}; await flushPromises();
    expect(row().get('.record-link').text()).toBe('工作流 #78');
    f.execution.report={executionId:'79',verdict:'failed',output:{...output,result:{...output.result,workflowId:'other-workflow'}}}; await flushPromises();
    expect(row().get('.record-link').text()).toBe('工作流 #78'); expect(row().text()).toContain('未记录');
    expect(f.view.get('[data-testid="online-selected-run"]').text()).not.toContain('原执行环境');
    f.execution.report={executionId:'79',verdict:'failed',output}; await flushPromises();
    expect(row().get('.record-link').text()).toBe('06 V2 预期失败与报告'); expect(title().text()).toBe('06 V2 预期失败与报告');
    expect(row().get('time').attributes('title')).toContain('03:04:05.678 UTC');
    expect(row().get('time').attributes('datetime')).toBe(startedAt);
    expect(f.view.get('[data-testid="online-selected-run"]').text()).toContain('原执行环境');
    const minimal=OnlineJobSchema.parse({jobId:'78',executionId:'79',agentId:'5',view:'active-status',scope:f.context.scope,state:'running',cancelState:'none',executionReleased:false,canCancel:false});
    await f.execution.inspect(minimal); f.execution.report={executionId:'79',verdict:'failed',output}; await flushPromises();
    expect(row().get('.record-link').text()).toBe('#78'); expect(f.view.find('[data-testid="online-execution-report"]').exists()).toBe(false);
    f.execution.jobs=[OnlineJobSchema.parse({...minimal,jobId:'9007199254740993000'})]; await flushPromises();
    const longId=f.view.get('[data-record="5/9007199254740993000/79"] .record-link');
    expect(longId.text()).toBe('#900719…3000'); expect(longId.attributes('title')).toContain('9007199254740993000');
    // Entering records refreshes its bounded list once; rows do not fetch reports individually.
    expect(f.executionCalls.map(call=>call.operation)).toEqual(['status','report','list']);
    expect(f.executionCalls.find(call=>call.operation==='list')).toMatchObject({context:f.context,limit:20});
  } finally { f.execution.setVisible(false); vi.unstubAllGlobals(); }
});

it('does not open a different original job returned for the occurrence', async () => {
  const f = projectFixture(true, false, 'history', 'job-history'); f.mismatchJob();
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    expect(f.executionCalls.filter(input => input.operation === 'report')).toEqual([]);
    expect(f.execution.report).toBeNull();
  } finally { f.execution.setVisible(false); }
});
it.each(["originalJob","status","report"])("does not open a scheduled report downgraded during %s",async stage=>{
  const f=projectFixture(true,false,"history","job-history");
  let release!:()=>void, waiting=false;
  const pending=new Promise<void>(done=>{release=done;});
  f.reportIO(async current=>{if(current===stage){waiting=true;await pending;}});
  try {
    await inspectSaved(f);await f.view.get('[data-testid="schedule-history-open"]').trigger("click");await flushPromises();
    await f.view.get('[data-testid="schedule-original-report"]').trigger("click");await flushPromises();
    expect(waiting).toBe(true);
    const minimum=OnlineJobSchema.parse({jobId:"78",executionId:"79",agentId:"5",view:"active-status",scope:f.context.scope,
      state:"running",cancelState:"none",executionReleased:false,canCancel:false});
    await f.execution.inspect(minimum);
    release();await flushPromises();
    expect(f.execution.resultSelection).toEqual({kind:"agent",job:minimum});
    expect(f.execution.report).toBeNull();
    expect(f.executionCalls.map(call=>call.operation)).toEqual(stage==="originalJob"?[]:stage==="status"?["status"]:["status","report"]);
    expect(f.view.get('[data-testid="run-pane-schedules"]').attributes("aria-current")).toBe("page");
    expect(f.view.text()).toContain("关联记录已不可用，或当前成员无权查看。");
    expect(f.execution.error).not.toContain("run-record-unavailable");
  } finally {release();f.execution.setVisible(false);}
});
it('discards a report status lookup that finishes after switching owner and project', async () => {
  const f = projectFixture(true, false, 'history', 'job-history'); let release!: () => void;
  f.delayStatus(new Promise<void>(resolve => { release = resolve; }));
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises();
    await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    f.execution.activate({ ...f.context, ownerId: '8', scope: { ...f.context.scope, projectId: '44' } });
    release(); await flushPromises();
    expect(f.executionCalls.filter(input => input.operation === 'report')).toEqual([]);
    expect(f.execution.report).toBeNull();
  } finally { f.execution.setVisible(false); }
});

function configurationState(f: ReturnType<typeof projectFixture>, state: 'applied' | 'pending' | 'restart-required') {
  const agents = scheduleAgents();
  agents.agents[0]!.configuration = { configVersion: state === 'applied' ? '0' : '1', appliedConfigVersion: '0', status: state, pendingFields: state === 'pending' ? ['maxConcurrentJobs'] : [], restartRequiredFields: state === 'restart-required' ? ['childMaxOldSpaceMiB'] : [] };
  f.execution.agents = ProjectExecutionAgentsSchema.parse(agents);
}
// Human accepted this exact protection's ordering deviation. This is explicitly post-hoc validation.
it.each(['applied', 'pending', 'restart-required'] as const)('posthoc accepted B5c configuration option protection for %s', async state => {
  const f = projectFixture(); configurationState(f, state);
  try { await openSchedules(f); const option = f.view.get('[data-testid="schedule-agent"] option[value="5"]'); expect((option.element as HTMLOptionElement).disabled).toBe(state !== 'applied'); }
  finally { f.execution.setVisible(false); }
});
// New actual presentation bug is independent from the accepted, already-written protection.
it.each([['pending', '配置尚未应用', 'Configuration not yet applied'], ['restart-required', '配置需重启后应用', 'Configuration requires restart']] as const)('explains the unavailable configuration option for %s in both languages', async (state, zh, en) => {
  const f = projectFixture(); configurationState(f, state);
  try {
    await openSchedules(f); expect(f.view.get('[data-testid="schedule-agent"] option[value="5"]').text()).toContain(zh);
    f.i18n.global.locale.value = 'en'; await flushPromises(); expect(f.view.get('[data-testid="schedule-agent"] option[value="5"]').text()).toContain(en);
  } finally { f.execution.setVisible(false); }
});

it('captures task and script run settings in milliseconds for saved preparation', async () => {
  const f = projectFixture();
  try {
    await openSchedules(f); expect(f.view.text()).toContain('任务期限（秒）');
    await f.view.get('[data-testid="schedule-name"]').setValue('Timed'); await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + workflowId); await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    await f.view.get('[data-testid="schedule-job-seconds"]').setValue('30.5'); await f.view.get('[data-testid="schedule-script-seconds"]').setValue('2.5');
    await f.view.get('[data-testid="schedule-save"]').trigger('click'); await flushPromises();
    expect(f.calls.find(input => input.operation === 'prepare')!.input.runConfig).toEqual({ jobTimeoutMs: 30500, scriptTimeoutMs: 2500 });
  } finally { f.execution.setVisible(false); }
});

it('selects an explicit fixed credential version from metadata without exposing or uploading a secret', async () => {
  const f = projectFixture();
  try {
    await openSchedules(f); expect(f.view.text()).toContain('材料版本策略');
    await f.view.get('[data-testid="schedule-material-options"]').trigger('click'); await flushPromises();
    expect(f.view.text()).toContain('api-token'); expect(f.view.text()).toContain('触发时当前版本');
    await f.view.get('[data-testid="schedule-credential-mode"]').setValue('fixed-version');
    await f.view.get('[data-testid="schedule-name"]').setValue('Fixed material'); await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + workflowId); await f.view.get('[data-testid="schedule-agent"]').setValue('5');
    await f.view.get('[data-testid="schedule-save"]').trigger('click'); await flushPromises();
    expect(f.calls.find(input => input.operation === 'prepare')!.input.credentialBindings).toEqual([{ refId: 'api-token', mode: 'fixed-version', version: '2' }]);
    expect(f.calls.some(input => 'value' in input)).toBe(false);
  } finally { f.execution.setVisible(false); }
});

it('loads more schedules and explicitly deletes only the selected decimal version', async () => {
  const f = projectFixture(true); f.listNext('9007199254740992');
  try {
    await openSchedules(f); expect(f.view.text()).toContain('更多计划');
    await f.view.get('[data-testid="schedule-list-more"]').trigger('click'); await flushPromises();
    expect(f.calls.filter(input => input.operation === 'list').at(-1)).toMatchObject({ beforeId: '9007199254740992', limit: 25 });
    await f.view.get('[data-testid="schedule-open"]').trigger('click'); await flushPromises();
    expect(f.view.text()).toContain('删除计划');
    await f.view.get('[data-testid="schedule-delete-confirm"]').setValue(true); await f.view.get('[data-testid="schedule-delete"]').trigger('click'); await flushPromises();
    expect(f.calls.find(input => input.operation === 'remove')).toEqual({ operation: 'remove', context: f.context, id: '9007199254740993', expectedVersion: '9007199254740995' });
    expect(f.online.schedules.items).toEqual([]);
  } finally { f.execution.setVisible(false); }
});

it('revokes enable consent and a prepared refresh when execution input changes while keeping risk tied to the fixed snapshot', async () => {
  const f = projectFixture(true); const otherWorkflow = '00000000-0000-4000-8000-000000000092';
  f.execution.project!.workflows.push({ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: otherWorkflow, name: 'Different target', status: 'enabled', nodes: [{ id: 'noop', kind: 'noop' }], edges: [] }); f.execution.saved = JSON.stringify(f.execution.project);
  try {
    await inspectSaved(f); await f.view.get('[data-testid="schedule-risk-confirm"]').setValue(true);
    await f.view.get('[data-testid="schedule-refresh-snapshot"]').trigger('click'); await flushPromises();
    expect.soft((f.view.get('[data-testid="schedule-risk-confirm"]').element as HTMLInputElement).checked).toBe(false);
    await f.view.get('[data-testid="schedule-target"]').setValue('workflow:' + otherWorkflow); await flushPromises();
    expect.soft((f.view.get('[data-testid="schedule-risk-confirm"]').element as HTMLInputElement).checked).toBe(false);
    expect.soft(f.view.get('.risk').text()).toContain(workflowId); expect.soft(f.view.get('.risk').text()).not.toContain(otherWorkflow);
    expect(f.view.find('[data-testid="schedule-confirm-refresh"]').exists()).toBe(false);
  } finally { f.execution.setVisible(false); }
});

it('keeps the schedule workspace focused on saved scheduling and original reports', async () => {
  const f = projectFixture(true, false, 'history', 'job-history');
  try {
    await inspectSaved(f); expect(f.view.text()).not.toContain('下一次运行（当前配置）');
    await f.view.get('[data-testid="schedule-history-open"]').trigger('click'); await flushPromises(); await f.view.get('[data-testid="schedule-original-report"]').trigger('click'); await flushPromises();
    expect(f.view.get('[data-testid="online-execution-report"]').text()).toContain('失败');
    expect(f.view.text()).not.toContain('下一次运行（当前配置）');
  } finally { f.execution.setVisible(false); }
});

it('localizes the actual Electron-wrapped safe conflict code', async () => {
  const f = projectFixture(true, "Error invoking remote method 'online:scheduling': Error: version_conflict");
  try { await inspectSaved(f); await f.view.get('[data-testid="schedule-name"]').setValue('Draft'); await f.view.get('[data-testid="schedule-update"]').trigger('click'); await flushPromises(); expect(f.view.get('[role="alert"]').text()).toContain('版本冲突'); }
  finally { f.execution.setVisible(false); }
});

it.each([
  ['schedule-queue-expired', '排队已超过绝对截止时间', 'Queue exceeded its absolute deadline'],
  ['schedule-evaluation-limit', '规则求值预算已耗尽', 'Rule evaluation budget exhausted'],
  ['schedule-subject-unauthorized', '执行主体已无调度权限', 'Execution subject no longer has scheduling permission'],
  ['schedule-subject-unavailable', '执行主体已停用或不可用', 'Execution subject disabled or unavailable'],
  ['schedule-material-unavailable', '计划材料不可用', 'Scheduled materials unavailable'],
  ['schedule-catchup-gap', '只补最近一次，此前缺口已封存', 'Only the latest trigger was caught up; earlier gaps were sealed'],
  ['schedule-overlap-skipped', '已有运行占用，跳过重叠触发', 'Skipped because an earlier execution is active'],
  ['schedule-interval-too-short', '触发间隔低于有效上限要求', 'Trigger interval is shorter than the effective minimum'],
  ['notification-channel-unavailable', '所选通知渠道不可用', 'Selected notification channel unavailable'],
  ['outbound-denied', '通知出站目标未获部署许可', 'Notification destination is not permitted by deployment policy'],
  ['channel-changed', '渠道版本已变更，旧投递已停止', 'Channel changed; the old delivery was stopped'],
  ['delivery-exhausted', '投递尝试次数已耗尽', 'Delivery attempts exhausted'],
  ['delivery-expired', '投递总期限已过', 'Delivery lifetime expired'],
] as const)('presents the safe reason %s in business language and preserves unknown codes', async (reason, zh, en) => {
  const f = projectFixture();
  try { await openSchedules(f); f.online.schedules.error = reason; await flushPromises(); expect(f.view.get('[role="alert"]').text()).toContain(zh); f.i18n.global.locale.value = 'en'; await flushPromises(); expect(f.view.get('[role="alert"]').text()).toContain(en); f.online.schedules.error = 'future-safe-reason'; await flushPromises(); expect(f.view.get('[role="alert"]').text()).toBe('future-safe-reason'); }
  finally { f.execution.setVisible(false); }
});

it.each(['zh-CN', 'en'] as const)('P3f clears only schedule search and preserves the selected draft in %s', async locale => {
  const f = projectFixture(true);
  document.body.appendChild(f.view.element);
  try {
    await inspectSaved(f);
    f.i18n.global.locale.value = locale; await flushPromises();
    const selected = f.online.schedules.selected;
    await f.view.get('[data-testid="schedule-name"]').setValue('Unsaved schedule name');
    await f.view.get('[data-testid="schedule-filter"]').setValue(selected!.enabled ? 'enabled' : 'paused');
    await f.view.get('[data-testid="schedule-search"]').setValue('no-matching-schedule');
    expect(f.view.get('.schedule-list').text()).toContain(locale === 'en' ? 'No schedules match these filters' : '当前筛选无匹配计划');
    await f.view.get('[data-testid="schedule-filter"]').setValue('all');
    await f.view.get('[data-testid="schedule-search"]').setValue('   ');
    expect(f.view.get('.schedule-list').text()).toContain(locale === 'en' ? 'No schedules match these filters' : '当前筛选无匹配计划');
    await f.view.get('[data-testid="schedule-filter"]').setValue(selected!.enabled ? 'enabled' : 'paused');
    await f.view.get('[data-testid="schedule-clear-search"]').trigger('click');
    expect(document.activeElement).toBe(f.view.get('[data-testid="schedule-search"]').element);
    expect((f.view.get('[data-testid="schedule-filter"]').element as HTMLSelectElement).value).toBe(selected!.enabled ? 'enabled' : 'paused');
    expect((f.view.get('[data-testid="schedule-name"]').element as HTMLInputElement).value).toBe('Unsaved schedule name');
    expect(f.online.schedules.selected).toBe(selected);
    expect(f.view.find('[data-testid="schedule-open"]').exists()).toBe(true);
    const mode = f.view.get('[data-testid="schedule-rule-mode"]');
    expect(mode.attributes('aria-label')).toBe(locale === 'en' ? 'Time rule' : '时间规则');
    await mode.setValue('weekly');
    expect(f.view.get('[data-testid="schedule-weekday"]').attributes('aria-label')).toBe(locale === 'en' ? 'Day of week' : '星期');
    expect(f.calls.some(call => ['save','update','prepare','remove'].includes(call.operation))).toBe(false);
  } finally { f.execution.setVisible(false); f.view.element.remove(); }
});

it('requires a saved timing rule and fresh consent before enabling', async () => {
  const f = projectFixture(true);
  try {
    await inspectSaved(f);
    const risk = f.view.get<HTMLInputElement>('[data-testid="schedule-risk-confirm"]');
    await risk.setValue(true);
    await f.view.get('[data-testid="schedule-rule-mode"]').setValue("cron");
    await f.view.get('[data-testid="schedule-cron"]').setValue("0 44 15 * * *");
    expect.soft(risk.element.checked).toBe(false);
    await risk.setValue(true);
    const enable = f.view.get('[data-testid="schedule-enable"]');
    expect.soft(enable.attributes("disabled")).toBeDefined();
    await enable.trigger("click"); await flushPromises();
    expect(f.calls.filter(c=>c.operation==="update")).toHaveLength(0);
    expect(f.view.findAll('[data-testid="schedule-name"]')).toHaveLength(1);
  } finally { f.execution.setVisible(false); }
});

it.each([
  ['local','apitern-recovery'],['agent','apitern-recovery'],
  ['local','apicc-recovery'],['agent','apicc-recovery'],
] as const)('locates the plan and occurrence from %s without resubmitting or changing the quick selection (%s)',async (location,prefix)=>{
  const f=projectFixture(true,false,'history','final-history-failed');
  try{
    f.execution.selectLocation(location==='local'?{kind:'local'}:{kind:'agent',agentId:'5'});
    await openSchedules(f);
    const row=scheduleView(),base=f.context.serverId+'#'+prefix+'/1/11/33/schedule/'+row.id+'/';
    await f.view.get('[data-testid=ops-toggle]').trigger('click');
    const valid=base+row.version+'/12/1/1';
    for(const text of [valid.replace('control.test','other.test'),valid.replace('/11/33/','/99/33/'),
      valid.replace('/11/33/','/11/99/'),valid.replace(prefix,prefix+'x'),valid.replace('/1/11/','/2/11/'),
      base+'992/12/1/1',base+row.version+'/12/1/99']){
      await f.view.get('[data-testid=ops-location]').setValue(text);
      await f.view.get('[data-testid=ops-open]').trigger('click');await flushPromises();
      expect(f.online.schedules.selected).toBeNull();
    }
    await f.view.get('[data-testid=ops-location]').setValue(base+row.version+'/12/1/1');
    await f.view.get('[data-testid=ops-open]').trigger('click');await flushPromises();
    expect(f.view.get('[data-testid=schedule-recovery]').text()).toContain('执行记录 #12');
    expect(f.view.get('[data-testid=schedule-recovery]').text()).toContain('计划代理 #5');
    expect(f.execution.location.kind).toBe(location);
    expect(f.online.schedules.history?.items.map(item=>item.id)).toEqual(['12']);
    await f.view.get('[data-testid=schedule-recovery] button').trigger('click');await flushPromises();
    expect(f.online.schedules.selected).toBeNull();
    expect(f.calls.some(c=>['update','remove','create','submit'].includes(c.operation))).toBe(false);
  }finally{f.view.unmount();}
});
