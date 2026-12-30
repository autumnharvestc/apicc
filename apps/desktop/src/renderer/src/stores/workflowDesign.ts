import { createPinia, defineStore } from "pinia";
import { shallowReactive, shallowRef } from "vue";
import type { JsonValue, Workflow, WorkflowRunResult, WorkflowStatus } from "@apitern/core";
import type { ApiccApi, WorkspaceRefreshResult } from "../../../shared/types.js";
import type { ProjectLocator, WorkflowLocator } from "../../../shared/locations.js";
import { projectSessionKey } from "./localIdentity.js";
import type { LocalWorkspaceContext } from "./localIdentity.js";
import { currentDiskRead, diskProject, jsonCopy, sameDiskValue, type DiskDraftConflict } from "./diskDrafts.js";
import { localTestingDependencies } from "../../../shared/workspace-testing-dependencies.js";
import { assertWorkflowCases, type CaseDraftSource, type WorkflowRunChoice } from "../execution/savedCaseGuard.js";

const RUN_HISTORY_LIMIT = 2;
export const WORKFLOW_STOP_DECLINED = "workflow-stop-declined";

function copyLocator(locator: WorkflowLocator): WorkflowLocator {
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId, workflowId: locator.workflowId };
}

function sameLocator(left: WorkflowLocator | null, right: WorkflowLocator): boolean {
  return !!left && left.workspaceId === right.workspaceId && left.groupId === right.groupId
    && left.projectId === right.projectId && left.workflowId === right.workflowId;
}

function refreshState(receipt: WorkspaceRefreshResult, locator: WorkflowLocator, local: Workflow, snapshot: string, dirty: boolean) {
  const before = diskProject(receipt.previousWorkspace, locator);
  const after = diskProject(receipt.workspace, locator);
  const next = after?.workflows.find(item => item.id === locator.workflowId);
  const conflict = dirty && (!next || !sameDiskValue(JSON.parse(snapshot), next)
    || !sameDiskValue(localTestingDependencies(receipt.previousWorkspace, before, locator, local),
      localTestingDependencies(receipt.workspace, after, locator, local)));
  return { next, conflict };
}

export type WorkflowPropertyDraft = {
  nodeId: string | null; field: string; raw: string; message?: string;
};

export function useWorkflowDesignStore(api: ApiccApi, getContext: () => LocalWorkspaceContext = () => ({ root: "", readOnly: false }),
  caseSource?: CaseDraftSource) {
  type ParkedWorkflow = {
    locator: WorkflowLocator; workflow: Workflow; snapshot: string;
    conflict: boolean; propertyDrafts: Record<string, WorkflowPropertyDraft>;
    past: Workflow[]; future: Workflow[]; validationErrors: string[]; warnings: string[];
    node: string | null; edge: string | null; viewport: { x: number; y: number; zoom: number };
  };
  const parked = shallowReactive(new Map<string, ParkedWorkflow>());
  const shelves = shallowReactive(new Map<string, ParkedWorkflow>());
  const shelfKey = (root: string, locator: WorkflowLocator) => JSON.stringify([projectSessionKey(root, locator), locator.workflowId]);
  const changed = (saved: ParkedWorkflow) => Object.keys(saved.propertyDrafts).length > 0 || JSON.stringify(saved.workflow) !== saved.snapshot;
  let intent = 0;
  let owner = "";
  return defineStore("workflowDesign", {
    state: () => ({
      root: null as string | null,
      selectedNode: null as string | null, selectedEdge: null as string | null,
      viewport: { x: 0, y: 0, zoom: 1 }, positionUnavailable: false,
      locator: null as WorkflowLocator | null,
      inputSets: {} as Record<string, Array<import("../wf/inputs.js").NamedInputs & {status?:string;record?:string}>>,
      past: shallowRef<Workflow[]>([]),
      future: shallowRef<Workflow[]>([]),
      workflow: shallowRef<Workflow | null>(null),
      snapshot: "",
      propertyDrafts: {} as Record<string, WorkflowPropertyDraft>,
      saving: false,
      validationErrors: [] as string[],
      warnings: [] as string[],
      runResult: null as (WorkflowRunResult & { archiveFile?: string }) | null,
      running: false,
      progress: null as { nodeId?: string; completed: number } | null,
      stopping: false,
      activeRun: null as { locator: WorkflowLocator; root: string; invocationId: string; epoch: number; name?:string; launchToken?: string } | null,
      runHistory: [] as Array<{ locator: WorkflowLocator; root: string; invocationId: string; result: WorkflowRunResult }>,
      loadEpoch: 0,
      diskEpoch: 0,
      resultEpoch: 0,
      onlineConflictSource: shallowRef<Workflow | null>(null),
      diskConflict: null as DiskDraftConflict | null,
    }),
    getters: {
      workflowId(): string | null { return this.locator?.workflowId ?? null; },
      invalidProperties: state => Object.keys(state.propertyDrafts).length > 0,
      dirty: (state) => state.workflow !== null && (Object.keys(state.propertyDrafts).length > 0 || JSON.stringify(state.workflow) !== state.snapshot),
    },
    actions: {
      capture(): ParkedWorkflow | null {
        if (!this.locator || !this.workflow) return null;
        return {
          locator: this.locator, workflow: this.workflow, snapshot: this.snapshot, conflict: !!this.diskConflict,
          propertyDrafts: this.propertyDrafts,
          past: this.past, future: this.future, validationErrors: this.validationErrors, warnings: this.warnings,
          node: this.selectedNode, edge: this.selectedEdge, viewport: this.viewport,
        };
      },
      resume(root: string, saved: ParkedWorkflow) {
        this.root = root; this.locator = saved.locator;
        this.workflow = saved.workflow; this.snapshot = saved.snapshot;
        this.propertyDrafts = saved.propertyDrafts;
        this.past = saved.past; this.future = saved.future;
        this.validationErrors = saved.validationErrors; this.warnings = saved.warnings;
        this.selectedNode = saved.node; this.selectedEdge = saved.edge; this.viewport = saved.viewport;
      },
      shelved(root: string, project: ProjectLocator) {
        const scope = projectSessionKey(root, project);
        return Array.from(shelves.entries()).filter(([k, item]) => JSON.parse(k)[0] === scope && changed(item)).map(([, item]) => item);
      },
      hasWorkflowDraft(root: string, locator: WorkflowLocator): boolean {
        if (this.root === root && sameLocator(this.locator, locator) && (this.dirty || this.saving)) return true;
        const saved = shelves.get(shelfKey(root, locator));
        if (saved && changed(saved)) return true;
        const other = parked.get(projectSessionKey(root, locator));
        return !!other && sameLocator(other.locator, locator) && changed(other);
      },
      hasInvalidProperties(root: string, locator: WorkflowLocator): boolean {
        if (this.root === root && sameLocator(this.locator, locator)) return this.invalidProperties;
        const other = parked.get(projectSessionKey(root, locator));
        const saved = shelves.get(shelfKey(root, locator)) ?? (other && sameLocator(other.locator, locator) ? other : undefined);
        return !!saved && Object.keys(saved.propertyDrafts).length > 0;
      },
      discardShelved(root: string, locator: WorkflowLocator) { shelves.delete(shelfKey(root, locator)); },
      hasParkedDraft(root: string, project: ProjectLocator) {
        const saved = parked.get(projectSessionKey(root, project));
        return !!saved && changed(saved) || this.shelved(root, project).length > 0;
      },
      evictPosition(root: string, project: ProjectLocator) {
        const scope = projectSessionKey(root, project);
        parked.delete(scope);
        for (const k of shelves.keys()) if (JSON.parse(k)[0] === scope) shelves.delete(k);
        for (const key of Object.keys(this.inputSets)) {
          const [savedRoot,locator]=JSON.parse(key);
          if(savedRoot===root && locator && projectSessionKey(root,locator)===projectSessionKey(root,project))delete this.inputSets[key];
        }
        if (owner === projectSessionKey(root, project)) { this.unload(); owner = ""; }
      },
      activatePosition(root: string, project: ProjectLocator | null, workflows: readonly Workflow[] | null, _readOnly = false) {
        const target = project ? projectSessionKey(root, project) : "";
        if (owner === target) return;
        const leaving = this.capture();
        if (leaving && this.root) parked.set(projectSessionKey(this.root, leaving.locator), leaving);
        this.unload();
        owner = target;
        const saved = parked.get(target);
        if (!saved) return;
        parked.delete(target);
        const current = workflows?.find(item => item.id === saved.locator.workflowId);
        const dirty = changed(saved);
        if (workflows && !dirty && !current) { this.positionUnavailable = true; return; }
        this.resume(root, saved);
        if (workflows) this.reconcileOnline(workflows, saved.conflict);
        else {
          const epoch=this.loadEpoch;
          this.saving=true;
          void api.wfGet(copyLocator(saved.locator)).then(detail=>{
            if(epoch===this.loadEpoch && this.root===root) this.reconcileOnline([detail.workflow], saved.conflict);
          }).catch(()=>{
            if(epoch===this.loadEpoch && this.root===root)this.reconcileOnline([]);
          }).finally(()=>{if(epoch===this.loadEpoch)this.saving=false;});
        }
      },
      // Only a confirmed, applied project may replace the editor baseline. A preview is advisory.
      reconcileOnline(workflows: readonly Workflow[], retainConflict = false) {
        if (!this.locator || !this.workflow || this.root !== getContext().root) return;
        this.onlineConflictSource = null;
        const remote = workflows.find(item => item.id === this.workflowId);
        if (!retainConflict && remote && sameDiskValue(remote, JSON.parse(this.snapshot))) {
          this.diskConflict = null;
          return;
        }
        const epoch = this.loadEpoch;
        const revision = ++this.diskEpoch;
        const restore = () => {
          if (epoch !== this.loadEpoch || revision !== this.diskEpoch) return;
          if (!remote) { this.unload(); this.positionUnavailable = true; return; }
          this.past=[]; this.future=[];
          this.propertyDrafts = {};
          this.workflow = jsonCopy(remote);
          this.snapshot = JSON.stringify(this.workflow);
          this.runResult = null;
          this.diskConflict = null;
          this.validationErrors = []; this.warnings = [];
          if (!remote.nodes.some(n => n.id === this.selectedNode)) this.selectedNode = null;
          if (!remote.edges.some(e => e.id === this.selectedEdge)) this.selectedEdge = null;
        };
        if (this.dirty && (this.invalidProperties || !sameDiskValue(this.workflow, remote))) {
          this.onlineConflictSource = remote ? jsonCopy(remote) : null;
          this.diskConflict = { reason: remote ? "changed" : "deleted", name: this.workflow.name, restore };
        } else restore();
      },
      assertWritable() {
        if (getContext().readOnly) throw new Error("工作区处于只读模式，不能修改工作流");
      },
      assertCurrentRoot(this: { root: string | null }, root: string | null = this.root) {
        if (!root || getContext().root !== root) throw new Error("工作区上下文已变化，不能操作旧工作流");
      },
      // A historical jump must not start a new editing session before the target exists.
      async inspectNode(locator:WorkflowLocator, nodeId:string) {
        const detail = await api.wfGet(copyLocator(locator));
        return detail.workflow.nodes.some(node => node.id === nodeId) ? detail : null;
      },
      shelve() {
        if (this.saving) return false;
        const saved = this.capture();
        if (saved && this.root && (changed(saved) || saved.past.length || saved.future.length)) {
          shelves.set(shelfKey(this.root, saved.locator), saved);
        }
        this.unload();
        return true;
      },
      async visit(root: string, locator: WorkflowLocator, valid: () => boolean = () => true, node?: string): Promise<boolean> {
        const ticket = ++intent;
        const current = () => ticket === intent && valid() && getContext().root === root && !this.saving;
        if (!current()) return false;
        const fixed = copyLocator(locator);
        if (this.root === root && sameLocator(this.locator, fixed)) return !node || !!this.workflow?.nodes.some(n => n.id === node);
        const detail = await currentDiskRead(() => api.wfGet(fixed), () => this.diskEpoch, current);
        if (!current() || !detail || detail.workflow.id !== fixed.workflowId) return false;
        const k = shelfKey(root, fixed), saved = shelves.get(k);
        if (node && !(saved?.workflow ?? detail.workflow).nodes.some(n => n.id === node)) return false;
        // Capture after the read, so even edits made while the destination was loading survive.
        if (!this.shelve()) return false;
        if (saved) {
          shelves.delete(k);
          this.resume(root, saved);
          this.reconcileOnline([detail.workflow], saved.conflict);
        } else {
          this.root = root; this.locator = fixed;
          this.workflow = jsonCopy(detail.workflow); this.snapshot = JSON.stringify(this.workflow);
        }
        return true;
      },
      async load(root: string, locator: WorkflowLocator) {
        ++intent;
        if (getContext().root !== root) return;
        const fixed = copyLocator(locator);
        const epoch = ++this.loadEpoch;
        const detail = await currentDiskRead(() => api.wfGet(fixed), () => this.diskEpoch,
          () => epoch === this.loadEpoch && getContext().root === root);
        if (!detail || epoch !== this.loadEpoch || getContext().root !== root) return;
        this.root = root;
        this.locator = fixed;
        this.selectedNode = null; this.selectedEdge = null; this.viewport = { x: 0, y: 0, zoom: 1 }; this.positionUnavailable = false;
        this.past=[]; this.future=[];
        this.propertyDrafts = {};
        this.workflow = JSON.parse(JSON.stringify(detail.workflow)) as Workflow;
        this.snapshot = JSON.stringify(this.workflow);
        this.diskConflict = null;
        this.validationErrors = [];
        this.warnings = [];
        this.runResult = null;
        this.saving = false;
        // The captured run survives editor navigation until its real promise settles.
      },
      update(workflow: Workflow) {
        this.assertWritable();
        this.assertCurrentRoot();
        if (!this.workflow || sameDiskValue(this.workflow, workflow)) return;
        this.past = [...this.past.slice(-49),this.workflow];
        this.future = [];
        this.workflow = workflow;
        this.validationErrors = [];
      },
      travel(forward: boolean) {
        this.assertWritable();
        this.assertCurrentRoot();
        const from=forward?"future":"past", to=forward?"past":"future";
        const target=this[from].at(-1);
        if (!target || !this.workflow || this.saving || this.invalidProperties) return;
        this[to]=[...this[to].slice(-49),this.workflow];
        this[from]=this[from].slice(0,-1);
        this.workflow={...target,status:this.workflow.status};
        this.runResult=null;
        this.validationErrors=[];
        if(!target.nodes.some(n=>n.id===this.selectedNode))this.selectedNode=null;
        if(!target.edges.some(e=>e.id===this.selectedEdge))this.selectedEdge=null;
      },
      unload() {
        ++intent;
        this.selectedNode = null; this.selectedEdge = null; this.viewport = { x: 0, y: 0, zoom: 1 }; this.positionUnavailable = false;
        this.loadEpoch += 1;
        this.root = null;
        this.locator = null;
        this.past=[]; this.future=[];
        this.propertyDrafts = {};
        this.workflow = null;
        this.snapshot = "";
        this.onlineConflictSource = null;
        this.diskConflict = null;
        this.saving = false;
        this.validationErrors = [];
        this.warnings = [];
        this.runResult = null;
      },
      async save() {
        if (!this.workflow || !this.locator) return;
        this.assertWritable();
        this.assertCurrentRoot();
        if (this.invalidProperties) throw new Error("workflow-properties-invalid");
        if (this.diskConflict) throw new Error("disk-draft-blocked");
        const epoch = this.loadEpoch;
        const diskEpoch = this.diskEpoch;
        const root = this.root;
        const locator = copyLocator(this.locator);
        const submitted = JSON.parse(JSON.stringify(this.workflow)) as Workflow;
        this.saving = true;
        try {
          const stored = await api.wfSave(locator, submitted);
          if (epoch !== this.loadEpoch || diskEpoch !== this.diskEpoch || getContext().root !== root || !sameLocator(this.locator, locator)) return;
          if (sameDiskValue(this.workflow, submitted)) this.workflow = stored;
          this.snapshot = JSON.stringify(stored);
          this.runResult = null;
        } finally {
          if (epoch === this.loadEpoch) this.saving = false;
        }
      },
      async setStatus(next: WorkflowStatus) {
        if (!this.locator) return;
        this.assertWritable();
        this.assertCurrentRoot();
        if (this.invalidProperties) throw new Error("workflow-properties-invalid");
        if (this.diskConflict) throw new Error("disk-draft-blocked");
        const epoch = this.loadEpoch;
        const diskEpoch = this.diskEpoch;
        const root = this.root;
        const locator = copyLocator(this.locator);
        if (this.saving) return;
        this.saving=true;
        try {
        const result = await api.wfSetStatus(locator, next);
        if (epoch !== this.loadEpoch || diskEpoch !== this.diskEpoch || getContext().root !== root || !sameLocator(this.locator, locator)) return;
        if (result.workflow.status !== next) {
          this.validationErrors = result.errors;
          this.warnings = result.warnings;
          return;
        }
        // Some successful transitions (draft → published) still return enablement findings.
        // They are not a failed transition; only surface findings when the requested transition
        // was rejected and the workflow remains at its previous status.
        this.validationErrors = [];
        this.warnings = result.warnings;
        this.workflow = this.dirty && this.workflow ? { ...this.workflow, status: result.workflow.status } : { ...result.workflow };
        this.snapshot = JSON.stringify(result.workflow);
        this.runResult=null;
        } finally {
          if (epoch===this.loadEpoch) this.saving=false;
        }
      },
      reconcileDiskRefresh(receipt: WorkspaceRefreshResult): void {
        if (getContext().root !== receipt.root) return;
        this.diskEpoch += 1;
        // A dependency can change while this editor is parked. Only keep the conflict flag.
        // On reopening, reconcileOnline builds a fresh restore action for the live editor.
        for (const drafts of [shelves, parked]) {
          for (const [key, saved] of drafts) {
            if (saved.conflict || !changed(saved)) continue;
            const { locator, workflow } = saved;
            const ownerKey = drafts === parked ? projectSessionKey(receipt.root, locator) : shelfKey(receipt.root, locator);
            if (key !== ownerKey) continue;
            if (refreshState(receipt, locator, workflow, saved.snapshot, true).conflict) {
              drafts.set(key, { ...saved, conflict: true });
            }
          }
        }
        if (this.root !== receipt.root || !this.locator || !this.workflow) return;
        const root = this.root, locator = copyLocator(this.locator);
        const local = this.workflow;
        const { next, conflict } = refreshState(receipt, locator, local, this.snapshot, this.dirty);
        const epoch = this.diskEpoch;
        const restore = () => {
          if (this.root !== root || getContext().root !== root || !sameLocator(this.locator, locator) || this.diskEpoch !== epoch) return;
          this.runResult = null;
          this.past=[]; this.future=[];
          this.propertyDrafts = {};
          this.workflow = next ? jsonCopy(next) : null;
          this.snapshot = next ? JSON.stringify(next) : "";
          this.diskConflict = null;
          this.validationErrors = [];
          this.warnings = [];
        };
        if (this.dirty && (this.diskConflict || conflict)) {
          this.diskConflict = { reason: next ? "changed" : "deleted", name: local.name, restore };
        } else {
          if (!next) {
            restore();
            return;
          }
          if (!this.dirty) restore();
        }
      },
      dismissValidation() {
        this.validationErrors = [];
      },
      async cancel() {
        const active = this.activeRun;
        if (!active || !this.running || this.stopping) return;
        this.stopping = true;
        try {
          const accepted = await api.wfCancel({ locator: copyLocator(active.locator), root: active.root, invocationId: active.invocationId });
          if (!accepted) throw new Error(WORKFLOW_STOP_DECLINED);
          // Acceptance is not completion. Only wfRun settling releases the session.
        } catch (error) {
          if (this.activeRun?.invocationId === active.invocationId) this.stopping = false;
          throw error;
        }
      },
      invalidateResult(){
        this.resultEpoch++;
        this.runResult=null;
        this.progress=null;
      },
      caseSource() { return caseSource; },
      readRunCatalog(root: string, project: ProjectLocator) {
        return api.listTestingAssets({ root, project: { ...project } });
      },
      async run(envName?: string, inputs?: Readonly<Record<string, JsonValue>>, saved?: WorkflowRunChoice & { workflow: Workflow; launchToken?: string }) {
        const workflow = saved?.workflow ?? this.workflow;
        const context = saved?.catalog.context;
        const target = context && workflow ? { ...context.project, workflowId: workflow.id } : this.locator;
        const root = context?.root ?? this.root;
        if (this.running || !workflow || !target || !root) return;
        this.assertCurrentRoot(root);
        if (this.hasInvalidProperties(root, target)) return;
        if (root === this.root && sameLocator(this.locator, target) && (this.dirty || this.saving || this.diskConflict)) {
          this.validationErrors = ["工作流有未保存修改，请先保存"];
          return;
        }
        if (workflow.status === "draft") {
          this.validationErrors = ["工作流为草稿，请先发布启用"];
          return;
        }
        if (caseSource) {
          if (!saved || envName !== saved.catalog.environments.find(env => env.id === saved.environmentId)?.name)
            throw new Error("run-launch-preview-changed");
          assertWorkflowCases(caseSource, workflow.id, saved);
        }
        const epoch = this.loadEpoch;
        const locator = copyLocator(target);
        const definition = JSON.stringify(workflow);
        const version = this.diskEpoch, invocationVersion=this.resultEpoch;
        const belongs=()=>this.loadEpoch===epoch && version===this.diskEpoch && invocationVersion===this.resultEpoch && !this.diskConflict &&
          this.root===root && sameLocator(this.locator, locator) && definition===JSON.stringify(this.workflow);
        const invocationId = crypto.randomUUID();
        // The launch token only associates controls in this renderer. Progress and stop use the fresh invocation ID.
        this.activeRun = { locator, root, invocationId, epoch, name:workflow.name, launchToken:saved?.launchToken };
        this.running = true;
        this.stopping = false;
        this.progress = null;
        let reading=false;
        const interval = setInterval(async () => {
          if (reading || this.loadEpoch !== epoch || !api.wfProgress) return;
          reading=true;
          try {
            const value=await api.wfProgress({locator,root,invocationId});
            if (belongs() && this.activeRun?.invocationId === invocationId) this.progress = value;
          } catch { /* Progress is optional; execution settlement remains authoritative. */ }
          finally { reading=false; }
        },350);
        try {
          const result = await api.wfRun({ locator, envName, invocationId, root, ...(context ? { previewRevision: context.revision } : {}), ...(inputs ? { inputs: JSON.parse(JSON.stringify(inputs)) } : {}) });
          this.runHistory.push({ locator, root, invocationId, result });
          if (this.runHistory.length > RUN_HISTORY_LIMIT) this.runHistory.splice(0, this.runHistory.length - RUN_HISTORY_LIMIT);
          if (belongs() && getContext().root === root && definition === this.snapshot) this.runResult = result;
          return result;
        } finally {
          clearInterval(interval);
          this.progress = null;
          if (this.activeRun?.invocationId === invocationId) {
            this.running = false;
            this.stopping = false;
            this.activeRun = null;
          }
        }
      },
    },
  })(createPinia());
}
