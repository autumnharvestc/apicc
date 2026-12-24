import type { AiSourceBinding, PluginRegistry, ProjectSnapshot, AiReadableReport } from "@apicc/core";
import { createLocalSource } from "./localSource.js";
import { createOnlineSource } from "./onlineSource.js";
import type { McpProfileDeps } from "./profiles.js";

export interface McpPage { limit?: number; cursor?: string }
export interface McpReportDiagnostic { code: "unreadable" | "unattributable" | "over-budget"; count: number; scope: "source" | "project" }
export interface McpPageResult<T> { items: T[]; nextCursor?: string; diagnostics?: McpReportDiagnostic[] }
export interface McpProjectRead { snapshot: ProjectSnapshot; binding: AiSourceBinding; revision: string; preferenceKey: string; workspaceId: string; groupId: string; projectId: string }
export interface McpProjectRef { projectId: string; name: string; workspaceId: string; groupId: string }
export interface McpRun { retentionUntil?: string; reportId?: string; location?: import("@apicc/execution/client").ExecutionLocation; runId: string; projectId: string; state: string; reportState?: string; view?: 'active-status'; startedAt?: string | number; finishedAt?: string | number; definitionRevision?: string }
export interface McpReportSelection { bodySelection?: readonly string[] }
export interface McpRunFailure { reasonCode: string; executionFact: "not-started" | "uncertain" }
export type McpReport = { reportId: string; revision: string; project: McpProjectRead } &
  ({ report: AiReadableReport; failure?: never; retained?: never }
    | { failure: McpRunFailure; report?: never; retained?: never }
    | { retained: import("./reportSections.js").RetainedReport; report?: never; failure?: never });
export interface McpSource {
  /** Trusted host use only. Never registered as an MCP operation. */
  aiPolicy?(projectId: string): import("@apicc/execution/client").AiPolicyResolver;
  readonly identity: Readonly<{ kind: "local" | "online"; bindingId: string; rootIdentity?: string; serverIdentity?: string; memberIdentity?: string }>;
  agents?(projectId:string,signal:AbortSignal):Promise<import("@apicc/execution/contract").ProjectExecutionAgents>;
  projects(signal: AbortSignal): Promise<McpProjectRef[]>;
  readProject(projectId: string, signal: AbortSignal, groupId?: string): Promise<McpProjectRead>;
  listRuns(projectId: string, page: McpPage, signal: AbortSignal): Promise<McpPageResult<McpRun>>;
  getRun(runId: string, signal: AbortSignal, projectId?: string): Promise<McpRun>;
  getReport(runId: string, selection: McpReportSelection, signal: AbortSignal, projectId?: string): Promise<McpReport>;
  close(): Promise<void>;
}
export type McpSourceOptions = McpProfileDeps & { registry?: PluginRegistry; privateRoot?: string } & ({ workspace: string; onlineProfile?: never } | { workspace?: never; onlineProfile: string });
export async function createMcpSource(options: McpSourceOptions): Promise<McpSource> {
  if (Number(Boolean(options.workspace)) + Number(Boolean(options.onlineProfile)) !== 1) throw new Error("workspace 与 onlineProfile 互斥，必须选择 exactly one source");
  if (options.workspace) return createLocalSource(options.workspace, options.registry, options.privateRoot);
  return createOnlineSource(options.onlineProfile!, options);
}
