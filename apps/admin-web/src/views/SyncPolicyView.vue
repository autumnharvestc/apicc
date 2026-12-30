<script setup lang="ts">
/**
 * 同步分层策略视图（front-rebuild 表现层重做）：
 * 页头（标题 / 说明 / 版本与范围胶囊）→ 错误与保存状态通道（role="alert" / role="status" 原样保留）
 * → 恢复动作（按原操作身份重试 / 重新加载并核对草稿）→ 部署只读限制 → 策略字段表（SyncPolicyFields）
 * → 说明 → 底部动作区（唯一主按钮：明确保存修改）。
 * 仅新增展示用 computed / 徽标 / 图标 / 骨架占位；store 状态机、保存与取消时序、错误上屏通道、
 * 请求契约与全部 data-testid / role / aria-* 不变。
 */
import { computed, shallowRef, watch, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { ExclamationCircleOutlined, LoadingOutlined, LockOutlined, ReloadOutlined, RetweetOutlined, SaveOutlined } from '@ant-design/icons-vue';
import type { SyncPolicySaveInput } from '@apitern/execution/contract';
import type { AdminClient } from '../api/client.js';
import type { SyncPolicyField } from '../api/synchronization.js';
import { getSyncPolicyEditor, type SyncPolicyEditor } from '../stores/syncPolicy.js';
import SyncPolicyFields from '../components/SyncPolicyFields.vue';
import PolicyChanges from '../components/PolicyChanges.vue';
import PolicyLink from '../components/PolicyLink.vue';
import {accessPath} from '../api/collaboration.js';
import { useAdminFormNavigation } from '../composables/adminFormNavigation.js';
const props = defineProps<{ client: AdminClient; workspaceId: string; projectId?: string }>();
const { t, te } = useI18n();
const editor = shallowRef<SyncPolicyEditor>(getSyncPolicyEditor(props.client, props.workspaceId, props.projectId));
useAdminFormNavigation({ dirty: () => editor.value.dirty, busy: () => editor.value.busy || !!editor.value.pending, retainOnRouteLeave: true, message: key => t(key) });
const view = computed(() => editor.value.view), editable = computed(() => editor.value.editable), busy = computed(() => editor.value.busy), loading = computed(() => editor.value.loading), conflict = computed(() => editor.value.conflict), error = computed(() => editor.value.error);
const draft = computed(() => editor.value.draft), reset = computed(() => editor.value.reset), pending = computed(() => editor.value.pending), pendingConfirmed = computed(() => editor.value.pendingConfirmed), confirmedReload = computed(() => editor.value.confirmedReload), reloadRequired = computed(() => editor.value.reloadRequired), locked = computed(() => editor.value.locked);
const errorText = computed(() => te(`sync.errors.${error.value}`) ? t(`sync.errors.${error.value}`) : t('sync.errors.other'));
const edit = (field: SyncPolicyField, value: string) => editor.value.edit(field, value), inherit = (field: SyncPolicyField) => editor.value.inherit(field);
const load = (keepDraft = false) => editor.value.load(keepDraft), save = () => editor.value.save(), send = (input: SyncPolicySaveInput) => editor.value.send(input);
/** 待恢复继承 / 未保存草稿的展示状态（纯展示，不参与任何保存判定）。 */
const draftState = computed(() => (reset.value.length ? t('sync.pendingReset') : draft.value && Object.values(draft.value).some(text => text?.trim()) ? t('sync.draft') : ''));
const changes=computed(()=>{
  const policy=view.value;
  if(!policy)return [];
  const keys=new Set([...reset.value,...Object.keys(draft.value) as SyncPolicyField[]]);
  return Array.from(keys).flatMap(key=>{
    const text=draft.value[key]?.trim(), inherit=reset.value.includes(key);
    if(!text&&!inherit)return [];
    const unit=policy.units[key],suffix=' '+t('sync.units.'+unit);
    const scale=unit==='milliseconds'?1000:unit==='bytes'?1048576:1;
    const saved=policy.saved[key];
    return [{field:t('sync.fields.'+key),before:saved===undefined?t('sync.inherit'):saved/scale+suffix,
      after:inherit?t('sync.inherit'):text+suffix}];
  });
});
watch(() => [props.client, props.workspaceId, props.projectId], () => { editor.value.leave(); editor.value = getSyncPolicyEditor(props.client, props.workspaceId, props.projectId); void editor.value.activate(); }, { immediate: true, flush: 'sync' });
onBeforeUnmount(() => editor.value.leave());
</script>

<template>
  <section class="admin-page sync-policy" data-testid="sync-policy-view">
    <header class="page-head">
      <div class="head-text">
        <h2 class="page-title">{{ t('sync.policyTitle') }}</h2>
        <PolicyLink :to="accessPath({workspaceId,projectId})+'/sync-access'">{{t('paths.syncPolicyBack')}}</PolicyLink>
        <p class="page-sub">{{ t('sync.clientEditor') }}</p>
      </div>
      <div v-if="view" class="page-actions meta-strip">
        <span class="meta-item">{{ t('sync.version') }} {{ view.saved.revision }}</span>
        <span class="meta-item">{{ t('sync.workspaceRevision') }} {{ view.workspaceRevision }}</span>
        <span class="pill pill-accent">{{ t(`sync.sources.${view.saved.scope}`) }}</span>
      </div>
    </header>

    <div v-if="error" class="alert" role="alert">
      <ExclamationCircleOutlined class="alert-icon" />
      <span>{{ errorText }}<span v-if="error !== 'unknown'"> ({{ error }})</span></span>
    </div>
    <p v-if="pending && (pendingConfirmed || (!busy && error !== 'unknown'))" role="status" class="status-line">
      {{ t(pendingConfirmed ? 'sync.confirmedWaiting' : 'sync.errors.unknown') }}
    </p>
    <p v-if="confirmedReload" role="status" class="status-line">{{ t('sync.confirmedReload') }}</p>

    <div v-if="(pending && !busy && editable) || conflict || reloadRequired || (pending && !busy)" class="recovery">
      <button v-if="pending && !busy && editable" type="button" data-testid="sync-policy-retry" @click="send(pending)">
        <RetweetOutlined /> {{ t('sync.retryOriginal') }}
      </button>
      <button v-if="conflict || reloadRequired || (pending && !busy)" type="button" data-testid="sync-policy-reload" :disabled="loading || busy" @click="load(true)">
        <ReloadOutlined /> {{ t('sync.reload') }}
      </button>
    </div>

    <template v-if="view">
      <details class="limits">
        <summary class="limit-note">{{ t('sync.deploymentReadOnly') }}</summary>
        <span class="limit-item">{{ t('sync.wire') }}: <b class="num">{{ view.deploymentLimits.maxWireBytes / 1048576 }} MiB</b></span>
        <span class="limit-item">{{ t('sync.reserve') }}: <b class="num">{{ view.deploymentLimits.envelopeReserveBytes / 1048576 }} MiB</b></span>
      </details>
      <p v-if="!changes.length" class="hint">{{ t('sync.nextCheck') }}</p>
      <div v-if="view.status === 'invalid'" class="alert" role="alert">
        <ExclamationCircleOutlined class="alert-icon" />
        <span>{{ t('sync.errors.SYNC_POLICY_INVALID') }} ({{ view.reasonCode }})</span>
      </div>

      <SyncPolicyFields :view="view" :draft="draft" :reset="reset" :editable="editable" :locked="locked" @edit="edit" @inherit="inherit" />

      <div class="notes">
        <p class="hint">{{ t('sync.retentionHint') }}</p>
        <p class="hint">{{ t('sync.draftHint') }}</p>
      </div>

      <PolicyChanges :scope="{workspaceId,projectId}" :changes="changes" kind="sync" :busy="!!pending || busy" @cancel="editor.discard()"/>
      <div class="action-bar">
        <button v-if="editable" type="button" class="primary-action" data-testid="sync-policy-save" :aria-busy="busy" :aria-label="t('sync.savePolicyLabel')" :disabled="locked" @click="save">
          <SaveOutlined /> {{ t(busy ? 'common.saving' : 'sync.save') }}
        </button>
        <span v-if="locked" class="pill pill-warn"><LockOutlined /> {{ t('sync.locked') }}</span>
        <span v-if="busy" class="pill"><LoadingOutlined /> {{ t('common.saving') }}</span>
        <span v-if="draftState" class="pill pill-info">{{ draftState }}</span>
        <span v-if="!editable" class="pill">{{ t('sync.readOnly') }}</span>
      </div>
    </template>

    <div v-else-if="loading" class="loading-state" data-testid="sync-policy-loading">
      <p class="loading-text">{{ t('sync.loading') }}</p>
      <div class="skeleton" aria-hidden="true">
        <span v-for="row in 6" :key="row" class="skeleton-row" />
      </div>
    </div>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.sync-policy { min-width: 0; }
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
.limits {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 16px;
  margin: 0 0 10px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}
.limit-note { color: var(--text-muted); }
.limit-item b { font-weight: 600; color: var(--text); }
.sync-policy > .hint { margin: 0 0 10px; }
.notes { display: grid; gap: 6px; margin: 12px 0 0; }
.notes .hint { margin: 0; }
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
.loading-state { display: flex; flex-direction: column; gap: 10px; }
.loading-text { margin: 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.skeleton { display: grid; gap: 6px; }
.skeleton-row { height: 30px; border-radius: var(--radius-xs); background: var(--sunken); }
</style>
