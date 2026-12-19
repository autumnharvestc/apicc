<script setup lang="ts">
/**
 * 项目调度授权视图（front-rebuild 表现层重做）：
 * 页头（标题 / 说明 / 版本与选中统计胶囊）→ 错误与进行中通道（role="alert" / role="status" 原样保留）
 * → 恢复动作（取消草稿 / 重载最新值）→ 成员筛选条 → 授权目录表（成员、有效项目角色、显式授权资格、
 * 安全原因、独立调度管理授权勾选）→ 底部动作区（唯一主按钮：保存）。
 * 筛选为纯展示（只过滤已加载的目录行，不触发请求、不改变草稿）；store 状态机、保存与取消时序、
 * 错误上屏通道、请求契约与全部 data-testid / role / aria-* 不变。
 */
import { computed, ref, watch, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { ExclamationCircleOutlined, LoadingOutlined, ReloadOutlined, SaveOutlined, SearchOutlined, TeamOutlined } from '@ant-design/icons-vue';
import type { SchedulingStore } from '../stores/scheduling.js';
import PolicyChanges from '../components/PolicyChanges.vue';
import { useAdminFormNavigation } from '../composables/adminFormNavigation.js';
const props = defineProps<{ scheduling: SchedulingStore; workspaceId: string; projectId: string }>();
const { t,te } = useI18n();
const dirty = () => JSON.stringify([...props.scheduling.grantDraft].sort()) !== JSON.stringify([...(props.scheduling.grants?.userIds ?? [])].sort());
const { blocked } = useAdminFormNavigation({ dirty, busy: () => props.scheduling.busy, uncertain: () => ['network_error', 'protocol_error'].includes(props.scheduling.error), message: key => t(key) });
onBeforeUnmount(() => props.scheduling.reset());

/** 成员筛选（纯展示）：只过滤已加载目录行，不影响草稿与保存。 */
const filter = ref('');
watch(() => [props.workspaceId, props.projectId], () => {
  filter.value='';
  void props.scheduling.loadGrantOptions(props.workspaceId, props.projectId);
}, { immediate: true,flush:'sync' });
const visibleRows = computed(() => {
  const items = props.scheduling.grantOptions?.items ?? [];
  const query = filter.value.trim().toLowerCase();
  if (!query) return items;
  return items.filter(row => row.displayName.toLowerCase().includes(query) || row.username.toLowerCase().includes(query) || row.userId.toLowerCase().includes(query));
});
/** 统计（纯展示）：可显式授予人数与当前草稿选中的授权数。 */
const eligibleCount = computed(() => (props.scheduling.grantOptions?.items ?? []).filter(row => row.eligible).length);
const selectedCount = computed(() => props.scheduling.grantDraft.length);
const changes=computed(()=>{
  const {grants,grantDraft,grantOptions}=props.scheduling;
  const names=(ids:string[])=>ids.map(id=>{
    const member=grantOptions?.items.find(item=>item.userId===id);
    return member?member.displayName+' · '+member.username+' #'+id:'#'+id;
  }).join(', ');
  return [
    {field:t('scope.grantAdd'),after:names(grantDraft.filter(id=>!grants?.userIds.includes(id)))},
    {field:t('scope.grantRemove'),after:names(grants?.userIds.filter(id=>!grantDraft.includes(id))??[])}
  ].filter(item=>item.after);
});
function reason(code:string|null|undefined,role:string|null){
  if(code==='editor-required'&&(role==='OWNER'||role==='ADMIN'))return t('scheduling.implicitAdmin');
  const key='scheduling.grantReasons.'+(code||'qualified');
  return te(key)?t(key):t('collaboration.unknown')+' ('+code+')';
}
function roleClass(role: string | null) { return role === 'OWNER' || role === 'ADMIN' ? 'pill-info' : role === 'EDITOR' ? 'pill-accent' : ''; }
</script>

<template>
  <section class="admin-page schedule-grants" data-testid="project-schedule-grants-view">
    <header class="page-head">
      <div class="head-text">
        <h2 class="page-title">{{ t('scheduling.grantsTitle') }}</h2>
        <p class="page-sub">{{ t('scheduling.grantsHelp') }}</p>
      </div>
      <div v-if="scheduling.grants" class="page-actions meta-strip">
        <span class="meta-item">{{ t('scheduling.version') }}: {{ scheduling.grants.version }}</span>
        <span class="meta-item">{{ t('scheduling.eligible') }}: <b class="num">{{ eligibleCount }}</b></span>
        <span class="meta-item">{{ t('scheduling.explicitGrant') }}: <b class="num">{{ selectedCount }}</b></span>
      </div>
    </header>

    <p v-if="blocked && scheduling.busy" role="status" class="status-line">{{ t('common.waitForSave') }}</p>
    <div v-if="scheduling.error" class="alert" role="alert">
      <ExclamationCircleOutlined class="alert-icon" />
      <span>
        {{ scheduling.error === 'schedule-grant-ineligible' ? t('scheduling.grantChanged') : t('scheduling.errors.' + (['forbidden', 'project_forbidden', 'version_conflict', 'unauthorized'].includes(scheduling.error) ? scheduling.error : 'other')) }} ({{ scheduling.error }})
      </span>
    </div>

    <div v-if="scheduling.conflict || scheduling.error === 'schedule-grant-ineligible'" class="recovery">
      <button v-if="scheduling.conflict || scheduling.error === 'schedule-grant-ineligible'" type="button" data-testid="grant-reload" :title="t('scheduling.draftRetained')" @click="scheduling.loadGrantOptions(workspaceId, projectId, true)">
        <ReloadOutlined /> {{ t('scheduling.reload') }}
      </button>
    </div>

    <p v-if="scheduling.grantOptions && scheduling.invalidGrantIds().length" role="status" class="status-line invalid-line">
      <span>{{ t('scheduling.invalidGrantDraft') }}</span>
      <button type="button" data-testid="grant-clear-ineligible" @click="scheduling.clearInvalidGrants()">{{ t('scheduling.clearInvalidGrants') }}</button>
    </p>

    <template v-if="scheduling.grantOptions && scheduling.grants">
      <div class="toolbar">
        <label class="filter">
          <span class="filter-icon" aria-hidden="true"><SearchOutlined /></span>
          <input
            v-model="filter"
            type="search"
            data-testid="grant-filter"
            :placeholder="t('scheduling.memberFilter')"
            :aria-label="t('scheduling.memberFilter')"
          />
        </label>
      </div>

      <div class="table-scroll grants-scroll">
        <table class="grants">
          <thead>
            <tr>
              <th scope="col">{{ t('scheduling.member') }}</th>
              <th scope="col">{{ t('scheduling.effectiveRole') }}</th>
              <th scope="col">{{ t('scheduling.eligibility') }}</th>
              <th scope="col">{{ t('scheduling.safeReasons') }}</th>
              <th scope="col" class="grant-col">{{ t('scheduling.explicitGrant') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in visibleRows" :key="row.userId" :data-testid="`grant-row-${row.userId}`" :class="{ 'is-ineligible': !row.eligible }">
              <th scope="row">
                <span class="member-name" :title="row.displayName">{{ row.displayName }}</span>
                <small :title="row.username">{{ row.username }} · {{ row.userId }}</small>
              </th>
              <td><span class="pill" :class="roleClass(row.effectiveRole)">{{ t(`scheduling.roles.${row.effectiveRole ?? 'none'}`) }}</span></td>
              <td><span class="pill" :class="row.eligible ? 'pill-pass' : 'pill-fail'">{{ t(row.eligible ? 'scheduling.eligible' : 'scheduling.ineligible') }}</span></td>
              <td class="reason">
                {{reason(row.reasonCode,row.effectiveRole)}}
              </td>
              <td class="grant-col">
                <input
                  v-model="scheduling.grantDraft"
                  :value="row.userId"
                  type="checkbox"
                  :disabled="scheduling.busy || !row.eligible"
                  :data-testid="`grant-select-${row.userId}`"
                  :aria-label="t('scheduling.explicitGrant') + ' ' + row.displayName"
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="!scheduling.grantOptions.items.length" class="empty-state">
        <TeamOutlined class="empty-icon" />
        <span class="empty-title">{{ t('scheduling.noMembers') }}</span>
      </div>
      <div v-else-if="!visibleRows.length" class="empty-state">
        <SearchOutlined class="empty-icon" />
        <span class="empty-title">{{ t('scheduling.noFilterMatch') }}</span>
        <button type="button" @click="filter = ''">{{ t('scheduling.clearFilter') }}</button>
      </div>
    </template>

    <div v-else-if="!scheduling.error && !scheduling.grantOptions" class="loading-state" aria-hidden="true">
      <div class="skeleton">
        <span v-for="row in 5" :key="row" class="skeleton-row" />
      </div>
    </div>

    <PolicyChanges v-if="scheduling.grants && scheduling.grantOptions" :scope="{workspaceId,projectId}" :changes="changes" kind="grant" :busy="scheduling.busy"
      @cancel="scheduling.grantDraft=[...(scheduling.grants?.userIds??[])]"/>
    <div v-if="scheduling.grants && scheduling.grantOptions" class="action-bar">
      <button
        type="button"
        class="primary-action"
        data-testid="grant-save"
        :disabled="scheduling.busy || scheduling.conflict || scheduling.error === 'schedule-grant-ineligible' || scheduling.invalidGrantIds().length > 0"
        @click="scheduling.saveGrants(workspaceId, projectId)"
      >
        <SaveOutlined /> {{ t('scheduling.save') }}
      </button>
      <span v-if="scheduling.busy" class="pill"><LoadingOutlined /> {{ t('common.saving') }}</span>
    </div>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.schedule-grants { min-width: 0; }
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
  white-space: nowrap;
}
.meta-item b { font-weight: 600; color: var(--text); font-variant-numeric: tabular-nums; }
.alert { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 10px; font-size: var(--font-size-md); }
.alert-icon { flex: none; margin-top: 3px; }
.status-line { margin: 0 0 10px; font-size: var(--font-size-sm); }
.invalid-line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.recovery { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 0 0 12px; }
.toolbar { display: flex; align-items: center; gap: 8px; margin: 0 0 10px; }
.filter { display: inline-flex; align-items: center; gap: 6px; flex: 0 1 320px; min-width: 0; }
.filter-icon { color: var(--text-subtle); }
.filter input { width: 100%; height: var(--control-height); min-height: var(--control-height); padding: 4px 10px; }
.grants-scroll { max-width: 100%; max-height: min(65vh, 620px); overflow: auto; }
.grants { width: 100%; min-width: 860px; }
.grants th,
.grants td {
  box-sizing: border-box;
  padding: 4px 10px;
  border-bottom: 1px solid var(--divider);
  text-align: left;
  vertical-align: middle;
  line-height: 1.45;
}
.grants thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  white-space: nowrap;
  height: 30px;
}
.grants tbody th[scope="row"] { background: var(--bg); font-weight: 600; white-space: nowrap; }
.grants tbody th[scope="row"] small { display: block; font-weight: 400; font-size: var(--font-size-xs); color: var(--text-muted); font-family: var(--font-mono); }
.grants .member-name { display: block; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
.grants tbody tr:hover > th[scope="row"],
.grants tbody tr:hover > td { background: var(--hover); }
.grants tbody tr.is-ineligible > th[scope="row"],
.grants tbody tr.is-ineligible > td { color: var(--text-muted); }
.grants tbody tr.is-ineligible .member-name { font-weight: 500; }
.grants td.reason { min-width: 260px; max-width: 420px; font-size: var(--font-size-sm); }
.grants td.reason small { display: block; font-family: var(--font-mono); font-size: var(--font-size-xs); color: var(--text-subtle); }
.grants .grant-col { width: 1%; text-align: center; white-space: nowrap; }
.grants .grant-col input { margin: 0; }
.empty-icon { font-size: 20px; color: var(--text-subtle); }
.loading-state { display: flex; flex-direction: column; gap: 10px; }
.skeleton { display: grid; gap: 6px; }
.skeleton-row { height: 30px; border-radius: var(--radius-xs); background: var(--sunken); }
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
</style>
