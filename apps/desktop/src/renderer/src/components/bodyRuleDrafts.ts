import type { InjectionKey } from "vue";
import type { ApiccApi } from "../../../shared/types.js";
import { computed, ref } from "vue";
import type { ModelAsset } from "@apitern/core/schema";
import { within, type Drafts } from "./schemaTree.js";

export const bodyFilePickerKey: InjectionKey<Pick<ApiccApi, "debugPickFile">> = Symbol("request-file-picker");
export const boundFileSizeKey: InjectionKey<(path: string) => number | undefined> = Symbol("bound-file-size");
export type RuleControls = { viewModel?: (id:string, trigger:HTMLElement)=>void; readOnly?: boolean; models?: ModelAsset[]; draftScope?: string; drafts?: Drafts };
export type RuleEvents = {
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
};

type Send = <K extends keyof RuleEvents>(event: K, ...args: RuleEvents[K]) => void;

export function useRuleDrafts(props: RuleControls, emit: Send) {
  const local = ref<Drafts>({});
  const scope = computed(() => props.draftScope || "$");
  const raw = computed(() => props.draftScope && props.drafts ? props.drafts : local.value);
  const pending = (prefix: string) => Object.keys(raw.value).some(key => within(key, prefix));
  function stage(path: string, value: string, error: string | null) {
    if (props.readOnly) return;
    if (props.draftScope) emit("update:controlDraft", path, value, error);
    if (raw.value === local.value) {
      if (error === null) delete local.value[path];
      else local.value[path] = { value, error };
    }
  }
  function clear(prefix: string) {
    if (props.readOnly) return;
    if (props.draftScope) emit("clear:control-drafts", prefix);
    for (const key of Object.keys(local.value)) if (within(key, prefix)) delete local.value[key];
  }
  function move(from: string, to: string) {
    if (props.readOnly) return;
    if (props.draftScope) emit("move:control-drafts", from, to);
    for (const key of Object.keys(local.value)) if (within(key, from)) {
      local.value[to + key.slice(from.length)] = local.value[key]!;
      delete local.value[key];
    }
  }
  return { raw, scope, stage, clear, pending, forward: { "update:controlDraft": stage, "clear:control-drafts": clear, "move:control-drafts": move } };
}
