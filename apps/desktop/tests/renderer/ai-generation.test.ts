import { describe, expect, it } from 'vitest';
import type { ApiContract, ApiTestCase, DatasetAsset } from '@apicc/core';
import { generationCatalog, checkRows, applyGeneration, materialize, type GenerationTask } from '../../src/shared/ai/generation.js';
const qty = {kind:'scalar',type:'integer',minimum:1,maximum:6};
const name = {kind:'scalar',type:'string'};
const schema = {kind:'object',properties:{order:{kind:'object',properties:{qty,token:name}}}};
const param = (name:string)=>({kind:'inline',name,enabled:true,schema:qty,value:'4'});
const source = {
 request:{protocol:'http',pathParams:[param('id')],query:[param('page')],headers:[param('Authorization'),param('X-Count')],
 body:{kind:'json',schema,content:'{"order":{"qty":4,"token":"classified"}}'}},
 responses:[{kind:'inline',status:'200',content:{'application/json':{schema}}}]
} as unknown as ApiContract;
const item = {id:'base',name:'Keep',scope:'base',extractors:[]} as unknown as ApiTestCase;
const dataset = {formatVersion:1,name:'x',id:crypto.randomUUID(),columns:['units','secret'],rows:[{units:1},{units:4}]} as DatasetAsset;
const catalog=(task:GenerationTask)=>generationCatalog(source,task,[],dataset);
const row=(field:string,value:string,kind:'valid'|'negative'|'boundary'='valid')=>({kind,cells:[{field,value}]});
describe('approved AI edits',()=>{
 it('sends structure only and honors exclusions, never uses protected names or arbitrary patches',()=>{
   const info=generationCatalog(source,{kind:'request'},['query','headers']);
   expect(info.fields.map(f=>f.id)).toEqual(['path.id','json.order.qty']);
   expect(JSON.stringify(info)).not.toMatch(/classified|token|Authorization|secret/);
   for (const field of ['json.order.token','query.page','json.__proto__','path.unknown'])
     expect(()=>checkRows(info,[row(field,'2')])).toThrow();
   for (const value of ['abc','0','8','{{secret}}','1\r\n']) expect(()=>checkRows(info,[row('path.id',value)])).toThrow();
 });
 it('does not produce invalid enum or patterned fields, or leak enumerated values',()=>{
   const c=JSON.parse(JSON.stringify(source));
   c.request.query[0].schema.enum=['internal'];
   c.request.pathParams[0].schema.pattern='private';
   const info=generationCatalog(c,{kind:'request'},[]);
   expect(info.fields.map(f=>f.id)).not.toContain('query.page');
   expect(info.fields.map(f=>f.id)).not.toContain('path.id');
 });
 it('keeps unaffected values and types and rejects overwritten parent',()=>{
   const info=catalog({kind:'request'}), rows=[row('json.order.qty','2')];
   const draft=applyGeneration(source,item,info,rows);
   expect((draft.requestOverride as any).body).toMatchObject({content:expect.stringContaining('classified')});
   expect(JSON.parse((draft.requestOverride as any).body.content).order.qty).toBe(2);
   expect(item.requestOverride).toBeUndefined();
   expect(()=>applyGeneration(source,{...item,requestOverride:{...source.request,body:{kind:'json',content:'{"order":42}'}} as any},info,rows)).toThrow();
 });
 it.each(['urlencoded','multipart'])('preserves file entries in %s',kind=>{
   const c=JSON.parse(JSON.stringify(source)); const fields=[{kind:'text',enabled:true,name:'remark',value:'old'}];
   c.request.body=kind==='urlencoded'?{kind,fields}:{kind,entries:[...fields,{kind:'file',name:'upload',file:{path:'private'}}]};
   const info=generationCatalog(c,{kind:'request'},[]);
   expect(JSON.stringify(info)).not.toMatch(/upload|private/);
   const result=applyGeneration(c,item,info,[row('form.remark','new')]);
   expect(JSON.stringify(result)).toContain('new');expect(JSON.stringify(c)).toContain('old');
   if(kind==='multipart')expect(JSON.stringify(result)).toContain('private');
 });
 it('derives extractors only from a declared response and rejects duplicate variables',()=>{
   const same=generationCatalog({...source,responses:[...source.responses,...source.responses]},{kind:'extract'},[]);
   expect(same.fields.map(f=>f.id)).toEqual(['$.order.qty']);
   const info=catalog({kind:'extract'}),rows=[row('$.order.qty','quantity')];
   const draft=applyGeneration(source,item,info,rows);
   expect(draft.extractors![0]).toMatchObject({name:'quantity',required:true,expectedType:'integer',selector:{path:'$.order.qty'}});
   expect(()=>checkRows(info,[row('$.order.qty','true')])).toThrow();
   expect(()=>applyGeneration(source,draft,info,rows)).toThrow();
   expect(()=>checkRows(info,[row('$.order.token','auth')])).toThrow();
 });
 it('checks positive and intentional violations and enforces type on every binding',()=>{
   const info=catalog({kind:'dataset'});
   expect(materialize(info,[row('query.page','2'),row('query.page','1','boundary'),row('query.page','0','negative')]).rows).toEqual([{page:2},{page:1},{page:0}]);
   expect(()=>materialize(info,[row('query.page','4','negative')])).toThrow();
   const mapping=catalog({kind:'bind',datasetId:dataset.id}),rows=[row('query.page','units')];
   expect(applyGeneration(source,item,mapping,rows,dataset).dataDriver).toMatchObject({kind:'dataset',datasetId:dataset.id,bindings:[{column:"units",field:"query.page",type:"integer"}]});
   expect(()=>applyGeneration(source,{...item,dataDriver:{kind:'dataset',datasetId:crypto.randomUUID()}},mapping,rows,dataset)).toThrow();
   const numeric=applyGeneration(source,item,mapping,[row('json.order.qty','units')],dataset);
   const content=(numeric.requestOverride as any).body.content;
   expect(JSON.parse(content.replace('{{units}}','2')).order.qty).toBe(2);
   for(const changed of [{...dataset,id:crypto.randomUUID()},{...dataset,rows:[{units:'x'}]},{...dataset,rows:[{}]}])
      expect(()=>applyGeneration(source,item,mapping,rows,changed)).toThrow();
 });
});

it('uses variableName instead of soliciting literal boolean responses for extraction', async () => {
  const { generationMessages, parseGeneration } = await import('../../src/main/ai/generation.js');
  const info=catalog({kind:'extract'});
  const prompt=generationMessages(info)[0]!.content;
  expect(prompt).toContain('variableName'); expect(prompt).not.toContain('true/false');
  const field=info.fields[0]!.id;
  expect(parseGeneration(info, { rows:[{kind:'valid',cells:[{field,variableName:'orderCount'}]}] })).toEqual([row(field,'orderCount')]);
  expect(()=>parseGeneration(info, {rows:[row(field,'true')]})).toThrow();
  expect(()=>parseGeneration(info, {rows:[{kind:'valid',cells:[{field,variableName:'true'}]}]})).toThrow();
});
it('shows existing values locally, preserves numeric binding when applying another field', async () => {
  const { previousGenerationValue }=await import('../../src/shared/ai/generation.js');
  const info=catalog({kind:'bind',datasetId:dataset.id});
  expect(previousGenerationValue(source,item,'json.order.qty')).toBe('4');
  const bound=applyGeneration(source,item,info,[row('json.order.qty','units')],dataset);
  expect(previousGenerationValue(source,bound,'json.order.qty')).toBeUndefined();
  const changed=applyGeneration(source,bound,catalog({kind:'request'}),[row('json.order.qty','3')]);
  expect(changed.dataDriver).toBeUndefined();
  if(changed.requestOverride?.protocol!=="http")throw new Error("expected HTTP");
  expect(JSON.parse((changed.requestOverride.body as {content:string}).content).order.qty).toEqual(3);
});
