// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { mountSyncPanel, candidateView, localScope, onlineScope, policyView, deferred, source, id } from './fixtures.js';
import { SyncNetworkCredentialSchema, SyncCheckStatusSchema } from '@apitern/execution/contract';
import type { ApiccApi } from '../../../../src/shared/types.js';
import { withLocalSync } from '../../../main/sync/fixtures.js';
import { onlineDetailFailure } from '../../../main/sync/detail-error-fixture.js';

describe('readable synchronization panel', () => {
  it.each(['existing', 'new'] as const)('TOOL-15/17 reopens a retained %s draft after returning from another project and discards it explicitly', async kind => {
    const scope = localScope();
    if (scope.kind !== 'local') throw Error('local fixture required');
    const second = { ...source, id: id(86) };
    const f = await mountSyncPanel('en', { transport: input => input.operation === 'sources' ? Promise.resolve([source, second]) : undefined });
    try {
      f.store.activate(scope); await f.store.load(); await f.flush();
      if (kind === 'existing') {
        f.store.selectSource(second.id); await f.flush();
        await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
      } else {
        await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      }
      expect(f.store.localProjectState(scope.root, scope.locator).dirty).toBe(false);
      await f.wrapper.get('[data-testid="sync-alias"]').setValue('Original unsaved alias');
      await f.wrapper.trigger('keydown', { key: 'Escape' }); await f.flush();
      expect(f.wrapper.find('.sync-source-form').exists()).toBe(false);
      f.store.activate(null); f.store.activate(localScope(id(90))); await f.flush();
      expect(f.store.revealLocalDraft(scope.root, scope.locator)).toBe(false);
      f.store.activate(scope);
      expect(f.store.revealLocalDraft(scope.root, scope.locator)).toBe(true);
      await f.flush();
      expect((f.wrapper.get('[data-testid="sync-alias"]').element as HTMLInputElement).value).toBe('Original unsaved alias');
      if (kind === 'existing') expect(f.store.selectedSource?.id).toBe(second.id);
      await f.wrapper.get('[data-testid="sync-source-cancel"]').trigger('click'); await f.flush();
      expect(f.store.localProjectState(scope.root, scope.locator).dirty).toBe(false);
      expect(f.savedSources()).toHaveLength(0);
    } finally { f.unmount(); }
  });
  it.each(['new', 'existing'] as const)('TOOL-15/17 safely restores a %s draft when the source list fails and later retries', async kind => {
    const scope = localScope();
    if (scope.kind !== 'local') throw Error('local fixture required');
    let unavailable = false;
    const f = await mountSyncPanel('en', { transport: input => {
      if (input.operation === 'sources' && unavailable) return Promise.reject(new Error('SYNC_HOST_UNAVAILABLE'));
    } });
    try {
      f.store.activate(scope); await f.store.load(); await f.flush();
      if (kind === 'new') await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      else await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
      await f.wrapper.get('[data-testid="sync-alias"]').setValue('Retained on retry');
      f.store.activate(null); await f.flush();
      unavailable = true;
      f.store.activate(scope);
      expect(f.store.revealLocalDraft(scope.root, scope.locator, kind === 'new' ? 'new' : source.id)).toBe(true);
      await f.flush();
      expect(f.store.error).toBe('SYNC_HOST_UNAVAILABLE');
      expect(f.wrapper.find('.sync-source-form').exists()).toBe(kind === 'new');
      if (kind === 'new') {
        expect(f.wrapper.get<HTMLInputElement>('[data-testid="sync-alias"]').element.value).toBe('Retained on retry');
        await f.wrapper.get('[data-testid="sync-alias"]').setValue('Edited during outage');
      }
      unavailable = false;
      await f.store.refresh(); await f.flush();
      expect(f.store.selectedSource?.id).toBe(source.id);
      expect(f.wrapper.get<HTMLInputElement>('[data-testid="sync-alias"]').element.value)
        .toBe(kind === 'new' ? 'Edited during outage' : 'Retained on retry');
      expect(f.wrapper.get('.sync-source-form h3').text()).toBe(kind === 'new' ? 'Add source' : 'Edit source');
      expect(f.savedSources()).toHaveLength(0);
    } finally { f.unmount(); }
  });
  it('TOOL-15/17 keeps the active source editor intact after discarding a different draft', async () => {
    const scope = localScope();
    if (scope.kind !== 'local') throw Error('local fixture required');
    const f = await mountSyncPanel('en');
    try {
      f.store.activate(scope); await f.store.load(); await f.flush();
      await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      await f.wrapper.get('[data-testid="sync-alias"]').setValue('Temporary source');
      await f.wrapper.trigger('keydown', { key: 'Escape' });
      await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
      await f.wrapper.get('[data-testid="sync-alias"]').setValue('Active source');
      await f.wrapper.trigger('keydown', { key: 'Escape' });
      expect(f.store.revealLocalDraft(scope.root, scope.locator, source.id)).toBe(true);
      await f.flush();
      expect(f.store.discardLocalProjectDrafts(scope.root, scope.locator, 'new')).toBe(true);
      await f.flush();
      expect((f.wrapper.get('[data-testid="sync-alias"]').element as HTMLInputElement).value).toBe('Active source');
      expect(f.store.discardLocalProjectDrafts(scope.root, scope.locator, source.id)).toBe(true);
      await f.flush();
      expect(f.wrapper.find('.sync-source-form').exists()).toBe(false);
    } finally { f.unmount(); }
  });
  it('TOOL-15/17 holds a local credential write through unmount without recording the secret as a draft', async () => {
    const scope = localScope();
    if (scope.kind !== 'local') throw Error('local fixture required');
    const gate = deferred<unknown>(), credentialPut = vi.fn(() => gate.promise);
    const f = await mountSyncPanel('en', { api: { credentialPut } as unknown as ApiccApi });
    try {
      f.store.activate(scope); await f.store.load(); await f.flush();
      await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
      await f.wrapper.get('.sync-material-setup input[type="password"]').setValue('synthetic-local-value');
      await f.wrapper.get('.sync-material-setup .sync-form-actions button').trigger('click');
      expect(credentialPut).toHaveBeenCalledOnce();
      f.store.activate(null);
    } finally { f.unmount(); }
    try {
      expect(f.store.localProjectState(scope.root, scope.locator)).toEqual({ dirty: false, saving: true, running: false });
    } finally { gate.resolve({ ok: true }); await f.flush(); }
    expect(f.store.localProjectState(scope.root, scope.locator).saving).toBe(false);
  });
  it.each(['zh-CN', 'en'] as const)('shows distinct schedule and check identities when following an earlier check in %s', async language => {
    const f = await mountSyncPanel(language, { transport(input) {
      if (input.operation === 'checkStatus') return Promise.resolve({ formatVersion: 1, checkId: input.checkId, sourceId: source.id,
        state: 'failed', candidateId: null, createdAtMs: 1793956009510, completedAtMs: 1793956009759, reasonCode: 'source-read-failed' });
    } });
    try {
      f.store.activate(onlineScope);
      await f.store.load();
      await f.flush();
      await f.store.readCheck(id(81));
      await f.flush();
      const earlier = f.wrapper.get('.sync-last-occurrence');
      expect(earlier.text()).toContain(language === 'en' ? 'Occurrence ID' : '调度事件编号');
      expect(earlier.text()).toContain(id(70));
      expect(earlier.text()).toContain(id(71));
      const current = () => f.wrapper.get('.sync-check-status').text();
      expect(current()).toContain(language === 'en' ? 'Check ID' : '检查编号');
      expect(current()).toContain(id(81));
      expect(current()).not.toContain(id(71));
      await earlier.get('button').trigger('click');
      await f.flush();
      expect(current()).toContain(id(71));
      expect(current()).not.toContain(id(81));
      await f.switchProject('other');
      expect(f.wrapper.text()).not.toContain(id(71));
      expect(f.wrapper.text()).not.toContain(id(70));
    } finally { f.unmount(); }
  });

  it('discards previous material metadata and never queries it after revocation', async () => {
    let reads=0, permitted=true;
    const panel=await mountSyncPanel('zh-CN',{transport(input) {
      if(input.operation==='materials') reads++;
      if(input.operation==='access' && !permitted) return Promise.resolve({accountEnabled:true,member:true,workspaceRole:'EDITOR',projectOverride:null,overrideState:'inherited',effectiveRole:'EDITOR',capabilities:['sync.manage','credential.manage'],accessRevision:2,membershipEpoch:1,responsibilityEpoch:1,reasonCode:null});
      return undefined;
    }});
    try {
      panel.store.activate(onlineScope); await panel.store.load(); await panel.flush();
      expect(panel.store.materials[0]?.refId).toBe('owned-auth');
      const before=reads; permitted=false;
      await panel.store.load(); await panel.store.loadMaterials();
      expect(reads).toBe(before);
      expect(panel.store.materials).toEqual([]);
    } finally {panel.unmount();}
  });
  it.each(['zh-CN', 'en'] as const)('shows the localized conflict and decision once while retaining specific evidence in %s', async lang => {
    const view = candidateView();
    const conflict = view.candidate.conflicts[0]!;
    const detail = conflict.message;
    const generic = 'Current and source values require an explicit decision.';
    Object.assign(conflict, { message: generic });
    const f = await mountSyncPanel(lang);
    try {
      f.store.activate(localScope()); await f.store.load();
      f.store.candidate = view; await f.flush();
      const change = f.wrapper.get('.sync-change');
      expect(change.get('.sync-conflicts').text()).toContain(lang === 'en' ? 'Both the project and source modified this content' : '当前项目与来源均修改了同一内容');
      expect(change.get('select[data-change]').text()).toContain(lang === 'en' ? 'Choose a decision' : '请选择决策');
      for (const value of ['Baseline pets', 'Local pets', 'Upstream pets']) expect(change.get('.sync-three-way').text()).toContain(value);
      expect(change.text()).not.toContain(generic);
      f.store.candidate = candidateView(); await f.flush();
      expect(f.wrapper.get('.sync-conflict-message').text()).toBe(detail);
    } finally { f.unmount(); }
  });

  it.each(['zh-CN','en'] as const)('identifies schema conflicts and unresolved references without hiding the field or code in %s', async lang => {
    const view = candidateView();
    Object.assign(view.candidate, { diagnostics: [
      {severity:'warning',code:'SCHEMA_CONFLICT',message:'Numeric bounds exclude every value.',path:'parameters/0/schema/minimum'},
      {severity:'warning',code:'SCHEMA_EXTERNAL_REFERENCE_UNSUPPORTED',message:'External schema references are not fetched and were represented as a string.',path:'schema/$ref'},
    ] });
    const f = await mountSyncPanel(lang);
    try {
      f.store.activate(localScope()); await f.store.load();
      f.store.candidate = view; await f.flush();
      const text = f.wrapper.get('.sync-diagnostics').text();
      for (const value of ['SCHEMA_CONFLICT','parameters/0/schema/minimum','SCHEMA_EXTERNAL_REFERENCE_UNSUPPORTED','schema/$ref']) expect(text).toContain(value);
      expect(text).not.toMatch(/Unknown diagnostic|未知诊断/);
      expect(text).toContain(lang==='en' ? 'Numeric bounds exclude every value.' : '上下界之间没有可用数值');
      expect(text).toContain(lang==='en' ? 'External schema references are not fetched' : '不会读取外部引用');
    } finally { f.unmount(); }
  });
  it.each([
    ['zh-CN', '尚未采集', '正在检查', '检查完成，候选已持久保存'],
    ['en', 'Not collected', 'Checking', 'Check complete; candidate persisted'],
  ] as const)('reports only real local checks in the %s header and clears the result with its source', async (lang, idle, running, complete) => {
    const settings = deferred<unknown>();
    const f = await mountSyncPanel(lang, { transport: input => input.operation === 'settings' ? settings.promise : undefined });
    const label = () => f.wrapper.get('[data-testid="sync-check-state"]').text();
    try {
      f.store.activate(localScope());
      f.store.selectSource(source.id);
      const loading = f.store.load();
      await f.flush();
      expect(f.store.busy).toBe(true);
      expect(label()).toBe(idle);
      settings.reject(new Error('SYNC_HOST_UNAVAILABLE'));
      await loading;
      await f.flush();
      expect(f.store.error).toBe('SYNC_HOST_UNAVAILABLE');
      expect(label()).toBe(idle);
      await f.startOldRequest();
      expect(label()).toBe(running);
      await f.completeOldRequest();
      expect(f.visibleCandidate()).toBeTruthy();
      expect(label()).toBe(complete);
      f.store.selectSource(id(84));
      await f.flush();
      expect(label()).toBe(idle);
    } finally { await f.completeOldRequest(); f.unmount(); }
  });
  it('drops the local cancellation target and ignores completion after switching source or project', async () => {
    const f = await mountSyncPanel();
    try {
      f.store.activate(localScope());
      await f.store.load();
      for (const change of [() => f.store.selectSource(id(84)), () => f.store.activate(localScope(id(86)))]) {
        await f.startOldRequest();
        expect(f.store.localCheckId).not.toBe('');
        change();
        await f.flush();
        expect(f.store.localCheckId).toBe('');
        await f.completeOldRequest();
        expect(f.visibleCandidate()).toBeNull();
        expect(f.wrapper.get('[data-testid="sync-check-state"]').text()).toBe('尚未采集');
      }
    } finally { await f.completeOldRequest(); f.unmount(); }
  });
  it.each([['SYNC_CANCELLED','已取消'], ['SYNC_SOURCE_BUSY','检查失败']])('reflects the local check outcome %s', async (code, expected) => {
    const f = await mountSyncPanel('zh-CN', {transport: input => input.operation === 'check' ? Promise.reject(new Error(code)) : undefined});
    try {
      f.store.activate(localScope());
      await f.store.load();
      await f.store.check();
      await f.flush();
      expect(f.wrapper.get('[data-testid="sync-check-state"]').text()).toBe(expected);
      expect(f.visibleCandidate()).toBeNull();
      expect(f.store.localCheckId).toBe('');
    } finally { f.unmount(); }
  });
  it('shows both new limits and selects at most one replacement for a generated case', async () => {
    const view = candidateView();
    const choices = [50,51].map((suggestion,index) => ({ apiId: id(20), apiName: 'Order', caseId: id(21), name: 'Generated 100',
      current: 'upper', next: 'invalid', field: 'body.quantity', keys: ['maximum'], suggestion, changeId: String(7 + index).repeat(64),
      replace: true as const, boundary: { previous: 100, limit: 50, adjacent: 51 } }));
    view.candidate.testImpacts = choices;
    const f = await mountSyncPanel('zh-CN', { transport: input => input.operation === 'candidate' ? Promise.resolve(view) : undefined });
    try {
      f.store.activate(localScope()); await f.store.load(); await f.flush();
      f.store.candidate = view; await f.flush();
      const impacts = f.wrapper.get('.sync-test-impacts');
      expect(impacts.text()).toContain('100 → 50');
      expect(impacts.text()).toContain('相邻越界值 51');
      expect(impacts.text()).toContain('更新生成用例');
      const options = impacts.findAll('[data-testid="sync-suggest-case"]');
      expect(f.store.decisions).toEqual([]);
      await options[0]!.setValue(true);
      await options[1]!.setValue(true);
      expect(f.store.decisions.filter(d => d.decision === 'take-source')).toEqual([{ changeId: choices[1]!.changeId, decision: 'take-source' }]);
      await options[1]!.setValue(false);
      expect(f.store.decisions.some(d => d.decision === 'take-source')).toBe(false);
    } finally { f.unmount(); }
  });

  it('keeps existing tests until a boundary suggestion is selected', async () => {
    const view = candidateView();
    const changeId = '8'.repeat(64);
    Object.assign(view.candidate, { testImpacts: [{ apiId: id(20), apiName: 'Order', caseId: id(21), name: 'Over 101',
      current: 'above', next: 'invalid', field: 'body.lines[1].quantity', keys: ['maximum'], suggestion: 51, changeId },
      { apiId: id(20), apiName: 'Order', caseId: id(22), name: 'Reply', current: 'assertion', next: 'assertion',
        field: '200 application/json.body[*].label', keys: ['minLength', 'pattern'] }] });
    const f = await mountSyncPanel('zh-CN', { transport: input => input.operation === 'candidate' ? Promise.resolve(view) : undefined });
    try {
      f.store.activate(localScope()); await f.store.load(); await f.flush();
      f.store.candidate = view; await f.flush();
      expect(f.wrapper.text()).toContain('Over 101');
      const impacts = f.wrapper.findAll('.sync-test-impacts li');
      expect(impacts[0]!.text()).toContain('正文.lines[1].quantity · 上界');
      expect(impacts[0]!.get('[title]').attributes('title')).toBe('body.lines[1].quantity · maximum');
      expect(impacts[1]!.text()).toContain('200 application/json.body[*].label · 最短字符数、正则模式');
      expect(impacts[1]!.get('[title]').attributes('title')).toBe('200 application/json.body[*].label · minLength, pattern');
      expect(f.wrapper.text()).toContain('51');
      expect(f.store.decisions).toHaveLength(0);
      await f.wrapper.get('[data-testid="sync-suggest-case"]').setValue(true);
      expect(f.store.decisions).toContainEqual({ changeId, decision: 'take-source' });
    } finally { f.unmount(); }
  });
  it('audit review owns one source save, freezes its form and exits only after its receipt', async () => {
    const pending = deferred<unknown>(), writes: any[] = [];
    const f = await mountSyncPanel('en', { transport: input => { if (input.operation === 'saveSource') { writes.push(input); return pending.promise; } } });
    try {
      f.store.activate(localScope()); await f.store.load(); await f.flush();
      await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      await f.wrapper.get('.sync-source-form input[type="url"]').setValue('https://synthetic.test/spec');
      await f.wrapper.get('.sync-source-form form').trigger('submit'); await f.wrapper.get('.sync-source-form form').trigger('submit');
      expect(writes).toHaveLength(1);
      expect(f.wrapper.get('[data-testid="sync-source-cancel"]').attributes('disabled')).toBeDefined();
      expect(f.wrapper.get('.sync-source-form fieldset').attributes('disabled')).toBeDefined();
      pending.resolve(writes[0].source); await f.flush();
      expect(f.wrapper.find('.sync-source-form').exists()).toBe(false);
    } finally { pending.resolve(writes[0]?.source); f.unmount(); }
  });
  it('audit review retains source input and identity after a failed save and does not leak an old failure into another project', async () => {
    const writes: any[] = [], old = deferred<unknown>(); let fail = true;
    const f = await mountSyncPanel('en', { transport: input => {
      if (input.operation === 'saveSource') { writes.push(input); return fail ? Promise.reject(Error('synthetic-save-failed')) : old.promise; }
    } });
    try {
      f.store.activate(localScope()); await f.store.load(); await f.flush();
      await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      await f.wrapper.get('.sync-source-form input[type="url"]').setValue('https://synthetic.test/spec');
      await f.wrapper.get('.sync-source-form form').trigger('submit'); await f.flush();
      expect(f.wrapper.text()).toContain('synthetic-save-failed');
      expect((f.wrapper.get('.sync-source-form input[type="url"]').element as HTMLInputElement).value).toBe('https://synthetic.test/spec');
      expect(f.wrapper.get('[data-testid="sync-source-cancel"]').attributes('disabled')).toBeUndefined();
      fail = false; await f.wrapper.get('.sync-source-form form').trigger('submit');
      expect(writes[1].source.id).toBe(writes[0].source.id);
      f.store.activate(localScope(id(99))); await f.store.load(); await f.flush();
      await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      old.reject(Error('old-project-failure')); await f.flush();
      expect(f.wrapper.text()).not.toContain('old-project-failure');
      expect((f.wrapper.get('.sync-source-form input[type="url"]').element as HTMLInputElement).value).toBe('');
    } finally { old.resolve(writes[1]?.source); f.unmount(); }
  });
  it('audit repair cancels a new source without persisting and allows a clean restart', async () => {
    const f = await mountSyncPanel('en');
    try {
      f.store.activate(localScope()); await f.store.load(); await f.flush();
      await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      await f.wrapper.get('.sync-source-form input[type="url"]').setValue('https://unfinished.test/spec');
      await f.wrapper.get('[data-testid="sync-source-cancel"]').trigger('click'); await f.flush();
      expect(f.wrapper.find('.sync-source-form').exists()).toBe(false);
      expect(f.savedSources()).toEqual([]);
      await f.wrapper.findAll('button').find(button => button.text() === 'Add source')!.trigger('click');
      expect((f.wrapper.get('.sync-source-form input[type="url"]').element as HTMLInputElement).value).toBe('');
    } finally { f.unmount(); }
  });
  it('R7 an unmounted project panel cannot publish a delayed action failure into the next scope', async () => {
    const f = await mountSyncPanel('en');
    await f.showCandidate('project-a');
    const pending = deferred<void>();
    const action = vi.spyOn(f.store, 'configureTool').mockImplementation(() => pending.promise);
    const git = f.wrapper.findAll('button').find(button => button.text() === 'Select Git')!;
    await git.trigger('click');
    expect(action).toHaveBeenCalledExactlyOnceWith('git');
    f.unmount();
    await f.switchProject('project-b');
    pending.reject(new Error('late project A failure'));
    await f.flush();
    expect(f.store.error).toBe('');
  });
  it.each([{ same: false, language: 'en' as const }, { same: true, language: 'zh-CN' as const }])('S03 adopts the latest candidate on Refresh retaining only verified decisions ($same, $language)', async ({ same, language }) => {
    let completed = false;
    const original = candidateView(), next = candidateView();
    original.candidate.stamp = { ...original.candidate.stamp, kind: 'online', assetVersion: '0' }; next.candidate.stamp = { ...next.candidate.stamp, kind: 'online', assetVersion: '0' };
    if (!same) { next.candidate.id = id(82); next.candidate.candidateDigest = '5'.repeat(64); next.candidate.changes[0]!.changeId = '6'.repeat(64); next.candidate.conflicts[0]!.changeId = '6'.repeat(64); next.candidate.changes[0]!.summaries.source = { kind: 'scalar', value: 'New upstream pets', truncated: false }; }
    const previous = { formatVersion: 1, checkId: id(80), sourceId: source.id, state: 'succeeded', candidateId: original.candidate.id, createdAtMs: 1793955900000, completedAtMs: 1793955900100, reasonCode: null };
    const status = () => ({ ...previous, checkId: id(81), state: completed ? 'succeeded' : 'running', candidateId: completed ? next.candidate.id : null, createdAtMs: 1793956009510, completedAtMs: completed ? 1793956009759 : null });
    const f = await mountSyncPanel(language, { transport: input => {
      if (input.operation === 'checks') return Promise.resolve({ formatVersion: 1, sourceId: source.id, current: completed ? null : status(), latestAttempt: status(), latestSuccess: completed ? status() : previous });
      if (input.operation === 'checkStatus') return Promise.resolve(status());
      if (input.operation === 'candidate') return Promise.resolve(input.candidateId === next.candidate.id && completed ? next : original);
      if (input.operation === 'detail') { const change = original.candidate.changes[0]!; return Promise.resolve({ ...input.request, entityKind: change.entityKind, entityId: change.entityId, assetPath: change.path, fieldPath: change.fieldPath, kind: 'absent' }); }
      return undefined;
    } });
    try {
      f.store.activate(onlineScope); await f.store.load(); await f.flush();
      await f.wrapper.get(`[data-change="${'1'.repeat(64)}"]`).setValue('keep-current'); await f.wrapper.get('[data-testid="sync-keep-confirm"]').setValue(true);
      await f.store.loadDetail('1'.repeat(64), 'current'); await f.flush(); expect(f.store.blockReason).toBe(''); expect(Object.keys(f.store.fixedDetails)).toHaveLength(1);
      completed = true;
      if (!same) {
        await f.store.readCheck(); await f.flush();
        expect(f.wrapper.get('[data-testid="sync-candidate"]').text()).toContain('Upstream pets');
        expect(f.wrapper.get('[data-testid="sync-candidate"]').text()).not.toContain('New upstream pets');
        expect(f.wrapper.get('[data-testid="sync-apply-reason"]').text()).toContain('A newer check result is available');
        expect(f.wrapper.get('[data-testid="sync-apply"]').attributes('disabled')).toBeDefined();
      }
      const refresh = f.wrapper.findAll('.sync-toolbar button').find(button => button.text() === (language === 'en' ? 'Refresh' : '刷新'))!;
      await refresh.trigger('click'); await f.flush();
      expect(f.store.candidate?.candidate.id).toBe(next.candidate.id); expect(f.store.decisions).toEqual(same ? [{ changeId: '1'.repeat(64), decision: 'keep-current' }] : []); expect(f.store.keepConfirmed).toBe(false); expect(f.store.fixedDetails).toEqual({}); expect(f.store.detailChangeId).toBe('');
      expect(f.wrapper.get('[data-testid="sync-apply"]').attributes('disabled')).toBeDefined(); expect(f.wrapper.text()).not.toContain('A newer check result is available');
    } finally { f.unmount(); }
  });
  it.each(['running', 'succeeded', 'failed'] as const)('I4 keeps the loaded online schedule form visible after a manual check becomes %s', async phase => {
    let started = false;
    const status = SyncCheckStatusSchema.parse({ formatVersion: 1, checkId: '00000000-0000-4000-8000-000000000051', sourceId: source.id, state: phase, candidateId: phase === 'succeeded' ? candidateView().candidate.id : null, createdAtMs: 1793956009510, completedAtMs: phase === 'running' ? null : 1793956009759, reasonCode: phase === 'failed' ? 'source-read-failed' : null, detailCode: phase === 'failed' ? 'SYNC_TLS_FAILED' : null });
    const f = await mountSyncPanel('en', { transport: input => {
      if (input.operation === 'check') { started = true; return Promise.resolve({ formatVersion: 1, checkId: status.checkId }); }
      if (input.operation === 'checkStatus') return Promise.resolve(status);
      if (input.operation === 'checks' && started) return Promise.resolve({ formatVersion: 1, sourceId: source.id, current: phase === 'running' ? status : null, latestAttempt: status, latestSuccess: phase === 'succeeded' ? status : null });
      if (input.operation === 'candidate') { const view = candidateView(); return Promise.resolve({ ...view, candidate: { ...view.candidate, stamp: { ...view.candidate.stamp, kind: 'online', assetVersion: '0' } } }); }
      return undefined;
    } });
    try {
      f.store.activate(onlineScope); await f.store.load(); await f.flush();
      const scheduleSection = () => f.wrapper.findAll('section').find(section => section.find('h3').exists() && section.find('h3').text() === 'Online scheduled checks')!;
      expect(scheduleSection().findAll('input').map(input => input.element.value)).toEqual(['0 0 * * * *', 'UTC', '']);
      await f.wrapper.get('[data-testid="sync-check"]').trigger('click'); await f.flush(); expect(f.store.checkStatus?.state).toBe(phase);
      expect(scheduleSection().findAll('input').map(input => input.element.value)).toEqual(['0 0 * * * *', 'UTC', '']);
      expect(scheduleSection().text()).toContain('Grant generation'); expect(scheduleSection().text()).toContain('Enable schedule');
      expect(f.wrapper.text()).toContain('Latest attempt'); expect(f.wrapper.text()).toContain('2026-11-06 09:06:49.510 UTC'); expect(f.applicationCalls()).toEqual([]); expect(f.scheduleWrites()).toEqual([]);
    } finally { f.unmount(); }
  });
  it.each([
    { language: 'zh-CN' as const, code: 'SYNC_CANCELLED', text: '检查已取消' },
    { language: 'en' as const, code: 'SYNC_CANCELLED', text: 'Check cancelled' },
    { language: 'en' as const, code: 'SYNC_TLS_FAILED', text: 'Source TLS verification failed; check trusted CAs and client certificates' },
    { language: 'en' as const, wrapper: 'SourceHostError', code: 'SYNC_READ_FAILED', text: 'Reading source content failed' },
    { language: 'zh-CN' as const, wrapper: 'SourceHostError', code: 'SYNC_READ_FAILED', text: '来源内容读取失败' },
  ])('I3 displays the existing $language reason for actual synchronization wrapper $code without internal IPC text', async ({ language, code, text, wrapper = 'Error' }) => {
    const f = await mountSyncPanel(language, { transport: input => input.operation === 'check' ? Promise.reject(Error(`Error invoking remote method 'synchronization:handle': ${wrapper}: ${code}`)) : undefined });
    try {
      await f.showCandidate('owned-local'); expect(f.wrapper.text()).toContain(text); expect(f.store.error).toBe(code);
      expect(f.wrapper.text()).not.toContain('Error invoking remote method'); expect(f.wrapper.text()).not.toContain('Operation unavailable'); expect(f.store.candidate).toBeNull(); expect(f.applicationCalls()).toEqual([]);
    } finally { f.unmount(); }
  });
  it.each([{ language: 'zh-CN' as const, wrapped: false, reason: '固定候选输出超出已配置的字节上限' }, { language: 'en' as const, wrapped: true, reason: 'Fixed candidate output exceeds the configured byte limit' }])('fix2 shows a declared online detail limit in $language using only IPC Error.message', async ({ language, wrapped, reason }) => {
    const remote = await onlineDetailFailure('SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED');
    const f = await mountSyncPanel(language, { transport: input => {
      if (input.operation !== 'detail') return undefined;
      return (async () => { try { return await remote.handle(input); } catch (error) { const text = (error as Error).message; throw new Error(wrapped ? `Error invoking remote method 'synchronization': Error: ${text}` : text); } })();
    } });
    try {
      f.store.activate(onlineScope); await f.store.load(); await f.flush(); f.store.candidate = candidateView(); await f.flush();
      const detail = f.wrapper.get('details[data-fixed-detail]'); (detail.element as HTMLDetailsElement).open = true;
      await detail.get('button[data-detail-side="source"]').trigger('click');
      await vi.waitFor(() => expect(detail.text()).toContain(reason));
      expect(f.wrapper.text()).not.toContain('PRIVATE SERVER BODY'); expect(f.store.intentId).toBe(''); expect(remote.requests).toEqual([remote.path]);
    } finally { f.unmount(); }
  });
  it('fix1 C I6 expands the actual protected three-sided asset documents beyond a 240-character common prefix', async () => {
    const prefix = 'Identical common prefix '.repeat(20);
    await withLocalSync(async local => {
      const f = await mountSyncPanel('en', { transport: input => {
        if (input.operation === 'sources') return Promise.resolve([local.source]);
        if (input.operation === 'check') return local.client.check(local.location, local.source.id);
        if (input.operation === 'detail') return local.client.detail(local.location, input.request);
      } });
      try {
        f.store.activate({ kind: 'local', root: local.root, locator: { workspaceId: '00000000-0000-4000-8000-000000000339', ...local.location } }); await f.store.load(); await f.store.check(); await f.flush();
        expect(f.wrapper.text()).not.toContain('BASELINE-TAIL'); expect(f.wrapper.text()).not.toContain('FIXED-LOCAL-TAIL'); expect(f.wrapper.text()).not.toContain('SOURCE-TAIL');
        const changedApi = f.store.candidate!.candidate.changes.find(change => change.path.endsWith('/api.yaml'))!;
        const detail = f.wrapper.get(`details[data-fixed-detail="${changedApi.changeId}"]`);
        (detail.element as HTMLDetailsElement).open = true;
        for (const button of detail.findAll('button[data-detail-side]')) {
          await button.trigger('click');
          await vi.waitFor(() => expect(Object.values(f.store.fixedDetails).some(value => value.side === button.attributes('data-detail-side'))).toBe(true), { timeout: 12000 });
          await f.flush();
          expect(Object.values(f.store.detailErrors).filter(Boolean)).toEqual([]);
        }
        expect(f.wrapper.text()).toContain('BASELINE-TAIL'); expect(f.wrapper.text()).toContain('FIXED-LOCAL-TAIL'); expect(f.wrapper.text()).toContain('SOURCE-TAIL'); expect(f.wrapper.text()).toContain('/metadata/description');
      } finally { f.unmount(); }
    }, { baseline: prefix + 'BASELINE-TAIL', local: prefix + 'FIXED-LOCAL-TAIL', source: prefix + 'SOURCE-TAIL' });
  });
  it.each(['direct', 'proxy'])('fix1 B I5 stores a strict %s network credential from semantic fields in the current online project', async kind => {
    const puts: Parameters<ApiccApi['onlineExecution']>[0][] = [];
    const api = { onlineExecution: async (input: Parameters<ApiccApi['onlineExecution']>[0]) => { puts.push(input); return { ok: true }; } } as unknown as ApiccApi;
    const f = await mountSyncPanel('en', { api });
    try { f.store.activate(onlineScope); await f.store.load(); await f.flush(); await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
      const purpose = f.wrapper.findAll('label').find(label => label.text().startsWith('Material purpose'))!.get('select');
      expect(purpose.findAll('option').map(option => option.attributes('value'))).toContain('networkProfileRef');
      const networkRef = f.wrapper.findAll('label').find(label => label.text().startsWith('Network profile reference'))!.get('input'); await networkRef.setValue('owned-network'); await purpose.setValue('networkProfileRef');
      await f.wrapper.get('[data-testid="sync-network-kind"]').setValue(kind); await f.wrapper.get('[data-testid="sync-network-name"]').setValue('Owned source route'); await f.wrapper.get('[data-testid="sync-network-origin"]').setValue('https://source.test');
      await f.wrapper.get('[data-testid="sync-network-ca"]').setValue('OWNED CA PEM'); await f.wrapper.get('[data-testid="sync-network-client-cert"]').setValue('OWNED CLIENT CERT'); await f.wrapper.get('[data-testid="sync-network-client-key"]').setValue('OWNED CLIENT KEY');
      if (kind === 'proxy') { await f.wrapper.get('[data-testid="sync-network-proxy-url"]').setValue('https://proxy.test:8443'); await f.wrapper.get('[data-testid="sync-network-proxy-user"]').setValue('proxy-user'); await f.wrapper.get('[data-testid="sync-network-proxy-password"]').setValue('owned-proxy-password'); await f.wrapper.get('[data-testid="sync-network-proxy-ca"]').setValue('OWNED PROXY CA'); }
      await f.wrapper.get('[data-testid="sync-network-save"]').trigger('click'); await f.flush(); expect(puts).toHaveLength(1);
      const put = puts[0]!; expect(put).toMatchObject({ operation: 'credential', action: 'put', expectedVersion: '0', storage: 'project', context: onlineScope.kind === 'online' ? onlineScope.context : null, contractProjectId: '00000000-0000-4000-8000-000000000001', ref: { id: 'owned-network', policy: 'test-auto' } });
      if (put.operation !== 'credential') throw Error('invalid fixture'); const material = SyncNetworkCredentialSchema.parse(JSON.parse(put.value!));
      expect(material.profile).toMatchObject({ kind, name: 'Owned source route', targetTlsBindings: [{ origin: 'https://source.test', tls: { caPems: ['OWNED CA PEM'], clientCertPems: ['OWNED CLIENT CERT'], clientKeyPem: 'OWNED CLIENT KEY' } }] });
      expect(put).not.toHaveProperty('version'); expect(f.wrapper.get('[data-testid="sync-network-client-key"]').element).toHaveProperty('value', ''); expect(f.wrapper.text()).not.toContain('OWNED CLIENT KEY');
    } finally { f.unmount(); }
  });
  it.each(['failure', 'success'])('fix1 A I3 a late source-save %s cannot affect a new project editor or error', async outcome => {
    const late = deferred<unknown>(), entered = deferred<void>();
    const f = await mountSyncPanel('en', { transport: input => { if (input.operation === 'saveSource') { entered.resolve(); return late.promise; } } });
    try { await f.showCandidate('project-a'); await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click'); await f.wrapper.get('form').trigger('submit'); await entered.promise;
      await f.switchProject('project-b'); await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click'); f.store.error = 'new-project-error';
      if (outcome === 'failure') late.reject(Error('old-source-save-error')); else late.resolve({ ...source, revision: '2' }); await f.flush();
      expect(f.store.error).toBe('new-project-error'); expect(f.wrapper.find('.sync-source-form form').exists()).toBe(true); expect(f.wrapper.text()).not.toContain('old-source-save-error');
    } finally { f.unmount(); }
  });
  it.each(['zh-CN', 'en'] as const)('renders business B/L/R values and unresolved reasons in %s', async language => {
    const f = await mountSyncPanel(language); try { await f.showCandidate('project-a'); const text = f.wrapper.text();
      expect(text).toContain(language === 'en' ? 'Confirmed baseline B' : '已确认基线 B'); expect(text).toContain('Baseline pets'); expect(text).toContain('Local pets'); expect(text).toContain('Upstream pets');
      expect(text).toContain(language === 'en' ? 'Choose a decision for every change' : '请为每项变更选择决策'); expect(f.wrapper.get('[data-testid="sync-apply"]').attributes('disabled')).toBeDefined(); expect(f.wrapper.find('pre').exists()).toBe(false);
    } finally { f.unmount(); }
  });
  it('clears the old candidate when project scope changes', async () => {
    const f = await mountSyncPanel(); try { await f.showCandidate('project-a'); expect(f.visibleCandidate()).not.toBeNull(); await f.startOldRequest(); await f.switchProject('project-b'); expect(f.visibleCandidate()).toBeNull(); await f.completeOldRequest(); expect(f.visibleCandidate()).toBeNull(); expect(f.applicationCalls()).toHaveLength(0); } finally { f.unmount(); }
  });
  it('shows actual stale and missing-tool reasons without opening advanced data', async () => {
    const f = await mountSyncPanel('en'); try { await f.showCandidate('project-a'); f.store.candidate = { ...candidateView(), applicable: false, reasonCode: 'candidate-expired' }; await f.flush();
      expect(f.wrapper.text()).toContain('Candidate expired'); expect(f.wrapper.text()).toContain('Git is not installed'); expect(f.wrapper.text()).toContain('Only the approved host, port and IP addresses'); expect(f.wrapper.get('[data-testid="sync-apply"]').attributes('disabled')).toBeDefined();
    } finally { f.unmount(); }
  });
  it('clears search with focus retained and keeps long content in a local scroll region', async () => {
    const f = await mountSyncPanel(); try { await f.showCandidate('project-a'); const input = f.wrapper.get<HTMLInputElement>('[data-testid="sync-search"]'); await input.setValue('pets'); await f.wrapper.get('[data-testid="sync-clear"]').trigger('click'); expect(input.element.value).toBe(''); expect(document.activeElement).toBe(input.element);
      expect(getComputedStyle(f.wrapper.get('.sync-scroll').element).overflowY).toBe('auto');
    } finally { f.unmount(); }
  });
  it('disables application until every change is decided and keeping current is confirmed', async () => {
    const f = await mountSyncPanel('en'); try { await f.showCandidate('project-a'); expect(f.wrapper.get('[data-testid="sync-apply"]').attributes('disabled')).toBeDefined();
      f.store.decide({ changeId: '1'.repeat(64), decision: 'keep-current' }); await f.flush(); expect(f.wrapper.get('[data-testid="sync-apply"]').attributes('disabled')).toBeDefined();
      f.store.keepConfirmed = true; await f.flush(); expect(f.wrapper.get('[data-testid="sync-apply"]').attributes('disabled')).toBeUndefined();
    } finally { f.unmount(); }
  });
  it('uses a local scroll region for a long diff', async () => { const f = await mountSyncPanel(); try { await f.showCandidate('project-a'); expect(getComputedStyle(f.wrapper.get('.sync-scroll').element).overflowY).toBe('auto'); } finally { f.unmount(); } });
  it('saves a legal source through semantic fields and exposes actual unavailable material status', async () => {
    const f = await mountSyncPanel('en'); try { await f.showCandidate('project-a'); await f.wrapper.get('[data-testid="sync-edit-source"]').trigger('click');
      expect(f.wrapper.text()).toContain('Unavailable'); const input = f.wrapper.get('input[type="url"]'); await input.setValue('https://source.test/revised.yaml'); await f.wrapper.get('form').trigger('submit'); await f.flush();
      expect(f.savedSources()).toHaveLength(1); expect(f.savedSources()[0]).toMatchObject({ operation: 'saveSource', expectedRevision: '1', source: { revision: '2', url: 'https://source.test/revised.yaml', schedule: { enabled: false } } });
      expect(f.store.selectedSource?.kind === 'url' && f.store.selectedSource.url).toBe('https://source.test/revised.yaml');
    } finally { f.unmount(); }
  });
  it.each(["", "0 0 9 * * *"])("disables and resumes the saved schedule without submitting draft %s",async expression=>{
    const f=await mountSyncPanel("en");
    try {
      f.store.activate(onlineScope); await f.store.load(); await f.flush();
      const expiry=f.wrapper.get<HTMLInputElement>('[data-testid=sync-until]');
      const savedExpiry="2099-01-06T16:00:00Z";
      await expiry.setValue(savedExpiry);
      await f.wrapper.findAll('button').find(button=>button.text()==='Enable schedule')!.trigger('click');
      await f.flush();
      const saved = f.store.schedule!.rule.expression;
      const input = f.wrapper.findAll('input').find(field=>field.element.value===saved)!;
      await input.setValue(expression);
      await expiry.setValue("2099-12-24T16:00:00Z");
      await f.wrapper.get('[data-testid=sync-disable-saved]').trigger('click'); await f.flush();
      expect(f.scheduleWrites()[1]).toMatchObject({enabled:false,rule:{expression:saved}});
      expect(f.wrapper.get('[data-testid=sync-resume-saved]').text()).toContain("2099-01-06");
      expect(input.element.value).toBe(expression);
      await f.wrapper.get('[data-testid=sync-resume-saved]').trigger('click'); await f.flush();
      expect(f.scheduleWrites()[2]).toMatchObject({enabled:true,rule:{expression:saved},validUntilUtc:savedExpiry});
      expect(expiry.element.value).toBe("2099-12-24T16:00:00Z");
      expect(input.element.value).toBe(expression);
    } finally { f.unmount(); }
  });
  it('consumes finite schedule facts and explicitly authorizes the current actor without guessing a next time', async () => {
    const f = await mountSyncPanel('en'); try { f.store.activate(onlineScope); await f.store.load(); await f.flush(); const text = f.wrapper.text();
      expect(text).toContain('Private server source host'); expect(text).toContain('Captured material rotated or was removed'); expect(text).toContain('Next occurrence: not calculated'); expect(text).toContain('Earlier intervals were skipped'); expect(text).toContain('2026-11-06 16:00:00.123 UTC'); expect(text).toContain('Executed subject');
      const authorize = f.wrapper.findAll('button').find(button => button.text() === 'Enable schedule')!; await authorize.trigger('click'); await f.flush();
      expect(f.scheduleWrites()).toHaveLength(1); expect(f.scheduleWrites()[0]).toMatchObject({ operation: 'saveSchedule', expectedSourceRevision: '1', expectedGeneration: '0', enabled: true }); expect(f.store.schedule?.subjectUserId).toBe('7');
      expect(authorize.text()).toBe('Reauthorize');
    } finally { f.unmount(); }
  });
  it('shows units, effective provenance and invalid-policy repair reasons in the main view', async () => {
    const f = await mountSyncPanel('en'); try { f.store.activate(onlineScope); await f.store.load(); await f.flush();
      expect(f.wrapper.text()).toContain('Maximum history entries per source'); expect(f.wrapper.text()).toContain('100 entries/source'); expect(f.wrapper.text()).toContain('5 MiB'); expect(f.wrapper.text()).toContain('Value source');
      f.store.policy = { ...policyView(), status: 'invalid', effective: null, reasonCode: 'SYNC_POLICY_INVALID' } as typeof f.store.policy; await f.flush(); expect(f.wrapper.text()).toContain('An administrator must repair saved values'); expect(f.wrapper.get('[data-testid="sync-check"]').attributes('disabled')).toBeDefined();
    } finally { f.unmount(); }
  });
  it('explains a known source byte-limit failure in visible business language', async () => {
    const f = await mountSyncPanel('en'); try { await f.showCandidate('project-a'); f.store.error = 'SYNC_SOURCE_TOO_LARGE'; await f.flush(); expect(f.wrapper.text()).toContain('Source document exceeds the configured byte limit'); } finally { f.unmount(); }
  });
});

it.each(['apitern-recovery','apicc-recovery'])('locates an online sync failure on the original revision, cancels then starts one reviewed check (%s)',async prefix=>{
  let checked=0;
  const failed={formatVersion:1,checkId:id(81),sourceId:source.id,state:'failed',candidateId:null,createdAtMs:1000,completedAtMs:2000,reasonCode:'source-read-failed'};
  const f=await mountSyncPanel('en',{ transport:input=>{
    if(input.operation==='checkStatus')return Promise.resolve(failed);
    if(input.operation==='check'){checked++;return Promise.resolve({formatVersion:1,checkId:failed.checkId});}
    return undefined;
  }});
  try{
    f.store.activate(onlineScope);await f.store.load();await f.flush();
    const base='https://control.test/api/v1#'+prefix+'/1/11/33/sync/'+source.id+'/';
    await f.wrapper.get('[data-testid=ops-toggle]').trigger('click');
    const valid=base+'1/'+failed.checkId;
    for(const text of [valid.replace('control.test','other.test'),valid.replace('/11/33/','/99/33/'),
      valid.replace('/11/33/','/11/99/'),valid.replace(prefix,prefix+'x'),base+'2/'+failed.checkId,valid]){
      await f.wrapper.get('[data-testid=ops-location]').setValue(text);
      await f.wrapper.get('[data-testid=ops-open]').trigger('click');await f.flush();
      expect(f.wrapper.find('[data-testid=sync-recovery]').exists()).toBe(text===valid);
    }
    await f.wrapper.get('[data-testid=sync-check]').trigger('click');
    await f.wrapper.get('[data-testid=sync-retry-cancel]').trigger('click');
    expect(checked).toBe(0);
    await f.wrapper.get('[data-testid=sync-check]').trigger('click');
    await f.wrapper.get('[data-testid=sync-retry-confirm]').trigger('click');await f.flush();
    expect(checked).toBe(1);
    expect(f.applicationCalls()).toEqual([]);
    expect(f.scheduleWrites()).toEqual([]);
  }finally{f.unmount();}
});
