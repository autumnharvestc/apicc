<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Tooltip as ATooltip } from "ant-design-vue";
import RailIcon from "./RailIcon.vue";
import {
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from "@ant-design/icons-vue";
import { SWITCH_VIEWS, isViewDisabled, type SwitchView, type ViewGateContext } from "../viewSwitch.js";

const tooltip = { trigger: ["hover", "focus"] as ("hover" | "focus")[], mouseEnterDelay: 0.3, mouseLeaveDelay: 0, placement: "right" as const };
const props = defineProps<{
  view: SwitchView;
  gate: ViewGateContext;
  directoryOverlay?: boolean;
  directoryOpen?: boolean;
}>();
const emit = defineEmits<{ "update:view": [view: SwitchView]; "toggle-directory": [] }>();
const { t } = useI18n();
const directoryLabel = computed(() => t(props.directoryOpen ? "workbench.closeDirectory" : "workbench.openDirectory"));

const toolHover = ref(false), toolFocus = ref(false);
function resetToolHint() { toolHover.value = toolFocus.value = false; }

function disabled(v: SwitchView): boolean {
  return isViewDisabled(v, props.gate);
}

</script>

<template>
  <nav class="rail" data-testid="module-rail" :aria-label="t('workbench.moduleNavigation')">
    <a-tooltip v-for="v in SWITCH_VIEWS" :key="v" :title="t(`nav.${v}`)" v-bind="tooltip">
      <button
        type="button"
        class="rail-item"
        :class="{ active: view === v }"
        :aria-label="t(`nav.${v}`)"
        :aria-current="view === v ? 'page' : undefined"
        :data-testid="`rail-${v}`"
        :disabled="disabled(v)"
        @click="emit('update:view', v)"
      >
        <RailIcon :name="v" />
      </button>
    </a-tooltip>
    <a-tooltip v-if="directoryOverlay" :title="directoryLabel" v-bind="tooltip">
    <button type="button" class="rail-item rail-directory" data-testid="rail-directory"
      :aria-label="directoryLabel" :aria-expanded="directoryOpen" aria-controls="workbench-directory"
      @click="emit('toggle-directory')">
      <MenuFoldOutlined v-if="directoryOpen" class="rail-icon" />
      <MenuUnfoldOutlined v-else class="rail-icon" />
    </button>
    </a-tooltip>
    <div v-if="$slots.tools" class="rail-tools">
      <a-tooltip placement="right" trigger="hover" :mouse-enter-delay="0.3" :mouse-leave-delay="0"
        :open="toolHover || toolFocus" :title="t('workbench.projectTools')" @open-change="toolHover=$event">
        <div class="tools-anchor" @focusin="toolFocus=true" @focusout="resetToolHint" @click="resetToolHint">
          <slot name="tools" />
        </div>
      </a-tooltip>
    </div>
  </nav>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  width: var(--project-rail-width, 48px);
  padding: 8px 4px 8px 5px;
  box-sizing: border-box;
  border-right: 1px solid var(--border);
  background: var(--workbench-rail);
  overflow-y: auto;
  overflow-x: hidden;
  flex-shrink: 0;
  scrollbar-width: none;
}
.rail-item {
  flex: none;
  height: 38px; width: 38px;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px 2px;
  border: none;
  border-radius: var(--radius-md, 8px);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-fast, 110ms) var(--ease-std, ease);
}
.rail-item:hover:not(:disabled) { background: var(--hover); color: var(--text); }
.rail-item.active {
  color: var(--accent);
  background: var(--bg);
  box-shadow: var(--shadow-xs), inset 0 0 0 1px var(--border);
}
.rail-item:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.rail-item.active::before {
  content: "";
  position: absolute;
  left: -5px;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 22px;
  border-radius: 0 3px 3px 0;
  background: var(--accent);
}
.rail-item:disabled { opacity: 0.4; cursor: not-allowed; }
.rail-icon { font-size: 19px; }
.rail-tools { margin-top: auto; padding-top: 8px; border-top: 1px solid var(--border); }
.tools-anchor { display: flex; }
@media (max-height: 390px) {
  .rail { gap: 2px; padding-block: 3px; }
  .rail-item { height: 32px; }
  .rail-tools { padding-top: 3px; }
}
@media (forced-colors: active) { .rail-item.active { border: 1px solid Highlight; } }
</style>
