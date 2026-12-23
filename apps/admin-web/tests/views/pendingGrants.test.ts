import { afterEach, expect, it, vi } from 'vitest';
import { defineComponent, reactive } from 'vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { usePendingGrants } from '../../src/composables/pendingGrants.js';

enableAutoUnmount(afterEach);
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

function tab() {
  const identity = reactive({ userId: '7', scope: { workspaceId: '1', projectId: '2' } });
  let state!: ReturnType<typeof usePendingGrants>;
  mount(defineComponent({setup() { state = usePendingGrants(identity); return () => null; }}));
  return { ...state, identity };
}

it('C13 serializes two tabs on the same publication and rechecks the caller after waiting', async () => {
  const callbacks: (() => void)[] = [];
  const request = vi.fn((_name:string, fn:() => unknown) => new Promise(resolve => callbacks.push(() => resolve(fn()))));
  vi.stubGlobal('navigator', {locks:{request}});
  const a = tab(), b = tab();
  const first = a.begin('41'), second = b.begin('41');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0]![0]).toBe(request.mock.calls[1]![0]);
  expect(localStorage.length).toBe(0);
  callbacks.shift()!(); callbacks.shift()!();
  const created = (await first)!;
  expect(await second).toBeUndefined();
  expect(Object.keys(localStorage)[0]).toContain(created.intent);
  expect(tab().pending.value['41']?.intent).toBe(created.intent);
  const third = b.begin('42');
  b.identity.userId = '8';
  callbacks.shift()!();
  expect(await third).toBeUndefined();
  a.finish(created);
  expect(localStorage.length).toBe(0);
});

it('C13 recovers each distinct in-flight operation even after a concurrent fallback write', async () => {
  const a = tab();
  const original = (await a.begin('41'))!;
  const key = Object.keys(localStorage)[0]!;
  const second = {...original, intent:crypto.randomUUID(), startedAt:original.startedAt + 1};
  localStorage.setItem(key.replace(original.intent, second.intent), JSON.stringify(second));
  const reopened = tab();
  expect(reopened.pending.value['41']?.intent).toBe(original.intent);
  reopened.finish(original);
  expect(reopened.pending.value['41']?.intent).toBe(second.intent);
  reopened.finish(second);
  expect(localStorage.length).toBe(0);
});
