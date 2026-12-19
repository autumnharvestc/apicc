<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import { EllipsisOutlined } from "@ant-design/icons-vue";
import { projectAssetText } from "../i18n/projectAssets.js";

defineProps<{ label: string; testId: string; disabled?: boolean; row?: boolean }>();
const emit = defineEmits<{ remove: [] }>();
const { t, locale } = useI18n();
const menu = ref<HTMLDetailsElement>();
function close() {
  if (menu.value) menu.value.open = false;
}
function onBlur(event: FocusEvent) {
  if (!menu.value?.contains(event.relatedTarget as Node | null)) close();
}
</script>

<template>
  <details ref="menu" class="asset-menu" :class="{ row }" @focusout="onBlur" @keydown.esc.stop="close(); menu?.querySelector('summary')?.focus()">
    <summary :aria-label="projectAssetText(locale).more + ' · ' + label" :title="projectAssetText(locale).more">
      <EllipsisOutlined /><span v-if="!row">{{ projectAssetText(locale).more }}</span>
    </summary>
    <button type="button" :disabled="disabled" :data-testid="testId" @click="close(); emit('remove')">{{ t('contract.assetDelete') }}</button>
  </details>
</template>

<style scoped>
.asset-menu { position:relative; flex:none; }
summary { display:flex; align-items:center; gap:4px; padding:4px 7px; min-height:28px; cursor:pointer; color:var(--text-secondary); border-radius:var(--radius-sm); }
summary:hover, details[open] summary { background:var(--hover); color:var(--text); }
.asset-menu button { position:absolute; z-index:3; inset-inline-end:0; top:100%; white-space:nowrap; background:var(--bg); color:var(--fail); box-shadow:var(--shadow-xs); border:1px solid var(--border); border-radius:var(--radius-sm); padding:5px 10px; cursor:pointer; }
.asset-menu.row button { top:0; inset-inline-end:100%; }
.asset-menu button:hover:enabled { background:var(--fail-weak); }
.asset-menu button:disabled { color:var(--text-muted); cursor:default; }
</style>
