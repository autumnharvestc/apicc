<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { z } from 'zod';
import type { AdminClient } from '../api/client.js';

const props = defineProps<{client: AdminClient;workspaceId:string;projectId?:string}>();
const {locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value.startsWith('zh')?zh:en;
const purposes=['case-suggestion','assertion-suggestion','report-analysis'] as const;
const modes=['disabled','inherit','approved','gateway'] as const;
const labels:Record<string,[string,string]>={
  disabled:['禁止外发','Block outbound requests'],inherit:['继承工作区','Inherit workspace policy'],approved:['仅批准的模型','Approved models only'],
  gateway:['仅企业网关','Enterprise gateway only'],personal:['个人连接，仅可编辑成员','Personal connections for editing roles'],
  'case-suggestion':['建议用例','Suggest cases'],'assertion-suggestion':['建议断言','Suggest assertions'],'report-analysis':['分析报告','Analyze reports'],
  'openai-chat-completions':['Chat Completions','Chat Completions'],'openai-responses':['Responses','Responses'],'anthropic-messages':['Messages','Messages'],
  pending:['发送中，结果待确认','Sent, outcome pending'],saved:['已保存','Saved'],revoked:['已撤权，结果未交付','Access revoked, result withheld'],
  quota:['已达月度上限','Monthly limit reached'],policy:['策略变更','Policy change'],success:['模型已响应','Model responded'],
  failed:['请求失败','Request failed'],denied:['未获批准','Denied'],
};
const label=(key:string)=>labels[key]?tr(...labels[key]):key;
const cents=(n:number)=>tr((n/100).toFixed(2)+' 元','CNY '+(n/100).toFixed(2));
const bytes=(n:number)=>n+tr(' 字节',' bytes');
const time=(v:string)=>new Date(v).toISOString().replace('T',' ').replace('Z',' UTC');
const ruleSchema=z.object({
  mode:z.enum(modes),targets:z.array(z.string()),purposes:z.array(z.enum(purposes)),allowBody:z.boolean(),allowEditors:z.boolean(),
  viewerAnalysis:z.boolean(),approvalRequired:z.boolean(),approved:z.array(z.string()),monthlyCalls:z.number().int().positive(),
  monthlyCents:z.number().int().nonnegative(),retentionDays:z.number().int().min(1).max(365),
});
const schema=z.object({
  revision:z.number(),parentRevision:z.number(),rule:ruleSchema.nullable(),parent:ruleSchema.nullable(),requireGateway:z.boolean(),
  targets:z.array(z.object({id:z.string(),model:z.string(),baseUrl:z.string(),protocol:z.string(),gateway:z.boolean(),cents:z.number()})),
  usage:z.object({period:z.string(),calls:z.number(),cents:z.number(),inputBytes:z.number()}),
  audit:z.array(z.object({purpose:z.string(),actorId:z.string(),projectId:z.string(),target:z.string(),outcome:z.string(),
    cents:z.number(),inputBytes:z.number(),occurredAt:z.string().datetime()})),
});
type Rule=z.infer<typeof ruleSchema>;
const view=ref<z.infer<typeof schema>>();
const draft=ref<Rule>();
const busy=ref(false), saved=ref(false), error=ref(''), actor=ref(''), approved=ref('');
const conflict=computed(()=>error.value==='ai_changed');
const path=computed(()=>'/workspaces/'+encodeURIComponent(props.workspaceId)+(props.projectId?'/projects/'+encodeURIComponent(props.projectId):'')+'/ai-policy');
const targets=computed(()=>view.value?.targets.filter(route=>(draft.value?.mode!=='gateway'||route.gateway)
  && (!view.value?.parent || view.value.parent.targets.includes(route.id)))??[]);
const canEnable=computed(()=>view.value?.parent?.mode!=='disabled');
const requiredGateway=computed(()=>view.value?.requireGateway||view.value?.parent?.mode==='gateway');
const errorText=computed(()=>{
  if(conflict.value)return tr('版本已变化，请重新加载后核对。','The policy changed. Reload and review it.');
  if(error.value==='ai_ceiling')return tr('不能放宽工作区限制，请对照上限修改。','Project settings cannot exceed the workspace limits.');
  if(error.value==='ai_invalid')return tr('请核对目标、用途、批准成员及配额。','Check the destinations, purposes, approved members and quotas.');
  if(error.value==='forbidden')return tr('需要此范围的管理权限。','You need permission to manage this scope.');
  return tr('无法确认结果，请重新加载。','Result unavailable. Reload to check.');
});
function reset(){
  const v=view.value;
  if(!v)return;
  const base:Rule={mode:'disabled',targets:[],purposes:[],allowEditors:true,viewerAnalysis:false,allowBody:false,
    approvalRequired:false,approved:[],monthlyCalls:100,monthlyCents:1000,retentionDays:30};
  const r=v.rule??(props.projectId?{...(v.parent??base),mode:'inherit' as const}:base);
  draft.value={...r,targets:[...r.targets],purposes:[...r.purposes]};
  approved.value=r.approved.join(', ');
  saved.value=false;
}
let generation=0;
async function request(action:'read'|'save'|'audit'){
  if(busy.value)return;
  const current=++generation;
  const v=view.value, d=draft.value;
  busy.value=true; saved.value=false; error.value='';
  try {
    let body;
    if(action==='save' && d&&v){
      const active=d.mode==='approved'||d.mode==='gateway';
      const rule={...d,targets:active?d.targets.filter(id=>targets.value.some(t=>t.id===id)):[],
        approved:active&&d.approvalRequired?approved.value.split(/[\s,，]+/).filter(Boolean):[]};
      if(!ruleSchema.safeParse(rule).success||active&&(!rule.targets.length||!d.purposes.length)){
        error.value='ai_invalid';return;
      }
      body={expectedRevision:v.revision,parentRevision:v.parentRevision,rule};
    }
    const query=action==='audit'&&actor.value.trim()?{actorId:actor.value.trim()}:undefined;
    const data=schema.parse(await props.client.request({method:body?'PUT':'GET',path:path.value,schema,body,query}));
    if(current!==generation)return;
    if(action==='audit'&&v){
      if(v.revision!==data.revision||v.parentRevision!==data.parentRevision){error.value='ai_changed';return;}
      v.audit=data.audit; v.usage=data.usage;return;
    }
    actor.value=''; view.value=data; reset(); saved.value=action==='save';
  } catch(e){
    if(current!==generation)return;
    const failure=e as {code?:string;status?:number};
    error.value=failure.code??'unknown';
    if(failure.status===403||failure.status===401){view.value=undefined;draft.value=undefined;approved.value='';error.value='forbidden';}
  } finally {if(current===generation)busy.value=false;}
}
watch(()=>[props.client,path.value],()=>{
  busy.value=false;view.value=undefined;draft.value=undefined;approved.value='';actor.value='';
  void request('read');
},{immediate:true,flush:'sync'});
</script>

<template>
  <section class="admin-page ai-policy" data-testid="ai-policy">
    <header class="page-head">
      <div><h2 class="page-title">{{ tr('AI 外发','AI outbound') }}</h2>
        <p class="page-sub">{{ tr('工作区','Workspace') }} {{ workspaceId }}
          <template v-if="projectId"> · {{ tr('项目','Project') }} {{ projectId }}</template>
          <template v-if="view"> · {{ tr('版本','Revision') }} {{ view.revision }}</template>
        </p>
      </div>
      <button type="button" :disabled="busy" @click="request('read')">{{ tr('重新加载','Reload') }}</button>
    </header>
    <p v-if="error" role="alert" class="alert">{{ errorText }}</p>
    <p v-if="saved" role="status">{{ tr('已保存，旧预览已失效。','Saved. Earlier previews have expired.') }}</p>
    <template v-if="view && draft">
      <section class="summary">
        <div><strong>{{ tr('当前策略','Current policy') }}</strong>
          {{ label(view.rule && view.rule.mode!=='inherit'?view.rule.mode:view.parent?.mode??(view.requireGateway?'disabled':'personal')) }}
        </div>
        <div><strong>{{ view.usage.period }} UTC</strong>{{ view.usage.calls }} {{ tr('次请求','requests') }} · {{ bytes(view.usage.inputBytes) }} · {{ cents(view.usage.cents) }}</div>
        <div v-if="view.parent"><strong>{{ tr('工作区上限','Workspace limits') }} · {{ label(view.parent.mode) }}</strong>
          {{ view.parent.monthlyCalls }} {{ tr('次/月','requests/month') }} · {{ cents(view.parent.monthlyCents) }} · {{ view.parent.retentionDays }} {{ tr('天','days') }}
        </div>
      </section>
      <form @submit.prevent="request('save')" @input="saved=false">
        <fieldset :disabled="busy||conflict">
          <label>{{ tr('外发方式','Outbound policy') }}
            <select v-model="draft.mode">
              <option v-if="projectId" value="inherit">{{ label('inherit') }}</option>
              <option value="disabled">{{ label('disabled') }}</option>
              <option :disabled="!canEnable || requiredGateway" value="approved">{{ label('approved') }}</option>
              <option :disabled="!canEnable" value="gateway">{{ label('gateway') }}</option>
            </select>
          </label>
          <template v-if="draft.mode==='gateway'||draft.mode==='approved'">
            <h3>{{ tr('批准的地址与模型','Approved destinations and models') }}</h3>
            <p v-if="!targets.length">{{ tr('没有可用目标，请联系部署管理员。','No destinations are available. Contact the deployment administrator.') }}</p>
            <label v-for="route of targets" :key="route.id" class="destination">
              <input v-model="draft.targets" type="checkbox" :value="route.id">
              <span><strong>{{ route.model }}</strong> · {{ route.id }} · {{ label(route.protocol) }} · {{ cents(route.cents) }}{{ tr('/次',' per request') }}
                <small>{{ route.baseUrl }}</small></span>
            </label>
            <h3>{{ tr('用途和权限','Purposes and access') }}</h3>
            <div class="choices">
              <label v-for="purpose of purposes" :key="purpose"><input v-model="draft.purposes" type="checkbox" :value="purpose"
                :disabled="!!view.parent&&!view.parent.purposes.includes(purpose)">{{ label(purpose) }}</label>
              <label><input v-model="draft.allowBody" data-testid="ai-body" type="checkbox" :disabled="view.parent?.allowBody===false">{{ tr('允许明确选择的正文','Allow selected bodies') }}</label>
              <label><input v-model="draft.allowEditors" data-testid="ai-editors" type="checkbox" :disabled="view.parent?.allowEditors===false">{{ tr('允许编辑者调用','Allow editors') }}</label>
              <label><input v-model="draft.viewerAnalysis" type="checkbox" :disabled="!!projectId&&!view.parent?.viewerAnalysis">{{ tr('查看者可分析有权读取的报告','Viewers can analyze readable reports') }}</label>
            </div>
            <label><input v-model="draft.approvalRequired" type="checkbox" :disabled="view.parent?.approvalRequired">{{ tr('仅允许逐人批准的成员','Require individual approval') }}</label>
            <label v-if="draft.approvalRequired">{{ tr('批准的成员 ID，逗号分隔，留空禁止所有成员','Approved member IDs, comma-separated. Empty blocks everyone.') }}
              <input v-model="approved" type="text" pattern="[0-9,\s，]*">
            </label>
          </template>
          <div v-if="draft.mode!=='inherit'" class="choices">
            <template v-if="draft.mode!=='disabled'">
              <label>{{ tr('每月请求次数','Requests per month') }}<input v-model.number="draft.monthlyCalls" type="number" min="1" :max="view.parent?.monthlyCalls" required></label>
              <label>{{ tr('每月费用上限（分）','Monthly budget (CNY cents)') }}<input v-model.number="draft.monthlyCents" type="number" min="0" :max="view.parent?.monthlyCents" required></label>
            </template>
            <label>{{ tr('审计保留天数','Audit retention in days') }}<input v-model.number="draft.retentionDays" type="number" min="1" :max="view.parent?.retentionDays??365" required></label>
          </div>
          <p class="hint">{{ tr('按每次转发的固定费率计入月度配额，包括重试和未返回结果的请求。审批不授予编辑和执行权限。','Each dispatch counts at the configured rate, including retries and incomplete requests. Approval grants no editing or execution rights.') }}</p>
          <div class="actions">
            <button type="submit" class="primary">{{ tr('保存','Save') }}</button>
            <button type="button" @click="reset">{{ tr('取消修改','Cancel changes') }}</button>
          </div>
        </fieldset>
      </form>
      <section class="audit">
        <h3>{{ tr('最近 100 条审计记录','Latest 100 audit events') }}</h3>
        <div class="actions">
          <label>{{ tr('成员 ID','Member ID') }}<input v-model="actor" type="text" inputmode="numeric"></label>
          <button type="button" :disabled="busy||conflict||!/^\d*$/.test(actor)" @click="request('audit')">{{ tr('筛选','Filter') }}</button>
        </div>
        <div class="audit-scroll" v-if="view.audit.length">
          <table><thead><tr><th v-for="heading of [tr('时间','Time'),tr('成员 / 项目','Member / Project'),tr('用途','Purpose'),tr('目标','Target'),tr('结果','Result'),tr('用量','Usage')]" :key="heading">{{ heading }}</th></tr></thead>
            <tbody><tr v-for="(row,index) in view.audit" :key="index">
              <td>{{ time(row.occurredAt) }}</td><td>{{ row.actorId }} / {{ row.projectId==='0'?tr('工作区','Workspace'):row.projectId }}</td>
              <td>{{ label(row.purpose) }}</td><td>{{ row.target||'—' }}</td><td>{{ label(row.outcome) }}</td>
              <td>{{ bytes(row.inputBytes) }} · {{ cents(row.cents) }}</td>
            </tr></tbody>
          </table>
        </div>
        <p v-else>{{ tr('此范围内暂无记录。','No events in this scope.') }}</p>
      </section>
    </template>
  </section>
</template>

<style scoped>
.ai-policy { min-width:0; overflow-wrap:anywhere; line-height:1.55; }
.page-head { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:16px; }
.page-title { margin:0 0 4px; font-size:20px; }
.page-sub, .hint, small { color:#53627a; }
[role=status], .alert { margin-bottom:12px; color:#136846; }
.alert { color:#b42318; }
button { padding:5px 14px; min-height:32px; border-radius:6px; border:1px solid #d7dfed; background:#fff; color:inherit; cursor:pointer; }
button:hover:enabled { color:#4852df; border-color:#4852df; }
button.primary:enabled { background:#4852df; color:white; border-color:#4852df; }
button:disabled { opacity:.56; cursor:default; }
input[type=checkbox] { accent-color:#4852df; }
.ai-policy :is(label,select,button,fieldset,form,.summary,.summary>div,.choices,.actions,.audit) { min-width:0; max-width:100%; box-sizing:border-box; }
.summary, fieldset, .audit { background:white; }
fieldset, .audit { grid-template-columns:minmax(0,1fr); }
@media (max-width:640px) {
  .ai-policy :is(.summary,fieldset,.audit) { padding:10px; }
  .ai-policy select { width:100%; }
}
.summary, .actions, label { display:flex; gap:10px; flex-wrap:wrap; align-items:center; }
.summary, fieldset, .audit { border:1px solid var(--border,#cbd5e1); border-radius:10px; padding:16px; margin:0 0 14px; min-width:0; }
.summary { justify-content:space-between; }
.summary strong, small { display:block; }
fieldset, .audit { display:grid; gap:14px; }
h3, p { margin:0; }
h3 { font-size:15px; }
.choices { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(230px,100%),1fr)); gap:10px; }
.destination { display:grid; grid-template-columns:auto 1fr; }
input:not([type=checkbox]), select { min-width:0; max-width:100%; padding:6px; border:1px solid var(--border,#cbd5e1); border-radius:6px; color:inherit; background:inherit; }
input[type=number] { width:100px; }
.audit-scroll { min-width:0; max-width:100%; overflow:auto; max-height:370px; }
table { white-space:nowrap; width:100%; text-align:left; border-collapse:collapse; }
td, th { padding:8px 12px; border-bottom:1px solid var(--border,#cbd5e1); }
</style>
