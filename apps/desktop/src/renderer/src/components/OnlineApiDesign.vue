<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import { computed, ref, shallowRef, watch } from "vue";
import { Button as AButton, Input as AInput, Radio as ARadio, Select as ASelect } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import { stringify as stringifyYaml } from "yaml";
import type { ApiAsset, ContractCollection, ContractFolder, ContractProject, DocumentScope } from "@apitern/core";
import { ApiAssetSchema } from "@apitern/core/schema";
import { createReadonlyProjectAssetContext } from "@apitern/core/assets/context";
import { buildDocumentProjection } from "@apitern/core/design/projection";
import { renderDocumentHtml, renderDocumentMarkdown } from "@apitern/core/design/document";
import { exportOpenapi, type OpenapiExportDiagnostic } from "@apitern/core/design/openapi";
import { exportDiagnosticText } from "../../../shared/openapiDiagnostic.js";
import DocumentPreview from "./DocumentPreview.vue";
import DesignScopePreview from "./DesignScopePreview.vue";
import { projectDocumentDirectory, documentMatches } from "../lib/documentScope.js";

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
const ARadioGroup = ARadio.Group;
const metadata = computed(() => props.asset.contract.metadata);
const lifecycle = computed(() => ["draft", "published", "deprecated"].map(value => ({
  value, label: t("desktopPresentation.status." + value),
})));
const selected = ref("draft");
const tags = ref<string[]>([]);
const directory = computed(() => projectDocumentDirectory(props.project));
const matches = computed(() => {
  if (selected.value !== "draft") return documentMatches(directory.value,[selected.value],tags.value);
  const {id,metadata,request}=props.asset.contract;
  return directory.value.apis.filter(row => row.id===id).map(row=>({
    ...row,name:metadata.name+" · "+(request.protocol==="http"?request.method:request.protocol.toUpperCase())+" "+request.path,
  }));
});
watch([() => props.project.id,() => props.asset.contract.id], () => {selected.value="draft"; tags.value=[];}, {flush:"sync"});
const source = computed(() => {
  if (selected.value !== "draft") {
    if (!matches.value.length) return null;
    try {
      const project = props.project;
      const context = createReadonlyProjectAssetContext({
        projectId:project.id, assets:directory.value.assets, models:project.models, components:project.components,
      });
      const snapshot={project,context,definitionRevision:props.revision};
      const scope:DocumentScope={kind:"apis",contractIds:matches.value.map(api=>api.id)};
      const view=buildDocumentProjection(snapshot,scope);
      return view.apis.length===scope.contractIds.length ? {snapshot,scope,view} : null;
    } catch { return null; }
  }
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
    const snapshot = { project, context, definitionRevision: props.revision };
    const scope: DocumentScope = { kind: "apis", contractIds: [id] };
    const view = buildDocumentProjection(snapshot, scope);
    return view.apis.length === 1 ? { snapshot, scope, view } : null;
  } catch {
    return null;
  }
});

const projection = computed(() => source.value?.view ?? null);
const format = ref<"md" | "html" | "openapi-3.0" | "openapi-3.1">("md");
const encoding = ref<"json" | "yaml">("json");
const review = shallowRef<{ issues: OpenapiExportDiagnostic[]; output?: { name: string; content: string } }>();
const saving = ref(false), message = ref("");
// Consent belongs to one exact draft and export format. Never reuse it after a buffer switch.
watch([source, format, encoding, () => props.readOnly, () => props.saveFile], () => {
  message.value = "";
  review.value = undefined;
}, { flush: "sync" });
async function download(confirmed = false) {
  const current = source.value;
  if (!current || saving.value || !props.saveFile) return;
  const approved = confirmed ? review.value?.output : undefined;
  if (confirmed && !approved) return;
  review.value = undefined;
  saving.value = true;
  message.value = "";
  try {
    let output = approved;
    if (!output && (format.value === "openapi-3.0" || format.value === "openapi-3.1")) {
      const result = exportOpenapi(current.snapshot, current.scope, {
        version: format.value === "openapi-3.0" ? "3.0" : "3.1", allowLossy: false,
      });
      const errors = result.diagnostics.filter(issue => issue.severity === "error");
      if (errors.length) {
        review.value = { issues: errors };
        return;
      }
      output = {
        name: "api.openapi." + encoding.value,
        content: encoding.value === "yaml" ? stringifyYaml(result.document) : JSON.stringify(result.document, null, 2) + "\n",
      };
      if (result.blocked) {
        review.value = { issues: result.diagnostics.filter(issue => issue.lossy), output };
        return;
      }
    }
    output ??= {
      name: "api." + format.value,
      content: format.value === "md" ? renderDocumentMarkdown(current.view) : renderDocumentHtml(current.view),
    };
    const path = await props.saveFile(output.name, output.content);
    if (path && source.value === current) message.value = t("design.exported", { path });
  } catch {
    if (source.value === current) message.value = zh.value ? "导出失败，请检查契约和保存位置。" : "Export failed. Check the contract and destination.";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <section class="online-design">
    <div class="metadata">
      <label>{{ t('design.description') }}<a-input v-model:value="metadata.description" :disabled="readOnly" /></label>
      <RevisionLink kind="api" :asset-id="asset.contract.id" />
      <label>{{ t('design.version') }}<a-input v-model:value="metadata.version" :disabled="readOnly" /></label>
      <label>{{ t('design.lifecycle') }}<a-select v-model:value="metadata.status" :options="lifecycle" :disabled="readOnly" /></label>
      <label>{{ t('design.tags') }}<a-select v-model:value="metadata.tags" mode="tags" :disabled="readOnly" /></label>
    </div>
    <label>{{ t('design.documentationSection') }}
      <a-textarea v-model:value="asset.documentation" :rows="4" :disabled="readOnly" data-testid="design-content" />
    </label>
    <div v-if="saveFile" class="export-scopes">
      <label>{{ t("design.exportScope") }}
        <select v-model="selected" data-testid="online-design-scope" :disabled="saving">
          <option value="draft">{{ t("designScope.draft") }}</option>
          <optgroup :label="t('designScope.saved')">
            <option value="project">{{ t("design.exportProject") }}</option>
            <option value="tags">{{ t("design.exportTags") }}</option>
          </optgroup>
          <optgroup :label="t('design.exportCollections')">
            <option v-for="item in directory.folders.filter(row=>row.module)" :key="item.key" :value="item.key">{{ item.name }}</option>
          </optgroup>
          <optgroup :label="t('designScope.folder')">
            <option v-for="item in directory.folders.filter(row=>!row.module)" :key="item.key" :value="item.key">{{ item.name }}</option>
          </optgroup>
          <optgroup :label="t('design.exportApis')">
            <option v-for="item in directory.apis" :key="item.key" :value="item.key">{{ item.name }}</option>
          </optgroup>
        </select>
      </label>
      <label v-if="selected === 'tags'">{{ t('design.tags') }}
        <select v-model="tags" multiple data-testid="online-design-tags" :disabled="saving">
          <option v-for="tag in directory.tags" :key="tag" :value="tag">{{ tag }}</option>
        </select>
      </label>
    </div>
    <DesignScopePreview v-if="saveFile" :entries="matches" :draft="selected==='draft'" :openapi="format.startsWith('openapi-')" />
    <div v-if="saveFile" class="export">
      <ARadioGroup v-model:value="format" data-testid="online-design-format" :aria-label="t('design.exportFormat')" :disabled="saving">
        <a-radio value="md">Markdown</a-radio>
        <a-radio value="html">HTML</a-radio>
        <a-radio value="openapi-3.0">OpenAPI 3.0</a-radio>
        <a-radio value="openapi-3.1">OpenAPI 3.1</a-radio>
      </ARadioGroup>
      <ARadioGroup v-if="format.startsWith('openapi-')" v-model:value="encoding" data-testid="online-design-encoding"
        :aria-label="t('design.exportEncoding')" :disabled="saving">
        <a-radio value="json">JSON</a-radio>
        <a-radio value="yaml">YAML</a-radio>
      </ARadioGroup>
      <a-button data-testid="online-design-export" :disabled="!projection || !!review?.output" :loading="saving" @click="download()">{{ t('design.export') }}</a-button>
    </div>
    <div v-if="review" role="alert" class="diagnostics" data-testid="online-design-diagnostics">
      <strong v-if="review.output">{{ zh ? 'OpenAPI 导出会省略或转换以下内容。是否继续？' : 'OpenAPI will omit or change the following details. Continue?' }}</strong>
      <strong v-else>{{ zh ? '无法导出 OpenAPI，请先修复以下问题。' : 'Fix these issues before exporting OpenAPI.' }}</strong>
      <ul>
        <li v-for="(issue, index) in review.issues" :key="index">
          <code>{{ issue.path }}</code> · {{ exportDiagnosticText(issue, zh) }} <small>({{ issue.code }})</small>
        </li>
      </ul>
      <div v-if="review.output" class="actions">
        <a-button data-testid="online-design-cancel" @click="review = undefined">{{ zh ? '取消' : 'Cancel' }}</a-button>
        <a-button data-testid="online-design-confirm" @click="download(true)">{{ zh ? '仍然导出' : 'Export anyway' }}</a-button>
      </div>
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
.export-scopes { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr)); gap:8px; }
.export-scopes select { max-width:100%; min-width:0; }
.export span { flex: 1 1 190px; color: var(--text-muted); font-size: var(--font-size-sm); }
.export :deep(.ant-radio-group), .actions { display: flex; flex-wrap: wrap; gap: 6px; }
.diagnostics { min-width: 0; overflow-wrap: anywhere; font-size: var(--font-size-sm); }
.diagnostics ul { max-height: 12rem; overflow: auto; padding-inline-start: 1.4em; margin-block: 8px; }
.diagnostics small { color: var(--text-muted); }
[role=status] { overflow-wrap: anywhere; }
details { font-size: var(--font-size-sm); overflow-wrap: anywhere; }
summary { cursor: pointer; color: var(--accent); }
</style>
