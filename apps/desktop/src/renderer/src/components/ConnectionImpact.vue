<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal, Button as AButton } from "ant-design-vue";
import type { OnlineStore } from "../stores/online.js";
import type { TabsStore } from "../stores/tabs.js";
import type { ApiccApi } from "../../../shared/types.js";

const props=defineProps<{ online: OnlineStore; tabs: TabsStore; api: ApiccApi; reportError: (error:unknown) => void }>();
const { t }=useI18n();
type Change = "remove"|"address"|"logout";
type Target = {
  reason:Change; baseUrl:string; userId?:string; name:string; user?:string; snapshot:string;
  resolve:(confirmed:boolean)=>void;
};
const target=shallowRef<Target>();
const discardLocked=ref(false);
const busy=ref(false), changed=ref(false), failed=ref(false);
const rows=(request:Target) => props.tabs.tabs.filter(tab=>{
  const ref=tab.workspaceRef;
  return ref.kind==="online" && ref.baseUrl===request.baseUrl && (!request.userId || ref.ownerId===request.userId);
});
function inspect(request:Target){
  const list=rows(request).map(tab=>({tabId:tab.tabId,name:props.tabs.isProtected(tab) ? t("tabs.protected") : tab.projectName, protected:props.tabs.isProtected(tab),
    dirty:props.tabs.projectHasDrafts(tab.tabId),saving:props.tabs.projectSaving(tab.tabId)}));
  const running=props.online.execution.protectedProjects(request.baseUrl,request.userId).size;
  const migrating=props.online.migrating && request.baseUrl===props.online.activeBaseUrl;
  const locked=request.reason==="logout" && !!request.userId &&
    props.online.lockedOwners[request.baseUrl]===request.userId;
  const discardable=locked && list.some(row=>row.dirty);
  return {list,running,migrating,discardable,blocked:migrating||!!running||list.some(item=>item.saving || (item.dirty && !locked))};
}
const impact=computed(()=>target.value ? inspect(target.value):null);
function settle(value=false) {
  const request=target.value;
  target.value=undefined;
  discardLocked.value=busy.value=changed.value=failed.value=false;
  request?.resolve(value);
}
onBeforeUnmount(()=>settle());
function ask(baseUrl:string,reason:Change) {
  if (target.value) return Promise.resolve(false);
  const profile=props.online.profiles.find(row=>row.baseUrl===baseUrl);
  const current=props.online.activeBaseUrl===baseUrl ? props.online.user : null;
  const userId=current?.id ?? props.online.lockedOwners[baseUrl];
  if (!profile || (reason==="logout" && !userId)) return Promise.resolve(false);
  return new Promise<boolean>(resolve=>{
    const request:Target={baseUrl,reason,name:profile.name||baseUrl,user:current?.username,
      userId:reason==="logout"?userId:undefined,snapshot:"",resolve};
    request.snapshot=JSON.stringify(inspect(request));
    target.value=request;
    if (!current && reason!=="logout") void props.online.connectionStatus(baseUrl).then(status=>{
      if (!busy.value && target.value===request && status.username) target.value={...request,user:status.username};
    }).catch(()=>{ /* The dialog still identifies the endpoint. */ });
  });
}
defineExpose({ ask });
function valid(request:Target) {
  return target.value===request && props.online.profiles.some(profile=>profile.baseUrl===request.baseUrl &&
    (profile.name||profile.baseUrl)===request.name) && (!request.userId ||
    (props.online.activeBaseUrl===request.baseUrl && (props.online.user?.id ?? props.online.lockedOwners[request.baseUrl])===request.userId));
}
watch(()=>target.value && valid(target.value),ok=>{if(ok===false&&!busy.value)settle();});
async function confirm() {
  const request=target.value;
  if (!request || busy.value) return;
  if (!valid(request)) return settle();
  const now=inspect(request);
  if (JSON.stringify(now)!==request.snapshot || now.blocked) {
    changed.value=true;
    discardLocked.value=false;
    target.value={...request,snapshot:JSON.stringify(now)};
    return;
  }
  if(now.discardable && !discardLocked.value) return;
  busy.value=true;
  try {
    const {tabs,online}=props;
    const selected=rows(request);
    if (selected.some(tab=>tab.tabId===tabs.activeTabId)) {
      tabs.activateHome();
      if (tabs.activeTab) return settle();
    }
    for (const tab of selected) {
      if (!valid(request) || inspect(request).blocked) return settle();
      if (now.discardable && tab.workspaceRef.kind==="online") await tabs.closeTab(tab.tabId,tab.workspaceRef);
      else await tabs.closeTab(tab.tabId);
      if (tabs.tabs.some(item=>item.tabId===tab.tabId)) return settle();
    }
    if (!valid(request) || rows(request).length || inspect(request).blocked) return settle();
    if (request.reason!=="logout") {
      const status=await props.api.onlineConnection({action:"remove",baseUrl:request.baseUrl});
      if (status.revocationPending) props.reportError(t("connectionExit.pending"));
    }
    online.execution.releaseConnection(request.baseUrl,request.userId);
    settle(true);
  } catch { busy.value=false;failed.value=true; }
}
</script>

<template>
  <a-modal v-if="target && impact" open :z-index="5200" :mask-closable="false" :closable="!busy"
    :keyboard="!busy" :title="t('connectionExit.'+target.reason)" @cancel="!busy && settle()">
    <div data-testid="connection-impact" class="impact">
      <strong>{{target.name}}</strong> {{target.user}}
      <p>{{target.baseUrl}}</p>
      <p>{{t('connectionExit.'+target.reason+'Effect')}}</p>
      <ul v-if="impact.list.length">
        <li v-for="row in impact.list" :key="row.tabId">
          {{row.name}} <strong v-if="row.dirty && !row.protected">· {{ t("quality.impactDrafts") }}</strong>
          <strong v-if="row.saving && !row.protected"> · {{t("quality.saving")}}</strong>
        </li>
      </ul>
      <p v-if="impact.running || impact.migrating">{{t("quality.impactRunning")}} · {{ impact.running + Number(impact.migrating) }}</p>
      <label v-if="impact.discardable"><input type="checkbox" v-model="discardLocked" :disabled="busy" data-testid="discard-locked-drafts" /> {{ t("tabs.discardLocked") }}</label>
      <p v-if="failed || impact.blocked || changed" role="alert">{{ t(failed?"connectionExit.failed":impact.blocked?"quality.resolveFirst":"online.workspaceExitImpactChanged") }}</p>
    </div>
    <template #footer>
      <a-button data-testid="connection-impact-cancel" :disabled="busy" @click="settle()">{{t("common.cancel")}}</a-button>
      <a-button data-testid="connection-impact-confirm" danger type="primary" :disabled="impact.blocked || (impact.discardable && !discardLocked)" :loading="busy" @click="confirm">{{t('connectionExit.'+target.reason)}}</a-button>
    </template>
  </a-modal>
</template>

<style scoped>
.impact{overflow-wrap:anywhere}
.impact ul{padding:10px 24px;max-height:34vh;overflow:auto;background:var(--workbench-directory);border-radius:6px}
.impact [role=alert]{color:var(--fail)}
</style>
