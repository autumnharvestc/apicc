import { expect, it } from "vitest";
import { reviewSourceUnchanged } from "../../src/renderer/src/ai/reviewSource.js";
import type { WorkspaceObservationResult } from "../../src/shared/workspace-refresh.js";

const api = { workspaceId:"w", groupId:"g", projectId:"p", collectionId:"m", folderIds:["f"], apiId:"a" };
function observation(path: string[], projectId = api.projectId): WorkspaceObservationResult {
  return { root:"W", workspaceId:"w", revision:"x", changes:[{
    name:"P", project:{ workspaceId:"w", groupId:"g", projectId }, kind:"modified",
    changes:[{ asset:path[0] as "api" | "case" | "dataset", id:JSON.stringify(path), name:"Same", kind:"modified" }],
  }] };
}
it("CASE-8 blocks an external change to the exact API, its cases, or the selected dataset", () => {
  expect(reviewSourceUnchanged(api, observation(["api","m","f","a"]))).toBe(false);
  expect(reviewSourceUnchanged(api, observation(["case","m","f","a","case","base"]))).toBe(false);
  expect(reviewSourceUnchanged(api, observation(["dataset","d"]), "d")).toBe(false);
  expect(reviewSourceUnchanged(api, observation(["dataset","other"]), "d")).toBe(true);
  expect(reviewSourceUnchanged(api, observation(["api","m","f","a"], "other"))).toBe(true);
  expect(reviewSourceUnchanged(api, observation(["api","m","other","a"]))).toBe(true);
  const removed = observation(["api","m","other","a"]);
  removed.changes[0]!.kind = "removed";
  expect(reviewSourceUnchanged(api, removed)).toBe(false);
  expect(reviewSourceUnchanged(api, undefined)).toBe(false);
});
