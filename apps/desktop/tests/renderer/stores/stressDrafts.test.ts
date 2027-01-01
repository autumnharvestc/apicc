import { expect, it, vi } from "vitest";
import { StressPlanSchema } from "@apitern/core/schema";
import type { SavedStressPlan } from "@apitern/core";
import { createStressStore } from "../../../src/renderer/src/stores/stress.js";
import { contractAssetFixture } from "../helpers/contract-assets.js";

const target = { kind: "workflow" as const, workflowId: "shared-target" };
function saved(id: string): SavedStressPlan { return { formatVersion: 1, id, name: id, updatedAt: 1,
  plan: StressPlanSchema.parse({ formatVersion: 1, target, load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 } }) }; }

it("keeps independent edited drafts for two plans with the same target", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id);
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); s.planName = "A edited"; s.plan!.load = { kind: "constant-vus", vus: 9 };
  await s.openPlan("B"); s.planName = "B edited";
  const remove = vi.spyOn(f.api, "stressPlansRemove");
  expect(s.blockedSavedPlan("A")).toBe(true);
  await expect(s.removePlan("A", saved("A"))).rejects.toThrow("stress-plan-conflict");
  expect(remove).not.toHaveBeenCalled();
  await s.openPlan("A"); expect(s.planName).toBe("A edited"); expect(s.plan!.load).toMatchObject({ vus: 9 });
  await s.openPlan("B"); expect(s.planName).toBe("B edited");
});

it.each(["follow", "fixed"])("RA-19 initializes the case shortcut once, then keeps its %s environment when revisited", async mode => {
  const f = await contractAssetFixture();
  const first = crypto.randomUUID(), second = crypto.randomUUID(), fixed = crypto.randomUUID();
  let environment = first;
  const store = createStressStore({ api:f.api, getContext:()=>({root:f.root, locator:null,projectLocator:f.projectLocator}),projectEnvironment:()=>environment });
  const testCase = { kind:"case" as const, collectionId:crypto.randomUUID(), apiId:crypto.randomUUID(), caseId:crypto.randomUUID() };
  await store.openWorkbench(f.projectLocator, testCase, environment);
  expect(store.plan?.environmentId).toBe(first);
  if (mode === "fixed") store.plan!.environmentId = fixed;
  else delete store.plan!.environmentId;
  store.planName = "My draft";
  await store.openWorkbench(f.projectLocator, target);
  environment = second;
  await store.openWorkbench(f.projectLocator, testCase, environment);
  expect(store.planName).toBe("My draft");
  expect(store.plan?.environmentId).toBe(mode === "fixed" ? fixed : undefined);
  expect(store.capturePlan(false).environmentId).toBe(mode === "fixed" ? fixed : second);
  expect(store.capturePlan(true).environmentId).toBe(mode === "fixed" ? fixed : second);
  expect(store.plan?.environmentId).toBe(mode === "fixed" ? fixed : undefined);
});

it.each(["case","workflow"] as const)("START-17 %s shortcut never inherits another saved or mixed plan with the same primary target", async kind => {
  const f = await contractAssetFixture();
  const primary = kind === "workflow" ? target : { kind, collectionId: crypto.randomUUID(), apiId: crypto.randomUUID(), caseId: "base" };
  const second = {kind:"workflow" as const,workflowId:"write-orders"};
  const mixed = saved("mixed");
  mixed.plan.target = primary;
  mixed.plan.scenarios = [{name:"read",target:primary,weight:1},{name:"write",target:second,weight:1}];
  f.api.stressPlansGet = async () => mixed;
  f.api.stressPlansList = async () => [mixed];
  const store = createStressStore({api:f.api,getContext:()=>({root:f.root,locator:null,projectLocator:f.projectLocator})});
  await store.openLibrary(f.projectLocator);
  await store.openPlan("mixed");
  store.planName = "Preserve edits";
  const libraryKey = store.planDraftKey;
  await store.openWorkbench(f.projectLocator, primary);
  expect(store.planDraftKey).not.toBe(libraryKey);
  expect(store.savedPlanId).toBeNull();
  expect(store.plan?.target).toEqual(primary);
  expect(store.plan?.scenarios).toBeUndefined();
  store.planName = "My shortcut";
  const original = store.planDraftKey;
  await store.openPlan("mixed");
  expect(store.planName).toBe("Preserve edits");
  expect(store.plan?.scenarios).toHaveLength(2);
  await store.openWorkbench(f.projectLocator, second);
  await store.openWorkbench(f.projectLocator, primary);
  expect(store.planDraftKey).toBe(original);
  expect(store.planName).toBe("My shortcut");
  store.plan!.scenarios = structuredClone(mixed.plan.scenarios);
  await store.openWorkbench(f.projectLocator, primary);
  expect(store.planDraftKey).not.toBe(original);
  expect(store.plan!.scenarios).toBeUndefined();
  expect(store.planDrafts[original]!.plan.scenarios).toEqual(mixed.plan.scenarios);
});

it("keeps root and group identity in parked drafts and restores after clear", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id);
  f.api.stressPlansList = async () => [];
  const context = { root: f.root, locator: null, projectLocator: { ...f.projectLocator } };
  const s = createStressStore({ api: f.api, getContext: () => context });
  await s.openWorkbench(context.projectLocator, target); await s.openPlan("same-id"); s.planName = "First group";
  const first = { ...context.projectLocator }; context.projectLocator = { ...first, groupId: "00000000-0000-4000-8000-000000000017" };
  await s.openWorkbench(context.projectLocator, target); await s.openPlan("same-id"); s.planName = "Second group";
  context.projectLocator = first; s.clear(); await s.openWorkbench(first, target); await s.openPlan("same-id"); expect(s.planName).toBe("First group");
  context.root = "C:/another-synthetic-root"; s.clear(); await s.openWorkbench(first, target); await s.openPlan("same-id"); expect(s.planName).toBe("same-id");
});

it("keeps edits made during a pending save even after switching away and back", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id);
  let finish!: (value: SavedStressPlan) => void; f.api.stressPlansSave = vi.fn(async () => new Promise<SavedStressPlan>(resolve => { finish = resolve; }));
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); s.planName = "Submitted A"; const saving = s.savePlan(); s.planName = "Later A";
  await s.openPlan("B"); finish({ ...saved("A"), name: "Submitted A" }); await saving; expect(s.planName).toBe("B");
  f.api.stressPlansGet = async (_scope, id) => ({ ...saved(id), name: id === "A" ? "Submitted A" : id });
  await s.openPlan("A"); expect(s.planName).toBe("Later A");
});

it("does not apply a delayed plan selection after the current edited object is replaced", async () => {
  const f = await contractAssetFixture(); let finish!: (value: SavedStressPlan) => void; f.api.stressPlansGet = async () => new Promise(resolve => { finish = resolve; });
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); const reading = s.openPlan("old"); const replacement = saved("new").plan; s.plan = replacement; s.planName = "Replacement";
  finish(saved("old")); await reading; expect(s.planName).toBe("Replacement");
});

it("tracks the submitted baseline, preserves later edits, and protects parked drafts from eviction", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  let finish!: (value: SavedStressPlan) => void; f.api.stressPlansSave = async () => new Promise(resolve => { finish = resolve; });
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); expect(s.planDirty).toBe(false);
  s.planName = "Submitted"; const saving = s.savePlan(); expect(s.planSaving).toBe(true); expect(s.evict(f.root, f.projectLocator, true)).toBe(false);
  s.planName = "Later"; finish({ ...saved("A"), name: "Submitted" }); await saving; expect(s.planDirty).toBe(true);
  s.planName = "Submitted"; expect(s.planDirty).toBe(false); s.planName = "Parked"; await s.openPlan("B");
  expect(s.hasDraft(f.root, f.projectLocator)).toBe(true); expect(s.evict(f.root, f.projectLocator)).toBe(false);
  expect(s.evict(f.root, f.projectLocator, true)).toBe(true); expect(s.hasDraft(f.root, f.projectLocator)).toBe(false);
});

it("cancel restores a saved baseline and exits only the selected new draft", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); s.planName = "Changed"; s.discardPlan(); expect(s.planName).toBe("A"); expect(s.planDirty).toBe(false);
  s.planName = "Parked A"; s.newPlan(); s.planName = "New draft"; s.discardPlan(); expect(s.plan).toBeNull();
  await s.openPlan("A"); expect(s.planName).toBe("Parked A");
});

it("does not silently overwrite an externally changed baseline and cancellation accepts the latest version", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  const write = vi.fn(); f.api.stressPlansSave = write;
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); s.planName = "Local"; await s.openPlan("B");
  f.api.stressPlansGet = async (_scope, id) => ({ ...saved(id), name: id === "A" ? "Changed on disk" : id });
  await s.openPlan("A"); expect(s.planName).toBe("Local"); expect(s.planConflict).toBe(true); await s.savePlan(); expect(write).not.toHaveBeenCalled();
  s.discardPlan(); expect(s.planName).toBe("Changed on disk"); expect(s.planConflict).toBe(false);
});

it("keeps a clean in-flight save owned when reopening the same plan", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  let finish!: (value: SavedStressPlan) => void; f.api.stressPlansSave = async () => new Promise(resolve => { finish = resolve; });
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); const saving = s.savePlan(); await s.openPlan("A");
  expect(s.planSaving).toBe(true); finish(saved("A")); await saving; expect(s.planSaving).toBe(false); expect(s.planDirty).toBe(false);
});

it("accepts saved normalization only while the current value still equals the submitted snapshot", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  f.api.stressPlansSave = async (_scope, input) => ({ ...saved(input.id!), name: input.name.trim(), plan: input.plan });
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); s.planName = " Normalized "; await s.savePlan();
  expect(s.planName).toBe("Normalized"); expect(s.planDirty).toBe(false);
});

it("keeps a failed submission draft available and releases only its saving flag", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  f.api.stressPlansSave = async () => { throw Error("synthetic write failed"); };
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); s.planName = "Preserved"; await expect(s.savePlan()).rejects.toThrow("synthetic write failed");
  expect(s.planName).toBe("Preserved"); expect(s.planSaving).toBe(false); expect(s.planDirty).toBe(true); expect(s.hasDraft(f.root, f.projectLocator)).toBe(true);
});

it("recognizes its own saved version when a refresh arrives before the save receipt", async () => {
  const f = await contractAssetFixture(); let name = "A";
  f.api.stressPlansGet = async (_scope, id) => ({ ...saved(id), name }); f.api.stressPlansList = async () => [];
  let finish!: (value: SavedStressPlan) => void; f.api.stressPlansSave = async () => new Promise(resolve => { finish = resolve; });
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A"); s.planName = "Submitted"; const pending = s.savePlan();
  name = "Submitted"; await s.openPlan("A"); finish({ ...saved("A"), name }); await pending;
  expect(s.planConflict).toBe(false); expect(s.planDirty).toBe(false);
});

it("does not mark semantically unchanged object-key ordering as an unsaved plan", async () => {
  const f = await contractAssetFixture(); const value = saved("A");
  value.plan.target = { ...target, inputs: { first: "1", second: "2" } };
  f.api.stressPlansGet = async () => value; f.api.stressPlansList = async () => [];
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A");
  s.plan!.target = { ...target, inputs: { second: "2", first: "1" } }; expect(s.planDirty).toBe(false);
});

it("deduplicates an in-flight deletion and protects its project until the result arrives", async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  const finish: Array<(value: SavedStressPlan) => void> = [];
  const remove = vi.fn(async () => new Promise<SavedStressPlan>(resolve => { finish.push(resolve); })); f.api.stressPlansRemove = remove;
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan("A");
  const deleting = s.removePlan("A"), duplicate = s.removePlan("A");
  expect.soft(remove).toHaveBeenCalledTimes(1); expect.soft(s.evict(f.root, f.projectLocator, true)).toBe(false);
  for (const resolve of finish) resolve(saved("A")); await deleting; await duplicate; expect(s.plan).toBeNull();
});

it('invalidates an actually deleted plan after leaving and returning to the same project', async () => {
  const f = await contractAssetFixture(); f.api.stressPlansGet = async (_scope, id) => saved(id); f.api.stressPlansList = async () => [];
  const context = { root: f.root, locator: null, projectLocator: { ...f.projectLocator } };
  let finish!: () => void; f.api.stressPlansRemove = async () => { await new Promise<void>(resolve => { finish = resolve; }); return saved('A'); };
  const s = createStressStore({ api: f.api, getContext: () => context });
  await s.openWorkbench(context.projectLocator, target); await s.openPlan('A'); const deleting = s.removePlan('A');
  const first = { ...context.projectLocator }; context.projectLocator = { ...first, projectId: '00000000-0000-4000-8000-000000000099' }; await s.openWorkbench(context.projectLocator, target);
  context.projectLocator = first; await s.openWorkbench(first, target); await s.openPlan('A'); finish(); await deleting;
  expect(s.savedPlanId).toBeNull(); expect(s.plan).toBeNull();
});

it.each(['deleting', 'saving', 'conflicted'] as const)('refuses a new workbench run while the selected plan is %s', async state => {
  const f = await contractAssetFixture(); let remote = 'A'; f.api.stressPlansGet = async (_scope, id) => ({ ...saved(id), name: remote }); f.api.stressPlansList = async () => [];
  const run = vi.fn(async () => ({ ok: false as const, error: { code: 'target_denied' as const, message: 'No traffic', targetOrigin: 'https://synthetic.test' } })); f.api.stressRun = run;
  let finish!: () => void;
  f.api.stressPlansRemove = async () => { await new Promise<void>(resolve => { finish = resolve; }); return saved('A'); };
  f.api.stressPlansSave = async () => { await new Promise<void>(resolve => { finish = resolve; }); return saved('A'); };
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan('A'); let pending: Promise<unknown> | undefined;
  if (state === 'deleting') pending = s.removePlan('A');
  else if (state === 'saving') pending = s.savePlan();
  else { s.planName = 'Local'; remote = 'Remote'; await s.openPlan('A'); }
  await s.startPlan(); await s.startPlan(true); expect.soft(run).not.toHaveBeenCalled(); if (pending) { finish(); await pending; }
});

it('clears obsolete remote conflict when the latest version has returned to the baseline', async () => {
  const f = await contractAssetFixture(); let remote = 'A'; f.api.stressPlansGet = async (_scope, id) => ({ ...saved(id), name: remote }); f.api.stressPlansList = async () => [];
  const s = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await s.openWorkbench(f.projectLocator, target); await s.openPlan('A'); s.planName = 'Local'; remote = 'External'; await s.openPlan('A'); expect(s.planConflict).toBe(true);
  remote = 'A'; await s.openPlan('A'); expect.soft(s.planConflict).toBe(false); s.discardPlan(); expect(s.planName).toBe('A');
});

it.each(['changed', 'deleted'])('protects stale drafts on save, including %s plans', async state => {
  const f = await contractAssetFixture();
  let current: SavedStressPlan | null = saved('A');
  f.api.stressPlansGet = async () => current;
  f.api.stressPlansList = async () => current ? [current] : [];
  const save = vi.fn(async () => { throw new Error('stress-plan-conflict'); });
  f.api.stressPlansSave = save;
  const store = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await store.openWorkbench(f.projectLocator, target);
  await store.openPlan('A');
  store.planName = 'My work';
  current = state === 'changed' ? { ...saved('A'), name: 'External' } : null;
  await store.savePlan();
  expect(save).toHaveBeenCalledWith(f.projectLocator, expect.objectContaining({ baseline: { name: saved('A').name, plan: saved('A').plan } }));
  expect(store.planConflict).toBe(true);
  expect(store.planName).toBe('My work');
  store.copyConflict();
  expect(store.savedPlanId).toBeNull();
  expect(store.planName).toBe('My work');
  expect(store.planConflict).toBe(false);
  expect(store.hasDraft(f.root, f.projectLocator)).toBe(true);
});

it('retains a parked draft after deletion and refuses to delete a newer listed version', async () => {
  const f = await contractAssetFixture();
  let items = [saved('A'), saved('B')];
  f.api.stressPlansGet = async (_scope, id) => items.find(row => row.id === id) ?? null;
  f.api.stressPlansList = async () => items;
  const remove = vi.fn(async () => saved('A'));
  f.api.stressPlansRemove = remove;
  const store = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await store.openLibrary(f.projectLocator);
  await store.openPlan('A');
  store.planName = 'Local edit';
  await store.openPlan('B');
  items = [saved('A'), saved('B')];
  items[0]!.plan.termination.maxIterations = 12;
  await store.loadPlans();
  await expect(store.removePlan('A', items[0])).rejects.toThrow('stress-plan-conflict');
  expect(remove).not.toHaveBeenCalled();
  items = [saved('B')];
  await store.loadPlans();
  const retained = store.unsavedPlans.find(row => row.name === 'Local edit');
  expect(retained).toBeDefined();
  expect(store.projectDrafts(f.root, f.projectLocator)).toContainEqual(
    expect.objectContaining({ key: retained!.key, name: 'Local edit', conflict: true }),
  );
  expect(store.projectDrafts(f.root + '-other', f.projectLocator)).toEqual([]);
  store.reopenDraft(retained!.key);
  expect(store.planConflict).toBe(true);
  store.copyConflict();
  expect(store.planName).toBe('Local edit');
  expect(store.plan?.termination.maxIterations).toBe(10);
});

it('never launches a parked saved plan while its raw editor has incomplete values', async () => {
  const f = await contractAssetFixture();
  f.api.stressPlansGet = async (_scope,id) => saved(id);
  const run = vi.spyOn(f.api, 'stressRun');
  const store = createStressStore({ api: f.api, getContext: () => ({ root: f.root, locator: null, projectLocator: f.projectLocator }) });
  await store.openLibrary(f.projectLocator);
  await store.openPlan('A');
  store.markPlanIncomplete(true);
  await store.openPlan('B');
  await store.startPlan(false, { id: 'A', root: f.root, scope: f.projectLocator, revision: 'r1', plan: saved('A').plan });
  expect(run).not.toHaveBeenCalled();
});
