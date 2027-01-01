import { toStressTrial } from "../../../shared/stressTrial.js";
import { archiveReadFailureCode } from "../execution/archiveReadFailure.js";
import { createPinia, defineStore } from "pinia";
import type { StressThresholds } from "@apitern/core";
import type { StressPreflightResult } from "../../../shared/types.js";
import type { SavedStressPlan, StressPlan, StressTarget, StressComparison, StressReportV2 } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import type { ApiLocator, ProjectLocator } from "../../../shared/locations.js";
import { stressTargetIdentity, type ApiccApi, type DesktopStressReport, type StressRunInput, type StressProgressDTO, type StressRunSummaryDTO } from "../../../shared/types.js";
import { apiSessionKey, projectSessionKey } from "./localIdentity.js";

export interface SavedStressLaunch {
  updatedAt?:number;
  root: string;
  scope: ProjectLocator;
  id: string;
  revision: string;
  plan: StressPlan;
}

export interface PendingStressConfirmation {
  origin: string;
  locator: ApiLocator;
  projectLocator: ProjectLocator;
  root: string;
  sessionKey: string;
  generation: number;
  token: number;
}

export interface StressContext {
  root: string;
  locator: ApiLocator | null;
  projectLocator?: ProjectLocator | null;
}

interface PlanValue { name: string; plan: StressPlan }
interface PlanDraft extends PlanValue {
  root: string; scope: ProjectLocator; savedId: string | null; baseline: PlanValue;
  persisted: boolean; saving: boolean; remote?: PlanValue; deleted?: boolean; incomplete?: boolean;
  /** A case/workflow shortcut must never inherit another plan's traffic. */
  shortcutTarget?: string;
}
function shortcutKey(root: string, scope: ProjectLocator, target: StressTarget) {
  return JSON.stringify([projectSessionKey(root, scope), stressTargetIdentity(target)]);
}
function acceptsShortcut(draft: PlanDraft | undefined, key: string) {
  return draft?.shortcutTarget === key && !draft.savedId && !draft.persisted && !draft.deleted && !draft.plan.scenarios
    && shortcutKey(draft.root, draft.scope, draft.plan.target) === key;
}
const samePlanValue = (left: PlanValue, right: PlanValue) => sameProjectSaveValue([left.name, left.plan], [right.name, right.plan]);

/**
 * 压测表单状态：mode 决定 start 组装哪个终止条件；用例/环境由当前接口上下文驱动。
 */
export interface StressForm {
  caseId: string | null;
  envName: string | null;
  concurrency: number;
  mode: "iterations" | "duration";
  iterations: number;
  durationSeconds: number;
  thresholds: StressThresholds;
  connectionMode: "pooled" | "fresh";
}

export function createStressFormDefaults(): StressForm {
  return {
    caseId: null, envName: null, concurrency: 1, mode: "iterations", iterations: 10, durationSeconds: 10,
    thresholds: {}, connectionMode: "pooled",
  };
}

function copyApiLocator(locator: ApiLocator): ApiLocator {
  return {
    workspaceId: locator.workspaceId,
    groupId: locator.groupId,
    projectId: locator.projectId,
    collectionId: locator.collectionId,
    folderIds: [...locator.folderIds],
    apiId: locator.apiId,
  };
}

function projectOf(locator: ApiLocator): ProjectLocator {
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
}

function sessionFor(context: StressContext, locator: ApiLocator): PendingStressConfirmation | null {
  if (!context.root || !context.locator) return null;
  const actualKey = apiSessionKey(context.root, context.locator);
  const submittedLocator = copyApiLocator(locator);
  const submittedKey = apiSessionKey(context.root, submittedLocator);
  if (actualKey !== submittedKey) return null;
  return {
    origin: "",
    locator: submittedLocator,
    projectLocator: projectOf(submittedLocator),
    root: context.root,
    sessionKey: submittedKey,
    generation: 0,
    token: 0,
  };
}

/** Store for the currently selected local API. Root + complete API locator fence every async result. */
export function createStressStore(deps: {
  api: ApiccApi;
  getContext: () => StressContext;
  projectEnvironment?: () => string | null;
  trustOrigin?: (locator: ProjectLocator, origin: string) => Promise<void>;
}) {
  const { api } = deps;
  type PlanRun = { invocationId: string; root: string; hostRoot: string | null; scope: ProjectLocator; target: StressTarget; generation: number; runId: string | null; hostGeneration: number | null; cancelled: boolean; stopping: Promise<void> | null };
  let activePlan: PlanRun | null = null;
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const contextScope = () => { const c = deps.getContext(); return c.projectLocator === undefined ? c.locator ? projectOf(c.locator) : null : c.projectLocator; };
  const ownerKey = (root: string, scope: ProjectLocator) => projectSessionKey(root, scope);
  return defineStore("stress", {
    state: () => ({
      running: false,
      report: null as DesktopStressReport | null,
      file: null as string | null,
      error: null as string | null,
      form: createStressFormDefaults(),
      generation: 0,
      activeRoot: null as string | null,
      activeSessionKey: null as string | null,
      confirmedTargetOrigins: [] as string[],
      pendingTargetOrigin: null as string | null,
      pendingConfirmation: null as PendingStressConfirmation | null,
      attemptToken: 0,
      confirmationInFlight: false,
      planOwner: null as { root: string; scope: ProjectLocator } | null,
      plan: null as StressPlan | null,
      plans: [] as SavedStressPlan[],
      planName: "",
      savedPlanId: null as string | null,
      planDraftKey: "",
      planDrafts: {} as Record<string, PlanDraft>,
      planTargetIndex: {} as Record<string, string>,
      planDefaultTarget: null as StressTarget | null,
      planRemovals: {} as Record<string, boolean>,
      planReport: null as DesktopStressReport | StressReportV2 | null,
      planFile: null as string | null,
      planState: "idle" as "idle" | "preparing" | "warmup" | "running" | "draining" | "stopping" | "finished",
      progress: null as StressProgressDTO | null,
      history: [] as StressRunSummaryDTO[],
      historyFailure: undefined as ReturnType<typeof archiveReadFailureCode>,
      baselineFile: null as string | null,
      comparison: null as StressComparison | null,
      comparisonError: null as string | null,
      planConfirmedOrigins: [] as string[],
      planPendingOrigin: null as string | null,
      planConfirmation: null as { plan: StressPlan; generation: number; saved?: SavedStressLaunch; trial?: boolean; indices?: number[]; source?: StressPlan; revision?: string; approvedDefinition?: string } | null,
      preflight: null as StressPreflightResult | null,
      preflightTrial: false,
      checking: false,
      preflightRequest: 0,
      historyRequest: 0,
      comparisonRequest: 0,
      // Plans and reports compete for the same visible selection. List refreshes are independent.
      planReadRequest: 0,
      planListRequest: 0,
      planSaveRequest: 0,
    }),
    getters: {
      unsavedPlans(): Array<{ key: string; name: string }> {
        const owner = this.planOwner;
        if (!owner) return [];
        return Object.entries(this.planDrafts)
          .filter(([, draft]) => (!draft.persisted || draft.deleted) && ownerKey(draft.root, draft.scope) === ownerKey(owner.root, owner.scope))
          .map(([key, draft]) => ({ key, name: key === this.planDraftKey ? this.planName : draft.name }));
      },
      planDirty(): boolean {
        const draft = this.planDrafts[this.planDraftKey];
        return !!this.plan && !!draft && (!!draft.incomplete || !samePlanValue({ name: this.planName, plan: this.plan }, draft.baseline));
      },
      planSaving(): boolean { return !!this.planDrafts[this.planDraftKey]?.saving; },
      planConflict(): boolean { const draft = this.planDrafts[this.planDraftKey]; return !!(draft?.remote || draft?.deleted); },
      planDeleting(): boolean { return !!this.planRemovals[this.planDraftKey]; },
    },
    actions: {
      rememberPlan(): PlanDraft | null {
        const owner = this.planOwner; if (!owner || !this.plan) return null;
        let key = this.planDraftKey, draft = this.planDrafts[key];
        if (!draft || draft.root !== owner.root || ownerKey(draft.root, draft.scope) !== ownerKey(owner.root, owner.scope)
          || draft.savedId !== this.savedPlanId || draft.plan !== this.plan) {
          key = this.savedPlanId ? JSON.stringify([ownerKey(owner.root, owner.scope), "saved", this.savedPlanId])
            : JSON.stringify([ownerKey(owner.root, owner.scope), "new", crypto.randomUUID()]);
          draft = this.planDrafts[key];
          if (!draft) {
            const saved = this.plans.find(item => item.id === this.savedPlanId);
            draft = { root: owner.root, scope: clone(owner.scope), name: this.planName, plan: this.plan,
              savedId: this.savedPlanId, persisted: !!this.savedPlanId, saving: false,
              baseline: saved ? clone({ name: saved.name, plan: saved.plan }) : clone({ name: this.planName, plan: this.plan }) };
            this.planDrafts[key] = draft;
          }
          this.planDraftKey = key;
        }
        draft = this.planDrafts[key]!;
        draft.name = this.planName; draft.plan = this.plan;
        for (const [target, previous] of Object.entries(this.planTargetIndex)) {
          if (previous === key) delete this.planTargetIndex[target];
        }
        if (draft.shortcutTarget && acceptsShortcut(draft, draft.shortcutTarget))
          this.planTargetIndex[draft.shortcutTarget] = key;
        return this.planDrafts[key]!;
      },
      markPlanIncomplete(incomplete: boolean) {
        const draft = this.planDrafts[this.planDraftKey];
        if (draft) draft.incomplete = incomplete;
        if (incomplete && !this.planConfirmation?.saved) this.denyPlanTarget();
      },
      cancelSelectionRead() {
        this.planReadRequest++;
      },
      reopenDraft(key: string) {
        if (this.running || this.planSaving || this.planDeleting || !this.unsavedPlans.some(item => item.key === key)) return;
        this.rememberPlan();
        this.planReadRequest++;
        this.selectPlanDraft(key);
      },
      restoreDraft(key:string) {
        if (this.running || this.planSaving || this.planDeleting)
          return !!key && this.planCurrent() && key===this.planDraftKey;
        const draft=this.planDrafts[key], owner=this.planOwner;
        if (!owner || !this.planCurrent() || key && (!draft || draft.deleted ||
            ownerKey(owner.root,owner.scope)!==ownerKey(draft.root,draft.scope))) return false;
        this.rememberPlan();
        this.planReadRequest++;
        if (key) this.selectPlanDraft(key);
        else {
          this.planDraftKey=""; this.savedPlanId=null; this.plan=null; this.planName="";
          this.denyPlanTarget();
        }
        return true;
      },
      selectPlanDraft(key: string) {
        const draft = this.planDrafts[key]; if (!draft) return;
        this.planDraftKey = key; this.plan = draft.plan; this.planName = draft.name; this.savedPlanId = draft.savedId;
        this.rememberPlan();
        this.denyPlanTarget();
      },
      newPlan(target?: StressTarget) {
        if (this.running) return;
        const selected = target ?? this.plan?.target ?? this.planDefaultTarget; if (!selected || !this.planOwner) return;
        this.rememberPlan(); this.planReadRequest++;
        this.plan = StressPlanSchema.parse({ formatVersion: 1, target: clone(selected), load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 } });
        this.savedPlanId = null; this.planName = ""; this.planDraftKey = ""; this.rememberPlan();
        this.planReport = null; this.planFile = null; this.comparison = null; this.comparisonError = null; this.denyPlanTarget();
      },
      discardPlan() {
        if (this.running || this.planSaving || this.planDeleting) return;
        const key = this.planDraftKey, draft = this.planDrafts[key]; if (!draft) return;
        this.planReadRequest++;
        if (!draft.persisted || draft.deleted) {
          delete this.planDrafts[key]; this.planDraftKey = ""; this.plan = null; this.savedPlanId = null; this.planName = "";
          for (const [target, selected] of Object.entries(this.planTargetIndex)) if (selected === key) delete this.planTargetIndex[target];
        } else {
          const value = draft.remote ?? draft.baseline; draft.baseline = clone(value); draft.plan = clone(value.plan); draft.name = value.name; delete draft.remote; delete draft.incomplete;
          this.selectPlanDraft(key);
        }
        this.denyPlanTarget();
      },
      projectDrafts(root: string, scope: ProjectLocator) {
        const wanted = ownerKey(root, scope);
        return Object.entries(this.planDrafts).flatMap(([key,draft]) => {
          if (ownerKey(draft.root,draft.scope) !== wanted) return [];
          const value = key === this.planDraftKey && this.plan ? { name:this.planName,plan:this.plan } : draft;
          const conflict = !!draft.remote || !!draft.deleted;
          if (!draft.saving && !draft.incomplete && !conflict && samePlanValue(value,draft.baseline)) return [];
          return [{ key,name:value.name,saving:draft.saving,conflict }];
        });
      },
      discardDraft(key:string) {
        const draft = this.planDrafts[key];
        if (!draft || draft.saving || this.running || this.planSaving || this.planDeleting) return;
        if (key === this.planDraftKey) { this.discardPlan(); return; }
        delete this.planDrafts[key];
        for (const [target,selected] of Object.entries(this.planTargetIndex)) if (selected === key) delete this.planTargetIndex[target];
      },
      hasDraft(root: string, scope: ProjectLocator): boolean {
        return this.projectDrafts(root, scope).length > 0;
      },
      evict(root: string, scope: ProjectLocator, discard = false): boolean {
        const wanted = ownerKey(root, scope);
        const prefix = JSON.stringify([wanted]).slice(0, -1) + ",";
        if (activePlan && ownerKey(activePlan.root, activePlan.scope) === wanted) return false;
        if (Object.keys(this.planRemovals).some(key => key.startsWith(prefix))) return false;
        if (Object.values(this.planDrafts).some(draft => ownerKey(draft.root, draft.scope) === wanted && draft.saving)) return false;
        if (!discard && this.hasDraft(root, scope)) return false;
        const keys = new Set(Object.entries(this.planDrafts).filter(([, draft]) => ownerKey(draft.root, draft.scope) === wanted).map(([key]) => key));
        for (const key of keys) delete this.planDrafts[key];
        for (const [target, key] of Object.entries(this.planTargetIndex)) if (keys.has(key) || target.startsWith(prefix)) delete this.planTargetIndex[target];
        if (this.planOwner && ownerKey(this.planOwner.root, this.planOwner.scope) === wanted) {
          this.planReadRequest++; this.planOwner = null; this.plan = null; this.planName = ""; this.savedPlanId = null; this.planDraftKey = ""; this.planDefaultTarget = null; this.denyPlanTarget();
          this.planReport = null; this.planFile = null; this.plans = []; this.history = []; this.historyFailure = undefined; this.baselineFile = null; this.comparison = null; this.comparisonError = null;
        }
        return true;
      },
      planCurrent(owner?: { root: string; scope: ProjectLocator } | null, generation?: number): boolean {
        owner ??= this.planOwner; generation ??= this.generation;
        const scope = contextScope(), c = deps.getContext();
        return !!owner && generation === this.generation && !!scope && c.root === owner.root
          && !!this.planOwner && ownerKey(c.root, scope) === ownerKey(owner.root, owner.scope)
          && ownerKey(this.planOwner.root, this.planOwner.scope) === ownerKey(owner.root, owner.scope);
      },
      async openLibrary(scope: ProjectLocator, retainedKey = "") {
        const root = deps.getContext().root;
        const current = contextScope();
        if (!root || !current || ownerKey(root, scope) !== ownerKey(root, current)) return;
        if (!this.planCurrent()) {
          this.clear();
          this.planOwner = { root, scope: clone(scope) };
          const draft = this.planDrafts[retainedKey];
          if (draft && ownerKey(root, scope) === ownerKey(draft.root, draft.scope)) this.selectPlanDraft(retainedKey);
        }
        await this.loadPlans();
      },
      async openWorkbench(scope: ProjectLocator, target: StressTarget, initialEnvironmentId?: string | null) {
        const root = deps.getContext().root;
        if (!root || !contextScope() || ownerKey(root, scope) !== ownerKey(root, contextScope()!)) return;
        const changed = !this.planOwner || ownerKey(root, scope) !== ownerKey(this.planOwner.root, this.planOwner.scope);
        if (changed) { this.clear(); this.planOwner = { root, scope: clone(scope) }; }
        this.planDefaultTarget = clone(target);
        const key = shortcutKey(root, scope, target);
        this.rememberPlan();
        this.planReadRequest++;
        if (!this.plan || !acceptsShortcut(this.planDrafts[this.planDraftKey], key)) {
          if (!changed && this.plan) { if (activePlan) void this.stopPlan(); this.generation++; }
          const previous = this.planTargetIndex[key];
          if (previous && acceptsShortcut(this.planDrafts[previous], key)) this.selectPlanDraft(previous);
          else {
            this.plan = StressPlanSchema.parse({ formatVersion: 1, target: clone(target),
              ...(initialEnvironmentId ? { environmentId: initialEnvironmentId } : {}),
              load: { kind: "constant-vus", vus: 1 }, termination: { maxIterations: 10 } });
            this.savedPlanId = null; this.planName = ""; this.planDraftKey = "";
            this.rememberPlan()!.shortcutTarget = key;
            this.planTargetIndex[key] = this.planDraftKey;
          }
          this.planReport = null; this.planFile = null; this.comparison = null; this.comparisonError = null;
        }
        this.denyPlanTarget();
        await this.loadPlans();
      },
      async loadPlans() {
        const owner = this.planOwner, generation = this.generation;
        if (!this.planCurrent(owner, generation) || !owner) return;
        const request = ++this.planListRequest;
        const values = await api.stressPlansList(clone(owner.scope));
        if (request !== this.planListRequest || !this.planCurrent(owner, generation)) return;
        const current = new Map(values.map(row => [row.id, row]));
        for (const [key, draft] of Object.entries(this.planDrafts)) {
          if (!draft.savedId || draft.saving || ownerKey(draft.root, draft.scope) !== ownerKey(owner.root, owner.scope)) continue;
          const row = current.get(draft.savedId);
          // A stale selection must remain reachable even after the backing file vanishes.
          if (!row) {
            if (this.plans.some(p => p.id === draft.savedId) || draft.incomplete || !samePlanValue(draft, draft.baseline)) {
              draft.deleted = true;
              delete draft.remote;
            }
          } else {
            delete draft.deleted;
            if (samePlanValue(row, draft.baseline)) delete draft.remote;
            else draft.remote = clone({ name: row.name, plan: row.plan });
          }
          if ((draft.deleted || draft.remote) && this.planDraftKey === key) this.denyPlanTarget();
        }
        this.plans = values;
      },
      async openPlan(id: string) {
        const owner = this.planOwner, generation = this.generation;
        if (this.running || !owner || !this.planCurrent(owner, generation)) return;
        const request = ++this.planReadRequest, capturedPlan = this.plan;
        const current = () => !this.running && !activePlan && request === this.planReadRequest
          && this.plan === capturedPlan && this.planCurrent(owner, generation);
        const saved = await api.stressPlansGet(clone(owner.scope), id).catch(error => {
          if (current()) throw error;
        });
        if (!saved || !current()) return;
        this.rememberPlan();
        const key = JSON.stringify([ownerKey(owner.root, owner.scope), "saved", id]), old = this.planDrafts[key], value = clone({ name: saved.name, plan: saved.plan });
        if (old && (old.saving || old.incomplete || !samePlanValue(old, old.baseline))) { delete old.deleted; if (!samePlanValue(value, old.baseline)) old.remote = value; else delete old.remote; }
        else this.planDrafts[key] = { root: owner.root, scope: clone(owner.scope), savedId: id, persisted: true, saving: false, ...value, baseline: clone(value) };
        this.selectPlanDraft(key);
        return true;
      },
      async savePlan() {
        const owner = this.planOwner, generation = this.generation;
        if (this.running || !this.plan || !owner || !this.planCurrent(owner, generation) || this.planConflict || this.planDeleting) return;
        const draft = this.rememberPlan(), key = this.planDraftKey; if (!draft || draft.saving || draft.incomplete) return;
        const submitted = { name: this.planName, plan: StressPlanSchema.parse(clone(this.plan)) }; draft.saving = true;
        try {
          const saved = await api.stressPlansSave(clone(owner.scope), { ...(draft.savedId ? { id: draft.savedId, baseline: clone(draft.baseline) } : {}), ...submitted });
          if (this.planDrafts[key] !== draft) return;
          const active = this.planDraftKey === key && this.plan === draft.plan;
          const savedValue = clone({ name: saved.name, plan: saved.plan });
          if (!draft.incomplete && samePlanValue(active ? { name: this.planName, plan: this.plan! } : draft, submitted)) {
            draft.name = savedValue.name; draft.plan = clone(savedValue.plan);
            if (active) { this.planName = draft.name; this.plan = draft.plan; }
          }
          if (draft.remote && samePlanValue(draft.remote, savedValue)) delete draft.remote;
          draft.baseline = savedValue; draft.persisted = true; draft.savedId = saved.id;
          const nextKey = JSON.stringify([ownerKey(owner.root, owner.scope), "saved", saved.id]);
          if (nextKey !== key) {
            this.planDrafts[nextKey] = draft; delete this.planDrafts[key];
            for (const [target, selected] of Object.entries(this.planTargetIndex)) if (selected === key) delete this.planTargetIndex[target];
          }
          if (active) { this.planDraftKey = nextKey; this.savedPlanId = saved.id; }
          if (this.planCurrent(owner, generation)) await this.loadPlans();
        } catch (error) {
          if (!String(error).includes("stress-plan-conflict") || !draft.savedId || !this.planCurrent(owner, generation)) throw error;
          const latest = await api.stressPlansGet(clone(owner.scope), draft.savedId);
          if (this.planDrafts[key] !== draft) return;
          if (latest) draft.remote = clone({ name: latest.name, plan: latest.plan });
          else draft.deleted = true;
          this.denyPlanTarget();
          if (this.planCurrent(owner, generation)) await this.loadPlans();
        } finally { draft.saving = false; }
      },
      copyConflict() {
        if (!this.planConflict || !this.plan || this.planDrafts[this.planDraftKey]?.incomplete || this.planSaving || this.running || this.planDeleting) return;
        const copy = clone({ name: this.planName, plan: this.plan });
        this.discardPlan();
        this.newPlan(copy.plan.target);
        Object.assign(this.plan!, copy.plan);
        this.planName = copy.name;
        this.rememberPlan();
      },
      async removePlan(id: string, observed?: PlanValue) {
        const owner = this.planOwner, generation = this.generation;
        if (this.running || !owner || !this.planCurrent(owner, generation) || Object.values(this.planDrafts).some(draft => draft.savedId === id && draft.saving && ownerKey(draft.root, draft.scope) === ownerKey(owner.root, owner.scope))) return;
        const key = JSON.stringify([ownerKey(owner.root, owner.scope), "saved", id]); if (this.planRemovals[key]) return;
        const draft = this.planDrafts[key];
        if (this.blockedSavedPlan(id) || draft && observed && !samePlanValue(observed, draft.baseline)) {
          throw new Error("stress-plan-conflict");
        }
        const baseline = draft?.baseline ?? observed ?? this.plans.find(row => row.id === id);
        if (!baseline) return;
        this.planRemovals[key] = true;
        try { await api.stressPlansRemove(clone(owner.scope), id, clone({ name: baseline.name, plan: baseline.plan }));
        delete this.planDrafts[key];
        for (const [target, selected] of Object.entries(this.planTargetIndex)) if (selected === key) delete this.planTargetIndex[target];
        // Deletion is a persisted fact, including after leaving and returning to this owner.
        if (!this.planCurrent(owner)) return;
        this.planReadRequest++;
        if (this.savedPlanId === id) { this.savedPlanId = null; this.planName = ""; this.plan = null; this.planDraftKey = ""; this.denyPlanTarget(); }
        await this.loadPlans();
        } finally { delete this.planRemovals[key]; }
      },
      async loadStressHistory() {
        const owner = this.planOwner, generation = this.generation, request = ++this.historyRequest;
        if (!owner || !this.planCurrent(owner, generation)) return;
        const current = () => this.planCurrent(owner, generation) && request === this.historyRequest;
        try {
          const rows = await api.stressRunsList(clone(owner.scope));
          if (!current()) return;
          this.history = rows;
          this.historyFailure = undefined;
        } catch (error) {
          if (!current()) return;
          const reason = archiveReadFailureCode(error);
          if (!reason) throw error;
          this.historyFailure = reason;
        }
      },
      async openStressReport(file: string) {
        const owner = this.planOwner, generation = this.generation, request = ++this.planReadRequest;
        if (!owner || !this.planCurrent(owner, generation)) return;
        const current = () => this.planCurrent(owner, generation) && request === this.planReadRequest;
        try {
          const value = await api.stressRunsGet(clone(owner.scope), file);
          if (!current() || value?.kind !== "stress") return;
          if (value.report.projectId && value.report.projectId !== owner.scope.projectId) throw new Error("历史记录不属于当前项目");
          this.planReport = value.report; this.planFile = file;
          await this.compareBaseline();
          if (current() && this.planFile === file) return true;
        } catch (error) {
          if (current()) throw error;
        }
      },
      async selectBaseline(file: string | null) {
        this.baselineFile = file; await this.compareBaseline();
      },
      async compareBaseline() {
        const owner = this.planOwner, generation = this.generation, request = ++this.comparisonRequest;
        this.comparison = null; this.comparisonError = null;
        const baseFile = this.baselineFile, candidateFile = this.planFile;
        if (!owner || !baseFile || !candidateFile || baseFile === candidateFile || !this.planCurrent(owner, generation)) return;
        try {
          const result = await api.stressCompare(clone(owner.scope), { baseFile, candidateFile });
          if (this.planCurrent(owner, generation) && request === this.comparisonRequest) this.comparison = result;
        } catch (e) { if (this.planCurrent(owner, generation) && request === this.comparisonRequest) this.comparisonError = e instanceof Error ? e.message : String(e); }
      },
      async exportReport(format: "html" | "json") {
        const owner = this.planOwner;
        if (!owner || !this.planFile || !this.planCurrent(owner)) return;
        const include = this.baselineFile && this.baselineFile !== this.planFile && !this.comparison?.sameRun;
        return api.stressExport(clone(owner.scope), { file: this.planFile, ...(include ? { baselineFile: this.baselineFile! } : {}), format });
      },
      clearPreflight() {
        this.preflightRequest++;
        this.preflight = null;
        this.checking = false;
      },
      blockedSavedPlan(id: string) {
        const owner = this.planOwner;
        if (!owner) return false;
        const key = JSON.stringify([ownerKey(owner.root, owner.scope), "saved", id]);
        const draft = this.planDrafts[key];
        if (this.planRemovals[key]) return true;
        if (!draft) return false;
        const value = key === this.planDraftKey && this.plan ? { name: this.planName, plan: this.plan } : draft;
        return !!(draft.saving || draft.incomplete || draft.remote || draft.deleted || !samePlanValue(value, draft.baseline));
      },
      capturePlan(trial: boolean, indices?: number[]) {
        const plan = StressPlanSchema.parse(clone(this.plan));
        const environmentId = plan.environmentId ?? deps.projectEnvironment?.();
        if (environmentId) plan.environmentId = environmentId;
        return trial ? toStressTrial(plan, indices) : plan;
      },
      async checkPlan(trial = false, indices?: number[]) {
        const owner = this.planOwner, generation = this.generation;
        if (this.running || this.checking || !owner || !this.plan || !this.planCurrent(owner, generation)) return;
        const plan = this.capturePlan(trial, indices), request = ++this.preflightRequest;
        this.checking = true; this.preflight = null; this.preflightTrial = trial;
        try {
          const result = await api.stressPreflight(clone(owner.scope), plan);
          if (request === this.preflightRequest && this.planCurrent(owner, generation) && this.plan
            && sameProjectSaveValue(this.capturePlan(trial, indices), plan)) this.preflight = result;
        } finally { if (request === this.preflightRequest) this.checking = false; }
      },
      async startPlan(retry = false, saved?: SavedStressLaunch, trial = false, indices?: number[], review?: { revision: string; origins: string[] }) {
        if (this.running || activePlan || this.checking || (retry && !this.planConfirmation)) return;
        if (!saved && (this.planDrafts[this.planDraftKey]?.incomplete || this.planSaving || this.planDeleting || this.planConflict)) return;
        if (saved && this.blockedSavedPlan(saved.id)) return;
        if (saved) {
          const scope = contextScope(), root = deps.getContext().root;
          if (!scope || ownerKey(root, scope) !== ownerKey(saved.root, saved.scope)) throw new Error("run-launch-preview-changed");
          if (!this.planCurrent()) { this.clear(); this.planOwner = { root, scope: clone(scope) }; }
        }
        const owner = this.planOwner, generation = this.generation;
        const selected = saved?.plan ?? this.plan;
        if (!selected || !owner || !this.planCurrent(owner, generation)) return;
        const pending = retry ? this.planConfirmation : null;
        if (pending) { trial = !!pending.trial; indices = pending.indices; }
        const source = saved ? undefined : this.capturePlan(false);
        const binding = saved ?? (!trial && this.savedPlanId && !this.planDirty && !this.planConflict
          ? this.plans.find(row => row.id === this.savedPlanId && samePlanValue(row, { name: this.planName, plan: this.plan! })) : undefined);
        const plan = pending ? clone(pending.plan) : saved ? StressPlanSchema.parse(clone(saved.plan)) : this.capturePlan(trial, indices);
        this.planReadRequest++;
        this.clearPreflight();
        const request = this.preflightRequest;
        this.preflightTrial = trial;
        if (!retry) this.planConfirmedOrigins = review ? [...review.origins] : [];
        this.planPendingOrigin = null; this.planConfirmation = null;
        const run: PlanRun = { invocationId: crypto.randomUUID(), root: owner.root, hostRoot: null, scope: clone(owner.scope), target: clone(plan.target), generation, runId: null, hostGeneration: null, cancelled: false, stopping: null };
        activePlan = run; this.running = true; this.planState = "preparing"; this.error = null; this.progress = null;
        const current = () => activePlan === run && this.planCurrent(owner, generation);
        const dispose = api.onStressProgress((value) => {
          if (activePlan !== run || value.invocationId !== run.invocationId || !value.target
            || value.sourceRoot !== run.root || ownerKey(run.root, value.projectLocator) !== ownerKey(run.root, run.scope)
            || JSON.stringify(value.target) !== JSON.stringify(stressTargetIdentity(run.target))) return;
          if (!run.runId) {
            if (value.state !== "preparing") return;
            run.runId = value.runId; run.hostGeneration = value.generation; run.hostRoot = value.root;
          }
          if (value.runId !== run.runId || value.generation !== run.hostGeneration || value.root !== run.hostRoot) return;
          if (run.cancelled) void this.stopPlan();
          if (!current()) return;
          this.progress = value;
          // The completion Promise also covers persistence and release of the host active slot.
          if (run.cancelled || this.planState === "stopping") this.planState = "stopping";
          else if (value.state !== "finished") this.planState = value.state === "stopping" ? "stopping" : value.phase === "warmup" ? "warmup" : value.phase === "drain" || value.phase === "vu-teardown" || value.phase === "teardown" ? "draining" : value.state === "running" ? "running" : "preparing";
        });
        try {
          let previewRevision = saved?.revision;
          if (!saved) {
            const result = await api.stressPreflight(run.scope, plan);
            if (!current() || run.cancelled || request !== this.preflightRequest || !this.plan
              || !sameProjectSaveValue(source, this.capturePlan(false)) || !sameProjectSaveValue(this.capturePlan(trial, indices), plan)) return;
            this.preflight = result;
            if (!result.ok) { this.planConfirmedOrigins = []; return; }
            if (review && (review.revision !== result.revision || !sameProjectSaveValue(review.origins, result.origins))) {
              this.denyPlanTarget(); this.clearPreflight(); this.error = "run-launch-preview-changed"; return;
            }
            if (pending?.revision && pending.revision !== result.revision && (!pending.approvedDefinition || result.definitionKey !== pending.approvedDefinition)) {
              this.denyPlanTarget(); this.clearPreflight(); this.error = "run-launch-preview-changed"; return;
            }
            previewRevision = result.revision;
          }
          const out = await api.stressRun({ kind: "plan", root: run.root, invocationId: run.invocationId, projectLocator: run.scope, plan, previewRevision, ...(binding ? { savedPlanId:binding.id, savedPlanVersion:binding.updatedAt } : {}), ...(trial ? { trial: true as const } : {}), ...(this.planConfirmedOrigins.length ? { confirmedTargetOrigins: [...this.planConfirmedOrigins] } : {}) });
          if (!current()) return;
          if (!out.ok) {
            if (out.error.code === "target_confirmation_required" && out.error.targetOrigin && !run.cancelled && (saved || request === this.preflightRequest)) {
              this.planPendingOrigin = out.error.targetOrigin; this.planConfirmation = { plan, generation, trial, indices, source, revision: previewRevision, ...(saved ? { saved: clone(saved) } : {}) };
            } else { this.error = out.error.message; this.planConfirmedOrigins = []; }
            return;
          }
          if (run.runId && out.runId !== run.runId || out.report.projectId !== run.scope.projectId || out.report.runId !== out.runId
            || JSON.stringify(stressTargetIdentity(out.report.target)) !== JSON.stringify(stressTargetIdentity(run.target))) throw new Error("压测结果身份不匹配");
          // A new run result supersedes any archive selection still being read.
          this.planReadRequest++;
          this.planReport = out.report; this.planFile = out.file ?? null; this.planConfirmedOrigins = [];
          await this.compareBaseline();
          return out;
        } catch (e) {
          if (current()) { this.error = e instanceof Error ? e.message : String(e); this.planConfirmedOrigins = []; throw e; }
        } finally {
          dispose();
          if (activePlan === run) { activePlan = null; this.running = false; this.planState = this.planCurrent(owner, generation) ? "finished" : "idle"; }
        }
      },
      async confirmPlanTarget(trust: boolean, savedId?: string) {
        const pending = this.planConfirmation, owner = this.planOwner, origin = this.planPendingOrigin;
        if (!pending || pending.saved?.id !== savedId || !origin || !owner || this.confirmationInFlight || !this.planCurrent(owner, pending.generation)) return;
        if (!pending.saved && (!this.plan || !sameProjectSaveValue(this.capturePlan(false),pending.source) || !sameProjectSaveValue(this.capturePlan(!!pending.trial, pending.indices), pending.plan))) {
          this.denyPlanTarget(); this.clearPreflight(); return;
        }
        this.confirmationInFlight = true;
        try {
          if (trust) {
            if (!deps.trustOrigin) throw new Error("缺少项目目标信任持久化能力");
            if (pending.revision && !pending.saved) {
              const verified = await api.stressPreflight(clone(owner.scope), clone(pending.plan));
              if (pending !== this.planConfirmation) return;
              if (!verified.ok || pending.revision !== verified.revision) {
                this.denyPlanTarget(); this.clearPreflight(); this.error = "run-launch-preview-changed"; return;
              }
              pending.approvedDefinition = verified.definitionKey;
            }
            await deps.trustOrigin(clone(owner.scope), origin);
          }
          if (!this.planCurrent(owner, pending.generation) || pending !== this.planConfirmation) return;
          if (!this.planConfirmedOrigins.includes(origin)) this.planConfirmedOrigins.push(origin);
          return await this.startPlan(true, pending.saved);
        } finally { this.confirmationInFlight = false; }
      },
      denyPlanTarget() { this.planPendingOrigin = null; this.planConfirmation = null; this.planConfirmedOrigins = []; },
      async stopPlan() {
        const run = activePlan; if (!run) return;
        run.cancelled = true; if (this.planCurrent(this.planOwner, run.generation)) this.planState = "stopping";
        if (!run.runId || !run.hostRoot || run.stopping) return run.stopping;
        run.stopping = api.stressStop({ runId: run.runId, root: run.hostRoot, projectLocator: clone(run.scope) }).then(() => undefined).catch(e => {
          run.cancelled = false; run.stopping = null;
          if (activePlan === run && this.planCurrent(this.planOwner, run.generation)) { this.planState="running"; this.error = e instanceof Error ? e.message : String(e); }
        });
        return run.stopping;
      },
      resetAttemptContext() {
        this.confirmedTargetOrigins = [];
        this.pendingTargetOrigin = null;
        this.pendingConfirmation = null;
        this.confirmationInFlight = false;
      },
      invalidateAttempt() {
        this.generation += 1;
        this.attemptToken += 1;
        this.running = false;
        this.activeRoot = null;
        this.activeSessionKey = null;
        this.resetAttemptContext();
      },
      isCurrent(root: string, sessionKey: string, generation: number): boolean {
        if (generation !== this.generation || root !== this.activeRoot || sessionKey !== this.activeSessionKey) return false;
        const context = deps.getContext();
        return context.root === root && !!context.locator && apiSessionKey(root, context.locator) === sessionKey;
      },
      async runAttempt(snapshot: PendingStressConfirmation, token: number) {
        if (this.running) return;
        const caseId = this.form.caseId;
        if (!caseId) return;
        const { locator, projectLocator, root, sessionKey } = snapshot;
        const generation = this.generation;
        if (!this.isCurrent(root, sessionKey, generation)) return;
        this.running = true;
        this.error = null;
        try {
          const input: StressRunInput = {
            locator: copyApiLocator(locator),
            caseId,
            envName: this.form.envName ?? undefined,
            concurrency: this.form.concurrency,
            maxIterations: this.form.mode === "iterations" ? this.form.iterations : null,
            durationMs: this.form.mode === "duration" ? this.form.durationSeconds * 1000 : null,
            ...(Object.keys(this.form.thresholds).length > 0 ? { thresholds: { ...this.form.thresholds } } : {}),
            ...(this.form.connectionMode !== "pooled" ? { connectionMode: this.form.connectionMode } : {}),
            ...(this.confirmedTargetOrigins.length > 0 ? { confirmedTargetOrigins: [...this.confirmedTargetOrigins] } : {}),
          };
          const out = await api.stressRun(input);
          if (!this.isCurrent(root, sessionKey, generation)) return;
          if (!out.ok) {
            if (out.error.code === "target_confirmation_required" && out.error.targetOrigin) {
              this.pendingTargetOrigin = out.error.targetOrigin;
              this.pendingConfirmation = {
                origin: out.error.targetOrigin,
                locator: copyApiLocator(locator),
                projectLocator: { ...projectLocator },
                root,
                sessionKey,
                generation,
                token,
              };
              return;
            }
            const failure = Object.assign(new Error(out.error.message), out.error);
            this.error = failure.message;
            this.resetAttemptContext();
            throw failure;
          }
          this.report = out.report;
          this.file = out.file ?? null;
          this.resetAttemptContext();
        } catch (error) {
          if (!this.isCurrent(root, sessionKey, generation)) return;
          this.error = error instanceof Error ? error.message : String(error);
          this.resetAttemptContext();
          throw error;
        } finally {
          if (generation === this.generation && this.activeSessionKey === sessionKey) {
            this.running = false;
            if (!this.isCurrent(root, sessionKey, generation)) this.invalidateAttempt();
          }
        }
      },
      async start(locator: ApiLocator) {
        if (this.running) return;
        this.invalidateAttempt();
        const snapshot = sessionFor(deps.getContext(), locator);
        if (!snapshot) {
          this.error = "当前接口定位已切换，请重新选择接口";
          return;
        }
        this.activeRoot = snapshot.root;
        this.activeSessionKey = snapshot.sessionKey;
        const token = this.attemptToken;
        return this.runAttempt(snapshot, token);
      },
      async confirmTarget(locator: ApiLocator, trustProject: boolean) {
        const pending = this.pendingConfirmation;
        const active = sessionFor(deps.getContext(), locator);
        if (!pending || !active || pending.origin !== this.pendingTargetOrigin
          || pending.sessionKey !== active.sessionKey || pending.root !== active.root
          || pending.sessionKey !== this.activeSessionKey || pending.root !== this.activeRoot
          || pending.generation !== this.generation || pending.token !== this.attemptToken
          || this.confirmationInFlight) return;
        this.confirmationInFlight = true;
        try {
          if (trustProject) {
            if (!deps.trustOrigin) throw new Error("缺少项目目标信任持久化能力");
            await deps.trustOrigin({ ...pending.projectLocator }, pending.origin);
          }
          if (!this.isCurrent(pending.root, pending.sessionKey, pending.generation)
            || !this.pendingConfirmation || this.pendingConfirmation.token !== pending.token) return;
          if (!this.confirmedTargetOrigins.includes(pending.origin)) this.confirmedTargetOrigins.push(pending.origin);
          this.pendingTargetOrigin = null;
          this.pendingConfirmation = null;
          this.confirmationInFlight = false;
          return this.runAttempt(pending, pending.token);
        } catch (error) {
          if (!this.isCurrent(pending.root, pending.sessionKey, pending.generation)
            || pending.token !== this.attemptToken) return;
          this.error = error instanceof Error ? error.message : String(error);
          this.invalidateAttempt();
          throw error;
        } finally {
          if (pending.generation === this.generation && pending.token === this.attemptToken
            && pending.sessionKey === this.activeSessionKey) this.confirmationInFlight = false;
        }
      },
      denyTarget() {
        this.invalidateAttempt();
      },
      async stop(locator: ApiLocator) {
        const snapshot = sessionFor(deps.getContext(), locator);
        if (!snapshot || !this.running || snapshot.root !== this.activeRoot || snapshot.sessionKey !== this.activeSessionKey) return;
        const generation = this.generation;
        try {
          const out = await api.stressStop();
          if (!this.isCurrent(snapshot.root, snapshot.sessionKey, generation)) return;
          if ("kind" in out) throw new Error("计划压测由计划工作台管理");
          this.report = out.report;
          this.file = out.file ?? null;
          this.error = null;
        } catch (error) {
          if (!this.isCurrent(snapshot.root, snapshot.sessionKey, generation)) return;
          this.error = error instanceof Error ? error.message : String(error);
          this.invalidateAttempt();
          throw error;
        } finally {
          if (generation === this.generation && snapshot.sessionKey === this.activeSessionKey) this.invalidateAttempt();
        }
      },
      clear() {
        this.rememberPlan();
        if (activePlan) void this.stopPlan();
        this.invalidateAttempt();
        if (activePlan) this.running = true;
        this.report = null;
        this.file = null;
        this.error = null;
        this.planOwner = null; this.plan = null; this.plans = []; this.savedPlanId = null; this.planName = ""; this.planDraftKey = ""; this.planDefaultTarget = null;
        this.planReport = null; this.planFile = null; this.progress = null; this.planState = activePlan ? "stopping" : "idle";
        this.history = []; this.historyFailure = undefined; this.baselineFile = null; this.comparison = null; this.comparisonError = null;
        this.clearPreflight();
        this.planPendingOrigin = null; this.planConfirmation = null; this.planConfirmedOrigins = [];
      },
    },
  })(createPinia());
}
