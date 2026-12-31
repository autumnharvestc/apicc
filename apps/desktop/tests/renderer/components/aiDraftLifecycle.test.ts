// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { h, shallowRef } from 'vue';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { useEditorStore } from '../../../src/renderer/src/stores/editor.js';
import { createAiStore } from '../../../src/renderer/src/stores/ai.js';
import AiConnections from '../../../src/renderer/src/components/ai/AiConnections.vue';
import AiModels from '../../../src/renderer/src/components/ai/AiModels.vue';
import AiBudgets from '../../../src/renderer/src/components/ai/AiBudgets.vue';
import AiConfigDialog from '../../../src/renderer/src/components/AiConfigDialog.vue';
import { createSafeAiSettingsFixture } from '../fixtures/aiSettings.js';
import type { AiProviderTemplate } from '@apitern/core';
import type { AiSettingsWriteInput } from '../../../src/shared/ai/contract.js';

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());
const provider: AiProviderTemplate = { id: 'synthetic-template', formatVersion: 1, revision: 2, name: 'Synthetic', baseUrl: 'https://synthetic.test/v1', auth: { kind: 'bearer' }, headers: {}, protocols: ['openai-chat-completions'], defaultProtocol: 'openai-chat-completions', modelDiscovery: true };
async function setup() {
  const fixture = createSafeAiSettingsFixture({ catalog: [provider], templateSource: { id: provider.id, revision: 1 } });
  const ai = createAiStore({ api: fixture.api, editor: useEditorStore(fixture.api, () => ({ root: '', readOnly: false })), storage: localStorage });
  await ai.init();
  const { i18n } = createI18nInstance();
  return { ...fixture, ai, global: { plugins: [i18n] } };
}
const value = (wrapper: ReturnType<typeof mount>, id: string) => (wrapper.get(`[data-testid="${id}"]`).element as HTMLInputElement).value;

it('connection switching, new and template replacement preserve edits when discard is cancelled', async () => {
  const c = await setup(), w = mount(AiConnections, { props: { ai: c.ai }, global: c.global });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await w.get('[data-testid="connection-name"]').setValue('Unsubmitted');
  await w.get('[data-testid="connection-template-update"]').trigger('click');
  expect.soft(value(w, 'connection-url')).toBe('https://models.example.test/gateway/v1');
  await w.get('[data-testid="connection-new"]').trigger('click');
  expect.soft(value(w, 'connection-name')).toBe('Unsubmitted');
  await w.get('[data-testid="connection-template"]').setValue(provider.id);
  await w.get('[data-testid="connection-from-template"]').trigger('click');
  expect.soft(value(w, 'connection-name')).toBe('Unsubmitted');
  expect.soft(confirm).toHaveBeenCalledTimes(3);
});

it('connection save preserves subsequent edits and a separately entered credential draft', async () => {
  const c = await setup(), w = mount(AiConnections, { props: { ai: c.ai }, global: c.global });
  const original = c.api.aiSettingsWrite; let release!: () => void;
  c.api.aiSettingsWrite = async input => { await new Promise<void>(resolve => { release = resolve; }); return original(input); };
  await w.get('[data-testid="connection-name"]').setValue('Submitted');
  await w.get('[data-testid="connection-key"]').setValue('synthetic-only-key');
  await w.get('[data-testid="connection-save"]').trigger('click'); await flushPromises();
  await w.get('[data-testid="connection-name"]').setValue('Later edit');
  release(); await flushPromises();
  expect.soft(value(w, 'connection-name')).toBe('Later edit');
  expect.soft(value(w, 'connection-key')).toBe('synthetic-only-key');
  expect(JSON.stringify(c.ai.$state)).not.toContain('synthetic-only-key');
});

it('model switch can be cancelled and its save receipt preserves later edits', async () => {
  const c = await setup(), w = mount(AiModels, { props: { ai: c.ai }, global: c.global });
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  await w.get('[data-testid="model-id"]').setValue('Submitted');
  await w.get('[data-testid="model-edit-model-b"]').trigger('click');
  expect.soft(value(w, 'model-id')).toBe('Submitted');
  const original = c.api.aiSettingsWrite; let release!: () => void;
  c.api.aiSettingsWrite = async input => { await new Promise<void>(resolve => { release = resolve; }); return original(input); };
  await w.get('[data-testid="model-save"]').trigger('click'); await flushPromises();
  expect(c.read().models[0]?.modelId).toBe('manual-model-A');
  await w.get('[data-testid="model-replace"]').trigger('click'); await flushPromises();
  await w.get('[data-testid="model-id"]').setValue('Later model edit');
  release(); await flushPromises();
  expect(value(w, 'model-id')).toBe('Later model edit');
});

it('a different form save does not replace a newly started connection or model', async () => {
  const c = await setup(), connections = mount(AiConnections, { props: { ai: c.ai }, global: c.global }), models = mount(AiModels, { props: { ai: c.ai }, global: c.global });
  await connections.get('[data-testid="connection-new"]').trigger('click'); await connections.get('[data-testid="connection-name"]').setValue('New connection');
  await models.get('[data-testid="model-new"]').trigger('click'); await models.get('[data-testid="model-id"]').setValue('New model');
  await c.ai.writeSettings({ operation: 'preferences', expectedRevision: c.read().revision, bindings: [] }); await flushPromises();
  expect.soft(value(connections, 'connection-name')).toBe('New connection');
  expect(value(models, 'model-id')).toBe('New model');
});

it('budget target changes can be cancelled and never discard application protection edits', async () => {
  const c = await setup(), w = mount(AiBudgets, { props: { ai: c.ai }, global: c.global });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await w.get('[data-testid="budget-maxRequests"]').setValue('4'); await w.get('[data-testid="protection-hostQueueSize"]').setValue('3');
  await w.get('[data-testid="budget-model"]').setValue('model-b');
  expect.soft(value(w, 'budget-model')).toBe('model-a'); expect.soft(value(w, 'budget-maxRequests')).toBe('4');
  confirm.mockReturnValue(true); await w.get('[data-testid="budget-model"]').setValue('model-b');
  expect(value(w, 'protection-hostQueueSize')).toBe('3');
});

it('settings updates and save receipts do not replace independent budget or protection edits', async () => {
  const c = await setup(), w = mount(AiBudgets, { props: { ai: c.ai }, global: c.global });
  await w.get('[data-testid="budget-maxRequests"]').setValue('4'); await w.get('[data-testid="protection-hostQueueSize"]').setValue('3');
  await c.ai.writeSettings({ operation: 'preferences', expectedRevision: c.read().revision, bindings: [] }); await flushPromises();
  expect.soft(value(w, 'budget-maxRequests')).toBe('4'); expect.soft(value(w, 'protection-hostQueueSize')).toBe('3');
  const original = c.api.aiSettingsWrite; let release!: () => void;
  c.api.aiSettingsWrite = async input => { await new Promise<void>(resolve => { release = resolve; }); return original(input); };
  await w.get('[data-testid="budget-save"]').trigger('click'); await flushPromises();
  await w.get('[data-testid="budget-maxRequests"]').setValue('3');
  release(); await flushPromises(); expect(value(w, 'budget-maxRequests')).toBe('3');
});

it('writeSettings refuses reentry without a second write or prematurely clearing its busy state', async () => {
  const c = await setup(), original = c.api.aiSettingsWrite;
  const finish: Array<() => void> = []; const write = vi.fn(async (input: AiSettingsWriteInput) => { await new Promise<void>(resolve => finish.push(resolve)); return original(input); }); c.api.aiSettingsWrite = write;
  const input = { operation: 'preferences' as const, expectedRevision: c.read().revision, bindings: [] };
  const first = c.ai.writeSettings(input), second = c.ai.writeSettings(input);
  expect.soft(write).toHaveBeenCalledTimes(1); expect.soft(c.ai.savingConfig).toBe(true);
  for (const resolve of finish) resolve(); await first; await second;
});

it('dialog close and reload ask once for all forms, cancel keeps drafts and accepted close clears secret input', async () => {
  const c = await setup(); c.ai.configDialogOpen = true;
  const w = mount(AiConfigDialog, { props: { ai: c.ai }, global: { ...c.global, stubs: { AModal: { template: '<div><slot /><slot name="footer" /></div>' }, AButton: { template: '<button><slot /></button>' } } } });
  await flushPromises();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await w.get('[data-testid="connection-name"]').setValue('Unsaved connection'); await w.get('[data-testid="model-id"]').setValue('Unsaved model'); await w.get('[data-testid="connection-key"]').setValue('synthetic-only-key');
  await w.get('[data-testid="ai-config-close"]').trigger('click'); await flushPromises();
  expect.soft(c.ai.configDialogOpen).toBe(true); expect.soft(confirm).toHaveBeenCalledTimes(1);
  if (!c.ai.configDialogOpen) { c.ai.configDialogOpen = true; await flushPromises(); }
  await w.get('[data-testid="ai-settings-reload"]').trigger('click'); await flushPromises();
  expect.soft(value(w, 'connection-name')).toBe('Unsaved connection'); expect.soft(value(w, 'model-id')).toBe('Unsaved model'); expect.soft(confirm).toHaveBeenCalledTimes(2);
  confirm.mockReturnValue(true); await w.get('[data-testid="ai-config-close"]').trigger('click'); await flushPromises();
  c.ai.configDialogOpen = true; await flushPromises(); expect(value(w, 'connection-key')).toBe('');
});

it.each([
  { component: AiConnections, input: 'connection-name', save: 'connection-save', cancel: 'connection-cancel', edit: 'Kept draft', original: '个人主连接' },
  { component: AiModels, input: 'model-id', save: 'model-save', cancel: 'model-cancel', edit: 'Kept model', original: 'manual-model-A' },
  { component: AiBudgets, input: 'budget-maxRequests', save: 'budget-save', cancel: 'budget-cancel', edit: '4', original: '' },
  { component: AiBudgets, input: 'protection-hostQueueSize', save: 'protection-save', cancel: 'protection-cancel', edit: '3', original: '8' },
])('failed $save retains its draft and explicit cancellation restores only its own baseline', async entry => {
  const c = await setup(), w = mount(entry.component as typeof AiConnections, { props: { ai: c.ai }, global: c.global });
  c.api.aiSettingsWrite = async () => { throw Error('synthetic write failed'); };
  await w.get(`[data-testid="${entry.input}"]`).setValue(entry.edit); await w.get(`[data-testid="${entry.save}"]`).trigger('click'); await flushPromises();
  if (entry.save === 'model-save') { await w.get('[data-testid="model-replace"]').trigger('click'); await flushPromises(); }
  expect(value(w, entry.input)).toBe(entry.edit); expect(c.ai.savingConfig).toBe(false);
  await w.get(`[data-testid="${entry.cancel}"]`).trigger('click'); expect(value(w, entry.input)).toBe(entry.original);
});

it('purpose and layer switches honor the same dirty budget guard as model switches', async () => {
  const c = await setup(), w = mount(AiBudgets, { props: { ai: c.ai }, global: c.global });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  await w.get('[data-testid="budget-maxRequests"]').setValue('4');
  await w.get('[data-testid="budget-purpose"]').setValue('report-analysis'); await w.get('[data-testid="budget-layer"]').setValue('application');
  expect(value(w, 'budget-purpose')).toBe('case-suggestion'); expect(value(w, 'budget-layer')).toBe('model'); expect(value(w, 'budget-maxRequests')).toBe('4'); expect(confirm).toHaveBeenCalledTimes(2);
});

it('protection and credential receipts preserve text entered after submission and pending saves block close/reload', async () => {
  const c = await setup(); c.ai.configDialogOpen = true;
  const w = mount(AiConfigDialog, { props: { ai: c.ai }, global: { ...c.global, stubs: { AModal: { template: '<div><slot /><slot name="footer" /></div>' }, AButton: { template: '<button :disabled="$attrs.disabled"><slot /></button>' } } } });
  await flushPromises();
  const original = c.api.aiSettingsWrite; let release!: () => void;
  c.api.aiSettingsWrite = async input => { await new Promise<void>(resolve => { release = resolve; }); return original(input); };
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  await w.get('[data-testid="protection-hostQueueSize"]').setValue('3'); await w.get('[data-testid="protection-save"]').trigger('click'); await flushPromises();
  await w.get('[data-testid="protection-hostQueueSize"]').setValue('2');
  await w.get('[data-testid="ai-config-close"]').trigger('click'); await w.get('[data-testid="ai-settings-reload"]').trigger('click');
  expect(c.ai.configDialogOpen).toBe(true); expect(confirm).not.toHaveBeenCalled();
  release(); await flushPromises(); expect(value(w, 'protection-hostQueueSize')).toBe('2');
  await w.get('[data-testid="connection-key"]').setValue('synthetic-old-key'); await w.get('[data-testid="credential-save"]').trigger('click'); await flushPromises();
  await w.get('[data-testid="connection-key"]').setValue('synthetic-new-key'); release(); await flushPromises();
  expect(value(w, 'connection-key')).toBe('synthetic-new-key'); expect(JSON.stringify(c.ai.$state)).not.toContain('synthetic-new-key');
});

it('freezes all config controls and refuses direct settings writes while a reload snapshot is pending', async () => {
  const c = await setup(); c.ai.configDialogOpen = true;
  const w = mount(AiConfigDialog, { props: { ai: c.ai }, global: { ...c.global, stubs: { AModal: { template: '<div><slot /><slot name="footer" /></div>' }, AButton: { template: '<button :disabled="$attrs.disabled"><slot /></button>' } } } });
  await flushPromises();
  const read = c.api.aiSettingsRead; let finish!: () => void;
  c.api.aiSettingsRead = async () => { const snapshot = await read(); await new Promise<void>(resolve => { finish = resolve; }); return snapshot; };
  const write = vi.spyOn(c.api, 'aiSettingsWrite');
  await w.get('[data-testid="ai-settings-reload"]').trigger('click'); await flushPromises(); expect(c.ai.configLoading).toBe(true);
  for (const id of ['connection-name', 'connection-new', 'connection-from-template', 'connection-key', 'model-id', 'model-new', 'budget-model', 'budget-layer', 'budget-maxRequests', 'protection-hostQueueSize']) expect.soft(w.get(`[data-testid="${id}"]`).element.matches(':disabled'), id).toBe(true);
  const result = await c.ai.writeSettings({ operation: 'preferences', expectedRevision: c.read().revision, bindings: [] });
  expect.soft(result).toBe(false); expect.soft(write).not.toHaveBeenCalled(); finish(); await flushPromises(); expect(c.ai.settings?.revision).toBe(c.read().revision);
});

it('A10 a late opening from a previous settings host cannot replace drafts on its successor', async () => {
  const previous = await setup(), current = await setup();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const oldRead = vi.spyOn(previous.api, 'aiSettingsRead').mockImplementation(async () => { await gate; return previous.read(); });
  const newRead = vi.spyOn(current.api, 'aiSettingsRead');
  previous.ai.configDialogOpen = current.ai.configDialogOpen = true;
  const active = shallowRef(previous.ai);
  const w = mount({ render: () => h(AiConfigDialog, { ai: active.value }) }, { global: { ...current.global, stubs: { AModal: { template: '<div><slot /><slot name="footer" /></div>' }, AButton: { template: '<button><slot /></button>' } } } });
  await flushPromises();
  expect(oldRead).toHaveBeenCalledTimes(1);
  active.value = current.ai; await flushPromises();
  expect(w.getComponent(AiConfigDialog).props('ai')).toBe(current.ai);
  expect(newRead).toHaveBeenCalledTimes(1);
  await w.get('[data-testid="connection-name"]').setValue('New draft');
  await w.get('[data-testid="connection-key"]').setValue('synthetic-current');
  release(); await flushPromises();
  expect(value(w, 'connection-name')).toBe('New draft');
  expect(value(w, 'connection-key')).toBe('synthetic-current');
});

it('shares startup settings loading with opening the dialog and keeps writes blocked until that read completes', async () => {
  const c = await setup(); c.ai.$patch({ settings: null });
  const read = c.api.aiSettingsRead, finish: Array<() => void> = [];
  const loading = vi.spyOn(c.api, 'aiSettingsRead').mockImplementation(async () => { const snapshot = await read(); await new Promise<void>(resolve => { finish.push(resolve); }); return snapshot; });
  const pending = c.ai.init(); await flushPromises(); c.ai.configDialogOpen = true;
  mount(AiConfigDialog, { props: { ai: c.ai }, global: { ...c.global, stubs: { AModal: { template: '<div><slot /><slot name="footer" /></div>' }, AButton: { template: '<button :disabled="$attrs.disabled"><slot /></button>' } } } });
  await flushPromises(); expect.soft(loading).toHaveBeenCalledTimes(1); expect(c.ai.configLoading).toBe(true);
  const first = finish.shift()!; first(); await pending; await flushPromises();
  expect.soft(finish).toHaveLength(0);
  for (const resolve of finish) resolve(); await flushPromises(); expect(c.ai.configLoading).toBe(false); expect(c.ai.settings?.revision).toBe(c.read().revision);
});
