<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import ConfirmDialog from "./ConfirmDialog.vue";
import { projectAssetText } from "../i18n/projectAssets.js";
import type { ComponentAsset, InlineResponse, ModelAsset } from "@apitern/core";
import SchemaEditor from "./SchemaEditor.vue";
import ResponseEditor from "./ResponseEditor.vue";

const props = defineProps<{
  value: ComponentAsset;
  assets: { models: ModelAsset[]; components: ComponentAsset[] };
  readOnly?: boolean;
  draftScope: string;
  drafts: Record<string, { value: string; error: string }>;
  contextKey?: string;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
}>();
const emit = defineEmits<{
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [from: string, to: string];
}>();
const { t, locale } = useI18n();
const copy = computed(() => projectAssetText(locale.value));
const auth = computed(() => props.value.kind === "auth" ? props.value.definition : null);
const credential = computed(() => auth.value?.kind === "bearer" ? auth.value.token : auth.value?.kind === "basic" ? auth.value.password : auth.value?.kind === "apikey" ? auth.value.value : null);
const pendingKind = ref("");
watch([() => props.value, () => props.contextKey, () => props.readOnly, () => JSON.stringify(auth.value)], () => {
  pendingKind.value = "";
}, { flush: "sync" });
function requestAuthChange(select: HTMLSelectElement) {
  const kind = select.value;
  if (!auth.value) return;
  select.value = auth.value.kind;
  if (props.readOnly || kind === auth.value.kind) return;
  if (credential.value) pendingKind.value = kind;
  else setAuthKind(kind);
}
function setAuthKind(kind: string) {
  pendingKind.value = "";
  if (props.readOnly || props.value.kind !== "auth" || auth.value?.kind === kind) return;
  const saved = props.assets.components.find(item => item.id === props.value.id && item.kind === "auth");
  if (saved?.kind === "auth" && saved.definition.kind === kind) {
    props.value.definition = JSON.parse(JSON.stringify(saved.definition));
    return;
  }
  const reference = () => ({ id: crypto.randomUUID(), policy: "test-auto" });
  if (kind === "none") props.value.definition = { kind };
  if (kind === "bearer") props.value.definition = { kind, token: reference() };
  if (kind === "basic") props.value.definition = { kind, username: "", password: reference() };
  if (kind === "apikey") props.value.definition = { kind, name: "", placement: "header", value: reference() };
}
// ResponseEditor mutates bindings. These accessors keep its single binding attached
// to the existing component working copy, without copying it on each keystroke.
const responseBindings = computed<InlineResponse[]>(() => {
  const asset = props.value;
  if (asset.kind !== "response") return [];
  return [{ kind: "inline", id: asset.id,
    get status() { return asset.definition.status; }, set status(value) { asset.definition.status = value; },
    get description() { return asset.definition.description; }, set description(value) { asset.definition.description = value; },
    get headers() { return asset.definition.headers; }, set headers(value) { asset.definition.headers = value; },
    get content() { return asset.definition.content; }, set content(value) { asset.definition.content = value; },
  }];
});
const exampleScope = computed(() => `${props.draftScope}.definition.value`);
const exampleText = computed(() => props.drafts[exampleScope.value]?.value ?? (props.value.kind === "example" ? JSON.stringify(props.value.definition.value, null, 2) : ""));
function editExample(raw: string, commit = false) {
  if (props.readOnly || props.value.kind !== "example") return;
  try {
    const value = JSON.parse(raw);
    if (commit) { props.value.definition.value = value; emit("update:controlDraft", exampleScope.value, "", null); }
    else emit("update:controlDraft", exampleScope.value, raw, null);
  } catch { emit("update:controlDraft", exampleScope.value, raw, t("design.invalidJson")); }
}
function updateControlDraft(path: string, value: string, error: string | null) { emit("update:controlDraft", path, value, error); }

</script>

<template>
  <section class="definition-editor" data-testid="component-definition-editor">
    <header class="definition-head">
      <span class="kind-chip">{{ t(`contract.componentKind.${value.kind}`) }}</span>
      <span v-if="readOnly" class="chip chip-muted">{{ t("workspace.readonlyBadge") }}</span>
    </header>

    <fieldset v-if="value.kind === 'parameter'" :disabled="readOnly" class="definition-group">
      <legend>{{ t('assetEditor.definition') }}</legend>
      <div class="field-grid">
        <label><span>{{ t('assetEditor.parameterLocation') }}</span><select v-model="value.definition.location" data-testid="component-parameter-location"><option v-for="location in ['path', 'query', 'header', 'cookie']" :key="location" :value="location">{{ t(`contract.location.${location}`) }}</option></select></label>
        <label><span>{{ t('assetEditor.parameterName') }}</span><input v-model="value.definition.name" data-testid="component-parameter-name" /></label>
        <label class="check"><input v-model="value.definition.required" type="checkbox" data-testid="component-parameter-required" />{{ t('contract.required') }}</label>
        <label class="field-wide"><span>{{ copy.parameterDescription }}</span><input v-model="value.definition.description" data-testid="component-parameter-description" /></label>
      </div>
      <SchemaEditor :view-model="viewModel" v-model="value.definition.schema" :models="assets.models" :read-only="readOnly" :draft-scope="`${draftScope}.definition.schema`" :drafts="drafts"
        @update:control-draft="updateControlDraft" @clear:control-drafts="prefix => emit('clear:control-drafts', prefix)" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
    </fieldset>

    <fieldset v-else-if="value.kind === 'auth' && auth" :disabled="readOnly" class="definition-group">
      <legend>{{ t('assetEditor.definition') }}</legend>
      <div class="field-grid">
        <label><span>{{ t('design.authKind') }}</span><select :value="auth.kind" data-testid="component-auth-kind" @change="requestAuthChange($event.target as HTMLSelectElement)"><option v-for="kind in ['none', 'bearer', 'basic', 'apikey']" :key="kind" :value="kind">{{ t(`contract.auth.${kind}`) }}</option></select></label>
        <label v-if="auth.kind === 'basic'"><span>{{ t('contract.username') }}</span><input v-model="auth.username" data-testid="component-auth-username" /></label>
        <label v-if="auth.kind === 'apikey'"><span>{{ t('contract.apiKeyName') }}</span><input v-model="auth.name" data-testid="component-auth-key-name" /></label>
        <label v-if="auth.kind === 'apikey'"><span>{{ t('design.apiKeyPlacement') }}</span><select v-model="auth.placement" data-testid="component-auth-placement"><option value="header">{{ t('contract.location.header') }}</option><option value="query">{{ t('contract.location.query') }}</option></select></label>
      </div>
      <details v-if="credential" class="credential-reference">
        <summary>{{ t("assetEditor.references") }}</summary>
        <div class="field-grid">
          <label><span>{{ t('assetEditor.referenceId') }}</span><input v-model="credential.id" data-testid="component-auth-reference" /></label>
          <label><span>{{ t('assetEditor.referencePolicy') }}</span><input v-model="credential.policy" data-testid="component-auth-policy" /></label>
        </div>
      </details>
      <ConfirmDialog :open="!!pendingKind" :title="copy.changeAuth" :confirm-text="copy.changeAuth"
        @cancel="pendingKind = ''" @confirm="setAuthKind(pendingKind)">{{ copy.authPrompt(value.name) }}</ConfirmDialog>
    </fieldset>

    <ResponseEditor :view-model="viewModel" v-else-if="value.kind === 'response'" :responses="responseBindings" :assets="assets" :read-only="readOnly" single-definition :context-key="contextKey" :draft-scope="`${draftScope}.definition`" :drafts="drafts"
      @update:control-draft="updateControlDraft" @clear:control-drafts="prefix => emit('clear:control-drafts', prefix)" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />

    <fieldset v-else-if="value.kind === 'example'" :disabled="readOnly" class="definition-group">
      <legend>{{ t('assetEditor.definition') }}</legend>
      <div class="field-grid">
        <label class="field-wide"><span>{{ t('contract.exampleName') }}</span><input v-model="value.definition.name" data-testid="component-example-name" /></label>
        <label class="field-wide"><span>{{ t('assetEditor.exampleValue') }}</span><textarea class="code-area" :value="exampleText" rows="8" spellcheck="false" data-testid="component-example-value" :aria-invalid="drafts[exampleScope]?.error ? 'true' : undefined" @input="editExample(($event.target as HTMLTextAreaElement).value)" @change="editExample(($event.target as HTMLTextAreaElement).value, true)" /></label>
      </div>
      <p v-if="drafts[exampleScope]?.error" class="field-error" role="alert">{{ drafts[exampleScope]?.error }}</p>
    </fieldset>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.definition-editor { display: grid; gap: 10px; min-width: 0; }
.definition-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-height: 22px; }
.kind-chip {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 9px;
  border-radius: var(--radius-full);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--font-size-xs);
  font-weight: 600;
  white-space: nowrap;
}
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
.chip-muted { background: var(--subtle); color: var(--text-muted); border: 1px solid var(--border); }
.credential-reference summary { cursor:pointer; color:var(--text-secondary); font-size:var(--font-size-sm); }
.credential-reference[open] summary { margin-block-end:8px; }
.definition-group {
  display: grid;
  gap: 10px;
  min-width: 0;
  margin: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg);
}
.definition-group > legend { padding: 0 6px; font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.field-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 140px), 1fr));
  gap: 6px 10px;
  min-width: 0;
}
.field-grid > label { display: grid; gap: 4px; min-width: 0; }
.field-grid > label > span { font-size: var(--font-size-xs); font-weight: 600; color: var(--text-muted); }
.field-wide { grid-column: 1 / -1; }
.field-grid > label.check {
  display: flex;
  align-items: center;
  gap: 6px;
  align-self: end;
  min-height: 30px;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}
.code-area {
  min-height: 140px;
  max-height: 320px;
  overflow: auto;
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}
.field-error { margin: 0; color: var(--fail); font-size: var(--font-size-sm); line-height: 1.5; overflow-wrap: anywhere; }
</style>
