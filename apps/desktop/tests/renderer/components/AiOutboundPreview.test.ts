// @vitest-environment jsdom
import { describe,it,expect,afterEach,beforeAll } from 'vitest';
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { seedAiBusinessFixture } from '../fixtures/aiBusiness.js';
import AiSuggestionsDrawer from '../../../src/renderer/src/components/AiSuggestionsDrawer.vue';

enableAutoUnmount(afterEach);
beforeAll(()=>{ Object.defineProperty(window,'matchMedia',{configurable:true,value:()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}})}); });
describe('AI outbound confirmation',()=>{
  it.each(['zh-CN','en'] as const)('explains a credential change and retires the consumed preview in %s',async locale=>{
    const {ai,api}=await seedAiBusinessFixture();
    let attempts=0;
    api.aiStart=async()=>{attempts++;throw new Error('AI 辅助失败（ai-configuration-changed）');};
    await ai.fetchSuggestions();
    const ui=createI18nInstance();ui.setLocale(locale);
    mount(AiSuggestionsDrawer,{props:{ai},global:{plugins:[ui.i18n]}});
    await ai.confirmAssistance();
    await flushPromises();
    expect(ai.outboundPreview).toBeNull();
    expect(ai.contentChoices).toBeNull();
    expect(ai.businessResult).toBeNull();
    expect(document.body.textContent).toContain(locale==='en'?'Check your connection and credentials':'请核对连接和凭据');
    await ai.confirmAssistance();
    expect(attempts).toBe(1);
  });
  it('invalidates a denied policy confirmation and prevents retry with an old preview',async()=>{
    const {ai,api}=await seedAiBusinessFixture();
    let attempts=0;
    api.aiStart=async()=>{ attempts++; throw new Error('ai-policy-denied'); };
    await ai.fetchSuggestions();
    expect(ai.outboundPreview).not.toBeNull();
    await ai.confirmAssistance();
    expect(ai.outboundPreview).toBeNull();
    expect(ai.businessError).toBe('ai-policy-denied');
    await ai.confirmAssistance();
    expect(attempts).toBe(1);
  });
  it.each(['zh-CN','en'] as const)('places scope before budgets, with secondary outbound text and field exclusion in %s',async(locale)=>{
    const {ai,api}=await seedAiBusinessFixture();
    const prepare=api.aiPrepareAssistance;
    api.aiPrepareAssistance=async input=>{
      const result=await prepare(input);
      const excluded=input.excludeFields??[];
      result.preview.source.editor='case';
      result.preview.source.unsaved=false;
      result.preview.outbound={resource:{project:'Orders',api:'Read invoice'},content:excluded.includes('headers')?'{}':'{"headers":["visible-marker"]}',
        mode:'gateway',target:'office',excludeFields:excluded,bodies:[]};
      return result;
    };
    await ai.fetchSuggestions();
    const ui=createI18nInstance();ui.setLocale(locale);
    mount(AiSuggestionsDrawer,{props:{ai},global:{plugins:[ui.i18n]}});await flushPromises();
    const section=()=>document.body.querySelector<HTMLElement>('[data-testid="ai-outbound-preview"]')!;
    const open=document.body.querySelector<HTMLButtonElement>('[data-testid="ai-show-preview"]')!;
    expect(open.getAttribute('aria-expanded')).toBe('false');
    open.click();await flushPromises();
    expect(open.getAttribute('aria-expanded')).toBe('true');
    const scope=section().querySelector('[data-testid="ai-outbound-scope"]')?.textContent;
    for(const text of ['Orders','Read invoice','office',locale==='en'?'No bodies':'不含正文'])expect(scope).toContain(text);
    expect(scope).toContain(locale==='en'?'Current case override':'当前用例覆盖');
    expect(scope).toContain(locale==='en'?'Saved source':'已保存来源');
    expect(scope).not.toContain(locale==='en'?'Unsaved draft':'未保存草稿');
    expect(section().querySelector('pre')).toBeNull();
    const raw=section().querySelector('details[data-testid="ai-content"]') as HTMLDetailsElement;
    expect(raw.open).toBe(false);expect(raw.textContent).toContain('visible-marker');
    expect(section().querySelector('details[data-testid="ai-advanced"]')?.hasAttribute('open')).toBe(false);
    const headers=()=>document.body.querySelector<HTMLInputElement>('[data-testid="ai-send-headers"]')!;
    expect(headers().checked).toBe(true);
    headers().click();
    expect(ai.outboundPreview).toBeNull();
    await flushPromises();
    expect(ai.outboundPreview?.preview.outbound?.excludeFields).toEqual(['headers']);
    expect(headers().checked).toBe(false);
    expect(section().textContent).not.toContain('visible-marker');
    headers().click();await flushPromises();
    expect(headers().checked).toBe(true);
    expect(ai.outboundPreview?.preview.outbound?.excludeFields).toEqual([]);
    expect(section().textContent).toContain('visible-marker');
    expect(ai.businessResult).toBeNull();
  });
  it('keeps online report review available to an authorized viewer without granting adoption',async()=>{
    const {ai,workspace}=await seedAiBusinessFixture();
    workspace.readOnly=true;
    await ai.prepareReportAnalysis({source:{kind:'online',context:{ownerId:'2',serverId:'https://org.test/api/v1',scope:{workspaceId:'1',groupId:'3',projectId:'4'}}},
      report:{kind:'online',runId:'5',location:{kind:'local'}}});
    expect(ai.outboundPreview?.preview.purpose).toBe('report-analysis');
    expect(ai.adopt()).toBe(0);
  });
});
