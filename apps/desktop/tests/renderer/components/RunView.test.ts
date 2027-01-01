// @vitest-environment jsdom
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, beforeAll, afterAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount } from "@vue/test-utils";
import { StressPlanSchema } from "@apitern/core/schema";
import type { RunResult } from "@apitern/core";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useRunStore } from "../../../src/renderer/src/stores/run.js";
import { localLaunchProps } from "../../helpers/localLaunchProps.js";
import RunView from "../../../src/renderer/src/components/RunView.vue";
import CaseEvidencePanel from "../../../src/renderer/src/components/CaseEvidencePanel.vue";
import { runReport, stressReport } from '../../../../../packages/core/tests/collaboration/fixtures.js';
import { holdRealReportDigest } from '../../helpers/realReportDigest.js';

const jsdomComputedStyle = window.getComputedStyle;
beforeAll(() => {
  // Reuse App.test's exact element-style adapter for Antd pseudo-element measurement.
  window.getComputedStyle = (element) => jsdomComputedStyle.call(window, element);
  // jsdom 未实现 matchMedia；antd 组件（响应式断点）挂载时需要。
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
  });
  // 固定语言为 zh-CN，使文案断言与语言文件一致。
  localStorage.setItem("apicc.locale", "zh-CN");
});
afterAll(() => { window.getComputedStyle = jsdomComputedStyle; });

enableAutoUnmount(afterEach);

function chooseModule(wrapper: ReturnType<typeof mount>, collectionId: string) {
  return wrapper.get(`input[type="radio"][value="${collectionId}"]`).setValue(true);
}

/** 显式装配辅助（组合根约定的测试形态）：store 一次性创建，经 props 注入被测组件。 */
async function mountRunView(props: Record<string, unknown> = {}) {
  const api = createMemoryApi();
  api.seedWorkspace();
  const workspace = useWorkspaceStore(api);
  await workspace.open(await api.wsPickDirectory());
  const group = workspace.tree!.children.find((node) => node.kind === "group" && node.children.some((child) =>
    child.kind === "project" && child.children.some((item) => item.kind === "collection")));
  if (!group || group.kind !== "group") throw new Error("Memory workspace is missing the seeded project group");
  const project = group.children.find((node) => node.kind === "project" && node.children.some((item) => item.kind === "collection"));
  if (!project || project.kind !== "project") throw new Error("Memory group is missing the seeded project");
  const collectionNode = project.children.find((node) => node.kind === "collection");
  if (!collectionNode || collectionNode.kind !== "collection") throw new Error("Memory project is missing the seeded collection");
  const run = useRunStore(api);
  const { i18n } = createI18nInstance();
  const wrapper = mount(RunView, {
    props: { ...localLaunchProps(api, workspace), run, workspace, selectedCollectionLocator: null, reportError: () => {}, ...props },
    global: { plugins: [i18n] },
  });
  await flushPromises();
  return { wrapper, api, workspace, run, group, project, collectionNode };
}

async function mountArchiveNavigation() {
  const { wrapper, api, project } = await mountRunView();
  const original = { kind: "collection" as const, file: "a.json", collectionName: "Original",
    archiveProject: project.locator, projectId: project.locator.projectId, archiveDigest: "a".repeat(64),
    startedAt: "2030-01-01T08:11:22.345Z", total: 1, passed: 1, failed: 0 };
  const other = { ...original, file: "b.json", collectionName: "Other", archiveDigest: "b".repeat(64) };
  const replacement = { ...original, collectionName: "Replacement", archiveDigest: "c".repeat(64) };
  const list = vi.spyOn(api, "runsList").mockResolvedValue([original, other]);
  const detail = (row: typeof original) => ({ ...row, collectionId: "module", finishedAt: row.startedAt, cases: [] });
  const read = vi.spyOn(api, "runsGet").mockImplementation(async (file, proof) => detail(
    file === other.file ? other : proof?.digest === replacement.archiveDigest ? replacement : original));
  const records = async () => { await wrapper.get('[data-testid="runs-history-btn"]').trigger("click"); await flushPromises(); };
  const revisit = async () => {
    await wrapper.get('[data-testid="run-launch-tab"]').trigger("click");
    expect(wrapper.find(".record-list").exists()).toBe(false);
    await records();
  };
  const request = async () => { wrapper.vm.openRecord(original.file); await flushPromises(); };
  const select = async (file: string) => { await wrapper.get('[data-file="' + file + '"] .record-link').trigger("click"); await flushPromises(); };
  return { wrapper, original, other, replacement, list, detail, read, records, revisit, request, select };
}

describe("RunView", () => {
  it("does not appropriate a designer run of the same workflow during launch preparation", async () => {
    const {wrapper, api, project, workspace} = await mountRunView();
    const flow = await api.wfCreate({locator:project.locator, name:"Same"});
    if (flow.executionVersion !== 2) throw new Error("Expected workflow v2");
    const where = {...project.locator, workflowId:flow.id};
    await api.wfSave(where, {...flow, nodes:[{id:"visit", kind:"noop"}]});
    await api.wfSetStatus(where,"published"); await api.wfSetStatus(where,"enabled");
    const design = wrapper.props("workflowDesign");
    await design.load(workspace.root,where);
    await workspace.refresh(); await flushPromises();
    await wrapper.get('[data-testid="launch-kind"]').setValue("workflow");
    await chooseModule(wrapper,flow.id); await flushPromises();
    let release!: () => void, finish!: () => void;
    const preparation = new Promise<void>(resolve => { release = resolve; });
    const running = new Promise<void>(resolve => { finish = resolve; });
    const list = api.listTestingAssets.bind(api), execute = api.wfRun.bind(api);
    vi.spyOn(api,"listTestingAssets").mockImplementationOnce(async input => { await preparation; return list(input); });
    const submit = vi.spyOn(api,"wfRun").mockImplementation(async input => { await running; return execute(input); });
    await wrapper.get('[data-testid="run-btn"]').trigger("click");
    expect(wrapper.get('[data-testid="active-run"]').text()).toContain("Same");
    const direct = design.run();
    try {
      await flushPromises();
      expect(submit).toHaveBeenCalledOnce();
      expect(wrapper.find('[data-testid="launch-cancel"]').exists()).toBe(false);
      release(); await flushPromises();
      expect(submit).toHaveBeenCalledOnce();
    } finally {
      release(); finish(); await direct; await flushPromises();
    }
  });

  it("marks UTC for narrow dated records and leaves missing times unlabelled", async () => {
    const {wrapper, original, other, list, records} = await mountArchiveNavigation();
    list.mockResolvedValue([original, {...other, startedAt:""}]);
    await records();
    const recorded = wrapper.get('[data-file="a.json"] .record-time');
    expect(recorded.text()).toContain("08:11");
    expect(recorded.attributes("title")).toContain("08:11:22.345 UTC");
    expect(recorded.get(".record-time-zone").text()).toBe("UTC");
    const unknown = wrapper.get('[data-file="b.json"] .record-time');
    expect(unknown.text()).toBe("未记录");
    expect(unknown.find(".record-time-zone").exists()).toBe(false);
  });

  it("CO-06 consumes a refused same-name request before remounting local records", async () => {
    const { wrapper, original, replacement, list, read, records, revisit, request, select } = await mountArchiveNavigation();
    await records(); await select(original.file);
    expect(wrapper.get(".record-detail h2").text()).toBe("Original");
    list.mockResolvedValue([replacement]);
    await request();
    expect(wrapper.get('.record-list [role="alert"]').text()).toContain("关联记录已不可用");
    await revisit();
    expect(read).toHaveBeenCalledTimes(1);
    expect(wrapper.find(".record-detail h2").exists()).toBe(false);
    await request();
    expect(read).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenLastCalledWith(replacement.file, { scope: replacement.archiveProject, digest: replacement.archiveDigest });
    expect(wrapper.get(".record-detail h2").text()).toBe("Replacement");
  });

  it.each([false, true])("CO-06 ignores a stale list failure after manually opening another report (read failed %s)", async failed => {
    const { wrapper, other, list, read, records, request, select } = await mountArchiveNavigation();
    await records();
    let reject!: (error: Error) => void;
    list.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }));
    await request();
    if (failed) read.mockRejectedValueOnce(new Error("Current report unavailable"));
    await select(other.file);
    reject(new Error("Previous list unavailable"));
    await flushPromises();
    expect(wrapper.get(".record-detail h2").text()).toBe("Other");
    expect(wrapper.text()).not.toContain("Previous list unavailable");
    if (failed) expect(wrapper.get('.record-detail [role="alert"]').text()).toBe("Current report unavailable");
  });

  it("CO-06 consumes a failed initial list request without reopening it on return", async () => {
    const { wrapper, list, read, request, revisit } = await mountArchiveNavigation();
    list.mockRejectedValueOnce(new Error("List unavailable"));
    await request();
    expect(wrapper.get('.record-list [role="alert"]').text()).toBe("读取任务记录失败，请刷新重试。");
    expect(wrapper.text()).not.toContain("List unavailable");
    await revisit();
    expect(read).not.toHaveBeenCalled();
    expect(wrapper.find(".record-detail h2").exists()).toBe(false);
  });

  it.each(["list", "detail"])("CO-06 keeps a manual choice when the requested %s arrives late and records remount", async stage => {
    const { wrapper, original, other, list, read, detail, records, request, select, revisit } = await mountArchiveNavigation();
    await records();
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    if (stage === "list") list.mockImplementationOnce(async () => { await waiting; return [original, other]; });
    else read.mockImplementationOnce(async () => { await waiting; return detail(original); });
    await request(); await select(other.file);
    finish(); await flushPromises();
    expect(wrapper.get(".record-detail h2").text()).toBe("Other");
    await revisit();
    expect(read.mock.calls.map(([file]) => file)).toEqual(stage === "list" ? ["b.json", "b.json"] : ["a.json", "b.json", "b.json"]);
    expect(wrapper.get(".record-detail h2").text()).toBe("Other");
  });

  it("CO-06 accepts a fresh request for the same file while an earlier lookup is pending", async () => {
    const { wrapper, list, read, request } = await mountArchiveNavigation();
    let finish!: () => void;
    list.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve([]); }));
    await request(); await request();
    finish(); await flushPromises();
    expect(list).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(1);
    expect(wrapper.get(".record-detail h2").text()).toBe("Original");
    expect(wrapper.find(".record-issue").exists()).toBe(false);
  });

  it("RA-13 fences unparsed input for the exact case and its module and consumes an explicit saved run once",async()=>{
    const {wrapper,api,workspace,project}=await mountRunView();
    const editor=wrapper.props("editor"),cases=wrapper.props("cases");
    const row=(await api.listTestingAssets({root:workspace.root,project:project.locator})).cases[0]!;
    const detail = await api.apiGet(row.locator);
    const other = { ...detail.api.cases[0]!, id: crypto.randomUUID(), name: "Another saved case" };
    detail.api.cases.push(other);
    await api.apiSave(row.locator, detail.api, detail.sourceApiRevision);
    await workspace.refresh();
    await editor.load(row.locator);
    const key=editor.activeKey!;
    const context=JSON.stringify([key,editor.sessions[key]!.generation]);
    const unit=JSON.stringify([context,row.caseId,row.scopes[0]]);
    cases.overrideDrafts.set(unit,{text:"{",error:"invalid"});
    const start=vi.spyOn(api,"debugStart");
    const kind=wrapper.get('[data-testid="launch-kind"]');
    await kind.setValue("case");await flushPromises();
    await wrapper.get('[data-testid="launch-target"]').setValue(true);await flushPromises();
    const button=wrapper.get('[data-testid="run-btn"]');
    expect(button.attributes("disabled")).toBeDefined();
    await button.trigger("click");await flushPromises();
    expect(start).not.toHaveBeenCalled();
    const consent = wrapper.get<HTMLInputElement>('[data-testid="launch-saved-only"]');
    await consent.setValue(true);
    cases.overrideDrafts.set(unit, { text: "[", error: "invalid" });
    await flushPromises();
    expect(consent.element.checked).toBe(false);
    expect(button.attributes("disabled")).toBeDefined();
    cases.overrideDrafts.set(unit, { text: "{", error: "invalid" });
    await wrapper.get('[data-testid="launch-saved-only"]').setValue(true);
    await button.trigger("click");await flushPromises();
    expect(start).toHaveBeenCalledTimes(1);
    expect(cases.overrideDrafts.get(unit)?.text).toBe("{");
    expect(button.attributes("disabled")).toBeDefined();
    await kind.setValue("module");await flushPromises();
    await wrapper.get('[data-testid="launch-target"]').setValue(true);await flushPromises();
    expect(wrapper.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    expect(wrapper.get<HTMLInputElement>('[data-testid="launch-saved-only"]').element.checked).toBe(false);
    await wrapper.get('[data-testid="launch-saved-only"]').setValue(true);
    cases.overrideDrafts.get(unit)!.text = "[";
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="launch-saved-only"]').element.checked).toBe(false);
    expect(button.attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="launch-saved-only"]').setValue(true);
    cases.overrideDrafts.set(JSON.stringify([context, other.id, other.scope]), { text: "{", error: "invalid" });
    await flushPromises();
    expect(wrapper.get<HTMLInputElement>('[data-testid="launch-saved-only"]').element.checked).toBe(false);
    expect(button.attributes("disabled")).toBeDefined();
    expect(wrapper.get(".suite-saved-version").text()).toContain(other.name);
    wrapper.unmount();
  });
  it("RA-13 checks a saved workflow and its child against the exact case before each local launch", async () => {
    const { wrapper, api, workspace, project } = await mountRunView();
    const { editor, cases } = wrapper.props();
    const source = { root: workspace.root, project: project.locator };
    const row = (await api.listTestingAssets(source)).cases[0]!;
    const child = await api.wfCreate({ locator: project.locator, name: "Child" });
    const parent = await api.wfCreate({ locator: project.locator, name: "Parent" });
    if (child.executionVersion !== 2 || parent.executionVersion !== 2) throw Error("missing workflow v2");
    const leaf = { ...project.locator, workflowId: child.id }, root = { ...project.locator, workflowId: parent.id };
    await api.wfSave(leaf, { ...child, nodes: [{ id: "request", kind: "request", apiId: row.locator.apiId, caseId: row.caseId }] });
    await api.wfSetStatus(leaf, "published");
    await api.wfSave(root, { ...parent, nodes: [{ id: "call", kind: "subflow", workflowId: child.id, inputs: {}, outputs: {} }] });
    await api.wfSetStatus(root, "published");
    await workspace.refresh();
    await editor.load(row.locator);
    const key = editor.activeKey!, owner = JSON.stringify([key, editor.sessions[key]!.generation]);
    const unit = JSON.stringify([owner, row.caseId, "base"]);
    cases.overrideDrafts.set(JSON.stringify([owner, row.caseId, "other"]), { text: "{", error: "invalid" });
    const start = vi.spyOn(api, "wfRun");
    await wrapper.get('[data-testid="launch-kind"]').setValue("workflow");
    await chooseModule(wrapper, child.id); await flushPromises();
    const run = wrapper.get('[data-testid="run-btn"]');
    expect(run.attributes("disabled")).toBeUndefined();
    cases.overrideDrafts.set(unit, { text: "{", error: "invalid" });
    await flushPromises();
    expect(run.attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="launch-saved-only"]').setValue(true);
    await chooseModule(wrapper, parent.id); await flushPromises();
    expect(run.attributes("disabled")).toBeDefined();
    await run.trigger("click"); await flushPromises();
    expect(start).not.toHaveBeenCalled();
    const consent = wrapper.get<HTMLInputElement>('[data-testid="launch-saved-only"]');
    expect(consent.element.checked).toBe(false);
    expect(wrapper.get(".suite-saved-version").text()).toContain(row.caseName!);
    expect(wrapper.get(".field-error").text()).toContain("勾选本次使用已保存版本");
    await consent.setValue(true);
    const list = api.listTestingAssets.bind(api);
    vi.spyOn(api, "listTestingAssets").mockImplementationOnce(async input => {
      const result = await list(input);
      cases.overrideDrafts.get(unit)!.text = "[";
      return result;
    });
    await run.trigger("click"); await flushPromises();
    expect(start).not.toHaveBeenCalled();
    expect(consent.element.checked).toBe(false);
    await consent.setValue(true);
    await Promise.all([run.trigger("click"), run.trigger("click")]);
    await vi.waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(start.mock.calls[0]![0]).toMatchObject({ locator: root, previewRevision: (await api.listTestingAssets(source)).context.revision });
    expect(cases.overrideDrafts.get(unit)?.text).toBe("[");
    expect(consent.element.checked).toBe(false);
    cases.overrideDrafts.delete(unit);
    await vi.waitFor(() => expect(run.attributes("disabled")).toBeUndefined());
  });
  it('T9 offers the selected current report as a digest descriptor without putting its raw result in the event', async () => {
    const { wrapper, run, collectionNode } = await mountRunView(); run.setTarget(wrapper.props("workspace").root, collectionNode.locator); run.result = runReport(); await flushPromises(); expect(wrapper.text()).toContain('2');
    const digest = holdRealReportDigest();
    try {
      await wrapper.get('[data-testid="collaboration-publish-current"]').trigger('click'); await flushPromises(); expect(digest.spy).toHaveBeenCalledTimes(1); expect(wrapper.emitted('collaboration')).toBeUndefined();
      await digest.settle(); await flushPromises(); const source = wrapper.emitted('collaboration')?.[0]?.[0] as any;
      expect(source).toEqual({ kind: 'current', project: { workspaceId: collectionNode.locator.workspaceId, groupId: collectionNode.locator.groupId, projectId: collectionNode.locator.projectId }, expectedReportDigest: expect.stringMatching(/^[a-f0-9]{64}$/) }); expect(source.report).toBeUndefined();
    } finally { try { await digest.settle(); await flushPromises(); } finally { digest.restore(); } }
  });
  it("checks the latest workflow dependencies for drafts before starting an archive rerun", async () => {
    const { api, workspace, project } = await mountRunView();
    const guard = vi.fn(() => { throw new Error("draft-blocked"); });
    const run = useRunStore(api, guard);
    const identity = { projectId: project.id, workflowId: "workflow", definitionRevision: "previous" };
    const scope = { available: true, changed: true, definitionRevision: "now", workflowIds: ["workflow", "child"], caseTargets: [] };
    vi.spyOn(api, "inspectEvidence").mockResolvedValue(scope);
    const start = vi.spyOn(api, "rerunEvidence");
    await expect(run.rerunEvidence(identity, { root: workspace.root!, project: project.locator })).rejects.toThrow("draft-blocked");
    expect(guard).toHaveBeenCalledWith(expect.objectContaining({ identity }), scope);
    expect(start).not.toHaveBeenCalled();
    expect(run.evidenceRunning).toBe(false);
  });
  it.each(["refused","transport"] as const)("keeps the exact rerun cancellable after %s and returns its final archive",async mode=>{
    const {api,run,workspace,project}=await mountRunView();
    const owner={root:workspace.root!,project:project.locator};
    let finish!:(value:RunResult & {archiveFile:string})=>void;
    const start=vi.spyOn(api,"rerunEvidence").mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    const cancel=vi.spyOn(api,"cancelEvidence").mockResolvedValue(true);
    if(mode==="refused")cancel.mockResolvedValueOnce(false);
    else cancel.mockRejectedValueOnce(new Error("transport"));
    const running=run.rerunEvidence({projectId:project.id,definitionRevision:"old"},owner);
    await flushPromises();
    expect(start).toHaveBeenCalledOnce();
    expect(await run.cancelEvidence(owner.root,owner.project)).toBe(false);
    expect(run.evidenceCancelUnconfirmed).toBe(true);
    expect(run.evidenceRunning).toBe(true);
    expect(await run.cancelEvidence(owner.root,owner.project)).toBe(true);
    expect(cancel.mock.calls).toEqual([[start.mock.calls[0]![0]],[start.mock.calls[0]![0]]]);
    expect(run.evidenceRunning).toBe(true);
    finish({collectionId:"row",collectionName:"row",startedAt:"start",finishedAt:"end",total:0,passed:0,failed:0,
      moduleStopped:true,cases:[],archiveFile:"stopped.json"});
    await expect(running).resolves.toMatchObject({archiveFile:"stopped.json",moduleStopped:true});
    expect(run.evidenceRunning).toBe(false);
    expect(run.evidenceCancelUnconfirmed).toBe(false);
  });
  it("C1 Fix1 reserves rerun preparation synchronously and navigation awaits the captured cleanup", async () => {
    const { api, run, workspace, project, collectionNode } = await mountRunView();
    run.setTarget(workspace.root, collectionNode.locator);
    const view = await api.listTestingAssets({ root: workspace.root!, project: project.locator });
    let resolveAssets!: (value: typeof view) => void;
    api.listTestingAssets = vi.fn(() => new Promise<typeof view>((resolve) => { resolveAssets = resolve; }));
    const rerun = vi.spyOn(api, "rerunEvidence"); const collection = vi.spyOn(api, "runCollection");
    const identity = { projectId: project.id, definitionRevision: "historical-revision" };
    const first = run.rerunEvidence(identity);
    expect(run.running).toBe(true);
    await run.rerunEvidence(identity);
    await run.runCollection(workspace.root!, collectionNode.locator);
    expect(api.listTestingAssets).toHaveBeenCalledTimes(1);
    expect(collection).not.toHaveBeenCalled();
    let navigated = false;
    const navigation = Promise.resolve(run.setTarget(workspace.root, null)).then(() => { navigated = true; });
    await flushPromises();
    expect(navigated).toBe(false);
    expect(run.running).toBe(true);
    resolveAssets(view);
    await Promise.all([first, navigation]);
    expect(rerun).not.toHaveBeenCalled();
    expect(run.running).toBe(false);
    expect(run.result).toBeNull();
    // The same captured slot also owns the host phase; cancellation does not release it early.
    await run.setTarget(workspace.root, collectionNode.locator);
    api.listTestingAssets = vi.fn(async () => view);
    let resolveRun!: (value: RunResult) => void;
    rerun.mockImplementation(() => new Promise((resolve) => { resolveRun = resolve; }));
    const cancel = vi.spyOn(api, "cancelEvidence").mockResolvedValue(true);
    const executing = run.rerunEvidence(identity); await flushPromises();
    const captured = rerun.mock.calls[0]![0];
    await run.rerunEvidence(identity); await run.runCollection(workspace.root, collectionNode.locator);
    expect(rerun).toHaveBeenCalledTimes(1); expect(collection).not.toHaveBeenCalled();
    let settled = false;
    const leaving = Promise.resolve(run.setTarget(workspace.root, null)).then(() => { settled = true; });
    await flushPromises();
    expect(cancel).toHaveBeenCalledExactlyOnceWith(captured);
    expect(settled).toBe(false); expect(run.running).toBe(true);
    resolveRun({ collectionId: collectionNode.id, collectionName: "stale", startedAt: "start", finishedAt: "end", total: 0, passed: 0, failed: 0, cases: [] });
    await Promise.all([executing, leaving]);
    expect(run.running).toBe(false); expect(run.result).toBeNull();
  });
  it("C1 localizes historical evidence labels and copies the unchanged safe evidence DTO", async () => {
    const writeText = vi.fn(async (_value: string) => {}); Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
    const panel = mount(CaseEvidencePanel, { props: {}, global: { plugins: [i18n] } });
    expect(panel.text()).toContain("旧记录未采集");
    await panel.setProps({ evidence: { identity: { projectId: "p", definitionRevision: "r" }, state: "omitted", scriptDiagnostics: "not-collected", truncated: true } });
    expect(panel.text()).toContain("预算耗尽");
    await panel.find('[data-testid="evidence-copy"]').trigger("click");
    expect(JSON.parse(writeText.mock.calls[0]![0]!)).toMatchObject({ state: "omitted", identity: { projectId: "p" } });
    await panel.setProps({ evidence: { identity: { projectId: "p", definitionRevision: "r", rowIndex: 0 }, state: "collected", scriptDiagnostics: "not-collected", truncated: false, response: { status: 200, headers: { text: "content-type: binary", truncated: false }, body: { text: "unavailable", truncated: false, omitted: true } } } });
    expect(panel.get('[data-testid="evidence-row"] dt').text()).toBe("数据行"); expect(panel.get('[data-testid="evidence-row"] dd').text()).toBe("1"); expect.soft(panel.text()).toContain("未采集或不可用"); expect(panel.text()).toContain("content-type: binary");
    await panel.setProps({ evidence: { identity: { projectId: "p", definitionRevision: "r" }, state: "not-collected", scriptDiagnostics: "not-collected", truncated: false } });
    expect(panel.find('[data-testid="evidence-row"]').exists()).toBe(false);
    i18n.global.locale.value = "en"; await flushPromises();
    expect.soft(panel.text()).toContain("Bodies were not collected for this record");
    expect.soft(panel.text()).toContain("Script diagnostics");
    expect.soft(panel.text()).toContain("Response body unavailable");
    expect(panel.text()).toContain("Copy safe evidence");
    expect(panel.text()).not.toContain("未采集");
    const preview = (text: string) => ({ text, truncated: false });
    const content = { identity: { projectId: "p", definitionRevision: "r" }, state: "collected" as const, scriptDiagnostics: "existing-assertions-only" as const, truncated: false,
      response: { status: 200, headers: preview("content-type: text/plain"), body: preview("用户正文") },
      extractions: ["failed", "custom-status-v9"].map(status => ({ id: preview("id"), name: preview("用户提取名"), selector: preview("$.userKey"), status, code: preview("custom-code-v9"), published: false, sensitive: false, message: preview("用户诊断原文") })) };
    await panel.setProps({ evidence: content });
    for (const locale of ["zh-CN", "en"] as const) {
      i18n.global.locale.value = locale; await flushPromises();
      expect(panel.text()).toContain(locale === "zh-CN" ? "失败" : "Failed");
      expect(panel.text()).toContain("用户正文"); expect(panel.text()).toContain("用户提取名");
      expect(panel.text()).toContain("custom-status-v9"); expect(panel.text()).toContain("custom-code-v9");
    }
    await panel.find('[data-testid="evidence-copy"]').trigger("click");
    expect(JSON.parse(writeText.mock.calls.at(-1)![0]!)).toEqual(panel.props("evidence"));
    panel.unmount();
  });
  it("归档成功仍能按需分析刚执行的模块，保留任务记录入口", async () => {
    const ai = { prepareReportAnalysis: vi.fn(), suggestLoading: false };
    const { wrapper, run, collectionNode } = await mountRunView({ai});
    await chooseModule(wrapper, collectionNode.id);
    await flushPromises();
    await wrapper.get('[data-testid="run-btn"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="launch-open-record"]').exists()).toBe(true));
    const result = wrapper.get("details.run-result");
    expect(wrapper.find('[data-testid="run-table"]').exists()).toBe(false);
    (result.element as HTMLDetailsElement).open = true;
    await result.trigger("toggle");
    await wrapper.get('[data-testid="ai-analyze-report"]').trigger("click");
    expect(ai.prepareReportAnalysis).toHaveBeenCalledTimes(1);
    expect(ai.prepareReportAnalysis.mock.calls[0]![0].displayed).toBe(run.result);
    expect(wrapper.find('[data-testid="launch-open-record"]').exists()).toBe(true);
    await wrapper.get('[data-testid="current-open-archive"]').trigger("click");
    await flushPromises();
    expect(wrapper.get(".record-detail .record-heading h2").text()).toContain(run.result!.collectionName);
    wrapper.unmount();
  });
  it("未选模块时禁用，执行后在任务记录打开本次用例和汇总", async () => {
    const { wrapper, run, collectionNode } = await mountRunView();
    const runBtn = wrapper.find('[data-testid="run-btn"]');
    expect(runBtn.attributes("disabled")).toBeDefined();
    await chooseModule(wrapper, collectionNode.id);
    await flushPromises();
    expect(runBtn.attributes("disabled")).toBeUndefined();
    await runBtn.trigger("click");
    await flushPromises();
    expect(run.result).not.toBeNull();
    expect(wrapper.find('[data-testid="run-table"]').exists()).toBe(false);
    await wrapper.get('[data-testid="launch-open-record"]').trigger("click"); await flushPromises();
    expect(wrapper.get(".record-detail .record-heading h2").text()).toContain(run.result!.collectionName);
    await wrapper.get(".report-heading button").trigger("click");
    expect(wrapper.get('[data-testid="run-logical-summary"]').text()).toContain("共 1 条");
    expect(wrapper.findAll(".case-entry")).toHaveLength(1);
    await wrapper.get('[data-testid="record-share"]').trigger("click");
    expect(wrapper.emitted("collaboration")?.at(-1)).toMatchObject([{kind:'run',file:Reflect.get(run.result!,'archiveFile')}]);
  });

  it("失败行结果 Tag 为 failed（data-passed=false + 失败文案）", async () => {
    const { wrapper, api, collectionNode } = await mountRunView();
    // memory 的 runCollection 固定成功——注入含失败用例的结果验证失败呈现（EnvPanel 覆写 api 同款手法）
    const mixed: RunResult = {
      collectionId: collectionNode.id, collectionName: "示例集合",
      startedAt: "2026-09-02T00:00:00.000Z", finishedAt: "2026-09-02T00:00:01.000Z",
      total: 2, passed: 1, failed: 1,
      cases: [
        { apiId: "a1", apiName: "通过接口", caseId: "c1", caseName: "通过用例", passed: true, durationMs: 5, assertions: [] },
        {
          apiId: "a2", apiName: "失败接口", caseId: "c2", caseName: "失败用例", passed: false, durationMs: 7,
          assertions: [{ pass: false, message: "期望 200 实际 500" }], error: "连接失败",
        },
      ],
    };
    api.runCollection = async () => mixed;
    await chooseModule(wrapper, collectionNode.id);
    await flushPromises();
    await wrapper.find('[data-testid="run-btn"]').trigger("click");
    await flushPromises();
    const outcomes = wrapper.findAll('[data-testid="run-outcome"]');
    expect(outcomes).toHaveLength(2);
    const failedTag = outcomes.find((t) => t.attributes("data-passed") === "false");
    expect(failedTag).toBeDefined();
    expect(failedTag!.text()).toBe("失败");
    expect(wrapper.find('[data-testid="run-summary"]').text()).toContain("失败 1");
  });

  it("结果行显示 skipped、skipReason 与 failureKind，且通过行不被改写", async () => {
    const { wrapper, api, collectionNode } = await mountRunView();
    const mixed: RunResult = {
      collectionId: collectionNode.id, collectionName: "三态集合",
      startedAt: "2026-09-02T00:00:00.000Z", finishedAt: "2026-09-02T00:00:01.000Z",
      total: 3, passed: 1, failed: 1, skipped: 1,
      cases: [
        { entryId: "first-round", suiteRow: 0, apiId: "a1", apiName: "通过接口", caseId: "c1", caseName: "通过用例", row: 0, passed: true, durationMs: 5, assertions: [] },
        { apiId: "a2", apiName: "跳过接口", caseId: "c2", caseName: "跳过用例", row: 1, passed: false, skipped: true, skipReason: "upstream-failed", durationMs: 0, assertions: [] },
        { apiId: "a3", apiName: "失败接口", caseId: "c3", caseName: "失败用例", passed: false, failureKind: "config", error: "节点引用缺失", durationMs: 0, assertions: [] },
      ],
      suite: { suiteRunId: "r19", projectId: "p", definitionRevision: "r", verdict: "failed", total: 3, passed: 1, failed: 1, skipped: 1,
        entries: [
          { entryId: "first-round", kind: "case", suiteRow: 0, status: "passed" },
          { entryId: "second-round", kind: "case", suiteRow: 1, status: "skipped" },
          { entryId: "no-round", kind: "case", status: "failed" },
        ] },
    };
    api.runCollection = async () => mixed;
    await chooseModule(wrapper, collectionNode.id);
    await flushPromises();
    await wrapper.find('[data-testid="run-btn"]').trigger("click");
    await flushPromises();
    const tags = wrapper.findAll('[data-testid="run-outcome"]');
    expect(tags).toHaveLength(3);
    expect(tags.find((tag) => tag.attributes("data-state") === "skipped")?.text()).toContain("跳过");
    expect(wrapper.find('[data-testid="run-summary"]').text()).toContain("跳过 1");
    expect(wrapper.text()).toContain("upstream-failed");
    expect(wrapper.text()).toContain("config");
    expect(wrapper.findAll('[data-testid="run-table"] .ant-table-row').map(row => row.findAll('td')[3]!.text())).toEqual(["1", "2", "—"]);
    const entries = wrapper.findAll('[data-testid="run-suite-entries"] tbody tr').map(row => {
      const [title, ...facts] = row.findAll("td");
      const details = title!.get("details");
      expect(details.attributes("open")).toBeUndefined();
      expect(details.get("summary").text()).toBe("标识");
      const visible = title!.element.cloneNode(true) as HTMLElement;
      visible.querySelector("details")!.remove();
      return [visible.textContent?.trim(), details.get(".identifier").text(), ...facts.map(cell => cell.text())];
    });
    expect(entries).toEqual([
      ["通过接口 / 通过用例", "first-round", "1", "用例", "通过", "—"],
      ["用例 2", "second-round", "2", "用例", "跳过", "—"],
      ["用例 3", "no-round", "—", "用例", "失败", "—"],
    ]);
    expect(mixed.cases.map(row => row.row)).toEqual([0, 1, undefined]);
    expect(mixed.suite!.entries!.map(entry => entry.suiteRow)).toEqual([0, 1, undefined]);
  });

  it("限制为当前项目，跨项目切换后空模块显示零用例并禁止运行", async () => {
    const { wrapper, workspace, api, group, collectionNode } = await mountRunView();
    const second = await api.nodeCreate({kind: "project", parent: group.locator, name: "another"});
    if (second.kind !== "project") throw new Error("missing project");
    const empty = await api.nodeCreate({kind: "collection", parent: second.locator, name: collectionNode.label});
    if (empty.kind !== "collection") throw new Error("missing collection");
    await workspace.refresh(); await flushPromises();
    expect(wrapper.find(`input[value="${empty.id}"]`).exists()).toBe(false);
    await wrapper.setProps({projectLocator: second.locator}); await flushPromises();
    expect(wrapper.find(`input[value="${collectionNode.id}"]`).exists()).toBe(false);
    await chooseModule(wrapper, empty.id); await flushPromises();
    expect(wrapper.get('[data-testid="module-scope"]').text()).toContain("0 个用例");
    expect(wrapper.text()).toContain("当前环境没有可运行的用例");
    expect(wrapper.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
  });

  it("restores the launch search and target per local project and clears the preview without starting a run", async () => {
    const { wrapper, api, workspace, group, project, collectionNode } = await mountRunView();
    const submit = vi.spyOn(api, "runCollection");
    const second = await api.nodeCreate({kind:"project", parent:group.locator, name:project.label});
    if (second.kind !== "project") throw Error("missing project");
    await api.nodeCreate({kind:"collection",parent:second.locator,name:collectionNode.label});
    await workspace.refresh(); await flushPromises();
    const search = wrapper.get<HTMLInputElement>('[data-testid="launch-search"]');
    await search.setValue(collectionNode.label); await chooseModule(wrapper, collectionNode.id); await flushPromises();
    expect(wrapper.get(".launch-preview dl").text()).toContain("无环境");
    await wrapper.setProps({projectLocator:second.locator}); await flushPromises();
    expect(search.element.value).toBe(""); expect(wrapper.find(".launch-preview h3").exists()).toBe(false);
    await search.setValue("other search");
    expect(wrapper.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    await wrapper.setProps({projectLocator:project.locator}); await flushPromises();
    expect(search.element.value).toBe(collectionNode.label);
    expect(wrapper.get<HTMLInputElement>('input[type="radio"]:checked').element.value).toBe(collectionNode.id);
    await wrapper.get('[data-testid="launch-clear"]').trigger("click"); await flushPromises();
    expect(search.element.value).toBe(collectionNode.label);
    expect(wrapper.find(".launch-preview h3").exists()).toBe(false);
    expect(wrapper.find('[data-testid="module-scope"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    expect(submit).not.toHaveBeenCalled();
  });

  it("searches and submits a physical case by the name saved in the selected environment", async () => {
    const {wrapper,api,workspace,project} = await mountRunView();
    const assets = await api.listTestingAssets({root:workspace.root!,project:project.locator});
    const locator = assets.cases[0]!.locator, edit = await api.apiGet(locator), base = edit.api.cases[0]!;
    const env = await api.envCreate({locator:project.locator,name:"集成环境"});
    edit.api.cases = [{...base,name:"基础订单",scope:"base"},{...base,name:"集成结算订单",scope:"集成环境"}];
    await api.apiSave(locator,edit.api,edit.sourceApiRevision); await workspace.refresh();
    await wrapper.setProps({environmentId:env.id}); await flushPromises();
    const submit = vi.spyOn(api,"debugStart");
    await wrapper.get('[data-testid="launch-kind"]').setValue("case");
    const caseSearch = wrapper.get('[data-testid="launch-search"]');
    await caseSearch.setValue("集成结算");
    expect(wrapper.findAll(".case-group")).toHaveLength(1);
    expect(wrapper.get(".case-api").text()).toContain(edit.api.contract.metadata.name);
    expect(wrapper.get(".case-group").text()).not.toContain("基础订单");
    expect(wrapper.findAll('[data-testid="launch-target"]')).toHaveLength(1);
    await wrapper.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    expect(wrapper.get(".launch-preview h3").text()).toBe("集成结算订单");
    expect(wrapper.get(".launch-preview dl").text()).toContain("集成结算订单");
    expect(submit).not.toHaveBeenCalled();
    await wrapper.get('[data-testid="run-btn"]').trigger("click"); await flushPromises();
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toMatchObject({environmentId:env.id,case:{caseId:base.id,scope:"集成环境"}});
  });

  it("uses the project environment ID for a single case even when module execution cannot resolve its name", async () => {
    const { wrapper, api, workspace, project, collectionNode } = await mountRunView();
    await api.envCreate({ locator: project.locator, name: "Same name" });
    const second = await api.envCreate({ locator: project.locator, name: "Same name" });
    await workspace.refresh();
    await wrapper.setProps({ environmentId: second.id });
    await chooseModule(wrapper, collectionNode.id);
    await flushPromises();
    const button = wrapper.get('[data-testid="run-btn"]');
    expect(button.attributes("disabled")).toBeDefined();
    expect(wrapper.text()).toContain("同名");
    const start = vi.spyOn(api, "debugStart");
    await wrapper.get('[data-testid="launch-kind"]').setValue("case");
    await wrapper.get('[data-testid="launch-target"]').setValue(true);
    await flushPromises();
    expect(button.attributes("disabled")).toBeUndefined();
    await button.trigger("click"); await flushPromises();
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![0]).toMatchObject({ mode: "case", environmentId: second.id });
  });

  it("keeps late archive and debug receipts off a different launch target", async () => {
    const { wrapper, api, collectionNode, run } = await mountRunView();
    const button = wrapper.get('[data-testid="run-btn"]'), kind = wrapper.get('[data-testid="launch-kind"]');
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    const normal = api.runCollection.bind(api);
    const moduleRun = vi.spyOn(api,"runCollection").mockImplementation(async input => { await pending; return normal(input); });
    await chooseModule(wrapper, collectionNode.id); await flushPromises(); await button.trigger("click");
    await vi.waitFor(() => expect(moduleRun).toHaveBeenCalledTimes(1));
    await kind.setValue("case"); finish();
    await vi.waitFor(() => expect(run.result).toBeTruthy());
    expect(wrapper.find('[data-testid="launch-open-record"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="run-summary"]').exists()).toBe(false);
    vi.spyOn(api,"caseRunsList").mockResolvedValue([{ historyId:"exact-history-entry",createdAt:new Date().toISOString(), apiName:"健康检查", caseName:"正常响应", result:"passed" }]);
    const normalWait = api.debugWait.bind(api);
    const waiting = new Promise<void>(resolve => { finish = resolve; });
    const debugWait = vi.spyOn(api,"debugWait").mockImplementation(async input => {
      await waiting; return {...await normalWait(input), historyId:"exact-history-entry"};
    });
    await wrapper.get('[data-testid="launch-target"]').setValue(true); await flushPromises(); await button.trigger("click");
    await vi.waitFor(() => expect(debugWait).toHaveBeenCalledTimes(1));
    expect(wrapper.find('[data-testid="launch-cancel"]').exists()).toBe(true);
    await wrapper.get('[data-testid="launch-clear"]').trigger("click");
    expect(wrapper.find('[data-testid="launch-cancel"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="active-run"]').text()).toContain("单接口用例");
    expect(button.attributes("disabled")).toBeDefined();
    await wrapper.get('[data-testid="runs-history-btn"]').trigger("click"); await flushPromises();
    expect(wrapper.get('[data-testid="pending-record"]').text()).toContain("单接口用例");
    expect(wrapper.find(".record-empty").exists()).toBe(false);
    await wrapper.get('[data-testid="run-launch-tab"]').trigger("click");
    await kind.setValue("suite"); finish(); await vi.waitFor(() => expect(run.caseRunning).toBe(false));
    expect(wrapper.find('[data-testid="launch-open-debug"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("通过 1 条");
    await wrapper.get('[data-testid="runs-history-btn"]').trigger("click"); await flushPromises();
    await wrapper.get('[data-testid="case-run-record"]').trigger('click');
    expect(wrapper.emitted('open-debug-record')?.at(-1)).toEqual(['exact-history-entry']);
  });

  it("keeps a finished module's archive under records when the project environment changes", async () => {
    const { wrapper, api, workspace, project, collectionNode, run } = await mountRunView();
    const added = await api.envCreate({locator:project.locator,name:"Linux"});
    await workspace.refresh(); await flushPromises();
    const submit = vi.spyOn(api,"runCollection");
    await chooseModule(wrapper,collectionNode.id); await flushPromises();
    await wrapper.get('[data-testid="run-btn"]').trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="launch-open-record"]').exists()).toBe(true));
    expect(wrapper.find('details.run-result').exists()).toBe(false);
    expect(wrapper.find('[data-testid="run-summary"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="run-btn"]').attributes('disabled')).toBeUndefined();
    await wrapper.setProps({environmentId:added.id}); await flushPromises();
    expect(wrapper.find('[data-testid="launch-open-record"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="run-summary"]').exists()).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
    await wrapper.get('[data-testid="runs-history-btn"]').trigger("click"); await flushPromises();
    expect(wrapper.find('.record-row').exists()).toBe(true); expect(run.result).toBeTruthy();
  });

  it("previews single cases without loading an editor, fences old scope and captures exactly one explicit start", async () => {
    const { wrapper, api, workspace, project, collectionNode } = await mountRunView();
    const editor = wrapper.props("editor"), before = editor.activeKey;
    const debugStart = vi.spyOn(api, "debugStart");
    const normalWait = api.debugWait.bind(api);
    vi.spyOn(api,'debugWait').mockImplementation(async input=>({...await normalWait(input),historyId:'40000000-0000-4000-8000-000000000020'}));
    await wrapper.get('[data-testid="launch-kind"]').setValue("case"); await flushPromises();
    await wrapper.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    expect(debugStart).toHaveBeenCalledTimes(0);
    expect(editor.activeKey).toBe(before);
    await api.envCreate({ locator: project.locator, name: "added after preview" });
    const button = wrapper.get('[data-testid="run-btn"]');
    await button.trigger("click"); await flushPromises();
    expect(debugStart).toHaveBeenCalledTimes(0); expect(wrapper.text()).toContain("请核对更新后的预览");
    await Promise.all([button.trigger("click"), button.trigger("click")]); await flushPromises();
    expect(debugStart).toHaveBeenCalledTimes(1);
    const [invocation, context] = debugStart.mock.calls[0]!;
    expect(invocation).toMatchObject({mode:"case",locator:{collectionId:collectionNode.id},case:{scope:"base"}});
    expect(context).toMatchObject({project:project.locator,root:workspace.root});
    await wrapper.get('[data-testid=launch-share-result]').trigger('click');
    expect(wrapper.emitted('collaboration')).toEqual([[{kind:'debug',historyId:'40000000-0000-4000-8000-000000000020',project:project.locator,owner:{sourceKind:'asset',mode:'case',case:expect.objectContaining({scope:'base'})}}]]);
    expect(debugStart).toHaveBeenCalledTimes(1);
    expect(editor.activeKey).toBe(before);
  });

  it("U-01 rechecks external data after launch preview and blocks a final file swap inside the host", async () => {
    const { wrapper, api, workspace, project } = await mountRunView();
    const store = wrapper.props("testing");
    const root = workspace.root;
    const choice = (await api.listTestingAssets({root,project:project.locator})).cases[0]!;
    const detail = await api.apiGet(choice.locator);
    detail.api.cases[0]!.dataDriver = { sourcePath: "suite.csv", format: "csv" };
    await api.apiSave(choice.locator, detail.api, detail.sourceApiRevision);
    await store.activate(root, project.locator);
    await store.newSuite("CSV"); store.suite!.selection = { kind: "query" }; await store.save();
    await workspace.refresh(); await flushPromises();
    const file = join(root, "suite.csv");
    const rows = (values:string) => writeFileSync(file, "name\n" + values);
    rows("alpha");
    const execute = api.runSuite.bind(api);
    const run = vi.spyOn(api, "runSuite").mockImplementationOnce(input => { rows("beta\ngamma"); return execute(input); });
    await wrapper.get('[data-testid="launch-kind"]').setValue("suite");
    await chooseModule(wrapper, store.suite!.id);
    const button = wrapper.get('[data-testid="run-btn"]');
    await vi.waitFor(() => expect(wrapper.text()).toContain("预计最多执行 1 次"));
    for (const data of ["alpha\nbeta", "beta\nalpha"]) {
      rows(data);
      await button.trigger("click");
      await vi.waitFor(() => expect(button.attributes("disabled")).toBeUndefined());
      expect(wrapper.text()).toContain("请核对更新后的预览");
      expect(wrapper.text()).toContain("预计最多执行 2 次");
      expect(run).not.toHaveBeenCalled();
    }
    await button.trigger("click");
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(button.attributes("disabled")).toBeUndefined());
    expect(wrapper.text()).toContain("请核对更新后的预览");
    expect(await api.runsList()).toHaveLength(0);
    unlinkSync(file);
    await button.trigger("click");
    await vi.waitFor(() => expect(wrapper.text()).toContain("无法读取"));
    expect(button.attributes("disabled")).toBeDefined();
    rows("alpha\nbeta");
    await wrapper.get('[data-testid="suite-preview-retry"]').trigger("click");
    await vi.waitFor(() => expect(button.attributes("disabled")).toBeUndefined());
    expect(await api.runsList()).toHaveLength(0);
    await button.trigger("click");
    await vi.waitFor(() => expect(wrapper.find('[data-testid="launch-open-record"]').exists()).toBe(true));
    expect(run).toHaveBeenCalledTimes(2);
    expect(await api.runsList()).toMatchObject([{ kind: "suite", total: 2 }]);
  });

  it("previews and launches a saved suite while keeping another suite draft intact", async () => {
    const { wrapper, api, workspace, project } = await mountRunView();
    const testing = wrapper.props("testing");
    await testing.activate(workspace.root, project.locator);
    await testing.newSuite("Saved suite"); testing.suite!.selection = {kind:"query"}; await testing.save();
    const id = testing.suite!.id;
    await testing.newSuite("Unrelated draft");
    await workspace.refresh(); await flushPromises();
    const run = vi.spyOn(api,"runSuite").mockImplementation(async input => ({context:input.context, invocationId:input.invocationId, result:runReport(), archiveFile:"suite-run-captured.json"}));
    await wrapper.get('[data-testid="launch-kind"]').setValue("suite");
    await chooseModule(wrapper, id); await flushPromises();
    expect(wrapper.text()).toContain("1 个套件条目"); expect(wrapper.text()).toContain("预计最多执行 1 次"); expect(run).toHaveBeenCalledTimes(0);
    await wrapper.get('[data-testid="run-btn"]').trigger("click"); await flushPromises();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0]).toMatchObject({locator:{suiteId:id},overrides:{allowDraft:false},expectedDataDigest:expect.stringMatching(/^sha256:/)});
    expect(testing.suite?.name).toBe("Unrelated draft"); expect(testing.dirty).toBe(true);
    expect(wrapper.get('[data-testid="launch-open-record"]').text()).toBe("查看本次运行");
    await wrapper.get('[data-testid=launch-share-result]').trigger('click');
    expect(wrapper.emitted('collaboration')).toEqual([[{kind:'run',file:'suite-run-captured.json',project:project.locator}]]);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs an input workflow from its saved revision, and requires fresh origin consent after switching the load-test environment", async () => {
    const { wrapper, api, workspace, project } = await mountRunView();
    const first = await api.wfCreate({locator:project.locator,name:"Checkout"});
    if (first.executionVersion !== 2) throw new Error("missing workflow v2");
    const where = {...project.locator,workflowId:first.id};
    await api.wfSave(where,{...first,inputs:{customer:{required:true}},nodes:[{id:"visit",kind:"noop"}]});
    await api.wfSetStatus(where,"published"); await api.wfSetStatus(where,"enabled");
    const other = await api.wfCreate({locator:project.locator,name:"Designer"});
    const design = wrapper.props("workflowDesign");
    await design.load(workspace.root,{...project.locator,workflowId:other.id});
    design.update({...design.workflow!,name:"Unsaved designer name"});
    const plan = StressPlanSchema.parse({formatVersion:1,target:{kind:"workflow",workflowId:first.id,inputs:{customer:"saved"}},load:{kind:"constant-vus",vus:1},termination:{maxIterations:1}});
    const saved = await api.stressPlansSave(project.locator,{name:"Saved checkout plan",plan});
    const env = await api.envCreate({locator:project.locator,name:"dev"});
    await workspace.refresh(); await flushPromises();
    const execute=api.wfRun.bind(api);
    const submit = vi.spyOn(api,"wfRun").mockImplementation(async input=>({...await execute(input),archiveFile:'selected-workflow.json'})), kind = wrapper.get('[data-testid="launch-kind"]'), button = wrapper.get('[data-testid="run-btn"]');
    await kind.setValue("workflow"); await chooseModule(wrapper,first.id); await flushPromises();
    expect(wrapper.text()).toContain("请输入 customer"); expect(button.attributes("disabled")).toBeDefined();
    await wrapper.get('.run-inputs input').setValue('"Alice"'); await flushPromises();
    await button.trigger("click"); await vi.waitFor(() => expect(design.running).toBe(false));
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![0]).toMatchObject({locator:where,inputs:{customer:"Alice"},root:workspace.root,previewRevision:expect.any(String)});
    expect(design.workflow?.name).toBe("Unsaved designer name"); expect(design.dirty).toBe(true);
    await wrapper.get('[data-testid=launch-share-result]').trigger('click');
    expect(wrapper.emitted('collaboration')).toEqual([[{kind:'run',file:'selected-workflow.json',project:project.locator}]]);
    expect(submit).toHaveBeenCalledTimes(1);
    await kind.setValue("stress"); await flushPromises(); await chooseModule(wrapper,saved.id); await flushPromises();
    expect(wrapper.find('[data-testid=launch-share-result]').exists()).toBe(false);
    const stress = vi.spyOn(api,"stressRun").mockResolvedValue({ok:false,error:{code:"target_confirmation_required",message:"requires consent",targetOrigin:"http://127.0.0.1:8123"}});
    await button.trigger("click"); await flushPromises();
    expect(stress).toHaveBeenCalledTimes(1); expect(wrapper.text()).toContain("http://127.0.0.1:8123");
    await wrapper.setProps({environmentId:env.id}); await flushPromises();
    expect(wrapper.text()).not.toContain("http://127.0.0.1:8123");
    await button.trigger("click"); await flushPromises();
    expect(stress).toHaveBeenCalledTimes(2);
    expect(stress.mock.calls[1]![0]).toMatchObject({kind:"plan",plan:{environmentId:env.id,target:plan.target},previewRevision:expect.any(String)});
    expect(stress.mock.calls[1]![0]).not.toHaveProperty("confirmedTargetOrigins");
    expect((await api.stressPlansGet(project.locator,saved.id))?.plan).toEqual(saved.plan);
    wrapper.props("stress").denyPlanTarget();await flushPromises();
    const report=stressReport();
    vi.spyOn(wrapper.props('stress'),'startPlan').mockResolvedValueOnce({ok:true,kind:'plan',runId:report.runId,report,file:'captured-stress.json'});
    await button.trigger('click');await flushPromises();
    await wrapper.get('[data-testid=launch-share-result]').trigger('click');
    expect(wrapper.emitted('collaboration')?.at(-1)).toEqual([{kind:'stress',file:'captured-stress.json',project:project.locator}]);
    expect(stress).toHaveBeenCalledTimes(2);

    // Cancelling during transport setup produces no new report or shareable receipt.
    let rejectPreparation!: (error: Error) => void;
    stress.mockImplementationOnce(() => new Promise((_, reject) => { rejectPreparation = reject; }));
    await button.trigger('click'); await flushPromises();
    await wrapper.get('[data-testid=launch-cancel]').trigger('click');
    rejectPreparation(new Error("Error invoking remote method 'stress:run': Error: NETWORK_PREPARATION_ABORTED"));
    await flushPromises();
    expect(wrapper.text()).not.toContain('NETWORK_PREPARATION_ABORTED');
    expect(wrapper.text()).toContain('已停止');
    expect(wrapper.find('[data-testid=launch-share-result]').exists()).toBe(false);
    expect(wrapper.find('[data-testid=launch-open-record]').exists()).toBe(false);
    expect(stress).toHaveBeenCalledTimes(3);
  });

  it("uses an explicit saved stress environment over a different project default", async () => {
    const { wrapper, api, workspace, project } = await mountRunView();
    const workflow = await api.wfCreate({ locator: project.locator, name: "Saved stress target" });
    const where = { ...project.locator, workflowId: workflow.id };
    await api.wfSave(where, { ...workflow, nodes: [{ id: "noop", kind: "noop" }] });
    await api.wfSetStatus(where, "published"); await api.wfSetStatus(where, "enabled");
    const planEnv = await api.envCreate({ locator: project.locator, name: "Plan environment" });
    const projectEnv = await api.envCreate({ locator: project.locator, name: "Project environment" });
    const plan = StressPlanSchema.parse({ formatVersion: 1, environmentId: planEnv.id, target: { kind: "workflow", workflowId: workflow.id }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } });
    const saved = await api.stressPlansSave(project.locator, { name: "Override plan", plan });
    await workspace.refresh(); await wrapper.setProps({ environmentId: projectEnv.id }); await flushPromises();
    await wrapper.get('[data-testid="launch-kind"]').setValue("stress"); await flushPromises(); await chooseModule(wrapper, saved.id); await flushPromises();
    const submit = vi.spyOn(api, "stressRun").mockResolvedValue({ ok: false, error: { code: "target_confirmation_required", message: "confirm synthetic target", targetOrigin: "http://127.0.0.1:8123" } });
    const button = wrapper.get('[data-testid="run-btn"]'); expect(button.attributes("disabled")).toBeUndefined();
    await button.trigger("click"); await flushPromises(); expect(submit).toHaveBeenCalledTimes(1); expect(submit.mock.calls[0]![0]).toMatchObject({ kind: "plan", plan: { environmentId: planEnv.id } });
  });

  it("运行链路拒绝时经 reportError 上报（宽审查 I1 同款收口）", async () => {
    const errors: unknown[] = [];
    const { wrapper, api, collectionNode } = await mountRunView({ reportError: (e: unknown) => { errors.push(e); } });
    api.runCollection = async () => { throw new Error("boom"); };
    await chooseModule(wrapper, collectionNode.id);
    await flushPromises();
    await wrapper.find('[data-testid="run-btn"]').trigger("click");
    await flushPromises();
    expect(errors).toHaveLength(1);
    expect((errors[0] as Error).message).toBe("boom");
  });
});
