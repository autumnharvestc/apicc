<script setup lang="ts">
import { ref, shallowRef, watch, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { selectedDefinitionOrigins, type CollaborationPublication } from '@apicc/execution/client/collaboration';
import type { CollaborationApi, PolicyScope } from '../api/collaboration.js';

const props = defineProps<{ api: CollaborationApi; scope: PolicyScope; copy: CollaborationPublication }>();
const { t } = useI18n();
type Assets = Awaited<ReturnType<CollaborationApi['sourceAssets']>>;
type Located = Pick<Assets, 'version' | 'contractProjectId'> & { rows: ReturnType<typeof selectedDefinitionOrigins> };
const saved = shallowRef<Located>(), latest = shallowRef<Located>();
const message = ref(''), busy = ref(false);
let generation = 0;
function reset() {
  ++generation; saved.value = latest.value = undefined;
  busy.value = false; message.value = '';
}
watch(() => [props.scope.workspaceId, props.scope.projectId, props.copy], reset, {flush:'sync'});
onBeforeUnmount(reset);
async function locate(current: boolean) {
  const { workspaceId, projectId } = props.scope;
  const { copy } = props;
  if (!workspaceId || !projectId || !('artifact' in copy) || busy.value || current && !saved.value) return;
  const token = ++generation;
  latest.value = undefined;
  if (!current) saved.value = undefined;
  busy.value = true; message.value = '';
  try {
    const ref = await props.api.publicationOrigin({workspaceId,projectId}, copy.id);
    if (token !== generation) return;
    if (ref.publicationId !== copy.id || ref.digest !== copy.digest) { message.value = 'unavailable'; return; }
    const snapshot = ref.snapshotId && copy.source.kind === 'server-report'
      ? await props.api.publicationSnapshot({workspaceId,projectId},ref.snapshotId) : null;
    if (token !== generation) return;
    if (snapshot ? snapshot.snapshotId !== ref.snapshotId : copy.source.kind !== 'document' ||
        (ref.scope?.kind !== 'apis' && ref.scope?.kind !== 'project')) { message.value = 'unavailable'; return; }
    const assets = current ? await props.api.sourceAssets({workspaceId,projectId}) :
      snapshot?.assets ?? await props.api.sourceAssets({workspaceId,projectId}, copy.source.revision);
    if (token !== generation) return;
    if (assets.workspaceId !== workspaceId || assets.projectId !== projectId || !assets.contractProjectId ||
        (current ? assets.contractProjectId !== saved.value?.contractProjectId :
          !snapshot && (assets.version !== copy.source.revision || assets.manifestHash !== copy.source.digest))) {
      message.value = 'unavailable'; return;
    }
    const ids = ref.scope?.kind === 'apis' ? ref.scope.contractIds : current
      ? saved.value!.rows.map(row => row.id)
      : snapshot || ref.scope?.kind === 'project' ? assets.files.filter(file => file.path.endsWith('/api.yaml')).map(file=>file.path.split('/').at(-2)!) : [];
    if (!snapshot && !ids.length) { message.value = 'unavailable'; return; }
    const result = {version: assets.version, contractProjectId: assets.contractProjectId, rows: selectedDefinitionOrigins(assets.files, ids)};
    if (!current && result.rows.some(row => !row.name)) { message.value = 'unavailable'; return; }
    if (current) latest.value = result;
    else saved.value = result;
  } catch (error) {
    if (token === generation) message.value = (error as { status?: number })?.status === 403 ? 'denied' : 'unavailable';
  } finally { if (token === generation) busy.value = false; }
}
</script>
<template>
  <section v-if="['document','server-report'].includes(copy.source.kind) && 'artifact' in copy" class="publication-origin">
    <button data-testid="origin-saved" type="button" :disabled="busy" @click="locate(false)">{{ t('collaboration.origin.saved') }}</button>
    <button v-if="saved" data-testid="origin-current" type="button" :disabled="busy" @click="locate(true)">{{ t('collaboration.origin.current') }}</button>
    <button v-if="saved || message" type="button" @click="reset">{{ t('collaboration.origin.close') }}</button>
    <p v-if="message" role="status">{{ t('collaboration.origin.' + message) }}</p>
    <div v-if="saved" class="origin-rows">
      <p v-if="copy.source.kind === 'server-report'">{{ t('collaboration.origin.snapshotScope') }}</p>
      <table>
        <thead><tr>
          <th>{{ t(copy.source.kind === 'server-report' ? 'collaboration.origin.executed' : 'collaboration.origin.old', { version:saved.version }) }}</th>
          <th v-if="latest">{{ t('collaboration.origin.new', {version:latest.version}) }}</th>
        </tr></thead>
        <tbody><tr v-for="(original,index) in saved.rows" :key="original.id">
          <td>{{ original.name }} · {{ original.version }} · {{ t('collaboration.origin.' + original.status) }}</td>
          <td v-if="latest">
            <template v-if="latest.rows[index]?.name">
              {{ latest.rows[index]?.name }} · {{ latest.rows[index]?.version }} · {{ t('collaboration.origin.' + latest.rows[index]?.status) }}
              <strong v-if="original.name !== latest.rows[index]?.name">{{ t('collaboration.origin.renamed') }}</strong>
            </template>
            <span v-else>{{ t('collaboration.origin.missing') }}</span>
          </td>
        </tr></tbody>
      </table>
    </div>
  </section>
  <p v-else-if="copy.kind !== 'mock'">{{ t('collaboration.origin.report') }}</p>
</template>
<style scoped>
.publication-origin{margin:.75rem 0;min-width:0}
button{padding:.35rem .75rem;border:1px solid #9eafc2;border-radius:.4rem;color:#1755b0;background:white;cursor:pointer;margin:0 .5rem .4rem 0}
.origin-rows{overflow:auto;max-height:22rem}
table{width:100%;border-collapse:collapse}
td,th{padding:.45rem;text-align:left;border-bottom:1px solid #dce6f1;overflow-wrap:anywhere}
strong{margin-inline-start:.4rem}
</style>
