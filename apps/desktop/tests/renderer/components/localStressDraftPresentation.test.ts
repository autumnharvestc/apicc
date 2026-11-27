// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { StressPlanSchema } from "@apicc/core/schema";
import StressPanel from "../../../src/renderer/src/components/StressPanel.vue";
import { createStressStore } from "../../../src/renderer/src/stores/stress.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { contractAssetFixture } from "../helpers/contract-assets.js";

it("offers cancel editing, confirms deletion of a fixed plan, and shows readable target/time", async () => {
  const f = await contractAssetFixture(); const target = { kind: "workflow" as const, workflowId: "workflow-one" };
  const plan = { formatVersion: 1 as const, id: "saved-one", name: "Saved plan", updatedAt: 1,
    plan: StressPlanSchema.parse({ formatVersion: 1, target, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 } }) };
  f.api.stressPlansList = async () => [plan]; f.api.stressPlansGet = async () => plan;
  f.api.stressRunsList = async () => [{ kind: "stress", file: "report-internal-name.json", startedAt: "2026-11-27T01:02:03.456Z", totalRequests: 2, ok: 2, failed: 0, rps: 1, verdict: "passed", target }];
  const remove = vi.fn(async () => plan); f.api.stressPlansRemove = remove;
  const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await stress.openWorkbench(f.projectLocator, target); await stress.openPlan(plan.id);
  const { i18n } = createI18nInstance();
  const view = mount(StressPanel, { props: { stress, projectLocator: f.projectLocator, workflows: [{ id: target.workflowId, name: "Readable workflow" }], cases: [], envs: [], reportError: vi.fn() }, global: { plugins: [i18n] } });
  try { await flushPromises(); expect.soft(view.get('.target-name').text()).toContain('Readable workflow');
    await view.get('[data-testid="stress-plan-name"]').setValue('Changed'); const cancel = view.find('[data-testid="stress-plan-cancel"]'); expect.soft(cancel.exists()).toBe(true); if (cancel.exists()) { await cancel.trigger('click'); expect(stress.planName).toBe('Saved plan'); }
    const history = view.get('.history-action'); expect.soft(history.text()).toContain('03.456'); expect.soft(history.text()).toContain('UTC'); expect.soft(history.text()).not.toContain('report-internal-name.json');
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    try { await view.get('.nav-row .icon-action').trigger('click'); await flushPromises(); expect.soft(remove).not.toHaveBeenCalled(); if (remove.mock.calls.length === 0) { ask.mockReturnValue(true); await view.get('.nav-row .icon-action').trigger('click'); await flushPromises(); expect(remove).toHaveBeenCalledTimes(1); } }
    finally { ask.mockRestore(); }
  } finally { view.unmount(); }
});

it('disables workbench start while its selected plan deletion is pending', async () => {
  const f = await contractAssetFixture(), target = { kind: 'workflow' as const, workflowId: 'workflow-one' };
  const saved = { formatVersion: 1 as const, id: 'one', name: 'Saved', updatedAt: 1, plan: StressPlanSchema.parse({ formatVersion: 1, target, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 10 } }) };
  f.api.stressPlansList = async () => [saved]; f.api.stressPlansGet = async () => saved;
  let finish!: () => void; f.api.stressPlansRemove = async () => { await new Promise<void>(resolve => { finish = resolve; }); return saved; };
  const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await stress.openWorkbench(f.projectLocator, target); await stress.openPlan(saved.id);
  const { i18n } = createI18nInstance(); const view = mount(StressPanel, { props: { stress, projectLocator: f.projectLocator, workflows: [{ id: target.workflowId, name: 'Workflow' }], cases: [], envs: [], reportError: vi.fn() }, global: { plugins: [i18n] } });
  try { await flushPromises(); const pending = stress.removePlan(saved.id); await flushPromises(); expect.soft((view.get('[data-testid="stress-plan-start"]').element as HTMLButtonElement).disabled).toBe(true); finish(); await pending; }
  finally { view.unmount(); }
});
