<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { OnlineStore } from '../../stores/online.js';
import type { ApiccApi } from '../../../../shared/types.js';
import type { OnlineExecutionContext } from '../../../../shared/online/execution.js';
import type { CollaborationResult } from '../../../../shared/online/collaboration.js';

type Target = Pick<OnlineStore, 'loggedIn' | 'activeName' | 'activeBaseUrl' | 'user' | 'activeWorkspace' | 'projects' | 'executionContext'>;
type Access = Extract<CollaborationResult, { stage:'access' }>['access'];
const props = defineProps<{ online: Target; api: Pick<ApiccApi, 'onlineCollaboration'> }>();
const emit = defineEmits<{ prepare: [context: OnlineExecutionContext, access: Access]; connect: []; cancel: [] }>();
const { t } = useI18n();
const trigger = document.activeElement as HTMLElement | null;
const first = ref<HTMLElement>();
const target = ref('');
const connected = computed(() => props.online.loggedIn && props.online.activeWorkspace && props.online.projects.length > 0);
const access = shallowRef<Access>();
const pending = ref(false);
const context = computed(() => connected.value && target.value ? props.online.executionContext(target.value) : null);
const allowed = computed(() => access.value?.accountEnabled && access.value.member && !!access.value.effectiveRole &&
  access.value.capabilities.includes('history.publish'));
watch(() => [props.online.activeBaseUrl, props.online.user?.id, props.online.activeWorkspace?.id, props.online.loggedIn],
  () => { target.value = ''; }, { flush:'sync' });
watch(context, async (value, _, invalidate) => {
  let stale = false;
  invalidate(() => { stale = true; });
  access.value = undefined;
  pending.value = !!value;
  if (!value) return;
  try {
    const result = await props.api.onlineCollaboration({ operation:'access', context:value, input:{} });
    if (!stale && result.stage === 'access') access.value = result.access;
  } catch { /* Unverified permissions leave preview unavailable. */ }
  finally { if (!stale) pending.value = false; }
}, { flush:'sync' });
function prepare() {
  if (access.value && allowed.value && context.value) emit('prepare', context.value, access.value);
}
onMounted(() => first.value?.focus());
onBeforeUnmount(() => { if (trigger?.isConnected) trigger.focus(); });
</script>
<template>
  <aside class="collaboration-drawer target-picker" role="dialog" :aria-label="t('collaboration.chooseTarget')"
    data-testid="collaboration-target-picker" @keydown.esc.stop.prevent="emit('cancel')">
    <header>
      <h2>{{ t('collaboration.chooseTarget') }}</h2>
      <button ref="first" @click="emit('cancel')">{{ t('collaboration.close') }}</button>
    </header>
    <template v-if="!connected">
      <p>{{ t('collaboration.connectTarget') }}</p>
      <button data-testid="collaboration-connect" @click="emit('connect')">{{ t('collaboration.picker.connect') }}</button>
    </template>
    <template v-else>
      <p>{{ online.activeName }} · {{ online.activeBaseUrl }}</p>
      <p>{{ t('collaboration.account') }} · {{ online.user?.username }} · {{ online.activeWorkspace?.name }}</p>
      <select v-model="target" data-testid="collaboration-target" :aria-label="t('collaboration.chooseTarget')">
        <option value="">{{ t('collaboration.chooseTarget') }}</option>
        <option v-for="project in online.projects" :key="project.id" :value="project.id">{{ project.name }} · {{ project.myRole }} · #{{ project.id }}</option>
      </select>
      <p v-if="target" role="status">
        <span v-if="access?.effectiveRole">{{ access.effectiveRole }} · </span>
        {{ t(pending ? 'collaboration.picker.loading' : allowed ? 'collaboration.picker.allowed' : 'collaboration.picker.denied') }}
      </p>
      <button :disabled="!allowed || !context" data-testid="collaboration-prepare-local" @click="prepare">{{ t('collaboration.prepareLocal') }}</button>
    </template>
  </aside>
</template>
<style scoped>
.target-picker{overflow-wrap:anywhere;overflow:auto;max-height:100vh}
header{position:sticky;top:0;background:var(--surface);display:flex;align-items:center;justify-content:space-between;gap:1rem}
h2{margin:0;font-size:1rem}
select{max-width:100%;min-height:32px}
button{flex-shrink:0;min-height:32px}
</style>
