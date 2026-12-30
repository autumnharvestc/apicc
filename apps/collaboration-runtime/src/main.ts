import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { runtimeFromDeployment } from "./limits.js";
import type { RuntimeLimits } from './limits.js';

export function deploymentEnvironment(environment: NodeJS.ProcessEnv, container = false): RuntimeLimits & { enabled: boolean; secretFile?: string; sourceConfigFile?: string; port?: number; host?: string } {
  const settings: Record<string, string | undefined> = {};
  for (const key of ["ENABLED", "SECRET_FILE", "SOURCE_CONFIG_FILE", "HOST", "PORT", "CACHE_BYTES",
    "MAX_WIRE_BYTES", "IN_FLIGHT_BYTES", "HEADROOM_BYTES", "TOTAL_MEMORY_BYTES", "HEAP_BYTES"]) {
    const current = environment["APITERN_COLLABORATION_RUNTIME_" + key];
    const legacy = environment["APICC_COLLABORATION_RUNTIME_" + key];
    if (current !== undefined && legacy !== undefined && current !== legacy) throw new Error("RPC_CONFIGURATION_INVALID");
    settings[key] = current ?? legacy;
  }
  // Image defaults must not shadow legacy settings or turn a single override into a conflict.
  if (container) {
    settings.ENABLED ??= "true";
    settings.HOST ??= "0.0.0.0";
    settings.SECRET_FILE ??= "/run/secrets/collaboration-rpc";
    settings.HEAP_BYTES ??= "402653184";
  }
  const enabled = settings.ENABLED ?? "false";
  if (enabled !== "true" && enabled !== "false") throw new Error("RPC_CONFIGURATION_INVALID");
  if (enabled === "false") return { enabled: false };
  return { enabled: true, secretFile: settings.SECRET_FILE, sourceConfigFile: settings.SOURCE_CONFIG_FILE,
    host: settings.HOST ?? "127.0.0.1", port: Number(settings.PORT ?? "3210"),
    cacheBytes: Number(settings.CACHE_BYTES ?? "67108864"), maxWireBytes: Number(settings.MAX_WIRE_BYTES ?? "33554432"),
    ...Object.fromEntries(([
      ['inFlightBytes', 'IN_FLIGHT_BYTES'], ['headroomBytes', 'HEADROOM_BYTES'],
      ['totalMemoryBytes', 'TOTAL_MEMORY_BYTES'], ['heapBytes', 'HEAP_BYTES'],
    ] as const).filter(([, key]) => settings[key] !== undefined).map(([key, name]) => [key, Number(settings[name])])) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const runtime = await runtimeFromDeployment(deploymentEnvironment(process.env, process.argv[2] === "--container"));
    console.log(runtime.enabled ? "RPC_RUNTIME_READY" : "RPC_RUNTIME_DISABLED");
    if (runtime.enabled) {
      const shutdown = () => { void runtime.close().then(() => { process.exitCode = 0; }).catch(() => { console.error("SYNC_PROCESS_UNCOLLECTED"); process.exitCode = 1; }); };
      process.once("SIGINT", shutdown); process.once("SIGTERM", shutdown);
    }
  } catch (error) {
    const code = error instanceof Error && ["RPC_CONFIGURATION_INVALID", "RPC_SECRET_FILE_INVALID", "SYNC_HOST_CONFIG_INVALID"].includes(error.message) ? error.message : "RPC_STARTUP_FAILED";
    console.error(code); process.exitCode = 1;
  }
}
