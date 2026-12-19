<script setup lang="ts">
import {useI18n} from 'vue-i18n';
import type {PolicyScope} from '../api/collaboration.js';
import {usePolicyTarget} from '../composables/policyTarget.js';

const props=defineProps<{
  scope:PolicyScope; changes:{field:string;before?:string;after:string;timing?:string}[];
  kind:'schedule'|'grant'|'sync'|'collaboration'|'access';busy?:boolean
}>();
defineEmits<{cancel:[]}>();
const {t}=useI18n();
const target=usePolicyTarget(()=>props.scope);
</script>

<template>
  <section v-if="changes.length" class="changes" :data-testid="kind+'-changes'">
    <div class="head">
      <strong>{{t('paths.changes')}} · {{target}}</strong>
      <button type="button" :disabled="busy" :data-testid="kind==='schedule'?'policy-discard':kind+'-discard'" @click="$emit('cancel')">{{t('common.cancel')}}</button>
    </div>
    <ul role="status">
      <li v-for="change in changes" :key="change.field">
        <span>{{change.field}}</span>
        <span><template v-if="change.before!==undefined">{{change.before}} → </template><b>{{change.after}}</b></span>
        <small v-if="change.timing">{{change.timing}}</small>
      </li>
    </ul>
    <p v-if="kind==='grant'">{{t('paths.grantImpact')}}</p>
    <template v-else>
      <p v-if="scope.workspaceId">{{t(scope.projectId?'paths.projectImpact':'paths.workspaceImpact')}}</p>
      <p v-if="kind==='access'">{{t('paths.accessImpact')}}</p>
      <p v-if="kind==='sync'">{{t('sync.nextCheck')}}</p>
    </template>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>
<style scoped>
.changes{margin:12px 0;padding:12px;border:1px solid var(--accent-border);background:var(--accent-weak);border-radius:var(--radius-md);overflow-wrap:anywhere}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
ul{margin:8px 0;padding:0;list-style:none;max-height:36vh;overflow:auto}
li{display:grid;grid-template-columns:1fr 1.25fr 2fr;align-items:baseline;gap:4px 14px;padding:6px 0;border-top:1px solid var(--divider)}
li :last-child:nth-child(2){grid-column:span 2}
p,small{font-size:var(--font-size-sm);color:var(--text-secondary);margin:4px 0 0}
@media(max-width:760px){li{display:flex;flex-direction:column}}
</style>
