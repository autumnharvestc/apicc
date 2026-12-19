import { describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createAdminI18n } from "../../src/i18n/index.js";
import MemberExecutionAccess from "../../src/components/MemberExecutionAccess.vue";
import { AdminApiError } from "../../src/api/client.js";

const allowed = {role:"EDITOR" as const,reason:"allowed",task:true,schedule:false,editScripts:false,
  agents:[{name:"QA-01",availability:"available" as const,approval:"versions" as const}]};
function open(read = vi.fn(async (_ws:string,_project:string,_user:string)=>allowed)) {
  const {i18n} = createAdminI18n();
  i18n.global.locale.value = "zh-CN";
  const panel = mount(MemberExecutionAccess,{
    props:{workspaceId:"2",userId:"3",projectId:"4",projects:[{id:"4",name:"订单"},{id:"5",name:"库存"}],revision:2,read},
    global:{plugins:[i18n],stubs:{ RouterLink:true }},
  });
  return {read,panel,i18n};
}
describe("project execution access",()=>{
  it("loads only expanded details and never presents version approval as blanket access",async()=>{
    const {panel,read,i18n}=open();
    expect(read).not.toHaveBeenCalled();
    await panel.get("summary").trigger("click");await flushPromises();
    expect(read).toHaveBeenCalledWith("2","4","3");
    expect(panel.text()).toContain("QA-01");
    expect(panel.text()).toContain("按脚本版本批准");
    expect(panel.text()).toContain("项目管理员授予调度权限");
    expect(panel.text()).toContain("不可编辑");
    i18n.global.locale.value="en";await flushPromises();
    expect(panel.text()).toContain("Specific script versions");
    expect(panel.text()).not.toContain("未授权");
    await panel.setProps({revision:3});await flushPromises();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([["directory-policy","身份管理员"],["pending-confirmation","重新加入"]])("names the right authority for %s", async (reason,label)=>{
    const read=vi.fn(async()=>({...allowed,task:false,reason,agents:[]}));
    const {panel}=open(read);
    await panel.get("summary").trigger("click");await flushPromises();
    expect(panel.text()).toContain(label);
    expect(panel.text()).not.toContain("QA-01");
  });

  it("does not leak a previous project or member after switching, refusal or closure",async()=>{
    let resolve!: (data:typeof allowed)=>void;
    const {read,panel}=open(vi.fn(async (_w:string,_p:string,_u:string)=>allowed)
      .mockImplementationOnce(()=>new Promise(r=>{resolve=r;}))
      .mockRejectedValueOnce(new AdminApiError(403,"forbidden","private detail")));
    await panel.get("summary").trigger("click");
    await panel.setProps({userId:"9",projectId:"5"});await flushPromises();
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith("2","5","9");
    resolve(allowed);await flushPromises();
    expect(panel.text()).not.toContain("QA-01");
    expect(panel.text()).not.toContain("private detail");
    expect(panel.text()).toContain("有效项目管理权");
    await panel.get("[data-testid=access-refresh]").trigger("click");await flushPromises();
    expect(panel.text()).toContain("QA-01");
    await panel.get("summary").trigger("click");
    expect(panel.text()).not.toContain("QA-01");
    await panel.setProps({projectId:""});await panel.get("summary").trigger("click");
    await panel.get("select").setValue("4");await flushPromises();
    expect(read).toHaveBeenLastCalledWith("2","4","9");
  });
});
