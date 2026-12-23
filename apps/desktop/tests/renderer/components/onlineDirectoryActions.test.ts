// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import SideTree from "../../../src/renderer/src/components/SideTree.vue";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useTreeStore } from "../../../src/renderer/src/stores/tree.js";
import { useWorkflowDesignStore } from "../../../src/renderer/src/stores/workflowDesign.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import type { OnlineTreeNodeDTO } from "../../../src/shared/tree-dto.js";

enableAutoUnmount(afterEach);
const node = (kind: OnlineTreeNodeDTO["kind"], id: string, children: OnlineTreeNodeDTO[] = []): OnlineTreeNodeDTO => ({ source: "online", kind, id, key: id, label: `${kind}节点`, children });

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
