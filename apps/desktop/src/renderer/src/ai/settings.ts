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
  const protocol: AiProtocol = template && connection?.protocols.includes(template.defaultProtocol)
    ? template.defaultProtocol : connection?.protocols[0] ?? "openai-chat-completions";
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

export function modelLabel(settings: AiSettingsView, model: AiModelProfile) {
  const connection = settings.connections.find(item => item.id === model.connectionId);
  const repeated = settings.models.some(m => m.id !== model.id && m.modelId === model.modelId && m.connectionId === model.connectionId);
  return [model.modelId, connection && connectionLabel(settings, connection), repeated && model.id.slice(-8)].filter(Boolean).join(" · ");
}
