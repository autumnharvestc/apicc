import type { StressTarget } from "@apitern/core";
import { selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import type { TestingAssets, TestingEnvironment } from "../../../shared/testing.js";

export interface StressChoice {
  target: StressTarget; label: string; dataRows?: number | "file";
  review?: { path: string; fields: Record<string, string> };
  variants?: Array<{ scope: string; label: string; http: boolean; dataRows?: number | "file" }>;
}

export function stressCaseChoices(cases: TestingAssets["cases"]): StressChoice[] {
  return cases.flatMap(row => {
    const label = (name: string) => [row.modulePath, row.apiName, name].filter(Boolean).join(" / ");
    const variants = row.variants?.map(item => ({ scope: item.scope, label: label(item.name), http: !!item.http, dataRows: item.dataRows }));
    if (!variants?.some(item => item.http)) return [];
    return [{ target: { kind: "case" as const, collectionId: row.locator.collectionId, apiId: row.locator.apiId, caseId: row.caseId },
      label: label(row.caseName ?? row.name), variants, dataRows: row.dataRows }];
  });
}

export function effectiveStressChoices(choices: StressChoice[], envs: TestingEnvironment[], environmentId?: string | null): StressChoice[] {
  const env = envs.find(item => item.id === environmentId);
  if (environmentId && (!env || env.chain === null)) return [];
  const chain = env?.chain ?? (env ? [env.name] : []);
  return choices.flatMap(choice => {
    const { target, variants } = choice;
    if (target.kind !== "case" || !variants) return [choice];
    // Resolve the scope before checking HTTP. A non-HTTP override must not fall back to a base HTTP case.
    const selected = selectEffectiveCases(variants.map(item => ({ ...item, id: target.caseId })), chain)[0];
    return selected?.http ? [{ target, label: selected.label, dataRows: selected.dataRows }] : [];
  });
}

export function stressKey(target: StressTarget): string {
  return target.kind === "workflow" ? "workflow:" + target.workflowId
    : ["case", target.collectionId, target.apiId, target.caseId].join(":");
}
