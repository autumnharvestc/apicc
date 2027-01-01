<script setup lang="ts">
import { computed } from "vue";
import type { LoadPoint, TrafficReview } from "../../ai/planTraffic.js";
import { color } from "../../execution/scenarioLoad.js";
const props = defineProps<{ metrics: NonNullable<TrafficReview["metrics"]>; names: string[]; en: boolean }>();
const top = computed(() => {
  const peak = props.metrics.concurrentPeak;
  if (!(peak > 0)) return 1;
  const base = 10 ** Math.floor(Math.log10(peak));
  return Math.ceil(peak / base) * base;
});
const series = computed(() => {
  const lines = props.metrics.lanes.map((lane, i) => ({
    label: props.names[i]!, points: lane.points, color: i ? color(i) : "var(--accent)", total: false,
  }));
  if (lines.length > 1) lines.push({ label: props.en ? "Combined" : "合计", points: props.metrics.line,
    color: "var(--text-secondary)", total: true });
  return lines;
});
function path(points: LoadPoint[]) {
  return points.map(([time, rate]) => (time / props.metrics.seconds) * 1000 + "," + (1 - rate / top.value) * 120).join(" ");
}
const fmt = (x: number) => Number(x.toPrecision(6)).toLocaleString(props.en ? "en-US" : "zh-CN", { maximumSignificantDigits: 6 });
</script>
<template>
  <figure data-testid="ai-load-curve">
    <figcaption>
      <h4>{{ en ? "Planned iteration rate" : "计划迭代速率" }} <small>{{ en ? "iter/s" : "次 / 秒" }}</small></h4>
      <ul>
        <li v-for="(s,i) of series" :key="i" :title="s.label">
          <i :style="{ borderColor: s.color, borderTopStyle: s.total ? 'dashed' : 'solid' }"></i>
          <span>{{ s.label }}</span>
        </li>
      </ul>
    </figcaption>
    <div class="plot" role="img" :aria-label="(en ? 'Planned peak ' : '同一时刻计划峰值 ') + fmt(metrics.concurrentPeak) + (en ? ' iter/s' : ' 次迭代/秒')">
      <div class="axis" v-for="i in 5" :key="i" :style="{ top: (i-1)*25+'%' }"><span>{{ fmt(top * (5-i)/4) }}</span></div>
      <svg viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true">
        <polygon v-if="series.length === 1" :points="path([[metrics.lanes[0]!.points[0]![0],0], ...metrics.line, [metrics.seconds,0]])"
          fill="var(--accent)" opacity=".06"/>
        <polyline v-for="(s,i) in series" :key="i" :points="path(s.points)" :stroke="s.color" fill="none"
          :stroke-width="s.total ? 1.6 : 2.3" vector-effect="non-scaling-stroke" :stroke-dasharray="s.total ? '5 4' : undefined"/>
      </svg>
      <div class="ticks"><span v-for="i in 6" :key="i">{{ fmt((i-1)*metrics.seconds/5) }}{{ i===6 ? (en ? ' s' : ' 秒') : '' }}</span></div>
    </div>
  </figure>
</template>
<style scoped>
figure{border:1px solid var(--border);border-radius:8px;margin:0;padding:11px 15px 12px}
figcaption,ul,li{display:flex;align-items:center;gap:6px}
figcaption,ul{flex-wrap:wrap}figcaption{justify-content:space-between}
ul{margin:0;padding:0;gap:4px 14px;font-size:12px;color:var(--text-secondary)}
li i{display:inline-block;width:16px;border-top:2px solid}
li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px}
.plot{position:relative;margin:12px 6px 21px 52px;height:clamp(84px,15vh,152px);font-size:11px;color:var(--text-secondary);font-variant-numeric:tabular-nums}
.axis{position:absolute;inset-inline:0;border-top:1px solid var(--border)}
.axis span{position:absolute;right:calc(100% + 8px);white-space:nowrap;transform:translateY(-55%)}
svg{width:100%;height:100%;position:relative;overflow:visible}
.ticks{display:flex;justify-content:space-between;position:absolute;top:calc(100% + 5px);inset-inline:0}
</style>
