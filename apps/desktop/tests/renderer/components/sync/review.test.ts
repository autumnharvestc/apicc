// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { readableReason } from '../../../../src/renderer/src/components/sync/presentation.js';
import { mountSyncPanel, id, candidateView, localScope, onlineScope, receipt, source } from './fixtures.js';
import type { SynchronizationInput } from '../../../../src/shared/synchronization.js';
import type { ApiccApi } from '../../../../src/shared/types.js';
import { SyncHistoryEntrySchema } from '@apitern/core/sync/shared';

it.each(['zh-CN','en'])('S07 explains protected references in %s without leaking wrapped control errors', locale => {
  const reason = (code: string) => readableReason(code, key => key, () => false, locale);
  expect(reason('SYNC_PROTECTED_REFERENCE')).toContain(locale === 'en' ? 'references' : '引用');
  expect(reason('SYNC_PROTECTED_REFERENCE')).not.toContain('SYNC_');
  expect(reason("Error invoking remote method 'synchronization:handle': ExecutionHttpError: private")).toBe('sync.unknownReason');
});
it.each(['zh-CN','en'] as const)('C03-3 exposes read-only controls and the missing sync permission in %s', async language => {
  const f = await mountSyncPanel(language);
  try {
    f.store.activate(onlineScope); await f.store.load(); await f.flush();
    f.store.candidate = candidateView();
    for (const allowed of [[], ['sync.check'], ['sync.manage'], ['sync.apply'], ['sync.manage', 'sync.check','sync.apply']]) {
      f.store.capabilities = allowed;
      await f.flush();
      const disabled = (q: string) => f.wrapper.get(q).element.matches(':disabled');
      expect(disabled('[data-testid=sync-edit-source]')).toBe(!allowed.includes('sync.manage'));
      expect(disabled('[data-testid=sync-check]')).toBe(!allowed.includes('sync.check'));
      expect(disabled('select[data-change]')).toBe(!allowed.includes('sync.apply'));
      expect(disabled('[data-testid=sync-timezone]')).toBe(!allowed.includes('sync.check') || !allowed.includes('sync.manage'));
      if (allowed.length < 3) {
        const note = f.wrapper.get('[data-testid=sync-permissions]').text();
        expect(note).toContain(language === 'en' ? 'project administrator' : '项目管理员');
        expect(note).toContain(language === 'en' ? 'schedule' : '计划');
        if (!allowed.includes('sync.apply')) expect(note).toContain(language === 'en' ? 'apply' : '应用');
      }
    }
  } finally { f.unmount(); }
});
const onlineStamp = (assetVersion: string) => ({ ...candidateView().candidate.stamp, kind: 'online' as const, assetVersion });
const content = { digest: 'a'.repeat(64), bytes: 12, contentType: 'application/vnd.apicc.sync-files+json' };
const digest = { definitionRevision: 'a'.repeat(64), manifestDigest: 'b'.repeat(64) };
const history = SyncHistoryEntrySchema.parse({ formatVersion: 1, id: id(10), sourceId: source.id, projectId: id(1),
  intentId: id(8), operationKind: 'apply', actor: { id: '7', name: 'Member' }, createdAtMs: 1793980800123,
  beforeStamp: onlineStamp('1'), afterStamp: onlineStamp('2'), upstream: candidateView().candidate.upstream,
  before: digest, after: digest, rollback: { beforeContent: content, afterContent: content }, integritySha256: 'e'.repeat(64) });

it('S01-2 only accepts a newer revision preview bound to the exact original history and writes on that version', async () => {
  let historyDigest: string | undefined;
  const reads:string[]=[];
  const writes:SynchronizationInput[]=[];
  const f = await mountSyncPanel('en',{transport(input) {
    if (input.operation==='history') return Promise.resolve([history]);
    if (input.operation==='check') { reads.push(input.expectedAssetVersion);throw Error('SYNC_BUSY'); }
    if (input.operation==='previewRollback') return Promise.resolve({sourceId:source.id,historyId:history.id,digest:'b'.repeat(64),
      ...(historyDigest?{historyDigest}:{}),stamp:{...onlineStamp('3'),definitionRevision:'c'.repeat(64)},changes:[]});
    if (input.operation==='rollback') {writes.push(input);return Promise.resolve({...receipt(input.intentId),kind:'rollback',afterStamp:onlineStamp('4')})}
  }});
  try {
    f.store.activate(onlineScope);await f.store.load();await f.flush();
    await expect(f.store.previewRollback(history)).rejects.toThrow();
    f.store.error='SYNC_ROLLBACK_STAMP_MISMATCH';await f.flush();
    expect(f.wrapper.text()).toContain('Open a new rollback preview');
    expect(f.wrapper.text()).not.toContain('SYNC_ROLLBACK_STAMP_MISMATCH');
    f.store.error='';
    historyDigest='1'.repeat(64);
    await expect(f.store.previewRollback(history)).rejects.toThrow();
    historyDigest=history.integritySha256;
    const preview=await f.store.previewRollback(history);
    expect(writes).toEqual([]);
    await f.store.rollback(history,preview);
    expect(writes).toEqual([expect.objectContaining({expectedAssetVersion:'3',previewDigest:'b'.repeat(64)})]);
    await f.store.check();
    expect(reads).toEqual(['4']);
  }finally{f.unmount()}
});

it('S01/S07 reviews the committed revision and revokes the confirmation on changing scope or filter', async () => {
  const writes: SynchronizationInput[] = [];
  const other = { ...source, id: id(85), kind: 'url', url: 'https://second.test' };
  const f = await mountSyncPanel('en', { transport(input) {
    if (input.operation === 'sources') return Promise.resolve([source, other]);
    if (input.operation === 'apply' || input.operation === 'rollback') {
      writes.push(input);
      return Promise.resolve({ ...receipt(input.intentId), kind: input.operation, afterStamp: onlineStamp(String(writes.length + 1)) });
    }
    if (input.operation === 'history') return Promise.resolve([history, { ...history, id: id(86), sourceId: other.id }]);
    if (input.operation === 'previewRollback') return Promise.resolve({ historyId: history.id, sourceId: source.id,
      digest: 'e'.repeat(64), stamp: onlineStamp('2'), changes: [{ kind: 'api', operation: 'remove', fields: [], current: 'Pets 路 GET /pets', restored: null }] });
  } });
  try {
    f.store.activate(onlineScope); f.store.assetVersion = '1'; await f.flush();
    const view = candidateView(); view.candidate.stamp = onlineStamp('1'); f.store.candidate = view;
    f.store.decide({ changeId: '1'.repeat(64), decision: 'take-source' }); await f.store.apply(); await f.flush();
    expect(f.store.assetVersion).toBe('1');
    expect(f.wrapper.get('[data-testid="sync-version"]').text()).toContain('Committed revision 2');
    expect(f.wrapper.findAll('.sync-history li')).toHaveLength(1);
    const refs: string[] = [];
    window.addEventListener('apicc:revision', event => refs.push((event as CustomEvent).detail.sourceRef), { once: true });
    await f.wrapper.get('[data-testid="sync-revision-link"]').trigger('click');
    expect(refs).toEqual([history.intentId]);
    const preview = async () => { await f.wrapper.get('.sync-history button').trigger('click'); await f.flush(); };
    await preview();
    expect(f.wrapper.get('.sync-confirm').text()).toContain('GET /pets');
    await f.wrapper.get('[data-testid="sync-history-search"]').setValue('Member');
    expect(f.wrapper.find('.sync-confirm').exists()).toBe(false);
    await preview(); f.store.selectSource(other.id); await f.flush();
    expect(f.wrapper.find('.sync-confirm').exists()).toBe(false);
    await f.wrapper.get('[data-testid="sync-history-all"]').setValue(true);
    expect(f.wrapper.findAll('.sync-history li')).toHaveLength(2);
    expect(f.wrapper.get('.sync-history').text()).toContain('second.test');
    await f.wrapper.get('[data-testid="sync-history-all"]').setValue(false);
    f.store.selectSource(source.id); await f.flush();
    await preview(); await f.wrapper.get('.sync-confirm button').trigger('click'); await f.flush();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ operation: 'rollback', expectedAssetVersion: '2', previewDigest: 'e'.repeat(64) });
    expect(f.wrapper.get('[data-testid="sync-version"]').text()).toContain('Committed revision 3');
  } finally { f.unmount(); }
});

it.each([localScope(), onlineScope])('S02 hidden decisions require a complete review and explicit confirmation ($kind)', async scope => {
  const f = await mountSyncPanel('en');
  try {
    f.store.activate(scope); await f.flush();
    const view = candidateView(); if (scope.kind === 'online') view.candidate.stamp = onlineStamp('0');
    view.candidate.changes.push({ ...view.candidate.changes[0]!, operation: 'remove', changeId: '2'.repeat(64), label: 'Old orders' });
    f.store.candidate = view; await f.flush();
    for (const select of f.wrapper.findAll('select[data-change]')) await select.setValue('take-source');
    const input = f.wrapper.get('[data-testid="sync-diff-search"]');
    await input.setValue('no-results');
    expect(f.wrapper.findAll('select[data-change]')).toHaveLength(0);
    expect(f.wrapper.get('[data-testid="sync-range"]').text()).toContain('Hidden decisions 2');
    const apply = f.wrapper.get('[data-testid="sync-apply"]');
    await apply.trigger('click'); expect(f.applicationCalls()).toHaveLength(0);
    expect(f.wrapper.get('[data-testid="sync-review"]').text()).toContain('Old orders');
    await f.wrapper.get('[data-testid="sync-review-cancel"]').trigger('click');
    await apply.trigger('click'); await input.setValue('other-filter');
    expect(f.wrapper.find('[data-testid="sync-review"]').exists()).toBe(false);
    expect(f.applicationCalls()).toHaveLength(0);
    await apply.trigger('click'); await f.wrapper.get('[data-testid="sync-review-confirm"]').trigger('click'); await f.flush();
    expect(f.applicationCalls()).toHaveLength(1);
    expect(f.applicationCalls()[0]).toMatchObject({ decisions: { entries: [{ changeId: '1'.repeat(64) }, { changeId: '2'.repeat(64) }] } });
  } finally { f.unmount(); }
});

it.each([localScope(), onlineScope])('S03 saves only material and retains a non-secret edit across Refresh and Escape ($kind)', async scope => {
  const reads: string[] = [];
  const api = { credentialPut: async () => ({ ok: true }), onlineExecution: async () => ({ ok: true }) } as unknown as ApiccApi;
  const f = await mountSyncPanel('en', { api, transport(input) { reads.push(input.operation); return undefined; } });
  try {
    f.store.activate(scope); await f.flush();
    const open = f.wrapper.get('[data-testid="sync-edit-source"]');
    await open.trigger('click');
    const url = () => f.wrapper.get<HTMLInputElement>('input[type=url]');
    const value = 'https://source.test/unsaved.yaml';
    await url().setValue(value);
    await f.wrapper.get('[data-testid="sync-auth-ref"]').setValue('new-credential');
    await f.wrapper.get('.sync-material-setup input[type=password]').setValue('synthetic');
    reads.length = 0;
    await f.wrapper.get('.sync-material-setup button').trigger('click'); await f.flush();
    expect(reads).toEqual(['materials']);
    expect(url().element.value).toBe(value);
    expect(f.wrapper.get<HTMLInputElement>('.sync-material-setup input[type=password]').element.value).toBe('');
    await f.wrapper.get('[data-testid="sync-refresh"]').trigger('click'); await f.flush();
    expect(url().element.value).toBe(value);
    await url().trigger('keydown', { key: 'Escape' }); await f.flush();
    expect(f.wrapper.find('.sync-source-form').exists()).toBe(false);
    expect(document.activeElement).toBe(open.element);
    await open.trigger('click');
    expect(url().element.value).toBe(value);
    expect(f.wrapper.get<HTMLInputElement>('[data-testid="sync-auth-ref"]').element.value).toBe('new-credential');
    expect(f.savedSources()).toEqual([]);
    await f.wrapper.get('[data-testid="sync-source-cancel"]').trigger('click');
    await open.trigger('click'); expect(url().element.value).toBe('https://source.test/openapi.json');
  } finally { f.unmount(); }
});

it('S03 restores SSH sources with the private key purpose', async () => {
  const ssh = { formatVersion: 1, id: source.id, revision: '1', moduleId: source.moduleId, schedule: source.schedule,
    kind: 'git-ssh', repositoryUrl: 'ssh://git@owned.git.test:2222/fixture/repo.git', ref: 'refs/heads/main',
    filePath: 'openapi.yaml', privateKeyRef: 'ssh-key', knownHostsRef: 'ssh-hosts' };
  const f = await mountSyncPanel('en', { api: {} as ApiccApi, transport(input) {
    if (input.operation === 'sources') return Promise.resolve([ssh]);
  } });
  try {
    f.store.activate(onlineScope); await f.flush();
    await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
    expect(f.wrapper.get<HTMLSelectElement>('.sync-material-setup select').element.value).toBe('privateKeyRef');
    expect(f.wrapper.find('.sync-material-setup textarea').exists()).toBe(true);
  } finally { f.unmount(); }
});

it('S04 binding changes show impact and require fresh confirmation', async () => {
  const changes: SynchronizationInput[] = [];
  const f = await mountSyncPanel('en', { transport(input) {
    if (input.operation === 'bindingImpact') return Promise.resolve({ sourceId: source.id, sourceRevision: '1', digest: '1'.repeat(64),
      activeChecks: 1, apiKeys: ['api/GET /pets'], historyCount: 2, scheduleEnabled: false, exclusiveMappings: 3 });
    if (input.operation === 'changeBinding') { changes.push(input); return Promise.resolve({ ...source, paused: true, revision: '2' }); }
  } });
  try {
    f.store.activate(localScope()); await f.flush();
    const pause = f.wrapper.get('[data-testid="sync-pause"]');
    await pause.trigger('click'); await f.flush();
    expect(f.wrapper.get('[data-testid="sync-binding-review"]').text()).toContain('GET /pets');
    await f.wrapper.get('[data-testid="sync-binding-cancel"]').trigger('click');
    expect(changes).toEqual([]);
    await pause.trigger('click'); await f.flush();
    await f.wrapper.get('[data-testid="sync-binding-confirm"]').trigger('click'); await f.flush();
    expect(changes).toHaveLength(1);
    expect(f.wrapper.get('[data-testid="sync-check"]').attributes('disabled')).toBeDefined();
  } finally { f.unmount(); }
});

it('S05/S06 bulk accepts only safe choices, groups API responses and selects a typed mapping target', async () => {
  const f = await mountSyncPanel('en');
  try {
    await f.showCandidate('a');
    const view = candidateView(), base = view.candidate.changes[0]!;
    const addition = { ...base, changeId: '2'.repeat(64), operation: 'add' as const, label: 'Orders', path: 'collections/shop/api.yaml',
      externalKey: 'api/GET /orders', fieldPath: '', summaries: { ...base.summaries, current: { kind: 'absent' as const } } };
    view.candidate.changes.push(addition,
      { ...addition, entityKind: 'response', changeId: '3'.repeat(64), fieldPath: '/responses/0', externalKey: 'api/GET /orders/response/200' },
      { ...base, changeId: '4'.repeat(64), operation: 'remove' },
      { ...base, changeId: '5'.repeat(64), fieldPath: '/metadata/name' },
      { ...base, changeId: '6'.repeat(64), fieldPath: '/request/query' });
    view.candidate.referenceImpacts = [{ changeId: '6'.repeat(64), ownerId: id(1), targetId: id(8), path: 'mock', reasonCode: 'protected-reference', protected: true }];
    view.candidate.mappingTargets = [{ id: id(61), kind: 'api', label: 'Shop / Orders / GET /orders' },
      { id: id(62), kind: 'api', label: 'Archive / Orders / POST /orders' }, { id: id(63), kind: 'model', label: 'Orders shape' }];
    f.store.candidate = view; await f.flush();
    expect(f.wrapper.findAll('[data-testid="sync-change-group"]')).toHaveLength(2);
    await f.wrapper.get('[data-testid="sync-bulk"]').trigger('click');
    expect(f.store.decisions.map(d => d.changeId)).toEqual(['2'.repeat(64), '3'.repeat(64)]);
    await f.wrapper.get('[data-testid="sync-undo"]').trigger('click'); expect(f.store.decisions).toHaveLength(0);
    await f.wrapper.get('[data-testid="sync-conflicts"]').setValue(true);
    expect(f.wrapper.findAll('select[data-change]')).toHaveLength(1);
    await f.wrapper.get('[data-testid="sync-conflicts"]').setValue(false);
    await f.wrapper.get('[data-change="' + addition.changeId + '"]').setValue('map-existing');
    const targets = () => f.wrapper.get('[data-testid="sync-target"]');
    expect(targets().text()).toContain('Archive / Orders / POST /orders');
    expect(targets().text()).not.toContain('Orders shape');
    await f.wrapper.get('[data-testid="sync-target-search"]').setValue('Shop');
    expect(targets().text()).not.toContain('Archive');
    await targets().setValue(id(61));
    expect(f.store.decisions).toEqual([{ changeId: addition.changeId, decision: 'map-existing', existingEntityId: id(61) }]);
  } finally { f.unmount(); }
});

it('S08 a late preview cannot describe an edited schedule or appear locally', async () => {
  let done!: (value: unknown) => void;
  const deferred = new Promise(resolve => { done = resolve; });
  const f = await mountSyncPanel('en', { transport(input) { if (input.operation === 'previewSchedule') return deferred; } });
  try {
    f.store.activate(onlineScope); await f.flush();
    await f.wrapper.get('[data-testid="sync-period"]').setValue('0 0 9 * * *');
    await f.wrapper.get('[data-testid="sync-preview-schedule"]').trigger('click');
    await f.wrapper.get('[data-testid="sync-timezone"]').setValue('Asia/Shanghai');
    done({ candidates: [{ plannedAtUtc: '2027-01-01T09:00:00Z', localTime: '2027-01-01T09:00:00.000', offset: 'Z' }], limits: {}, notices: [] }); await f.flush();
    expect(f.store.preview).toBeNull();
    f.store.activate(localScope()); await f.flush();
    expect(f.wrapper.text()).not.toContain('Schedule');
    expect(f.wrapper.find('[data-testid="sync-period"]').exists()).toBe(false);
  } finally { f.unmount(); }
});

it('S08 confirms pausing an enabled schedule before writing the source', async () => {
  const f = await mountSyncPanel('en', { transport(input) {
    if (input.operation === 'sources') return Promise.resolve([{ ...source, schedule: { ...source.schedule, enabled: true } }]);
  } });
  try {
    f.store.activate(onlineScope); await f.flush();
    await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
    await f.wrapper.get('[data-testid="sync-alias"]').setValue('Pets live');
    await f.wrapper.get('.sync-source-form form').trigger('submit'); await f.flush();
    expect(f.savedSources()).toHaveLength(0);
    await f.wrapper.get('[data-testid="sync-pause-accept"]').setValue(true);
    await f.wrapper.get('.sync-source-form form').trigger('submit'); await f.flush();
    expect(f.savedSources()).toHaveLength(1);
  } finally { f.unmount(); }
});

it.each(['zh-CN', 'en'] as const)('S05 keeps imported response pointers in advanced details in %s', async locale => {
  const f = await mountSyncPanel(locale);
  try {
    await f.showCandidate('a');
    const view = candidateView(), change = view.candidate.changes[0]!;
    const key = '/apis/GET/~1spec~1items/responses/200';
    Object.assign(change, { entityKind: 'response', externalKey: key, label: key, fieldPath: '/responses/0' });
    f.store.candidate = view; await f.flush();
    const head = f.wrapper.get('.sync-change-head').text();
    expect(head).toContain(locale === 'en' ? 'Response 200' : '响应 200');
    expect(head).not.toContain('/responses/');
    await f.wrapper.get('select[data-change]').setValue('take-source');
    await f.wrapper.get('[data-testid="sync-apply"]').trigger('click');
    expect(f.wrapper.get('[data-testid="sync-review"]').text()).not.toContain(key);
  } finally { f.unmount(); }
});

it('V01-8 shows the recorded source, baseline and commit and searches the localized action and actor', async () => {
  const oid = 'f'.repeat(40);
  const rolled = {...history, id:id(55), intentId:id(56), operationKind:'rollback', actor:{id:'local',name:'Local user'},
    beforeStamp:{...history.beforeStamp,sourceRevision:'9',baselineRevision:'4'},
    afterStamp:{...history.afterStamp,sourceRevision:'10',baselineRevision:'5'},
    upstream:{kind:'git',objectFormat:'sha1',commitOid:oid,blobOid:'a'.repeat(40),rawSha256:'d'.repeat(64)}};
  const f=await mountSyncPanel('zh-CN',{transport(input) {
    if (input.operation==='history') return Promise.resolve([{...history,upstream:{kind:'url',finalUrl:'https://source.test/openapi.json',rawSha256:'e'.repeat(64)}},rolled]);
  }});
  try {
    f.store.activate(onlineScope);await f.store.load();await f.flush();
    const search=f.wrapper.get('[data-testid="sync-history-search"]');
    for (const query of ['回滚','本机',oid.slice(0,10)]) {
      await search.setValue(query);
      const rows=f.wrapper.findAll('.sync-history li');
      expect(rows).toHaveLength(1);
      expect(rows[0]!.text()).toContain('来源修订 9 → 10');
      expect(rows[0]!.text()).toContain('同步基线 4 → 5');
      expect(rows[0]!.text()).toContain('Git 提交 '+oid.slice(0,12));
      expect(rows[0]!.text()).not.toContain('Local user');
    }
    await search.setValue('Member');
    expect(f.wrapper.get('.sync-history li').text()).toContain('来源摘要');
  } finally { f.unmount(); }
});

it('V02 resolves a revision intent to its original history row, even before history loads', async () => {
  const second = { ...history, intentId: id(40), id: id(41), sourceId: id(42) };
  let release!: (entries: unknown[]) => void;
  const pending = new Promise<unknown[]>(done => { release = done; });
  const f = await mountSyncPanel('en', { transport(input) {
    if (input.operation === 'history') return pending;
    if (input.operation === 'archivedSources') return Promise.resolve([{ ...source, id: second.sourceId }]);
  } });
  const jump = (intentId: string) => window.dispatchEvent(new CustomEvent('apicc:sync-history', { detail: { intentId } }));
  try {
    f.store.activate(onlineScope);
    jump(second.intentId); release([history, second]); await f.flush();
    const row = f.wrapper.get('.sync-history [aria-current="true"]');
    expect(row.attributes('data-intent')).toBe(second.intentId);
    expect(row.text()).toContain('Detached');
    expect(f.store.sourceId).toBe(source.id);
    await f.wrapper.get('[data-testid="sync-history-search"]').setValue('no results');
    jump(history.intentId); await f.flush();
    expect(f.wrapper.get('.sync-history [aria-current="true"]').attributes('data-intent')).toBe(history.intentId);
    jump(id(401)); await f.flush();
    expect(f.wrapper.get('[data-testid="sync-revision-missing"]').text()).toContain('unavailable');
  } finally { f.unmount(); }
});
