<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { inspectJsonFields, jsonChoices, replaceJsonField, type JsonField } from "./jsonFieldInputs.js";
import type { JsonValue } from "@apitern/core/schema";
import type { ModelAsset, RequestBody } from "@apitern/core/schema";

const props = defineProps<{ body: Extract<RequestBody, { content: string }>; models: ModelAsset[]; readOnly: boolean }>();
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const empty = computed(() => props.body.content.trim().length === 0);
const open = ref(false);
const query = ref("");
const selected = shallowRef<JsonField>();
const undo = shallowRef<{ after: string; before: string }>();
const report = computed<{ rows: JsonField[]; error?: string }>(() => {
  if (props.body.kind !== "json" || !props.body.schema || empty.value) return { rows: [] };
  try {
    return { rows: inspectJsonFields(props.body.content, props.body.schema, props.models, zh.value) };
  } catch (error) {
    if (error instanceof SyntaxError) return { rows: [], error: zh.value ? "JSON 语法错误，无法按字段校验" : "Invalid JSON. Field validation unavailable" };
    return { rows: [], error: error instanceof Error ? error.message : (zh.value ? "无法验证" : "Unable to validate") };
  }
});
const unavailable = computed(() => empty.value || !!report.value.error);
const issues = computed(() => report.value.rows.filter(row => row.invalid));
const visible = computed(() => report.value.rows.filter(row => row.path.toLocaleLowerCase().includes(query.value.toLocaleLowerCase())));
const choices = computed(() => selected.value ? jsonChoices(selected.value, props.models, zh.value) : []);
watch([() => props.body, () => props.body.schema], () => { open.value = false; undo.value = undefined; query.value = ""; });
watch([report, () => props.readOnly], () => { selected.value = undefined; });
watch(() => props.body.content, value => { if (undo.value?.after !== value) undo.value = undefined; });
function pick(value: JsonValue | undefined) {
  const row = selected.value;
  if (props.readOnly || !row || !report.value.rows.includes(row) || props.body.kind !== "json") return;
  const before = props.body.content;
  const after = replaceJsonField(before, row, value);
  if (after === before) return;
  undo.value = { before, after };
  props.body.content = after;
}
function restore() {
  if (props.readOnly || !undo.value || props.body.content !== undo.value.after) return;
  props.body.content = undo.value.before;
  undo.value = undefined;
}
</script>

<template>
  <section v-if="body.kind === 'json' && body.schema" class="json-values">
    <div class="bar">
      <button type="button" data-testid="json-values" :aria-expanded="open && !unavailable" :disabled="unavailable"
        :title="empty ? (zh ? '请先填写 JSON 请求体' : 'Enter a JSON body first') : undefined" @click="open = !open">
        {{ zh ? '字段与快捷值' : 'Fields & quick values' }}
      </button>
      <span v-if="report.error" role="status">{{ report.error }}</span>
      <span v-else-if="issues.length" role="status">{{ issues.length }} {{ zh ? '项不符合' : 'mismatches' }} · {{ issues[0]!.path }} {{ issues[0]!.message }}</span>
      <button v-if="undo && !readOnly" type="button" data-testid="json-undo" @click="restore">{{ zh ? '撤回填值' : 'Undo fill' }}</button>
    </div>
    <template v-if="open && !unavailable">
      <input v-model="query" type="search" :aria-label="zh ? '查找路径' : 'Find path'" :placeholder="zh ? '查找路径' : 'Find path'" @input="selected = undefined" />
      <div class="fields">
        <button v-for="row in visible.slice(0,200)" :key="row.path" type="button" data-testid="json-field" :data-path="row.path"
          :aria-pressed="selected === row" :class="{ invalid: row.invalid }" @click="selected = row">
          <strong>{{ row.path }}</strong><span>{{ row.title }}</span><span>{{ row.message }}</span>
        </button>
        <p v-if="visible.length > 200">{{ zh ? '显示前 200 项，请输入更完整的路径' : 'First 200 fields shown. Refine the path to see more.' }}</p>
      </div>
      <div v-if="selected && !readOnly" class="choices" @keydown.esc="selected = undefined">
        <strong>{{ selected.path }}</strong>
        <button type="button" v-for="(item, i) in choices" :key="i" :data-testid="'json-pick-' + item.key" @click="pick(item.value)">
          {{ item.label }} <code>{{ JSON.stringify(item.value) }}</code>
        </button>
        <span v-if="!choices.length">{{ zh ? '没有可直接填入的值' : 'No values can be filled directly' }}</span>
        <button type="button" @click="selected = undefined">{{ zh ? '取消' : 'Cancel' }}</button>
      </div>
    </template>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.json-values { min-width: 0; display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; font-size: 12px; }
.bar, .choices { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; overflow-wrap: anywhere; }
.fields, .choices { max-height: 230px; overflow: auto; }
.json-values button:not(.ant-btn) { padding: 4px 8px; min-height: 28px; overflow-wrap: anywhere; }
.fields button:not(.ant-btn) { display: grid; width: 100%; grid-template-columns: 1.25fr 1fr 1fr; gap: 8px; text-align: left; border: none; border-bottom: 1px solid var(--divider); border-radius: 0; }
.fields button.invalid:not(.ant-btn), .bar [role=status] { color: var(--fail); }
.fields button[aria-pressed=true]:not(.ant-btn) { background: var(--accent-weak); }
strong { font-family: var(--font-mono); }
.choices button { max-height: 64px; overflow: auto; }
</style>
