// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import BodyFileField from "../../../src/renderer/src/components/BodyFileField.vue";
import CaseRequestFields from "../../../src/renderer/src/components/CaseRequestFields.vue";
import type { RequestBody } from "@apitern/core/schema";
import type { DebugFileReference } from "../../../src/shared/types.js";
import { bodyFilePickerKey, boundFileSizeKey } from "../../../src/renderer/src/components/bodyRuleDrafts.js";
const picker=vi.fn<()=>Promise<DebugFileReference|null>>();
it("reports binary bounds for known bytes, typed paths and MIME type without changing their values",async()=>{
  const target=reactive({kind:"binary" as const,file:{path:""},contentType:"application/octet-stream",
    upload:{minBytes:2,maxBytes:5,extensions:[".bin"],mediaTypes:["application/octet-stream"]}});
  const debugPickFile=vi.fn<()=>Promise<DebugFileReference|null>>();
  const { i18n }=createI18nInstance();i18n.global.locale.value="zh-CN";
  const view=mount(BodyFileField,{props:{target,api:{debugPickFile},readOnly:false},global:{plugins:[i18n]}});
  const warning=()=>view.get('[data-testid="file-constraints"]').text();
  for(const [size,problem] of [[0,"小于"],[1,"小于"],[6,"大于"],[5,""]] as const){
    debugPickFile.mockResolvedValueOnce({path:"fixtures/demo.bin",name:"demo.bin",size});
    await view.get('[data-testid="body-binary-pick"]').trigger("click");await flushPromises();
    if(problem)expect(warning()).toContain(problem);else expect(warning()).not.toMatch(/大于|小于/);
    expect(target.file).toEqual({path:"fixtures/demo.bin"});
  }
  await view.get('[data-testid="body-binary-path"]').setValue("fixtures/wrong.txt");
  await view.get('[data-testid="body-binary-content-type"]').setValue("text/plain");
  expect(warning()).toContain("扩展名不符");
  expect(warning()).toContain("媒体类型不符");
  expect(warning()).toContain("大小待");
  expect(warning()).toContain(".bin");
  expect(warning()).toContain("application/octet-stream");
  expect(target.file.path).toBe("fixtures/wrong.txt");
  expect(target.contentType).toBe("text/plain");
  i18n.global.locale.value="en";await flushPromises();
  expect(warning()).toContain("Extension mismatch");
});
enableAutoUnmount(afterEach);
it("uses the online binding for exact paths only and distinguishes missing metadata from zero bytes",async()=>{
  const target=reactive({kind:"binary" as const,file:{path:"demo.bin"},upload:{minBytes:2,maxBytes:5}});
  const { i18n }=createI18nInstance();i18n.global.locale.value="zh-CN";
  const view=mount(BodyFileField,{props:{target,online:true,readOnly:false},global:{
    plugins:[i18n],provide:{[boundFileSizeKey as symbol]:(path:string)=>path==="demo.bin"?0:undefined},
  }});
  expect(view.text()).toContain("0 B");
  expect(view.text()).toContain("小于");
  await view.get('[data-testid="body-binary-path"]').setValue("other.bin");
  expect(view.text()).not.toContain("0 B");
  expect(view.text()).toContain("大小待");
});
const field=()=>reactive({kind:"file" as const, file:{path:""},filename:"custom.txt",contentType:"text/plain"});
function setup(){
  const debugPickFile=vi.fn<()=>Promise<DebugFileReference|null>>();
  const target=field();
  const render=()=>mount(BodyFileField,{props:{target,api:{debugPickFile},index:0,readOnly:false},global:{plugins:[createI18nInstance().i18n]}});
  return {target,debugPickFile,render};
}
it('distinguishes empty from missing, restores the matching summary, cancels or clears without stale metadata',async()=>{
  const {target,debugPickFile,render}=setup();
  const w=render();
  debugPickFile.mockResolvedValueOnce({path:'fixture/empty.txt',size:0,name:'empty.txt'}).mockResolvedValueOnce(null);
  await w.get('[data-testid=body-file-pick-0]').trigger('click');await flushPromises();
  expect(w.text()).toContain('0 B');
  await w.get('[data-testid=body-file-pick-0]').trigger('click');await flushPromises();
  expect(target.file.path).toBe('fixture/empty.txt');
  w.unmount();const next=render();
  expect(next.text()).toContain('0 B');
  await next.get('[data-testid=body-file-clear-0]').trigger('click');
  expect(target.file.path).toBe('');
  expect(target.filename).toBeUndefined();
  expect(next.text()).not.toContain('0 B');
  expect(target.contentType).toBe('text/plain');
});
it('ignores a picker finishing after switching target or losing write permission',async()=>{
  const {target,debugPickFile,render}=setup();
  const w=render(), other=field();
  for(const change of [{target:other},{readOnly:true}]){
    let done!:(v:DebugFileReference)=>void;
    debugPickFile.mockReturnValueOnce(new Promise(resolve=>done=resolve));
    await w.get('[data-testid=body-file-pick-0]').trigger('click');
    await w.setProps(change);
    done({path:'late',name:'late',size:8});await flushPromises();
    expect(other.file.path).toBe('');expect(target.file.path).toBe('');
  }
});
function caseFields(body:RequestBody,online=false){
  const request=reactive({protocol:"http" as const,method:"POST" as const,baseUrl:"",path:"/",
    pathParams:[],headers:[],cookies:[],query:[],auth:{kind:"none" as const},body});
  const w=mount(CaseRequestFields,{props:{request,online,disabled:false},global:{provide:{[bodyFilePickerKey]:{debugPickFile:picker}},plugins:[createI18nInstance().i18n]}});
  return {request,w};
}
it("clears a zero-byte case sample, replaces it with a picked file and rejects a late response after changing kind",async()=>{
  const original={kind:"binary" as const,contentType:"application/octet-stream",upload:{minBytes:2}};
  const {request,w}=caseFields({...original,file:{path:"",sampleBytes:0}});
  await w.get('[data-testid=custom-body]').trigger("click");
  expect(w.text()).toContain("0 B");
  expect(w.find('[data-testid=upload-minBytes]').exists()).toBe(false);
  await w.get('[data-testid=case-file-clear]').trigger("click");
  expect(request.body).toEqual({...original,file:{path:""}});
  picker.mockResolvedValueOnce({path:"fixtures/first.bin",name:"first.bin",size:7}).mockResolvedValueOnce(null);
  await w.get('[data-testid=case-file-pick]').trigger("click");await flushPromises();
  await w.get('[data-testid=case-file-pick]').trigger("click");await flushPromises();
  expect(w.text()).toContain("7 B");
  let complete!:(file:DebugFileReference)=>void;
  picker.mockReturnValueOnce(new Promise(resolve=>complete=resolve));
  await w.get('[data-testid=case-file-pick]').trigger("click");
  await w.get('[data-testid=case-body-kind]').setValue("none");
  complete({path:"late.bin",name:"late.bin",size:9});await flushPromises();
  await w.get('[data-testid=case-body-kind]').setValue("binary");
  expect(request.body).toEqual({...original,file:{path:"fixtures/first.bin"}});
  await w.setProps({disabled:true});
  expect(w.get('[data-testid=case-file-clear]').element.matches(":disabled")).toBe(true);
});
it("identifies bound file paths online and removes a case part's sent filename with its path",async()=>{
  const text={id:"t",kind:"text" as const,name:"note",value:"unchanged",enabled:true};
  const {request,w}=caseFields({kind:"multipart",entries:[
    {kind:"file",id:"f",enabled:true,name:"doc",filename:"named.bin",file:{path:"ref/test.bin"},contentType:"application/octet-stream"},text]},true);
  await w.get('[data-testid=custom-body]').trigger("click");
  expect(w.text()).toMatch(/项目相对路径|Project-relative path/);
  await w.get('[data-testid=case-file-path]').setValue("C:/fixture/other.bin");
  expect(w.get('[role=alert]').text()).toMatch(/绝对路径|absolute local paths/);
  await w.get('[data-testid=case-file-path]').setValue("");
  expect(w.find('[role=alert]').exists()).toBe(false);
  expect(request.body).toEqual({kind:"multipart",entries:[
    {kind:"file",id:"f",enabled:true,name:"doc",file:{path:""},contentType:"application/octet-stream"},text]});
  expect(w.find('[data-testid=case-file-clear]').exists()).toBe(false);
  await w.get('[data-testid=case-body-kind]').setValue("graphql");
  expect(w.findAll('input[aria-label="operationName"],[data-testid=case-graphql-operation]')).toHaveLength(1);
});
it("drops a synthetic part name when replacing the sample with an actual attachment",async()=>{
  const {request,w}=caseFields({kind:"multipart",entries:[
    {kind:"file",id:"f",enabled:true,name:"doc",filename:"invalid.xyz",file:{path:"",sampleBytes:3},contentType:"application/octet-stream"}]},true);
  await w.get('[data-testid=custom-body]').trigger("click");
  await w.get('[data-testid=case-file-path]').setValue("uploads/actual.pdf");
  expect(request.body).toEqual({kind:"multipart",entries:[
    {kind:"file",id:"f",enabled:true,name:"doc",file:{path:"uploads/actual.pdf"},contentType:"application/octet-stream"}]});
});
