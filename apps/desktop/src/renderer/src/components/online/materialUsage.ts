import type { ApiRequest, ContractCollection, ContractFolder, ContractProject } from "@apitern/core";
import { ProjectRelativePathSchema } from "@apitern/execution/contract";

/** Direct dependencies in the loaded definition only. Do not expand templates with private variables. */
export function attachmentUsage(project: ContractProject | null) {
  const paths = new Map<string, Set<string>>();
  const unresolved = new Set<string>();
  function include(path: string, name: string) {
    if (path.includes("{{") || !ProjectRelativePathSchema.safeParse(path).success) { unresolved.add(name); return; }
    const entries = paths.get(path) ?? new Set<string>();
    entries.add(name);
    paths.set(path, entries);
  }
  function inspect(request: ApiRequest, name: string) {
    if (request.protocol !== "http") return;
    const body = request.body;
    const files = body.kind === "binary" ? [body.file] : body.kind === "multipart"
      ? body.entries.flatMap(entry => entry.enabled && entry.kind === "file" ? [entry.file] : []) : [];
    for (const file of files) if (file.sampleBytes == null) include(file.path, name);
  }
  function visit(container: ContractCollection | ContractFolder, prefix: string) {
    const path = prefix + container.name + " / ";
    for (const api of container.apis) {
      const name = path + api.contract.metadata.name;
      inspect(api.contract.request, name);
      for (const item of api.cases) {
        const label = name + " / " + item.name;
        inspect(item.requestOverride ?? api.contract.request, label);
        if (item.dataDriver && !("kind" in item.dataDriver)) include(item.dataDriver.sourcePath, label);
      }
    }
    for (const folder of container.folders) visit(folder, path);
  }
  for (const collection of project?.collections ?? []) visit(collection, "");
  return { paths, unresolved };
}

export function credentialUsage(project: ContractProject | null, refId: string) {
  if (!project) return [];
  const result: string[] = [];
  const matches = (auth: ApiRequest["auth"] | undefined) => {
    if (!auth) return false;
    return auth.kind === "bearer" ? auth.token.id === refId
      : auth.kind === "basic" ? auth.password.id === refId
      : auth.kind === "apikey" && auth.value.id === refId;
  };
  function visit(container: ContractCollection | ContractFolder, prefix: string) {
    const path = prefix + container.name;
    if (matches(container.settings?.auth)) result.push(path);
    for (const api of container.apis) {
      const name = path + " / " + api.contract.metadata.name;
      if (matches(api.contract.request.auth)) result.push(name);
      for (const item of api.cases) if (matches(item.requestOverride?.auth)) result.push(name + " / " + item.name);
    }
    for (const folder of container.folders) visit(folder, path + " / ");
  }
  for (const collection of project.collections) visit(collection, "");
  for (const item of project.components) if (item.kind === "auth" && matches(item.definition)) result.push(item.name);
  return result;
}
