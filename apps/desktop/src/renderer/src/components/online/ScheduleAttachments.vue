<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { ScheduleSave } from "@apitern/execution/contract";

const props = defineProps<{ materials: Pick<ScheduleSave["execution"]["materials"],"attachmentPaths"|"attachments"> }>();
const { locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const files = computed(() => {
  const rows = Object.entries(props.materials.attachmentPaths ?? {}).map(([path,item])=>({path,...item}));
  for (const item of props.materials.attachments) {
    if (!rows.some(row=>row.refId===item.refId)) rows.push({ path:"", ...item });
  }
  return rows;
});
</script>

<template>
  <div v-if="files.length" class="schedule-files" data-testid="schedule-fixed-files">
    <table>
      <caption>{{ en ? "Fixed attachment versions" : "固定附件版本" }}</caption>
      <thead><tr><th>{{ en ? "Path" : "路径" }}</th><th>{{ en ? "Reference" : "引用" }}</th><th>{{ en ? "Version" : "版本" }}</th></tr></thead>
      <tbody><tr v-for="item in files" :key="item.path + ':' + item.refId">
        <td>{{ item.path || (en ? "No path binding" : "无路径绑定") }}</td>
        <td>{{ item.refId }}<details><summary>SHA-256</summary><code>{{ item.hash }}</code></details></td>
        <td>{{ item.version }}</td>
      </tr></tbody>
    </table>
  </div>
  <p v-else>{{ en ? "No fixed attachments" : "未固定附件" }}</p>
</template>

<style scoped>
.schedule-files { overflow:auto; margin:.5rem 0; }
table { width:100%; text-align:left; border-collapse:collapse; overflow-wrap:anywhere; }
th,td { padding:6px; vertical-align:top; border-bottom:1px solid var(--divider); }
caption { font-weight:600; text-align:left; }
summary { cursor:pointer; }
code { user-select:all; }
</style>
