<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import {
  arrival,
  color,
  duration,
  durationLabel,
  endLabel,
  loadLabel,
  measuredOffset,
  vertices,
  type Lane,
} from "../execution/scenarioLoad.js";
const props = defineProps<{
  rows: Lane[];
  detail?: number;
  actual?: { startOffsetMs: number; endOffsetMs: number; peakActiveVus: number; started: number }[];
}>();
const { locale } = useI18n();
const en = computed(() => locale.value.startsWith("en"));
// Measured windows are relative to measurement. The planned delay in a phased run is relative to phase release.
const observedOnly = computed(()=>!!props.actual && !!props.rows[0]?.keyFlow);
const span = computed(() =>
  Math.max(
    1,
    ...props.rows.map(({ schedule: s }) => observedOnly.value ? 0 : s.delayMs + (duration(s) ?? 0)),
    ...(props.actual ?? []).map((v) => v.endOffsetMs),
  ),
);
const grid = computed(() => (span.value % 3 === 0 ? 3 : 4));
function tick(ms: number) {
  if (observedOnly.value) return measuredOffset(ms,en.value);
  if (span.value < 1000) return Number(ms.toFixed(2)) + " ms";
  return durationLabel(Math.round(ms), en.value);
}
const lines = computed(() =>
  props.rows.map(({ name, schedule: s }, i) => {
    const path = vertices(s);
    const rate = arrival(s.load);
    const observed = (props.actual ?? [])
      .filter((b) => b.endOffsetMs > b.startOffsetMs)
      .map((b) => ({
        start: b.startOffsetMs,
        end: b.endOffsetMs,
        y: rate ? (b.started * 1000) / (b.endOffsetMs - b.startOffsetMs) : b.peakActiveVus,
      }));
    const max = Math.max(...path.map((v) => observedOnly.value ? 0 : v[1]), ...observed.map((b) => b.y)) || 1;
    const point = (t: number, n: number) => (t / span.value) * 1000 + "," + (100 - (n / max) * 94);
    const points = observedOnly.value || (!duration(s) && props.actual) ? "" : path.map(([t, n]) => point(t, n)).join(" ");
    return {
      name,
      ink: color(props.detail ?? i),
      exact: !!duration(s) || !!observed.length,
      points,
      max,
      rate,
      label: loadLabel(s.load, en.value),
      end: endLabel(s, en.value),
      x: ((s.delayMs + (duration(s) ?? 0) / 2) / span.value) * 100,
      fill: [point(s.delayMs, 0), points, point(path.at(-1)![0], 0)].join(" "),
      bars: observed.map((b) => point(b.start, b.y) + " " + point(b.end, b.y)),
    };
  }),
);
</script>
<template>
  <div class="timeline" data-testid="stress-timeline" :class="{ detail: detail != null }">
    <header>
      <strong>{{ actual ? (en ? "Load trend" : "负载趋势") : en ? "Load preview" : "负载预览" }}</strong>
      <span v-if="actual && lines[0]?.points">{{
        en ? "Dashed · Planned　Solid · Observed" : "虚线 · 计划　实线 · 实际"
      }}</span>
      <span v-else-if="observedOnly">{{en ? "Observed since measurement began" : "实测负载 · 从正式测量开始计时"}}</span>
      <span v-else-if="actual">{{ en ? "Observed" : "实际负载" }}</span>
      <span v-else-if="detail != null">{{ lines[0]?.end }}</span>
    </header>
    <div v-if="lines.some((l) => l.exact)" class="axis">
      <span v-for="k in grid + 1" :key="k">{{ tick((span * (k - 1)) / grid) }}</span>
    </div>
    <div v-for="line in lines" :key="line.name" class="lane" :style="{ '--ink': line.ink }">
      <span v-if="detail == null" class="title" :title="line.name">{{ line.name }}</span>
      <span v-else class="scale">{{ Number(line.max.toFixed(2)) }} {{ line.rate ? (en ? "iter/s" : "次/秒") : "VU" }}</span>
      <div v-if="line.exact" class="plot">
        <i v-for="k in grid + 1" :key="k" :style="{ left: ((k - 1) / grid) * 100 + '%' }"></i>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" role="img" :aria-label="line.name + ' ' + line.label">
          <polygon v-if="!actual" :points="line.fill" fill="var(--ink)" opacity=".14" />
          <polyline
            v-if="line.points"
            :points="line.points"
            :stroke="actual ? 'var(--text-muted)' : 'var(--ink)'"
            :stroke-dasharray="actual ? '5,4' : undefined"
          />
          <polyline v-for="(points, j) in line.bars" :key="j" :points="points" stroke="var(--ink)" />
        </svg>
        <b v-if="detail == null" :style="{ left: Math.max(13, Math.min(line.x, 87)) + '%' }">{{ line.label }}</b>
      </div>
      <span v-else class="count">{{ line.label }} · {{ line.end }} · {{ en ? "Ends by count" : "按次数结束" }}</span>
    </div>
  </div>
</template>
<style scoped>
.timeline {
  --gutter: clamp(98px, 14%, 170px);
  padding: 0 20px 5px 0;
  font-size: 13px;
}
header,
.axis {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
header {
  margin: 0 -20px 10px 0;
}
strong {
  font-size: 16px;
  font-weight: 600;
}
header span,
.axis,
.scale,
.count {
  color: var(--text-muted);
  font-size: 12px;
}
.lane {
  display: grid;
  grid-template-columns: var(--gutter) minmax(0, 1fr);
  align-items: center;
  min-height: 35px;
}
.title {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  padding-right: 8px;
}
.axis {
  margin: 0 0 4px var(--gutter);
  line-height: 18px;
}
.axis span {
  width: 0;
  display: flex;
  justify-content: center;
  white-space: nowrap;
}
.plot {
  height: 100%;
  position: relative;
}
.plot i {
  position: absolute;
  inset-block: 0;
  border-left: 1px dashed var(--border);
}
svg {
  position: absolute;
  inset: 13% 0;
  width: 100%;
  height: 74%;
  overflow: visible;
}
polyline {
  vector-effect: non-scaling-stroke;
  stroke-width: 2;
  fill: none;
}
.plot b {
  position: absolute;
  top: 54%;
  transform: translate(-50%, -50%);
  color: color-mix(in srgb, var(--ink) 77%, var(--text));
  font-size: 12px;
  white-space: nowrap;
  font-weight: 600;
  text-shadow: 0 0 3px var(--bg);
}
.detail {
  --gutter: 76px;
  display: flex;
  flex-direction: column;
}
.detail .axis {
  order: 2;
  margin-top: 6px;
}
.detail .lane {
  height: 128px;
}
.detail .count {
  align-self: start;
}
.detail .lane:has(.count) {
  height: auto;
}
.detail .scale {
  align-self: start;
}
.detail svg {
  inset: 0;
  width: 100%;
  height: 100%;
}
.detail .plot {
  border-bottom: 1px solid var(--border);
  background: repeating-linear-gradient(to bottom, var(--divider) 0 1px, transparent 1px 33%);
}
</style>
