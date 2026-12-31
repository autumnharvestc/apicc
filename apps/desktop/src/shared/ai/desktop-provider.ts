import type { AiProviderTemplate } from "@apitern/core/schema";

export const deepSeekPreset: AiProviderTemplate = {
  id: "deepseek", name: "DeepSeek", formatVersion: 1, revision: 1, baseUrl: "https://api.deepseek.com",
  protocols: ["openai-chat-completions"], defaultProtocol: "openai-chat-completions",
  auth: { kind: "bearer" }, headers: {}, modelDiscovery: true,
};
