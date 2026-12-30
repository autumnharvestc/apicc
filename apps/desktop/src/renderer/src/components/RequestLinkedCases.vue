<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import LinkedCaseDialog from "./LinkedCaseDialog.vue";
import type { ApiAsset, ApiTestCase } from "@apitern/core";
import type { useEditorStore } from "../stores/editor.js";
import type { useCasesStore } from "../stores/cases.js";
import { isPersistedCase, type RequestTabDebugState, type useDebugStore } from "../stores/debug.js";
import { caseUnit } from "../stores/editorDiskRefresh.js";
import { jsonCopy, sameDiskValue } from "../stores/diskDrafts.js";
import type { DebugEnvironmentSelection } from "../debugEnvironment.js";
import { hasInactiveProtocolEdits, type AssetControlDraft } from "../stores/assetDrafts.js";
import { hasAlternateBody, requestRevision } from "../lib/requestBody.js";

const props = defineProps<{
  title: string;
  editor: ReturnType<typeof useEditorStore>;
  debug: ReturnType<typeof useDebugStore>;
  cases?: ReturnType<typeof useCasesStore>;
  controls?: Record<string, AssetControlDraft>;
  tabState: RequestTabDebugState | null;
  environment: DebugEnvironmentSelection | null;
  projectEnvironmentId?: string | null;
  refreshingDisk?: boolean;
  captureResponseExpansion?: () => (() => void);
}>();
const emit = defineEmits<{ close: [loaded: boolean] }>();
const { t } = useI18n({ useScope: "global" });
const { t: text } = useI18n({ useScope: "local", messages: {
  "zh-CN": {
    unsaved: "此用例尚未保存。请先在「测试」中保存用例。",
    conflict: "请先核对接口和用例的磁盘版本。",
  },
  en: {
    unsaved: "This case has unsaved changes. Save it in Tests first.",
    conflict: "Check the API and case versions on disk first.",
  },
} });

const session = computed(() => props.editor.activeKey ? props.editor.sessions[props.editor.activeKey] : undefined);
const saved = computed(() => session.value ? JSON.parse(session.value.snapshot) as ApiAsset : undefined);
const items = computed(() => session.value?.api.cases ?? []);
const selected = computed(() => {
  const target = props.tabState ? props.tabState.selectedCase : props.debug.selectedCase;
  return items.value.find(item => item.id === target?.caseId && item.scope === target.scope) ?? items.value[0];
});
const identity = computed(() => selected.value && ({ caseId: selected.value.id, scope: selected.value.scope }));
function select(item: ApiTestCase) {
  const target = { caseId: item.id, scope: item.scope };
  if (props.tabState) props.tabState.selectedCase = target;
  else props.debug.selectCase(target);
  props.cases?.select(item.id, item.scope);
}

const busy = computed(() => {
  const state = props.tabState ?? props.debug;
  return state.starting || state.sending;
});
const blocked = computed(() => {
  const owner = session.value, target = identity.value;
  if (!owner || !target) return t("testPresentation.noCases");
  if (props.refreshingDisk || owner.diskConflicts?.asset || owner.diskConflicts?.request || owner.diskConflicts?.[caseUnit(target)]) {
    return text("conflict");
  }
  if (props.cases?.diskDraftUnits(props.editor.activeKey!, owner.generation).includes(caseUnit(target))
    || props.cases?.hasUnresolvedRestoreInput?.(props.editor.activeKey!, owner.generation,target)) return t("testWorkbench.fixValidation");
  if (!isPersistedCase(owner, target)) return text("unsaved");
  return "";
});
const environmentName = computed(() => props.environment?.options.find(entry => entry.key === props.environment?.value)?.name);
const runIssue = computed(() => {
  if (busy.value) return t("testWorkbench.otherRun");
  if (props.environment?.value && !environmentName.value) return t("environmentShortcut.unavailable");
  if (!props.environment?.value && selected.value?.scope !== "base") return t("testWorkbench.scopeUnavailable");
  return "";
});

const current = computed(() => session.value?.api.contract.request);
// 继承时直接运行的是落盘的接口请求，不能把正在编辑的请求草稿当成默认值。
const source = computed(() => selected.value?.requestOverride ?? saved.value?.contract.request);
const replacing = computed(() => {
  const raw = Object.entries(props.controls ?? {}).filter(([path]) => path === "contract.request" || path.startsWith("contract.request."));
  const inactive = session.value?.protocolDrafts;
  return raw.length || hasAlternateBody(current.value) || inactive && hasInactiveProtocolEdits(inactive)
    ? JSON.stringify([raw, requestRevision(current.value), inactive]) : undefined;
});
const dirty = computed(() => !!replacing.value || !sameDiskValue(current.value, saved.value?.contract.request));
const restored = computed(() => {
  const owner = session.value;
  if (!owner || !props.editor.activeKey) return null;
  const state = props.tabState ?? props.debug.restoreForSession(props.editor.activeKey, owner.generation);
  return state && (state.fields.length || Object.keys(state.parameters).length || state.parentHistoryId)
    ? { fields: state.fields, parameters: state.parameters, parentHistoryId: state.parentHistoryId } : null;
});
function load() {
  const owner = session.value, request = source.value;
  if (!owner || !request || blocked.value || busy.value || props.editor.readOnly) return;
  if (restored.value) {
    // 通过调试 store 同时清掉历史参数、字段和父记录，避免旧值混入新模板。
    const state = props.tabState;
    const adopted = state?.projectEnvironmentAdopted;
    const environmentId = state ? state.selectedEnvironmentId : owner.envs.find(env => env.name === props.debug.selectedEnvName)?.id;
    if (!props.debug.applyRestore({ mode: "request", locator: owner.locator, request, fields: [], parameters: {},
      settings: (state ?? props.debug).settings, ...(environmentId ? { environmentId } : {}) }, true, props.editor)) return;
    if (state) state.projectEnvironmentAdopted = adopted;
  } else owner.api.contract.request = jsonCopy(request);
  owner.protocolDrafts = {};
  emit("close", true);
}
function run() {
  if (!identity.value || blocked.value || runIssue.value) return;
  const showResponse = props.captureResponseExpansion?.();
  void props.debug.runCase(props.editor, identity.value, undefined, props.projectEnvironmentId);
  if (busy.value) {
    showResponse?.();
    emit("close", false);
  }
}
</script>

<template>
  <LinkedCaseDialog :title="title" :items="items" :selected="selected" :current="current" :source="source"
    :dirty="dirty" :replacing-inputs="replacing" :restored="restored" :blocked="blocked" :read-only="editor.readOnly" :busy="busy"
    :environment-name="environmentName || (environment?.value ? t('environmentShortcut.unavailable') : undefined)"
    :run-issue="runIssue" :revision="session?.sourceApiRevision" :generation="session?.generation"
    @select="select" @load="load" @run="run" @close="emit('close', false)" />
</template>
