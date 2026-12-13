import type { StressTarget } from "@apicc/core";

export interface StressChoice { target: StressTarget; label: string }

export function stressKey(target: StressTarget): string {
  return target.kind === "workflow" ? "workflow:" + target.workflowId
    : ["case", target.collectionId, target.apiId, target.caseId].join(":");
}
