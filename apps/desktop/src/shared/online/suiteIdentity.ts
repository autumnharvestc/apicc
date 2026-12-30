import type { CaseOutcome, EvidenceIdentity, RunResult } from "@apitern/core";
import type { FullOnlineJob } from "./execution.js";

type Suite = NonNullable<RunResult["suite"]>;
type Entry = NonNullable<Suite["entries"]>[number];
type Rerun = NonNullable<Suite["rerun"]>;

// A replay selects one case. A suite dataset drives the outer axis. Without
// one, only an explicit outcome row identifies a case data source: ordinary
// cases can also have a zero-based execution counter in their evidence.
function matchesRerun(suite: Suite, rows: CaseOutcome[], rerun: Rerun) {
  if (!rerun?.sourceRunId || !rerun.dataDigest || rerun.projectId !== suite.projectId || rerun.definitionRevision !== suite.definitionRevision ||
      rerun.environmentId !== suite.environmentId || rerun.sourceRunId === suite.suiteRunId ||
      (suite.datasetId !== undefined) !== (rerun.suiteRow !== undefined) ||
      rerun.suiteRow !== undefined && rerun.rowIndex !== undefined || rows.length > 1) return false;
  const entry = suite.entries?.[0];
  if (suite.entries && (suite.entries.length !== 1 || entry?.kind !== "case" ||
      entry.entryId !== rerun.entryId || entry.suiteRow !== rerun.suiteRow)) return false;
  const row = rows[0];
  if (!row) return true; // A failed entry can have a diagnostic but no execution.
  const id = row.evidence?.identity;
  return !row.nodeId && !id?.workflowId && !id?.nodeId && row.entryId === rerun.entryId &&
    row.suiteRow === rerun.suiteRow && (row.suiteRow !== undefined || row.row === rerun.rowIndex) &&
    (id?.rowIndex === undefined || id.rowIndex === (rerun.suiteRow ?? rerun.rowIndex ?? 0));
}

export function suiteRootMatches(result: RunResult) {
  const suite = result.suite;
  const identity = result.executionIdentity;
  return !!suite && (result.projectId === undefined || result.projectId === suite.projectId) &&
    (identity?.projectId === undefined || identity.projectId === suite.projectId) &&
    (identity?.definitionRevision === undefined || identity.definitionRevision === suite.definitionRevision) &&
    (identity?.suiteRunId === undefined || identity.suiteRunId === suite.suiteRunId) &&
    (result.definitionRevision === undefined || result.definitionRevision === suite.definitionRevision) &&
    (suite.rerun === undefined || matchesRerun(suite, result.cases, suite.rerun));
}

// Older reports may only carry the selection on the agent job. Source and
// digest refer to the previous run, not this run's newly generated entry digest.
export function suiteTaskMatches(result: RunResult, task: FullOnlineJob["task"]) {
  const suite = result.suite, target = task.target;
  if (!suite || target.kind !== "suite" || target.suiteId !== result.collectionId ||
      task.contractProjectId !== suite.projectId ||
      task.environmentId !== undefined && task.environmentId !== suite.environmentId ||
      target.datasetId !== undefined && target.datasetId !== suite.datasetId) return false;
  const expected = target.rerun, recorded = suite.rerun;
  if (!expected) return recorded === undefined;
  if (!recorded) return matchesRerun(suite, result.cases, expected);
  return expected.sourceRunId === recorded.sourceRunId && expected.dataDigest === recorded.dataDigest &&
    expected.projectId === recorded.projectId && expected.definitionRevision === recorded.definitionRevision &&
    expected.entryId === recorded.entryId && expected.environmentId === recorded.environmentId &&
    expected.suiteRow === recorded.suiteRow && expected.rowIndex === recorded.rowIndex;
}

// Repeated entry ids are expected across data rows. Never resolve a
// duplicate within the same row by picking the first occurrence.
export function indexSuiteRows(result: RunResult) {
  const entries = new Map<string, Entry | null>();
  const key = (id?: string, index?: number) => JSON.stringify([id, index]);
  for (const entry of result.suite?.entries ?? []) {
    const id = key(entry.entryId, entry.suiteRow);
    entries.set(id, entries.has(id) ? null : entry);
  }
  const suite = result.suite, members = new Set(result.cases);
  const lookup = (row: CaseOutcome) => entries.get(key(row.entryId, row.suiteRow));
  // Check the whole receipt once, even when many rows have replay controls.
  const valid = !!suite && suiteRootMatches(result) &&
    result.cases.every(row => consistentSuiteRow(suite, row, lookup(row)));
  return {
    result, valid, lookup,
    contains: (row: CaseOutcome) => members.has(row),
  };
}

export function sameSuiteCase(left: EvidenceIdentity["locator"], right: EvidenceIdentity["locator"]) {
  return !!left && !!right && left.collectionId === right.collectionId && left.apiId === right.apiId
    && left.scope === right.scope && left.caseId === right.caseId
    && JSON.stringify(left.folderIds) === JSON.stringify(right.folderIds);
}

// Older archives can lack evidence. Do not present mutually contradictory
// row numbers to the report reader, exporter and replay controls.
export function consistentSuiteRow(suite: Suite, row: CaseOutcome, entry: Entry | null | undefined) {
  const id = row.evidence?.identity;
  if (entry === null || entry === undefined && suite.entries !== undefined) return false;
  if (id && (id.projectId !== suite.projectId || id.suiteRunId && id.suiteRunId !== suite.suiteRunId ||
      id.entryId && row.entryId && id.entryId !== row.entryId ||
      id.suiteRow !== undefined && (entry !== undefined || row.suiteRow !== undefined) && id.suiteRow !== row.suiteRow)) return false;
  // Workflow visits have a separate nested row and their own execution revision.
  if (id?.workflowId || id?.nodeId || row.nodeId) return entry?.kind !== "case";
  const bound = entry?.caseLocator;
  if (bound && (row.apiId !== bound.apiId || row.caseId !== bound.caseId ||
      row.scope && row.scope !== bound.scope || row.locator && !sameSuiteCase(bound,row.locator) ||
      id?.locator && !sameSuiteCase(bound,id.locator))) return false;
  const axis = row.suiteRow ?? id?.suiteRow ?? row.row;
  if (axis !== undefined && (row.row !== undefined && axis !== row.row ||
      id?.rowIndex !== undefined && axis !== id.rowIndex)) return false;
  if (!id) return true;
  const loc = id.locator;
  if (loc && ((row.locator && !sameSuiteCase(row.locator,loc)) ||
      row.caseId && row.caseId !== loc.caseId || row.apiId && row.apiId !== loc.apiId ||
      row.scope && row.scope !== loc.scope)) return false;
  return !(id.definitionRevision && suite.definitionRevision && id.definitionRevision !== suite.definitionRevision ||
    id.environmentId !== undefined && id.environmentId !== suite.environmentId ||
    suite.datasetId && id.datasetId && id.datasetId !== suite.datasetId);
}
