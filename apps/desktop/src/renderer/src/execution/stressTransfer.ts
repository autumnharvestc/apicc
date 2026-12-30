import { z } from "zod";
import type { SavedStressPlan, StressLifecycleRole, StressPlan, StressTarget } from "@apitern/core";
import { StressPlanSchema } from "@apitern/core/schema";
import type { StressChoice } from "./stressTargets.js";

export const transferLimit = 1024 * 1024;
type Reference = { target: StressTarget; role?: StressLifecycleRole; scenario?: NonNullable<StressPlan["scenarios"]>[number] };
export function references(plan: StressPlan): Reference[] {
  const rows: Reference[] = plan.scenarios?.map(scenario => ({ target: scenario.target, scenario })) ?? [{ target: plan.target }];
  for (const role of ["setup", "vuSetup", "vuTeardown", "teardown"] as const) {
    const step = plan.lifecycle?.[role];
    if (step) rows.push({ role, target: { kind: "workflow", workflowId: step.workflowId, inputs: step.inputs } });
  }
  return rows;
}

// Use the entire case locator. Neither matching labels nor a matching leaf ID establish identity.
export function referenceKey(target: StressTarget) {
  return JSON.stringify(target.kind === "workflow" ? [target.workflowId] : [target.collectionId, target.apiId, target.caseId]);
}

const fileSchema = z.object({
  format: z.literal("apicc-stress-plan-v1"),
  source: z.enum(["local", "online"]),
  name: z.string().trim().min(1).max(200),
  plan: StressPlanSchema,
  hints: z.array(z.object({ label: z.string(), omitted: z.number().int().nonnegative() }).strict()).max(20),
}).strict().refine(({ plan, hints }) => {
  const refs = references(plan);
  return !plan.partition && !plan.environmentId && refs.length === hints.length &&
    !(plan.target.kind === "workflow" && plan.target.inputs) &&
    !refs.some(row => row.target.kind === "workflow" && row.target.inputs);
});
export type StressTransfer = z.infer<typeof fileSchema>;
export function readTransfer(content: string): StressTransfer {
  return fileSchema.parse(JSON.parse(content));
}

export function prepareTransfer(source: StressTransfer["source"], saved: SavedStressPlan, choices: StressChoice[]): StressTransfer {
  // Parse to an isolated copy. Any workflow input, even nested business data, may contain secrets.
  const plan = StressPlanSchema.parse(saved.plan);
  const hints = references(plan).map(({ target }) => ({
    label: choices.find(choice => referenceKey(choice.target) === referenceKey(target))?.label ?? "",
    omitted: target.kind === "workflow" ? Object.keys(target.inputs ?? {}).length : 0,
  }));
  delete plan.environmentId;
  if (plan.target.kind === "workflow") delete plan.target.inputs;
  for (const { target } of plan.scenarios ?? []) if (target.kind === "workflow") delete target.inputs;
  for (const step of Object.values(plan.lifecycle ?? {})) if (step) delete step.inputs;
  return fileSchema.parse({ format: "apicc-stress-plan-v1", source, name: saved.name, plan, hints });
}

export function resolveTransfer(file: StressTransfer, choices: StressChoice[], selections: string[], environmentId?: string) {
  const plan = StressPlanSchema.parse(file.plan);
  if (environmentId) plan.environmentId = environmentId;
  const used = new Set<string>();
  for (const [i, row] of references(plan).entries()) {
    const matches = choices.filter(choice => referenceKey(choice.target) === selections[i]);
    const choice = matches[0];
    if (matches.length !== 1 || !choice || choice.target.kind !== row.target.kind) return { error: "missing" } as const;
    if (row.role) {
      if (choice.target.kind !== "workflow") return { error: "missing" } as const;
      plan.lifecycle![row.role]!.workflowId = choice.target.workflowId;
      continue;
    }
    if (used.has(selections[i]!)) return { error: "duplicate" } as const;
    used.add(selections[i]!);
    if (plan.dataAllocation && choice.target.kind === "case" && !choice.dataRows) return { error: "unbound" } as const;
    const target = choice.target.kind === "workflow"
      ? { kind: "workflow" as const, workflowId: choice.target.workflowId } : choice.target;
    if (i === 0) plan.target = target;
    if (plan.scenarios) plan.scenarios[i]!.target = target;
  }
  return { plan: StressPlanSchema.parse(plan) } as const;
}
