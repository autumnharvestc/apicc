import { createHash } from 'node:crypto';
import type { createDesktopDebugHistoryStore } from '../debugHistory.js';
import type { DebugResult, DebugIdentity } from '@apitern/core';
import type { OnlineExecutionContext } from '../../shared/online/execution.js';

type History = ReturnType<typeof createDesktopDebugHistoryStore>;
function legacyOwner(context: OnlineExecutionContext, locator: DebugIdentity) {
  return createHash('sha256').update(JSON.stringify(['online-debug-history-v1', context.serverId.replace(/\/$/, ''), context.ownerId,
    context.scope.workspaceId, context.scope.groupId, context.scope.projectId,
    locator.workspaceId, locator.groupId, locator.projectId, locator.collectionId, locator.folderIds, locator.apiId])).digest('hex');
}

// Contract IDs are project-wide identities. Folder and module are mutable locations.
export function onlineDebugHistoryOwner(context: OnlineExecutionContext, locator: DebugIdentity) {
  return createHash('sha256').update(JSON.stringify(['online-debug-history-v2', context.serverId.replace(/\/$/, ''), context.ownerId,
    context.scope.workspaceId, context.scope.groupId, context.scope.projectId,
    locator.workspaceId, locator.groupId, locator.projectId, locator.apiId])).digest('hex');
}

/** Persists Core's safe projection in an authenticated, interface-scoped partition. */
export function createOnlineDebugHistory(getStore: () => History, getPreferences?: History['getPreferences']) {
  const writes = new Map<string, Promise<void>>();
  async function previousKey(context:OnlineExecutionContext, locator:DebugIdentity) {
    const key=onlineDebugHistoryOwner(context,locator);
    const first=await getStore().originalLocation(key);
    // Recompute from the authenticated caller. Never trust a stored owner hash.
    return legacyOwner(context, first && onlineDebugHistoryOwner(context,first)===key ? first : locator);
  }
  return {
    async noteMoves(context:OnlineExecutionContext,projectId:string,removed:string[],added:string[]) {
      const pattern=/^collections\/([^/]+)((?:\/folders\/[^/]+)*)\/apis\/([^/]+)\/api\.yaml$/;
      const ids=new Set(added.map(path=>pattern.exec(path)?.[3]).filter(Boolean));
      const store=getStore();
      for (const path of removed) {
        const old=pattern.exec(path);
        if(!old||!ids.has(old[3]))continue;
        const locator={workspaceId:context.scope.workspaceId,groupId:context.scope.groupId,projectId,
          collectionId:old[1]!,folderIds:old[2]!.split("/folders/").slice(1),apiId:old[3]!};
        const key=onlineDebugHistoryOwner(context,locator);
        const prior=await store.listOwned(legacyOwner(context,locator),{limit:1});
        if(prior.items.length)await store.rememberOriginalLocation(key,locator);
      }
    },
    async list(context: OnlineExecutionContext, locator: DebugIdentity, offset = 0) {
      return getStore().listOwned(onlineDebugHistoryOwner(context, locator), { limit: 50, offset }, await previousKey(context,locator));
    },
    async read(context: OnlineExecutionContext, locator: DebugIdentity, id: string) {
      const store = getStore();
      const current = await store.getOwned(id, onlineDebugHistoryOwner(context, locator));
      if (current.record) return current;
      const old = await store.getOwned(id, await previousKey(context, locator));
      return old.record ? old : current;
    },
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
        const existing = await getStore().listOwned(ownerKey, { runId: result.runId, limit: 1 }, await previousKey(context,locator));
        if (!existing.items.length) await getStore().append(result, { ownerKey });
      })();
      writes.set(key, pending);
      try { await pending; } finally { if (writes.get(key) === pending) writes.delete(key); }
    },
  };
}
