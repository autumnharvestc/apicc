<script setup lang="ts">
import {useI18n} from 'vue-i18n';
import {localZone, type MetadataFilters} from '../composables/metadataFilters.js';
defineProps<{prefix:'logs'|'audit'; filters:MetadataFilters; pageSize:number}>();
const {t}=useI18n();
</script>
<template>
  <label v-for="field in (['from','to'] as const)" :key="field">
    <span>{{t('paths.'+field)}}</span>
    <input v-model="filters[field]" type="datetime-local" step="0.001" :data-testid="prefix+'-'+field" />
  </label>
  <label>
    <span>{{t('collaboration.pageLimit')}}</span>
    <input type="number" min="1" max="200" :value="filters.limit??pageSize" :data-testid="prefix+'-limit'"
      @input="filters.limit=($event.target as HTMLInputElement).valueAsNumber"/>
  </label>
  <small>{{t('paths.zone',{zone:localZone})}}</small>
</template>
<style scoped src="../styles/admin-controls.css"></style>
<style scoped>
label{display:grid;gap:4px;min-width:0;font-size:var(--font-size-sm);color:var(--text-secondary);font-weight:600}
input{min-width:0;width:100%;box-sizing:border-box}
small{overflow-wrap:anywhere;color:var(--text-muted)}
</style>
