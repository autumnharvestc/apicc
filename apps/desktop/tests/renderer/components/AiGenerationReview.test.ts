// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { ApiContract, ApiTestCase, DatasetAsset } from '@apitern/core';
import { parseGeneration } from '../../../src/main/ai/generation.js';
import { applyGeneration, generationCatalog, materialize, type GenerationRow } from '../../../src/shared/ai/generation.js';
import AiGenerationReview from '../../../src/renderer/src/components/ai/AiGenerationReview.vue';
import type { AiStore } from '../../../src/renderer/src/stores/ai.js';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { extractionExamples } from '../../../src/renderer/src/ai/extractionExamples.js';

enableAutoUnmount(afterEach);

const field='query.page';
const contract={request:{protocol:'http',pathParams:[],headers:[],query:[{
  kind:'inline',name:'page',enabled:true,schema:{kind:'scalar',type:'integer',minimum:1,maximum:6},value:'original-request-text'
}],body:{kind:'none'}}} as unknown as ApiContract;
const row=(kind:string,value:string)=>({kind,cells:[{field,value}]});

it("retains every unchecked value when several review rows change in one turn", async()=>{
  const request=structuredClone(contract);
  const query=request.request.query;
  const first=query[0]!;
  if(first.kind !== "inline")throw Error("inline field expected");
  query.push({...first,name:"size"},{...first,name:"limit"});
  const spec=generationCatalog(request,{kind:"request"},[]);
  const cells=spec.fields.map(f=>({field:f.id,value:"4"}));
  const info={...spec,rows:parseGeneration(spec,{rows:[{kind:"valid",cells}]})};
  const checkGeneration=vi.fn();
  const ai={priorGenerationValue:()=>"2",checkGeneration} as unknown as AiStore;
  const {i18n}=createI18nInstance();
  const review=mount(AiGenerationReview,{attachTo:document.body,props:{ai,info},global:{plugins:[i18n]}});
  const rows=review.findAll(".field-row");
  expect(rows).toHaveLength(3);
  for (const row of rows.slice(1)) (row.get('input[type=checkbox]').element as HTMLInputElement).click();
  await flushPromises();
  for(const row of rows.slice(1)) {
    expect(row.get("td:last-child").text()).toMatch(/保留|Keep/);
    expect(row.findAll("td")[2]!.text()).toBe("2");
  }
  await review.get('[data-testid=ai-fields-adopt]').trigger("click");
  expect(checkGeneration.mock.calls[0]![0][0].cells).toEqual([cells[0]]);
});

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
    generationDataset:dataset,
    checkGeneration(rows:GenerationRow[]){ return applyGeneration(contract,current,info,rows,dataset); },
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
  expect(current).toBe(original);
  await accepted.get('[data-testid="ai-fields-confirm"]').trigger('click');await flushPromises();
  expect(createDraft).not.toHaveBeenCalled();
  expect(current.dataDriver).toMatchObject({datasetId:dataset.id,bindings:[{field,column:'page',type:'integer'}]});
  expect(current.requestOverride).toMatchObject({query:[{name:'page',value:'{{page}}'}]});
});

function extractContract() {
  const node = (type:string) => ({kind:'scalar',type});
  const properties = {
    orderId:{...node('integer'),maximum:500}, status:node('string'), trackingNo:node('string'),
    ok:node('boolean'), name:node('string'), internal:{kind:'object',properties:{count:node('integer')}},
    account:{kind:'object',properties:{orderId:node('integer')}},
    data:{kind:'object',properties:{count:node('integer')}},
    accessToken:node('string'), authorization:node('string'),
  };
  const value = {orderId:300,status:'PAID',ok:true,trackingNo:'file:///private/report.txt',name:'real-person@example.test',
    internal:{count:121},account:{orderId:123},data:{count:7},accessToken:'opaque-key',authorization:'Bearer credential'};
  const media = {schema:{kind:'object',properties},examples:[{kind:'inline',name:'Hidden name',value}]};
  const response = {kind:'inline',status:'201',content:{'application/json':media}};
  const source = {metadata:{name:'Order'},responses:[response]} as unknown as ApiContract;
  return {media,response,source,value};
}

it.each(['zh-CN','en'] as const)('displays only local, safe examples next to their response source (%s)',async locale=>{
  const {source}=extractContract();
  const catalog=generationCatalog(source,{kind:'extract'},[]);
  const cells=catalog.fields.map((f,i)=>({field:f.id,value:'var'+i}));
  const info={...catalog,rows:parseGeneration(catalog,{rows:[{kind:'valid',cells:cells.map(c=>({field:c.field,variableName:c.value}))}]})};
  const original=JSON.stringify(info);
  const ai={extractionContract:source,priorGenerationValue:()=>undefined,checkGeneration:vi.fn()} as unknown as AiStore;
  const {i18n}=createI18nInstance();i18n.global.locale.value=locale;
  const w=mount(AiGenerationReview,{props:{ai,info},global:{plugins:[i18n],provide:{aiDatasetDraft:vi.fn()}}});
  const rows=w.findAll('.field-row');
  const first=rows.find(r=>r.text().includes('$.orderId'))!;
  expect(first.get('label').text()).not.toContain('application/json');
  expect(first.text().match(/application\/json/g)).toHaveLength(1);
  expect(first.get('[data-testid="extract-example"]').text()).toContain('300');
  expect(w.text()).toContain('PAID');
  expect(w.text()).toContain(locale==='zh-CN'?'无安全示例':'No safe example');
  expect(w.html()).not.toMatch(/file:\/|private\/report|opaque-key|real-person|Bearer credential|Hidden name|\b121\b|\b123\b/);
  await first.get('select').setValue('optional');
  expect(w.text()).toContain(locale==='zh-CN'?'低优先级':'lower priority');
  await w.get('[data-testid=ai-fields-adopt]').trigger('click');
  await flushPromises();
  expect(w.find('[data-testid=ai-fields-confirm]').exists()).toBe(true);
  expect(JSON.stringify(info)).toBe(original);
  expect(original).not.toMatch(/300|PAID|credential|real-person|private\/report/);
});

it('omits unknown, out-of-range, unsafe, ambiguous and inherited samples without traversing accessors',()=>{
  const {media,response,source,value}=extractContract();
  const examples=()=>extractionExamples(source);
  expect([...examples()]).toEqual([['$.orderId','300'],['$.status','PAID'],['$.ok','true'],['$.data.count','7']]);
  const protectedCase = { extractors:[{ id:'private',name:'row',sensitive:true,method:'value' as const,
    selector:{target:'bodyJson' as const,match:'first' as const,path:'$.orderId'} }] };
  expect(extractionExamples(source,[protectedCase]).size).toBe(0);
  value.orderId=501;
  value.status='C:\\Users\\example\\secret.txt';
  expect(examples().has('$.orderId')).toBe(false);
  expect(examples().has('$.status')).toBe(false);
  const getter=vi.fn(()=>100);
  Object.defineProperty(value,'orderId',{get:getter,enumerable:true});
  expect(examples().has('$.orderId')).toBe(false);
  expect(getter).not.toHaveBeenCalled();
  value.data=Object.create({count:7});
  expect(examples().has('$.data.count')).toBe(false);
  (source.responses as unknown[]).push({...response,status:'202'});
  expect(examples().size).toBe(0);
  source.responses.pop();
  media.examples[0]!.kind='componentRef';
  expect(examples().size).toBe(0);
  expect(extractionExamples(undefined).size).toBe(0);
});
