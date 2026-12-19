type OrgPosition = { group: string | null; search: string; y: number; expanded?: string; focus?: string };
let orgLocations = new WeakMap<object, Map<string, OrgPosition>>();
export function useOrgLocations(owner: object) {
  const cache = orgLocations.get(owner) ?? new Map<string, OrgPosition>();
  orgLocations.set(owner, cache);
  return cache;
}
export function resetOrgLocations() {
  orgLocations = new WeakMap();
}
