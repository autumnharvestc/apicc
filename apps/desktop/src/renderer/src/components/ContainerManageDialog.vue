<script setup lang="ts">
import { ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Input as AInput, Modal as AModal, TabPane as ATabPane, Tabs as ATabs, Textarea as ATextarea } from "ant-design-vue";
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons-vue";
import type { ApiccApi, ContainerSaveInput, ContainerTarget } from "../../../shared/types.js";

/**
 * 容器管理对话框（M10）：模块（集合）= 变量 / 前置操作 / 后置操作 三页签；
 * 文件夹 = 前置操作 / 后置操作 两页签（无变量——M10 澄清裁定）。
 * 操作 = 有序列表（第一版仅「自定义脚本」类型）：增删 + 上移/下移排序，内容 textarea。
 * 打开时经 api.containerGet 水合，保存经 api.containerSave 整体替换；成功 emit saved
 * （父级刷新树/工作区）；api 拒绝经 reportError 上报并在对话框内显示。
 *
 * 表现层（front-rebuild）：每个页签一张分组卡片（键值表头 / 有序脚本行），
 * 删除操作用 --fail 系，保存为页脚唯一主按钮。
 */
const props = defineProps<{
  api: ApiccApi;
  target: ContainerTarget;
  name: string;
  readOnly: boolean;
  reportError: (e: unknown) => void;
}>();
const emit = defineEmits<{ close: []; saved: [] }>();
const { t } = useI18n();

const activeTab = ref<"variables" | "pre" | "post">("variables");
const variables = ref<Array<{ id: string; key: string; value: string }>>([]);
const preOps = ref<Array<{ id: string; content: string }>>([]);
const postOps = ref<Array<{ id: string; content: string }>>([]);
const error = ref("");
const saved = ref(false);
let loadEpoch = 0;

watch(
  () => JSON.stringify(props.target),
  async () => {
    const epoch = ++loadEpoch;
    error.value = "";
    saved.value = false;
    try {
      const data = await props.api.containerGet(props.target);
      if (epoch !== loadEpoch) return;
      variables.value = data.kind === "collection" ? Object.entries(data.operations.variables).map(([key, value]) => ({ id: crypto.randomUUID(), key, value })) : [];
      preOps.value = data.operations.preOperations.map((o) => ({ id: o.id, content: o.content }));
      postOps.value = data.operations.postOperations.map((o) => ({ id: o.id, content: o.content }));
    } catch (e) {
      if (epoch === loadEpoch) props.reportError(e);
    }
  },
  { immediate: true },
);

function addVar() {
  variables.value.push({ id: crypto.randomUUID(), key: "", value: "" });
}
function addOp(list: Array<{ id: string; content: string }>) {
  list.push({ id: crypto.randomUUID(), content: "" });
}
function move(list: Array<{ id: string; content: string }>, index: number, delta: -1 | 1) {
  const target = index + delta;
  if (target < 0 || target >= list.length) return;
  const [item] = list.splice(index, 1);
  list.splice(target, 0, item!);
}

async function save() {
  if (props.readOnly) return;
  const variablesRecord: Record<string, string> = {};
  for (const row of variables.value) {
    const key = row.key.trim();
    if (key) variablesRecord[key] = row.value;
  }
  const operations = {
    preOperations: preOps.value.map((o) => ({ id: o.id, type: "script" as const, content: o.content })),
    postOperations: postOps.value.map((o) => ({ id: o.id, type: "script" as const, content: o.content })),
  };
  const input: ContainerSaveInput = props.target.kind === "collection"
    ? { kind: "collection", locator: { ...props.target.locator }, operations: { ...operations, variables: variablesRecord } }
    : { kind: "folder", locator: { ...props.target.locator, folderIds: [...props.target.locator.folderIds] }, operations };
  try {
    await props.api.containerSave(input);
    saved.value = true;
    emit("saved");
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
    props.reportError(e);
  }
}
</script>

<template>
  <a-modal
    :open="true"
    :title="`${t('container.manage')} — ${name}`"
    :ok-text="t('container.save')"
    :cancel-text="t('common.close')"
    width="min(680px, calc(100vw - 24px))" centered :body-style="{ maxHeight: 'calc(100dvh - 180px)', overflow: 'auto' }"
    data-testid="container-dialog"
    :ok-button-props="{ disabled: readOnly }"
    @ok="save"
    @cancel="emit('close')"
  >
    <div class="container-body">
      <p v-if="readOnly" class="readonly-banner">
        <span class="pill pill-info">{{ t("online.readonlyBadge") }}</span>
      </p>
      <fieldset class="readonly-fieldset" :disabled="readOnly">
      <a-tabs v-model:active-key="activeTab">
        <!-- 模块变量（仅模块；文件夹无变量——M10 澄清裁定） -->
        <a-tab-pane v-if="target.kind === 'collection'" key="variables">
          <template #tab>{{ t("container.variables") }}</template>
          <section class="panel-card">
            <div v-if="variables.length" class="kv-head">
              <span>{{ t("env.varName") }}</span>
              <span>{{ t("env.varValue") }}</span>
              <span class="action-cell">{{ t("requestWorkbench.actions") }}</span>
            </div>
            <div v-for="(row, index) in variables" :key="row.id" class="kv-row">
              <a-input v-model:value="row.key" data-testid="container-var-key" :placeholder="t('env.varName')" :aria-label="t('env.varName')" />
              <a-input v-model:value="row.value" data-testid="container-var-value" :placeholder="t('env.varValue')" :aria-label="t('env.varValue')" />
              <a-button size="small" danger type="text" class="row-delete" data-testid="container-var-delete" :aria-label="t('desktopPresentation.deleteVariable', { index: index + 1 })" :title="t('desktopPresentation.deleteVariable', { index: index + 1 })" @click="variables.splice(index, 1)"><DeleteOutlined /></a-button>
            </div>
            <p v-if="!variables.length" class="empty-hint">{{ t("desktopPresentation.empty") }}</p>
            <a-button size="small" class="add-row" data-testid="container-var-add" @click="addVar"><PlusOutlined /> {{ t("env.addVar") }}</a-button>
          </section>
        </a-tab-pane>

        <!-- 前置操作 -->
        <a-tab-pane key="pre">
          <template #tab>{{ t("container.preOperations") }}</template>
          <section class="panel-card">
            <div v-for="(op, index) in preOps" :key="op.id" class="op-row" data-testid="container-op-row">
              <div class="op-order num">{{ index + 1 }}</div>
              <div class="op-btns">
                <a-button size="small" type="text" :disabled="index === 0" :aria-label="t('testPresentation.operationUp', { index: index + 1 })" :title="t('testPresentation.operationUp', { index: index + 1 })" @click="move(preOps, index, -1)"><ArrowUpOutlined /></a-button>
                <a-button size="small" type="text" :disabled="index === preOps.length - 1" :aria-label="t('testPresentation.operationDown', { index: index + 1 })" :title="t('testPresentation.operationDown', { index: index + 1 })" @click="move(preOps, index, 1)"><ArrowDownOutlined /></a-button>
                <a-button size="small" danger type="text" :aria-label="t('testPresentation.operationDelete', { index: index + 1 })" :title="t('testPresentation.operationDelete', { index: index + 1 })" @click="preOps.splice(index, 1)"><DeleteOutlined /></a-button>
              </div>
              <a-textarea v-model:value="op.content" :rows="3" class="op-text" data-testid="container-op-content" :aria-label="t('testPresentation.operationContent', { index: index + 1 })" />
            </div>
            <p v-if="!preOps.length" class="empty-hint">{{ t("desktopPresentation.empty") }}</p>
            <a-button size="small" class="add-row" data-testid="container-pre-add" @click="addOp(preOps)"><PlusOutlined /> {{ t("container.addOperation") }}</a-button>
          </section>
        </a-tab-pane>

        <!-- 后置操作 -->
        <a-tab-pane key="post">
          <template #tab>{{ t("container.postOperations") }}</template>
          <section class="panel-card">
            <div v-for="(op, index) in postOps" :key="op.id" class="op-row" data-testid="container-op-row">
              <div class="op-order num">{{ index + 1 }}</div>
              <div class="op-btns">
                <a-button size="small" type="text" :disabled="index === 0" :aria-label="t('testPresentation.operationUp', { index: index + 1 })" :title="t('testPresentation.operationUp', { index: index + 1 })" @click="move(postOps, index, -1)"><ArrowUpOutlined /></a-button>
                <a-button size="small" type="text" :disabled="index === postOps.length - 1" :aria-label="t('testPresentation.operationDown', { index: index + 1 })" :title="t('testPresentation.operationDown', { index: index + 1 })" @click="move(postOps, index, 1)"><ArrowDownOutlined /></a-button>
                <a-button size="small" danger type="text" :aria-label="t('testPresentation.operationDelete', { index: index + 1 })" :title="t('testPresentation.operationDelete', { index: index + 1 })" @click="postOps.splice(index, 1)"><DeleteOutlined /></a-button>
              </div>
              <a-textarea v-model:value="op.content" :rows="3" class="op-text" data-testid="container-op-content" :aria-label="t('testPresentation.operationContent', { index: index + 1 })" />
            </div>
            <p v-if="!postOps.length" class="empty-hint">{{ t("desktopPresentation.empty") }}</p>
            <a-button size="small" class="add-row" data-testid="container-post-add" @click="addOp(postOps)"><PlusOutlined /> {{ t("container.addOperation") }}</a-button>
          </section>
        </a-tab-pane>
      </a-tabs>
      </fieldset>
      <p v-if="error" class="dialog-error" role="alert" data-testid="container-error">{{ error }}</p>
      <p v-if="saved" class="saved" role="status" data-testid="container-saved">{{ t("container.saved") }}</p>
    </div>
  </a-modal>
</template>

<style scoped>
.container-body { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.readonly-banner { margin: 0; }
.readonly-fieldset { border: 0; margin: 0; min-width: 0; padding: 0; }
.panel-card { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.kv-head { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) 40px; align-items: center; gap: 8px; padding: 0 2px; color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; }
.kv-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) 40px; align-items: center; gap: 8px; }
.kv-row :deep(.ant-input) { min-width: 0; }
.action-cell { text-align: right; }
.row-delete { color: var(--fail); }
.op-row { display: grid; grid-template-columns: 24px 28px minmax(0, 1fr); align-items: start; gap: 8px; padding: 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg); }
.op-order { padding-top: 6px; color: var(--text-subtle); font-family: var(--font-mono); font-size: var(--font-size-xs); text-align: right; }
.op-btns { display: flex; flex-direction: column; gap: 2px; }
.op-btns :deep(.ant-btn) { height: 22px; padding: 0; color: var(--text-muted); }
.op-btns :deep(.ant-btn-dangerous) { color: var(--fail); }
.op-text { min-width: 0; font-family: var(--font-mono); font-size: var(--font-size-sm); }
.empty-hint { margin: 0; padding: 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-sm); color: var(--text-muted); font-size: var(--font-size-sm); text-align: center; }
.add-row { align-self: flex-start; }
.dialog-error { margin: 0; padding: 8px 10px; border-left: 3px solid var(--fail); border-radius: var(--radius-sm); background: var(--fail-weak); color: var(--text); font-size: var(--font-size-sm); }
.saved { margin: 0; padding: 8px 10px; border-left: 3px solid var(--pass); border-radius: var(--radius-sm); background: var(--pass-weak); color: var(--text); font-size: var(--font-size-sm); }
.pill { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; line-height: 1; white-space: nowrap; }
.pill-info { color: var(--info); background: var(--info-weak); border-color: var(--info-border); }
</style>
