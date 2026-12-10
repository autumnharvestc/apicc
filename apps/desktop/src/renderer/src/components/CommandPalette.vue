<script lang="ts">
/** 命令面板条目：由组合根按当前上下文生成，组件只负责过滤、键盘导航与执行。 */
export interface PaletteCommand {
  id: string;
  label: string;
  group: string;
  hint?: string;
  shortcut?: string;
  keywords?: string;
  disabled?: boolean;
}
</script>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";
import { SearchOutlined } from "@ant-design/icons-vue";

const props = defineProps<{ open: boolean; commands: PaletteCommand[] }>();
const emit = defineEmits<{ close: []; run: [id: string] }>();
const { t } = useI18n();

const query = ref("");
const activeIndex = ref(0);
const input = ref<HTMLInputElement>();
const list = ref<HTMLElement>();
const root = ref<HTMLElement>();
const listId = useId();
let returnFocus: HTMLElement | null = null;

/** 过滤：标题命中优先于关键词命中；同分保持原顺序（稳定排序）。 */
const filtered = computed<PaletteCommand[]>(() => {
  const keyword = query.value.trim().toLowerCase();
  const available = props.commands.filter((command) => !command.disabled);
  if (!keyword) return available;
  const scored: { command: PaletteCommand; score: number }[] = [];
  for (const command of available) {
    const label = command.label.toLowerCase();
    const haystack = `${label} ${(command.keywords ?? "").toLowerCase()} ${(command.hint ?? "").toLowerCase()} ${command.group.toLowerCase()}`;
    if (!haystack.includes(keyword)) continue;
    scored.push({ command, score: label.startsWith(keyword) ? 0 : label.includes(keyword) ? 1 : 2 });
  }
  scored.sort((left, right) => left.score - right.score);
  return scored.map((entry) => entry.command);
});

/** 分组呈现（保持首次出现顺序），每行带其在扁平列表里的下标。 */
const groups = computed(() => {
  const map = new Map<string, { command: PaletteCommand; index: number }[]>();
  filtered.value.forEach((command, index) => {
    const rows = map.get(command.group);
    if (rows) rows.push({ command, index });
    else map.set(command.group, [{ command, index }]);
  });
  return [...map.entries()].map(([name, rows]) => ({ name, rows }));
});
const activeId = computed(() => (filtered.value.length ? `${listId}-${activeIndex.value}` : undefined));

watch(filtered, () => { activeIndex.value = 0; });
watch(() => props.open, (open) => {
  if (open) {
    query.value = "";
    activeIndex.value = 0;
    returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void nextTick(() => input.value?.focus({ preventScroll: true }));
    return;
  }
  const origin = returnFocus;
  returnFocus = null;
  const focused = document.activeElement;
  const stillInside = !focused || focused === document.body || (root.value?.contains(focused) ?? false);
  if (origin?.isConnected && stillInside) void nextTick(() => origin.focus({ preventScroll: true }));
});

function scrollActiveIntoView() {
  void nextTick(() => {
    list.value?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" });
  });
}

function move(step: number) {
  const count = filtered.value.length;
  if (!count) return;
  activeIndex.value = (activeIndex.value + step + count) % count;
  scrollActiveIntoView();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "ArrowDown") { event.preventDefault(); move(1); return; }
  if (event.key === "ArrowUp") { event.preventDefault(); move(-1); return; }
  if (event.key === "Home") { event.preventDefault(); activeIndex.value = 0; scrollActiveIntoView(); return; }
  if (event.key === "End") { event.preventDefault(); activeIndex.value = Math.max(0, filtered.value.length - 1); scrollActiveIntoView(); return; }
  if (event.key === "Enter") {
    event.preventDefault();
    const command = filtered.value[activeIndex.value];
    if (command) emit("run", command.id);
    return;
  }
  if (event.key === "Escape") { event.preventDefault(); emit("close"); return; }
  if (event.key === "Tab") event.preventDefault();
}
</script>

<template>
  <Teleport to="body">
    <div v-if="open" ref="root" class="palette-root" data-testid="command-palette" @keydown="onKeydown">
      <div class="palette-mask" @click="emit('close')"></div>
      <div class="palette" role="dialog" aria-modal="true" :aria-label="t('palette.title')">
        <div class="palette-input-row">
          <SearchOutlined class="palette-search-icon" />
          <input
            ref="input"
            v-model="query"
            class="palette-input"
            type="text"
            role="combobox"
            aria-autocomplete="list"
            :aria-expanded="true"
            :aria-controls="listId"
            :aria-activedescendant="activeId"
            :aria-label="t('palette.placeholder')"
            :placeholder="t('palette.placeholder')"
            data-testid="command-palette-input"
            autocomplete="off"
            spellcheck="false"
          />
          <kbd class="palette-kbd">Esc</kbd>
        </div>
        <div :id="listId" ref="list" class="palette-list" role="listbox" :aria-label="t('palette.title')">
          <p v-if="!filtered.length" class="palette-empty" data-testid="command-palette-empty">{{ t("palette.empty") }}</p>
          <template v-for="group in groups" :key="group.name">
            <div class="palette-group" role="presentation">{{ group.name }}</div>
            <button
              v-for="row in group.rows"
              :key="row.command.id"
              :id="`${listId}-${row.index}`"
              type="button"
              class="palette-item"
              :class="{ active: row.index === activeIndex }"
              role="option"
              :aria-selected="row.index === activeIndex"
              :data-active="row.index === activeIndex"
              data-testid="command-palette-item"
              :data-command-id="row.command.id"
              tabindex="-1"
              @mouseenter="activeIndex = row.index"
              @click="emit('run', row.command.id)"
            >
              <span class="palette-item-label">{{ row.command.label }}</span>
              <span v-if="row.command.hint" class="palette-item-hint">{{ row.command.hint }}</span>
              <kbd v-if="row.command.shortcut" class="palette-kbd">{{ row.command.shortcut }}</kbd>
            </button>
          </template>
        </div>
        <div class="palette-footer">
          <span><kbd class="palette-kbd">↑</kbd><kbd class="palette-kbd">↓</kbd>{{ t("palette.navigate") }}</span>
          <span><kbd class="palette-kbd">Enter</kbd>{{ t("palette.run") }}</span>
          <span><kbd class="palette-kbd">Esc</kbd>{{ t("palette.close") }}</span>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.palette-root {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 12vh 16px 24px;
}
.palette-mask {
  position: absolute;
  inset: 0;
  background: rgb(10 14 21 / 42%);
  backdrop-filter: blur(2px);
}
.palette {
  position: relative;
  display: flex;
  flex-direction: column;
  width: min(640px, 100%);
  max-height: min(520px, 72vh);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-lg);
  overflow: hidden;
  animation: palette-in var(--dur-base) var(--ease-out);
}
@keyframes palette-in {
  from { opacity: 0; transform: translateY(-6px) scale(.985); }
  to { opacity: 1; transform: none; }
}
.palette-input-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--divider);
}
.palette-search-icon { flex: none; font-size: 16px; color: var(--text-subtle); }
.palette-input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 15px;
  line-height: 1.5;
  padding: 2px 0;
}
.palette-input::placeholder { color: var(--text-subtle); }
.palette-list { flex: 1; min-height: 0; overflow: auto; padding: 6px; }
.palette-group {
  padding: 8px 10px 4px;
  font-size: var(--font-size-xs);
  font-weight: 600;
  letter-spacing: .04em;
  color: var(--text-muted);
}
.palette-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-md);
  text-align: start;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.palette-item.active { background: var(--accent-weak); color: var(--accent); }
.palette-item-label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.palette-item-hint {
  flex: 0 1 auto;
  max-width: 55%;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}
.palette-item.active .palette-item-hint { color: var(--accent); }
.palette-kbd {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border: 1px solid var(--border);
  border-bottom-width: 2px;
  border-radius: var(--radius-xs);
  background: var(--subtle);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1;
}
.palette-empty { margin: 0; padding: 28px 12px; text-align: center; color: var(--text-muted); font-size: var(--font-size-sm); }
.palette-footer {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 14px;
  border-top: 1px solid var(--divider);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-xs);
}
.palette-footer span { display: inline-flex; align-items: center; gap: 4px; }
</style>
