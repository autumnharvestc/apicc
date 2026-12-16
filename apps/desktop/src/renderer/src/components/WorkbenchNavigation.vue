<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { computed, ref, watch, onMounted, onBeforeUnmount, nextTick } from "vue";
import { ArrowLeftOutlined, ArrowRightOutlined, CheckOutlined, DownOutlined } from "@ant-design/icons-vue";
import { Popover as APopover } from "ant-design-vue";
import type { Place } from "../stores/navigation.js";

const props = defineProps<{ entries: Place[]; index: number; active: boolean; dirty: (item: Place) => boolean }>();
const emit = defineEmits<{ go: [index: number] }>();
const { t } = useI18n();
const open = ref(false);
const menu = ref<HTMLButtonElement>();
const panel = ref<HTMLElement>();
const buttons = computed(() => [-1, 1].map(step => ({
  step, title: t(step < 0 ? "nav.back" : "nav.forward") + (step < 0 ? " (Alt+←)" : " (Alt+→)"),
  disabled: !props.active || !props.entries[props.index + step],
})));
function close() { open.value = false; menu.value?.focus(); }
function go(i: number) { open.value = false; emit("go", i); }
function key(e: KeyboardEvent | MouseEvent) {
  if (open.value && "key" in e && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (!props.active || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if ("key" in e && (!e.altKey || e.isComposing || e.repeat)) return;
  const step = "key" in e ? e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
    : e.button === 3 ? -1 : e.button === 4 ? 1 : 0;
  if (!step || document.querySelector('.ant-modal-wrap:not([style*="display: none"]),.ant-drawer-open,[aria-modal="true"]:not([aria-hidden="true"])')) return;
  e.preventDefault();
  if (props.entries[props.index + step]) go(props.index + step);
}
watch(() => props.entries, () => { open.value = false; });
watch(open, async value => {
  if (!value) return;
  await nextTick();
  const selected = panel.value?.querySelector<HTMLButtonElement>('[aria-current="page"]');
  selected?.focus(); selected?.scrollIntoView?.({ block: "nearest" });
});
onMounted(() => { window.addEventListener("keydown", key); window.addEventListener("mouseup", key); });
onBeforeUnmount(() => { window.removeEventListener("keydown", key); window.removeEventListener("mouseup", key); });
</script>
<template>
  <nav class="travel" :aria-label="t('nav.history')">
    <button v-for="b of buttons" :key="b.step" :data-testid="b.step < 0 ? 'nav-back' : 'nav-forward'" type="button"
      :disabled="b.disabled" :aria-label="b.title" :title="b.title" @click="go(index + b.step)">
      <ArrowLeftOutlined v-if="b.step < 0" /><ArrowRightOutlined v-else />
    </button>
    <a-popover v-model:open="open" placement="bottomLeft" trigger="click" :arrow="false">
      <template #content>
        <section ref="panel" class="trail" data-testid="nav-list">
          <header>{{ t('nav.history') }}</header>
          <button v-for="(entry, i) in entries" :key="i" type="button" :title="entry.title"
            :aria-current="i === index ? 'page' : undefined" @click="i === index ? close() : go(i)">
            <CheckOutlined v-if="i === index" /><ArrowLeftOutlined v-else-if="i < index" /><ArrowRightOutlined v-else />
            <span class="caption">{{ entry.title }}</span><i v-if="dirty(entry)" :title="t('nav.unsaved')" />
          </button>
        </section>
      </template>
      <button ref="menu" class="chevron" data-testid="nav-history" type="button" :disabled="!active || !entries.length"
        :aria-label="t('nav.history')" :title="t('nav.history')" :aria-expanded="open"><DownOutlined /></button>
    </a-popover>
  </nav>
</template>
<style scoped>
.travel { flex: none; display:flex; align-items:center; gap:1px; app-region:no-drag; -webkit-app-region:no-drag }
button { display:flex; align-items:center; justify-content:center; color:var(--fg,inherit); font:inherit; cursor:pointer; border:none; background:transparent; border-radius:6px }
.travel button { width:29px; height:28px; font-size:16px }
.travel .chevron { width:20px; font-size:10px }
button:disabled { cursor:default; opacity:.32 }
button:enabled:hover { background:var(--hover) }
.trail { width:min(286px,74vw); max-height:55vh; overflow:auto }
header { font-size:12px; opacity:.76; padding:0 8px 6px }
.trail button { width:100%; gap:10px; height:36px; padding:0 9px; justify-content:flex-start; font-size:13px }
.trail [aria-current] { color:var(--accent); background:color-mix(in srgb,var(--accent) 10%,transparent) }
.caption { white-space:nowrap; overflow:hidden; text-overflow:ellipsis }
i { width:6px; height:6px; flex:none; border-radius:50%; background:#de8512 }
</style>
