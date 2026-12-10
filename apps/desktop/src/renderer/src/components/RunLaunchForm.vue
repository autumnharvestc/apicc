<script setup lang="ts">
import { computed, useId } from "vue";
import { CloseOutlined, ExclamationCircleOutlined, LoadingOutlined, SearchOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import type { LaunchChoice, LaunchKind } from "../execution/launch.js";
import { useLaunchMessages } from "../execution/launchMessages.js";

const props = defineProps<{
  kinds: readonly LaunchKind[];
  choices: readonly LaunchChoice[];
  kind: LaunchKind;
  selected: string;
  search: string;
  reason?: string;
  notice?: string;
  busy?: boolean;
  loading?: boolean;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  "update:kind": [value: LaunchKind];
  "update:selected": [value: string];
  "update:search": [value: string];
  launch: [];
}>();
const label = useLaunchMessages();
const { t } = useI18n();
const radioGroup = useId();
const kindField = useId();
const targets = computed(() => {
  const query = props.search.trim().toLocaleLowerCase();
  return props.choices.filter(item => !query || [item.label, item.detail, item.modulePath].some(value => value?.toLocaleLowerCase().includes(query)));
});
const selectedTarget = computed(() => props.choices.find(item => item.id === props.selected));
const searchLabel = computed(() => t(`runWorkbench.search.${props.kind}`));
</script>

<template>
  <div class="launch-form" data-testid="run-launch-form">
    <section class="launch-card">
      <header class="card-heading">
        <h2>{{ label("choose") }}</h2>
        <button v-if="selectedTarget" class="clear-target" type="button" data-testid="launch-clear" :title="t('testAssets.clear')" :aria-label="t('testAssets.clear')" @click="emit('update:selected', '')">
          <CloseOutlined />
        </button>
      </header>
      <div class="field">
        <label class="field-label" :for="kindField">{{ label("type") }}</label>
        <select :id="kindField" class="kind-select" :value="kind" data-testid="launch-kind" @change="emit('update:kind', ($event.target as HTMLSelectElement).value as LaunchKind)">
          <option v-for="value in kinds" :key="value" :value="value">{{ label(value) }}</option>
        </select>
      </div>
      <div class="field">
        <span class="field-label">{{ searchLabel }}</span>
        <label class="target-search">
          <SearchOutlined aria-hidden="true" />
          <input :value="search" type="search" :placeholder="searchLabel" :aria-label="searchLabel" data-testid="launch-search" @input="emit('update:search', ($event.target as HTMLInputElement).value)" />
        </label>
      </div>
      <div v-if="targets.length" class="target-list" role="radiogroup" :aria-label="label('choose')">
        <label v-for="item in targets" :key="item.id" class="target-row" :class="{ selected: selected === item.id }" :title="[item.modulePath, item.label, item.detail].filter(Boolean).join(' / ')">
          <input type="radio" :name="radioGroup" :checked="selected === item.id" :value="item.id" data-testid="launch-target" @click="selected === item.id && emit('update:selected', '')" @change="emit('update:selected', item.id)" />
          <span class="target-text">
            <strong>{{ item.label }}</strong>
            <small v-if="item.detail">{{ item.detail }}</small>
          </span>
        </label>
      </div>
      <p v-else class="target-empty" role="status">{{ loading ? label('loading') : label('noTargets') }}</p>
      <p v-if="reason" class="field-error" role="status"><ExclamationCircleOutlined aria-hidden="true" /><span>{{ reason }}</span></p>
    </section>
    <section class="launch-card launch-preview">
      <header class="card-heading"><h2>{{ label('thisRun') }}</h2></header>
      <div class="preview-body">
        <template v-if="selectedTarget">
          <h3>{{ selectedTarget.label }}</h3>
          <slot />
        </template>
        <p v-else class="preview-hint">{{ t(`runWorkbench.pick.${kind}`) }}</p>
        <p v-if="notice" class="launch-notice" role="status">{{ notice }}</p>
      </div>
      <footer class="launch-controls">
        <p v-if="loading" class="controls-status" role="status">{{ label('loading') }}</p>
        <slot name="actions" />
        <button type="button" class="launch-primary" :disabled="!selectedTarget || !!reason || loading || busy || disabled" data-testid="run-btn" @click="emit('launch')">
          <LoadingOutlined v-if="busy" class="spin" aria-hidden="true" />
          {{ busy ? label('busy') : label(`start.${kind}`) }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.launch-form {
  box-sizing: border-box;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.28fr) minmax(0, 1fr);
  gap: 12px;
  padding: 12px;
}
.launch-card {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  padding: 12px 14px 14px;
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
h2, h3, p { margin: 0; }
.card-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 26px;
}
.card-heading h2 {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}
h3 {
  font-size: 18px;
  font-weight: 600;
  line-height: 1.35;
  overflow-wrap: anywhere;
}
.clear-target {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs, 4px);
  background: transparent;
  color: var(--text-muted);
  font-size: 11px;
  cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.clear-target:hover { background: var(--hover); color: var(--text); }
.clear-target:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
/* 表单：标签在上、控件在下；字段间距 12px */
.field { display: grid; gap: 6px; margin-top: 12px; }
.field-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}
.kind-select,
.target-search {
  box-sizing: border-box;
  width: 100%;
  min-height: 32px;
  color: inherit;
  background: var(--control-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
  padding: 5px 9px;
  font: inherit;
  font-size: 13px;
}
.kind-select:hover { border-color: var(--border-strong); }
.kind-select:focus-visible { outline: 2px solid var(--accent); outline-offset: -1px; }
.target-search {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  color: var(--text-subtle);
}
.target-search:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--focus-ring);
}
.target-search input {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 13px;
  flex: 1;
  min-width: 0;
  outline: 0;
}
.target-list {
  flex: 0 1 auto;
  min-height: 65px;
  max-height: 46vh;
  overflow: auto;
  margin-top: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md, 8px);
  background: var(--bg);
}
.target-row {
  display: flex;
  min-height: 30px;
  align-items: center;
  gap: 10px;
  padding: 4px 10px;
  border-left: 3px solid transparent;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease);
}
.target-row + .target-row { border-top: 1px solid var(--divider); }
.target-row:hover { background: var(--hover); }
.target-row.selected { background: var(--accent-weak); border-left-color: var(--accent); }
.target-row:focus-within { box-shadow: inset 0 0 0 1px var(--accent-border); }
.target-row input { width: 14px; height: 14px; margin: 0; flex: none; accent-color: var(--accent); }
.target-text { min-width: 0; display: grid; }
.target-row strong { font-weight: 550; overflow-wrap: anywhere; }
.target-row.selected strong { color: var(--accent); }
.target-row small { display: block; color: var(--text-muted); font-size: 12px; overflow-wrap: anywhere; }
.target-empty { margin-top: 12px; color: var(--text-muted); font-size: 12.5px; }
/* 阻断原因紧贴目标列表：错误底色 + 错误字色 */
.field-error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 10px;
  padding: 7px 10px;
  border: 1px solid var(--fail-border);
  border-radius: var(--radius-sm, 6px);
  background: var(--fail-weak);
  color: var(--fail);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}
.field-error .anticon { margin-top: 3px; flex: none; }
.preview-body { flex: 1 1 auto; min-height: 0; overflow: auto; margin-top: 12px; }
.preview-body > * + * { margin-top: 12px; }
.preview-hint { color: var(--text-muted); font-size: 12.5px; }
.launch-notice {
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm, 6px);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: 12.5px;
  overflow-wrap: anywhere;
}
.launch-controls {
  flex: none;
  display: flex;
  justify-content: flex-end;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 12px;
  margin-top: 12px;
  border-top: 1px solid var(--divider);
}
.controls-status { flex: 1 0 10em; color: var(--text-muted); font-size: 12px; overflow-wrap: anywhere; }
/* 唯一主操作 */
.launch-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  min-width: 104px;
  padding: 6px 16px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 6px);
  background: var(--accent);
  color: var(--on-accent);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: var(--shadow-xs);
  transition: background-color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-fast, 110ms) var(--ease-std, ease);
}
.launch-primary:hover:not(:disabled) { background: var(--accent-hover); }
.launch-primary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.launch-primary:disabled { opacity: .5; cursor: not-allowed; box-shadow: none; }
.spin { animation: launch-spin 1s linear infinite; }
@keyframes launch-spin { to { transform: rotate(360deg); } }
.launch-preview :deep(dl) {
  display: grid;
  grid-template-columns: minmax(max-content, 32%) minmax(0, 1fr);
  margin: 0;
  border-top: 1px solid var(--divider);
}
.launch-preview :deep(dt),
.launch-preview :deep(dd) {
  margin: 0;
  padding: 6px 0;
  border-bottom: 1px solid var(--divider);
  overflow-wrap: anywhere;
}
.launch-preview :deep(dt) { color: var(--text-muted); font-size: 12px; }
.launch-preview :deep(dd) { color: var(--text); font-weight: 500; }
@container (max-width: 640px) {
  .launch-form { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(230px, 1fr); overflow-y: auto; }
  .target-list { max-height: 160px; }
  .launch-card { overflow: visible; }
  .preview-body { overflow: visible; }
}
</style>
