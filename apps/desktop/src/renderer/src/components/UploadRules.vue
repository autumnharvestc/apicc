<script setup lang="ts">
import { computed, reactive, watch } from "vue";
import { useI18n } from "vue-i18n";
import {
  BinaryUploadConstraintsSchema, UploadConstraintsSchema, uploadSampleLimits,
  type MultipartEntry, type RequestBody, type UploadConstraints,
} from "@apitern/core/schema";
import { useRuleDrafts, type RuleControls, type RuleEvents } from "./bodyRuleDrafts.js";

type Target = Extract<RequestBody, { kind: "binary" }> | Extract<MultipartEntry, { kind: "file" }>;
const props = defineProps<RuleControls & { target: Target; entries?: MultipartEntry[] }>();
const emit = defineEmits<RuleEvents>();
const { raw, scope, stage, clear } = useRuleDrafts(props, emit);
const { locale } = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const multiple = computed(() => props.target.kind === "file");
const targets = computed(() => {
  const target = props.target;
  if (target.kind !== "file" || !target.name || !props.entries) return [target];
  return props.entries.filter((row): row is Extract<MultipartEntry, { kind: "file" }> => row.kind === "file" && row.name === target.name);
});
const rules = computed<UploadConstraints>(() => props.target.upload ?? targets.value.find(row => row.upload)?.upload ?? {});
const units = { B: 1, KiB: 1024, MiB: 1048576 };
const sizes = ["minBytes", "maxBytes"] as const;
const counts = ["minFiles", "maxFiles"] as const;
const lists = ["mediaTypes", "extensions"] as const;
const fields = [...sizes, ...lists, ...counts];
type Size = (typeof sizes)[number];
type Key = keyof UploadConstraints;
const labels: Record<Key, [string, string]> = {
  minBytes: ["最小文件大小", "Minimum size"], maxBytes: ["最大文件大小", "Maximum size"],
  minFiles: ["最少文件数", "Minimum files"], maxFiles: ["最多文件数", "Maximum files"],
  mediaTypes: ["允许的媒体类型", "Allowed media types"], extensions: ["允许的扩展名", "Allowed extensions"],
};
const label = (key: Key) => labels[key][zh.value ? 0 : 1];
const prefix = computed(() => scope.value + ".upload");
const draft = (key: string) => raw.value[prefix.value + "." + key];
const selected = reactive({ minBytes: 1, maxBytes: 1 });
function preferred(value?: number) {
  return value && value % units.MiB === 0 ? units.MiB : value && value % units.KiB === 0 ? units.KiB : units.B;
}
watch([() => props.target, scope], () => {
  for (const key of sizes) selected[key] = Number(draft(key + "Unit")?.value ?? preferred(rules.value[key]));
}, { immediate: true });
function shown(key: Key): string {
  const value = rules.value[key];
  const unit = key === "minBytes" || key === "maxBytes" ? selected[key] : 1;
  return draft(key)?.value ?? (value === undefined ? "" : Array.isArray(value) ? value.join(", ") : String(value / unit));
}
const error = computed(() => fields.map(key => draft(key)?.error).find(Boolean));
function apply(key: Key, value: string) {
  if (props.readOnly) return;
  const next: UploadConstraints = {};
  let message = "";
  for (const field of fields) {
    if (!multiple.value && (field === "minFiles" || field === "maxFiles")) continue;
    const input = (field === key ? value : shown(field)).trim();
    if (!input) continue;
    if (field === "extensions" || field === "mediaTypes") {
      const values = input.split(/[,，\s]+/u).filter(Boolean).map(item => item.toLowerCase());
      next[field] = [...new Set(values.map(item => field === "extensions" && !item.startsWith(".") ? "." + item : item))];
    } else {
      const size = field === "minBytes" || field === "maxBytes";
      const number = Number(input) * (size ? selected[field] : 1);
      if (!/^\d+(?:\.\d+)?$/u.test(input) || !Number.isSafeInteger(number) || field === "maxFiles" && number === 0) {
        message = size ? (zh.value ? "大小应为非负整数字节" : "Use a whole, non-negative byte size")
          : (zh.value ? "文件数应为非负整数，最多文件数至少为 1" : "Use whole file counts with a maximum of at least one");
        break;
      }
      next[field] = number;
    }
  }
  if (!message && (next.minBytes ?? 0) > (next.maxBytes ?? Infinity)) message = zh.value ? "最小大小不能超过最大大小" : "Minimum size exceeds maximum size";
  if (!message && (next.minFiles ?? 0) > (next.maxFiles ?? Infinity)) message = zh.value ? "最少文件数不能超过最多文件数" : "Minimum count exceeds maximum count";
  const parsed = (multiple.value ? UploadConstraintsSchema : BinaryUploadConstraintsSchema).safeParse(next);
  if (!message && !parsed.success) {
    message = parsed.error.issues[0]?.path[0] === "mediaTypes" ? (zh.value ? "请填写具体的媒体类型，如 image/png" : "Use a concrete media type such as image/png")
      : (zh.value ? "请填写有效扩展名，如 .png" : "Use a valid extension such as .png");
  }
  if (message) {
    for (const field of fields) if (field === key || draft(field)) stage(prefix.value + "." + field, field === key ? value : shown(field), message);
    for (const size of sizes) stage(prefix.value + "." + size + "Unit", String(selected[size]), "");
    return;
  }
  clear(prefix.value);
  for (const target of targets.value) {
    if (Object.keys(next).length) target.upload = structuredClone(next);
    else delete target.upload;
  }
}
function changeUnit(key: Size, unit: number) {
  if (props.readOnly) return;
  const value = shown(key);
  selected[key] = unit;
  if (value !== "") apply(key, value);
}
</script>

<template>
  <section class="upload-rules">
    <strong>{{ zh ? '文件约束' : 'File rules' }}</strong>
    <div class="controls">
      <label v-for="key in sizes" :key="key">
        {{ label(key) }}
        <span class="size">
          <input :data-testid="'upload-' + key" inputmode="decimal" :value="shown(key)" :disabled="readOnly"
            :placeholder="zh ? '不限' : 'Any'" @input="apply(key, ($event.target as HTMLInputElement).value)" />
          <select :data-testid="'upload-' + key + '-unit'" :aria-label="label(key) + (zh ? '单位' : ' unit')" :disabled="readOnly"
            :value="selected[key]" @change="changeUnit(key, Number(($event.target as HTMLSelectElement).value))">
            <option v-for="(factor, unit) in units" :key="unit" :value="factor">{{ unit }}</option>
          </select>
        </span>
      </label>
      <template v-if="multiple">
        <label v-for="key in counts" :key="key">{{ label(key) }}
          <input :data-testid="'upload-' + key" inputmode="numeric" :value="shown(key)" :disabled="readOnly"
            :placeholder="zh ? '不限' : 'Any'" @input="apply(key, ($event.target as HTMLInputElement).value)" />
        </label>
      </template>
    </div>
    <div class="controls">
      <label v-for="key in lists" :key="key">{{ label(key) }}
        <input :data-testid="'upload-' + key" :value="shown(key)" :disabled="readOnly" :placeholder="key === 'mediaTypes' ? 'image/png, image/jpeg' : '.png, .jpg'"
          @change="apply(key, ($event.target as HTMLInputElement).value)" />
      </label>
    </div>
    <span v-if="error" role="alert">{{ error }}</span>
    <small v-if="multiple">{{ zh ? '同名分段共用约束，按启用的文件数计数。' : 'Same-name parts share rules. Only enabled files count.' }}</small>
    <small v-else>{{ zh ? '二进制正文不传文件名。扩展名用于核对所选文件，允许的类型不改变实际 Content-Type。' : 'Binary bodies send no filename. Check the extension locally. Allowed types leave Content-Type unchanged.' }}</small>
    <small>{{ zh ? '受控样例填充零字节，合计最多 1 MiB' : 'Zero-filled samples total at most 1 MiB' }}{{ multiple ? (zh ? '，最多 ' + uploadSampleLimits.count + ' 个' : ', up to ' + uploadSampleLimits.count + ' files') : '' }}{{ zh ? '。仍受宿主上传限制。' : '. Host upload limits still apply.' }}</small>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.upload-rules, .controls, label { display: grid; gap: 6px; min-width: 0; }
.controls { grid-template-columns: repeat(auto-fit,minmax(min(145px,100%),1fr)); }
.size { display: grid; grid-template-columns: minmax(0,1fr) auto; gap: 4px; }
input { width: 100%; }
small { font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
[role="alert"] { color: var(--fail); }
</style>
