// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { contractAssetFixture } from '../helpers/contract-assets.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { useEditorStore } from '../../../src/renderer/src/stores/editor.js';
import { saveNewRequestCase, sentSource } from '../../../src/renderer/src/stores/requestCapture.js';
import RequestCapture from '../../../src/renderer/src/components/RequestCapture.vue';
import OnlineProjectUpdates from '../../../src/renderer/src/components/online/OnlineProjectUpdates.vue';
import type { DebugResult } from '@apitern/core';

describe('Request capture', () => {
  it('writes only the new case using a different sent version and keeps unsaved edits and existing cases', async () => {
    const f = await contractAssetFixture();
    const editor = useEditorStore(f.api, () => ({ root: f.root, readOnly: false }));
    await editor.load(f.apiLocator);
    const saved = await f.api.apiGet(f.apiLocator);
    const sent = { ...saved.api.contract.request, path: '/sent-version' };
    await expect(saveNewRequestCase(editor, 'Do not persist', { request:{ ...sent, path:'/bad/../path' }, parameters:{} })).rejects.toThrow('case-capture-unavailable');
    editor.api!.contract.request.path = '/working-draft';
    const test = await saveNewRequestCase(editor, 'Captured', { request: sent, parameters: { q: 'sent' } });
    const actual = (await f.api.apiGet(f.apiLocator)).api;
    expect(actual.contract.request).toEqual(saved.api.contract.request);
    expect(actual.cases).toEqual([...saved.api.cases, expect.objectContaining({ ...test, requestOverride: sent, parameters: { q: 'sent' } })]);
    expect(editor.api!.contract.request.path).toBe('/working-draft');
    expect(editor.dirty).toBe(true);
    vi.spyOn(f.api,'caseDraftSave').mockRejectedValueOnce(new Error('conflict'));
    await expect(saveNewRequestCase(editor,'retry',{request:sent,parameters:{}})).rejects.toThrow('conflict');
    expect(editor.api!.cases).toHaveLength(actual.cases.length);
  });
  it('refuses to copy partial or redacted replay snapshots', () => {
    const result = {replay:{ mode:'request',available:true, requestTemplate:{path:'/one'},fields:[{path:'request',needsInput:true}] }} as unknown as DebugResult;
    expect(sentSource(result)).toBeUndefined();
  });
  it('defaults to the submitted template, allows draft selection and invalidates a changed target', async () => {
    const f = await contractAssetFixture();
    const request = (await f.api.apiGet(f.apiLocator)).api.contract.request;
    const {i18n} = createI18nInstance();
    const save = vi.fn();
    const result = { exchanges:[{transportState:'responded'}], replay: { mode:'request',available:true,requestTemplate:{...request,path:'/sent'},parameters:{},fields:[] } } as unknown as DebugResult;
    expect(sentSource({...result, exchanges:[]})).toBeUndefined();
    const view = mount(RequestCapture, {props:{ subject:'A', name:'test', current:{request,parameters:{}},result,save },global:{plugins:[i18n]}});
    await view.get('[data-testid="capture-case"]').trigger('click');
    await flushPromises();
    const field = () => document.querySelector<HTMLInputElement>('[data-testid="capture-sent"]');
    expect(field()?.checked).toBe(true);
    document.querySelector<HTMLInputElement>('[data-testid="capture-draft"]')!.click();
    await view.setProps({subject:'B'});
    expect(save).not.toHaveBeenCalled();
    await view.get('[data-testid="capture-case"]').trigger('click');
    await flushPromises();
    document.querySelector<HTMLButtonElement>('[data-testid="capture-submit"]')!.click();
    await flushPromises();
    expect(save).toHaveBeenCalledWith('test', expect.objectContaining({ request: expect.objectContaining({path:'/sent'}) }));
    view.unmount();
  });
  it('removes a successful notice on changing API but retains conflicts', async () => {
    const { i18n } = createI18nInstance();
    const dismissSaveFeedback = vi.fn();
    const execution = { saveFeedback: { status:'saved',target:'A' }, dismissSaveFeedback };
    const view = mount(OnlineProjectUpdates, {props:{ execution:execution as never, subject:'A' }, global:{plugins:[i18n]}});
    await view.setProps({subject:'B'});
    expect(dismissSaveFeedback).toHaveBeenCalledOnce();
    await view.setProps({execution:{ ...execution, saveFeedback:{status:'saving',target:'B'} } as never});
    await view.setProps({subject:'C'});
    await view.setProps({execution:{ ...execution, saveFeedback:{status:'saved',target:'B'} } as never});
    expect(dismissSaveFeedback).toHaveBeenCalledTimes(2);
    await view.setProps({execution:{ ...execution, saveFeedback:{status:'conflict'} } as never});
    await flushPromises();
    await view.setProps({subject:'D'});
    expect(dismissSaveFeedback).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});
