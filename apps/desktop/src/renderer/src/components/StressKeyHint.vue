<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { KeyFlow } from "../execution/scenarioLoad.js";
const props = defineProps<{ variable: string; action?: KeyFlow["action"]; workflow?: boolean }>();
const { locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const token = computed(() => "{{" + props.variable + "}}");
</script>
<template>
  <div class="hint">
    <span v-if="!action || action === 'publish'"
      >{{ en ? "Extract from create response " : "创建时从响应提取 " }}<b>{{ variable }}</b></span
    >
    <span v-if="!action"> · </span>
    <span v-if="action !== 'publish'"
      >{{ en ? "Modify/delete with " : "修改或删除时引用 " }}<b>{{ token }}</b></span
    >
    <details>
      <summary>{{ en ? "Key requirements" : "Key 配置要求" }}</summary>
      <div v-if="!action || action === 'publish'">
        {{
          en
            ? "Use a safe integer or up to 256 URL-safe characters (A–Z, a–z, 0–9, _ . ~ -). Exclude . and .."
            : "使用安全整数，或不超过 256 位的英文字母、数字及 _ . ~ - 组合，不能是单点或双点。 "
        }}
      </div>
      <div v-if="action !== 'publish'">
        {{ en ? "Reference the key in the path, query string or body." : "在路径、查询参数或请求体中引用变量。" }}
      </div>
      <div v-if="workflow">
        {{
          en
            ? "V2 workflows require one request without data-driven execution, retries or recovery. Create outputs must reference extracted variables. Assign the matching input to the same variable before modifying or deleting."
            : "V2 工作流仅用单请求，关闭数据驱动、重试和异常恢复。创建时将提取变量设为输出，修改或删除前把同名输入赋给同名变量。"
        }}
      </div>
    </details>
  </div>
</template>
<style scoped>
.hint {
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-muted);
  overflow-wrap: anywhere;
}
summary {
  cursor: pointer;
  color: var(--accent);
  width: fit-content;
}
b {
  color: var(--text);
  font-weight: 600;
}
</style>
