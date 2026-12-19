// @vitest-environment jsdom
import { openSchema, applySchema } from "./schemaActions.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import type { ApiccApi } from "../../../src/shared/types.js";
import type { ApiccBridge } from "../../../src/shared/ipc-contract.js";
import { withPlainArgs } from "../../../src/renderer/src/api/index.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { guardLocalDiskWrites } from "../../../src/renderer/src/diskRefreshPresentation.js";
import { useAssetsStore } from "../../../src/renderer/src/stores/assets.js";
import ProjectAssetsPanel from "../../../src/renderer/src/components/ProjectAssetsPanel.vue";
import { IDS } from "../../main/helpers/contract-assets.js";

const project = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
let wrapper: VueWrapper | undefined;
afterEach(() => { wrapper?.unmount(); wrapper = undefined; vi.restoreAllMocks(); });

describe("project asset disk recovery", () => {
  it("protects invalid model annotations in the local panel without an external draft owner", async () => {
    const model = { formatVersion: 1 as const, id: IDS.model, name: "本地模型", description: "", schema: { kind: "scalar" as const, type: "string" as const } };
    const save = vi.fn(async (_where, value) => value);
    const assets = useAssetsStore({ modelList: async () => [model], componentList: async () => [], modelSave: save } as unknown as ApiccApi, () => ({ root: "C:/local-asset-drafts", readOnly: false }));
    await assets.load(project); const { i18n } = createI18nInstance();
    wrapper = mount(ProjectAssetsPanel, { props: { direct: true, assets }, global: { plugins: [i18n] } });
    await flushPromises();
    await openSchema(wrapper);
    await wrapper.get('[data-testid="schema-default"]').setValue('{"unfinished"');
    expect((wrapper.vm as unknown as { hasDrafts(): boolean }).hasDrafts()).toBe(true);
    expect(wrapper.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises(); expect(save).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="schema-default"]').setValue("0");
    await applySchema(wrapper);
    expect(wrapper.get('[data-testid="asset-model-save"]').attributes("disabled")).toBeUndefined();
    await wrapper.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises();
    expect(save).toHaveBeenCalledOnce(); expect((wrapper.vm as unknown as { hasDrafts(): boolean }).hasDrafts()).toBe(false);
  });

  it("blocks asset submissions during refresh reconciliation, then permits an explicit successful create", async () => {
    let pending = true;
    const created = { formatVersion: 1 as const, id: IDS.model, name: "新模型", description: "", schema: { kind: "scalar" as const, type: "string" as const } };
    const write = vi.fn(async () => created);
    const afterWrite = vi.fn();
    const guarded = guardLocalDiskWrites({ modelCreate: write, modelSave: write, componentCreate: write, componentSave: write } as unknown as ApiccApi,
      () => pending, afterWrite);
    const submit = () => [
      () => guarded.api.modelCreate(project, { name: "新模型", description: "", schema: created.schema }),
      () => guarded.api.modelSave({ ...project, modelId: created.id }, created),
      () => guarded.api.componentCreate(project, { kind: "auth", name: "认证", description: "", definition: { kind: "none" } }),
      () => guarded.api.componentSave({ ...project, componentKind: "auth", componentId: IDS.auth }, { formatVersion: 1, id: IDS.auth, kind: "auth", name: "认证", description: "", definition: { kind: "none" } }),
    ];
    for (const save of submit()) await expect(save()).rejects.toMatchObject({ failure: { reason: "busy" } });
    expect(write).not.toHaveBeenCalled();
    expect(afterWrite).not.toHaveBeenCalled();
    pending = false;
    await expect(submit()[0]!()).resolves.toEqual(created);
    expect(write).toHaveBeenCalledOnce();
    expect(afterWrite).toHaveBeenCalledOnce();
  });

  it("renders typed writer failures in Chinese, preserves drafts and exposes the provided disk recovery action", async () => {
    const created = { formatVersion: 1 as const, id: IDS.model, name: "已保存模型", description: "", schema: { kind: "scalar" as const, type: "string" as const } };
    const component = { formatVersion: 1 as const, id: IDS.parameter, kind: "parameter" as const, name: "参数", description: "",
      definition: { location: "query" as const, name: "q", schema: created.schema, required: false, description: "" } };
    let busy = true;
    const failure = { localWorkspaceFailure: true as const, reason: "busy" as const, root: "C:/project-assets", project };
    const bridge = {
      modelList: async () => [created], componentList: async () => [component],
      modelCreate: async () => busy ? failure : { ...created, id: IDS.unusedModel, name: "新模型" },
      modelSave: async () => failure, componentCreate: async () => failure, componentSave: async () => failure,
    } as unknown as ApiccBridge;
    const assets = useAssetsStore(withPlainArgs(bridge), () => ({ root: failure.root, readOnly: false }));
    await assets.load(project);
    const refreshFromDisk = vi.fn(async () => { busy = false; });
    const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
    wrapper = mount(ProjectAssetsPanel, { props: { direct: true, assets, refreshFromDisk }, global: { plugins: [i18n] } });
    await flushPromises();
    await wrapper.get('[data-testid="asset-model-name"]').setValue("尚未保存的模型草稿");
    for (const action of ["asset-model-save", "asset-component-save"]) {
      await wrapper.get(`[data-testid="${action}"]`).trigger("click");
      await flushPromises();
      expect(wrapper.get('[data-testid="asset-error"]').text()).toContain("工作区有操作正在进行，请等操作完成后重试。");
      expect(wrapper.get('[data-testid="asset-error"]').text()).not.toMatch(/WorkspaceStorageError|Error invoking|\bbusy\b/);
    }
    expect((wrapper.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("尚未保存的模型草稿");
    await wrapper.get('[data-testid="asset-model-add"]').trigger("click");
    expect(wrapper.find('[data-testid="asset-error"]').exists()).toBe(false);
    await wrapper.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises();
    expect(wrapper.get('[data-testid="asset-error"]').text()).toContain("工作区有操作正在进行");
    await wrapper.get('[data-testid="asset-refresh-disk"]').trigger("click"); await flushPromises();
    expect(refreshFromDisk).toHaveBeenCalledOnce();
    expect(wrapper.find('[data-testid="asset-error"]').exists()).toBe(false);
    expect(wrapper.get(`[data-testid="asset-model-select-${created.id}"]`).text()).toContain("尚未保存的模型草稿");
    await wrapper.get('[data-testid="asset-model-save"]').trigger("click"); await flushPromises();
    expect(wrapper.get('[data-testid="asset-feedback"]').text()).toBe("资产已保存");
    expect(wrapper.findAll('[data-testid^="asset-model-select-"]')).toHaveLength(2);
    expect(wrapper.get(`[data-testid="asset-model-select-${IDS.unusedModel}"]`).text()).toBe("新模型");
  });
});
