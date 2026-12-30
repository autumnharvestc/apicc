/** Only these exact, root-relative names identify a workspace. Never infer by suffix. */
export const WORKSPACE_FILE_PATHS = Object.freeze(["apitern.workspace.yaml", "apicc.workspace.yaml"] as const);
type WorkspaceFilePath = typeof WORKSPACE_FILE_PATHS[number];

export const WORKSPACE_FILE_CONFLICT = `工作区根配置冲突：${WORKSPACE_FILE_PATHS.join(" 和 ")}。请备份并只保留一份配置。`;
export class WorkspaceFileConflictError extends Error {
  constructor() { super(WORKSPACE_FILE_CONFLICT); }
}

export function isWorkspaceFilePath(path: string): path is WorkspaceFilePath {
  return WORKSPACE_FILE_PATHS.some(name => name === path);
}

/** Resolve one inventory at a time. A source and a destination may use different names. */
export function selectWorkspaceFile(paths: Iterable<string>): WorkspaceFilePath | undefined {
  let selected: WorkspaceFilePath | undefined;
  for (const path of paths) {
    if (!isWorkspaceFilePath(path)) continue;
    if (selected) throw new WorkspaceFileConflictError();
    selected = path;
  }
  return selected;
}
