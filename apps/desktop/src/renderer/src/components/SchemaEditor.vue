<script setup lang="ts">
import { computed, ref, toRaw } from "vue";
import { useI18n } from "vue-i18n";
import type { ModelAsset } from "@apicc/core";
import type { JsonValue, SchemaAnnotations, SchemaNode } from "@apicc/core/schema";

const props = withDefaults(defineProps<{
  modelValue?: SchemaNode;
  models?: ModelAsset[];
  readOnly?: boolean;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
  /** Optional identity-scoped raw-value bridge used by the formal Design view. */
  draftScope?: string;
  drafts?: Record<string, { value: string; error: string }>;
}>(), { models: () => [], readOnly: false });
const emit = defineEmits<{
  "update:modelValue": [value: SchemaNode | undefined];
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
}>();
const { t, locale } = useI18n();
const zh = computed(() => locale.value === "zh-CN");
const constraints = {
  minimum: ["下界（含）", "Minimum"], maximum: ["上界（含）", "Maximum"],
  exclusiveMinimum: ["下界（不含）", "Exclusive minimum"], exclusiveMaximum: ["上界（不含）", "Exclusive maximum"],
  multipleOf: ["倍数", "Multiple of"], minLength: ["最短字符数", "Minimum length"], maxLength: ["最长字符数", "Maximum length"],
  minItems: ["最少元素数", "Minimum items"], maxItems: ["最多元素数", "Maximum items"],
} as const;
type Bound = keyof typeof constraints;
const bounds = computed<Bound[]>(() => {
  const n = props.modelValue;
  if (n?.kind === "array") return ["minItems","maxItems"];
  if (n?.kind !== "scalar") return [];
  if (n.type === "number" || n.type === "integer") return ["minimum","maximum","exclusiveMinimum","exclusiveMaximum","multipleOf"];
  return n.type === "string" ? ["minLength","maxLength"] : [];
});
const invalid = ref<Partial<Record<Bound, string>>>({});
function updateBound(key: Bound, input: HTMLInputElement) {
  if (props.readOnly) return;
  const n = input.valueAsNumber;
  const count = /Length|Items/.test(key);
  const error = input.validity.badInput || (input.value !== "" && (!Number.isFinite(n) || (count && (!Number.isSafeInteger(n) || n < 0)) || (key === "multipleOf" && n <= 0)));
  const message = zh.value ? "请检查数值范围" : "Check the numeric range";
  if (error) invalid.value[key] = message;
  else delete invalid.value[key];
  const path = props.draftScope + "." + key;
  if (props.draftScope) {
    if (error) emit("update:controlDraft", path, input.value, message);
    else clearControlDrafts(path);
  }
  if (!error) replace(copy => { if (input.value === "") delete copy[key]; else copy[key] = n; });
}
const propertyName = ref("");
type AnnotationField = "default" | "examples" | "enum";
const annotationDrafts = ref<Partial<Record<AnnotationField, string>>>({});
const annotationErrors = ref<Partial<Record<AnnotationField, string>>>({});
const node = computed(() => props.modelValue);
const modelRefNode = computed(() => node.value?.kind === "modelRef" ? node.value : null);
const modelRefExists = computed(() => {
  const modelRef = modelRefNode.value;
  return modelRef !== null && props.models.some((model) => model.id === modelRef.modelId);
});
const kinds = ["scalar", "object", "array", "allOf", "oneOf", "anyOf", "modelRef"] as const;
const scalarTypes = ["string", "number", "integer", "boolean", "null"] as const;

/** 统一的类型徽标文案：结构类型（标量额外带上标量类型）。 */
function typeBadge(value: SchemaNode | undefined): string {
  if (!value) return "";
  const kind = t(`contract.schemaKindValue.${value.kind}`);
  return value.kind === "scalar" ? `${kind} · ${value.type}` : kind;
}

function forwardControlDraft(path: string, value: string, error: string | null) {
  emit("update:controlDraft", path, value, error);
}

function clearControlDrafts(prefix: string): void {
  if (props.draftScope && prefix) emit("clear:control-drafts", prefix);
}

function clearSchemaChildren(): void {
  if (!props.draftScope) return;
  for (const child of ["properties", "items", "additionalProperties", "variants"]) {
    clearControlDrafts(`${props.draftScope}.${child}`);
  }
}

function propertyScope(name: string): string | undefined {
  return props.draftScope ? `${props.draftScope}.properties.${encodeURIComponent(name).replace(/\./g, "%2E")}` : undefined;
}

function replace(mutator: (copy: SchemaNode) => void) {
  if (!node.value) return;
  const copy = structuredClone(toRaw(node.value));
  mutator(copy);
  emit("update:modelValue", copy);
}

function createKind(kind: (typeof kinds)[number]): SchemaNode {
  const annotations: SchemaAnnotations = node.value ? {
    ...(node.value.description === undefined ? {} : { description: node.value.description }),
    ...(node.value.default === undefined ? {} : { default: node.value.default }),
    ...(node.value.examples === undefined ? {} : { examples: node.value.examples }),
    ...(node.value.enum === undefined ? {} : { enum: node.value.enum }),
  } : {};
  if (kind === "scalar") return { ...annotations, kind, type: "string" };
  if (kind === "object") return { ...annotations, kind, properties: {}, required: [], additionalProperties: false };
  if (kind === "array") return { ...annotations, kind, items: { kind: "scalar", type: "string" } };
  if (kind === "modelRef") return { ...annotations, kind, modelId: props.models[0]?.id ?? "" };
  return { ...annotations, kind, variants: [{ kind: "scalar", type: "string" }] };
}

function setKind(kind: string) {
  if (!kinds.includes(kind as (typeof kinds)[number])) return;
  if (node.value?.kind === kind) return;
  clearSchemaChildren();
  emit("update:modelValue", createKind(kind as (typeof kinds)[number]));
}

function setProperty(name: string, value: SchemaNode | undefined) {
  if (!value) {
    const scope = propertyScope(name);
    if (scope) clearControlDrafts(scope);
    replace((copy) => {
      if (copy.kind !== "object") return;
      delete copy.properties[name];
      copy.required = copy.required.filter((item) => item !== name);
    });
    return;
  }
  replace((copy) => { if (copy.kind === "object") copy.properties[name] = value; });
}

function addProperty() {
  const name = propertyName.value.trim();
  if (!name || !node.value || node.value.kind !== "object" || Object.hasOwn(node.value.properties, name)) return;
  replace((copy) => {
    if (copy.kind !== "object") return;
    Object.defineProperty(copy.properties, name, {
      value: { kind: "scalar", type: "string" },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    propertyName.value = "";
  });
}

function removeProperty(name: string) {
  const scope = propertyScope(name);
  if (scope) clearControlDrafts(scope);
  replace((copy) => {
    if (copy.kind !== "object") return;
    delete copy.properties[name];
    copy.required = copy.required.filter((item) => item !== name);
  });
}

function setRequired(name: string, required: boolean) {
  replace((copy) => {
    if (copy.kind !== "object") return;
    copy.required = required ? [...new Set([...copy.required, name])] : copy.required.filter((item) => item !== name);
  });
}

function additionalMode(): "false" | "true" | "schema" {
  if (node.value?.kind !== "object") return "false";
  const value = node.value.additionalProperties;
  return typeof value === "boolean" ? String(value) as "false" | "true" : "schema";
}

function setAdditionalMode(mode: string) {
  if (mode !== "false" && mode !== "true" && mode !== "schema") return;
  const current = node.value;
  if (mode !== "schema" && current?.kind === "object" && typeof current.additionalProperties === "object" && props.draftScope) {
    clearControlDrafts(`${props.draftScope}.additionalProperties`);
  }
  replace((copy) => {
    if (copy.kind !== "object") return;
    if (mode === "schema") {
      if (typeof copy.additionalProperties === "boolean") copy.additionalProperties = { kind: "scalar", type: "string" };
    } else {
      copy.additionalProperties = mode === "true";
    }
  });
}

function setVariant(index: number, value: SchemaNode) {
  replace((copy) => { if (copy.kind === "allOf" || copy.kind === "oneOf" || copy.kind === "anyOf") copy.variants[index] = value; });
}

function addVariant() {
  replace((copy) => { if (copy.kind === "allOf" || copy.kind === "oneOf" || copy.kind === "anyOf") copy.variants.push({ kind: "scalar", type: "string" }); });
}

function removeVariant(index: number) {
  if (node.value?.kind !== "allOf" && node.value?.kind !== "oneOf" && node.value?.kind !== "anyOf") return;
  if (props.draftScope) {
    clearControlDrafts(`${props.draftScope}.variants.${index}`);
    for (let current = index + 1; current < node.value.variants.length; current += 1) {
      emit("move:control-drafts", `${props.draftScope}.variants.${current}`, `${props.draftScope}.variants.${current - 1}`);
    }
  }
  replace((copy) => { if (copy.kind === "allOf" || copy.kind === "oneOf" || copy.kind === "anyOf") copy.variants.splice(index, 1); });
}

function setAnnotation<K extends keyof SchemaAnnotations>(key: K, value: SchemaAnnotations[K]) {
  replace((copy) => {
    if (value === undefined || (key === "description" && value === "")) Reflect.deleteProperty(copy, key);
    else Object.assign(copy, { [key]: value });
  });
}

function annotationText(value: JsonValue | JsonValue[] | undefined): string {
  return value === undefined ? "" : JSON.stringify(value, null, 2);
}

function annotationEditorText(key: AnnotationField, value: JsonValue | JsonValue[] | undefined): string {
  if (props.draftScope) {
    return props.drafts?.[`${props.draftScope}.${key}`]?.value ?? annotationText(value);
  }
  return annotationDrafts.value[key] ?? annotationText(value);
}

function annotationError(key: AnnotationField): string | undefined {
  if (props.draftScope) {
    const external = props.drafts?.[`${props.draftScope}.${key}`];
    return external?.error || undefined;
  }
  return annotationErrors.value[key];
}

function annotationValidation(key: AnnotationField, value: string): string | null {
  if (!value.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (key !== "default" && !Array.isArray(parsed)) return t("design.jsonArrayRequired");
    return null;
  } catch {
    return t("design.invalidJson");
  }
}

function updateAnnotationDraft(key: AnnotationField, value: string) {
  annotationDrafts.value = { ...annotationDrafts.value, [key]: value };
  if (props.draftScope) emit("update:controlDraft", `${props.draftScope}.${key}`, value, annotationValidation(key, value));
}

function clearAnnotationDraft(key: AnnotationField) {
  const drafts = { ...annotationDrafts.value };
  const errors = { ...annotationErrors.value };
  delete drafts[key];
  delete errors[key];
  annotationDrafts.value = drafts;
  annotationErrors.value = errors;
  if (props.draftScope) emit("update:controlDraft", `${props.draftScope}.${key}`, "", null);
}

function parseAnnotation(key: AnnotationField, value: string) {
  if (!value.trim()) {
    clearAnnotationDraft(key);
    setAnnotation(key, undefined);
    return;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    if (key === "default") setAnnotation("default", parsed as JsonValue);
    else if (Array.isArray(parsed)) setAnnotation(key, parsed as JsonValue[]);
    else {
      annotationErrors.value = { ...annotationErrors.value, [key]: t("design.jsonArrayRequired") };
      return;
    }
    clearAnnotationDraft(key);
  } catch {
    annotationErrors.value = { ...annotationErrors.value, [key]: t("design.invalidJson") };
  }
}
</script>

<template>
  <fieldset class="schema-editor" data-testid="schema-editor" :disabled="readOnly">
    <legend>{{ t('contract.schema') }}</legend>
    <button v-if="!node" type="button" class="schema-add" data-testid="schema-add" @click="setKind('object')">{{ t('contract.schemaAdd') }}</button>
    <template v-else>
      <div class="row row-inline">
        <label>{{ t('contract.schemaKind') }}</label>
        <select data-testid="schema-kind" :value="node.kind" @change="setKind(($event.target as HTMLSelectElement).value)">
          <option v-for="kind in kinds" :key="kind" :value="kind">{{ t(`contract.schemaKindValue.${kind}`) }}</option>
        </select>
        <span class="type-badge">{{ typeBadge(node) }}</span>
      </div>
      <div class="schema-bounds">
        <label v-if="node.kind === 'scalar' || node.kind === 'object' || node.kind === 'array'">
          <input :checked="node.nullable" @change="replace(copy => { copy.nullable = ($event.target as HTMLInputElement).checked; })" type="checkbox" data-testid="schema-nullable" :disabled="readOnly" />
          {{ zh ? '允许空值 null' : 'Allow null' }}
        </label>
        <label v-for="key in bounds" :key="key">
          {{ constraints[key][zh ? 0 : 1] }}
          <input type="number" :step="/Length|Items/.test(key) ? 1 : 'any'" :disabled="readOnly" :data-testid="'schema-' + key"
            :value="drafts?.[draftScope + '.' + key]?.value ?? node[key]" @input="updateBound(key, $event.target as HTMLInputElement)" />
          <span v-if="invalid[key]" role="alert">{{ invalid[key] }}</span>
        </label>
        <label v-if="node.kind === 'scalar' && node.type === 'string'">
          {{ zh ? '正则模式' : 'Pattern' }}
          <input :disabled="readOnly" data-testid="schema-pattern" :value="node.pattern" @change="replace(copy => { const v = ($event.target as HTMLInputElement).value; if (v) copy.pattern = v; else delete copy.pattern; })" />
        </label>
        <label v-if="node.kind === 'array'">
          <input type="checkbox" data-testid="schema-uniqueItems" :checked="node.uniqueItems" :disabled="readOnly" @change="replace(copy => { copy.uniqueItems = ($event.target as HTMLInputElement).checked; })" />
          {{ zh ? '元素不可重复' : 'Unique items' }}
        </label>
      </div>
      <p v-if="node.unsupported?.length" role="alert">{{ zh ? '无法验证' : 'Unable to validate' }} · {{ node.unsupported.join(', ') }}</p>
      <div v-if="node.kind === 'scalar'" class="row row-inline">
        <label>{{ t('contract.schemaType') }}</label>
        <select data-testid="schema-scalar-type" :value="node.type" @change="replace((copy) => { if (copy.kind === 'scalar') copy.type = ($event.target as HTMLSelectElement).value as typeof copy.type; })">
          <option v-for="type in scalarTypes" :key="type" :value="type">{{ type }}</option>
        </select>
        <span class="type-badge mono">{{ node.type }}</span>
      </div>
      <div v-else-if="modelRefNode" class="row row-inline">
        <label>{{ t('contract.modelRef') }}</label>
        <select :value="modelRefNode.modelId" data-testid="schema-model-ref" @change="replace((copy) => { if (copy.kind === 'modelRef') copy.modelId = ($event.target as HTMLSelectElement).value; })">
          <option v-for="model in models" :key="model.id" :value="model.id">{{ model.name}}</option>
        </select>
        <span class="type-badge">{{ typeBadge(modelRefNode) }}</span>
        <a v-if="viewModel" href="#project-assets" data-testid="schema-view-model"
          @click.prevent="viewModel(modelRefNode.modelId, $event.currentTarget as HTMLElement)">{{ t('projectTools.viewModel') }}</a>
      </div>
      <div v-else-if="node.kind === 'object'" class="nested">
        <div v-for="(child, name) in node.properties" :key="name" class="property">
          <div class="row property-row">
            <strong class="prop-name">{{ name }}</strong>
            <span class="type-badge">{{ typeBadge(child) }}</span>
            <label class="check"><input type="checkbox" :checked="node.required.includes(name)" data-testid="schema-required" @change="setRequired(name, ($event.target as HTMLInputElement).checked)" />{{ t('contract.required') }}</label>
            <button type="button" class="icon-button" data-testid="schema-property-remove" :aria-label="t('contract.removeProperty', { name })" @click="removeProperty(name)">×</button>
          </div>
          <SchemaEditor :model-value="child" :models="models" :read-only="readOnly" :view-model="viewModel" :draft-scope="propertyScope(name)" :drafts="drafts" @update:model-value="setProperty(name, $event as SchemaNode | undefined)" @update:control-draft="forwardControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
        </div>
        <div class="row row-inline">
          <input v-model="propertyName" data-testid="schema-property-name" :placeholder="t('contract.propertyName')" />
          <button type="button" class="add-property" data-testid="schema-property-add" @click="addProperty">{{ t('contract.schemaAddProperty') }}</button>
        </div>
        <label class="row row-inline"><span>{{ t('contract.additionalProperties') }}</span><select data-testid="schema-additional-mode" :value="additionalMode()" @change="setAdditionalMode(($event.target as HTMLSelectElement).value)">
          <option value="false">false</option>
          <option value="true">true</option>
          <option value="schema">schema</option>
        </select></label>
        <div v-if="typeof node.additionalProperties === 'object'" data-testid="schema-additional-schema">
          <SchemaEditor :model-value="node.additionalProperties" :models="models" :read-only="readOnly" :view-model="viewModel" :draft-scope="draftScope ? `${draftScope}.additionalProperties` : undefined" :drafts="drafts" @update:model-value="replace((copy) => { if (copy.kind === 'object' && $event) copy.additionalProperties = $event; })" @update:control-draft="forwardControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
        </div>
      </div>
      <div v-else-if="node.kind === 'array'" class="nested">
        <label class="row-label">{{ t('contract.arrayItems') }}</label>
          <SchemaEditor :model-value="node.items" :models="models" :read-only="readOnly" :view-model="viewModel" :draft-scope="draftScope ? `${draftScope}.items` : undefined" :drafts="drafts" @update:model-value="replace((copy) => { if (copy.kind === 'array' && $event) copy.items = $event; })" @update:control-draft="forwardControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
      </div>
      <div v-else-if="node.kind === 'allOf' || node.kind === 'oneOf' || node.kind === 'anyOf'" class="nested">
        <div v-for="(variant, index) in node.variants" :key="index" class="property">
          <div class="row property-row"><strong class="prop-name">{{ t('contract.schemaVariant', { index: index + 1 }) }}</strong><span class="type-badge">{{ typeBadge(variant) }}</span><button type="button" class="icon-button" :aria-label="t('contract.removeVariant', { index: index + 1 })" @click="removeVariant(index)">×</button></div>
          <SchemaEditor :model-value="variant" :models="models" :read-only="readOnly" :view-model="viewModel" :draft-scope="draftScope ? `${draftScope}.variants.${index}` : undefined" :drafts="drafts" @update:model-value="setVariant(index, $event as SchemaNode)" @update:control-draft="forwardControlDraft" @clear:control-drafts="clearControlDrafts" @move:control-drafts="(from, to) => emit('move:control-drafts', from, to)" />
        </div>
        <button type="button" class="add-property" data-testid="schema-variant-add" @click="addVariant">{{ t('contract.schemaAddVariant') }}</button>
      </div>
      <p v-if="modelRefNode && !modelRefExists" class="row-error" role="alert">{{ t('contract.missingModel') }}</p>
      <label class="row"><span>{{ t('contract.description') }}</span><input :value="node.description ?? ''" data-testid="schema-description" @input="setAnnotation('description', ($event.target as HTMLInputElement).value)" /></label>
      <label class="row"><span>{{ t('contract.schemaDefault') }}</span><textarea :value="annotationEditorText('default', node.default)" data-testid="schema-default" :aria-invalid="annotationError('default') ? 'true' : undefined" @input="updateAnnotationDraft('default', ($event.target as HTMLTextAreaElement).value)" @change="parseAnnotation('default', ($event.target as HTMLTextAreaElement).value)" /><span v-if="annotationError('default')" role="alert" data-testid="schema-annotation-error-default">{{ annotationError('default') }}</span></label>
      <label class="row"><span>{{ t('contract.schemaExamples') }}</span><textarea :value="annotationEditorText('examples', node.examples)" data-testid="schema-examples" :aria-invalid="annotationError('examples') ? 'true' : undefined" @input="updateAnnotationDraft('examples', ($event.target as HTMLTextAreaElement).value)" @change="parseAnnotation('examples', ($event.target as HTMLTextAreaElement).value)" /><span v-if="annotationError('examples')" role="alert" data-testid="schema-annotation-error-examples">{{ annotationError('examples') }}</span></label>
      <label class="row"><span>{{ t('contract.schemaEnum') }}</span><textarea :value="annotationEditorText('enum', node.enum)" data-testid="schema-enum" :aria-invalid="annotationError('enum') ? 'true' : undefined" @input="updateAnnotationDraft('enum', ($event.target as HTMLTextAreaElement).value)" @change="parseAnnotation('enum', ($event.target as HTMLTextAreaElement).value)" /><span v-if="annotationError('enum')" role="alert" data-testid="schema-annotation-error-enum">{{ annotationError('enum') }}</span></label>
    </template>
  </fieldset>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.schema-bounds { display:flex; flex-wrap:wrap; gap:8px 16px; align-items:center; }
.schema-bounds label { display:flex; align-items:center; gap:6px; flex-wrap:wrap; }
.schema-bounds input:not([type=checkbox]) { width:108px; min-width:0; }
.schema-bounds [role=alert] { color:var(--fail); }
.schema-editor { border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); min-width: 0; padding: 10px 12px; display: grid; gap: 8px; font-size: 12px; }
.schema-editor:disabled { background: var(--subtle); box-shadow: none; }
legend { font-size: 11px; font-weight: 600; color: var(--text-muted); padding: 0 6px; }
.nested { display: grid; gap: 8px; margin-left: 4px; padding-left: 8px; border-left: 2px solid var(--border); min-width: 0; }
.property { min-width: 0; display: grid; gap: 6px; }
.row { display: grid; gap: 4px; min-width: 0; }
.row.row-inline { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.row > label, .row > span { font-size: 11px; font-weight: 600; color: var(--text-muted); }
.row-label { font-size: 11px; font-weight: 600; color: var(--text-muted); }
.property-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 3px 0; }
.prop-name { font-family: var(--font-mono); font-size: 12px; font-weight: 600; color: var(--text); overflow-wrap: anywhere; }
.check { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; font-weight: 500; color: var(--text-muted); }
.type-badge { display: inline-flex; align-items: center; height: 18px; padding: 0 8px; border-radius: var(--radius-full); border: 1px solid var(--border); background: var(--subtle); color: var(--text-secondary); font-size: 10px; font-weight: 600; white-space: nowrap; }
.mono { font-family: var(--font-mono); }
.row-error { color: var(--fail); font-size: 11px; line-height: 1.5; }
input, select, textarea { width: 100%; }
input[type=checkbox] { width: auto; }
.row.row-inline > input, .row.row-inline > select { width: auto; flex: 1 1 140px; min-width: 0; }
textarea { min-height: 42px; font-family: var(--font-mono); font-size: 11px; line-height: 1.5; }
.icon-button { display: inline-flex; align-items: center; justify-content: center; width: 22px; min-height: 22px; padding: 0; margin-inline-start: auto; border-radius: var(--radius-xs); color: var(--text-muted); }
.icon-button:hover:not(:disabled) { border-color: var(--fail-border); background: var(--fail-weak); color: var(--fail); }
.add-property, .schema-add { align-self: flex-start; border-style: dashed; color: var(--accent); background: transparent; box-shadow: none; }
.add-property:hover:not(:disabled), .schema-add:hover:not(:disabled) { border-style: dashed; }
</style>
