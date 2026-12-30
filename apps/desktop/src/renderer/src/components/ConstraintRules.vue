<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { compileRegex } from "@apitern/core/assert/regex";
import { numericBounds, type JsonValue, type SchemaNode } from "@apitern/core/schema";
import { bounds, cloneNode, type Bound } from "./schemaTree.js";
import { typeLabel } from "./fieldConstraints.js";

const props = defineProps<{ initial: SchemaNode; destructive: boolean; readOnly: boolean; removable: boolean }>();
const emit = defineEmits<{ apply: [node: SchemaNode | undefined]; cancel: [] }>();
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const base = cloneNode(props.initial);
const numeric = base.kind === "scalar" && (base.type === "integer" || base.type === "number");
const string = base.kind === "scalar" && base.type === "string";
const min = Math.max(base.minimum ?? -Infinity, base.exclusiveMinimum ?? -Infinity);
const max = Math.min(base.maximum ?? Infinity, base.exclusiveMaximum ?? Infinity);
const inclusiveMin = ref(min !== base.exclusiveMinimum);
const inclusiveMax = ref(max !== base.exclusiveMaximum);
const minimum = ref(Number.isFinite(min) ? String(min) : "");
const maximum = ref(Number.isFinite(max) ? String(max) : "");
const pattern = ref(base.pattern ?? "");
const unique = ref(base.uniqueItems ?? false);
const countKeys: Bound[] = string ? ["minLength", "maxLength"] : base.kind === "array" ? ["minItems", "maxItems"] : numeric ? ["multipleOf"] : [];
const counts = ref<Record<string,string>>(Object.fromEntries(countKeys.map(key => [key, String(base[key] ?? "")])));
const confirmed = ref(false);
type Entry = { type: "string" | "number" | "boolean" | "null" | "json"; text: string };
function entry(value: JsonValue | undefined): Entry {
  if (value === null) return { type: "null", text: "null" };
  if (typeof value === "object") return { type: "json", text: JSON.stringify(value) };
  if (typeof value === "number" || typeof value === "boolean") return { type: typeof value === "number" ? "number" : "boolean", text: String(value) };
  if (typeof value === "string") return { type: "string", text: value };
  return { type: numeric ? "number" : string ? "string" : base.kind === "scalar" && base.type === "boolean" ? "boolean" : "json", text: "" };
}
const enumeration = ref<Entry[]>(base.enum?.map(entry) ?? []);
const annotations = ref({ default: entry(base.default), example: entry(base.examples?.[0]) });
const emptyString = ref({ default: base.default === "", example: base.examples?.[0] === "" });
const annotationKeys = ["default", "example"] as const;
const kinds = ["string", "number", "boolean", "null", "json"] as const;
const parseNumber = (text: string) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
function parse(item: Entry): JsonValue {
  if (item.type === "null") return null;
  if (item.type === "string") return item.text;
  if (item.type === "number" && Number.isFinite(parseNumber(item.text))) return parseNumber(item.text);
  if (item.type === "boolean" && ["true", "false"].includes(item.text)) return item.text === "true";
  if (item.type === "json") return JSON.parse(item.text);
  throw new Error();
}
const evaluation = computed(() => {
  const node = cloneNode(base);
  const badNumber = zh.value ? "请检查数值范围与倍数" : "Check numeric bounds and multiple";
  const impossible = zh.value ? "上下界之间没有可用值" : "Bounds exclude all values";
  for (const key of countKeys) {
    const raw = counts.value[key]!;
    if (!raw) { delete node[key]; continue; }
    const number = parseNumber(raw);
    if (!Number.isFinite(number) || (key === "multipleOf" ? number <= 0 : (!Number.isSafeInteger(number) || number < 0))) return { error: badNumber };
    node[key] = number;
  }
  if (numeric) {
    delete node.minimum; delete node.maximum;
    delete node.exclusiveMinimum; delete node.exclusiveMaximum;
    if (minimum.value) node[inclusiveMin.value ? "minimum" : "exclusiveMinimum"] = parseNumber(minimum.value);
    if (maximum.value) node[inclusiveMax.value ? "maximum" : "exclusiveMaximum"] = parseNumber(maximum.value);
    if ((minimum.value && !Number.isFinite(parseNumber(minimum.value))) || (maximum.value && !Number.isFinite(parseNumber(maximum.value)))) return { error: badNumber };
    const lo = node.minimum ?? node.exclusiveMinimum;
    const hi = node.maximum ?? node.exclusiveMaximum;
    if (lo !== undefined && hi !== undefined) {
      if (lo > hi || lo === hi && (!inclusiveMin.value || !inclusiveMax.value)) return { error: impossible };
      if (node.multipleOf || node.kind === "scalar" && node.type === "integer") {
        const valid = numericBounds(node);
        if (valid.minimum! > valid.maximum!) return { error: impossible };
      }
    }
    // Editing another rule must not drop an imported, less restrictive bound.
    if (minimum.value === String(min) && inclusiveMin.value === (min !== base.exclusiveMinimum)) {
      if (base.minimum !== undefined) node.minimum = base.minimum;
      if (base.exclusiveMinimum !== undefined) node.exclusiveMinimum = base.exclusiveMinimum;
    }
    if (maximum.value === String(max) && inclusiveMax.value === (max !== base.exclusiveMaximum)) {
      if (base.maximum !== undefined) node.maximum = base.maximum;
      if (base.exclusiveMaximum !== undefined) node.exclusiveMaximum = base.exclusiveMaximum;
    }
  } else if (string) {
    if ((node.minLength ?? 0) > (node.maxLength ?? Infinity)) return { error: impossible };
    if (pattern.value) {
      try { compileRegex(pattern.value); } catch { return { error: zh.value ? "正则模式无效或不受 RE2 支持" : "Invalid or unsupported RE2 pattern" }; }
      node.pattern = pattern.value;
    } else if (base.pattern) delete node.pattern;
  } else if (node.kind === "array") {
    if ((node.minItems ?? 0) > (node.maxItems ?? Infinity)) return { error: impossible };
    if (!!node.uniqueItems !== unique.value) node.uniqueItems = unique.value;
  }
  try {
    if (enumeration.value.length) node.enum = enumeration.value.map(parse);
    else if (base.enum?.length) delete node.enum;
    for (const key of annotationKeys) {
      const item = annotations.value[key];
      const present = item.text !== "" || item.type === "null" || (item.type === "string" && emptyString.value[key]);
      if (key === "default") {
        if (present) node.default = parse(item);
        else delete node.default;
      } else {
        const other = node.examples?.slice(1) ?? [];
        if (present) node.examples = [parse(item), ...other];
        else if (other.length) node.examples = other;
        else if (base.examples?.length) delete node.examples;
      }
    }
  } catch { return { error: zh.value ? "请检查枚举、默认值和示例的类型" : "Check enum, default and example types" }; }
  return { node };
});
</script>

<template>
  <section class="rules-editor" @keydown.esc.stop="emit('cancel')">
    <div class="rules-grid" v-if="numeric || countKeys.length">
      <template v-if="numeric">
        <div>
          <label>{{ zh ? '下界' : 'Minimum' }}<input v-model="minimum" inputmode="decimal" data-testid="rule-min" :disabled="readOnly" /></label>
          <label><input type="checkbox" v-model="inclusiveMin" data-testid="rule-min-inclusive" :disabled="readOnly" />{{ zh ? '包含下界' : 'Inclusive minimum' }}</label>
        </div>
        <div>
          <label>{{ zh ? '上界' : 'Maximum' }}<input v-model="maximum" inputmode="decimal" data-testid="rule-max" :disabled="readOnly" /></label>
          <label><input type="checkbox" v-model="inclusiveMax" data-testid="rule-max-inclusive" :disabled="readOnly" />{{ zh ? '包含上界' : 'Inclusive maximum' }}</label>
        </div>
      </template>
      <label v-for="key in countKeys" :key="key">{{ bounds[key][zh ? 0 : 1] }}
        <input v-model="counts[key]" inputmode="decimal" :data-testid="'rule-' + key" :disabled="readOnly" />
      </label>
      <label v-if="string">{{ zh ? '正则模式' : 'Pattern' }}<input v-model="pattern" data-testid="rule-pattern" :disabled="readOnly" /></label>
      <label v-if="base.kind === 'array'"><input type="checkbox" v-model="unique" data-testid="rule-uniqueItems" :disabled="readOnly" />{{ zh ? '元素不可重复' : 'Unique items' }}</label>
    </div>
    <div class="annotations">
      <div v-for="key in annotationKeys" :key="key" class="entry">
        <span>{{ key === 'default' ? (zh ? '默认值' : 'Default') : (zh ? '示例' : 'Example') }}</span>
        <select v-model="annotations[key].type" :disabled="readOnly" :aria-label="zh ? '值类型' : 'Value type'">
          <option v-for="type in kinds" :key="type" :value="type">{{ type === 'json' ? 'JSON' : typeLabel(type, zh) }}</option>
        </select>
        <input v-model="annotations[key].text" :aria-label="key === 'default' ? (zh ? '默认值' : 'Default') : (zh ? '示例' : 'Example')" :disabled="readOnly || annotations[key].type === 'null'" :data-testid="'rule-' + key" />
        <label v-if="annotations[key].type === 'string' && !annotations[key].text">
          <input type="checkbox" :disabled="readOnly" v-model="emptyString[key]" />{{ zh ? '空字符串' : 'Empty string' }}
        </label>
      </div>
    </div>
    <div class="enum">
      <span>{{ zh ? '枚举' : 'Enum' }}</span>
      <button v-if="!readOnly" type="button" data-testid="enum-add" @click="enumeration.push(entry(undefined))">{{ zh ? '＋ 添加枚举值' : '+ Add value' }}</button>
      <div v-for="(item, i) in enumeration" :key="i" class="entry">
        <select v-model="item.type" data-testid="enum-type" :disabled="readOnly" :aria-label="(zh ? '枚举类型 ' : 'Enum type ') + (i+1)">
          <option v-for="type in kinds" :key="type" :value="type">{{ type === 'json' ? 'JSON' : typeLabel(type, zh) }}</option>
        </select>
        <input v-model="item.text" data-testid="enum-value" :disabled="readOnly || item.type === 'null'" :aria-label="(zh ? '枚举值 ' : 'Enum value ') + (i+1)" />
        <button v-if="!readOnly" type="button" data-testid="enum-remove" @click="enumeration.splice(i,1)">{{ zh ? '移除' : 'Remove' }}</button>
      </div>
    </div>
    <label v-if="destructive"><input type="checkbox" v-model="confirmed" data-testid="rule-confirm" />{{ zh ? '确认移除不兼容的子结构和规则' : 'Discard incompatible children and rules' }}</label>
    <span role="alert" v-if="evaluation.error">{{ evaluation.error }}</span>
    <footer>
      <button v-if="removable && !readOnly" type="button" data-testid="rule-clear" @click="emit('apply', undefined)">{{ zh ? '清除约束' : 'Clear rules' }}</button>
      <button type="button" data-testid="rule-cancel" @click="emit('cancel')">{{ readOnly ? (zh ? '返回' : 'Back') : (zh ? '取消' : 'Cancel') }}</button>
      <button v-if="!readOnly" type="button" data-testid="rule-apply" :disabled="!!evaluation.error || (destructive && !confirmed)" @click="emit('apply', evaluation.node)">{{ zh ? '应用' : 'Apply' }}</button>
    </footer>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.rules-editor { display: grid; grid-template-columns: minmax(0,1fr); padding: 10px; gap: 8px; background: var(--subtle); }
.rules-grid, .annotations { display: grid; align-items: start; grid-template-columns: repeat(auto-fit, minmax(min(160px,100%),1fr)); gap: 8px; }
.annotations { grid-template-columns: repeat(auto-fit, minmax(min(245px,100%),1fr)); }
label { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
label input:not([type=checkbox]) { width: 100%; }
.entry, footer { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.entry input:not([type=checkbox]) { flex: 1 1 76px; }
.enum .entry { margin-top: 5px; }
footer { justify-content: flex-end; }
footer button:last-child { color: var(--accent); border-color: var(--accent-border); }
[role=alert] { color: var(--fail); }
</style>
