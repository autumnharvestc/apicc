<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { CopyOutlined, DeleteOutlined, PlusOutlined, DownOutlined, RightOutlined, FullscreenOutlined, FullscreenExitOutlined, SearchOutlined } from "@ant-design/icons-vue";
import type { JsonValue, ModelAsset, SchemaNode } from "@apitern/core/schema";
import SchemaImportPreview from "./SchemaImportPreview.vue";
import SchemaBatchEditor from "./SchemaBatchEditor.vue";
import SchemaFieldDetails from "./SchemaFieldDetails.vue";
import {
  changeType, cloneNode, constraintSummary, fieldType, fieldTypes, losesRules, propertyKey, referenceIssues,
  renameProperty, replaceNode, resolveRow, schemaRows, within, type Drafts, type FieldType, type SchemaRow,
} from "./schemaTree.js";

const props = withDefaults(defineProps<{
  modelValue?: SchemaNode;
  models?: ModelAsset[];
  readOnly?: boolean;
  removable?: boolean;
  exampleJson?: string;
  ownerModelId?: string;
  viewModel?: (modelId: string, trigger: HTMLElement) => void;
  draftScope?: string;
  drafts?: Drafts;
}>(), { models: () => [], readOnly: false });
const emit = defineEmits<{
  "update:modelValue": [value: SchemaNode | undefined];
  "update:controlDraft": [path: string, value: string, error: string | null];
  "clear:control-drafts": [prefix: string];
  "move:control-drafts": [fromPrefix: string, toPrefix: string];
}>();
const { t, locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const panel = ref<"import" | "infer" | "batch">();
const local = ref<Drafts>({});
const raw = computed(() => props.drafts && props.draftScope ? props.drafts : local.value);
const scope = computed(() => props.draftScope || "$");
const rows = computed(() => schemaRows(props.modelValue, scope.value));
const hasDrafts = computed(() => Object.keys(raw.value).some(key => within(key, scope.value)));
const table = ref<HTMLElement>();
const folded = ref(new Set<string>());
const selected = ref(new Set<string>());
const active = ref("");
const details = ref("");
const adding = ref("");
const search = ref("");
const name = ref("");
const addError = ref("");
const zoom = ref(false);
const current = computed(() => rows.value.find(row => row.key === details.value));
const path = computed(() => rows.value.find(row => row.key === active.value)?.path || "$");
const confirm = shallowRef<{ row: SchemaRow; text: string; label: string; run: () => void }>();
const visible = computed(() => {
  const query = search.value.trim().toLocaleLowerCase();
  if (query) {
    const show = new Set<string>();
    for (const row of rows.value) {
      if (!row.path.toLocaleLowerCase().includes(query) && !row.node.description?.toLocaleLowerCase().includes(query)) continue;
      for (let p: SchemaRow | undefined = row; p; p = p.parent) show.add(p.key);
    }
    return rows.value.filter(row => show.has(row.key));
  }
  const hidden = new Set<string>();
  return rows.value.filter(row => {
    if (row.parent && (hidden.has(row.parent.key) || folded.value.has(row.parent.key))) {
      hidden.add(row.key);
      return false;
    }
    return true;
  });
});
const issues = computed(() => {
  const check = referenceIssues(props.models, props.ownerModelId);
  const result: { row: SchemaRow; key: string; message: string }[] = [];
  const byKey = new Map(rows.value.map(row => [row.key, row]));
  for (const [key, draft] of Object.entries(raw.value)) {
    const row = byKey.get(key.slice(0, key.lastIndexOf(".")));
    if (row && draft.error) result.push({ row, key, message: draft.error });
  }
  for (const row of rows.value) {
    if (row.node.unsupported?.length) result.push({ row, key: row.key, message: (zh.value ? "无法验证 · " : "Unable to validate · ") + row.node.unsupported.join(", ") });
    if (row.node.kind !== "modelRef") continue;
    const issue = check(row.node.modelId);
    if (issue) result.push({ row, key: row.key, message: issue === "cycle" ? (zh.value ? "循环引用" : "Circular reference") : t("contract.missingModel") });
  }
  return result;
});

function stage(key: string, value: string, error: string) {
  if (props.readOnly) return;
  if (props.draftScope) emit("update:controlDraft", key, value, error);
  if (raw.value === local.value) local.value[key] = { value, error };
}
function clear(prefix: string) {
  if (props.draftScope) emit("clear:control-drafts", prefix);
  for (const key of Object.keys(local.value)) if (within(key, prefix)) delete local.value[key];
}
function move(from: string, to: string) {
  if (props.draftScope) emit("move:control-drafts", from, to);
  for (const key of Object.keys(local.value)) if (within(key, from)) {
    local.value[to + key.slice(from.length)] = local.value[key]!;
    delete local.value[key];
  }
}
function direct(row: SchemaRow) {
  return Object.keys(raw.value).filter(key => key.slice(0, key.lastIndexOf(".")) === row.key && !/\.(name|example)$/.test(key));
}
function stageDetail(row: SchemaRow, key: string, value: string, message: string) {
  if (props.readOnly) return;
  if (key === "source") {
    const baseline = row.key + ".sourceBase";
    if (!raw.value[baseline]) stage(baseline, JSON.stringify(row.node), "");
    direct(row).filter(path => path !== row.key + ".source" && path !== baseline).forEach(clear);
  }
  stage(row.key + "." + key, value, message);
}
function cancelDetails(row: SchemaRow) {
  if (!props.readOnly) direct(row).forEach(clear);
  back(row);
}
function apply(row: SchemaRow, node: SchemaNode) {
  if (props.readOnly) return;
  if (raw.value[row.key + ".source"]) clear(row.key);
  else {
    direct(row).forEach(clear);
    if (node.kind === "object" && typeof node.additionalProperties === "boolean") clear(row.key + ".additionalProperties");
  }
  modify(row, target => replaceNode(target, node));
  back(row);
}
function modify(row: SchemaRow, mutator: (node: SchemaNode) => void) {
  if (props.readOnly || !props.modelValue) return;
  const copy = cloneNode(props.modelValue);
  mutator(resolveRow(copy, row));
  emit("update:modelValue", copy);
}
function focusRow(key: string, control = "details") {
  active.value = key;
  void nextTick(() => {
    const match = Array.from(table.value?.querySelectorAll<HTMLElement>("[data-scope]") ?? []).find(el => el.dataset.scope === key);
    match?.querySelector<HTMLElement>('[data-testid="schema-' + control + '"]')?.focus();
  });
}
function back(row: SchemaRow) {
  details.value = "";
  focusRow(row.key);
}
function reveal(row: SchemaRow, key = "") {
  search.value = "";
  for (let p = row.parent; p; p = p.parent) folded.value.delete(p.key);
  active.value = row.key;
  if (key === row.key + ".name" || key === row.key + ".example") {
    details.value = "";
    focusRow(row.key, key.slice(row.key.length + 1));
  } else details.value = row.key;
}
function navigate(event: KeyboardEvent, index: number) {
  if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const next = visible.value[index + (event.key === "ArrowUp" ? -1 : 1)];
  if (next) focusRow(next.key, next.name === undefined ? "details" : "name");
}
function toggle(set: Set<string>, key: string) {
  if (set.has(key)) set.delete(key);
  else set.add(key);
}
function foldAll(collapse: boolean) {
  search.value = "";
  folded.value = new Set(collapse ? rows.value.filter(r => r.expandable).map(r => r.key) : []);
}
function ask(row: SchemaRow, text: string, label: string, run: () => void) {
  confirm.value = { row, text, label, run };
}
function confirmed() {
  const action = confirm.value;
  confirm.value = undefined;
  if (!props.readOnly && action && rows.value.includes(action.row)) action.run();
}
function adopt(value: SchemaNode) {
  if (props.readOnly || !panel.value || hasDrafts.value) return;
  reset();
  emit("update:modelValue", value);
}
function reset() {
  panel.value = undefined;
  local.value = {};
  active.value = details.value = adding.value = search.value = "";
  selected.value.clear();
  folded.value.clear();
  confirm.value = undefined;
}
watch(() => props.draftScope, reset);
watch(() => [props.modelValue, props.readOnly, props.exampleJson], () => {
  confirm.value = undefined;
  panel.value = undefined;
});
function setType(row: SchemaRow, input: HTMLSelectElement) {
  const type = input.value as FieldType;
  input.value = fieldType(row.node);
  if (props.readOnly || !fieldTypes.includes(type) || input.value === type || (type === "modelRef" && !props.models.length)) return;
  const next = changeType(cloneNode(row.node), type, props.models[0]?.id);
  function commit() {
    clear(row.key);
    selected.value.clear();
    details.value = "";
    folded.value.delete(row.key);
    modify(row, node => replaceNode(node, next));
  }
  if (losesRules(row.node, next) || Object.keys(raw.value).some(k => within(k, row.key))) {
    ask(row, zh.value ? "切换类型会移除不兼容的子结构、规则或草稿" : "Changing type removes incompatible children, rules or drafts",
      zh.value ? "切换类型" : "Change type", commit);
  } else commit();
}
function rename(row: SchemaRow, value: string) {
  if (props.readOnly || row.name === undefined || row.parent?.node.kind !== "object") return;
  const key = row.key + ".name";
  const next = value.trim();
  if (next === row.name) { clear(key); return; }
  if (!next || Object.hasOwn(row.parent.node.properties, next)) {
    stage(key, value, zh.value ? "字段名为空或重名" : "Empty or duplicate field name");
    return;
  }
  clear(key);
  const id = propertyKey(row.parent.key, next);
  move(row.key, id);
  if (within(details.value, row.key)) details.value = id + details.value.slice(row.key.length);
  selected.value.clear();
  active.value = id;
  modify(row.parent, parent => renameProperty(parent, row.name!, next));
}
function required(row: SchemaRow, checked: boolean) {
  if (row.name === undefined || !row.parent) return;
  modify(row.parent, parent => {
    if (parent.kind !== "object") return;
    parent.required = checked ? [...new Set([...parent.required, row.name!])] : parent.required.filter(n => n !== row.name);
  });
}
function example(row: SchemaRow, value: string) {
  if (props.readOnly) return;
  const key = row.key + ".example";
  let parsed: JsonValue;
  try {
    parsed = row.node.kind === "scalar" && row.node.type === "string" ? value : value ? JSON.parse(value) : null;
  } catch {
    stage(key, value, t("design.invalidJson"));
    return;
  }
  clear(key);
  modify(row, node => {
    const rest = node.examples?.slice(1) ?? [];
    if (value) node.examples = [parsed, ...rest];
    else if (rest.length) node.examples = rest;
    else delete node.examples;
  });
}
function startAdd(row: SchemaRow) {
  if (props.readOnly) return;
  details.value = search.value = name.value = addError.value = "";
  folded.value.delete(row.key);
  if (row.node.kind === "object") {
    adding.value = row.key;
    void nextTick(() => table.value?.querySelector<HTMLInputElement>('[data-testid="schema-property-name"]')?.focus());
  } else modify(row, n => { if ("variants" in n) n.variants.push({ kind: "scalar", type: "string" }); });
}
function addProperty(row: SchemaRow, continuous = false) {
  if (props.readOnly || row.node.kind !== "object") return;
  const next = name.value.trim();
  if (!next || Object.hasOwn(row.node.properties, next)) {
    addError.value = zh.value ? "字段名为空或重名" : "Empty or duplicate field name";
    return;
  }
  modify(row, n => {
    if (n.kind === "object") n.properties = { ...n.properties, [next]: { kind: "scalar", type: "string" } };
  });
  name.value = addError.value = "";
  active.value = propertyKey(row.key, next);
  if (!continuous) { adding.value = ""; focusRow(active.value, "name"); }
}
function copyField(row: SchemaRow) {
  if (!row.parent) return;
  modify(row.parent, n => {
    if (n.kind === "object" && row.name !== undefined) {
      let i = 2;
      while (Object.hasOwn(n.properties, row.name + "_" + i)) i++;
      const next = row.name + "_" + i;
      n.properties = { ...n.properties, [next]: cloneNode(row.node) };
      if (n.required.includes(row.name)) n.required.push(next);
      focusRow(propertyKey(row.parent!.key, next), "name");
    } else if ("variants" in n) n.variants.push(cloneNode(row.node));
  });
}
function remove(row: SchemaRow) {
  if (props.readOnly || (!row.parent && !props.removable)) return;
  const count = rows.value.filter(r => within(r.key, row.key)).length;
  ask(row, zh.value ? "将删除此结构及下级字段，共 " + count + " 项" : "Remove this schema and descendants (" + count + ")",
    zh.value ? "确认删除" : "Delete", () => {
      details.value = adding.value = "";
      selected.value.clear();
      clear(row.key);
      if (!row.parent) { emit("update:modelValue", undefined); return; }
      modify(row.parent, parent => {
        if (parent.kind === "object" && row.name !== undefined) {
          delete parent.properties[row.name];
          parent.required = parent.required.filter(n => n !== row.name);
        } else if ("variants" in parent && row.index !== undefined) {
          parent.variants.splice(row.index, 1);
          for (let i = row.index; i < parent.variants.length; i++) {
            const prefix = row.parent!.key + ".variants.";
            move(prefix + (i + 1), prefix + i);
          }
        }
      });
      focusRow(row.parent.key);
    });
}
function typeLabel(type: FieldType) {
  const scalar = { string: "字符串", number: "数值", boolean: "布尔", null: "空值", integer: "整数" };
  return Object.hasOwn(scalar, type) ? (zh.value ? scalar[type as keyof typeof scalar] : type) : t("contract.schemaKindValue." + type);
}
function nodeLabel(row: SchemaRow) {
  if (!row.parent) return zh.value ? "根节点" : "Root";
  if (row.index !== undefined) return t("contract.schemaVariant", { index: row.index + 1 });
  return row.parent.node.kind === "array" ? t("contract.arrayItems") : (zh.value ? "额外属性" : "Extra properties");
}
function modelLabel(node: SchemaNode) {
  return node.kind === "modelRef" ? props.models.find(m => m.id === node.modelId)?.name ?? node.modelId : "";
}
function summary(row: SchemaRow) {
  return [modelLabel(row.node), constraintSummary(row.node, zh.value)].filter(Boolean).join(" · ") || (zh.value ? "设置约束" : "Rules");
}
</script>

<template>
  <section class="schema-editor" data-testid="schema-editor" :class="{ zoom }" :aria-readonly="readOnly" @keydown.esc="zoom = false">
    <div class="toolbar">
      <template v-if="modelValue">
        <label class="search"><SearchOutlined /><input v-model="search" type="search" data-testid="schema-search" :placeholder="zh ? '查找字段' : 'Find field'" :aria-label="zh ? '查找字段' : 'Find field'" /></label>
        <button type="button" data-testid="schema-expand" @click="foldAll(false)">{{ zh ? '全部展开' : 'Expand all' }}</button>
        <button type="button" data-testid="schema-collapse" @click="foldAll(true)">{{ zh ? '全部收起' : 'Collapse all' }}</button>
      </template>
      <button v-else-if="!readOnly" type="button" data-testid="schema-add" @click="emit('update:modelValue', { kind: 'object', properties: {}, required: [], additionalProperties: false })">
        <PlusOutlined /> {{ t('contract.schemaAdd') }}
      </button>
      <span v-else>{{ zh ? '未定义结构' : 'No schema' }}</span>
      <template v-if="!readOnly && !panel">
        <button v-if="selected.size" type="button" data-testid="schema-batch" :disabled="hasDrafts" @click="panel = 'batch'">{{ zh ? '批量编辑' : 'Batch edit' }} ({{ selected.size }})</button>
        <button type="button" data-testid="schema-import" :disabled="hasDrafts" @click="panel = 'import'">{{ zh ? '导入结构' : 'Import schema' }}</button>
        <button v-if="exampleJson !== undefined" type="button" data-testid="schema-infer" :disabled="hasDrafts" @click="panel = 'infer'">{{ zh ? '从示例推断' : 'Infer from example' }}</button>
      </template>
      <span class="path" :title="path">{{ modelValue ? path : '' }}</span>
      <button v-if="modelValue && removable && !readOnly" type="button" data-testid="schema-remove" @click="remove(rows[0]!)">{{ zh ? '移除结构' : 'Remove schema' }}</button>
      <button v-if="modelValue" type="button" data-testid="schema-zoom" :aria-pressed="zoom" :aria-label="zoom ? (zh ? '还原' : 'Restore') : (zh ? '放大' : 'Enlarge')" @click="zoom = !zoom">
        <FullscreenExitOutlined v-if="zoom" /><FullscreenOutlined v-else />
      </button>
    </div>
    <div v-if="confirm" role="alert" class="notice" data-testid="schema-confirm-panel">
      <span>{{ confirm.row.path }} · {{ confirm.text }}</span>
      <button type="button" data-testid="schema-cancel" @click="confirm = undefined">{{ zh ? '取消' : 'Cancel' }}</button>
      <button type="button" class="danger" data-testid="schema-confirm" @click="confirmed">{{ confirm.label }}</button>
    </div>
    <div v-if="issues.length" role="alert" class="notice issues">
      <button v-for="issue in issues" :key="issue.key" type="button" data-testid="schema-issue" @click="reveal(issue.row, issue.key)">
        {{ issue.row.path }} · {{ issue.message }}
      </button>
    </div>
    <SchemaImportPreview v-if="panel === 'import' || panel === 'infer'" :existing="modelValue" :example="panel === 'infer' ? exampleJson : undefined"
      :models="models" :type-label="typeLabel" @adopt="adopt" @cancel="panel = undefined" />
    <SchemaBatchEditor v-else-if="panel === 'batch' && modelValue" :root="modelValue" :rows="rows.filter(row => selected.has(row.key))"
      :first-model-id="models[0]?.id" :type-label="typeLabel" @apply="adopt" @cancel="panel = undefined" />
    <div v-else-if="modelValue" class="workspace" :class="{ split: current }">
      <div ref="table" class="scroll" role="treegrid" :aria-label="t('contract.schema')" :aria-readonly="readOnly">
        <div role="row" class="line head">
          <span role="columnheader">{{ zh ? '字段名' : 'Field' }}</span>
          <span role="columnheader">{{ zh ? '类型' : 'Type' }}</span>
          <span role="columnheader">{{ t('contract.required') }}</span>
          <span role="columnheader">{{ zh ? '示例' : 'Example' }}</span>
          <span role="columnheader">{{ zh ? '约束与详情' : 'Rules & details' }}</span>
          <span role="columnheader">{{ zh ? '操作' : 'Actions' }}</span>
        </div>
        <p v-if="!visible.length">{{ zh ? '未找到字段' : 'No fields found' }}</p>
        <template v-for="(row, i) in visible" :key="row.key">
          <div role="row" class="line field" :class="{ active: row.key === active }" :data-scope="row.key" data-testid="schema-row" :data-path="row.path"
            :aria-level="row.depth + 1" :aria-expanded="row.expandable ? !folded.has(row.key) || !!search : undefined"
            @focusin="active = row.key" @click="active = row.key" @keydown="navigate($event, i)">
            <div role="gridcell" class="field-name" :style="{ paddingLeft: Math.min(6, row.depth) * 13 + 'px' }">
              <input v-if="row.name !== undefined && !readOnly" type="checkbox" data-testid="schema-select" :checked="selected.has(row.key)"
                :aria-label="(zh ? '选择 ' : 'Select ') + row.path" @change="toggle(selected, row.key)" />
              <button v-if="row.expandable" type="button" data-testid="schema-toggle" :aria-label="(folded.has(row.key) ? (zh ? '展开 ' : 'Expand ') : (zh ? '收起 ' : 'Collapse ')) + row.path"
                @click="search = ''; toggle(folded, row.key)">
                <RightOutlined v-if="folded.has(row.key) && !search" /><DownOutlined v-else />
              </button>
              <span v-else class="branch" />
              <input v-if="row.name !== undefined" data-testid="schema-name" :disabled="readOnly" :title="row.path" :aria-label="t('contract.propertyName') + ' ' + row.path"
                :value="raw[row.key + '.name']?.value ?? row.name" @change="rename(row, ($event.target as HTMLInputElement).value)"
                @keydown.enter.prevent="($event.target as HTMLInputElement).blur()" />
              <strong v-else :title="row.path">{{ nodeLabel(row) }}</strong>
            </div>
            <div role="gridcell">
              <select data-testid="schema-kind" :aria-label="t('contract.schemaKind') + ' ' + row.path" :disabled="readOnly" :value="fieldType(row.node)" @change="setType(row, $event.target as HTMLSelectElement)">
                <option v-for="type in fieldTypes" :key="type" :value="type" :disabled="type === 'modelRef' && !models.length">{{ typeLabel(type) }}</option>
              </select>
            </div>
            <div role="gridcell" class="check">
              <input v-if="row.name !== undefined && row.parent?.node.kind === 'object'" type="checkbox" data-testid="schema-required"
                :disabled="readOnly" :aria-label="t('contract.required') + ' ' + row.path" :checked="row.parent.node.required.includes(row.name)"
                @change="required(row, ($event.target as HTMLInputElement).checked)" />
              <span v-else>—</span>
            </div>
            <div role="gridcell">
              <input data-testid="schema-example" :disabled="readOnly" :aria-label="(zh ? '示例 ' : 'Example ') + row.path" placeholder="—"
                :value="raw[row.key + '.example']?.value ?? (row.node.kind === 'scalar' && row.node.type === 'string' && typeof row.node.examples?.[0] === 'string' ? row.node.examples[0] : JSON.stringify(row.node.examples?.[0])) ?? ''" @change="example(row, ($event.target as HTMLInputElement).value)" />
            </div>
            <div role="gridcell" class="rules">
              <button type="button" data-testid="schema-details" :title="summary(row)" :aria-label="(zh ? '字段详情 ' : 'Field details ') + row.path" @click="reveal(row)">{{ summary(row) }}</button>
              <a v-if="row.node.kind === 'modelRef' && viewModel" href="#project-assets" data-testid="schema-view-model"
                @click.prevent="viewModel(row.node.modelId, $event.currentTarget as HTMLElement)">{{ t('projectTools.viewModel') }}</a>
            </div>
            <div role="gridcell" class="actions">
              <template v-if="!readOnly">
                <button v-if="row.node.kind === 'object' || 'variants' in row.node" type="button" :data-testid="row.node.kind === 'object' ? 'schema-add-child' : 'schema-variant-add'"
                  :title="row.node.kind === 'object' ? t('contract.schemaAddProperty') : t('contract.schemaAddVariant')" :aria-label="(row.node.kind === 'object' ? t('contract.schemaAddProperty') : t('contract.schemaAddVariant')) + ' ' + row.path"
                  @click="startAdd(row)"><PlusOutlined /></button>
                <template v-if="row.name !== undefined || row.index !== undefined">
                  <button type="button" data-testid="schema-copy" :title="zh ? '复制' : 'Copy'" :aria-label="(zh ? '复制 ' : 'Copy ') + row.path" @click="copyField(row)"><CopyOutlined /></button>
                  <button type="button" class="danger" :data-testid="row.index === undefined ? 'schema-property-remove' : 'schema-variant-remove'"
                    :title="zh ? '删除' : 'Delete'" :aria-label="(zh ? '删除 ' : 'Delete ') + row.path" @click="remove(row)"><DeleteOutlined /></button>
                </template>
              </template>
            </div>
          </div>
          <div v-if="adding === row.key && !readOnly" class="notice">
            <input v-model="name" data-testid="schema-property-name" :placeholder="t('contract.propertyName')" :aria-label="t('contract.propertyName')" @keydown.enter.prevent="addProperty(row, true)" @keydown.esc.stop="adding = ''" />
            <button type="button" data-testid="schema-property-add" @click="addProperty(row)">{{ t('contract.schemaAddProperty') }}</button>
            <button type="button" @click="adding = ''">{{ zh ? '完成' : 'Done' }}</button>
            <span v-if="addError" role="alert">{{ addError }}</span>
          </div>
        </template>
      </div>
      <SchemaFieldDetails v-if="current" :key="current.key" :row="current" :drafts="raw" :models="models" :read-only="readOnly"
        @stage="(key, value, error) => stageDetail(current!, key, value, error)"
        @apply="apply(current!, $event)" @cancel="cancelDetails(current!)" @back="back(current!)" />
    </div>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.schema-editor { min-width: 0; max-width: 100%; display: grid; grid-template-columns: minmax(0,1fr); background: var(--bg); border: 1px solid var(--border); border-radius: var(--radius-md); font-size: 12px; }
.schema-editor.zoom { position: fixed; inset: 12px; z-index: 2000; box-shadow: 0 0 0 150vmax rgb(0 0 0 / .3); align-content: start; overflow: auto; }
.toolbar, .notice { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding: 4px 6px; }
.toolbar { position: sticky; top: 0; z-index: 2; background: var(--bg); }
.schema-editor button:not(.ant-btn) { min-height: 26px; padding: 2px 6px; white-space: nowrap; border-color: transparent; box-shadow: none; background: transparent; }
.schema-editor button:not(.ant-btn):hover:not(:disabled), .schema-editor button:not(.ant-btn):focus-visible { background: var(--accent-weak); color: var(--accent); }
.schema-editor button.danger:hover:not(:disabled), .schema-editor .notice button.danger, .schema-editor .issues button, .notice [role=alert] { color: var(--fail); }
.path, .field-name strong { font-family: var(--font-mono); color: var(--text-secondary); white-space: nowrap; text-overflow: ellipsis; overflow: hidden; }
.path { flex: 1 1 36px; min-width: 0; text-align: right; padding-inline: 4px; }
.notice { color: var(--text-secondary); background: var(--subtle); }
.notice > span { flex: 1; overflow-wrap: anywhere; }
.notice.issues { max-height: 72px; overflow: auto; }
.schema-editor .issues button:not(.ant-btn) { white-space: normal; overflow-wrap: anywhere; text-align: left; }
.search { display: flex; gap: 5px; align-items: center; padding-left: 6px; max-width: 140px; color: var(--text-muted); }
.workspace { min-width: 0; container-type: inline-size; display: flex; align-items: flex-start; }
.workspace.split > :last-child { width: min(42%, 380px); flex: none; }
.scroll { flex: 1; overflow: auto; min-width: 0; max-height: min(65vh, 640px); }
.zoom .scroll, .zoom .workspace > :last-child { max-height: calc(100vh - 112px); }
@container (max-width: 880px) {
  .workspace.split .scroll { display: none; }
  .workspace.split > :last-child { width: 100%; border: none; }
}
.line { display: grid; box-sizing: border-box; grid-template-columns: minmax(175px, 1.4fr) minmax(110px, .8fr) 60px minmax(85px, 1fr) minmax(100px, 1.2fr) 90px; align-items: center; min-width: 620px; border-top: 1px solid var(--border); }
.line > * { min-width: 0; }
.head { height: 28px; background: var(--subtle); color: var(--text-muted); font-size: 11px; font-weight: 600; position: sticky; top: 0; z-index: 1; white-space: nowrap; }
.head span { padding-left: 8px; }
.head span:nth-child(3), .head span:last-child { text-align: center; padding: 0; }
.field { height: 34px; background: var(--bg); }
.field:hover { background: var(--subtle); }
.field.active, .field:focus-within { background: var(--accent-weak); }
.field-name, .check, .rules, .actions { display: flex; min-width: 0; align-items: center; }
.check { justify-content: center; color: var(--text-muted); }
.actions { justify-content: flex-end; position: sticky; right: 0; background: inherit; }
.actions button { color: var(--text-muted); }
.schema-editor .field-name button { width: 22px; padding: 0; flex: none; }
.branch { width: 22px; flex: none; }
.field-name input:not([type=checkbox]) { font-family: var(--font-mono); }
.rules a { flex: none; color: var(--accent); }
.schema-editor .rules button:not(.ant-btn) { width: 100%; text-align: left; overflow: hidden; text-overflow: ellipsis; color: var(--accent); }
.schema-editor .field select, .schema-editor .field input:not([type=checkbox]), .schema-editor .search input { height: 26px; width: 100%; padding-block: 2px; padding-left: 5px; border-color: transparent; background-color: transparent; text-overflow: ellipsis; }
.schema-editor .field input:not([type=checkbox]):hover, .schema-editor .search input:hover, .schema-editor .field select:hover { border-color: var(--border); }
.schema-editor .field input:not([type=checkbox]):focus, .schema-editor .search input:focus, .schema-editor .field select:focus { border-color: var(--accent); background-color: var(--control-bg); }
</style>
