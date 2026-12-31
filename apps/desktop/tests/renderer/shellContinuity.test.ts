// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it } from 'vitest';
import { mount, enableAutoUnmount } from '@vue/test-utils';
import { createOnlineStore } from '../../src/renderer/src/stores/online.js';
import { createMemoryApi } from '../../src/renderer/src/api/memory.js';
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
  const online=createOnlineStore({api:createMemoryApi(),storage:sessionStorage});
  const baseUrl='https://synthetic.example.test';
  online.profiles=[{baseUrl,name:'合成连接'}];
  online.activeBaseUrl=baseUrl;
  online.loggedIn=true;
  online.user={id:'7',username:'tester',displayName:'合成用户'};
  online.execution.connection='connected';
  online.error='design-invalid-json';
  const wrapper = mount(ConnectionPanel, { props: { online }, global: { plugins: plugins() } });
  expect(wrapper.get('[data-testid="connection-logged-in"]').text()).toContain('合成用户');
  const badge = wrapper.get('.conn-status');
  expect(badge.attributes('data-state')).toBe('connected');
  expect(badge.text()).toBe('已连接');
  online.execution.connection='disconnected';
  await wrapper.vm.$nextTick();
  expect(badge.attributes('data-state')).toBe('unavailable');
  expect(badge.text()).toBe('网络异常');
  online.clearLoginState();
  await wrapper.vm.$nextTick();
  expect(badge.attributes('data-state')).toBe('signedOut');
  expect(badge.text()).toBe('未登录');
  expect(wrapper.find('[data-testid="connection-logged-in"]').exists()).toBe(false);
  online.resumeRetry=true;
  await wrapper.vm.$nextTick();
  expect(badge.attributes('data-state')).toBe('unavailable');
  online.resumeRetry=false;
  online.restoring=true;
  await wrapper.vm.$nextTick();
  expect(badge.attributes('data-state')).toBe('checking');
  expect(badge.text()).toBe('正在恢复');
  online.restoring=false;
  online.lockedOwners[baseUrl]='7';
  await wrapper.vm.$nextTick();
  expect(badge.attributes('data-state')).toBe('reconnect');
  expect(badge.text()).toBe('需重新登录');
});
