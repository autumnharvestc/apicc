<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { ComponentAsset, InlineResponse, ModelAsset } from "@apicc/core";
import SchemaEditor from "./SchemaEditor.vue";
import ResponseEditor from "./ResponseEditor.vue";

const props = defineProps<{
  value: ComponentAsset;
  assets: { models: ModelAsset[]; components: ComponentAsset[] };
  readOnly?: boolean;
  draftScope: string;
  drafts: Record<string, { value: string; error: string }>;
  contextKey?: string;
}>();
const emit = defineEmits<{
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [from: string, to: string];
}>();
const { t } = useI18n();
const auth = computed(() => props.value.kind === "auth" ? props.value.definition : null);
const credential = computed(() => auth.value?.kind === "bearer" ? auth.value.token : auth.value?.kind === "basic" ? auth.value.password : auth.value?.kind === "apikey" ? auth.value.value : null);
function setAuthKind(kind: string) {
  if (props.readOnly || props.value.kind !== "auth" || auth.value?.kind === kind) return;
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
    <fieldset v-if="value.kind === 'parameter'" :disabled="readOnly">
      <legend>{{ t('assetEditor.definition') }}</legend>
      <label><span>{{ t('assetEditor.parameterLocation') }}</span><select v-model="value.definition.location" data-testid="component-parameter-location"><option v-for="location in ['path', 'query', 'header', 'cookie']" :key="location" :value="location">{{ t(`contract.location.${location}`) }}</option></select></label>
      <label><span>{{ t('assetEditor.parameterName') }}</span><input v-model="value.definition.name" data-testid="component-parameter-name" /></label>
      <label class="check"><input v-model="value.definition.required" type="checkbox" data-testid="component-parameter-required" />{{ t('contract.required') }}</label>
      <label><span>{{ t('contract.description') }}</span><input v-model="value.definition.description" data-testid="component-parameter-description" /></label>
      <SchemaEditor v-model="value.definition.schema" :models="assets.models" :read-only="readOnly" :draft-scope="`${draftScope}.definition.schema`" :drafts="drafts"
        @update:control-draft="updateControlDraft" @clear:control-drafts="prefix => emit('clear:control-drafts', prefix)" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
    </fieldset>
    <fieldset v-else-if="value.kind === 'auth' && auth" :disabled="readOnly">
      <legend>{{ t('assetEditor.definition') }}</legend>
      <label><span>{{ t('design.authKind') }}</span><select :value="auth.kind" data-testid="component-auth-kind" @change="setAuthKind(($event.target as HTMLSelectElement).value)"><option v-for="kind in ['none', 'bearer', 'basic', 'apikey']" :key="kind" :value="kind">{{ t(`contract.auth.${kind}`) }}</option></select></label>
      <label v-if="auth.kind === 'basic'"><span>{{ t('contract.username') }}</span><input v-model="auth.username" data-testid="component-auth-username" /></label>
      <template v-if="auth.kind === 'apikey'">
        <label><span>{{ t('contract.apiKeyName') }}</span><input v-model="auth.name" data-testid="component-auth-key-name" /></label>
        <label><span>{{ t('design.apiKeyPlacement') }}</span><select v-model="auth.placement" data-testid="component-auth-placement"><option value="header">{{ t('contract.location.header') }}</option><option value="query">{{ t('contract.location.query') }}</option></select></label>
      </template>
      <template v-if="credential">
        <label><span>{{ t('assetEditor.referenceId') }}</span><input v-model="credential.id" data-testid="component-auth-reference" /></label>
        <label><span>{{ t('assetEditor.referencePolicy') }}</span><input v-model="credential.policy" data-testid="component-auth-policy" /></label>
      </template>
    </fieldset>
    <ResponseEditor v-else-if="value.kind === 'response'" :responses="responseBindings" :assets="assets" :read-only="readOnly" single-definition :context-key="contextKey" :draft-scope="`${draftScope}.definition`" :drafts="drafts"
      @update:control-draft="updateControlDraft" @clear:control-drafts="prefix => emit('clear:control-drafts', prefix)" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
    <fieldset v-else-if="value.kind === 'example'" :disabled="readOnly">
      <legend>{{ t('assetEditor.definition') }}</legend>
      <label><span>{{ t('contract.exampleName') }}</span><input v-model="value.definition.name" data-testid="component-example-name" /></label>
      <label class="body"><span>{{ t('assetEditor.exampleValue') }}</span><textarea :value="exampleText" rows="8" spellcheck="false" data-testid="component-example-value" :aria-invalid="drafts[exampleScope]?.error ? 'true' : undefined" @input="editExample(($event.target as HTMLTextAreaElement).value)" @change="editExample(($event.target as HTMLTextAreaElement).value, true)" /></label>
      <p v-if="drafts[exampleScope]?.error" role="alert">{{ drafts[exampleScope]?.error }}</p>
    </fieldset>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.definition-editor, fieldset { display: grid; gap: 10px; min-width: 0; }
fieldset { margin: 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--control-radius); }
legend { color: var(--text-muted); font-size: 12px; }
label { display: grid; grid-template-columns: minmax(100px, 125px) minmax(0, 1fr); gap: 8px; align-items: center; }
label > span { font-size: 12px; color: var(--text-muted); }
.check { display: flex; gap: 6px; }
.body { display: grid; grid-template-columns: 1fr; }
.body textarea { min-height: 140px; font-family: ui-monospace, monospace; resize: vertical; }
@media (max-width: 620px) { label { grid-template-columns: 1fr; gap: 4px; } }
</style>
