import type { CaseOutcome, RunResult } from "@apitern/core";

import { indexSuiteRows, sameSuiteCase } from "../../../shared/online/suiteIdentity.js";

// The entry digest is produced by the runner from the original definition,
// data source and scope. A whole-suite digest cannot identify a single entry.
export function suiteReplayTarget(result: RunResult, row: CaseOutcome, index = indexSuiteRows(result)) {
  const suite = result.suite, id = row.evidence?.identity;
  if (!suite || !id || !id.locator || id.workflowId || id.nodeId || row.nodeId || !id.entryId || !suite.suiteRunId
      || !result.collectionId || !index.valid || index.result !== result || !index.contains(row) || !suite.definitionRevision
      || suite.projectId !== id.projectId || suite.suiteRunId !== id.suiteRunId
      || suite.definitionRevision !== id.definitionRevision || row.entryId !== id.entryId
      || row.suiteRow !== id.suiteRow || !!suite.datasetId !== (id.suiteRow !== undefined)) return;
  if (id.suiteRow !== undefined && id.rowIndex !== undefined && id.suiteRow !== id.rowIndex) return;
  if (id.suiteRow === undefined && (row.row !== undefined ? row.row !== id.rowIndex : (id.rowIndex ?? 0) !== 0)) return;
  const rowNumber = id.suiteRow ?? row.row;
  if (rowNumber !== undefined && (!Number.isSafeInteger(rowNumber) || rowNumber < 0)) return;
  const entry = index.lookup(row);
  if (!entry?.rerunDigest || entry.kind !== "case" || !sameSuiteCase(entry.caseLocator, id.locator)) return;
  return {
    kind: "suite" as const, suiteId: result.collectionId, allowDraft: false,
    ...(suite.datasetId ? { datasetId: suite.datasetId } : {}),
    rerun: {
      sourceRunId: suite.suiteRunId, projectId: suite.projectId, definitionRevision: suite.definitionRevision,
      dataDigest: entry.rerunDigest, entryId: id.entryId,
      ...(suite.environmentId ? { environmentId: suite.environmentId } : {}),
      ...(id.suiteRow !== undefined ? { suiteRow: id.suiteRow } : row.row !== undefined ? { rowIndex: row.row } : {}),
    },
  };
}
export type SuiteRowTarget = NonNullable<ReturnType<typeof suiteReplayTarget>>;
