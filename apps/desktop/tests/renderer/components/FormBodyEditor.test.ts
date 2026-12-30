// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { enableAutoUnmount, mount } from "@vue/test-utils";
import { shallowReactive } from "vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import FormBodyEditor from "../../../src/renderer/src/components/FormBodyEditor.vue";
import type { FormBody } from "@apitern/core/schema";
enableAutoUnmount(afterEach);
function setup() {
  const body:FormBody=shallowReactive({kind:"urlencoded" as const,
    fields:[{id:"qty",name:"qty",value:"001",enabled:true},{id:"tag",name:"tag",value:"old",enabled:false}],
    schema:{kind:"object" as const,properties:{qty:{kind:"scalar" as const,type:"integer" as const,minimum:1},tag:{kind:"scalar" as const,type:"string" as const,maxLength:8}},required:["qty"],additionalProperties:true}});
  const wrapper=mount(FormBodyEditor,{props:{body,readOnly:false,models:[],scope:"body"},global:{plugins:[createI18nInstance().i18n]}});
  return {body,wrapper};
}
it('renames the typed definition and restores the exact field, schema and order after remove and undo',async()=>{
  const {body,wrapper:w}=setup();
  await w.get('[data-testid=body-field-name]').setValue('amount');
  expect(body.schema).toMatchObject({properties:{amount:{minimum:1}},required:["amount"]});
  expect(body.fields[0]).toMatchObject({value:"001",name:"amount"});
  await w.get('[data-testid=body-remove-field-0]').trigger('click');
  expect(body.schema?.kind==='object' && Object.keys(body.schema.properties)).toEqual(["tag"]);
  await w.get('[data-testid=body-undo-remove]').trigger('click');
  expect(body.fields.map(f=>[f.name,f.value,f.enabled])).toEqual([["amount","001",true],["tag","old",false]]);
  expect(body.schema).toMatchObject({properties:{amount:{minimum:1}},required:["amount"]});
});

it("restores the text rule, value and file after changing kind, renaming and returning",async()=>{
  const body: FormBody=shallowReactive({kind:"multipart" as const,
    entries:[{id:"qty",name:"qty",kind:"text" as const,value:"001",enabled:true}],
    schema:{kind:"object" as const,properties:{qty:{kind:"scalar" as const,type:"integer" as const,minimum:1}},required:["qty"],additionalProperties:true}});
  const w=mount(FormBodyEditor,{props:{body,readOnly:false,models:[],scope:"body"},global:{plugins:[createI18nInstance().i18n]}});
  const kind=()=>w.get('[data-testid=body-field-kind-0]');
  await kind().setValue("file");
  await w.get('[role=alert] button:last-child').trigger("click");
  const file=body.entries[0]!;
  if(file.kind!=="file")throw Error();
  file.file.path="QA-image.png";
  await w.get('[data-testid=body-field-name]').setValue('amount');
  await kind().setValue("text");
  expect(body.entries[0]).toMatchObject({kind:"text",value:"001",name:"amount"});
  expect(body.schema).toMatchObject({properties:{amount:{minimum:1}},required:["amount"]});
  await w.setProps({drafts:{"body.fields.qty.schema.enum":{value:"invalid",error:"invalid"}}});
  await kind().setValue("file");
  expect(w.get('[data-testid=form-issue]').text()).toMatch(/修正|Correct this field/);
  await w.setProps({drafts:{}});
  await kind().setValue("file");
  await w.get('[role=alert] button:last-child').trigger("click");
  expect(body.entries[0]).toMatchObject({kind:"file",file:{path:"QA-image.png"}});
});
it('blocks collisions without overwriting either existing rule',async()=>{
  const {body,wrapper:w}=setup();const before=JSON.stringify(body);
  await w.get('[data-testid=body-field-name]').setValue('tag');
  expect(JSON.stringify(body)).toBe(before);
  expect(w.get('[data-testid=form-issue]').text()).toContain("tag");
});
it("previews repair of legacy duplicate IDs and mixed part kinds without discarding values, order or rules",async()=>{
  const body:FormBody=shallowReactive({kind:"multipart" as const,entries:[
    {id:"same",name:"qty",kind:"text" as const,value:"001",enabled:true},
    {id:"same",name:"qty",kind:"file" as const,file:{path:"ref/original.bin"},enabled:false,upload:{maxBytes:12}},
    {id:"other",name:"qty_file",kind:"text" as const,value:"untouched",enabled:true}],
    schema:{kind:"object" as const,properties:{qty:{kind:"scalar" as const,type:"integer" as const,minimum:1},qty_file:{kind:"scalar" as const,type:"string" as const}},required:["qty"],additionalProperties:true}});
  const w=mount(FormBodyEditor,{props:{body,readOnly:false,models:[],scope:"body"},global:{plugins:[createI18nInstance().i18n]}});
  const before=JSON.stringify(body);
  const preview=()=>w.get('[data-testid=form-repair-preview]').trigger("click");
  await preview();
  expect(w.get('[data-testid=form-repair-changes]').text()).toContain("qty_file_2");
  await w.get('[data-testid=form-repair-cancel]').trigger("click");
  expect(JSON.stringify(body)).toBe(before);
  await preview();await w.setProps({readOnly:true});
  expect(w.find('[data-testid=form-repair-apply]').exists()).toBe(false);
  expect(JSON.stringify(body)).toBe(before);
  await w.setProps({readOnly:false});
  await preview();await w.get('[data-testid=form-repair-apply]').trigger("click");
  expect(body.entries.map(e=>e.name)).toEqual(["qty","qty_file_2","qty_file"]);
  expect(new Set(body.entries.map(e=>e.id)).size).toBe(3);
  expect(body.entries[1]).toMatchObject({file:{path:"ref/original.bin"},enabled:false,upload:{maxBytes:12}});
  expect(body.schema).toMatchObject({properties:{qty:{minimum:1},qty_file_2:{type:"string"}},required:["qty"]});
  expect(w.get('[data-testid=body-field-name]').element.matches(":disabled")).toBe(false);
});
it("offers a repair even without a schema, and never merges different upload rules on rename",async()=>{
  const body:FormBody=shallowReactive({kind:"multipart" as const,entries:[
    {id:"same",name:"a",kind:"file" as const,file:{path:"file/a"},enabled:true,upload:{maxBytes:2}},
    {id:"same",name:"b",kind:"file" as const,file:{path:"file/b"},enabled:true,upload:{maxBytes:7}}]});
  const w=mount(FormBodyEditor,{props:{body,readOnly:false,models:[],scope:"body"},global:{plugins:[createI18nInstance().i18n]}});
  await w.get('[data-testid=form-repair-preview]').trigger("click");
  await w.get('[data-testid=form-repair-apply]').trigger("click");
  expect(body.schema).toBeUndefined();
  const before=JSON.stringify(body);
  await w.get('[data-testid=body-field-name]').setValue("b");
  expect(w.get('[data-testid=form-issue]').text()).toContain("b");
  expect(JSON.stringify(body)).toBe(before);
});
