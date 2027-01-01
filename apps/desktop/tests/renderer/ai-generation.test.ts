import { describe, expect, it } from 'vitest';
import type { ApiContract, ApiTestCase, DatasetAsset } from '@apitern/core';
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
 it("only publishes approved bind columns and rejects arbitrary or sensitive column names",()=>{
   const d={...dataset,columns:['other','units','secret']};
   const kind='bind' as const, datasetId=d.id;
   const info=generationCatalog(source,{kind,datasetId,columns:['units']},[],d);
   expect(info.columns).toEqual(['units']);
   expect(JSON.stringify(info)).not.toContain("other");
   expect(()=>checkRows(info,[row("query.page","other")])).toThrow();
   for(const columns of [['not_found'],['secret'],['units','units']])
     expect(()=>generationCatalog(source,{kind,datasetId,columns},[],d)).toThrow("ai-generation-dataset-unavailable");
 });
 it("does not confuse an omitted value, null and a retained field",()=>{
   const info=catalog({kind:'request'});
   const records=[{kind:"valid" as const,cells:[{field:"query.page",value:"invalid"},{field:"json.order.qty",value:""}]}];
   expect(()=>applyGeneration(source,item,info,records)).toThrow();
   const draft=applyGeneration(source,item,info,records,undefined,{"query.page":"omit","json.order.qty":"null"});
   expect(draft.requestOverride).toMatchObject({query:[{enabled:false}],body:{content:expect.stringContaining('"qty": null')}});
   expect(source.request.query[0]?.enabled).toBe(true);
   expect(()=>applyGeneration(source,item,info,[row("path.id","")],undefined,{"path.id":"omit"})).toThrow();
 });
 it("fails closed for a duplicate JSON key, missing path slot or shadowed header",()=>{
   const info=catalog({kind:'request'}), c=JSON.parse(JSON.stringify(source));
   c.request.body.content='{"order":{"qty":4,"q\\u0074y":5}}';
   expect(()=>applyGeneration(c,item,info,[row("json.order.qty","2")])).toThrow("duplicate-key");
   c.request.headers.push({...param("x-count"),enabled:false});
   expect(()=>applyGeneration(c,item,info,[row("headers.X-Count","2")])).toThrow();
   c.request.path="/{{id}}";
   expect(()=>applyGeneration(c,item,info,[row("path.id","2")])).toThrow();
 });
 it("applies explicit optional extraction without changing the variable name",()=>{
   const rows=[row('$.order.qty','quantity')],info=catalog({kind:"extract"});
   const draft=applyGeneration(source,item,info,rows,undefined,{'$.order.qty':"optional"});
   expect(draft.extractors).toMatchObject([{name:"quantity",required:false}]);
   expect(()=>applyGeneration(source,item,info,rows,undefined,{'$.order.qty':"null"})).toThrow();
 });
 it("uses only the authorized structural repair and accounts for both generations",async()=>{
   const {runGeneration,generationMessages}=await import("../../src/main/ai/generation.js");
   const info=catalog({kind:"dataset"}),messages=generationMessages(info);
   const preview={bytes:128,outputSchema:{},messages} as Parameters<typeof runGeneration>[1];
   const invoke=async(attempts:number,response:string|Error,badReplies=1)=>{
     const resolved={purpose:'case-suggestion',budgets:{candidateCount:20,maxInputBytes:4096,repairAttempts:attempts},connection:{},model:{}} as Parameters<typeof runGeneration>[2];
     const host={run:async(_options:unknown,handler:(session:unknown)=>Promise<unknown>)=>handler({
       invoke:async(request:{kind:string})=>{
         calls.push(request.kind);
         if(response instanceof Error)throw response;
         return {text:calls.length<=badReplies?response:JSON.stringify({rows:[row("query.page","2")]}),usage:{inputTokens:200,outputTokens:50}};
       }
     })} as unknown as Parameters<typeof runGeneration>[3];
     return runGeneration(info,preview,resolved,host,{signal:new AbortController().signal});
   };
   const calls:string[]=[];
   const bad=JSON.stringify({rows:[row("query.page","90")]});
   await expect(invoke(1,bad)).resolves.toMatchObject({usage:{inputTokens:400,outputTokens:100},generation:{rows:[row("query.page","2")]}});
   expect(calls).toEqual(["initial","repair"]);
   calls.length=0;
   await expect(invoke(2,bad,2)).resolves.toMatchObject({usage:{inputTokens:600,outputTokens:150}});
   expect(calls).toEqual(["initial","repair","repair"]);
   calls.length=0;
   await expect(invoke(1,bad,2)).rejects.toThrow("business-output-invalid");
   expect(calls).toEqual(["initial","repair"]);
   calls.length=0;
   await expect(invoke(0,bad)).rejects.toThrow("business-output-invalid");
   expect(calls).toEqual(["initial"]);
   calls.length=0;
   await expect(invoke(1,new Error("transport"))).rejects.toThrow("transport");
   expect(calls).toEqual(["initial"]);
 });
 it('maps non-ASCII names to stable columns accepted by the binding renderer',()=>{
   const c=JSON.parse(JSON.stringify(source));
   c.request.query=[param("数量"),param("长度")];
   const catalog=generationCatalog(c,{kind:'dataset'},[]);
   const fields=catalog.fields.filter(f=>f.id.startsWith("query."));
   expect(fields).toHaveLength(2);
   expect(new Set(fields.map(f=>f.column)).size).toBe(2);
   const rows=[{kind:'valid' as const,cells:fields.map(f=>({field:f.id,value:"2"}))}];
   const generated={...dataset,...materialize(catalog,rows)};
   c.request.query.reverse();
   const binding=generationCatalog(c,{kind:'bind',datasetId:dataset.id},[],generated);
   for(const f of fields){
     expect(f.column).toMatch(/^[a-zA-Z_][a-zA-Z0-9_-]*$/);
     expect(binding.columns).toContain(f.column);
     expect(binding.fields.find(other=>other.id===f.id)?.column).toBe(f.column);
   }
 });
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
  expect(()=>applyGeneration(source,bound,catalog({kind:'request'}),[row('json.order.qty','3')])).toThrow("ai-generation-bound-field");
  const changed=applyGeneration(source,bound,catalog({kind:'request'}),[row('query.page','3')]);
  expect(changed.dataDriver).toEqual(bound.dataDriver);
  if(changed.requestOverride?.protocol!=="http")throw new Error("expected HTTP");
  expect((changed.requestOverride.body as {content:string}).content).toContain('{{units}}');
  expect(changed.requestOverride.query[0]).toMatchObject({value:'3'});
});

it('identifies the first bad binding cell without exposing the rejected value or changing the case',()=>{
  const mapping=catalog({kind:'bind',datasetId:dataset.id}),rows=[row('query.page','units')];
  const before=JSON.stringify(item);
  const rejects=(contract:ApiContract,info:typeof mapping,input:typeof rows,data:DatasetAsset,reason:string,line?:number)=>{
    let error:unknown;
    try { applyGeneration(contract,item,info,input,data); } catch (e) { error=e; }
    expect(error).toMatchObject({message:'ai-generation-incompatible-column',reason,column:'units',row:line});
    expect(JSON.stringify(error)).not.toMatch(/classified|private|secret|unsafe-content|99999/);
    expect(JSON.stringify(item)).toBe(before);
  };
  rejects(source,mapping,rows,{...dataset,columns:['other'],rows:[{other:1}]},'column');
  for(const [value,reason] of [['private','type'],[1.1,'type'],[null,'type'],[99999,'constraint']] as const){
    rejects(source,mapping,rows,{...dataset,rows:[{units:1},{units:value}]},reason,2);
  }
  rejects(source,mapping,rows,{...dataset,rows:[{units:1},{}]},'missing',2);
  const c=JSON.parse(JSON.stringify(source));
  c.request.body.schema.properties.order.properties.qty={kind:'scalar',type:'string'};
  const info=generationCatalog(c,{kind:'bind',datasetId:dataset.id},[],dataset);
  for(const value of ['{{private}}','unsafe-content"','unsafe-content\\','unsafe-content\n']){
    rejects(c,info,[row('json.order.qty','units')],{...dataset,rows:[{units:'ok'},{units:value}]},'unsafe',2);
  }
});
