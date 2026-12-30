<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Modal as AModal, Select as ASelect } from "ant-design-vue";
import type { ApiRequest, ApiTestCase, HttpRequest, SoapRequest, WebSocketRequest } from "@apitern/core";
import { sameDiskValue } from "../stores/diskDrafts.js";

const props = defineProps<{
  title: string;
  items: ApiTestCase[];
  selected?: ApiTestCase;
  current?: ApiRequest;
  source?: ApiRequest;
  dirty: boolean;
  replacingInputs?: string;
  restored?: unknown;
  blocked: string;
  loadIssue?: string;
  readOnly: boolean;
  busy: boolean;
  environmentName?: string;
  runIssue?: string;
  revision?: string | number;
  generation?: number;
}>();
const emit = defineEmits<{ close: []; select: [item: ApiTestCase]; load: []; run: [] }>();
const { t } = useI18n({ useScope: "global" });
const { t: text } = useI18n({ useScope: "local", messages: {
  "zh-CN": {
    prefix: "路径前缀", appendQuery: "查询参数追加规则",
    current: "当前请求", saved: "已保存的用例请求", changed: "差异", same: "两个请求相同",
    load: "载入请求", replace: "覆盖并载入", keep: "保留当前请求",
    scope: "仅载入请求模板，不载入用例参数、操作或断言。载入后不会自动保存或发送。",
    dirty: "当前请求有未保存的修改，载入将覆盖这些修改。",
    inputs: "当前请求的控件原文和其他正文、协议草稿也会被清除。",
    restore: "载入将清除从调试历史恢复的参数和字段状态。",
    temporary: "载入将清除当前页签的临时参数。",
    readOnly: "当前工作区只读，无法载入请求。",
    savedOnly: "运行使用已保存的用例，当前请求草稿会保留。",
  },
  en: {
    prefix: "Path prefix", appendQuery: "Query append rules",
    current: "Current request", saved: "Saved case request", changed: "Differences", same: "The requests are identical",
    load: "Load request", replace: "Replace and load", keep: "Keep current request",
    scope: "Only the request template will load. Case parameters, operations and assertions stay with the case. Nothing will be saved or sent.",
    dirty: "Loading will overwrite unsaved changes to the current request.",
    inputs: "This also clears raw field edits and alternate body and protocol drafts for this request.",
    restore: "Loading will clear parameters and field states restored from debug history.",
    temporary: "Loading will clear temporary parameters in this tab.",
    readOnly: "This workspace is read-only. Loading is unavailable.",
    savedOnly: "Running uses the saved case and keeps the current request draft.",
  },
} });


const valueOf = (item: ApiTestCase) => JSON.stringify([item.id, item.scope]);
const options = computed(() => props.items.map(item => ({
  value: valueOf(item), label: `${item.name} · ${item.scope === "base" ? t("testWorkbench.baseCase") : item.scope}`,
})));
function select(value: string) {
  const item = props.items.find(entry => valueOf(entry) === value);
  if (item) emit("select", item);
}
function endpoint(request: ApiRequest) {
  const method = "method" in request ? request.method : "";
  const named=request.protocol==="http"&&request.enterprise;
  return [named?named.id+" · "+named.version+" · "+named.operation:t(`protocol.${request.protocol}`), method, request.baseUrl, request.path].filter(Boolean).join(" ");
}
const differences = computed(() => {
  const left = props.current, right = props.source;
  if (!left || !right) return [];
  const labels = {
    protocol: "requestWorkbench.protocol", enterprise:"requestWorkbench.protocol", method: "editor.method", baseUrl: "editor.baseUrl", path: "editor.path",
    pathParams: "contract.location.path", query: "contract.location.query", headers: "editor.headers",
    cookies: "contract.location.cookie", auth: "editor.auth", body: "editor.body", message: "protocol.message",
    envelope: "protocol.envelope", soapAction: "protocol.soapAction",
    requestSettings: "debugLoop.settings", disableInheritedAuth: "editor.auth",
    ignorePathPrefix: "prefix", appendQueryKeys: "appendQuery",
  } satisfies Record<keyof HttpRequest | keyof SoapRequest | keyof WebSocketRequest, string>;
  return [...new Set(Object.entries(labels).filter(([key]) => !sameDiskValue(Reflect.get(left, key), Reflect.get(right, key)))
    .map(([, label]) => label === "prefix" || label === "appendQuery" ? text(label) : t(label)))];
});

const canLoad = computed(() => !props.blocked && !props.loadIssue && !props.busy && !props.readOnly && (differences.value.length > 0 || !!props.replacingInputs));
const confirming = ref(false);
const keepButton = ref<{ focus(): void }>();
const loadButton = ref<{ focus(): void }>();
watch(() => [props.current, props.selected, props.source, props.restored, props.replacingInputs, canLoad.value, props.revision, props.generation],
  () => { confirming.value = false; }, { deep: true, flush: "sync" });
function confirmLoad(value: boolean) {
  confirming.value = value && canLoad.value;
  void nextTick(() => (confirming.value ? keepButton : loadButton).value?.focus());
}
function load() {
  if (confirming.value && canLoad.value) emit("load");
}
</script>

<template>
  <a-modal open :title="title" :footer="null" :width="560" :mask-closable="false" @cancel="emit('close')">
    <div class="linked-cases">
      <a-select v-if="selected" data-testid="debug-case-select" :aria-label="t('requestWorkbench.case')" :options="options"
        :value="valueOf(selected)" show-search option-filter-prop="label" @update:value="value => select(value as string)" />
      <p v-if="blocked" role="status" class="notice" data-testid="linked-case-blocked">{{ blocked }}</p>
      <section v-else-if="selected && current && source" data-testid="linked-case-preview">
        <p v-if="loadIssue" class="notice" role="status" data-testid="linked-case-load-blocked">{{ loadIssue }}</p>
        <div class="facts">
          <span>{{ selected.requestOverride ? t("debugLoop.requestOverride") : t("debugLoop.inheritRequest") }}</span>
          <span>{{ t("testWorkbench.assertionCount", { count: selected.assertions.length }) }}</span>
          <span>{{ t("testWorkbench.runEnvironment") }} · {{ environmentName || t("editor.noEnv") }}</span>
        </div>
        <dl>
          <dt>{{ text("current") }}</dt><dd>{{ endpoint(current) }}</dd>
          <dt>{{ text("saved") }}</dt><dd>{{ endpoint(source) }}</dd>
          <dt>{{ text("changed") }}</dt><dd>{{ differences.join(" · ") || text("same") }}</dd>
        </dl>
        <div v-if="confirming" class="notice" role="alert" data-testid="linked-case-warning">
          <p v-if="dirty">{{ text("dirty") }}</p>
          <p v-if="replacingInputs">{{ text("inputs") }}</p>
          <p v-if="restored">{{ text(runIssue === undefined ? "temporary" : "restore") }}</p>
          <p>{{ text("scope") }}</p>
        </div>
        <template v-else>
          <p v-if="runIssue" class="notice" role="status">{{ runIssue }}</p>
          <p v-else-if="dirty && runIssue !== undefined">{{ text("savedOnly") }}</p>
          <p v-if="readOnly">{{ text("readOnly") }}</p>
        </template>
      </section>
      <div v-if="confirming" class="actions">
        <a-button ref="keepButton" data-testid="linked-case-cancel" @click="confirmLoad(false)">{{ text("keep") }}</a-button>
        <a-button type="primary" :danger="dirty" data-testid="linked-case-confirm" :disabled="!canLoad" @click="load">{{ text("replace") }}</a-button>
      </div>
      <div v-else class="actions">
        <a-button data-testid="linked-cases-close" @click="emit('close')">{{ t("common.close") }}</a-button>
        <template v-if="selected">
          <a-button ref="loadButton" data-testid="linked-case-load" :disabled="!canLoad" @click="confirmLoad(true)">{{ text("load") }}</a-button>
          <a-button v-if="runIssue !== undefined" type="primary" data-testid="linked-case-run" :disabled="!!blocked || !!runIssue" @click="emit('run')">{{ t("onlineExecution.runCase") }}</a-button>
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
