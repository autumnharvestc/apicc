// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { Assertion } from "@apitern/core";
import { seedAiBusinessFixture } from "../fixtures/aiBusiness.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createAiStore } from "../../../src/renderer/src/stores/ai.js";
import { useCasesStore } from "../../../src/renderer/src/stores/cases.js";
import AiSuggestionsDrawer from "../../../src/renderer/src/components/AiSuggestionsDrawer.vue";
import AiConfigDialog from "../../../src/renderer/src/components/AiConfigDialog.vue";
import CasePanel from "../../../src/renderer/src/components/CasePanel.vue";
import AiCaseRequestSummary from "../../../src/renderer/src/components/ai/AiCaseRequestSummary.vue";
import { nextDatasetName } from "../../../src/renderer/src/ai/adoption.js";

it("审阅区区分临时调试输入和继承的实际定义，只有覆盖才替换请求", () => {
  const request = (n: number) => ({ protocol:"http",method:"POST",path:"/orders/"+n+"?token=hidden",
    pathParams:[],headers:[],query:[{kind:"inline",id:"n",name:"number",enabled:true,value:String(n)}] });
  const {i18n}=createI18nInstance();
  for (const override of [undefined,request(3)]) {
    const ai={reviewRequest:{saved:request(1),current:request(2)}} as unknown as ReturnType<typeof createAiStore>;
    const wrapper=mount(AiCaseRequestSummary, {props:{ai, parameters:{},override:override as unknown as import("@apitern/core").ApiRequest},
      global:{plugins:[i18n]}});
    const summary=wrapper.get('[data-testid="ai-case-request-details"]');
    const after=summary.findAll('tbody tr').map(row=>row.findAll("td").at(-1)!.text());
    expect(after[0]).toContain("/orders/"+(override?3:1));
    expect(after[1]).toContain(override?"3":"1");
    expect(summary.text()).toContain("/orders/2");
    expect(summary.text()).not.toContain("hidden");
  }
});
it("连续生成数据集时同时避开当前、已存及保留中的草稿名称",()=>{
  expect(nextDatasetName("AI 表",["AI 表","AI 表 2"," AI 表 3 "])).toBe("AI 表 4");
  expect(nextDatasetName("AI 表",["AI 表 2"])).toBe("AI 表");
});

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (media: string) =>
    ({ media, matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
  localStorage.setItem("apicc.locale", "zh-CN");
});
enableAutoUnmount(afterEach);
const global = () => ({ plugins: [createI18nInstance().i18n] });
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const control = (id: string) => new DOMWrapper(find(id)!);

it("A01 keeps a readable stale report notice when the original history entry disappears, without sending", async () => {
  const { ai, editor, started } = await seedAiBusinessFixture();
  const { workspaceId, groupId, projectId } = editor.locator!;
  let current = true;
  await ai.prepareReportAnalysis({ source: { kind: "local", project: { workspaceId, groupId, projectId } },
    report: { kind: "current", expectedReportDigest: "a".repeat(64) }, isCurrent: () => current });
  expect(ai.outboundPreview).not.toBeNull();
  current = false;
  await ai.confirmAssistance();
  expect(started).toEqual([]);
  expect(ai.outboundPreview).toBeNull();
  expect(ai.drawerOpen).toBe(true);
  expect(ai.businessError).toBe("ai-source-changed");
});

it.each(["skip", "review", "revoke"] as const)("A02 requires viewing and explicitly including each script (%s)", async mode => {
  const { api, editor } = await seedAiBusinessFixture();
  let allowed = true;
  const ai = createAiStore({ api, editor, canEditScripts: () => allowed });
  await ai.init();
  await ai.fetchSuggestions();
  await ai.confirmAssistance();
  const candidate = ai.suggestions![1]!;
  candidate.preOperations = [{ type: "script", id: "pre", content: "throw 42" }];
  candidate.parameters = { key: "ordinary" };
  ai.toggleSelect(candidate.id);
  mount(AiSuggestionsDrawer, { props: { ai }, global: global() });
  await flushPromises();
  expect.soft(document.body.querySelectorAll(".ai-suggest-meta")[1]?.textContent).toContain("前置");
  if (mode !== "skip") {
    expect(find("ai-include-pre")).toBeNull();
    const review = [...document.querySelectorAll<HTMLDetailsElement>(".ai-operation")].find(item => item.textContent?.includes("throw 42"))!;
    review.open = true;
    await new DOMWrapper(review).trigger("toggle");
    expect((find("ai-include-pre") as HTMLInputElement | null)?.checked).toBe(false);
    await control("ai-include-pre").setValue(true);
    if (mode === "revoke") allowed = false;
  }
  expect(ai.adopt()).toBe(1);
  const row = editor.api!.cases.at(-1)!;
  expect(row.parameters).toEqual({ key: "ordinary" });
  expect(row.assertions.length).toBe(2);
  expect(row.preOperations.map(op => op.content)).toEqual(mode === "review" ? ["throw 42"] : []);
  expect(row.postOperations).toEqual([]);
});

async function assertions(existing: Assertion[], suggestions: Assertion[]) {
  const { ai, editor } = await seedAiBusinessFixture();
  const row = editor.api!.cases[0]!;
  row.name = "edited before";
  row.assertions = existing;
  await ai.prepareAssertions({ caseId: row.id, scope: row.scope });
  await ai.confirmAssistance();
  const result = ai.businessResult;
  if (result?.purpose !== "assertion-suggestion") throw new Error("fixture");
  result.assertions = suggestions.map(assertion => ({ ...result.assertions[0]!, assertion }));
  return { ai, row };
}
const status = (id: string, expected: string, op = "eq"): Assertion => ({ id, target: "status", expected, op });

it("A03 skips equivalent assertions and never silently appends mutually exclusive ones", async () => {
  const { ai, row } = await assertions([status("old", "201")], [status("same", "201.0"), status("change", "200")]);
  ai.toggleSelect("same");
  ai.toggleSelect("change");
  expect(ai.adopt()).toBe(0);
  expect(row.assertions.map(rule => rule.id)).toEqual(["old"]);
});
it("A03 replaces only confirmed conflicts, undo restores original edits", async () => {
  const { ai, row } = await assertions([status("old", "201"), status("range", "100", "gt")], [status("change", "200")]);
  mount(AiSuggestionsDrawer, { props: { ai }, global: global() });
  await flushPromises();
  expect(document.body.textContent).toMatch(/替换.*冲突|冲突.*替换/);
  await control("ai-replace-change").setValue(true);
  expect(ai.adopt()).toBe(1);
  expect(row.assertions.map(rule => rule.id).sort()).toEqual(["change", "range"]);
  row.name = "edited later";
  expect(ai.undoAdoption()).toBe(true);
  expect(row.name).toBe("edited later");
  expect(row.assertions.map(rule => rule.id)).toEqual(["old", "range"]);
});
it("A03 detects conflicts within a selection and respects intersecting ranges and distinct matches", async () => {
  const first: Assertion = { id: "a", target: "bodyJson", path: "$.items[*]", op: "contains", expected: "a" };
  const { ai, row } = await assertions([status("floor", "100", "gt"), first], [
    status("ceil", "400", "lt"), status("inside", "200"), status("outside", "300"),
    { ...first, id: "b", match: "all", expected: "b" }, { ...first, id: "copy", match: "first" },
  ]);
  for (const id of ["ceil", "inside", "outside", "b", "copy"]) ai.toggleSelect(id);
  expect(ai.adopt()).toBe(3);
  expect(row.assertions.map(rule => rule.id)).toEqual(["floor", "a", "ceil", "inside", "b"]);
});

it("A04 selects new drafts and saves their identities only, preserving a failed row for retry", async () => {
  const { api, editor } = await seedAiBusinessFixture();
  const cases = useCasesStore(api, editor);
  const ai = createAiStore({ api, editor, onAdoptCases: item => cases.select(item.caseId, item.scope) });
  await ai.init();
  const previous = editor.api!.cases[0]!;
  const savedName = previous.name;
  previous.name = "other unsaved draft";
  await ai.fetchSuggestions();
  await ai.confirmAssistance();
  const [one, two] = ai.suggestions!;
  for (const item of [one!, two!]) ai.toggleSelect(item.id);
  expect(ai.adopt()).toBe(2);
  expect(cases.selectedCaseId).toBe(one!.id);
  const save = api.caseDraftSave;
  const written: string[] = [];
  api.caseDraftSave = async (...args) => {
    written.push(args[0].caseId);
    if (written.length === 2) throw new Error("online-save-feedback");
    return save(...args);
  };
  const panel = mount(CasePanel, { props: { editor, cases, ai, workbench: true }, global: global() });
  await panel.get('[data-testid="ai-save-adopted"]').trigger("click");
  await vi.waitFor(() => expect(ai.savingAdoption).toBe(false), { timeout: 5000 });
  expect(written).toEqual([one!.id, two!.id]);
  expect(panel.get('[data-testid="ai-adoption"]').text()).toMatch(/已保存.*失败/s);
  expect(JSON.parse(editor.snapshot).cases[0].name).toBe(savedName);
  expect(previous.name).toBe("other unsaved draft");
  await panel.get('[data-testid="ai-save-adopted"]').trigger("click");
  await vi.waitFor(() => expect(ai.savingAdoption).toBe(false), { timeout: 5000 });
  expect(written).toEqual([one!.id, two!.id, two!.id]);
  expect(JSON.parse(editor.snapshot).cases.slice(-2).map((item: {id: string}) => item.id)).toEqual([one!.id, two!.id]);
  expect(editor.dirty).toBe(true);
});

it("A05 binds the first newly-added model without reopening settings or editing advanced budgets", async () => {
  const { ai, read, networkActions } = await seedAiBusinessFixture();
  const model = read().models[0]!;
  await ai.writeSettings({ operation: "preferences", expectedRevision: read().revision, models: [], bindings: [] });
  ai.configDialogOpen = true;
  mount(AiConfigDialog, { props: { ai }, global: global() });
  await flushPromises();
  expect(find("budget-save")?.hasAttribute("disabled")).toBe(true);
  await ai.writeSettings({ operation: "preferences", expectedRevision: read().revision, models: [model] });
  await flushPromises();
  expect((find("budget-model") as HTMLSelectElement).value).toBe("model-a");
  for (const purpose of ["case-suggestion", "assertion-suggestion", "report-analysis"]) {
    await control("ai-binding-" + purpose).setValue("model-a");
    expect((find("ai-binding-" + purpose) as HTMLSelectElement).value).toBe("model-a");
    await control("ai-bind-" + purpose).trigger("click");
    await flushPromises();
  }
  expect(read().bindings.map(item => item.modelProfileId)).toEqual(["model-a", "model-a", "model-a"]);
  expect(networkActions).toEqual([]);
});

it.each(["activeOperationId", "businessOperationId"] as const)("A10 does not mutate settings during %s", async field => {
  const { ai, read } = await seedAiBusinessFixture();
  const before = read();
  ai[field] = crypto.randomUUID();
  expect(await ai.writeSettings({ operation: "preferences", expectedRevision: before.revision, bindings: [] })).toBe(false);
  expect(read()).toEqual(before);
});

it("A10 previews all affected bindings, cancellation writes nothing and migration preserves project budgets", async () => {
  const { ai, read, networkActions } = await seedAiBusinessFixture();
  await ai.writeSettings({ operation: "preferences", expectedRevision: read().revision,
    projectOverrides: [{ projectKey: "project-demo", purpose: "report-analysis", modelProfileId: "model-a", budgets: { deadlineMs: 120000 } }] });
  const before = read();
  ai.configDialogOpen = true;
  mount(AiConfigDialog, { props: { ai }, global: global() });
  await flushPromises();
  expect(find("ai-manage-model-a")).not.toBeNull();
  await control("ai-manage-model-a").trigger("click");
  const details = control("ai-maintenance").text();
  expect(details).toContain("project-demo");
  expect(details).toMatch(/建议用例|用例建议/);
  await control("ai-maintenance-cancel").trigger("click");
  expect(read()).toEqual(before);
  await control("ai-manage-model-a").trigger("click");
  await control("ai-migrate-to").setValue("model-b");
  await control("ai-confirm-delete-model").trigger("click");
  await flushPromises();
  expect(read().models.map(model => model.id)).toEqual(["model-b"]);
  expect(read().bindings[0]?.modelProfileId).toBe("model-b");
  expect(read().projectOverrides).toEqual([{ ...before.projectOverrides[0], modelProfileId: "model-b" }]);
  await control("ai-unbind-case-suggestion").trigger("click");
  await control("ai-confirm-unbind").trigger("click");
  await flushPromises();
  expect(read().bindings).toEqual([]);
  expect(read().projectOverrides).toHaveLength(1);
  expect(networkActions).toEqual([]);
});
