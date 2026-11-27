<script setup lang="ts">
import {computed,shallowRef,watch,onBeforeUnmount} from 'vue';
import {useI18n} from 'vue-i18n';
import type {SyncPolicySaveInput} from '@apicc/execution/contract';
import type {AdminClient} from '../api/client.js';
import type {SyncPolicyField} from '../api/synchronization.js';
import {getSyncPolicyEditor,type SyncPolicyEditor} from '../stores/syncPolicy.js';
import SyncPolicyFields from '../components/SyncPolicyFields.vue';
import {useAdminFormNavigation} from '../composables/adminFormNavigation.js';
const props=defineProps<{client:AdminClient;workspaceId:string;projectId?:string}>();
const {t,te}=useI18n();
const editor=shallowRef<SyncPolicyEditor>(getSyncPolicyEditor(props.client,props.workspaceId,props.projectId));
useAdminFormNavigation({dirty:()=>editor.value.dirty,busy:()=>editor.value.busy||!!editor.value.pending,retainOnRouteLeave:true,message:key=>t(key)});
const view=computed(()=>editor.value.view),editable=computed(()=>editor.value.editable),busy=computed(()=>editor.value.busy),loading=computed(()=>editor.value.loading),conflict=computed(()=>editor.value.conflict),error=computed(()=>editor.value.error);
const draft=computed(()=>editor.value.draft),reset=computed(()=>editor.value.reset),pending=computed(()=>editor.value.pending),pendingConfirmed=computed(()=>editor.value.pendingConfirmed),confirmedReload=computed(()=>editor.value.confirmedReload),reloadRequired=computed(()=>editor.value.reloadRequired),locked=computed(()=>editor.value.locked);
const errorText=computed(()=>te(`sync.errors.${error.value}`)?t(`sync.errors.${error.value}`):t('sync.errors.other'));
const edit=(field:SyncPolicyField,value:string)=>editor.value.edit(field,value),inherit=(field:SyncPolicyField)=>editor.value.inherit(field);
const load=(keepDraft=false)=>editor.value.load(keepDraft),save=()=>editor.value.save(),send=(input:SyncPolicySaveInput)=>editor.value.send(input);
watch(()=>[props.client,props.workspaceId,props.projectId],()=>{editor.value.leave();editor.value=getSyncPolicyEditor(props.client,props.workspaceId,props.projectId);void editor.value.activate();},{immediate:true,flush:'sync'});
onBeforeUnmount(()=>editor.value.leave());
</script>
<template><section class="admin-page sync-policy" data-testid="sync-policy-view"><h2>{{t('sync.policyTitle')}}</h2><p>{{t('sync.clientEditor')}}</p><p v-if="loading">{{t('sync.loading')}}</p><p v-if="error" role="alert">{{errorText}}<span v-if="error!=='unknown'"> ({{error}})</span></p>
  <p v-if="pending&&(pendingConfirmed||!busy)" role="status">{{t(pendingConfirmed?'sync.confirmedWaiting':'sync.errors.unknown')}}</p><p v-if="confirmedReload" role="status">{{t('sync.confirmedReload')}}</p><button v-if="pending&&!busy&&editable" type="button" data-testid="sync-policy-retry" @click="send(pending)">{{t('sync.retryOriginal')}}</button>
  <button v-if="conflict||reloadRequired||(pending&&!busy)" type="button" data-testid="sync-policy-reload" :disabled="loading||busy" @click="load(true)">{{t('sync.reload')}}</button>
  <template v-if="view"><p>{{t('sync.version')}} {{view.saved.revision}} · {{t('sync.workspaceRevision')}} {{view.workspaceRevision}} · {{t(`sync.sources.${view.saved.scope}`)}}</p><p>{{t('sync.nextCheck')}}</p><p v-if="view.status==='invalid'" role="alert">{{t('sync.errors.SYNC_POLICY_INVALID')}} ({{view.reasonCode}})</p>
    <p>{{t('sync.deploymentReadOnly')}} · {{t('sync.wire')}}: {{view.deploymentLimits.maxWireBytes/1048576}} MiB · {{t('sync.reserve')}}: {{view.deploymentLimits.envelopeReserveBytes/1048576}} MiB</p>
    <SyncPolicyFields :view="view" :draft="draft" :reset="reset" :editable="editable" :locked="locked" @edit="edit" @inherit="inherit" />
    <p>{{t('sync.retentionHint')}}</p><p>{{t('sync.draftHint')}}</p><p v-if="!editable">{{t('sync.readOnly')}}</p><button v-if="editable" type="button" class="primary-action" data-testid="sync-policy-save" :disabled="locked" @click="save">{{t('sync.save')}}</button><button v-if="editor.dirty" type="button" :disabled="!!pending||busy" @click="editor.discard()">{{t('common.cancel')}}</button>
  </template>
</section></template>
<style scoped>.sync-policy{min-width:0}p{overflow-wrap:anywhere}button{margin:5px;padding:6px 12px}</style>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.sync-policy>p{max-width:100%}
</style>
