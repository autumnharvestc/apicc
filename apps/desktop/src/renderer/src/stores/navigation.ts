import { computed, shallowReactive, nextTick, ref, watch, type ComputedRef } from "vue";
import type { ApiLocator } from "../../../shared/locations.js";
import type { SwitchView } from "../viewSwitch.js";
import type { WorkbenchPosition } from "./workbenchPosition.js";

/** A location contains identifiers and presentation state only. Live edits belong to the editor stores. */
export interface Place {
  view: SwitchView;
  title: string;
  id?: string;
  pane?: string;
  locator?: ApiLocator;
  item?: { caseId: string; scope: string };
  evidenceRow?: import("../execution/evidenceRows.js").CaseRowSelection;
  report?: string;
  debugReading?: { id:string; exchange:number; scroll:number };
  jumped?: boolean;
  node?: string | null;
  edge?: string | null;
  viewport?: { x: number; y: number; zoom: number };
  search?: string;
  workflowList?: Pick<WorkbenchPosition, "workflowSearch" | "workflowUsages" | "workflowListScroll">;
  responseId?: string;
  responseVersion?: number;
  apiSubView?: WorkbenchPosition["apiSubView"];
  section?: WorkbenchPosition["requestSection"];
  settingsSection?: string;
  run?: Pick<WorkbenchPosition, "localRecord" | "onlineRecord" | "launchTarget" | "launchSearch" | "recordQuery" | "recordFilter" | "recordKind" | "recordLocation" | "recordFrom" | "recordTo" | "recordScrollTop" | "scheduleId" | "scheduleSearch" | "scheduleFilter" | "scheduleListScroll" | "scheduleDetailScroll" | "notification">
    & Partial<Pick<WorkbenchPosition, "scheduleHistory">>;
}
export function placeKey(p: Place) {
  const api = p.locator;
  return JSON.stringify([p.view, p.pane, p.id, p.responseId, p.report, p.debugReading?.id, p.debugReading?.exchange, api && [api.collectionId,api.folderIds,api.apiId], p.item?.caseId, p.item?.scope, p.evidenceRow?.index, p.evidenceRow?.outer]);
}

export function trail(limit = 60) {
  const entries = shallowReactive<Place[]>([]);
  const index = ref(-1);
  // Keep visit identity out of the serializable place and retain it on presentation updates.
  const visits = new WeakMap<Place,symbol>();
  function anchor(at = index.value) {
    const visit = visits.get(entries[at]!);
    return () => visit ? entries.findIndex(p=>visits.get(p)===visit) : -1;
  }
  function observe(place: Place) {
    const copy = JSON.parse(JSON.stringify(place)) as Place;
    const previous = entries[index.value];
    if (previous && (placeKey(previous) === placeKey(place) ||
      previous.report && !place.report && previous.view === "wf" && place.view === "wf" && previous.id === place.id &&
      !place.jumped && previous.node === place.node)) {
      visits.set(copy, visits.get(previous)!);
      entries[index.value] = copy;
      return;
    }
    visits.set(copy,Symbol());
    entries.splice(index.value + 1, entries.length, copy);
    if (entries.length > limit) entries.shift();
    index.value = entries.length - 1;
  }
  // A confirmed directory move changes the address of a visit, not the visit itself.
  function relocateApis(destination: (path: string) => string | undefined) {
    entries.forEach((entry, at) => {
      if (entry.view !== "api" || entry.pane && entry.pane !== "responses" || !entry.id) return;
      const id = destination(entry.id);
      if (!id || id === entry.id) return;
      const updated = { ...entry, id };
      visits.set(updated, visits.get(entry)!);
      entries[at] = updated;
    });
  }
  return { entries, index, observe, anchor, relocateApis };
}

export function useNavigation(owner: ComputedRef<WorkbenchPosition>, here: ComputedRef<Place | null>,
  restore: (target: Place, valid: () => boolean) => Promise<boolean>, unavailable: (place?: Place) => void) {
  const trails = new WeakMap<WorkbenchPosition, ReturnType<typeof trail>>();
  const active = computed(() => {
    const scope = owner.value;
    if (!trails.has(scope)) trails.set(scope, trail());
    return trails.get(scope)!;
  });
  const busy = ref(false);
  let version = 0;
  function interrupt() { version++; busy.value = false; }
  watch(owner, interrupt, { flush: "sync" });
  watch([active, here], ([list, place]) => {
    if (!busy.value && place) list.observe(place);
  }, { flush: "post", immediate: true });
  async function go(index: number, destination?: Place) {
    const list = active.value, target = destination ?? list.entries[index];
    if (!target || !destination && index === list.index.value) return;
    const ticket = ++version;
    const valid = () => ticket === version && list === active.value;
    busy.value = true;
    try {
      const ok = await restore(target, valid);
      if (!valid()) return;
      if (!ok) { unavailable(target); return; }
      if (destination) list.observe(target);
      else list.index.value = index;
    } catch { if (valid()) unavailable(target); }
    finally { if (valid()) busy.value = false; }
  }
  // Resolving an API and opening one of its responses is a single visit.
  async function visit(resolve: (valid: () => boolean) => Promise<boolean>) {
    const list = active.value, ticket = ++version;
    const valid = () => ticket === version && list === active.value;
    busy.value = true;
    try {
      const ok = await resolve(valid);
      await nextTick();
      if (!valid()) return;
      if (ok && here.value) list.observe(here.value);
      else unavailable();
    } catch { if (valid()) unavailable(); }
    finally { if (valid()) busy.value = false; }
  }
  return { active, go, busy, interrupt, visit };
}

export type DraftLink = {
  key: string;
  place: Place;
  status?: string;
  blocked?: boolean;
  discard?: () => void;
  /** Read only while the single-item confirmation is open. Never copied into navigation history. */
  discardState?: () => unknown;
};
