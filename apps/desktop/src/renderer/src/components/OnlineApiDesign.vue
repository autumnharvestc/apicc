<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Button as AButton, Input as AInput, Select as ASelect } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { ApiAsset, ContractCollection, ContractFolder, ContractProject } from "@apicc/core";
import { ApiAssetSchema } from "@apicc/core/schema";
import { createReadonlyProjectAssetContext } from "@apicc/core/assets/context";
import { buildDocumentProjection } from "@apicc/core/design/projection";
import { renderDocumentHtml, renderDocumentMarkdown } from "@apicc/core/design/document";
import DocumentPreview from "./DocumentPreview.vue";

const props = defineProps<{
  asset: ApiAsset;
  project: ContractProject;
  revision: string;
  invalid: boolean;
  readOnly: boolean;
  saveFile?: (name: string, content: string) => Promise<string>;
}>();
const { t, locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const ATextarea = AInput.TextArea;
const metadata = computed(() => props.asset.contract.metadata);
const lifecycle = computed(() => ["draft", "published", "deprecated"].map(value => ({
  value, label: t("desktopPresentation.status." + value),
})));
const projection = computed(() => {
  if (props.invalid) return null;
  const parsed = ApiAssetSchema.safeParse(props.asset);
  if (!parsed.success) return null;
  const draft = parsed.data;
  const id = draft.contract.id;
  // Keep the real collection/folder path and shared dependencies. Only this buffer belongs in the preview.
  function select<T extends ContractCollection | ContractFolder>(node: T): T {
    return {
      ...node, apis: node.apis.filter(api => api.contract.id === id).map(() => draft),
      folders: node.folders.map(folder => select(folder)),
    };
  }
  const project = { ...props.project, collections: props.project.collections.map(collection => select(collection)) };
  try {
    const context = createReadonlyProjectAssetContext({
      projectId: project.id, assets: [draft], models: project.models, components: project.components,
    });
    const view = buildDocumentProjection({ project, context, definitionRevision: props.revision }, { kind: "apis", contractIds: [id] });
    return view.apis.length === 1 ? view : null;
  } catch {
    return null;
  }
});

const format = ref<"md" | "html">("md");
const saving = ref(false), message = ref("");
watch(projection, () => { message.value = ""; });
async function download() {
  const current = projection.value;
  if (!current || saving.value || !props.saveFile) return;
  saving.value = true;
  message.value = "";
  try {
    const content = format.value === "md" ? renderDocumentMarkdown(current) : renderDocumentHtml(current);
    const path = await props.saveFile("api." + format.value, content);
    if (path && projection.value === current) message.value = t("design.exported", { path });
  } catch {
    if (projection.value === current) message.value = zh.value ? "导出失败，请检查保存位置。" : "Export failed. Check the destination.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="online-design">
    <div class="metadata">
      <label>{{ t('design.description') }}<a-input v-model:value="metadata.description" :disabled="readOnly" /></label>
      <label>{{ t('design.version') }}<a-input v-model:value="metadata.version" :disabled="readOnly" /></label>
      <label>{{ t('design.lifecycle') }}<a-select v-model:value="metadata.status" :options="lifecycle" :disabled="readOnly" /></label>
      <label>{{ t('design.tags') }}<a-select v-model:value="metadata.tags" mode="tags" :disabled="readOnly" /></label>
    </div>
    <label>{{ t('design.documentationSection') }}
      <a-textarea v-model:value="asset.documentation" :rows="4" :disabled="readOnly" data-testid="design-content" />
    </label>
    <div v-if="saveFile" class="export">
      <span>{{ zh ? '仅导出当前接口草稿，不会保存项目。' : 'Export this API draft without saving the project.' }}</span>
      <a-select v-model:value="format" :aria-label="t('design.exportFormat')" :disabled="saving"
        :options="[{ value: 'md', label: 'Markdown' }, { value: 'html', label: 'HTML' }]" />
      <a-button data-testid="online-design-export" :disabled="!projection" :loading="saving" @click="download">{{ t('design.export') }}</a-button>
    </div>
    <span v-if="message" role="status">{{ message }}</span>
    <details v-if="revision" data-testid="online-design-source">
      <summary>{{ zh ? '草稿基于的已保存版本' : 'Saved revision behind this draft' }}</summary>
      <code>{{ revision }}</code>
    </details>
    <DocumentPreview :status="projection ? 'ready' : 'invalid'" :result="null" :projection="projection"
      :error="projection ? undefined : (zh ? '无法预览。请检查契约输入和当前项目中的接口。' : 'Check the contract fields and the API in the current project.')" />
  </section>
</template>
<style scoped>
.online-design { display: grid; min-width: 0; flex: none; gap: 12px; }
.metadata { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(170px, 100%), 1fr)); gap: 8px; }
label { display: grid; gap: 4px; min-width: 0; color: var(--text-secondary); font-size: var(--font-size-sm); }
.export { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.export span { flex: 1 1 190px; color: var(--text-muted); font-size: var(--font-size-sm); }
.export :deep(.ant-select) { min-width: 126px; }
[role=status] { overflow-wrap: anywhere; }
details { font-size: var(--font-size-sm); overflow-wrap: anywhere; }
summary { cursor: pointer; color: var(--accent); }
</style>
