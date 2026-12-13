// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from 'vitest';
import { mount, enableAutoUnmount } from '@vue/test-utils';
import { reactive } from 'vue';
import { createI18nInstance } from '../../src/renderer/src/i18n/index.js';
import CommandPalette from '../../src/renderer/src/components/CommandPalette.vue';
import ConnectionPanel from '../../src/renderer/src/components/ConnectionPanel.vue';

beforeAll(() => { localStorage.setItem('apicc.locale', 'zh-CN'); });
enableAutoUnmount(afterEach);
const plugins = () => [createI18nInstance().i18n];

it('composition Enter commits Chinese text without executing a palette command', async () => {
  const wrapper = mount(CommandPalette, {
    props: { open: true, commands: [{ id: 'new-request', label: '新建请求', group: '操作' }] },
    global: { plugins: plugins(), stubs: { teleport: true } },
  });
  await wrapper.get('[data-testid="command-palette-input"]').trigger('keydown', { key: 'Enter', isComposing: true });
  const input = wrapper.get('[data-testid="command-palette-input"]');
  await input.trigger('keydown', { key: 'Escape', isComposing: true });
  expect(wrapper.emitted('close')).toBeUndefined();
  expect(wrapper.emitted('run')).toBeUndefined();
  await input.trigger('keydown', { key: 'Enter' });
  expect(wrapper.emitted('run')).toEqual([['new-request']]);
});

it('connection badge does not report a broken connection for a request validation error', async () => {
  const online = reactive({
    profiles: [{ baseUrl: 'https://synthetic.example.test', name: '合成连接' }],
    activeBaseUrl: 'https://synthetic.example.test', execution: { connection: "connected" }, restoring: false, loggedIn: true,
    user: { displayName: '合成用户' }, error: 'design-invalid-json',
  });
  const wrapper = mount(ConnectionPanel, { props: { online: online as never }, global: { plugins: plugins() } });
  expect(wrapper.get('[data-testid="connection-logged-in"]').text()).toContain('合成用户');
  const badge = wrapper.get('.conn-status');
  expect(badge.classes()).toContain('is-connected');
  online.execution.connection = 'disconnected';
  await wrapper.vm.$nextTick();
  expect(badge.classes()).toContain('is-error');
  online.loggedIn = false;
  await wrapper.vm.$nextTick();
  expect(badge.classes()).toContain('is-disconnected');
  online.restoring = true;
  await wrapper.vm.$nextTick();
  expect(badge.classes()).toContain('is-connecting');
});
