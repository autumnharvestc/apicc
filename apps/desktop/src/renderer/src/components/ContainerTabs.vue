<script setup lang="ts">
import { inject, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CloseOutlined, EditOutlined, SettingOutlined } from "@ant-design/icons-vue";
import { dirty, settingsKey } from "../stores/containerSettings.js";
const controls = inject(settingsKey, undefined);
const { t } = useI18n();
const buttons = ref<HTMLButtonElement[]>([]);
watch(() => controls?.active.value, async (tab, _, onCleanup) => {
  if (!tab) return;
  let disposed = false;
  let observer: ResizeObserver | undefined;
  onCleanup(() => { disposed = true; observer?.disconnect(); });
  await nextTick();
  const entry = buttons.value.find(button => button.getAttribute("aria-selected") === "true")?.parentElement;
  const list = entry?.parentElement;
  if (disposed || !entry || !list) return;
  const reveal = () => entry.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  reveal();
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(reveal);
    observer.observe(list);
    observer.observe(entry);
  }
}, { immediate: true });
</script>

<template>
  <template v-if="controls">
    <div v-for="tab in controls.list.value" :key="tab.path" class="settings-tab" :class="{ current: controls.active.value === tab }">
      <button ref="buttons" type="button" role="tab" data-testid="container-tab" :aria-selected="controls.active.value === tab"
        :title="controls.title(tab)" :aria-label="controls.title(tab)" @click="controls.visit(tab.path)" @keydown.delete.prevent="controls.close(tab)">
        <SettingOutlined /><span class="name">{{ tab.label }}</span><span class="kind"> · {{ controls.kindLabel(tab) }}</span><EditOutlined v-if="dirty(tab)" class="edited" />
      </button>
      <button type="button" data-testid="container-close" :aria-label="t('common.close') + ' ' + controls.title(tab)"
        :disabled="tab.saving" @click="controls.close(tab)"><CloseOutlined /></button>
    </div>
  </template>
</template>

<style scoped>
.settings-tab { display: inline-flex; flex: none; align-items: center; border-radius: var(--radius-sm); max-width: min(260px,100%); color: var(--text-muted); }
button { display: inline-flex; align-items: center; gap: 6px; min-width: 0; padding: 0 7px; height: 28px; border: 0; background: transparent; font: inherit; font-size: 12px; color: inherit; cursor: pointer; }
button + button { flex: none; font-size: 10px; }
.name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.kind { flex: none; white-space: nowrap; }
.settings-tab:hover { background: var(--hover); }
.current { color: var(--text); font-weight: 600; background: var(--bg); box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--border); }
.edited { color: var(--accent); }
</style>
