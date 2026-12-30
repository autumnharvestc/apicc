import { computed, nextTick, onBeforeUnmount, reactive, ref, watch, type ComputedRef } from "vue";
import type { ComponentAsset, ModelAsset } from "@apitern/core";
import type { ProjectAssetDrafts } from "../stores/assetDrafts.js";

export type Asset = ModelAsset | ComponentAsset;
export const identity = (item: Asset) => ("kind" in item ? item.kind : "model") + ":" + item.id;
interface Filters {
  modelQuery: string;
  componentQuery: string;
  kind: string;
  collapsed: boolean;
}
interface Visit extends Filters {
  key: string;
  list: number;
  fields: number;
}
interface BrowserState extends Filters {
  back: Visit[];
  forward: Visit[];
  last?: Visit;
}
const sessions = new WeakMap<ProjectAssetDrafts, BrowserState>();
function stateFor(drafts: ProjectAssetDrafts) {
  let state = sessions.get(drafts);
  if (!state) {
    state = reactive<BrowserState>({ modelQuery: "", componentQuery: "", kind: "", collapsed: false, back: [], forward: [] });
    sessions.set(drafts, state);
  }
  return state;
}

export function useAssetNavigation(
  drafts: ComputedRef<ProjectAssetDrafts>, models: ComputedRef<ModelAsset[]>, components: ComputedRef<ComponentAsset[]>,
  current: ComputedRef<Asset | undefined>, missing: () => void,
) {
  const state = computed(() => stateFor(drafts.value));
  const body = ref<HTMLElement>();
  const matches = (item: Asset, query: string) => item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const filteredModels = computed(() => models.value.filter(item => matches(item, state.value.modelQuery)));
  const filteredComponents = computed(() => components.value.filter(item =>
    (!state.value.kind || item.kind === state.value.kind) && matches(item, state.value.componentQuery)));
  function clearFilter() {
    if (drafts.value.activeSection === "components") {
      state.value.componentQuery = "";
      state.value.kind = "";
    } else state.value.modelQuery = "";
  }
  function panel() {
    const page = drafts.value.activeSection === "components" ? "component" : "model";
    return body.value?.querySelector<HTMLElement>(`[data-testid="asset-${page}-page"]`);
  }
  function focusEditor() {
    panel()?.querySelector<HTMLElement>(".asset-editor input:enabled, .editor-toolbar")?.focus({ preventScroll: true });
  }
  function focusList() {
    panel()?.querySelector<HTMLElement>(".asset-choice[aria-pressed=true], input[type=search]")?.focus({ preventScroll: true });
  }
  function toggleList() {
    state.value.collapsed = !state.value.collapsed;
    void nextTick(state.value.collapsed ? focusEditor : focusList);
  }
  function snapshot() {
    if (!current.value) return;
    const { modelQuery, componentQuery, kind, collapsed } = state.value;
    return {
      key: identity(current.value), modelQuery, componentQuery, kind, collapsed,
      list: panel()?.querySelector(".asset-list")?.scrollTop ?? 0,
      fields: panel()?.querySelector(".asset-fields")?.scrollTop ?? 0,
    };
  }
  function restoreScroll(visit: Visit) {
    void nextTick(() => {
      if (!current.value || identity(current.value) !== visit.key) return;
      const list = panel()?.querySelector(".asset-list"), fields = panel()?.querySelector(".asset-fields");
      if (list) list.scrollTop = visit.list;
      if (fields) fields.scrollTop = visit.fields;
    });
  }
  function navigate(key: string, direction?: "back" | "forward") {
    const item = [...models.value, ...components.value].find(item => identity(item) === key);
    const stateNow = state.value;
    if (!item) {
      if (direction) stateNow[direction].pop();
      missing();
      return;
    }
    const origin = snapshot();
    if (origin) {
      const stack = direction === "back" ? stateNow.forward : stateNow.back;
      stack.push(origin);
      if (stack.length > 60) stack.shift();
    }
    if (!direction) stateNow.forward.length = 0;
    if ("kind" in item) {
      drafts.value.activeSection = "components";
      drafts.value.selectedComponentKey = key;
    } else {
      drafts.value.activeSection = "models";
      drafts.value.selectedModelId = item.id;
    }
    const visit = direction && stateNow[direction].pop();
    if (visit) {
      const { modelQuery, componentQuery, kind, collapsed } = visit;
      Object.assign(stateNow, { modelQuery, componentQuery, kind, collapsed });
      restoreScroll(visit);
    } else {
      clearFilter();
      void nextTick(() => {
        const fields = panel()?.querySelector(".asset-fields");
        if (fields) fields.scrollTop = 0;
        panel()?.querySelector(".asset-choice[aria-pressed=true]")?.scrollIntoView?.({ block: "nearest" });
      });
    }
    void nextTick(focusEditor);
  }
  function travel(direction: "back" | "forward") {
    const target = state.value[direction].at(-1);
    if (target) navigate(target.key, direction);
  }
  function viewModel(id: string) { navigate("model:" + id); }
  function focusOther(event: KeyboardEvent) {
    event.preventDefault();
    if (state.value.collapsed) state.value.collapsed = false;
    const toList = !!(event.target as Element)?.closest(".asset-editor");
    void nextTick(toList ? focusList : focusEditor);
  }
  watch(body, element => {
    const last = state.value.last;
    if (element && last) restoreScroll(last);
  });
  onBeforeUnmount(() => { state.value.last = snapshot(); });
  return { state, body, filteredModels, filteredComponents, clearFilter, toggleList, navigate, travel, focusOther, viewModel };
}
