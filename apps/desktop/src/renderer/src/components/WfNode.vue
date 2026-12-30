<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Handle, Position } from "@vue-flow/core";
import {
  ApartmentOutlined,
  ApiOutlined,
  BranchesOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  EditOutlined,
  MinusCircleOutlined,
  SplitCellsOutlined,
  SyncOutlined,
  WarningOutlined,
} from "@ant-design/icons-vue";
import type { WorkflowNode } from "@apitern/core";
import type { WfNodeData } from "../wf/wfCanvas.js";

/**
 * 画布自定义节点（type="wf"，WfDesigner 经 #node-wf 插槽内嵌）。props 只收 WfNodeData：
 * 接口名/用例名已由 WfDesigner 预注入（简报裁定：画布不做查找）；missing 红框、
 * 运行状态着色（wf-node-passed/failed/skipped/noop，任务 7 消费）与 noop 虚线占位
 * 均由 class 承载。上下 Handle 供画布连线。表现层只加类型徽标 / 状态胶囊 / 端口标签，
 * 不改任何数据与连线契约。
 */
const props = defineProps<{ data: WfNodeData }>();
const { t } = useI18n();

/** 节点类型图标（@ant-design/icons-vue）：仅表现，不参与任何判断。 */
const KIND_ICONS: Record<WorkflowNode["kind"], unknown> = {
  request: ApiOutlined,
  noop: MinusCircleOutlined,
  assign: EditOutlined,
  delay: ClockCircleOutlined,
  assert: CheckCircleOutlined,
  condition: BranchesOutlined,
  subflow: ApartmentOutlined,
  loop: SyncOutlined,
  parallel: SplitCellsOutlined,
};
const kindIcon = computed(() => KIND_ICONS[props.data.node.kind]);
const kindLabel = computed(() => t(`wf.control.kinds.${props.data.node.kind}`));
/** 运行状态文字（未运行为空，不渲染胶囊）；着色仍只由 stateClass 决定。 */
const stateTone = computed(() => props.data.stateClass.replace("wf-node-", ""));
const stateLabel = computed(() => props.data.stopped ? t("wf.checks.cancel") : (stateTone.value ? t(`wf.nodeState.${stateTone.value}`) : ""));
</script>

<template>
  <div
    class="wf-node"
    :class="[data.stateClass, { 'wf-node-missing': data.missing, 'wf-node-noop-kind': data.node.kind === 'noop' }]"
    data-testid="wf-node"
  >
    <Handle type="target" :position="Position.Top" class="wf-handle" />
    <div class="wf-node-head">
      <span class="wf-node-kind">
        <component :is="kindIcon" class="wf-node-kind-icon" aria-hidden="true" />
        {{ kindLabel }}
      </span>
      <span v-if="stateLabel" class="wf-node-state" :class="'is-' + stateTone">{{ stateLabel }}</span>
      <span v-else-if="data.missing" class="wf-node-flag" :title="t('wf.missing')">
        <WarningOutlined aria-hidden="true" />
      </span>
    </div>
    <div class="wf-node-label" :title="data.node.label || t('wf.untitled')">{{ data.node.label || t("wf.untitled") }}</div>
    <div class="wf-node-ref" data-testid="wf-node-ref" :title="data.node.kind === 'request' ? [data.apiName || t('wf.unbound'), data.caseName].filter(Boolean).join(' · ') : undefined">
      <template v-if="data.node.kind === 'request'">
        {{ data.apiName || t("wf.unbound") }}<template v-if="data.caseName"> · {{ data.caseName }}</template>
      </template>
      <template v-else-if="data.node.kind === 'delay'">{{ data.node.delayMs }} ms</template>
      <template v-else-if="data.node.kind === 'assign'">{{ Object.keys(data.node.assignments).join(' · ') || t("wf.assignEmpty") }}</template>
      <template v-else-if="data.node.kind === 'noop'">{{ t("wf.noopRef") }}</template>
      <template v-else>{{ t(`wf.control.kinds.${data.node.kind}`) }}<template v-if="data.node.kind === 'parallel'"> · {{ data.node.branches.length }} · {{ t(data.node.join === 'all' ? 'wf.control.all' : 'wf.control.anySuccess') }}</template><template v-if="data.node.kind === 'loop'"> · {{ data.node.count ?? t('wf.control.while') }} / {{ data.node.maxIterations }}</template></template>
    </div>
    <template v-if="data.node.kind === 'condition'">
      <div class="wf-ports">
        <span class="wf-port wf-port-true">{{ t("wf.control.truePort") }}</span>
        <span class="wf-port wf-port-false">{{ t("wf.control.falsePort") }}</span>
      </div>
      <Handle id="true" type="source" :position="Position.Bottom" class="wf-handle" :style="{ left: '30%' }" />
      <Handle id="false" type="source" :position="Position.Bottom" class="wf-handle" :style="{ left: '70%' }" />
    </template>
    <Handle v-else type="source" :position="Position.Bottom" class="wf-handle" />
  </div>
</template>

<style scoped>
.wf-node {
  position: relative;
  box-sizing: border-box;
  min-width: 190px;
  max-width: 280px;
  padding: 10px 12px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  color: var(--text);
  font-size: 12px;
  transition: border-color var(--dur-fast) var(--ease-std), box-shadow var(--dur-fast) var(--ease-std),
    opacity var(--dur-fast) var(--ease-std);
}
.wf-node-head { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.wf-node-kind {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px 1px 6px;
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}
.wf-node-kind-icon { font-size: 11px; }
.wf-node-state {
  margin-inline-start: auto;
  padding: 1px 8px;
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}
.wf-node-state.is-passed { background: var(--pass-weak); color: var(--pass); }
.wf-node-state.is-failed { background: var(--fail-weak); color: var(--fail); }
.wf-node-state.is-noop { background: var(--accent-weak); color: var(--accent); }
.wf-node-flag { margin-inline-start: auto; display: inline-flex; color: var(--fail); font-size: 13px; }
.wf-node-label {
  font-weight: 600;
  font-size: 13px;
  line-height: 1.4;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wf-node-ref {
  margin-top: 4px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wf-ports { position: relative; height: 18px; margin-top: 8px; }
.wf-port {
  position: absolute;
  bottom: 0;
  transform: translateX(-50%);
  padding: 0 6px;
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 16px;
  white-space: nowrap;
}
.wf-port-true { left: 30%; }
.wf-port-false { left: 70%; }
.wf-node-noop-kind { border-style: dashed; }
.wf-node-missing { border-color: var(--fail); box-shadow: 0 0 0 1px var(--fail); }
.wf-node-passed { border-color: var(--pass-border); }
.wf-node-failed { border-color: var(--fail-border); box-shadow: 0 0 0 1px var(--fail-border); }
.wf-node-skipped { opacity: .55; }
.wf-node-noop { border-color: var(--accent-border); }
.wf-handle {
  width: 9px;
  height: 9px;
  background: var(--bg);
  border: 2px solid var(--border-strong);
  transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std);
}
.wf-handle:hover { border-color: var(--accent); background: var(--accent-weak); }
</style>
