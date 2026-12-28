<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Tooltip as ATooltip } from "ant-design-vue";
import {
  ApiOutlined,
  PlayCircleOutlined,
  DeploymentUnitOutlined,
  ExperimentOutlined,
  GlobalOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from "@ant-design/icons-vue";
import { SWITCH_VIEWS, isViewDisabled, type SwitchView, type ViewGateContext } from "../viewSwitch.js";

/**
 * 图标导航栏（M8 布局层级改造）：64px 竖排模块入口——图标 + 语言标签 + 选中高亮。
 * 组件零状态：选中值/门控上下文均经 props 注入，切换 emit update:view
 * （父组件 v-model:view）。图标取自 @ant-design/icons-vue（ant-design-vue
 * 自带依赖，MIT）；禁用语义经 viewSwitch.isViewDisabled 单测钉住。
 */
const props = defineProps<{
  view: SwitchView;
  gate: ViewGateContext;
  directoryOverlay?: boolean;
  directoryOpen?: boolean;
}>();
const emit = defineEmits<{ "update:view": [view: SwitchView]; "toggle-directory": [] }>();
const { t } = useI18n();
const directoryLabel = computed(() => t(props.directoryOpen ? "workbench.closeDirectory" : "workbench.openDirectory"));

const ICONS: Record<SwitchView, ReturnType<typeof ApiOutlined>> = {
  api: ApiOutlined,
  run: PlayCircleOutlined,
  wf: DeploymentUnitOutlined,
  test: ExperimentOutlined,
  envs: GlobalOutlined,
};

function disabled(v: SwitchView): boolean {
  return isViewDisabled(v, props.gate);
}

function railCaption(view: SwitchView): string {
  return view === "wf" || view === "envs" ? t(`workbench.rail.${view}`) : t(`nav.${view}`);
}

</script>

<template>
  <nav class="rail" data-testid="module-rail" :aria-label="t('workbench.moduleNavigation')">
    <a-tooltip v-for="v in SWITCH_VIEWS" :key="v" :title="t(`nav.${v}`)" placement="right">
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
        <component :is="ICONS[v]" class="rail-icon" />
        <span class="rail-label">{{ railCaption(v) }}</span>
      </button>
    </a-tooltip>
    <button v-if="directoryOverlay" type="button" class="rail-item rail-directory" data-testid="rail-directory"
      :aria-label="directoryLabel" :title="directoryLabel" :aria-expanded="directoryOpen" aria-controls="workbench-directory"
      @click="emit('toggle-directory')">
      <MenuFoldOutlined v-if="directoryOpen" class="rail-icon" />
      <MenuUnfoldOutlined v-else class="rail-icon" />
      <span class="rail-label">{{ t("workbench.rail.directory") }}</span>
    </button>
    <div v-if="$slots.tools" class="rail-tools"><slot name="tools" /></div>
  </nav>
</template>

<style scoped>
.rail {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  width: 68px;
  padding: 10px 8px;
  box-sizing: border-box;
  border-right: 1px solid var(--border);
  background: var(--workbench-rail);
  overflow-y: auto;
  flex-shrink: 0;
  scrollbar-width: thin;
}
.rail-item {
  flex: none;
  min-height: 52px;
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
  left: -8px;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 22px;
  border-radius: 0 3px 3px 0;
  background: var(--accent);
}
.rail-item:disabled { opacity: 0.4; cursor: not-allowed; }
.rail-icon { font-size: 19px; }
.rail-label { font-size: 11px; line-height: 1.2; font-weight: 500; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rail-tools { margin-top: auto; padding-top: 8px; border-top: 1px solid var(--border); }
@media (max-width: 1023px) {
  .rail { width: 60px; padding-inline: 6px; }
  .rail-item.active::before { left: -6px; }
}
@media (forced-colors: active) { .rail-item.active { border: 1px solid Highlight; } }
</style>
