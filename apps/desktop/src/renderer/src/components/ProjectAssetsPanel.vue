<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, watch } from "vue";
import { InboxOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import { ComponentAssetSchema, ModelAssetSchema } from "@apicc/core/schema";
import type { ComponentAsset, ModelAsset } from "@apicc/core";
import { sameProjectSaveValue } from "@apicc/core/collaboration/project-save";
import type { ApiccApi } from "../../../shared/types.js";
import type { CreateComponentInput, CreateModelInput } from "../../../shared/types.js";
import type { DeleteAssetResult } from "../stores/assets.js";
import type { ComponentLocator, ModelLocator, ProjectLocator } from "../../../shared/locations.js";
import SchemaEditor from "./SchemaEditor.vue";
import CredentialEditor from "./CredentialEditor.vue";
import ComponentDefinitionEditor from "./ComponentDefinitionEditor.vue";
import type { ProjectAssetTarget } from "../projectAssetTarget.js";
import { LocalWorkspaceError } from "../../../shared/workspace-refresh.js";
import { diskErrorMessage } from "../diskRefreshPresentation.js";
import { assetDraftText, createProjectAssetDrafts, discardProjectAssetDrafts, hasProjectAssetDrafts, hasAssetControlDrafts, setAssetControlDraft, clearAssetControlDrafts, moveAssetControlDrafts, type ProjectAssetDrafts } from "../stores/assetDrafts.js";

const props = defineProps<{
  assets: {
    projectLocator: ProjectLocator | null;
    models: ModelAsset[];
    components: ComponentAsset[];
    createModel(input: CreateModelInput): Promise<ModelAsset>;
    saveModel(locator: ModelLocator, model: ModelAsset): Promise<ModelAsset>;
    createComponent(input: CreateComponentInput): Promise<ComponentAsset>;
    saveComponent(locator: ComponentLocator, component: ComponentAsset): Promise<ComponentAsset>;
    deleteAsset(input: { kind: "model"; locator: ModelLocator } | { kind: "component"; locator: ComponentLocator }): Promise<DeleteAssetResult>;
  };
  api?: ApiccApi;
  credentialContextKey?: string;
  readOnly?: boolean;
  direct?: boolean;
  target?: ProjectAssetTarget | null;
  refreshFromDisk?: () => Promise<void>;
  drafts?: ProjectAssetDrafts;
}>();
const emit = defineEmits<{ "credential-changed": [owner: string | undefined] }>();
const { t } = useI18n();
const localDrafts = createProjectAssetDrafts();
const drafts = computed(() => props.drafts ?? localDrafts);
const activeSection = computed({ get: () => drafts.value.activeSection ?? "models", set: (value: "models" | "components") => { drafts.value.activeSection = value; } });
const selectedModelId = computed({ get: () => drafts.value.selectedModelId, set: value => { drafts.value.selectedModelId = value; } });
const selectedComponentKey = computed({ get: () => drafts.value.selectedComponentKey, set: value => { drafts.value.selectedComponentKey = value; } });
const modelDrafts = computed(() => drafts.value.models);
const componentDrafts = computed(() => drafts.value.components);
const savingModel = ref(false);
const savingComponent = ref(false);
const newComponentKind = ref<CreateComponentInput["kind"]>("parameter");
const error = ref("");
const diskFailure = ref(false);
const refreshingDisk = ref(false);
const feedback = ref("");
const targetMissing = ref(false);
let mounted = true;
onBeforeUnmount(() => { mounted = false; });
const model = computed(() => props.assets.models.find((item) => item.id === selectedModelId.value) ?? null);
const component = computed(() => props.assets.components.find((item) => `${item.kind}:${item.id}` === selectedComponentKey.value) ?? null);
const selectedModelDraft = computed(() => modelDrafts.value.get(selectedModelId.value));
const selectedComponentDraft = computed(() => componentDrafts.value.get(selectedComponentKey.value));
const componentWorking = computed(() => selectedComponentDraft.value?.value);
const authComponent = computed(() => componentWorking.value?.kind === "auth" ? componentWorking.value : null);
const assetText = assetDraftText;
const schemaScope = (modelId: string) => `model.${modelId}.schema`;
const modelSchemaScope = computed(() => schemaScope(selectedModelId.value));
const invalidModelSchema = computed(() => hasAssetControlDrafts(drafts.value, modelSchemaScope.value, true));
const componentScope = (key: string) => `component.${key}`;
const selectedComponentScope = computed(() => componentScope(selectedComponentKey.value));
const invalidComponentControls = computed(() => hasAssetControlDrafts(drafts.value, selectedComponentScope.value, true));
const componentTextMatchesValue = computed(() => {
  try { return !!componentWorking.value && sameProjectSaveValue(componentWorking.value, JSON.parse(selectedComponentDraft.value?.text ?? "")); }
  catch { return false; }
});
const componentValidation = computed(() => {
  const draft = selectedComponentDraft.value;
  if (!draft) return "";
  let candidate: unknown;
  try { candidate = JSON.parse(draft.text); } catch { return t("assetEditor.rawInvalid"); }
  const parsed = ComponentAssetSchema.safeParse(candidate);
  if (!parsed.success) return parsed.error.issues.some(issue => issue.path.join(".") === "definition.status") ? t("assetEditor.invalidStatus") : t("assetEditor.invalidDefinition");
  if (parsed.data.id !== component.value?.id || parsed.data.kind !== component.value?.kind) return t("contract.assetIdentityChanged");
  return "";
});
const modelConflict = computed(() => !!model.value && !!selectedModelDraft.value
  && assetText(model.value) !== selectedModelDraft.value.baseline
  && (assetText(selectedModelDraft.value.value) !== selectedModelDraft.value.baseline || hasAssetControlDrafts(drafts.value, modelSchemaScope.value)));
const componentConflict = computed(() => !!component.value && !!selectedComponentDraft.value
  && assetText(component.value) !== selectedComponentDraft.value.baseline
  && (selectedComponentDraft.value.text !== selectedComponentDraft.value.baseline || hasAssetControlDrafts(drafts.value, selectedComponentScope.value)));
// Presentation-only draft markers; they never mutate or reset the stored drafts.
function modelDirty(id: string): boolean {
  const draft = modelDrafts.value.get(id);
  return !!draft && (assetText(draft.value) !== draft.baseline || hasAssetControlDrafts(drafts.value, schemaScope(id)));
}
function componentDirty(key: string): boolean {
  const draft = componentDrafts.value.get(key);
  return !!draft && (draft.text !== draft.baseline || hasAssetControlDrafts(drafts.value, componentScope(key)));
}
const dirtyModelIds = computed(() => new Set(props.assets.models.filter((item) => modelDirty(item.id)).map((item) => item.id)));
const dirtyComponentKeys = computed(() => new Set(props.assets.components.filter((item) => componentDirty(item.kind + ":" + item.id)).map((item) => item.kind + ":" + item.id)));
const selectedModelDirty = computed(() => modelDirty(selectedModelId.value));
const selectedComponentDirty = computed(() => componentDirty(selectedComponentKey.value));
defineExpose({ hasDrafts: () => hasProjectAssetDrafts(drafts.value), discardDrafts: () => {
  discardProjectAssetDrafts(drafts.value);
  resetModelDraft(); resetComponentDraft();
} });

function resetModelDraft() {
  const current = model.value;
  if (current) {
    clearAssetControlDrafts(drafts.value, schemaScope(current.id));
    const baseline = assetText(current);
    modelDrafts.value.set(current.id, shallowReactive({ baseline, value: shallowReactive(JSON.parse(baseline) as ModelAsset) }));
  }
}
function resetComponentDraft() {
  const current = component.value;
  if (current) {
    clearAssetControlDrafts(drafts.value, componentScope(`${current.kind}:${current.id}`));
    const baseline = assetText(current);
    componentDrafts.value.set(`${current.kind}:${current.id}`, { baseline, text: baseline, value: JSON.parse(baseline) as ComponentAsset });
  }
}

watch([model, () => props.drafts], () => {
  const draft = selectedModelDraft.value;
  if (!draft || assetText(draft.value) === draft.baseline && !hasAssetControlDrafts(drafts.value, modelSchemaScope.value)) resetModelDraft();
}, { immediate: true });
watch([component, () => props.drafts], () => {
  const draft = selectedComponentDraft.value;
  if (!draft || draft.text === draft.baseline && !hasAssetControlDrafts(drafts.value, selectedComponentScope.value)) resetComponentDraft();
}, { immediate: true });
// The text remains the existing durable draft representation. A stable working
// copy lets normal fields retain incomplete values without reparsing on input.
watch(() => selectedComponentDraft.value?.value, (value, previous) => {
  const draft = selectedComponentDraft.value;
  if (draft && value && value === previous) draft.text = assetText(value);
}, { deep: true, flush: "sync" });
watch(() => [selectedComponentDraft.value, selectedComponentDraft.value?.text] as const, ([draft, text]) => {
  if (!draft || !text || draft.value && componentTextMatchesValue.value) return;
  try {
    const parsed = ComponentAssetSchema.safeParse(JSON.parse(text));
    if (parsed.success && parsed.data.id === component.value?.id && parsed.data.kind === component.value?.kind) {
      clearAssetControlDrafts(drafts.value, selectedComponentScope.value);
      draft.value = parsed.data;
    }
  } catch { /* Keep invalid advanced text and the last editable object separately. */ }
  if (!draft.value) draft.value = JSON.parse(draft.baseline) as ComponentAsset;
}, { immediate: true, flush: "sync" });
watch(() => JSON.stringify([props.assets.projectLocator, props.credentialContextKey]), () => {
  if (props.drafts) return;
  discardProjectAssetDrafts(localDrafts);
  resetModelDraft();
  resetComponentDraft();
});
watch(() => props.assets.models.map((item) => item.id).join("|"), () => {
  if (!props.assets.models.some((item) => item.id === selectedModelId.value)) selectedModelId.value = props.assets.models[0]?.id ?? "";
}, { immediate: true });
watch(() => props.assets.components.map((item) => `${item.kind}:${item.id}`).join("|"), () => {
  if (!props.assets.components.some((item) => `${item.kind}:${item.id}` === selectedComponentKey.value)) {
    const first = props.assets.components[0];
    selectedComponentKey.value = first ? `${first.kind}:${first.id}` : "";
  }
}, { immediate: true });
watch(() => props.target, (target) => {
  targetMissing.value = false;
  if (!target) return;
  if (target.kind === "model") {
    activeSection.value = "models";
    targetMissing.value = !props.assets.models.some((item) => item.id === target.id);
    selectedModelId.value = targetMissing.value ? "" : target.id;
  } else {
    activeSection.value = "components";
    const component = props.assets.components.find((item) => item.id === target.id && item.kind === "auth");
    targetMissing.value = !component;
    if (component) selectComponent(component);
    else selectedComponentKey.value = "";
  }
}, { immediate: true });

function projectLocator() {
  const locator = props.assets.projectLocator;
  if (!locator) throw new Error(t("contract.assetsNotLoaded"));
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
}

function referenceMessage(references: Array<{ ownerId: string; path: string }>): string {
  const callers = references.map((item) => `${item.ownerId} · ${item.path}`).join("；");
  return t("contract.assetInUse", { count: references.length, callers });
}

function showError(cause: unknown) {
  diskFailure.value = cause instanceof LocalWorkspaceError;
  error.value = diskErrorMessage(cause, t);
}

async function refreshAfterFailure() {
  if (!props.refreshFromDisk || refreshingDisk.value) return;
  refreshingDisk.value = true;
  try {
    await props.refreshFromDisk();
    error.value = "";
    diskFailure.value = false;
  } catch (cause) { showError(cause); }
  finally { refreshingDisk.value = false; }
}

async function addModel() {
  if (props.readOnly) return;
  diskFailure.value = false;
  error.value = "";
  feedback.value = "";
  try {
    const created = await props.assets.createModel({
      name: t("contract.newModel"), description: "",
      schema: { kind: "object", properties: {}, required: [], additionalProperties: false },
    });
    if (!mounted) return;
    selectedModelId.value = created.id;
    activeSection.value = "models";
    feedback.value = t("contract.assetCreated");
  } catch (cause) { showError(cause); }
}

async function saveModel() {
  const draft = selectedModelDraft.value;
  if (!model.value || !draft || props.readOnly || modelConflict.value || invalidModelSchema.value || savingModel.value) return;
  savingModel.value = true;
  diskFailure.value = false;
  error.value = "";
  feedback.value = "";
  try {
    const submitted = assetText(draft.value);
    const parsed = ModelAssetSchema.parse(JSON.parse(submitted));
    const saved = await props.assets.saveModel({ ...projectLocator(), modelId: parsed.id }, parsed);
    if (modelDrafts.value.get(parsed.id) === draft) {
      const baseline = assetText(saved);
      if (assetText(draft.value) === submitted) draft.value = shallowReactive(saved);
      draft.baseline = baseline;
    }
    feedback.value = t("contract.assetSaved");
  } catch (cause) { showError(cause); }
  finally { savingModel.value = false; }
}

function componentInput(kind: CreateComponentInput["kind"]): CreateComponentInput {
  if (kind === "parameter") return {
    kind, name: t("contract.newComponent"), description: "",
    definition: { location: "query", name: "", schema: { kind: "scalar", type: "string" }, required: false, description: "" },
  };
  if (kind === "auth") return {
    kind, name: t("contract.newComponent"), description: "",
    definition: { kind: "bearer", token: { id: crypto.randomUUID(), policy: "test-auto" } },
  };
  if (kind === "response") return {
    kind, name: t("contract.newComponent"), description: "",
    definition: { status: "200", description: "", headers: {}, content: { "application/json": { examples: [] } } },
  };
  return { kind, name: t("contract.newComponent"), description: "", definition: { name: "", value: {} } };
}

function selectComponent(asset: ComponentAsset) {
  activeSection.value = "components";
  selectedComponentKey.value = `${asset.kind}:${asset.id}`;
}

async function addComponent() {
  if (props.readOnly) return;
  diskFailure.value = false;
  error.value = "";
  feedback.value = "";
  try {
    const created = await props.assets.createComponent(componentInput(newComponentKind.value));
    await nextTick(); // let the component-list reconciliation settle before pinning the newly created selection
    if (!mounted) return;
    selectComponent(created);
    feedback.value = t("contract.assetCreated");
  } catch (cause) { showError(cause); }
}

async function saveComponent() {
  const draft = selectedComponentDraft.value;
  if (!draft || props.readOnly || componentConflict.value || invalidComponentControls.value || componentValidation.value || savingComponent.value) return;
  savingComponent.value = true;
  diskFailure.value = false;
  error.value = "";
  feedback.value = "";
  try {
    const submitted = draft.text;
    const candidate: unknown = JSON.parse(submitted);
    const parsed = ComponentAssetSchema.parse(candidate);
    if (!component.value || parsed.id !== component.value.id || parsed.kind !== component.value.kind) {
      throw new Error(t("contract.assetIdentityChanged"));
    }
    const saved = await props.assets.saveComponent({ ...projectLocator(), componentKind: parsed.kind, componentId: parsed.id }, parsed);
    const key = `${saved.kind}:${saved.id}`;
    if (componentDrafts.value.get(key) === draft) {
      const baseline = assetText(saved);
      if (draft.text === submitted) componentDrafts.value.set(key, { baseline, text: baseline, value: JSON.parse(baseline) as ComponentAsset });
      else draft.baseline = baseline;
    }
    feedback.value = t("contract.assetSaved");
  } catch (cause) { showError(cause); }
  finally { savingComponent.value = false; }
}

async function deleteModel() {
  if (!model.value || props.readOnly || modelConflict.value || savingModel.value) return;
  if (!window.confirm(t('editorActions.confirmDelete', { name: model.value.name }))) return;
  const id = model.value.id;
  const owner = drafts.value, locator = projectLocator();
  const current = () => mounted && drafts.value === owner && JSON.stringify(props.assets.projectLocator) === JSON.stringify(locator);
  savingModel.value = true;
  diskFailure.value = false;
  error.value = "";
  feedback.value = "";
  try {
    const result = await props.assets.deleteAsset({ kind: "model", locator: { ...locator, modelId: id } });
    if (!current()) return;
    if (!result.deleted) { if (selectedModelId.value === id) error.value = referenceMessage(result.references); return; }
    clearAssetControlDrafts(drafts.value, schemaScope(id));
    modelDrafts.value.delete(id);
    if (selectedModelId.value === id) selectedModelId.value = props.assets.models.find(row => row.id !== id)?.id ?? "";
    if (!selectedModelId.value || selectedModelId.value === id) feedback.value = t("contract.assetDeleted");
  } catch (cause) { if (current() && selectedModelId.value === id) showError(cause); }
  finally { savingModel.value = false; }
}

async function deleteComponent() {
  if (!component.value || props.readOnly || componentConflict.value || savingComponent.value) return;
  if (!window.confirm(t('editorActions.confirmDelete', { name: component.value.name }))) return;
  const owner = drafts.value, locator = projectLocator(), selected = component.value;
  const current = () => mounted && drafts.value === owner && JSON.stringify(props.assets.projectLocator) === JSON.stringify(locator);
  savingComponent.value = true;
  diskFailure.value = false;
  error.value = "";
  feedback.value = "";
  try {
    const targetKey = `${selected.kind}:${selected.id}`;
    const result = await props.assets.deleteAsset({ kind: "component", locator: { ...locator, componentKind: selected.kind, componentId: selected.id } });
    if (!current()) return;
    if (!result.deleted) { if (selectedComponentKey.value === targetKey) error.value = referenceMessage(result.references); return; }
    clearAssetControlDrafts(drafts.value, componentScope(targetKey));
    componentDrafts.value.delete(targetKey);
    if (selectedComponentKey.value === targetKey) selectedComponentKey.value = "";
    if (!selectedComponentKey.value || selectedComponentKey.value === targetKey) feedback.value = t("contract.assetDeleted");
  } catch (cause) { if (current() && selectedComponentKey.value === `${selected.kind}:${selected.id}`) showError(cause); }
  finally { savingComponent.value = false; }
}

function updateControlDraft(path: string, value: string, error: string | null) {
  if (!props.readOnly) setAssetControlDraft(drafts.value, path, value, error);
}
function clearControlDrafts(prefix: string) { clearAssetControlDrafts(drafts.value, prefix); }
function moveControlDrafts(from: string, to: string) { moveAssetControlDrafts(drafts.value, from, to); }
</script>

<template>
  <component :is="direct ? 'section' : 'details'" class="assets-panel" :class="{ direct }" data-testid="assets-panel">
    <summary v-if="!direct" class="panel-summary">{{ t('contract.projectAssets') }} ({{ assets.models.length }} {{ t('contract.models') }}, {{ assets.components.length }} {{ t('contract.components') }})</summary>
    <p v-if="targetMissing" class="alert" role="alert" data-testid="project-asset-target-missing">{{ t(target?.kind === 'model' ? 'contract.missingModel' : 'contract.missingComponent') }}</p>
    <nav class="asset-tabs" role="tablist" :aria-label="t('contract.projectAssets')">
      <button type="button" role="tab" data-testid="asset-tab-models" :aria-selected="activeSection === 'models'" @click="activeSection = 'models'">{{ t('contract.models') }}<span class="tab-count">{{ assets.models.length }}</span></button>
      <button type="button" role="tab" data-testid="asset-tab-components" :aria-selected="activeSection === 'components'" @click="activeSection = 'components'">{{ t('contract.components') }}<span class="tab-count">{{ assets.components.length }}</span></button>
    </nav>
    <div class="asset-body">
      <section v-show="activeSection === 'models'" class="asset-page" role="tabpanel" data-testid="asset-model-page" :aria-label="t('contract.models')">
        <aside class="asset-browser">
          <header class="browser-head">
            <h3>{{ t('contract.models') }}</h3>
            <button type="button" class="ghost-button" data-testid="asset-model-add" :disabled="readOnly" @click="addModel">{{ t('contract.modelAdd') }}</button>
          </header>
          <div class="asset-list">
            <div v-if="!assets.models.length" class="empty-state">
              <InboxOutlined class="empty-icon" />
              <p>{{ t('projectTools.noModels') }}</p>
            </div>
            <button v-for="item in assets.models" :key="item.id" type="button" class="asset-choice" :title="item.name" :data-testid="'asset-model-select-' + item.id" :aria-pressed="selectedModelId === item.id" @click="selectedModelId = item.id; targetMissing = false"><span class="asset-choice-main"><strong>{{ item.name }}</strong><span v-if="item.description" class="asset-choice-meta">{{ item.description }}</span></span><span v-if="dirtyModelIds.has(item.id)" class="draft-dot" :title="t('desktopPresentation.status.draft')"></span></button>
          </div>
        </aside>
        <div v-if="model && selectedModelDraft" class="asset-editor">
          <header class="editor-toolbar" data-testid="asset-model-toolbar">
            <h3 :title="selectedModelDraft.value.name">{{ selectedModelDraft.value.name || t('contract.newModel') }}</h3>
            <span v-if="selectedModelDirty" class="chip chip-warn">{{ t('desktopPresentation.status.draft') }}</span>
            <button type="button" class="primary" data-testid="asset-model-save" :disabled="readOnly || modelConflict || invalidModelSchema || savingModel" @click="saveModel">{{ t('contract.assetSave') }}</button>
          </header>
          <div class="asset-fields">
            <p v-if="modelConflict" class="alert" role="alert">{{ t('projectTools.assetChanged') }}</p>
            <button v-if="modelConflict" type="button" class="ghost-button" data-testid="asset-model-use-saved" @click="resetModelDraft">{{ t('projectTools.useSavedAsset') }}</button>
            <label class="asset-field"><span>{{ t('assetEditor.modelName') }}</span><input v-model="selectedModelDraft.value.name" data-testid="asset-model-name" :disabled="readOnly" :placeholder="t('assetEditor.modelName')" /></label>
            <label class="asset-field"><span>{{ t('assetEditor.description') }}</span><input v-model="selectedModelDraft.value.description" data-testid="asset-model-description" :disabled="readOnly" :placeholder="t('assetEditor.description')" /></label>
            <SchemaEditor :key="model.id" v-model="selectedModelDraft.value.schema" :models="assets.models" :read-only="readOnly"
              :draft-scope="modelSchemaScope" :drafts="drafts.controlDrafts" @update:control-draft="updateControlDraft"
              @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
            <div class="asset-secondary"><button type="button" class="danger" data-testid="asset-model-delete" :disabled="readOnly || modelConflict || savingModel" @click="deleteModel">{{ t('contract.assetDelete') }}</button></div>
          </div>
        </div>
        <div v-else class="empty-state">
          <InboxOutlined class="empty-icon" />
          <p>{{ t('assetEditor.chooseModel') }}</p>
        </div>
      </section>
      <section v-show="activeSection === 'components'" class="asset-page" role="tabpanel" data-testid="asset-component-page" :aria-label="t('contract.components')">
        <aside class="asset-browser">
          <header class="browser-head">
            <h3>{{ t('contract.components') }}</h3>
          </header>
          <div class="component-create">
            <select v-model="newComponentKind" :disabled="readOnly" data-testid="asset-component-kind" :aria-label="t('contract.components')"><option v-for="kind in ['parameter', 'auth', 'response', 'example']" :key="kind" :value="kind">{{ t('contract.componentKind.' + kind) }}</option></select>
            <button type="button" class="ghost-button" data-testid="asset-component-add" :disabled="readOnly" @click="addComponent">{{ t('contract.componentAdd') }}</button>
          </div>
          <div class="asset-list">
            <div v-if="!assets.components.length" class="empty-state">
              <InboxOutlined class="empty-icon" />
              <p>{{ t('projectTools.noComponents') }}</p>
            </div>
            <button v-for="item in assets.components" :key="item.kind + ':' + item.id" type="button" class="asset-choice" :title="item.name" :data-testid="'asset-component-select-' + item.kind + '-' + item.id" :aria-pressed="selectedComponentKey === item.kind + ':' + item.id" @click="selectComponent(item); targetMissing = false"><span class="asset-choice-main"><strong>{{ item.name }}</strong><span class="asset-choice-meta">{{ t('contract.componentKind.' + item.kind) }}</span></span><span v-if="dirtyComponentKeys.has(item.kind + ':' + item.id)" class="draft-dot" :title="t('desktopPresentation.status.draft')"></span></button>
          </div>
        </aside>
        <div v-if="component && selectedComponentDraft" class="asset-editor">
          <header class="editor-toolbar" data-testid="asset-component-toolbar">
            <h3 :title="componentWorking?.name ?? component.name">{{ componentWorking?.name || component.name }}</h3>
            <span v-if="selectedComponentDirty" class="chip chip-warn">{{ t('desktopPresentation.status.draft') }}</span>
            <button type="button" class="primary" data-testid="asset-component-save" :disabled="readOnly || componentConflict || !!componentValidation || invalidComponentControls || savingComponent" @click="saveComponent">{{ t('contract.assetSave') }}</button>
          </header>
          <div class="asset-fields">
            <p v-if="componentConflict" class="alert" role="alert">{{ t('projectTools.assetChanged') }}</p>
            <p v-if="componentValidation" class="alert" role="alert" data-testid="asset-component-validation">{{ componentValidation }}</p>
            <p v-else-if="invalidComponentControls" class="alert" role="alert">{{ t('design.fixInvalidJson') }}</p>
            <button v-if="componentConflict || !!componentValidation" type="button" class="ghost-button" data-testid="asset-component-use-saved" @click="resetComponentDraft">{{ t('projectTools.useSavedAsset') }}</button>
            <template v-if="componentWorking">
              <label class="asset-field"><span>{{ t('assetEditor.componentName') }}</span><input v-model="componentWorking.name" data-testid="asset-component-name" :disabled="readOnly || !componentTextMatchesValue" :placeholder="t('assetEditor.componentName')" /></label>
              <label class="asset-field"><span>{{ t('assetEditor.description') }}</span><input v-model="componentWorking.description" data-testid="asset-component-description" :disabled="readOnly || !componentTextMatchesValue" :placeholder="t('assetEditor.description')" /></label>
              <ComponentDefinitionEditor :key="selectedComponentKey" :value="componentWorking" :assets="assets" :read-only="readOnly || !componentTextMatchesValue" :draft-scope="selectedComponentScope" :drafts="drafts.controlDrafts" :context-key="(credentialContextKey ?? '') + ':' + selectedComponentKey"
                @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
            </template>
            <CredentialEditor v-if="api && assets.projectLocator && authComponent" :api="api" :locator="assets.projectLocator" :auth="authComponent.definition" :context-key="(credentialContextKey ?? '') + ':auth-component:' + authComponent.id" :read-only="readOnly || !componentTextMatchesValue" manage-open
              @changed="emit('credential-changed', credentialContextKey)" />
            <details :key="selectedComponentKey" class="asset-raw" data-testid="asset-component-raw"><summary>{{ t('desktopPresentation.rawComponent') }}</summary><textarea v-model="selectedComponentDraft.text" data-testid="asset-component-definition" :aria-label="t('desktopPresentation.rawComponent')" :disabled="readOnly" rows="12" spellcheck="false" /></details>
            <div class="asset-secondary"><button type="button" class="danger" data-testid="asset-component-delete" :disabled="readOnly || componentConflict || savingComponent" @click="deleteComponent">{{ t('contract.assetDelete') }}</button></div>
          </div>
        </div>
        <div v-else class="empty-state">
          <InboxOutlined class="empty-icon" />
          <p>{{ t('assetEditor.chooseComponent') }}</p>
        </div>
      </section>
    </div>
    <p v-if="feedback" class="feedback" data-testid="asset-feedback">{{ feedback }}</p>
    <div v-if="error" class="alert" role="alert" data-testid="asset-error">
      <p>{{ error }}</p>
      <button v-if="diskFailure && refreshFromDisk" type="button" class="ghost-button" data-testid="asset-refresh-disk" :disabled="refreshingDisk" @click="refreshAfterFailure">{{ t('diskRefresh.action') }}</button>
    </div>
  </component>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.assets-panel { min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); font-size: var(--font-size-md); }
.assets-panel.direct { display: flex; flex-direction: column; height: min(70vh, 760px); min-height: 320px; padding: 0; border: 0; border-radius: 0; box-shadow: none; overflow: hidden; }
.panel-summary { padding: 4px 0; color: var(--text-secondary); font-weight: 600; cursor: pointer; }
.asset-tabs { display: flex; flex: none; gap: 4px; padding-bottom: 10px; border-bottom: 1px solid var(--divider); }
.assets-panel button[role=tab] { display: inline-flex; align-items: center; gap: 6px; min-height: 30px; padding: 4px 12px; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; box-shadow: none; color: var(--text-muted); font-size: var(--font-size-md); font-weight: 500; cursor: pointer; transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), box-shadow var(--dur-fast) var(--ease-std); }
.assets-panel button[role=tab]:hover:not(:disabled) { background: var(--hover); color: var(--text); }
.assets-panel button[role=tab][aria-selected=true] { border-color: var(--border); background: var(--bg); box-shadow: var(--shadow-xs); color: var(--accent); font-weight: 600; }
.tab-count { color: var(--text-muted); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; }
.asset-body { flex: 1; height: min(65vh, 700px); min-height: 0; padding-top: 12px; }
.asset-page { display: grid; grid-template-columns: minmax(170px, 230px) minmax(0, 1fr); height: 100%; min-height: 0; gap: 16px; }
.asset-browser { display: flex; flex-direction: column; min-width: 0; min-height: 0; gap: 8px; padding-inline-end: 12px; border-inline-end: 1px solid var(--divider); }
.browser-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.assets-panel h3 { min-width: 0; margin: 0; overflow: hidden; font-size: var(--font-size-md); font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
.component-create { display: flex; gap: 6px; }
.component-create select { flex: 1; min-width: 0; }
.asset-list { display: flex; flex-direction: column; gap: 2px; min-height: 0; overflow: auto; }
.assets-panel button.asset-choice { position: relative; display: flex; align-items: center; gap: 6px; flex: none; min-width: 0; min-height: 30px; padding: 4px 8px 4px 12px; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; box-shadow: none; text-align: start; cursor: pointer; transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std); }
.assets-panel button.asset-choice:hover:not(:disabled) { background: var(--hover); }
.assets-panel button.asset-choice[aria-pressed=true] { background: var(--accent-weak); color: var(--accent); }
.assets-panel button.asset-choice[aria-pressed=true]::before { content: ""; position: absolute; inset-inline-start: 3px; top: 50%; width: 3px; height: 16px; border-radius: 0 2px 2px 0; background: var(--accent); transform: translateY(-50%); }
.asset-choice-main { display: grid; gap: 2px; flex: 1; min-width: 0; }
.asset-choice strong, .asset-choice-meta { overflow: hidden; font-weight: 400; white-space: nowrap; text-overflow: ellipsis; }
.asset-choice strong { font-weight: 600; }
.asset-choice-meta { color: var(--text-muted); font-size: var(--font-size-xs); }
.draft-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--warn); }

.asset-editor { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.editor-toolbar { display: flex; align-items: center; gap: 8px; flex: none; padding-bottom: 10px; border-bottom: 1px solid var(--divider); }
.editor-toolbar h3 { flex: 1; }
.assets-panel button.primary { flex: none; border-color: var(--accent); background: var(--accent); color: var(--on-accent); box-shadow: var(--shadow-xs); }
.assets-panel button.primary:hover:not(:disabled) { border-color: var(--accent-hover); background: var(--accent-hover); color: var(--on-accent); }
.assets-panel button.ghost-button { min-height: 28px; padding: 3px 10px; background: transparent; box-shadow: none; font-size: var(--font-size-sm); }
.assets-panel button.danger { border-color: var(--fail-border); color: var(--fail); }
.assets-panel button.danger:hover:not(:disabled) { border-color: var(--fail); background: var(--fail-weak); color: var(--fail); }
.chip { display: inline-flex; align-items: center; gap: 5px; padding: 2px 9px; border-radius: var(--radius-full); font-size: var(--font-size-xs); font-weight: 600; white-space: nowrap; }
.chip-warn { background: var(--warn-weak); color: var(--warn); }
.chip-warn::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.asset-fields { display: flex; flex-direction: column; gap: 12px; min-height: 0; padding: 12px 6px 12px 0; overflow: auto; }
.asset-fields > * { flex-shrink: 0; }
.asset-field { display: grid; gap: 4px; min-width: 0; }
.asset-field span { color: var(--text-muted); font-size: var(--font-size-sm); }
.asset-raw { padding: 8px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.asset-raw summary { color: var(--text-muted); font-size: var(--font-size-sm); cursor: pointer; }
.asset-raw textarea { width: 100%; min-height: 180px; margin-top: 8px; font-family: var(--font-mono); font-size: var(--font-size-sm); resize: vertical; }
.asset-secondary { padding-top: 12px; border-top: 1px solid var(--divider); }
.empty-state { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 18px 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-sm); text-align: center; }
.empty-state p { margin: 0; }
.empty-icon { font-size: 20px; color: var(--text-subtle); }
.alert { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 0; padding: 6px 10px; border: 1px solid var(--fail-border); border-radius: var(--radius-sm); background: var(--fail-weak); color: var(--fail); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.alert p { margin: 0; }
.feedback { flex: none; margin: 10px 0 0; color: var(--pass); font-size: var(--font-size-sm); }
.assets-panel > .alert { margin-top: 10px; }
@media (max-width: 620px) {
  .asset-page { grid-template-columns: minmax(120px, 150px) minmax(0, 1fr); gap: 10px; }
  .asset-browser { padding-inline-end: 8px; }
  .browser-head { flex-wrap: wrap; }
}
</style>
