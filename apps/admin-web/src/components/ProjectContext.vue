<script setup lang="ts">
import { computed, provide, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import type { OrgStore } from '../stores/org.js';
import {scopeNames} from '../composables/policyTarget.js';
import { projectAccess, projectRights, type Access } from '../composables/projectRights.js';
const props=defineProps<{ org: OrgStore; workspace?: string; user?: string }>();
const route=useRoute(), router=useRouter(), {t}=useI18n();
const ws=computed(()=>String(route.params.id||''));
const project=computed(()=>String(route.params.projectId||''));
const entry=computed(()=>props.org.projects.find(p=>p.id===project.value));
const group=computed(()=>props.org.groups.find(g=>g.id===entry.value?.groupId));
const access=ref<Access|null>(null), pending=ref(false), retry=ref(0), failed=ref(false);
const allowed=computed(()=>projectRights(access.value).canOpen(String(route.name), route.hash));
provide(projectAccess,computed(()=>access.value));
provide(scopeNames,computed(()=>({
  workspaceId:ws.value,workspace:props.workspace,projectId:project.value,
  group:allowed.value?group.value?.name:undefined,project:allowed.value?entry.value?.name:undefined
})));
watch([ws,project,()=>props.user,retry],async([workspaceId,projectId],_,onCleanup)=>{
  let stale=false;
  onCleanup(()=>{stale=true});
  access.value=null;
  failed.value=false;
  if (!projectId) return;
  pending.value=true;
  props.org.activateScope(workspaceId);
  void props.org.refresh(workspaceId);
  try {
    const data=await props.org.access(workspaceId,projectId);
    if(!stale)access.value=data;
  } catch { if(!stale)failed.value=true }
  finally { if(!stale)pending.value=false }
},{immediate:true,flush:'sync'});
function goBack(event:MouseEvent) {
  if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
  const previous=router.options.history.state.back;
  if(typeof previous==='string'&&previous.split('?')[0]===router.resolve({name:'workspace-org',params:{id:ws.value}}).path){
    event.preventDefault();
    router.back();
  }
}
</script>
<template>
  <nav v-if="project" class="crumbs" :aria-label="t('scope.context')">
    <router-link data-testid="project-organization" @click.capture="goBack"
      :to="{name:'workspace-org',params:{id:ws},query:{projectId:project}}">{{ t('nav.org') }}</router-link>
    <span>{{ workspace || ws }}</span>
    <template v-if="allowed"><span v-if="group">{{ group.name }}</span><strong>{{ entry?.name || project }}</strong></template>
  </nav>
  <slot v-if="!project||allowed"/>
  <div v-else-if="pending" role="status">{{t('scope.checking')}}</div>
  <div v-else role="alert" data-testid="project-denied">
    {{ t(failed?'scope.unavailable':'scope.denied') }}
    <button @click="retry++">{{ t('scope.retry') }}</button>
  </div>
</template>
<style scoped>
.crumbs{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;font-size:13px;overflow-wrap:anywhere}
.crumbs>*+*::before{content:'/';padding-right:8px;color:var(--text-muted)}
</style>
