<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from "vue";
import { EditOutlined, FileTextOutlined, ArrowLeftOutlined, DeleteOutlined, PlusOutlined, SettingOutlined, WarningOutlined } from "@ant-design/icons-vue";
import type { PlanLimits, StressDraft } from "../../../../shared/ai/plan.js";
import { convertedLoad, estimatedShares, reviewTraffic, type TrafficIssue } from "../../ai/planTraffic.js";
import { copy } from "../../execution/scenarioLoad.js";
import AiLoadCurve from "./AiLoadCurve.vue";

const props = defineProps<{
  draft: StressDraft; limits: PlanLimits; en: boolean; names: string[]; singleCall: boolean;
}>();
const emit = defineEmits<{ replace: [draft: StressDraft]; revise: []; pending: [pending: boolean] }>();
const tr = (zh: string, en: string) => props.en ? en : zh;
const fmt = (n: number) => n.toLocaleString(props.en ? "en-US" : "zh-CN", { maximumSignificantDigits: 9 });
const review = computed(() => reviewTraffic(props.draft, props.limits));
const stats = computed(() => review.value.metrics);
const one = computed(() => props.draft.mode === "weighted");
const sharedName = computed(() => tr("共享负载", "Shared load"));
const weightSum = computed(() => props.draft.targets.reduce((sum, row) => sum + Number(row.weight), 0));
const shares = computed(() => stats.value && estimatedShares(stats.value.iterations, props.draft.targets));
const editing = ref<number>();
const schedule = computed(() => editing.value == null ? undefined : props.draft.schedules[editing.value]);
const confirmation = ref(false), showLimits = ref(false);
const previous = shallowRef<StressDraft>();
const root = ref<HTMLElement>();
const rateLimit = ref<HTMLInputElement>();
function showLane(i?: number, j?: number) {
  const orig = editing.value;
  editing.value = i;
  void nextTick(() => {
    const field = i == null ? root.value?.querySelector<HTMLElement>('[data-edit-lane="'+(orig ?? 0)+'"]')
      : root.value?.querySelector<HTMLElement>(j == null ? '[data-testid="ai-rate-start"]' : '[data-stage="'+j+'"]');
    field?.focus();
  });
}
function requestMode() {
  confirmation.value = !confirmation.value;
  emit("pending", confirmation.value);
}
function changeMode() {
  const next = previous.value ?? convertedLoad(props.draft);
  previous.value = copy(props.draft);
  editing.value = undefined;
  emit("replace", copy(next));
  requestMode();
}
function escape() {
  if (confirmation.value) { requestMode(); return true; }
  if (editing.value !== undefined) { showLane(); return true; }
  return false;
}
function showIssue() {
  const issue = review.value.issues[0];
  if (issue) locate(issue);
}
defineExpose({ escape, showIssue, hasIssue: () => !!review.value.issues.length });
function issueText(issue: TrafficIssue) {
  const name = issue.lane == null ? "" : (one.value && issue.field !== "weight" ? sharedName.value : props.names[issue.lane]) + " · ";
  const stage = issue.stage == null ? "" : tr("阶段 ", "Stage ") + (issue.stage + 1) + " · ";
  const unit = (zh: string, en: string) => fmt(issue.actual!) + " " + tr(zh, en) + " > " + fmt(issue.allowed!) + " " + tr(zh, en);
  const label = () => {
    switch (issue.field) {
      case "peak": return tr("各路迭代峰值之和超出请求上限", "Combined peaks exceed the request cap") + " · " + unit("次/秒","/s");
      case "maxRps": return tr("请求上限超出允许值", "Request cap exceeds the limit") + " · " + unit("次/秒", "req/s");
      case "maxVus": return tr("并发上限合计", "Total capacity") + " · " + unit("VU","VU");
      case "iterations": return tr("迭代上限合计", "Total iteration cap") + " · " + unit("次", "iterations");
      case "seconds": return tr("含延迟时长", "Duration including delay") + " · " + unit("秒", "s");
      case "empty": return tr("本路须至少安排一次迭代", "Schedule at least one iteration");
      case "invalid": return tr("请修正无效或空白的负载参数", "Correct invalid or empty load values");
      case "weight": return tr("权重为 1 至 100 的整数", "Use a whole weight from 1 to 100");
      case "delay": return tr("共享负载不支持启动延迟", "Shared load cannot have a delay");
      case "layout": return tr("调度数量或权重与场景不匹配", "Schedules or weights do not match the scenarios");
    }
  };
  return name + stage + label();
}
function locate(issue: TrafficIssue) {
  if (issue.field === "maxRps" || (issue.field === "invalid" && issue.lane == null)) return rateLimit.value?.focus();
  if (issue.field === "weight") {
    editing.value = undefined;
    void nextTick(() => root.value?.querySelector<HTMLInputElement>('[data-weight="'+issue.lane+'"]')?.focus());
    return;
  }
  const lane = issue.lane ?? props.draft.schedules.reduce((best, s, i, list) => {
    const size = (k: number) => issue.field === "maxVus" ? list[k]!.maxVus : issue.field === "iterations" ? list[k]!.iterations : stats.value?.lanes[k]?.peak ?? 0;
    return size(i) > size(best) ? i : best;
  }, 0);
  showLane(lane, issue.stage);
}
function addStage() {
  const s = schedule.value;
  if (!s || s.stages.length >= 8) return;
  s.stages.push({ seconds: 1, rate: s.stages.at(-1)?.rate ?? 0 });
  showLane(editing.value, s.stages.length - 1);
}
</script>
<template>
  <section class="ai-load" ref="root" data-testid="ai-load-review">
    <div class="plan-row">
      <div class="modes" :aria-label="tr('负载模式','Load mode')" role="group">
        <button v-for="(mode,i) in ['independent','weighted']" :key="mode" type="button" :aria-pressed="draft.mode===mode"
          :disabled="confirmation || (!stats && mode!==draft.mode)" :data-testid="'ai-load-'+mode" @click="draft.mode!==mode && requestMode()">
          {{ i ? tr('按权重分配','Weighted') : tr('独立负载','Independent') }}
        </button>
      </div>
      <button type="button" class="text-link" @click="emit('revise')"><EditOutlined/> {{ tr('编排范围','Scope') }}</button>
    </div>
    <section v-if="confirmation" class="plan-callout warn" role="alert" data-testid="ai-mode-confirm">
      <div>{{ previous ? tr('将恢复上次编辑的另一种模式，本页编辑会保留。','Restore the other mode and retain these edits.')
        : one ? tr('将按权重拆分速率、并发和迭代上限，每个场景独立调度。','Split rates and caps by weight into independent schedules.')
        : tr('将使用第一路调度，清除延迟并设为等权共享。','Share the first schedule, remove delays and use equal weights.') }}</div>
      <button type="button" class="text-link" @click="requestMode">{{ tr('取消','Cancel') }}</button>
      <button type="button" class="text-link" data-testid="ai-mode-switch" @click="changeMode">{{ tr('切换','Switch') }}</button>
    </section>
    <fieldset :disabled="confirmation">
      <AiLoadCurve v-if="stats" :metrics="stats" :names="one ? [sharedName] : names" :en="en"/>
      <div class="plan-row figures">
        <label>{{ tr('请求上限','Request cap') }}
          <input v-model.number="draft.maxRps" ref="rateLimit" data-testid="ai-load-max-rps" type="number" min="0" step="any" :max="limits.maxRps" />
          {{ tr('次/秒','req/s') }}
        </label>
        <template v-if="stats">
          <span>{{ tr('并发','Capacity') }} <b>{{ fmt(stats.vus) }} / {{ fmt(limits.maxVus) }}</b> VU</span>
          <span>{{ tr('时长','Duration') }} <b>{{ fmt(stats.seconds) }} / {{ fmt(limits.seconds) }}</b> {{ tr('秒','s') }}</span>
          <span>{{ tr('预计迭代','Estimated iterations') }} <b>{{ fmt(stats.iterations) }}</b>
            <small v-if="one && stats.lanes[0]?.capped">{{ tr('已达上限','Capped') }}</small></span>
        </template>
        <button type="button" class="text-link" @click="showLimits=!showLimits" :aria-expanded="showLimits"><SettingOutlined/> {{ tr('限制','Limits') }}</button>
      </div>
      <div class="plan-callout" v-if="showLimits">
        <div>{{ tr('本次允许','Allowed') }} · {{ fmt(limits.maxRps) }} {{ tr('请求/秒','req/s') }} · {{ fmt(limits.maxVus) }} VU · {{ fmt(limits.seconds) }} {{ tr('秒','s') }} · {{ fmt(limits.iterations) }} {{ tr('次迭代','iterations') }}</div>
        <div v-if="stats">{{ tr('峰值之和','Sum of peaks') }} {{ fmt(stats.conservativePeak) }} · {{ tr('同一时刻峰值','Simultaneous peak') }} {{ fmt(stats.concurrentPeak) }} {{ tr('次迭代/秒','iter/s') }} · {{ tr('迭代上限合计','Total cap') }} {{ fmt(stats.cap) }}</div>
      </div>
      <template v-if="schedule && editing != null">
        <div class="plan-row">
          <h4>{{ one ? sharedName : names[editing] }}</h4>
          <button type="button" class="text-link" data-testid="ai-load-back" @click="showLane()"><ArrowLeftOutlined/> {{ tr('场景列表','Scenarios') }}</button>
        </div>
        <div class="plan-inputs">
          <label>{{ tr('初始速率 · 次迭代/秒','Initial rate · iter/s') }}<input v-model.number="schedule.startRate" data-testid="ai-rate-start" type="number" min="0" step="any"/></label>
          <label>{{ tr('并发上限 · VU','Capacity · VU') }}<input v-model.number="schedule.maxVus" data-testid="ai-schedule-vus" type="number" min="1"/></label>
          <label>{{ tr('迭代上限 · 次','Iteration cap') }}<input v-model.number="schedule.iterations" data-testid="ai-schedule-iterations" type="number" min="1"/></label>
          <label v-if="!one">{{ tr('延迟启动 · 秒','Start delay · s') }}<input v-model.number="schedule.delaySeconds" data-testid="ai-schedule-delay" type="number" min="0"/></label>
        </div>
        <div class="plan-table">
          <table>
            <thead><tr><th>{{ tr('阶段','Stage') }}</th><th>{{ tr('时长（秒）','Duration (s)') }}</th>
              <th>{{ tr('终点速率（迭代/秒）','End rate (iter/s)') }}</th><th>{{ tr('趋势','Rate') }}</th><th>{{ tr('操作','Action') }}</th></tr></thead>
            <tbody>
              <tr v-for="(s,i) in schedule.stages" :key="i">
                <th>{{ tr('阶段','Stage') }} {{ i+1 }}</th>
                <td><input type="number" :data-stage="i" v-model.number="s.seconds" min="1" :aria-label="tr('阶段时长','Stage duration')+' '+(i+1)"/></td>
                <td><input type="number" :data-rate="i" v-model.number="s.rate" min="0" step="any" :aria-label="tr('终点速率','End rate')+' '+(i+1)"/></td>
                <td>{{ (i ? schedule.stages[i-1]?.rate : schedule.startRate) ?? '—' }} → {{ s.rate }}</td>
                <td><button type="button" :aria-label="tr('移除阶段','Remove stage')+' '+(i+1)" class="text-link"
                  :disabled="schedule.stages.length===1" @click="schedule.stages.splice(i,1)"><DeleteOutlined/></button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <button class="text-link" type="button" data-testid="ai-stage-add" :disabled="schedule.stages.length>=8" @click="addStage"><PlusOutlined/> {{ tr('添加阶段','Add stage') }}</button>
      </template>
      <template v-else>
        <div class="plan-row">
          <h4>{{ one ? tr('流量分配','Traffic split') : tr('场景负载','Scenario load') }}</h4>
          <button v-if="one" type="button" class="text-link" data-edit-lane="0" @click="showLane(0)"><EditOutlined/> {{ tr('编辑共享负载','Edit shared load') }}</button>
          <small v-else-if="stats">{{ tr('同一时刻峰值','Simultaneous peak') }} {{ fmt(stats.concurrentPeak) }} · {{ tr('预检峰值之和','Sum of peaks') }} {{ fmt(stats.conservativePeak) }} {{ tr('次迭代/秒','iter/s') }}</small>
        </div>
        <div class="plan-table">
          <table v-if="one">
            <thead><tr><th>{{ tr('目标场景','Scenario') }}</th><th>{{ tr('权重','Weight') }}</th><th>{{ tr('占比','Share') }}</th><th>{{ tr('预计迭代','Estimated iterations') }}</th></tr></thead>
            <tbody>
              <tr v-for="(row,i) in draft.targets" :key="i">
                <th>{{ names[i] }}</th>
                <td><input type="number" :aria-label="names[i]+' '+tr('权重','weight')" min="1" max="100" :data-weight="i" v-model.number="row.weight" /></td>
                <td>{{ stats ? Number((100 * row.weight / weightSum).toFixed(2)) + '%' : '—' }}</td>
                <td>{{ shares ? '≈ '+fmt(shares[i]!) : '—' }}</td>
              </tr>
            </tbody>
          </table>
          <table v-else>
            <thead><tr><th>{{ tr('场景','Scenario') }}</th><th>{{ tr('启动延迟','Delay') }}</th><th>{{ tr('迭代峰值','Peak') }}</th>
              <th>{{ tr('最大 VU','Max VUs') }}</th><th>{{ tr('预计迭代','Estimated iterations') }}</th><th>{{ tr('阶段','Stages') }}</th></tr></thead>
            <tbody>
              <tr v-for="(row,i) in draft.schedules" :key="i">
                <th>{{ names[i] }}</th><td>{{ row.delaySeconds }} {{ tr('秒','s') }}</td><td>{{ stats?.lanes[i] ? fmt(stats.lanes[i]!.peak) + ' / ' + tr('秒','s') : '—' }}</td>
                <td>{{ row.maxVus }} VU</td>
                <td>{{ stats?.lanes[i] ? fmt(stats.lanes[i]!.iterations) : '—' }} <small v-if="stats?.lanes[i]?.capped">{{ tr('已达上限','Capped') }}</small></td>
                <td><button type="button" class="text-link" :data-edit-lane="i" :aria-label="tr('编辑','Edit')+' '+names[i]" @click="showLane(i)"><EditOutlined/> {{ tr('编辑','Edit') }}</button></td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <div v-for="(issue,i) in review.issues" :key="i" class="plan-callout error" role="alert">
        <WarningOutlined/> {{ issueText(issue) }}
        <button v-if="!['layout','delay'].includes(issue.field)" class="text-link" type="button" @click="locate(issue)">{{ tr('调整','Adjust') }}</button>
      </div>
      <div v-if="stats && singleCall" class="plan-callout">
        <FileTextOutlined/> {{ tr('测量期预计请求','Estimated measured requests') }} <b>{{ fmt(stats.iterations) }}</b>
        <small>{{ tr('每次迭代只发 1 个请求，未计入重试。','One request per iteration, excluding retries.') }}</small>
      </div>
      <div v-else-if="stats" class="plan-callout warn">
        <WarningOutlined/> {{ tr('工作流分支或数据行会改变请求量，预计迭代不能换算为固定请求数。','Branches and data rows affect requests per iteration. The request count is unknown.') }}
      </div>
    </fieldset>
  </section>
</template>
<style scoped>
.ai-load,fieldset{display:flex;flex-direction:column;gap:14px;min-width:0}
fieldset{margin:0;border:0;padding:0}
.modes{display:inline-flex;align-items:center;padding:3px;background:var(--sunken);border-radius:8px}
.modes button {padding:6px 12px;color:var(--text-secondary);border:0;background:transparent;border-radius:6px;font:inherit;cursor:pointer}
.modes button[aria-pressed=true]{color:var(--accent);background:var(--raised);box-shadow:var(--shadow-xs);font-weight:600}
.figures{justify-content:start;gap:8px 20px;font-variant-numeric:tabular-nums}
.figures label{display:flex;gap:5px;align-items:center}
.figures button{margin-inline-start:auto}
.figures input{width:74px}
table input{width:100%;min-width:60px;max-width:145px}
</style>
