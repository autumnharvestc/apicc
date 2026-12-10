<script setup lang="ts">
/**
 * 同步分层策略字段表（front-rebuild 表现层重做）：
 * 默认值 / 本层保存值 / 工作区约束 / 生效值 / 生效来源 / 合法范围 / 部署上限 / 待保存修改 同表呈现。
 * 来源用胶囊区分（本层显式覆盖 vs 继承上级 vs 部署 / 默认），锁定时在表头提示并禁用整列输入；
 * 行内「恢复继承」在悬停或键盘聚焦时出现（触屏常显）。
 * 仅新增展示用 class / 徽标 / 图标；emit 契约、data-testid、aria-label、禁用条件与取值口径不变。
 */
import { useI18n } from 'vue-i18n';
import { LockOutlined, RollbackOutlined } from '@ant-design/icons-vue';
import { defaultSyncPolicyValues, SyncPolicyValuesSchema } from '@apicc/execution/contract';
import type { SyncPolicyView, SyncPolicyField } from '../api/synchronization.js';
const props = defineProps<{ view: SyncPolicyView; draft: Partial<Record<SyncPolicyField, string>>; reset: SyncPolicyField[]; editable: boolean; locked: boolean }>();
const emit = defineEmits<{ edit: [key: SyncPolicyField, value: string]; inherit: [key: SyncPolicyField] }>();
const { t } = useI18n();
const fields = Object.keys(defaultSyncPolicyValues) as SyncPolicyField[];
function scale(key: SyncPolicyField) { return props.view.units[key] === 'milliseconds' ? 1000 : props.view.units[key] === 'bytes' ? 1048576 : 1; }
function unit(key: SyncPolicyField) { return t(`sync.units.${props.view.units[key]}`); }
function value(key: SyncPolicyField, n: number | undefined) { return n === undefined ? t('sync.inherit') : `${n / scale(key)} ${unit(key)}`; }
function range(key: SyncPolicyField) { const schema = SyncPolicyValuesSchema.shape[key]; return `${schema.minValue! / scale(key)}–${schema.maxValue! / scale(key)} ${unit(key)}`; }
/** 生效来源胶囊色：本层覆盖用强调色，上级用信息色，部署用警示色，默认中性。 */
function sourceClass(key: SyncPolicyField) {
  const source = props.view.effective?.sources[key];
  return source === 'project' ? 'pill-accent' : source === 'workspace' ? 'pill-info' : source === 'deployment' ? 'pill-warn' : '';
}
/** 行状态（纯展示）：待恢复继承 / 有未保存草稿 → 行内动作常显 + 左侧强调条。 */
function rowState(key: SyncPolicyField) {
  if (props.reset.includes(key)) return 'is-reset';
  const text = props.draft[key];
  return text !== undefined && text !== '' ? 'is-dirty' : '';
}
</script>

<template>
  <div class="table-scroll fields-scroll">
    <table class="fields">
      <thead>
        <tr>
          <th scope="col">{{ t('sync.parameter') }}</th>
          <th scope="col">{{ t('sync.default') }}</th>
          <th scope="col">{{ t('sync.saved') }}</th>
          <th scope="col">{{ t('sync.parent') }}</th>
          <th scope="col">{{ t('sync.effective') }}</th>
          <th scope="col">{{ t('sync.source') }}</th>
          <th scope="col">{{ t('sync.range') }}</th>
          <th scope="col">{{ t('sync.ceiling') }}</th>
          <th v-if="editable" scope="col">
            <span class="draft-head">
              {{ t('sync.draft') }}
              <span v-if="locked" class="pill pill-warn"><LockOutlined /> {{ t('sync.locked') }}</span>
            </span>
          </th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="key in fields" :key="key" :data-testid="`sync-row-${key}`" :class="rowState(key)">
          <th scope="row" :title="t(`sync.fields.${key}`)">{{ t(`sync.fields.${key}`) }}</th>
          <td class="num">{{ value(key, defaultSyncPolicyValues[key]) }}</td>
          <td>
            <template v-if="view.saved[key] !== undefined">
              <span class="pill pill-accent">{{ t('sync.explicit') }}</span>
              <span class="num">{{ value(key, view.saved[key]) }}</span>
            </template>
            <span v-else class="pill">{{ t('sync.inherit') }}</span>
          </td>
          <td class="num">{{ view.inherited === null ? t('sync.notApplicable') : value(key, view.inherited[key]) }}</td>
          <td class="num strong">{{ view.effective ? value(key, view.effective.policy[key]) : t('sync.noEffective') }}</td>
          <td>
            <span v-if="view.effective" class="pill" :class="sourceClass(key)">{{ t(`sync.sources.${view.effective.sources[key]}`) }}</span>
            <span v-else class="pill pill-warn">{{ t('sync.invalidState') }}</span>
          </td>
          <td class="num muted">{{ range(key) }}</td>
          <td class="num muted">{{ view.deploymentCeilings[key] === undefined ? t('sync.notConfigured') : value(key, view.deploymentCeilings[key]) }}</td>
          <td v-if="editable">
            <div class="draft-cell">
              <label class="draft-input">
                <span class="sr-only">{{ t(`sync.fields.${key}`) }} ({{ unit(key) }})</span>
                <input
                  type="text"
                  inputmode="decimal"
                  :aria-label="`${t(`sync.fields.${key}`)} (${unit(key)})`"
                  :data-testid="`sync-input-${key}`"
                  :value="draft[key] ?? ''"
                  :placeholder="t('sync.keep')"
                  :disabled="locked"
                  @input="emit('edit', key, ($event.target as HTMLInputElement).value)"
                />
              </label>
              <button
                type="button"
                class="row-action"
                :data-testid="`sync-inherit-${key}`"
                :disabled="locked"
                :title="t('sync.inheritAction')"
                @click="emit('inherit', key)"
              >
                <RollbackOutlined /> {{ t('sync.inheritAction') }}
              </button>
              <span v-if="reset.includes(key)" class="pill pill-warn">{{ t('sync.pendingReset') }}</span>
            </div>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.fields-scroll { max-width: 100%; max-height: min(65vh, 620px); overflow: auto; }
.fields { width: 100%; min-width: 1160px; }
.fields th,
.fields td {
  box-sizing: border-box;
  padding: 4px 10px;
  border-bottom: 1px solid var(--divider);
  text-align: left;
  white-space: nowrap;
  vertical-align: middle;
  line-height: 1.45;
}
.fields thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  height: 30px;
}
.fields thead th:first-child { left: 0; z-index: 3; }
.fields tbody th[scope="row"] {
  position: sticky;
  left: 0;
  z-index: 1;
  max-width: 230px;
  overflow: hidden;
  text-overflow: ellipsis;
  background: var(--bg);
  font-weight: 600;
}
.fields tbody tr:hover > th[scope="row"] { background: var(--hover); }
.fields tbody tr:hover > td { background: var(--hover); }
.fields tbody tr:last-child > th,
.fields tbody tr:last-child > td { border-bottom: 0; }
.fields tbody tr.is-dirty > th[scope="row"],
.fields tbody tr.is-reset > th[scope="row"] { box-shadow: inset 3px 0 0 var(--accent); }
.fields td.num { font-variant-numeric: tabular-nums; }
.fields td.strong { font-weight: 600; }
.fields .muted { color: var(--text-muted); }
.fields .pill { margin-right: 6px; }
.draft-head { display: inline-flex; align-items: center; gap: 6px; }
.draft-cell { display: flex; align-items: center; gap: 6px; }
.draft-input { display: inline-flex; min-width: 0; }
.draft-input input { width: 104px; height: 24px; min-height: 24px; padding: 2px 8px; }
.row-action {
  height: 24px;
  min-height: 24px;
  padding: 0 8px;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
  background: var(--bg);
  opacity: 0;
  transition: opacity var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.fields tbody tr:hover .row-action,
.fields tbody tr:focus-within .row-action,
.fields tbody tr.is-dirty .row-action,
.fields tbody tr.is-reset .row-action,
.row-action:focus-visible { opacity: 1; }
.row-action:not(:disabled):hover {
  color: var(--accent);
  border-color: var(--accent-border);
  background: var(--accent-weak);
}
@media (hover: none) {
  .row-action { opacity: 1; }
}
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
</style>
