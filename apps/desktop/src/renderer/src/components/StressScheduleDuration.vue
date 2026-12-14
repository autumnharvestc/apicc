<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
const props = defineProps<{ label: string; testId?: string; zero?: boolean }>();
const ms = defineModel<number>({ required: true });
const scale = ref(ms.value > 0 && ms.value % 60000 === 0 ? 60000 : 1000);
const { locale } = useI18n();
function input(e: Event) {
  const n = (e.target as HTMLInputElement).valueAsNumber * scale.value;
  ms.value = Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n) : n;
}
</script>
<template>
  <span class="time">
    <input
      type="number"
      :aria-label="props.label"
      :data-testid="testId"
      :value="Number.isFinite(ms) ? Number((ms / scale).toFixed(8)) : ''"
      :min="zero ? 0 : 1 / scale"
      step="any"
      @input="input"
    />
    <select v-model="scale" :aria-label="label + ' ' + (locale.startsWith('en') ? 'unit' : '单位')">
      <option :value="1000">{{ locale.startsWith("en") ? "s" : "秒" }}</option>
      <option :value="60000">{{ locale.startsWith("en") ? "min" : "分钟" }}</option>
    </select>
  </span>
</template>
<style scoped src="../styles/stress-scenes.css"></style>
<style scoped>
.time {
  display: flex;
  min-width: 0;
}
.time input {
  min-width: 0;
  flex: 1;
  border-radius: 6px 0 0 6px;
}
.time select {
  width: auto;
  border-radius: 0 6px 6px 0;
  border-left: none;
  padding: 0 4px;
}
</style>
