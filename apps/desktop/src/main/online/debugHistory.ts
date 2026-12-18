import { createHash } from 'node:crypto';
import type { createDesktopDebugHistoryStore } from '../debugHistory.js';
import type { DebugResult, DebugIdentity } from '@apicc/core';
import type { OnlineExecutionContext } from '../../shared/online/execution.js';

type History = ReturnType<typeof createDesktopDebugHistoryStore>;
export function onlineDebugHistoryOwner(context: OnlineExecutionContext, locator: DebugIdentity) {
  return createHash('sha256').update(JSON.stringify(['online-debug-history-v1', context.serverId.replace(/\/$/, ''), context.ownerId,
    context.scope.workspaceId, context.scope.groupId, context.scope.projectId,
    locator.workspaceId, locator.groupId, locator.projectId, locator.collectionId, locator.folderIds, locator.apiId])).digest('hex');
}

/** Persists Core's safe projection in an authenticated, interface-scoped partition. */
export function createOnlineDebugHistory(getStore: () => History, getPreferences?: History['getPreferences']) {
  const writes = new Map<string, Promise<void>>();
  return {
    list: (context: OnlineExecutionContext, locator: DebugIdentity, offset = 0) =>
      getStore().listOwned(onlineDebugHistoryOwner(context, locator), { limit: 50, offset }),
    read: (context: OnlineExecutionContext, locator: DebugIdentity, id: string) =>
      getStore().getOwned(id, onlineDebugHistoryOwner(context, locator)),
    async remember(context: OnlineExecutionContext, result: DebugResult, verifiedOwner?: DebugIdentity) {
      const locator=result.source.sourceKind==='asset' && 'locator' in result.source ? result.source.locator
        : result.source.sourceKind==='unavailable'?verifiedOwner:undefined;
      if(!locator)return;
      // Storage ownership is separate; the user's recording and retention policy is shared.
      if (getPreferences) {
        const state = await getPreferences();
        if (state.diagnostics.length) throw new Error('debug-history-preferences-unavailable');
        if (!state.preferences.enabled) return;
        const store = getStore();
        const current = await store.getPreferences();
        if (current.diagnostics.length || JSON.stringify(current.preferences) !== JSON.stringify(state.preferences)) {
          await store.updatePreferences(state.preferences);
        }
      }
      const ownerKey = onlineDebugHistoryOwner(context, locator);
      const key = JSON.stringify([ownerKey, result.runId]);
      const prior = writes.get(key);
      if (prior) return prior;
      const pending = (async () => {
        const existing = await getStore().listOwned(ownerKey, { runId: result.runId, limit: 1 });
        if (!existing.items.length) await getStore().append(result, { ownerKey });
      })();
      writes.set(key, pending);
      try { await pending; } finally { if (writes.get(key) === pending) writes.delete(key); }
    },
  };
}
