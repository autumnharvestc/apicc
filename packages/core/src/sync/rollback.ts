import { createProjectSnapshot } from "../assets/snapshot.js";
import type { ContractProject } from "../contract/workspace.js";
import { mappedDefinitions, mappingDiagnostics, transitionReferences } from "./compare.js";
import { assertBytes, canonical, contentReference, digestProject, fileWrites, hash, readSyncProject, sortedFiles } from "./files.js";
import { SyncRollbackInputSchema, SyncResolvedPlanSchema, type SyncRollbackInput, type SyncResolvedPlan } from "./types.js";

// Describe the same two validated projects used to produce the writes. Never
// expose request bodies, examples or scripts in a history preview.
function assets(project: ContractProject) {
  type Change = NonNullable<SyncResolvedPlan["rollbackChanges"]>[number];
  const rows = new Map<string, { kind: Change["kind"]; title: string; values: Record<string, unknown> }>();
  type Module = ContractProject["collections"][number];
  function visit(node: Module | Module["folders"][number], parent: string[]) {
    const path = [...parent, node.name];
    const { apis, folders, ...properties } = node;
    rows.set(node.id, { kind: parent.length ? "folder" : "module", title: path.join(" / "), values: properties });
    for (const api of apis) {
      const { id, metadata, request, ...rest } = api.contract;
      const route = [request.protocol === "http" ? request.method : request.protocol, request.path].join(" ");
      rows.set(id, { kind: "api", title: [...path, metadata.name, route].join(" / "),
        values: { ...rest, ...metadata, request, documentation: api.documentation, cases: api.cases } });
    }
    for (const folder of folders) visit(folder, path);
  }
  for (const module of project.collections) visit(module, []);
  for (const model of project.models) rows.set(model.id, { kind: "model", title: model.name, values: { ...model } });
  for (const component of project.components) rows.set(component.id, { kind: "component", title: component.name, values: { ...component } });
  return rows;
}

function rollbackChanges(current: ContractProject, restored: ContractProject) {
  const from = assets(current), to = assets(restored);
  const changes: NonNullable<SyncResolvedPlan["rollbackChanges"]> = [];
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    const left = from.get(id), right = to.get(id);
    const fields = left && right ? [...new Set([...Object.keys(left.values), ...Object.keys(right.values)])]
      .filter(key => canonical(left.values[key]) !== canonical(right.values[key])) : [];
    if (left && right && !fields.length && left.title === right.title) continue;
    changes.push({ kind: (left ?? right)!.kind, operation: !left ? "add" : !right ? "remove" : "update",
      current: left?.title ?? null, restored: right?.title ?? null, fields });
  }
  return changes;
}

// Recheck exactly the original write set against the latest project. A file
// that was added, modified or removed by the operation must still match its
// committed postimage, including absence. Preserve every other current file.
function reverseFiles(input: SyncRollbackInput) {
  const prior = new Map(input.beforeFiles.map(file => [file.path, file.content]));
  const committed = new Map(input.afterFiles.map(file => [file.path, file.content]));
  const result = new Map(input.currentFiles.map(file => [file.path, file.content]));
  for (const path of new Set([...prior.keys(), ...committed.keys()])) {
    const original = prior.get(path);
    if (original === committed.get(path)) continue;
    if (result.get(path) !== committed.get(path)) throw Error("SYNC_ROLLBACK_CURRENT_CHANGED");
    if (original === undefined) result.delete(path);
    else result.set(path, original);
  }
  return sortedFiles([...result].map(([path, content]) => ({path, content})));
}

/** Undo committed project-asset changes as a new local overlay on the current
 * confirmed source baseline. Storage authentication and new revisions belong to
 * the committing coordinator; no history version, baseline or map is rewound. */
export async function buildSyncRollback(value: SyncRollbackInput): Promise<SyncResolvedPlan> {
  const input = SyncRollbackInputSchema.parse(value);
  for (const key of ["currentFiles","beforeFiles","afterFiles","baselineFiles"] as const) input[key] = sortedFiles(input[key]);
  assertBytes(input,input.budget.maxCompareInputBytes,"SYNC_COMPARE_INPUT_BYTES_EXCEEDED");
  const {history,currentStamp} = input;
  if (canonical(contentReference(input.beforeFiles)) !== canonical(history.rollback.beforeContent)
    || canonical(contentReference(input.afterFiles)) !== canonical(history.rollback.afterContent)) throw new Error("SYNC_ROLLBACK_CONTENT_MISMATCH");
  if (history.projectId !== currentStamp.projectId || history.projectId !== history.beforeStamp.projectId || history.projectId !== history.afterStamp.projectId
    || history.sourceId !== input.mapping.sourceId || input.mapping.revision !== currentStamp.mappingRevision) throw new Error("SYNC_ROLLBACK_STAMP_MISMATCH");
  if (mappingDiagnostics(input.mapping,input.otherSourceMappings).length) throw new Error("SYNC_CROSS_SOURCE_OWNERSHIP");
  const before = await readSyncProject(input.beforeFiles), after = await readSyncProject(input.afterFiles), current = await readSyncProject(input.currentFiles);
  // Current baseline is also typed, bounded real contract content, never a
  // caller-supplied object silently treated as a validated source snapshot.
  await readSyncProject(input.baselineFiles);
  if (before.id !== history.projectId || after.id !== history.projectId || current.id !== history.projectId) throw new Error("SYNC_ROLLBACK_STAMP_MISMATCH");
  const beforeDigest = digestProject(before,input.beforeFiles), afterDigest = digestProject(after,input.afterFiles), currentDigest = digestProject(current,input.currentFiles);
  if (canonical(beforeDigest) !== canonical(history.before) || canonical(afterDigest) !== canonical(history.after)
    || history.beforeStamp.definitionRevision !== beforeDigest.definitionRevision || history.afterStamp.definitionRevision !== afterDigest.definitionRevision) throw new Error("SYNC_ROLLBACK_HISTORY_MISMATCH");
  // For a later online asset version, the server supplies its actual files
  // and carries forward only the last known Core revision. Bind the preview
  // and its digest to the newly computed revision of those exact files.
  if (currentStamp.kind === "online" && history.afterStamp.kind === "online"
    && BigInt(currentStamp.assetVersion) > BigInt(history.afterStamp.assetVersion)
    && currentStamp.definitionRevision === afterDigest.definitionRevision) {
    currentStamp.definitionRevision = currentDigest.definitionRevision;
  }
  if (currentStamp.definitionRevision !== currentDigest.definitionRevision) throw new Error("SYNC_ROLLBACK_CURRENT_CHANGED");
  const restoredFiles = reverseFiles(input);
  const restored = await readSyncProject(restoredFiles);
  if (restored.id !== history.projectId) throw new Error("SYNC_ROLLBACK_STAMP_MISMATCH");
  for (const other of input.otherSourceMappings) for (const entry of other.entries.filter(e=>e.ownership === "source")) {
    if (canonical(mappedDefinitions(current,entry.entityId)) !== canonical(mappedDefinitions(restored,entry.entityId))) throw new Error("SYNC_CROSS_SOURCE_OWNERSHIP");
  }
  if (transitionReferences(current,restored,[],history.integritySha256).length || createProjectSnapshot(restored).context.diagnostics.length) throw new Error("SYNC_PROTECTED_REFERENCE");
  const plan = SyncResolvedPlanSchema.parse({formatVersion:1,candidateDigest:hash(["apicc-sync-rollback-v1",input]),decisionsDigest:hash(["apicc-sync-rollback-decision-v1",history.id,history.integritySha256]),stamp:currentStamp,
    ...fileWrites(input.currentFiles,restoredFiles),rollbackChanges:rollbackChanges(current,restored),
    baselineFiles:input.baselineFiles,mapping:input.mapping,before:currentDigest,after:digestProject(restored,restoredFiles)});
  assertBytes(plan,input.budget.maxCompareOutputBytes,"SYNC_COMPARE_OUTPUT_BYTES_EXCEEDED");
  return plan;
}
