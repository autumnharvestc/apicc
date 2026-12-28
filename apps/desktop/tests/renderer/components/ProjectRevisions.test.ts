// @vitest-environment jsdom
import { mount,flushPromises } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { describe,it,expect,vi } from "vitest";
import { ContractWorkspaceSchema } from "@apicc/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import ProjectRevisions from "../../../src/renderer/src/components/ProjectRevisions.vue";
function open(initial={}, online=false) {
  const first=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const second=structuredClone(first);
  second.collections[0]!.apis[0]!.contract.metadata.name="Latest";
  const projectRevision=vi.fn(async ({operation,version})=>{
    if(operation==="list")return {entries:("revoked" in initial?["3","2","1"]:["2","1"]).map(v=>({version:v,source:v==="1"?"observed":"edit",actor:v==="1"?"tester":"editor",createdAt:v==="1"?"2026-12-20T04:00:00":"2026-12-23T04:00:00"}))};
    if(operation==="read")return {project:version==="1"?first:second, ...(online ? { sourceGroupId: version==="1"?"19":"22" } : {})};
    throw Error("version_conflict");
  });
  const view=mount(ProjectRevisions,{props:{initial,scope:online ? { kind:"online",context:{scope:{groupId:"22"}} } : {kind:"local",projectId:first.id},writable:true,dirty:false,
    api:{projectRevision}, collaboration:{}} as any,global:{
    plugins:[createI18n({locale:"zh-CN",legacy:false})],
    stubs:{AModal:{template:"<div><slot/></div>"},RevisionAssociations:true}
  }});
  return {view,projectRevision};
}
it("purges already cached revisions on a denied online read without waiting for window focus",async()=>{
  const {view,projectRevision}=open({revoked:true},true);await flushPromises();
  expect(view.findAll(".entry")).toHaveLength(3);
  projectRevision.mockRejectedValueOnce(new Error("forbidden"));
  await view.findAll(".entry")[2]!.trigger("click");await flushPromises();
  expect(view.findAll(".entry")).toHaveLength(0);
  expect(view.emitted("denied")).toHaveLength(1);
  view.unmount();
});
describe("project history",()=>{
  it.each([false,true])("XR-10 distinguishes an unindexed query from no matches, online=%s",async online=>{
    const {view,projectRevision}=open({},online);await flushPromises();
    const input=view.get('input[aria-label="搜索历史"]');
    await input.setValue("Latest");
    expect(view.find('[data-testid="revision-search-pending"]').exists()).toBe(true);
    expect(view.text()).not.toContain("没有匹配的修订");
    await view.get("form.filters").trigger("submit");await flushPromises();
    expect(view.findAll(".entry")).toHaveLength(1);
    expect(view.find('[data-testid="revision-search-pending"]').exists()).toBe(false);
    const old=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!.collections[0]!.apis[0]!.contract.metadata.name;
    await input.setValue(old);
    expect(view.findAll(".entry")).toHaveLength(2);
    await input.setValue("missing-object-011");
    expect(view.text()).toContain("没有匹配的修订");
    await input.setValue("");
    expect(view.findAll(".entry")).toHaveLength(2);
    expect(projectRevision.mock.calls.every(([input])=>["list","read"].includes(input.operation))).toBe(true);
    view.unmount();
  });
  it("RA-05 distinguishes the historical source group and current assignment", async () => {
    const {view}=open({version:"1"},true); await flushPromises();
    const origin=view.get('[data-testid="revision-source-group"]').text();
    expect(origin).toContain("修订来源分组 #19");
    expect(origin).toContain("当前项目分组 #22");
    await view.findAll(".entry")[0]!.trigger("click"); await flushPromises();
    expect(view.find('[data-testid="revision-source-group"]').exists()).toBe(false);
    view.unmount();
  });
  it("hides stale actions on filtered-out revisions and recovers when cleared",async()=>{
    const {view}=open();await flushPromises();
    expect(view.text()).toContain("创建检查点");
    await view.get('select[aria-label="来源"]').setValue("observed");
    expect(view.text()).not.toContain("创建检查点");
    expect(view.findAll("article")).toHaveLength(0);
    await view.get('select[aria-label="来源"]').setValue("");
    expect(view.text()).toContain("创建检查点");
    view.unmount();
  });
  it("requires a fresh comparison after a concurrent update",async()=>{
    const {view,projectRevision}=open();await flushPromises();
    await view.findAll(".entry")[1]!.trigger("click");await flushPromises();
    await view.findAll("button").find(x=>x.text()==="恢复项目")!.trigger("click");
    const confirm=view.get('[data-testid="revision-confirm"]');
    await confirm.element.closest("form")!.dispatchEvent(new Event("submit",{cancelable:true}));await flushPromises();
    expect(projectRevision).toHaveBeenCalledWith(expect.objectContaining({operation:"restore",version:"1",expectedVersion:"2"}));
    expect(view.text()).toContain("项目已变化");
    expect(confirm.attributes("disabled")).toBeDefined();
    expect(view.emitted("restored")).toBeUndefined();
    view.unmount();
  });
  it("combines authors and inclusive local date limits with the selected change source",async()=>{
    const {view}=open();await flushPromises();
    await view.get('select[aria-label="操作者"]').setValue("tester");
    const from=view.get('input[aria-label="从"]'), until=view.get('input[aria-label="至"]');
    await from.setValue("2026-12-20");await until.setValue("2026-12-20");
    expect(view.findAll(".entry")).toHaveLength(1);
    expect(view.get(".entry").text()).toContain("tester");
    await from.setValue("2026-12-21");expect(view.findAll(".entry")).toHaveLength(0);
    await until.setValue("2026-12-23");expect(view.findAll(".entry")).toHaveLength(0);
    await view.get('select[aria-label="操作者"]').setValue("editor");
    expect(view.get(".entry").text()).toContain("editor");
    await view.get('select[aria-label="来源"]').setValue("observed");
    expect(view.findAll(".entry")).toHaveLength(0);
    view.unmount();
  });
  it("never substitutes head for an expired revision",async()=>{
    const {view}=open({version:"0"});await flushPromises();
    expect(view.text()).toContain("已清理");
    expect(view.findAll("article")).toHaveLength(0);
    view.unmount();
  });
});
