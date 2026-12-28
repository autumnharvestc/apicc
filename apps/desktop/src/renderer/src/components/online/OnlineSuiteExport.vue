<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { SuiteExportSource } from "../../../../shared/online/execution.js";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";

const props=defineProps<{ execution:OnlineExecutionStore; source:SuiteExportSource; active:boolean }>();
const {locale}=useI18n();
const en=computed(()=>locale.value.startsWith("en"));
const busy=ref(false), folder=ref(""), error=ref(false);
let controller:AbortController|undefined;
function reset() {
  controller?.abort();
  controller=undefined;
  busy.value=false;
  folder.value="";
  error.value=false;
}
const authority=computed(()=>props.execution.captureHistoryAccess(props.source.runId));
watch([()=>JSON.stringify(props.source),authority,()=>props.active,()=>props.execution.visible],reset,{flush:"sync"});
onBeforeUnmount(reset);

async function save() {
  if (busy.value || !props.active || !authority.value()) return;
  const pending=controller=new AbortController();
  busy.value=true;
  folder.value="";
  error.value=false;
  try {
    const path=await props.execution.exportSuite(props.source,en.value?"en":"zh-CN",pending.signal);
    if (controller===pending && path) folder.value=path;
  } catch {
    if (controller===pending) error.value=true;
  } finally {
    if (controller===pending) { controller=undefined; busy.value=false; }
  }
}
</script>

<template>
  <span class="suite-export">
    <button type="button" class="ghost-action exec-button" data-testid="online-suite-export" :disabled="busy || !active || !authority()"
      :aria-busy="busy" :title="en ? 'Choose a folder for HTML, JSON and JUnit' : '选择目录，导出 HTML、JSON 和 JUnit'" @click="save">
      {{ busy ? (en ? "Exporting…" : "导出中…") : (en ? "Export report" : "导出报告") }}
    </button>
    <span v-if="error" role="alert" class="failed">{{ en ? "Export failed. Check report access and the destination, then retry." : "导出失败，请检查报告权限和目标目录后重试。" }}</span>
    <span v-else-if="folder" role="status" class="saved" data-testid="online-suite-export-saved">
      {{ en ? "HTML, JSON and JUnit saved in" : "HTML、JSON 和 JUnit 已导出至" }} <bdi>{{ folder }}</bdi>
    </span>
  </span>
</template>

<style scoped>
.suite-export { display:inline-flex; align-items:center; flex-wrap:wrap; max-width:100%; gap:6px; min-width:0; }
.suite-export button { flex:none; white-space:nowrap; height:24px; padding:0 9px; font-size:var(--font-size-sm); color:var(--text-muted);
  border:1px solid var(--border); border-radius:var(--radius-sm); background:var(--bg); box-shadow:none; }
.suite-export button:hover:not(:disabled) { background:var(--hover); border-color:var(--accent); color:var(--accent); }
.saved,.failed { font-size:var(--font-size-sm); overflow-wrap:anywhere; white-space:normal; max-width:min(42ch,100%); }
.saved { color:var(--text-secondary); user-select:text; }
.failed { color:var(--danger); }
</style>
