<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { HistoryOutlined } from "@ant-design/icons-vue";
const props=defineProps<{kind:string;assetId?:string;parent?:string;scope?:string}>();
const {locale}=useI18n();
function open(){
  const key=JSON.stringify([props.kind,...(props.kind==="case"?[props.parent]:[]),props.assetId,props.scope??""]);
  window.dispatchEvent(new CustomEvent("apicc:revision",{detail:{key}}));
}
</script>
<template>
  <button v-if="assetId" type="button" class="revision-link" :data-testid="'history-'+kind" @click.stop="open">
    <HistoryOutlined /> {{ locale.startsWith("zh")?"版本历史":"Version history" }}
  </button>
</template>
<style scoped>
.revision-link{display:inline-flex;align-items:center;gap:4px;min-height:24px;border:0;border-radius:4px;background:transparent;color:var(--accent);white-space:nowrap;padding:2px 5px;cursor:pointer;font-size:12px}
.revision-link:hover{background:color-mix(in srgb,var(--accent) 8%,transparent)}
</style>
