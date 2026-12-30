import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  buildImportMergePlan, collectionV21Importer, ContractProjectSchema, createProjectSnapshot, normalizeImportDiagnostics,
  openapiImporter, projectAssetImportDiagnostics, redactAiText, sanitizeNodeName, WorkspaceStorageError, type ContractProject,
  type ImportMergeItemDecision,
} from "@apitern/core";
import { AssetDeltaSchema } from "@apitern/execution/contract";
import { ExecutionHttpError } from "@apitern/execution/client";
import { projectChangeDelta, proposalCandidate } from "@apitern/execution/host";
import { executionCapabilityFor } from "../mcp/executionCapabilities.js";
import { assertWorkspaceUsable, loadWorkspace } from "../workspace.js";
import { prepareSave } from "./changes.js";
import type { Operation, OperationContext } from "./operations.js";
import { projectReference } from "./scope.js";
import { digest, transferStore } from "./transferStore.js";

type WorkspaceContext = Omit<OperationContext, "project">;
type Store = ReturnType<typeof transferStore>;
type Diagnostic = { severity: string; code: string; lossy?: boolean };
const upload = z.object({ format: z.enum(["openapi", "collection-2.1"]), content: z.string().min(1).max(1024 * 1024) });
const name = z.string().trim().min(1).max(100).refine(value => sanitizeNodeName(value) === value);
const scope = z.object({ groupId: z.uuid().optional(), groupName: name.optional(), projectName: name });
const memo = z.object({ proposalId: z.uuid() });
const acceptance = memo.extend({ confirmation: z.string().min(1).max(128), lossConfirmation: z.string().min(1).max(128).optional() });
const merge = upload.extend({ revision: z.string().min(1).max(256), collectionId: z.uuid(),
  policy: z.enum(["skip","rename","overwrite","cancel"]), targetApiIds: z.array(z.uuid()).max(100).default([]) });

function inspect(input: z.infer<typeof upload>) {
  if (Buffer.byteLength(input.content) > 1024 * 1024) throw new Error("transfer-budget");
  try {
    const importer = input.format === "openapi" ? openapiImporter : collectionV21Importer;
    if (!importer.detect("source.json", input.content)) throw new Error();
    const result = importer.parse(input.content), project = ContractProjectSchema.parse(result.project);
    return { project, diagnostics: normalizeImportDiagnostics(result) };
  } catch { throw new Error("import-invalid"); }
}

function draft(store: Store, payload: unknown, diagnostics: Diagnostic[], selection: Record<string, unknown>, changed: boolean) {
  const requiresLossConfirmation = diagnostics.some(d => d.lossy);
  const summary = { ...selection, requiresLossConfirmation, diagnostics: diagnostics.slice(0, 100)
    .map(({ severity, code, lossy }) => ({ severity, code, lossy: Boolean(lossy) })), diagnosticCount: diagnostics.length };
  if (diagnostics.some(d => d.severity === "error")) return { ...summary, status: "blocked" };
  if (!changed) return { ...summary, status: "unchanged" };
  const receipt = store.put({ payload, requiresLossConfirmation });
  const confirmation = digest("apply:" + receipt.id + JSON.stringify(payload));
  return { ...summary, proposalId: receipt.id, expiresAt: receipt.expiresAt, status: "draft", confirmation,
    ...(requiresLossConfirmation && { lossConfirmation: digest("loss:" + confirmation) }) };
}

function check(store: Store, args: z.infer<typeof acceptance>) {
  const record = z.object({ payload: z.unknown(), requiresLossConfirmation: z.boolean() }).strict().parse(store.get(args.proposalId).value);
  const confirmation = digest("apply:" + args.proposalId + JSON.stringify(record.payload));
  if (args.confirmation !== confirmation) throw new Error("import-confirmation");
  if (record.requiresLossConfirmation && args.lossConfirmation !== digest("loss:" + confirmation)) throw new Error("import-loss-confirmation");
  return record.payload;
}

async function commit(ctx: WorkspaceContext, store: Store, proposalId: string,
  save: () => Promise<void>, verify: () => Promise<Record<string, unknown>>) {
  ctx.signal.throwIfAborted();
  store.consume(proposalId);
  ctx.onDispatch?.({ proposalId });
  try { await save(); }
  catch (error) {
    if (error instanceof WorkspaceStorageError || (error instanceof ExecutionHttpError && [400,401,403,404,409,412,422].includes(error.status)))
      return { status: "conflict", proposalId };
    return { status: "unknown", proposalId };
  }
  try { return { proposalId, status: "applied", ...await verify() }; }
  catch { return { status: "unknown", proposalId }; }
}

export const workspaceTransferTools: Pick<Operation, "name"|"description"|"input"|"access">[] = [
  { name: "workspace-groups-list", description: "列出本地工作区的可用分组，允许尚无项目。", access: "read",
    input: z.object({ offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(100).default(30) }) },
  { name: "workspace-import-preview", description: "选择已有分组或明确命名新分组，预览 OpenAPI 或集合导入的新项目。",
    access: "read", input: upload.extend(scope.shape) },
  { name: "workspace-import-apply", description: "确认新建项目，存在损失时还需确认本次损失。", access: "write", input: acceptance },
  { name: "workspace-import-discard", description: "丢弃此次新建项目预览，不写工作区。", access: "write", input: memo },
];
const workspaceDraft = z.object({ revision: z.string(), groupId: z.uuid(), groupName: name, createGroup: z.boolean(), project: ContractProjectSchema });
export async function workspaceTransfer(ctx: WorkspaceContext, operation: string, raw: unknown): Promise<Record<string, unknown>> {
  const capability = executionCapabilityFor(ctx.source);
  const tool = workspaceTransferTools.find(op => op.name === operation);
  if (capability.kind !== "local" || ctx.remote || !tool || (tool.access !== "read" && !ctx.permissions?.write)) throw new Error("operation-forbidden");
  const input = tool.input.strict().parse(raw);
  ctx.signal.throwIfAborted();
  await capability.authenticate(ctx.signal);
  const state = await loadWorkspace(ctx.registry, capability.root);
  assertWorkspaceUsable(state);
  const workspace = state.workspace;
  const store = transferStore(ctx.privateRoot, [ctx.source.identity.rootIdentity, workspace.id], "workspace");
  if (operation === "workspace-groups-list") {
    const { offset, limit } = input as { offset: number; limit: number };
    return { workspaceId: workspace.id, items: workspace.groups.slice(offset, offset + limit)
      .map(group => ({ groupId: group.id, name: redactAiText(group.name), projectCount: group.projects.length })),
      ...(workspace.groups.length > offset + limit && { nextOffset: offset + limit }) };
  }
  if (operation === "workspace-import-discard") {
    store.consume(memo.parse(input).proposalId);
    return { status: "discarded" };
  }
  if (operation === "workspace-import-preview") {
    const selection = scope.parse(input);
    if (Boolean(selection.groupId) === Boolean(selection.groupName)) throw new Error("import-group-required");
    const existing = workspace.groups.filter(group => selection.groupId ? group.id === selection.groupId : group.name === selection.groupName);
    if (existing.length > 1 || (selection.groupId && !existing.length)) throw new Error("import-group-required");
    const group = existing[0], groupId = group?.id ?? randomUUID(), groupName = group?.name ?? selection.groupName!;
    if (group?.projects.some(project => project.name === selection.projectName)) throw new Error("import-name-conflict");
    const { project, diagnostics } = inspect(upload.parse(input));
    project.name = selection.projectName;
    project.id = randomUUID();
    const count = project.collections.flatMap(collection => entries(collection)).length;
    if (!count) throw new Error("import-empty");
    return draft(store, { revision: digest(JSON.stringify(state.revision)), groupId, groupName, createGroup: !group, project },
      [...diagnostics, ...projectAssetImportDiagnostics(project)], { groupId, groupName: redactAiText(groupName), createGroup: !group,
        projectId: project.id, projectName: redactAiText(project.name), summary: { added: count, projectsAdded: 1 } }, true);
  }
  const args = acceptance.parse(input), saved = workspaceDraft.parse(check(store, args));
  if (digest(JSON.stringify(state.revision)) !== saved.revision) throw new Error("import-conflict");
  if (saved.createGroup) workspace.groups.push({ id: saved.groupId, name: saved.groupName, projects: [] });
  const group = workspace.groups.find(item => item.id === saved.groupId);
  if (!group || group.name !== saved.groupName || group.projects.some(p => p.id === saved.project.id || p.name === saved.project.name))
    throw new Error("import-conflict");
  group.projects.push(saved.project);
  return commit(ctx, store, args.proposalId, async () => {
    const options = { expectedRevision: state.revision, deletions: [], preserveUnchanged: true };
    await ctx.registry.getStorage()!.save(capability.root, workspace, options);
  }, async () => {
    const value = await ctx.source.readProject(saved.project.id, ctx.signal, saved.groupId);
    if (value.workspaceId !== workspace.id || value.snapshot.definitionRevision !== createProjectSnapshot(saved.project).definitionRevision)
      throw new Error("import-readback");
    return { groupId: saved.groupId, projectId: saved.project.id, projectRef: projectReference(ctx.source, value), revision: value.revision };
  });
}

type Module = ContractProject["collections"][number];
function entries(node: Pick<Module, "apis"|"folders">): Module["apis"] {
  return [...node.apis, ...node.folders.flatMap(entries)];
}
function route({ contract: { request } }: Module["apis"][number]) {
  const path = request.path.split(/[?#]/, 1)[0]!.replace(/\{[^/{}]+\}/g, "{}").replace(/\/+$/, "") || "/";
  return JSON.stringify([request.protocol, request.protocol === "websocket" ? "WS" : request.method, path]);
}
export function projectStore(ctx: OperationContext, kind: "merge"|"artifact") {
  const capability = executionCapabilityFor(ctx.source);
  if (capability.kind === "online" && capability.copySourceProjectId === ctx.project.projectId) throw new Error("operation-forbidden");
  return transferStore(ctx.privateRoot, [projectReference(ctx.source, ctx.project), ctx.project.snapshot.project.id,
    ctx.remote, capability.kind === "local" ? "local" : capability.generation], kind);
}

async function preview(ctx: OperationContext, input: z.infer<typeof merge>) {
  if (ctx.project.revision !== input.revision) throw new Error("import-conflict");
  const before = ContractProjectSchema.parse(ctx.project.snapshot.project);
  const target = before.collections.find(c => c.id === input.collectionId);
  if (!target) throw new Error("import-collection");
  const { project, diagnostics } = inspect(input);
  const candidates = entries(target), remaining = new Set(input.targetApiIds);
  const decisions: Record<string, ImportMergeItemDecision> = {};
  for (const api of project.collections.flatMap(entries)) {
    const same = candidates.filter(item => route(item) === route(api));
    if (!same.length) continue;
    const matched = same.filter(item => remaining.has(item.contract.id));
    if (matched.length > 1 || (matched.length && input.policy !== "overwrite")) throw new Error("import-target");
    const targetApiId = matched[0]?.contract.id;
    if (targetApiId) remaining.delete(targetApiId);
    decisions[api.contract.id] = { action: input.policy, ...(targetApiId && { targetApiId }) };
  }
  if (remaining.size) throw new Error("import-target");
  const plan = buildImportMergePlan(before, project, {
    targetCollectionId: target.id, sourceCollectionIds: project.collections.map(c => c.id), decisions,
  });
  const items = plan.entries.slice(0, 100).map(item => ({ name: redactAiText(item.sourceName).slice(0, 160),
    method: item.method, path: redactAiText(item.path).slice(0, 250), status: item.status, targetApiIds: item.targetApiIds }));
  if (plan.cancelled) return { status: "discarded", items, summary: plan.summary };
  const changed = plan.summary.added + plan.summary.overwritten > 0;
  const delta = projectChangeDelta(before, plan.project), after = createProjectSnapshot(plan.project).definitionRevision;
  if (changed) await proposalCandidate(before, { delta, after });
  return draft(projectStore(ctx, "merge"), { delta, after, revision: input.revision }, [...diagnostics, ...plan.diagnostics],
    { collectionId: target.id, items, summary: plan.summary, revision: input.revision }, changed);
}

const mergeDraft = z.object({ revision: z.string(), after: z.string(), delta: AssetDeltaSchema.pick({ changes: true, deletes: true }) });
async function apply(ctx: OperationContext, input: z.infer<typeof acceptance>) {
  const store = projectStore(ctx, "merge");
  const saved = mergeDraft.parse(check(store, input));
  if (saved.revision !== ctx.project.revision) throw new Error("import-conflict");
  const before = ContractProjectSchema.parse(ctx.project.snapshot.project);
  const candidate = await proposalCandidate(before, saved);
  const save = await prepareSave(ctx, { revision: saved.revision, changes: [], delta: saved.delta }, candidate);
  return commit(ctx, store, input.proposalId, save, async () => {
    const current = await ctx.source.readProject(ctx.project.projectId, ctx.signal, ctx.project.groupId);
    if (current.workspaceId !== ctx.project.workspaceId || current.snapshot.definitionRevision !== saved.after) throw new Error("import-readback");
    return { revision: current.revision, projectId: current.projectId };
  });
}
export const importOperations: Operation[] = [
  { name: "import-preview", description: "向指定版本及集合预览导入，展示新增、冲突和损失。只读上传内容。", access: "read", input: merge, execute: preview },
  { name: "import-apply", description: "应用已确认的导入并回读，语义损失需要额外确认。", access: "write", input: acceptance, execute: apply },
  { name: "import-discard", description: "丢弃本次合并预览，项目保持不变。", access: "write", input: memo, async execute(ctx, input) {
    projectStore(ctx, "merge").consume(input.proposalId);
    return { status: "discarded" };
  } },
];
