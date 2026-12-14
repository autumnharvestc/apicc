<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { creationLimit, duration, type Scenario } from "../execution/scenarioLoad.js";

const props = defineProps<{ rows: Scenario[]; trial?: boolean; warningsOnly?: boolean }>();
const { locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
const limit = computed(() => creationLimit(props.rows));
const deletion = computed(() => props.rows.find((row) => row.keyFlow?.action === "consume")?.schedule);
const partial = computed(() => (deletion.value?.termination.maxIterations ?? Infinity) < limit.value);
</script>
<template>
  <div
    v-if="!warningsOnly || !deletion || partial || duration(deletion)"
    class="phase-scope"
    data-testid="stress-phase-scope"
  >
    <div v-if="trial">
      <b>{{ en ? "Full trial · 1 VU per scenario" : "完整链路试跑 · 每个场景 1 VU" }}</b>
      {{
        en
          ? "Each create and modify scenario runs at most once. Setup and cleanup still run if configured."
          : "每个创建和修改场景最多执行一次，保留已配置的准备和清理。"
      }}
    </div>
    <div v-else-if="!warningsOnly">
      {{
        en
          ? "Phases run in order. Scenarios in a phase may overlap. Each key is exclusive."
          : "按阶段依次执行，同阶段可并行，同一个 Key 同时只供一次迭代使用。"
      }}
    </div>
    <div v-if="!deletion" class="warn">
      {{
        en ? "No delete phase. Created data may need manual cleanup." : "未配置删除阶段，创建的数据可能需要手动清理。"
      }}
    </div>
    <div v-else-if="partial" class="warn" role="status">
      {{
        en
          ? "Delete limit " +
            deletion.termination.maxIterations +
            " is below the creation limit of " +
            limit +
            ". Data may remain."
          : "删除上限 " +
            deletion.termination.maxIterations +
            " 次，低于创建上限 " +
            limit +
            " 次，可能留下未清理的数据。"
      }}
    </div>
    <div v-else>
      <template v-if="!warningsOnly">{{
        en ? "Delete only available keys from this run, once each." : "仅删除本次运行中可用的 Key，每个最多一次。"
      }}</template>
      <span v-if="duration(deletion)" class="warn">{{
        en ? "The time limit may leave data behind." : "达到时长上限时可能仍有数据未清理。"
      }}</span>
    </div>
  </div>
</template>
<style scoped>
.phase-scope {
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1.6;
  margin-bottom: 10px;
}
b {
  color: var(--text);
  margin-right: 8px;
}
.warn {
  color: var(--fail);
  font-weight: 500;
}
</style>
