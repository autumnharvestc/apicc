import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DebugResultSchema } from '@apicc/core/schema';
import { createDesktopDebugHistoryStore } from '../../../src/main/debugHistory.js';
import { createOnlineDebugHistory } from '../../../src/main/online/debugHistory.js';

describe('online debug history ownership', () => {
  it('persists across host restart without mixing accounts, servers, projects or interfaces', async () => {
    const root = await mkdtemp(join(tmpdir(), 'apicc-online-history-'));
    const context = { serverId: 'https://team.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } };
    const locator = { workspaceId: '11', groupId: '22', projectId: 'contract', collectionId: 'module', folderIds: [], apiId: 'api' };
    const time = '2026-11-24T00:00:00.000Z';
    const result = DebugResultSchema.parse({ runId: 'recorded-run', source: { sourceKind: 'asset', locator, sourceApiRevision: 'api-v1' },
      sourceProjectRevision: 'project-v1', executionSnapshotRevision: 'snapshot-v1', mode: 'request', startedAt: time, finishedAt: time,
      run: { collectionName: 'Orders', startedAt: time, finishedAt: time, total: 0, passed: 0, failed: 0 },
      outcomes: [], exchanges: [], exchangeTotal: 0, omittedExchangeCount: 0,
      replay: { mode: 'request', sourceKind: 'asset', locator, parameters: {}, fields: [], available: false }, console: [], warnings: [],
    });
    const open = () => createOnlineDebugHistory(() => createDesktopDebugHistoryStore({ privateRoot: root }));
    try {
      const first = open();
      await Promise.all([first.remember(context, result), first.remember(context, result)]);
      const reopened = open();
      await reopened.remember(context, result);
      const page = await reopened.list(context, locator);
      expect(page.items).toHaveLength(1);
      const id = page.items[0]!.historyId;
      expect((await reopened.read(context, locator, id)).record?.result.runId).toBe('recorded-run');
      for (const other of [{ ...context, ownerId: '8' }, { ...context, serverId: 'https://other.test/api/v1' }, { ...context, scope: { ...context.scope, projectId: '44' } }]) {
        expect((await reopened.list(other, locator)).items).toHaveLength(0);
        expect((await reopened.read(other, locator, id)).record).toBeNull();
      }
      expect((await reopened.list(context, { ...locator, apiId: 'another-api' })).items).toHaveLength(0);
      expect((await reopened.read(context, { ...locator, apiId: 'another-api' }, id)).record).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
