// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DOMWrapper, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { ContractWorkspaceSchema, DebugHistoryPageSchema, DebugHistoryRecordSchema, resolveRequestSettings } from "@apicc/core/schema";
import type { DebugHistoryPage, DebugHistoryReadResult, DebugHistoryRecord, DebugHistorySummary } from "@apicc/core";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import OnlineProjectAssets from "../../../src/renderer/src/components/online/OnlineProjectAssets.vue";
import type { ApiLocator } from "../../../src/shared/locations.js";
import type { OnlineExecutionContext, OnlineExecutionInput } from "../../../src/shared/online/execution.js";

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
async function fixture() {
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!, collection = project.collections[0]!, first = collection.apis[0]!;
  first.contract.request.auth = { kind: "none" };
  const second = structuredClone(first); second.contract.id = crypto.randomUUID(); second.contract.metadata.name = "Other API"; collection.apis.push(second);
  const locator = (id = first.contract.id): ApiLocator => ({ workspaceId: "11", groupId: "22", projectId: project.id, collectionId: collection.id, folderIds: [], apiId: id });
  const path = (id = first.contract.id) => `33/collections/${collection.id}/apis/${id}/api.yaml`;
  const view = { project, problems: [], assets: { ...context.scope, format: "contract-files-v1" as const, contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [first, second].map(asset => ({ path: path(asset.contract.id).slice(3), content: "", size: 0, hash: "a".repeat(64), version: "1" })) } };
  const records = new Map<string, DebugHistoryRecord>(), calls: OnlineExecutionInput[] = [];
  let list: (input: Extract<OnlineExecutionInput, { operation: "debugHistoryList" }>) => DebugHistoryPage | Promise<DebugHistoryPage> = input => ({ items: [...records.values()].filter(item => item.formatVersion === 1 ? item.result.locator?.apiId === input.locator.apiId : item.result.source.sourceKind === "asset" && item.result.source.locator.apiId === input.locator.apiId).map(item => summary(item, input.locator)), diagnostics: [] });
  let get: (input: Extract<OnlineExecutionInput, { operation: "debugHistoryGet" }>) => DebugHistoryReadResult | Promise<DebugHistoryReadResult> = input => ({ record: records.get(input.historyId) ?? null, diagnostics: [] });
  const api = createMemoryApi(); api.onlineExecution = async input => { calls.push(input); if (input.operation === "assets") return view; if (input.operation === "list") return []; if (input.operation === "debugHistoryList") return list(input); if (input.operation === "debugHistoryGet") return get(input); throw Error("No request execution is permitted in this history fixture"); };
  const online = createOnlineStore({ api }); online.activeWorkspaceId = "11"; online.sessions["11"] = { workspace: { id: "11", name: "History workspace", myRole: "EDITOR" }, projects: [{ id: "33", name: project.name, myRole: "EDITOR" }], tree: null, buffers: {}, activeEditorPath: null };
  online.execution.activate(context); online.execution.setVisible(true); online.execution.acceptDirectoryView(context, view);
  const adapter = createOnlineProjectAdapter(online.execution, api, () => false, () => true), { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  let wrapper: VueWrapper | undefined;
  async function build() { wrapper?.unmount(); wrapper = mount(OnlineProjectAssets, { attachTo: document.body, props: { online, adapter, localProjects: [] }, global: { plugins: [i18n] } }); await online.selectNode("api", path()); await flushPromises(); return wrapper; }
  const open = async () => { await wrapper!.get('[data-testid="online-debug-history"]').trigger("click"); await flushPromises(); };
  const choose = async (runId: string) => { await new DOMWrapper(document.body).get(`.debug-history-list button[data-run-id="${runId}"]`).trigger("click"); await flushPromises(); };
  await build();
  return { online, adapter, records, calls, locator, path, second, build, open, choose, wrapper: () => wrapper!, setList: (next: typeof list) => { list = next; }, setGet: (next: typeof get) => { get = next; }, clean: () => { wrapper?.unmount(); adapter.stop(); online.execution.setVisible(false); } };
}

describe("saved online API debug history", () => {
  it.each([[2, 200], [1, 503]] as const)("rebuilds the component and displays v%s saved HTTP %s response and request details without execution", async (version, status) => {
    const f = await fixture();
    try {
      const saved = record(version, status, f.locator(), `persisted-${status}-body`); f.records.set(saved.historyId, saved);
      await f.build(); expect(f.online.execution.submissions).toHaveLength(0);
      await f.open(); await f.choose(saved.result.runId);
      const response = f.wrapper().get('[data-testid="online-debug-response"]');
      expect(response.get('[data-testid="response-status"]').text()).toBe(`HTTP ${status}`);
      expect(response.get('[data-testid="response-body"]').text()).toBe(`persisted-${status}-body`);
      await response.get('[data-testid="response-tab-request"]').trigger("click"); await flushPromises();
      expect(response.get('[data-testid="response-request-summary"]').text()).toBe("POST https://orders.test/api"); expect(response.get('[data-testid="response-request-body"]').text()).toBe("saved-request-body");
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
      const rows = Array.from(document.body.querySelectorAll('.debug-history-list button'));
      expect(rows.map(row => row.getAttribute("data-run-id"))).toEqual([second.result.runId]);
    } finally { f.clean(); }
  });
});
