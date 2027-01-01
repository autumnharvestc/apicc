<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from "vue-i18n";
import type { ApiRequest } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";
const props=defineProps<{ai:AiStore; override?:ApiRequest; parameters:Record<string,string>}>();
const {locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value.startsWith("en") ? en : zh;
const safe=(name:string)=>!/auth|secret|cookie|signature|passw|api[-_]?key|token|session|credential|private|bearer|密钥|凭据|令牌|密码/i.test(name);
function values(request?:ApiRequest) {
  const cells=new Map<string, {label:string;value:string;name:string}>();
  if(!request)return cells;
  for(const [key,label] of [["pathParams",tr("路径","Path")],["query",tr("查询","Query")],["headers",tr("请求头","Header")]] as const){
    for(const field of request[key]){
      if(field.kind!=="inline" || !safe(field.name))continue;
      const raw=field.value??"";
      const value=!field.enabled ? tr("已停用","Disabled") : raw===""?'""':
        /^(?:-?\d{1,8}(?:\.\d+)?|true|false|\{\{[\w-]+\}\})$/.test(raw)&&safe(raw) ? raw:"•••";
      cells.set(field.id,{label, value, name:field.name});
    }
  }
  return cells;
}
const source=computed(()=>props.ai.reviewRequest);
const applied=computed(()=>props.override ?? source.value?.saved ?? source.value?.current);
function route(request?:ApiRequest) {
  if(!request)return "—";
  return [("method" in request ? request.method : request.protocol),request.path?.split(/[?#]/)[0]].filter(Boolean).join(" ");
}
const rows=computed(()=>{
  const before=values(source.value?.saved), current=values(source.value?.current);
  const next=values(applied.value);
  return [...new Set([...before.keys(),...current.keys(),...next.keys()])].map(id=>{
    const entry=next.get(id)??current.get(id)??before.get(id)!;
    const prior=before.get(id)?.value, draft=current.get(id)?.value, output=next.get(id)?.value;
    const variable=output?.match(/^\{\{([\w-]+)\}\}$/)?.[1];
    const generated=variable&&Object.hasOwn(props.parameters,variable) ? props.parameters[variable] : undefined;
    const changed = generated !== undefined || prior !== draft || draft !== output ||
      before.get(id)?.name !== current.get(id)?.name || current.get(id)?.name !== next.get(id)?.name ||
      draft === "•••" && (!!props.override || !!source.value?.current);
    return {id,...entry, prior, draft, output:generated ?? output, changed, inherits:next.has(id) && !props.override && generated===undefined};
  });
});
const routeChanged=computed(()=>route(source.value?.saved)!==route(source.value?.current) ||
  route(source.value?.current)!==route(applied.value));
const showAll=ref(false);
const changed=computed(()=>rows.value.filter(item=>item.changed));
const compact=computed(()=>changed.value.length>0 || routeChanged.value ? changed.value : rows.value.slice(0,2));
const visible=computed(()=>showAll.value ? rows.value : compact.value);
</script>
<template>
  <section v-if="applied && (rows.length || routeChanged)" class="inherited">
    <table class="ar-table" data-testid="ai-case-request-details">
      <thead><tr><th>{{tr("字段","Field")}}</th><th>{{tr("已保存","Saved")}}</th><th>{{tr("当前草稿","Draft")}}</th><th>{{tr("采用后","After")}}</th></tr></thead>
      <tbody>
      <tr v-if="routeChanged"><td>{{tr("请求","Request")}}</td>
        <td>{{route(source?.saved)}}</td><td>{{route(source?.current)}}</td>
        <td>{{route(applied)}} <small>{{override?tr("用例覆盖","Case override"):tr("继承接口","From API")}}</small></td></tr>
      <tr v-for="r in visible" :key="r.id">
        <td>{{r.name}} <small>{{r.label}}</small></td>
        <td>{{r.prior??"—"}}</td><td>{{r.draft??"—"}}</td>
        <td>{{r.output??"—"}} <small v-if="r.inherits">{{tr("继承","Inherited")}}</small></td>
      </tr></tbody>
    </table>
    <button v-if="compact.length<rows.length" type="button" :aria-expanded="showAll" @click="showAll=!showAll">
      {{showAll?tr("收起","Show less"):tr("全部请求参数","All request fields")+' · '+rows.length}}
    </button>
  </section>
</template>
<style scoped>
.inherited small{margin-left:4px}
.ar-pane .inherited button:not(.ant-btn){border:none;box-shadow:none;background:none;color:var(--accent);padding:4px 0;font-size:12px}
.inherited td:last-child{color:var(--accent)}
</style>
