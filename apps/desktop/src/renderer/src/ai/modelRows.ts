import { AiConfigurationError, createInitialAiModelBudgets, resolveAiInvocation } from "@apitern/core/ai/config";
import { AiModelProfileSchema, AiPurposeSchema } from "@apitern/core/schema";
import type { AiModelProfile } from "@apitern/core";
import type { AiSettingsView, AiDirectoryModel } from "../../../shared/ai/contract.js";
import { aiPublicDocument } from "../stores/ai.js";
import { modelDefaults, type PublicConnection } from "./settings.js";
import { sameTarget } from "../../../shared/ai/modelChanges.js";

export interface ModelRow {
  model: AiModelProfile;
  touched: boolean;
  initializeReasoning: boolean;
  directory?: AiDirectoryModel;
  invalidLimit?: boolean;
  contextVersion?: number;
  outputVersion?: number;
}
export function createModel(connection?: PublicConnection, modelId?: string): AiModelProfile {
  const defaults = modelDefaults(connection);
  return { id: crypto.randomUUID(), revision: 1, connectionId: connection?.id ?? "", ...defaults, modelId: modelId ?? defaults.modelId,
    streaming: true, supportedParameters: [], capabilities: { status: "unconfirmed", source: "manual" }, budgets: {}, purposeBudgets: {} };
}
export function createModelRow(connection: PublicConnection, modelId = "", directory?: AiDirectoryModel): ModelRow {
  const model = createModel(connection, modelId);
  if (directory?.name) model.displayName = directory.name;
  if (directory) {
    model.capabilities = { status: "unconfirmed", source: "provider-directory",
      ...(directory.contextWindowTokens ? {contextWindowTokens: directory.contextWindowTokens} : {}),
      ...(directory.maxOutputTokens ? {maxOutputTokens: directory.maxOutputTokens} : {}) };
    if (directory.reasoning === true) model.supportedParameters = ["reasoning"];
  }
  return { model, touched: false, initializeReasoning: false, ...(directory ? { directory } : {}) };
}
export function changeModelId(row: ModelRow, connection: PublicConnection, modelId: string) {
  if (row.model.modelId.trim() !== modelId.trim() && row.model.modelId.trim()) {
    const { id, displayName } = row.model;
    row.model = { ...createModel(connection, modelId), id, ...(displayName && displayName !== row.directory?.name ? {displayName} : {}) };
    delete row.directory;
    delete row.invalidLimit;
    row.initializeReasoning = false;
  } else row.model.modelId = modelId;
}
export function submittedModel(row: ModelRow): AiModelProfile {
  const model = { ...row.model, modelId: row.model.modelId.trim() };
  if (model.displayName?.trim()) model.displayName = model.displayName.trim();
  else delete model.displayName;
  if (row.initializeReasoning) model.budgets = createInitialAiModelBudgets({ ...model.capabilities, outputIncludesReasoning: true });
  return model;
}
export type RowIssue = { category: "invalid" | "exists" | "duplicate"; existingId?: string; field?: string; range?: string | number };
export function validateModelRow(row: ModelRow, settings: AiSettingsView, seen: Set<string>): RowIssue | undefined {
  const draft = row.model;
  const model = submittedModel(row);
  if (!model.modelId || model.modelId.length > 256 || /[\x00-\x1f\x7f]/.test(draft.modelId)) return {category:"invalid", field:"id"};
  if ((model.displayName?.length ?? 0) > 256 || /[\x00-\x1f\x7f]/.test(draft.displayName ?? "")) return {category:"invalid",field:"name"};
  const existing = settings.models.find(m => sameTarget(m, model));
  if (existing) return {category:"exists", existingId:existing.id};
  const target = JSON.stringify([model.connectionId, model.protocol, model.modelId]);
  if (seen.has(target)) return {category:"duplicate"};
  if (row.invalidLimit) return {category:"invalid",field:"limit"};
  const parsed = AiModelProfileSchema.safeParse(model);
  if (!parsed.success) return {category:"invalid",field:String(parsed.error.issues[0]?.path.at(-1) ?? "profile")};
  if (model.protocol === "anthropic-messages" && model.structuredOutput === "json-object" ||
    model.protocol !== "openai-chat-completions" && model.chatCompletionTokenParameter) return {category:"invalid",field:"protocol"};
  // Validate the model against all existing budget families, without applying
  // purpose-specific ceilings from a different model.
  const document = aiPublicDocument(settings);
  document.models = [model]; document.bindings = []; document.projectOverrides = [];
  document.application = { ...document.application, routing: undefined };
  for (const purpose of AiPurposeSchema.options) {
    try { resolveAiInvocation({document,purpose,modelProfileId:model.id}); }
    catch (error) {
      if (error instanceof AiConfigurationError) return {category:"invalid", field:error.field, range:error.allowed};
      return {category:"invalid",field:"profile"};
    }
  }
  seen.add(target);
  return undefined;
}
