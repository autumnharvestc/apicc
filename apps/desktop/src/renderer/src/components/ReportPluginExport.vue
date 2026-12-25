<script setup lang="ts">
import { ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { ArchiveReporterInput, ArchiveReporterResult } from "../../../shared/types.js";

const props=defineProps<{input:ArchiveReporterInput;dispatch:(input:ArchiveReporterInput)=>Promise<ArchiveReporterResult>}>();
const {locale}=useI18n();
const label=(zh:string,en:string)=>locale.value.startsWith("zh")?zh:en;
const opened=ref(false),busy=ref(false),selected=ref("");
const options=shallowRef<ArchiveReporterResult["items"]>([]);
const state=ref<ArchiveReporterResult["status"]|"error">("ready");
const optionName=(item:ArchiveReporterResult["items"][number])=>item.name+" "+item.version+" · "+item.id.split("/reporter.").at(-1);
let generation=0;
function close(){
  generation++;
  options.value=[];
  selected.value="";
  opened.value=false;
  busy.value=false;
  state.value="ready";
}
watch(()=>[props.input.root,props.input.file,props.input.digest,props.input.scope.workspaceId,
  props.input.scope.groupId,props.input.scope.projectId].join("\0"),close);
async function execute(save:boolean){
  if(busy.value||save&&!selected.value) return;
  const current=++generation;
  opened.value=true;
  busy.value=true;
  state.value="ready";
  try {
    const {root,scope,digest,file}=props.input;
    const result=await props.dispatch({root,scope:{...scope},digest,file,...(save&&{reporterId:selected.value})});
    if(current!==generation) return;
    options.value=result.items;
    state.value=result.status;
  } catch {
    if(current===generation) state.value="error";
  } finally { if(current===generation) busy.value=false; }
}
</script>

<template>
  <button v-if="!opened" data-testid="plugin-report-open" @click="execute(false)">{{label("插件导出","Export with plugin")}}</button>
  <section v-else class="plugin-export" :aria-label="label('报告插件','Report plugin')">
    <div class="actions">
      <strong>{{label("插件导出","Export with plugin")}}</strong>
      <button :disabled="busy" data-testid="plugin-report-close" @click="close">{{label("关闭","Close")}}</button>
    </div>
    <template v-if="options.length">
      <label>
        {{ label("兼容的报告器","Compatible reporter") }}
        <select v-model="selected" :disabled="busy" @change="state='ready'">
          <option value="">{{label("请选择报告器","Choose a reporter")}}</option>
          <option v-for="item of options" :key="item.id" :value="item.id">{{optionName(item)}}</option>
        </select>
      </label>
      <span v-if="selected" class="id">{{selected}}</span>
      <p>{{label("使用这份历史记录导出，不会再次运行。","Export this saved report without running the task again.")}}</p>
      <button class="save" data-testid="plugin-report-export" :disabled="busy||!selected" @click="execute(true)">{{label("选择保存位置","Choose a location")}}</button>
    </template>
    <p v-else-if="!busy&&state==='ready'">{{label("没有兼容的报告器。请在插件管理中检查版本与启用状态。","No compatible reporter. Check versions and enabled plugins in plugin settings.")}}</p>
    <p v-if="busy" role="status">{{label("处理中…","Working…")}}</p>
    <p v-else-if="state==='error'" role="alert">{{label("未保存。请检查报告器状态，并重新打开原报告。","Report not saved. Check the plugin and reopen the original report.")}}</p>
    <p v-else-if="state==='cancelled'" role="status">{{label("已取消保存。","Save cancelled.")}}</p>
    <p v-else-if="state==='saved'" role="status">{{label("报告已保存。","Report saved.")}}</p>
  </section>
</template>

<style scoped>
.plugin-export { flex: 1 0 100%; min-width: 0; max-width: 100%; box-sizing: border-box; display: grid; gap: 8px;
  padding: 12px; border-radius: 6px; border: 1px solid var(--border); grid-template-columns: minmax(0,1fr); }
.actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
label { display: grid; gap: 4px; grid-template-columns: minmax(0,1fr); }
select { min-width: 0; max-width: 100%; padding: 6px; font: inherit; background: var(--control-bg); color: inherit;
  border: 1px solid var(--border-strong); border-radius: var(--radius-sm); }
.id,p { margin: 0; line-height: 1.55; overflow-wrap: anywhere; }
.id { font-family: monospace; color: var(--text-secondary); }
button { justify-self: start; color: var(--text); background: var(--control-bg); border: 1px solid var(--border);
  padding: 4px 10px; border-radius: var(--radius-sm); cursor: pointer; min-height: 28px; }
button:disabled { opacity: .55; cursor: not-allowed; }
.save:enabled { background: var(--accent); color: var(--neutral-0); border-color: var(--accent); }
.save:enabled:hover { background: var(--accent-hover); }
button:focus-visible,select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
