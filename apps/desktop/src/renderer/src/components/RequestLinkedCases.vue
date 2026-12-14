<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Modal as AModal, Select as ASelect } from "ant-design-vue";
import type { ApiAsset, ApiRequest, ApiTestCase } from "@apicc/core";
import type { useEditorStore } from "../stores/editor.js";
import type { useCasesStore } from "../stores/cases.js";
import { isPersistedCase, type RequestTabDebugState, type useDebugStore } from "../stores/debug.js";
import { caseUnit } from "../stores/editorDiskRefresh.js";
import { jsonCopy, sameDiskValue } from "../stores/diskDrafts.js";
import type { DebugEnvironmentSelection } from "../debugEnvironment.js";

const props = defineProps<{
  title: string;
  editor: ReturnType<typeof useEditorStore>;
  debug: ReturnType<typeof useDebugStore>;
  cases?: ReturnType<typeof useCasesStore>;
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
    current: "当前请求", saved: "已保存的用例请求", changed: "差异", same: "两个请求相同",
    load: "载入请求", replace: "覆盖并载入", keep: "保留当前请求",
    scope: "仅载入请求模板，不载入用例参数、操作或断言。载入后不会自动保存或发送。",
    dirty: "当前请求有未保存的修改，载入将覆盖这些修改。",
    restore: "载入将清除从调试历史恢复的参数和字段状态。",
    unsaved: "此用例尚未保存。请先在「测试」中保存用例。",
    conflict: "请先核对接口和用例的磁盘版本。", readOnly: "当前工作区只读，无法载入请求。",
    savedOnly: "运行使用已保存的用例，当前请求草稿会保留。",
  },
  en: {
    current: "Current request", saved: "Saved case request", changed: "Differences", same: "The requests are identical",
    load: "Load request", replace: "Replace and load", keep: "Keep current request",
    scope: "Only the request template will load. Case parameters, operations and assertions stay with the case. Nothing will be saved or sent.",
    dirty: "Loading will overwrite unsaved changes to the current request.",
    restore: "Loading will clear parameters and field states restored from debug history.",
    unsaved: "This case has unsaved changes. Save it in Tests first.",
    conflict: "Check the API and case versions on disk first.", readOnly: "This workspace is read-only. Loading is unavailable.",
    savedOnly: "Running uses the saved case and keeps the current request draft.",
  },
} });

const session = computed(() => props.editor.activeKey ? props.editor.sessions[props.editor.activeKey] : undefined);
const saved = computed(() => session.value ? JSON.parse(session.value.snapshot) as ApiAsset : undefined);
const items = computed(() => session.value?.api.cases ?? []);
const valueOf = (item: ApiTestCase) => JSON.stringify([item.id, item.scope]);
const options = computed(() => items.value.map(item => ({
  value: valueOf(item), label: `${item.name} · ${item.scope === "base" ? t("testWorkbench.baseCase") : item.scope}`,
})));
const selected = computed(() => {
  const target = props.tabState ? props.tabState.selectedCase : props.debug.selectedCase;
  return items.value.find(item => item.id === target?.caseId && item.scope === target.scope) ?? items.value[0];
});
const identity = computed(() => selected.value && ({ caseId: selected.value.id, scope: selected.value.scope }));
function select(value: string) {
  const item = items.value.find(entry => valueOf(entry) === value);
  if (!item) return;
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
  if (props.cases?.diskDraftUnits(props.editor.activeKey!, owner.generation).includes(caseUnit(target))) return t("testWorkbench.fixValidation");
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
const dirty = computed(() => !sameDiskValue(current.value, saved.value?.contract.request));
const restored = computed(() => {
  const owner = session.value;
  if (!owner || !props.editor.activeKey) return null;
  const state = props.tabState ?? props.debug.restoreForSession(props.editor.activeKey, owner.generation);
  return state && (state.fields.length || Object.keys(state.parameters).length || state.parentHistoryId)
    ? { fields: state.fields, parameters: state.parameters, parentHistoryId: state.parentHistoryId } : null;
});
function endpoint(request: ApiRequest) {
  const method = "method" in request ? request.method : "";
  return [t(`protocol.${request.protocol}`), method, request.baseUrl, request.path].filter(Boolean).join(" ");
}
const differences = computed(() => {
  const left = current.value, right = source.value;
  if (!left || !right) return [];
  const labels = {
    protocol: "requestWorkbench.protocol", method: "editor.method", baseUrl: "editor.baseUrl", path: "editor.path",
    pathParams: "contract.location.path", query: "contract.location.query", headers: "editor.headers",
    cookies: "contract.location.cookie", auth: "editor.auth", body: "editor.body", message: "protocol.message",
    envelope: "protocol.envelope", soapAction: "protocol.soapAction",
  };
  return Object.entries(labels).filter(([key]) => !sameDiskValue(Reflect.get(left, key), Reflect.get(right, key)))
    .map(([, label]) => t(label));
});
const canLoad = computed(() => !blocked.value && !busy.value && !props.editor.readOnly && differences.value.length > 0);
const confirming = ref(false);
const keepButton = ref<{ focus(): void }>();
const loadButton = ref<{ focus(): void }>();
watch([current, selected, source, restored, canLoad, () => session.value?.sourceApiRevision, () => session.value?.generation],
  () => { confirming.value = false; }, { deep: true, flush: "sync" });
function confirmLoad(value: boolean) {
  confirming.value = value && canLoad.value;
  void nextTick(() => (confirming.value ? keepButton : loadButton).value?.focus());
}
function load() {
  const owner = session.value, request = source.value;
  if (!confirming.value || !canLoad.value || !owner || !request) return;
  if (restored.value) {
    // 通过调试 store 同时清掉历史参数、字段和父记录，避免旧值混入新模板。
    const state = props.tabState;
    const adopted = state?.projectEnvironmentAdopted;
    const environmentId = state ? state.selectedEnvironmentId : owner.envs.find(env => env.name === props.debug.selectedEnvName)?.id;
    if (!props.debug.applyRestore({ mode: "request", locator: owner.locator, request, fields: [], parameters: {},
      settings: (state ?? props.debug).settings, ...(environmentId ? { environmentId } : {}) }, true, props.editor)) return;
    if (state) state.projectEnvironmentAdopted = adopted;
  } else owner.api.contract.request = jsonCopy(request);
  emit("close", true);
}
function run() {
  if (!identity.value || blocked.value || runIssue.value || confirming.value) return;
  const showResponse = props.captureResponseExpansion?.();
  void props.debug.runCase(props.editor, identity.value, undefined, props.projectEnvironmentId);
  if (busy.value) {
    showResponse?.();
    emit("close", false);
  }
}
</script>

<template>
  <a-modal open :title="title" :footer="null" :width="560" :mask-closable="false" @cancel="emit('close', false)">
    <div class="linked-cases">
      <a-select v-if="selected" data-testid="debug-case-select" :aria-label="t('requestWorkbench.case')" :options="options"
        :value="valueOf(selected)" show-search option-filter-prop="label" @update:value="value => select(value as string)" />
      <p v-if="blocked" role="status" class="notice" data-testid="linked-case-blocked">{{ blocked }}</p>
      <section v-else-if="selected && current && source" data-testid="linked-case-preview">
        <div class="facts">
          <span>{{ selected.requestOverride ? t("debugLoop.requestOverride") : t("debugLoop.inheritRequest") }}</span>
          <span>{{ t("testWorkbench.assertionCount", { count: selected.assertions.length }) }}</span>
          <span>{{ t("testWorkbench.runEnvironment") }} · {{ environmentName || (environment?.value ? t("environmentShortcut.unavailable") : t("editor.noEnv")) }}</span>
        </div>
        <dl>
          <dt>{{ text("current") }}</dt><dd>{{ endpoint(current) }}</dd>
          <dt>{{ text("saved") }}</dt><dd>{{ endpoint(source) }}</dd>
          <dt>{{ text("changed") }}</dt><dd>{{ differences.join(" · ") || text("same") }}</dd>
        </dl>
        <div v-if="confirming" class="notice" role="alert" data-testid="linked-case-warning">
          <p v-if="dirty">{{ text("dirty") }}</p>
          <p v-if="restored">{{ text("restore") }}</p>
          <p>{{ text("scope") }}</p>
        </div>
        <template v-else>
          <p v-if="runIssue" class="notice" role="status">{{ runIssue }}</p>
          <p v-else-if="dirty">{{ text("savedOnly") }}</p>
          <p v-if="editor.readOnly">{{ text("readOnly") }}</p>
        </template>
      </section>
      <div v-if="confirming" class="actions">
        <a-button ref="keepButton" data-testid="linked-case-cancel" @click="confirmLoad(false)">{{ text("keep") }}</a-button>
        <a-button type="primary" :danger="dirty" data-testid="linked-case-confirm" :disabled="!canLoad" @click="load">{{ text("replace") }}</a-button>
      </div>
      <div v-else class="actions">
        <a-button data-testid="linked-cases-close" @click="emit('close', false)">{{ t("common.close") }}</a-button>
        <template v-if="selected">
          <a-button ref="loadButton" data-testid="linked-case-load" :disabled="!canLoad" @click="confirmLoad(true)">{{ text("load") }}</a-button>
          <a-button type="primary" data-testid="linked-case-run" :disabled="!!blocked || !!runIssue" @click="run">{{ t("onlineExecution.runCase") }}</a-button>
        </template>
      </div>
    </div>
  </a-modal>
</template>

<style scoped>
.linked-cases, .linked-cases section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; overflow-wrap: anywhere; }
.linked-cases { max-height: 65vh; overflow-y: auto; padding: 3px; color: var(--text); }
.linked-cases p, .linked-cases dd { margin: 0; }
.facts, .actions { display: flex; align-items: center; gap: 6px 12px; flex-wrap: wrap; }
.facts { color: var(--text-secondary); font-size: 12px; }
dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 12px; margin: 0; padding: 12px; border-radius: var(--radius-md); background: var(--subtle); }
dt { color: var(--text-muted); }
dd:not(:last-child) { font-family: var(--font-mono); font-size: 13px; }
.notice { padding: 8px 12px; border-radius: var(--radius-sm); color: var(--warn); background: var(--warn-weak); }
.actions { justify-content: flex-end; }
@media (max-width: 480px) { dl { grid-template-columns: minmax(0, 1fr); } }
</style>
