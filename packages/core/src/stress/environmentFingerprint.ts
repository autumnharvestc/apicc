import { createHash } from "node:crypto";
import { canonicalJson, type ProjectSnapshot } from "../assets/snapshot.js";
import { environmentLayers } from "../domain/envChain.js";
import { getEffectiveCaseRequest } from "../request/effective.js";
import type { CompiledStressPlan } from "./execution.js";

/** One digest of the frozen definitions. Never resolve credentials or emit individual variable hashes. */
export function stressEnvironmentFingerprint({ project }: ProjectSnapshot, compiled: CompiledStressPlan): string {
  const { environmentId } = compiled.plan;
  const environment = environmentId === undefined ? undefined : project.environments.find(item => item.id === environmentId);
  if (environmentId !== undefined && !environment) throw new Error("Missing stress environment in project snapshot");

  // Case overrides can supply a base URL even without an environment. Include lifecycle and nested workflows.
  const collections = new Set<string>();
  const requests = new Map<string, unknown>();
  for (const target of compiled.targets) {
    for (const { collectionId, apiId, testCase, asset } of target.requests) {
      collections.add(collectionId);
      const request = getEffectiveCaseRequest(asset, testCase);
      const key = JSON.stringify([collectionId, apiId, testCase.id, testCase.scope]);
      requests.set(key, { baseUrl: request.baseUrl, parameters: testCase.parameters });
    }
  }
  const definition = {
    version: 1, projectId: project.id, variables: project.variables, globals: project.globals,
    layers: environment ? environmentLayers(environment, project) : [],
    collections: Object.fromEntries(project.collections.filter(item => collections.has(item.id)).map(item => [item.id, item.variables])),
    requests: Object.fromEntries(requests),
  };
  return createHash("sha256").update(canonicalJson(definition)).digest("hex");
}
