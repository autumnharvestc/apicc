import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { DeepReadonly, ProjectSnapshot } from "../assets/snapshot.js";
import type { ApiAsset } from "../contract/model.js";
import type { ContractFolder } from "../contract/workspace.js";
import type { TestCase } from "../domain/common.js";
import { resolveExecutionEnvironment, selectEffectiveCases } from "../domain/executionSelection.js";
import type { CaseExecutionLocator } from "../runner/caseExecutor.js";
import { compileWorkflowPlan, workflowPlanRequests, type WorkflowExecutionTerm } from "../workflow/plan.js";
import { SuiteAssetSchema, SuiteRerunSchema, type SuiteRerun } from "./model.js";
import type { PreparedCaseSelection, PreparedTestData } from "./dataModel.js";

export interface SuiteRunOverrides {
  rerun?: SuiteRerun;
  environmentId?: string;
  datasetId?: string;
  failFast?: boolean;
  allowDraft?: boolean;
  reporters?: readonly ("html" | "json" | "junit")[];
}
export interface ResolvedSuiteCase { readonly locator: CaseExecutionLocator; readonly nodeId?: string }
export interface ResolvedSuiteEntry {
  readonly id: string;
  readonly kind: "case" | "workflow";
  readonly workflowId?: string;
  readonly cases: readonly ResolvedSuiteCase[];
  readonly executionTerms?: readonly WorkflowExecutionTerm[];
}
export interface ResolvedSuitePlan {
  readonly rerun?: SuiteRerun;
  readonly projectId: string;
  readonly definitionRevision: string;
  readonly suiteId: string;
  readonly suiteName: string;
  readonly environmentId?: string;
  readonly datasetId?: string;
  readonly failFast: boolean;
  readonly allowDraft: boolean;
  readonly reporters: readonly ("html" | "json" | "junit")[];
  readonly entries: readonly ResolvedSuiteEntry[];
  readonly selections: readonly PreparedCaseSelection[];
}
export interface SuitePreview {
  readonly plan: ResolvedSuitePlan;
  readonly outerRows: number;
  readonly plannedExecutions: number;
  readonly entries: readonly { readonly id: string; readonly rows: readonly number[]; readonly plannedExecutions: number }[];
  readonly sources: readonly { readonly label: string; readonly digest?: string; readonly rowCount: number; readonly legacyEmptyFallback: boolean }[];
}
export function freezeSuiteValue<T>(value: T): T {
  if (value && typeof value === "object") { Object.values(value).forEach(freezeSuiteValue); Object.freeze(value); }
  return value;
}
export const suiteCaseKey = (locator: CaseExecutionLocator): string => JSON.stringify([locator.collectionId, [...locator.folderIds], locator.apiId, locator.caseId, locator.scope]);
function fail(message: string): never { throw new Error(`套件配置错误: ${message}`); }
function locations(snapshot: ProjectSnapshot) {
  const result: Array<{ asset: DeepReadonly<ApiAsset>; collectionId: string; folderIds: readonly string[] }> = [];
  for (const collection of snapshot.project.collections) {
    const visit = (container: { readonly apis: readonly DeepReadonly<ApiAsset>[]; readonly folders: readonly DeepReadonly<ContractFolder>[] }, folderIds: readonly string[]) => {
      for (const asset of container.apis) result.push({ asset, collectionId: collection.id, folderIds });
      for (const folder of container.folders) visit(folder, [...folderIds, folder.id]);
    };
    visit(collection, []);
  }
  return result;
}

/** Resolve identity, scope and order only. No file, credential or protocol access. */
export function resolveSuitePlan(snapshot: ProjectSnapshot, suiteId: string, overrides: SuiteRunOverrides = {}): ResolvedSuitePlan {
  const matches = (snapshot.project.suites ?? []).filter((suite) => suite.id === suiteId);
  if (matches.length !== 1) fail("套件不存在或引用有歧义");
  const suite = SuiteAssetSchema.parse(matches[0]);
  const environmentId = overrides.environmentId ?? suite.environmentId;
  const datasetId = overrides.datasetId ?? suite.datasetId;
  const allowDraft = overrides.allowDraft ?? false;
  if (environmentId !== undefined && snapshot.project.environments.filter((env) => env.id === environmentId).length !== 1) fail("环境不存在或引用有歧义");
  if (datasetId !== undefined && (snapshot.project.datasets ?? []).filter((asset) => asset.id === datasetId).length !== 1) fail("数据集不存在或引用有歧义");
  const all = locations(snapshot);
  const effective = (location: typeof all[number], caseId?: string) => {
    const selected = selectEffectiveCases(location.asset.cases, resolveExecutionEnvironment(snapshot.project, location.collectionId, environmentId).chain, caseId);
    for (const tc of selected) if (location.asset.cases.filter((other) => other.id === tc.id && other.scope === tc.scope).length !== 1) fail("用例 scope 引用有歧义");
    return selected;
  };
  const resolved = (location: typeof all[number], tc: DeepReadonly<TestCase>, nodeId?: string): ResolvedSuiteCase => {
    if (datasetId !== undefined && tc.dataDriver !== undefined) fail("外层数据集与子用例 dataDriver 冲突");
    return { locator: { collectionId: location.collectionId, folderIds: [...location.folderIds], apiId: location.asset.contract.id, caseId: tc.id, scope: tc.scope }, ...(nodeId === undefined ? {} : { nodeId }) };
  };
  const rerun = overrides.rerun === undefined ? undefined : SuiteRerunSchema.parse(overrides.rerun);
  if (rerun && (rerun.projectId !== snapshot.project.id || rerun.definitionRevision !== snapshot.definitionRevision ||
      rerun.environmentId !== environmentId || (datasetId !== undefined) !== (rerun.suiteRow !== undefined) ||
      (datasetId !== undefined && rerun.rowIndex !== undefined))) fail("重跑的项目、版本、环境或行范围不匹配");
  let entries: ResolvedSuiteEntry[] = [];
  if (suite.selection.kind === "explicit") {
    for (const entry of suite.selection.entries) {
      if (rerun && entry.id !== rerun.entryId) continue;
      if (entry.kind === "case") {
        const candidates = all.filter((loc) => loc.collectionId === entry.collectionId && loc.asset.contract.id === entry.apiId && JSON.stringify(loc.folderIds) === JSON.stringify(entry.folderIds));
        if (candidates.length !== 1) fail("用例物理路径不存在或有歧义");
        const location = candidates[0]!; const cases = effective(location, entry.caseId);
        if (cases.length !== 1) fail("逻辑用例不存在或不适用于当前环境");
        entries.push({ id: entry.id, kind: "case", cases: [resolved(location, cases[0]!)] });
      } else {
        try {
          const compiled = compileWorkflowPlan(snapshot, entry.workflowId, { environmentId, allowDraft });
          const requests = workflowPlanRequests(snapshot, compiled);
          const cases = compiled.selections.map((selection, index) => resolved({ asset: requests[index]!.asset, collectionId: selection.collectionId, folderIds: selection.folderIds }, selection.testCase));
          entries.push({ id: entry.id, kind: "workflow", workflowId: entry.workflowId, cases, executionTerms: compiled.conservativeExecutions.terms });
        } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
      }
    }
  } else {
    const { collectionIds, caseTags } = suite.selection;
    if (collectionIds?.some((id) => snapshot.project.collections.filter((c) => c.id === id).length !== 1)) fail("筛选模块不存在或有歧义");
    const seen = new Set<string>();
    for (const location of all) {
      if (collectionIds?.length && !collectionIds.includes(location.collectionId)) continue;
      for (const tc of effective(location)) {
        if (caseTags?.length && !caseTags.some((tag) => tc.tags?.includes(tag))) continue;
        const selected = resolved(location, tc); const key = suiteCaseKey(selected.locator);
        if (seen.has(key)) continue;
        seen.add(key); entries.push({ id: key, kind: "case", cases: [selected] });
      }
    }
  }
  if (rerun) {
    entries = entries.filter(entry => entry.id === rerun.entryId);
    if (entries.length !== 1 || entries[0]!.kind !== "case" || entries[0]!.cases.length !== 1) fail("重跑目标必须是当前套件中唯一的用例条目");
  }
  if (!entries.length) fail("选择集为空");
  const selections = new Map<string, PreparedCaseSelection>();
  for (const entry of entries) for (const selected of entry.cases) selections.set(suiteCaseKey(selected.locator), { locator: selected.locator, ...(datasetId === undefined ? {} : { datasetId }) });
  // Noop-only workflows cannot drive an outer source without an actual selected case.
  if (datasetId !== undefined && !selections.size) fail("外层数据集需要请求用例");
  return freezeSuiteValue({ projectId: snapshot.project.id, definitionRevision: snapshot.definitionRevision, suiteId, suiteName: suite.name, ...(rerun ? { rerun } : {}),
    ...(environmentId === undefined ? {} : { environmentId }), ...(datasetId === undefined ? {} : { datasetId }),
    failFast: overrides.failFast ?? suite.failFast, allowDraft, reporters: SuiteAssetSchema.shape.reporters.parse(overrides.reporters ?? suite.reporters), entries, selections: [...selections.values()] });
}

/**
 * A full preparation digest binds the host's temporary file paths and every
 * selected case. Reopening just one entry must not materialize unrelated files
 * or authorize unrelated requests. Use its immutable source content instead.
 */
export function suiteEntryDigests(plan: ResolvedSuitePlan, data: PreparedTestData, runId: string) {
  const sources = new Map(data.sources.map(source => [source.key, source]));
  const inputs = new Map(data.selections.map(item => [item.key, item]));
  const encode = new TextEncoder();
  return (entry: ResolvedSuiteEntry, suiteRow?: number): string | undefined => {
    if (entry.kind !== "case" || entry.cases.length !== 1 || entry.id.length > 8192) return;
    const locator = suiteCaseKey(entry.cases[0]!.locator);
    const selection = inputs.get(locator);
    if (!selection) return;
    const source = selection.sourceKey === undefined ? undefined : sources.get(selection.sourceKey);
    if (selection.sourceKey !== undefined && (!source?.digest || !source.rows.length)) return;
    const fields = ["suite-case-v1", runId, plan.projectId, plan.definitionRevision, plan.suiteId,
      plan.environmentId, plan.datasetId, entry.id, locator, suiteRow, source?.kind, source?.digest, source?.rows.length];
    return "sha256:" + bytesToHex(sha256(encode.encode(JSON.stringify(fields))));
  };
}

/** Actual prepared row counts only. This DTO deliberately excludes rows and host paths. */
export function validateSuiteData(plan: ResolvedSuitePlan, data: PreparedTestData): SuitePreview {
  if (data.projectId !== plan.projectId || data.definitionRevision !== plan.definitionRevision) fail("数据快照不匹配");
  if (data.selections.length !== plan.selections.length) fail("数据选择不匹配");
  const sources = new Map(data.sources.map((source) => [source.key, source]));
  const counts = new Map<string, number>();
  plan.selections.forEach((selection, index) => {
    const actual = data.selections[index]; const key = suiteCaseKey(selection.locator);
    if (!actual || actual.key !== key || suiteCaseKey(actual.locator) !== key || actual.datasetId !== selection.datasetId) fail("数据选择顺序或来源不匹配");
    const source = actual.sourceKey === undefined ? undefined : sources.get(actual.sourceKey);
    if (actual.sourceKey !== undefined && !source) fail("数据源缺失");
    if (source?.diagnostics.some((d) => d.code !== "legacy-empty-fallback" && d.code !== "DATA_LEGACY_EMPTY_FALLBACK")) fail(source.diagnostics.map((d) => d.message).join("; "));
    if (source && !source.rows.length && !source.legacyEmptyFallback) fail("所选数据集为空");
    counts.set(key, source?.rows.length || 1);
  });
  if (plan.rerun) {
    const { sourceRunId, suiteRow, rowIndex, entryId, dataDigest } = plan.rerun;
    const entry = plan.entries[0], input = data.selections[0];
    if (plan.entries.length !== 1 || entry?.id !== entryId || !input || data.selections.length !== 1 ||
        suiteEntryDigests(plan, data, sourceRunId)(entry, suiteRow) !== dataDigest) fail("原套件条目或数据来源已变化，不能重跑");
    const source = input.sourceKey === undefined ? undefined : sources.get(input.sourceKey);
    const index = suiteRow ?? rowIndex;
    if (source ? index === undefined || !source.rows[index] : index !== undefined) fail("原数据行已不存在或缺少明确的行选择");
  }
  const outerRows = plan.rerun || plan.datasetId === undefined ? 1 : counts.values().next().value ?? 1;
  const entries = plan.entries.map((entry) => {
    const rows = entry.cases.map((selected) => plan.rerun ? 1 : counts.get(suiteCaseKey(selected.locator)) ?? 1);
    const executions = entry.executionTerms ? entry.executionTerms.reduce((sum, term) => term.maxCalls === null ? Infinity : sum + term.maxCalls * term.maxAttempts * (rows[term.selectionIndex] ?? 1), 0) : rows.reduce((sum, count) => sum + count, 0);
    return { id: entry.id, rows, plannedExecutions: executions };
  });
  const plannedExecutions = entries.reduce((sum, entry) => sum + entry.plannedExecutions, 0);
  if (!Number.isSafeInteger(plannedExecutions) || plannedExecutions > 50000) fail("预计 executeCase 超过 50000 次");
  return freezeSuiteValue({ plan, outerRows, plannedExecutions, entries, sources: data.sources.map((source) => ({ label: source.label, ...(source.digest === undefined ? {} : { digest: source.digest }), rowCount: source.rows.length, legacyEmptyFallback: source.legacyEmptyFallback })) });
}

/** Snapshot-reference requests used by assertion and credential preparation. */
export function suiteCaseRequests(snapshot: ProjectSnapshot, plan: ResolvedSuitePlan): Array<{ asset: DeepReadonly<ApiAsset>; testCase: DeepReadonly<TestCase> }> {
  const all = locations(snapshot);
  return plan.selections.map(({ locator }) => {
    const location = all.find((candidate) => candidate.collectionId === locator.collectionId && candidate.asset.contract.id === locator.apiId && JSON.stringify(candidate.folderIds) === JSON.stringify(locator.folderIds));
    const testCase = location?.asset.cases.find((tc) => tc.id === locator.caseId && tc.scope === locator.scope);
    if (!location || !testCase) fail("计划用例不属于当前快照");
    return { asset: location.asset, testCase };
  });
}
