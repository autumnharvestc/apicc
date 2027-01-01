<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { AdoptionDetail } from "../../ai/adoption.js";
import { sensitiveCaseKey } from "../../ai/caseParameters.js";
import AiAssertionDetails from "./AiAssertionDetails.vue";

defineProps<{ detail: AdoptionDetail }>();
const {locale,t}=useI18n();
const tr=(zh:string,en:string)=>locale.value.startsWith("en") ? en : zh;
function value(text:string) {
  if(text==="")return tr("空字符串","Empty string");
  return text;
}
</script>

<template>
  <details class="adopted-details" data-testid="ai-adoption-detail">
    <summary>{{tr("查看变更","View changes")}}</summary>
    <div class="adopted-read">
      <strong>{{tr("采用时的内容","As applied")}}</strong>
      <template v-if="detail.editedFrom">
        <span> · {{tr("用户修改","Edited by user")}}</span>
        <details v-if="detail.editedFrom.model || detail.editedFrom.reason">
          <summary>{{tr("原始建议，仅供参考","Original suggestion for reference")}}</summary>
          <strong v-if="detail.editedFrom.model">{{detail.editedFrom.model}}</strong>
          <p v-if="detail.editedFrom.reason">{{detail.editedFrom.reason}}</p>
        </details>
      </template>
      <span v-if="detail.model"> · {{detail.model}}</span>
      <p v-for="(why,i) in detail.reasons" :key="i">{{t("ai.reason")}} · {{why}}</p>
      <table v-if="detail.fields?.length">
        <thead><tr><th>{{tr("字段","Field")}}</th><th v-if="detail.basis==='request'">{{tr("原值","Before")}}</th><th>{{tr("采用后","After")}}</th></tr></thead>
        <tbody>
          <tr v-for="field in detail.fields" :key="field.name">
            <td>{{field.name}}</td>
            <td v-if="detail.basis==='request'">{{field.before===undefined?'—':sensitiveCaseKey(field.name)?'•••':value(field.before)}}</td>
            <td>{{field.action==='omit'?tr("不发送","Omit"):field.action==="null"?"null":sensitiveCaseKey(field.name)?'•••':value(field.after)}}
              <small v-if="detail.basis==='extract'"> · {{field.action==='optional' ? tr('可选，缺失时跳过','Optional, skip if missing') : tr('必需','Required')}}</small>
            </td>
          </tr>
        </tbody>
      </table>
      <AiAssertionDetails v-for="rule in detail.assertions" :key="rule.id" :assertion="rule" />
      <span v-if="detail.scripts">{{tr("已纳入脚本","Included scripts")}} · {{detail.scripts}}</span>
    </div>
  </details>
</template>

<style scoped>
.adopted-details{margin:4px 0;flex-basis:100%;min-width:0;max-width:100%;overflow-wrap:anywhere}
summary{cursor:pointer;color:var(--accent);font-size:12px}
.adopted-read{padding:10px 12px;margin:6px 0;background:var(--control-bg);border:1px solid var(--border);border-radius:6px;max-height:18rem;overflow:auto}
table{width:100%;text-align:left;border-collapse:collapse;table-layout:fixed}
th,td{padding:6px 8px;border-bottom:1px solid var(--border)}
</style>
