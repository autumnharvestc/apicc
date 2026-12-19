import { describe, it, expect } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createAdminClient } from '../../src/api/client.js';
import { createAdminI18n } from '../../src/i18n/index.js';
import AiPolicyView from '../../src/views/AiPolicyView.vue';

const rule = { mode:'gateway',targets:['office'],purposes:['report-analysis'],allowBody:false,allowEditors:true,
  viewerAnalysis:false,approvalRequired:false,approved:[],monthlyCalls:100,monthlyCents:800,retentionDays:7 };
const data = { revision:3, parentRevision:2, rule, parent:rule, requireGateway:true,
  targets:[{ id:'office',baseUrl:'https://gateway.invalid/v1',model:'qa-model',protocol:'openai-chat-completions',gateway:true,cents:4 }],
  usage:{ period:'2026-12',calls:2,cents:8,inputBytes:1100 },
  audit:[{ actorId:'5',projectId:'7',purpose:'report-analysis',target:'office',outcome:'revoked',inputBytes:550,cents:4,occurredAt:'2026-12-01T04:00:00.223Z' }] };
async function editor(locale:'zh-CN'|'en', conflict=false) {
  const writes:Array<{url:string;body:unknown}> = [];
  const client = createAdminClient({fetch:async (url,init)=>{
    if (init?.method==='PUT') {
      const body=JSON.parse(String(init.body)); writes.push({url:String(url),body});
      if(conflict)return Response.json({code:'ai_changed',message:'opaque'},{status:409});
      return Response.json({...data,revision:4,rule:body.rule});
    }
    if(String(url).includes('projects/9/'))return Response.json({code:'forbidden',message:'opaque'},{status:403});
    return Response.json(data);
  }});
  const {i18n}=createAdminI18n();i18n.global.locale.value=locale;
  const wrapper=mount(AiPolicyView,{props:{workspaceId:'3',projectId:'7',client},global:{plugins:[i18n]}});
  await flushPromises();
  return {wrapper,writes};
}
describe('AI policy administration',()=>{
  it('shows destinations, retention, actual use and safe outcome, saves one revision-bound restriction',async()=>{
    const {wrapper,writes}=await editor('zh-CN');
    for(const text of ['分析报告','网关','qa-model','https://gateway.invalid/v1','1100 字节','0.08 元','已撤权','04:00:00.223 UTC','审计保留天数']) expect(wrapper.text()).toContain(text);
    expect(wrapper.text()).not.toContain('report-analysis');
    expect(wrapper.find('pre').exists()).toBe(false);
    expect(wrapper.get('[data-testid="ai-body"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[data-testid="ai-editors"]').setValue(false);
    await wrapper.get('form').trigger('submit'); await flushPromises();
    expect(writes).toEqual([{url:'/api/v1/workspaces/3/projects/7/ai-policy',body:{expectedRevision:3,parentRevision:2,rule:{...rule,allowEditors:false}}}]);
    expect(wrapper.text()).toContain('已保存');
  });
  it('keeps a conflicted draft scoped and hides all fields on lost access in English',async()=>{
    const {wrapper}=await editor('en',true);
    expect(wrapper.text()).toContain('Access revoked');
    await wrapper.get('[data-testid="ai-editors"]').setValue(false);
    await wrapper.get('form').trigger('submit'); await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain('changed');
    expect((wrapper.get('[data-testid="ai-editors"]').element as HTMLInputElement).checked).toBe(false);
    await wrapper.setProps({projectId:'9'}); await flushPromises();
    expect(wrapper.text()).toContain('permission');
    expect(wrapper.text()).not.toContain('qa-model');
  });
});
