// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { computed } from "vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createAssetSessions, projectAssetLinks, selectAssetLink, projectAssetPlace } from "../../../src/renderer/src/stores/projectAssetSessions.js";
import { useAssetsStore } from "../../../src/renderer/src/stores/assets.js";
import ProjectAssetsPanel from "../../../src/renderer/src/components/ProjectAssetsPanel.vue";
import type { ApiccApi } from "../../../src/shared/types.js";

enableAutoUnmount(afterEach);

it("routes each unsaved link to its own draft across remounts and rejects stale links after cancellation or close", async () => {
  const sessions = createAssetSessions(), drafts = sessions.forKey("A");
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const assets = useAssetsStore({ modelList: async () => [], componentList: async () => [] } as unknown as ApiccApi, () => ({ root: "A", readOnly: false }));
  await assets.load({ workspaceId: crypto.randomUUID(), groupId: crypto.randomUUID(), projectId: crypto.randomUUID() });
  const links = computed(() => projectAssetLinks(drafts, i18n.global.t));
  const open = () => mount(ProjectAssetsPanel, { props: { drafts, assets, direct: true }, global: { plugins: [i18n] } });
  const panel = open();
  await panel.get('[data-testid="asset-model-add"]').trigger("click");
  await panel.get('[data-testid="asset-model-name"]').setValue("订单模型");
  await panel.get('[data-testid="asset-tab-components"]').trigger("click");
  await panel.get('[data-testid="asset-component-kind"]').setValue("example");
  await panel.get('[data-testid="asset-component-add"]').trigger("click");
  await panel.get('[data-testid="component-example-value"]').setValue("{");
  expect(links.value).toHaveLength(2);
  const [model, example] = links.value;
  expect(model!.place.title).toContain("订单模型");
  expect(example!.place.title).toContain("示例");
  expect(example!.status).toBe("输入有误");
  expect(sessions.hasDrafts("A")).toBe(true);
  expect(sessions.hasDrafts("B")).toBe(false);
  panel.unmount();
  expect(selectAssetLink(sessions.forKey("B"), model!.place.id)).toBe(false);
  expect(selectAssetLink(sessions.forKey("A"), model!.place.id)).toBe(true);
  const restored = open(); await flushPromises();
  expect(restored.get('[data-testid="asset-tab-models"]').attributes("aria-selected")).toBe("true");
  expect((restored.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("订单模型");
  await restored.get('[data-testid="asset-model-discard"]').trigger("click");
  const body = new DOMWrapper(document.body);
  expect(body.get('[role="dialog"]').text()).toContain("放弃新建模型");
  expect(body.get('[role="dialog"]').text()).toContain("订单模型");
  await body.get('[data-testid="dialog-cancel"]').trigger("click");
  expect(links.value).toHaveLength(2);
  await restored.get('[data-testid="asset-model-discard"]').trigger("click");
  await restored.get('[data-testid="asset-model-name"]').setValue("修改后的模型");
  expect(body.find('[data-testid="dialog-confirm"]').exists()).toBe(false);
  await restored.get('[data-testid="asset-model-discard"]').trigger("click");
  await body.get('[data-testid="dialog-confirm"]').trigger("click");
  expect(selectAssetLink(drafts, model!.place.id)).toBe(false);
  expect(selectAssetLink(drafts, example!.place.id)).toBe(true);
  await flushPromises();
  expect(restored.get('[data-testid="asset-tab-components"]').attributes("aria-selected")).toBe("true");
  expect((restored.get('[data-testid="component-example-value"]').element as HTMLTextAreaElement).value).toBe("{");
  expect(restored.get('[data-testid="asset-component-save"]').attributes("disabled")).toBeDefined();
  await restored.get('[data-testid="asset-component-discard"]').trigger("click");
  expect(body.get('[role="dialog"]').text()).toContain("放弃新建组件");
  await body.get('[data-testid="dialog-cancel"]').trigger("click");
  expect((restored.get('[data-testid="component-example-value"]').element as HTMLTextAreaElement).value).toBe("{");
  restored.unmount(); sessions.evict("A");
  expect(sessions.hasDrafts("A")).toBe(false);
  expect(selectAssetLink(sessions.forKey("A"), example!.place.id)).toBe(false);
});


it("routes back from an external caller to a saved model without listing it as unsaved", async () => {
  const drafts = createAssetSessions().forKey("A");
  const { i18n } = createI18nInstance();
  const id = crypto.randomUUID();
  const assets = useAssetsStore({
    modelList: async () => [{ id, formatVersion: 1, name: "订单模型", description: "", schema: { kind: "scalar", type: "string" } }],
    componentList: async () => [],
  } as unknown as ApiccApi, () => ({ root: "A", readOnly: false }));
  await assets.load({ workspaceId: crypto.randomUUID(), groupId: crypto.randomUUID(), projectId: crypto.randomUUID() });
  const panel = mount(ProjectAssetsPanel, { props: { drafts, assets, direct: true }, global: { plugins: [i18n] } });
  await flushPromises();
  const saved = projectAssetPlace(drafts, i18n.global.t);
  expect(saved.title).toContain("订单模型");
  expect(projectAssetLinks(drafts, i18n.global.t)).toHaveLength(0);
  await panel.get('[data-testid="asset-tab-components"]').trigger("click");
  expect(selectAssetLink(drafts, saved.id)).toBe(true);
  expect(drafts.activeSection).toBe("models");
  expect(drafts.selectedModelId).toBe(id);
  expect(selectAssetLink(drafts, "model:missing")).toBe(false);
});
