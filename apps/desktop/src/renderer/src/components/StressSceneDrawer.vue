<script setup lang="ts">
import { computed, ref } from "vue";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons-vue";
import { useI18n } from "vue-i18n";
import type { StressPlan, StressLoad, StressTarget, JsonValue } from "@apicc/core";
import { StressPlanSchema, JsonValueSchema } from "@apicc/core/schema";
import { stressKey, type StressChoice } from "../execution/stressTargets.js";
import { arrival, color, copy, duration, setLanes, targetName, type Lane } from "../execution/scenarioLoad.js";
import StressOverlay from "./StressOverlay.vue";
import StressTimeline from "./StressTimeline.vue";
import StressScheduleDuration from "./StressScheduleDuration.vue";
const props = defineProps<{ plan: StressPlan; row: Lane; index: number; targets: StressChoice[]; disabled: boolean }>();
const emit = defineEmits<{ close: []; apply: [row: Lane] }>();
const { locale, t } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const add = computed(() => props.index === props.plan.scenarios!.length);
const row = ref(copy(props.row));
const s = row.value.schedule;
const kinds = ["constant-vus", "constant-arrival", "stages"] as const;
const types = ["case", "workflow"] as const;
const available = computed(() =>
  props.targets.filter(
    (c) => !props.plan.scenarios?.some((r, i) => i !== props.index && stressKey(r.target) === stressKey(c.target)),
  ),
);
const inputs = ref(
  Object.entries(row.value.target.kind === "workflow" ? (row.value.target.inputs ?? {}) : {}).map(([key, val]) => ({
    key,
    value: JSON.stringify(val),
  })),
);
const args = computed(() => {
  const entries = new Map<string, JsonValue>();
  for (const entry of inputs.value) {
    if (!entry.key.trim() || entries.has(entry.key)) return;
    try {
      entries.set(entry.key, JsonValueSchema.parse(JSON.parse(entry.value)));
    } catch {
      return;
    }
  }
  return Object.fromEntries(entries);
});
function select(key?: string) {
  const choice = available.value.find((c) => stressKey(c.target) === key);
  if (!choice || inputs.value.length || props.disabled) return;
  if (row.value.name === targetName(row.value.target, props.targets).slice(0, 80))
    row.value.name = targetName(choice.target, props.targets).slice(0, 80);
  row.value.target = copy(choice.target);
}
const mode = ref(s.termination.maxIterations == null ? "time" : duration(s) == null ? "count" : "either");
const iterations = ref(s.termination.maxIterations ?? 10);
const time = ref(duration(s) ?? 60000);
const cached = new Map<StressLoad["kind"], StressLoad>();
function change(kind: StressLoad["kind"]) {
  if (s.load.kind === kind) return;
  cached.set(s.load.kind, s.load);
  if (kind !== "constant-vus" && mode.value === "count") mode.value = "either";
  s.load =
    cached.get(kind) ??
    (kind === "stages"
      ? { kind, executor: "vus", startTarget: 1, stages: [{ id: "stage-1", durationMs: time.value, target: s.maxVus }] }
      : kind === "constant-vus"
        ? { kind, vus: s.maxVus }
        : { kind, rate: 1 });
}
function addStage() {
  if (s.load.kind !== "stages" || s.load.stages.length >= 32) return;
  const stages = s.load.stages;
  let i = stages.length + 1;
  while (stages.some((st) => st.id === "stage-" + i)) i++;
  stages.push({ id: "stage-" + i, durationMs: 60000, target: stages.at(-1)?.target ?? 1 });
}
function requiredVus(load: StressLoad) {
  if (load.kind === "constant-vus") return load.vus;
  if (load.kind === "stages" && load.executor === "vus")
    return Math.max(load.startTarget, ...load.stages.map((a) => a.target));
}
const explicitPool = s.maxVus > (requiredVus(s.load) ?? Infinity);
const schedule = computed(() => {
  const load = s.load;
  const required = requiredVus(load);
  const maxVus = required == null || explicitPool ? s.maxVus : required;
  return {
    load,
    maxVus,
    delayMs: s.delayMs,
    termination: {
      ...(load.kind !== "stages" && mode.value !== "count" ? { durationMs: time.value } : {}),
      ...(mode.value !== "time" ? { maxIterations: iterations.value } : {}),
    },
  };
});
const target = computed<StressTarget>(() =>
  row.value.target.kind === "workflow" && (inputs.value.length || row.value.target.inputs)
    ? { ...row.value.target, inputs: args.value }
    : row.value.target,
);
const candidate = computed<Lane>(() => ({ ...row.value, target: target.value, schedule: schedule.value }));
const problem = computed(() => {
  const name = row.value.name;
  if (!name.trim() || name.trim() !== name || props.plan.scenarios!.some((r, i) => i !== props.index && r.name === name))
    return en.value ? "Enter a unique name with no outer spaces." : "请填写不重复的名称，首尾不能有空格。";
  if (!available.value.some((c) => stressKey(c.target) === stressKey(target.value))) return t("testAssets.targetMissing");
  if (!args.value) return t("stress.workbench.invalidInputs");
  const plan = copy(props.plan),
    rows = plan.scenarios as Lane[];
  rows[props.index] = candidate.value;
  setLanes(plan, rows);
  if (plan.maxVus > 1000) return en.value ? "Total user capacity exceeds 1,000 VU." : "场景用户池总和超过 1,000 VU。";
  const result = StressPlanSchema.safeParse(plan);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    if (issue.path[0] === "dataAllocation")
      return en.value ? "Disable data allocation before removing the last case." : "请先关闭数据分配，再移除最后一个用例。";
    if (issue.path[0] === "stopPolicy") return t("stressProtection.dropOnly");
    return en.value
      ? "Check positive load, user capacity, duration and iterations (maximum seven days)."
      : "请检查负载、用户池、时长和次数。负载须为正，含延迟的时长不能超过 7 天。";
  }
  return "";
});
const unit = computed(() => (arrival(s.load) ? (en.value ? "iter/s" : "次迭代/秒") : "VU"));
</script>
<template>
  <StressOverlay
    drawer
    :title="add ? (en ? 'Add scenario' : '添加场景') : en ? 'Edit scenario' : '编辑场景'"
    @close="emit('close')"
  >
    <div class="scene-fields">
      <label
        >{{ en ? "Scenario" : "场景名称"
        }}<span class="name"
          ><i :style="{ background: color(index) }"></i
          ><input v-model="row.name" maxlength="80" data-testid="scene-name" /></span
      ></label>
      <div class="line">
        {{ en ? "Target type" : "目标类型" }}
        <div class="switcher">
          <button
            v-for="kind in types"
            :data-testid="'scene-type-' + kind"
            :key="kind"
            :aria-pressed="kind === row.target.kind"
            :disabled="!!inputs.length || !available.some((c) => c.target.kind === kind)"
            @click="kind !== row.target.kind && select(stressKey(available.find((c) => c.target.kind === kind)!.target))"
          >
            {{ kind === "case" ? (en ? "Case" : "用例") : en ? "Workflow" : "工作流" }}
          </button>
        </div>
      </div>
      <label
        >{{ en ? "Target" : "执行目标"
        }}<select
          :value="stressKey(row.target)"
          data-testid="scene-target"
          :disabled="!!inputs.length"
          @change="select(($event.target as HTMLSelectElement).value)"
        >
          <option
            v-for="c in available.filter((c) => c.target.kind === row.target.kind)"
            :key="stressKey(c.target)"
            :value="stressKey(c.target)"
          >
            {{ targetName(c.target, targets) }}
          </option>
        </select></label
      >
      <details v-if="row.target.kind === 'workflow'" :open="!!inputs.length">
        <summary>{{ t("stress.workbench.targetInputs") }} · {{ inputs.length }}</summary>
        <div v-for="(entry, i) in inputs" :key="i" class="pair">
          <input v-model="entry.key" :aria-label="t('stress.workbench.key')" :placeholder="t('stress.workbench.key')" />
          <input v-model="entry.value" :aria-label="t('stress.workbench.value')" placeholder="JSON" />
          <button :aria-label="t('common.delete')" @click="inputs.splice(i, 1)"><DeleteOutlined /></button>
        </div>
        <button @click="inputs.push({ key: '', value: '&quot;&quot;' })">＋ {{ t("stress.workbench.addInput") }}</button>
        <p v-if="inputs.length">{{ en ? "Clear inputs before changing target." : "更换目标前请先清空输入。" }}</p>
      </details>
      <h3>{{ en ? "Load configuration" : "负载配置" }}</h3>
      <div class="line">
        {{ en ? "Model" : "负载模型" }}
        <div class="switcher">
          <button
            v-for="(k, i) in kinds"
            :key="k"
            :data-testid="'scene-' + k"
            :aria-pressed="s.load.kind === k"
            @click="change(k)"
          >
            {{ (en ? ["Fixed VU", "Arrival rate", "Stages"] : ["固定 VU", "恒定到达率", "多阶段"])[i] }}
          </button>
        </div>
      </div>
      <div class="pair">
        <label
          >{{ en ? "Delay" : "启动延迟"
          }}<StressScheduleDuration v-model="s.delayMs" zero :label="en ? 'Delay' : '启动延迟'" test-id="scene-delay"
        /></label>
        <label v-if="s.load.kind === 'constant-vus'"
          >{{ en ? "Users" : "虚拟用户数"
          }}<input v-model.number="s.load.vus" type="number" min="1" max="1000" data-testid="scene-vus"
        /></label>
        <label v-else-if="s.load.kind === 'constant-arrival'"
          >{{ unit }}<input v-model.number="s.load.rate" step="any" min="0" type="number" data-testid="scene-rate"
        /></label>
        <label v-else
          >{{ en ? "Initial" : "初始负载"
          }}<input v-model.number="s.load.startTarget" type="number" min="0" data-testid="scene-initial"
        /></label>
      </div>
      <div class="pair">
        <label v-if="s.load.kind === 'stages'"
          >{{ en ? "Unit" : "负载单位"
          }}<select v-model="s.load.executor">
            <option value="vus">VU</option>
            <option value="arrival">{{ en ? "iter/s" : "次迭代/秒" }}</option>
          </select></label
        >
        <label v-if="arrival(s.load) || explicitPool"
          >{{ en ? "VU pool" : "用户池上限"
          }}<input v-model.number="s.maxVus" type="number" min="1" max="1000" data-testid="scene-pool"
        /></label>
        <label
          >{{ en ? "End by" : "结束条件"
          }}<select v-model="mode" data-testid="scene-end">
            <option value="time">{{ en ? "Duration" : "时长" }}</option>
            <option v-if="s.load.kind === 'constant-vus'" value="count">{{ en ? "Iterations" : "次数" }}</option>
            <option value="either">{{ en ? "First limit" : "先到为准" }}</option>
          </select></label
        >
      </div>
      <div v-if="s.load.kind !== 'stages' || mode !== 'time'" class="pair">
        <label v-if="mode !== 'count' && s.load.kind !== 'stages'"
          >{{ en ? "Duration" : "持续时间"
          }}<StressScheduleDuration v-model="time" :label="en ? 'Duration' : '持续时间'" test-id="scene-duration"
        /></label>
        <label v-if="mode !== 'time'"
          >{{ en ? "Iterations" : "迭代次数"
          }}<input v-model.number="iterations" type="number" min="1" data-testid="scene-count"
        /></label>
      </div>
      <template v-if="s.load.kind === 'stages'">
        <div class="stages">
          <div class="stage">
            <b>{{ en ? "Stage" : "阶段" }}</b
            ><b>{{ en ? "Duration" : "持续时间" }}</b
            ><b>{{ en ? "Target" : "目标" }} ({{ unit }})</b>
          </div>
          <div v-for="(stage, i) in s.load.stages" :key="stage.id" class="stage">
            <span>{{ en ? "Stage " : "阶段 " }}{{ i + 1 }}</span
            ><StressScheduleDuration v-model="stage.durationMs" :label="stage.id" :test-id="'scene-stage-time-' + i" />
            <input
              v-model.number="stage.target"
              :aria-label="stage.id + ' ' + unit"
              min="0"
              type="number"
              :data-testid="'scene-stage-target-' + i"
            />
            <button
              :aria-label="t('common.delete')"
              :disabled="s.load.stages.length === 1"
              @click="s.load.stages.splice(i, 1)"
            >
              <DeleteOutlined />
            </button>
          </div>
        </div>
        <button class="plus" data-testid="scene-add-stage" :disabled="s.load.stages.length >= 32" @click="addStage">
          <PlusOutlined /> {{ t("stress.workbench.addStage") }}
        </button>
      </template>
      <p v-if="problem" role="alert">{{ problem }}</p>
      <StressTimeline v-else :rows="[candidate]" :detail="index" />
    </div>
    <template #actions
      ><button data-testid="scene-cancel" @click="emit('close')">{{ t("common.cancel") }}</button>
      <button
        class="primary"
        data-testid="scene-apply"
        :disabled="disabled || !!problem"
        @click="!problem && emit('apply', copy(candidate))"
      >
        {{ en ? "Apply" : "应用" }}
      </button></template
    >
  </StressOverlay>
</template>
<style scoped>
@import "../styles/stress-scenes.css";
.scene-fields {
  display: grid;
  gap: 12px;
  font-size: 13px;
  min-width: 0;
  grid-template-columns: minmax(0, 1fr);
}
.line,
label {
  display: grid;
  grid-template-columns: 90px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
}
.pair {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
}
.pair > * {
  flex: 1 1 160px;
  min-width: 0;
}
.pair label {
  grid-template-columns: max-content minmax(70px, 1fr);
  gap: 9px;
}
.name {
  position: relative;
}
.name input {
  padding-left: 32px;
}
.name i {
  position: absolute;
  top: 10px;
  left: 11px;
  width: 11px;
  height: 11px;
  border-radius: 3px;
}
details {
  margin-left: 96px;
  color: var(--text-muted);
}
summary {
  cursor: pointer;
}
.pair button {
  flex: 0 0 auto;
}
h3,
.timeline {
  margin: 2px 0 0;
  border-top: 1px solid var(--divider);
  padding-top: 14px;
  font-size: 16px;
}
.stages {
  border-radius: 7px;
  overflow: hidden;
  border: 1px solid var(--border);
}
.stage {
  display: grid;
  grid-template-columns: 17% minmax(0, 1.15fr) minmax(0, 1fr) 30px;
  align-items: center;
  gap: 12px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--divider);
}
.stage:first-child {
  background: var(--subtle);
}
.stage:last-child {
  border: 0;
}
.stage button {
  border: none;
  color: var(--text-muted);
  padding: 0;
}
.plus {
  justify-self: start;
  color: var(--accent);
  border-color: var(--accent-border);
}
</style>
