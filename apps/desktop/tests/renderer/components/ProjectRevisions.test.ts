// @vitest-environment jsdom
import { mount,flushPromises } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { describe,it,expect,vi } from "vitest";
import { ContractWorkspaceSchema } from "@apicc/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import ProjectRevisions from "../../../src/renderer/src/components/ProjectRevisions.vue";
function open(initial={}) {
  const first=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const second=structuredClone(first);
  second.collections[0]!.apis[0]!.contract.metadata.name="Latest";
  const projectRevision=vi.fn(async ({operation,version})=>{
    if(operation==="list")return {entries:["2","1"].map(v=>({version:v,source:v==="1"?"observed":"edit",actor:v==="1"?"tester":"editor",createdAt:v==="1"?"2026-12-20T04:00:00":"2026-12-23T04:00:00"}))};
    if(operation==="read")return {project:version==="1"?first:second};
    throw Error("version_conflict");
  });
  const view=mount(ProjectRevisions,{props:{initial,scope:{kind:"local",projectId:first.id},writable:true,dirty:false,
    api:{projectRevision}, collaboration:{}} as any,global:{
    plugins:[createI18n({locale:"zh-CN",legacy:false})],
    stubs:{AModal:{template:"<div><slot/></div>"},RevisionAssociations:true}
  }});
  return {view,projectRevision};
}
describe("project history",()=>{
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
