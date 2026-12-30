<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { Button as AButton, Input as AInput, Modal as AModal } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { DebugResult } from "@apitern/core";
import { appendExample, exampleDestination, exampleSource, previewExample, type ExampleTarget } from "./responseExamples.js";

const props = defineProps<{
  target: ExampleTarget;
  result: DebugResult;
  exchange: DebugResult["exchanges"][number];
  stale?: boolean;
}>();
const { t, locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const source = computed(() => exampleSource(props.target, props.result, props.exchange));
const preview = shallowRef<ReturnType<typeof previewExample>>(null);
const destination = computed(() => preview.value && exampleDestination(props.target, preview.value));
const open = ref(false), name = ref(""), added = ref(false);
const title = computed(() => zh.value ? "保存为响应示例" : "Save as response example");
function close() {
  open.value = false;
  preview.value = null;
}
watch([() => props.target.subject, () => props.target.api, () => props.target.disabled,
  () => props.result, () => props.exchange, () => props.stale], () => {
  close();
  added.value = false;
}, { flush: "sync" });
onBeforeUnmount(close);

function start() {
  if (!source.value || props.target.disabled) return;
  preview.value = previewExample(props.target, source.value);
  name.value = (zh.value ? "响应 " : "Response ") + source.value.status + " · " + props.exchange.order;
  open.value = true;
}
function confirm() {
  if (!open.value || !preview.value || !source.value) return;
  if (!appendExample(props.target, preview.value, name.value)) return;
  close();
  added.value = true;
}
</script>

<template>
  <a-button v-if="source" size="small" data-testid="response-example-capture" :disabled="target.disabled" @click="start">{{ zh ? '保存为示例…' : 'Save as example…' }}</a-button>
  <span v-if="added" class="notice" role="status">{{ zh ? '示例已添加到草稿，尚未保存。请保存接口。' : 'Added to draft. Save the API to keep it.' }}</span>
  <a-modal v-if="open" :open="open" :title="title" @cancel="close">
    <p class="target">{{ target.api.contract.metadata.name }} · {{ stale ? (zh ? '上次结果' : 'Previous result') : t('debugLoop.exchanges') }} #{{ exchange.order }}</p>
    <details v-if="result.source.sourceKind === 'asset'" data-testid="response-example-source">
      <summary>{{ t('debugLoop.sourceDetails') }}</summary>
      <div>{{ zh ? '执行时接口版本' : 'API revision at execution' }} · <code>{{ result.source.sourceApiRevision }}</code></div>
      <div>{{ zh ? '执行标识' : 'Run ID' }} · <code>{{ result.runId }}</code></div>
    </details>
    <p v-if="!preview" role="alert">{{ zh ? '响应 JSON 无效，无法生成示例。' : 'The response is not valid JSON.' }}</p>
    <p v-else-if="!destination" role="alert">{{ zh ? '请先检查共享响应引用或重复状态码。只可向明确的内联响应添加示例。' : 'Check shared response references and duplicate status codes. Examples need an unambiguous inline response.' }}</p>
    <template v-else>
      <p>{{ destination.inline ? (zh ? '追加示例' : 'Append example') : (zh ? '新增响应' : 'Create response') }} · {{ preview.status }} · {{ destination.media }}</p>
      <label>{{ zh ? '示例名称' : 'Example name' }}
        <a-input v-model:value="name" data-testid="response-example-name" />
      </label>
      <p class="warning">{{ zh ? '已遮盖常见凭据。请核对正文中是否仍有敏感信息。仅追加以下示例，不修改测试用例。' : 'Common credentials are masked. Check for other sensitive data before adding this example. Test cases stay unchanged.' }}</p>
      <pre data-testid="response-example-preview">{{ typeof preview.value === 'string' ? preview.value : JSON.stringify(preview.value, null, 2) }}</pre>
    </template>
    <template #footer>
      <a-button data-testid="response-example-cancel" @click="close">{{ t('common.cancel') }}</a-button>
      <a-button type="primary" data-testid="response-example-confirm" :disabled="target.disabled || !destination || !name.trim()" @click="confirm">{{ zh ? '添加到草稿' : 'Add to draft' }}</a-button>
    </template>
  </a-modal>
</template>
<style scoped>
.notice { color: var(--text-muted); font-size: var(--font-size-sm); }
.target { overflow-wrap: anywhere; font-weight: 600; }
details { margin-bottom: 10px; overflow-wrap: anywhere; font-size: var(--font-size-sm); }
summary { cursor: pointer; color: var(--accent); }
.warning { margin: 12px 0 8px; color: var(--text-secondary); }
pre { max-height: 38vh; margin: 0; padding: 10px; overflow: auto; overflow-wrap: anywhere; white-space: pre-wrap; background: var(--workbench-code); border-radius: var(--radius-sm); }
[role=alert] { color: var(--fail); }
</style>
