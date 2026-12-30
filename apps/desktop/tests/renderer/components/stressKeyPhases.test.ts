// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { nextTick, reactive } from "vue";
import { StressPlanSchema } from "@apitern/core/schema";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import {
  prepareTransfer,
  readTransfer,
  referenceKey,
  resolveTransfer,
} from "../../../src/renderer/src/execution/stressTransfer.js";
import { stressV2Report } from "../../helpers/stressV2.js";
import StressReportView from "../../../src/renderer/src/components/StressReportView.vue";
import StressPlanConfig from "../../../src/renderer/src/components/StressPlanConfig.vue";
import StressReviewScope from "../../../src/renderer/src/components/StressReviewScope.vue";
import StressPanel from "../../../src/renderer/src/components/StressPanel.vue";
import { createStressStore } from "../../../src/renderer/src/stores/stress.js";
import { contractAssetFixture } from "../helpers/contract-assets.js";
import { createStressRunInvoker, type StressPlanRunInput } from "../../../src/shared/types.js";

enableAutoUnmount(afterEach);
const targets = ["new", "update", "remove", "rename", "extra"].map((caseId) => ({
  label: "Orders / " + caseId,
  target: { kind: "case" as const, collectionId: "c", apiId: "a", caseId },
}));
const flows = ["publish", "borrow", "consume"].map((action, i) => ({ phase: i + 1, action, variable: "itemId" }));
function sample() {
  return StressPlanSchema.parse({
    formatVersion: 1,
    target: targets[0]!.target,
    load: { kind: "constant-vus", vus: 9 },
    maxVus: 9,
    termination: {},
    scenarios: flows.map((keyFlow, i) => ({
      name: targets[i]!.label,
      target: targets[i]!.target,
      weight: 1,
      keyFlow,
      schedule: {
        load: { kind: "constant-vus", vus: 3 },
        maxVus: 3,
        delayMs: 2000,
        termination: { durationMs: 60000, maxIterations: 8 },
      },
    })),
  });
}
function editor(online = false) {
  const plan = reactive(
    StressPlanSchema.parse({
      formatVersion: 1,
      target: targets[0]!.target,
      load: { kind: "constant-vus", vus: 2 },
      maxVus: 2,
      termination: { durationMs: 60000 },
      warmupMs: 3000,
      dataAllocation: { mode: "global", exhaustion: "cycle" },
    }),
  );
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const view = mount(StressPlanConfig, {
    props: { plan, targets, online, disabled: false, workflows: [], envs: [] },
    global: { plugins: [i18n] },
  });
  return { view, plan, i18n, field: (id: string) => view.get('[data-testid="' + id + '"]') };
}

it.each([false, true])(
  "builds and transfers a phased plan without losing existing settings on cancel (%s)",
  async (online) => {
    const { view, plan, field, i18n } = editor(online);
    await field("stress-mode-phased").trigger("click");
    expect(view.get("dialog").text()).toMatch(/预热.*数据分配/);
    expect(field("stress-mode-apply").attributes("disabled")).toBeDefined();
    await field("stress-mode-cancel").trigger("click");
    expect(plan).toMatchObject({ warmupMs: 3000, dataAllocation: { mode: "global" } });
    await field("stress-mode-phased").trigger("click");
    expect((field("phase-variable").element as HTMLInputElement).value).toBe("orderId");
    await field("phase-target-borrow").setValue("case:c:a:update");
    await field("phase-target-consume").setValue("case:c:a:remove");
    await field("phase-variable").setValue("itemId");
    expect(view.get("dialog").text()).toContain("{{itemId}}");
    expect(view.get("dialog details").attributes("open")).toBeUndefined();
    await field("phase-count").setValue(100001);
    expect(field("stress-mode-apply").attributes("disabled")).toBeDefined();
    await field("phase-count").setValue(600);
    await field("stress-mode-apply").trigger("click");
    expect(plan.scenarios?.map((s) => s.keyFlow)).toEqual(flows);
    expect(plan.scenarios?.map((s) => s.name)).toEqual(["创建", "修改", "删除"]);
    expect(field("stress-scenarios").text()).not.toContain("同阶段可并行");
    await field("stress-phases-help").trigger("click");
    expect(field("stress-scenarios").text()).toContain("同阶段可并行");
    await field("stress-phases-help").trigger("keydown.esc");
    expect(field("stress-scenarios").text()).not.toContain("同阶段可并行");
    expect(plan.scenarios?.[0]?.schedule?.termination).toEqual({ durationMs: 60000, maxIterations: 600 });
    expect(plan.warmupMs).toBe(0);
    expect(plan.dataAllocation).toBeUndefined();
    expect(plan.termination).toEqual({});
    expect(view.find('[data-testid="stress-timeline"]').exists()).toBe(false);
    expect(view.emitted("valid")?.at(-1)).toEqual([true]);
    await field("scene-edit-1").trigger("click");
    await field("scene-variable").setValue("__proto__");
    expect(field("scene-apply").attributes("disabled")).toBeDefined();
    await field("scene-variable").setValue("invoiceNo");
    await field("scene-vus").setValue(500);
    await field("scene-apply").trigger("click");
    const saved = StressPlanSchema.parse(plan);
    expect(saved.scenarios?.[1]).toMatchObject({ schedule: { maxVus: 500 }, keyFlow: { variable: "invoiceNo" } });
    const file = prepareTransfer(
      "local",
      { formatVersion: 1, id: "p", name: "Orders", updatedAt: 1, plan: saved },
      targets,
    );
    const restored = resolveTransfer(
      readTransfer(JSON.stringify(file)),
      targets,
      targets.map((t) => referenceKey(t.target)),
    );
    expect(restored.plan).toEqual(saved);
    i18n.global.locale.value = "en";
    await nextTick();
    expect(field("stress-scenarios").text()).toContain("Phase 3");
    await field("stress-mode-independent").trigger("click");
    expect(view.get("dialog").text()).toMatch(/Key|key/);
    await field("stress-mode-cancel").trigger("click");
    expect(StressPlanSchema.parse(plan)).toEqual(saved);
    await field("stress-mode-independent").trigger("click");
    await field("stress-mode-apply").trigger("click");
    expect(StressPlanSchema.parse(plan).scenarios?.[1]?.keyFlow).toBeUndefined();
    expect(plan.scenarios?.[1]?.schedule?.maxVus).toBe(500);
  },
);

it("inserts parallel updates before deletion and enforces the combined creation limit", async () => {
  const { plan, field, view } = editor();
  delete plan.dataAllocation;
  Object.assign(plan, sample());
  await nextTick();
  await field("stress-scenario-add").trigger("click");
  await field("scene-action").setValue("borrow");
  await field("scene-phase").setValue(2);
  await field("scene-apply").trigger("click");
  expect(StressPlanSchema.parse(plan).scenarios?.map((s) => s.keyFlow?.phase)).toEqual([1, 2, 2, 3]);
  await field("stress-scenario-add").trigger("click");
  await field("scene-action").setValue("publish");
  await field("scene-count").setValue(99993);
  expect(view.get("dialog").text()).toContain("100,000");
  expect(field("scene-apply").attributes("disabled")).toBeDefined();
  await field("scene-count").setValue(99992);
  await field("scene-apply").trigger("click");
  expect(StressPlanSchema.parse(plan).scenarios?.map((s) => s.keyFlow?.phase)).toEqual([1, 1, 2, 2, 3]);
  expect(plan.scenarios?.at(-1)?.keyFlow?.action).toBe("consume");
  expect(field("stress-phase-scope").text()).toContain("删除上限 8 次，低于创建上限 100000 次");
});

it("keeps the generated action name in sync and never splits off the last creation target", async () => {
  const { field, plan, view } = editor();
  await field("stress-mode-phased").trigger("click");
  await field("phase-target-consume").setValue("case:c:a:remove");
  await field("stress-mode-apply").trigger("click");
  await field("scene-edit-0").trigger("click");
  expect(field("scene-action").get('[value="borrow"]').attributes("disabled")).toBeDefined();
  await field("scene-cancel").trigger("click");
  await field("scene-edit-1").trigger("click");
  await field("scene-action").setValue("borrow");
  await field("scene-apply").trigger("click");
  expect(plan.scenarios?.[1]?.name).toBe("修改");
  expect(field("stress-phase-scope").text()).toContain("未配置删除");
  await field("stress-scenario-add").trigger("click");
  await field("scene-action").setValue("consume");
  await field("scene-apply").trigger("click");
  expect(plan.scenarios?.[2]?.name).toBe("删除");
  expect(view.find('[data-testid="stress-phase-scope"]').exists()).toBe(false);
});

it("withdraws an open phase setup if the source draft changes", async () => {
  const { field, plan, view } = editor();
  await field("stress-mode-phased").trigger("click");
  await field("phase-target-consume").setValue("case:c:a:remove");
  plan.termination.durationMs = 1234;
  await nextTick();
  expect(view.find('[data-testid="stress-mode-apply"]').exists()).toBe(false);
  expect(plan.scenarios).toBeUndefined();
});

it("saves a local draft, checks the full chain at consent and cancels the next dispatch", async () => {
  const f = await contractAssetFixture();
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const stress = createStressStore({
    api: f.api,
    getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }),
  });
  await stress.openWorkbench(f.projectLocator, targets[0]!.target);
  const view = mount(StressPanel, {
    props: {
      stress,
      projectLocator: f.projectLocator,
      targets,
      workflows: [],
      cases: [],
      envs: [],
      reportError: (e: unknown) => {
        throw e;
      },
    },
    global: { plugins: [i18n] },
  });
  const field = (id: string) => view.get('[data-testid="' + id + '"]');
  await field("stress-plan-name").setValue("Batch");
  await field("stress-mode-phased").trigger("click");
  await field("phase-target-borrow").setValue("case:c:a:update");
  await field("phase-target-consume").setValue("case:c:a:remove");
  await field("stress-mode-apply").trigger("click");
  await field("stress-plan-save").trigger("click");
  await flushPromises();
  expect(stress.savedPlanId).toBeTruthy();
  const saved = await f.api.stressPlansGet(f.projectLocator, stress.savedPlanId!);
  expect(saved?.plan.scenarios?.map((row) => row.keyFlow?.action)).toEqual(["publish", "borrow", "consume"]);
  expect(stress.planDirty).toBe(false);
  const sent: StressPlanRunInput[] = [];
  const approved = "http://127.0.0.1:1234";
  const result = {
    ok: true as const,
    revision: "rev",
    maxVus: 3,
    maxRequestConcurrency: 3,
    maxRps: null,
    origins: [approved],
    dynamic: false,
  };
  f.api.stressPreflight = async () => result;
  f.api.stressRun = createStressRunInvoker(async (input) => {
    if (!("kind" in input)) throw Error("expected plan");
    sent.push(input);
    return {
      ok: false,
      error: { code: "target_confirmation_required", message: "Confirm", targetOrigin: "http://127.0.0.1:5678" },
    };
  });
  await field("stress-trial").trigger("click");
  await flushPromises();
  expect(field("stress-review-scope").find("input").exists()).toBe(false);
  expect(field("stress-review-submit").attributes("disabled")).toBeDefined();
  await field("stress-review-approve").setValue(true);
  await field("stress-review-submit").trigger("click");
  await flushPromises();
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ trial: true, confirmedTargetOrigins: [approved] });
  expect(sent[0]!.plan.scenarios?.map((row) => row.schedule?.termination.maxIterations)).toEqual([1, 1, 1]);
  expect(sent[0]!.plan.scenarios?.map((row) => row.keyFlow?.action)).toEqual(["publish", "borrow", "consume"]);
  await field("stress-deny-target").trigger("click");
  expect(stress.planConfirmedOrigins).toEqual([]);
  await field("stress-plan-start").trigger("click");
  await flushPromises();
  let release!: () => void;
  f.api.stressPreflight = async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return result;
  };
  await field("stress-review-approve").setValue(true);
  await field("stress-review-submit").trigger("click");
  await field("stress-plan-stop").trigger("click");
  expect(stress.planState).toBe("stopping");
  release();
  await flushPromises();
  expect(stress.running).toBe(false);
  expect(sent).toHaveLength(1);
  expect(stress.plan).toEqual(saved!.plan);
});

it("does not discard a selected workflow or rename its inputs when changing the create target", async () => {
  const { plan, view, field } = editor();
  const workflow = { kind: "workflow" as const, workflowId: "wf" };
  delete plan.dataAllocation;
  plan.target = { ...workflow, inputs: { batch: "B" } };
  await view.setProps({
    targets: [...targets, { label: "Batch creator", target: workflow }],
    workflows: [{ id: "wf", name: "Batch creator" }],
  });
  await field("stress-mode-phased").trigger("click");
  expect(field("phase-target-publish").attributes("disabled")).toBeDefined();
  expect(view.get("dialog").text()).toContain("清空输入");
  await field("phase-target-consume").setValue("case:c:a:remove");
  await field("stress-mode-apply").trigger("click");
  expect(plan.scenarios?.[0]?.target).toEqual({ ...workflow, inputs: { batch: "B" } });
  expect(plan.scenarios?.[1]?.keyFlow).toMatchObject({ phase: 2, action: "consume" });
  await field("scene-edit-1").trigger("click");
  expect(view.get("dialog").text()).toContain("路径、查询参数或请求体");
});

it("previews phase-relative load and locks trial scope even with multiple publishers", async () => {
  const plan = sample();
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const view = mount(StressReviewScope, {
    props: { plan, trial: false, modelValue: [0, 1, 2] },
    global: { plugins: [i18n] },
  });
  expect(view.text()).toContain("阶段内延迟");
  expect(view.text()).toContain("阶段 2");
  expect(view.text()).toContain("itemId");
  expect(view.text()).not.toMatch(/9 VU|62 秒|按次数结束/);
  const extra = structuredClone(plan.scenarios![0]!);
  extra.name = "more";
  extra.target = targets[4]!.target;
  plan.scenarios!.splice(1, 0, extra);
  plan.maxVus = 12;
  plan.load = { kind: "constant-vus", vus: 12 };
  await view.setProps({ trial: true, plan: StressPlanSchema.parse(plan), modelValue: [0, 1, 2, 3] });
  expect(view.find("input").exists()).toBe(false);
  expect(view.text()).toContain("每个场景 1 VU");
  expect(view.get("tbody tr:last-child").text()).toContain("最多 2 次");
  expect(view.text()).not.toMatch(/清空|全选/);
});

it("labels pool counters, uncleaned keys and actual observations without overlaying an unshifted plan", async () => {
  const report = stressV2Report();
  report.plan = sample();
  report.target = report.plan.target;
  report.plan.scenarios![0]!.name = "创建";
  report.load.keyPool = { published: 8, duplicates: 0, rejected: 0, consumed: 6, quarantined: 2, remaining: 0 };
  report.scenarios = report.plan.scenarios!.map((row, i) => ({
    name: row.name,
    started: i === 2 ? 6 : 8,
    passed: i === 0 ? 8 : 6,
    failed: i === 1 ? 2 : 0,
    aborted: 0,
    latency: report.iterationLatency,
    observation: {
      requests: report.requests,
      dropped: 0,
      peakActiveVus: 3,
      actualStartRate: report.rps,
      stopReason: "iteration-budget",
      ...(i === 2 ? { poolEmpty: true as const } : {}),
      startOffsetMs: i ? i * 5000 + 2000 : 0,
      endOffsetMs: i ? i * 5000 + 4000 : 7.876699999993434,
      trend: [
        {
          startOffsetMs: i ? i * 5000 + 2000 : 0,
          endOffsetMs: i ? i * 5000 + 4000 : 7.876699999993434,
          started: i === 2 ? 6 : 8,
          peakActiveVus: 3,
        },
      ],
    },
  }));
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const view = mount(StressReportView, { props: { report }, global: { plugins: [i18n] } });
  const pool = view.get('[data-testid="stress-key-pool"]');
  expect(pool.text()).toMatch(/隔离\s*2/);
  expect(pool.text()).toMatch(/未清理\s*2/);
  const results = view.get('[data-testid="stress-scene-results"]');
  expect(results.get(".trend .counts").text()).toContain("0 ms – 7.88 ms");
  expect(results.get("tbody tr td").text().match(/创建/g)).toHaveLength(1);
  expect(results.get("tbody tr:nth-child(2) td").text()).toContain("Orders / update");
  expect(results.text()).toContain("阶段 3");
  expect(results.text()).toContain("Key 池已空");
  await results.get("tbody tr:last-child button").trigger("click");
  expect(results.find("polyline[stroke-dasharray]").exists()).toBe(false);
  expect(results.text()).toContain("12 秒");
  i18n.global.locale.value = "en";
  await nextTick();
  expect(pool.text()).toContain("Quarantined");
  expect(results.text()).toContain("Key pool empty");
  expect(results.text()).not.toMatch(/stressTrust\.|undefined|NaN/);
});
