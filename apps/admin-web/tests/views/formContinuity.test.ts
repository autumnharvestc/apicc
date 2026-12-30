// @vitest-environment jsdom
import { afterEach, beforeAll, vi, expect, it } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import CollaborationView from '../../src/views/CollaborationView.vue';
import UsersView from '../../src/views/UsersView.vue';
import AgentsView from '../../src/views/AgentsView.vue';
import { createAdminI18n } from '../../src/i18n/index.js';
import { createAdminClient } from '../../src/api/client.js';
import { createCollaborationApi } from '../../src/api/collaboration.js';
import { createUsersStore } from '../../src/stores/users.js';
import { createAgentsStore } from '../../src/stores/agents.js';
import { defaultAgentConfig, defaultDeploymentConfig } from '@apitern/execution/contract';
import { policy, capabilities } from '../helpers/collaboration.js';

enableAutoUnmount(afterEach);
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
});

function i18n() { localStorage.setItem('apicc.admin.locale', 'zh-CN'); return createAdminI18n().i18n; }
async function collabHarness(write?: () => Promise<Response>) {
  const client = createAdminClient({ token: 'synthetic', fetch: async (url, init) => {
    if (init?.method === 'PUT' && write) return write();
    return Response.json(String(url).endsWith('/access-policy') ? { revision: 3, defaults: {}, capabilities } : policy);
  }});
  const wrapper = mount(CollaborationView, { props: { api: createCollaborationApi(client), scope: { workspaceId: '1', projectId: '2' } }, global: { plugins: [i18n()] } });
  await flushPromises();
  return wrapper;
}

it('section links only target rendered content', async () => {
  const wrapper = await collabHarness();
  for (const link of wrapper.findAll('nav.section-nav a')) expect(wrapper.find(link.attributes('href')!).exists()).toBe(true);
  expect(wrapper.find('#mock').exists()).toBe(false);
});

it('earlier policy save preserves edits made while it is in flight', async () => {
  let release!: (response: Response) => void;
  const reply = new Promise<Response>(resolve => { release = resolve; });
  const wrapper = await collabHarness(() => reply);
  const input = wrapper.get('[data-testid="collaboration-input-defaultShareDurationMs"]');
  await input.setValue('125000');
  await wrapper.get('[data-testid="collaboration-policy-save"]').trigger('click');
  await flushPromises();
  expect(input.attributes('disabled')).toBeUndefined();
  await input.setValue('135000');
  expect(wrapper.text()).toContain('135000');
  release(Response.json({ ...policy, revision: 3, settings: policy.settings.map(row => row.code === 'defaultShareDurationMs' ? { ...row, local: 125000, effective: 125000 } : row) }));
  await flushPromises();
  expect((wrapper.get('[data-testid="collaboration-input-defaultShareDurationMs"]').element as HTMLInputElement).value).toBe('135000');
  expect(wrapper.text()).toContain('135000');
});

it('password entry is masked on creation and reset', async () => {
  const user = { id: '7', username: 'synthetic', displayName: 'Synthetic', role: 'USER', disabled: false, createdAt: '2026-01-01T00:00:00Z', revision: 1 };
  const client = createAdminClient({ token: 'synthetic', fetch: async url => {
    expect(String(url)).toBe('/api/v1/admin/users/page?offset=0');
    return Response.json({ items: [user], matched: 1, total: 1, pageSize: 50, offset: 0 });
  } });
  const users = createUsersStore({ client });
  const wrapper = mount(UsersView, { attachTo: document.body, props: { users }, global: { plugins: [i18n()] } });
  await flushPromises();
  await wrapper.get('[data-testid="users-create"]').trigger('click');
  await flushPromises();
  const field = document.querySelector<HTMLInputElement>('[data-testid="users-form-password"]')!;
  expect(field.type).toBe('password');
  expect(field.autocomplete).toBe('new-password');
  document.querySelector<HTMLElement>('[data-testid="users-form-cancel"]')!.click();
  await flushPromises();
  await wrapper.get('[data-testid="user-reset-7"]').trigger('click');
  await flushPromises();
  const reset = document.querySelector<HTMLInputElement>('[data-testid="users-reset-password"]')!;
  expect(reset.type).toBe('password');
});

it('node switch can be cancelled before discarding a draft', async () => {
  const nodes = [{ id: '1', name: 'One', acceptingJobs: true, revoked: false }, { id: '2', name: 'Two', acceptingJobs: true, revoked: false }];
  const detail = (id: string) => ({ ...nodes.find(node => node.id === id)!, configVersion: '0', appliedConfigVersion: '0', explicit: {}, config: { ...defaultAgentConfig }, sources: {}, restrictions: [], deployment: { ...defaultDeploymentConfig }, pendingFields: [], restartRequiredFields: [], status: 'applied', agentPolicy: { version: '0', maxQueuedJobs: 100, explicit: {} }, availability: 'runtime-missing', lastSeenAt: null });
  const client = createAdminClient({ token: 'synthetic', fetch: async url => {
    const path = String(url);
    return Response.json(path.endsWith('/agents') ? nodes : path.endsWith('/workspace-directory') ? [] : path.endsWith('/workspace-grants') ? { workspaceIds: [] } : detail(path.endsWith('/2') ? '2' : '1'));
  }});
  const agents = createAgentsStore({ client });
  const wrapper = mount(AgentsView, { props: { agents, platform: true }, global: { plugins: [i18n()] } });
  await flushPromises();
  await wrapper.findAll('button.node-item')[0]!.trigger('click');
  await flushPromises();
  await wrapper.get('.node-name-field input').setValue('One unsaved draft');
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  try {
    await wrapper.findAll('button.node-item')[1]!.trigger('click');
    await flushPromises();
    expect(confirm).toHaveBeenCalledOnce();
    expect((wrapper.get('.node-name-field input').element as HTMLInputElement).value).toBe('One unsaved draft');
    confirm.mockReturnValue(true);
    await wrapper.findAll('button.node-item')[1]!.trigger('click');
    await flushPromises();
    expect((wrapper.get('.node-name-field input').element as HTMLInputElement).value).toBe('Two');
  } finally { confirm.mockRestore(); }
});

it('earlier access save leaves a newer capability value editable', async () => {
  let release!: (response: Response) => void;
  const reply = new Promise<Response>(resolve => { release = resolve; });
  const wrapper = await collabHarness(() => reply);
  const field = wrapper.get('[data-testid="capability-input-history.read"]');
  await field.setValue('deny');
  await wrapper.get('[data-testid="capability-save"]').trigger('click');
  await flushPromises();
  expect(wrapper.get('[data-testid="capability-save"]').attributes('disabled')).toBeDefined();
  await field.setValue('allow');
  release(Response.json({ revision: 4, defaults: { 'history.read': 'deny' }, capabilities }));
  await flushPromises();
  expect((field.element as HTMLSelectElement).value).toBe('allow');
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
});
