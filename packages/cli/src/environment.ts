import { CliInputError } from "./machineOutput.js";

type PublicSetting = "SYNC_ORIGINS" | "MCP_SERVER" | "MCP_PUBLIC_ORIGIN"
  | "AUTOMATION_GATEWAY" | "MCP_PRIVATE_ROOT" | "MCP_PORT";

/** Read operator settings without mirroring variables or remapping user-selected credential names. */
export function publicSetting(env: Record<string, string | undefined>, name: PublicSetting): string | undefined {
  const current = env["APITERN_" + name], legacy = env["APICC_" + name];
  if (current !== undefined && legacy !== undefined && current !== legacy) {
    throw new CliInputError("environment_conflict", `环境变量 APITERN_${name} 与 APICC_${name} 冲突，请核对配置。`);
  }
  return current ?? legacy;
}

export function readSyncOrigins(env: Record<string, string | undefined> = process.env): string[] {
  return (publicSetting(env, "SYNC_ORIGINS") ?? "").split(",").map(origin => origin.trim()).filter(Boolean);
}
