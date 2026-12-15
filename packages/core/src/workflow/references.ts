import type { DeepReadonly } from "../assets/context.js";
import type { ApiAsset } from "../contract/model.js";
import type { ContractCollection, ContractFolder, ContractProject } from "../contract/workspace.js";
import type { TestCase } from "../domain/common.js";
import type { WorkflowNode, WorkflowValue } from "./model.js";

export interface WorkflowCallReference {
  kind: "subflow" | "loop" | "branch" | "onError" | "finally";
  workflowId: string;
  branchId?: string;
  inputs: DeepReadonly<Record<string, WorkflowValue>>;
  outputs: Readonly<Record<string, string>>;
  path: string;
}
/** The single direct-call enumerator used by compilation, impact and clone consumers. */
export function workflowCalls(node: DeepReadonly<WorkflowNode>): WorkflowCallReference[] {
  const calls: WorkflowCallReference[] = [];
  if (node.kind === "subflow" || node.kind === "loop") calls.push({ kind: node.kind, workflowId: node.workflowId, inputs: node.inputs, outputs: node.outputs, path: "workflowId" });
  if (node.kind === "parallel") node.branches.forEach((branch, index) => calls.push({ kind: "branch", branchId: branch.id, workflowId: branch.workflowId, inputs: branch.inputs, outputs: branch.outputs, path: `branches[${index}].workflowId` }));
  if (node.policy?.onError) calls.push({ kind: "onError", workflowId: node.policy.onError.workflowId, inputs: {}, outputs: {}, path: "policy.onError.workflowId" });
  if (node.policy?.finally) calls.push({ kind: "finally", workflowId: node.policy.finally.workflowId, inputs: {}, outputs: {}, path: "policy.finally.workflowId" });
  return calls;
}

export interface ProjectApiLocation {
  api: DeepReadonly<ApiAsset>;
  collection: DeepReadonly<ContractCollection>;
  folders: readonly DeepReadonly<ContractFolder>[];
}

function findInFolders(
  folders: readonly DeepReadonly<ContractFolder>[], apiId: string, ancestors: readonly DeepReadonly<ContractFolder>[],
): { api: DeepReadonly<ApiAsset>; folders: readonly DeepReadonly<ContractFolder>[] } | undefined {
  for (const folder of folders) {
    const nextAncestors = [...ancestors, folder];
    const api = folder.apis.find((candidate) => candidate.contract.id === apiId);
    if (api) return { api, folders: nextAncestors };
    const nested = findInFolders(folder.folders, apiId, nextAncestors);
    if (nested) return nested;
  }
  return undefined;
}

/** Locate an API asset anywhere in one complete project and retain its real module/folder path. */
export function findProjectApi(project: DeepReadonly<ContractProject>, apiId: string): ProjectApiLocation | undefined {
  for (const collection of project.collections) {
    const direct = collection.apis.find((candidate) => candidate.contract.id === apiId);
    if (direct) return { api: direct, collection, folders: [] };
    const nested = findInFolders(collection.folders, apiId, []);
    if (nested) return { ...nested, collection };
  }
  return undefined;
}

function cloneFolderPath(
  folders: readonly DeepReadonly<ContractFolder>[], api: DeepReadonly<ApiAsset>, testCase: DeepReadonly<TestCase>,
): ContractFolder[] {
  if (folders.length === 0) return [];
  const [current, ...rest] = folders;
  const selectedCases = api.cases.filter((candidate) => candidate.id === testCase.id);
  const child: ContractFolder = {
    id: current!.id,
    name: current!.name,
    preOperations: current!.preOperations.map((operation) => ({ ...operation })),
    postOperations: current!.postOperations.map((operation) => ({ ...operation })),
    apis: rest.length === 0 ? [{ ...api, cases: selectedCases.length > 0 ? [...selectedCases] : [testCase] } as ApiAsset] : [],
    folders: cloneFolderPath(rest, api, testCase),
  };
  return [child];
}

/** Create a standalone selected view for callers that need one; execution should prefer run.caseSelection. */
export function selectWorkflowCollection(location: ProjectApiLocation, testCase: DeepReadonly<TestCase>): ContractCollection {
  const { api, collection, folders } = location;
  const selectedCases = api.cases.filter((candidate) => candidate.id === testCase.id);
  const selectedApi = { ...api, cases: selectedCases.length > 0 ? [...selectedCases] : [testCase] } as ApiAsset;
  return {
    id: collection.id,
    name: collection.name,
    variables: { ...collection.variables },
    preOperations: collection.preOperations.map((operation) => ({ ...operation })),
    postOperations: collection.postOperations.map((operation) => ({ ...operation })),
    apis: folders.length === 0 ? [selectedApi] : [],
    folders: cloneFolderPath(folders, api, testCase),
  };
}

export interface WorkflowConsumer {
  id: string; name: string; kind: "workflow" | "suite" | "stress"; direct: boolean;
}

/** Reverse traversal includes handlers and the setup / teardown phases of saved plans. */
export function workflowConsumers(project: DeepReadonly<ContractProject>, id: string): WorkflowConsumer[] {
  const incoming = new Map<string, WorkflowConsumer[]>();
  function add(target: string, kind: WorkflowConsumer["kind"], owner: { id: string; name: string }) {
    const next = incoming.get(target) ?? [];
    next.push({ kind, id: owner.id, name: owner.name, direct: target === id });
    incoming.set(target, next);
  }
  for (const item of project.workflows) for (const node of item.nodes)
    for (const call of workflowCalls(node)) add(call.workflowId, "workflow", item);
  for (const suite of project.suites ?? []) if (suite.selection.kind !== "query") {
    for (const entry of suite.selection.entries) if (entry.kind === "workflow") add(entry.workflowId, "suite", suite);
  }
  for (const item of project.stressPlans ?? []) {
    for (const { target } of item.plan.scenarios ?? [item.plan])
      if (target.kind === "workflow") add(target.workflowId, "stress", item);
    for (const phase of Object.values(item.plan.lifecycle ?? {}))
      if (phase) add(phase.workflowId, "stress", item);
  }
  const entries = new Map<string, WorkflowConsumer>();
  const queue = [id];
  for (const current of queue) for (const owner of incoming.get(current) ?? []) {
    const key = owner.kind + "/" + owner.id;
    if (entries.has(key) || (owner.kind === "workflow" && owner.id === id)) continue;
    entries.set(key, owner);
    if (owner.kind === "workflow") queue.push(owner.id);
  }
  return [...entries.values()];
}

export function guardWorkflowRemoval(project: DeepReadonly<ContractProject>, id: string) {
  const consumers = workflowConsumers(project, id);
  if (consumers.length) throw new Error("Cannot delete referenced workflow: " + consumers.map(x => x.name).join(", "));
}

export function assertWorkflowReferences(before: DeepReadonly<ContractProject>, after: DeepReadonly<ContractProject>) {
  const current = new Set(after.workflows.map(item => item.id));
  if (current.size !== after.workflows.length) throw new Error("Duplicate workflow identity");
  const unchanged = (source: unknown, candidate: unknown) => before !== after && JSON.stringify(source)===JSON.stringify(candidate);
  const check = (target:string) => {
    if(!current.has(target)) throw new Error("Missing referenced workflow: " + target);
  };
  for (const flow of after.workflows) {
    if(flow.status==="draft" || unchanged(before.workflows.find(w=>w.id===flow.id),flow)) continue;
    for (const node of flow.nodes) for (const call of workflowCalls(node)) check(call.workflowId);
  }
  for (const suite of after.suites ?? []) if (suite.selection.kind === "explicit" &&
      !unchanged(before.suites?.find(s=>s.id===suite.id)?.selection,suite.selection)) {
    for (const item of suite.selection.entries) if (item.kind === "workflow") check(item.workflowId);
  }
  for (const item of after.stressPlans ?? []) {
    if(unchanged(before.stressPlans?.find(s=>s.id===item.id)?.plan,item.plan))continue;
    for (const { target } of item.plan.scenarios ?? [item.plan]) if (target.kind === "workflow") check(target.workflowId);
    for (const phase of Object.values(item.plan.lifecycle ?? {})) if (phase) check(phase.workflowId);
  }
  for (const item of before.workflows) {
    if (!current.has(item.id)) guardWorkflowRemoval(after, item.id);
  }
}
