import type { EvidenceIdentity, TestCase } from "@apitern/core";
import type { ApiLocator } from "../../../shared/locations.js";

// A null choice has been rejected at dispatch. A choice with row: null
// represents an explicit request to run all rows of the verified definition.
type RowChoice = { key: string; row: number | null } | null;
export type EvidenceRow = {
  index: number;
  outer: boolean;
  revision: string;
  choice?: RowChoice;
};

// A manual selection has no historical row to display or restore.
export type CaseRowSelection = EvidenceRow | { index?: never; outer?: never; choice: RowChoice };

export function evidenceRowKey(locator: ApiLocator, item: { caseId: string; scope: string }) {
  return JSON.stringify([locator.collectionId, locator.folderIds, locator.apiId, item.caseId, item.scope]);
}

export function evidenceRow(identity: EvidenceIdentity, revision = identity.definitionRevision): EvidenceRow | undefined {
  const index = identity.suiteRow ?? identity.rowIndex;
  if (index === undefined) return;
  return { index, outer: identity.suiteRow !== undefined || identity.datasetId !== undefined, revision };
}

/** Never interpret an outer suite index as a row of the case's own driver. */
export function evidenceRange(selection: CaseRowSelection | undefined, item: TestCase, revision: string | undefined,
  count: number, savedDriver: TestCase["dataDriver"], owner: string) {
  const driver = item.dataDriver;
  const dataset = driver && "kind" in driver ? driver.datasetId : undefined;
  if (!revision || dataset && !count) return;
  const key = JSON.stringify([revision, dataset ?? (driver ? "file" : null), count, owner]);
  let row: number | null | undefined;
  if (selection?.choice !== undefined) {
    if (selection.choice?.key === key) row = selection.choice.row;
  } else if (selection?.index !== undefined && !selection.outer && selection.revision === revision && dataset !== undefined &&
      savedDriver && "kind" in savedDriver && savedDriver.datasetId === dataset && selection.index < count) {
    row = selection.index;
  }
  return { key, row, revision };
}
