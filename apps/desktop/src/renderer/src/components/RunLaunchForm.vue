<script setup lang="ts">
import { inject, computed, nextTick, ref, useId, watch } from "vue";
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
  choice?: {locator:import("../../../shared/locations.js").ApiLocator;caseId:string;scope:string};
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
const openTarget=inject<import("../execution/launch.js").OpenLaunchTarget|null>("openLaunchTarget",null);
const { t } = useI18n();
const radioGroup = useId();
const kindField = useId();
const targets = computed(() => {
  const words = props.search.trim().toLocaleLowerCase().split(/\s+/);
  return props.choices.filter(item => {
    const text=[item.label, item.detail, item.modulePath, item.route?.method, item.route?.path].join(" ").toLocaleLowerCase();
    return words.every(word=>text.includes(word));
  });
});
const selectedTarget = computed(() => props.choices.find(item => item.id === props.selected));
const list = ref<HTMLElement>();
const folded = ref(new Set<string>());
watch(() => [props.search, props.kind], () => folded.value.clear());
function toggle(id: string) {
  if (folded.value.has(id)) folded.value.delete(id);
  else folded.value.add(id);
}
const selectionVisible = computed(() => {
  const item = selectedTarget.value;
  return !!item && targets.value.includes(item) && (!item.route || !folded.value.has(item.route.moduleId));
});
defineExpose({ selectionVisible });
async function reveal() {
  folded.value.clear();
  emit("update:search", "");
  await nextTick();
  const row = list.value?.querySelector<HTMLInputElement>("input:checked");
  row?.scrollIntoView?.({block:"nearest"});
  row?.focus({preventScroll:true});
}
type Endpoint = { name: string; method?: string; path?: string; cases: LaunchChoice[] };
const groups = computed(() => {
  const modules = new Map<string, { name: string; count: number; endpoints: Map<string, Endpoint> }>();
  for (const item of targets.value) {
    const r = item.route;
    if (!r) continue;
    const names = item.modulePath?.split(" / ") ?? [];
    const group = modules.get(r.moduleId) ?? { name: names[0] || label("module"), count: 0, endpoints: new Map<string, Endpoint>() };
    const key = JSON.stringify([item.modulePath,r.apiId]);
    const api: Endpoint = group.endpoints.get(key) ?? { name: [...names.slice(1), r.apiName].join(" / "), method: r.method, path: r.path, cases: [] };
    if(api.path!==r.path) api.path=undefined;
    if(api.method!==r.method) api.method=undefined;
    api.cases.push(item);
    group.count++;
    group.endpoints.set(key,api);
    modules.set(r.moduleId,group);
  }
  return modules;
});
const searchLabel = computed(() => props.kind === "case" ? t("runImprovements.search") : t(`runWorkbench.search.${props.kind}`));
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
        <label class="target-search">
          <SearchOutlined aria-hidden="true" />
          <input :value="search" type="search" :placeholder="searchLabel" :aria-label="searchLabel" data-testid="launch-search" @input="emit('update:search', ($event.target as HTMLInputElement).value)" />
        </label>
      </div>
      <div v-if="targets.length" ref="list" class="target-list" :class="{ grouped: kind === 'case' }" role="radiogroup" :aria-label="label('choose')">
        <template v-if="kind === 'case' && groups.size">
          <section v-for="[id, group] in groups" :key="id" class="case-group">
            <button type="button" class="module-heading" :aria-expanded="!folded.has(id)" @click="toggle(id)">
              <span aria-hidden="true">{{ folded.has(id) ? "▸" : "▾" }}</span>
              <strong :title="group.name">{{ group.name }}</strong>
              <small>{{ t('runImprovements.count',{count: group.count}) }}</small>
            </button>
            <template v-if="!folded.has(id)">
              <div v-for="[key,api] in group.endpoints" :key="key" class="case-api">
                <div class="endpoint" :title="[api.name,api.method,api.path].join(' ')">
                  <span v-if="api.method" :data-method="api.method">{{ api.method }}</span>
                  <strong>{{ api.name }}</strong><small>{{ api.path }}</small>
                </div>
                <label v-for="item in api.cases" :key="item.id" class="target-row" :class="{selected: selected === item.id}" :title="[item.modulePath,api.name,item.label,item.route?.variant].join(' / ')">
                  <input type="radio" :name="radioGroup" :checked="selected === item.id" :value="item.id" data-testid="launch-target"
                    :aria-label="[item.modulePath,api.name,item.label,item.route?.variant].join(' / ')"
                    @click="selected === item.id && emit('update:selected','')" @change="emit('update:selected', item.id)" />
                  <span>{{ item.label }}</span>
                  <small v-if="!api.path && item.route?.path" :title="item.route.path">{{api.method ? "" : item.route.method}} {{item.route.path}}</small>
                  <small v-if="item.route?.variant !== 'base'">{{ item.route?.variant }}</small>
                </label>
              </div>
            </template>
          </section>
        </template>
        <template v-else>
        <label v-for="item in targets" :key="item.id" class="target-row" :class="{ selected: selected === item.id }" :title="[item.modulePath, item.label, item.detail].filter(Boolean).join(' / ')">
          <input type="radio" :name="radioGroup" :checked="selected === item.id" :value="item.id" data-testid="launch-target" @click="selected === item.id && emit('update:selected', '')" @change="emit('update:selected', item.id)" />
          <span class="target-text">
            <strong>{{ item.label }}</strong>
            <small v-if="item.detail">{{ item.detail }}</small>
          </span>
        </label>
        </template>
      </div>
      <p v-else class="target-empty" role="status">{{ loading ? label('loading') : label('noTargets') }}</p>
      <div v-if="selectedTarget && !selectionVisible" class="hidden-choice" role="status">
        {{ t('runImprovements.hidden') }}
        <button type="button" class="btn-ghost" data-testid="reveal-selected" @click="reveal">{{ t('runImprovements.reveal') }}</button>
      </div>
      <p v-if="reason" class="field-error" role="status"><ExclamationCircleOutlined aria-hidden="true" /><span>{{ reason }}</span></p>
    </section>
    <section class="launch-card launch-preview">
      <header class="card-heading"><h2>{{ label('thisRun') }}</h2>
        <button type="button" v-if="openTarget && selectedTarget && kind!=='module' && selectionVisible" data-testid="open-task-definition" class="open-definition"
          @click="openTarget(kind,selected,choice)">{{ t("runImprovements.definition") }}</button></header>
      <div class="preview-body">
        <template v-if="selectedTarget">
          <small v-if="selectedTarget.route" class="selected-path">{{ selectedTarget.modulePath }} · {{ selectedTarget.route.method }} {{ selectedTarget.route.path }}<template v-if="selectedTarget.route.variant !== 'base'"> · {{ selectedTarget.route.variant }}</template></small>
          <h3>{{ selectedTarget.label }}</h3>
          <slot />
        </template>
        <p v-else class="preview-hint">{{ t(`runWorkbench.pick.${kind}`) }}</p>
        <p v-if="notice" class="launch-notice" role="status">{{ notice }}</p>
      </div>
      <footer class="launch-controls">
        <p v-if="loading" class="controls-status" role="status">{{ label('loading') }}</p>
        <slot name="actions" />
        <button type="button" class="launch-primary" :disabled="!selectionVisible || !!reason || loading || busy || disabled" data-testid="run-btn" @click="selectionVisible && emit('launch')">
          <LoadingOutlined v-if="busy" class="spin" aria-hidden="true" />
          {{ busy ? label('busy') : label(`start.${kind}`) }}
        </button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.open-definition{font:inherit;cursor:pointer;color:var(--accent);border:none;background:transparent;padding:3px 6px;border-radius:5px}
.open-definition:hover{background:var(--accent-weak)}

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
.selected-path { color:var(--text-muted); overflow-wrap:anywhere; }
.hidden-choice, .module-heading, .endpoint { display:flex; align-items:center; gap:8px; padding:6px 10px; min-width:0; }
.hidden-choice { color:var(--text-muted); justify-content:space-between; }
.hidden-choice button {
  flex:none;
  padding:4px 8px;
  border:1px solid var(--border);
  border-radius:6px;
  color:var(--text);
  background:var(--bg);
  font:inherit;
  cursor:pointer;
}
.hidden-choice button:hover { background:var(--hover); }
.hidden-choice button:focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.target-list.grouped { max-height:none; flex:1; }
.module-heading { position:sticky; top:0; z-index:1; width:100%; border:none; border-bottom:1px solid var(--divider); text-align:start; color:inherit; font:inherit; background:var(--subtle); cursor:pointer; min-height:34px; }
.module-heading small { margin-inline-start:auto; color:var(--text-muted); flex:none; }
.module-heading strong,.endpoint strong,.endpoint small,.case-api .target-row span,.case-api .target-row small { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.case-api + .case-api, .case-group + .case-group { border-top:1px solid var(--divider); }
.endpoint { padding:9px 12px 3px; }
.endpoint small { font-family:monospace; color:var(--text-muted); min-width:0; }
.endpoint strong { font-weight:600; max-width:75%; flex-shrink:0; }
.endpoint span { font-size:11px; font-weight:650; color:var(--accent); }
.endpoint [data-method="GET"] { color:var(--success, #168363); }
.endpoint [data-method="POST"] { color:var(--warning, #b25d12); }
.endpoint [data-method="DELETE"] { color:var(--fail); }
.case-api .target-row { padding:3px 14px 3px 31px; min-height:29px; border-top:0; }
.case-api .target-row.selected { color:var(--accent); font-weight:550; }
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
  .target-list,  .target-list.grouped { max-height: 160px; flex:auto; }
  .launch-card { overflow: visible; }
  .preview-body { overflow: visible; }
}
</style>
