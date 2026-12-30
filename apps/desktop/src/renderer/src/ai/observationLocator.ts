import type { CaseOutcome } from "@apitern/core";

export function observationLocator(record: Pick<CaseOutcome, "locator" | "evidence">) {
  const proof = record.locator ?? record.evidence?.identity?.locator;
  return proof && [proof.collectionId, proof.apiId, proof.caseId, proof.scope].every(key => typeof key === "string")
    && Array.isArray(proof.folderIds) && proof.folderIds.every(id => typeof id === "string") ? proof : undefined;
}
