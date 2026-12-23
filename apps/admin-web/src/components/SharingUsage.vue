<script setup lang="ts">
import {ref} from 'vue';
import {useI18n} from 'vue-i18n';
import type {CollaborationApi} from '../api/collaboration.js';
const props=defineProps<{workspaceId:string;projectId:string;api:CollaborationApi}>();
const {t,locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='zh-CN'?zh:en;
const usage=ref<Awaited<ReturnType<CollaborationApi['projectUsage']>>>();
const busy=ref(false),failed=ref(false);
const labels={storage:'maxProjectStorageBytes',previews:'maxPreviewsPerProject',copies:'maxProjectVersions',uploads:'maxMemberUploadRecords',external:'maxProjectActiveGrants'};
const amount=(value:number,field:string)=>value.toLocaleString(locale.value)+(field==='storage'?' B':'');
async function read(){
  if(busy.value)return;
  busy.value=true;usage.value=undefined;failed.value=false;
  try {usage.value=await props.api.projectUsage({workspaceId:props.workspaceId,projectId:props.projectId});}
  catch {failed.value=true;}
  finally{busy.value=false;}
}
</script>
<template>
  <section class="usage">
    <button :disabled="busy" data-testid="usage-refresh" @click="read">{{tr('核对项目额度和留存','Review project usage and retention')}}</button>
    <span role="alert" v-if="failed">{{tr('无法读取额度，请核对权限后重试','Usage unavailable. Check access and retry.')}}</span>
    <template v-if="usage">
      <p>{{tr('读取时间','Checked')}} {{new Date(usage.observedAt).toLocaleString(locale)}} · {{tr('活动引用','Active references')}} {{usage.references}} · {{tr('Mock 日志条数','Mock log entries')}} {{usage.mockLogs}} · {{tr('已计入审计预留','Audit reserve included')}} {{amount(usage.reserved,'storage')}}</p>
      <div class="scroll">
        <table>
          <thead><tr>
            <th>{{tr('项目额度','Project quota')}}</th>
            <th>{{tr('已用','Used')}}</th>
            <th>{{tr('上限','Limit')}}</th>
            <th>{{tr('剩余','Remaining')}}</th>
            <th>{{t('collaboration.source')}}</th>
          </tr></thead>
          <tbody><tr v-for="(label,key) in labels" :key="key" :data-testid="'usage-'+key">
            <th scope="row">{{t('collaboration.fields.'+label)}}</th>
            <td>{{amount(usage[key].used,key)}}</td>
            <td>{{amount(usage[key].limit,key)}}</td>
            <td>{{amount(Math.max(0,usage[key].limit-usage[key].used),key)}}</td>
            <td>{{t('collaboration.sources.'+usage[key].source)}}</td>
          </tr></tbody>
        </table>
      </div>
      <p>{{tr('项目余额不包含个人与全局限制。已取消的预览不占待处理名额，服务器仍可保留内容。活动引用会阻止对应记录被清理。','Personal and global limits also apply. Cancelled previews release pending slots. Content can remain on the server, and active references protect records from cleanup.')}}</p>
    </template>
  </section>
</template>
<style scoped>
.usage { margin:12px 0; font-size:var(--font-size-sm); }
button { color:var(--accent); border:1px solid var(--border); background:var(--bg); padding:6px 10px; border-radius:var(--radius-md); cursor:pointer; }
.scroll { overflow:auto; }
table { width:100%; text-align:left; font-variant-numeric:tabular-nums; border-collapse:collapse; }
td,th { white-space:nowrap; padding:8px; border-bottom:1px solid var(--divider); }
thead { background:var(--bg); }
p { color:var(--text-secondary); }
</style>
