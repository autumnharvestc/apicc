import type { AiConfigDocument, AiModelProfile } from "@apitern/core";
import { aiUses, effectiveModel, resolveAiInvocation, wirePurpose } from "@apitern/core/ai/config";
import { AiPurposeSchema } from "@apitern/core/schema";
import type { AiSettingsWriteInput } from "./contract.js";

type Preferences = Extract<AiSettingsWriteInput, { operation: "preferences" }>;
export function sameTarget(a: AiModelProfile, b: AiModelProfile) {
  return a.connectionId === b.connectionId && a.protocol === b.protocol && a.modelId.trim() === b.modelId.trim();
}
export const modelName = (model: AiModelProfile) => model.displayName?.trim() || model.modelId;

export function validatePreferences(current: AiConfigDocument, patch: Preferences) {
  const { models = current.models, bindings = current.bindings, projectOverrides = current.projectOverrides, application = current.application } = patch;
  const next = { ...current, models, bindings, projectOverrides, application };
  const original = current.models.find(m => m.id === patch.copyOf);
  for (const model of models) {
    const previous = current.models.find(m => m.id === model.id);
    const retargeted = previous && !sameTarget(previous, model);
    if (retargeted && patch.replaceTarget !== model.id) throw new Error("target-review-required");
    const peers = models.filter(other => other.id !== model.id && sameTarget(other, model));
    if (peers.length && (!previous || retargeted || previous.displayName !== model.displayName)) {
      const copying = !previous && original && peers.some(m => m.id === original.id) && sameTarget(original, model);
      if (!copying && (!previous || retargeted) || !model.displayName || peers.some(m => modelName(m) === modelName(model))) throw new Error("duplicate-model");
    }
    // A purpose-specific budget is not an override for an unrelated, unassigned profile.
    const document = { ...next, bindings: bindings.map(binding => binding.modelProfileId === model.id ? binding : { ...binding, budgets: {} }) };
    for (const purpose of AiPurposeSchema.options) resolveAiInvocation({ document, modelProfileId: model.id, purpose });
  }
  for (const row of projectOverrides) {
    if (row.modelProfileId || bindings.some(b => b.purpose === row.purpose)) resolveAiInvocation({ document: next, purpose: row.purpose, projectKey: row.projectKey });
  }
  if (next.application.routing) {
    // A feature may be routed to a different model than the old three wire-purpose bindings.
    // Validate the actual selections, including inherited models and extraction compatibility.
    for (const projectKey of [undefined, ...next.application.routing.projects.map(row => row.projectKey)]) {
      for (const task of [...aiUses, "extract"] as const) {
        if (effectiveModel(next, task, projectKey).modelProfileId) {
          resolveAiInvocation({document: next, purpose: wirePurpose(task), projectKey, task});
        }
      }
    }
  }
  return next;
}
