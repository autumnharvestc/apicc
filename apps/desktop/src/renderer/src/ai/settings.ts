import { deepSeekPreset } from "../../../shared/ai/desktop-provider.js";
import type { AiModelProfile, AiProtocol, AiProviderTemplate } from "@apitern/core/schema";
import type { AiSettingsView } from "../../../shared/ai/contract.js";

export type PublicConnection = AiSettingsView["connections"][number];

export const usesKey = (connection: PublicConnection) => connection.auth.kind !== "none";
export const hasCredential = (connection: PublicConnection) =>
  !usesKey(connection) || connection.credentialState === "available" || connection.credentialState === "session-only";

export function modelDefaults(connection?: PublicConnection, catalog?: readonly AiProviderTemplate[]) {
  const source = connection?.templateSource;
  const template = catalog?.find(item => item.id === source?.id && item.revision === source.revision);
  const protocol: AiProtocol = connection?.protocols[0] ?? template?.defaultProtocol ?? "openai-chat-completions";
  const endpoint = connection?.baseUrl.replace(/\/+$/, "");
  const deepSeek = protocol === "openai-chat-completions" && (endpoint === deepSeekPreset.baseUrl || endpoint === deepSeekPreset.baseUrl + "/v1");
  // Suggestions are for known endpoints only. No inference of account access or limits.
  const modelId = deepSeek ? "deepseek-flash" :
    endpoint === "https://api.openai.com/v1" && protocol !== "anthropic-messages" ? "gpt-4.1-mini" :
    endpoint === "https://api.anthropic.com/v1" && protocol === "anthropic-messages" ? "claude-haiku-5-5" : "";
  const structuredOutput: AiModelProfile["structuredOutput"] = deepSeek ? "json-object" :
    protocol === "anthropic-messages" || !modelId ? "prompt-json" : "json-schema";
  return { protocol, modelId, structuredOutput, ...(deepSeek ? { chatCompletionTokenParameter: "max_tokens" as const } : {}) };
}

export function connectionLabel(settings: AiSettingsView, connection: PublicConnection) {
  const duplicates = settings.connections.filter(c => c.id !== connection.id && c.name === connection.name);
  if (!duplicates.length) return connection.name;
  const suffix = duplicates.some(c => c.baseUrl === connection.baseUrl) ? " · " + connection.id.slice(-8) : "";
  return connection.name + " · " + connection.baseUrl + suffix;
}

export function modelDisambiguator(models: AiModelProfile[], model: AiModelProfile) {
  const peers = models.filter(row => row.id !== model.id && row.connectionId === model.connectionId &&
    row.modelId === model.modelId && (row.displayName || row.modelId) === (model.displayName || model.modelId));
  if (!peers.length) return "";
  const protocol = { "openai-chat-completions":"Chat Completions", "openai-responses":"Responses", "anthropic-messages":"Messages" }[model.protocol];
  if (!peers.some(row => row.protocol === model.protocol)) return protocol;
  const id = peers.some(row => row.id.slice(-8) === model.id.slice(-8)) ? model.id : model.id.slice(-8);
  return protocol + " · " + id;
}

export function modelLabel(settings: AiSettingsView, model: AiModelProfile) {
  const connection = settings.connections.find(item => item.id === model.connectionId);
  return [model.displayName, model.modelId, modelDisambiguator(settings.models, model), connection && connectionLabel(settings, connection)].filter(Boolean).join(" · ");
}
