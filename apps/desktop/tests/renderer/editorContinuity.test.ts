// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from 'vitest';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { reactive } from 'vue';
import { Select } from 'ant-design-vue';
import OnlineApiEditor from '../../src/renderer/src/components/OnlineApiEditor.vue';
import ResponseViewer from '../../src/renderer/src/components/ResponseViewer.vue';
import OAuthManager from '../../src/renderer/src/components/OAuthManager.vue';
import { createI18nInstance } from '../../src/renderer/src/i18n/index.js';

enableAutoUnmount(afterEach);
beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) });
  localStorage.setItem('apicc.locale', 'zh-CN');
});

it('selecting a valid online draft save target must not permanently disable Save', async () => {
  const target = { kind: 'container', collectionId: crypto.randomUUID(), folderIds: [] };
  const draft = reactive({ name: 'Audit draft', request: { protocol: 'http', method: 'GET', baseUrl: '', path: '/', pathParams: [], query: [], headers: [], cookies: [], auth: { kind: 'none' }, body: { kind: 'none' } }, responses: [], target, busy: false, error: '', pending: null as unknown, needsTarget: false });
  const online = reactive({ activeBaseUrl: 'https://audit.invalid', user: { id: 'audit' }, activeWorkspaceId: null, editorPath: '', editorApi: null, execution: { project: { models: [], components: [] } }, saving: false });
  const { i18n } = createI18nInstance();
  const wrapper = mount(OnlineApiEditor, { props: { online: online as any, draft: draft as any, draftWritable: true, targets: [{ target: target as any, label: 'Audit module' }] }, global: { plugins: [i18n] } });
  await flushPromises();
  expect(wrapper.get('[data-testid="online-save-btn"]').attributes('disabled')).toBeUndefined();
  const select = wrapper.findAllComponents(Select).find(item => item.attributes('data-testid') === 'online-draft-target');
  expect(select).toBeDefined();
  select!.vm.$emit('update:value', 'removed');
  await flushPromises();
  expect(draft.needsTarget).toBe(true);
  expect(wrapper.get('[data-testid="online-save-btn"]').attributes('disabled')).toBeDefined();
  select!.vm.$emit('update:value', JSON.stringify(target));
  await flushPromises();
  expect(draft.target).toEqual(target);
  expect(draft.needsTarget).toBe(false);
  const save = '[data-testid="online-save-btn"]';
  expect(wrapper.get(save).attributes('disabled')).toBeUndefined();
  await wrapper.get(save).trigger('click');
  expect(wrapper.emitted('save-draft')).toHaveLength(1);
  draft.busy = true;
  await flushPromises();
  expect(wrapper.find(save).exists()).toBe(false);
  draft.busy = false;
  draft.pending = { intent: 'pending-verification' };
  await flushPromises();
  expect(wrapper.find(save).exists()).toBe(false);
  expect(wrapper.get('[data-testid="online-draft-verify"]').attributes('disabled')).toBeUndefined();
  draft.pending = null;
  await wrapper.setProps({ draftWritable: false });
  expect(wrapper.find(save).exists()).toBe(false);
  expect(wrapper.emitted('save-draft')).toHaveLength(1);
});

async function responseFixture() {
  const bodyText = JSON.stringify({ user: { id: 42, name: 'Nested business value' }, items: [{ id: 1 }, { id: 2 }] });
  const { i18n } = createI18nInstance();
  const result = { response: { status: 200, headers: { 'content-type': 'application/json' }, bodyText, timeMs: 3 }, outcome: { passed: true, caseName: 'audit', assertions: [] } };
  const wrapper = mount(ResponseViewer, { props: { result: result as any }, global: { plugins: [i18n] } });
  await flushPromises();
  return wrapper;
}

it('API response body remains immediately readable without a second raw-data expansion', async () => {
  const wrapper = await responseFixture();
  expect(wrapper.find('[data-testid="response-format"]').exists()).toBe(true);
  expect(wrapper.find('[data-testid="response-search"]').exists()).toBe(true);
  expect(wrapper.find('[data-testid="response-copy"]').exists()).toBe(true);
  const body = wrapper.get('[data-testid="response-body"]');
  expect(body.text()).toContain('Nested business value');
  expect(body.element.closest('details:not([open])')).toBeNull();
});

it('changing response search keeps all hits visible in the body', async () => {
  const wrapper = await responseFixture();
  const search = wrapper.get('[data-testid="response-search"]');
  await search.setValue('user');
  await flushPromises();
  await search.setValue('items');
  await flushPromises();
  expect(wrapper.get('[data-testid="response-search-count"]').text()).toBe('1');
  expect(wrapper.get('[data-testid="response-body"]').text()).toContain('items');
});

it('OAuth reveal state resets when the project context changes', async () => {
  const { i18n } = createI18nInstance();
  const api = { oauthProfilesGet: async () => ({ revision: 'audit-revision', profiles: [] }) };
  const locator = { workspaceId: crypto.randomUUID(), groupId: crypto.randomUUID(), projectId: crypto.randomUUID() };
  const wrapper = mount(OAuthManager, { props: { api: api as any, locator, contextKey: 'project-A', auth: { kind: 'none' } }, global: { plugins: [i18n] } });
  await flushPromises();
  expect(wrapper.get('[data-testid="oauth-client-secret"]').attributes('type')).toBe('password');
  await wrapper.get('.oauth-secret-toggle').trigger('click');
  expect(wrapper.get('[data-testid="oauth-client-secret"]').attributes('type')).toBe('text');
  await wrapper.setProps({ locator: { ...locator, projectId: crypto.randomUUID() }, contextKey: 'project-B' });
  await flushPromises();
  const secret = wrapper.get('[data-testid="oauth-client-secret"]');
  expect((secret.element as HTMLInputElement).value).toBe('');
  expect(secret.attributes('type')).toBe('password');
});

it('OAuth reveal state resets when choosing New profile within the same project', async () => {
  const { i18n } = createI18nInstance();
  const api = { oauthProfilesGet: async () => ({ revision: 'audit-revision', profiles: [{ status: 'connected', profile: {
    profileId: 'existing-profile', flow: 'client_credentials', tokenEndpoint: 'https://audit.invalid/token', clientId: 'audit-client', clientAuthentication: 'client_secret_post',
    bearerRef: { id: 'audit-bearer', policy: 'test-auto' }, clientSecretRef: { id: 'audit-secret', policy: 'test-auto' },
  } }] }) };
  const locator = { workspaceId: crypto.randomUUID(), groupId: crypto.randomUUID(), projectId: crypto.randomUUID() };
  const wrapper = mount(OAuthManager, { props: { api: api as any, locator, contextKey: 'project-A', auth: { kind: 'none' } }, global: { plugins: [i18n] } });
  await flushPromises();
  expect((wrapper.get('[data-testid="oauth-profile-select"]').element as HTMLSelectElement).value).toBe('existing-profile');
  await wrapper.get('.oauth-secret-toggle').trigger('click');
  expect(wrapper.get('[data-testid="oauth-client-secret"]').attributes('type')).toBe('text');
  await wrapper.get('[data-testid="oauth-profile-select"]').setValue('');
  await flushPromises();
  const secret = wrapper.get('[data-testid="oauth-client-secret"]');
  expect((secret.element as HTMLInputElement).value).toBe('');
  expect(secret.attributes('type')).toBe('password');
});
