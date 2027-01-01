<script setup lang="ts">
import { computed } from "vue";
import { FileTextOutlined, WarningOutlined } from "@ant-design/icons-vue";
import type { Workflow, StressPlan } from "@apitern/core";
import { stressScheduleDurationMs } from "@apitern/core/schema";
import { durationLabel, independent, rowsOf, type Schedule } from "../../execution/scenarioLoad.js";
import { iterationLimit } from "../../ai/planTraffic.js";
import type { CheckedStep } from "../../ai/planWorkflow.js";
import type { StressChoice } from "../../execution/stressTargets.js";

const props = defineProps<{
  plan?: StressPlan; next?: StressPlan; choices: StressChoice[];
  workflow?: Workflow; steps?: CheckedStep[]; omitCleanup: boolean;
  en: boolean; title: string; risky: boolean; estimate?: number; environmentName?: string;
}>();
const confirmed = defineModel<boolean>({ required: true });
const tr = (zh: string, en: string) => props.en ? en : zh;
const fmt = (n: number) => n.toLocaleString(props.en ? "en-US" : "zh-CN", { maximumSignificantDigits: 9 });
type TextRow = { name: string; note?: string; before: string; after: string };
const unchanged = computed(() => {
  const p = props.plan;
  if (!p) return [];
  const rows = [
    [tr("环境", "Environment"), props.environmentName ?? tr("无环境", "No environment")],
    [tr("连接", "Connections"), p.connectionMode === "pooled" ? tr("复用", "Pooled") : tr("新建", "Fresh")],
    [tr("暖机", "Warmup"), durationLabel(p.warmupMs, props.en)],
    [tr("排空", "Drain"), durationLabel(p.gracefulStopMs, props.en)],
  ];
  if (p.thinkTimeMs) rows.push([tr("思考时间", "Think time"), durationLabel(p.thinkTimeMs, props.en)]);
  if (p.pacingMs) rows.push([tr("迭代间隔", "Pacing"), durationLabel(p.pacingMs, props.en)]);
  if (p.maxRequestConcurrency) rows.push([tr("请求并发上限", "Request concurrency cap"), fmt(p.maxRequestConcurrency)]);
  if (p.dataAllocation) rows.push([tr("数据分配", "Data allocation"),
    [p.dataAllocation.mode === "global" ? tr("全局", "Global") : tr("每 VU", "Per VU"),
      p.dataAllocation.exhaustion === "stop" ? tr("耗尽停止", "Stop on exhaustion") : tr("循环", "Cycle")].join(" · ")]);
  if (p.lifecycle) {
    const names = [p.lifecycle.setup && tr("准备", "Setup"), p.lifecycle.vuSetup && tr("VU 准备", "VU setup"),
      p.lifecycle.vuTeardown && tr("VU 清理", "VU teardown"), p.lifecycle.teardown && tr("清理", "Teardown")].filter(Boolean);
    if (names.length) rows.push([tr("生命周期","Lifecycle"), names.join(" · ")]);
  }
  if (p.stopPolicy) rows.push([tr("停止条件", "Stop policy"), tr("连续窗口", "Windows") + " " + p.stopPolicy.consecutiveWindows + " × " + p.stopPolicy.windowSeconds + " s"]);
  const t = p.thresholds;
  if (t?.maxP95Ms != null) rows.push([tr("请求 P95", "Request P95"), "≤ " + fmt(t.maxP95Ms) + " ms"]);
  if (t?.maxErrorRate != null) rows.push([tr("失败率", "Failure rate"), "≤ " + fmt(t.maxErrorRate * 100) + "%"]);
  if (t?.maxAssertionFailureRate != null) rows.push([tr("断言失败率", "Assertion failure rate"), "≤ " + fmt(t.maxAssertionFailureRate * 100) + "%"]);
  if (t?.minRps != null) rows.push([tr("请求速率", "Request rate"), "≥ " + fmt(t.minRps) + " req/s"]);
  return rows;
});
function details(schedule: Pick<Schedule,"load" | "maxVus" | "termination"> & { delayMs?: number }) {
  const { load, termination, maxVus } = schedule;
  const unit = load.kind === "constant-vus" || (load.kind === "stages" && load.executor === "vus") ? "VU" : tr("次迭代/秒","iter/s");
  const target = load.kind === "stages" ? [load.startTarget, ...load.stages.map(s => s.target)].map(fmt).join(" → ")
    : fmt(load.kind === "constant-arrival" ? load.rate : load.vus);
  const cap = termination.maxIterations != null ? tr("最多 ","Cap ") + fmt(termination.maxIterations) + tr(" 次"," iterations") : "";
  const delay = schedule.delayMs == null ? "" : tr("延迟 ","Delay ") + durationLabel(schedule.delayMs, props.en);
  const time = load.kind === "stages" ? tr("阶段  ","Stages  ") + load.stages.map(s => durationLabel(s.durationMs, props.en)).join(" / ")
    : durationLabel(termination.durationMs, props.en);
  return [[delay, maxVus + " VU", cap].filter(Boolean).join(" · "), target + " " + unit, time].join("\n");
}
const diff = computed<TextRow[]>(() => {
  const rows: TextRow[] = [];
  const before = props.plan, after = props.next;
  if (before && after) {
    const both = (zh: string, en: string, label: (p: StressPlan) => string) =>
      rows.push({ name: tr(zh, en), before: label(before), after: label(after) });
    both("场景模式","Load mode", p => independent(p) ? tr("独立负载","Independent") : p.scenarios ? tr("权重分配","Weighted") : tr("单目标","Single target"));
    const existing = rowsOf(before, props.choices);
    const rowLabel = (row: typeof existing[number]) => row.schedule ? details(row.schedule) : tr("权重 ","Weight ") + row.weight;
    rowsOf(after).forEach((row,i) => {
      const prev = existing[i];
      const hasInputs = row.target.kind === "workflow" && !!Object.keys(row.target.inputs ?? {}).length;
      const note = [props.choices[i]?.label, hasInputs && tr("保留工作流输入","Workflow inputs retained")].filter(Boolean).join(" · ");
      rows.push({ name: row.name, note, before: prev ? rowLabel(prev) : tr("无","None"), after: rowLabel(row) });
    });
    if (!independent(before) || !independent(after)) both("共享负载","Shared schedule", p => independent(p) ? "—" : details(p));
    both("并发上限","Capacity", p => fmt(p.maxVus) + " VU");
    both("计划时长","Duration", p => durationLabel(stressScheduleDurationMs(p) ?? undefined, props.en));
    both("请求速率上限","Request cap", p => p.maxRps ? fmt(p.maxRps) + tr(" 次/秒"," req/s") : "—");
    both("迭代上限合计","Total iteration cap", p => {
      const n = iterationLimit(p);
      return n === undefined ? "—" : fmt(n) + tr(" 次"," iterations");
    });
    return rows;
  }
  const steps = props.steps?.filter(s => !s.retained && !(s.step.cleanup && props.omitCleanup)) ?? [];
  const name = (s: CheckedStep) => s.choice?.label ?? s.fact?.name ?? s.step.target;
  const binding = (ref: string) => {
    const step = props.steps?.find(s => s.step.target === ref);
    return step ? step.retained?.label || name(step) : ref;
  };
  const route = (s: CheckedStep) => [s.fact?.method, s.choice?.review?.path].filter(Boolean).join(" ");
  const original = props.workflow?.nodes.map((n, i) => n.label || tr("节点 ","Step ") + (i + 1)).join("、");
  const none = tr("无", "None");
  const append = (n: string, values: string[]) => rows.push({ name: n, before: none, after: values.join("\n") || none });
  rows.push({ name: tr("原有节点","Original nodes"), before: original || none, after: original ? tr("保留","Retained") : "—" });
  append(tr("新增请求","New requests"), steps.map(s => route(s) + " · " + name(s)));
  append(tr("变量传递","Bindings"), steps.filter(s => s.step.input).map(s =>
    binding(s.step.source) + " · " + s.step.output + " → " + name(s) + " · " + s.step.input));
  append(tr("分支条件","Conditions"), steps.filter(s => s.step.when !== "always").map(s =>
    s.step.output + (s.step.when === "exists" ? tr(" 存在"," exists") : " = " + s.step.equals) + " → " + name(s)));
  append(tr("清理","Cleanup"), steps.filter(s => s.step.cleanup).map(s => route(s)+" · "+name(s)+tr(" · 正常路径末尾执行"," · at the end of the normal path")));
  return rows;
});
</script>
<template>
  <section class="plan-changes" data-testid="ai-plan-changes">
    <div class="plan-row">
      <h3>{{ tr('确认变更','Confirm changes') }}</h3>
      <strong v-if="estimate!=null">{{ tr('预计迭代','Estimated iterations') }} {{ fmt(estimate) }}</strong>
      <small>{{ title }} · {{ tr('草稿','Draft') }}</small>
    </div>
    <div class="plan-table">
      <table>
        <thead><tr><th>{{ tr('变更项','Change') }}</th><th>{{ tr('当前','Current') }}</th><th>{{ tr('采用后','After adoption') }}</th></tr></thead>
        <tbody>
          <tr v-for="(row,i) in diff" :key="i">
            <th>{{ row.name }}<small v-if="row.note">{{ row.note }}</small></th><td>{{ row.before }}</td><td>{{ row.after }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <template v-if="risky">
      <div class="plan-callout warn">
        <WarningOutlined/> {{ tr('涉及写操作或清理。请求只在工作流运行到该步时发出，失败或取消后不保证清理。','Includes a write or cleanup request. A failed or cancelled run may not reach cleanup.') }}
      </div>
      <label><input v-model="confirmed" type="checkbox" data-testid="ai-plan-confirm-write" />
        {{ tr('确认加入上述写操作和正常路径上的清理步骤','Include the listed writes and normal-path cleanup steps') }}
      </label>
    </template>
    <details v-if="plan"><summary>{{ tr('保持不变','Unchanged') }}</summary>
      <dl><template v-for="[title,value] in unchanged" :key="title"><dt>{{ title }}</dt><dd>{{ value }}</dd></template></dl>
    </details>
    <div v-if="plan" class="plan-callout"><FileTextOutlined/>
      {{ tr('仅更新计划草稿，保留环境、阈值、生命周期和授权规则，不启动压测。','Only the draft changes. Environment, thresholds, lifecycle and authorization rules are retained. No traffic starts.') }}
    </div>
  </section>
</template>
<style scoped>
.plan-changes{display:grid;gap:14px;min-width:0}
h3{font-size:16px;margin:0}
th small{display:block;margin-top:2px}
summary{cursor:pointer;color:var(--accent)}
dl{display:grid;grid-template-columns:auto 1fr;gap:6px 20px;margin:8px 0 0}
dt{color:var(--text-secondary)}dd{margin:0}
th:first-child{width:22%}th:nth-child(2){width:33%}
td{white-space:pre-line;line-height:1.75}
td:last-child{color:var(--accent)}
label{display:flex;align-items:center;gap:6px}
</style>
