// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import MockPanel from "../../../src/renderer/src/components/MockPanel.vue";
import type { ApiccApi } from "../../../src/shared/types.js";
import type { ProjectLocator } from "../../../src/shared/locations.js";
import type { MockStatus } from "../../../src/shared/mock.js";
import { createMockConfiguredProject, mockFixtureIds } from "../../../../../packages/core/tests/helpers/mockFixtures.js";
import { compileProjectMock } from "../../../../../packages/core/src/mock/compile.js";
import { evaluateMock } from "../../../../../packages/core/src/mock/evaluate.js";
import { createProjectSnapshot } from "../../../../../packages/core/src/assets/snapshot.js";

enableAutoUnmount(afterEach);
function fixture(options: { readOnly?: boolean; locale?: "zh-CN" | "en"; empty?: boolean; draftMemory?: unknown; statusError?: boolean } = {}) {
  const project = createMockConfiguredProject();
  const asset = project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
  const locator: ProjectLocator = { workspaceId: "10000000-0000-4000-8000-000000000080", groupId: "10000000-0000-4000-8000-000000000081", projectId: project.id };
  const apiLocator = { ...locator, collectionId: project.collections[0]!.id, folderIds: [], apiId: asset.contract.id };
  const node = { source: "local", kind: "api", id: asset.contract.id, key: "item-api", label: "查询订单", locator: apiLocator, protocol: "http", method: "GET" };
  const otherNode = { ...node, key: "other-api", label: "另一项目接口", locator: { ...apiLocator, projectId: "10000000-0000-4000-8000-000000000082" } };
  let current: MockStatus = { locator, config: options.empty ? { formatVersion: 1, seed: "test-seed", enabledContractIds: [], rules: [] } : project.mock,
    sourceProjectRevision: "r1", status: "stopped", address: null, diagnostics: [], logs: [], simulated: true };
  const api = {
    mockGet: vi.fn(async () => { if (options.statusError) throw Error("status unavailable"); return current; }),
    mockConfigSave: vi.fn(async input => { current = { ...current, config: input.config, sourceProjectRevision: "r2" }; project.mock = input.config; return current; }),
    mockStart: vi.fn(async () => { const result = compileProjectMock(createProjectSnapshot(project)); if (!result.ok) throw new Error(result.diagnostics.map(x => x.code).join(",")); return current; }),
    mockStop: vi.fn(async () => current), mockReload: vi.fn(async () => current),
    treeGet: vi.fn(async () => ({ source: "local", kind: "root", children: [node, otherNode] })),
    apiGet: vi.fn(async () => ({ api: asset, locator: apiLocator, sourceApiRevision: "a1", sourceProjectRevision: "r1", envs: [] })),
    componentList: vi.fn(async () => []),
  };
  const { i18n } = createI18nInstance(); i18n.global.locale.value = options.locale ?? "zh-CN";
  const wrapper = mount(MockPanel, { props: { api: api as unknown as ApiccApi, locator, readOnly: options.readOnly, draftMemory: options.draftMemory as never }, global: { plugins: [i18n] } });
  return { wrapper, api, project, asset, locator };
}

describe("Mock business rule editing", () => {
  it("returns cancellation of a restored draft to its owner even when status failed", async () => {
    const first=fixture();await flushPromises();await first.wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click");await flushPromises();const memory=first.wrapper.emitted("draft")!.at(-1)![0];first.wrapper.unmount();
    const restored=fixture({draftMemory:memory,statusError:true});await flushPromises();await restored.wrapper.get('[data-testid="mock-cancel-rule"]').trigger("click");await flushPromises();
    expect(restored.wrapper.emitted("draft")?.at(-1)?.[0]).toMatchObject({revision:"r1"});expect((restored.wrapper.emitted("draft")?.at(-1)?.[0] as Record<string,unknown>|undefined)?.ruleEditor).toBeUndefined();
  });
  it("locks a restored rule until status is known, but can cancel it and then recover by explicit refresh", async () => {
    const first = fixture();await flushPromises();await first.wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click");await flushPromises();await first.wrapper.get('[data-testid="mock-rule-delay"]').setValue("123");await flushPromises();const memory = first.wrapper.emitted("draft")!.at(-1)![0];first.wrapper.unmount();
    const restored = fixture({ draftMemory: memory, statusError: true });await flushPromises();
    expect((restored.wrapper.get('[data-testid="mock-rule-delay"]').element.closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
    await restored.wrapper.get('[data-testid="mock-cancel-rule"]').trigger("click");await flushPromises();
    const cancelled = restored.wrapper.emitted("draft")!.at(-1)![0] as Record<string,unknown>;
    expect(cancelled.revision).toBe("r1");expect(cancelled.ruleEditor).toBeUndefined();expect(restored.api.mockConfigSave).not.toHaveBeenCalled();
    restored.api.mockGet.mockImplementationOnce(async()=>({ locator:restored.locator,config:restored.project.mock,sourceProjectRevision:"r1",status:"stopped",address:null,diagnostics:[],logs:[],simulated:true }));
    await restored.wrapper.get('[data-testid="mock-refresh"]').trigger("click");await flushPromises();expect(restored.wrapper.find('[data-testid="mock-rule-editor"]').exists()).toBe(false);expect(restored.wrapper.emitted("draft")!.at(-1)![0]).toBeNull();expect(restored.wrapper.find('[role="alert"]').exists()).toBe(false);
  });
  it("does not roll a confirmed save back when an older status refresh settles later", async () => {
    const { wrapper, api } = fixture();await flushPromises();
    const old = structuredClone(await api.mockGet());let release!: (value:MockStatus)=>void;
    api.mockGet.mockImplementationOnce(() => new Promise(done => { release = done; }));
    await wrapper.get('[data-testid="mock-refresh"]').trigger("click");
    await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click");await flushPromises();
    await wrapper.get('[data-testid="mock-rule-delay"]').setValue("42");await wrapper.get('[data-testid="mock-save"]').trigger("click");await flushPromises();expect(wrapper.get('[data-testid="mock-status"]').text()).toContain("r2");
    release(old);await flushPromises();expect(wrapper.get('[data-testid="mock-status"]').text()).toContain("r2");expect(wrapper.get('[data-testid="mock-rule-table"]').text()).toContain("42");expect(wrapper.find('[data-testid="mock-unsaved"]').exists()).toBe(false);
  });
  it.each(["save", "start"] as const)("keeps a %s failure visible during polling until explicit refresh", async operation => {
    vi.useFakeTimers();const { wrapper, api } = fixture();
    try {
      await flushPromises();
      if (operation === "save") { await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click");await flushPromises();api.mockConfigSave.mockRejectedValueOnce(Error("save response lost")); }
      else api.mockStart.mockRejectedValueOnce(Error("start response lost"));
      await wrapper.get(`[data-testid="mock-${operation}"]`).trigger("click");await flushPromises();expect(wrapper.get('[role="alert"]').text()).toContain(`${operation} response lost`);
      await vi.advanceTimersByTimeAsync(2000);await flushPromises();expect(wrapper.get('[role="alert"]').text()).toContain(`${operation} response lost`);
      await wrapper.get('[data-testid="mock-refresh"]').trigger("click");await flushPromises();expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally { wrapper.unmount();vi.useRealTimers(); }
  });
  it("identifies existing rules by API name before entering edit mode", async () => {
    const { wrapper, api } = fixture();await flushPromises();expect(wrapper.get('[data-testid="mock-rule-table"]').text()).toContain("查询订单");expect(api.apiGet).not.toHaveBeenCalled();
    const identities = wrapper.get(`[data-testid="mock-rule-identities-${mockFixtureIds.rule}"]`);
    expect(identities.attributes("open")).toBeUndefined();expect(identities.text()).toContain(mockFixtureIds.response);expect(identities.text()).toContain(mockFixtureIds.example);
  });
  it.each(["missing-path", "invalid-header", "missing-schema", "text-schema", "wildcard-status"] as const)("rejects an unusable rule before saving: %s", async issue => {
    const { wrapper, api, asset } = fixture();
    const response = asset.contract.responses[0]!; if (response.kind !== "inline") throw Error("inline fixture required");
    if (issue === "missing-schema") delete response.content["application/json"]!.schema;
    if (issue === "text-schema") response.content = { "text/plain": { examples: [] } };
    if (issue === "wildcard-status") response.status = "default";
    await flushPromises();await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click");await flushPromises();
    if (issue === "missing-schema" || issue === "text-schema") { if (issue === "text-schema") await wrapper.get('[data-testid="mock-rule-media-type"]').setValue("text/plain");await wrapper.get('[data-testid="mock-rule-source"]').setValue("schema"); }
    if (issue === "missing-path" || issue === "invalid-header") {
      await wrapper.get('[data-testid="mock-add-condition"]').trigger("click");await wrapper.get('[data-testid="mock-condition-source-0"]').setValue(issue === "missing-path" ? "path" : "header");await wrapper.get('[data-testid="mock-condition-name-0"]').setValue(issue === "missing-path" ? "not-in-route" : "Invalid Header");
    }
    await wrapper.get('[data-testid="mock-save"]').trigger("click");await flushPromises();expect(api.mockConfigSave).not.toHaveBeenCalled();
    expect(wrapper.get('[data-testid="mock-rule-error"]').text()).toContain({ "missing-path": "路由", "invalid-header": "请求头名称", "missing-schema": "Schema", "text-schema": "JSON", "wildcard-status": "100–599" }[issue]);
  });

  it("resolves response and example component references and preserves schema generation", async () => {
    const { wrapper, api, asset, project } = fixture();
    const response = asset.contract.responses[0]!;if (response.kind !== "inline") throw Error("inline fixture required");
    const responseId = "10000000-0000-4000-8000-000000000088", exampleId = "10000000-0000-4000-8000-000000000089";
    response.content["application/json"]!.examples = [{ kind: "componentRef", id: mockFixtureIds.example, componentId: exampleId, expectedKind: "example" }];
    const { kind: _kind, id: _id, ...definition } = response;
    project.components = [{ formatVersion: 1, id: responseId, name: "Shared response", description: "", kind: "response", definition }, { formatVersion: 1, id: exampleId, name: "Shared item", description: "", kind: "example", definition: { name: "Shared item", value: { id: "shared" } } }];
    asset.contract.responses = [{ kind: "componentRef", id: mockFixtureIds.response, componentId: responseId, expectedKind: "response" }];
    api.componentList.mockImplementation(async () => project.components as never);
    await flushPromises();await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click");await flushPromises();
    expect(wrapper.get('[data-testid="mock-rule-example"]').text()).toContain("Shared item");
    await wrapper.get('[data-testid="mock-save"]').trigger("click");await flushPromises();
    expect(wrapper.get('[data-testid="mock-rule-table"]').text()).toContain("Shared item");
    let compiled = compileProjectMock(createProjectSnapshot(project));expect(compiled.ok).toBe(true);if (!compiled.ok) return;
    expect(new TextDecoder().decode(evaluateMock(compiled.plan, { method: "GET", target: "/items/42", headers: {}, body: new Uint8Array() }).body)).toBe('{"id":"shared"}');
    await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click");await flushPromises();await wrapper.get('[data-testid="mock-rule-source"]').setValue("schema");await wrapper.get('[data-testid="mock-save"]').trigger("click");await flushPromises();compiled = compileProjectMock(createProjectSnapshot(project));expect(compiled.ok).toBe(true);expect(project.mock.rules[0]!.source).toEqual({ kind: "schema" });
  });

  it("allows explicit rule ordering so a conditional rule can precede the fallback", async () => {
    const { wrapper, project } = fixture();const conditional = { ...structuredClone(project.mock.rules[0]!), id: "10000000-0000-4000-8000-000000000087", conditions: [{ source: "query" as const, op: "exists" as const, name: "special" }] };
    project.mock.rules.push(conditional);await flushPromises();const row = wrapper.get(`[data-testid="mock-edit-rule-${conditional.id}"]`).element.closest("tr")!;const button = [...row.querySelectorAll("button")].find(item => item.getAttribute("aria-label") === "上移")!;
    expect(button).toBeDefined();button.click();await flushPromises();await wrapper.get('[data-testid="mock-save"]').trigger("click");await flushPromises();expect(project.mock.rules.map(rule => rule.id)).toEqual([conditional.id, mockFixtureIds.rule]);expect(compileProjectMock(createProjectSnapshot(project)).ok).toBe(true);
  });
  it.each(["zh-CN", "en"] as const)("creates a usable literal response rule and conditions without complete config JSON in %s", async locale => {
    const { wrapper, api, project, asset } = fixture({ empty: true, locale }); await flushPromises();
    expect(wrapper.get('[data-testid="mock-add-rule"]').text()).toContain(locale === "en" ? "Add rule" : "添加规则");
    await wrapper.get('[data-testid="mock-add-rule"]').trigger("click"); await flushPromises();
    expect(wrapper.get('[data-testid="mock-rule-contract"]').text()).toContain("查询订单");
    expect(wrapper.get('[data-testid="mock-rule-contract"]').text()).not.toContain("另一项目接口");
    await wrapper.get('[data-testid="mock-rule-contract"]').setValue(asset.contract.id); await flushPromises();
    await wrapper.get('[data-testid="mock-rule-source"]').setValue("literal");
    await wrapper.get('[data-testid="mock-rule-literal"]').setValue('{"created":true}');
    await wrapper.get('[data-testid="mock-rule-delay"]').setValue("35");
    await wrapper.get('[data-testid="mock-add-condition"]').trigger("click");
    await wrapper.get('[data-testid="mock-condition-source-0"]').setValue("query");
    await wrapper.get('[data-testid="mock-condition-name-0"]').setValue("mode");
    await wrapper.get('[data-testid="mock-condition-value-0"]').setValue("success");
    await wrapper.get('[data-testid="mock-save"]').trigger("click"); await flushPromises();
    expect(api.mockConfigSave).toHaveBeenCalledTimes(1);
    expect(project.mock.enabledContractIds).toEqual([asset.contract.id]);
    const compiled = compileProjectMock(createProjectSnapshot(project));
    expect(compiled.ok).toBe(true); if (!compiled.ok) return;
    const matched = evaluateMock(compiled.plan, { method: "GET", target: "/items/42?mode=success", headers: {}, body: new Uint8Array() });
    expect(matched).toMatchObject({ reason: "MATCHED", delayMs: 35 });
    expect(new TextDecoder().decode(matched.body)).toBe('{"created":true}');
    expect(evaluateMock(compiled.plan, { method: "GET", target: "/items/42?mode=wrong", headers: {}, body: new Uint8Array() }).reason).toBe("NO_RULE_MATCH");
    expect(wrapper.find('[data-testid="mock-rule-editor"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="mock-advanced"]').attributes("open")).toBeUndefined();
  });

  it("edits existing example rules, preserves typed body values, and cancels without saving", async () => {
    const { wrapper, api, project } = fixture(); await flushPromises();
    await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click"); await flushPromises();
    expect(wrapper.get('[data-testid="mock-rule-example"]').element).toHaveProperty("value", mockFixtureIds.example);
    await wrapper.get('[data-testid="mock-rule-delay"]').setValue("100");
    await wrapper.get('[data-testid="mock-cancel-rule"]').trigger("click");
    expect(api.mockConfigSave).not.toHaveBeenCalled(); expect(project.mock.rules[0]!.delayMs).toBe(0);
    await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click"); await flushPromises();
    await wrapper.get('[data-testid="mock-add-condition"]').trigger("click");
    await wrapper.get('[data-testid="mock-condition-source-0"]').setValue("body");
    await wrapper.get('[data-testid="mock-condition-name-0"]').setValue("/ready");
    await wrapper.get('[data-testid="mock-condition-type-0"]').setValue("boolean");
    await wrapper.get('[data-testid="mock-condition-value-0"]').setValue("false");
    await wrapper.get('[data-testid="mock-save"]').trigger("click"); await flushPromises();
    expect(project.mock.rules[0]!.conditions).toEqual([{ source: "body", op: "equals", pointer: "/ready", value: false }]);
    expect(project.mock.rules[0]!.source).toEqual({ kind: "example", exampleBindingId: mockFixtureIds.example });
  });

  it("disables and removes rules as configuration drafts, never bypassing readonly", async () => {
    const { wrapper, api } = fixture(); await flushPromises();
    await wrapper.get(`[data-testid="mock-toggle-rule-${mockFixtureIds.rule}"]`).trigger("click");
    expect(api.mockConfigSave).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="mock-save"]').trigger("click"); await flushPromises();
    expect(api.mockConfigSave.mock.calls[0]![0].config.rules[0].enabled).toBe(false);
    await wrapper.get(`[data-testid="mock-delete-rule-${mockFixtureIds.rule}"]`).trigger("click");
    await wrapper.get('[data-testid="mock-save"]').trigger("click"); await flushPromises();
    expect(api.mockConfigSave.mock.calls[1]![0].config.rules).toEqual([]);
    const readonly = fixture({ readOnly: true }); await flushPromises();
    expect(readonly.wrapper.get('[data-testid="mock-add-rule"]').attributes("disabled")).toBeDefined();
    expect(readonly.wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).attributes("disabled")).toBeDefined();
  });

  it("keeps malformed fields and failed saves editable, with an explicit cancel exit", async () => {
    const { wrapper, api } = fixture(); await flushPromises();
    await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click"); await flushPromises();
    await wrapper.get('[data-testid="mock-rule-delay"]').setValue("30001");
    await wrapper.get('[data-testid="mock-save"]').trigger("click"); await flushPromises();
    expect(api.mockConfigSave).not.toHaveBeenCalled(); expect(wrapper.get('[data-testid="mock-rule-error"]').text()).toContain("30000");
    await wrapper.get('[data-testid="mock-rule-delay"]').setValue("12");
    api.mockConfigSave.mockRejectedValueOnce(new Error("revision conflict"));
    await wrapper.get('[data-testid="mock-save"]').trigger("click"); await flushPromises();
    expect(wrapper.get('[data-testid="mock-rule-delay"]').element).toHaveProperty("value", "12");
    expect(wrapper.get('[role="alert"]').text()).toContain("revision conflict");
    await wrapper.get('[data-testid="mock-cancel-rule"]').trigger("click");
    expect(wrapper.find('[data-testid="mock-rule-editor"]').exists()).toBe(false);
  });

  it("remembers an unfinished form for its project and ignores late catalog from a previous project", async () => {
    const { wrapper, api, locator } = fixture(); await flushPromises();
    await wrapper.get(`[data-testid="mock-edit-rule-${mockFixtureIds.rule}"]`).trigger("click"); await flushPromises();
    await wrapper.get('[data-testid="mock-rule-delay"]').setValue("123"); await flushPromises();
    const memory = wrapper.emitted("draft")!.at(-1)![0];
    expect(memory).toMatchObject({ ruleEditor: { delayMs: "123" } });
    const restored = fixture({ draftMemory: memory }); await flushPromises();
    expect(restored.wrapper.get('[data-testid="mock-rule-delay"]').element).toHaveProperty("value", "123");
    let resolve!: (tree: unknown) => void;
    api.treeGet.mockImplementationOnce(() => new Promise(done => { resolve = done; }) as never);
    await wrapper.get('[data-testid="mock-cancel-rule"]').trigger("click");
    await wrapper.get('[data-testid="mock-add-rule"]').trigger("click");
    await wrapper.setProps({ locator: { ...locator, projectId: "10000000-0000-4000-8000-000000000099" } });
    resolve({ children: [{ source: "local", kind: "api", label: "OLD PROJECT", locator: { ...locator, apiId: "old" }, protocol: "http" }] }); await flushPromises();
    expect(wrapper.find('[data-testid="mock-rule-editor"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("OLD PROJECT");
  });
});
