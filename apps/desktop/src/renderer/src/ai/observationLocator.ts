import type { CaseOutcome } from "@apitern/core";

export function observationLocator(record: Pick<CaseOutcome, "locator" | "evidence">) {
  const proof = record.locator ?? record.evidence?.identity?.locator;
  const source = record.evidence?.identity?.locator;
  if (proof && source && (proof.collectionId!==source.collectionId || proof.apiId!==source.apiId ||
    proof.caseId!==source.caseId || proof.scope!==source.scope || JSON.stringify(proof.folderIds)!==JSON.stringify(source.folderIds))) return;
  return proof && [proof.collectionId, proof.apiId, proof.caseId, proof.scope].every(key => typeof key === "string")
    && Array.isArray(proof.folderIds) && proof.folderIds.every(id => typeof id === "string") ? proof : undefined;
}

export function observationReady(row: Pick<CaseOutcome,"locator"|"evidence">) {
  return !!observationLocator(row) && row.evidence?.state==="collected" && !!row.evidence.response;
}
