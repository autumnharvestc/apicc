<script setup lang="ts">
/**
 * 调度策略 / 调度基础设施视图（front-rebuild 表现层重做）：
 * 页头（标题 / 生效说明 / 版本与代次胶囊）→ 错误与进行中通道（role="alert" / role="status" 原样保留）
 * → 恢复动作（取消草稿 / 重载最新值）→ 主内容（策略矩阵表：默认值、工作区显式值、项目显式值、生效值、
 * 来源胶囊、待保存修改、生效时机）→ 底部动作区（唯一主按钮：保存）。
 * 仅新增展示用 class / 徽标 / 图标；store 状态机、保存与取消时序、错误上屏通道、请求契约与全部
 * data-testid / role / aria-* 不变。
 */
import { computed, watch, onBeforeUnmount } from 'vue';
import { useAdminFormNavigation } from '../composables/adminFormNavigation.js';
import { useI18n } from 'vue-i18n';
import { ExclamationCircleOutlined, LoadingOutlined, ReloadOutlined, RollbackOutlined, SaveOutlined } from '@ant-design/icons-vue';
import type { SchedulingStore } from '../stores/scheduling.js';
import PolicyChanges from '../components/PolicyChanges.vue';
const props = withDefaults(defineProps<{ scheduling: SchedulingStore; workspaceId?: string; projectId?: string; platform?: boolean }>(), { workspaceId: '', platform: false });
const { t } = useI18n();
const dirty = computed(() => props.platform ? !!props.scheduling.control && props.scheduling.controlModeDraft !== props.scheduling.control.mode : Object.values(props.scheduling.policyDraft).some(value => value.trim()) || props.scheduling.resetKeys.length > 0);
const { blocked } = useAdminFormNavigation({ dirty: () => dirty.value, busy: () => props.scheduling.busy, uncertain: () => ['network_error', 'protocol_error'].includes(props.scheduling.error), message: key => t(key) });
function discard() { if (props.scheduling.busy) return; if (props.platform && props.scheduling.control) props.scheduling.controlModeDraft = props.scheduling.control.mode; else { props.scheduling.policyDraft = {}; props.scheduling.resetKeys = []; } }
watch(() => [props.workspaceId, props.projectId, props.platform], () => void (props.platform ? props.scheduling.loadControl() : props.scheduling.loadPolicy(props.workspaceId, props.projectId)), { immediate: true, flush:'sync' });
onBeforeUnmount(() => props.scheduling.reset());
const groups = [{ name: 'durations', keys: ['minIntervalMs', 'lateToleranceMs', 'catchupWindowMs', 'queueTimeoutMs', 'maxQueueTimeoutMs'] }, { name: 'counts', keys: ['maxSchedules', 'maxPendingDeliveries'] }, { name: 'retention', keys: ['historyRetentionDays', 'notificationRetentionDays'] }, { name: 'behavior', keys: ['misfire', 'overlap'] }] as const;
type PolicyKey = (typeof groups)[number]['keys'][number];
function range(key: string) { return key.endsWith('Days') ? '1–3650' : key === 'lateToleranceMs' ? '1–300' : key.endsWith('Ms') ? '1–86400' : '1–100000'; }
function unitOf(key: string) { return t(`scheduling.units.${key.endsWith('Ms') ? 'seconds' : key.endsWith('Days') ? 'days' : 'count'}`); }
function value(key: string, input: unknown) { if (input === undefined) return t('scheduling.inherited'); if (typeof input === 'string') return t(`scheduling.values.${input}`); return `${Number(input) / (key.endsWith('Ms') ? 1000 : 1)} ${unitOf(key)}`; }
/** 生效来源胶囊色：本层覆盖用强调色，上级用信息色，部署用警示色，默认中性。 */
function sourceClass(source: string) { return source === 'project' ? 'pill-accent' : source === 'workspace' ? 'pill-info' : source === 'deployment' ? 'pill-warn' : ''; }
/** 行状态（纯展示）：待恢复继承 / 有未保存草稿 → 行内动作常显 + 左侧强调条。 */
function rowState(key: PolicyKey) { if (props.scheduling.resetKeys.includes(key)) return 'is-reset'; return props.scheduling.policyDraft[key]?.trim() ? 'is-dirty' : ''; }
function edit(key: string, event: Event) { props.scheduling.policyDraft[key] = (event.target as HTMLInputElement).value; props.scheduling.resetKeys = props.scheduling.resetKeys.filter(item => item !== key); }
const changes=computed(()=>{
  const {policy,policyDraft,resetKeys}=props.scheduling;
  if(!policy)return [];
  const explicit=policy.explicitByScope[props.projectId?'project':'workspace'];
  return groups.flatMap(group=>group.keys.flatMap(key=>{
    const draft=policyDraft[key]?.trim(), inherit=resetKeys.includes(key);
    if(!draft&&!inherit)return [];
    const after=inherit?t('scheduling.inherited'):key==='misfire'||key==='overlap'
      ?value(key,draft):draft+' '+unitOf(key);
    return [{field:t('scheduling.fields.'+key),before:value(key,explicit[key]),after,timing:t('scheduling.appliesByField.'+key)}];
  }));
});
</script>

<template>
  <section class="admin-page schedule-policy" data-testid="schedule-policy-view">
    <header class="page-head">
      <div class="head-text">
        <h2 class="page-title">{{ t(platform ? 'scheduling.controlTitle' : projectId?'scheduling.projectPolicyTitle':'paths.workspacePolicy') }}</h2>
        <p class="page-sub">{{ t(platform ? 'scheduling.controlHelp' : 'scheduling.applies') }}</p>
      </div>
      <div v-if="platform && scheduling.control" class="page-actions meta-strip">
        <span class="pill pill-accent">{{ t(`scheduling.modes.${scheduling.control.mode}`) }}</span>
        <span class="meta-item">{{ t('scheduling.generation') }} {{ scheduling.control.generation }}</span>
        <span class="meta-item">{{ t('scheduling.version') }} {{ scheduling.control.version }}</span>
      </div>
      <div v-else-if="!platform && scheduling.policy" class="page-actions meta-strip">
        <span class="meta-item">{{ t('scheduling.version') }}: {{ scheduling.policy.version }}</span>
        <span class="meta-item">{{ t('scheduling.workspace') }} {{ scheduling.policy.versions.workspace }}</span>
        <span class="meta-item">{{ t('scheduling.project') }} {{ scheduling.policy.versions.project }}</span>
      </div>
    </header>

    <p v-if="blocked && scheduling.busy" role="status" class="status-line">{{ t('common.waitForSave') }}</p>
    <div v-if="scheduling.error" class="alert" role="alert">
      <ExclamationCircleOutlined class="alert-icon" />
      <span>
        {{ t('scheduling.errors.' + (['forbidden', 'project_forbidden', 'version_conflict', 'validation_failed', 'unauthorized'].includes(scheduling.error) ? scheduling.error : 'other')) }} ({{ scheduling.error }})
        <span v-for="field in scheduling.errorFields" :key="field"> · {{ t(`scheduling.fields.${field}`) }}: {{ t('scheduling.validationHelp') }}</span>
      </span>
    </div>

    <div v-if="(dirty && (platform || !scheduling.policy)) || scheduling.conflict" class="recovery">
      <button v-if="dirty && (platform || !scheduling.policy)" type="button" data-testid="policy-discard" :disabled="scheduling.busy" @click="discard">{{ t('common.cancel') }}</button>
      <button v-if="scheduling.conflict && !platform" type="button" data-testid="policy-reload" :title="t('scheduling.draftRetained')" @click="scheduling.loadPolicy(workspaceId, projectId, true)">
        <ReloadOutlined /> {{ t('scheduling.reload') }}
      </button>
      <button v-if="scheduling.conflict && platform" type="button" data-testid="control-reload" :title="t('scheduling.draftRetained')" @click="scheduling.loadControl(true)">
        <ReloadOutlined /> {{ t('scheduling.reload') }}
      </button>
    </div>

    <template v-if="platform && scheduling.control">
      <div class="control-card">
        <label class="form-field">
          <span class="form-label">{{ t('scheduling.controlMode') }}</span>
          <select v-model="scheduling.controlModeDraft" data-testid="control-mode">
            <option value="embedded">{{ t('scheduling.modes.embedded') }}</option>
            <option value="disabled">{{ t('scheduling.modes.disabled') }}</option>
          </select>
        </label>
        <div class="action-bar">
          <button type="button" class="primary-action" data-testid="control-save" :disabled="scheduling.busy || scheduling.conflict" @click="scheduling.saveControl()">
            <SaveOutlined /> {{ t('scheduling.save') }}
          </button>
          <span v-if="scheduling.busy" class="pill"><LoadingOutlined /> {{ t('common.saving') }}</span>
        </div>
      </div>
    </template>

    <template v-if="!platform && scheduling.policy">
      <div class="table-scroll policy-scroll">
        <table class="policy-table">
          <thead>
            <tr>
              <th scope="col">{{ t('scheduling.parameter') }}</th>
              <th scope="col">{{ t('scheduling.default') }}</th>
              <th scope="col">{{ t('scheduling.workspaceExplicit') }}</th>
              <th scope="col">{{ t('scheduling.projectExplicit') }}</th>
              <th scope="col">{{ t('scheduling.effective') }}</th>
              <th scope="col">{{ t('scheduling.source') }}</th>
              <th scope="col">{{ t('scheduling.draft') }}</th>
              <th scope="col">{{ t('scheduling.whenApplies') }}</th>
            </tr>
          </thead>
          <tbody v-for="group in groups" :key="group.name">
            <tr class="group-heading">
              <th colspan="8" scope="colgroup">{{ t(`scheduling.groups.${group.name}`) }}</th>
            </tr>
            <tr v-for="key in group.keys" :key="key" :data-testid="`policy-row-${key}`" :class="rowState(key)">
              <th scope="row">
                {{ t(`scheduling.fields.${key}`) }}
                <small v-if="key !== 'misfire' && key !== 'overlap'">{{ range(key) }} {{ unitOf(key) }}</small>
              </th>
              <td class="num">{{ value(key, scheduling.policy.default[key]) }}</td>
              <td class="num">{{ value(key, scheduling.policy.explicitByScope.workspace[key]) }}</td>
              <td class="num">{{ value(key, scheduling.policy.explicitByScope.project[key]) }}</td>
              <td class="num strong">{{ value(key, scheduling.policy.effective[key]) }}</td>
              <td><span class="pill" :class="sourceClass(scheduling.policy.source[key])">{{ t('scheduling.' + scheduling.policy.source[key]) }}</span></td>
              <td class="draft-col">
                <div class="draft-cell">
                  <select
                    v-if="key === 'misfire' || key === 'overlap'"
                    :disabled="scheduling.busy"
                    :aria-label="t(`scheduling.fields.${key}`)"
                    :data-testid="`policy-input-${key}`"
                    :value="scheduling.policyDraft[key] ?? ''"
                    @change="edit(key, $event)"
                  >
                    <option value="">{{ t('scheduling.keep') }}</option>
                    <option v-for="option in key === 'misfire' ? ['skip', 'catch-up-one'] : ['skip', 'queue-one']" :key="option" :value="option">{{ t(`scheduling.values.${option}`) }}</option>
                  </select>
                  <input
                    v-else
                    type="text"
                    inputmode="decimal"
                    :disabled="scheduling.busy"
                    :aria-label="t(`scheduling.fields.${key}`)"
                    :data-testid="`policy-input-${key}`"
                    :value="scheduling.policyDraft[key] ?? ''"
                    :placeholder="t('scheduling.keep')"
                    @input="edit(key, $event)"
                  />
                  <button type="button" class="row-action" :disabled="scheduling.busy" :data-testid="`policy-reset-${key}`" @click="scheduling.inherit(key)">
                    <RollbackOutlined /> {{ t('scheduling.inherited') }}
                  </button>
                  <span v-if="scheduling.resetKeys.includes(key)" class="pill pill-warn">{{ t('scheduling.pendingReset') }}</span>
                </div>
              </td>
              <td class="timing">{{ t(`scheduling.appliesByField.${key}`) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <PolicyChanges :scope="{workspaceId,projectId}" :changes="changes" kind="schedule" :busy="scheduling.busy" @cancel="discard"/>
      <div class="action-bar">
        <button type="button" class="primary-action" data-testid="policy-save" :disabled="scheduling.busy || scheduling.conflict" @click="scheduling.savePolicy(workspaceId, projectId)">
          <SaveOutlined /> {{ t('scheduling.save') }}
        </button>
        <span v-if="scheduling.busy" class="pill"><LoadingOutlined /> {{ t('common.saving') }}</span>
        <span class="bar-hint">{{ t('scheduling.emptyHelp') }}</span>
      </div>
    </template>

    <div v-else-if="!scheduling.error && (platform ? !scheduling.control : !scheduling.policy)" class="loading-state" aria-hidden="true">
      <div class="skeleton">
        <span v-for="row in 6" :key="row" class="skeleton-row" />
      </div>
    </div>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.schedule-policy { min-width: 0; }
.head-text { min-width: 0; }
.meta-strip { gap: 6px; }
.meta-item {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.alert { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 10px; font-size: var(--font-size-md); }
.alert-icon { flex: none; margin-top: 3px; }
.status-line { margin: 0 0 10px; font-size: var(--font-size-sm); }
.recovery { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 12px; }
.control-card { display: flex; flex-direction: column; gap: 12px; }
.control-card .form-field { max-width: 320px; }
.control-card select { height: var(--control-height); }
.policy-scroll { max-width: 100%; max-height: min(65vh, 620px); overflow: auto; }
.policy-table { width: 100%; min-width: 980px; }
.policy-table th,
.policy-table td {
  box-sizing: border-box;
  padding: 4px 10px;
  border-bottom: 1px solid var(--divider);
  text-align: left;
  white-space: nowrap;
  vertical-align: middle;
  line-height: 1.45;
}
.policy-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  height: 30px;
}
.policy-table tbody th[scope="row"] { background: var(--bg); font-weight: 600; }
.policy-table tbody th[scope="row"] small { display: block; font-weight: 400; font-size: var(--font-size-xs); color: var(--text-muted); }
.policy-table tbody tr.group-heading > th {
  position: sticky;
  top: 30px;
  z-index: 1;
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--font-size-xs);
  font-weight: 600;
  letter-spacing: 0.02em;
  padding: 5px 10px;
}
.policy-table tbody tr:hover > th[scope="row"],
.policy-table tbody tr:hover > td { background: var(--hover); }
.policy-table tbody tr.is-dirty > th[scope="row"],
.policy-table tbody tr.is-reset > th[scope="row"] { box-shadow: inset 3px 0 0 var(--accent); }
.policy-table td.num { font-variant-numeric: tabular-nums; }
.policy-table td.strong { font-weight: 600; }
.policy-table td.timing { min-width: 240px; max-width: 340px; white-space: normal; font-size: var(--font-size-sm); color: var(--text-muted); line-height: 1.5; }
.draft-cell { display: flex; align-items: center; gap: 6px; }
.draft-cell input { width: 112px; height: 24px; min-height: 24px; padding: 2px 8px; }
.draft-cell select { height: 24px; min-height: 24px; padding: 0 6px; }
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
.policy-table tbody tr:hover .row-action,
.policy-table tbody tr:focus-within .row-action,
.policy-table tbody tr.is-dirty .row-action,
.policy-table tbody tr.is-reset .row-action,
.row-action:focus-visible { opacity: 1; }
.row-action:not(:disabled):hover { color: var(--accent); border-color: var(--accent-border); background: var(--accent-weak); }
@media (hover: none) {
  .row-action { opacity: 1; }
}
.action-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.bar-hint { font-size: var(--font-size-sm); color: var(--text-muted); }
.loading-state { display: flex; flex-direction: column; gap: 10px; }
.skeleton { display: grid; gap: 6px; }
.skeleton-row { height: 30px; border-radius: var(--radius-xs); background: var(--sunken); }
</style>
