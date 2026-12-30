import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DebugResultSchema } from '@apitern/core/schema';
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
      const key=createHash("sha256").update(JSON.stringify(["online-debug-history-v1",context.serverId,context.ownerId,
        "11","22","33","11","22","contract","module",[],"api"])).digest("hex");
      const legacy = await createDesktopDebugHistoryStore({privateRoot:root}).append({...result, runId:"from-v1"}, {ownerKey:key});
      const removed="collections/module/apis/api/api.yaml", added="collections/new-module/folders/new-folder/apis/api/api.yaml";
      await first.noteMoves(context, "contract", [removed], [added]);
      const next=open(), location={...locator,collectionId:"new-module",folderIds:["new-folder"]};
      expect((await next.list(context,location)).items.map(row=>row.runId)).toEqual(["from-v1"]);
      expect((await next.read(context,location,legacy!.historyId)).record?.result.runId).toBe("from-v1");
      expect((await next.list({...context,ownerId:"unrelated"},location)).items).toHaveLength(0);
      expect((await next.list(context,{...location,apiId:"unrelated"})).items).toHaveLength(0);
      await createDesktopDebugHistoryStore({privateRoot:root}).delete(legacy!.historyId);
      await Promise.all([first.remember(context, result), first.remember(context, result)]);
      const reopened = open();
      await reopened.remember(context, result);
      const page = await reopened.list(context, locator);
      expect(page.items).toHaveLength(1);
      const id = page.items[0]!.historyId;
      expect((await reopened.read(context, locator, id)).record?.result.runId).toBe('recorded-run');
      const moved={...locator,collectionId:'new-module',folderIds:['new-folder']};
      const restored = await reopened.list(context,moved);
      expect(restored.items.map(item=>item.runId)).toEqual(['recorded-run']);
      expect((await reopened.read(context,moved,id)).record?.result).toMatchObject({source:{sourceKind:"asset", locator, sourceApiRevision:"api-v1"}});
      for (const other of [{ ...context, ownerId: '8' }, { ...context, serverId: 'https://other.test/api/v1' }, { ...context, scope: { ...context.scope, projectId: '44' } }]) {
        expect((await reopened.list(other, locator)).items).toHaveLength(0);
        expect((await reopened.read(other, locator, id)).record).toBeNull();
      }
      expect((await reopened.list(context, { ...locator, apiId: 'another-api' })).items).toHaveLength(0);
      expect((await reopened.read(context, { ...locator, apiId: 'another-api' }, id)).record).toBeNull();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
