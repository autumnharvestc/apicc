// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import ReportPluginExport from "../../../src/renderer/src/components/ReportPluginExport.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";

it("F02-7 selects only a compatible contribution, supports cancellation and never carries it to another report",async()=>{
  const input={root:"test",scope:{workspaceId:"1",groupId:"2",projectId:"3"},digest:"a".repeat(64),file:"report.json"};
  const items=[{name:"测试报告",version:"1.2.3",id:"demo.reports/reporter.orders"}];
  const dispatch=vi.fn().mockResolvedValueOnce({status:"ready",items}).mockResolvedValueOnce({status:"cancelled",items})
    .mockRejectedValueOnce(Error("PRIVATE_PATH")).mockResolvedValueOnce({status:"ready",items:[]});
  const {i18n}=createI18nInstance();i18n.global.locale.value="zh-CN";
  const view=mount(ReportPluginExport,{props:{input,dispatch},global:{plugins:[i18n]}});
  try{
    await view.get("button").trigger("click");await flushPromises();
    expect(view.text()).toContain("测试报告");
    expect(view.text()).toContain("1.2.3");
    const save=()=>view.get('[data-testid="plugin-report-export"]');
    expect(save().attributes("disabled")).toBeDefined();
    await view.get("select").setValue(items[0]!.id);
    await save().trigger("click");await flushPromises();
    expect(dispatch).toHaveBeenLastCalledWith({...input,reporterId:items[0]!.id});
    expect(view.text()).toContain("取消");
    await save().trigger("click");await flushPromises();
    expect(view.text()).not.toContain("PRIVATE_PATH");
    expect(view.text()).toContain("未保存");
    await view.setProps({input:{...input,file:"other.json",digest:"b".repeat(64)}});
    expect(view.find("select").exists()).toBe(false);
    i18n.global.locale.value="en";
    await view.get("button").trigger("click");await flushPromises();
    expect(view.text()).toContain("No compatible");
  } finally {view.unmount();}
});
