<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CheckCircleOutlined } from "@ant-design/icons-vue";
import { message, Alert as AAlert, Button as AButton, Input as AInput, Modal as AModal, Radio as ARadio, Select as ASelect } from "ant-design-vue";
import type { ComponentAsset, ModelAsset } from "@apicc/core";
import type { DocumentScope } from "@apicc/core";
import type { useEditorStore } from "../stores/editor.js";
import type { useDesignStore } from "../stores/design.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import { localDocumentDirectory, documentMatches } from "../lib/documentScope.js";
import DesignScopePreview from "./DesignScopePreview.vue";
import ContractImpactReview from "./ContractImpactReview.vue";
import EmptyState from "./EmptyState.vue";
import ContractDesigner from "./ContractDesigner.vue";
import DocumentPreview from "./DocumentPreview.vue";

const ATextarea = AInput.TextArea;
const ARadioGroup = ARadio.Group;

/**
 * Project design editor. Saved-snapshot export shares the Core document projection and
 * renders Markdown/HTML/OpenAPI in Node; this dialog captures the scope and complete editor-session
 * identity, then delegates the native save dialog and atomic write to the main process.
 */
const props = defineProps<{
  separateResponses?:boolean;
  editor: ReturnType<typeof useEditorStore>;
  design: ReturnType<typeof useDesignStore>;
  workspace: ReturnType<typeof useWorkspaceStore>;
  assets?: { models: ModelAsset[]; components: ComponentAsset[] };
  api?: Pick<import("../../../shared/types.js").ApiccApi, "debugPickFile">;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
  suggestCases?: (trigger: HTMLElement) => void;
  suggestingCases?: boolean;
  reportError?: (e: unknown) => void;
  readOnly?: boolean;
}>();
const { t, locale } = useI18n();

const savedVersion = ref<string | null>(null);
const activeView = ref<"contract" | "document">("document");
const exportOpen = ref(false);
const exportFormat = ref<"markdown" | "html" | "openapi-3.0" | "openapi-3.1">("markdown");
const exportEncoding = ref<"json" | "yaml">("json");
const exportInfoVersion = ref("");
const openapiExport = computed(() => exportFormat.value === "openapi-3.0" || exportFormat.value === "openapi-3.1");
const exportScopeKind = ref<DocumentScope["kind"]|"folders">("project");
const selectedFolders = ref<string[]>([]);
const selectedCollectionIds = ref<string[]>([]);
const selectedApiIds = ref<string[]>([]);
const selectedTags = ref<string[]>([]);
let exportIdentity = "";
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let lastPreviewSessionIdentity: string | null | undefined;
const saved = computed(() => savedVersion.value !== null && !props.design.dirty && savedVersion.value === props.design.committedContentVersion);
const previewError = computed(() => props.design.previewError === 'design-invalid-json' ? t('design.fixInvalidJson') : props.design.previewError);
const dirty = computed(() => props.editor.dirty || props.design.dirty);

const projectTree = computed(() => {
  const locator = props.editor.locator;
  return locator ? props.workspace.findProject({ workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId }) : null;
});
const directory = computed(() => localDocumentDirectory(projectTree.value));
const collectionOptions = computed(() => directory.value.folders.filter(item=>item.module).map(item=>({value:item.id,label:item.name})));
const folderOptions = computed(() => directory.value.folders.filter(item=>!item.module).map(item=>({value:item.key,label:item.name})));
const apiOptions = computed(() => directory.value.apis.map(item=>({value:item.id,label:item.name})));
const matches = computed(() => {
  const keys = exportScopeKind.value === "collections" ? selectedCollectionIds.value.map(id=>"folder:"+id)
    : exportScopeKind.value === "folders" ? selectedFolders.value
    : exportScopeKind.value === "apis" ? selectedApiIds.value.map(id=>"api:"+id) : [exportScopeKind.value];
  return documentMatches(directory.value,keys,selectedTags.value);
});
const exportDirty = computed(() => props.editor.dirty || props.design.dirty);
const invalidControlDrafts = computed(() => props.design.hasInvalidControls);
const validExportScope = computed(() => matches.value.length > 0);

/** 概览条：当前接口的身份、生命周期与规模，契约视图与文档视图共用。 */
const overview = computed(() => {
  const api = props.editor.api;
  if (!api) return null;
  const request = api.contract.request;
  return {
    name: api.contract.metadata.name,
    version: api.contract.metadata.version,
    status: api.contract.metadata.status,
    method: request.protocol === "http" ? request.method : request.protocol === "websocket" ? t("protocol.websocket") : t("protocol.soap"),
    methodKind: request.protocol === "http" ? request.method.toLowerCase() : "other",
    target: request.path || request.baseUrl,
    parameterCount: request.pathParams.length + request.query.length + request.headers.length + request.cookies.length,
    responseCount: api.contract.responses.length,
  };
});

// immediate：装配后首次挂载（含视图切换重挂）也要按当前接口水合，不等 apiId 变化。
watch(
  () => {
    const key = props.editor.activeKey;
    const session = key ? props.editor.sessions[key] : undefined;
    return [key, session?.generation] as const;
  },
  () => {
    props.design.load();
    savedVersion.value = null;
  },
  { immediate: true },
);
watch(() => props.editor.activeKey, () => { exportOpen.value = false; });
watch(() => props.design.contentVersion, () => {
  savedVersion.value = null;
  if (previewTimer) clearTimeout(previewTimer);
  previewTimer = undefined;
  const identity = props.design.sessionIdentity;
  const sessionChanged = lastPreviewSessionIdentity === undefined || lastPreviewSessionIdentity !== identity;
  lastPreviewSessionIdentity = identity;
  if (activeView.value !== "document" || !identity) return;
  if (sessionChanged) {
    void props.design.preview();
    return;
  }
  previewTimer = setTimeout(() => {
    previewTimer = undefined;
    if (activeView.value === "document") void props.design.preview();
  }, 180);
}, { flush: "post", immediate: true });

onUnmounted(() => {
  if (previewTimer) clearTimeout(previewTimer);
});

const impacts = ref<InstanceType<typeof ContractImpactReview>>();
async function onSave() {
  if (props.readOnly) return;
  savedVersion.value = null;
  try {
    // Reconcile the design draft with the current editor generation before it can write documentation.
    props.design.load();
    const pending = impacts.value?.beforeSave();
    const ids = pending ? await pending : [];
    if (!ids || props.readOnly) return;
    const identity = props.design.sessionIdentity;
    if (ids.length) await props.design.save(ids);
    else await props.design.save();
    // Applying selected boundary replacements can change the committed content.
    if (identity === props.design.sessionIdentity && !props.editor.dirty && !props.design.dirty) {
      savedVersion.value = props.design.committedContentVersion;
    }
  } catch (e) {
    savedVersion.value = null;
    props.reportError?.(e);
  }
}

function setView(view: "contract" | "document") {
  activeView.value = view;
  if (previewTimer) clearTimeout(previewTimer);
  previewTimer = undefined;
  if (view === "document") void props.design.preview();
}

function setContent(value: string) {
  if (!props.readOnly) props.design.setContent(value);
}

function onExport() {
  const key = props.editor.activeKey;
  const session = key ? props.editor.sessions[key] : undefined;
  if (!session) return;
  exportIdentity = exportSessionIdentity(session);
  exportFormat.value = "markdown";
  exportEncoding.value = "json";
  exportInfoVersion.value = "";
  exportScopeKind.value = "project";
  selectedCollectionIds.value = [session.locator.collectionId];
  selectedFolders.value = session.locator.folderIds.length ? ["folder:"+[session.locator.collectionId,...session.locator.folderIds].join("/")] : [];
  selectedApiIds.value = [session.locator.apiId];
  selectedTags.value = [...(props.editor.api?.contract.metadata.tags ?? [])];
  exportOpen.value = true;
}

function buildExportScope(): DocumentScope {
  switch (exportScopeKind.value) {
    case "project": return { kind: "project" };
    case "collections": return { kind: "collections", collectionIds: [...selectedCollectionIds.value] };
    case "apis": return { kind: "apis", contractIds: [...selectedApiIds.value] };
    case "folders": return { kind: "apis", contractIds: matches.value.map(item=>item.id) };
    case "tags": return { kind: "tags", tags: [...selectedTags.value] };
  }
}

async function exportDocument(saveFirst: boolean,draft=false) {
  try {
    const key = props.editor.activeKey;
    let session = key ? props.editor.sessions[key] : undefined;
    if (!session || exportSessionIdentity(session) !== exportIdentity) throw new Error(t("design.exportContextChanged"));
    if (saveFirst) {
      if (invalidControlDrafts.value) throw new Error(t("design.exportInvalidDraft"));
      props.design.load();
      const pending = impacts.value?.beforeSave();
      const ids = pending ? await pending : [];
      if (!ids || props.readOnly || !exportOpen.value) return;
      if (ids.length) await props.design.save(ids);
      else await props.design.save();
      session = props.editor.sessions[props.editor.activeKey ?? ""];
      if (!session || exportSessionIdentity(session) !== exportIdentity) throw new Error(t("design.exportContextChanged"));
    }
    const path = await props.design.exportDocument(
      exportFormat.value,
      draft ? {kind:"apis",contractIds:[session.locator.apiId]} : buildExportScope(),
      {
        ...(draft ? {draft:true} : {}),
        locale: locale.value === 'en' ? 'en' : 'zh-CN',
        ...(openapiExport.value ? {
          encoding: exportEncoding.value,
          ...(exportInfoVersion.value.trim() ? { infoVersion: exportInfoVersion.value.trim() } : {}),
        } : {}),
      },
    );
    exportOpen.value = false;
    if (path) void message.success(t("design.exported", { path }));
  } catch (e) {
    props.reportError?.(e);
  }
}

function exportSessionIdentity(session: NonNullable<ReturnType<typeof useEditorStore>["sessions"][string]>): string {
  const locator = session.locator;
  return JSON.stringify([session.root, session.generation, locator.workspaceId, locator.groupId, locator.projectId, locator.collectionId, ...locator.folderIds, locator.apiId]);
}

</script>

<template>
  <section class="design-panel" data-testid="design-panel">
    <ContractImpactReview ref="impacts" :session="editor.sessions[editor.activeKey ?? '']" :context="editor.activeKey ?? ''"
      :models="assets?.models" :components="assets?.components" :disabled="readOnly || invalidControlDrafts" />
    <EmptyState v-if="!editor.api" :text="t('design.empty')" />
    <template v-else>
      <header class="toolbar">
        <a-button size="small" type="primary" data-testid="design-save" :disabled="readOnly" @click="onSave">{{ t("design.save") }}</a-button>
        <a-button size="small" data-testid="design-export" @click="onExport">{{ t("design.export") }}</a-button>
        <a-button v-if="suggestCases" size="small" data-testid="ai-suggest-btn" :disabled="readOnly" :loading="suggestingCases"
          :aria-disabled="readOnly || suggestingCases" @click="!suggestingCases && suggestCases($event.currentTarget as HTMLElement)">{{ t("ai.suggestBtn") }}</a-button>
        <span class="toolbar-spacer"></span>
        <span v-if="saved" class="chip chip-pass" data-testid="design-saved"><CheckCircleOutlined /> {{ t("design.saved") }}</span>
        <span v-else-if="dirty" class="chip chip-warn" data-testid="design-unsaved">{{ t("editor.unsaved") }}</span>
        <span v-if="readOnly" class="chip chip-muted">{{ t("workspace.readonlyBadge") }}</span>
        <div class="view-switch">
          <button type="button" class="switch-item" :class="{ active: activeView === 'contract' }" :aria-pressed="activeView === 'contract'" data-testid="design-contract-tab" @click="setView('contract')">{{ t('design.contractTab') }}</button>
          <button type="button" class="switch-item" :class="{ active: activeView === 'document' }" :aria-pressed="activeView === 'document'" data-testid="design-document-tab" @click="setView('document')">{{ t('design.documentTab') }}</button>
        </div>
      </header>

      <div v-if="overview" class="overview" data-testid="design-overview">
        <span class="method-badge" :class="`is-${overview.methodKind}`">{{ overview.method }}</span>
        <span class="overview-name" :title="overview.name">{{ overview.name }}</span>
        <span v-if="overview.target" class="overview-target" :title="overview.target">{{ overview.target }}</span>
        <span class="chip" :class="`is-${overview.status}`">{{ t(`desktopPresentation.status.${overview.status}`) }}</span>
        <span v-if="overview.version" class="chip chip-muted">v{{ overview.version }}</span>
        <span class="toolbar-spacer"></span>
        <span class="overview-stat"><span class="stat-label">{{ t('editor.params') }}</span><b>{{ overview.parameterCount }}</b></span>
        <span class="overview-stat"><span class="stat-label">{{ t('contract.responses') }}</span><b>{{ overview.responseCount }}</b></span>
      </div>

      <a-modal v-model:open="exportOpen" :width="760" :title="t('design.exportDialogTitle')" :mask-closable="false" data-testid="design-export-dialog">
        <div class="export-options">
          <div class="export-field">
            <span class="field-label">{{ t('design.exportFormat') }}</span>
            <ARadioGroup v-model:value="exportFormat" data-testid="design-export-format">
              <a-radio value="markdown">Markdown</a-radio>
              <a-radio value="html">HTML</a-radio>
              <a-radio value="openapi-3.0">OpenAPI 3.0</a-radio>
              <a-radio value="openapi-3.1">OpenAPI 3.1</a-radio>
            </ARadioGroup>
          </div>

          <template v-if="openapiExport">
            <div class="export-field">
              <span class="field-label">{{ t('design.exportEncoding') }}</span>
              <ARadioGroup v-model:value="exportEncoding" data-testid="design-export-encoding">
                <a-radio value="json">JSON</a-radio>
                <a-radio value="yaml">YAML</a-radio>
              </ARadioGroup>
            </div>
            <div class="export-field">
              <span class="field-label">{{ t('design.exportInfoVersion') }}</span>
              <a-input v-model:value="exportInfoVersion" :placeholder="t('design.exportInfoVersionHint')" data-testid="design-export-info-version" />
            </div>
          </template>

          <div class="export-field">
            <span class="field-label">{{ t('design.exportScope') }}</span>
            <ARadioGroup v-model:value="exportScopeKind" data-testid="design-export-scope">
              <a-radio value="project">{{ t('design.exportProject') }}</a-radio>
              <a-radio value="collections">{{ t('design.exportCollections') }}</a-radio>
              <a-radio value="folders">{{ t('designScope.folder') }}</a-radio>
              <a-radio value="apis">{{ t('design.exportApis') }}</a-radio>
              <a-radio value="tags">{{ t('design.exportTags') }}</a-radio>
            </ARadioGroup>
          </div>

          <a-select v-if="exportScopeKind === 'collections'" v-model:value="selectedCollectionIds" mode="multiple" :options="collectionOptions" :placeholder="t('design.exportSelectCollections')" />
          <a-select v-else-if="exportScopeKind === 'folders'" v-model:value="selectedFolders" mode="multiple" :options="folderOptions" data-testid="design-export-folders" :placeholder="t('designScope.folder')" />
          <a-select v-else-if="exportScopeKind === 'apis'" v-model:value="selectedApiIds" mode="multiple" :options="apiOptions" :placeholder="t('design.exportSelectApis')" />
          <a-select v-else-if="exportScopeKind === 'tags'" v-model:value="selectedTags" mode="multiple" :options="directory.tags.map(tag=>({label:tag,value:tag}))" :placeholder="t('design.exportEnterTags')" />
          <DesignScopePreview :entries="matches" :openapi="openapiExport" />
          <div v-if="!invalidControlDrafts" class="draft-export">
            <span>{{ t('designScope.draft') }} · {{ overview?.name }} · {{ overview?.method }} {{ overview?.target }}</span>
            <a-button data-testid="design-export-draft" @click="exportDocument(false,true)">{{ t('designScope.exportDraft') }}</a-button>
          </div>

          <a-alert v-if="exportDirty" type="warning" show-icon :message="t('design.exportSavedWarning')" :description="invalidControlDrafts ? t('design.exportInvalidDraft') : undefined" />
        </div>
        <template #footer>
          <a-button data-testid="design-export-cancel" @click="exportOpen = false">{{ t('design.exportCancel') }}</a-button>
          <a-button v-if="exportDirty && !invalidControlDrafts && !readOnly" :disabled="!validExportScope" data-testid="design-export-save-first" @click="exportDocument(true)">{{ t('design.exportSaveFirst') }}</a-button>
          <a-button type="primary" data-testid="design-export-saved" :disabled="!validExportScope" @click="exportDocument(false)">{{ exportDirty ? t('design.exportSaved') : t('design.export') }}</a-button>
        </template>
      </a-modal>

      <div class="panel-content">
        <div v-show="activeView === 'contract'" class="content-view" data-testid="design-contract-view">
          <ContractDesigner :api="props.api" :separate-responses="separateResponses"
            :key="design.sessionIdentity ?? 'no-session'"
            :editor="editor"
            :assets="assets"
            :view-model="viewModel"
            :draft-scope="'contract'"
            :drafts="design.activeControlDrafts"
            :read-only="readOnly"
            @update:control-draft="design.setControlDraft"
            @clear:control-drafts="design.clearControlDrafts"
            @move:control-drafts="design.moveControlDrafts"
          />
        </div>
        <div v-show="activeView === 'document'" class="content-view document-view" data-testid="design-document-view">
          <div class="doc-editor">
            <label class="doc-title" for="design-content">{{ t('design.documentTab') }}</label>
            <a-textarea
              id="design-content"
              :value="design.content"
              :rows="10"
              class="design-text"
              :placeholder="t('design.placeholder')"
              data-testid="design-content"
              :disabled="readOnly"
              @update:value="setContent($event as string)"
            />
            <details class="raw-document">
              <summary>{{ t('design.rawDocument') }}</summary>
              <pre class="preview-text">{{ design.content || t("design.previewEmpty") }}</pre>
            </details>
          </div>
          <DocumentPreview :status="design.previewStatus" :result="design.previewResult" :error="previewError" />
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.design-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  height: 100%;
  min-width: 0;
  padding: 12px;
  box-sizing: border-box;
  font-size: var(--font-size-md);
  background: var(--workbench-background);
}
.toolbar, .overview {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.toolbar { flex: none; }
.toolbar-spacer { flex: 1 1 auto; }
.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--radius-full);
  font-size: var(--font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}
.chip-pass { background: var(--pass-weak); color: var(--pass); }
.chip-warn { background: var(--warn-weak); color: var(--warn); }
.chip-muted { border: 1px solid var(--border); background: var(--subtle); color: var(--text-muted); }
.chip.is-draft { background: var(--subtle); color: var(--text-muted); }
.chip.is-published { background: var(--pass-weak); color: var(--pass); }
.chip.is-deprecated { background: var(--warn-weak); color: var(--warn); }
.view-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--subtle);
}
.switch-item {
  min-height: 26px;
  padding: 2px 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: 500;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.switch-item:hover { background: var(--hover); color: var(--text); }
.switch-item.active { border-color: var(--border); background: var(--bg); color: var(--text); box-shadow: var(--shadow-xs); }
.switch-item:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.method-badge {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: var(--font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}
.method-badge.is-get { background: var(--pass-weak); color: var(--workbench-method-get); }
.method-badge.is-post { background: var(--warn-weak); color: var(--workbench-method-post); }
.method-badge.is-put { background: var(--info-weak); color: var(--workbench-method-put); }
.method-badge.is-patch { background: var(--accent-weak); color: var(--workbench-method-patch); }
.method-badge.is-delete { background: var(--fail-weak); color: var(--workbench-method-delete); }
.method-badge.is-other { background: var(--subtle); color: var(--text-secondary); }
.overview-name { font-weight: 600; overflow-wrap: anywhere; }
.overview-target { font-family: var(--font-mono); font-size: var(--font-size-sm); color: var(--text-muted); overflow-wrap: anywhere; }
.overview-stat { display: inline-flex; align-items: baseline; gap: 4px; font-size: var(--font-size-sm); color: var(--text-muted); white-space: nowrap; }
.overview-stat b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
.panel-content { flex: 1; min-height: 0; min-width: 0; overflow: auto; }
.content-view {
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  box-sizing: border-box;
}
.document-view { display: flex; flex-direction: column; gap: 10px; }
.doc-editor { display: grid; gap: 6px; min-width: 0; }
.doc-title { font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.design-text { font-family: var(--font-mono); font-size: var(--font-size-sm); resize: vertical; }
.raw-document { min-width: 0; }
.raw-document summary { cursor: pointer; color: var(--accent); font-size: var(--font-size-sm); }
.raw-document summary:hover { color: var(--accent-hover); }
.preview-text {
  margin: 6px 0 0;
  padding: 8px 10px;
  max-height: 220px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--workbench-code);
  color: var(--text-secondary);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.export-options { display: grid; gap: 14px; max-height:59vh; overflow:auto; padding-inline-end:4px; }
.draft-export { display:flex; align-items:center; justify-content:space-between; gap:8px; overflow-wrap:anywhere; }
.export-field { display: grid; gap: 6px; min-width: 0; }
.field-label { font-size: var(--font-size-xs); font-weight: 600; color: var(--text-muted); }
</style>
