// @vitest-environment jsdom
import { mount,flushPromises } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { describe,it,expect,vi } from "vitest";
import { ContractWorkspaceSchema } from "@apitern/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import ProjectRevisions from "../../../src/renderer/src/components/ProjectRevisions.vue";
import { localEventTime } from "../../../src/renderer/src/execution/recordMessages.js";
import { computed } from "vue";
import { newWorkbenchPosition, workbenchPositionKey } from "../../../src/renderer/src/stores/workbenchPosition.js";
function open(initial={}, position=newWorkbenchPosition(), openApiDraft?: (...args:unknown[])=>Promise<void>, online=false, head="2") {
  const first=ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  first.collections[0]!.apis[0]!.contract.metadata.description = "V-169-A";
  const second=structuredClone(first);
  second.collections[0]!.apis[0]!.contract.metadata.description = "V-169-B";
  second.collections[0]!.apis[0]!.contract.metadata.name="Latest";
  const projectRevision=vi.fn(async ({operation,version})=>{
    if(operation==="list")return {entries:("revoked" in initial?["3","2","1"]:head==="2"?["2","1"]:[head,"2","1"]).map(v=>({version:v,source:v==="1"?"observed":"edit",actor:v==="1"?"tester":"editor",createdAt:v==="1"?"2026-12-20T04:00:00":"2026-12-23T04:00:00"}))};
    if(operation==="read")return {project:version==="1"?first:second, ...(online ? { sourceGroupId: version==="1"?"19":"22" } : {})};
    throw Error("version_conflict");
  });
  const view=mount(ProjectRevisions,{props:{initial,scope:online ? { kind:"online",context:{scope:{groupId:"22"}} } : {kind:"local",projectId:first.id},writable:true,dirty:false,
    api:{projectRevision}, openApiDraft, collaboration:{}} as any,global:{
    provide:{ [workbenchPositionKey]: computed(()=>position) },
    plugins:[createI18n({locale:"zh-CN",legacy:false})],
    stubs:{AModal:{template:"<div><slot/></div>"},RevisionAssociations:true}
  }});
  return {view,projectRevision,first,second};
}
it("purges already cached revisions on a denied online read without waiting for window focus",async()=>{
  const {view,projectRevision}=open({revoked:true},newWorkbenchPosition(),undefined,true);await flushPromises();
  expect(view.findAll(".entry")).toHaveLength(3);
  projectRevision.mockRejectedValueOnce(new Error("forbidden"));
  await view.findAll(".entry")[2]!.trigger("click");await flushPromises();
  expect(view.findAll(".entry")).toHaveLength(0);
  expect(view.emitted("denied")).toHaveLength(1);
  view.unmount();
});
describe("project history",()=>{
  it.each(["library","missing"] as const)("CO-03 keeps the candidate safe when the next entry changes scope or its revision is missing (%s)",async kind=>{
    const owner=newWorkbenchPosition();
    const original=open({version:"1"},owner);
    await flushPromises();
    const apiName=original.first.collections[0]!.apis[0]!.contract.metadata.name;
    const row=original.view.findAll("article").find(x=>x.get("strong").text()===apiName)!;
    await row.findAll("button").find(x=>x.text()==="恢复为草稿")!.trigger("click");
    await original.view.get("[data-testid=revision-api-description]").setValue("pending API description");
    await original.view.get("[data-testid=revision-keep]").trigger("click");
    original.view.unmount();
    if(kind==="missing")owner.revisionCandidate!.version="0";
    const reopened=open(kind==="library"?{library:true}:{},owner);
    await flushPromises();
    expect(owner.revisionCandidate?.apiFields?.description).toBe("pending API description");
    if(kind==="library"){
      expect(reopened.projectRevision.mock.calls.every(([r])=>!r.scope.library)).toBe(true);
      expect((reopened.view.get("[data-testid=revision-api-description]").element as HTMLTextAreaElement).value).toBe("pending API description");
    }else{
      expect(reopened.view.find(".entry").exists()).toBe(false);
      const confirm=vi.spyOn(window,"confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
      try{
        await reopened.view.get("[data-testid=revision-abandon-unavailable]").trigger("click");
        expect(owner.revisionCandidate?.apiFields?.description).toBe("pending API description");
        await reopened.view.get("[data-testid=revision-abandon-unavailable]").trigger("click");
        await flushPromises();
        expect(owner.revisionCandidate).toBeNull();
        expect(reopened.view.find(".entry").exists()).toBe(true);
        expect(reopened.projectRevision.mock.calls.every(([r])=>r.operation==="list"||r.operation==="read")).toBe(true);
      }finally{confirm.mockRestore()}
    }
    reopened.view.unmount();
  });

  it("distinguishes two edits across midnight in two time zones",()=>{
    const before="2026-12-26T15:59:59.999Z", after="2026-12-26T16:00:00.004Z";
    expect(localEventTime(before,"en","Asia/Shanghai")).toMatch(/26.*23:59:59\.999 UTC\+08:00/);
    expect(localEventTime(after,"en","Asia/Shanghai")).toMatch(/27.*00:00:00\.004 UTC\+08:00/);
    expect(localEventTime(after,"en","America/New_York")).toMatch(/26.*11:00:00\.004 UTC-05:00/);
  });
  it("identifies revisions with local milliseconds, UTC offset and the original timestamp",async()=>{
    const {view}=open();await flushPromises();
    const time=view.get('[data-testid="revision-row"] time');
    expect(time.text()).toMatch(/\.\d{3} UTC[+-]\d{2}:\d{2}/);
    expect(time.attributes("title")).toBe(time.attributes("datetime"));
    expect(time.attributes("datetime")).toContain("2026-12-");
    view.unmount();
  });
  it("shows the actual older and newer descriptions only after both reads", async () => {
    const { view } = open();
    expect(view.find("[data-testid=revision-description]").exists()).toBe(false);
    await flushPromises();
    const diff = view.get("[data-testid=revision-description]");
    expect(diff.get("del").text()).toBe("V-169-A");
    expect(diff.get("ins").text()).toBe("V-169-B");
    view.unmount();
  });
  it.each([false,true])("XR-10 distinguishes an unindexed query from no matches, online=%s",async online=>{
    const {view,projectRevision}=open({},undefined,undefined,online);await flushPromises();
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
    const {view}=open({version:"1"},undefined,undefined,true); await flushPromises();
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
  it.each([false,true])("CO-03 retains a conflicting baseline through edits and repeated reopenings (online=%s)",async online=>{
    const owner=newWorkbenchPosition();
    const handoff=vi.fn(async()=>{});
    const initial=open({version:"1"},owner,handoff,online);await flushPromises();
    const name=initial.first.collections[0]!.apis[0]!.contract.metadata.name;
    const item=initial.view.findAll("article").find(row=>row.get("strong").text()===name)!;
    await item.findAll("button").find(button=>button.text()==="恢复为草稿")!.trigger("click");
    await initial.view.get("[data-testid=revision-api-description]").setValue("candidate 1");
    await initial.view.get("[data-testid=revision-keep]").trigger("click");
    expect(owner.revisionCandidate?.head).toBe("2");
    initial.view.unmount();
    const conflict=open({},owner,handoff,online,"3");await flushPromises();
    expect(conflict.view.get("[data-testid=revision-confirm]").attributes("disabled")).toBeDefined();
    await conflict.view.get("[data-testid=revision-api-description]").setValue("candidate 2");
    expect(owner.revisionCandidate?.head).toBe("2");
    await conflict.view.get("[data-testid=revision-keep]").trigger("click");
    conflict.view.unmount();
    const reopened=open({},owner,handoff,online,"3");await flushPromises();
    expect(reopened.view.get("[data-testid=revision-confirm]").attributes("disabled")).toBeDefined();
    expect(reopened.view.get("[data-testid=revision-to-editor]").attributes("disabled")).toBeDefined();
    await reopened.view.get("form.review").trigger("submit");await flushPromises();
    expect(reopened.projectRevision.mock.calls.some(([call])=>call.operation==="restore")).toBe(false);
    expect(handoff).not.toHaveBeenCalled();
    await reopened.view.get("[data-testid=revision-recompare]").trigger("click");await flushPromises();
    expect(owner.revisionCandidate?.head).toBe("3");
    expect(owner.revisionCandidate?.apiFields?.description).toBe("candidate 2");
    expect(reopened.view.get("[data-testid=revision-confirm]").attributes("disabled")).toBeUndefined();
    expect(reopened.projectRevision.mock.calls.some(([call])=>call.operation==="restore")).toBe(false);
    await reopened.view.get("[data-testid=revision-to-editor]").trigger("click");await flushPromises();
    expect(handoff).toHaveBeenCalledOnce();
    reopened.view.unmount();
  });
  it("keeps an edited candidate across leaving, reopening and handing it to the API editor without committing", async () => {
    const owner = newWorkbenchPosition();
    const handoff = vi.fn(async () => {});
    const initial = open({version:"1"},owner,handoff);
    await flushPromises();
    const name = initial.first.collections[0]!.apis[0]!.contract.metadata.name;
    const api = initial.view.findAll("article").find(item => item.get("strong").text() === name)!;
    await api.findAll("button").find(button => button.text() === "恢复为草稿")!.trigger("click");
    await initial.view.get('[data-testid="revision-api-description"]').setValue("V-169-A-kept");
    const cancel = vi.spyOn(window,"confirm").mockReturnValue(false);
    try {
      const abandon = initial.view.get('[data-testid="revision-abandon"]');
      expect(abandon.text().replace(/\s+/g, "")).toBe("取消");
      await abandon.trigger("click");
      expect(cancel).toHaveBeenCalledOnce();
      expect(owner.revisionCandidate?.apiFields?.description).toBe("V-169-A-kept");
      await initial.view.get('[data-testid="revision-keep"]').trigger("click");
      expect(initial.view.emitted("close")).toHaveLength(1);
      expect(initial.projectRevision.mock.calls.some(([call])=>call.operation==="restore")).toBe(false);
    } finally { cancel.mockRestore(); initial.view.unmount(); }
    const reopened = open({},owner,handoff);
    await flushPromises();
    expect((reopened.view.get('[data-testid="revision-api-description"]').element as HTMLTextAreaElement).value).toBe("V-169-A-kept");
    await reopened.view.get('[data-testid="revision-to-editor"]').trigger("click");
    await flushPromises();
    expect(handoff).toHaveBeenCalledOnce();
    expect(owner.revisionCandidate).toBeNull();
    expect(reopened.second.collections[0]!.apis[0]!.contract.metadata.description).toBe("V-169-B");
    expect(reopened.projectRevision.mock.calls.some(([call])=>call.operation==="restore")).toBe(false);
    reopened.view.unmount();
  });
  it("separates definition success from a missing history record and retries only the append", async () => {
    const { view, projectRevision, first } = open({version:"1"});
    await flushPromises();
    const pendingRestore = { source:"1", previous:"2", manifestHash:"a".repeat(64) };
    projectRevision.mockResolvedValueOnce({ project:first, pendingRestore } as never);
    await view.findAll("button").find(x=>x.text()==="恢复项目")!.trigger("click");
    await view.get(".review").trigger("submit");
    await flushPromises();
    expect(view.get("[data-testid=revision-partial]").text()).toContain("定义已落盘");
    expect(view.text()).not.toContain("已写入新修订");
    projectRevision.mockResolvedValueOnce({ version:"2" } as never);
    await view.get("[data-testid=revision-retry-history]").trigger("click");
    await flushPromises();
    expect(projectRevision.mock.calls.filter(([op])=>op.operation==="restore")).toHaveLength(1);
    expect(projectRevision).toHaveBeenCalledWith(expect.objectContaining({ operation:"recordRestore", manifestHash:pendingRestore.manifestHash }));
    expect(view.text()).toContain("未再次改写定义");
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
