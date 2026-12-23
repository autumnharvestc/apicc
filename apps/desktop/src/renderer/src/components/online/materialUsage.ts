import type { ApiRequest, ContractCollection, ContractFolder, ContractProject } from "@apicc/core";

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
