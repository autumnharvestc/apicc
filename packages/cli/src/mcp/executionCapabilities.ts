import type { MemberExecutionClient, MemberExecutionContext, OnlineJob } from "@apitern/execution/client";
import type { McpSource, McpRun, McpReport, McpProjectRead } from "./source.js";

interface OnlineCapability {
  kind: "online";
  readonly copySourceProjectId?: string;
  team?(projectId:string): ReturnType<typeof import("../automation/teamClients.js").teamClients>;
  generation: string;
  projectRequest?(projectId:string, signal:AbortSignal):ReturnType<typeof import("@apitern/execution/client").createMemberExecutionRequest>;
  authenticate(signal: AbortSignal): Promise<void>;
  isInvalid(): boolean;
  contextFor(projectId: string): MemberExecutionContext;
  member: MemberExecutionClient;
  rememberAgentJob(projectId: string, job: OnlineJob): string;
}
/** Host-private, limited to one collection operation. No material handles or authority leave the host. */
export interface LocalCollectionSnapshot {
  readonly project: McpProjectRead;
  assertActive(signal: AbortSignal): void;
  verify(signal: AbortSignal): Promise<void>;
}
interface LocalCapability {
  kind: "local";
  root: string;
  authenticate(signal: AbortSignal): Promise<void>;
  isInvalid(): boolean;
  collection?: {
    available(): boolean;
    open(expected: McpProjectRead, signal: AbortSignal): Promise<LocalCollectionSnapshot>;
  };
}
export type McpExecutionCapability = OnlineCapability | LocalCapability;
const capabilities = new WeakMap<McpSource, McpExecutionCapability>();
export interface OwnedRunReader {
  revision(): number;
  list(projectId: string, preferenceKey?: string): McpRun[];
  get(runId: string, preferenceKey?: string): McpRun | undefined;
  report(runId: string, project: McpProjectRead, signal: AbortSignal): Promise<McpReport>;
}
const readers = new WeakMap<McpSource, Set<OwnedRunReader>>();
export function registerOwnedRunReader(source: McpSource, reader: OwnedRunReader): () => void {
  const owned = readers.get(source) ?? new Set<OwnedRunReader>();
  readers.set(source, owned); owned.add(reader);
  return () => { owned.delete(reader); };
}
export function ownedRunReadersFor(source: McpSource): readonly OwnedRunReader[] { return [...(readers.get(source) ?? [])]; }

// Trusted Node wiring only: never a source DTO, tool parameter or tool result.
export function registerExecutionCapability(source: McpSource, capability: McpExecutionCapability): void {
  capabilities.set(source, capability);
}
export function executionCapabilityFor(source: McpSource): McpExecutionCapability {
  const capability = capabilities.get(source);
  if (!capability) throw new Error("mcp-execution-source-unavailable");
  return capability;
}
