<script setup lang="ts">
/**
 * 协作能力表（front-rebuild 表现层重做）：
 * 能力点 / 本层模式 / 生效结果 / 来源 / 角色下限 / 权限原因 / 待保存修改 同表呈现。
 * 模式（继承 / 允许 / 拒绝）与生效结果用胶囊区分，来源、角色下限与原因用次级文字；
 * 表头吸顶、行高 30px，能力码悬停可见原始码；可编辑单元格有默认 / 悬停 / 焦点 / 禁用态，
 * 草稿值与已保存值分列显示，有草稿的行带左侧强调条。
 * props 名与类型、emit 事件名与载荷、data-testid / aria-label、v-model 与禁用条件一律不变。
 */
import {computed} from 'vue';
import type {CapabilityRow,CapabilityMode,PolicyScope} from '../api/collaboration.js';
import PolicyChanges from './PolicyChanges.vue';
import {useI18n} from 'vue-i18n';
const props=defineProps<{rows:CapabilityRow[];draft:Record<string,CapabilityMode>;defaults?:Partial<Record<string,CapabilityMode>>;disabled?:boolean;saving?:boolean;scope?:PolicyScope}>();
defineEmits<{save:[];cancel:[]}>();
const {t,te}=useI18n();
function label(code:string){const key=`collaboration.accessCodes.${code.replaceAll('.','_')}`;return te(key)?t(key):`${t('collaboration.unknown')} (${code})`;}
function local(row:CapabilityRow){return props.defaults!==undefined?props.defaults[row.code]??'inherit':row.mode;}
function roleFloor(row:CapabilityRow){return te('scheduling.roles.'+row.roleFloor)?t('scheduling.roles.'+row.roleFloor):row.roleFloor;}
/** 模式胶囊色（纯展示）：显式允许 / 拒绝分别用通过 / 失败色，继承保持中性。 */
function modeClass(mode:string){return mode==='allow'?'pill-pass':mode==='deny'?'pill-fail':'';}
/** 权限原因胶囊色（纯展示）：生效被拒时用失败色，否则次级文字。 */
function reasonClass(row:CapabilityRow){return row.effective?'':'pill-fail';}
/** 行状态（纯展示）：有未保存草稿 → 左侧强调条。 */
function isDirty(row:CapabilityRow){return props.draft[row.code]!==undefined;}
const changes=computed(()=>props.rows.filter(isDirty).map(row=>({
  field:label(row.code),before:label(local(row)),after:label(props.draft[row.code])
})));
</script>

<template>
  <div class="access-table" :class="{ 'is-disabled': disabled }">
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{{t('collaboration.capability')}}</th>
            <th scope="col">{{t('collaboration.local')}}</th>
            <th scope="col">{{t('collaboration.effective')}}</th>
            <th scope="col">{{t('collaboration.source')}}</th>
            <th scope="col">{{t('collaboration.roleFloor')}}</th>
            <th scope="col">{{t('collaboration.permissionReason')}}</th>
            <th scope="col">{{t('collaboration.draft')}}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.code" :data-testid="`capability-${row.code}`" :class="{ 'is-dirty': isDirty(row), 'is-denied': !row.effective }">
            <th scope="row" :title="row.code">{{label(row.code)}}</th>
            <td><span class="pill" :class="modeClass(local(row))">{{label(local(row))}}</span></td>
            <td><span class="pill" :class="row.effective?'pill-pass':'pill-fail'">{{label(row.effective?'allow':'deny')}}</span></td>
            <td class="muted">{{label(row.source)}}</td>
            <td class="muted">{{roleFloor(row)}}</td>
            <td><span class="pill" :class="reasonClass(row)">{{label(row.reason)}}</span></td>
            <td>
              <div class="draft-cell">
                <select :value="draft[row.code]??''" @change="draft[row.code]=($event.target as HTMLSelectElement).value as CapabilityMode" :disabled="disabled" :aria-label="label(row.code)" :data-testid="`capability-input-${row.code}`">
                  <option disabled value="">{{t('collaboration.keep')}}</option>
                  <option v-for="mode in ['inherit','allow','deny']" :key="mode" :value="mode" :disabled="mode==='allow' && !defaults && ['role-floor','directory-policy'].includes(row.reason)">{{label(mode)}}</option>
                </select>
                <span v-if="draft[row.code]" class="pill pill-info">{{label(draft[row.code]!)}}</span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <PolicyChanges v-if="scope && defaults" :scope="scope" :changes="changes" kind="access" :busy="saving" @cancel="$emit('cancel')"/>
    <div class="access-foot">
      <p class="hint">{{t('collaboration.permissionHint')}}</p>
      <button :disabled="disabled || saving" class="primary-action" data-testid="capability-save" :aria-busy="!!saving" :aria-label="t('collaboration.saveAccessLabel')" @click="$emit('save')">{{ t(saving ? 'common.saving' : 'collaboration.save') }}</button>
    </div>
  </div>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.access-table { min-width: 0; }
.table-scroll { max-width: 100%; max-height: min(60vh, 560px); overflow: auto; }
table { width: 100%; min-width: 715px; border-collapse: separate; border-spacing: 0; }
thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 30px;
  padding: 0 10px;
  border-bottom: 1px solid var(--border);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
}
tbody th,
tbody td {
  height: 30px;
  padding: 3px 6px;
  border-bottom: 1px solid var(--divider);
  text-align: left;
  vertical-align: middle;
  white-space: nowrap;
}
tbody th[scope="row"] {
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  font-weight: 600;
}
tbody tr:hover > th,
tbody tr:hover > td { background: var(--hover); }
tbody tr:last-child > th,
tbody tr:last-child > td { border-bottom: 0; }
tbody tr.is-dirty > th { box-shadow: inset 3px 0 0 var(--accent); }
tbody tr.is-denied > th,
tbody tr.is-denied > td { color: var(--text-muted); }
.muted { color: var(--text-muted); }
.draft-cell { display: flex;flex-wrap:wrap; align-items: center; gap: 6px; }
.draft-cell select {
  width: 110px;
  height: 26px;
  min-height: 26px;
  padding: 2px 8px;
  font-size: var(--font-size-sm);
}
.draft-cell select:not(:disabled):hover {
  border-color: var(--accent-border);
  background: var(--accent-weak);
}
.draft-cell select:focus-visible {
  border-color: var(--accent);
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.draft-cell select:disabled { background: var(--panel); color: var(--text-subtle); }
.is-disabled .table-scroll { opacity: 0.72; }
.access-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  margin-top: 10px;
}
.access-foot .hint { margin: 0; flex: 1 1 320px; min-width: 0; }
.access-foot button { flex: none; }
</style>
