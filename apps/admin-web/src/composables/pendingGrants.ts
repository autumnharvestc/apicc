import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { z } from 'zod';
import { defaultApiBaseUrl } from '../api/client.js';
import type { PolicyScope } from '../api/collaboration.js';

const Entry = z.object({
  publication: z.string().min(1), grant: z.string().optional(),
  intent: z.string().uuid(), startedAt: z.number().int().nonnegative(),
}).strict();
type GrantIntent = z.infer<typeof Entry>;

// One record per intent. The oldest pending intent for a publication is reconciled first. Never persist the result, which may carry a one-time key.
export function usePendingGrants(incoming: { userId?: string; scope: PolicyScope }) {
  const pending = ref<Record<string, GrantIntent>>({});
  const unavailable = ref(false);
  const prefix = computed(() => {
    const { userId, scope: { workspaceId, projectId } } = incoming;
    if (!userId || !workspaceId || !projectId) return '';
    return 'apicc.grants.pending.' + JSON.stringify([defaultApiBaseUrl(), userId, workspaceId, projectId]) + '.';
  });
  const owners = new WeakMap<GrantIntent, string>();
  let disposed = false;
  function restore() {
    unavailable.value = false;
    pending.value = {};
    if (!prefix.value) return;
    try {
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix.value)) continue;
        const entry = Entry.parse(JSON.parse(localStorage.getItem(key)!));
        const legacy = prefix.value + entry.publication;
        if (key !== legacy && key !== legacy + '.' + entry.intent) continue;
        const previous = pending.value[entry.publication];
        if (!previous || previous.startedAt > entry.startedAt) pending.value[entry.publication] = entry;
      }
    } catch { unavailable.value = true; }
  }
  async function begin(publication: string, grant?: string, current = () => true) {
    const owner = prefix.value;
    if (!owner || disposed) return;
    const reserve = () => {
      if (owner !== prefix.value || disposed || !current()) return;
      restore();
      if (unavailable.value || pending.value[publication]) return;
      const entry = { publication, grant, intent: crypto.randomUUID(), startedAt: Date.now() };
      localStorage.setItem(owner + publication + '.' + entry.intent, JSON.stringify(entry));
      owners.set(entry, owner);
      pending.value[publication] = entry;
      return entry;
    };
    try {
      // With no Web Locks support, intent-specific keys still prevent lost receipts.
      return navigator.locks ? await navigator.locks.request(owner + publication, reserve) : reserve();
    } catch { if (owner === prefix.value) unavailable.value = true; }
  }
  function finish(entry: GrantIntent) {
    const legacy = (owners.get(entry) ?? prefix.value) + entry.publication;
    try {
      for (const key of [legacy + '.' + entry.intent, legacy]) {
        const saved = localStorage.getItem(key);
        if (saved && Entry.parse(JSON.parse(saved)).intent === entry.intent) localStorage.removeItem(key);
      }
      restore();
    } catch { unavailable.value = true; }
  }
  watch(prefix, restore, { immediate: true, flush: 'sync' });
  const sync = (event: StorageEvent) => { if (event.key?.startsWith(prefix.value)) restore(); };
  window.addEventListener('storage', sync);
  onBeforeUnmount(() => { disposed = true; window.removeEventListener('storage', sync); });
  return { pending, unavailable, begin, finish };
}
