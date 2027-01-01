<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { AiSuggestedCase } from "@apitern/core";
import type { AiStore } from "../../stores/ai.js";

const props = defineProps<{ ai: AiStore; row: AiSuggestedCase; hiddenKeys?: Set<string> }>();
const { locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
function choose(event: Event) {
  const index = Number((event.target as HTMLSelectElement).value);
  if (index === -1) delete props.ai.ruleSelections[props.row.id];
  else props.ai.ruleSelections[props.row.id] = { index, keepAssertions: false };
}
</script>
<template>
  <div class="choices">
    <label>{{ tr("草稿名称", "Draft name") }}
      <input v-model="row.name" :data-testid="'ai-case-name-' + row.id" maxlength="256" required />
    </label>
    <label>{{ tr("合并契约请求", "Merge a contract request") }}
      <select :data-testid="'ai-rule-' + row.id" :value="ai.ruleSelections[row.id]?.index ?? -1" @change="choose">
        <option value="-1">{{ tr("沿用接口请求", "Keep the API request") }}</option>
        <option v-for="item in ai.contractOptions" :key="item.index" :disabled="item.duplicate" :value="item.index">
          {{ item.matches.includes(row.id) ? tr("参数匹配 · ", "Parameter match · ") : "" }}{{ item.label }}
          {{ item.duplicate ? tr(" · 已覆盖", " · Covered") : "" }}
        </option>
      </select>
    </label>
    <template v-if="ai.ruleSelections[row.id]">
      <strong>{{ tr("请求覆盖", "Request override") }} · {{ ai.contractOptions[ai.ruleSelections[row.id]!.index]?.label }}</strong>
      <label><input v-model="ai.ruleSelections[row.id]!.disableAuth" type="checkbox" />
        {{ tr("组合鉴权缺失场景，移除请求鉴权并关闭继承。另设的请求头、Cookie 和脚本仍可能携带凭据。", "Test missing authentication by removing request auth and disabling inheritance. Headers, cookies and scripts can still carry credentials.") }}</label>
      <p>{{ tr("采用会把规则请求复制到新草稿。参数只替换被引用的变量。业务期望尚未验证，请核对详情中的断言。", "Adoption copies the rule request into the new draft. Only referenced variables use case parameters. Review the assertions below before applying unverified expectations.") }}</p>
      <label v-if="row.assertions.length"><input v-model="ai.ruleSelections[row.id]!.keepAssertions" type="checkbox" />
        {{ tr("已核对并保留建议断言", "I reviewed and want to keep the suggested assertions") }}</label>
    </template>
    <label v-for="(_, key) in row.parameters" :key="key">{{ key }}
      <span v-if="hiddenKeys?.has(key)">•••</span>
      <input v-else v-model="row.parameters[key]" :aria-label="key" autocomplete="off"/>
    </label>
  </div>
</template>
<style scoped>
.choices { display: grid; gap: .4rem; overflow-wrap: anywhere; min-width: 0; }
.choices label { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; }
.choices input:not([type=checkbox]), .choices select { flex: 1; min-width: 0; max-width: 100%; }
</style>
