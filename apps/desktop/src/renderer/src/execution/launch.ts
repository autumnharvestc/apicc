import type { ApiAsset, ContractProject, DebugInvocation, JsonValue, StressPlan, SuiteAsset, Workflow } from "@apitern/core";
import { createReadonlyProjectAssetContext } from "@apitern/core/assets/context";
import { resolveSuitePlan, suiteCaseRequests, suiteCaseKey } from "@apitern/core/testing/selection";
import { isUploadSample, StressPlanSchema } from "@apitern/core/schema";
import type { ApiLocator } from "../../../shared/locations.js";
import type { OnlineExecutionStore } from "../stores/onlineExecution.js";
import { assertWorkflowCases, type CaseDraftSource, type WorkflowRunChoice } from "./savedCaseGuard.js";

export type OpenLaunchTarget = (kind:LaunchKind,id:string,choice?:{locator:ApiLocator;caseId:string;scope:string})=>Promise<void>;
export type LaunchKind = "module" | "case" | "suite" | "workflow" | "stress";
export interface LaunchChoice { id: string; label: string; detail?: string; modulePath?: string; route?: { moduleId: string; apiId: string; apiName: string; method?: string; path?: string; variant: string } }

export function buildSavedCaseInvocation(locator: ApiLocator, selected: { caseId: string; scope: string }, environmentId?: string, settings?: DebugInvocation["settings"],rowIndex?:number): Extract<DebugInvocation, { mode: "case" }> {
  const where = { ...locator, folderIds: [...locator.folderIds] };
  return { mode: "case", ...(rowIndex === undefined ? {} : {rowIndex}), locator: where, case: { ...where, ...selected }, ...(environmentId ? { environmentId } : {}),
    ...(settings && Object.keys(settings).length ? { settings: { ...settings } } : {}) };
}

export function runOnlineCase(execution: OnlineExecutionStore, locator: ApiLocator, selected: { caseId: string; scope: string }, rowIndex?:number) {
  return execution.run({ kind: "debug", invocation: buildSavedCaseInvocation(locator, selected, execution.environmentId,undefined,rowIndex) });
}

export function runOnlineWorkflow(execution: OnlineExecutionStore, workflow: Workflow, inputs: Readonly<Record<string, JsonValue>> | undefined,
  source: CaseDraftSource & { editorRoot(): string }, choice: WorkflowRunChoice) {
  if (workflow.status === "draft") throw new Error("run-launch-workflow-draft");
  const context = choice.catalog.context;
  if (execution.hasProjectUpdates || context.root !== source.editorRoot() || context.revision !== execution.view?.assets.version
    || context.project.projectId !== execution.confirmedProject()?.id || execution.environmentId !== choice.environmentId)
    throw new Error("run-launch-preview-changed");
  assertWorkflowCases(source, workflow.id, choice);
  return execution.run({ kind: "workflow", workflowId: workflow.id, ...(inputs ? { inputs: { ...inputs } } : {}) });
}

export function runOnlineSuite(execution: OnlineExecutionStore, suite: SuiteAsset, allowDraft: boolean) {
  return execution.run({ kind: "suite", suiteId: suite.id, allowDraft });
}

export function previewOnlineSuite(project: ContractProject, assets: ApiAsset[], revision: string, suiteId: string, allowDraft: boolean, environmentId?: string) {
  const context = createReadonlyProjectAssetContext({ projectId: project.id, project, assets,
    models: project.models, components: project.components, suites: project.suites, datasets: project.datasets });
  const snapshot = { project, context, definitionRevision: revision };
  const plan = resolveSuitePlan(snapshot, suiteId, { allowDraft, environmentId });
  const data = new Map(project.datasets?.map(item => [item.id,item]));
  const rows = new Map<string,number>();
  const sources = new Map<string,number>();
  const filePaths = new Set<string>();
  let needsFileRows = false;
  suiteCaseRequests(snapshot,plan).forEach(({asset, testCase},i)=>{
    const driver = testCase.dataDriver;
    const id = plan.datasetId ?? (driver && "datasetId" in driver ? driver.datasetId : undefined);
    const source = id && data.get(id);
    if(id && (!source || !source.rows.length)) throw new Error("suite-data-unavailable");
    if (driver && "sourcePath" in driver) {
      needsFileRows = true;
      filePaths.add(driver.sourcePath);
    }
    // Match the host's selected uploads, including cases resolved through workflows.
    const request = testCase.requestOverride ?? asset.contract.request;
    if (request.protocol === "http") {
      const body = request.body;
      const uploads = body.kind === "binary" ? [body.file] : body.kind === "multipart"
        ? body.entries.flatMap(entry => entry.enabled && entry.kind === "file" ? [entry.file] : []) : [];
      for (const file of uploads) if (!isUploadSample(file)) filePaths.add(file.path);
    }
    if(source) sources.set(source.name,source.rows.length);
    rows.set(suiteCaseKey(plan.selections[i]!.locator), source ? source.rows.length : driver ? NaN : 1);
  });
  const counts = plan.entries.map(entry=>{
    const sizes=entry.cases.map(item=>rows.get(suiteCaseKey(item.locator)) ?? 1);
    return entry.executionTerms
      ? entry.executionTerms.reduce((n,term)=>term.maxCalls===null?Infinity:n+term.maxCalls*term.maxAttempts*(sizes[term.selectionIndex]??1),0)
      : sizes.reduce((n,size)=>n+size,0);
  });
  const total = counts.reduce((sum,count)=>sum+count,0);
  const needsFile = filePaths.size > 0;
  if((!Number.isSafeInteger(total) && !(needsFileRows && Number.isNaN(total)))||total>50000) throw new Error("suite-execution-limit");
  return {...plan, scale:{outerRows:plan.datasetId ? data.get(plan.datasetId)?.rows.length ?? 0 : 1,
    counts, needsFile, needsFileRows, filePaths: [...filePaths], plannedExecutions:total,sources:[...sources]}};
}
export type SuitePlanPreview = import("@apitern/core/testing/selection").ResolvedSuitePlan & {
  scale?: ReturnType<typeof previewOnlineSuite>["scale"];
}

export function runOnlineStress(execution: OnlineExecutionStore, plan: StressPlan, savedPlanId: string, trial = false, indices?: number[]) {
  return execution.run({ kind: "stress", plan: StressPlanSchema.parse(plan) }, savedPlanId, trial, indices);
}

export function confirmOnlineStress(execution: OnlineExecutionStore, plan: StressPlan, origins: string, savedPlanId: string, trial = false, indices?: number[]) {
  return execution.confirmStressOrigins(StressPlanSchema.parse(plan), origins.split(/[\s,]+/).filter(Boolean), savedPlanId, trial, indices);
}
