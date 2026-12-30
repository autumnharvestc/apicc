<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { EvidenceIdentity } from '@apitern/core';
import type { OnlineExecutionContext } from '../../../shared/online/execution.js';
const props = defineProps<{
  hash?: string;
  identity?: EvidenceIdentity;
  snapshot?: { context: OnlineExecutionContext; contractProjectId: string; snapshotId: string; manifestHash: string };
  denied?: boolean;
}>();
const emit = defineEmits<{ locate: [identity: EvidenceIdentity] }>();
const { locale } = useI18n();
const text = (zh: string, en: string) => locale.value === 'en' ? en : zh;
const digest = computed(() => props.snapshot?.manifestHash || props.hash);
const available = computed(() => !!digest.value && /^[a-f0-9]{64}$/.test(digest.value));
const busy = ref(false), message = ref(''), version = ref('');
let sequence = 0;
function clear() { sequence++; busy.value = false; message.value = ''; version.value = ''; }
watch([() => props.snapshot, () => props.hash, () => props.denied], clear, {flush:'sync'});
onBeforeUnmount(clear);
async function resolve() {
  if (busy.value || props.denied || !available.value) return;
  const owner = ++sequence;
  const current = props.snapshot;
  message.value = ''; busy.value = true;
  try {
    if (current) {
      const {context, contractProjectId, snapshotId, manifestHash} = current;
      const result = await window.apicc.projectRevision({
        operation: 'resolveSnapshot', scope: { kind: 'online', context: JSON.parse(JSON.stringify(context)) },
        contractProjectId, snapshotId, manifestHash,
      });
      if (sequence !== owner) return;
      if (!result.version) throw Error('revision-unavailable');
      version.value = result.version;
    }
    const detail = current ? { version: version.value, digest: current.manifestHash } : { hash: props.hash };
    window.dispatchEvent(new CustomEvent('apicc:revision', { detail }));
  } catch (error) {
    if (sequence !== owner) return;
    message.value = /403|forbidden|access-lost|unauthorized/.test(String(error))
      ? text('没有查看此执行快照的权限。', 'You do not have permission to view this snapshot.')
      : /404|410|unavailable|expired|not_found/.test(String(error))
        ? text('执行快照未留存、已清理或与记录不符。','Execution snapshot unavailable, removed or mismatched.')
        : text('未能核对当时的项目修订，请重试。','Could not verify the revision. Try again.');
  } finally { if (sequence === owner) busy.value = false; }
}
</script>
<template>
  <div class="run-revision" data-testid="run-revision-info">
    <span v-if="denied">{{ text('没有查看当时定义的权限。', 'Missing permission to view this definition.') }}</span>
    <template v-else>
      <template v-if="available">
        <span v-if="snapshot">{{ text('执行快照 ', 'Execution snapshot ') }}{{ snapshot.snapshotId }}</span>
        <span v-if="version">{{ text('项目修订 ', 'Project revision ') }}{{ version }}</span>
        <span v-else :title="digest">{{ text('定义摘要 ', 'Definition digest ') }}{{ digest?.slice(0,12) }}…</span>
        <button type="button" class="record-link" data-testid="run-revision" :disabled="busy" @click="resolve">{{ text('查看当时定义', 'View recorded definition') }}</button>
      </template>
      <span v-else>{{ text('历史记录缺少可核对的定义摘要。','Recorded definition unavailable for this run.') }}</span>
      <button v-if="identity" type="button" class="record-link" data-testid="run-current" @click="emit('locate',identity)">{{ text('定位当前资产', 'Locate current asset') }}</button>
    </template>
    <span v-if="message" role="alert">{{ message }}</span>
  </div>
</template>
<style scoped>
.run-revision { display:flex; align-items:center; flex-wrap:wrap; gap:8px; font-size:12px; margin:8px 0; color:var(--text-secondary); }
.run-revision button { cursor:pointer; background:none; border:0; color:var(--accent); padding:4px; }
.run-revision [role=alert] { color:var(--danger); }
</style>
