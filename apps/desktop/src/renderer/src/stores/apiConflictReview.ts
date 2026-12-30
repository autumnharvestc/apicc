import type { ApiAsset, ApiTestCase } from "@apitern/core";
import { ApiAssetSchema } from "@apitern/core/schema";
import { sameProjectSaveValue as same } from "@apitern/core/collaboration/project-save";
import { jsonCopy } from "./diskDrafts.js";

export type FieldChoice = "mine" | "latest";
export type ReviewScope = "api" | "request" | { caseId: string; scope: string };
export type ConflictField = {
  id: string; area: string; field: string; baseline: unknown; mine: unknown; latest: unknown;
  conflict: boolean; edited: boolean;
};
export type DraftReview = {
  name: string; rows: ConflictField[]; deleted: boolean; dependency: boolean; canApply: boolean;
  apply(choices: Record<string, FieldChoice>): boolean;
};
export type ReviewInput = {
  baseline: ApiAsset; draft: ApiAsset; latest?: ApiAsset; scope: ReviewScope; dependency?: boolean;
  commit?: (draft: ApiAsset, baseline: ApiAsset) => boolean;
};

/** Work on the captured write unit only. Resolving a conflict updates a draft,
 * never the persisted file. A subsequent save still runs the full CAS checks. */
export function apiConflictReview(input: ReviewInput): DraftReview {
  const { scope, commit } = input;
  const base = jsonCopy(input.baseline), draft = jsonCopy(input.draft);
  const latest = input.latest && jsonCopy(input.latest);
  const selected = (asset?: ApiAsset) => typeof scope === "object"
    ? asset?.cases.find(item => item.id === scope.caseId && item.scope === scope.scope) : undefined;
  const deleted = !latest || typeof scope === "object" && !!selected(base) && !selected(latest);
  const rows: ConflictField[] = [];
  type Values = Record<string, unknown>;
  const edits: Array<{ row: ConflictField; target: (asset: ApiAsset) => Values }> = [];
  function compare(area: string, read: (asset: ApiAsset) => object | undefined, keys?: string[]) {
    const values = [base, draft, latest].map(asset => (asset && read(asset) || {}) as Values);
    for (const field of keys ?? new Set(values.flatMap(item => Object.keys(item)))) {
      if (field === "id" || field === "scope") continue;
      const [baseline, mine, current] = values.map(item => item[field]);
      if (same(mine, current) && !deleted) continue;
      const edited = !same(baseline, mine);
      const row: ConflictField = { id: area + "." + field, area, field, baseline, mine, latest: current,
        edited, conflict: edited && !same(baseline, current) && !deleted };
      rows.push(row);
      edits.push({ row, target: asset => read(asset) as Values });
    }
  }
  if (typeof scope === "object") compare("case", selected);
  else {
    if (scope === "api") {
      compare("metadata", asset => asset.contract.metadata);
      compare("api", asset => asset.contract, [...new Set([base, draft, latest].flatMap(asset => Object.keys(asset?.contract ?? {})))]
        .filter(key => key !== "metadata" && key !== "request"));
      compare("documentation", asset => asset, ["documentation"]);
    }
    if ([draft, latest].some(asset => asset && asset.contract.request.protocol !== base.contract.request.protocol))
      compare("request", asset => asset.contract, ["request"]);
    else compare("request", asset => asset.contract.request);
  }
  const canApply = !!commit && !deleted && (typeof scope === "string" || !!selected(draft));
  return {
    name: selected(draft)?.name ?? draft.contract.metadata.name, rows, dependency: !!input.dependency, deleted, canApply,
    apply(choices) {
      if (!canApply || !latest || !commit || rows.some(item => item.conflict && !choices[item.id])) return false;
      const next = jsonCopy(draft), baseline = jsonCopy(base);
      if (scope === "api") {
        baseline.contract = jsonCopy(latest.contract);
        baseline.documentation = latest.documentation;
      } else if (scope === "request") baseline.contract.request = jsonCopy(latest.contract.request);
      else if (selected(latest)) {
        const index = baseline.cases.findIndex(item => item === selected(baseline));
        const current = jsonCopy(selected(latest) as ApiTestCase);
        if (index < 0) baseline.cases.push(current); else baseline.cases[index] = current;
      }
      for (const { row, target } of edits) {
        if (row.edited && choices[row.id] !== "latest") continue;
        const object = target(next);
        if (row.latest === undefined) delete object[row.field]; else object[row.field] = jsonCopy(row.latest);
      }
      if (!ApiAssetSchema.safeParse(next).success) return false;
      return commit(next, baseline);
    },
  };
}
