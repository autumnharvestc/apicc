// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import type { OnlineExecutionInput, SuiteExportSource } from "../../../src/shared/online/execution.js";
import OnlineSuiteExport from "../../../src/renderer/src/components/online/OnlineSuiteExport.vue";
import OnlineExecutionPanel from "../../../src/renderer/src/components/online/OnlineExecutionPanel.vue";
import { OnlineLocalResultSchema } from "../../../src/shared/online/execution.js";

enableAutoUnmount(afterEach);
const context={serverId:"https://server.test/api/v1",ownerId:"7",scope:{workspaceId:"11",groupId:"22",projectId:"33"}};
const source:SuiteExportSource={location:{kind:"agent",agentId:"6"},runId:"55",executionId:"56",
  suiteRunId:"038cf6cc-dcf6-486b-aa23-2f140f59fe21",suiteId:"802600a1-77c8-4959-b866-132b713a48ff",
  projectId:"b719bb31-5aa6-43cb-9a6e-525bcc964a9f"};
const ticket="0f390094-fe5b-4ecc-b465-55fd272738a9";
const button="[data-testid=online-suite-export]";

function harness(call:(input:OnlineExecutionInput)=>Promise<unknown>,language:"en"|"zh-CN"="zh-CN") {
  const execution=createOnlineExecutionStore({onlineExecution:call},{storage:null});
  execution.activate(context);
  execution.visible=true;
  const {i18n}=createI18nInstance();i18n.global.locale.value=language;
  return mount(OnlineSuiteExport,{props:{execution,source,active:true},global:{plugins:[i18n]}});
}

it.each(["en","zh-CN"] as const)("displays one action and handles cancellation, retry and success in %s",async locale=>{
  let calls=0;
  const wrapper=harness(async input=>{
    if(input.operation==="prepareSuiteExport"){
      expect(input).toEqual({context,operation:"prepareSuiteExport",source,locale});
      if(++calls===1)return {state:"cancelled"};
      if(calls===2)throw Error("private-host-error");
      return {state:"ready",ticket};
    }
    expect(input).toEqual({context,operation:"finishSuiteExport",ticket,save:true});
    return {state:"saved",folder:"suite-report-folder"};
  },locale);
  expect(wrapper.get(button).text()).toBe(locale==="en"?"Export report":"导出报告");
  await wrapper.get(button).trigger("click");await flushPromises();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(wrapper.get(button).attributes("disabled")).toBeUndefined();
  await wrapper.get(button).trigger("click");await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).not.toContain("private-host-error");
  await wrapper.get(button).trigger("click");await flushPromises();
  expect(wrapper.get('[role="status"]').text()).toContain("suite-report-folder");
  expect(wrapper.text()).toMatch(/HTML.*JSON.*JUnit/);
  expect(calls).toBe(3);
});

it.each(["record","project","hide","dispose"])("discards a late folder choice after %s and prevents duplicate requests",async change=>{
  let resolve!:()=>void;
  const wait=new Promise<void>(done=>{resolve=done;});
  const call=vi.fn(async (input:OnlineExecutionInput)=>{
    if(input.operation==="prepareSuiteExport"){await wait;return {state:"ready",ticket};}
    return {state:"cancelled"};
  });
  const wrapper=harness(call);
  await wrapper.get(button).trigger("click");
  expect(wrapper.get(button).attributes("disabled")).toBeDefined();
  await wrapper.get(button).trigger("click");
  expect(call).toHaveBeenCalledTimes(1);
  if(change==="dispose")wrapper.unmount();
  if(change==="record")await wrapper.setProps({source:{...source,runId:"122"}});
  if(change==="project")wrapper.props("execution").activate({...context,ownerId:"8"});
  if(change==="hide")await wrapper.setProps({active:false});
  resolve();await flushPromises();
  expect(call).toHaveBeenCalledTimes(2);
  expect(call).toHaveBeenLastCalledWith({operation:"finishSuiteExport",context,ticket,save:false});
});

it("takes the archived local receipt from the selected project and cancels a write on record switch",async()=>{
  let resolve!:()=>void;
  const waiting=new Promise<void>(done=>{resolve=done;});
  const call=vi.fn(async(input:OnlineExecutionInput)=>{
    if(input.operation==="prepareSuiteExport")return {state:"ready",ticket};
    if(input.operation==="finishSuiteExport"&&input.save){await waiting;return {state:"saved",folder:"previous-folder"};}
    return {state:"cancelled"};
  });
  const execution=createOnlineExecutionStore({onlineExecution:call},{storage:null});
  execution.activate(context);
  execution.visible=true;
  const runId="68875576-03cb-4b12-b38c-0c547a50e6b0";
  const {suiteRunId,suiteId,projectId}=source;
  const receipt=OnlineLocalResultSchema.parse({location:{kind:"local"},runId,snapshotId:"1",manifestHash:"m",runtimeCompatibilityId:"fixture",scriptTimeoutMs:3000,
    output:{kind:"suite",result:{collectionId:suiteId,collectionName:"Orders",startedAt:"2026-11-01T00:00:00Z",finishedAt:"2026-11-01T00:00:02Z",
      total:0,passed:0,failed:0,cases:[],suite:{suiteRunId,projectId,definitionRevision:"rev",verdict:"passed",total:0,passed:0,failed:0,skipped:0}}}});
  execution.localResult=receipt;
  execution.resultSelection={kind:"local",runId};
  const projectLocator={workspaceId:"1",groupId:"2",projectId};
  const {i18n}=createI18nInstance();
  const wrapper=mount(OnlineExecutionPanel,{props:{execution,reportOnly:true,projectLocator:{...projectLocator,projectId:suiteId}},global:{plugins:[i18n]}});
  await wrapper.get('[data-testid="record-open-report"]').trigger("click");
  expect(wrapper.find(button).exists()).toBe(false);
  await wrapper.setProps({projectLocator});
  await wrapper.get(button).trigger("click");await flushPromises();
  expect(call).toHaveBeenNthCalledWith(1,expect.objectContaining({operation:"prepareSuiteExport",source:{runId,suiteRunId,suiteId,projectId,location:{kind:"local"}}}));
  expect(call).toHaveBeenNthCalledWith(2,{operation:"finishSuiteExport",context,ticket,save:true});
  execution.resultSelection={kind:"local",runId:ticket};
  await flushPromises();
  expect(call).toHaveBeenNthCalledWith(3,{operation:"finishSuiteExport",context,ticket,save:false});
  resolve();await flushPromises();
  expect(wrapper.text()).not.toContain("previous-folder");
});

it("invalidates a stale history view when export learns of permission loss",async()=>{
  const wrapper=harness(async()=>{throw Error("HTTP 403 forbidden");});
  const execution=wrapper.props("execution"),authorized=execution.captureHistoryAccess(source.runId);
  await wrapper.get(button).trigger("click");await flushPromises();
  expect(authorized()).toBe(false);
  expect(execution.error).toContain("报告");
  expect(wrapper.text()).not.toContain("HTTP 403");
});
