<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { StressPlan } from "@apitern/core";
import { StressPlanSchema, StressKeyFlowSchema } from "@apitern/core/schema";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import {
  actionLabel,
  copy,
  independent,
  keyActions,
  modeChange,
  phaseName,
  setLanes,
  type Lane,
} from "../execution/scenarioLoad.js";
import StressOverlay from "./StressOverlay.vue";
import StressKeyHint from "./StressKeyHint.vue";

const props = defineProps<{ plan: StressPlan; targets: StressChoice[]; disabled: boolean }>();
const emit = defineEmits<{ apply: [plan: StressPlan]; close: [] }>();
const { locale, t } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const source = independent(props.plan) ? copy(props.plan) : modeChange(props.plan, props.targets);
watch(
  () => props.plan,
  () => emit("close"),
  { deep: true },
);
const rows = source.scenarios as Lane[];
const primary = rows[0]!;
const single = rows.length === 1;
const variable = ref("orderId");
const count = ref(primary.schedule.termination.maxIterations ?? 10);
const selected = reactive({ publish: stressKey(primary.target), borrow: "", consume: "" });
const choose = (key: string) => props.targets.find((item) => stressKey(item.target) === key);
const locked = primary.target.kind === "workflow" && !!Object.keys(primary.target.inputs ?? {}).length;
const candidate = computed(() => {
  if (single && ((!selected.borrow && !selected.consume) || !choose(selected.publish))) return;
  const plan = copy(source);
  const lanes = plan.scenarios as Lane[];
  if (single) {
    if (selected.publish !== stressKey(primary.target)) {
      lanes[0]!.target = copy(choose(selected.publish)!.target);
    }
    if (!props.plan.scenarios) lanes[0]!.name = actionLabel("publish", en.value);
    for (const action of ["borrow", "consume"] as const) {
      if (!selected[action]) continue;
      const choice = choose(selected[action]);
      if (!choice) return;
      const name = phaseName(action, en.value, lanes);
      lanes.push({
        target: copy(choice.target),
        weight: 1,
        name,
        keyFlow: { phase: lanes.length + 1, action, variable: variable.value },
        schedule: {
          load: { kind: "constant-vus", vus: 1 },
          maxVus: 1,
          delayMs: 0,
          termination: { maxIterations: action === "consume" ? count.value : 10 },
        },
      });
    }
  }
  lanes[0]!.schedule.termination.maxIterations = count.value;
  lanes.forEach((row, i) => {
    row.keyFlow ??= { phase: i + 1, action: i ? "borrow" : "publish", variable: variable.value };
  });
  plan.warmupMs = 0;
  delete plan.dataAllocation;
  setLanes(plan, lanes);
  return plan;
});
const error = computed(() => {
  if (single && props.targets.length < 2)
    return en.value
      ? "Add another HTTP case or workflow before creating phases."
      : "请先新建另一个 HTTP 用例或工作流。";
  if (!StressKeyFlowSchema.shape.variable.safeParse(variable.value).success)
    return en.value ? "Use a valid variable name, such as orderId." : "请填写有效的变量名，例如 orderId。";
  if (!Number.isInteger(count.value) || count.value < 1 || count.value > 100000)
    return en.value ? "Create between 1 and 100,000 items." : "创建上限应为 1 到 100,000 的整数。";
  if (candidate.value && !StressPlanSchema.safeParse(candidate.value).success)
    return en.value
      ? "Use distinct targets and names. Total capacity cannot exceed 1,000 VU."
      : "请选择不同的目标和场景名，用户池总和不能超过 1,000 VU。";
  return "";
});
</script>
<template>
  <StressOverlay :title="en ? 'Set up phases' : '设置分阶段压测'" @close="emit('close')">
    <div class="setup">
      <template v-if="single">
        <label v-for="action in keyActions" :key="action">
          {{ actionLabel(action, en) }}
          <select
            v-model="selected[action]"
            :data-testid="'phase-target-' + action"
            :disabled="action === 'publish' && locked"
          >
            <option v-if="action !== 'publish'" value="">{{ en ? "Skip" : "跳过" }}</option>
            <option
              v-for="item in targets"
              :key="stressKey(item.target)"
              :value="stressKey(item.target)"
              :disabled="keyActions.some((other) => other !== action && selected[other] === stressKey(item.target))"
            >
              {{ item.label }}
            </option>
          </select>
        </label>
        <small v-if="locked">{{
          en
            ? "Clear the workflow inputs before changing the create target."
            : "如需更换创建工作流，请先在原计划中清空输入。"
        }}</small>
        <small v-if="!selected.borrow && !selected.consume">{{
          en ? "Choose at least one modify or delete target." : "修改和删除至少选择一项。"
        }}</small>
      </template>
      <template v-else>
        <p>
          {{
            en
              ? "The first scenario creates keys. The others modify them in order. Edit the last row to add deletion."
              : "首个场景创建 Key，其余场景依次修改。可在最后一行将操作改成删除。"
          }}
        </p>
        <p v-if="!independent(plan)">
          {{
            en
              ? "Weights reset. The first row keeps the shared load, other rows start at 1 VU."
              : "权重将重置，首行沿用原负载，其他行各从 1 VU 开始。"
          }}
        </p>
      </template>
      <label
        >{{ en ? "Creation limit" : "创建次数上限"
        }}<input type="number" v-model.number="count" min="1" max="100000" data-testid="phase-count"
      /></label>
      <label
        >{{ en ? "Key variable" : "Key 变量名" }}<input v-model="variable" maxlength="64" data-testid="phase-variable"
      /></label>
      <StressKeyHint
        :variable="variable"
        :workflow="
          single
            ? Object.values(selected).some((key) => choose(key)?.target.kind === 'workflow')
            : rows.some((row) => row.target.kind === 'workflow')
        "
      />
      <p v-if="plan.warmupMs || plan.dataPolicy || plan.dataAllocation" class="warn">
        {{ en ? "Switching disables warmup and resets data allocation." : "切换后将关闭预热并重置数据分配。" }}
      </p>
      <p v-if="error" role="alert">{{ error }}</p>
    </div>
    <template #actions>
      <button data-testid="stress-mode-cancel" @click="emit('close')">{{ t("common.cancel") }}</button>
      <button
        class="primary"
        data-testid="stress-mode-apply"
        :disabled="disabled || !candidate || !!error"
        @click="candidate && !error && emit('apply', candidate)"
      >
        {{ en ? "Apply" : "应用" }}
      </button>
    </template>
  </StressOverlay>
</template>
<style scoped>
@import "../styles/stress-scenes.css";
.setup {
  display: grid;
  gap: 12px;
  font-size: 14px;
  line-height: 1.5;
}
label {
  display: grid;
  align-items: center;
  grid-template-columns: 110px minmax(0, 1fr);
  gap: 8px;
}
p {
  margin: 0;
}
small {
  margin-left: 118px;
  color: var(--text-muted);
  font-size: 13px;
}
.setup :deep(.hint) {
  margin: -6px 0 0 118px;
}
.warn {
  background: var(--warn-weak);
  padding: 8px;
  border-radius: 6px;
}
</style>
