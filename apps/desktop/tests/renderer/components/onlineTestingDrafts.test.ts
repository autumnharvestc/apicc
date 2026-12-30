// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { ContractProjectSchema, ContractWorkspaceSchema } from "@apitern/core/schema";
import type { DatasetAsset, SuiteAsset } from "@apitern/core";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createOnlineStore } from "../../../src/renderer/src/stores/online.js";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import DatasetPanel from "../../../src/renderer/src/components/DatasetPanel.vue";
import SuitePanel from "../../../src/renderer/src/components/SuitePanel.vue";
import CasePanel from "../../../src/renderer/src/components/CasePanel.vue";

enableAutoUnmount(afterEach);
const dispose: (() => void)[] = [];
afterEach(() => { for (const stop of dispose.splice(0)) stop(); vi.restoreAllMocks(); });

async function fixture(kind: "dataset" | "suite") {
  const api = createMemoryApi();
  const { execution } = createOnlineStore({ api, storage: localStorage });
  const context = { serverId: "https://team.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
  let project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const dataset: DatasetAsset = { formatVersion: 1, id: crypto.randomUUID(), name: "Orders", columns: ["value"], rows: [{ value: "alpha" }, { value: "beta" }] };
  const entries = ["first", "second"].map(workflowId => ({ kind: "workflow" as const, id: crypto.randomUUID(), workflowId }));
  const suite: SuiteAsset = { formatVersion: 1, id: crypto.randomUUID(), name: "Orders", tags: [], reporters: ["html"], failFast: false, selection: { kind: "explicit", entries } };
  project.datasets = [dataset]; project.suites = [suite];
  const id = kind === "dataset" ? dataset.id : suite.id;
  let version = 2, denied = false;
  const view = () => ({ assets: { ...context.scope, format: "contract-files-v1" as const, contractProjectId: project.id, version: String(version), manifestHash: "a".repeat(64), files: [] }, project: structuredClone(project), problems: [] });
  const writes: string[] = [];
  vi.spyOn(api, "onlineExecution").mockImplementation(async input => {
    if (denied) throw new Error("forbidden");
    if (input.operation === "saveProject") {
      if (input.expectedVersion !== String(version)) throw new Error("version_conflict");
      writes.push(input.expectedVersion);
      project = ContractProjectSchema.parse(input.project);
      version++;
    }
    return view();
  });
  const readOnly = ref(false);
  execution.activate(context);
  execution.setVisible(true);
  execution.acceptDirectoryView(context, view());
  const adapter = createOnlineProjectAdapter(execution, api, () => readOnly.value, () => false);
  const testing = adapter.testing;
  dispose.push(() => { adapter.stop(); execution.setVisible(false); });
  await flushPromises();
  expect(await testing.select(kind, id)).toBe(true);
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const panel = kind === "dataset" ? mount(DatasetPanel, { props: { testing }, global: { plugins: [i18n] } })
    : mount(SuitePanel, { props: { testing }, global: { plugins: [i18n] } });
  async function apply() {
    expect(await execution.checkForUpdates()).toBe(true);
    execution.openUpdatePreview();
    expect(execution.applyUpdatePreview()).toBe(true);
    await flushPromises();
  }
  return { testing, panel, adapter, execution, readOnly, context, id, writes, apply, i18n, view,
    peer(edit: (latest: typeof project) => void) { edit(project); version++; },
    deny(value: boolean) { denied = value; } };
}

describe.each(["dataset", "suite"] as const)("online %s draft", kind => {
  const list = kind === "dataset" ? "datasets" : "suites";
  const saveSelector = '[data-testid="' + kind + '-save"]';
  it("rejects an unapplied version without losing an independent edit and accepts an unrelated update", async () => {
    const { testing, peer, writes, apply, view, panel, i18n } = await fixture(kind);
    i18n.global.locale.value = "en";
    testing[kind]!.name = "My draft";
    peer(latest => { latest[list]![0]!.description = "Peer edit"; });
    await flushPromises();
    await panel.get(saveSelector).trigger("click"); await flushPromises();
    expect(panel.text()).toContain("Nothing was saved");
    expect(writes).toEqual([]);
    await apply();
    expect(testing[kind]).toMatchObject({ name: "My draft", description: "Peer edit" });
    peer(latest => { latest.name = "Unrelated change"; });
    await apply();
    await testing.save();
    expect(view().project.name).toBe("Unrelated change");
    expect(view().project[list]![0]).toMatchObject({ name: "My draft", description: "Peer edit" });
    expect(writes).toEqual(["4"]);
  });
  it("merges a local rename and a peer cell or order change before saving once", async () => {
    const { testing, writes, apply, view, peer } = await fixture(kind);
    testing[kind]!.name = "My name";
    peer(latest => {
      if (kind === "dataset") latest.datasets![0]!.rows[1]!.value = "Peer";
      else {
        const selection = latest.suites![0]!.selection;
        if (selection.kind === "explicit") selection.entries.reverse();
      }
    });
    const expected = { ...view().project[list]![0], name: "My name" };
    await apply();
    expect(testing[kind]).toEqual(expected);
    expect(testing.dirty).toBe(true);
    await Promise.all([testing.save(), testing.save()]);
    expect(writes).toEqual(["3"]);
    expect(view().project[list]).toEqual([expected]);
    expect(testing.dirty).toBe(false);
  });
  it("keeps the direct-save version guard and requires a fresh decision for overlapping fields", async () => {
    const { testing, writes, apply, view, peer, panel } = await fixture(kind);
    testing[kind]!.name = "Mine";
    peer(latest => { latest[list]![0]!.name = "Theirs"; latest[list]![0]!.description = "Peer note"; });
    await flushPromises();
    await panel.get(saveSelector).trigger("click"); await flushPromises();
    expect(panel.text()).toContain("未保存");
    expect(panel.text()).toContain("应用更新");
    expect(panel.text()).not.toContain("再导出");
    expect(testing[kind]?.name).toBe("Mine");
    expect(writes).toEqual([]);
    await apply();
    expect(panel.get('[data-testid="testing-conflict"]').text()).toContain("名称");
    expect(panel.get(saveSelector).attributes("disabled")).toBeDefined();
    await expect(testing.save()).rejects.toThrow();
    const older = testing.onlineConflict!;
    peer(latest => { latest[list]![0]!.name = "Theirs again"; });
    await apply();
    expect(older.resolve({ name: "mine" })).toBe(false);
    expect(writes).toEqual([]);
    await panel.get('[data-testid="testing-use-mine"]').setValue(true);
    await panel.get('[data-testid="testing-resolve"]').trigger("click");
    expect(testing[kind]).toMatchObject({ name: "Mine", description: "Peer note" });
    expect(writes).toEqual([]);
    await panel.get(saveSelector).trigger("click"); await flushPromises();
    expect(writes).toEqual(["4"]);
    expect(view().project[list]![0]).toMatchObject({ name: "Mine", description: "Peer note" });
  });
  it("keeps a removed asset detached and restores input only as a new draft", async () => {
    const { testing, adapter, id, panel, writes, apply, view, peer } = await fixture(kind);
    testing[kind]!.name = "Recovered";
    if (kind === "dataset") { testing.importText = "unfinished import"; testing.invalidCells = { '[0,"value"]': "1e" }; }
    peer(latest => { latest[list] = []; });
    await apply();
    adapter.validatePosition(view().project);
    expect(testing[kind]).toBeNull();
    expect(await testing.select(kind, id)).toBe(false);
    expect(testing.otherDrafts()).toHaveLength(1);
    expect(panel.get('[data-testid="testing-recover"]').text()).toContain("Recovered");
    await panel.get('[data-testid="testing-recover"]').trigger("click"); await flushPromises();
    expect(testing[kind]?.id).not.toBe(id);
    expect(testing[kind]?.name).toBe("Recovered");
    expect(testing.creating).toBe(true);
    expect(panel.get(saveSelector).text()).toContain("另存为新");
    if (kind === "dataset") {
      expect(testing.importText).toBe("unfinished import");
      expect(testing.invalidCells).toEqual({ '[0,"value"]': "1e" });
      testing.importText = ""; testing.invalidCells = {};
    }
    expect(writes).toEqual([]);
    await testing.save();
    expect(writes).toEqual(["3"]);
    expect(view().project[list]!.map(row => row.id)).toEqual([testing[kind]!.id]);
  });
  it("rejects stale bridge writes and allows confirmed disposal of a detached copy", async () => {
    const { testing, peer, apply, id, adapter, panel, writes } = await fixture(kind);
    testing[kind]!.name = "Temporary";
    const dataset = testing.dataset, suite = testing.suite;
    const original = testing.view!.context;
    await testing.select(kind, "");
    peer(latest => { latest[list] = []; });
    await apply();
    const current = testing.view!.context;
    for (const context of [original, current]) {
      const save = dataset
        ? adapter.bridge.saveDataset({ context, locator: { ...context.project, datasetId: id }, asset: dataset, create: false })
        : adapter.bridge.saveSuite({ context, locator: { ...context.project, suiteId: id }, asset: suite!, create: false });
      await expect(save).rejects.toThrow("version_conflict");
    }
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    await panel.get('[data-testid="testing-discard-removed"]').trigger("click");
    expect(testing.otherDrafts()).toHaveLength(1);
    await panel.get('[data-testid="testing-discard-removed"]').trigger("click");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(testing.otherDrafts()).toHaveLength(0);
    expect(writes).toEqual([]);
  });
  it("does not lose a parked draft on deletion or expose it to a different owner", async () => {
    const { testing, readOnly, id, execution, context, view, peer, writes } = await fixture(kind);
    testing[kind]!.name = "Kept";
    const stranger = { ...context, ownerId: "8" };
    execution.activate(stranger); execution.acceptDirectoryView(stranger, view()); await flushPromises();
    expect(testing.otherDrafts()).toEqual([]);
    expect(testing[kind]).toBeNull();
    peer(latest => { latest[list] = []; });
    readOnly.value = true;
    execution.activate(context); execution.acceptDirectoryView(context, view()); await flushPromises();
    expect(testing[kind]).toBeNull();
    expect(await testing.select(kind, id)).toBe(false);
    expect(testing.otherDrafts().map(row => row.asset.name)).toEqual(["Kept"]);
    expect(testing.readOnly).toBe(true);
    await expect(testing.save()).rejects.toThrow();
    expect(writes).toEqual([]);
  });
  it("hides input on loss of access, then retains it when the same member regains only read access", async () => {
    const { testing, execution, readOnly, writes, deny } = await fixture(kind);
    testing[kind]!.name = "Private draft";
    deny(true); expect(await execution.checkForUpdates()).toBe(false); await flushPromises();
    expect(testing.current).toBe(false);
    expect(testing[kind]).toBeNull();
    expect(testing.otherDrafts()).toEqual([]);
    await expect(testing.save()).rejects.toThrow();
    deny(false); readOnly.value = true;
    expect(await execution.checkForUpdates()).toBe(true); await flushPromises();
    expect(testing[kind]?.name).toBe("Private draft");
    expect(testing.readOnly).toBe(true);
    await expect(testing.save()).rejects.toThrow();
    expect(writes).toEqual([]);
  });
});

it("U-07 keeps online case JSON errors across remounts without submitting an older value", async () => {
  const { adapter, i18n, writes } = await fixture("dataset");
  const { editor, cases } = adapter;
  await editor.load(adapter.apiEntries().find(entry => entry.asset.cases.length)!.locator);
  const item = editor.api!.cases[0]!;
  cases.select(item.id, item.scope);
  item.assertions = [{ id: "check", target: "status", op: "eq", expected: "200" }];
  const open = () => mount(CasePanel, { props: { editor, cases, workbench:true }, global: { plugins:[i18n] } });
  const first = open();
  await first.get('[data-testid="assert-options"]').setValue("{");
  first.unmount();
  const second = open();
  expect(second.get('[data-testid="assert-options"]').element).toHaveProperty("value", "{");
  expect(second.get('[data-testid="case-save"]').attributes("disabled")).toBeDefined();
  await expect(cases.save()).rejects.toThrow("invalid-case-input");
  expect(writes).toEqual([]);
  await second.get('[data-testid="assert-reset-options"]').trigger("click");
  expect(second.get('[data-testid="case-save"]').attributes("disabled")).toBeUndefined();
});

it("explicitly chooses one table and preserves independent metadata", async () => {
  const { testing, panel, apply, view, peer, writes } = await fixture("dataset");
  testing.dataset!.description = "My note";
  testing.dataset!.rows[0]!.value = "Mine";
  testing.dataset!.rows[1]!.value = false;
  peer(latest => { latest.datasets![0]!.rows[0]!.value = "Latest"; });
  await apply();
  expect(panel.get('[data-testid="testing-conflict"]').text()).toContain("第 1 行 · value");
  await panel.get('[data-testid="testing-use-latest"]').setValue(true);
  await panel.get('[data-testid="testing-resolve"]').trigger("click");
  await testing.save();
  expect(view().project.datasets![0]).toMatchObject({ description: "My note", rows: [{ value: "Latest" }, { value: "beta" }] });
  expect(writes).toEqual(["3"]);
});

it.each(["reorder", "replace"])("never applies a cell to a different row after a same-size %s", async change => {
  const { testing, panel, apply, view, peer, writes } = await fixture("dataset");
  peer(latest => {
    const table = latest.datasets![0]!;
    table.columns.push("count");
    for (const row of table.rows) row.count = 1;
  });
  await apply();
  testing.dataset!.rows[0]!.count = 12;
  peer(latest => {
    const rows = latest.datasets![0]!.rows;
    if (change === "reorder") rows.reverse();
    else rows.splice(0, 1, { value: "new", count: 1 });
  });
  await apply();
  expect(panel.get('[data-testid="testing-conflict"]').text()).toContain("无法确认行身份");
  expect(panel.get('[data-testid="testing-resolve"]').attributes("disabled")).toBeDefined();
  await expect(testing.save()).rejects.toThrow();
  expect(writes).toEqual([]);
  expect(view().project.datasets![0]!.rows[0]!.count).toBe(1);
  expect(testing.dataset!.rows[0]).toEqual({ value: "alpha", count: 12 });
});
