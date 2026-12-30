import type { ApiLocator } from "../../../shared/locations.js";
import type { TestingAssets, TestingContext } from "../../../shared/testing.js";
import { selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import type { ResolvedSuitePlan } from "@apitern/core/testing/selection";
import { computed, watch, type Ref } from "vue";
import type { EditorSession, useEditorStore } from "../stores/editor.js";
import type { CaseIdentity, useCasesStore } from "../stores/cases.js";
import { apiSessionKey } from "../stores/localIdentity.js";
import { caseUnit } from "../stores/editorDiskRefresh.js";

function overrideKey(key: string, generation: number, identity: CaseIdentity) {
  return JSON.stringify([JSON.stringify([key, generation]), identity.caseId, identity.scope]);
}

export interface CaseDraftSource {
  editor: ReturnType<typeof useEditorStore>; cases: ReturnType<typeof useCasesStore>;
}
type CaseTarget = ResolvedSuitePlan["selections"][number]["locator"];

// The saved catalogue includes subflows, parallel branches and policy handlers. Resolve
// the same physical case as the runner, without loading any request or credential.
export function workflowCaseTargets(view: TestingAssets, workflowId: string, environmentId?: string) {
  const chain = environmentId ? view.environments.find(env => env.id === environmentId)?.chain : [];
  if (!chain) return;
  const flows = new Map(view.workflows.map(flow => [flow.id, flow]));
  const reachable = new Set([workflowId]), requests = new Set<string>();
  for (const id of reachable) {
    const flow = flows.get(id);
    if (!flow?.calls || !flow.requests) return;
    for (const child of flow.calls) reachable.add(child);
    for (const request of flow.requests) requests.add(JSON.stringify([request.apiId, request.caseId]));
  }
  const targets = new Map<string, ApiLocator & CaseIdentity>();
  for (const row of view.cases) {
    const key = JSON.stringify([row.locator.apiId, row.caseId]);
    if (!requests.has(key)) continue;
    if (targets.has(key)) return;
    const variant = selectEffectiveCases(row.scopes.map(scope => ({ id: row.caseId, scope })), chain)[0];
    if (!variant || row.scopes.filter(scope => scope === variant.scope).length !== 1) return;
    targets.set(key, { ...row.locator, caseId: row.caseId, scope: variant.scope });
  }
  return targets.size === requests.size ? [...targets.values()] : undefined;
}

export interface WorkflowRunChoice {
  catalog: TestingAssets;
  environmentId?: string;
  savedOnly: boolean;
  externalScope?: string;
}

export function assertWorkflowCases(source: CaseDraftSource, workflowId: string, choice: WorkflowRunChoice) {
  const targets = workflowCaseTargets(choice.catalog, workflowId, choice.environmentId);
  if (!targets) throw new Error("run-launch-workflow-cases-unavailable");
  if (!choice.savedOnly && targets.some(row => hasCaseDraft(source.editor, source.cases, choice.catalog.context.root, row, row)))
    throw new Error("run-launch-save-before-running");
}

export function useCaseDrafts(savedOnly: Ref<boolean>, resolve: () => (CaseDraftSource & {
  context: TestingContext; targets: readonly CaseTarget[];
}) | undefined, onChange?: () => void) {
  const affected = computed(() => {
    const input = resolve();
    if (!input) return;
    const { editor, cases, context, targets } = input;
    return targets.flatMap(row => {
      const locator = { ...context.project, collectionId: row.collectionId, folderIds: [...row.folderIds], apiId: row.apiId };
      if (!hasCaseDraft(editor, cases, context.root, locator, row)) return [];
      const key = apiSessionKey(context.root, locator), session = editor.sessions[key]!, unit = caseUnit(row);
      const value = session.api.cases.find(item => item.id === row.caseId && item.scope === row.scope);
      const saved = JSON.parse(session.snapshot) as typeof session.api;
      const name = saved.cases.find(item => item.id === row.caseId && item.scope === row.scope)?.name;
      return [{
        label: { locator, caseId: row.caseId, name: [saved.contract.metadata.name, name ?? row.caseId].join(" / "), scope: row.scope,
          path: [row.collectionId, ...row.folderIds, row.apiId, row.caseId, row.scope].join(" / ") },
        generation: session.generation, value, conflict: session.diskConflicts?.[unit],
        override: cases.overrideDrafts?.get(overrideKey(key, session.generation, row)), fields: session.caseJsonDrafts?.get(unit),
      }];
    });
  });
  // Another edit can leave the same case invalid. A boolean transition alone cannot revoke its consent.
  watch(affected, () => { savedOnly.value = false; onChange?.(); }, { deep: true, flush: "sync" });
  return computed(() => affected.value?.map(item => item.label) ?? []);
}

export function isPersistedCase(session: Pick<EditorSession, "api" | "snapshot">, identity: CaseIdentity): boolean {
  const findCase = (asset: typeof session.api) => asset.cases.find((item) => item.id === identity.caseId && item.scope === identity.scope);
  const draft = findCase(session.api);
  const saved = findCase(JSON.parse(session.snapshot) as typeof session.api);
  return !!draft && !!saved && JSON.stringify(draft) === JSON.stringify(saved);
}

// Unfinished form text lives outside the parsed asset and can be the only change.
export function hasCaseDraft(editor: ReturnType<typeof useEditorStore>, cases: ReturnType<typeof useCasesStore>,
  root: string, locator: ApiLocator, identity: CaseIdentity) {
  const key = apiSessionKey(root, locator), session = editor.sessions[key];
  if (!session) return false;
  const unit = caseUnit(identity);
  return !!session.diskConflicts?.[unit] || !isPersistedCase(session,identity)
    || !!session.caseJsonDrafts?.has(unit) || !!cases.overrideDrafts?.has(overrideKey(key, session.generation, identity))
    || !!cases.hasUnresolvedRestoreInput?.(key,session.generation,identity);
}

// A parked GraphQL operation (or another case) can keep the editor dirty after
// the active case was saved. Only the current contract and exact case are run.
export function canRunOnlineSavedCase(editor: ReturnType<typeof useEditorStore>, cases: ReturnType<typeof useCasesStore>,
  identity: CaseIdentity) {
  const session = editor.activeKey && editor.sessions[editor.activeKey];
  if (!session || !session.snapshot) return false;
  const saved = JSON.parse(session.snapshot) as typeof session.api;
  return JSON.stringify(saved.contract) === JSON.stringify(session.api.contract)
    && !hasCaseDraft(editor, cases, session.root, session.locator, identity);
}
