import type { AiConnection } from "@apitern/core";

// Only advertise adapters for which the host knows the directory contract.
export const supportsModelDiscovery = (connection: Pick<AiConnection, "protocols">) =>
  connection.protocols[0] === "openai-chat-completions" || connection.protocols[0] === "openai-responses";
