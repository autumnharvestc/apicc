import type { ApiLocator } from "../../../shared/locations.js";
import type { WorkspaceObservationResult } from "../../../shared/workspace-refresh.js";

// Compare stable asset identities, never display names. Workspace observation
// does not apply the external changes or overwrite an editor's unsaved work.
export function reviewSourceUnchanged(locator: ApiLocator, observation?: WorkspaceObservationResult, datasetId?: string): boolean {
  if (!observation || observation.workspaceId !== locator.workspaceId) return false;
  const source = [locator.collectionId, ...locator.folderIds, locator.apiId];
  return !observation.changes.some(({ project, kind, changes }) => {
    if (!project) return true;
    if (project.workspaceId !== locator.workspaceId || project.groupId !== locator.groupId ||
      project.projectId !== locator.projectId) return false;
    if (kind !== "modified") return true;
    return changes.some(({ asset, id }) => {
      if (asset === "api") return id === JSON.stringify(["api", ...source]);
      if (asset === "case") return id.startsWith(JSON.stringify(["case", ...source]).slice(0, -1) + ",");
      if (asset === "dataset") return !!datasetId && id === JSON.stringify(["dataset", datasetId]);
      if (asset === "module") return id === JSON.stringify(["module", locator.collectionId]);
      if (asset === "folder") return locator.folderIds.some((_, index) =>
        id === JSON.stringify(["folder", ...source.slice(0, index + 2)]));
      return asset === "model" || asset === "component";
    });
  });
}
