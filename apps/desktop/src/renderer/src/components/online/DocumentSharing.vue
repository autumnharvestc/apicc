<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ContractProject } from '@apitern/core';
import type { CollaborationStore } from '../../stores/collaboration.js';
import { projectDocumentDirectory, documentMatches } from '../../lib/documentScope.js';

const props = defineProps<{
  collaboration: CollaborationStore;
  project: ContractProject;
  saved: { revision: string; manifestHash: string };
  initialScope?: string;
  dirty?: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
const selected = ref(props.initialScope ?? '');
const tags = ref<string[]>([]);
const draft = ref(false), deprecated = ref(false);
const title = ref('');
const loading = ref(false);
const directory = computed(() => projectDocumentDirectory(props.project));
const matches = computed(() => documentMatches(directory.value, [selected.value], tags.value));
const included = (status: string) => status === 'published' || status === 'draft' && draft.value || status === 'deprecated' && deprecated.value;
const ids = computed(() => [...new Set(matches.value.filter(api => included(api.status)).map(api => api.id))]);
const allowed = computed(() => props.collaboration.access?.capabilities.includes('publication.manage') === true);
let active = false;
async function cancel() {
  if (!active) return;
  active = false;
  await props.collaboration.cancelPreview();
}
watch([selected, draft, deprecated, tags, title, () => props.saved.revision, () => props.saved.manifestHash],
  () => { void cancel(); }, { flush: 'sync' });
async function preview() {
  if (!ids.value.length || !allowed.value || loading.value) return;
  active = true;
  loading.value = true;
  try {
    await props.collaboration.selectOnline({
      title: title.value.trim() || t('collaboration.defaultTitles.document'), includeEvidence: false,
      source: { kind: 'document', revision: props.saved.revision, manifestHash: props.saved.manifestHash,
        scope: { kind: 'apis', contractIds: ids.value } },
    });
  } catch { /* The panel displays the localized reason. */ }
  finally { loading.value = false; }
}
function close() { void cancel(); emit('close'); }
</script>
<template>
  <section class="scope-editor" data-testid="document-sharing">
    <header>
      <h3>{{ t('collaboration.defaultTitles.document') }} · {{ project.name }}</h3>
      <span>{{ t('collaboration.savedRevision', { revision: saved.revision }) }}</span>
    </header>
    <p v-if="dirty" role="status">{{ t('collaboration.unsavedExcluded') }}</p>
    <div class="fields">
      <label>{{ t('collaboration.copyTitle') }}
        <input v-model="title" data-testid="document-title" maxlength="128" :placeholder="t('collaboration.defaultTitles.document')" />
      </label>
      <label>{{ t('collaboration.scope') }}
        <select v-model="selected" data-testid="document-scope">
          <option value="">{{ t('collaboration.chooseScope') }}</option>
          <option value="project">{{ t('collaboration.wholeProject') }}</option>
          <option value="tags">{{ t('design.tags') }}</option>
          <optgroup :label="t('collaboration.documentDirectory')">
            <option v-for="item in directory.folders" :key="item.key" :value="item.key">{{ item.name }}</option>
          </optgroup>
          <optgroup :label="t('collaboration.singleApi')">
            <option v-for="item in directory.apis" :key="item.key" :value="item.key">{{ item.name }}</option>
          </optgroup>
        </select>
      </label>
      <label v-if="selected === 'tags'">{{ t('design.tags') }}
        <select v-model="tags" multiple data-testid="document-tags">
          <option v-for="tag in directory.tags" :key="tag" :value="tag">{{ tag }}</option>
        </select>
      </label>
    </div>
    <div class="options">
      <label><input v-model="draft" type="checkbox" data-testid="include-draft" /> {{ t('collaboration.includeDraft') }}</label>
      <label><input v-model="deprecated" type="checkbox" data-testid="include-deprecated" /> {{ t('collaboration.includeDeprecated') }}</label>
      <strong>{{ t('collaboration.selectionCount', { count: ids.length, total: matches.length }) }}</strong>
    </div>
    <ol v-if="matches.length" data-testid="document-matches">
      <li v-for="api in matches" :key="api.key">
        <span>{{ api.name }} · {{ api.version }}</span>
        <span>{{ t('desktopPresentation.status.' + api.status) }} · {{ t(included(api.status) ? 'collaboration.included' : 'collaboration.excluded') }}</span>
      </li>
    </ol>
    <p v-if="!ids.length">{{ t('collaboration.emptyScope') }}</p>
    <p v-if="!allowed">{{ t('collaboration.noPublicationPermission') }}</p>
    <div class="options">
      <button data-testid="document-preview" :disabled="!ids.length || !allowed || loading || collaboration.busy" @click="preview">{{ t('collaboration.previewKinds.document') }}</button>
      <button data-testid="close-document-scope" @click="close">{{ t('collaboration.cancelPreview') }}</button>
    </div>
  </section>
</template>
<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.scope-editor{display:grid;gap:12px;border:1px solid var(--border);background:var(--bg);border-radius:var(--radius-lg);padding:14px;min-width:0}
.scope-editor header,.options,li{display:flex;align-items:center;flex-wrap:wrap;gap:6px 16px}
.scope-editor header,li{justify-content:space-between}
.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:10px}
.fields label{display:grid;gap:4px;min-width:0}
input,select{min-width:0;max-width:100%}
ol{margin:0;padding:0;max-height:15rem;overflow:auto}
li{border-bottom:1px solid var(--divider);padding:6px 0;overflow-wrap:anywhere}
h3,p{margin:0;overflow-wrap:anywhere}
p{color:var(--text-secondary)}
</style>
