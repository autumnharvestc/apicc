// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick, reactive } from 'vue';
import { mount, enableAutoUnmount } from '@vue/test-utils';
import { createOnlineStore } from '../../../src/renderer/src/stores/online.js';
import { createMemoryApi } from '../../../src/renderer/src/api/memory.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { ContractWorkspaceSchema } from '@apitern/core/schema';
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
  online.sessions['11'] = { workspace: { id: '11', name: 'Team', myRole: 'EDITOR' }, baseUrl: 'https://team.test', tree: null,
    projects: [
      { id: '33', groupId: '22', name: 'Project', myRole: 'EDITOR' },
      { id: '44', groupId: '22', name: 'Other project', myRole: 'EDITOR' },
    ],
    buffers: {
    '33/first': buffer('First'), '33/second': buffer('Second'), '44/other': buffer('Other project'),
  }, activeEditorPath: '33/first' };
  for (const [path, slot] of Object.entries(online.sessions['11']!.buffers)) slot.path = path;
  online.execution.activate({ serverId: 'https://team.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '33' } });
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = 'zh-CN';
  const view = mount(OnlineRequestTabs, { attachTo: document.body, props: { online, showingDraft: false, writable: true }, global: { plugins: [i18n] } });
  return { online, view, i18n };
}
const confirmButton = () => document.querySelector<HTMLButtonElement>('[data-testid="dialog-confirm"]');
describe('online request tabs', () => {
  it('protects an edit made before the tab strip has rerendered', async () => {
    const { online, view } = fixture();
    const close = view.get('[aria-label="关闭 First"]').element as HTMLButtonElement;
    const buffer = online.sessions['11']!.buffers['33/first']!;
    buffer.api!.contract.metadata.name = 'Last edit';
    close.click();
    await nextTick();
    expect(online.sessions['11']!.buffers['33/first']).toBe(buffer);
    expect(document.querySelector('[data-testid="online-request-close-title"]')?.textContent).toContain('Last edit');
  });
  it('protects the version shown at confirmation and restores the safe default action in both languages', async () => {
    const { online, view, i18n } = fixture();
    const draft = reactive({ id: 'draft-a', name: 'Draft A', dirty: true, busy: false, pending: null, expectedVersion: '1' });
    await view.setProps({ draft, showingDraft: true });
    await view.get('[aria-label="关闭 Draft A"]').trigger('click');
    const keep = document.querySelector<HTMLButtonElement>('[data-testid="dialog-cancel"]')!;
    expect(keep.textContent).toBe('保留草稿');
    expect(document.activeElement).toBe(keep);
    const old = confirmButton()!;
    draft.expectedVersion = '2';
    await nextTick();
    expect(confirmButton()).toBeNull();
    old.click();
    expect(view.emitted('close-draft')).toBeUndefined();
    i18n.global.locale.value = 'en';
    const saved = online.sessions['11']!.buffers['33/first']!;
    saved.api!.contract.metadata.name = 'Unsaved edit';
    await nextTick();
    await view.get('[aria-label="Close Unsaved edit"]').trigger('click');
    expect(document.querySelector('[data-testid="dialog-cancel"]')?.textContent).toBe('Keep draft');
    expect(document.querySelector('[data-testid="online-request-close-title"]')?.textContent).toContain('Unsaved edit');
    const stale = confirmButton()!;
    old.click(); await nextTick();
    expect(confirmButton()).toBe(stale);
    expect(online.sessions['11']!.buffers['33/first']).toBe(saved);
    saved.api!.contract.metadata.name = 'Newer edit';
    stale.click(); await nextTick();
    expect(online.sessions['11']!.buffers['33/first']!.api!.contract.metadata.name).toBe('Newer edit');
    expect(confirmButton()).toBeNull();
  });
  it('invalidates a saved tab confirmation when the scope switches within the same session', async () => {
    const { online, view } = fixture();
    const saved = online.sessions['11']!.buffers['33/first']!;
    saved.controlDrafts = { schema: { value: '[', error: 'Invalid JSON' } };
    await nextTick();
    await view.get('[aria-label="关闭 First"]').trigger('click');
    const stale = confirmButton()!;
    const original = online.execution.context!;
    online.execution.activate({ ...original, scope: { ...original.scope, projectId: '44' } });
    await nextTick();
    expect(confirmButton()).toBeNull();
    online.execution.activate(original);
    await nextTick();
    stale.click();
    expect(online.sessions['11']!.buffers['33/first']).toBe(saved);
  });
  it('keeps the selected tab in view after resize or navigation, without overriding a manual scroll', async () => {
    const { online, view } = fixture();
    const session = online.sessions['11']!;
    const list = view.get('[role="tablist"]').element as HTMLElement;
    const [first, second] = view.findAll('.request-tab-entry');
    expect(online.editorPath).toBe('33/first');
    expect(first!.get('[role="tab"]').attributes('aria-selected')).toBe('true');
    Object.defineProperties(list, { clientWidth: { value: 200 }, scrollWidth: { value: 430, configurable: true } });
    list.getBoundingClientRect = () => new DOMRect(340, 0, 200, 30);
    first!.element.getBoundingClientRect = () => new DOMRect(340 - list.scrollLeft, 0, 190, 30);
    second!.element.getBoundingClientRect = () => new DOMRect(580 - list.scrollLeft, 0, 190, 30);
    list.scrollLeft = 230;
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(list.scrollLeft).toBe(0);
    session.activeEditorPath = '33/second';
    await nextTick();
    expect(list.scrollLeft).toBe(230);
    list.scrollLeft = 50;
    await view.get('[role="tablist"]').trigger('scroll');
    expect(list.scrollLeft).toBe(50);
    expect(online.editorPath).toBe('33/second');
    const menu = view.get('[data-testid="online-request-list"]');
    expect(menu.attributes('aria-label')).toBe('已打开的请求');
    await menu.trigger('click');
    const items = [...document.querySelectorAll<HTMLButtonElement>('[data-menu-owner="online-request-list"] [role="menuitemradio"]')];
    expect(items.map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'true']);
    expect(items[0]!.textContent).toContain('First');
    items[0]!.click(); await nextTick();
    expect(view.emitted('select')).toEqual([['33/first']]);
    session.activeEditorPath = '33/first'; await nextTick();
    expect(list.scrollLeft).toBe(0);
    expect(document.activeElement).toBe(first!.get('[role="tab"]').element);
    Object.defineProperty(list, 'scrollWidth', { value: 200 });
    window.dispatchEvent(new Event('resize'));
    await nextTick();
    expect(view.find('[data-testid="online-request-list"]').exists()).toBe(false);
  });
  it('navigates between saved and unsaved requests by keyboard and never closes an in-flight draft', async () => {
    const { view, online } = fixture();
    const draft = reactive({ id: 'draft-a', name: 'Saving', dirty: true, busy: true, pending: null });
    await view.setProps({ draft, showingDraft: true });
    const tabs = view.findAll('[role="tab"]');
    expect(tabs.map(tab => tab.attributes('tabindex'))).toEqual(['-1', '-1', '0']);
    await tabs[2]!.trigger('keydown', { key: 'Delete' });
    expect(confirmButton()).toBeNull(); expect(view.emitted('close-draft')).toBeUndefined();
    await tabs[2]!.trigger('keydown', { key: 'ArrowRight' });
    expect(view.emitted('select')).toEqual([['33/first']]);
    expect(document.activeElement).toBe(tabs[0]!.element);
    await tabs[0]!.trigger('keydown', { key: 'End' });
    expect(document.activeElement).toBe(tabs[2]!.element);
    expect(view.emitted('show-draft')).toEqual([['draft-a', JSON.stringify(online.execution.context)]]);
    await tabs[2]!.trigger('keydown', { key: 'ArrowLeft' });
    await tabs[1]!.trigger('keydown', { key: 'Home' });
    expect(view.emitted('select')).toEqual([['33/first'], ['33/second'], ['33/first']]);
  });
  it('renders multiple new drafts and emits the exact identity and scope for activation and background close', async () => {
    const { online, view } = fixture();
    const first = { id: 'draft-a', name: 'Draft A', dirty: true, busy: false, pending: null };
    const second = { id: 'draft-b', name: 'Draft B', dirty: true, busy: false, pending: null };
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
    const first = { id: 'draft-a', name: 'Draft A', dirty: true, busy: false, pending: null };
    const second = { id: 'draft-b', name: 'Draft B', dirty: true, busy: false, pending: { operation: 'directoryWrite' } };
    await view.setProps({ drafts: [first, second], draft: first, draftScope: 'scope-a', showingDraft: true });
    expect(view.get('[aria-label="关闭 Draft B"]').attributes('disabled')).toBeDefined();
    await view.get('[aria-label="关闭 Draft A"]').trigger('click');
    const stale = confirmButton()!;
    online.execution.activate({ serverId: 'https://team.test/api/v1', ownerId: '7', scope: { workspaceId: '11', groupId: '22', projectId: '44' } });
    await view.setProps({ drafts: [first], draft: first, draftScope: 'scope-b' });
    stale.click(); await nextTick();
    expect(confirmButton()).toBeNull();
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
    await view.setProps({ draft: { id: 'draft-a', name: 'New request', dirty: true, busy: false, pending: null }, showingDraft: true });
    await view.get('[aria-label="关闭 First"]').trigger('click');
    expect(online.sessions['11']!.buffers['33/first']).toBeUndefined();
    expect(view.emitted('select')).toBeUndefined();
    expect(view.emitted('close-draft')).toBeUndefined();
    expect(view.get('[role="tab"][aria-selected="true"]').text()).toContain('New request');
  });
  it('does not discard another project draft if the close confirmation outlives its original scope', async () => {
    const { view } = fixture();
    await view.setProps({ draft: { id: 'draft-a', name: 'Draft A', dirty: true, busy: false, pending: null }, showingDraft: true });
    await view.get('[aria-label="关闭 Draft A"]').trigger('click');
    const stale = confirmButton()!;
    await view.setProps({ draft: { id: 'draft-b', name: 'Draft B', dirty: true, busy: false, pending: null } });
    stale.click();
    await nextTick();
    expect(view.emitted('close-draft')).toBeUndefined();
  });
});
