<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { Assertion } from '@apitern/core';
const props = defineProps<{ assertion: Assertion }>();
const { t, te } = useI18n();
function label(group: string, value: string): string {
  const key = `${group}.${value}`;
  return te(key) ? t(key) : value;
}
const target = computed(() => label('testPresentation.targets', props.assertion.target));
const operator = computed(() => label('testAssertionOperators', props.assertion.op));
const condition = computed(() => {
  const { path, headerName, cookieName, expected } = props.assertion;
  return [target.value, path, headerName, cookieName, operator.value, expected ?? t('ai.unspecified')]
    .filter(part => part !== undefined).join(' ');
});
// Options are declarative business values, not debug JSON. Keep user keys and scalar values intact.
function optionRows(value: unknown, path = ''): Array<{ key: string; value: string }> {
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => optionRows(item, path ? `${path}.${key}` : key));
  return [{ key: path, value: value === null ? 'null' : String(value) }];
}
</script>
<template>
  <div class="ai-assertion">
    <p class="ai-assertion-line">{{ condition }}</p>
    <dl class="ai-assertion-details">
      <dt>{{ t('ai.target') }}</dt><dd :title="assertion.target">{{ target }}</dd>
      <dt>{{ t('ai.operator') }}</dt><dd :title="assertion.op">{{ operator }}</dd>
      <template v-if="assertion.path !== undefined"><dt>{{ t('ai.path') }}</dt><dd class="ai-mono">{{ assertion.path }}</dd></template>
      <template v-if="assertion.headerName !== undefined"><dt>{{ t('ai.headerName') }}</dt><dd class="ai-mono">{{ assertion.headerName }}</dd></template>
      <template v-if="assertion.cookieName !== undefined"><dt>{{ t('ai.cookieName') }}</dt><dd class="ai-mono">{{ assertion.cookieName }}</dd></template>
      <dt>{{ t('ai.match') }}</dt><dd><span class="ai-capsule is-muted">{{ t(assertion.match === 'all' ? 'ai.matchAll' : 'ai.matchFirst') }}</span></dd>
      <dt>{{ t('ai.expected') }}</dt><dd class="ai-mono">{{ assertion.expected ?? t('ai.unspecified') }}</dd>
      <template v-if="assertion.namespaces"><dt>{{ t('ai.namespaces') }}</dt><dd><dl><template v-for="(uri, prefix) in assertion.namespaces" :key="prefix"><dt class="ai-mono">{{ prefix }}</dt><dd class="ai-mono">{{ uri }}</dd></template></dl></dd></template>
      <template v-if="assertion.options"><dt>{{ t('ai.assertionOptions') }}</dt><dd><dl><template v-for="row in optionRows(assertion.options)" :key="row.key"><dt class="ai-mono">{{ row.key }}</dt><dd class="ai-mono">{{ row.value }}</dd></template></dl></dd></template>
    </dl>
  </div>
</template>
