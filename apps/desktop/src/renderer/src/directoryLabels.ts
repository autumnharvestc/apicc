// Only mark a default module's descendants when their unqualified path is ambiguous.
export function directoryModuleLabel(
  name: string, isDefault: boolean, names: readonly string[], markDefault?: (name: string) => string,
) {
  if (!isDefault || !markDefault) return name;
  const normalized = name.trim().normalize("NFC");
  return names.filter(other => other.trim().normalize("NFC") === normalized).length > 1 ? markDefault(name) : name;
}

// Keep identifiers out of the UI. Assign numbers by stable path so sorting never swaps two targets.
export function distinguishDestinations<T extends { label: string }>(options: T[], path: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of options) {
    const key = item.label.trim().normalize("NFC");
    const rows = groups.get(key);
    if (rows) rows.push(item);
    else groups.set(key, [item]);
  }
  for (const [name, rows] of groups) {
    if (rows.length < 2) continue;
    rows.sort((left, right) => path(left).localeCompare(path(right), "en"));
    let index = 1;
    for (const item of rows) {
      while (groups.has(name + " · " + index)) index++;
      item.label = name + " · " + index++;
    }
  }
  return options;
}

export function destinationPath(target: { collectionId: string; folderIds?: readonly string[] } | { expectedCollectionId: string | null }) {
  return "collectionId" in target ? [target.collectionId, ...(target.folderIds ?? [])].join("/") : target.expectedCollectionId ?? "";
}
