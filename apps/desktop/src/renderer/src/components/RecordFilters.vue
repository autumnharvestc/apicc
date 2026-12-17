<script setup lang="ts">
import { ref, computed } from "vue";
import { useI18n } from "vue-i18n";
import type { WorkbenchPosition } from "../stores/workbenchPosition.js";
import { clearRecordFilters, type RecordFacet } from "../execution/recordFilters.js";
const props = defineProps<{ position:WorkbenchPosition; items:RecordFacet[]; online?:boolean }>();
const {t} = useI18n();
const open = ref(false);
const active = computed(()=>{const p=props.position; return !!(p.recordKind||p.recordLocation||p.recordFilter||p.recordFrom||p.recordTo);});
const options = (...keys:(keyof Omit<RecordFacet,"time">)[])=>[...new Set(props.items.flatMap(row=>keys.map(key=>row[key])).filter(Boolean))];
</script>
<template>
  <div class="filters">
    <input v-model="position.recordQuery" type="search" :placeholder="t(online ? 'runImprovements.searchLoaded' : 'runReports.search')" :aria-label="t(online ? 'runImprovements.searchLoaded' : 'runReports.search')" data-testid="record-search" />
    <button :aria-expanded="open" @click="open=!open">{{ t('runImprovements.filters') }}{{ active ? ' •' : '' }}</button>
    <button v-if="active || position.recordQuery" @click="clearRecordFilters(position)">{{ t('runImprovements.reset') }}</button>
    <div v-if="open">
      <select v-model="position.recordKind" :aria-label="t('reportPresentation.kind')"><option value="">{{t('reportPresentation.kind')}}</option><option v-for="k in options('kind')" :key="k">{{k}}</option></select>
      <select v-model="position.recordFilter" :aria-label="t('runRecords.status')"><option value="">{{t('runRecords.status')}} / {{t('runRecords.conclusion')}}</option><option v-for="k in options('state','verdict')" :key="k">{{k}}</option></select>
      <select v-if="online" v-model="position.recordLocation" :aria-label="t('runImprovements.location')"><option value="">{{t('runImprovements.location')}}</option><option v-for="k in options('location')" :key="k">{{k}}</option></select>
      <label>UTC <input type="date" v-model="position.recordFrom" :max="position.recordTo" :aria-label="t('runImprovements.from')" /></label>
      <label>– <input type="date" v-model="position.recordTo" :min="position.recordFrom" :aria-label="t('runImprovements.to')" /></label>
    </div>
  </div>
</template>
<style scoped>
.filters,.filters>div { display:flex; flex-wrap:wrap; align-items:center; gap:6px }
.filters { margin: 5px 0 10px; }
.filters>div { flex-basis:100% }
.filters button,.filters input,.filters select { min-width:0; max-width:100%; font:inherit; padding:5px 8px; border-radius:6px; border:1px solid var(--border); background:var(--surface); color:inherit }
.filters button{cursor:pointer;background:var(--bg);padding:4px 10px}.filters button:hover,.filters button[aria-expanded=true]{color:var(--accent);border-color:var(--accent)}
.filters input[type=search] { flex:1 }
</style>
