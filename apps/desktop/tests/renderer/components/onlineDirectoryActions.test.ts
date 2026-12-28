// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import SideTree from "../../../src/renderer/src/components/SideTree.vue";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useTreeStore } from "../../../src/renderer/src/stores/tree.js";
import { useWorkflowDesignStore } from "../../../src/renderer/src/stores/workflowDesign.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import type { OnlineTreeNodeDTO } from "../../../src/shared/tree-dto.js";
import { toTreeNode } from "../../../src/main/tree.js";
import type { DirectoryBridge } from "../../../src/renderer/src/directoryTools.js";
import { IDS, makeApi, makeWorkspace, projectOne, projectTwo, uuid } from "../../main/helpers/contract-assets.js";

enableAutoUnmount(afterEach);
const node = (kind: OnlineTreeNodeDTO["kind"], id: string, children: OnlineTreeNodeDTO[] = []): OnlineTreeNodeDTO => ({ source: "online", kind, id, key: id, label: `${kind}节点`, children });

describe("cross-project copy mappings", () => {
  it.each(["local", "online"] as const)("D-07 rejects an extractor-shadowed assertion before calling the %s bridge", async mode => {
    const data = makeWorkspace(), from = projectOne(data), to = projectTwo(data);
    const asset = makeApi(uuid(850), "Orders"), sample = asset.cases[0]!;
    asset.contract.request.path = "/{{owner}}";
    sample.extractors = [{ id: "latest", name: "published", method: "value", selector: { target: "bodyJson", path: "$.id" } }];
    sample.assertions = [{ id: "check", op: "eq", target: "bodyText", expected: "{{expected}}" }];
    from.collections = [{ ...from.collections[0]!, apis: [asset], folders: [] }];
    from.workflows = [];
    to.variables = { input: "hidden-input", published: "hidden-result", check: "hidden-check" };
    const original = structuredClone(data);
    const online = mode === "online";
    const projectId = online ? "33" : from.id, destination = online ? "44" : to.id;
    const modulePath = projectId + "/collections/" + IDS.collectionOne;
    const root = node("project", projectId, [node("collection", modulePath, [node("api", modulePath + "/apis/" + asset.contract.id + "/api.yaml")])]);
    const apply = vi.fn<DirectoryBridge["apply"]>().mockResolvedValue({ parent: IDS.collectionTwo, ids: [uuid(851)] });
    const tools: DirectoryBridge = {
      id: projectId, scope: mode, revision: "source-1", apply, seed: vi.fn(), draft: () => undefined,
      projects: [{ id: destination, label: "Target" }],
      inspect: async id => id ? { project: to, revision: "target-1" } : { project: from, revision: "source-1" },
    };
    const api = createMemoryApi(), workspace = useWorkspaceStore(api), tree = useTreeStore(api, workspace), workflowDesign = useWorkflowDesignStore(api);
    const debug = vi.spyOn(api, "debugStart"), execute = vi.spyOn(api, "onlineExecution");
    workspace.tree = toTreeNode(data, tools.revision);
    workspace.opened = true;
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = online ? "en" : "zh-CN";
    const wrapper = mount(SideTree, { attachTo: document.body, props: {
      api, workspace, tree, workflowDesign, tools, reportError: vi.fn(),
      ...(online ? { treeRoot: root, onlineProject: root, readonly: true, onlineWritable: true }
        : { activeProjectLocator: { workspaceId: data.id, groupId: IDS.groupOne, projectId } }),
    }, global: { plugins: [i18n] } });
    const body = new DOMWrapper(document.body);
    const selects = () => wrapper.findAllComponents({ name: "ASelect" });
    const fields = () => selects().filter(field => field.attributes("data-testid") === "directory-mapping");
    const submit = () => body.get('[data-testid="directory-submit"]');
    await wrapper.get('[data-testid="tree-container-row"] [data-testid="tree-group-toggle"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="tree-api-row"]').exists()).toBe(true));
    await wrapper.get('[data-testid="tree-api-row"] [data-testid="tree-more"]').trigger("click");
    await body.get('[data-testid="directory-copy-to"]').trigger("click");
    await vi.waitFor(() => expect(body.find('[data-testid="directory-destination"]').exists()).toBe(true));
    const project = selects().find(field => ((field.props("options") ?? []) as { value: string }[]).some(item => item.value === destination))!;
    project.vm.$emit("update:value", destination);
    project.vm.$emit("change", destination);
    await flushPromises();
    selects().find(field => field.attributes("data-testid") === "directory-destination")!.vm.$emit("update:value", IDS.collectionTwo);
    await flushPromises();
    await body.get('.directory-form input[type="checkbox"]').setValue(true);
    await flushPromises();
    expect(body.findAll(".directory-mapping").map(label => label.text()), body.get(".directory-form").text()).toEqual([
      expect.stringContaining("owner"), expect.stringContaining("expected"),
    ]);
    expect(body.get(".directory-form").text()).not.toContain("hidden-");
    expect(submit().text().replace(/\s/g, "")).toBe(online ? "Duplicate" : "复制");
    expect(submit().attributes("disabled")).toBeDefined();
    const options = (index: number) => (fields()[index]!.props("options") as { value: string }[]).map(item => item.value);
    expect(options(0)).toEqual(["input", "published", "check"]);
    expect(options(1)).toEqual(["input", "check"]);
    fields()[0]!.vm.$emit("update:value", "input");
    // A delayed selection from the old list must not bypass either guard.
    fields()[1]!.vm.$emit("update:value", "published");
    await flushPromises();
    expect(body.get('[data-testid="directory-impact"]').text()).toContain(online ? "Choose another destination" : "目标映射不可用");
    expect(submit().attributes("disabled")).toBeDefined();
    wrapper.findAllComponents({ name: "AButton" }).find(button => button.attributes("data-testid") === "directory-submit")!.vm.$emit("click");
    await flushPromises();
    expect(apply).not.toHaveBeenCalled();
    expect(tools.seed).not.toHaveBeenCalled();
    expect(debug).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(data).toEqual(original);
    fields()[1]!.vm.$emit("update:value", "check");
    fields()[0]!.vm.$emit("update:value", "published");
    await flushPromises();
    expect(submit().attributes("disabled")).toBeUndefined();
    await submit().trigger("click");
    await flushPromises();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ kind: "copy", includeCases: true, mappings: [
      { kind: "variable", source: "owner", target: "published" },
      { kind: "variable", source: "expected", target: "check" },
    ] }), "source-1", destination, expect.objectContaining({ revision: "target-1" }));
  });
});

describe("online directory action menus", () => {
  it("keeps responses collapsed and navigates by identity without selecting on expansion",async()=>{
    const api=createMemoryApi(),workspace=useWorkspaceStore(api),tree=useTreeStore(api,workspace),workflowDesign=useWorkflowDesignStore(api);
    const entry=node("api","p/apis/a/api.yaml"),empty=node("api","p/apis/b/api.yaml");
    entry.responseSummaries=[{key:"one",status:"200",description:"订单",missing:false},{key:"two",status:"404",description:"已移除",missing:false}];
    const root=node("project","p",[entry,empty]);
    const w=mount(SideTree,{props:{api,workspace,tree,workflowDesign,reportError:()=>{},treeRoot:root,onlineProject:root,readonly:true},global:{plugins:[createI18nInstance().i18n]}});
    expect(w.findAll('[data-testid="tree-response-toggle"]')).toHaveLength(1);
    expect(w.find('[data-testid="tree-response"]').exists()).toBe(false);
    await w.get('[data-testid="tree-response-toggle"]').trigger("click");
    expect(w.emitted("select")).toBeUndefined();
    const rows=w.findAll('[data-testid="tree-response"]');
    expect(rows.map(row=>row.text())).toEqual(["200订单","404已移除"]);
    await rows[1]!.trigger("click");
    expect(w.emitted("response")?.[0]?.[1]).toBe("two");
    expect(w.emitted("select")).toBeUndefined();
  });
  it("exposes folder creation and rename/delete for exact module, folder and API nodes, and hides writes for a viewer", async () => {
    const api = createMemoryApi(), workspace = useWorkspaceStore(api), tree = useTreeStore(api, workspace), workflowDesign = useWorkflowDesignStore(api);
    const request = node("api", "33/collections/module/folders/folder/apis/api/api.yaml");
    const folder = node("folder", "33/collections/module/folders/folder", [request]);
    const collection = node("collection", "33/collections/module", [folder]);
    const root = node("project", "33", [collection]);
    const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
    const wrapper = mount(SideTree, { props: { api, workspace, tree, workflowDesign, reportError: () => {}, treeRoot: root, onlineProject: root,
      readonly: true, onlineWritable: true, onlineExpanded: [collection.key, folder.key], showCreateInHeader: true }, global: { plugins: [i18n] } });
    await flushPromises();
    for (const target of [collection, folder, request]) {
      const row = wrapper.findAll(".node").find(item => item.get(".row-title").attributes("data-node-id") === target.id)!;
      await row.get('[data-testid="tree-more"]').trigger("click");
      const shareMenu = new DOMWrapper(document.body).get('[role="menu"]');
      await shareMenu.get('[data-testid="node-share"]').trigger("click");
      expect(wrapper.emitted("share-document")?.at(-1)).toEqual([target]);
      await row.get('[data-testid="tree-more"]').trigger("click");
      const menu = new DOMWrapper(document.body).get('[role="menu"]');
      expect(menu.find('[data-testid="new-folder"]').exists()).toBe(target.kind !== "api");
      expect(menu.get('[data-testid="node-rename"]').text()).toBe("重命名");
      expect(menu.get('[data-testid="node-delete"]').text()).toBe("删除");
      await menu.get('[data-testid="node-delete"]').trigger("click");
      expect(wrapper.emitted("online-directory-action")?.at(-1)).toEqual(["delete", target]);
    }
    await wrapper.setProps({ onlineSelectedKey: folder.key });
    await wrapper.get('[data-testid="directory-create"]').trigger("click");
    await new DOMWrapper(document.body).get('[role="menu"] [data-testid="new-folder"]').trigger("click");
    expect(wrapper.emitted("online-directory-action")?.at(-1)).toEqual(["folder", folder]);
    await wrapper.setProps({ onlineWritable: false });
    expect(wrapper.findAll('[data-testid="tree-more"]')).toHaveLength(2);
    const child = wrapper.findAll(".node").find(item => item.get(".row-title").attributes("data-node-id") === folder.id)!;
    await child.get('[data-testid="tree-more"]').trigger("click");
    const readonly = new DOMWrapper(document.body).get('[role="menu"]');
    expect(readonly.findAll('[role="menuitem"]').map(item => item.text())).toEqual(["文件夹设置"]);
    await readonly.get('[data-testid="container-manage"]').trigger("click");
    expect(wrapper.emitted("container-settings")?.[0]).toEqual([folder]);
    expect(wrapper.find('[data-testid="directory-create"]').exists()).toBe(false);
  });
});
