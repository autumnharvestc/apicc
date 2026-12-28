// @vitest-environment jsdom
import { mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount } from "@vue/test-utils";
import { computed } from "vue";
import { useLaunchMessages } from "../../../src/renderer/src/execution/launchMessages.js";
import { evidenceRowKey } from "../../../src/renderer/src/execution/evidenceRows.js";
import { newWorkbenchPosition, workbenchPositionKey } from "../../../src/renderer/src/stores/workbenchPosition.js";
import { useDebugStore } from "../../../src/renderer/src/stores/debug.js";
import { createRequestTabsStore } from "../../../src/renderer/src/stores/requestTabs.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createTestingStore } from "../../../src/renderer/src/stores/testing.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { contractAssetFixture } from "../helpers/contract-assets.js";
import DatasetPanel from "../../../src/renderer/src/components/DatasetPanel.vue";
import CaseRequestFields from "../../../src/renderer/src/components/CaseRequestFields.vue";
import SuitePanel from "../../../src/renderer/src/components/SuitePanel.vue";
import TestView from "../../../src/renderer/src/components/TestView.vue";
import LocalRunLaunch from "../../../src/renderer/src/components/LocalRunLaunch.vue";
import { localLaunchProps } from "../../helpers/localLaunchProps.js";
import { useRunStore } from "../../../src/renderer/src/stores/run.js";
import TestSidebar from "../../../src/renderer/src/components/TestSidebar.vue";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
enableAutoUnmount(afterEach);

it.each([0, 1, 2])("renders independent launch and suite count labels in both locales for %i", async count => {
  const { i18n } = createI18nInstance();
  const panel = mount({
    setup() {
      const launch = useLaunchMessages();
      return () => [
        ...(["cases", "apis", "entries", "nodes", "assertionCount"] as const).map(key => launch(key, { count })),
        i18n.global.t("quality.entries", count),
        i18n.global.t("quality.previewRounds", count),
        i18n.global.t("quality.plannedCases", count),
      ].join(" · ");
    },
  }, { global: { plugins: [i18n] } });
  const labels = (units: string[]) => units.map(unit => count + " " + unit).join(" · ");
  const limit = () => i18n.global.t("runImprovements.suiteSize", { n: count }, count);
  const preview = () => i18n.global.t("testing.scale", {
    entries: i18n.global.t("quality.entries", 1),
    rows: i18n.global.t("quality.previewRounds", 2),
    executions: i18n.global.t("quality.plannedCases", 2),
  });
  i18n.global.locale.value = "en";
  await flushPromises();
  expect(limit()).toBe(count === 1 ? "Up to 1 execution" : "Up to " + count + " executions");
  expect(preview()).toBe("1 entry, 2 rounds, 2 planned case executions");
  expect(panel.text()).toBe(labels(count === 1
    ? ["case", "API", "suite entry", "workflow node", "assertion", "entry", "round", "planned case execution"]
    : ["cases", "APIs", "suite entries", "workflow nodes", "assertions", "entries", "rounds", "planned case executions"]));
  i18n.global.locale.value = "zh-CN";
  await flushPromises();
  expect(limit()).toBe("预计最多执行 " + count + " 次");
  expect(preview()).toBe("1 个条目，2 轮，预计 2 次用例执行");
  expect(panel.text()).toBe(labels(["个用例", "个接口", "个套件条目", "个工作流节点", "条断言", "个条目", "轮", "次用例执行"]));
});

/** testingCenter() 每次调用都在临时目录建真实工作区夹具：用例结束后删除（只删临时目录内的路径）。 */
const testingCenterRoots: string[] = [];
afterEach(() => {
  for (const root of testingCenterRoots.splice(0)) {
    if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unsafe fixture cleanup");
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
});

async function testingCenter(stressClient?: NonNullable<Parameters<typeof createMemoryApi>[0]>["stressClient"]) {
  const root = mkdtempSync(join(tmpdir(), "apicc-testing-center-"));
  testingCenterRoots.push(root);
  const api = createMemoryApi({ root, stressClient });
  const fixture = await contractAssetFixture(api, root);
  const confirmDiscard = vi.fn(() => true);
  const store = createTestingStore(api, { confirmDiscard });
  await store.activate(root, fixture.projectLocator);
  const { i18n } = createI18nInstance();
  return { ...fixture, store, confirmDiscard, i18n, mountDataset: () => mount(DatasetPanel, { props: { testing: store }, global: { plugins: [i18n] } }), mountSuite: () => mount(SuitePanel, { props: { testing: store }, global: { plugins: [i18n] } }) };
}
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
describe("current project testing center", () => {
  it("RA-25 inflects row and column counts independently and restores focus after Escape", async () => {
    const { store, i18n } = await testingCenter();
    await store.newDataset('Long dataset name '.repeat(6));
    i18n.global.locale.value = 'en';
    const panel = mount(DatasetPanel, { attachTo:document.body,props:{ testing:store },global:{plugins:[i18n]} });
    try {
      for (const [n,m,expected] of [[0,0,'0 rows · 0 columns'],[1,2,'1 row · 2 columns'],[2,1,'2 rows · 1 column']] as const) {
        store.dataset!.columns = Array.from({length:m},(_,i)=>'key'+i);
        store.dataset!.rows = Array.from({length:n},()=>({}));
        await flushPromises();
        expect(panel.get('.region-count').text()).toBe(expected);
      }
      const trigger=panel.get('[data-testid=dataset-rename]');
      await trigger.trigger('click');await flushPromises();
      const input=panel.get('[data-testid=dataset-column-name]');
      expect(document.activeElement).toBe(input.element);
      await input.trigger('keydown',{key:'Escape'});await flushPromises();
      expect(document.activeElement).toBe(trigger.element);
      i18n.global.locale.value='zh-CN';await flushPromises();
      expect(panel.get('.region-count').text()).toBe('2 行 · 1 列');
    } finally { panel.unmount(); }
  });
  it.each(['dataset', 'suite'] as const)('audit repair requires explicit deletion confirmation and preserves a cancelled %s draft', async kind => {
    const { store, api } = await testingCenter();
    if (kind === 'dataset') await store.newDataset('Delete candidate'); else await store.newSuite('Delete candidate');
    await store.save(); store[kind]!.name = 'Unfinished changes';
    const remove = vi.spyOn(api, 'deleteTestingAsset');
    const refuse = vi.fn(() => false);
    await store.remove(refuse);
    expect(refuse).toHaveBeenCalledWith('Unfinished changes');
    expect(remove).not.toHaveBeenCalled(); expect(store[kind]!.name).toBe('Unfinished changes'); expect(store.dirty).toBe(true);
    await store.remove(() => true);
    expect(remove).toHaveBeenCalledOnce(); expect(store[kind]).toBeNull();
  });
  it('audit repair accepts only the newest import preview and invalidates a candidate after table edits', async () => {
    const {store, api} = await testingCenter();
    await store.newDataset('Import ownership');
    const first = deferred<{columns:string[];rows:Array<Record<string,number>>}>();
    const next = {columns:['value'],rows:[{value:2}]};
    vi.spyOn(api,'importDataset').mockImplementationOnce(() => first.promise).mockResolvedValueOnce(next);
    const old = store.previewImport('json','[{"value":1}]');
    await store.previewImport('json','[{"value":2}]');
    first.resolve({columns:['value'],rows:[{value:1}]}); await old;
    expect(store.importPreview).toEqual(next);
    store.dataset!.rows.push({value:9});
    store.applyImport();
    expect(store.dataset!.rows).toEqual([{value:9}]);
    expect(store.importPreview).toBeNull();
  });
  it.each(["json", "csv"] as const)("keeps a pending %s import on collapse until explicitly cancelled", async format => {
    const { store, mountDataset } = await testingCenter();
    await store.newDataset("Fold");
    const panel = mountDataset(), details = panel.get("details.exchange");
    const source = format === "csv" ? "name\nalpha" : '[{"name":["alpha"]}]';
    await panel.get(".exchange select").setValue(format);
    await panel.get('[data-testid="dataset-import-content"]').setValue(source);
    await panel.get('[data-testid="dataset-import-preview"]').trigger("click");
    await flushPromises();
    const preview = store.importPreview;
    expect(preview?.rows).toHaveLength(1);
    for (const open of [true, false, true]) {
      (details.element as HTMLDetailsElement).open = open;
      await details.trigger("toggle");
      expect(store.importText).toBe(source);
      expect(store.importPreview).toEqual(preview);
      expect(store.dataset!.rows).toEqual([]);
      expect(store.dirty).toBe(true);
    }
    await panel.get('[data-testid="dataset-import-cancel"]').trigger("click");
    expect(store.importText).toBe("");
    expect(store.importPreview).toBeNull();
  });
  it('audit repair invalidates import preview and its in-flight response when the source text changes', async () => {
    const {store, api, mountDataset} = await testingCenter();
    await store.newDataset('Import source');
    const panel = mountDataset(); const input=panel.get('[data-testid="dataset-import-content"]');
    await input.setValue('[{"value":1}]');
    await panel.get('[data-testid="dataset-import-preview"]').trigger('click'); await flushPromises();
    expect(panel.find('[data-testid="dataset-import-apply"]').exists()).toBe(true);
    await input.setValue('[{"value":2}]');
    expect(panel.find('[data-testid="dataset-import-apply"]').exists()).toBe(false);
    const pending=deferred<{columns:string[];rows:Array<Record<string,number>>}>();
    vi.spyOn(api,'importDataset').mockReturnValueOnce(pending.promise);
    await panel.get('[data-testid="dataset-import-preview"]').trigger('click');
    await input.setValue('[{"value":3}]');
    pending.resolve({columns:['value'],rows:[{value:2}]}); await flushPromises();
    expect(panel.find('[data-testid="dataset-import-apply"]').exists()).toBe(false);
    expect(store.dataset!.rows).toEqual([]);
  });
  it('audit repair refuses applying an import after manual or unfinished cell edits', async () => {
    const {store} = await testingCenter();
    await store.newDataset('Edited import');
    await store.previewImport('json','[{"value":1}]');
    store.dataset!.rows.push({value:9}); store.applyImport();
    expect(store.dataset!.rows).toEqual([{value:9}]);
    expect(store.importPreview).toBeNull();
    await store.previewImport('json','[{"value":2}]');
    store.invalidCells['[0,"value"]']='unfinished'; store.applyImport();
    expect(store.invalidCells).toEqual({'[0,"value"]':'unfinished'});
    expect(store.dataset!.rows).toEqual([{value:9}]);
  });
  it('audit repair keeps the latest import error when an obsolete preview finishes', async () => {
    const {store,api,mountDataset}=await testingCenter(); await store.newDataset('Import errors');
    const panel=mountDataset(), pending=deferred<{columns:string[];rows:Array<Record<string,number>>}>();
    vi.spyOn(api,'importDataset').mockReturnValueOnce(pending.promise).mockRejectedValueOnce(Error('latest-import-invalid'));
    await panel.get('[data-testid="dataset-import-content"]').setValue('first');
    await panel.get('[data-testid="dataset-import-preview"]').trigger('click');
    await panel.get('[data-testid="dataset-import-content"]').setValue('second');
    await panel.get('[data-testid="dataset-import-preview"]').trigger('click'); await flushPromises();
    expect(panel.get('[role="alert"]').text()).toContain('latest-import-invalid');
    pending.resolve({columns:['value'],rows:[{value:1}]});await flushPromises();
    expect(panel.get('[role="alert"]').text()).toContain('latest-import-invalid');
  });
  it('audit repair parks editable dataset values but discards import authorization across project activation', async () => {
    const {store,root,projectLocator}=await testingCenter();await store.newDataset('Parked import');
    store.dataset!.rows=[{value:9}];
    await store.previewImport('json','[{"value":1}]');expect(store.importPreview).not.toBeNull();
    await store.activate('',null,false,true);
    await store.activate(root,projectLocator,false,true);
    expect(store.dataset!.rows).toEqual([{value:9}]);
    expect(store.importPreview).toBeNull();
    store.applyImport(); expect(store.dataset!.rows).toEqual([{value:9}]);
  });
  it.each(["dataset", "suite"] as const)("keeps %s writes bound to the accepted selection, including an explicit clear", async kind => {
    const { store, confirmDiscard, api, root, projectLocator, i18n, mountDataset, mountSuite } = await testingCenter();
    const create = () => kind === "dataset" ? store.newDataset("订单") : store.newSuite("订单");
    await create(); await store.save(); const a = store[kind]!.id;
    await create(); await store.save(); const b = store[kind]!.id;
    const save = vi.spyOn(api, kind === "dataset" ? "saveDataset" : "saveSuite");
    const remove = vi.spyOn(api, "deleteTestingAsset"), run = vi.spyOn(api, "runSuite");
    const workspace = useWorkspaceStore(api); await workspace.open(root);
    const sidebar = mount(TestSidebar, { props: { pane: kind === "dataset" ? "datasets" : "suites", workspace,
      activeProjectLocator: projectLocator, activeApiLocator: null, scenarios: [], testing: store, reportError: (error: unknown) => { throw error; } }, global: { plugins: [i18n] } });
    const panel = kind === "dataset" ? mountDataset() : mountSuite();
    const entry = (id: string) => sidebar.get(`[data-asset-id="${id}"]`);
    const click = async (id: string) => { await entry(id).trigger("click"); await flushPromises(); };
    await click(a); store[kind]!.name = "草稿 A";
    expect(await store.select(kind, "missing")).toBe(false);
    expect(confirmDiscard).not.toHaveBeenCalled();
    confirmDiscard.mockReturnValue(false);
    await click(b); await click(a);
    expect(entry(a).attributes("aria-current")).toBe("true");
    expect(entry(b).attributes("aria-current")).toBeUndefined();
    expect((panel.get(".form-card input").element as HTMLInputElement).value).toBe("草稿 A");
    expect(store[kind]).toMatchObject({ id: a, name: "草稿 A" });
    confirmDiscard.mockReturnValue(true);
    await click(b);
    expect(entry(b).attributes("aria-current")).toBe("true");
    expect(store[kind]).toMatchObject({ id: b, name: "订单" });
    store[kind]!.name = "已保存 B"; await store.save();
    expect(save.mock.calls.map(([input]) => input.asset.id)).toEqual([b]);
    await click(b);
    expect(entry(b).attributes("aria-current")).toBe("true");
    expect(store[kind]?.id).toBe(b);
    expect(await store.select(kind,"")).toBe(true);await flushPromises();
    expect(sidebar.find('[data-asset-id][aria-current]').exists()).toBe(false);
    expect(panel.find(`[data-testid="${kind}-save"]`).exists()).toBe(false);
    expect(store[kind]).toBeNull();
    await store.save(); await store.remove(() => true);
    if (kind === "suite") await expect(store.run()).rejects.toThrow();
    expect(save).toHaveBeenCalledTimes(1); expect(remove).not.toHaveBeenCalled(); expect(run).not.toHaveBeenCalled();
    await store.select(kind, b); await store.remove(() => true);
    expect(remove.mock.calls.map(([input]) => input.target.locator)).toEqual([expect.objectContaining({ [kind + "Id"]: b })]);
  });
  it("parks a dirty dataset in its own project and drops an inaccessible selection from the list", async () => {
    const { store, projectLocator, root, confirmDiscard } = await testingCenter();
    await store.newDataset("Orders"); await store.save();
    const id = store.dataset!.id;
    store.dataset!.name = "Unfinished orders";
    await store.activate("", null, false, true);
    expect(store.hasDraft(root, projectLocator)).toBe(true);
    expect(store.dataset).toBeNull();
    await store.activate(root, projectLocator, false, true);
    expect(store.dataset?.name).toBe("Unfinished orders");
    expect(store.dirty).toBe(true);
    expect(confirmDiscard).not.toHaveBeenCalled();
    store.validateSelection({ datasets: [], suites: [] });
    expect(store.dataset).toBeNull();
    expect(store.view?.datasets.some(row => row.id === id)).toBe(false);
    expect(await store.select("dataset", id)).toBe(false);
    expect(store.error).toBe("workbenchPosition.unavailable");
  });
  it("P3c treats inherited property names as missing cells in real JSON imports", async () => {
    const { store, mountDataset, i18n } = await testingCenter(); i18n.global.locale.value = 'en';
    await store.newDataset('prototype columns');
    const source = '[{"toString":0,"constructor":false},{}]';
    await store.previewImport('json', source);
    const panel = mountDataset();
    expect(panel.get('[data-testid="dataset-import-table"]').findAll('tbody tr').map(row => row.findAll('td').map(cell => cell.text()))).toEqual([['0','false'],['Missing','Missing']]);
    await panel.get('[data-testid="dataset-import-apply"]').trigger('click');
    expect(store.dataset!.rows).toEqual(JSON.parse(source));
    expect(panel.get('input[aria-label="Row 2 · toString"]').element).toHaveProperty('value','');
    expect(panel.get('input[aria-label="Row 2 · constructor"]').element).toHaveProperty('value','');
    await store.save(); await store.refresh();
    expect(await store.exportDataset("csv")).toBe('"toString","constructor"\r\n"0","false"\r\n"",""');
    expect(JSON.parse((await store.exportDataset("json"))!)).toEqual(JSON.parse(source));
  });
  it("retains invalid cells and two unsaved resources across navigation without writing", async () => {
    const { api, root, projectLocator } = await testingCenter();
    const store = createTestingStore(api, { retainDrafts:true, confirmDiscard:() => false });
    await store.activate(root,projectLocator);
    await store.newDataset("A");
    const a = store.dataset!.id;
    store.invalidCells = { "0:amount":"-" }; store.pendingDatasetColumns = "";
    expect(await store.leave()).toBe(true);
    await store.newSuite("B");
    const b = store.suite!.id;
    expect(store.invalidCells).toEqual({});
    expect(await store.select("dataset", a)).toBe(true);
    expect(store.invalidCells).toEqual({ "0:amount":"-" });
    expect(store.pendingDatasetColumns).toBe("");
    expect(await store.select("suite", b)).toBe(true);
    expect(store.suite?.name).toBe("B");
    expect(store.view?.datasets.some(row => row.id === a)).toBe(false);
    await store.evict(root,projectLocator);
    expect(store.hasDraft(root,projectLocator)).toBe(false);
  });

  it("edits text and numbers without losing an invalid cell draft, empty string, null or missing keys", async () => {
    const { store, root, projectLocator, mountDataset, i18n, api } = await testingCenter();
    i18n.global.locale.value = "en";
    await store.newDataset("Orders");
    Object.assign(store.dataset!, { columns: ["id", "amount", "optional"], rows: [{ id: "001", amount: 12, optional: null }, { id: "", amount: 0 }] });
    await store.save();
    const panel = mountDataset();
    const field = (column: string) => panel.get(`input[aria-label="Row 1 · ${column}"]`);
    expect((field("id").element as HTMLInputElement).value).toBe("001");
    await field("id").setValue("099"); await field("amount").setValue("oops");
    expect(panel.get('[role="alert"]').text()).toContain("Row 1, amount");
    await field("id").setValue("000"); expect(panel.get('[data-testid="dataset-save"]').attributes("disabled")).toBeDefined();
    await store.activate("", null, false, true); await store.activate(root, projectLocator, false, true);
    await flushPromises();
    expect((field("amount").element as HTMLInputElement).value).toBe("oops");
    await panel.get('select[aria-label="Type for row 1 · amount"]').setValue("string");
    expect(store.dataset!.rows[0]!.amount).toBe("oops");
    await panel.get('select[aria-label="Type for row 1 · amount"]').setValue("number");
    await field("amount").setValue("0"); await store.save();
    const receipt = await api.listTestingAssets({root, project:projectLocator});
    expect(receipt.datasets.find(item => item.id === store.dataset!.id)!.rows).toEqual([{ id:"000", amount:0, optional:null }, { id:"", amount:0 }]);
  });
  it("P3c renders typed import cells without losing missing, null, false, zero or business JSON", async () => {
    const { store, mountDataset, i18n } = await testingCenter();
    await store.newDataset("typed");
    const source = [{ value: 0, extra: null }, { value: false }, { value: "", extra: { label: "passed" } }];
    await store.previewImport("json", JSON.stringify(source));
    const panel = mountDataset();
    for (const locale of ["zh-CN", "en"] as const) {
      i18n.global.locale.value = locale; await flushPromises();
      const table = panel.get('[data-testid="dataset-import-table"]');
      expect(table.findAll('tbody tr').map(row => row.findAll('td').map(cell => cell.find('summary').exists() ? cell.get('summary').text() : cell.text()))).toEqual([
        ['0', 'null'], ['false', locale === 'zh-CN' ? '缺字段' : 'Missing'], ['""', locale === 'zh-CN' ? '对象 · 1 个字段' : 'Object · 1 field'],
      ]);
      expect((table.get('details').element as HTMLDetailsElement).open).toBe(false);
      expect(table.get('details code').text()).toEqual('{"label":"passed"}');
      expect(store.dataset!.rows).toEqual([]);
    }
    await panel.get('[data-testid="dataset-import-apply"]').trigger('click');
    expect(store.dataset!.rows).toEqual(source);
  });
  it("U-09 discloses the import limit before replacing or appending and validates rows past the preview", async () => {
    const { store, mountDataset, i18n } = await testingCenter();
    await store.newDataset("original");
    store.dataset!.columns = ["value"]; store.dataset!.rows = [{value: -1}];
    i18n.global.locale.value = "zh-CN";
    const panel = mountDataset();
    const load = async (rows: unknown[]) => {
      await panel.get('[data-testid="dataset-import-content"]').setValue(JSON.stringify(rows));
      await panel.get('[data-testid="dataset-import-preview"]').trigger("click");
      await flushPromises();
    };
    const rows = Array.from({length:100}, (_, value) => ({value}));
    await load(rows);
    expect(panel.find('[data-testid="dataset-import-limit"]').exists()).toBe(false);
    await load([...rows, {value:100}]);
    expect(panel.get('[data-testid="dataset-import-limit"]').text()).toContain("仅预览前 100 行");
    expect(panel.get('[data-testid="dataset-import-limit"]').text()).toContain("替换");
    expect(panel.get('[data-testid="dataset-import-table"]').findAll("tbody tr")).toHaveLength(100);
    await panel.get('[data-testid="dataset-import-cancel"]').trigger("click");
    expect(store.dataset!.rows).toEqual([{value:-1}]);
    await load([...rows, null]);
    expect(panel.get(".exchange [role=alert]").text()).toContain("101");
    expect(panel.find('[data-testid="dataset-import-apply"]').exists()).toBe(false);
    await load([...rows, {value:100}]);
    await panel.get('[data-testid="dataset-import-mode"]').setValue("append");
    expect(panel.get('[data-testid="dataset-import-limit"]').text()).toContain("追加全部 101 行");
    i18n.global.locale.value = "en"; await flushPromises();
    expect(panel.get('[data-testid="dataset-import-limit"]').text()).toContain("append all 101 rows");
    await panel.get('[data-testid="dataset-import-apply"]').trigger("click");
    expect(store.dataset!.rows).toHaveLength(102);
    expect(store.dataset!.rows.at(-1)).toEqual({value:100});
  });

  it("P3c names page and row controls and deletes only the chosen second-page row", async () => {
    const { store, mountDataset, i18n } = await testingCenter(); i18n.global.locale.value = 'en';
    await store.newDataset('pages'); store.dataset!.columns = ['value']; store.dataset!.rows = Array.from({length: 101}, (_, value) => ({value}));
    const panel = mountDataset();
    await panel.get('button[aria-label="Next page"]').trigger('click');
    expect(panel.get('input[aria-label="Row 101 · value"]').element).toHaveProperty('value', '100');
    await panel.get('button[aria-label="Delete row 101"]').trigger('click');
    expect(store.dataset!.rows).toHaveLength(100); expect(store.dataset!.rows[99]).toEqual({value:99});
    expect(panel.find('button[aria-label="Delete row 101"]').exists()).toBe(false);
    store.view!.readOnly = true; await flushPromises();
    expect(panel.get('button[aria-label="Delete row 1"]').attributes('disabled')).toBeDefined();
  });
  it.each(["test", "launch"])("RA-13 local %s checks resolved suite members, including the first run without a preview", async entry => {
    const sent: string[] = [];
    const { store, api, root, apiLocator, projectLocator, i18n } = await testingCenter({
      name: "saved-suite", canHandle: () => true, close: async () => {},
      execute: async request => {
        sent.push(new URL(request.url).pathname);
        return { status: 200, headers: {}, bodyText: "", timeMs: 1 };
      },
    });
    const detail = await api.apiGet(apiLocator);
    const selected = detail.api.cases[0]!;
    selected.requestOverride = { ...detail.api.contract.request, path: "/saved-case" };
    await api.apiSave(apiLocator, detail.api, detail.sourceApiRevision);
    await store.refresh();
    await store.newSuite("Saved query");
    store.suite!.selection = { kind: "query" };
    await store.save();
    const workspace = useWorkspaceStore(api);
    await workspace.open(root);
    const launch = localLaunchProps(api, workspace, projectLocator);
    const { editor, cases } = launch;
    await editor.load(apiLocator);
    const key = editor.activeKey!;
    const owner = JSON.stringify([key, editor.sessions[key]!.generation]);
    const unit = JSON.stringify([owner, selected.id, selected.scope]);
    cases.overrideDrafts.set(unit, { text: "{", error: "invalid" });
    i18n.global.locale.value = "zh-CN";
    const locate = vi.fn();
    const global = { plugins: [i18n], provide: entry === "test" ? { openTestUsage: locate } : { openLaunchTarget: locate } };
    const panel = entry === "test"
      ? mount(TestView, { props: { editor, cases, testing: store, pane: "suites", reportError: vi.fn() }, global })
      : mount(LocalRunLaunch, { props: { ...launch, workspace, run: useRunStore(api), testing: store,
        selectedCollectionLocator: null, reportError: vi.fn() }, global });
    const start = vi.spyOn(api, "runSuite");
    if (entry === "launch") {
      await flushPromises();
      await panel.get('[data-testid="launch-kind"]').setValue("suite");
      await panel.get('[data-testid="launch-target"]').setValue(true);
    }
    const run = panel.get(entry === "test" ? '[data-testid="suite-run"]' : '[data-testid="run-btn"]');
    const consent = entry === "test" ? '[data-testid="suite-saved-only"]' : '[data-testid="launch-saved-only"]';
    if (entry === "test") await run.trigger("click");
    await vi.waitFor(() => expect(panel.find(consent).exists()).toBe(true));
    expect(run.attributes("disabled")).toBeDefined();
    await panel.get('[data-testid="suite-draft-target"]').trigger("click");
    expect(locate).toHaveBeenCalledWith("case", selected.id, { locator: apiLocator, caseId: selected.id, scope: selected.scope });
    await run.trigger("click");
    expect(start).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(await api.runsList()).toEqual([]);
    const choice = panel.get<HTMLInputElement>(consent);
    await choice.setValue(true);
    if (entry === "launch") {
      const preview = api.previewSuite.bind(api);
      vi.spyOn(api, "previewSuite").mockImplementationOnce(async input => {
        const result = await preview(input);
        cases.overrideDrafts.get(unit)!.text = "{{";
        return result;
      });
      await run.trigger("click");
    } else cases.overrideDrafts.get(unit)!.text = "{{";
    await vi.waitFor(() => expect(choice.element.checked).toBe(false));
    expect(start).not.toHaveBeenCalled();
    await choice.setValue(true);
    await Promise.all([run.trigger("click"), run.trigger("click")]);
    await vi.waitFor(() => expect(store.result?.archiveFile).toBeTruthy());
    expect(start).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(["/saved-case"]);
    expect(await api.runsList()).toHaveLength(1);
    expect((await api.apiGet(apiLocator)).api.cases[0]?.requestOverride?.path).toBe("/saved-case");
    expect(cases.overrideDrafts.get(unit)?.text).toBe("{{");
    expect(choice.element.checked).toBe(false);
    expect(run.attributes("disabled")).toBeDefined();
    cases.overrideDrafts.delete(unit);
    cases.overrideDrafts.set(JSON.stringify([owner, selected.id, "other-scope"]), { text: "{", error: "invalid" });
    await flushPromises();
    expect(panel.find(consent).exists()).toBe(false);
    expect(run.attributes("disabled")).toBeUndefined();
  });
  it.each([false, true])("U-01 binds a file-backed test preview to its exact data, options and owner (readonly=%s)", async readOnly => {
    const sent: string[] = [];
    const { store, api, root, apiLocator, mountSuite, i18n } = await testingCenter({
      name: "suite-file", canHandle: () => true, close: async () => {},
      execute: async request => {
        sent.push(new URL(request.url).pathname);
        return { status: 200, headers: {}, bodyText: "", timeMs: 1 };
      },
    });
    const file = join(root, "cases.csv");
    const rows = (values: string) => writeFileSync(file, "name\n" + values);
    const detail = await api.apiGet(apiLocator);
    detail.api.contract.request.path = "/{{name}}";
    detail.api.cases[0]!.dataDriver = { sourcePath: "cases.csv", format: "csv" };
    await api.apiSave(apiLocator, detail.api, detail.sourceApiRevision);
    await store.refresh();
    await store.newSuite("CSV");
    store.suite!.selection = { kind: "query" };
    await store.save();
    const definition = (await api.apiGet(apiLocator)).api;
    store.view!.readOnly = readOnly;
    i18n.global.locale.value = "zh-CN";
    const panel = mountSuite(), run = panel.get('[data-testid="suite-run"]');
    const preview = panel.get('[data-testid="suite-preview"]');
    rows("alpha");
    await preview.trigger("click");
    await vi.waitFor(() => expect(store.preview?.plannedExecutions).toBe(1));
    const before = store.preview!;
    const invoke = vi.spyOn(api, "runSuite");
    for (const values of ["alpha\nbeta", "beta\nalpha", "beta\ngamma"]) {
      const digest = store.preview!.dataDigest;
      rows(values);
      await run.trigger("click");
      await vi.waitFor(() => {
        expect(store.running).toBe(false);
        expect(store.preview?.plannedExecutions).toBe(2);
        expect(store.preview!.dataDigest).not.toBe(digest);
      });
      expect(panel.get('[role="alert"]').text()).toContain("请核对更新后的预览");
      expect(sent).toEqual([]);
      expect(await api.runsList()).toHaveLength(0);
    }
    expect(invoke.mock.calls[0]![0]).toMatchObject({ expectedDataDigest: before.dataDigest, expectedPreviewDigest: before.previewDigest });
    const input = invoke.mock.calls.at(-1)![0];
    const current = store.preview!;
    await expect(api.runSuite({ ...input, expectedDataDigest: current.dataDigest, expectedPreviewDigest: current.previewDigest,
      overrides: { ...input.overrides, allowDraft: true } })).rejects.toThrow("run-launch-preview-changed");
    await expect(api.runSuite({ ...input, expectedDataDigest: undefined, expectedPreviewDigest: undefined })).rejects.toThrow("run-launch-preview-required");
    unlinkSync(file);
    await run.trigger("click");
    await vi.waitFor(() => expect(panel.get('[role="alert"]').text()).toContain("无法读取"));
    expect(panel.text()).not.toContain("run-launch-");
    expect(store.preview).toBeNull();
    expect(sent).toEqual([]);
    expect(await api.runsList()).toHaveLength(0);
    rows("beta\nalpha");
    await preview.trigger("click");
    await vi.waitFor(() => expect(store.preview?.plannedExecutions).toBe(2));
    await Promise.all([run.trigger("click"), run.trigger("click")]);
    await vi.waitFor(() => expect(store.result?.archiveFile).toBeTruthy());
    expect(sent).toEqual(["/beta", "/alpha"]);
    expect((await api.apiGet(apiLocator)).api).toEqual(definition);
    expect(await api.runsList()).toMatchObject([{ file: store.result!.archiveFile, kind: "suite", total: 2 }]);
  });

  it.each([false, true])("U-06 cancels and reopens the preview with unchanged saved selection and no run (online=%s)", async online => {
    const { store, api, i18n } = await testingCenter();
    await store.newSuite("Preview");
    store.suite!.selection = {kind: "query"};
    await store.save(); await store.previewSuite();
    const plan = store.preview!.plan;
    store.invalidatePreview();
    const submit = vi.spyOn(api, "runSuite"), externalRun = vi.fn(async () => {});
    i18n.global.locale.value = "zh-CN";
    const panel = mount(SuitePanel, {
      props: {testing: store, ...(online ? { externalRun, externalPreview: () => ({
        ...plan, scale: { outerRows: 1, counts: plan.entries.map(() => 1), needsFile: false, needsFileRows: false, filePaths: [], plannedExecutions: plan.entries.length, sources: [] },
      }) } : {})},
      global: {plugins: [i18n]},
    });
    const selector = online ? '[data-testid="suite-online-preview"]' : '[data-testid="suite-preview-result"]';
    const before = JSON.stringify(store.suite);
    await panel.get('[data-testid="suite-preview"]').trigger("click"); await flushPromises();
    expect(panel.find(selector).exists()).toBe(true);
    const close = panel.get('[data-testid="suite-preview-cancel"]');
    expect(close.text()).toBe("取消预览");
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(panel.get(selector).text()).toContain("1 round,");
    expect(panel.get(selector).text()).toContain(plan.entries.length === 1 ? "1 entry," : plan.entries.length+" entries,");
    expect(panel.get(selector).text()).not.toMatch(/\b1 (?:entries|rounds|planned case executions)\b/);
    i18n.global.locale.value = "zh-CN";
    await flushPromises();
    await close.trigger("click");
    expect(panel.find(selector).exists()).toBe(false);
    expect(JSON.stringify(store.suite)).toBe(before);
    expect(store.dirty).toBe(false);
    await panel.get('[data-testid="suite-preview"]').trigger("click"); await flushPromises();
    expect(panel.find(selector).exists()).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    expect(externalRun).not.toHaveBeenCalled();
    expect(await api.runsList()).toHaveLength(0);
  });

  it("P3c presents suite preview facts and moves named entries without translating business names", async () => {
    const { store, mountSuite, i18n } = await testingCenter(); i18n.global.locale.value = 'en';
    await store.newSuite('ordered');
    const item = store.view!.cases[0]!;
    store.view!.workflows.push({id:'workflow', name:'passed', status:'draft'});
    store.suite!.selection = {kind:'explicit', entries:[{id:'case-entry',kind:'case',collectionId:item.locator.collectionId,folderIds:item.locator.folderIds,apiId:item.locator.apiId,caseId:item.caseId},{id:'workflow-entry',kind:'workflow',workflowId:'workflow'}]};
    const panel = mountSuite();
    expect(panel.get('.choices').text()).toContain('passed · Draft');
    await panel.get('button[aria-label="Move up: passed"]').trigger('click');
    expect(store.suite!.selection.entries.map(entry => entry.id)).toEqual(['workflow-entry','case-entry']);
    // Use the actual resolved preview for a valid persisted query suite.
    store.suite!.selection = {kind:'query'}; await store.save(); await store.previewSuite(); await flushPromises();
    const table = panel.get('[data-testid="suite-preview-table"]');
    expect(table.findAll('tbody tr')).toHaveLength(store.preview!.plan.entries.length);
    expect(table.get('tbody tr').text()).toContain('Case'); expect(table.text()).toContain(item.name); expect(table.text()).toContain('Base case');
    expect(table.get('tbody [title]').attributes('title')).toContain(item.locator.apiId);
    expect(table.get('tbody tr').findAll('td')[1]!.text()).toBe(String(store.preview!.entries[0]!.plannedExecutions));
    i18n.global.locale.value = 'zh-CN'; await flushPromises(); expect(table.text()).toContain('用例');
  });
  it.each([false, true])("keeps the suite verdict, row and cancellation handle separate from a rerun (cancel=%s)", async cancel => {
    const { store, api, mountSuite, i18n } = await testingCenter();
    i18n.global.locale.value = "zh-CN";
    await store.newSuite("Original");
    await store.save();
    const context = store.view!.context;
    const suiteRunId = crypto.randomUUID();
    const identity = { projectId: context.project.projectId, definitionRevision: "rev", rowIndex: 1, suiteRunId,
      entryId: crypto.randomUUID(), locator: { ...store.view!.cases[0]!.locator, caseId: store.view!.cases[0]!.caseId, scope: 'base' } };
    const prior = { collectionName: "Original", total: 2, passed: 1, failed: 1, cases: [],
      suite: { suiteRunId, projectId: identity.projectId, definitionRevision: "rev", verdict: "failed", total: 2, passed: 1, failed: 1, skipped: 0, entries: [] } } as const;
    store.result = { invocationId: suiteRunId, context, result: JSON.parse(JSON.stringify(prior)) };
    const wait = deferred<Awaited<ReturnType<typeof api.rerunEvidence>>>();
    const start = vi.spyOn(api, "rerunEvidence").mockReturnValue(wait.promise);
    const stop = vi.spyOn(api, "cancelEvidence").mockResolvedValue(true);
    const panel = mountSuite();
    const running = store.rerunEvidence(identity);
    await flushPromises();
    expect(start).toHaveBeenCalledOnce();
    expect(panel.get('[data-testid="suite-rerun"]').text()).toContain("第 2 行");
    expect(panel.get('[data-testid="suite-run-status"]').text()).toContain("失败");
    const button = panel.get('[data-testid="suite-cancel"]');
    if (cancel) {
      stop.mockRejectedValueOnce(new Error("transport"));
      await button.trigger("click");await flushPromises();
      expect(stop).toHaveBeenCalledExactlyOnceWith(start.mock.calls[0]![0]);
      expect(panel.get('[data-testid="suite-rerun"]').text()).toContain("取消未确认");
      await button.trigger("click");await flushPromises();
      expect(stop).toHaveBeenCalledTimes(2);
      expect(stop).toHaveBeenLastCalledWith(start.mock.calls[0]![0]);
    }
    wait.resolve({ collectionId: "module", collectionName: "row", startedAt: "2026-01-01", finishedAt: "2026-01-01", cases: [],
      total: cancel ? 0 : 1, failed: 0, passed: cancel ? 0 : 1, ...(cancel ? { moduleStopped: true as const } : {}), archiveFile: "row.json" });
    await running;
    await flushPromises();
    expect(store.result?.result).toEqual(prior);
    expect(panel.find('[data-testid="suite-cancel"]').exists()).toBe(false);
    expect(panel.get('[data-testid="suite-rerun"]').text()).toContain(cancel ? "已停止" : "通过");
    await panel.get('[data-testid="suite-rerun-open"]').trigger("click");
    expect(panel.emitted("open-run-record")?.[0]?.[0]).toMatchObject({ id: "row.json" });
  });
  it("does not offer either cancellation control when a different suite is running", async () => {
    const { store, i18n } = await testingCenter(); await store.newSuite("B"); await store.save();
    store.running=true; store.runningSuiteId="A";
    const panel=mount(SuitePanel,{props:{testing:store},global:{plugins:[i18n]}});
    try { expect(panel.findAll('[data-testid="suite-cancel"]')).toHaveLength(0); }
    finally { panel.unmount(); store.running=false; store.runningSuiteId=""; }
  });

  it("P3c preserves the external suite run boundary and forwards the draft choice", async () => {
    const { store, i18n } = await testingCenter(); await store.newSuite('external'); await store.save();
    const externalRun = vi.fn(async () => {}), localRun = vi.spyOn(store, 'run');
    const panel = mount(SuitePanel, {props:{testing:store, externalRun},global:{plugins:[i18n]}});
    expect(panel.find('[data-testid="suite-preview"]').exists()).toBe(false); expect(panel.find('[data-testid="suite-cancel"]').exists()).toBe(false);
    await panel.get('.run-toolbar input[type="checkbox"]').setValue(true);
    await panel.get('[data-testid="suite-run"]').trigger('click'); await flushPromises();
    expect(externalRun).toHaveBeenCalledExactlyOnceWith(true); expect(localRun).not.toHaveBeenCalled();
    await panel.setProps({ externalStatus: { state: 'passed', runId: 'suite-1' } });
    expect(panel.get('[data-testid="suite-run-status"]').attributes("data-tone")).toBe("pass");
    await panel.get('[data-testid="suite-open-record"]').trigger('click');
    expect(panel.emitted('external-record')?.[0]).toEqual(['suite-1']);
    store.suite!.name = 'dirty'; await flushPromises(); expect(panel.get('[data-testid="suite-run"]').attributes('disabled')).toBeDefined();
    store.discard(); store.running = true; await flushPromises(); expect(panel.get('[data-testid="suite-run"]').attributes('disabled')).toBeDefined();
  });
  it("localizes nonempty suite result rows and reporting units without translating business evidence or unknown codes", async () => {
    const { store, api, apiLocator } = await testingCenter({ name: "suite-result-language", canHandle: () => true, close: async () => {},
      execute: async () => ({ status: 200, headers: { "content-type": "text/plain" }, bodyText: "业务正文 User original", timeMs: 1 }) });
    const detail = await api.apiGet(apiLocator);
    detail.api.contract.metadata.name = "业务接口 User API";
    const passing = detail.api.cases[0]!;
    passing.name = "成功用例 User passed case"; passing.assertions = [];
    detail.api.cases.push({ ...structuredClone(passing), id: crypto.randomUUID(), name: "失败用例 User failed case", assertions: [{ id: crypto.randomUUID(), target: "status", op: "eq", expected: "201" }] });
    await api.apiSave(apiLocator, detail.api, detail.sourceApiRevision); await store.refresh();
    await store.newSuite("业务套件 User suite"); store.suite!.selection = { kind: "query" }; store.evidenceMode = "all";
    await store.save(); await store.run();
    const result = store.result!.result;
    expect(result.cases).toHaveLength(2); expect(result.reportingUnits).toMatchObject({ total: 2, failed: 1, entryDiagnostics: 0 });
    expect(result.cases.map(row => row.passed)).toEqual([true, false]);
    expect(result.cases[0]!.evidence?.response?.body.text).toBe("业务正文 User original");
    result.warnings = ["custom-result-warning-v9：用户原文"];
    const before = JSON.stringify(result);
    for (const locale of ["zh-CN", "en"] as const) {
      const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
      const panel = mount(SuitePanel, { props: { testing: store }, global: { plugins: [i18n] } });
      const units = panel.get('.result-scroll > div > p').text();
      expect.soft(units).toContain(locale === "zh-CN" ? "逻辑报告单位 2（失败 1）" : "Logical reporting units 2 (1 failed)");
      expect.soft(units).toContain(locale === "zh-CN" ? "非请求诊断 0" : "Non-request diagnostics 0");
      const summaries = panel.findAll('.result-scroll > div > details > summary');
      expect(summaries).toHaveLength(2);
      expect.soft(summaries[0]!.text()).toContain(locale === "zh-CN" ? "· 通过 · 数据行=—" : "· Passed · Data row=—");
      expect.soft(summaries[1]!.text()).toContain(locale === "zh-CN" ? "· 失败 · 数据行=—" : "· Failed · Data row=—");
      expect(summaries[0]!.text()).toContain("业务接口 User API / 成功用例 User passed case");
      expect(summaries[1]!.text()).toContain("业务接口 User API / 失败用例 User failed case");
      expect(summaries.map(row => row.attributes('title'))).toEqual(result.cases.map(row => row.entryId));
      expect(summaries[0]!.text()).not.toContain(result.cases[0]!.entryId!);
      expect(panel.text()).toContain("custom-result-warning-v9：用户原文"); expect(panel.text()).toContain("业务正文 User original");
      expect(JSON.stringify(result)).toBe(before); panel.unmount();
    }
  });
  it("localizes suite terminal states while preserving aborted case facts and business errors", async () => {
    const { store } = await testingCenter();
    await store.newSuite("User suite");
    store.result = { context: store.view!.context, invocationId: "run", result: {
      collectionId: store.suite!.id, collectionName: "User suite", startedAt: "start", finishedAt: "end", total: 1, passed: 0, failed: 1,
      cases: [{ apiId: "api", apiName: "User aborted API", caseId: "case", caseName: "User aborted case", entryId: "User aborted entry", passed: false, durationMs: 0, assertions: [], failureKind: "aborted", error: "Untranslated user error" }],
      suite: { suiteRunId: "run", projectId: store.view!.context.project.projectId, definitionRevision: "revision", verdict: "aborted", total: 2, passed: 0, failed: 1, skipped: 1,
        entries: [{ entryId: "User aborted entry", kind: "case", status: "aborted", error: "Untranslated user error" }, { entryId: "User skipped entry", kind: "case", status: "skipped", skipReason: "aborted" }] },
    } };
    for (const locale of ["zh-CN", "en"] as const) {
      const { i18n } = createI18nInstance(); i18n.global.locale.value = locale;
      const panel = mount(SuitePanel, { props: { testing: store }, global: { plugins: [i18n] } });
      const summary = panel.get('[data-testid="suite-result"]').text();
      expect(summary).toContain(locale === "zh-CN" ? "中止" : "Aborted");
      expect(summary).toContain(locale === "zh-CN" ? "跳过" : "Skipped");
      expect(summary).toContain("User skipped entry"); expect(summary).toContain("Untranslated user error");
      const entries = panel.get('[data-testid="suite-result-table"]').findAll('tbody tr');
      expect(entries.map(row => row.get('th').text())).toEqual(['User aborted API / User aborted case', 'User skipped entry']);
      expect(entries.map(row => row.get('th').attributes('title'))).toEqual(['User aborted entry','User skipped entry']);
      expect(entries[0]!.findAll('td').map(cell => cell.text())).toEqual(['—', locale === 'zh-CN' ? '中止' : 'Aborted', 'Untranslated user error']);
      panel.unmount();
    }
  });
  it("B1 preserves alternate mode edits across assets", async () => {
    const {api,root,projectLocator} = await testingCenter();
    const store = createTestingStore(api,{retainDrafts:true,confirmDiscard:()=>false}); await store.activate(root,projectLocator);
    await store.newSuite("alternates"); store.switchSelection("query"); await store.save();
    const id = store.suite!.id;
    store.switchSelection("explicit");
    store.suite!.selection = {kind:"explicit",entries:[{kind:"workflow",id:crypto.randomUUID(),workflowId:crypto.randomUUID()}]};
    store.switchSelection("query");
    expect(store.dirty).toBe(true);
    await store.newDataset("elsewhere"); await store.select("suite",id);
    store.switchSelection("explicit");
    expect(store.suite!.selection).toMatchObject({entries:[{kind:"workflow"}]});
  });
  it("B1 invalidates a prior import when the new file is invalid", async () => {
    const {store:original,mountDataset} = await testingCenter();
    await original.newDataset("invalid file"); const panel=mountDataset();
    await panel.get('[data-testid=dataset-import-content]').setValue('[{"value":"previous"}]');
    await panel.get('[data-testid=dataset-import-preview]').trigger("click"); await flushPromises();
    expect(original.importPreview).not.toBeNull();
    const input=panel.get('input[type=file]');
    Object.defineProperty(input.element,"files",{value:[{name:"large.csv",size:12*1024*1024}]});
    await input.trigger("change"); await flushPromises();
    expect(original.importPreview).toBeNull();
  });
  it("B3 changes a type on exactly one filtered row",async()=>{
    const {store,mountDataset,i18n}=await testingCenter();await store.newDataset("typed");
    i18n.global.locale.value="en";
    Object.assign(store.dataset!,{columns:["v"],rows:[{v:"12"},{v:"123"}]});
    const panel=mountDataset();
    await panel.get('[data-testid=dataset-filter]').setValue('12');
    const cell=panel.get('[data-testid=dataset-row] .typed-cell');
    const type=cell.get("select");
    expect(type.attributes("aria-label")).toBe("Type for row 1 · v");
    expect(type.attributes("title")).toBe("Text");
    await type.setValue('number');
    expect(type.attributes("title")).toBe("Number");
    expect(cell.get("input").element.value).toBe("12");
    expect(store.dataset!.rows).toEqual([{v:12},{v:"123"}]);
  });
  it("B3 pastes multiple rows and supports a single undo",async()=>{
    const {store,mountDataset}=await testingCenter(); await store.newDataset("paste");
    Object.assign(store.dataset!,{columns:["number","name"],rows:[{number:5,name:"orig"}]});
    const panel=mountDataset();
    await panel.get(".typed-cell input").trigger("paste",{clipboardData:{getData:()=>"6\ta\n7\tb"}});
    expect(store.dataset!.rows).toEqual([{number:6,name:"a"},{number:7,name:"b"}]);
    await panel.get('[data-testid=dataset-undo]').trigger("click");
    expect(store.dataset!.rows).toEqual([{number:5,name:"orig"}]);
  });
  it("B3 drops only the requested column while preserving whitespace and multiline names",async()=>{
    const {store,mountDataset}=await testingCenter();await store.newDataset("headers");
    Object.assign(store.dataset!,{columns:[" keep ","a\nb","drop"],rows:[{" keep ":123,"a\nb":false,drop:2}]});
    const panel=mountDataset(), ok=vi.spyOn(window,'confirm').mockReturnValue(true);
    try{
      await panel.findAll('[data-testid=dataset-drop]')[2]!.trigger('click');
      expect(store.dataset!.rows).toEqual([{" keep ":123,"a\nb":false}]);
      expect(store.dataset!.columns).toEqual([" keep ","a\nb"]);
    }finally{ok.mockRestore()}
  });
  it("B3 preserves values across column rename and undoes row deletion",async()=>{
    const {store,mountDataset}=await testingCenter();await store.newDataset("rename");
    Object.assign(store.dataset!,{columns:["old"],rows:[{old:null},{old:false},{old:0},{}]});
    const panel=mountDataset();
    await panel.get('[data-testid=dataset-rename]').trigger('click');
    await panel.get('[data-testid=dataset-column-name]').setValue("new");
    await panel.get('[data-testid=dataset-column-apply]').trigger('click');
    expect(store.dataset!.rows).toEqual([{new:null},{new:false},{new:0},{}]);
    await panel.get('[data-testid=dataset-filter]').setValue("false");
    await panel.get('[data-testid=dataset-row] button').trigger("click");
    expect(store.dataset!.rows).toEqual([{new:null},{new:0},{}]);
    await panel.get('[data-testid=dataset-undo]').trigger('click');
    expect(store.dataset!.rows).toEqual([{new:null},{new:false},{new:0},{}]);
  });
  it("B3 filters suite choices by tags and removes only the targeted entry",async()=>{
    const {store,mountSuite}=await testingCenter();await store.newSuite("edit");
    store.view!.cases[0]!.tags=["nightly"];
    const panel=mountSuite();await panel.get('[data-testid=suite-search]').setValue('NIGHTLY');
    expect(panel.findAll('[data-testid=suite-case-choice]')).toHaveLength(1);
    await panel.get('[data-testid=suite-case-choice]').setValue(true);
    await panel.get('[data-testid=suite-remove]').trigger('click');
    expect(store.suite!.selection).toMatchObject({entries:[]});
  });
  it("B2 rejects a late suite preview after the selection changes",async()=>{
    const {store,mountSuite,api}=await testingCenter(); await store.newSuite("late");const panel=mountSuite();
    await panel.get('[data-testid=suite-case-choice]').setValue(true);await store.save();
    const pending=deferred<Awaited<ReturnType<typeof api.previewSuite>>>();
    vi.spyOn(api,"previewSuite").mockReturnValueOnce(pending.promise);
    const task=store.previewSuite(); store.suite!.selection={kind:"explicit",entries:[]};
    pending.resolve({} as Awaited<ReturnType<typeof api.previewSuite>>);
    await task;expect(store.preview).toBeNull();
  });
  it("B1 restores both suite selection modes without changing entry IDs", async () => {
    const {store, mountSuite} = await testingCenter(); await store.newSuite("qa");
    const panel = mountSuite();
    await panel.get('[data-testid=suite-case-choice]').setValue(true);
    const before = JSON.stringify(store.suite!.selection);
    const mode = panel.findAll("select").find(el=>el.find('option[value="query"]').exists())!;
    await mode.setValue("query");
    await panel.get('[data-testid=suite-query-tags]').setValue("smoke");
    await mode.setValue("explicit");
    expect(JSON.stringify(store.suite!.selection)).toBe(before);
    await mode.setValue("query");
    expect(store.suite!.selection).toMatchObject({caseTags:["smoke"]});
  });
  it("B1 isolates import drafts, appends once and undoes before saving", async () => {
    const {store, mountDataset} = await testingCenter();
    await store.newDataset("data"); store.dataset!.columns=["old"]; store.dataset!.rows=[{old:1}]; await store.save();
    const panel = mountDataset(); const rev = store.view!.context.revision;
    await panel.get('[data-testid=dataset-import-content]').setValue('[{"v":true}]');
    await panel.get('[data-testid=dataset-import-preview]').trigger("click"); await flushPromises();
    expect(panel.get('[data-testid=dataset-save]').attributes('disabled')).toBeDefined();
    await store.save(); expect(store.view!.context.revision).toBe(rev);
    await panel.get('[data-testid=dataset-import-mode]').setValue("append");
    await panel.get('[data-testid=dataset-import-apply]').trigger("click");
    expect(store.dataset!.rows).toEqual([{old:1},{v:true}]);
    await panel.get('[data-testid=dataset-undo]').trigger("click");
    expect(store.dataset!.rows).toEqual([{old:1}]); expect(store.dirty).toBe(false);
  });
  it("B1 binds exported bytes to their actual format after the selection changes", async () => {
    const { store, mountDataset } = await testingCenter();
    await store.newDataset("exported"); store.dataset!.columns = ["value"]; store.dataset!.rows = [{ value: 1 }]; await store.save();
    const panel = mountDataset();
    await panel.findAll("button").find(button => /导出预览|Preview export/.test(button.text()))!.trigger("click"); await flushPromises();
    await panel.get(".exchange select").setValue("csv");
    const available = () => panel.findAll("button").some(button => /^(下载|Download)$/.test(button.text()));
    expect(available()).toBe(false);
    await panel.get(".exchange select").setValue("json");
    await panel.findAll("button").find(button => /导出预览|Preview export/.test(button.text()))!.trigger("click"); await flushPromises();
    store.dataset!.rows[0].value = 2; await store.save(); await flushPromises();
    expect(available()).toBe(false);
    await panel.findAll("button").find(button => /导出预览|Preview export/.test(button.text()))!.trigger("click"); await flushPromises();
    let blob!: Blob; const createDescriptor = Object.getOwnPropertyDescriptor(URL, "createObjectURL"); const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: (value: Blob) => { blob = value; return "blob:export-test"; } });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe("exported.json"); });
    try { await panel.findAll("button").find(button => /^(下载|Download)$/.test(button.text()))!.trigger("click"); expect(blob.type).toBe("application/json");
      const text = await new Promise<string>((resolve,reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(blob);
      });
      expect(JSON.parse(text)).toEqual([{value:2}]); }
    finally { click.mockRestore(); if (createDescriptor) Object.defineProperty(URL, "createObjectURL", createDescriptor); else Reflect.deleteProperty(URL, "createObjectURL"); if (revokeDescriptor) Object.defineProperty(URL, "revokeObjectURL", revokeDescriptor); else Reflect.deleteProperty(URL, "revokeObjectURL"); }
  });
  it("G creates and clears optional query dimensions consistently through save, preview and run", async () => {
    const { store, mountSuite, api, collection, apiLocator, i18n } = await testingCenter();
    i18n.global.locale.value = "zh-CN";
    const detail = await api.apiGet(apiLocator); detail.api.cases[0]!.tags = ["smoke"];
    await api.apiSave(apiLocator, detail.api, detail.sourceApiRevision); await store.refresh();
    await store.newSuite("query"); const panel = mountSuite();
    await panel.findAll("select").find(select => Array.from((select.element as HTMLSelectElement).options).some(option => option.value === "query"))!.setValue("query");
    expect(store.suite!.selection).toEqual({ kind: "query" });
    await panel.get('select[multiple]').setValue([collection.id]);
    await store.save(); await store.previewSuite(); await store.run();
    expect(store.result!.result.total).toBe(1);
    expect((await api.runsList())[0]).toMatchObject({ total: 1, passed: 1, failed: 0, reportingUnits: { total: 1, entryDiagnostics: 0 } });
    await panel.get('select[multiple]').setValue([]); await store.save(); await store.previewSuite();
    expect(store.suite!.selection).toEqual({ kind: "query" });
    const tagInput = panel.get('[data-testid="suite-query-tags"]');
    await tagInput.setValue("smoke"); expect(store.suite!.selection).toEqual({ kind: "query", caseTags: ["smoke"] });
    await store.save(); await store.previewSuite();
    await api.containerSave({ kind: "collection", locator: collection.locator, operations: { variables: {}, preOperations: [], postOperations: [{ id: crypto.randomUUID(), type: "script", content: 'throw new Error("container diagnostic");' }] } });
    await store.refresh(); await store.run();
    expect((await api.runsList())[0]).toMatchObject({ total: 1, passed: 1, failed: 0, reportingUnits: { total: 2, failed: 1, entryDiagnostics: 1 } });
    expect(panel.text()).toContain("数据行=—");
    await tagInput.setValue(""); expect(store.suite!.selection).toEqual({ kind: "query" });
  });
  it.each(["dataset", "suite"] as const)("preserves %s edits made while refresh awaits its saved response", async kind => {
    const { store, api, root, projectLocator, confirmDiscard } = await testingCenter();
    if (kind === "dataset") {
      await store.newDataset("before"); store.dataset!.columns = ["value"]; store.dataset!.rows = [{ value: "before" }];
    } else await store.newSuite("before");
    await store.save();
    const stale = await api.listTestingAssets({ root, project: projectLocator });
    const response = deferred<typeof stale>(); api.listTestingAssets = () => response.promise;
    const refreshing = store.refresh();
    if (kind === "dataset") { store.dataset!.name = "edited"; store.dataset!.rows[0]!.value = false; }
    else { store.suite!.name = "edited"; store.suite!.selection = { kind: "query", caseTags: ["changed"] }; }
    const edited = JSON.stringify(store.dataset ?? store.suite);
    response.resolve(stale); await refreshing;
    expect(JSON.stringify(store.dataset ?? store.suite)).toBe(edited);
    expect(store.dirty).toBe(true);
    confirmDiscard.mockReturnValueOnce(false);
    expect(store.confirmLeave()).toBe(false);
    expect(JSON.stringify(store.dataset ?? store.suite)).toBe(edited);
  });
  it.each(["select", "newSuite", "newDataset", "activate", "evict"] as const)("aborts and finishes A before %s can replace its cancellable invocation", async action => {
    const entered = deferred<void>(); const finished = deferred<void>();
    let requests = 0; let aborts = 0;
    const fixture = await testingCenter({ name: "held-http", canHandle: () => true, close: async () => {}, execute: async (_request, options) => {
      requests++; entered.resolve();
      return new Promise(resolve => options.signal!.addEventListener("abort", () => {
        aborts++; void finished.promise.then(() => resolve({ status: 0, headers: {}, bodyText: "", timeMs: 0 }));
      }, { once: true }));
    } });
    const { store, api, root, projectLocator, group } = fixture;
    const other = await api.nodeCreate({ kind: "project", parent: group.locator, name: "other" });
    if (other.kind !== "project") throw new Error("Expected other project");
    await store.refresh();
    await store.newSuite("A"); store.suite!.selection = { kind: "query" }; await store.save(); const a = store.suite!.id;
    await store.newSuite("B"); store.suite!.selection = { kind: "query" }; await store.save(); const b = store.suite!.id;
    await store.select("suite", a);
    let captured: Parameters<typeof api.runSuite>[0] | null = null;
    const run = api.runSuite.bind(api); api.runSuite = input => { captured = input; return run(input); };
    const pending = store.run(); await entered.promise;
    let changed = false;
    const transition = Promise.resolve(action === "select" ? store.select("suite", b) : action === "newSuite" ? store.newSuite("new") : action === "newDataset" ? store.newDataset("new") : action === "activate" ? store.activate(root, other.locator) : store.evict(root, projectLocator)).then(() => { changed = true; });
    try {
      await flushPromises();
      expect(aborts).toBe(1);
      expect(changed).toBe(false);
      expect(store.running).toBe(true);
      expect(store.readOnly).toBe(true);
      expect(store.suite?.id).toBe(a);
      await store.run().catch(() => {});
      expect(requests).toBe(1);
      const cancelling = store.cancel();
      finished.resolve(); await cancelling; await pending; await transition;
      expect(store.running).toBe(false);
      expect(store.result).toBeNull();
      if (action === "select") expect(store.suite?.id).toBe(b);
      if (action === "newSuite") expect(store.suite?.name).toBe("new");
      if (action === "newDataset") expect(store.dataset?.name).toBe("new");
      if (action === "activate") expect(store.view?.context.project).toEqual(other.locator);
      if (action === "evict") expect(store.view).toBeNull();
    } finally {
      if (captured) await api.cancelSuite(captured);
      finished.resolve(); await pending.catch(() => {}); await transition.catch(() => {});
    }
  });
  it("previews typed import, saves/reopens cells and paginates at 100 rows", async () => {
    const { store, api, root, projectLocator, mountDataset } = await testingCenter();
    await store.newDataset("table");
    const wrapper = mountDataset();
    const saving = vi.spyOn(store, "save");
    await wrapper.get('[data-testid="dataset-import-content"]').setValue(JSON.stringify(Array.from({ length: 101 }, (_, index) => ({ value: index, optional: index === 0 ? null : false }))));
    await wrapper.get('[data-testid="dataset-import-preview"]').trigger("click");
    await flushPromises();
    expect(store.importPreview?.rows).toHaveLength(101);
    expect(store.dataset!.rows).toEqual([]);
    await wrapper.get('[data-testid="dataset-import-apply"]').trigger("click");
    expect(wrapper.findAll('[data-testid="dataset-row"]')).toHaveLength(100);
    await wrapper.get('[data-testid="dataset-page-next"]').trigger("click");
    expect(wrapper.findAll('[data-testid="dataset-row"]')).toHaveLength(1);
    await wrapper.get('[data-testid="dataset-save"]').trigger("click");
    await saving.mock.results[0]!.value;
    await flushPromises();
    expect(store.dirty).toBe(false);
    const fresh = createMemoryApi({ root }); await fresh.wsOpen(root);
    const reopened = await fresh.listTestingAssets({ root, project: projectLocator });
    expect(reopened.datasets[0]!.rows[0]).toEqual({ value: 0, optional: null });
    expect(reopened.datasets[0]!.rows[100]).toEqual({value:100, optional:false});
    expect(await api.exportDataset({ context: reopened.context, locator: { ...projectLocator, datasetId: reopened.datasets[0]!.id }, format: "json" })).toContain('"optional": null');
  });
  it("keeps dirty confirmation and readonly protection, rejects late imports after project selection changes", async () => {
    const { store, confirmDiscard, api, projectLocator, root, mountDataset } = await testingCenter();
    await store.newDataset("keep");
    confirmDiscard.mockReturnValueOnce(false);
    expect(await store.newSuite("rejected")).toBe(false);
    expect(store.dataset!.name).toBe("keep");
    await store.save();
    store.dataset!.name = "unsaved rename";
    confirmDiscard.mockReturnValueOnce(false);
    await store.remove();
    expect(store.dataset?.name).toBe("unsaved rename");
    store.discard();
    let resolve!: (value: { columns: string[]; rows: Array<Record<string, number>> }) => void;
    const original = api.importDataset;
    api.importDataset = () => new Promise(done => { resolve = done; });
    const pending = store.previewImport("json", '[{"value":1}]');
    await store.activate(root, { ...projectLocator, projectId: crypto.randomUUID() }).catch(() => {});
    resolve({ columns: ["value"], rows: [{ value: 1 }] }); await pending;
    expect(store.importPreview).toBeNull();
    api.importDataset = original;
    await store.activate(root, projectLocator, true);
    await store.select("dataset", store.view!.datasets[0]!.id);
    const wrapper = mountDataset();
    expect((wrapper.get('[data-testid="dataset-save"]').element as HTMLButtonElement).disabled).toBe(true);
    await expect(store.newDataset("forbidden")).rejects.toThrow(/read.only|只读/i);
  });
  it("saves a selected suite, previews the actual scope/scale and shows entry counts after run", async () => {
    const { store, mountSuite } = await testingCenter();
    await store.newSuite("smoke");
    const wrapper = mountSuite();
    const saving = vi.spyOn(store, "save");
    await wrapper.get('[data-testid="suite-case-choice"]').setValue(true);
    await wrapper.get('[data-testid="suite-save"]').trigger("click"); await saving.mock.results[0]!.value; await flushPromises();
    const previewing = vi.spyOn(store, "previewSuite");
    await wrapper.get('[data-testid="suite-preview"]').trigger("click"); await flushPromises();
    await previewing.mock.results[0]!.value; await flushPromises();
    expect(store.preview!.plannedExecutions).toBe(1);
    expect(wrapper.get('[data-testid="suite-preview-result"]').text()).toContain("base");
    expect(wrapper.find('[data-testid="suite-result"]').exists()).toBe(false);
    const running = vi.spyOn(store, "run");
    await wrapper.get('[data-testid="suite-run"]').trigger("click"); await running.mock.results[0]!.value; await flushPromises();
    expect(store.result!.result.suite).toMatchObject({ total: 1, passed: 1, failed: 0, skipped: 0 });
    expect(wrapper.get('[data-testid="suite-result"]').text()).toContain("smoke");
    expect(store.result!.archiveFile).toBeTruthy();
    await wrapper.get('[data-testid="suite-open-record"]').trigger("click");
    expect(wrapper.emitted("open-run-record")?.[0]).toEqual([expect.objectContaining({
      root:store.result!.context.root, project:store.result!.context.project, kind:"archive", id:store.result!.archiveFile,
    })]);
  });
});

it("closure: explain exclusions per effective case and navigate without changing either binding",async()=>{
  const {store,i18n}=await testingCenter();
  i18n.global.locale.value="zh-CN";
  await store.newSuite("scope");store.switchSelection("query");
  const c=store.view!.cases[0]!;
  c.variants=[{scope:"base",name:"base",tags:["alpha"],datasetId:"source"},{scope:"another",name:"other",tags:["beta"]}];
  store.suite!.datasetId="suite";
  const open=vi.fn();
  const panel=mount(SuitePanel,{props:{testing:store},global:{plugins:[i18n],provide:{openTestUsage:open}}});
  await panel.get('[data-testid=suite-query-tags]').setValue("beta");
  expect(panel.get('[data-testid=suite-exclusions]').text()).toContain("标签");
  expect(panel.find('[data-testid=conflict-case]').exists()).toBe(false);
  await panel.get('[data-testid=suite-query-tags]').setValue("alpha");
  await panel.get('[data-testid=conflict-case]').trigger('click');
  expect(open).toHaveBeenCalledWith("case",c.caseId,{locator:c.locator,caseId:c.caseId,scope:"base"});
  expect(store.suite!.datasetId).toBe("suite"); expect(c.variants[0]!.datasetId).toBe("source");
  c.variants.splice(0,1);await flushPromises();
  expect(panel.get('[data-testid=suite-exclusions]').text()).toContain("环境");
  await panel.get('select[multiple]').setValue([]);
});
it("keeps inherited and anonymous case authentication distinct in read-only and editable online mode",async()=>{
  const {api,apiLocator,i18n}=await testingCenter();
  i18n.global.locale.value="en";
  const {reactive}=await import("vue");
  const request=reactive((await api.apiGet(apiLocator)).api.contract.request);
  request.auth={kind:"componentRef",componentId:crypto.randomUUID(),expectedKind:"auth"};
  const panel=mount(CaseRequestFields,{props:{request,online:true,disabled:true},global:{plugins:[i18n]}});
  await panel.get('[data-testid=custom-auth]').trigger("click");
  const field=panel.get<HTMLSelectElement>('select[aria-label="Authentication kind"]');
  expect(field.element.value).toBe("component:"+request.auth.componentId);
  expect(field.element.matches(":disabled")).toBe(true);
  expect(field.text()).toContain("No authentication");
  expect(field.text()).toContain("Inherit");
  await field.setValue("none");
  expect(request.auth.kind).toBe("componentRef");
  await panel.setProps({disabled:false});
  await field.setValue("none");
  expect(request.disableInheritedAuth).toBe(true);
  await field.setValue("basic");
  expect(request.disableInheritedAuth).toBeUndefined();
  expect(request.auth.kind).toBe("basic");
  await field.setValue("inherit");
  expect(request.auth.kind).toBe("none");
  expect(request.disableInheritedAuth).toBeUndefined();
});

it("closure: edit form, multipart, binary and GraphQL case bodies",async()=>{
  const {api,apiLocator,i18n}=await testingCenter();
  const {reactive}=await import("vue");
  const request=reactive((await api.apiGet(apiLocator)).api.contract.request);
  const panel=mount(CaseRequestFields,{props:{request,disabled:false},global:{plugins:[i18n]}});
  await panel.get('[data-testid=custom-body]').trigger('click');
  for(const kind of ["urlencoded","multipart","binary","graphql"]) {
    await panel.get('[data-testid=case-body-kind]').setValue(kind);
    if(kind==="urlencoded"||kind==="multipart"){
      await panel.get('[data-testid=case-add-field]').trigger("click");
      await panel.get('[data-testid=case-field-name]').setValue('q');
      await panel.get('[data-testid=case-field-value]').setValue('test');
      if(kind==="multipart")await panel.get('[data-testid=case-part-kind]').setValue("file");
      else expect(request).toMatchObject({body:{kind,fields:[{name:"q",value:"test"}]}});
    }
    if(kind==="binary"||kind==="multipart"){
      await panel.get('[data-testid=case-file-path]').setValue('files/test.txt');
      expect(JSON.stringify(request)).toContain('files/test.txt');
    }
    if(kind==="graphql"){
      await panel.get('[data-testid=case-graphql-query]').setValue('{name}');
      expect(request).toMatchObject({body:{kind,query:'{name}'}});
    }
  }
  await panel.setProps({disabled:true});
  expect(panel.get('[data-testid=custom-body]').element.matches(":disabled")).toBe(false);
  expect(panel.get('[data-testid=case-body-kind]').element.matches(":disabled")).toBe(true);
});

it("refresh after editing a conflict target preserves suite edits and advances only a safe revision",async()=>{
  const {store,api,apiLocator}=await testingCenter();
  await store.newSuite("scope");store.switchSelection("query");await store.save();
  const detail=await api.apiGet(apiLocator);
  store.suite!.name="pending";
  detail.api.cases[0]!.tags=["selected"];
  await api.apiSave(apiLocator,detail.api,detail.sourceApiRevision);
  const before=store.view!.context.revision;
  await store.refreshCases();
  expect(store.view!.context.revision).not.toBe(before);
  expect(store.suite!.name).toBe("pending");
  await store.save();await store.previewSuite();expect(store.preview?.plan.entries).toHaveLength(1);
  const revision=store.view!.context.revision;
  const other=structuredClone(JSON.parse(JSON.stringify(store.view)));
  other.suites[0].name="a colleague";other.context.revision="other";
  vi.spyOn(api,"listTestingAssets").mockResolvedValueOnce(other);
  await store.refreshCases();expect(store.view!.context.revision).toBe(revision);
});

it("uses the revision after a case save when making the next dataset",async()=>{
  const {store,api,apiLocator}=await testingCenter();
  const before=store.view!.context.revision;
  const detail=await api.apiGet(apiLocator);
  detail.api.cases[0]!.tags=["selected"];
  await api.apiSave(apiLocator,detail.api,detail.sourceApiRevision);
  await store.refreshCases();
  expect(store.view!.context.revision).not.toBe(before);
  await store.newDataset("after-edit");await store.save();
  expect(store.diskConflict).toBeFalsy();
  expect(store.view!.datasets.some(d=>d.name==="after-edit")).toBe(true);
});

async function locatedDatasetCase(withTab = false, manual = false) {
  const { store, api, root, apiLocator, projectLocator, group, i18n } = await testingCenter();
  await store.newDataset("Orders");
  store.dataset!.columns = ["name"];
  store.dataset!.rows = [{ name: "alpha" }, { name: "beta" }];
  await store.save();
  const detail = await api.apiGet(apiLocator), item = detail.api.cases[0]!;
  item.dataDriver = { kind: "dataset", datasetId: store.dataset!.id };
  await api.apiSave(apiLocator, detail.api, detail.sourceApiRevision);
  await store.refresh();
  const workspace = useWorkspaceStore(api);
  await workspace.open(root);
  const launch = localLaunchProps(api, workspace, projectLocator);
  const { editor, cases } = launch;
  await editor.load(apiLocator);
  const tabs = withTab ? createRequestTabsStore({
    getContext: () => ({ root, project: projectLocator }), isDirty: () => false, isRunning: () => false,
    confirmClose: async () => true, cancelRun: async () => true, evict: () => {},
  }) : undefined;
  tabs?.open({ kind: "asset", locator: apiLocator });
  const debug = tabs ? useDebugStore(api, editor, () => ({ root, readOnly: false }), tabs) : launch.debug;
  const position = newWorkbenchPosition(), identity = { caseId: item.id, scope: item.scope };
  const revision = (await api.apiGet(apiLocator)).sourceProjectRevision;
  if (!manual) position.evidenceRows[evidenceRowKey(apiLocator, identity)] = { index: 1, outer: false, revision };
  i18n.global.locale.value = "zh-CN";
  const start = vi.spyOn(api, "debugStart");
  const panel = mount(TestView, { props: { editor, cases, debug, testing: store, pane: "api-cases", interfaceReady: true, reportError: vi.fn() },
    global: { plugins: [i18n], provide: { [workbenchPositionKey]: computed(() => position) } } });
  await flushPromises();
  const selector = () => panel.get<HTMLSelectElement>('[data-testid="case-rows"]');
  const run = () => panel.get('[data-testid="case-run-' + item.id + '"]');
  if (manual) {
    expect(panel.find('[data-testid="case-evidence-range"]').exists()).toBe(false);
    expect(selector().element.value).toBe("");
    await selector().setValue("1");
  }
  expect(selector().element.value).toBe("1");
  expect(start).not.toHaveBeenCalled();
  return { panel, selector, run, start, store, api, apiLocator, editor, debug, identity, revision, group };
}

it.each([false, true])("WQ-10 keeps unchanged rows across unrelated workspace writes and requires a verified source (manual %s)", async manual => {
  const { api, group, panel, selector, run, store, start } = await locatedDatasetCase(false, manual);
  const before = store.view!.context.revision;
  await panel.setProps({ pane: "datasets" });
  await api.nodeCreate({ kind: "project", parent: group.locator, name: "Other project" });
  await store.refresh();
  await panel.setProps({ pane: "api-cases" });
  await flushPromises();
  expect(store.view!.context.revision).not.toBe(before);
  expect(selector().element.value).toBe("1");
  await run().trigger("click");
  await flushPromises();
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: "case", rowIndex: 1 }), store.view!.context);
  delete store.view!.definitionRevision;
  await flushPromises();
  expect(selector().element.value).toBe("pending");
  expect(selector().element.disabled).toBe(true);
  expect(run().attributes("disabled")).toBeDefined();
});

it.each([
  ["reorder", false], ["replace", false], ["reorder", true], ["replace", true],
] as const)("WQ-10 invalidates a range on same-size dataset %s with an open editor (manual %s)", async (change, manual) => {
  const { panel, selector, run, start, store, api, apiLocator, editor, revision } = await locatedDatasetCase(false, manual);
  await store.refresh();
  await flushPromises();
  expect(selector().element.value).toBe("1");
  if (change === "replace" && !manual) {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    try { await selector().setValue(""); } finally { confirm.mockRestore(); }
    expect(selector().element.value).toBe("");
  }
  await panel.setProps({ pane: "datasets" });
  if (change === "reorder") store.dataset!.rows.reverse();
  else store.dataset!.rows[1] = { name: "gamma" };
  await store.save();
  expect((await api.apiGet(apiLocator)).sourceProjectRevision).not.toBe(revision);
  expect(store.view!.datasets.find(d => d.id === store.dataset!.id)!.rows).toEqual(change === "reorder"
    ? [{ name: "beta" }, { name: "alpha" }] : [{ name: "alpha" }, { name: "gamma" }]);
  await editor.load(apiLocator);
  await panel.setProps({ pane: "api-cases" });
  await flushPromises();
  expect(selector().element.value).toBe("pending");
  if (manual) expect(panel.find('[data-testid="case-evidence-range"]').exists()).toBe(false);
  else expect(panel.get('[data-testid="case-evidence-range"]').text()).toContain("第 2 行");
  expect(panel.get(".run-reason").text()).toContain("重新选择执行范围");
  expect(run().attributes("disabled")).toBeDefined();
  expect(start).not.toHaveBeenCalled();
  await selector().setValue("0");
  await run().trigger("click");
  await flushPromises();
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: "case", rowIndex: 0 }), store.view!.context);
});

it.each([
  [false, false], [true, false], [false, true], [true, true],
] as const)("WQ-10 rechecks the source at dispatch with a request tab %s (manual %s)", async (withTab, manual) => {
  const { selector, run, start, store, api, editor, debug, identity } = await locatedDatasetCase(withTab, manual);
  if (withTab && !manual) {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    try { await selector().setValue(""); } finally { confirm.mockRestore(); }
    expect(selector().element.value).toBe("");
  }
  const read = api.listTestingAssets.bind(api), gate = deferred<void>();
  const lookup = vi.spyOn(api, "listTestingAssets").mockImplementationOnce(async input => {
    await gate.promise;
    return read(input);
  });
  try {
    await run().trigger("click");
    expect(lookup).toHaveBeenCalledTimes(1);
    store.dataset!.rows.reverse();
    await store.save();
  } finally { gate.resolve(); lookup.mockRestore(); }
  await flushPromises();
  expect(start).not.toHaveBeenCalled();
  expect(debug.caseRunFor(editor, identity)).toMatchObject({ pending: false, error: expect.stringMatching(/重新选择|select a run scope/i) });
  expect(selector().element.value).toBe("pending");
  expect(run().attributes("disabled")).toBeDefined();
  expect(await api.runsList()).toHaveLength(0);
});

it("WQ-10 rejects a bare row index with no verified selection revision", async () => {
  const { api, editor, debug, identity, start } = await locatedDatasetCase(false, true);
  await debug.runCase(editor, identity, undefined, undefined, 1);
  expect(start).not.toHaveBeenCalled();
  expect(debug.caseRunFor(editor, identity)).toMatchObject({ pending: false, error: expect.stringMatching(/重新选择|select a run scope/i) });
  expect(await api.runsList()).toHaveLength(0);
});

it("WQ-10 refreshes a stale manual choice rejected at dispatch after another editor saves", async () => {
  const { api, editor, debug, identity, selector, run, store, start } = await locatedDatasetCase(false, true);
  const context = store.view!.context, other = createTestingStore(api, { confirmDiscard: () => true });
  await other.activate(context.root, context.project);
  await other.select("dataset", store.dataset!.id);
  other.dataset!.rows.reverse();
  await other.save();
  expect(store.view!.definitionRevision).not.toBe(other.view!.definitionRevision);
  expect(selector().element.value).toBe("1");
  await run().trigger("click");
  await vi.waitFor(() => expect(debug.caseRunFor(editor, identity)).toMatchObject({ pending: false, error: expect.stringMatching(/重新选择|select a run scope/i) }));
  await flushPromises();
  expect(selector().element.value).toBe("pending");
  expect(run().attributes("disabled")).toBeDefined();
  expect(start).not.toHaveBeenCalled();
  expect(await api.runsList()).toHaveLength(0);
  await vi.waitFor(() => expect(store.view!.definitionRevision).toBe(other.view!.definitionRevision));
  expect(store.view!.datasets.find(d => d.id === store.dataset!.id)!.rows).toEqual([{ name: "beta" }, { name: "alpha" }]);
  await selector().setValue("0");
  await run().trigger("click");
  await flushPromises();
  expect(start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ mode: "case", rowIndex: 0 }), other.view!.context);
});
