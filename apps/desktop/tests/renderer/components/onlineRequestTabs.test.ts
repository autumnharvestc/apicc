// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { mount, enableAutoUnmount } from '@vue/test-utils';
import { createOnlineStore } from '../../../src/renderer/src/stores/online.js';
import { createMemoryApi } from '../../../src/renderer/src/api/memory.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { ContractWorkspaceSchema } from '@apicc/core/schema';
import { workspaceFixture } from '../../../../../packages/core/tests/helpers/contractFixtures.js';
import OnlineRequestTabs from '../../../src/renderer/src/components/OnlineRequestTabs.vue';

enableAutoUnmount(afterEach);
function fixture() {
  const online = createOnlineStore({ api: createMemoryApi(), storage: localStorage });
  online.activeBaseUrl = 'https://team.test';
  online.activeWorkspaceId = '11';
  const api = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!.collections[0]!.apis[0]!;
  const buffer = (name: string) => {
    const copy = structuredClone(api);
    copy.contract.metadata.name = name;
    return { path: '', kind: 'api' as const, api: copy, raw: '', problems: [], version: 1, snapshot: JSON.stringify(copy), loading: false };
  };
  online.sessions['11'] = { workspace: { id: '11', name: 'Team', myRole: 'EDITOR' }, baseUrl: 'https://team.test', tree: null, projects: [], buffers: {
    '33/first': buffer('First'), '33/second': buffer('Second'), '44/other': buffer('Other project'),
  }, activeEditorPath: '33/first' };
  for (const [path, slot] of Object.entries(online.sessions['11']!.buffers)) slot.path = path;
  online.execution.activate({ serverId: 'https://team.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } });
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  const view = mount(OnlineRequestTabs, { attachTo: document.body, props: { online, showingDraft: false, writable: true }, global: { plugins: [i18n] } });
  return { online, view };
}
describe('online request tabs', () => {
  it('renders multiple new drafts and emits the exact identity and scope for activation and background close', async () => {
    const { online, view } = fixture();
    const first = { id: 'draft-a', name: 'Draft A', busy: false, pending: null };
    const second = { id: 'draft-b', name: 'Draft B', busy: false, pending: null };
    const scope = JSON.stringify(online.execution.context);
    await view.setProps({ drafts: [first, second], draft: second, draftScope: scope, showingDraft: true });
    expect(view.findAll('[role="tab"]')).toHaveLength(4);
    expect(view.get('[role="tab"][aria-selected="true"]').text()).toBe('Draft B');
    await view.findAll('[role="tab"]').find(tab => tab.text() === 'Draft A')!.trigger('click');
    expect(view.emitted('show-draft')).toEqual([['draft-a', scope]]);
    await view.get('[aria-label="关闭 Draft A"]').trigger('click');
    document.querySelector<HTMLButtonElement>('[data-testid="dialog-confirm"]')!.click(); await nextTick();
    expect(view.emitted('close-draft')).toEqual([['draft-a', scope]]);
    expect(view.get('[role="tab"][aria-selected="true"]').text()).toBe('Draft B');
  });
  it('preserves a pending draft and rejects a stale confirmation after the project changes', async () => {
    const { online, view } = fixture();
    const first = { id: 'draft-a', name: 'Draft A', busy: false, pending: null };
    const second = { id: 'draft-b', name: 'Draft B', busy: false, pending: { operation: 'directoryWrite' } };
    await view.setProps({ drafts: [first, second], draft: first, draftScope: 'scope-a', showingDraft: true });
    expect(view.get('[aria-label="关闭 Draft B"]').attributes('disabled')).toBeDefined();
    await view.get('[aria-label="关闭 Draft A"]').trigger('click');
    online.execution.activate({ serverId: 'https://team.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '44' } });
    await view.setProps({ drafts: [first], draft: first, draftScope: 'scope-b' });
    document.querySelector<HTMLButtonElement>('[data-testid="dialog-confirm"]')!.click(); await nextTick();
    expect(view.emitted('close-draft')).toBeUndefined();
  });
  it('shows only the active project and selects an existing request without changing its draft', async () => {
    const { online, view } = fixture();
    online.sessions['11']!.buffers['33/first']!.api!.contract.metadata.name = 'Changed first';
    await nextTick();
    expect(view.text()).not.toContain('Other project');
    await view.findAll('[role="tab"]')[1]!.trigger('click');
    expect(view.emitted('select')).toEqual([['33/second']]);
    expect(online.sessions['11']!.buffers['33/first']!.api!.contract.metadata.name).toBe('Changed first');
  });
  it('requires confirmation before closing a dirty request and preserves it on cancel', async () => {
    const { online, view } = fixture();
    online.sessions['11']!.buffers['33/first']!.api!.contract.metadata.name = 'Changed first';
    await nextTick();
    await view.get('[aria-label="关闭 Changed first"]').trigger('click');
    expect(online.sessions['11']!.buffers['33/first']).toBeDefined();
    const cancel = document.querySelector<HTMLButtonElement>('[data-testid="dialog-cancel"]')!;
    cancel.click();
    expect(online.sessions['11']!.buffers['33/first']).toBeDefined();
  });
  it('closes a saved active request and activates the remaining same-project request', async () => {
    const { online, view } = fixture();
    await view.get('[aria-label="关闭 First"]').trigger('click');
    expect(online.sessions['11']!.buffers['33/first']).toBeUndefined();
    expect(view.emitted('select')).toEqual([['33/second']]);
    expect(online.sessions['11']!.buffers['44/other']).toBeDefined();
  });
  it('keeps the draft visible when closing the previously active saved request behind it', async () => {
    const { online, view } = fixture();
    await view.setProps({ draft: { id: 'draft-a', name: 'New request', busy: false, pending: null }, showingDraft: true });
    await view.get('[aria-label="关闭 First"]').trigger('click');
    expect(online.sessions['11']!.buffers['33/first']).toBeUndefined();
    expect(view.emitted('select')).toBeUndefined();
    expect(view.emitted('close-draft')).toBeUndefined();
    expect(view.get('[role="tab"][aria-selected="true"]').text()).toContain('New request');
  });
  it('does not discard another project draft if the close confirmation outlives its original scope', async () => {
    const { view } = fixture();
    await view.setProps({ draft: { id: 'draft-a', name: 'Draft A', busy: false, pending: null }, showingDraft: true });
    await view.get('[aria-label="关闭 Draft A"]').trigger('click');
    await view.setProps({ draft: { id: 'draft-b', name: 'Draft B', busy: false, pending: null } });
    document.querySelector<HTMLButtonElement>('[data-testid="dialog-confirm"]')!.click();
    await nextTick();
    expect(view.emitted('close-draft')).toBeUndefined();
  });
});
