// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import type { StressRunSummaryDTO } from "../../../src/shared/types.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { archiveReadFailure } from "../../../src/renderer/src/execution/archiveReadFailure.js";
import RunsHistory from "../../../src/renderer/src/components/RunsHistory.vue";
import StressPanel from "../../../src/renderer/src/components/StressPanel.vue";
import { useRunStore } from "../../../src/renderer/src/stores/run.js";
import { createStressStore } from "../../../src/renderer/src/stores/stress.js";
import { contractAssetFixture } from "../helpers/contract-assets.js";
import { stressV2Report } from "../../helpers/stressV2.js";

enableAutoUnmount(afterEach);
beforeAll(() => {
  const style = window.getComputedStyle;
  window.getComputedStyle = element => style.call(window, element);
  Object.defineProperty(window, "matchMedia", { configurable: true, value: (media: string) =>
    ({ media, matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }) });
});

const zh = "无法读取运行记录目录。请检查目录及读取权限后刷新。";
const en = "Cannot read the run history folder. Check the folder and its permissions, then refresh.";
const failed = (channel: string) => new Error("Error invoking remote method '" + channel + "': Error: archive-list-unavailable");
const row = (file: string): StressRunSummaryDTO => ({
  kind: "stress", file, targetLabel: file, startedAt: "2026-10-22T12:00:00.000Z", totalRequests: 1, ok: 1, failed: 0, rps: 1,
});
function pending() {
  let resolve!: (rows: StressRunSummaryDTO[]) => void, reject!: (error: Error) => void;
  const promise = new Promise<StressRunSummaryDTO[]>((ok, no) => { resolve = ok; reject = no; });
  return { promise, resolve, reject };
}

describe("archive directory feedback", () => {
  it("maps only the exact archive list error and leaves unrelated failures to their existing handlers", () => {
    expect(archiveReadFailure("archive-list-unavailable", "zh-CN")).toBe(zh);
    expect(archiveReadFailure(failed("stress-runs:list"), "en")).toBe(en);
    expect(archiveReadFailure({ message: failed("runs:list").message }, "en")).toBe(en);
    for (const e of [null, failed("runs:get"), new Error("archive-list-unavailable: user-folder"), "other archive-list-unavailable"])
      expect(archiveReadFailure(e, "en")).toBeUndefined();
  });

  it("dismisses the drawer on workspace close without reading a fallback list or reporting late errors", async () => {
    const f = await contractAssetFixture(), run = useRunStore(f.api), later = pending();
    await run.setTarget(f.root, f.collection.locator);
    const list = vi.spyOn(f.api, "runsList").mockReturnValueOnce(later.promise).mockResolvedValue([row("unrelated.json")]);
    const reportError = vi.fn(), { i18n } = createI18nInstance();
    mount(RunsHistory, { props: { run, reportError }, global: { plugins: [i18n] } });
    run.historyOpen = true; await flushPromises();
    await run.setTarget(null, null); await flushPromises();
    later.reject(failed("runs:list")); await flushPromises();
    expect(run.historyOpen).toBe(false);
    expect(list).toHaveBeenCalledOnce();
    expect(run.summaries).toEqual([]);
    expect(run.historyFailure).toBeUndefined();
    expect(reportError).not.toHaveBeenCalled();
  });

  it("keeps the chosen stress report when a list retry overtakes a pending report read", async () => {
    const f = await contractAssetFixture(), a = stressV2Report(), b = stressV2Report();
    a.projectId = b.projectId = f.projectLocator.projectId;
    b.runId = "10000000-0000-4000-8000-000000000002";
    const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
    await stress.openWorkbench(f.projectLocator, a.target);
    const rows = [{ ...row("A.json"), runId: a.runId }, { ...row("B.json"), runId: b.runId }];
    stress.history = rows;
    stress.planReport = a;
    stress.planFile = "A.json";
    vi.spyOn(f.api, "stressRunsList").mockRejectedValueOnce(failed("stress-runs:list")).mockResolvedValue(rows);
    let complete!: () => void;
    const read = vi.spyOn(f.api, "stressRunsGet").mockImplementationOnce(() => new Promise(resolve => {
      complete = () => resolve({ kind: "stress", report: b });
    }));
    const reportError = vi.fn(), { i18n } = createI18nInstance();
    const view = mount(StressPanel, {
      props: { stress, projectLocator: f.projectLocator, workflows: [{ id: "workflow", name: "Workflow" }], cases: [], envs: [], reportError },
      global: { plugins: [i18n] },
    });
    await flushPromises();
    expect(view.get(".result-title h2").text()).toContain("A.json");
    await view.get(".pane-tabs button").trigger("click");
    await view.findAll(".history-action")[1]!.trigger("click");
    expect(read).toHaveBeenCalledExactlyOnceWith(f.projectLocator, "B.json");
    await view.get('[data-testid="stress-history-refresh"]').trigger("click"); await flushPromises();
    complete(); await flushPromises();
    expect(stress.planFile).toBe("B.json");
    expect(view.get(".result-title h2").text()).toContain("B.json");
    expect(reportError).not.toHaveBeenCalled();
  });

  it("ignores a rejected stress report read after disposal", async () => {
    const f = await contractAssetFixture();
    const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
    await stress.openWorkbench(f.projectLocator, stressV2Report().target);
    let reject!: (error: Error) => void;
    f.api.stressRunsGet = () => new Promise((_ok, no) => { reject = no; });
    const read = stress.openStressReport("B.json");
    stress.clear(); reject(new Error("previous project read"));
    await expect(read).resolves.toBeUndefined();
    expect(stress.planReport).toBeNull();
  });

  it.each(["saved plan", "settings", "new plan"] as const)("keeps a newer %s selection when an earlier stress report arrives", async selection => {
    const f = await contractAssetFixture(), report = stressV2Report();
    report.projectId = f.projectLocator.projectId;
    const saved = { formatVersion: 1 as const, id: "C", name: "Plan C", updatedAt: 1, plan: report.plan };
    f.api.stressPlansList = async () => [saved];
    f.api.stressPlansGet = async () => saved;
    f.api.stressRunsList = async () => [row("B.json")];
    let deliver!: () => void;
    f.api.stressRunsGet = () => new Promise(resolve => { deliver = () => resolve({ kind: "stress", report }); });
    const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
    await stress.openWorkbench(f.projectLocator, report.target);
    const reportError = vi.fn(), { i18n } = createI18nInstance();
    const view = mount(StressPanel, {
      props: { stress, projectLocator: f.projectLocator, workflows: [{ id: "workflow", name: "Workflow" }], cases: [], envs: [], reportError },
      global: { plugins: [i18n] },
    });
    await flushPromises();
    await view.get(".history-action").trigger("click");
    const button = selection === "saved plan" ? '[data-plan-id="C"]'
      : selection === "settings" ? '[data-testid="stress-plan-advanced"]' : '[data-testid="stress-plan-new"]';
    await view.get(button).trigger("click"); await flushPromises();
    if (selection === "saved plan") expect(stress.savedPlanId).toBe("C");
    deliver(); await flushPromises();
    expect(stress.planFile).toBeNull();
    expect(stress.planReport).toBeNull();
    expect(view.find(".result-title").exists()).toBe(false);
    expect(view.findAll(".pane-tabs button")[selection === "settings" ? 2 : 0]!.classes()).toContain("selected");
    expect(reportError).not.toHaveBeenCalled();
  });

  it("does not let a pending plan change displace a newer report selection", async () => {
    const f = await contractAssetFixture(), report = stressV2Report();
    report.projectId = f.projectLocator.projectId;
    const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
    await stress.openWorkbench(f.projectLocator, report.target);
    let deliver!: () => void;
    f.api.stressPlansGet = () => new Promise(resolve => {
      deliver = () => resolve({ formatVersion: 1, id: "C", name: "Plan C", updatedAt: 1, plan: report.plan });
    });
    f.api.stressRunsGet = async () => ({ kind: "stress", report });
    const work = stress.openPlan("C");
    await stress.openStressReport("B.json");
    deliver(); await work;
    expect(stress.savedPlanId).toBeNull();
    expect(stress.planFile).toBe("B.json");
  });

  it("keeps a stress report visible on failure, switches language and retries the scoped list", async () => {
    const f = await contractAssetFixture(), report = stressV2Report();
    report.projectId = f.projectLocator.projectId;
    const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
    await stress.openWorkbench(f.projectLocator, report.target);
    stress.history = [row("previous.json")];
    stress.planReport = report;
    stress.planFile = "previous.json";
    const list = vi.spyOn(f.api, "stressRunsList").mockRejectedValueOnce(failed("stress-runs:list"))
      .mockResolvedValueOnce([row("new.json")]);
    const reportError = vi.fn(), { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    const view = mount(StressPanel, {
      props: { stress, projectLocator: f.projectLocator, workflows: [{ id: "workflow", name: "Workflow" }], cases: [], envs: [], reportError },
      global: { plugins: [i18n] },
    });
    await flushPromises();
    const feedback = '[data-testid="stress-history-error"]';
    expect(view.get(feedback).text()).toBe(zh);
    expect(view.get(feedback).isVisible()).toBe(true);
    expect(view.get(feedback).attributes("role")).toBe("alert");
    expect(view.get(".history-action").text()).toContain("previous.json");
    expect(stress.planReport).toEqual(report);
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(view.get(feedback).text()).toBe(en);
    const retry = view.get('[data-testid="stress-history-refresh"]');
    expect(retry.attributes("aria-label")).toMatch(/refresh/i);
    await retry.trigger("click");
    await flushPromises();
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith(f.projectLocator);
    expect(view.find(feedback).exists()).toBe(false);
    expect(view.get(".history-action").text()).toContain("new.json");
    expect(stress.planReport).toEqual(report);
    expect(reportError).not.toHaveBeenCalled();
  });

  it("does not present an unavailable drawer as empty and allows a successful retry", async () => {
    const f = await contractAssetFixture(), run = useRunStore(f.api);
    const list = vi.spyOn(f.api, "runsList").mockRejectedValueOnce(failed("runs:list")).mockResolvedValueOnce([row("current.json")]);
    const reportError = vi.fn(), { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    mount(RunsHistory, { props: { run, reportError }, global: { plugins: [i18n] } });
    run.historyOpen = true;
    await flushPromises();
    const drawer = new DOMWrapper(document.body), feedback = '[data-testid="runs-history-error"]';
    expect(drawer.get(feedback).text()).toBe(zh);
    expect(drawer.get(feedback).attributes("role")).toBe("alert");
    expect(drawer.find(".history-empty").exists()).toBe(false);
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(drawer.get(feedback).text()).toBe(en);
    const retry = drawer.get('[data-testid="runs-history-refresh"]');
    expect(retry.text()).toMatch(/refresh/i);
    await retry.trigger("click");
    await flushPromises();
    expect(list).toHaveBeenCalledTimes(2);
    expect(drawer.find(feedback).exists()).toBe(false);
    expect(drawer.get('[data-testid="history-row"]').attributes("data-file")).toBe("current.json");
    expect(reportError).not.toHaveBeenCalled();
  });

  it.each(["runs:list", "stress-runs:list"] as const)("ignores late successes and failures across retries and owners for %s", async channel => {
    const f = await contractAssetFixture(), run = useRunStore(f.api);
    const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
    await stress.openWorkbench(f.projectLocator, stressV2Report().target);
    await run.setTarget(f.root, f.collection.locator);
    const ordinary = channel === "runs:list";
    let next = pending();
    f.api.runsList = f.api.stressRunsList = () => next.promise;
    const load = () => ordinary ? run.loadHistory() : stress.loadStressHistory();
    const files = () => (ordinary ? run.summaries : stress.history).map(x => x.file);
    const failure = () => ordinary ? run.historyFailure : stress.historyFailure;
    const late = next, first = load();
    next = pending();
    const latest = load(); next.resolve([row("current.json")]); await latest;
    late.reject(failed(channel)); await first;
    expect(files()).toEqual(["current.json"]);
    expect(failure()).toBeUndefined();
    next = pending();
    const secondLate = next, second = load();
    next = pending();
    const unavailable = load(); next.reject(new Error("archive-list-unavailable")); await unavailable;
    secondLate.resolve([row("stale.json")]); await second;
    expect(files()).toEqual(["current.json"]);
    expect(failure()).toBe("archive-list-unavailable");
    next = pending();
    const original = load();
    if (ordinary) await run.setTarget(null, null); else stress.clear();
    next.reject(failed(channel)); await original;
    expect(files()).toEqual([]);
    expect(failure()).toBeUndefined();
  });
});
