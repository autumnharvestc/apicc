<script setup lang="ts">
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { ClockCircleOutlined, LineChartOutlined } from "@ant-design/icons-vue";
import type { StressReportV2 } from "@apitern/core";

/**
 * 压测趋势视图（front-rebuild 表现层重做）：真实观测的时间桶 → 可读坐标轴 / 网格 / 图例，
 * 悬停给出该桶的具体数值与所属阶段；缺失区间不连线、不补点（不伪造趋势）。
 * 空数据、单点与运行中各有明确状态说明，不让用户对着空图猜。
 */
const props = defineProps<{ timeline: StressReportV2["timeline"]; phases: StressReportV2["phases"]; running?: boolean }>();
const { t, te } = useI18n();
const code = (value: string) => te(`stressFinal.codes.${value}`) ? t(`stressFinal.codes.${value}`) : te(`stressPresentation.codes.${value}`) ? t(`stressPresentation.codes.${value}`) : value;
const buckets = computed(() => props.timeline.buckets.slice(0, 120));
const focused = ref("");
const extent = computed(() => Math.max(1, ...buckets.value.map(b => b.endOffsetMs)));
const plot = { left: 58, right: 752, top: 16, bottom: 116 };
const x = (ms: number) => plot.left + (plot.right - plot.left) * ms / extent.value;
const phases = computed(() => props.phases.slice(0, 69));
const formatTick = (value: number) => String(Math.round(value * 100) / 100);
const yFor = (value: number, max: number) => plot.bottom - (plot.bottom - plot.top) * value / max;
const tickValues = (max: number) => [max, max / 2, 0];
const sources = (b: StressReportV2["timeline"]["buckets"][number]) => b.sources.map(s => `${code(s.phase)}${s.stageId === null ? "" : ` / ${s.stageId}`}`).join(", ");
const charts = computed(() => (["rps", "p95", "peakActiveVus", "peakInFlightRequests"] as const).map(kind => {
  const values = buckets.value.map(b => kind === "rps"
    ? b.rps.availability === "available" ? b.rps.value : null
    : kind === "p95" ? b.latency.availability === "available" ? b.latency.value.p95 : null
    : b[kind] ?? null);
  const max = Math.max(1, ...values.filter((v): v is number => v !== null));
  const unit = kind === "rps" ? t("stressPresentation.rpsUnit") : kind === "p95" ? "ms" : kind === "peakActiveVus" ? "VU" : t("stressPresentation.requestUnit");
  const title = kind === "rps" ? t("stress.workbench.httpRps") : kind === "p95" ? t("stress.workbench.httpP95") : t("stressTrust." + kind);
  const segments: string[] = [];
  let path = "";
  buckets.value.forEach((b, index) => {
    const value = values[index];
    if (value === null || value === undefined) { if (path) segments.push(path); path = ""; return; }
    if (index > 0 && buckets.value[index - 1]!.endOffsetMs !== b.startOffsetMs) { if (path) segments.push(path); path = ""; }
    const px = x((b.startOffsetMs + b.endOffsetMs) / 2), py = yFor(value, max);
    path += `${path ? " L" : "M"}${px.toFixed(2)},${py.toFixed(2)}`;
  });
  if (path) segments.push(path);
  const points = buckets.value.flatMap((b, index) => {
    const value = values[index];
    return value === null || value === undefined ? [] : [{ x: x((b.startOffsetMs + b.endOffsetMs) / 2), y: yFor(value, max), value, start: b.startOffsetMs, end: b.endOffsetMs }];
  });
  const hits = buckets.value.map((b, index) => {
    const value = values[index];
    const text = value === null || value === undefined ? t("stress.workbench.notCollected") : `${formatTick(value)} ${unit}`;
    return { left: x(b.startOffsetMs), width: Math.max(2, x(b.endOffsetMs) - x(b.startOffsetMs)), label: `${formatTick(b.startOffsetMs)}–${formatTick(b.endOffsetMs)} ms · ${sources(b)} · ${text}` };
  });
  return { kind, title, max, unit, segments, points, hits };
}).filter(chart => chart.kind === "rps" || chart.kind === "p95" || chart.points.length > 0));
</script>

<template>
  <section class="trend" data-testid="stress-trend">
    <header class="trend-head">
      <h4>{{ t('stress.workbench.trend') }}</h4>
      <div class="trend-meta">
        <span class="meta-chip">{{ t('stress.workbench.bucketWidth') }} {{ timeline.bucketWidthMs }} ms</span>
        <span class="meta-chip">{{ t('stress.workbench.uncertainty') }} {{ timeline.uncertaintyMs }} ms</span>
        <span class="meta-chip" :class="timeline.aligned ? 'tone-ok' : 'tone-warn'">{{ t(timeline.aligned ? 'stress.workbench.aligned' : 'stress.workbench.unaligned') }}</span>
      </div>
    </header>
    <p v-if="!timeline.aligned" class="trend-note tone-warn">{{ t('stressPresentation.unknownClock') }}</p>
    <div v-if="running" class="trend-banner" data-testid="stress-trend-running">
      <ClockCircleOutlined class="trend-icon" />
      <div>
        <p class="banner-title">{{ t('stress.running') }}</p>
        <p class="banner-hint">{{ t('stress.workbench.progressOnly') }}</p>
      </div>
    </div>
    <div v-if="!buckets.length" class="trend-empty" data-testid="stress-trend-empty">
      <LineChartOutlined class="trend-icon" />
      <p>{{ t('stressPresentation.zeroBuckets') }}</p>
    </div>
    <p v-else-if="buckets.length === 1" class="trend-note">{{ t('stressPresentation.singleBucket') }}</p>
    <div class="chart-grid">
      <figure v-for="chart in charts" :key="chart.kind" class="chart" :data-chart="chart.kind">
        <figcaption>
          <span class="chart-title">{{ chart.title }}</span>
          <span class="legend-item"><i class="legend-swatch"></i><span class="legend-text">{{ chart.kind === 'rps' ? t('stressPresentation.metrics.rps') : chart.kind === 'p95' ? 'p95' : chart.unit }}</span></span>
        </figcaption>
        <svg viewBox="0 0 800 152" role="img" :aria-label="chart.title">
          <g class="grid-lines">
            <line v-for="tick in tickValues(chart.max)" :key="'grid' + tick" :x1="plot.left" :y1="yFor(tick, chart.max)" :x2="plot.right" :y2="yFor(tick, chart.max)" class="grid" />
          </g>
          <g class="axis-text">
            <text v-for="tick in tickValues(chart.max)" :key="'yl' + tick" :x="plot.left - 8" :y="yFor(tick, chart.max) + 4" text-anchor="end">{{ formatTick(tick) }}</text>
          </g>
          <path :d="`M${plot.left},${plot.top} V${plot.bottom} H${plot.right}`" class="axis" />
          <g v-for="(phase,index) in phases" :key="index">
            <line v-if="phase.startOffsetMs !== null" :x1="x(phase.startOffsetMs)" :y1="plot.top" :x2="x(phase.startOffsetMs)" :y2="plot.bottom" class="phase">
              <title>{{ code(phase.phase) }} / {{ phase.stageId ?? '—' }}</title>
            </line>
          </g>
          <g class="hit-areas">
            <rect v-for="(hit,index) in chart.hits" :key="'hit' + index" :x="hit.left" :y="plot.top" :width="hit.width" :height="plot.bottom - plot.top" class="hit"
              :data-ai-bucket="chart.kind==='rps'?index:undefined" :aria-label="hit.label" @focus="focused=hit.label" @blur="focused=''">
              <title>{{ hit.label }}</title>
            </rect>
          </g>
          <path v-for="(segment,index) in chart.segments" :key="index" :d="segment" class="series" />
          <circle v-for="(point,index) in chart.points" :key="index" :cx="point.x" :cy="point.y" r="2.5" class="point">
            <title>{{ formatTick(point.start) }}–{{ formatTick(point.end) }} ms · {{ formatTick(point.value) }} {{ chart.unit }}</title>
          </circle>
          <g class="axis-text">
            <text :x="plot.left" y="140" text-anchor="start">0 ms</text>
            <text :x="(plot.left + plot.right) / 2" y="140" text-anchor="middle">{{ formatTick(extent / 2) }} ms</text>
            <text :x="plot.right" y="140" text-anchor="end">{{ formatTick(extent) }} ms</text>
          </g>
        </svg>
      </figure>
    </div>
    <p v-if="focused" role="status" class="trend-note">{{ focused }}</p>
    <div class="phase-legend">
      <span v-for="(phase,index) in phases" :key="index" :data-ai-phase="index">{{ code(phase.phase) }} / {{ phase.stageId ?? '—' }}: {{ phase.startOffsetMs == null ? '—' : formatTick(phase.startOffsetMs) }}–{{ phase.endOffsetMs == null ? '—' : formatTick(phase.endOffsetMs) }} ms</span>
    </div>
    <details><summary>{{ t('stress.workbench.buckets') }} ({{ buckets.length }})</summary><div class="table-scroll"><table><thead><tr><th>ms</th><th>{{ t('stress.workbench.phase') }}</th><th>{{ t('stress.workbench.httpRps') }}</th><th>p95 ms</th><th>{{ t('stress.workbench.requestFailures') }}</th></tr></thead><tbody><tr v-for="b in buckets" :key="b.startOffsetMs"><td>{{ formatTick(b.startOffsetMs) }}–{{ formatTick(b.endOffsetMs) }}</td><td>{{ sources(b) }}</td><td>{{ b.rps.availability === 'available' ? b.rps.value.toFixed(2) : t('stress.workbench.notCollected') }}</td><td>{{ b.latency.availability === 'available' ? b.latency.value.p95.toFixed(2) : t('stress.workbench.notCollected') }}</td><td>{{ b.requests.failed }}</td></tr></tbody></table></div></details>
    <details><summary>{{ t('stress.workbench.phase') }}</summary><div class="table-scroll" tabindex="0" :aria-label="t('stress.workbench.phase')"><table><thead><tr><th>{{ t('stress.workbench.phase') }}</th><th>ms</th><th>{{ t('stress.workbench.httpRps') }}</th><th>{{ t('stressReportUi.eligibleRequests') }}</th><th>{{t('stressReportUi.failedRequests')}}</th><th>p95 ms</th></tr></thead><tbody><tr v-for="(phase,index) in phases" :key="index"><td>{{ code(phase.phase) }} / {{ phase.stageId ?? '—' }}</td><td>{{ phase.durationMs === null ? '—' : Number(phase.durationMs.toFixed(2)) }}</td><td>{{ phase.rps.availability === 'available' ? phase.rps.value.toFixed(2) : code(phase.rps.reason) }}</td><td>{{ phase.requests.eligibleCompleted }}</td><td>{{phase.requests.failed}}</td><td>{{ phase.latency.availability === 'available' ? phase.latency.value.p95.toFixed(2) : code(phase.latency.reason) }}</td></tr></tbody></table></div></details>
  </section>
</template>

<style scoped>
.trend {
  min-width: 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
}
.trend-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.trend-head h4 { margin: 0; font-size: 15px; font-weight: 600; color: var(--text); }
.trend-meta { display: flex; flex-wrap: wrap; gap: 6px; }
.meta-chip {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 8px; border-radius: var(--radius-full, 999px);
  background: var(--subtle); border: 1px solid var(--border);
  font-size: 11px; color: var(--text-muted); white-space: nowrap;
}
.meta-chip.tone-ok { background: var(--pass-weak); border-color: var(--pass-border); color: var(--pass); }
.meta-chip.tone-warn { background: var(--warn-weak); border-color: var(--warn-border); color: var(--warn); }
.trend-note { margin: 8px 0 0; font-size: 12px; color: var(--text-muted); }
.trend-note.tone-warn { color: var(--warn); }
.trend-banner, .trend-empty {
  display: flex; align-items: flex-start; gap: 10px;
  margin: 12px 0 0; padding: 12px 14px;
  border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--subtle);
}
.trend-banner { border-color: var(--info-border); background: var(--info-weak); }
.trend-empty { flex-direction: column; align-items: center; text-align: center; color: var(--text-muted); }
.trend-empty p { margin: 0; font-size: 12px; }
.trend-icon { flex: none; font-size: 18px; color: var(--text-subtle); }
.trend-banner .trend-icon { color: var(--info); }
.banner-title { margin: 0; font-size: 13px; font-weight: 600; color: var(--text); }
.banner-hint { margin: 2px 0 0; font-size: 12px; color: var(--text-muted); }
.chart-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-top: 12px; }
.chart { margin: 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-md, 8px); background: var(--bg); min-width: 0; }
figcaption { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.chart-title { font-size: 12px; font-weight: 600; color: var(--text); }
.legend-item { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--text-muted); }
.legend-swatch { width: 12px; height: 3px; border-radius: 2px; background: var(--accent); }
svg { width: 100%; max-height: 190px; display: block; overflow: visible; }
.axis { fill: none; stroke: var(--border-strong); stroke-width: 1; }
.grid { stroke: var(--divider); stroke-width: 1; }
.series { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.point { fill: var(--accent); }
.hit { fill: transparent; }
.hit:focus { stroke:#4276cf; stroke-width:2; fill:rgba(66,118,207,.15); }
[data-ai-phase]:focus { outline:2px solid var(--accent, #4276cf); }
.hit:hover { fill: var(--hover); }
.phase { stroke: var(--text-subtle); stroke-dasharray: 3 4; opacity: .7; }
text { font-size: 11px; fill: var(--text-muted); font-variant-numeric: tabular-nums; }
.phase-legend { display: flex; gap: 6px; flex-wrap: wrap; font-size: 11px; margin: 12px 0 0; }
.phase-legend span { padding: 3px 8px; background: var(--subtle); border: 1px solid var(--border); border-radius: var(--radius-full, 999px); color: var(--text-muted); overflow-wrap: anywhere; }
details { margin-top: 10px; border: 1px solid var(--border); border-radius: var(--radius-md, 8px); padding: 8px 12px; background: var(--bg); }
summary { cursor: pointer; font-size: 12px; font-weight: 600; color: var(--text); }
details[open] > summary { margin-bottom: 8px; }
.table-scroll { overflow: auto; max-height: 260px; }
.table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 12px; font-variant-numeric: tabular-nums; }
th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--divider); white-space: nowrap; }
th { position: sticky; top: 0; background: var(--subtle); z-index: 1; font-weight: 600; color: var(--text-muted); }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover td { background: var(--hover); }
@media (max-width: 900px) { .chart-grid { grid-template-columns: minmax(0, 1fr); } }
</style>
