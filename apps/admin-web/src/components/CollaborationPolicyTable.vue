<script setup lang="ts">
/**
 * 协作策略字段表（front-rebuild 表现层重做）：
 * 默认值 / 本层覆盖 / 生效值 / 来源 / 合法范围 / 待保存修改 / 生效范围 同表呈现。
 * 来源用胶囊区分（项目 / 工作区 / 平台 / 部署 / 上级 / 并集），本层覆盖为空时标为继承；
 * 部署只读项禁用输入并给出只读原因；行内「恢复继承」在悬停或键盘聚焦时出现（触屏常显）。
 * props 名与类型、全部 data-testid / aria-label、取值与禁用口径不变。
 */
import type { CollaborationPolicy } from '@apitern/execution/client/collaboration';
import {useI18n} from 'vue-i18n';
import {LockOutlined, RollbackOutlined} from '@ant-design/icons-vue';
const props=defineProps<{policy:CollaborationPolicy;draft:Record<string,unknown>}>();
const {t}=useI18n();
const readOnly=new Set(['deploymentMaxStorageBytes','deploymentPublicReadRps','deploymentPublicReadInFlight','deploymentMockRps','deploymentMockInFlight','deploymentMaxActiveGrants','maxPreviewsGlobal','rpcConnectTimeoutMs','rpcCallTimeoutMs','rpcMaxMessageBytes','nodeCacheBytes']);
function value(v:unknown):string{return v===null?t('collaboration.inherit'):typeof v==='boolean'?t(v?'collaboration.on':'collaboration.off'):Array.isArray(v)?v.join(' · ')||t('collaboration.empty'):String(v);}
function list(code:string,local:unknown){return (props.draft[code]??local??[]) as string[];}
function item(code:string,local:unknown,index:number,event:Event){const next=[...list(code,local)];next[index]=(event.target as HTMLInputElement).value;props.draft[code]=next;}
function input(code:string,event:Event){props.draft[code]=(event.target as HTMLInputElement).valueAsNumber;}
function linked(code:string){return props.policy.settings.find(row=>row.code===(code==='defaultShareDurationMs'?'maxShareDurationMs':'maxPageSize'))?.effective;}
/** 来源胶囊色（纯展示）。 */
function sourceClass(source:string){return source==='project'?'pill-accent':source==='workspace'||source==='platform'?'pill-info':source==='deployment'||source==='upper-ceiling'?'pill-warn':'';}
/** 行状态（纯展示）：有未保存草稿 → 左侧强调条。 */
function rowState(code:string){return props.draft[code]!==undefined?'is-dirty':'';}
</script>

<template>
  <div class="table-scroll policy-scroll" data-testid="collaboration-policy-scroll">
    <table>
      <thead>
        <tr>
          <th scope="col">{{t('collaboration.parameter')}}</th>
          <th scope="col">{{t('collaboration.default')}}</th>
          <th scope="col">{{t('collaboration.local')}}</th>
          <th scope="col">{{t('collaboration.effective')}}</th>
          <th scope="col">{{t('collaboration.source')}}</th>
          <th scope="col">{{t('collaboration.range')}}</th>
          <th scope="col">{{t('collaboration.draft')}}</th>
          <th scope="col">{{t('collaboration.effect')}}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in policy.settings" :key="row.code" :data-testid="`collaboration-setting-${row.code}`" :class="rowState(row.code)">
          <th scope="row">
            <span class="field-name">{{t(`collaboration.fields.${row.code}`)}}</span>
            <small class="field-unit">{{t(`collaboration.units.${row.unit}`)}}</small>
          </th>
          <td class="num">{{value(row.builtin)}}</td>
          <td>
            <span v-if="row.local===null" class="pill">{{t('collaboration.inherit')}}</span>
            <span v-else class="pill pill-accent">{{value(row.local)}}</span>
          </td>
          <td class="num strong">
            <ul v-if="Array.isArray(row.effective)" class="entry-list"><li v-for="entry in row.effective" :key="entry">{{entry}}</li></ul>
            <span v-else>{{value(row.effective)}}</span>
          </td>
          <td><span class="pill" :class="sourceClass(row.source)">{{t(`collaboration.sources.${row.source}`)}}</span></td>
          <td class="num muted range-cell">
            <template v-if="row.valueType==='integer'||row.valueType==='decimal'">
              <span>{{row.minimum}}–{{row.maximum}} {{t(`collaboration.units.${row.unit}`)}}</span>
              <small v-if="row.code==='defaultShareDurationMs'||row.code==='defaultPageSize'" class="ceiling">{{t('collaboration.currentCeiling')}}: {{linked(row.code)}} {{t(`collaboration.units.${row.unit}`)}}</small>
            </template>
            <template v-else-if="row.valueType==='string-list'">{{row.maxItems}} {{t('collaboration.units.items')}} · {{row.maxItemCodePoints}} {{t('collaboration.characters')}}</template>
            <span v-else>{{t('collaboration.booleanRange')}}</span>
          </td>
          <td class="draft-cell">
            <template v-if="row.valueType==='string-list'">
              <ul class="list-editor">
                <li v-for="(entry,index) in list(row.code,row.local)" :key="index">
                  <input :value="entry" :aria-label="t(`collaboration.fields.${row.code}`)" :data-testid="`collaboration-list-${row.code}-${index}`" @input="item(row.code,row.local,index,$event)"/>
                  <button type="button" class="row-action" @click="draft[row.code]=list(row.code,row.local).filter((_,i)=>i!==index)">{{t('collaboration.remove')}}</button>
                </li>
              </ul>
              <button type="button" class="add-entry" :data-testid="`collaboration-list-add-${row.code}`" @click="draft[row.code]=[...list(row.code,row.local),'']">{{t('collaboration.addEntry')}}</button>
            </template>
            <select v-else-if="row.valueType==='boolean'" :value="draft[row.code]===undefined?'keep':draft[row.code]===null?'inherit':String(draft[row.code])" :data-testid="`collaboration-input-${row.code}`" :aria-label="t(`collaboration.fields.${row.code}`)" @change="draft[row.code]=($event.target as HTMLSelectElement).value==='inherit'?null:($event.target as HTMLSelectElement).value==='keep'?undefined:($event.target as HTMLSelectElement).value==='true'">
              <option value="keep">{{t('collaboration.keep')}}</option>
              <option value="inherit">{{t('collaboration.inherit')}}</option>
              <option value="true">{{t('collaboration.on')}}</option>
              <option value="false">{{t('collaboration.off')}}</option>
            </select>
            <input v-else type="number" :disabled="readOnly.has(row.code)" :value="draft[row.code]===undefined?row.local:draft[row.code]" :min="row.minimum??undefined" :max="row.maximum??undefined" :aria-label="t(`collaboration.fields.${row.code}`)" :data-testid="`collaboration-input-${row.code}`" @input="input(row.code,$event)"/>
            <button v-if="!readOnly.has(row.code)" type="button" class="row-action inherit-action" :data-testid="`collaboration-inherit-${row.code}`" @click="draft[row.code]=null"><RollbackOutlined /> {{t('collaboration.restoreInheritance')}}</button>
            <small v-else class="readonly-note"><LockOutlined /> {{t('collaboration.deploymentOnly')}}</small>
            <small v-if="draft[row.code]!==undefined" class="pending-note">{{t('collaboration.pendingValue')}}: {{value(draft[row.code])}}</small>
          </td>
          <td class="effect">{{t(`collaboration.effects.${row.effect}`)}}</td>
        </tr>
      </tbody>
    </table>
  </div>
  <div class="policy-notes">
    <p class="hint">{{t('collaboration.consentHint')}}</p>
    <p class="hint">{{t('collaboration.corsHint')}}</p>
    <p class="hint">{{t('collaboration.tighteningHint')}}</p>
  </div>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.policy-scroll { max-width: 100%; max-height: min(62vh, 600px); overflow: auto; }
table { width: 100%; min-width: 1180px; border-collapse: separate; border-spacing: 0; }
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
  padding: 5px 10px;
  border-bottom: 1px solid var(--divider);
  text-align: left;
  vertical-align: top;
  white-space: nowrap;
}
tbody th[scope="row"] { font-weight: 600; }
tbody tr:hover > th,
tbody tr:hover > td { background: var(--hover); }
tbody tr:last-child > th,
tbody tr:last-child > td { border-bottom: 0; }
tbody tr.is-dirty > th { box-shadow: inset 3px 0 0 var(--accent); }
.field-name { display: block; }
.field-unit { display: block; margin-top: 2px; font-weight: 400; font-size: var(--font-size-xs); color: var(--text-muted); }
.num { font-variant-numeric: tabular-nums; }
.strong { font-weight: 600; }
.muted { color: var(--text-muted); }
.range-cell { white-space: normal; max-width: 260px; }
.ceiling { display: block; margin-top: 2px; font-size: var(--font-size-xs); color: var(--text-muted); }
.entry-list { margin: 0; padding-left: 16px; max-width: 280px; white-space: normal; overflow-wrap: anywhere; }
.entry-list li { overflow-wrap: anywhere; }
.draft-cell { min-width: 220px; }
.list-editor { list-style: none; margin: 0 0 6px; padding: 0; display: grid; gap: 4px; }
.list-editor li { display: flex; align-items: center; gap: 6px; }
.list-editor input { width: 160px; height: 26px; min-height: 26px; padding: 2px 8px; font-size: var(--font-size-sm); }
.draft-cell > input,
.draft-cell > select { width: 150px; height: 26px; min-height: 26px; padding: 2px 8px; font-size: var(--font-size-sm); }
.draft-cell :is(input, select):not(:disabled):hover { border-color: var(--accent-border); background: var(--accent-weak); }
.draft-cell :is(input, select):focus-visible { border-color: var(--accent); outline: 2px solid var(--accent); outline-offset: 1px; }
.draft-cell :is(input, select):disabled { background: var(--panel); color: var(--text-subtle); }
.row-action,
.add-entry {
  height: 26px;
  min-height: 26px;
  padding: 0 8px;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
  background: var(--bg);
}
.row-action { opacity: 0; transition: opacity var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std); }
tbody tr:hover .row-action,
tbody tr:focus-within .row-action,
tbody tr.is-dirty .row-action,
.row-action:focus-visible { opacity: 1; }
.row-action:not(:disabled):hover,
.add-entry:not(:disabled):hover { color: var(--accent); border-color: var(--accent-border); background: var(--accent-weak); }
.add-entry { border-style: dashed; }
.readonly-note { display: inline-flex; align-items: center; gap: 4px; margin-left: 6px; font-size: var(--font-size-xs); color: var(--text-muted); }
.pending-note { display: block; margin-top: 4px; font-size: var(--font-size-xs); color: var(--accent); }
.effect { min-width: 220px; max-width: 320px; white-space: normal; color: var(--text-secondary); }
.policy-notes { display: grid; gap: 4px; margin: 10px 0 0; }
.policy-notes .hint { margin: 0; }
@media (hover: none) {
  .row-action { opacity: 1; }
}
</style>
