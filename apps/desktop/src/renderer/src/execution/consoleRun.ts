import type { DebugResult } from "@apitern/core";
import type { ProjectLocator } from "../../../shared/locations.js";

export const consoleRunLimit = 20;
export type ConsoleRun = Pick<DebugResult, "runId" | "startedAt" | "mode" | "console" | "consoleStatus" | "consoleOmitted"> & {
  name?: string;
  location?: string;
  agent?: boolean;
};

// Keep only the bounded, projected logs. A console must not retain request bodies
// or replay templates when the editor or a report is released.
export function consoleRun(result: DebugResult, project: ProjectLocator): ConsoleRun | undefined {
  const { source, runId, startedAt, mode, console, consoleStatus, consoleOmitted } = result;
  const owner = source.sourceKind === "asset" ? source.locator : source.sourceKind === "free" ? source.project : undefined;
  if (!owner || owner.workspaceId !== project.workspaceId || owner.groupId !== project.groupId || owner.projectId !== project.projectId) return;
  const first = result.outcomes[0];
  const name = mode === "case" ? [first?.apiName, first?.caseName].filter(Boolean).join(" · ")
    : mode === "request" ? first?.apiName : undefined;
  return { runId, startedAt, mode, name, console, consoleStatus, consoleOmitted };
}
