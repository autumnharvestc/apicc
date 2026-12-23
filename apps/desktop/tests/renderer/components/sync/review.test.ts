// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { mountSyncPanel, id, candidateView, localScope, onlineScope, receipt, source } from './fixtures.js';
import type { SynchronizationInput } from '../../../../src/shared/synchronization.js';
import type { ApiccApi } from '../../../../src/shared/types.js';
import { SyncHistoryEntrySchema } from '@apicc/core/sync/shared';

const onlineStamp = (assetVersion: string) => ({ ...candidateView().candidate.stamp, kind: 'online' as const, assetVersion });
const content = { digest: 'a'.repeat(64), bytes: 12, contentType: 'application/vnd.apicc.sync-files+json' };
const digest = { definitionRevision: 'a'.repeat(64), manifestDigest: 'b'.repeat(64) };
const history = SyncHistoryEntrySchema.parse({ formatVersion: 1, id: id(10), sourceId: source.id, projectId: id(1),
  intentId: id(8), operationKind: 'apply', actor: { id: '7', name: 'Member' }, createdAtMs: 1793980800123,
  beforeStamp: onlineStamp('1'), afterStamp: onlineStamp('2'), upstream: candidateView().candidate.upstream,
  before: digest, after: digest, rollback: { beforeContent: content, afterContent: content }, integritySha256: 'e'.repeat(64) });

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
      digest: 'e'.repeat(64), stamp: onlineStamp('2'), changes: [{ kind: 'api', operation: 'remove', fields: [], current: 'Pets · GET /pets', restored: null }] });
  } });
  try {
    f.store.activate(onlineScope); f.store.assetVersion = '1'; await f.flush();
    const view = candidateView(); view.candidate.stamp = onlineStamp('1'); f.store.candidate = view;
    f.store.decide({ changeId: '1'.repeat(64), decision: 'take-source' }); await f.store.apply(); await f.flush();
    expect(f.store.assetVersion).toBe('1');
    expect(f.wrapper.get('[data-testid="sync-version"]').text()).toContain('Committed revision 2');
    expect(f.wrapper.findAll('.sync-history li')).toHaveLength(1);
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
