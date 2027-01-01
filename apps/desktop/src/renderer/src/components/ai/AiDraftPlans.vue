<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { Workflow, StressPlan } from "@apitern/core";
import { stressKey, type StressChoice } from "../../execution/stressTargets.js";
import { composeWorkflow, estimateIterations, weightedPlan } from "../../ai/draftPlans.js";
import { estimatedShares } from "../../ai/planTraffic.js";

const props = defineProps<{ workflow?: Workflow; plan?: StressPlan; targets: StressChoice[]; disabled: boolean }>();
const emit = defineEmits<{ workflow: [flow: Workflow]; stress: [plan: StressPlan] }>();
const { locale } = useI18n();
const tr = (zh: string, en: string) => locale.value === "zh-CN" ? zh : en;
const opened = ref(false);
const chosen = ref<string[]>([]);
const weights = ref<Record<string, number>>({});
const options = computed(() => new Map(props.targets.map(item => [stressKey(item.target), item])));
const restored = computed(() => props.plan?.scenarios?.map(row => stressKey(row.target)) ??
  (props.plan ? [stressKey(props.plan.target)] : []));
const title = computed(() => props.plan ? tr("按业务比例生成草稿", "Draft from traffic mix") : tr("组合接口", "Combine APIs"));
function open() {
  if (props.disabled) return;
  chosen.value = [...restored.value];
  weights.value = Object.fromEntries(props.targets.map(item => [stressKey(item.target),
    props.plan?.scenarios?.find(row => stressKey(row.target) === stressKey(item.target))?.weight ?? 1]));
  opened.value = true;
}
watch(() => [props.workflow, props.plan, props.targets, props.disabled], () => { opened.value = false; }, { deep: true });
const rows = computed(() => chosen.value.map(key => {
  const item = options.value.get(key);
  return item ? { ...item, key, weight: weights.value[key]! } : undefined;
}).filter(item => item !== undefined));
const sum = computed(() => rows.value.reduce((acc, item) => acc + Number(item.weight), 0));
const estimate = computed(() => props.plan ? estimateIterations(props.plan) : undefined);
const shares = computed(() => estimate.value === undefined ? [] : estimatedShares(estimate.value, rows.value));
const preview = computed(() => {
  if (!opened.value || props.disabled || rows.value.length !== chosen.value.length || rows.value.length < 2) return;
  try {
    if (props.workflow) return { workflow: composeWorkflow(props.workflow, rows.value) };
    if (props.plan) return { stress: weightedPlan(props.plan, rows.value) };
  } catch { return; }
});
function apply() {
  if (props.disabled || !preview.value) return;
  if (preview.value.stress) emit("stress", preview.value.stress);
  else if (preview.value.workflow) emit("workflow", preview.value.workflow);
  opened.value = false;
}
</script>
<template>
  <a-button v-if="targets.length > 1" size="small" data-testid="ai-plan-open" :disabled="disabled" @click="open">{{ title }}</a-button>
  <a-modal :open="opened" :title="title" :width="720" @cancel="opened = false">
    <p>{{ plan ? tr("按权重分配共享负载。保留当前目标和负载限制，至少选择两项。","Split the shared load by weight. Keep current targets and load limits. Select at least two.")
      : tr("按勾选顺序追加到唯一末尾。至少选两项，变量和提取关系需手动核对。","Append at the single end of the workflow in selection order. Pick at least two cases and review variables and extraction rules.") }}</p>
    <div class="targets">
      <div v-for="(item, i) in targets" :key="stressKey(item.target)" class="choice">
        <label><input v-model="chosen" type="checkbox" :data-testid="'ai-plan-target-' + i"
          :value="stressKey(item.target)" :disabled="disabled || restored.includes(stressKey(item.target))" /> {{ item.label }}</label>
        <label v-if="plan && chosen.includes(stressKey(item.target))">{{ tr("权重","Weight") }}
          <input v-model.number="weights[stressKey(item.target)]" :disabled="disabled" type="number" min="1" max="100" /></label>
      </div>
    </div>
    <h4>{{ tr("预览更改和流量","Review changes and traffic") }}</h4>
    <p v-if="workflow">{{ tr("节点","Nodes") }} {{ workflow.nodes.length }} → {{ workflow.nodes.length + rows.length }}
      · {{ tr("每次经过新增步骤，计划调用","Planned calls per pass through added steps") }} {{ rows.length }}</p>
    <p v-if="plan">{{ tr("场景","Scenarios") }} {{ restored.length }} → {{ rows.length }} · {{ plan.maxVus }} VU
      · {{ tr("测量期预计迭代","Estimated measured iterations") }} {{ estimate ?? tr("依赖实际响应时间", "Depends on response time") }}
      <span v-if="plan.termination.maxIterations"> · {{ tr("迭代上限","Iteration limit") }} {{ plan.termination.maxIterations }}</span></p>
    <ol><li v-for="(row,i) in rows" :key="row.key">{{ row.label }}
      <span v-if="plan && preview"> · {{ (100 * row.weight / sum).toFixed(1) }}%
        <span v-if="estimate !== undefined"> · ≈ {{ shares[i] }} {{ tr("次迭代","iterations") }}</span></span>
    </li></ol>
    <p v-if="!preview && rows.length >= 2" role="alert">{{ tr("请核对引用、权重、负载配置或工作流末尾。","Review target references, weights, load limits or the workflow end.") }}</p>
    <p>{{ tr("仅生成本地编辑草稿，未保存、未执行。实际请求数受数据行、重试和分支影响。保存后仍需核对执行位置、目标权限和脚本批准。",
      "Only an editor draft is created. Nothing is saved or executed. Data rows, retries and branches can change request counts. Review location, target permissions and script approval before running.") }}</p>
    <template #footer>
      <a-button data-testid="ai-plan-cancel" @click="opened = false">{{ tr("取消","Cancel") }}</a-button>
      <a-button type="primary" data-testid="ai-plan-apply" :disabled="!preview || disabled" @click="apply">{{ tr("应用到草稿","Apply to draft") }}</a-button>
    </template>
  </a-modal>
</template>
<style scoped>
.targets { max-height: 28vh; overflow: auto; }
.choice { display: flex; gap: .5rem; justify-content: space-between; padding-block: .35rem; flex-wrap: wrap; }
.choice input[type=number] { width: 5rem; }
.choice, li { overflow-wrap: anywhere; }
</style>
