<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { createStressStore } from "../stores/stress.js";
import type { StressChoice } from "../execution/stressTargets.js";
import StressOverlay from "./StressOverlay.vue";
import StressReviewScope from "./StressReviewScope.vue";
import StressPreflight from "./StressPreflight.vue";
const props = defineProps<{
  stress: ReturnType<typeof createStressStore>;
  trial: boolean;
  targets?: StressChoice[];
  environment: string;
  blocked: boolean;
  workflows?: { id: string; name: string }[];
}>();
const emit = defineEmits<{ close: []; error: [e: unknown] }>();
const { locale, t } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const approved = ref(false);
const indices = ref(props.stress.plan!.scenarios?.map((_, i) => i) ?? [0]);
const result = computed(() => props.stress.preflight);
const submitting = ref(false);
const failed = ref(false);
function close() {
  props.stress.clearPreflight();
  emit("close");
}
async function check() {
  approved.value = false;
  failed.value = false;
  props.stress.clearPreflight();
  if (!indices.value.length) return;
  try {
    await props.stress.checkPlan(props.trial, [...indices.value]);
  } catch (e) {
    failed.value = true;
    emit("error", e);
  }
}
watch(indices, check, { immediate: true });
watch(
  [() => props.stress.plan, () => props.stress.planDraftKey, () => props.environment, () => props.stress.planName],
  close,
  { deep: true, flush: "sync" },
);
watch(result, () => {
  approved.value = false;
});
function start() {
  const r = result.value;
  if (!r?.ok || !approved.value || props.blocked || submitting.value || !indices.value.length) return;
  submitting.value = true;
  const pending = props.stress.startPlan(false, undefined, props.trial, [...indices.value], {
    revision: r.revision,
    origins: [...r.origins],
  });
  emit("close");
  void pending.catch((e) => emit("error", e));
}
</script>
<template>
  <StressOverlay :title="trial ? (en ? 'Trial' : '试跑') : en ? 'Run preview' : '运行预览'" @close="close">
    <div class="context">
      {{ stress.planName || t("stress.workbench.new") }}　/　{{ environment }}　/　{{ t("onlineExecution.local")
      }}<b v-if="result?.ok">✓ {{ en ? "Checked" : "预检通过" }}</b>
    </div>
    <StressReviewScope v-if="stress.plan" v-model="indices" :plan="stress.plan" :targets="targets" :trial="trial" />
    <template v-if="result?.ok">
      <p v-if="!trial">
        <strong>{{ en ? "Limits" : "全局限制" }}</strong> {{ en ? "Concurrent requests" : "并发请求" }} ≤
        {{ result.maxRequestConcurrency }}　
        {{
          result.maxRps == null
            ? t("stressPresentation.noRpsLimit")
            : (en ? "Rate ≤ " : "请求速率 ≤ ") + result.maxRps + " " + t("stressPresentation.rpsUnit")
        }}
      </p>
      <p>
        <strong>{{ en ? "Origins" : "请求目标" }}</strong
        >{{ result.origins.join(" · ") || "—" }}
      </p>
      <p v-if="result.dynamic">
        {{ en ? "Dynamic targets require runtime confirmation." : "动态目标将在执行时单独确认。" }}
      </p>
      <p v-if="trial && stress.plan?.gracefulStopMs === 0">{{ en ? "Trial drain timeout 30 s" : "试跑排空时间 30 秒" }}</p>
      <label
        ><input v-model="approved" type="checkbox" data-testid="stress-review-approve" />
        {{
          en
            ? "I confirm these targets and execution location"
            : "我确认本次" + (trial ? "试跑" : "压测") + "的目标与执行位置"
        }}</label
      >
    </template>
    <StressPreflight
      v-else-if="indices.length"
      check-only
      :disabled="blocked"
      :checking="stress.checking"
      :result="result"
      :trial="trial"
      :phased="!!stress.plan?.scenarios?.[0]?.keyFlow"
      :workflows="workflows"
      @check="check"
    />
    <p v-if="failed" role="alert">{{ en ? "Check failed. Retry." : "预检失败，请重试。" }}</p>
    <template #actions>
      <span>{{
        trial
          ? stress.plan?.scenarios?.[0]?.keyFlow ? (en ? "All phases" : "全部阶段") : en
            ? indices.length + " iterations"
            : "共 " + indices.length + " 次迭代"
          : stress.planDirty || !stress.savedPlanId
            ? en
              ? "Run draft without saving"
              : "本次使用草稿，不保存"
            : t("localStressDraft.saved")
      }}</span>
      <button @click="close">{{ en ? "Cancel" : "取消" }}</button>
      <button
        class="primary"
        data-testid="stress-review-submit"
        :disabled="blocked || !approved || !result?.ok || submitting"
        @click="start"
      >
        {{ trial ? (en ? "Start trial" : "开始试跑") : t("testAssets.startStress") }}
      </button>
    </template>
  </StressOverlay>
</template>
<style scoped>
@import "../styles/stress-scenes.css";
.context {
  display: flex;
  justify-content: space-between;
  color: var(--text-muted);
  gap: 10px;
}
.context b {
  color: var(--pass);
}
p {
  display: flex;
  gap: 18px;
  overflow-wrap: anywhere;
}
strong {
  flex: none;
}
label {
  display: flex;
  align-items: center;
  gap: 8px;
}
input[type="checkbox"] {
  width: 16px;
  height: 16px;
  min-height: 0;
  margin: 0;
  accent-color: var(--accent);
}
span {
  margin-right: auto;
  color: var(--text-muted);
}
</style>
