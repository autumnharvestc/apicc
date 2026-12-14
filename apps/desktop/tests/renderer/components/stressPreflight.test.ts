// @vitest-environment jsdom
import { mount, flushPromises } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import { createStressStore } from "../../../src/renderer/src/stores/stress.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import StressPanel from "../../../src/renderer/src/components/StressPanel.vue";
import { contractAssetFixture } from "../helpers/contract-assets.js";
import type { StressPlanRunInput } from "../../../src/shared/types.js";

async function workbench(trustOrigin?: () => Promise<void>) {
  const f = await contractAssetFixture(), { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const stress = createStressStore({ api: f.api, trustOrigin, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await stress.openWorkbench(f.projectLocator, { kind: "workflow", workflowId: "login" });
  Object.assign(stress.plan!, { warmupMs: 50, maxVus: 10, thresholds: { minRps: 9 }, lifecycle: { setup: { workflowId: "init" } } });
  const view = mount(StressPanel, { props: { stress, projectLocator: f.projectLocator,
    workflows: [{ id: "login", name: "Login" }, { id: "init", name: "Prepare account" }], cases: [],
    envs: [{ id: "env", name: "Development" }], reportError: vi.fn() }, global: { plugins: [i18n] } });
  await flushPromises();
  const run = vi.fn(async (_input: StressPlanRunInput) => ({ ok: false as const,
    error: { code: "target_confirmation_required" as const, targetOrigin: "https://request.test", message: "Confirm" } }));
  f.api.stressRun = vi.fn(async input => { if (!("kind" in input)) throw Error(); return run(input); });
  return { ...f, view, stress, run, i18n };
}
const ok = { ok: true as const, revision: "snapshot", maxVus: 10, maxRequestConcurrency: 3, maxRps: 4, origins: ["https://request.test"], dynamic: true };
it("shows effective ceilings and unresolved templates without running, invalidating results on change", async () => {
  const { view, api, run, stress, i18n } = await workbench();
  try {
    api.stressPreflight = async () => ok;
    await view.get('[data-testid="stress-preflight"]').trigger("click"); await flushPromises();
    expect(run).not.toHaveBeenCalled();
    const info = view.get('[data-testid="stress-preflight-result"]');
    expect(info.text()).toContain("https://request.test");
    expect(info.text()).toContain("请求并发上限 3");
    expect(info.text()).toContain("4 请求/秒");
    expect(info.text()).toContain("模板");
    i18n.global.locale.value = "en"; await flushPromises();
    expect(info.text()).toContain("4 requests/s");
    stress.plan!.environmentId = "env"; await flushPromises();
    expect(view.find('[data-testid="stress-preflight-result"]').exists()).toBe(false);
    api.stressPreflight = async () => ({ ok: false, reason: "empty", workflowId: "init" });
    await view.get('[data-testid="stress-plan-start"]').trigger("click"); await flushPromises();
    expect(run).not.toHaveBeenCalled();
    expect(view.text()).toContain("Prepare account");
    expect(view.text()).toContain("no nodes");
  } finally { view.unmount(); }
});
it("preflights the exact one-iteration trial on every confirmation and leaves the original plan intact", async () => {
  const { view, api, run, stress } = await workbench();
  try {
    stress.plan!.gracefulStopMs = 0;
    const original = JSON.stringify(stress.plan);
    const check = vi.fn(async () => ok);
    api.stressPreflight = check;
    await view.get('[data-testid="stress-trial"]').trigger("click"); await flushPromises();
    expect(run).not.toHaveBeenCalled();
    const start=view.get('[data-testid="stress-review-submit"]');
    expect(start.attributes("disabled")).toBeDefined();
    await view.get('[data-testid="stress-review-approve"]').setValue(true);
    await start.trigger("click"); await flushPromises();
    expect(run).toHaveBeenCalledTimes(1);
    const submitted = run.mock.calls[0]![0];
    expect(submitted.previewRevision).toBe("snapshot");
    expect(submitted.plan).toMatchObject({ maxVus: 1, load: { kind: "constant-vus", vus: 1 }, warmupMs: 0, lifecycle: stress.plan!.lifecycle });
    expect(submitted.plan.termination).toEqual({ maxIterations: 1 });
    expect(submitted.plan.thresholds).toBeUndefined();
    expect(submitted.plan.gracefulStopMs).toBe(30000);
    expect(view.get(".target-confirmation").text()).toContain("30");
    expect(check).toHaveBeenCalledWith(submitted.projectLocator, submitted.plan);
    expect(view.get(".target-confirmation").text()).toContain("试跑");
    await view.get('[data-testid="stress-confirm-once"]').trigger("click"); await flushPromises();
    expect(check).toHaveBeenCalledTimes(3);
    expect(run.mock.calls[1]![0]).toMatchObject({ plan: submitted.plan, confirmedTargetOrigins: ["https://request.test"] });
    expect(JSON.stringify(stress.plan)).toBe(original);
    stress.denyPlanTarget(); await stress.confirmPlanTarget(false);
    expect(run).toHaveBeenCalledTimes(2);
  } finally { view.unmount(); }
});

it("drops a late check after an environment change and honors stop before dispatch", async () => {
  const { view, api, run, stress } = await workbench();
  try {
    let finish!: () => void;
    api.stressPreflight = async () => { await new Promise<void>(resolve => { finish = resolve; }); return ok; };
    const checking = stress.checkPlan();
    await view.setProps({ projectEnvironmentId: "env" });
    finish(); await checking;
    expect(stress.preflight).toBeNull();
    const start = stress.startPlan();
    await stress.stopPlan();
    finish(); await start;
    expect(run).not.toHaveBeenCalled();
    expect(stress.running).toBe(false);
  } finally { view.unmount(); }
});

it('requires fresh authorization when the source project changes during confirmation', async () => {
  const { view, api, run, stress } = await workbench();
  try {
    let revision = 'v1';
    api.stressPreflight = async () => ({ ...ok, revision });
    await stress.startPlan(false, undefined, true);
    expect(stress.planPendingOrigin).toBe('https://request.test');
    revision = 'v2';
    await stress.confirmPlanTarget(false);
    expect(run).toHaveBeenCalledTimes(1);
    expect(stress.planConfirmedOrigins).toEqual([]);
    expect(stress.planPendingOrigin).toBeNull();
  } finally { view.unmount(); }
});

it.each([false, true])('allows only a matching definition after a trust write, changed=%s', async changed => {
  let trusted = false;
  const { view, api, stress, run } = await workbench(async () => { trusted = true; });
  try {
    api.stressPreflight = async () => ({ ...ok, revision: trusted ? "after" : "before",
      definitionKey: (trusted && changed ? "b" : "a").repeat(64) });
    await stress.startPlan();
    await stress.confirmPlanTarget(true);
    expect(trusted).toBe(true);
    expect(run).toHaveBeenCalledTimes(changed ? 1 : 2);
  } finally { view.unmount(); }
});

it("withdraws a reviewed draft on edit before sending any requests", async () => {
  const {view,api,stress,run} = await workbench();
  try {
    api.stressPreflight = async () => ok;
    await view.get('[data-testid="stress-plan-start"]').trigger("click"); await flushPromises();
    expect(run).not.toHaveBeenCalled();
    await view.get('[data-testid="stress-review-approve"]').setValue(true);
    stress.plan!.maxRps=1; await flushPromises();
    expect(view.find('[data-testid="stress-review-submit"]').exists()).toBe(false);
    expect(run).not.toHaveBeenCalled();
  } finally {view.unmount();}
});

it("withdraws local approval on deselection and retries only the remaining workflow",async()=>{
  const {view,api,run,stress}=await workbench();
  try {
    const p=stress.plan!;
    p.scenarios=["login","init"].map(id=>({name:id,weight:1,target:{kind:"workflow",workflowId:id}}));
    delete p.dataPolicy;
    const check=vi.fn(async()=>ok);
    api.stressPreflight=check;
    await flushPromises();
    await view.get('[data-testid="stress-trial"]').trigger("click");await flushPromises();
    await view.get('[data-testid="stress-review-approve"]').setValue(true);
    await view.get('[data-testid="trial-select-0"]').setValue(false);await flushPromises();
    expect(view.get('[data-testid="stress-review-submit"]').attributes("disabled")).toBeDefined();
    await view.get('[data-testid="stress-review-approve"]').setValue(true);
    await view.get('[data-testid="stress-review-submit"]').trigger("click");await flushPromises();
    await view.get('[data-testid="stress-confirm-once"]').trigger("click");await flushPromises();
    expect(run).toHaveBeenCalledTimes(2);
    for(const [request] of run.mock.calls){
      expect(request.plan.scenarios).toBeUndefined();
      expect(request.plan.target).toEqual({kind:"workflow",workflowId:"init"});
      expect(check).toHaveBeenCalledWith(request.projectLocator,request.plan);
    }
  } finally {view.unmount();}
});
