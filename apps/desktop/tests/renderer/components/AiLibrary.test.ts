// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { createAiStore } from "../../../src/renderer/src/stores/ai.js";
import AiConfigDialog from "../../../src/renderer/src/components/AiConfigDialog.vue";
import { createSafeAiSettingsFixture } from "../fixtures/aiSettings.js";
import type { AiSourceRef } from "../../../src/shared/ai/contract.js";

enableAutoUnmount(afterEach);
afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });
const template = { id: "vendor", revision: 1 };
const source: AiSourceRef = { kind: "local", project: { workspaceId: crypto.randomUUID(), groupId: crypto.randomUUID(), projectId: crypto.randomUUID() } };
async function setup(empty = false) {
  const f = createSafeAiSettingsFixture({ empty, templateSource: template, catalog: [{ ...template, formatVersion: 1, name: "Gateway", modelDiscovery: true,
    protocols: ["openai-chat-completions"], defaultProtocol: "openai-chat-completions", baseUrl: "https://models.example.test/gateway/v1", auth: { kind: "bearer" }, headers: {} }] });
  f.api.aiSettingsRead = async identity => ({ ...f.read(), ...(identity ? { projectKey: "synthetic-project" } : {}) });
  const ai = createAiStore({ api: f.api, editor: useEditorStore(f.api, () => ({ root: "", readOnly: false })) });
  ai.configDialogOpen = true;
  const { i18n, setLocale } = createI18nInstance();
  setLocale("zh-CN");
  const w = mount(AiConfigDialog, { props: { ai, embedded: true, projectSource: source, projectName: "Current" }, attachTo: document.body,
    global: { plugins: [i18n], stubs: { AModal: { template: '<aside><slot /></aside>' } } } });
  await flushPromises();
  const get = (id: string) => w.get('[data-testid="' + id + '"]');
  const click = async (id: string) => { await get(id).trigger("click"); await flushPromises(); };
  const value = (id: string) => (get(id).element as HTMLInputElement).value;
  return { ...f, w, ai, get, click, value, setLocale };
}
it("returns to the model empty state after cancelling provider setup and can start again", async () => {
  const { w, click, get, read, networkActions } = await setup(true);
  expect(w.find("aside").exists()).toBe(false);
  await click("ai-jump-models");
  expect(get("model-provider-add").text()).toBe("添加供应商");
  for (let i = 0; i < 2; i++) {
    await click("model-provider-add");
    expect(get("connection-name").isVisible()).toBe(true);
    await click("connection-cancel");
    expect(get("model-provider-add").isVisible()).toBe(true);
  }
  expect(read().connections).toHaveLength(0);
  expect(networkActions).toHaveLength(0);
});
it("shows a scoped detail and a searchable all-model list, edits a label and returns to the same filter", async () => {
  const { get, click, read, value, networkActions, ai } = await setup();
  expect(get("ai-jump-models").text()).toContain("全部模型");
  await click("ai-provider-models-personal-primary");
  expect(get("provider-detail").text()).toContain("models.example.test");
  await get("model-search").setValue("manual-model-A");
  expect(get("model-list").text()).not.toContain("manual-model-B");
  await click("ai-jump-models");
  expect(get("model-list").text()).toContain("manual-model-B");
  await get("model-search").setValue("manual-model-A");
  await click("model-edit-model-a");
  await get("model-name").setValue("Daily");
  await click("model-save");
  expect(read().models[0]).toMatchObject({ id: "model-a", modelId: "manual-model-A", displayName: "Daily" });
  expect(read().bindings[0]?.modelProfileId).toBe("model-a");
  expect(value("model-search")).toBe("manual-model-A");
  expect(get("model-list").text()).toContain("Daily");
  expect(ai.resolveSettings("model-a", "case-suggestion").model.modelId).toBe("manual-model-A");
  expect(networkActions).toHaveLength(0);
});
it("previews pasted and typed rows, rejects duplicates, then performs one offline batch write", async () => {
  const { ai, click, get, read, networkActions, value } = await setup();
  await click("ai-jump-models");
  await click("model-new");
  await get("model-id").setValue("keep-input");
  await get("model-id").trigger("paste", { clipboardData: { getData: () => "new-id\r\nmanual-model-A\nnew-id\n\nlast-id" } });
  expect(value("model-id")).toBe("keep-input");
  expect(get("model-batch-counts").text()).toMatch(/可添加 3.*已存在 1.*批内重复 1.*无效 1/);
  await get("model-name-1").setValue("Fast");
  await click("model-save");
  expect(read().revision).toBe(2);
  expect(read().models.slice(2)).toMatchObject([{ modelId: "keep-input" }, { modelId: "new-id", displayName: "Fast" }, { modelId: "last-id" }]);
  expect(read().bindings).toHaveLength(1);
  expect(networkActions).toEqual([]);
  expect(ai.configDialogOpen).toBe(true);
});
it("keeps multi-selection through filters and a save failure without another discovery or probe", async () => {
  const { ai, api, click, get, read } = await setup();
  let discoveries = 0;
  api.aiDiscover = async () => { discoveries++; return { status: "available", models: ["new-a", "new-b", "manual-model-A"].map(id => ({ id })) }; };
  await click("ai-jump-models"); await click("model-new"); await click("model-discover");
  expect(get("model-pick-2").attributes("disabled")).toBeDefined();
  await get("model-pick-0").setValue(true);
  await get("model-discovery-search").setValue("new-b");
  await get("model-pick-all").setValue(true);
  expect(get("model-save").text()).toContain("2");
  expect(discoveries).toBe(1);
  vi.spyOn(api, "aiSettingsWrite").mockRejectedValueOnce(new Error("revision-conflict"));
  await click("model-save");
  expect(read().models).toHaveLength(2);
  expect(get("model-save").text()).toContain("2");
  await click("model-recheck");
  await click("model-save");
  expect(read().models.slice(2).map(m => m.modelId)).toEqual(["new-a", "new-b"]);
  expect(discoveries).toBe(1);
  expect(ai.discovery).toBeNull();
});
it("reviews every global and personal impact, abandons a replacement and saves as a new profile instead", async () => {
  const { ai, click, get, read } = await setup();
  await ai.writeSettings({ operation: "preferences", expectedRevision: 1, bindings: ["case-suggestion", "assertion-suggestion", "report-analysis"].map(purpose =>
    ({ purpose: purpose as "case-suggestion", modelProfileId: "model-a", budgets: {} })), projectOverrides: [{ projectKey: "synthetic-project", purpose: "case-suggestion", modelProfileId: "model-a", budgets: {} }] });
  await click("ai-jump-models"); await click("model-edit-model-a"); await get("model-id").setValue("new-id");
  await click("model-save");
  expect(get("model-review").text()).toMatch(/manual-model-A.*new-id.*用例建议.*断言建议.*报告分析.*Current/);
  expect(read().revision).toBe(2);
  await click("model-review-back"); await click("model-save"); await click("model-save-new");
  expect(read().models[0]?.modelId).toBe("manual-model-A");
  expect(read().models[2]).toMatchObject({ modelId: "new-id", capabilities: { status: "unconfirmed" }, budgets: {} });
  expect(read().bindings.map(b => b.modelProfileId)).toEqual(["model-a","model-a","model-a"]);
  expect(read().projectOverrides[0]?.modelProfileId).toBe("model-a");
});
it("saves model and protection drafts from the settings shell, restores context, and isolates project defaults", async () => {
  const { w, click, get, read } = await setup();
  await click("ai-jump-models"); await click("model-edit-model-a");
  await click("model-context-65536");
  expect(get("model-context-value").text()).toContain("65,536 Token");
  expect(w.vm.dirty).toBe(true);
  await click("ai-jump-protection"); await get("protection-hostQueueSize").setValue("4");
  expect(await w.vm.saveDrafts()).toBe(true);
  expect(read().models[0]?.limits?.contextWindowTokens).toBe(65536);
  expect(read().application.protection.hostQueueSize).toBe(4);
  expect(w.vm.dirty).toBe(false);
  await click("ai-jump-models"); await get("model-context-model-a").setValue("auto"); await flushPromises();
  expect(read().models[0]?.limits?.contextWindowTokens).toBeUndefined();
  await click("ai-jump-bindings");
  await get("ai-project-case-suggestion").setValue("model-b"); await click("ai-project-save-case-suggestion");
  expect(read().projectOverrides).toEqual([{ projectKey: "synthetic-project", modelProfileId: "model-b", purpose: "case-suggestion", budgets: {} }]);
  expect(read().bindings[0]?.modelProfileId).toBe("model-a");
  await get("ai-project-case-suggestion").setValue(""); await click("ai-project-save-case-suggestion");
  expect(read().projectOverrides).toHaveLength(0);
});
it("prevents a low output cap from concealing a conflicting total and allows local correction", async () => {
  const { w, click, get, read, ai } = await setup();
  await click("ai-jump-models"); await click("model-new");
  await get("model-id").setValue("small");
  await click("model-output-4096");
  expect(get("model-save").attributes("disabled")).toBeDefined();
  expect(w.text()).toContain("4096–40960 Token");
  expect(read().revision).toBe(1);
  await get("model-limit-total").setValue("12288");
  await click("model-save");
  const model = read().models.at(-1)!;
  expect(model.modelId).toBe("small");
  expect(ai.resolveSettings(model.id, "case-suggestion").budgets).toMatchObject({ maxOutputTokens: 4096, totalOutputTokens: 12288 });
  await click("ai-jump-budgets");
  await get("budget-layer").setValue("modelPurpose");
  await get("budget-maxRequests").setValue("4"); await click("budget-save");
  expect(get("effective-maxRequests").element.closest("tr")!.textContent).toContain("模型用途");
  expect(get("effective-maxOutputTokens").element.closest("tr")!.textContent).toContain("模型设置");
});
it("requires an explicit distinguishable copy and keeps the original reference on a later confirmed replacement", async () => {
  const { click, get, read } = await setup();
  await click("ai-jump-models"); await click("model-more-model-a"); await click("model-copy-model-a");
  expect(get("model-save").attributes("disabled")).toBeDefined();
  await get("model-name").setValue("Short"); await click("model-save");
  expect(read().models[2]).toMatchObject({ displayName: "Short", modelId: "manual-model-A" });
  expect(read().models[2]?.id).not.toBe("model-a");
  await click("model-edit-model-a"); await get("model-id").setValue("revised"); await click("model-save");
  expect(read().revision).toBe(2);
  await click("model-replace");
  expect(read().models[0]).toMatchObject({ modelId: "revised", capabilities: { status: "unconfirmed" }, budgets: {} });
  expect(read().models[2]?.modelId).toBe("manual-model-A");
  expect(read().bindings[0]?.modelProfileId).toBe("model-a");
});
it("invalidates replacement review after a revision and does not carry a draft to a second provider", async () => {
  const { ai, w, click, get, read, value } = await setup();
  const { credentialState: _state, ...connection } = read().connections[0]!;
  await ai.writeSettings({ operation: "connection", connection: { ...connection, id: "second", name: "Second", baseUrl: "https://second.example.test/v1" }, expectedRevision: 1 });
  await click("ai-jump-models"); await click("model-edit-model-a");
  await get("model-connection").setValue("second"); await click("model-save");
  expect(get("model-review").text()).toContain("Second");
  await ai.writeSettings({ operation: "preferences", expectedRevision: 2, bindings: [] });
  await flushPromises();
  expect(w.find('[data-testid="model-replace"]').exists()).toBe(false);
  expect(read().models[0]?.connectionId).toBe("personal-primary");
  await click("model-cancel"); await click("model-new");
  await get("model-id").setValue("manual-model-A");
  expect(get("model-save").attributes("disabled")).toBeDefined();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  await get("model-connection").setValue("second");
  expect(value("model-id")).toBe("manual-model-A");
  expect(value("model-connection")).toBe("personal-primary");
  confirm.mockReturnValue(true); await get("model-connection").setValue("second");
  expect(value("model-id")).toBe("");
  await get("model-id").setValue("manual-model-A"); await click("model-save");
  expect(read().models[2]).toMatchObject({ modelId: "manual-model-A", connectionId: "second" });
});
it.each(["manual", "discovery"] as const)("keeps a manual capacity out of other %s targets", async mode => {
  const { api, click, get, read } = await setup();
  api.aiDiscover = async () => ({ status: "available", models: [{ id: "discovered" }] });
  await click("ai-jump-models"); await click("model-new");
  await get("model-id").setValue("confirmed-first");
  await get("capability-status").setValue("confirmed"); await click("model-context-65536");
  if (mode === "manual") {
    await click("model-add-row"); await get("model-id-1").setValue("other");
  } else {
    await click("model-discover"); await get("model-pick-0").setValue(true);
  }
  await click("model-save");
  const added = read().models.slice(2);
  if (mode === "manual") {
    expect(added[0]).toMatchObject({ modelId: "confirmed-first", capabilities: { status: "confirmed" }, limits: { contextWindowTokens: 65536 } });
  }
  expect(added.at(-1)).toMatchObject({ modelId: mode === "manual" ? "other" : "discovered", capabilities: { status: "unconfirmed" } });
  expect(added.at(-1)?.limits).toBeUndefined();
});
it("invalidates a new target after manual capacity confirmation and a subsequent ID edit", async () => {
  const { click, get, value, read } = await setup();
  await click("ai-jump-models"); await click("model-new"); await get("model-id").setValue("original");
  await get("capability-status").setValue("confirmed"); await click("model-context-65536");
  await get("model-id").setValue("changed");
  expect(value("capability-status")).toBe("unconfirmed");
  await click("model-save"); expect(read().models.at(-1)?.limits).toBeUndefined();
});
it("refreshes an untouched open editor when the host invalidates the provider's capacity", async () => {
  const { ai, click, get, value, read } = await setup();
  await click("ai-jump-models"); await click("model-edit-model-a");
  expect(value("capability-status")).toBe("confirmed");
  const snapshot = read();
  snapshot.revision++;
  snapshot.connections[0]!.baseUrl = "https://new.example.test/v1";
  snapshot.models[0]!.capabilities = { status: "unconfirmed", source: "manual" };
  ai.settings = snapshot;
  await flushPromises(); expect(value("capability-status")).toBe("unconfirmed");
  await get("model-name").setValue("Rename only");
  expect(value("capability-status")).toBe("unconfirmed");
});
it("keeps a pre-existing model draft and destination isolated when the owning provider is edited", async () => {
  const { ai, click, get, read } = await setup();
  await click("ai-jump-models"); await click("model-new"); await get("model-id").setValue("only-for-a");
  const { credentialState: _state, ...connection } = read().connections[0]!;
  await ai.writeSettings({ operation: "connection", connection: { ...connection, baseUrl: "https://new.example.test/v1" }, expectedRevision: 1 });
  await flushPromises();
  await click("model-save");
  expect(read().models).toHaveLength(2);
  expect((get("model-id").element as HTMLInputElement).value).toBe("only-for-a");
  expect(get("model-save").attributes("disabled")).toBeDefined();
});
it("drops an entered secret on an address change and never rebinds it through the shell save action", async () => {
  const { w, click, get, read, value } = await setup();
  await click("connection-edit-personal-primary");
  await get("connection-key").setValue("synthetic-for-old-target");
  await get("connection-url").setValue("https://changed.example.test/v1");
  expect(value("connection-key")).toBe("");
  expect(await w.vm.saveDrafts()).toBe(true);
  expect(read().connections[0]?.credentialState).toBe("missing");
});
it("blocks stale discovery results after a different revision until the user rechecks them", async () => {
  const { ai, api, click, get, read } = await setup();
  api.aiDiscover = async () => ({ status: "available", models: [{ id: "candidate" }] });
  await click("ai-jump-models"); await click("model-new"); await click("model-discover");
  await get("model-pick-0").setValue(true);
  await ai.writeSettings({ operation: "preferences", expectedRevision: 1, bindings: [] });
  await flushPromises();
  expect(get("model-save").attributes("disabled")).toBeDefined();
  expect(read().models).toHaveLength(2);
  await click("model-review-selection");
  await click("model-save");
  expect(read().models[2]?.modelId).toBe("candidate");
});
