import type { ContractProject } from "@apitern/core";

// Plan case targets identify a logical case in a module, independently of folder and scope.
export function stressCallers(plans: ContractProject["stressPlans"], collectionId: string, apiIds: ReadonlySet<string>, caseIds?: ReadonlySet<string>) {
  return (plans ?? []).filter(({ plan }) => [plan, ...plan.scenarios ?? []].some(({ target }) =>
    target.kind === "case" && target.collectionId === collectionId && apiIds.has(target.apiId)
      && (!caseIds || caseIds.has(target.caseId))));
}
