// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { ContractWorkspaceSchema, StressPlanSchema } from "@apitern/core/schema";
import type { ContractProject } from "@apitern/core";
import { defaultPolicyConfig } from "@apitern/execution/contract";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createOnlineExecutionStore } from "../../../src/renderer/src/stores/onlineExecution.js";
import { createOnlineProjectAdapter } from "../../../src/renderer/src/stores/onlineProjectAdapter.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import OnlineStressPanel from "../../../src/renderer/src/components/online/OnlineStressPanel.vue";
import OnlineRunLaunch from "../../../src/renderer/src/components/online/OnlineRunLaunch.vue";
import type { OnlineExecutionInput, OnlineProjectView } from "../../../src/shared/online/execution.js";

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());
const origin = "https://example.test";
const context = { serverId: "https://control.test/api/v1", ownerId: "7", scope: { workspaceId: "11", groupId: "22", projectId: "33" } };
const field = (key: string) => '[data-testid="online-stress-' + key + '"]';
const workflowId = "00000000-0000-4000-8000-000000000091";
function projectFixture() {
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  project.workflows = [{ executionVersion: 2 as const, inputs: {}, outputs: {}, limits: { maxConcurrency: 4, timeoutMs: 300000 }, id: workflowId, name: "Flow", status: "enabled", nodes: [{ id: "noop", kind: "noop" }], edges: [] }];
  const plan = StressPlanSchema.parse({ formatVersion: 1, target: { kind: "workflow", workflowId }, maxVus: 4,
    load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 }, dataPolicy: "node-selection" });
  project.stressPlans = ["A", "B"].map(id => ({ formatVersion: 1, id, name: "Plan " + id, plan: structuredClone(plan), updatedAt: 1 }));
  return project;
}
async function fixture(project = projectFixture(), gate?: Promise<void>) {
  const calls: OnlineExecutionInput[] = [];
  const view = (value: ContractProject, version: string): OnlineProjectView => ({ project: value, problems: [], assets: {
    ...context.scope, format: "contract-files-v1", contractProjectId: value.id, version, manifestHash: "a".repeat(64), files: [] } });
  const store = createOnlineExecutionStore({ stressPreflight: createMemoryApi().stressPreflight, onlineExecution: async input => {
    calls.push(input);
    if (input.operation === "saveProject") {
      await gate;
      return view(input.project, String(Number(input.expectedVersion) + 1));
    }
    if (input.operation === "run") return { location: {kind: "local"}, runId: input.runId, snapshotId: "66",
      manifestHash: "a".repeat(64), runtimeCompatibilityId: "test", scriptTimeoutMs: 3000,
      output: {kind: "stress-failure", error: "worker-failed", started: false, requests: {started: 0, completed: 0}} };
    throw Error("unexpected operation");
  } });
  store.activate(context); store.setVisible(true);
  store.acceptDirectoryView(context, view(project, "1"));
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  const global = { plugins: [i18n] };
  const panel = mount(OnlineStressPanel, { props: {execution: store}, global });
  const input = (key: string) => panel.get<HTMLInputElement>(field(key));
  const click = async (key: string) => { await panel.get(field(key)).trigger("click"); await flushPromises(); };
  const launch = async () => {
    const adapter = createOnlineProjectAdapter(store, createMemoryApi(), () => false, () => false);
    const run = mount(OnlineRunLaunch, {props:{execution:store, adapter, reportError:vi.fn()}, global});
    await run.get('[data-testid="launch-kind"]').setValue("stress");
    await run.get('[data-testid="launch-target"]').setValue(true); await flushPromises();
    return { run, adapter };
  };
  const update = async (change: (plans: NonNullable<ContractProject["stressPlans"]>) => void) => {
    const next = structuredClone(project);
    change(next.stressPlans!);
    store.latestView = view(next, "2"); store.openUpdatePreview();
    expect(store.applyUpdatePreview()).toBe(true); await flushPromises();
  };
  await panel.get('[data-plan-id="A"]').trigger("click"); await flushPromises();
  return { store, panel, input, click, calls, update, i18n, launch, view };
}

it("RA-14 protects both a parked edit and a different current edit from deletion", async () => {
  const f = await fixture();
  try {
    await f.input("name").setValue("Changed A");
    await f.panel.get('[data-plan-id="B"]').trigger("click"); await flushPromises();
    await f.input("name").setValue("Changed B");
    await f.panel.get('[data-more-id="A"]').trigger("click");
    expect(f.input("delete").attributes("disabled")).toBeDefined();
    expect(f.panel.find(field("delete-confirm")).exists()).toBe(false);
    await f.panel.get('[data-plan-id="A"]').trigger("click"); await flushPromises();
    expect(f.input("name").element.value).toBe("Changed A");
    await f.panel.get('[data-plan-id="B"]').trigger("click"); await flushPromises();
    expect(f.input("name").element.value).toBe("Changed B");
    expect(f.calls.filter(item => item.operation === "saveProject")).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});

it("follows an applied rename without a write and closes a clean remotely deleted plan", async () => {
  const f = await fixture();
  try {
    const list = f.panel.get(".plans").element; list.scrollTop = 18;
    await f.update(plans => { plans[0]!.name = "Remote A"; });
    expect(f.input("name").element.value).toBe("Remote A");
    expect(f.input("save").attributes("disabled")).toBeDefined();
    expect(list.scrollTop).toBe(18);
    const next = projectFixture(); next.stressPlans!.shift();
    f.store.acceptDirectoryView(context, f.view(next, "3")); await flushPromises();
    expect(f.panel.find(field("name")).exists()).toBe(false);
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it.each(["modified", "deleted"])("keeps the draft and only saves a new ID when the remote plan was %s", async change => {
  const f = await fixture();
  try {
    await f.input("name").setValue("My draft");
    await f.update(plans => { if (change === "deleted") plans.shift(); else plans[0]!.name = "Remote A"; });
    expect(f.input("name").element.value).toBe("My draft");
    expect(f.input("save").attributes("disabled")).toBeDefined();
    await f.click("save"); expect(f.calls).toHaveLength(0);
    expect(f.panel.get(field("conflict")).text()).toContain(change === "deleted" ? "删除" : "修改");
    await f.click("save-as");
    expect(f.calls).toMatchObject([{operation: "saveProject", expectedVersion: "2"}]);
    const plans = f.store.project!.stressPlans!;
    expect(plans.find(p => p.id === "A")?.name).toBe(change === "deleted" ? undefined : "Remote A");
    expect(plans.at(-1)!.name).toBe("My draft");
    expect(plans.at(-1)!.id).not.toBe("A");
    expect(f.input("save").attributes("disabled")).toBeDefined();
  } finally { f.store.setVisible(false); }
});
it("keeps an unrelated remote edit and the original list order when saving a draft", async () => {
  const f = await fixture();
  try {
    await f.input("name").setValue("Edited A");
    await f.update(plans => { plans[1]!.name = "Remote B"; });
    await f.click("save");
    expect(f.calls).toMatchObject([{operation: "saveProject", expectedVersion: "2", project: {stressPlans:[{name:"Edited A"}, {name:"Remote B"}]}}]);
  } finally { f.store.setVisible(false); }
});
it.each(["active", "parked"])("protects raw invalid inputs across a remote rename and discards them only on cancel (%s)", async state => {
  const f = await fixture();
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  try {
    await f.input("origins").setValue(origin); await f.click("confirm");
    expect(f.store.stressConfirmedOrigins).toEqual([origin]);
    await f.click("advanced"); await f.panel.get('[data-testid="stress-add-input"]').trigger("click");
    const row = f.panel.findAll(".input-row input");
    await row[1]!.setValue("alpha");
    expect(f.panel.vm.confirmLeave()).toBe(true);
    expect(f.store.stressConfirmedOrigins).toEqual([]);
    if (state === "parked") {
      await f.panel.get('[data-plan-id="B"]').trigger("click"); await flushPromises();
      expect(f.input("name").element.value).toBe("Plan B");
      expect(f.panel.findAll(".input-row input")).toHaveLength(0);
    }
    await f.update(plans => { plans[0]!.name = "Remote A"; });
    if (state === "parked") {
      await f.panel.get('[data-plan-id="A"]').trigger("click"); await flushPromises();
    }
    expect(ask).not.toHaveBeenCalled();
    expect(f.input("name").element.value).toBe("Plan A");
    expect(f.panel.findAll<HTMLInputElement>(".input-row input")[1]!.element.value).toBe("alpha");
    expect(f.store.stressConfirmedOrigins).toEqual([]);
    expect(f.input("save").attributes("disabled")).toBeDefined();
    expect(f.input("save-as").attributes("disabled")).toBeDefined();
    await f.click("cancel");
    expect(f.input("name").element.value).toBe("Remote A");
    await f.click("advanced");
    expect(f.panel.findAll(".input-row input")).toHaveLength(0);
    expect(f.panel.vm.confirmLeave()).toBe(true);
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it("maps explicit data policies in both directions when a target change is accepted or undone", async () => {
  const f = await fixture();
  try {
    const select = f.panel.get<HTMLSelectElement>(field("target"));
    const change = async () => {
      await select.setValue(select.element.options[1]!.value);
      await f.panel.get('[data-testid="stress-target-apply"]').trigger("click");
    };
    await change();
    expect(f.input("save").attributes("disabled")).toBeUndefined();
    await f.panel.get('[data-testid="stress-target-undo"]').trigger("click");
    expect(f.panel.vm.confirmLeave()).toBe(true);
    await change(); await f.click("save");
    expect(f.store.project!.stressPlans![0]!.plan).toMatchObject({target:{kind:"case"},dataPolicy:"vu-round-robin"});
  } finally { f.store.setVisible(false); }
});
it("saves one allocated case plan, replacing an explicit legacy policy and keeping the cycle choice", async () => {
  const project = projectFixture(), collection = project.collections[0]!, api = collection.apis[0]!, item = api.cases[0]!;
  const datasetId = "00000000-0000-4000-8000-000000000095";
  project.datasets = [{ id: datasetId, formatVersion: 1, name: "Rows", columns: ["n"], rows: [{ n: 1 }, { n: 2 }] }];
  item.dataDriver = { kind: "dataset", datasetId };
  const plan = project.stressPlans![0]!.plan;
  plan.target = { kind: "case", collectionId: collection.id, apiId: api.contract.id, caseId: item.id };
  plan.dataPolicy = "vu-round-robin";
  const f = await fixture(project);
  try {
    expect(f.panel.text()).toContain("可用 2 行");
    await f.input("allocation").setValue("per-vu");
    await f.input("allocation").setValue("legacy");
    expect(f.input("save").attributes("disabled")).toBeDefined();
    await f.input("allocation").setValue("per-vu");
    await f.input("exhaustion").setValue("cycle");
    expect(f.panel.text()).toContain("循环后多个 VU 可能使用同一行");
    await f.click("save");
    expect(f.calls).toHaveLength(1);
    const saved = f.store.project!.stressPlans![0]!.plan;
    expect(saved.dataAllocation).toEqual({ mode: "per-vu", exhaustion: "cycle" });
    expect(saved.dataPolicy).toBeUndefined();
    expect(f.input("allocation").element.value).toBe("per-vu");
    expect(f.input("exhaustion").element.value).toBe("cycle");
  } finally { f.store.setVisible(false); }
});
it("offers rename, draft copy and a cancellable delete pinned to the confirmed version", async () => {
  const f = await fixture();
  try {
    const open = async () => { await f.panel.get('[data-more-id="A"]').trigger("click"); };
    expect(f.panel.find('[data-more-id="A"]').exists()).toBe(true);
    await open(); await f.click("copy");
    expect(f.input("name").element.value).toContain("Plan A");
    await f.click("cancel"); await open(); await f.click("rename");
    await f.input("name").setValue("Renamed"); await f.click("save");
    expect(f.store.project!.stressPlans![0]!.name).toBe("Renamed");
    await open(); await f.click("delete"); expect(f.panel.get(field("delete-prompt")).text()).toContain("Renamed");
    await f.click("keep"); expect(f.calls).toHaveLength(1);
    await open(); await f.click("delete");
    const next = projectFixture(); next.stressPlans![0]!.name = "Remote A";
    f.store.acceptDirectoryView(context, f.view(next, "3")); await flushPromises();
    expect(f.panel.find(field("delete-confirm")).exists()).toBe(false);
    await open(); await f.click("delete"); await f.click("delete-confirm");
    expect(f.calls.at(-1)).toMatchObject({operation:"saveProject", expectedVersion:"3", project:{stressPlans:[{id:"B"}]}});
    expect(f.panel.find('[data-plan-id="A"]').exists()).toBe(false);
    expect(f.panel.find(field("name")).exists()).toBe(false);
  } finally { f.store.setVisible(false); }
});
it("rejects deletes while a job is active, even after its plan definition changes", async () => {
  const f = await fixture();
  try {
    const ref = {agentId:"7",jobId:"100",executionId:"200"};
    f.store.submissions = [{ context, runId:"run-1", target:{kind:"stress",stressPlanId:"A"}, location:{kind:"agent",agentId:"7"},
      submittedAt:"2026-12-12T12:00:00.000Z", pending:false, error:"", agentRef:ref,
      job:{...ref,scope:context.scope,view:"active-status",state:"running",executionReleased:false,canCancel:true,cancelState:"none"} }];
    await f.update(plans => { plans[0]!.plan.load = {kind:"constant-vus",vus:2}; });
    const item = f.store.project!.stressPlans![0]!;
    await f.panel.get('[data-more-id="A"]').trigger("click");
    expect(f.input("delete").attributes("disabled")).toBeDefined();
    await expect(f.store.writeStressPlan(item, undefined, "2")).rejects.toThrow();
    expect(f.calls).toHaveLength(0);
    await f.panel.setProps({readOnly:true});
    expect(f.panel.get('[data-more-id="B"]').attributes("disabled")).toBeDefined();
  } finally { f.store.setVisible(false); }
});
it("dismisses an unseen delete prompt on search and requires a new confirmation to run", async () => {
  const f = await fixture();
  try {
    await f.input("origins").setValue(origin);
    await f.click("confirm");
    await f.panel.get('[data-more-id="B"]').trigger("click");
    await f.click("delete");
    await f.panel.get(".search").setValue("Plan A");
    expect(f.input("confirm").attributes("disabled")).toBeUndefined();
    expect(f.input("run").attributes("disabled")).toBeDefined();
    await f.panel.get(".search").setValue("");
    expect(f.panel.find(field("delete-confirm")).exists()).toBe(false);
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it("does not revive a confirmation after a project policy change and reversion", async () => {
  const f = await fixture();
  try {
    const plan = f.store.project!.stressPlans![0]!.plan;
    f.store.stressWorkerCount = 2; f.store.confirmStressOrigins(plan, [origin], "A");
    const initial = f.store.agents;
    f.store.agents = {agents:[], defaultAgentId:null, canManageScripts:false, policyVersion:"1", policy:{...defaultPolicyConfig,maxStressWorkers:1}};
    f.store.agents = initial;
    expect(f.store.isStressConfirmed(plan, "A")).toBe(false);
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it("never reuses a confirmation after restoring a worker count, inherited environment or version", async () => {
  const f = await fixture();
  try {
    const plan = f.store.project!.stressPlans![0]!.plan;
    for (const change of [
      () => { f.store.stressWorkerCount = 2; f.store.stressWorkerCount = 1; },
      () => { f.store.environmentId = f.store.project!.environments[0]!.id; f.store.environmentId = undefined; },
      () => { const previous = f.store.view!; f.store.view = f.view(projectFixture(), "2"); f.store.view = previous; },
    ]) {
      f.store.confirmStressOrigins(plan, [origin], "A");
      expect(f.store.isStressConfirmed(plan, "A")).toBe(true);
      change();
      await expect(f.store.run({kind:"stress", plan}, "A")).rejects.toThrow("stress-confirmation-required");
      expect(f.store.stressConfirmedOrigins).toEqual([]);
    }
    f.store.confirmStressOrigins(plan, [origin], "A");
    await expect(f.store.run({kind:"stress", plan}, "B")).rejects.toThrow("stress-confirmation-required");
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it("isolates visible target lists and applies the same worker limit and blank-origin rule to both entries", async () => {
  const f = await fixture(), {run, adapter} = await f.launch();
  try {
    f.store.agents = {agents:[], defaultAgentId:null, canManageScripts:false, policyVersion:"1", policy:{...defaultPolicyConfig, maxStressWorkers:2}};
    await flushPromises();
    expect(f.input("confirm").attributes("disabled")).toBeDefined();
    expect(run.get(".stress-launch input[type=number]").attributes("max")).toBe("2");
    await f.input("origins").setValue(origin);
    await run.get(".stress-launch input:not([type=number])").setValue("https://different.test");
    await f.click("confirm");
    expect(f.input("run").attributes("disabled")).toBeUndefined();
    expect(run.get('[data-testid="run-btn"]').attributes("disabled")).toBeDefined();
    await run.get('[data-testid="launch-stress-confirm"]').trigger("click");
    expect(f.input("run").attributes("disabled")).toBeDefined();
    expect(run.get('[data-testid="run-btn"]').attributes("disabled")).toBeUndefined();
    f.store.stressWorkerCount = 3; await flushPromises();
    expect(run.get('[data-testid="launch-stress-confirm"]').attributes("disabled")).toBeDefined();
    expect(f.input("confirm").attributes("disabled")).toBeDefined();
    await run.get('[data-testid="run-btn"]').trigger("click");
    expect(f.calls).toHaveLength(0);
  } finally { adapter.stop(); f.store.setVisible(false); }
});
it("shows the plan's effective local concurrency and does not mistake the admission RPS bound for a configured rate", async () => {
  const f = await fixture();
  try {
    // 4 VUs × 4 leaf requests per workflow. Admission must check both sides of that bound.
    f.store.agents = {agents:[], defaultAgentId:null, canManageScripts:false, policyVersion:"1", policy:{...defaultPolicyConfig,maxStressRequestConcurrency:16}};
    await flushPromises();
    expect(f.input("preview").text()).toContain("请求并发 ≤ 16 请求");
    expect(f.input("preview").text()).not.toContain("超出当前准入上限");
    expect(f.input("preview").text()).toContain("未设置请求速率上限");
    f.store.agents = {...f.store.agents, policyVersion:"2", policy:{...defaultPolicyConfig,maxStressRequestConcurrency:15}};
    await f.input("origins").setValue(origin);
    expect(f.input("confirm").attributes("disabled")).toBeDefined();
    expect(f.input("preview").text()).toContain("准入上限");
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it("previews effective case and lifecycle origins, marks unknowns and requires explicit authorization", async () => {
  const project = projectFixture();
  const collection = project.collections[0]!, asset = collection.apis[0]!, testCase = asset.cases[0]!;
  const plan = project.stressPlans![0]!.plan;
  const env = project.environments[0]!;
  env.baseUrls[collection.id] = "https://env.test/hidden";
  plan.environmentId = env.id;
  plan.target = { kind:"case", collectionId:collection.id, apiId:asset.contract.id, caseId:testCase.id };
  plan.dataPolicy = "vu-round-robin";
  testCase.requestOverride = {...asset.contract.request, baseUrl:""};
  const two = { ...testCase, id:"two", requestOverride:{...asset.contract.request,baseUrl:"https://setup.test/internal"} };
  const three = { ...testCase, id:"three", requestOverride:{...asset.contract.request,baseUrl:"https://{{dynamic}}/private"} };
  asset.cases.push(two,three);
  project.workflows[0]!.nodes = [two,three].map(c => ({kind:"request",id:c.id,apiId:asset.contract.id,caseId:c.id}));
  plan.lifecycle = {setup:{workflowId}};
  const f = await fixture(project), {run, adapter} = await f.launch();
  try {
    for (const panel of [f.panel, run]) {
      expect(panel.text()).toContain("https://env.test");
      expect(panel.text()).toContain("https://setup.test");
      expect(panel.text()).toContain("动态");
      expect(panel.text()).not.toContain("/internal");
      expect(panel.text()).not.toContain("/hidden");
    }
    expect(f.input("origins").element.value).toBe("");
    await f.click("use-origins");
    expect(f.input("origins").element.value).toContain("https://setup.test");
    expect(f.store.stressConfirmedOrigins).toEqual([]);
    await f.click("confirm"); await f.click("run");
    expect(f.calls).toMatchObject([{operation:"run", environmentId:env.id, runConfig:{stress:{confirmedTargetOrigins:["https://env.test","https://setup.test"]}}}]);
    f.i18n.global.locale.value = "en"; await flushPromises();
    expect(run.text()).toContain("redirect");
  } finally { adapter.stop(); f.store.setVisible(false); }
});
it("reviews and retries a one-worker trial without changing the saved load, lifecycle, inputs or normal worker count", async () => {
  const project = projectFixture();
  const plan = project.stressPlans![0]!.plan;
  plan.target = {kind:"workflow", workflowId, inputs:{account:"sample"}};
  plan.lifecycle = {setup:{workflowId}, teardown:{workflowId}};
  plan.load = {kind:"constant-arrival", rate:2};
  plan.termination = {durationMs:10000};
  plan.warmupMs = 1000; plan.thinkTimeMs = 30; plan.pacingMs = 200;
  plan.thresholds = {maxP95Ms:50};
  plan.stopPolicy = {windowSeconds:2,consecutiveWindows:3,minSamples:1,maxDropRate:0.2};
  plan.environmentId = project.environments[0]!.id;
  const original = structuredClone(plan);
  const f = await fixture(project);
  try {
    await f.input("workers").setValue(3);
    await f.input("origins").setValue(origin);
    await f.click("confirm");
    expect(f.store.isStressConfirmed(original, "A")).toBe(true);
    await f.click("trial");
    expect(f.store.stressConfirmedOrigins).toEqual([]);
    expect(f.panel.find(field("run")).exists()).toBe(false);
    const preview = f.input("preview");
    expect(preview.text()).toContain("已保存版本 1");
    expect(preview.text()).toContain("1 VU · 1 次迭代 · 1 个工作进程");
    expect(preview.find(field("trial-drain")).exists()).toBe(false);
    expect(preview.text()).toContain("多次请求");
    expect(preview.text()).toContain("准备和清理");
    expect(f.input("confirm-trial").text()).toContain("开始试跑");
    f.i18n.global.locale.value = "en"; await flushPromises();
    expect(preview.text()).toContain("1 VU · 1 iteration · 1 worker");
    expect(preview.findAll(".limits span").map(item => item.text())).toContain("Request concurrency ≤ 4 requests");
    expect(preview.text()).toContain("setup and cleanup");
    await f.input("origins").setValue(origin);
    expect(f.calls).toHaveLength(0);
    expect(f.input("confirm-trial").attributes("disabled")).toBeDefined();
    await f.click("confirm");
    await f.click("confirm-trial");
    expect(f.store.stressConfirmedOrigins).toEqual([]);
    expect(f.store.submissions[0]?.target).toEqual({kind:"stress",stressPlanId:"A",stressVersion:"1",stressTrial:true});
    expect(preview.get(field("record")).text()).toContain("Trial run");
    expect(f.input("confirm-trial").text()).toContain("trial");
    expect(f.input("confirm-trial").attributes("disabled")).toBeDefined();
    await f.click("confirm");
    await f.click("confirm-trial");
    expect(f.calls).toHaveLength(2);
    for (const call of f.calls) {
      expect(call).toMatchObject({operation:"run",expectedVersion:"1",environmentId:original.environmentId,
        runConfig:{stress:{workerCount:1,trial:true,confirmedTargetOrigins:[origin]}}});
      if (call.operation !== "run" || call.target.kind !== "stress") throw new Error("expected-stress-run");
      const {thresholds, stopPolicy, ...retained} = original;
      expect(call.target.plan).toEqual({...retained,load:{kind:"constant-vus",vus:1},maxVus:1,
        termination:{maxIterations:1},warmupMs:0,thinkTimeMs:0,pacingMs:0});
    }
    await f.click("cancel-run");
    expect(f.input("workers").element.value).toBe("3");
    expect(f.input("run").attributes("disabled")).toBeDefined();
    expect(f.store.project!.stressPlans![0]!.plan).toEqual(original);
    await f.input("origins").setValue(origin); await f.click("confirm"); await f.click("run");
    expect(f.calls).toHaveLength(3);
    expect(f.calls[2]).toMatchObject({target:{plan:original}, runConfig:{stress:{workerCount:3}}});
    expect(f.calls[2]).not.toHaveProperty("runConfig.stress.trial");
    expect(f.input("record").text()).not.toContain("Trial run");
  } finally { f.store.setVisible(false); }
});
it("explains the trial drain override before authorization while preserving the zero deadline for full runs", async () => {
  const project = projectFixture();
  project.stressPlans![0]!.plan.gracefulStopMs = 0;
  const f = await fixture(project);
  try {
    expect(f.panel.find(field("trial-drain")).exists()).toBe(false);
    await f.click("trial");
    expect(f.input("trial-drain").text()).toContain("30 秒");
    expect(f.input("trial-drain").text()).toContain("排空");
    f.i18n.global.locale.value = "en"; await flushPromises();
    expect(f.input("trial-drain").text()).toContain("30 seconds");
    expect(f.calls).toHaveLength(0);
    await f.input("origins").setValue(origin); expect(f.input("confirm-trial").attributes("disabled")).toBeDefined();
    await f.click("confirm");
    await f.click("confirm-trial");
    await f.click("cancel-run");
    expect(f.panel.find(field("trial-drain")).exists()).toBe(false);
    await f.input("origins").setValue(origin); await f.click("confirm"); await f.click("run");
    expect(f.calls).toMatchObject([
      {operation:"run",target:{plan:{gracefulStopMs:30000}},runConfig:{stress:{trial:true}}},
      {operation:"run",target:{plan:{gracefulStopMs:0}}},
    ]);
  } finally { f.store.setVisible(false); }
});
it("admits the temporary load separately and abandons trial review on cancel, edit or saved version change", async () => {
  const f = await fixture();
  try {
    // A trial uses one VU but retains all four workflow request slots.
    f.store.agents = {agents:[],defaultAgentId:null,canManageScripts:false,policyVersion:"1",policy:{...defaultPolicyConfig,maxStressRequestConcurrency:4}};
    await f.input("origins").setValue(origin);
    expect(f.input("confirm").attributes("disabled")).toBeDefined();
    await f.click("trial"); await f.input("origins").setValue(origin);
    expect(f.input("confirm").attributes("disabled")).toBeUndefined();
    await f.click("confirm");
    expect(f.input("confirm-trial").attributes("disabled")).toBeUndefined();
    await f.click("cancel-run");
    expect(f.input("run").attributes("disabled")).toBeDefined();
    await f.click("trial"); await f.update(plans => { plans[0]!.name = "Remote A"; });
    expect(f.panel.find(field("confirm-trial")).exists()).toBe(false);
    await f.click("trial"); await f.input("name").setValue("Unsaved");
    expect(f.panel.find(field("confirm-trial")).exists()).toBe(false);
    expect(f.input("trial").attributes("disabled")).toBeDefined();
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it("never exchanges full and trial consent even if the saved plan already runs once", async () => {
  const project = projectFixture();
  const plan = project.stressPlans![0]!.plan;
  plan.termination = {maxIterations:1}; plan.maxVus = 1;
  const f = await fixture(project);
  try {
    for (const trial of [true,false]) {
      f.store.confirmStressOrigins(plan, [origin], "A", trial);
      await expect(f.store.run({kind:"stress",plan}, "A", !trial)).rejects.toThrow("stress-confirmation-required");
    }
    const changed = {...plan, termination:{maxIterations:9}};
    expect(() => f.store.confirmStressOrigins(changed, [origin], "A", true)).toThrow("save-before-running");
    f.store.confirmStressOrigins(plan, [origin], "A", true);
    await expect(f.store.run({kind:"stress",plan:changed}, "A", true)).rejects.toThrow("save-before-running");
    const old = f.store.view!;
    f.store.view = f.view(project, "2"); f.store.view = old;
    await expect(f.store.run({kind:"stress",plan}, "A", true)).rejects.toThrow("stress-confirmation-required");
    expect(f.calls).toHaveLength(0);
  } finally { f.store.setVisible(false); }
});
it("saves a named draft before the explicit final confirmation and links only its run receipt", async () => {
  const f = await fixture();
  try {
    await f.click("new"); expect(f.input("name").element.value).toBe("");
    await f.input("name").setValue("Named draft");
    await f.panel.get('[data-testid="stress-vus"]').setValue(3);
    expect(f.panel.get('[data-testid="online-stress-save-run"]').text()).toBe("保存并预览");
    await f.click("save-run");
    expect(f.calls).toMatchObject([{operation:"saveProject",project:{stressPlans:[{id:"A"},{id:"B"},{name:"Named draft",plan:{maxVus:3}}]}}]);
    expect(f.panel.text()).toContain("已保存版本 2");
    await f.input("origins").setValue(origin);
    expect(f.input("confirm-run").attributes("disabled")).toBeDefined();
    await f.click("confirm");
    await f.click("confirm-run");
    expect(f.calls[1]).toMatchObject({operation:"run",expectedVersion:"2"});
    await f.click("record");
    expect(f.panel.emitted("record")![0]).toEqual([f.store.submissions[0]!.runId]);
  } finally { f.store.setVisible(false); }
});
it("never authorizes the same plan ID in a second project while a save-and-run receipt is pending", async () => {
  let finish!: () => void;
  const f = await fixture(projectFixture(), new Promise<void>(resolve => { finish = resolve; }));
  try {
    await f.input("name").setValue("Submitted");
    expect(f.panel.find(field("save-run")).exists()).toBe(true);
    await f.click("save-run");
    expect(f.panel.vm.confirmLeave()).toBe(false);
    const other = {...context, scope:{...context.scope,projectId:"44"}};
    f.store.activate(other);
    const project = projectFixture(); project.stressPlans![0]!.name = "Other A";
    const view = f.view(project,"1"); view.assets.projectId = "44";
    f.store.acceptDirectoryView(other, view); await flushPromises();
    await f.panel.get('[data-plan-id="A"]').trigger("click");
    finish(); await flushPromises();
    expect(f.input("name").element.value).toBe("Other A");
    expect(f.panel.find(field("confirm-run")).exists()).toBe(false);
    expect(f.calls).toHaveLength(1);
  } finally { finish(); f.store.setVisible(false); }
});

it("checks the saved online plan without network, mutation or authorization from both launch paths", async () => {
  const f = await fixture();
  const before = JSON.stringify(f.store.confirmedProject());
  await f.panel.get('[data-testid="stress-preflight"]').trigger("click"); await flushPromises();
  expect(f.panel.get('[data-testid="stress-preflight-result"]').text()).toContain("静态检查通过");
  expect(f.calls).toHaveLength(0);
  expect(JSON.stringify(f.store.confirmedProject())).toEqual(before);
  expect(f.input("run").element.disabled).toBe(true);
  await f.panel.get('[data-plan-id="B"]').trigger("click"); await flushPromises();
  expect(f.panel.find('[data-testid="stress-preflight-result"]').exists()).toBe(false);
  const { run } = await f.launch();
  await run.get('[data-testid="stress-preflight"]').trigger("click"); await flushPromises();
  expect(run.get('[data-testid="stress-preflight-result"]').text()).toContain("静态检查通过");
  expect(f.calls).toHaveLength(0);
  run.unmount();
});
it("discards a late offline failure after selecting a different online plan", async () => {
  const f = await fixture();
  let finish!: () => void;
  vi.spyOn(f.store, "checkStressPlan").mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ ok: false, reason: "dataset" });
  }));
  await f.panel.get('[data-testid="stress-preflight"]').trigger("click");
  await f.panel.get('[data-plan-id="B"]').trigger("click"); await flushPromises();
  finish(); await flushPromises();
  expect(f.panel.find('[data-testid="stress-preflight-result"]').exists()).toBe(false);
  expect(f.calls).toHaveLength(0);
});

it("opens an online trial visibly, clears authorization on scope change and submits only the selected lanes",async()=>{
  const project=projectFixture();
  const plan=project.stressPlans![0]!.plan;
  const flow=project.workflows[0]!;
  project.workflows.push(...[2,3].map(n=>({...flow,id:workflowId.slice(0,-1)+n,name:"Flow "+n})));
  delete plan.dataPolicy;
  plan.scenarios=project.workflows.map(w=>({name:w.name,target:{kind:"workflow",workflowId:w.id},weight:1,
    schedule:{delayMs:500,maxVus:1,load:{kind:"constant-vus",vus:1},termination:{maxIterations:5}}}));
  plan.termination={}; plan.maxVus=3; plan.load={kind:"constant-vus",vus:3};
  const f=await fixture(project);
  try{
    expect(f.panel.get("dialog").attributes("open")).toBeUndefined();
    await f.click("trial");
    expect(f.panel.get("dialog[open]").find(field("confirm-trial")).exists()).toBe(true);
    await f.input("origins").setValue(origin);
    await f.click("confirm");
    expect(f.input("confirm").element.checked).toBe(true);
    await f.panel.get('[data-testid="trial-select-0"]').setValue(false);
    expect(f.input("confirm").element.checked).toBe(false);
    expect(f.input("origins").element.value).toBe("");
    expect(f.input("confirm-trial").attributes("disabled")).toBeDefined();
    await f.input("origins").setValue(origin);
    expect(f.input("confirm-trial").attributes("disabled")).toBeDefined();
    await f.click("confirm");
    await f.click("confirm-trial");
    expect(f.calls).toHaveLength(1);
    const call=f.calls[0]!;
    if(call.operation!=="run"||call.target.kind!=="stress")throw Error();
    expect(call.target.plan.scenarios?.map(s=>s.name)).toEqual(["Flow 2","Flow 3"]);
    expect(call.target.plan.termination).toEqual({maxIterations:2});
    await f.click("cancel-run");
    expect(f.panel.find("dialog[open]").exists()).toBe(false);
  }finally{f.panel.unmount();}
});
