// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { ApiContract, ApiTestCase, DatasetAsset } from '@apitern/core';
import { parseGeneration } from '../../../src/main/ai/generation.js';
import { applyGeneration, generationCatalog, materialize, type GenerationRow } from '../../../src/shared/ai/generation.js';
import AiGenerationReview from '../../../src/renderer/src/components/ai/AiGenerationReview.vue';
import type { AiStore } from '../../../src/renderer/src/stores/ai.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';

enableAutoUnmount(afterEach);

const field='query.page';
const contract={request:{protocol:'http',pathParams:[],headers:[],query:[{
  kind:'inline',name:'page',enabled:true,schema:{kind:'scalar',type:'integer',minimum:1,maximum:6},value:'original-request-text'
}],body:{kind:'none'}}} as unknown as ApiContract;
const row=(kind:string,value:string)=>({kind,cells:[{field,value}]});

it.each(['zh-CN','en'] as const)('explains an out-of-range generated row, then binds only the corrected dataset (%s)', async locale=>{
  const generation=generationCatalog(contract,{kind:'dataset'},[]);
  const generated=parseGeneration(generation,{rows:[row('valid','2'),row('boundary','1'),row('negative','0')]});
  const dataset:DatasetAsset={formatVersion:1,id:crypto.randomUUID(),name:'generated',...materialize(generation,generated)};
  const mapping=generationCatalog(contract,{kind:'bind',datasetId:dataset.id},[],dataset);
  const info={...mapping,rows:parseGeneration(mapping,{rows:[row('valid','page')]})};
  const original={id:'test',name:'unchanged',scope:'base'} as ApiTestCase;
  let current=original;
  const ai={
    priorGenerationValue:()=>undefined,
    async adoptGeneration(rows:GenerationRow[],create?:unknown){
      expect(create).toBe(createDraft);
      current=applyGeneration(contract,current,info,rows,dataset);
      return true;
    }
  } as unknown as AiStore;
  const {i18n}=createI18nInstance();
  i18n.global.locale.value=locale;
  const createDraft=vi.fn(async()=>true);
  const review=mount(AiGenerationReview,{props:{ai,info},global:{plugins:[i18n],provide:{aiDatasetDraft:createDraft}}});
  expect(review.get(".field-row label").text()).toContain(locale==='zh-CN'?'整数':'Integer');
  expect(review.get(".field-row select").attributes('aria-label')).toBe(field);
  const apply=async()=>{await review.get('[data-testid="ai-fields-adopt"]').trigger('click');await flushPromises()};
  await apply();
  const message=review.get('[role="alert"]').text();
  expect(message).toContain(locale==='zh-CN'?'第 3 行':'Row 3');
  expect(message).toContain('page');
  expect(message).toMatch(locale==='zh-CN'?/不符合字段约束.*删除.*其他列/:/field constraints.*remove.*another column/i);
  expect(message).not.toMatch(/original-request-text|\b0\b|ai-generation/);
  expect(current).toBe(original);
  expect(dataset.rows).toEqual([{page:2},{page:1},{page:0}]);
  review.unmount();
  dataset.rows.splice(2,1);
  const refreshed=generationCatalog(contract,{kind:'bind',datasetId:dataset.id},[],dataset);
  const accepted=mount(AiGenerationReview,{
    props:{ai,info:{...refreshed,rows:parseGeneration(refreshed,{rows:[row('valid','page')]})}},
    global:{plugins:[i18n],provide:{aiDatasetDraft:createDraft}},
  });
  await accepted.get('[data-testid="ai-fields-adopt"]').trigger('click');
  await flushPromises();
  expect(accepted.find('[role="alert"]').exists()).toBe(false);
  expect(createDraft).not.toHaveBeenCalled();
  expect(current.dataDriver).toMatchObject({datasetId:dataset.id,bindings:[{field,column:'page',type:'integer'}]});
  expect(current.requestOverride).toMatchObject({query:[{name:'page',value:'{{page}}'}]});
});
