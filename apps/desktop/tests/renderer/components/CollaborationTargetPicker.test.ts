// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils';
import { reactive } from 'vue';
import CollaborationTargetPicker from '../../../src/renderer/src/components/online/CollaborationTargetPicker.vue';
import { context, port } from './collaboration-fixtures.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
enableAutoUnmount(afterEach);

function setup(loggedIn = true) {
  const online = reactive({
    loggedIn, activeName: 'North', activeBaseUrl:'https://control.test', user:{ id:'7', username:'alex', displayName:'Alex' },
    activeWorkspace:{ id:'11', name:'East', myRole:'EDITOR' as const },
    projects:[{ id:'33', name:'Alpha', groupId:'22', myRole:'EDITOR' as const },{ id:'34',name:'Beta',groupId:'22',myRole:'VIEWER' as const }],
    executionContext(id:string | null) { return id ? {...context,scope:{...context.scope,projectId:id}} : null; },
  });
  const api = port(), { i18n }=createI18nInstance(); i18n.global.locale.value='zh-CN';
  const view=mount(CollaborationTargetPicker,{props:{online,api},attachTo:document.body,global:{plugins:[i18n]}});
  return {view,api,online};
}
it('C10 reviews connected server, member, workspace and real access before any report content is selected', async()=>{
  const {view,api,online}=setup();
  expect(view.text()).toContain('control.test'); expect(view.text()).toContain('alex');
  expect(view.text()).toContain('East'); expect(view.text()).toContain('Alpha');
  const target=view.get('[data-testid=collaboration-target]');
  const prepare=view.get('[data-testid=collaboration-prepare-local]');
  expect(prepare.attributes('disabled')).toBeDefined();
  await target.setValue('33'); await flushPromises();
  expect(view.text()).toContain('EDITOR');expect(prepare.attributes('disabled')).toBeUndefined();
  expect(api.calls).toEqual([{operation:'access',context,input:{}}]);
  api.override(input=>input.operation==='access'?Promise.reject(Error('forbidden')):undefined);
  await target.setValue('34');await flushPromises();
  expect(prepare.attributes('disabled')).toBeDefined();
  expect(view.emitted('prepare')).toBeUndefined();
  online.activeWorkspace.id='99';await flushPromises();
  expect((target.element as HTMLSelectElement).value).toBe('');
  await target.trigger('keydown',{key:'Escape'});await flushPromises();
  expect(view.emitted('cancel')).toHaveLength(1);expect(api.calls.every(call=>call.operation==='access')).toBe(true);
});
it('C10 allows explicit local preview of only the selected target, restores focus on cancel and offers connection when offline',async()=>{
  const trigger=document.createElement('button');document.body.appendChild(trigger);trigger.focus();
  const {view}=setup();await flushPromises();
  await view.get('[data-testid=collaboration-target]').setValue('33');await flushPromises();
  await view.get('[data-testid=collaboration-prepare-local]').trigger('click');
  expect(view.emitted('prepare')?.[0]?.[0]).toEqual(context);
  view.unmount();await flushPromises();expect(document.activeElement).toBe(trigger);trigger.remove();
  const disconnected=setup(false); await disconnected.view.get('[data-testid=collaboration-connect]').trigger('click');
  expect(disconnected.view.emitted('connect')).toHaveLength(1);expect(disconnected.api.calls).toHaveLength(0);
});
