<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiRequest } from "@apitern/core";
import { parseRequestAddress } from "@apitern/core/request/address";
import { addressError, splitPath } from "../lib/requestAddress.js";

const props = defineProps<{ request: ApiRequest; disabled?: boolean }>();
const emit = defineEmits<{ "remove-query": [id: string] }>();
function replaceQuery() {
  if (props.disabled) return;
  const request = props.request;
  const previous = request.query;
  splitPath(request, "replace");
  if (previous === request.query) return;
  const retained = new Set(request.query.map(item => item.id));
  for (const item of previous) if (!retained.has(item.id)) emit("remove-query", item.id);
}
const {locale} = useI18n();
const zh = computed(() => locale.value.startsWith("zh"));
const parsed = computed(() => parseRequestAddress(props.request.path, props.request.protocol));
const canSplit = computed(() => parsed.value.ok && (parsed.value.hasQuery || !!parsed.value.baseUrl));
const messages = {
  baseUrl:["请检查基础 URL 和协议。","Check the base URL and protocol."],
  path:["请填写相对路径，检查转义字符。","Enter a relative path and check escapes."],
  queryInPath:["请将查询串移到查询参数。","Move the query string into query parameters."],
  dotSegment:["移除路径中独立的 . 或 .. 段。","Remove . or .. path segments."],
  fragment:["请移除 # 片段。","Remove the # fragment."],
  query:["请检查查询参数名和百分号编码。","Check query names and percent encoding."],
  template:["请补全变量的双花括号。","Complete the variable braces."],
};
const message = computed(() => {
  const parsedPath = parsed.value;
  const problem = addressError(props.request);
  if (!problem) return "";
  if (parsedPath.ok && parsedPath.baseUrl && parsedPath.baseUrl !== props.request.baseUrl)
    return zh.value ? "拆分后将替换基础 URL。" : "Splitting will replace the base URL.";
  return messages[parsedPath.ok ? problem : parsedPath.error][zh.value ? 0 : 1];
});
</script>
<template>
  <div v-if="message" class="address-issue" role="alert" data-testid="address-error">
    {{ message }}
    <template v-if="canSplit && !disabled">
      <button v-if="parsed.ok && parsed.hasQuery && request.query.length" type="button" data-testid="address-merge" @click="splitPath(request,'merge')">{{ zh ? "合并查询参数" : "Merge query" }}</button>
      <button type="button" data-testid="address-replace" @click="replaceQuery">{{ parsed.ok && parsed.hasQuery && request.query.length ? (zh ? "替换查询参数" : "Replace query") : (zh ? "拆分地址" : "Split URL") }}</button>
    </template>
  </div>
</template>
<style scoped>
.address-issue { display:flex;align-items:center;gap:10px;flex-wrap:wrap;color:var(--fail);font-size:12px; }
button { background:transparent;border:none;color:var(--accent);font:inherit;cursor:pointer; }
</style>
