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
import CredentialEditor from "../../../src/renderer/src/components/CredentialEditor.vue";
import { IDS } from "../../main/helpers/contract-assets.js";

const project = { workspaceId: IDS.workspace, groupId: IDS.groupOne, projectId: IDS.projectOne };
let wrapper: VueWrapper | undefined;
afterEach(() => { wrapper?.unmount(); wrapper = undefined; vi.restoreAllMocks(); });

describe("project asset disk recovery", () => {
  it.each([
    ["zh-CN", "OnlineApiError: 权限不足 / Permission denied（forbidden）", "权限不允许此操作"],
    ["zh-CN", "Error: version_conflict", "项目版本已变化"],
    ["en", "Error: version_conflict", "The project version changed"],
    ["en", "Error: online-session-changed", "online session changed"],
    ["zh-CN", "Error: model-not-found", "资产已不存在"],
    ["zh-CN", "Error: private-detail slot=forbidden-argument", "无法保存资产"],
  ] as const)("presents %s asset failures without exposing IPC or server details: %s", async (locale, failure, hint) => {
    const modelCreate = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'online:execution': " + failure));
    const assets = useAssetsStore({ modelList: async () => [], componentList: async () => [], modelCreate } as unknown as ApiccApi, () => ({ root: "fixture", readOnly: false }));
    await assets.load(project);
    const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
    wrapper = mount(ProjectAssetsPanel, { props: { direct: true, assets }, global: { plugins: [i18n] } });
    await wrapper.get('[data-testid="asset-model-add"]').trigger("click");
    await wrapper.get('[data-testid="asset-model-name"]').setValue("Pending");
    await wrapper.get('[data-testid="asset-model-save"]').trigger("click");
    await flushPromises();
    expect(modelCreate).toHaveBeenCalledOnce();
    const message = wrapper.get('[data-testid="asset-error"]').text();
    expect(message).toContain(hint);
    expect(message).not.toMatch(/invoking|online:|OnlineApiError|forbidden|version_conflict|private-detail/);
    expect((wrapper.get('[data-testid="asset-model-name"]').element as HTMLInputElement).value).toBe("Pending");
    expect(wrapper.find('[data-testid="asset-refresh-disk"]').exists()).toBe(false);
  });

  it.each([
    ["zh-CN", "credential_version_conflict", "凭据版本已变化"],
    ["en", "credential_version_conflict", "The credential version changed"],
    ["zh-CN", "credential_missing", "未找到凭据"],
    ["en", "credential_missing", "Credential not found"],
    ["zh-CN", "credential_unavailable", "凭据存储不可用"],
    ["en", "credential_unavailable", "The credential store is unavailable"],
  ] as const)("localizes %s credential IPC failures for %s", async (locale, code, hint) => {
    const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
    const detail = code === "credential_version_conflict" ? "固定凭据版本已变化 / Captured credential version changed" : "private-detail";
    const failure = new Error("Error invoking remote method 'online:execution': OnlineApiError: " + detail + "（" + code + "）");
    const api = {
      credentialStatus: vi.fn().mockRejectedValue(failure),
      credentialRemove: vi.fn().mockResolvedValue({ ok: false, error: { code: code.toUpperCase(), refId: "private-ref", message: "private-detail" } }),
    };
    wrapper = mount(CredentialEditor, { props: { api: api as unknown as ApiccApi, locator: project,
      auth: { kind: "bearer", token: { id: "private-ref", policy: "local" } } }, global: { plugins: [i18n] } });
    await flushPromises();
    const message = () => wrapper!.get('[data-testid="credential-error"]').text();
    const fromIpc = message();
    expect(fromIpc).toContain(hint);
    expect(fromIpc).not.toMatch(/invoking|private-|credential_|OnlineApiError/);
    expect(wrapper.get('[data-testid="credential-remove"]').attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="credential-remove"]').trigger("click");
    expect(api.credentialRemove).not.toHaveBeenCalled();
    api.credentialStatus.mockResolvedValueOnce({ ok: true, status: "available" });
    await wrapper.get('[data-testid="credential-reload"]').trigger("click");
    await flushPromises();
    expect(api.credentialStatus).toHaveBeenCalledTimes(2);
    expect(api.credentialRemove).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="credential-remove"]').trigger("click");
    await flushPromises();
    expect(api.credentialRemove).toHaveBeenCalledOnce();
    expect(message()).toBe(fromIpc);
  });

  it("identifies credential status and removal failures without showing internal details or references", async () => {
    const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
    const api = {
      credentialStatus: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'online:execution': Error: private-detail")),
      credentialRemove: vi.fn().mockResolvedValue({ ok: false, error: { code: "CREDENTIAL_VERSION_CONFLICT", refId: "private-ref", message: "private-detail" } }),
    };
    wrapper = mount(CredentialEditor, { props: { api: api as unknown as ApiccApi, locator: project,
      auth: { kind: "bearer", token: { id: "private-ref", policy: "local" } } }, global: { plugins: [i18n] } });
    await flushPromises();
    const message = () => wrapper!.get('[data-testid="credential-error"]').text();
    expect(message()).toContain("无法读取凭据状态");
    expect(message()).not.toMatch(/invoking|private-/);
    expect(wrapper.get('[data-testid="credential-remove"]').attributes("disabled")).toBeDefined();
    api.credentialStatus.mockResolvedValueOnce({ ok: true, status: "available" });
    await wrapper.get('[data-testid="credential-reload"]').trigger("click");
    await flushPromises();
    expect(api.credentialRemove).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="credential-remove"]').trigger("click");
    await flushPromises();
    expect(api.credentialRemove).toHaveBeenCalledOnce();
    expect(message()).toContain("凭据版本已变化");
    expect(message()).not.toMatch(/private-/);
  });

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
