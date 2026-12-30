<script setup lang="ts">
import { ref, computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { publicationSections } from '@apitern/execution/client/collaboration';

const props = defineProps<{ artifact: Parameters<typeof publicationSections>[0] }>();
const { t, locale } = useI18n();
const search = ref('');
const sections = computed(() => {
  const items = publicationSections(props.artifact, locale.value === 'en' ? 'en' : 'zh-CN');
  const needle = search.value.trim().toLowerCase();
  const match = (text: string) => text.toLowerCase().includes(needle);
  return !needle ? items : items.filter(section => match(section.title) || section.blocks.some(block =>
    block.kind === 'table' ? block.headers.some(match) || block.rows.some(row => row.some(match)) :
      match(block.text) || block.kind === 'code' && match(block.title)));
});
</script>
<template>
  <article class="publication">
    <h2>{{ artifact.title }}</h2>
    <label>{{ t('collaboration.reader.search') }}
      <input type="search" v-model="search" />
    </label>
    <p v-if="!sections.length" role="status">{{ t('collaboration.reader.empty') }}</p>
    <section v-for="section in sections" :key="section.id">
      <h3>{{ section.title }}</h3>
      <template v-for="(block,index) in section.blocks" :key="index">
        <p v-if="block.kind === 'text' && block.text">{{ block.text }}</p>
        <div v-else-if="block.kind === 'code'"><strong>{{ block.title }}</strong><pre>{{ block.text }}</pre></div>
        <div v-else-if="block.kind === 'table' && block.rows.length" class="table-wrap">
          <table>
            <thead><tr><th v-for="(cell,c) in block.headers" :key="c">{{ cell }}</th></tr></thead>
            <tbody><tr v-for="(row,r) in block.rows" :key="r"><td v-for="(cell,c) in row" :key="c">{{ cell }}</td></tr></tbody>
          </table>
        </div>
      </template>
    </section>
  </article>
</template>
<style scoped>
.publication{min-width:0;overflow-wrap:anywhere}
section{margin:1.25rem 0;border-top:1px solid #dde4ed;padding-top:1rem}
label{display:flex;gap:.75rem;align-items:center;flex-wrap:wrap}
input{padding:.4rem .7rem;min-width:0;flex:1;border:1px solid #9eafc2;border-radius:.35rem}
p{white-space:pre-wrap}
.table-wrap,pre{overflow:auto;max-height:32rem}
table{border-collapse:collapse;width:100%}
th,td{padding:.5rem .8rem;text-align:left;vertical-align:top;border-bottom:1px solid #e3e9f1;min-width:6rem}
th,pre{background:#f1f6fc}
pre{padding:1rem;border-radius:.5rem}
</style>
