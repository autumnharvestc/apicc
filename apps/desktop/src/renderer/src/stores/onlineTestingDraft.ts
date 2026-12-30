import type { DatasetAsset, SuiteAsset } from "@apitern/core";
import { jsonCopy, sameDiskValue as same } from "./diskDrafts.js";

type Asset = DatasetAsset | SuiteAsset;
type Choices = Record<string, "mine" | "latest">;
type Difference = { id: string; field: string; mine: unknown; latest: unknown };
export type TestingDraftConflict = {
  differences: Difference[];
  resolve(choices: Choices): boolean;
};

/** Replay edits against the applied asset, never against an unaccepted project preview.
 * Keep the original baseline until the user has resolved every overlapping change. */
export function mergeTestingDraft(base: Asset, mine: Asset, latest: Asset, unfinished: boolean, choices: Choices = {}) {
  const merged = jsonCopy(latest);
  const differences: Difference[] = [];
  function useMine(field: string, before: unknown, local: unknown, remote: unknown) {
    if (same(local, before) || same(local, remote)) return false;
    if (same(remote, before)) return true;
    differences.push({ id: field, field, mine: local, latest: remote });
    return choices[field] === "mine";
  }
  function mergeFields(before: Record<string, unknown>, local: Record<string, unknown>, remote: Record<string, unknown>, target: Record<string, unknown>) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(local)])) {
      if (["id", "formatVersion", "rows", "columns"].includes(key)) continue;
      if (key === "selection" && "selection" in base && "selection" in mine && "selection" in latest && "selection" in merged
        && base.selection.kind === "query" && mine.selection.kind === "query" && latest.selection.kind === "query" && merged.selection.kind === "query") {
        mergeFields(base.selection, mine.selection, latest.selection, merged.selection);
      } else if (useMine(key, before[key], local[key], remote[key])) {
        if (local[key] === undefined) delete target[key];
        else target[key] = jsonCopy(local[key]);
      }
    }
  }
  mergeFields(base, mine, latest, merged);
  if ("rows" in base && "rows" in mine && "rows" in latest && "rows" in merged) {
    const table = ({ columns, rows }: DatasetAsset) => ({ columns, rows });
    // There are no stable row IDs. Equal dimensions cannot prove that a row
    // survived a reorder or a delete followed by an insert. Treat the whole
    // table, including incomplete cell and column text, as one editing unit.
    if (unfinished && !same(table(base), table(latest))) {
      differences.push({ id: "table", field: "table", mine: table(mine), latest: table(latest) });
      if (choices.table === "mine") Object.assign(merged, jsonCopy(table(mine)));
    } else if (useMine("table", table(base), table(mine), table(latest))) {
      Object.assign(merged, jsonCopy(table(mine)));
    }
  }
  return { merged, differences };
}
