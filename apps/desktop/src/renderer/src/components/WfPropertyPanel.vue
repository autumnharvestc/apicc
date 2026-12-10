<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
  Alert as AAlert,
  Button as AButton,
  Cascader as ACascader,
  Form as AForm,
  FormItem as AFormItem,
  Input as AInput,
  Switch as ASwitch,
  Textarea as ATextarea,
} from "ant-design-vue";
import { DeleteOutlined, NodeIndexOutlined } from "@ant-design/icons-vue";
import type { WfEdgeData, WfNodeData, WfNodePatch } from "../wf/wfCanvas.js";
import { findBindPath, type BindOption } from "../wf/wfBindings.js";
import type { Workflow, WorkflowV2 } from "@apicc/core";
import WfControlFields from "./WfControlFields.vue";

/**
 * 设计器右侧属性面板（M2-B 任务 4）：无选中 → 提示；节点选中 → label 输入 /
 * 接口用例 a-cascader 改绑（options 由组合根按当前项目树构造）/「空过占位」kind
 * 切换 / 删除节点；边选中 → condition a-textarea + 可用变量与语法提示。
 * 自身无缓冲：所有编辑经事件上抛 WfDesigner，由 wfCanvas 变换写回 store（置 dirty
 * 语义经快照比对自动派生）。noop 切换保留 apiId/caseId（切回 request 不丢绑定）。
 */
const props = defineProps<{
  nodeData: WfNodeData | null;
  edgeData: WfEdgeData | null;
  bindOptions: BindOption[];
  workflow?: Workflow;
  workflows?: Array<{ id: string; name: string }>;
}>();
const emit = defineEmits<{
  "node-change": [patch: WfNodePatch];
  "edge-condition": [condition: string];
  "remove-node": [];
  "workflow-change": [workflow: WorkflowV2];
  "edge-port": [port?: "true" | "false"];
  navigate: [workflowId: string];
}>();
const { t } = useI18n();

/** cascader 受控 value：由当前绑定反查路径（只绑接口为两段，未绑定为空）。 */
const bindPath = computed(() => {
  const node = props.nodeData?.node;
  return node && (node.kind === "request" || node.kind === "noop") ? findBindPath(props.bindOptions, node.apiId, node.caseId) : [];
});

/** 改绑回写：选到接口层即生效（用例可后补）；清空解除绑定。 */
function onBind(value: unknown) {
  const path = Array.isArray(value) ? value.map(String) : [];
  if (path.length === 0) {
    emit("node-change", { apiId: undefined, caseId: undefined });
    return;
  }
  emit("node-change", { apiId: path[1] ?? undefined, caseId: path[2] ?? undefined });
}

function onKindToggle(checked: unknown) {
  emit("node-change", { kind: checked ? "noop" : "request" });
}

/** 节点 id 短显（完整值在 title）；草稿诊断按 id 指向节点，面板内可见便于对照。 */
function shortId(id: string) {
  return id.length > 8 ? id.slice(0, 8) : id;
}
</script>

<template>
  <!-- 无选中：占位提示 + v2 流程级配置 -->
  <div v-if="!nodeData && !edgeData" class="panel panel-empty" data-testid="wf-panel-empty">
    <div class="panel-hint">
      <NodeIndexOutlined class="panel-hint-icon" aria-hidden="true" />
      <p class="hint">{{ t("wf.panelEmpty") }}</p>
    </div>
    <WfControlFields v-if="workflow?.executionVersion === 2" mode="workflow" :workflow="workflow" @workflow="emit('workflow-change', $event)" />
  </div>

  <!-- 节点选中 -->
  <div v-else-if="nodeData" class="panel panel-node" data-testid="wf-panel-node">
    <header class="panel-head">
      <span class="panel-kind">{{ t(`wf.control.kinds.${nodeData.node.kind}`) }}</span>
      <span class="panel-id" :title="nodeData.node.id">{{ shortId(nodeData.node.id) }}</span>
    </header>
    <a-alert
      v-if="nodeData.missing"
      class="missing-alert"
      type="error"
      show-icon
      :message="t('wf.missing')"
      data-testid="wf-node-missing"
    />
    <a-form layout="vertical" class="panel-form">
      <a-form-item :label="t('wf.nodeLabel')">
        <a-input
          :value="nodeData.node.label ?? ''"
          data-testid="wf-node-label"
          :placeholder="t('wf.untitled')"
          @change="emit('node-change', { label: ($event.target as HTMLInputElement).value || undefined })"
        />
      </a-form-item>
      <a-form-item v-if="nodeData.node.kind === 'request'" :label="t('wf.binding')">
        <a-cascader
          :value="bindPath"
          :options="bindOptions"
          change-on-select
          data-testid="wf-node-bind"
          :placeholder="t('wf.bindingPlaceholder')"
          @change="onBind"
        />
      </a-form-item>
      <a-form-item v-if="workflow?.executionVersion !== 2 && (nodeData.node.kind === 'request' || nodeData.node.kind === 'noop')" :label="t('wf.noopSwitch')">
        <a-switch
          :checked="nodeData.node.kind === 'noop'"
          data-testid="wf-node-noop"
          @change="onKindToggle"
        />
      </a-form-item>
    </a-form>
    <WfControlFields v-if="workflow?.executionVersion === 2" :key="nodeData.node.id" :node="nodeData.node" :workflows="workflows" @node="emit('node-change', $event)" @navigate="emit('navigate', $event)" />
    <div class="panel-danger">
      <a-button danger block data-testid="wf-node-delete" @click="emit('remove-node')">
        <DeleteOutlined aria-hidden="true" />
        {{ t("wf.deleteNode") }}
      </a-button>
    </div>
  </div>

  <!-- 边选中 -->
  <div v-else class="panel panel-edge" data-testid="wf-panel-edge">
    <a-form layout="vertical" class="panel-form">
      <a-form-item v-if="workflow?.executionVersion !== 2" :label="t('wf.condition')">
        <a-textarea
          :value="edgeData?.edge.condition ?? ''"
          :rows="4"
          data-testid="wf-edge-condition"
          :placeholder="t('wf.conditionPlaceholder')"
          @change="emit('edge-condition', ($event.target as HTMLTextAreaElement).value)"
        />
      </a-form-item>
      <a-form-item v-else :label="t('wf.control.port')">
        <select :value="edgeData?.edge.port ?? ''" data-testid="wf-edge-port" @change="emit('edge-port', (($event.target as HTMLSelectElement).value || undefined) as 'true' | 'false' | undefined)">
          <option value="">{{ t("wf.control.normalPort") }}</option>
          <option value="true">{{ t("wf.control.truePort") }}</option>
          <option value="false">{{ t("wf.control.falsePort") }}</option>
        </select>
      </a-form-item>
    </a-form>
    <div v-if="workflow?.executionVersion !== 2" class="edge-hints" data-testid="wf-edge-vars">
      <p>{{ t("wf.varsHint") }}</p>
      <p>{{ t("wf.syntaxHint") }}</p>
    </div>
  </div>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.panel { display: flex; flex-direction: column; gap: 12px; min-width: 0; padding: 12px; }
.panel-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.panel-kind {
  display: inline-flex;
  align-items: center;
  padding: 1px 9px;
  border-radius: var(--radius-full);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}
.panel-id {
  margin-inline-start: auto;
  color: var(--text-subtle);
  font-family: var(--font-mono);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.panel-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 16px 12px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-muted);
  text-align: center;
}
.panel-hint-icon { color: var(--text-subtle); font-size: 18px; }
.hint { margin: 0; color: var(--text-muted); font-size: 12px; line-height: 1.6; }
.missing-alert { overflow-wrap: anywhere; }
.panel-form :deep(.ant-form-item) { margin-bottom: 12px; }
.panel-form :deep(.ant-form-item-label) { padding-bottom: 4px; font-size: 12px; }
.panel-form :deep(.ant-form-item-label > label) { color: var(--text-secondary); font-size: 12px; }
.panel-form select { width: 100%; }
.panel-danger { margin-top: 4px; padding-top: 12px; border-top: 1px solid var(--divider); }
.edge-hints {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 12px;
}
.edge-hints p { margin: 0; line-height: 1.6; overflow-wrap: anywhere; }
</style>
