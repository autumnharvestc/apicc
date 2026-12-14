<script setup lang="ts">
import { onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CloseOutlined } from "@ant-design/icons-vue";
const props = withDefaults(
  defineProps<{ title: string; drawer?: boolean; wide?: boolean; busy?: boolean; visible?: boolean }>(),
  { visible: true },
);
const emit = defineEmits<{ close: [] }>();
const { locale } = useI18n();
const panel = ref<HTMLDialogElement>();
function sync() {
  const el = panel.value!;
  if (!props.visible) {
    if (el.close && el.open) el.close();
    else el.open = false;
    return;
  }
  if (!el.open && el.showModal) el.showModal();
  else el.open = true;
}
onMounted(sync);
watch(() => props.visible, sync, { flush: "post" });
</script>
<template>
  <dialog ref="panel" :aria-label="title" :class="{ drawer, wide }" @cancel.prevent="!busy && emit('close')">
    <div class="body">
      <header>
        <h2>{{ title }}</h2>
        <button
          type="button"
          :disabled="busy"
          :aria-label="locale.startsWith('zh') ? '关闭' : 'Close'"
          @click="emit('close')"
        >
          <CloseOutlined />
        </button>
      </header>
      <section><slot /></section>
      <footer v-if="$slots.actions"><slot name="actions" /></footer>
    </div>
  </dialog>
</template>
<style scoped>
dialog {
  background: var(--control-bg);
  color: var(--text);
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: 0 16px 56px #12204330;
  width: min(760px, 94vw);
  max-height: 94vh;
  font: inherit;
}
.wide {
  width: min(1500px, 96vw);
  max-width: 96vw;
}
.wide .body {
  height: 92vh;
}
.wide section {
  background: var(--bg);
  padding: 12px 18px;
}
dialog::backdrop {
  background: rgba(25, 31, 46, 0.25);
}
.drawer {
  margin: 0 0 0 auto;
  inset: 0;
  width: clamp(518px, 43vw, 710px);
  max-width: 100vw;
  max-height: none;
  border-radius: 0;
}
.body {
  display: flex;
  flex-direction: column;
  max-height: 92vh;
}
.drawer .body {
  height: 100dvh;
  max-height: 100dvh;
}
header,
footer {
  padding: 14px 22px;
  display: flex;
  gap: 10px;
  align-items: center;
  flex: none;
}
header {
  justify-content: space-between;
}
h2 {
  margin: 0;
  font-size: 19px;
  color: var(--text);
  font-weight: 650;
}
header button {
  font-size: 16px;
  border: 0;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  padding: 4px;
}
section {
  padding: 0 22px 18px;
  overflow: auto;
  min-height: 0;
  flex: auto;
}
footer {
  border-top: 1px solid var(--divider);
  justify-content: flex-end;
  flex-wrap: wrap;
}
footer :deep(button) {
  min-width: 76px;
  padding: 5px 14px;
  min-height: 32px;
  border-radius: 6px;
}
</style>
