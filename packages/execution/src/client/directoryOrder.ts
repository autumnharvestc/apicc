import type { ContractProject, ContractFolder } from "@apitern/core";
import { isDefaultCollectionId } from "@apitern/core/schema";

// Presentation only. Consumers must never put the sorted arrays back into the execution snapshot.
export function displayCollections(project: ContractProject) {
  const projectDefault = (id: string) => isDefaultCollectionId(project.id, id);
  function ordered<T>(parent: string, values: T[], key: (item: T) => string): T[] {
    const order = project.directoryOrder?.[parent];
    if (!order?.length) return values;
    const positions = new Map(order.map((id, index) => [id, index]));
    const rank = (item: T) => positions.get(key(item)) ?? order.length;
    return [...values].sort((left, right) => rank(left) - rank(right));
  }
  function children(
    container: Pick<ContractFolder, "folders" | "apis" | "id">,
    path: string,
  ): Pick<ContractFolder, "folders" | "apis"> {
    return {
      folders: ordered(path, container.folders, (f) => f.id).map((folder) => ({
        ...folder,
        ...children(folder, path + "/" + folder.id),
      })),
      apis: ordered(path, container.apis, (a) => a.contract.id),
    };
  }
  return ordered(project.id, project.collections, (c) => c.id)
    .map((collection) => ({ ...collection, ...children(collection, collection.id) }))
    .sort((left, right) => Number(projectDefault(left.id)) - Number(projectDefault(right.id)));
}
