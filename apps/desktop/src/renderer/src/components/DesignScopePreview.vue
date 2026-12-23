<script setup lang="ts">
import { useI18n } from "vue-i18n";
import type { DocumentEntry } from "../lib/documentScope.js";
defineProps<{entries:DocumentEntry[];draft?:boolean;openapi:boolean}>();
const {t}=useI18n();
</script>
<template>
  <section class="scope-preview" data-testid="design-scope-preview">
    <strong>{{ t(draft ? 'designScope.draft' : 'designScope.saved') }} · {{ t('designScope.count',{count:entries.length}) }}</strong>
    <ol v-if="entries.length">
      <li v-for="entry in entries" :key="entry.key">{{ entry.name }} <small>· {{ entry.id.slice(-8) }}</small></li>
    </ol>
    <p>{{ t(openapi ? 'designScope.lossOpenapi' : 'designScope.lossDocument') }}</p>
    <p>{{ t('designScope.private') }}</p>
  </section>
</template>
<style scoped>
.scope-preview { min-width:0; font-size:var(--font-size-sm); overflow-wrap:anywhere; }
ol { margin:6px 0; padding-inline-start:24px; max-height:9rem; overflow:auto; }
li { padding:3px 0; }
small,p { color:var(--text-muted); }
p { margin:4px 0; }
</style>
