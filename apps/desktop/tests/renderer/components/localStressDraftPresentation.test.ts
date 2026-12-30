// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { StressPlanSchema } from "@apitern/core/schema";
import StressPanel from "../../../src/renderer/src/components/StressPanel.vue";
import { createStressStore } from "../../../src/renderer/src/stores/stress.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { contractAssetFixture } from "../helpers/contract-assets.js";

it("preserves an edited plan name across two history destinations and refuses a discarded one", async()=>{
  const f=await contractAssetFixture(),target={kind:"workflow" as const,workflowId:"w"};
  const stress=createStressStore({api:f.api,getContext:()=>({root:f.root,locator:null,projectLocator:f.projectLocator})});
  await stress.openWorkbench(f.projectLocator,target);
  const first=stress.planDraftKey;
  stress.newPlan(target);
  const second=stress.planDraftKey;
  stress.planName="keep this name";
  stress.running=true;
  expect(stress.restoreDraft(first)).toBe(false);
  expect(stress.restoreDraft("")).toBe(false);
  expect(stress.planDraftKey).toBe(second);
  stress.running=false;
  expect(stress.restoreDraft(first)).toBe(true);
  expect(stress.restoreDraft(second)).toBe(true);
  expect(stress.planName).toBe("keep this name");
  stress.discardDraft(second);
  expect(stress.restoreDraft(second)).toBe(false);
});

it("offers cancel editing, confirms deletion of a fixed plan, and shows readable target/time", async () => {
  const f = await contractAssetFixture(); const target = { kind: "workflow" as const, workflowId: "workflow-one" };
  const plan = { formatVersion: 1 as const, id: "saved-one", name: "Saved plan", updatedAt: 1,
    plan: StressPlanSchema.parse({ formatVersion: 1, target, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 } }) };
  let saved = [plan];
  f.api.stressPlansList = async () => saved; f.api.stressPlansGet = async () => plan;
  f.api.stressRunsList = async () => [{ kind: "stress", file: "report-internal-name.json", startedAt: "2026-11-27T01:02:03.456Z", totalRequests: 2, ok: 2, failed: 0, rps: 1, verdict: "passed", target }];
  const remove = vi.fn(async () => { saved = []; return plan; }); f.api.stressPlansRemove = remove;
  const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await stress.openWorkbench(f.projectLocator, target); await stress.openPlan(plan.id);
  const { i18n } = createI18nInstance();
  const view = mount(StressPanel, { props: { stress, projectLocator: f.projectLocator, workflows: [{ id: target.workflowId, name: "Readable workflow" }], cases: [], envs: [], reportError: vi.fn() }, global: { plugins: [i18n] } });
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  const more = '[data-testid="stress-plan-more-saved-one"]';
  async function deleteAction() {
    await view.get(more).trigger("click");
    await flushPromises();
    const button = document.querySelector<HTMLButtonElement>('[data-menu-owner="stress-plan-more-saved-one"] [data-testid="stress-plan-delete-saved-one"]');
    expect(button).not.toBeNull();
    return button!;
  }
  try {
    await flushPromises();
    expect(view.get(".target-name").text()).toContain("Readable workflow");
    const history = view.get(".history-action");
    expect(history.text()).toContain("03.456");
    expect(history.text()).toContain("UTC");
    expect(history.text()).not.toContain("report-internal-name.json");
    await view.get('[data-testid="stress-plan-name"]').setValue("Changed");
    expect((await deleteAction()).disabled).toBe(true);
    await view.get(more).trigger("click");
    await view.get('[data-testid="stress-plan-cancel"]').trigger("click");
    await flushPromises();
    expect(stress.planName).toBe(plan.name);
    const action = await deleteAction();
    expect(action.disabled).toBe(false);
    action.click();
    await flushPromises();
    expect(ask).toHaveBeenCalledWith(expect.stringContaining(plan.name));
    expect(remove).not.toHaveBeenCalled();
    expect(stress.savedPlanId).toBe(plan.id);
    ask.mockReturnValue(true);
    (await deleteAction()).click();
    await flushPromises();
    expect(ask).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(f.projectLocator, plan.id, { name: plan.name, plan: plan.plan });
    expect(stress.savedPlanId).toBeNull();
    expect(view.find(more).exists()).toBe(false);
  } finally { ask.mockRestore(); view.unmount(); }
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

it('keeps unfinished raw fields across a project visit and discards them explicitly', async () => {
  const f = await contractAssetFixture(), target = { kind: 'workflow' as const, workflowId: 'workflow-one' };
  const plan = StressPlanSchema.parse({ formatVersion: 1, target, load: { kind: 'constant-vus', vus: 1 }, termination: { maxIterations: 10 } });
  f.api.stressPlansGet = async () => ({ id: 'one', formatVersion: 1, name: 'Saved', updatedAt: 1, plan });
  const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await stress.openWorkbench(f.projectLocator, target); await stress.openPlan('one');
  const show = () => mount(StressPanel, { props: { stress, projectLocator: f.projectLocator, workflows: [{ id: target.workflowId, name: 'Workflow' }], cases: [], envs: [], reportError: vi.fn() }, global: { plugins: [createI18nInstance().i18n] } });
  const first = show(), field = '[data-testid="stress-iterations"]';
  await first.get(field).setValue('');
  await flushPromises();
  first.unmount();
  expect(stress.hasDraft(f.root, f.projectLocator)).toBe(true);
  const next = show();
  try {
    await flushPromises();
    expect(next.get<HTMLInputElement>(field).element.value).toBe('');
    expect(next.get('[data-testid="stress-plan-start"]').attributes('disabled')).toBeDefined();
    await next.get('[data-testid="stress-plan-cancel"]').trigger('click');
    await flushPromises();
    expect(next.get<HTMLInputElement>(field).element.value).toBe('10');
    expect(stress.hasDraft(f.root, f.projectLocator)).toBe(false);
  } finally { next.unmount(); }
});

it('allows reviewing and revoking trusted targets without a plan, with cancel and read-only protection', async () => {
  const f = await contractAssetFixture();
  const stress = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await stress.openLibrary(f.projectLocator);
  const savePolicy = vi.fn(async () => {});
  const view = mount(StressPanel, { props: { stress, projectLocator: f.projectLocator, cases: [], envs: [], reportError: vi.fn(),
    policy: { trustedOrigins: ['https://orders.test'], deniedOrigins: [] }, savePolicy }, global: { plugins: [createI18nInstance().i18n] } });
  try {
    const show = async () => view.get('[data-testid="stress-policy-open"]').trigger('click');
    const field = '[data-testid="stress-policy-trusted"]';
    await show();
    await view.get(field).setValue('');
    await view.get('[data-testid="stress-policy-cancel"]').trigger('click');
    expect(savePolicy).not.toHaveBeenCalled();
    await show();
    expect(view.get<HTMLTextAreaElement>(field).element.value).toBe('https://orders.test');
    await view.get(field).setValue('');
    expect(view.get<HTMLTextAreaElement>(field).element.value).toBe('');
    expect(view.findAll('dialog')).toHaveLength(1);
    expect(new FormData(view.get<HTMLFormElement>('dialog form').element).get('trusted')).toBe('');
    await view.get('[data-testid="stress-policy-save"]').trigger('click');
    await flushPromises();
    expect(savePolicy).toHaveBeenCalledWith({ trustedOrigins: [], deniedOrigins: [] });
    await view.setProps({ readOnly: true });
    await show();
    expect(view.get(field).attributes('disabled')).toBeDefined();
    expect(view.find('[data-testid="stress-policy-save"]').exists()).toBe(false);
  } finally { view.unmount(); }
});
