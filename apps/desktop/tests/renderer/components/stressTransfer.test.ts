// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { ContractWorkspaceSchema, StressPlanSchema } from "@apitern/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { contractAssetFixture } from "../helpers/contract-assets.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createStressStore } from "../../../src/renderer/src/stores/stress.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import StressPanel from "../../../src/renderer/src/components/StressPanel.vue";
import OnlineStressPanel from "../../../src/renderer/src/components/online/OnlineStressPanel.vue";
import StressPlanTransfer from "../../../src/renderer/src/components/StressPlanTransfer.vue";
import { prepareTransfer, readTransfer, referenceKey, resolveTransfer, transferLimit } from "../../../src/renderer/src/execution/stressTransfer.js";
import { stressCaseChoices } from "../../../src/renderer/src/execution/stressTargets.js";
import { suiteCaseChoices, testingEnvironments } from "../../../src/shared/testing.js";

enableAutoUnmount(afterEach);
const workflow = { kind: "workflow" as const, workflowId: "source-workflow" };
const testCase = { kind: "case" as const, collectionId: "c", apiId: "a", caseId: "seat" };
const source = { formatVersion: 1 as const, id: "old-id", name: "Booking", updatedAt: 1,
  plan: StressPlanSchema.parse({ formatVersion: 1, target: testCase, environmentId: "secret-environment",
    scenarios: [{ name: "Reserve", weight: 3, target: testCase }, { name: "Lookup", weight: 2,
      target: { ...workflow, inputs: { account: { password: "secret" } } } }],
    lifecycle: { setup: { workflowId: "prepare", inputs: { key: "secret" } }, teardown: { workflowId: "cleanup", inputs: { token: "secret" } } },
    dataAllocation: { mode: "per-vu", exhaustion: "stop" }, load: { kind: "constant-vus", vus: 2 }, maxVus: 2, termination: { maxIterations: 20 },
  }) };
const id = (action: string) => '[data-testid="stress-transfer-' + action + '"]';
async function selectFile(view: VueWrapper, data: unknown, size = 512) {
  const picker = view.get(id("file"));
  Object.defineProperty(picker.element, "files", { configurable: true, value: [{ size, text: async () => JSON.stringify(data) }] });
  await picker.trigger("change");
  await flushPromises();
}
describe("stress plan transfer", () => {
  it.each(["local", "online"] as const)("resolves %s base and inherited variants before checking row bindings and protocol", async mode => {
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    const save = vi.fn();
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    project.environments = [{ id: "dev-id", name: "dev" }, { id: "stage-id", name: "stage" }, { id: "child", name: "child", extends: "dev" }]
      .map(env => ({ ...env, variables: { token: "secret" }, baseUrls: {} }));
    const envs = testingEnvironments(project);
    expect(envs[2]).toEqual({ id: "child", name: "child", chain: ["child", "dev"] });
    const api = project.collections[0]!.apis[0]!;
    const datasetId = crypto.randomUUID();
    project.datasets = [{ id: datasetId, formatVersion: 1, name: "Rows", columns: ["n"], rows: [1, 2, 3, 4].map(n => ({ n })) }];
    api.cases[0]!.name = "Base";
    api.cases.push({ ...api.cases[0]!, scope: "dev", name: "Dev", dataDriver: { kind: "dataset", datasetId } });
    const owner = { workspaceId: "11", groupId: "22", projectId: project.id };
    const targets = stressCaseChoices(suiteCaseChoices(project, owner));
    expect(targets).toHaveLength(1);
    const choice = targets[0]!, variants = choice.variants!;
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: choice.target, dataAllocation: { mode: "global", exhaustion: "stop" },
      load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } });
    const transfer = prepareTransfer(mode === "local" ? "online" : "local", { ...source, plan }, []);
    const view = mount(StressPlanTransfer, { props: { mode, revision: "1", targets, plans: [], envs, environmentId: "child", disabled: false, save }, global: { plugins: [i18n] } });
    await selectFile(view, transfer);
    await view.get(id("environment")).setValue("id:dev-id");
    expect(view.get(id("confirm")).attributes("disabled")).toBeUndefined();
    expect(view.get(id("target-0")).text()).toContain("Dev");
    expect(view.text()).toContain("可用 4 行");
    await view.get(id("environment")).setValue("id:stage-id");
    expect(view.get(id("confirm")).attributes("disabled")).toBeDefined();
    expect(view.get(id("target-0")).text()).toContain("Base");
    await view.get(id("environment")).setValue("follow");
    await view.get(id("confirm")).trigger("click");
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]![1].environmentId).toBeUndefined();
    await view.setProps({ targets: [{ ...choice, dataRows: 4, variants: [variants[1]!] }] });
    await selectFile(view, transfer);
    await view.get(id("environment")).setValue("id:stage-id");
    expect(view.get(id("confirm")).attributes("disabled")).toBeDefined();
    expect(view.text()).toContain("目标缺失");
    await view.get(id("environment")).setValue("id:child");
    expect(view.get(id("confirm")).attributes("disabled")).toBeUndefined();
    await view.get(id("cancel")).trigger("click");
    await view.setProps({ targets: [{ ...choice, dataRows: 4, variants: [variants[0]!, { ...variants[1]!, http: false }] }] });
    await selectFile(view, transfer);
    await view.get(id("environment")).setValue("id:dev-id");
    expect(view.get(id("confirm")).attributes("disabled")).toBeDefined();
    expect(view.text()).toContain("目标缺失");
  });
  it("remaps every reference by full identity and keeps data semantics without carrying input values", () => {
    const transfer = prepareTransfer("local", source, []);
    expect(JSON.stringify(transfer)).not.toMatch(/secret|old-id|inputs|password/);
    expect(source.plan.lifecycle?.setup?.inputs).toEqual({ key: "secret" });
    expect(transfer.hints.map(row => row.omitted)).toEqual([0, 1, 1, 1]);
    const choices = [{ label: "Case", target: { ...testCase, collectionId: "d" }, dataRows: 3 },
      ...["lookup", "start", "end"].map(workflowId => ({ label: workflowId, target: { ...workflow, workflowId } }))];
    const keys = choices.map(item => referenceKey(item.target));
    expect(resolveTransfer(transfer, choices, [referenceKey(testCase), ...keys.slice(1)]).error).toBe("missing");
    expect(resolveTransfer(transfer, choices, keys.slice(0, -1)).error).toBe("missing");
    expect(resolveTransfer(transfer, [{ ...choices[0]!, dataRows: 0 }, ...choices.slice(1)], keys).error).toBe("unbound");
    const result = resolveTransfer(transfer, choices, keys, "dest");
    expect(result.plan).toMatchObject({ target: { collectionId: "d" }, environmentId: "dest",
      scenarios: [{ name: "Reserve", weight: 3, target: { collectionId: "d" } }, { name: "Lookup", target: { workflowId: "lookup" } }],
      lifecycle: { setup: { workflowId: "start" }, teardown: { workflowId: "end" } },
      dataAllocation: { mode: "per-vu", exhaustion: "stop" } });
    for (const plan of [source.plan, { ...transfer.plan, environmentId: "prod" }, { ...transfer.plan, trustedOrigins: [] },
      { ...transfer.plan, partition: { id: crypto.randomUUID(), index: 1, count: 2 } },
      { ...transfer.plan, lifecycle: { setup: { workflowId: "prepare", inputs: { secret: true } } } }]) {
      expect(() => readTransfer(JSON.stringify({ ...transfer, plan }))).toThrow();
    }
  });
  it.each(["local", "online"] as const)("exports %s with the new suffix and the original portable format", async mode => {
    const { i18n } = createI18nInstance();
    const view = mount(StressPlanTransfer, { props: { mode, revision: "1", targets: [], plans: [source], selected: source.id,
      envs: [], disabled: false, save: vi.fn() }, global: { plugins: [i18n] } });
    const url = vi.fn(() => "blob:transfer"), revoke = vi.fn();
    let filename = "";
    const click = vi.spyOn(HTMLAnchorElement.prototype,"click").mockImplementation(function(this: HTMLAnchorElement){filename = this.download;});
    vi.stubGlobal("URL", class extends URL { static createObjectURL = url; static revokeObjectURL = revoke; });
    vi.useFakeTimers();
    try {
      await view.get(id("export")).trigger("click");
      await view.get(id("confirm")).trigger("click");
      expect(filename).toBe("Booking.apitern-stress.json");
      expect(prepareTransfer(mode, source, []).format).toBe("apicc-stress-plan-v1");
      vi.advanceTimersByTime(1000);
      expect(revoke).toHaveBeenCalledWith("blob:transfer");
    } finally { vi.runOnlyPendingTimers(); vi.useRealTimers(); click.mockRestore(); vi.unstubAllGlobals(); }
  });
  it.each(["local", "online"] as const)("names ApiTern in both locales when %s import fails", async mode => {
    const { i18n } = createI18nInstance();
    const save = vi.fn();
    const view = mount(StressPlanTransfer, { props: { mode, revision: "1", targets: [], plans: [], envs: [], disabled: false, save }, global: { plugins: [i18n] } });
    for (const locale of ["zh-CN", "en"] as const) {
      i18n.global.locale.value = locale;
      await selectFile(view, {}, transferLimit + 1);
      expect(view.text()).toContain("ApiTern");
      expect(view.text()).toContain("1 MiB");
      await view.get(id("cancel")).trigger("click");
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("shows a localized preview, blocks stale confirmation, rejects oversized input and cancels without writing", async () => {
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    const save = vi.fn();
    const view = mount(StressPlanTransfer, { props: { mode: "online", revision: "1", targets: [], plans: [], envs: [], disabled: false, save }, global: { plugins: [i18n] } });
    const transfer = prepareTransfer("local", source, []);
    await selectFile(view, transfer, transferLimit + 1);
    expect(view.text()).toContain("1 MiB");
    await view.get(id("cancel")).trigger("click");
    await selectFile(view, transfer);
    expect(view.get(id("preview")).text()).toContain("Reserve · 权重 3");
    expect(view.text()).toContain("每个 VU 固定一行 · 耗尽停止");
    expect(view.text()).toContain("已排除 1 项输入");
    expect(view.get(id("confirm")).attributes("disabled")).toBeDefined();
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(view.text()).toContain("A target is missing");
    await view.setProps({ revision: "2" });
    expect(view.text()).toContain("Open a new preview");
    expect(view.find(id("confirm")).exists()).toBe(false);
    await view.get(id("cancel")).trigger("click");
    expect(save).not.toHaveBeenCalled();
  });
  it("does not submit if the destination changes during the final check or another writer creates the name", async () => {
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "en";
    let finish!: () => void;
    const refresh = () => new Promise<void>(done => { finish = done; });
    const save = vi.fn();
    const plan = StressPlanSchema.parse({ formatVersion: 1, target: workflow, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 1 } });
    const transfer = prepareTransfer("online", { ...source, plan }, []);
    const view = mount(StressPlanTransfer, { props: { mode: "local", revision: "1", targets: [{ label: "Lookup", target: workflow }],
      plans: [], envs: [], disabled: false, save, refresh }, global: { plugins: [i18n] } });
    await selectFile(view, transfer);
    await view.get(id("environment")).setValue("follow");
    await view.get(id("confirm")).trigger("click");
    expect(view.get(id("cancel")).attributes("disabled")).toBeDefined();
    await view.setProps({ plans: [source] });
    finish(); await flushPromises();
    expect(view.text()).toContain("A plan with this name exists");
    await view.get(id("name")).setValue("Other");
    await view.get(id("confirm")).trigger("click");
    await view.setProps({ revision: "2" });
    finish(); await flushPromises();
    expect(view.text()).toContain("Open a new preview");
    expect(save).not.toHaveBeenCalled();
  });
  it("saves only new IDs in both real panel stores, requires explicit environment and alternate name, and clears approvals", async () => {
    const f = await contractAssetFixture();
    const flow = await f.api.wfCreate({ locator: f.projectLocator, name: "Local flow" });
    const target = { ...workflow, workflowId: flow.id };
    const original = await f.api.stressPlansSave(f.projectLocator, { name: "Booking", plan: StressPlanSchema.parse({
      formatVersion: 1, target: { ...target, inputs: { password: "secret" } }, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 },
    }) });
    const local = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
    await local.openLibrary(f.projectLocator);
    await local.openPlan(original.id);
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    const global = { plugins: [i18n] };
    const left = mount(StressPanel, { props: { stress: local, projectLocator: f.projectLocator, catalogReady: true, cases: [], workflows: [flow], envs: [],
      targets: [{ label: "Local flow", target }], reportError: (e: unknown) => { throw e; } }, global });
    const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
    const onlineId = crypto.randomUUID();
    project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: onlineId, name: "Online flow", status: "enabled", nodes: [{ id: "noop", kind: "noop" }], edges: [] }];
    const existing = { formatVersion: 1 as const, id: "saved", name: "Existing", updatedAt: 1,
      plan: StressPlanSchema.parse({ ...original.plan, target: { kind: "workflow", workflowId: onlineId } }) };
    project.stressPlans = [existing];
    let writes = 0;
    const execution = createOnlineExecutionStore({ onlineExecution: async input => {
      if (input.operation !== "saveProject") throw Error("unexpected");
      writes++;
      return { ...execution.view!, project: input.project, assets: { ...execution.view!.assets, version: "2" } };
    } });
    const context = { serverId: "https://control.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
    execution.activate(context); execution.setVisible(true); execution.project = project; execution.saved = JSON.stringify(project);
    execution.view = { project, problems: [], assets: { ...context.scope, format: "contract-files-v1", contractProjectId: project.id, version: "1", manifestHash: "a".repeat(64), files: [] } };
    const right = mount(OnlineStressPanel, { props: { execution }, global });
    try {
      await left.get(id("export")).trigger("click");
      expect(left.get(id("preview")).text()).toContain("已排除 1 项输入");
      await left.get(id("cancel")).trigger("click");
      await right.get('[data-plan-id="saved"]').trigger("click");
      const origin = "http://127.0.0.1:8123";
      await right.get('[data-testid="online-stress-origins"]').setValue(origin);
      await right.get('[data-testid="online-stress-confirm"]').trigger("click");
      await selectFile(right, prepareTransfer("local", original, []));
      await right.get(id("target-0")).setValue(referenceKey({ ...workflow, workflowId: onlineId }));
      expect(right.get(id("confirm")).attributes("disabled")).toBeDefined();
      await right.get(id("environment")).setValue("follow");
      expect(writes).toBe(0);
      expect(execution.isStressConfirmed(existing.plan, existing.id)).toBe(true);
      expect(execution.stressConfirmedOrigins).toEqual([origin]);
      await right.get(id("confirm")).trigger("click");
      await flushPromises();
      expect(writes).toBe(1);
      const plans = execution.project!.stressPlans!;
      expect(plans).toHaveLength(2);
      expect(plans).toContainEqual(existing);
      const onlinePlan = plans.find(plan => plan.name === original.name)!;
      expect(onlinePlan.id).not.toBe(existing.id);
      expect(onlinePlan.id).not.toBe(original.id);
      expect(onlinePlan.plan.target).toEqual({ kind: "workflow", workflowId: onlineId });
      expect(execution.isStressConfirmed(onlinePlan.plan, onlinePlan.id)).toBe(false);
      expect(execution.stressConfirmedOrigins).toEqual([]);
      local.planConfirmedOrigins = ["https://old.test"];
      await selectFile(left, prepareTransfer("online", onlinePlan, []));
      await left.get(id("target-0")).setValue(referenceKey(target));
      await left.get(id("environment")).setValue("follow");
      expect(left.get(id("preview")).text()).toContain("已有同名计划");
      expect(left.get(id("confirm")).attributes("disabled")).toBeDefined();
      await left.get(id("name")).setValue("Booking copy");
      expect(local.planConfirmedOrigins).toEqual(["https://old.test"]);
      await left.get(id("confirm")).trigger("click");
      await flushPromises();
      const copies = await f.api.stressPlansList(f.projectLocator);
      expect(copies).toHaveLength(2);
      expect(copies).toContainEqual(original);
      expect(copies.find(item => item.name === "Booking copy")).toMatchObject({ id: local.savedPlanId, plan: { target } });
      expect(local.planConfirmedOrigins).toEqual([]);
    } finally { execution.setVisible(false); }
  });
});

it("shows lane schedules on import without representing the reservation as weighted traffic",async()=>{
  const { i18n } = createI18nInstance();
  i18n.global.locale.value="zh-CN";
  const plan=StressPlanSchema.parse({ formatVersion:1,target:workflow,load:{kind:"constant-vus",vus:160},maxVus:160,
    termination:{durationMs:60000},scenarios:[{name:"Orders",target:workflow,weight:1,
      schedule:{delayMs:15000,load:{kind:"constant-arrival",rate:25},maxVus:160,termination:{durationMs:45000}}}] });
  const transfer=prepareTransfer("online",{...source,plan},[]);
  const view=mount(StressPlanTransfer,{props:{mode:"local",revision:"1",targets:[{label:"A",target:workflow}],
    plans:[],envs:[],disabled:false,save:vi.fn()},global:{plugins:[i18n]}});
  await selectFile(view,transfer);
  expect(view.text()).toContain("独立负载");
  expect(view.text()).toContain("25 次迭代/秒");
  expect(view.text()).toContain("15 秒");
  expect(view.text()).toContain("45 秒");
  expect(view.text()).not.toContain("权重 1");
});
