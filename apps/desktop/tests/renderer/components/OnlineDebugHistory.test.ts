// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { Select } from "ant-design-vue";
import { ApiTestCaseSchema, ContractWorkspaceSchema, DebugHistoryPageSchema, DebugHistoryRecordSchema, resolveRequestSettings } from "@apitern/core/schema";
import type { ApiRequest, DebugHistoryPage, DebugHistoryReadResult, DebugHistoryRecord, DebugHistorySummary } from "@apitern/core";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createAiBusinessFixture } from "../fixtures/aiBusiness.js";
import { createAiStore } from "../../../src/renderer/src/stores/ai.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { editBodyKind, hasAlternateBody } from "../../../src/renderer/src/lib/requestBody.js";
import OnlineProjectAssets from "../../../src/renderer/src/components/online/OnlineProjectAssets.vue";
import type { ApiLocator } from "../../../src/shared/locations.js";
import { FullOnlineJobSchema, type OnlineExecutionContext, type OnlineExecutionInput, type OnlineReport } from "../../../src/shared/online/execution.js";
import type { RunRecord } from "../../../src/renderer/src/stores/onlineExecution.js";

const context: OnlineExecutionContext = { serverId: "https://history.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
beforeAll(() => { Object.defineProperty(window, "matchMedia", { configurable: true, value: (media: string) => ({ media, matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) }); });
afterEach(() => { vi.restoreAllMocks(); });

function record(version: 1 | 2, status: number, locator: ApiLocator, body: string): DebugHistoryRecord {
  const startedAt = "2026-11-24T01:00:00.000Z", finishedAt = "2026-11-24T01:00:00.020Z";
  const source = { sourceKind: "asset", locator, sourceApiRevision: "api-revision" };
  const result = { runId: crypto.randomUUID(), sourceProjectRevision: "project-revision", executionSnapshotRevision: "snapshot", mode: "request", startedAt, finishedAt,
    run: { collectionName: "Orders", startedAt, finishedAt, total: 1, passed: status < 400 ? 1 : 0, failed: status < 400 ? 0 : 1 },
    outcomes: [], exchanges: [{ source: { sourceKind: "unavailable" }, rowIndex: 0, hopIndex: 0, order: 1, transportState: "responded", settings: resolveRequestSettings(), startedAt, finishedAt,
      request: { method: "POST", url: "https://orders.test/api", query: [], headers: [["Content-Type", "text/plain"]], cookies: [], body: { kind: "text", text: "saved-request-body", contentBytes: 18, truncated: false } },
      response: { status, headers: [["content-type", "text/plain"]], cookies: [], body: { kind: "text", text: body, contentBytes: body.length, truncated: false } } }],
    exchangeTotal: 1, omittedExchangeCount: 0, replay: { mode: "request", parameters: {}, fields: [], available: false, locator }, console: [], warnings: [],
  };
  return DebugHistoryRecordSchema.parse({ formatVersion: version, historyId: crypto.randomUUID(), createdAt: finishedAt,
    result: version === 2 ? { ...result, source, replay: { ...result.replay, sourceKind: "asset" } }
      : { ...result, sourceApiRevision: "api-revision", locator, exchanges: result.exchanges.map(({ source: _, ...exchange }) => exchange) },
  });
}
function summary(value: DebugHistoryRecord, locator: ApiLocator): DebugHistorySummary {
  return DebugHistoryPageSchema.parse({ items: [{ historyId: value.historyId, createdAt: value.createdAt, runId: value.result.runId, mode: "request", sourceKind: "asset", result: value.result.run.failed ? "failed" : "passed", ...locator, folderIds: undefined,
    apiName: "Saved API", total: 1, passed: value.result.run.passed, failed: value.result.run.failed, exchangeTotal: 1, searchText: "Saved API" }].map(({ folderIds: _, ...item }) => item), diagnostics: [] }).items[0]!;
}
const template: ApiRequest = { protocol: "http", method: "POST", baseUrl: "https://orders.test", path: "/captured",
  headers: [], cookies: [], query: [], pathParams: [], auth: { kind: "none" }, body: { kind: "none" } };
function captured(locator: ApiLocator, status: number, body: string) {
  const value = record(2, status, locator, body);
  if (value.formatVersion !== 2) throw Error("fixture");
  value.result.replay = { mode: "request", sourceKind: "asset", locator, requestTemplate: template,
    settings: { totalTimeoutMs: 1234 }, fields: [], available: true, parameters: { q: "original" } };
  return value;
}
function localSubmission(locator: ApiLocator, value: ReturnType<typeof captured>): RunRecord {
  const runId = crypto.randomUUID();
  return { context, runId, submittedAt: value.createdAt, target: { kind: "debug", debugRequestLocator: locator },
    targetName: "Orders", location: { kind: "local" }, pending: false, error: "",
    result: { location: { kind: "local" }, runId, snapshotId: "66", manifestHash: "a".repeat(64), runtimeCompatibilityId: "test",
      scriptTimeoutMs: 3000, output: { kind: "debug", result: value.result } } };
}
function agentSubmission(locator: ApiLocator, value: ReturnType<typeof captured>): RunRecord {
  const job = FullOnlineJobSchema.parse({jobId:"78",executionId:"79",agentId:"5",state:"ended",cancelState:"none",executionReleased:true,reportState:"archived",
    task:{protocolVersion:1,jobId:"78",executionId:"79",scope:context.scope,submittedByUserId:"7",contractProjectId:locator.projectId,snapshotId:"66",manifestHash:"a".repeat(64),
      target:{kind:"debug",invocation:{mode:"request",locator,request:template,parameters:{},fields:[]}},policyVersion:"1",requiredCoreBuildId:"b".repeat(64),scriptPlanDigest:"c".repeat(64),executionProfile:"no-script",
      runtimeCompatibilityId:"recorded",dispatchKind:"shared-debug",requiredCapabilities:["protocol:http","task:debug"]}});
  return { ...localSubmission(locator, value), result: undefined, location: { kind: "agent", agentId: job.agentId }, locationName: "Agent East", job,
    agentRef: { jobId: job.jobId, agentId: job.agentId, executionId: job.executionId } };
}
const drawer = () => new DOMWrapper(document.body);
function editAlternateText(request: ApiRequest, content: string) {
  if (request.protocol !== "http" || request.body.kind !== "json") throw Error("Expected a JSON body");
  const text = editBodyKind(request.body, "text");
  if (text.kind !== "text") throw Error("Expected a text body");
  text.content = content;
  request.body = editBodyKind(text, "json");
}
const historyRows = () => drawer().findAll(".debug-history-list li");
async function restore() {
  const action = drawer().get('[data-testid="online-debug-history-restore"]');
  expect(action.text()).toBe("恢复为新请求");
  await action.trigger("click"); await flushPromises();
}
async function fixture(linked = false) {
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!, collection = project.collections[0]!, first = collection.apis[0]!;
  first.contract.request.auth = { kind: "none" };
  const second = structuredClone(first); second.contract.id = crypto.randomUUID(); second.contract.metadata.name = "Other API"; collection.apis.push(second);
  if (linked) {
    const saved = { scope: "base", parameters: {}, preOperations: [], postOperations: [], assertions: [] };
    first.cases = ApiTestCaseSchema.array().parse([{ ...saved, id: "target", name: "指定覆盖", parameters: { id: "case-only" },
      requestOverride: { ...structuredClone(first.contract.request), path: "/override", requestSettings: { totalTimeoutMs: 2800 } } },
      { ...saved, id: "base", name: "接口默认" }]);
  }
  const locator = (id = first.contract.id): ApiLocator => ({ workspaceId: "11", groupId: "22", projectId: project.id, collectionId: collection.id, folderIds: [], apiId: id });
  const path = (id = first.contract.id) => `33/collections/${collection.id}/apis/${id}/api.yaml`;
  const view = { project, problems: [], assets: { ...context.scope, format: "contract-files-v1" as const, contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [first, second].map(asset => ({ path: path(asset.contract.id).slice(3), content: "", size: 0, hash: "a".repeat(64), version: "1" })) } };
  const records = new Map<string, DebugHistoryRecord>(), calls: OnlineExecutionInput[] = [];
  let list: (input: Extract<OnlineExecutionInput, { operation: "debugHistoryList" }>) => DebugHistoryPage | Promise<DebugHistoryPage> = input => ({ items: [...records.values()].filter(item => item.formatVersion === 1 ? item.result.locator?.apiId === input.locator.apiId : item.result.source.sourceKind === "asset" && item.result.source.locator.apiId === input.locator.apiId).map(item => summary(item, input.locator)), diagnostics: [] });
  let get: (input: Extract<OnlineExecutionInput, { operation: "debugHistoryGet" }>) => DebugHistoryReadResult | Promise<DebugHistoryReadResult> = input => ({ record: records.get(input.historyId) ?? null, diagnostics: [] });
  let report: (() => Promise<OnlineReport>) | undefined;
  const api = createMemoryApi(); api.onlineExecution = async input => { calls.push(input); if (input.operation === "assets") return view; if (input.operation === "list") return []; if (input.operation === "debugHistoryList") return list(input); if (input.operation === "debugHistoryGet") return get(input); if (input.operation === "report" && report) return report(); throw Error("No request execution is permitted in this history fixture"); };
  const online = createOnlineStore({ api }); online.activeWorkspaceId = "11"; online.sessions["11"] = { workspace: { id: "11", name: "History workspace", myRole: "EDITOR" }, projects: [{ id: "33", name: project.name, myRole: "EDITOR" }], tree: null, buffers: {}, activeEditorPath: null };
  online.execution.activate(context); online.execution.setVisible(true); online.execution.acceptDirectoryView(context, view);
  const adapter = createOnlineProjectAdapter(online.execution, api, () => false, () => true), { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  let wrapper: VueWrapper | undefined;
  async function build() { wrapper?.unmount(); wrapper = mount(OnlineProjectAssets, { attachTo: document.body, props: { online, adapter, localProjects: [] }, global: { plugins: [i18n] } }); await online.selectNode("api", path()); await flushPromises(); return wrapper; }
  const open = async () => { await wrapper!.get('[data-testid="online-debug-history"]').trigger("click"); await flushPromises(); };
  const choose = async (runId: string) => { await new DOMWrapper(document.body).get(`.debug-history-list button[data-run-id="${runId}"]`).trigger("click"); await flushPromises(); };
  await build();
  return { online, adapter, records, calls, locator, path, second, build, open, choose, wrapper: () => wrapper!, setReport: (next: typeof report) => { report = next; }, setList: (next: typeof list) => { list = next; }, setGet: (next: typeof get) => { get = next; }, clean: () => { wrapper?.unmount(); adapter.stop(); online.execution.setVisible(false); } };
}

describe("saved online API debug history", () => {
  it("C01 opens the selected saved API without running, saving or recording debug history", async () => {
    const f = await fixture();
    try {
      const before = f.calls.length;
      await f.wrapper().get('[data-testid="share-api-document"]').trigger("click");
      expect(f.wrapper().emitted("share-document")).toEqual([[f.locator().apiId]]);
      expect(f.calls.slice(before)).toEqual([]);
      expect(f.records.size).toBe(0);
    } finally { f.clean(); }
  });
  it.each(["same", "other"] as const)("A05 restores online suggestion focus only for the original API after settings (%s)", async target => {
    const f = await fixture(true);
    try {
      const { api, started } = createAiBusinessFixture();
      const ai = createAiStore({ api, editor: f.adapter.editor, getSource: () => ({ kind: "online", context }) });
      await ai.init();
      await f.wrapper().setProps({ ai });
      const trigger = f.wrapper().get('.request-heading [data-testid="ai-suggest-btn"]');
      await trigger.trigger("click"); await flushPromises();
      expect(ai.drawerOpen).toBe(true);
      ai.dismissSuggestions();
      ai.configDialogOpen = true;
      await flushPromises();
      expect(document.activeElement).not.toBe(trigger.element);
      if (target === "other") {
        await f.online.selectNode("api", f.path(f.second.contract.id));
        await flushPromises();
      }
      ai.configDialogOpen = false;
      await flushPromises();
      if (target === "same") expect(document.activeElement?.getAttribute("data-testid")).toBe("ai-suggest-btn");
      else expect(document.activeElement?.getAttribute("data-testid")).not.toBe("ai-suggest-btn");
      expect(started).toEqual([]);
    } finally { f.clean(); }
  });

  it("A06 prepares the exact selected saved debug history entry and rejects confirmation after closing history", async () => {
    const f = await fixture();
    try {
      const { api, prepared, started } = createAiBusinessFixture();
      const ai = createAiStore({ api, editor: f.adapter.editor, getContext: () => ({ root: "online", readOnly: false }),
        getSource: () => ({ kind: "online", context }) });
      await ai.init();
      await f.wrapper().setProps({ ai });
      const value = captured(f.locator(), 500, "failure");
      f.records.set(value.historyId, value);
      await f.open();
      const analyze = drawer().find('[data-testid="ai-analyze-history"]');
      expect(analyze.exists()).toBe(true);
      await analyze.trigger("click"); await flushPromises();
      expect(prepared.at(-1)?.selection.business).toMatchObject({ purpose: "report-analysis",
        report: { kind: "debug", historyId: value.historyId, owner: { locator: f.locator() } } });
      expect(ai.reportLocation).toBeUndefined();
      expect(ai.drawerOpen).toBe(true);
      expect(drawer().find(".debug-history-list").exists()).toBe(false);
      ai.drawerOpen = false; await flushPromises();
      expect(drawer().find('[data-testid="ai-analyze-history"]').exists()).toBe(true);
      await drawer().get(".ant-drawer-close").trigger("click"); await flushPromises();
      await ai.confirmAssistance();
      expect(started).toEqual([]);
      expect(ai.businessError).toBe("ai-source-changed");
    } finally { f.clean(); }
  });
  it("A06 prepares the selected online API draft from the shared debug/design header and keeps business execution idle", async () => {
    const f = await fixture(true);
    try {
      const { api, prepared, started } = createAiBusinessFixture();
      const ai = createAiStore({ api, editor: f.adapter.editor, getSource: () => ({ kind: "online", context }) });
      await ai.init();
      await f.wrapper().setProps({ ai });
      const active = f.online.editorApi!.contract;
      active.request.path = "/not-saved";
      for (const tab of ["online-debug-tab", "online-design-tab"]) {
        await f.wrapper().get(`[data-testid="${tab}"]`).trigger("click");
        const trigger = f.wrapper().find('.request-heading [data-testid="ai-suggest-btn"]');
        expect(trigger.exists()).toBe(true);
        expect(trigger.text()).toBe("AI 生成用例");
        await trigger.trigger("click"); await flushPromises();
        expect(prepared.at(-1)?.currentDraft?.contract.request.path).toBe("/not-saved");
        expect(prepared.at(-1)?.selection.business).toMatchObject({ purpose: "case-suggestion", target: { apiId: active.id } });
        ai.dismissSuggestions();
      }
      expect(started).toEqual([]);
      expect(f.calls.some(item => item.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });
  it.each(["prefix", "query"])("loads an override differing only by %s inheritance", async kind => {
    const f = await fixture(true);
    try {
      const source = f.online.execution.project!.collections[0]!.apis[0]!.cases[0]!.requestOverride!;
      const active = f.online.editorApi!.contract;
      active.request = { ...source, ...(kind === "prefix" ? { ignorePathPrefix: true } : { appendQueryKeys: ["page"] }) };
      const tap = async (id: string) => { await drawer().get('[data-testid="' + id + '"]').trigger("click"); await flushPromises(); };
      await tap("online-debug-more");
      await tap("linked-cases-open");
      const preview = drawer().get('[data-testid="linked-case-preview"]').text();
      expect(preview).toContain(kind === "prefix" ? "路径前缀" : "查询参数追加规则");
      await tap("linked-case-load");
      await tap("linked-case-confirm");
      expect(active.request).toEqual(source);
      expect(active.request).not.toHaveProperty("ignorePathPrefix");
      expect(active.request).not.toHaveProperty("appendQueryKeys");
    } finally { f.clean(); }
  });
  it.each(["edit", "remove", "project-missing"])("revokes an old case confirmation on %s", async kind => {
    const f = await fixture(true);
    try {
      await f.adapter.editor.load(f.locator());
      const active = f.online.editorApi!.contract;
      active.request.path = "/preserved";
      const tap = async (id: string) => { await drawer().get('[data-testid="' + id + '"]').trigger("click"); await flushPromises(); };
      await tap("online-debug-more");
      await tap("linked-cases-open");
      await tap("linked-case-load");
      expect(drawer().find('[data-testid="linked-case-confirm"]').exists()).toBe(true);
      const test = f.adapter.editor.api!.cases[0]!;
      if (kind === "edit") test.requestOverride!.path = "/unsaved";
      if (kind === "remove") expect(f.adapter.cases.removeCase(test.id, test.scope)).toBe(true);
      if (kind === "project-missing") f.online.sessions["11"]!.projects = [];
      await flushPromises();
      expect(drawer().find('[data-testid="linked-case-confirm"]').exists()).toBe(false);
      if (kind !== "project-missing") expect(drawer().get('[data-testid="linked-case-blocked"]').text()).toContain("保存");
      expect(active.request.path).toBe("/preserved");
      if (kind === "edit") expect(test.requestOverride!.path).toBe("/unsaved");
      expect(f.online.execution.confirmedProject()!.collections[0]!.apis[0]!.cases[0]!.requestOverride!.path).toBe("/override");
    } finally { f.clean(); }
  });
  it("D-15 warns about hidden body edits and rechecks them even when the displayed online request is unchanged", async () => {
    const f = await fixture(true);
    try {
      const entry = f.online.editorApi!, current = entry.contract.request;
      const saved = f.online.execution.confirmedProject()!.collections[0]!.apis[0]!;
      const before = JSON.stringify(saved);
      const tap = async (id: string) => { await drawer().get(`[data-testid="${id}"]`).trigger("click"); await flushPromises(); };
      editAlternateText(current, "keep on cancel");
      expect(current).toEqual(saved.contract.request);
      await tap("online-debug-more");
      await tap("linked-cases-open");
      expect(drawer().get('[data-testid="linked-case-preview"]').text()).toContain("当前请求草稿会保留");
      await tap("linked-case-load");
      const warning = drawer().get('[data-testid="linked-case-warning"]').text();
      expect(warning).toContain("未保存");
      expect(warning).toContain("其他正文");
      await tap("linked-case-cancel");
      expect(entry.contract.request).toBe(current);
      expect(hasAlternateBody(current)).toBe(true);
      await tap("linked-case-load");
      // The JSON object is restored synchronously, so no visible field change
      // can serve as a substitute for checking the hidden draft's revision.
      editAlternateText(current, "changed during confirmation");
      await tap("linked-case-confirm");
      expect(entry.contract.request).toBe(current);
      expect(drawer().find('[data-testid="linked-case-confirm"]').exists()).toBe(false);
      if (current.protocol !== "http") throw Error("Expected an HTTP request");
      current.body = editBodyKind(current.body, "text");
      expect(current.body).toMatchObject({ kind: "text", content: "changed during confirmation" });
      current.body = editBodyKind(current.body, "json");
      await flushPromises();
      await tap("linked-case-load");
      await tap("linked-case-confirm");
      expect(entry.contract.request).toEqual(saved.cases[0]!.requestOverride);
      expect(hasAlternateBody(entry.contract.request)).toBe(false);
      expect(JSON.stringify(f.online.execution.confirmedProject()!.collections[0]!.apis[0]!)).toBe(before);
      expect(f.calls.map(c => c.operation).filter(op => !["assets", "list", "debugHistoryList"].includes(op))).toEqual([]);
      expect(f.records.size).toBe(0);
    } finally { f.clean(); }
  });

  it("XR-01 dispatches the saved case once, without loading it into an unsaved online request", async () => {
    const f=await fixture(true);
    try {
      const api=f.online.editorApi!;
      api.contract.request.path="/keep-draft";
      editAlternateText(api.contract.request, "draft only");
      const run=vi.spyOn(f.online.execution,"run").mockResolvedValue(undefined);
      const tap=async (id:string)=>{await drawer().get('[data-testid="'+id+'"]').trigger("click"); await flushPromises();};
      await tap("online-debug-more"); await tap("linked-cases-open"); await tap("linked-case-run");
      expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({kind:"debug",invocation:expect.objectContaining({
        mode:"case",case:expect.objectContaining({caseId:"target",scope:"base",apiId:api.contract.id})
      })}));
      expect(api.contract.request.path).toBe("/keep-draft");
      expect(hasAlternateBody(api.contract.request)).toBe(true);
    } finally {f.clean();}
  });

  it("previews a saved case, then loads only its request into the active online tab on confirmation", async () => {
    const f = await fixture(true);
    try {
      const entry = f.online.editorApi!, buffer = f.online.sessions["11"]!.buffers[f.path()]!;
      expect(f.online.execution.hasProjectUpdates).toBe(false);
      expect([buffer.loading, !!buffer.conflict, f.online.execution.saveFeedback?.status]).toEqual([false,false,undefined]);
      const active = entry.contract.request;
      active.path = "/draft";
      buffer.debugParameters = { probe: "transient" };
      buffer.debugSettings = { totalTimeoutMs: 3100 };
      const old = buffer.snapshot;
      const sources = f.online.execution.project!.collections[0]!.apis[0]!;
      const baseline = JSON.stringify(sources);
      const tap = async (id: string) => { await drawer().get('[data-testid="' + id + '"]').trigger("click"); await flushPromises(); };
      const start = async () => { await tap("online-debug-more"); await tap("linked-cases-open"); };
      await start();
      const preview = drawer().get('[data-testid="linked-case-preview"]').text();
      expect(preview).toContain("/draft");
      expect(preview).toContain("/override");
      expect(drawer().get('[data-testid="linked-case-run"]').attributes("disabled")).toBeUndefined();
      await tap("linked-case-load");
      expect(drawer().get('[data-testid="linked-case-warning"]').text()).toContain("未保存");
      await tap("linked-case-cancel");
      expect(entry.contract.request.path).toBe("/draft");
      expect(buffer.debugParameters).toEqual({ probe: "transient" });
      await tap("linked-case-load");
      await tap("linked-case-confirm");
      expect(entry.contract.request).toEqual(sources.cases[0]!.requestOverride);
      expect(buffer.debugParameters).toEqual({});
      expect(buffer.debugSettings).toEqual({ totalTimeoutMs: 3100 });
      expect(buffer.snapshot).toBe(old);
      expect(f.online.editorDirty).toBe(true);
      entry.contract.request.path = "/adjusted";
      expect(JSON.stringify(sources)).toBe(baseline);
      await start();
      const select = f.wrapper().findAllComponents(Select).find(item => item.attributes("data-testid") === "debug-case-select")!;
      select.vm.$emit("update:value", JSON.stringify(["base", "base"]));
      await flushPromises();
      expect(drawer().get('[data-testid="linked-case-preview"]').text()).toContain(sources.contract.request.path);
      await tap("linked-case-load");
      await tap("linked-case-confirm");
      expect(entry.contract.request).toEqual(sources.contract.request);
      expect(f.online.editorDirty).toBe(false);
      expect(f.calls.map(c => c.operation).filter(k => !["assets", "list", "debugHistoryList"].includes(k))).toEqual([]);
    } finally { f.clean(); }
  });
  it("invalidates an online load confirmation when access, the request or its owner changes", async () => {
    const f = await fixture(true);
    try {
      const tap = async (id: string) => { await drawer().get('[data-testid="' + id + '"]').trigger("click"); await flushPromises(); };
      await tap("online-debug-more");
      await tap("linked-cases-open");
      await tap("linked-case-load");
      const confirm = () => drawer().find('[data-testid="linked-case-confirm"]').exists();
      expect(confirm()).toBe(true);
      const first = f.online.editorApi!;
      first.contract.request.path = "/late-change";
      await flushPromises();
      expect(confirm()).toBe(false);
      await tap("linked-case-load");
      const project = f.online.sessions["11"]!.projects[0]!;
      project.myRole = "VIEWER";
      await flushPromises();
      expect(confirm()).toBe(false);
      project.myRole = "EDITOR";
      await flushPromises();
      await tap("linked-case-load");
      await f.online.selectNode("api", f.path(f.second.contract.id));
      await flushPromises();
      expect(confirm()).toBe(false);
      expect(first.contract.request.path).toBe("/late-change");
      expect(f.online.editorApi!.contract.request).toEqual(f.second.contract.request);
      expect(f.online.editorDirty).toBe(false);
    } finally { f.clean(); }
  });
  it("filters the project console across requests, excluding foreign contexts and hiding data once access is lost", async () => {
    const f = await fixture();
    try {
      const make = (id: string, message: string) => {
        const location = f.locator(id);
        const value = captured(location, 200, "private response body");
        value.result.console = [{ level: "info", message }];
        return localSubmission(location, value);
      };
      const one = make(f.locator().apiId, "first message"), two = make(f.second.contract.id, "second message");
      const outside = [
        { ...context, ownerId: "88" }, { ...context, serverId: "https://other.test/api/v1" },
        ...["workspaceId", "groupId", "projectId"].map(field => ({ ...context, scope: { ...context.scope, [field]: "55" } })),
      ].map(context => ({ ...make(f.locator().apiId, "foreign"), context }));
      f.online.execution.submissions = [one, two, ...outside];
      await flushPromises();
      const button = f.wrapper().get('[data-testid="project-console-open"]');
      expect(button.attributes("aria-label")).toBe("项目控制台");
      await button.trigger("click"); await flushPromises();
      const panel = drawer().get('[data-testid="project-console"]');
      expect(panel.findAll('[data-testid="console-entry"]').map(row => row.text())).toEqual([expect.stringContaining("first message"), expect.stringContaining("second message")]);
      expect(panel.text()).not.toMatch(/foreign|private response body/);
      expect(panel.text()).toContain("本机");
      const output = two.result!.output;
      if (output.kind !== "debug") throw Error("fixture");
      expect(panel.get(`[data-run-id="${output.result.runId}"]`).text()).toContain(output.result.runId);
      await panel.get('[data-testid="console-search"]').setValue("second");
      expect(panel.findAll('[data-testid="console-entry"]')).toHaveLength(1);
      await drawer().get('[data-testid="project-console-close"]').trigger("click"); await flushPromises();
      expect(drawer().find('[data-testid="project-console"]').exists()).toBe(false);
      await button.trigger("click"); await flushPromises();
      expect(drawer().get('[data-testid="project-console"]').text()).toContain("first message");
      f.online.execution.projectAccessLost = true;
      await flushPromises();
      expect(drawer().find('[data-testid="project-console"]').exists()).toBe(false);
      expect(f.calls.some(input => input.operation === "run" || input.operation === "debugHistoryGet")).toBe(false);
    } finally { f.clean(); }
  });

  it("restores an independent saved template, never a raw exchange or the current draft, without running or saving", async () => {
    const f = await fixture();
    try {
      f.online.editorApi!.contract.request.path = "/working-copy";
      const saved = captured(f.locator(), 200, "historical");
      f.records.set(saved.historyId, saved);
      await f.open(); await restore();
      const events = f.wrapper().emitted("restore-request");
      expect(events).toEqual([[{ request: template, parameters: { q: "original" }, settings: { totalTimeoutMs: 1234 } }]]);
      expect(f.online.editorApi!.contract.request.path).toBe("/working-copy");
      expect(f.calls.filter(input => ["run", "save", "saveAssetEdit", "directoryWrite"].includes(input.operation))).toEqual([]);
    } finally { f.clean(); }
  });

  it("requires every masked or sensitive literal to be supplied explicitly and leaves the session capture unchanged", async () => {
    const f = await fixture();
    try {
      const value = captured(f.locator(), 200, "ok");
      const header = { kind: "inline" as const, id: crypto.randomUUID(), name: "Authorization", schema: {kind:"scalar" as const, type:"string" as const}, enabled:true,
        required:true, description:"", value:"Bearer old-literal" };
      value.result.replay = { ...value.result.replay, requestTemplate: { ...template, headers:[header] }, available: false,
        fields: [{ path:"parameters.q", needsInput:true, status:"redacted" }], parameters:{ q:"[REDACTED]" } };
      f.online.execution.submissions = [localSubmission(f.locator(), value)];
      await f.open(); await restore();
      const form = drawer().get('[data-testid="online-debug-history-repair"]');
      expect(form.text()).toContain("Authorization");
      expect(form.text()).toContain("已遮罩");
      expect(form.html()).not.toContain("old-literal");
      const confirm = form.get('[data-testid="online-debug-history-confirm"]');
      expect(confirm.attributes("disabled")).toBeDefined();
      await form.get('[data-path="parameters.q"]').setValue("replacement");
      expect(confirm.attributes("disabled")).toBeDefined();
      expect(f.wrapper().emitted("restore-request")).toBeUndefined();
      await form.get('[data-path="request.headers[0].value"]').setValue("new entry");
      await confirm.trigger("click"); await flushPromises();
      expect(f.wrapper().emitted("restore-request")).toEqual([[{ request: { ...template, headers: [{ ...header, value: "new entry" }] },
        parameters: { q: "replacement" }, settings: { totalTimeoutMs: 1234 } }]]);
      expect(header.value).toBe("Bearer old-literal");
      expect(value.result.replay.parameters.q).toBe("[REDACTED]");
      expect(f.calls.some(input => input.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });

  it.each(["missing", "truncated", "wrong-owner"] as const)("keeps %s captures available for viewing only", async problem => {
    const f = await fixture();
    try {
      const value = captured(f.locator(), 503, "failed");
      if (value.result.replay.mode !== "request") throw Error("fixture");
      if (problem === "wrong-owner") value.result.replay.locator = f.locator(f.second.contract.id);
      if (problem === "truncated") value.result.replay.fields = [{ path: "request.body", status: "truncated", needsInput: true }];
      if (problem === "missing") delete value.result.replay.requestTemplate;
      f.records.set(value.historyId, value);
      await f.open(); await restore();
      expect(historyRows()[0]!.text()).toContain("无法恢复");
      expect(f.wrapper().emitted("restore-request")).toBeUndefined();
      await f.choose(value.result.runId);
      expect(f.wrapper().get('[data-testid="response-body"]').text()).toBe("failed");
      expect(f.calls.some(input => input.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });

  it("discards a delayed restore after switching interfaces", async () => {
    const f = await fixture();
    try {
      const saved = captured(f.locator(), 200, "historical");
      f.records.set(saved.historyId, saved);
      let finish!: (read: DebugHistoryReadResult) => void;
      f.setGet(() => new Promise(resolve => { finish = resolve; }));
      await f.open(); await restore();
      await f.online.selectNode("api", f.path(f.second.contract.id)); await flushPromises();
      finish({ record: saved, diagnostics: [] }); await flushPromises();
      expect(f.wrapper().emitted("restore-request")).toBeUndefined();
      expect(f.calls.some(input => input.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });
  it("recognizes cancellation wrapped in an IPC error and does not restore a missing snapshot", async () => {
    const f = await fixture();
    try {
      const cancelled = localSubmission(f.locator(),captured(f.locator(),200,"ignored"));
      f.online.execution.submissions = [{ ...cancelled, result:undefined, error:"Error invoking remote method: Error: local-run-cancelled" }];
      await f.open();
      const row = historyRows()[0]!;
      expect(row.text()).toContain("已取消");
      expect(row.text()).not.toContain("失败");
      expect(row.find('[data-testid="online-debug-history-restore"]').exists()).toBe(false);
    } finally { f.clean(); }
  });
  it("joins late saved results to the matching submission, preserving identical sends, failure, cancellation and task selection", async () => {
    const f = await fixture();
    try {
      const values = [captured(f.locator(), 200, "same"), captured(f.locator(), 200, "same"), captured(f.locator(), 503, "failed"), captured(f.locator(), 503, "cancelled")];
      values[3]!.result.failureKind = "aborted";
      const receipts = values.map(item => localSubmission(f.locator(), item));
      f.online.execution.submissions = [...receipts, { ...receipts[0]!, runId: crypto.randomUUID(), result: undefined, error: "agent-unavailable" }];
      await f.open();
      expect(historyRows()).toHaveLength(5);
      const items = values.map(item => summary(item, f.locator()));
      items[3]!.result = "aborted";
      f.setList(input => input.offset ? { items: items.slice(1), diagnostics: [] } : { items: items.slice(0, 2), nextOffset: 2, diagnostics: [] });
      await drawer().get('[data-testid="online-debug-history-refresh"]').trigger("click"); await flushPromises();
      await drawer().get('[data-testid="online-debug-history-more"]').trigger("click"); await flushPromises();
      expect(historyRows()).toHaveLength(5);
      expect(historyRows().map(row => row.get("[data-run-id]").attributes("data-run-id"))).toEqual(f.online.execution.submissions.map(r => r.runId));
      for (const [index, status] of ["通过", "通过", "失败", "已取消"].entries()) {
        const row = historyRows()[index]!;
        expect(row.text()).toContain(status);
        expect(row.text()).toContain("本机");
        expect(row.get("details").text()).toContain(values[index]!.result.runId);
        expect(row.get("details").text()).toContain(receipts[index]!.runId);
      }
      expect(historyRows()[4]!.text()).toContain("代理暂不可用");
      await f.choose(receipts[2]!.runId);
      expect(f.wrapper().get('[data-testid="response-body"]').text()).toBe("failed");
      await f.wrapper().get('[data-testid="online-debug-view-run"]').trigger("click"); await flushPromises();
      expect(f.online.execution.resultSelection).toEqual({ kind: "local", runId: receipts[2]!.runId });
      expect(f.wrapper().emitted("update:view")).toEqual([["run"]]);
      expect(f.calls.some(input => input.operation === "run" || input.operation === "debugHistoryGet")).toBe(false);
    } finally { f.clean(); }
  });

  it.each(["response", "task"] as const)("retains an archived agent association from the %s view even after switching away before the report arrives", async source => {
    const f = await fixture();
    try {
      const saved = captured(f.locator(), 200, "agent body"), run = agentSubmission(f.locator(), saved);
      saved.result.console = [{ level: "info", message: "agent log" }];
      const archived: OnlineReport = { executionId: "79", verdict: "passed", output: { kind: "debug", result: saved.result } };
      let finish!: (value: OnlineReport) => void;
      f.setReport(() => new Promise(resolve => { finish = resolve; }));
      const other = captured(f.locator(f.second.contract.id), 503, "other API");
      f.online.execution.submissions = [...(source === "task" ? [localSubmission(f.locator(), captured(f.locator(), 201, "other request"))] : []), run, localSubmission(f.locator(f.second.contract.id), other)];
      const pending = source === "task" ? f.online.execution.inspect(run.job!) : undefined;
      await flushPromises();
      await f.online.selectNode("api", f.path(f.second.contract.id)); await flushPromises();
      f.records.set(saved.historyId, saved);
      finish(archived); await pending; await flushPromises();
      expect(f.wrapper().get('[data-testid="response-body"]').text()).toBe("other API");
      f.setReport(async () => archived);
      await f.build(); await f.open();
      expect(historyRows()).toHaveLength(source === "task" ? 2 : 1);
      const row = historyRows().find(item => item.get("[data-run-id]").attributes("data-run-id") === run.runId)!;
      expect(row.text()).toContain("Agent East");
      expect(row.get("details").text()).toContain(saved.result.runId);
      await f.choose(run.runId);
      expect(f.wrapper().get('[data-testid="response-body"]').text()).toBe("agent body");
      await f.wrapper().get('[data-testid="project-console-open"]').trigger("click"); await flushPromises();
      const logs = drawer().get('[data-testid="project-console"]');
      expect(logs.text()).toContain("agent log");
      expect(logs.text()).toContain("Agent East");
      run.job = undefined;
      f.online.execution.submissions = [...f.online.execution.submissions];
      await flushPromises();
      expect(logs.text()).not.toContain("agent log");
      expect(f.calls.some(input => input.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });

  it("F05 shows the saved enterprise operation when reopening a member's debug history without execution", async () => {
    const f = await fixture();
    try {
      const saved = captured(f.locator(), 200, "ok");
      saved.result.replay.requestTemplate = { ...template, enterprise: {
        id: "orders.rpc", version: "1.2.3", digest: "e".repeat(64), operation: "find", parameters: { channel: "PRIVATE_FIELD" },
      } };
      f.records.set(saved.historyId, saved);
      await f.build(); await f.open(); await f.choose(saved.result.runId);
      const heading = f.wrapper().get('[data-testid="online-debug-response"] [data-testid="recorded-protocol"]').text();
      expect(heading).toMatch(/orders\.rpc.*1\.2\.3.*find/);
      expect(heading).not.toMatch(/PRIVATE_FIELD|eeeeeeee/);
      expect(f.calls.some(input => input.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });

  it.each([[2, 200], [1, 503]] as const)("rebuilds the component and displays v%s saved HTTP %s response and request details without execution", async (version, status) => {
    const f = await fixture();
    try {
      const saved = record(version, status, f.locator(), `persisted-${status}-body`); f.records.set(saved.historyId, saved);
      saved.result.console = [{ level: "warn", message: "persisted log" }];
      await f.build(); expect(f.online.execution.submissions).toHaveLength(0);
      await f.open(); await f.choose(saved.result.runId);
      const response = f.wrapper().get('[data-testid="online-debug-response"]');
      expect(response.get('[data-testid="response-status"]').text()).toBe(`HTTP ${status}`);
      expect(response.get('[data-testid="response-body"]').text()).toBe(`persisted-${status}-body`);
      await response.get('[data-testid="response-tab-request"]').trigger("click"); await flushPromises();
      expect(response.get('[data-testid="response-request-summary"]').text()).toBe("POST https://orders.test/api"); expect(response.get('[data-testid="response-request-body"]').text()).toBe("saved-request-body");
      await response.get('[data-testid="response-tab-console"]').trigger("click"); await flushPromises();
      expect(response.get('[data-testid="response-console"]').text()).toContain("persisted log");
      expect(f.calls.some(input => input.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });

  it("paginates and deduplicates persisted runs while preserving the current session result", async () => {
    const f = await fixture();
    try {
      const old = record(2, 200, f.locator(), "old saved body"), other = record(2, 503, f.locator(), "older failure"); f.records.set(old.historyId, old); f.records.set(other.historyId, other);
      f.setList(input => ({ items: input.offset ? [summary(other, f.locator())] : [summary(old, f.locator())], ...(input.offset ? {} : { nextOffset: 1 }), diagnostics: [] }));
      const current = record(2, 201, f.locator(), "current session body"); if (current.formatVersion !== 2) throw Error("fixture"); current.result.runId = old.result.runId;
      f.online.execution.submissions = [{ context, runId: old.result.runId, submittedAt: old.createdAt, target: { kind: "debug", debugRequestLocator: f.locator() }, targetName: "Current session", location: { kind: "local" }, pending: false, error: "", result: { location: { kind: "local" }, runId: old.result.runId, snapshotId: "66", manifestHash: "a".repeat(64), runtimeCompatibilityId: "test", scriptTimeoutMs: 3000, output: { kind: "debug", result: current.result } } }];
      await f.open(); expect(document.body.querySelectorAll('.debug-history-list li')).toHaveLength(1);
      await new DOMWrapper(document.body).get('[data-testid="online-debug-history-more"]').trigger("click"); await flushPromises(); expect(document.body.querySelectorAll('.debug-history-list li')).toHaveLength(2);
      await f.choose(old.result.runId);
      expect(f.wrapper().get('[data-testid="response-body"]').text()).toBe("current session body"); expect(f.calls.filter(input => input.operation === "debugHistoryGet")).toHaveLength(0);
    } finally { f.clean(); }
  });

  it("keeps list and record failures readable and supports explicit retry", async () => {
    const f = await fixture();
    try {
      const saved = record(2, 200, f.locator(), "recovered response"); f.records.set(saved.historyId, saved);
      let failed = true; f.setList(() => { if (failed) throw Error("network unavailable internals"); return { items: [summary(saved, f.locator())], diagnostics: [] }; });
      await f.open(); expect(new DOMWrapper(document.body).get('[data-testid="online-debug-history-error"]').text()).not.toContain("network unavailable internals");
      failed = false; await new DOMWrapper(document.body).get('[data-testid="online-debug-history-retry"]').trigger("click"); await flushPromises();
      f.setGet(() => ({ record: null, diagnostics: [{ code: "unreadable-record", message: "Internal storage path must not replace the business error" }] }));
      await f.choose(saved.result.runId); expect(new DOMWrapper(document.body).find('[data-testid="online-debug-history-read-error"]').exists()).toBe(true);
      f.setGet(() => ({ record: saved, diagnostics: [] })); await new DOMWrapper(document.body).get('[data-testid="online-debug-history-read-retry"]').trigger("click"); await flushPromises();
      expect(f.wrapper().get('[data-testid="response-body"]').text()).toBe("recovered response"); expect(f.calls.some(input => input.operation === "run")).toBe(false);
    } finally { f.clean(); }
  });

  it("discards a late history record after the selected API changes", async () => {
    const f = await fixture();
    try {
      const first = record(2, 200, f.locator(), "wrong late API body"), second = record(2, 503, f.locator(f.second.contract.id), "selected API body"); f.records.set(first.historyId, first); f.records.set(second.historyId, second);
      let finish!: (value: DebugHistoryReadResult) => void; f.setGet(input => input.historyId === first.historyId ? new Promise(resolve => { finish = resolve; }) : { record: second, diagnostics: [] });
      await f.open(); await f.choose(first.result.runId);
      await f.online.selectNode("api", f.path(f.second.contract.id)); await flushPromises(); await f.open(); await f.choose(second.result.runId);
      finish({ record: first, diagnostics: [] }); await flushPromises();
      expect(f.wrapper().get('[data-testid="response-status"]').text()).toBe("HTTP 503"); expect(f.wrapper().get('[data-testid="response-body"]').text()).toBe("selected API body");
    } finally { f.clean(); }
  });

  it("does not add a late first-page response to another API's history", async () => {
    const f = await fixture();
    try {
      const first = record(2, 200, f.locator(), "old API"), second = record(2, 503, f.locator(f.second.contract.id), "selected API");
      let finish!: (value: DebugHistoryPage) => void;
      f.setList(input => input.locator.apiId === f.locator().apiId
        ? new Promise(resolve => { finish = resolve; }) : { items: [summary(second, f.locator(f.second.contract.id))], diagnostics: [] });
      await f.open(); await f.online.selectNode("api", f.path(f.second.contract.id)); await flushPromises(); await f.open();
      finish({ items: [summary(first, f.locator())], diagnostics: [] }); await flushPromises();
      const rows = Array.from(document.body.querySelectorAll('.debug-history-list button[data-run-id]'));
      expect(rows.map(row => row.getAttribute("data-run-id"))).toEqual([second.result.runId]);
    } finally { f.clean(); }
  });
});
