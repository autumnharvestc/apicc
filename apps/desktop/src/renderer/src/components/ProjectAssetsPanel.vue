<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import { computed, onBeforeUnmount, ref, shallowReactive, shallowRef, watch } from "vue";
import { InboxOutlined, LeftOutlined, RightOutlined, MenuFoldOutlined, MenuUnfoldOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import { ComponentAssetSchema, ModelAssetSchema } from "@apitern/core/schema";
import type { AssetDiagnostic, ComponentAsset, ModelAsset } from "@apitern/core";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import type { ApiccApi } from "../../../shared/types.js";
import type { CreateComponentInput, CreateModelInput } from "../../../shared/types.js";
import type { DeleteAssetResult } from "../stores/assets.js";
import type { ComponentLocator, ModelLocator, ProjectLocator } from "../../../shared/locations.js";
import { createReadonlyProjectAssetContext } from "@apitern/core/assets/context";
import { modelScope, componentScope, modelDirty, componentDirty } from "../stores/projectAssetSessions.js";
import { projectAssetText } from "../i18n/projectAssets.js";
import type { DirectoryEntry } from "../directoryTools.js";
import { useAssetNavigation, identity, type Asset } from "./assetNavigation.js";
import AssetRelationships from "./AssetRelationships.vue";
import AssetMenu from "./AssetMenu.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import SchemaEditor from "./SchemaEditor.vue";
import CredentialEditor from "./CredentialEditor.vue";
import ComponentDefinitionEditor from "./ComponentDefinitionEditor.vue";
import type { ProjectAssetTarget } from "../projectAssetTarget.js";
import { LocalWorkspaceError } from "../../../shared/workspace-refresh.js";
import { projectAssetError } from "../i18n/projectAssetErrors.js";
import { assetDraftText, createProjectAssetDrafts, discardProjectAssetDrafts, hasProjectAssetDrafts, hasAssetControlDrafts, setAssetControlDraft, clearAssetControlDrafts, moveAssetControlDrafts, type ProjectAssetDrafts } from "../stores/assetDrafts.js";

const props = defineProps<{
  assets: {
    projectLocator: ProjectLocator | null;
    models: ModelAsset[];
    components: ComponentAsset[];
    createModel(input: CreateModelInput, draftId?: string): Promise<ModelAsset>;
    saveModel(locator: ModelLocator, model: ModelAsset): Promise<ModelAsset>;
    createComponent(input: CreateComponentInput, draftId?: string): Promise<ComponentAsset>;
    saveComponent(locator: ComponentLocator, component: ComponentAsset): Promise<ComponentAsset>;
    references?(id: string): Promise<AssetDiagnostic[]>;
    deleteAsset(input: { kind: "model"; locator: ModelLocator } | { kind: "component"; locator: ComponentLocator }): Promise<DeleteAssetResult>;
  };
  api?: ApiccApi;
  assetDirectory?: Pick<DirectoryEntry, "key" | "id" | "title" | "type">[];
  credentialContextKey?: string;
  readOnly?: boolean;
  direct?: boolean;
  target?: ProjectAssetTarget | null;
  refreshFromDisk?: () => Promise<void>;
  drafts?: ProjectAssetDrafts;
}>();
const emit = defineEmits<{ "credential-changed": [owner: string | undefined]; "locate-owner": [key: string] }>();
const { t, locale } = useI18n();
const copy = computed(() => projectAssetText(locale.value));
const localDrafts = createProjectAssetDrafts();
const drafts = computed(() => props.drafts ?? localDrafts);
const activeSection = computed({ get: () => drafts.value.activeSection ?? "models", set: (value: "models" | "components") => { drafts.value.activeSection = value; } });
const selectedModelId = computed({ get: () => drafts.value.selectedModelId, set: value => { drafts.value.selectedModelId = value; } });
const selectedComponentKey = computed({ get: () => drafts.value.selectedComponentKey, set: value => { drafts.value.selectedComponentKey = value; } });
const modelDrafts = computed(() => drafts.value.models);
const componentDrafts = computed(() => drafts.value.components);
const componentKey = (asset: ComponentAsset) => asset.kind + ":" + asset.id;
const savingModel = computed(() => drafts.value.pending.has("model:" + selectedModelId.value));
const savingComponent = computed(() => drafts.value.pending.has(selectedComponentKey.value));
const newComponentKind = ref<CreateComponentInput["kind"]>("parameter");
const error = ref("");
const diskFailure = ref(false);
const refreshingDisk = ref(false);
const feedback = ref("");
const targetMissing = ref(false);
let mounted = true;
onBeforeUnmount(() => { mounted = false; });
const selectedModelDraft = computed(() => modelDrafts.value.get(selectedModelId.value));
const selectedComponentDraft = computed(() => componentDrafts.value.get(selectedComponentKey.value));
// An empty baseline denotes an unsaved creation. Only the panel lists these
// temporary identities. Pickers and other project views see persisted assets.
const newModel = computed(() => selectedModelDraft.value?.baseline === "");
const newComponent = computed(() => selectedComponentDraft.value?.baseline === "");
const modelLocked = computed(() => props.readOnly || drafts.value.pending.get("model:" + selectedModelId.value) === "delete" || (newModel.value && savingModel.value));
const componentLocked = computed(() => props.readOnly || drafts.value.pending.get(selectedComponentKey.value) === "delete" || (newComponent.value && savingComponent.value));
const models = computed(() => {
  const rows = new Map(props.assets.models.map(item => [item.id, item]));
  for (const [id, draft] of modelDrafts.value) {
    if (modelDirty(drafts.value, id)) rows.set(id, draft.value);
  }
  return [...rows.values()];
});
const components = computed(() => {
  const rows = new Map(props.assets.components.map(item => [componentKey(item), item]));
  for (const [key, draft] of componentDrafts.value) {
    if (draft.value && componentDirty(drafts.value, key)) rows.set(key, draft.value);
  }
  return [...rows.values()];
});
const persistedModel = computed(() => props.assets.models.find(item => item.id === selectedModelId.value));
const persistedComponent = computed(() => props.assets.components.find(item => componentKey(item) === selectedComponentKey.value));
const model = computed(() => persistedModel.value ?? selectedModelDraft.value?.value);
const component = computed(() => persistedComponent.value ?? selectedComponentDraft.value?.value);
const componentWorking = computed(() => selectedComponentDraft.value?.value);
const authComponent = computed(() => componentWorking.value?.kind === "auth" ? componentWorking.value : null);
const currentAsset = computed(() => activeSection.value === "models" ? selectedModelDraft.value?.value : componentWorking.value);
const {
  state: browser, body, filteredModels, filteredComponents, clearFilter, toggleList, navigate, travel, focusOther, viewModel,
} = useAssetNavigation(drafts, models, components, currentAsset, () => { error.value = copy.value.missing; });
const assetText = assetDraftText;
const modelSchemaScope = computed(() => modelScope(selectedModelId.value));
const invalidModelSchema = computed(() => hasAssetControlDrafts(drafts.value, modelSchemaScope.value, true));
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
const selectedModelDirty = computed(() => modelDirty(drafts.value, selectedModelId.value));
const selectedComponentDirty = computed(() => componentDirty(drafts.value, selectedComponentKey.value));
function modelChanged(id: string) {
  const baseline = modelDrafts.value.get(id)?.baseline;
  const persisted = props.assets.models.find(item => item.id === id);
  return !!baseline && modelDirty(drafts.value, id) && (!persisted || assetText(persisted) !== baseline);
}
function componentChanged(key: string) {
  const baseline = componentDrafts.value.get(key)?.baseline;
  const persisted = props.assets.components.find(item => componentKey(item) === key);
  return !!baseline && componentDirty(drafts.value, key) && (!persisted || assetText(persisted) !== baseline);
}
const modelConflict = computed(() => modelChanged(selectedModelId.value));
const componentConflict = computed(() => componentChanged(selectedComponentKey.value));
defineExpose({ hasDrafts: () => hasProjectAssetDrafts(drafts.value), discardDrafts: () => {
  discardProjectAssetDrafts(drafts.value);
  resetModelDraft(); resetComponentDraft();
} });

function resetModelDraft() {
  const current = persistedModel.value;
  if (current) {
    clearAssetControlDrafts(drafts.value, modelScope(current.id));
    const baseline = assetText(current);
    modelDrafts.value.set(current.id, shallowReactive({ baseline, value: shallowReactive(JSON.parse(baseline) as ModelAsset) }));
  }
}
function resetComponentDraft() {
  const current = persistedComponent.value;
  if (current) {
    clearAssetControlDrafts(drafts.value, componentScope(`${current.kind}:${current.id}`));
    const baseline = assetText(current);
    componentDrafts.value.set(`${current.kind}:${current.id}`, { baseline, text: baseline, value: JSON.parse(baseline) as ComponentAsset });
  }
}

// A remount may be the first time a committed online create becomes
// observable. Reconcile all submitted identities, including inactive rows.
watch([() => props.assets.models, () => props.assets.components, drafts], () => {
  for (const item of props.assets.models) {
    const draft = modelDrafts.value.get(item.id);
    if (draft?.baseline === "" && sameProjectSaveValue(draft.value, item)) draft.baseline = assetText(item);
  }
  for (const item of props.assets.components) {
    const draft = componentDrafts.value.get(componentKey(item));
    if (draft?.baseline === "" && draft.value && sameProjectSaveValue(draft.value, item)) {
      if (draft.text === assetText(draft.value)) draft.text = assetText(item);
      draft.baseline = assetText(item);
    }
  }
}, { immediate: true });
watch([persistedModel, () => props.drafts], () => {
  const draft = selectedModelDraft.value;
  if (!draft || assetText(draft.value) === draft.baseline && !hasAssetControlDrafts(drafts.value, modelSchemaScope.value)) resetModelDraft();
}, { immediate: true });
watch([persistedComponent, () => props.drafts], () => {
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
  selectedModelId.value = props.assets.models[0]?.id ?? "";
  selectedComponentKey.value = props.assets.components[0] ? componentKey(props.assets.components[0]) : "";
  resetModelDraft();
  resetComponentDraft();
});
watch(() => models.value.map((item) => item.id).join("|"), () => {
  if (savingModel.value) return;
  if (!models.value.some(item => item.id === selectedModelId.value)) selectedModelId.value = models.value[0]?.id ?? "";
}, { immediate: true });
watch(() => components.value.map((item) => `${item.kind}:${item.id}`).join("|"), () => {
  if (savingComponent.value) return;
  if (!components.value.some(item => componentKey(item) === selectedComponentKey.value)) {
    const first = components.value[0];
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
  clearFilter();
}, { immediate: true });

function projectLocator() {
  const locator = props.assets.projectLocator;
  if (!locator) throw new Error(t("contract.assetsNotLoaded"));
  return { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
}

const relation = ref<"incoming" | "outgoing">();
const usages = shallowRef<AssetDiagnostic[]>([]);
const loadingUsages = ref(false);
let lookup = 0;
function hideRelations() {
  ++lookup;
  relation.value = undefined;
  loadingUsages.value = false;
  usages.value = [];
}
async function toggleRelations(mode: "incoming" | "outgoing") {
  const item = currentAsset.value;
  if (relation.value === mode || !item) { hideRelations(); return; }
  clearMessages();
  relation.value = mode;
  if (mode === "outgoing") return;
  const token = ++lookup;
  loadingUsages.value = true;
  try {
    const saved = ("kind" in item ? !newComponent.value : !newModel.value) && props.assets.references
      ? await props.assets.references(item.id) : [];
    if (token !== lookup || !mounted) return;
    const rows = draftGraph().referencesTo(item.id);
    usages.value = [...saved, ...rows.filter(row => !saved.some(ref => ref.ownerId === row.ownerId && ref.path === row.path))];
  } catch (cause) {
    if (token === lookup && mounted) { hideRelations(); showError(cause, "usages"); }
  } finally { if (token === lookup) loadingUsages.value = false; }
}

function showError(cause: unknown, action: "save" | "remove" | "usages" | "refresh" = "save") {
  diskFailure.value = cause instanceof LocalWorkspaceError;
  error.value = projectAssetError(cause, action, locale.value, t);
}

async function refreshAfterFailure() {
  if (!props.refreshFromDisk || refreshingDisk.value) return;
  refreshingDisk.value = true;
  try {
    await props.refreshFromDisk();
    error.value = "";
    diskFailure.value = false;
  } catch (cause) { showError(cause, "refresh"); }
  finally { refreshingDisk.value = false; }
}

function clearMessages() {
  hideRelations();
  diskFailure.value = false;
  error.value = "";
  feedback.value = "";
  targetMissing.value = false;
}

function addModel() {
  if (props.readOnly) return;
  clearMessages();
  const value = shallowReactive<ModelAsset>({
    formatVersion: 1, id: crypto.randomUUID(), name: t("contract.newModel"), description: "",
    schema: { kind: "object", properties: {}, required: [], additionalProperties: false },
  });
  modelDrafts.value.set(value.id, shallowReactive({ baseline: "", value }));
  selectedModelId.value = value.id;
  activeSection.value = "models";
  clearFilter();
}

function draftGraph() {
  const owner = drafts.value;
  return createReadonlyProjectAssetContext({
    projectId: projectLocator().projectId, assets: [],
    models: [...owner.models].flatMap(([id, draft]) => modelDirty(owner, id) ? [draft.value] : []),
    components: [...owner.components].flatMap(([key, draft]) => draft.value && componentDirty(owner, key) ? [draft.value] : []),
  });
}

function blockedByNewReference(id: string) {
  const pending = [...models.value.filter(row => modelDrafts.value.get(row.id)?.baseline === ""),
    ...components.value.filter(row => componentDrafts.value.get(componentKey(row))?.baseline === "")];
  if (!pending.length) return false;
  const graph = draftGraph();
  if (!pending.some(item => graph.referencesTo(item.id).some(ref => ref.ownerId === id))) return false;
  error.value = copy.value.pendingRef;
  return true;
}

async function saveModel() {
  const owner = drafts.value, draft = selectedModelDraft.value;
  if (!draft || props.readOnly || modelConflict.value || invalidModelSchema.value || savingModel.value) return;
  const id = draft.value.id, key = "model:" + id;
  clearMessages();
  if (blockedByNewReference(id) || (newModel.value && !canRemoveDraft(draft.value))) return;
  owner.pending.set(key, "save");
  try {
    const submitted = assetText(draft.value);
    const parsed = ModelAssetSchema.parse(JSON.parse(submitted));
    const { id: _id, formatVersion: _version, ...input } = parsed;
    const saved = draft.baseline === ""
      ? await props.assets.createModel(input, parsed.id)
      : await props.assets.saveModel({ ...projectLocator(), modelId: parsed.id }, parsed);
    if (owner.models.get(id) !== draft) return;
    const baseline = assetText(saved);
    if (saved.id !== id) {
      owner.models.delete(id);
      moveAssetControlDrafts(owner, modelScope(id), modelScope(saved.id));
      owner.models.set(saved.id, draft);
      if (owner.selectedModelId === id) owner.selectedModelId = saved.id;
    }
    if (assetText(draft.value) === submitted) draft.value = shallowReactive(saved);
    else draft.value.id = saved.id;
    draft.baseline = baseline;
    if (mounted && drafts.value === owner && owner.selectedModelId === saved.id) feedback.value = t("contract.assetSaved");
  } catch (cause) {
    if (mounted && drafts.value === owner && owner.selectedModelId === id) showError(cause);
  } finally { owner.pending.delete(key); }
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

function addComponent() {
  if (props.readOnly) return;
  clearMessages();
  const value: ComponentAsset = { ...componentInput(newComponentKind.value), formatVersion: 1, id: crypto.randomUUID() };
  componentDrafts.value.set(componentKey(value), { baseline: "", text: assetText(value), value });
  selectComponent(value);
  clearFilter();
}

async function saveComponent() {
  const owner = drafts.value, draft = selectedComponentDraft.value;
  if (!draft || props.readOnly || componentConflict.value || invalidComponentControls.value || componentValidation.value || savingComponent.value) return;
  const key = owner.selectedComponentKey;
  clearMessages();
  if (!component.value || blockedByNewReference(component.value.id) || (newComponent.value && !canRemoveDraft(component.value))) return;
  owner.pending.set(key, "save");
  try {
    const submitted = draft.text;
    const parsed = ComponentAssetSchema.parse(JSON.parse(submitted));
    if (componentKey(parsed) !== key) throw new Error(t("contract.assetIdentityChanged"));
    const { id: _id, formatVersion: _version, ...input } = parsed;
    const saved = draft.baseline === ""
      ? await props.assets.createComponent(input, parsed.id)
      : await props.assets.saveComponent({ ...projectLocator(), componentKind: parsed.kind, componentId: parsed.id }, parsed);
    if (owner.components.get(key) !== draft) return;
    const baseline = assetText(saved), next = componentKey(saved);
    if (key !== next) {
      owner.components.delete(key);
      moveAssetControlDrafts(owner, componentScope(key), componentScope(next));
    }
    if (draft.text === submitted || key !== next) owner.components.set(next, { baseline, text: baseline, value: JSON.parse(baseline) as ComponentAsset });
    else draft.baseline = baseline;
    if (owner.selectedComponentKey === key) owner.selectedComponentKey = next;
    if (mounted && drafts.value === owner && owner.selectedComponentKey === next) feedback.value = t("contract.assetSaved");
  } catch (cause) {
    if (mounted && drafts.value === owner && owner.selectedComponentKey === key) showError(cause);
  } finally { owner.pending.delete(key); }
}

function displayName(item: Asset) {
  return item.name.trim() || t("kind" in item ? "contract.newComponent" : "contract.newModel");
}
const duplicateNames = computed(() => {
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const row of [...models.value, ...components.value]) {
    const name = displayName(row);
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  return duplicates;
});
function assetLabel(item: Asset) {
  const name = displayName(item);
  return duplicateNames.value.has(name) ? name + " · " + item.id.slice(0, 8) : name;
}
const confirmation = shallowRef<{ item: Asset; action: "discard" | "delete"; creation: boolean; version: string }>();
const confirmationTitle = computed(() => {
  const target = confirmation.value;
  if (target?.action === "delete") return t("contract.assetDelete");
  if (target?.creation) return "kind" in target.item ? copy.value.discardNewComponent : copy.value.discardNewModel;
  return copy.value.discard;
});
function version(item: Asset) {
  const saved = "kind" in item ? props.assets.components.find(row => componentKey(row) === identity(item))
    : props.assets.models.find(row => row.id === item.id);
  const draft = "kind" in item ? componentDrafts.value.get(componentKey(item))?.text : modelDrafts.value.get(item.id)?.value;
  const prefix = "kind" in item ? componentScope(componentKey(item)) : modelScope(item.id);
  const controls = Object.entries(drafts.value.controlDrafts).filter(([path]) => path === prefix || path.startsWith(prefix + "."));
  const baseline = "kind" in item ? componentDrafts.value.get(componentKey(item))?.baseline : modelDrafts.value.get(item.id)?.baseline;
  return JSON.stringify([props.assets.projectLocator, props.credentialContextKey, saved, baseline ?? (saved && assetText(saved)),
    controls, draft ?? (saved && "kind" in saved ? assetText(saved) : saved)]);
}
watch([drafts, selectedModelId, selectedComponentKey, activeSection, () => props.readOnly], () => {
  confirmation.value = undefined;
  hideRelations();
  error.value = "";
  feedback.value = "";
}, { flush: "sync" });
watch(() => confirmation.value && version(confirmation.value.item), next => {
  if (next !== confirmation.value?.version) confirmation.value = undefined;
});

function canRemoveDraft(item: Asset) {
  const refs = draftGraph().referencesTo(item.id).filter(ref => ref.ownerId !== item.id);
  if (refs.length) {
    usages.value = refs;
    relation.value = "incoming";
    error.value = copy.value.dependent(refs.map(ref => [...models.value, ...components.value].find(row => row.id === ref.ownerId)?.name ?? ref.ownerId).join(" · "));
    return false;
  }
  return true;
}

function forget(owner: ProjectAssetDrafts, item: Asset, next?: Asset) {
  if ("kind" in item) {
    const key = componentKey(item);
    clearAssetControlDrafts(owner, componentScope(key));
    owner.components.delete(key);
    if (owner.selectedComponentKey === key) owner.selectedComponentKey = next && "kind" in next ? componentKey(next) : "";
  } else {
    clearAssetControlDrafts(owner, modelScope(item.id));
    owner.models.delete(item.id);
    if (owner.selectedModelId === item.id) owner.selectedModelId = next?.id ?? "";
  }
}
function adjacent(item: Asset): Asset | undefined {
  const rows = "kind" in item ? components.value : models.value;
  const index = rows.findIndex(row => identity(row) === identity(item));
  return rows[index + 1] ?? rows[index - 1];
}

function requestAction(item: Asset, action: "discard" | "delete") {
  const key = identity(item), owner = drafts.value;
  if (owner.pending.has(key)) return;
  clearMessages();
  const draft = "kind" in item ? owner.components.get(key) : owner.models.get(item.id);
  if (action === "discard" && draft?.baseline === "" && !canRemoveDraft(item)) return;
  if (action === "delete" && (props.readOnly || draft?.baseline === "")) return;
  if ("kind" in item) selectComponent(item);
  else { selectedModelId.value = item.id; activeSection.value = "models"; }
  confirmation.value = { item, action, creation: draft?.baseline === "", version: version(item) };
}

async function confirmAction() {
  const target = confirmation.value;
  confirmation.value = undefined;
  if (!target || target.version !== version(target.item)) return;
  const item = target.item, owner = drafts.value, key = identity(item);
  if (owner.pending.has(key)) return;
  if (target.action === "discard") {
    if ("kind" in item && persistedComponent.value) resetComponentDraft();
    else if (!("kind" in item) && persistedModel.value) resetModelDraft();
    else if (canRemoveDraft(item)) forget(owner, item, adjacent(item));
    return;
  }
  if (props.readOnly || ("kind" in item ? componentChanged(key) : modelChanged(item.id)) || !canRemoveDraft(item)) return;
  const locator = projectLocator(), next = adjacent(item);
  const current = () => mounted && drafts.value === owner && ("kind" in item ? selectedComponentKey.value === key : selectedModelId.value === item.id);
  owner.pending.set(key, "delete");
  try {
    const result = await props.assets.deleteAsset("kind" in item
      ? { kind: "component", locator: { ...locator, componentKind: item.kind, componentId: item.id } }
      : { kind: "model", locator: { ...locator, modelId: item.id } });
    if (!result.deleted) {
      if (current()) {
        error.value = copy.value.blocked(result.references.length);
        relation.value = "incoming";
        usages.value = result.references;
      }
      return;
    }
    const showResult = current();
    forget(owner, item, next);
    if (showResult) feedback.value = t("contract.assetDeleted");
  } catch (cause) { if (current()) showError(cause, "remove"); }
  finally { owner.pending.delete(key); }
}

function updateControlDraft(path: string, value: string, error: string | null) {
  if (!props.readOnly) setAssetControlDraft(drafts.value, path, value, error);
}
function clearControlDrafts(prefix: string) { clearAssetControlDrafts(drafts.value, prefix); }
function moveControlDrafts(from: string, to: string) { moveAssetControlDrafts(drafts.value, from, to); }
</script>

<template>
  <component :is="direct ? 'section' : 'details'" class="assets-panel" :class="{ direct }" data-testid="assets-panel">
    <summary v-if="!direct" class="panel-summary">{{ t('contract.projectAssets') }} ({{ models.length }} {{ t('contract.models') }}, {{ components.length }} {{ t('contract.components') }})</summary>
    <p v-if="targetMissing" class="alert" role="alert" data-testid="project-asset-target-missing">{{ t(target?.kind === 'model' ? 'contract.missingModel' : 'contract.missingComponent') }}</p>
    <div class="asset-tools">
      <button type="button" class="icon-button" data-testid="asset-toggle-list" :aria-expanded="!browser.collapsed" @click="toggleList"
        :aria-label="browser.collapsed ? copy.showList : copy.hideList" :title="browser.collapsed ? copy.showList : copy.hideList">
        <MenuUnfoldOutlined v-if="browser.collapsed" /><MenuFoldOutlined v-else />
      </button>
      <nav class="asset-tabs" role="tablist" :aria-label="t('contract.projectAssets')">
      <button type="button" role="tab" data-testid="asset-tab-models" :aria-selected="activeSection === 'models'" @click="activeSection = 'models'">{{ t('contract.models') }}<span class="tab-count">{{ models.length }}</span></button>
      <button type="button" role="tab" data-testid="asset-tab-components" :aria-selected="activeSection === 'components'" @click="activeSection = 'components'">{{ t('contract.components') }}<span class="tab-count">{{ components.length }}</span></button>
      </nav>
      <div class="asset-links">
        <button class="icon-button" type="button" data-testid="asset-back" :aria-label="copy.back" :title="copy.back" :disabled="!browser.back.length" @click="travel('back')"><LeftOutlined /></button>
        <button class="icon-button" type="button" data-testid="asset-forward" :aria-label="copy.forward" :title="copy.forward" :disabled="!browser.forward.length" @click="travel('forward')"><RightOutlined /></button>
        <button v-if="currentAsset" type="button" data-testid="asset-outgoing" :aria-pressed="relation === 'outgoing'" @click="toggleRelations('outgoing')">{{ copy.references }}</button>
        <button v-if="currentAsset" type="button" data-testid="asset-usages" :aria-pressed="relation === 'incoming'" @click="toggleRelations('incoming')">{{ copy.usages }}</button>
      </div>
    </div>
    <div ref="body" class="asset-body" :class="{ collapsed: browser.collapsed }" @keydown.f6="focusOther">
      <section v-show="activeSection === 'models'" class="asset-page" role="tabpanel" data-testid="asset-model-page" :aria-label="t('contract.models')">
        <aside v-show="!browser.collapsed" class="asset-browser">
          <header class="browser-head">
            <h3>{{ t('contract.models') }}</h3>
            <button type="button" class="ghost-button" data-testid="asset-model-add" :disabled="readOnly" @click="addModel">{{ t('contract.modelAdd') }}</button>
          </header>
          <div class="asset-filter">
            <input type="search" v-model="browser.modelQuery" :placeholder="copy.searchModels" :aria-label="copy.searchModels" data-testid="asset-model-search" />
          </div>
          <div class="asset-list">
            <div v-if="!models.length" class="empty-state">
              <InboxOutlined class="empty-icon" />
              <p>{{ t('projectTools.noModels') }}</p>
            </div>
            <div v-else-if="!filteredModels.length" class="empty-state">
              <p>{{ t('testPresentation.noMatches') }}</p>
              <button type="button" data-testid="asset-clear-filter" @click="clearFilter">{{ copy.clear }}</button>
            </div>
            <div v-for="item in filteredModels" :key="item.id" class="asset-row">
              <button type="button" class="asset-choice" :title="item.name" :data-testid="'asset-model-select-' + item.id" :aria-pressed="selectedModelId === item.id" @click="selectedModelId = item.id; targetMissing = false">
                <span class="asset-choice-main"><strong>{{ assetLabel(item) }}</strong><span v-if="item.description" class="asset-choice-meta">{{ item.description }}</span></span>
                <span v-if="modelDirty(drafts, item.id)" class="draft-dot" :title="t('desktopPresentation.status.draft')" :aria-label="t('desktopPresentation.status.draft')"></span>
              </button>
              <AssetMenu v-if="modelDrafts.get(item.id)?.baseline !== ''" :label="item.name" row :test-id="'asset-row-delete-' + item.id"
                :disabled="readOnly || drafts.pending.has(identity(item)) || modelChanged(item.id)" @remove="requestAction(item, 'delete')" />
            </div>
          </div>
        </aside>
        <div v-if="model && selectedModelDraft" class="asset-editor">
          <header class="editor-toolbar" tabindex="-1" data-testid="asset-model-toolbar">
            <h3 :title="selectedModelDraft.value.name || t('contract.newModel')">{{ selectedModelDraft.value.name || t('contract.newModel') }}</h3>
            <span v-if="selectedModelDirty" class="chip chip-warn">{{ t('desktopPresentation.status.draft') }}</span>
            <button v-if="selectedModelDirty" type="button" class="ghost-button" data-testid="asset-model-discard" :disabled="savingModel" @click="requestAction(selectedModelDraft.value, 'discard')">{{ newModel ? copy.discardNewModel : copy.discard }}</button>
            <RevisionLink v-if="!newModel" kind="model" :asset-id="selectedModelDraft.value.id" />
            <button type="button" class="primary" data-testid="asset-model-save" :disabled="readOnly || modelConflict || invalidModelSchema || savingModel" @click="saveModel">{{ t(savingModel ? 'nav.saving' : 'contract.assetSave') }}</button>
            <AssetMenu v-if="!newModel" :label="selectedModelDraft.value.name || t('contract.newModel')" test-id="asset-model-delete"
              :disabled="readOnly || modelConflict || savingModel" @remove="requestAction(selectedModelDraft.value, 'delete')" />
          </header>
          <div class="asset-fields">
            <p v-if="modelConflict" class="alert" role="alert">{{ t('projectTools.assetChanged') }}</p>
            <button v-if="modelConflict && persistedModel" type="button" class="ghost-button" data-testid="asset-model-use-saved" :disabled="savingModel" @click="requestAction(selectedModelDraft.value, 'discard')">{{ t('projectTools.useSavedAsset') }}</button>
            <div class="asset-metadata">
            <label class="asset-field"><span>{{ t('assetEditor.modelName') }}</span><input v-model="selectedModelDraft.value.name" data-testid="asset-model-name" :disabled="modelLocked" :placeholder="t('assetEditor.modelName')" /></label>
            <label class="asset-field"><span>{{ t('assetEditor.description') }}</span><input v-model="selectedModelDraft.value.description" data-testid="asset-model-description" :disabled="modelLocked" :placeholder="t('assetEditor.description')" /></label>
            </div>
            <SchemaEditor :view-model="viewModel" :key="model.id" :owner-model-id="model.id" v-model="selectedModelDraft.value.schema" :models="assets.models" :read-only="modelLocked"
              :draft-scope="modelSchemaScope" :drafts="drafts.controlDrafts" @update:control-draft="updateControlDraft"
              @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
          </div>
        </div>
        <div v-else class="empty-state">
          <InboxOutlined class="empty-icon" />
          <p>{{ t('assetEditor.chooseModel') }}</p>
        </div>
      </section>
      <section v-show="activeSection === 'components'" class="asset-page" role="tabpanel" data-testid="asset-component-page" :aria-label="t('contract.components')">
        <aside v-show="!browser.collapsed" class="asset-browser">
          <header class="browser-head">
            <h3>{{ t('contract.components') }}</h3>
          </header>
          <div class="component-create">
            <select v-model="newComponentKind" :disabled="readOnly" data-testid="asset-component-kind" :aria-label="copy.newKind"><option v-for="kind in ['parameter', 'auth', 'response', 'example']" :key="kind" :value="kind">{{ t('contract.componentKind.' + kind) }}</option></select>
            <button type="button" class="ghost-button" data-testid="asset-component-add" :disabled="readOnly" @click="addComponent">{{ t('contract.componentAdd') }}</button>
          </div>
          <div class="asset-filter">
            <input type="search" v-model="browser.componentQuery" :placeholder="copy.searchComponents" :aria-label="copy.searchComponents" data-testid="asset-component-search" />
            <select v-model="browser.kind" data-testid="asset-component-filter" :aria-label="copy.allKinds">
              <option value="">{{ copy.allKinds }}</option>
              <option v-for="kind in ['parameter','response','auth','example']" :key="kind" :value="kind">{{ t('contract.componentKind.' + kind) }}</option>
            </select>
          </div>
          <div class="asset-list">
            <div v-if="!components.length" class="empty-state">
              <InboxOutlined class="empty-icon" />
              <p>{{ t('projectTools.noComponents') }}</p>
            </div>
            <div v-else-if="!filteredComponents.length" class="empty-state">
              <p>{{ t('testPresentation.noMatches') }}</p>
              <button type="button" data-testid="asset-clear-filter" @click="clearFilter">{{ copy.clear }}</button>
            </div>
            <div v-for="item in filteredComponents" :key="componentKey(item)" class="asset-row">
              <button type="button" class="asset-choice" :title="item.name" :data-testid="'asset-component-select-' + item.kind + '-' + item.id" :aria-pressed="selectedComponentKey === componentKey(item)" @click="selectComponent(item); targetMissing = false">
                <span class="asset-choice-main"><strong>{{ assetLabel(item) }}</strong><span class="asset-choice-meta">{{ t('contract.componentKind.' + item.kind) }}</span></span>
                <span v-if="componentDirty(drafts, componentKey(item))" class="draft-dot" :title="t('desktopPresentation.status.draft')" :aria-label="t('desktopPresentation.status.draft')"></span>
              </button>
              <AssetMenu v-if="componentDrafts.get(componentKey(item))?.baseline !== ''" :label="item.name" row :test-id="'asset-row-delete-' + item.id"
                :disabled="readOnly || drafts.pending.has(identity(item)) || componentChanged(componentKey(item))" @remove="requestAction(item, 'delete')" />
            </div>
          </div>
        </aside>
        <div v-if="component && selectedComponentDraft" class="asset-editor">
          <header class="editor-toolbar" tabindex="-1" data-testid="asset-component-toolbar">
            <h3 :title="componentWorking?.name || t('contract.newComponent')">{{ componentWorking?.name || t('contract.newComponent') }}</h3>
            <span v-if="selectedComponentDirty" class="chip chip-warn">{{ t('desktopPresentation.status.draft') }}</span>
            <button v-if="selectedComponentDirty && componentWorking" type="button" class="ghost-button" data-testid="asset-component-discard" :disabled="savingComponent" @click="requestAction(componentWorking, 'discard')">{{ newComponent ? copy.discardNewComponent : copy.discard }}</button>
            <RevisionLink v-if="!newComponent" kind="component" :asset-id="componentWorking?.id" />
            <button type="button" class="primary" data-testid="asset-component-save" :disabled="readOnly || componentConflict || !!componentValidation || invalidComponentControls || savingComponent" @click="saveComponent">{{ t(savingComponent ? 'nav.saving' : 'contract.assetSave') }}</button>
            <AssetMenu v-if="!newComponent && componentWorking" :label="componentWorking?.name || t('contract.newComponent')" test-id="asset-component-delete"
              :disabled="readOnly || componentConflict || savingComponent" @remove="requestAction(componentWorking, 'delete')" />
          </header>
          <div class="asset-fields">
            <p v-if="componentConflict" class="alert" role="alert">{{ t('projectTools.assetChanged') }}</p>
            <p v-if="componentValidation" class="alert" role="alert" data-testid="asset-component-validation">{{ componentValidation }}</p>
            <p v-else-if="invalidComponentControls" class="alert" role="alert">{{ t('design.fixInvalidContract') }}</p>
            <button v-if="persistedComponent && componentWorking && (componentConflict || !!componentValidation)" type="button" class="ghost-button" data-testid="asset-component-use-saved" :disabled="savingComponent" @click="requestAction(componentWorking, 'discard')">{{ t('projectTools.useSavedAsset') }}</button>
            <template v-if="componentWorking">
              <div class="asset-metadata">
            <label class="asset-field"><span>{{ t('assetEditor.componentName') }}</span><input v-model="componentWorking.name" data-testid="asset-component-name" :disabled="componentLocked || !componentTextMatchesValue" :placeholder="t('assetEditor.componentName')" /></label>
              <label class="asset-field"><span>{{ copy.componentDescription }}</span><input v-model="componentWorking.description" data-testid="asset-component-description" :disabled="componentLocked || !componentTextMatchesValue" :placeholder="copy.componentDescription" /></label>
            </div>
              <ComponentDefinitionEditor :view-model="viewModel" :key="selectedComponentKey" :value="componentWorking" :assets="assets" :read-only="componentLocked || !componentTextMatchesValue" :draft-scope="selectedComponentScope" :drafts="drafts.controlDrafts" :context-key="(credentialContextKey ?? '') + ':' + selectedComponentKey"
                @update:control-draft="updateControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="moveControlDrafts" />
            </template>
            <p v-if="authComponent && newComponent" class="asset-hint">{{ copy.saveAuth }}</p>
            <CredentialEditor v-else-if="api && assets.projectLocator && authComponent" :api="api" :locator="assets.projectLocator" :auth="authComponent.definition" :context-key="(credentialContextKey ?? '') + ':auth-component:' + authComponent.id" :read-only="componentLocked || !componentTextMatchesValue" manage-open
              @changed="emit('credential-changed', credentialContextKey)" />
            <details :key="selectedComponentKey" class="asset-raw" data-testid="asset-component-raw"><summary>{{ t('desktopPresentation.rawComponent') }}</summary><textarea v-model="selectedComponentDraft.text" data-testid="asset-component-definition" :aria-label="t('desktopPresentation.rawComponent')" :disabled="componentLocked" rows="12" spellcheck="false" /></details>
          </div>
        </div>
        <div v-else class="empty-state">
          <InboxOutlined class="empty-icon" />
          <p>{{ t('assetEditor.chooseComponent') }}</p>
        </div>
      </section>
    </div>
    <p v-if="feedback" class="feedback" data-testid="asset-feedback">{{ feedback }}</p>
    <div v-if="error || relation" class="relations-panel" :class="{ alert: error }" :role="error ? 'alert' : 'region'" :data-testid="error ? 'asset-error' : 'asset-relationships'">
      <p v-if="error">{{ error }}</p>
      <p v-if="loadingUsages" role="status">{{ t('projectTools.loadingAssets') }}</p>
      <AssetRelationships v-else-if="relation && currentAsset" :item="currentAsset" :models="models" :components="components" :directory="assetDirectory"
        :usages="relation === 'incoming' ? usages : undefined" @jump="navigate($event)" @locate="emit('locate-owner', $event)" />
      <button v-if="diskFailure && refreshFromDisk" type="button" class="ghost-button" data-testid="asset-refresh-disk" :disabled="refreshingDisk" @click="refreshAfterFailure">{{ t('diskRefresh.action') }}</button>
    </div>
    <ConfirmDialog :open="!!confirmation" :title="confirmationTitle" danger
      :confirm-text="confirmationTitle" @cancel="confirmation = undefined" @confirm="confirmAction">
      <template v-if="confirmation">{{ confirmation.action === 'delete' ? copy.deletePrompt(assetLabel(confirmation.item))
        : confirmation.creation ? copy.discardNewPrompt(assetLabel(confirmation.item)) : copy.discardPrompt(assetLabel(confirmation.item)) }}</template>
    </ConfirmDialog>
  </component>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.assets-panel { min-width: 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); font-size: var(--font-size-md); }
.assets-panel.direct { display: flex; flex-direction: column; height: min(70vh, 760px); min-height: 320px; padding: 0; border: 0; border-radius: 0; box-shadow: none; overflow: hidden; }
.panel-summary { padding: 4px 0; color: var(--text-secondary); font-weight: 600; cursor: pointer; }
.asset-tools { display:flex; flex-wrap:wrap; align-items:center; gap:4px; padding-bottom:8px; border-bottom:1px solid var(--divider); }
.asset-tabs, .asset-links, .asset-filter { display:flex; align-items:center; gap:4px; min-width:0; }
.asset-links { margin-inline-start:auto; flex-wrap:wrap; }
.asset-filter input { flex:1; min-width:0; width:0; }
.asset-filter select { max-width:48%; }
.asset-links button[aria-pressed=true] { background:var(--accent-weak); color:var(--accent); }
.asset-tools .icon-button { padding-inline:7px; }
.asset-body.collapsed .asset-page { grid-template-columns:minmax(0,1fr); }
.asset-metadata { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,3fr); gap:10px; }
.relations-panel, .relations-panel.alert { display:grid; max-height:32%; min-width:0; overflow:auto; padding-top:8px; }
.relations-panel p { margin:0; }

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
.assets-panel button.asset-choice { position: relative; display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; min-height: 30px; padding: 4px 8px 4px 12px; border: 1px solid transparent; border-radius: var(--radius-sm); background: transparent; box-shadow: none; text-align: start; cursor: pointer; transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std); }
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
.editor-toolbar h3 { flex:1; }
.editor-toolbar button { white-space:nowrap; }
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
.asset-row { display:flex; min-width:0; align-items:center; gap:3px; }
.asset-hint { margin:0; font-size:var(--font-size-sm); color:var(--text-muted); }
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
  .asset-filter, .component-create, .editor-toolbar { flex-wrap:wrap; }
  .asset-filter input, .asset-filter select { flex-basis:100%; max-width:100%; }
  .editor-toolbar h3 { flex-basis:55%; }
  .asset-metadata { grid-template-columns:minmax(0,1fr); }

}
</style>
