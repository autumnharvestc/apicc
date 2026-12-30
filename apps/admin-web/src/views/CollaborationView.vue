<script setup lang="ts">
import {grantDownloadFacts, describeGrantDownload} from '@apitern/execution/client/collaboration';
import {usePendingGrants} from '../composables/pendingGrants.js';
import {useDraftRevision} from '../composables/draftRevision.js';
import RevisionNotice from '../components/RevisionNotice.vue';
import PublicationOrigin from '../components/PublicationOrigin.vue';
import PublicationContent from '../components/PublicationContent.vue';
import { memberPublicationPath } from '@apitern/execution/client/collaboration';
import SharingUsage from '../components/SharingUsage.vue';
import SharingRisks from '../components/SharingRisks.vue';
import AccessGuard from '../components/AccessGuard.vue';
import ConfirmChange from "../components/ConfirmChange.vue";
import {projectAccess, projectRights} from '../composables/projectRights.js';
import {routeLocationKey,routerKey} from 'vue-router';
import {inject,nextTick,ref,shallowRef,watch,computed,onBeforeUnmount} from 'vue';
import {useI18n} from 'vue-i18n';
import {ExclamationCircleOutlined} from '@ant-design/icons-vue';
import type {CollaborationApi,PolicyScope,AccessScope,AccessPolicy,CapabilityMode,DeploymentView} from '../api/collaboration.js';
import type {CollaborationPolicy,CollaborationPublicationMetadata,CollaborationGrant} from '@apitern/execution/client/collaboration';
import CollaborationPolicyTable from '../components/CollaborationPolicyTable.vue';
import CollaborationAccessTable from '../components/CollaborationAccessTable.vue';
import MetadataRange from '../components/MetadataRange.vue';
import {collectPages} from '../api/operations.js';
import {localTime, objectKinds, useAuditLabels, useMetadataFilters} from '../composables/metadataFilters.js';
import type {AdminMember} from '../api/contract.js';
import {AdminApiError} from '../api/client.js';
import {accessPath} from '../api/collaboration.js';
import PolicyChanges from '../components/PolicyChanges.vue';
import PolicyLink from '../components/PolicyLink.vue';
import {usePolicyTarget} from '../composables/policyTarget.js';
const incoming=defineProps<{api:CollaborationApi;scope:PolicyScope;userId?:string}>();
let scopeGeneration=0;const staleScope=Symbol('stale collaboration scope');
const props={get scope(){return incoming.scope;},api:new Proxy(incoming.api,{get(target,key){const method=Reflect.get(target,key);return async(...args:unknown[])=>{const generation=scopeGeneration;try{const value=await method(...args);if(generation!==scopeGeneration)throw staleScope;return value;}catch(e){if(generation!==scopeGeneration)throw staleScope;throw e;}};}})};
onBeforeUnmount(()=>{scopeGeneration++;selectionGeneration++;oneTime.value=null;});
const {t,te,locale}=useI18n();
const policy=ref<CollaborationPolicy|null>(null);const draft=ref<Record<string,unknown>>({});const error=ref('');
const pageSize=computed(()=>{const row=policy.value?.settings.find(setting=>setting.code==='defaultPageSize');return row?.valueType==='integer'?row.effective:50;});
const errorCode=ref('');
const accessPolicy=ref<AccessPolicy|null>(null);const accessDraft=ref<Record<string,CapabilityMode>>({});
const target=usePolicyTarget(()=>props.scope);
const regularDefaults=computed(()=>accessPolicy.value?.capabilities.filter(row=>!row.code.startsWith('sync.'))??[]);
const syncPath=computed(()=>accessPath(props.scope as AccessScope)+'/sync-access');
const changes=computed(()=>policy.value?.settings.flatMap(row=>{
  const pending=draft.value[row.code];
  if(pending===undefined)return [];
  const formatted=(value:unknown)=>{
    if(value===null)return t('collaboration.inherit');
    if(typeof value==='number')return Number.isFinite(value)?value+' '+t('collaboration.units.'+row.unit):t('collaboration.errors.integer_required');
    if(Array.isArray(value))return value.join(' · ')||t('collaboration.empty');
    return display(value);
  };
  return [{field:t('collaboration.fields.'+row.code),before:formatted(row.local),after:formatted(pending),timing:t('collaboration.effects.'+row.effect)}];
})??[]);
const deployment=ref<DeploymentView|null>(null);
const access=ref<Awaited<ReturnType<CollaborationApi['access']>>|null>(null);
const publications=ref<Awaited<ReturnType<CollaborationApi['publications']>>|null>(null);
const selected=ref<CollaborationPublicationMetadata|null>(null);
const grantPage=ref<Awaited<ReturnType<CollaborationApi['grants']>>|null>(null);
const duration=ref(120000);const audience=ref<'members'|'external'>('members');const download=ref(false);
const units = { days:86400000, hours:3600000, minutes:60000, ms:1 };
const unit = ref<number>(units.days);
const displayedDuration = computed({
  get: () => duration.value / unit.value,
  set: (number: number) => { duration.value = Number(number) * unit.value; durationEdited.value = true; },
});
function setDefaultDuration(value: number) {
  if (durationEdited.value) return;
  unit.value = Object.values(units).find(factor => value % factor === 0) ?? 1;
  duration.value = value;
}
const durationEdited=ref(false);const currentConstraints=ref<NonNullable<typeof grantPage.value>['constraints']|null>(null);
const oneTime=ref<CollaborationGrant|null>(null);
let selectionGeneration=0;
const { pending: pendingIntents, unavailable: journalUnavailable, begin, finish } = usePendingGrants(incoming);
const pendingSelected = computed(() => selected.value && pendingIntents.value[selected.value.id]);
const reconciled = ref<{ publication: string; grant: string; revision: number } | null>(null);
const submitting = ref('');
const kindFilter = ref<CollaborationPublicationMetadata['kind'] | ''>('');
const publicationStack = ref<(string | undefined)[]>([]);
const grantStack = ref<(string | undefined)[]>([]);
const publicationState = ref('unread'), grantState = ref('unread');
let publicationCursor: string | undefined, grantCursor: string | undefined;
let publicationRead = 0, grantsRead = 0;
function clearSelection() {
  ++selectionGeneration; ++grantsRead;
  selected.value = null; publicationDetails.value = null; oneTime.value = null; grantPage.value = null;
  currentConstraints.value = null; logsPage.value = null; reconciled.value = null;
  grantStack.value = []; grantCursor = undefined; grantState.value = 'unread';
  download.value = false; confirmedContent.value = false; memberFeedback.value = ''; copyFeedback.value = '';
}
function beginSelectionRefresh() {
  ++selectionGeneration; ++grantsRead; ++logRead;
  oneTime.value = null; grantPage.value = null; currentConstraints.value = null;
  publicationDetails.value = null; logsPage.value = null; reconciled.value = null;
  memberFeedback.value = ''; copyFeedback.value = ''; confirmedContent.value = false;
  grantState.value = 'loading';
  return selectionGeneration;
}
function selectionUnavailable(error:unknown) {
  return [401,403,404,410].includes((error as {status?:number})?.status ?? 0);
}
async function loadPublications(cursor?: string, back = false, refreshSelection = false) {
  const current = ++publicationRead;
  const refreshing = refreshSelection ? selected.value?.id : undefined;
  const refreshingGeneration = refreshing ? beginSelectionRefresh() : undefined;
  publicationState.value = 'loading';
  try {
    const permissions = context?.value ?? await props.api.access(props.scope as AccessScope);
    if (current !== publicationRead) return;
    access.value = permissions;
    if (permissions.effectiveRole === null) {
      clearSelection(); publications.value = null; publicationState.value = 'denied'; errorCode.value = 'content_unreadable'; return;
    }
    const page = await props.api.publications(props.scope as AccessScope, {limit:pageSize.value, ...(kindFilter.value ? {kind:kindFilter.value} : {}), ...(cursor ? {cursor} : {})});
    if (current !== publicationRead) return;
    if (back) publicationStack.value.pop();
    else if (cursor && cursor !== publicationCursor) publicationStack.value.push(publicationCursor);
    else if (!cursor) publicationStack.value = [];
    publicationCursor = cursor;
    const related = page.items.find(item => item.id === selected.value?.id);
    if (!related || related.revision !== selected.value?.revision || related.digest !== selected.value.digest) clearSelection();
    publications.value = page; publicationState.value = 'loaded';
    if (refreshing && selected.value?.id === refreshing && refreshingGeneration === selectionGeneration) {
      await reloadSelection(selected.value, refreshingGeneration);
    }
  } catch (e) {
    if (current !== publicationRead) return;
    clearSelection(); publications.value = null;
    publicationState.value = (e as {status?:number})?.status === 403 ? 'denied' : 'failed';
    failure(e);
  }
}
const confirmedContent = ref(false);
const memberFeedback = ref('');
const copyFeedback = ref('');
watch(oneTime, () => { copyFeedback.value = ''; });
async function copyGrant() {
  const grant = oneTime.value;
  if (!grant?.key || grant.state !== 'active' || grant.expiresAt <= Date.now() || grant.publicationId !== selected.value?.id) return;
  const text = grant.purpose === 'call' && grant.baseUrl ? grant.baseUrl + '\nX-ApiTern-Mock-Key: ' + grant.key
    : grant.publicUrl ? grant.publicUrl + '#key=' + encodeURIComponent(grant.key) : '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (grant === oneTime.value) copyFeedback.value = 'linkTools.copied';
  } catch { if (grant === oneTime.value) copyFeedback.value = 'copyFailed'; }
}
const isMock = computed(() => selected.value?.kind === 'mock');
const departedOwner = ref(false);
const acceptsResponsibility = ref(false);
watch(() => selected.value?.id, () => { departedOwner.value = false; }, {flush:'sync'});
watch(grantPage, page => {
  if (page?.items.some(row => row.reason === 'responsibility_changed')) departedOwner.value = true;
}, {flush:'sync'});
watch([grantPage, selected, audience, duration, download], () => { acceptsResponsibility.value = false; }, {flush:'sync'});
const canIssue = computed(() =>
  (audience.value !== 'external' || currentConstraints.value?.externalSharingAllowed.value === true)
  && (!download.value || currentConstraints.value?.externalDownloadAllowed.value === true)
  && (!departedOwner.value || acceptsResponsibility.value) && grantState.value === 'loaded' && publicationState.value === 'loaded' && !!selected.value && mayGrantSelected.value && (isMock.value
  ? selected.value.enabled : audience.value === 'external' && !!publicationDetails.value && confirmedContent.value));
watch(audience, () => { confirmedContent.value = false; download.value = false; });
let publicationTrigger: HTMLElement | null = null;
async function backToCopies() {
  if (grantTarget.value || mockTarget.value || !selected.value) return;
  const trigger = publicationTrigger;
  clearSelection();
  await nextTick();
  if (trigger?.isConnected) trigger.focus();
}
async function choosePublication(row: CollaborationPublicationMetadata, event?: Event) {
  publicationTrigger = event?.currentTarget as HTMLElement | null;
  const generation = ++selectionGeneration;
  if (selected.value?.id !== row.id) {
    durationEdited.value = false;
    audience.value = 'members';
    download.value = false;
  }
  grantStack.value = []; grantCursor = undefined; grantState.value = 'unread';
  selected.value = row;
  oneTime.value = null; grantPage.value = null; currentConstraints.value = null;
  logsPage.value = null; publicationDetails.value = null; reconciled.value = null;
  refreshNeeded.value = false; confirmedContent.value = false; memberFeedback.value = '';
  try {
    if (row.kind !== 'mock') {
      const copy = await props.api.publication(props.scope as AccessScope, row.id);
      if (generation !== selectionGeneration) return;
      if (copy.id !== row.id || copy.digest !== row.digest || copy.kind !== row.kind || !('artifact' in copy)) {
        errorCode.value = 'publication_revision_conflict'; return;
      }
      publicationDetails.value = copy;
    }
    if (!mayGrantSelected.value) return;
    await nextGrants();
  } catch(e) { if (generation === selectionGeneration) failure(e); }
}
async function copyMember() {
  const generation = selectionGeneration, copy = publicationDetails.value;
  if (!copy || !('artifact' in copy) || !props.scope.workspaceId || !props.scope.projectId) return;
  memberFeedback.value = '';
  try {
    const path = memberPublicationPath(props.scope.workspaceId, props.scope.projectId, copy.id);
    const fresh = await props.api.publication(props.scope as AccessScope, copy.id);
    if (generation !== selectionGeneration || fresh.id !== copy.id || fresh.digest !== copy.digest) return;
    await navigator.clipboard.writeText(location.origin + path);
    if (generation === selectionGeneration) memberFeedback.value = 'copiedMember';
  } catch(e) {
    if (generation !== selectionGeneration) return;
    if ((e as {status?:number})?.status) {
      if (selectionUnavailable(e)) clearSelection();
      else { publicationDetails.value = null; confirmedContent.value = false; }
      failure(e);
    }
    else memberFeedback.value = 'copyFailed';
  }
}
async function nextGrants(cursor?: string, back = false) {
  const row = selected.value;
  if (!row || !mayGrantSelected.value) return;
  const generation = selectionGeneration, read = ++grantsRead;
  grantState.value = 'loading';
  try {
    const page = await props.api.grants(props.scope as AccessScope, row.id, {limit:pageSize.value, ...(cursor ? {cursor} : {})});
    if (generation !== selectionGeneration || read !== grantsRead) return;
    if (back) grantStack.value.pop();
    else if (cursor && cursor !== grantCursor) grantStack.value.push(grantCursor);
    else if (!cursor) grantStack.value = [];
    grantCursor = cursor;
    grantPage.value = {...page, items:page.items.filter(item => item.publicationId === row.id)};
    currentConstraints.value = page.constraints;
    if (!page.constraints.externalDownloadAllowed.value || !page.constraints.externalSharingAllowed.value) download.value = false;
    setDefaultDuration(page.constraints.defaultShareDurationMs.value);
    grantState.value = 'loaded'; refreshNeeded.value = false;
  } catch(e) {
    if (generation !== selectionGeneration || read !== grantsRead) return;
    grantPage.value = null; currentConstraints.value = null;
    if (selectionUnavailable(e)) clearSelection();
    grantState.value = (e as {status?:number})?.status === 403 ? 'denied' : 'failed';
    failure(e);
  }
}
async function reloadSelection(row:CollaborationPublicationMetadata,generation:number) {
  try {
    const value=await props.api.publication(props.scope as AccessScope,row.id);
    if (generation!==selectionGeneration) return;
    if (value.id!==row.id || value.kind!==row.kind || value.digest!==row.digest ||
        (row.kind!=='mock' && !('artifact' in value))) {
      clearSelection(); errorCode.value='publication_revision_conflict'; return;
    }
    selected.value={...row,revision:value.revision,enabled:value.enabled};
    publicationDetails.value=value;
    if (mayGrantSelected.value) await nextGrants(grantCursor);
    else grantState.value='unread';
  } catch(e) {
    if (generation!==selectionGeneration) return;
    clearSelection(); failure(e);
  }
}
async function refreshGrants() {
  const row=selected.value;
  if(row) await reloadSelection(row,beginSelectionRefresh());
}
const refreshNeeded=ref(false);
async function refreshAfterWrite(generation: number) {
  if (selected.value?.activeExternalGrants === undefined || publicationState.value === 'loading') return;
  await loadPublications(publicationCursor);
  if (generation === selectionGeneration) await nextGrants(grantCursor);
}
const logsPage=ref<Awaited<ReturnType<CollaborationApi['mockLogs']>>|null>(null);
const auditPage=ref<Awaited<ReturnType<CollaborationApi['audit']>>|null>(null);
const publicationDetails=shallowRef<Awaited<ReturnType<CollaborationApi['publication']>>|null>(null);
const auditSearch=useMetadataFilters(()=>pageSize.value), logSearch=useMetadataFilters(()=>pageSize.value,true);
const {filters:auditFilters,problem:auditProblem}=auditSearch;
const {filters:logFilters,problem:logProblem}=logSearch;
const {classification,objectLabel}=useAuditLabels();
const auditEvent=ref(''), members=ref<AdminMember[]|null>(null), directoryFailed=ref(false);
const memberSearch=ref(''),auditDenied=ref(false);
const auditRows=computed(()=>auditPage.value?[...auditPage.value.access,...auditPage.value.execution,...auditPage.value.collaboration]:[]);
const discovered=ref<string[]>([]),discovering=ref(false),exporting=ref(false);
const events=computed(()=>new Set([...discovered.value,...auditRows.value.map(r=>r.action),auditEvent.value].filter(Boolean)));
const visibleEvent=(row:{action:string})=>!auditEvent.value||row.action===auditEvent.value;
const names=computed(()=>new Map(members.value?.map(m=>[m.userId,m.displayName+' · '+m.username+' #'+m.userId])));
const memberMatches=(id:string)=>actorLabel(id).toLowerCase().includes(memberSearch.value.trim().toLowerCase());
function actorLabel(id:string|null){
  return id===null?t('collaboration.notCollected'):names.value.get(id)??t('paths.memberId',{id});
}
const actors=computed(()=>{
  const ids=new Set([...names.value.keys()].filter(memberMatches));
  for(const row of auditRows.value)if(row.actorId&&memberMatches(row.actorId))ids.add(row.actorId);
  if(auditFilters.actor&&auditFilters.actor!=='other')ids.add(auditFilters.actor);
  return ids;
});
function describeObject(kind:string|null,id:string|null){
  if(!kind||!id)return t('collaboration.notCollected');
  return kind==='MEMBER'?actorLabel(id):objectLabel(kind)+' #'+id;
}
const auditObjects=computed(()=>{
  const objects=new Map<string,string>();
  const add=(kind:string,id:string)=>objects.set(kind+':'+id,describeObject(kind,id));
  if(props.scope.projectId)add('PROJECT',props.scope.projectId);
  for(const row of auditRows.value){
    if(!row.objectId||!row.objectKind||!objectKinds.includes(row.objectKind))continue;
    if(row.objectKind!=='MEMBER'||memberMatches(row.objectId))add(row.objectKind,row.objectId);
  }
  for(const id of names.value.keys())if(memberMatches(id))add('MEMBER',id);
  if(auditFilters.object&&auditFilters.object!=='other'){
    const [kind,id]=auditFilters.object.split(':');
    if(kind&&id)add(kind,id);
  }
  return objects;
});
function resetAudit(){auditSearch.reset();auditEvent.value='';memberSearch.value='';}
function clearAudit(denied:boolean){
  discovered.value=[];discovering.value=false;exporting.value=false;auditDenied.value=denied;auditPage.value=null;members.value=null;directoryFailed.value=false;resetAudit();
}
let auditRead=0,logRead=0;
const auditBusy=ref(false);
function hasCapability(capability:string){return access.value?.capabilities.some(code=>code===capability)===true;}
async function readLogs(cursor?:string){
  const generation=selectionGeneration;
  if(!hasCapability('mock.logs.read')){++logRead;logsPage.value=null;errorCode.value='logs_not_allowed';return;}
  const query=logSearch.query(cursor);if(!query)return;
  const ticket=++logRead;
  try{
    const page=await props.api.mockLogs(props.scope as AccessScope,selected.value!.id,query);
    if(generation===selectionGeneration&&ticket===logRead){logSearch.accept(query);logsPage.value=page;}
  }catch(e){
    if(generation!==selectionGeneration||ticket!==logRead)return;
    if(selectionUnavailable(e))logsPage.value=null;
    failure(e);
  }
}
async function scanAudit(download:boolean){
  const query=download?auditSearch.query():{};
  if(!query||auditBusy.value||exporting.value||discovering.value)return;
  if(download&&auditEvent.value)query.event=auditEvent.value;
  const id=++auditRead;
  const busy=download?exporting:discovering;
  busy.value=true;
  try{
    const rows=await collectPages(()=>id===auditRead,async cursor=>{
      const result=await props.api.audit(props.scope as AccessScope,{...query,cursor});
      const items=(['access','execution','collaboration'] as const).flatMap(domain=>result[domain]
        .filter(row=>!query.event||row.action===query.event)
        .map(({id,action,time,actorId,objectKind,objectId})=>({domain,id,action,time,actorId,objectKind,objectId})));
      return {items,nextCursor:result.nextCursor};
    },row=>row.domain+row.id);
    if(id!==auditRead)return;
    if(!download){discovered.value=[...new Set(rows.map(row=>row.action))];return;}
    const url=URL.createObjectURL(new Blob([JSON.stringify(rows)],{type:'application/json'}));
    const link=document.createElement('a');
    link.href=url;link.download='audit-metadata.json';link.click();
    const revoke=URL.revokeObjectURL.bind(URL);setTimeout(()=>revoke(url),1000);
  }catch(e){
    if(id!==auditRead)return;
    if(e instanceof AdminApiError&&[401,403,404].includes(e.status))clearAudit(true);
    else failure(e);
  }finally{if(id===auditRead)busy.value=false;}
}
function nextAuditCursor(){
  const query=auditSearch.query(),previous=auditSearch.query('next');
  if(!query||!previous||previous.event!==(auditEvent.value||undefined)||
    previous.object!==query.object||previous.actor!==query.actor||previous.limit!==query.limit||previous.time!==query.time)return;
  return auditPage.value?.nextCursor||undefined;
}
async function readAudit(cursor?:string){
  if(auditBusy.value)return;
  const query=auditSearch.query(cursor);if(!query)return;
  if(!cursor&&auditEvent.value)query.event=auditEvent.value;
  if(discovering.value||exporting.value)return;
  const ticket=++auditRead;
  auditBusy.value=true;
  try{
    if(!access.value||auditDenied.value)access.value=await props.api.access(props.scope as AccessScope);
    if(!hasCapability('audit.read')){clearAudit(true);return;}
    const page=await props.api.audit(props.scope as AccessScope,query);
    if(ticket!==auditRead)return;
    auditSearch.accept(query);auditPage.value=page;auditDenied.value=false;
    // A delegated auditor can select observed identifiers without loading the workspace directory.
    if(!cursor&&!members.value&&projectRights(access.value).workspaceAdmin){
      try{members.value=await props.api.members(props.scope.workspaceId!);directoryFailed.value=false;}
      catch(e){if(e!==staleScope)directoryFailed.value=true;}
    }
  }catch(e){
    if(ticket!==auditRead)return;
    if(e instanceof AdminApiError && [401,403,404].includes(e.status))clearAudit(true);
    else failure(e);
  }
  finally{if(ticket===auditRead)auditBusy.value=false;}
}
const mockTarget = shallowRef<CollaborationPublicationMetadata | null>(null);
watch([selected, () => hasCapability('mock.manage')], () => { mockTarget.value = null; }, { flush:'sync' });
async function setMock() {
  const row = mockTarget.value, generation = selectionGeneration;
  mockTarget.value = null;
  if (!row || row.kind !== 'mock' || row !== selected.value || !hasCapability('mock.manage')) return;
  try {
    const value = await props.api.setMockEnabled(props.scope as AccessScope, row.id, !row.enabled, row.revision);
    if (generation !== selectionGeneration || value.id !== row.id) return;
    publicationDetails.value = value;
    selected.value = { ...row, enabled:value.enabled, revision:value.revision };
    if (publications.value) publications.value.items = publications.value.items.map(item => item.id === row.id ? selected.value! : item);
  } catch (e) { if (generation === selectionGeneration) failure(e); }
}
function escapedLocation(value:string){return value.replaceAll('\\','\\\\').replaceAll('\r','\\r').replaceAll('\n','\\n');}
function codeLabel(code:string|null){if(code===null)return t('collaboration.notCollected');const key=`collaboration.states.${code}`;return te(key)?t(key):`${t('collaboration.unknown')} (${code})`;}
/** 动态码标签：键缺失时回退「未知代码 (code)」，不把点分键路径渲染到页面（与本视图其它回退同口径）。 */
function coded(prefix:string,code:string){const key=`${prefix}${code}`;return te(key)?t(key):`${t('collaboration.unknown')} (${code})`;}
function time(value:string|number){return localTime(value,locale.value);}
async function createGrant(){
  if (!canIssue.value || pendingSelected.value || !currentConstraints.value) return;
  if(!Number.isSafeInteger(duration.value)||duration.value<60000||duration.value>currentConstraints.value!.maxShareDurationMs.value){errorCode.value='invalid_duration';return;}
  if(audience.value==='external'&&!currentConstraints.value!.externalSharingAllowed.value){errorCode.value='external_not_allowed';return;}
  if(download.value&&!currentConstraints.value!.externalDownloadAllowed.value){errorCode.value='download_not_allowed';return;}
  confirmedContent.value = false; acceptsResponsibility.value = false;
  await changeGrant();
}
async function changeGrant(row?: CollaborationGrant) {
  const publication = selected.value;
  if (!publication || submitting.value || !mayGrantSelected.value) return;
  const generation = selectionGeneration;
  const draft = { audience: audience.value, durationMs: duration.value, downloadAllowed: download.value };
  const entry = await begin(publication.id, row?.id, () => generation === selectionGeneration && mayGrantSelected.value);
  if (!entry) return;
  if (generation !== selectionGeneration || !mayGrantSelected.value) { finish(entry); return; }
  submitting.value = entry.intent;
  oneTime.value = null;
  reconciled.value = null;
  try {
    // The page proxy suppresses errors after unmount. Keep the original rejection for the
    // durable intent, while the generation check prevents restoring stale page content.
    const reply = row
      ? await incoming.api.rotateGrant(props.scope as AccessScope, row.id, { expectedRevision: row.revision, operationIntent: entry.intent })
      : await incoming.api.createGrant(props.scope as AccessScope, publication.id, {
          purpose: publication.kind === 'mock' ? 'call' : 'view', ...draft, expectedRevision: publication.revision, operationIntent: entry.intent,
        });
    if (generation !== selectionGeneration) return;
    finish(entry);
    oneTime.value = reply;
    grantPage.value = null;
    refreshNeeded.value = true;
    await refreshAfterWrite(generation);
  } catch (e) {
    if (e instanceof AdminApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.code !== 'session_changed') finish(entry);
    if (generation === selectionGeneration) {
      failure(e);
      if (e instanceof AdminApiError && (e.status === 403 || e.code === 'grant_publication_disabled')) {
        confirmedContent.value = false;
        download.value = false;
        currentConstraints.value = null;
        if (e.code === 'grant_publication_disabled') await refreshGrants();
        else await nextGrants(grantCursor);
      }
    }
  } finally {
    if (submitting.value === entry.intent) submitting.value = '';
  }
}
async function reconcileGrant(publication: string) {
  const entry = pendingIntents.value[publication], generation = selectionGeneration;
  if (!entry || submitting.value) return;
  submitting.value = entry.intent;
  try {
    const receipt = await props.api.grantOperation(props.scope as AccessScope, entry.intent);
    if (generation !== selectionGeneration) return;
    if (entry.grant ? receipt.command !== 'rotate' || receipt.grantId !== entry.grant : receipt.command !== 'create') return;
    finish(entry);
    if (selected.value?.id === publication) {
      oneTime.value = null;
      refreshNeeded.value = true;
    }
    reconciled.value = { publication, grant: receipt.grantId, revision: receipt.revision };
    error.value = ''; errorCode.value = '';
  } catch (e) {
    if (generation === selectionGeneration) failure(e);
  } finally {
    if (submitting.value === entry.intent) submitting.value = '';
  }
}
type GrantAction = 'rotate' | 'revoke';
const grantTarget = shallowRef<{ action: GrantAction; row: CollaborationGrant } | null>(null);
const revoking = ref(false);
watch([grantPage, selected], () => { grantTarget.value = null; }, { flush: "sync" });

function canRotate(row: CollaborationGrant) {
  return row.state === 'active' && row.expiresAt > Date.now() && !row.memberPath && (row.audience === 'external' || row.purpose === 'call');
}
function askGrantChange(action: GrantAction, row: CollaborationGrant) {
  if (revoking.value || (action === 'rotate' ? pendingSelected.value || !canRotate(row) : row.reason === 'revoked')) return;
  grantTarget.value = { action, row: { ...row } };
}

async function confirmGrantChange() {
  const target = grantTarget.value;
  grantTarget.value = null;
  if (!target || revoking.value) return;
  const { action, row } = target;
  if (!selected.value || !grantPage.value?.items.some(item => item.id === row.id && item.revision === row.revision)) return;
  if (!mayGrantSelected.value || row.reason === 'revoked') return;
  if (action === 'rotate') return canRotate(row) ? changeGrant(row) : undefined;
  const generation = selectionGeneration;
  revoking.value = true;
  try {
    await props.api.revokeGrant(props.scope as AccessScope, row.id, row.revision);
    if (generation !== selectionGeneration) return;
    oneTime.value = null;
    grantPage.value = null;
    refreshNeeded.value = true;
    await refreshAfterWrite(generation);
  } catch (e) {
    if (generation !== selectionGeneration) return;
    if (selectionUnavailable(e)) clearSelection();
    failure(e);
  } finally {
    revoking.value = false;
  }
}
const savingPolicy = ref(false), savingAccess = ref(false);
let policyRead = 0, accessRead = 0;
const route=inject(routeLocationKey,null), router=inject(routerKey,null);
const context=inject(projectAccess,null);
const managed=computed(()=>!context?.value || projectRights(context.value).manage);
const mayShare=computed(()=>!context?.value || projectRights(context.value).sections.includes('sharing'));
// The server uses mock.manage for call grants and publication.manage for view grants.
const mayGrantSelected = computed(() => hasCapability(isMock.value ? 'mock.manage' : 'publication.manage'));
const scopeKey=()=>JSON.stringify([incoming.userId, props.scope]);
watch(scopeKey,()=>{
  kindFilter.value = '';
  ++publicationRead; publicationCursor = undefined; publicationStack.value = []; publicationState.value = 'unread';
  clearSelection();
  auditRead++;logRead++;auditBusy.value=false;
  clearAudit(false);logSearch.reset();
},{flush:'sync'});
const sections = computed(() => context?.value?projectRights(context.value).sections:[
  ...(policy.value ? ['policy'] : []), 'sharing',
  ...(selected.value?.kind === 'mock' ? ['mock'] : []), 'audit',
]);
watch(scopeKey,()=>{scopeGeneration++;selectionGeneration++;reconciled.value=null;submitting.value='';savingPolicy.value=false;savingAccess.value=false;policy.value=null;draft.value={};accessPolicy.value=null;accessDraft.value={};deployment.value=null;access.value=null;publications.value=null;selected.value=null;grantPage.value=null;currentConstraints.value=null;oneTime.value=null;logsPage.value=null;auditPage.value=null;publicationDetails.value=null;error.value='';errorCode.value='';durationEdited.value=false;},{flush:'sync'});
watch(scopeKey,async()=>{if(!props.scope.workspaceId){try{deployment.value=await props.api.deployment();}catch(e){failure(e);}}},{immediate:true});
function display(value:unknown){return value===null||value===''?t('collaboration.unconfigured'):typeof value==='boolean'?t(value?'collaboration.on':'collaboration.off'):String(value);}
function deploymentValue(code:string){const d=deployment.value!;const values:Record<string,unknown>={'runtime.enabled':d.runtime.enabled,'runtime.endpoint':d.runtime.endpointConfigured,'runtime.authentication':d.runtime.secretConfigured,'runtime.expectedProtocolVersion':d.runtime.expectedProtocolVersion,'runtime.privateNetwork':t('collaboration.notCollected'),'public.enabled':d.publicAccess.enabled,'public.bindAddress':d.publicAccess.bindAddress,'public.port':d.publicAccess.port,'public.baseUrl':d.publicAccess.baseUrl,'public.managementBaseUrl':d.publicAccess.managementBaseUrl};return code in values?display(values[code]):t('collaboration.notCollected');}
watch(scopeKey,()=>{if(props.scope.workspaceId && managed.value)void reloadAccessPolicy();},{immediate:true});
function failure(e:unknown){if(e===staleScope)return;errorCode.value=typeof e==='object'&&e!==null&&'code'in e?String(e.code):'';error.value=e instanceof Error?e.message:String(e);}
const errorText=computed(()=>te(`collaboration.grantErrors.${errorCode.value}`)?t(`collaboration.grantErrors.${errorCode.value}`):te(`collaboration.errors.${errorCode.value}`)?t(`collaboration.errors.${errorCode.value}`):te(`collaboration.denials.${errorCode.value}`)?t(`collaboration.denials.${errorCode.value}`):error.value);
// Changes to lists replace the array. Clear only fields which still hold their submitted values.
function clearSubmitted<T>(current: Record<string, T>, submitted: Record<string, T>) {
  for (const key of Object.keys(submitted)) {
    if (Object.is(current[key], submitted[key])) delete current[key];
  }
}
const {outdated:staleDefaults,rebase:confirmDefaults}=useDraftRevision(accessDraft,()=>accessPolicy.value?.revision);
const {outdated:stalePolicy,rebase:confirmPolicy}=useDraftRevision(draft,()=>policy.value?.revision);
function discardChanges(){draft.value={};accessDraft.value={};}
async function saveAll(){
 const generation=scopeGeneration;
 if(Object.keys(accessDraft.value).length)await saveAccessPolicy();
 if(generation===scopeGeneration&&!Object.keys(accessDraft.value).length && Object.keys(draft.value).length)await savePolicy();
}
async function savePolicy() {
  if (stalePolicy.value || !policy.value || savingPolicy.value) return;
  if (Object.values(draft.value).some(value => typeof value === 'number' && !Number.isSafeInteger(value))) {
    errorCode.value = 'integer_required';
    return;
  }
  const generation = scopeGeneration, settings = { ...draft.value };
  savingPolicy.value = true;
  policyRead++;
  try {
    policy.value = await props.api.savePolicy(props.scope, { expectedRevision: policy.value.revision, settings });
    clearSubmitted(draft.value, settings);
    if (Object.keys(draft.value).length) confirmPolicy();
    error.value = errorCode.value = '';
  } catch (e) { failure(e); }
  finally { if (generation === scopeGeneration) savingPolicy.value = false; }
}
async function reloadPolicy() {
  if (savingPolicy.value) return;
  const id = ++policyRead;
  try {
    const result = await props.api.policy(props.scope);
    if (id === policyRead) policy.value = result;
  } catch (e) { if (id === policyRead) failure(e); }
}
async function saveAccessPolicy() {
  if (staleDefaults.value || !accessPolicy.value || savingAccess.value) return;
  const generation = scopeGeneration, defaults = { ...accessDraft.value };
  savingAccess.value = true;
  accessRead++;
  try {
    accessPolicy.value = await props.api.putAccessPolicy(props.scope as AccessScope, { expectedRevision: accessPolicy.value.revision, defaults });
    clearSubmitted(accessDraft.value, defaults);
    if (Object.keys(accessDraft.value).length) confirmDefaults();
    error.value = errorCode.value = '';
  } catch (e) { failure(e); }
  finally { if (generation === scopeGeneration) savingAccess.value = false; }
}
async function reloadAccessPolicy() {
  if (savingAccess.value) return;
  const id = ++accessRead;
  try {
    const result = await props.api.accessPolicy(props.scope as AccessScope);
    if (id === accessRead) accessPolicy.value = result;
  } catch (e) { if (id === accessRead) failure(e); }
}
watch(scopeKey,()=>{if(managed.value)void reloadPolicy()},{immediate:true});
const mockOnly = computed(()=>route?.hash==='#mock' || !mayShare.value);
let navigationGeneration=0;
async function reveal(section:string) {
  if(!section || !context?.value || !sections.value.includes(section))return;
  const ticket=++navigationGeneration;
  access.value=context.value;
  if(section==='mock'||section==='sharing'){
    if(!publications.value)await loadPublications();
    if(ticket!==navigationGeneration)return;
    if(section==='mock' && selected.value?.kind!=='mock'){
      const target=publications.value?.items.find(item=>item.kind==='mock');
      if(target)await choosePublication(target);
    }
  }
  if(section==='audit'&&!auditPage.value){
    const event=route?.query.event,object=route?.query.object;
    if(typeof event==='string'&&/^[a-zA-Z0-9_.:-]{1,128}$/.test(event))auditEvent.value=event;
    if(typeof object==='string'&&/^[A-Z_]+:[1-9][0-9]{0,18}$/.test(object))auditFilters.object=object;
    await readAudit();
  }
  await nextTick();
  if(ticket!==navigationGeneration||route?.hash!=='#'+section)return;
  const node=document.getElementById(section);
  node?.focus({preventScroll:true});
  node?.scrollIntoView?.({block:'start'});
}
watch([scopeKey,()=>route?.hash,()=>!!policy.value],()=>{void reveal(route?.hash?.slice(1)??'')},{immediate:true,flush:'post'});
function navigate(event:MouseEvent,section:string) {
  if(!router||!route||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  if(route.hash==='#'+section)void reveal(section);
  else void router.push({path:route.path,query:route.query,hash:'#'+section});
}
/** 授权状态与日志命中原因胶囊色（纯展示）：有效 / 命中用通过色，失活 / 撤销 / 到期用失败色，其余用警示或中性。 */
function stateClass(code:string|null){return code==='active'||code==='MATCHED'?'pill-pass':code==='inactive'||code==='revoked'||code==='expired'?'pill-fail':code==='draining'||code==='CANCELLED'||code==='NO_ROUTE'||code==='NO_RULE_MATCH'||code==='CAPACITY_LIMIT'||code==='DEADLINE_EXCEEDED'?'pill-warn':'';}
</script>

<template>
  <AccessGuard :subject="target" :dirty="!!(Object.keys(accessDraft).length||changes.length)" :busy="savingAccess||savingPolicy" :save="saveAll" :discard="discardChanges"/>
  <section class="admin-page collaboration-view" data-testid="collaboration-view">
    <header class="page-head">
      <div class="head-text">
        <h2 class="page-title">{{t('collaboration.title')}}</h2>
        <p class="page-sub">{{scope.projectId?t('collaboration.clientEditing'):t('collaboration.uncheckedHint')}}</p>
      </div>
      <span class="target">{{target}}</span>
    </header>

    <SharingRisks v-if="scope.workspaceId && !scope.projectId" :key="scopeKey()" :api="api" :workspace-id="scope.workspaceId" />
    <nav v-if="scope.projectId" class="section-nav" :aria-label="t('collaboration.title')">
      <a v-for="section in sections" :key="section" :href="'#'+section" :aria-current="route?.hash==='#'+section?'location':undefined" @click="navigate($event,section)">{{t('collaboration.sections.'+section)}}</a>
    </nav>

    <p v-if="error||errorCode" class="alert" role="alert"><ExclamationCircleOutlined class="alert-icon" /><span>{{errorText}} <span v-if="errorCode">({{errorCode}})</span></span></p>

    <section v-if="accessPolicy" class="section" data-testid="collaboration-capability">
      <div class="section-head">
        <h3 class="section-title">{{t('collaboration.capability')}}</h3>
        <span class="pill">{{t('collaboration.currentRevision')}}: {{accessPolicy.revision}}</span>
      </div>
      <RevisionNotice v-if="staleDefaults" kind="defaults" @rebase="confirmDefaults" @discard="accessDraft={}"/>
      <PolicyLink v-if="accessPolicy.capabilities.some(row=>row.code.startsWith('sync.'))" data-testid="sync-defaults-link" :to="syncPath">{{t('paths.syncDefaults')}}</PolicyLink>
      <CollaborationAccessTable :rows="regularDefaults" :scope="scope" :defaults="accessPolicy.defaults" :saving="savingAccess" :draft="accessDraft" @save="saveAccessPolicy" @cancel="accessDraft={}"/>
      <div class="action-bar">
        <button data-testid="capability-reload" :disabled="savingAccess" @click="reloadAccessPolicy">{{t('collaboration.reload')}}</button>
      </div>
    </section>

    <section v-if="policy" id="policy" tabindex="-1" class="section" data-testid="collaboration-policy">
      <div class="section-head">
        <h3 class="section-title">{{t('collaboration.policyTitle')}}</h3>
        <span class="pill">{{t('collaboration.currentRevision')}}: {{policy.revision}}</span>
        <span class="pill">{{t('collaboration.projectionRevision')}}: {{policy.projectionRevision}}</span>
      </div>
      <SharingUsage v-if="scope.workspaceId && scope.projectId && managed" :key="scopeKey() + ':' + policy.identity.effectiveDigest" :api="api" :workspace-id="scope.workspaceId" :project-id="scope.projectId"/>
      <RevisionNotice v-if="stalePolicy" kind="policy" @rebase="confirmPolicy" @discard="draft={}"/>
      <CollaborationPolicyTable :policy="policy" :draft="draft" />
      <PolicyChanges :scope="scope" :changes="changes" kind="collaboration" :busy="savingPolicy" @cancel="draft={}"/>
      <div class="action-bar">
        <button class="primary-action" data-testid="collaboration-policy-save" :aria-busy="savingPolicy" :aria-label="t('collaboration.savePolicyLabel')" :disabled="savingPolicy" @click="savePolicy">{{ t(savingPolicy ? 'common.saving' : 'collaboration.save') }}</button>
        <button data-testid="collaboration-policy-reload" :disabled="savingPolicy" @click="reloadPolicy">{{t('collaboration.reload')}}</button>
      </div>

      <h4 class="sub-title">{{t('collaboration.resources')}}</h4>
      <p class="hint">{{t('collaboration.resourceHint')}}</p>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{{t('collaboration.parameter')}}</th>
              <th scope="col">{{t('collaboration.value')}}</th>
              <th scope="col">{{t('collaboration.range')}}</th>
              <th scope="col">{{t('collaboration.source')}}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(fact,key) in policy.resources.recommendations" :key="key">
              <th scope="row">{{coded('collaboration.resourceLabels.recommendations_',key)}}</th>
              <td class="num">{{fact.value}} {{coded('collaboration.units.',fact.unit)}}</td>
              <td class="num muted">{{fact.minimum}}–{{fact.maximum}} {{coded('collaboration.units.',fact.unit)}}</td>
              <td><span class="pill pill-info">{{t('collaboration.recommendation')}}</span></td>
            </tr>
            <template v-for="group in ['externalLimits','applicationSettings'] as const" :key="group">
              <tr v-for="(fact,key) in policy.resources[group]" :key="key">
                <th scope="row">{{coded('collaboration.resourceLabels.'+group+'_',key)}}</th>
                <td class="num">{{display(fact.value)}} <span v-if="fact.value!==null">{{coded('collaboration.units.',fact.unit)}}</span></td>
                <td class="muted">{{t('collaboration.deploymentOnly')}}</td>
                <td><span class="pill pill-warn">{{t('collaboration.sources.deployment')}}</span></td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>

      <details class="identity-details">
        <summary>{{t('collaboration.identity')}} {{policy.identity.effectiveDigest.slice(0,12)}}…</summary>
        <dl class="kv">
          <dt>{{t('collaboration.deploymentIdentity')}}</dt>
          <dd><code>{{policy.identity.deploymentDigest}}</code></dd>
          <dt>{{t('collaboration.effectiveIdentity')}}</dt>
          <dd><code>{{policy.identity.effectiveDigest}}</code></dd>
        </dl>
        <ul class="lineage">
          <li v-for="item in policy.identity.lineage" :key="item.scope">
            <span class="pill">{{t(`collaboration.sources.${item.scope}`)}}</span>
            <span class="mono">{{item.workspaceId}} / {{item.projectId}}</span>
            <span class="num">{{t('collaboration.currentRevision')}} {{item.revision}}</span>
            <span class="num">{{t('collaboration.projectionRevision')}} {{item.projectionRevision}}</span>
          </li>
        </ul>
      </details>
    </section>

    <section v-if="scope.projectId && (sections.includes('sharing')||sections.includes('mock'))" id="sharing" tabindex="-1" class="section" data-testid="collaboration-sharing" @keydown.esc="backToCopies">
      <div class="section-head">
        <h3 class="section-title">{{t('collaboration.sharingTitle')}}</h3>
        <select v-if="!mockOnly" v-model="kindFilter" data-testid="filter-kind" :aria-label="t('collaboration.copyFacts.kind')" @change="loadPublications()">
          <option value="">{{ t('collaboration.copyFacts.all') }}</option>
          <option v-for="kind in ['document','report','debug-history','mock']" :key="kind" :value="kind">{{ codeLabel(kind) }}</option>
        </select>
        <button data-testid="publications-load" :disabled="!!submitting" @click="loadPublications(undefined,false,true)">{{t('collaboration.loadPublications')}}</button>
        <span v-if="oneTime" role="status">{{ locale.startsWith("en") ? "Refreshing clears the one-time access information." : "刷新会清除一次性访问信息。" }}</span>
      </div>
      <p class="hint">{{t('collaboration.clientEditing')}}</p>
      <p v-if="mockOnly && publications && selected?.kind!=='mock' && !publications.items.some(r=>r.kind==='mock')" id="mock" tabindex="-1" role="status">{{ t(publications.nextCursor?'scope.moreMock':'scope.mockEmpty') }}</p>
      <p v-if="journalUnavailable" role="alert">{{ t('collaboration.journalUnavailable') }}</p>
      <div v-for="entry in pendingIntents" :key="entry.intent" class="action-bar">
        <template v-if="submitting !== entry.intent">
          <span>{{ t('collaboration.uncertainGrant') }} · {{ t('collaboration.copyNumber', { id: entry.publication }) }} · {{ t(entry.grant ? 'collaboration.rotate' : 'collaboration.createGrant') }} {{ entry.grant }}</span>
          <time>{{ time(entry.startedAt) }}</time>
          <button data-testid="grant-reconcile" :disabled="!!submitting" @click="reconcileGrant(entry.publication)">{{ t('collaboration.reconcile') }}</button>
        </template>
      </div>
      <p v-if="reconciled" class="notice" role="status">{{ t('collaboration.grantReconciled') }} · {{ t('collaboration.copyNumber', { id: reconciled.publication }) }} · {{ t('collaboration.authorization') }} {{ reconciled.grant }} · {{ t('collaboration.currentRevision') }} {{ reconciled.revision }}</p>
      <p v-if="!publications?.items.length" role="status">{{ t(kindFilter && publicationState === 'loaded' ? 'collaboration.copyFacts.empty' : 'collaboration.directory.' + publicationState) }}</p>
      <ul class="publication-list">
        <li v-for="row in publications?.items.filter(r=>!mockOnly||r.kind==='mock')" :key="row.id" :class="{ 'is-selected': selected?.id === row.id }">
          <button class="publication-pick" :data-testid="`publication-select-${row.id}`" @click="choosePublication(row, $event)"><template v-if="row.title">{{row.title}} · </template>v{{row.version}} · {{codeLabel(row.kind)}} · {{codeLabel(row.trust)}}</button>
          <span class="publication-time num">{{time(row.createdAt)}}</span>
          <span>{{ t('collaboration.copyFacts.by',{id:row.createdBy}) }} · {{ t('collaboration.copyFacts.source',{revision:row.source.revision}) }}</span>
          <span v-if="row.apiCount !== undefined">{{ t('collaboration.copyFacts.apis',{count:row.apiCount}) }}</span>
          <span v-if="row.activeExternalGrants !== undefined">{{ t('collaboration.copyFacts.grants',{count:row.activeExternalGrants}) }}</span>
          <details class="publication-details">
            <summary>{{t('collaboration.identity')}} {{row.digest.slice(0,12)}}…</summary>
            <code class="digest">{{row.digest}}</code>
            <dl class="kv">
              <dt>{{t('collaboration.source')}}</dt>
              <dd>{{codeLabel(row.source.kind)}} · {{row.source.revision}}</dd>
              <dt>{{t('collaboration.sourceDigest')}}</dt>
              <dd><code>{{row.source.digest}}</code></dd>
            </dl>
          </details>
        </li>
      </ul>
      <span v-if="publications?.nextCursor && !publications.items.length" role="status">{{ t('collaboration.moreAvailable') }}</span>
      <button v-if="publicationStack.length" data-testid="publications-prev" @click="loadPublications(publicationStack.at(-1), true)">{{ t('collaboration.directory.back') }}</button>
      <button v-if="publications?.nextCursor" data-testid="publications-next" @click="loadPublications(publications.nextCursor)">{{t('collaboration.nextPage')}}</button>

      <div v-if="selected" class="selected-panel">
        <button data-testid="back-to-copies" @click="backToCopies">{{ t('collaboration.copyFacts.back') }}</button>
        <template v-if="publicationDetails && 'artifact' in publicationDetails">
          <p>{{ t(selected.kind === 'document' ? 'collaboration.reader.version' : 'collaboration.copyFacts.report', { id:selected.id, version:selected.version, revision:selected.source.revision }) }}</p>
          <PublicationOrigin :api="api" :scope="scope" :copy="publicationDetails" />
          <PublicationContent :key="selected.id" :artifact="publicationDetails.artifact" />
          <button data-testid="copy-member" @click="copyMember">{{ t('collaboration.copyMember') }}</button>
          <span v-if="memberFeedback" role="status">{{ t('collaboration.' + memberFeedback) }}</span>
        </template>
        <template v-if="mayGrantSelected">
        <ConfirmChange v-if="grantTarget" :test-id="'grant-' + grantTarget.action"
          :action="t(grantTarget.action === 'rotate' ? 'collaboration.confirmRotate' : 'collaboration.confirmRevoke')"
          :prompt="t(grantTarget.action === 'rotate' ? 'collaboration.rotatePrompt' : 'collaboration.revokePrompt',
            { publication: selected.id, grant: grantTarget.row.id }) + ' ' + t('collaboration.revokeDetails',
            { user: grantTarget.row.responsibleId, time: time(grantTarget.row.expiresAt) })"
          @cancel="grantTarget = null" @confirm="confirmGrantChange" />
        <h4 data-testid="selected-publication">v{{selected.version}} · {{t('collaboration.currentRevision')}} {{selected.revision}}</h4>
        <p class="hint">{{t('collaboration.revokeHint')}}</p>
        <p v-if="refreshNeeded||pendingSelected" class="notice" role="status">{{t('collaboration.directoryRefreshNeeded')}}</p>

        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{{t('collaboration.authorization')}}</th>
                <th scope="col">{{t('collaboration.state')}}</th>
                <th scope="col">{{t('collaboration.responsible')}}</th>
                <th scope="col">{{t('collaboration.expiry')}}</th>
                <th scope="col">{{t('collaboration.currentRevision')}}</th>
                <th scope="col">{{t('collaboration.actions')}}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in grantPage?.items" :key="row.id" :data-testid="`grant-${row.id}`">
                <th scope="row">{{row.id}} · {{codeLabel(row.purpose)}} / {{codeLabel(row.audience)}}<small class="mono">{{row.publicId??row.memberPath}}</small></th>
                <td>
                  <span class="pill" :class="stateClass(row.state)">{{codeLabel(row.state)}}</span>
                  <p v-if="row.purpose==='view' && row.audience==='external'" data-testid="grant-download-state">
                    {{ describeGrantDownload(grantDownloadFacts(row,selected.enabled,currentConstraints),locale.startsWith('en')) }}
                    <template v-if="grantDownloadFacts(row,selected.enabled,currentConstraints).source">
                      · {{ t('collaboration.sources.'+grantDownloadFacts(row,selected.enabled,currentConstraints).source) }}
                    </template>
                  </p>
                  <p v-if="row.reason" class="reason">{{codeLabel(row.reason)}}</p>
                </td>
                <td class="num">{{row.responsibleId}} · {{t('collaboration.responsibilityEpoch')}} {{row.responsibilityEpoch}}</td>
                <td class="num">{{time(row.expiresAt)}}</td>
                <td class="num">{{row.revision}} · {{t('collaboration.generation')}} {{row.generation}}</td>
                <td class="row-actions">
                  <button :data-testid="`grant-rotate-${row.id}`" :disabled="!canRotate(row) || revoking || !!submitting || !!pendingSelected || journalUnavailable || !userId" @click="askGrantChange('rotate', row)">{{t('collaboration.rotate')}}</button>
                  <button class="danger-action" :data-testid="`grant-revoke-${row.id}`" :disabled="revoking || row.reason === 'revoked'" @click="askGrantChange('revoke', row)">{{t('collaboration.revoke')}}</button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <span v-if="grantPage?.nextCursor && !grantPage.items.length" role="status">{{ t('collaboration.moreAvailable') }}</span>
        <p v-if="!grantPage?.items.length && !refreshNeeded" role="status">{{ t('collaboration.directory.' + grantState) }}</p>
        <button v-if="grantStack.length" data-testid="grants-prev" @click="nextGrants(grantStack.at(-1), true)">{{ t('collaboration.directory.back') }}</button>
        <button v-if="grantPage?.nextCursor" data-testid="grants-next" @click="nextGrants(grantPage.nextCursor)">{{t('collaboration.nextPage')}}</button>
        <p v-if="grantPage && (isMock || audience === 'external')" class="hint">{{t('collaboration.durationHint')}} 60000–{{grantPage.constraints.maxShareDurationMs.value}} {{t('collaboration.units.milliseconds')}} · {{coded('collaboration.sources.',grantPage.constraints.maxShareDurationMs.source)}}</p>

        <div class="grant-form">
          <label v-if="isMock || audience === 'external'" class="field">
            <span class="field-label">{{t('collaboration.duration')}}</span>
            <input type="number" step="any" v-model.number="displayedDuration" :min="60000 / unit" data-testid="grant-duration"/>
            <select v-model.number="unit" :aria-label="t('collaboration.linkTools.unit')" data-testid="grant-unit">
              <option v-for="(factor, code) in units" :key="code" :value="factor">{{ t('collaboration.linkTools.' + code) }}</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">{{t('collaboration.audience')}}</span>
            <select v-model="audience" data-testid="grant-audience">
              <option value="members">{{codeLabel('members')}}</option>
              <option value="external" :disabled="!currentConstraints?.externalSharingAllowed.value">{{codeLabel('external')}}</option>
            </select>
          </label>
          <p v-if="!isMock && audience === 'members'">{{ t('collaboration.memberHint') }}</p>
          <label v-if="!isMock && audience === 'external'" class="field check">
            <input type="checkbox" v-model="confirmedContent" :disabled="!publicationDetails" data-testid="confirm-content"/>
            <span class="field-label">{{ t('collaboration.confirmContent', { id: selected.id }) }}</span>
          </label>
          <label v-if="!isMock && audience === 'external'" class="field check">
            <input type="checkbox" v-model="download" :disabled="!currentConstraints?.externalDownloadAllowed.value"  data-testid="grant-download"/>
            <span class="field-label">{{t('collaboration.download')}}</span>
          </label>
          <label v-if="departedOwner && (isMock || audience === 'external')" class="field check">
            <input type="checkbox" v-model="acceptsResponsibility" data-testid="confirm-responsibility"/>
            <span>{{ t('collaboration.acceptResponsibility', { user: incoming.userId, id: selected.id }) }}</span>
          </label>
          <div class="row-actions">
            <button v-if="isMock || audience === 'external'" data-testid="grant-create" :disabled="!canIssue || !!submitting || !!pendingSelected || journalUnavailable || !userId" @click="createGrant">{{t('collaboration.createGrant')}}</button>
            <button data-testid="grants-refresh" :disabled="!!submitting" @click="refreshGrants">{{t('collaboration.reload')}}</button>

          </div>
        </div>
        <div v-if="oneTime" class="one-time" data-testid="grant-reply">
          <p class="one-time-note">{{t(oneTime.key?'collaboration.onceOnly':'collaboration.secretUnavailable')}}</p>
          <p v-if="oneTime.audience === 'members' && oneTime.purpose === 'call'">{{ t('collaboration.linkTools.identity') }}</p>
          <button v-if="oneTime.key && (oneTime.baseUrl || oneTime.publicUrl)" data-testid="copy-grant" @click="copyGrant">{{ t('collaboration.linkTools.copy') }}</button>
          <span v-if="copyFeedback" role="status">{{ t('collaboration.' + copyFeedback) }}</span>
          <output v-if="oneTime.key" class="secret">{{oneTime.key}}</output>
          <p class="num">{{oneTime.publicUrl??oneTime.baseUrl??oneTime.memberPath}}</p>
          <p class="num">{{t('collaboration.expiry')}}: {{time(oneTime.expiresAt)}}</p>
        </div>

        </template>
        <section v-if="selected.kind==='mock'" id="mock" tabindex="-1" class="section mock-section" data-testid="shared-mock">
          <h4 class="sub-title">{{t('collaboration.mockTitle')}}</h4>
          <p data-testid="mock-object-state">{{t(selected.enabled?'collaboration.mockObjectEnabled':'collaboration.mockObjectDisabled')}} · {{t(publicationDetails?'collaboration.mockReplySource':'collaboration.mockDirectorySource')}}</p>
          <p class="hint">{{t('collaboration.mockReadinessHint')}}</p>
          <p v-if="publicationDetails&&'activity' in publicationDetails&&publicationDetails.activity">{{t('collaboration.mockActivity.'+publicationDetails.activity.state)}} · {{t('collaboration.activeRequests')}}: {{publicationDetails.activity.activeRequests}}</p>
          <p v-else class="muted">{{t('collaboration.notCollected')}}</p>
          <ConfirmChange v-if="mockTarget" test-id="mock-switch"
            :action="t(mockTarget.enabled ? 'collaboration.disableMock' : 'collaboration.enableMockNow')"
            :prompt="t(mockTarget.enabled ? 'collaboration.mockReview.disable' : 'collaboration.mockReview.enable',
              { id:mockTarget.id, version:mockTarget.version, policy:mockTarget.policyRevision })"
            @cancel="mockTarget = null" @confirm="setMock" />
          <button data-testid="mock-enable" :disabled="!hasCapability('mock.manage')" @click="mockTarget = selected">{{t(selected.enabled?'collaboration.disableMock':'collaboration.enableMockNow')}}</button>
          <fieldset class="filters">
            <legend>{{t('collaboration.logFilters')}}</legend>
            <label class="field"><span class="field-label">{{t('collaboration.ruleId')}}</span><input v-model="logFilters.object" data-testid="logs-object"/></label>
            <label class="field"><span class="field-label">{{t('collaboration.grantPublicId')}}</span><input v-model="logFilters.actor" data-testid="logs-actor"/></label>
            <MetadataRange prefix="logs" :filters="logFilters" :page-size="pageSize"/>
          </fieldset>
          <p v-if="logProblem" class="alert" role="alert">{{t('paths.'+logProblem)}}</p>
          <button type="button" @click="logSearch.reset()">{{t('paths.reset')}}</button>
          <button data-testid="mock-logs-load" :disabled="!hasCapability('mock.logs.read')" @click="readLogs()">{{t('collaboration.readLogs')}}</button>
          <div v-if="logsPage" data-testid="logs-visible">
            <p class="meta-line"><span data-testid="logs-loaded">{{logsPage.items.length}}</span> {{t('collaboration.units.items')}} · {{t('collaboration.scanned')}} {{logsPage.scannedCount}} / {{logsPage.pageLimit}}</p>
            <p class="hint">{{t('collaboration.logStates.'+logsPage.state)}}</p>
            <p class="hint">{{t('collaboration.discarded')}}: {{logsPage.discarded}} · {{t('collaboration.logMax')}}: {{logsPage.maxEntries}} · {{t('collaboration.retention')}}: {{logsPage.retentionMs}} {{t('collaboration.units.milliseconds')}}</p>
            <div class="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{{t('paths.time')}}</th>
                    <th scope="col">{{t('collaboration.route')}}</th>
                    <th scope="col">{{t('collaboration.ruleId')}}</th>
                    <th scope="col">{{t('collaboration.httpStatus')}}</th>
                    <th scope="col">{{t('collaboration.duration')}}</th>
                    <th scope="col">{{t('collaboration.state')}}</th>
                    <th scope="col">{{t('collaboration.grantPublicId')}}</th>
                    <th scope="col">{{t('collaboration.requestId')}}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in logsPage.items" :key="row.id">
                    <td class="num"><time :datetime="row.time" :title="row.time">{{time(row.time)}}</time></td>
                    <td class="mono">{{row.method}} {{row.routeTemplate??t('collaboration.notCollected')}}</td>
                    <td class="mono">{{row.ruleId??t('collaboration.notCollected')}}</td>
                    <td class="num">{{row.status===0?t('collaboration.noHttpResponse'):row.status}}</td>
                    <td class="num">{{row.durationMs}} {{t('collaboration.units.milliseconds')}}</td>
                    <td><span class="pill" :class="stateClass(row.reason)">{{codeLabel(row.reason)}}</span></td>
                    <td class="mono">{{row.grantPublicId??t('collaboration.notCollected')}}</td>
                    <td class="mono">{{row.requestId??t('collaboration.notCollected')}}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <span v-if="logsPage.nextCursor && !logsPage.items.length" role="status">{{ t('collaboration.moreAvailable') }}</span>
            <button v-if="logsPage.nextCursor" data-testid="logs-next" @click="readLogs(logsPage.nextCursor)">{{t('collaboration.nextPage')}}</button>
          </div>
        </section>
      </div>
    </section>

    <section v-if="scope.projectId && sections.includes('audit')" id="audit" tabindex="-1" class="section">
      <div class="section-head">
        <h3 class="section-title">{{t('collaboration.auditTitle')}}</h3>
      </div>
      <p class="hint">{{t('collaboration.auditHint')}}</p>
      <fieldset class="filters">
        <legend>{{t('collaboration.auditFilters')}}</legend>
        <label v-if="names.size>15" class="field"><span class="field-label">{{t('scheduling.memberFilter')}}</span>
          <input type="search" v-model="memberSearch" data-testid="audit-member-search"/>
        </label>
        <label class="field"><span class="field-label">{{t('paths.actor')}}</span>
          <select v-model="auditFilters.actor" data-testid="audit-actor">
            <option value="">{{t('paths.all')}}</option>
            <option v-for="id in actors" :key="id" :value="id">{{actorLabel(id)}}</option>
            <option value="other">{{t('paths.otherActor')}}</option>
          </select>
        </label>
        <label v-if="auditFilters.actor==='other'" class="field"><span class="field-label">{{t('paths.actorId')}}</span>
          <input v-model="auditFilters.otherActor" inputmode="numeric" data-testid="audit-other-actor"/>
        </label>
        <label class="field"><span class="field-label">{{t('paths.object')}}</span>
          <select v-model="auditFilters.object" data-testid="audit-object">
            <option value="">{{t('paths.all')}}</option>
            <option v-for="[id,label] in auditObjects" :key="id" :value="id">{{label}}</option>
            <option value="other">{{t('paths.otherObject')}}</option>
          </select>
        </label>
        <template v-if="auditFilters.object==='other'">
          <label class="field"><span class="field-label">{{t('paths.objectKind')}}</span>
            <select v-model="auditFilters.kind" data-testid="audit-kind">
              <option v-for="kind in objectKinds.filter(k=>k!=='PROJECT')" :key="kind" :value="kind">{{objectLabel(kind)}}</option>
            </select>
          </label>
          <label class="field"><span class="field-label">{{t('paths.objectId')}}</span>
            <input v-model="auditFilters.otherObject" inputmode="numeric" data-testid="audit-other-object"/>
          </label>
        </template>
        <MetadataRange prefix="audit" :filters="auditFilters" :page-size="pageSize"/>
        <label v-if="auditPage" class="field"><span class="field-label">{{t('paths.event')}}</span>
          <select v-model="auditEvent" data-testid="audit-event">
            <option value="">{{t('paths.all')}}</option>
            <option v-for="event in events" :key="event" :value="event">{{classification(event)}}</option>
          </select>
        </label>
      </fieldset>
      <p v-if="directoryFailed" class="hint">{{t('paths.unavailableMembers')}}</p>
      <p v-if="auditDenied" class="alert" role="alert">{{t('collaboration.denials.audit_not_allowed')}}</p>
      <p v-if="auditProblem" class="alert" role="alert">{{t('paths.'+auditProblem)}}</p>
      <div class="action-bar">
        <button data-testid="audit-load" :disabled="auditBusy||!auditDenied&&access!==null&&!hasCapability('audit.read')" @click="readAudit()">{{t('collaboration.readAudit')}}</button>
        <button v-if="auditPage" type="button" data-testid="audit-discover" :disabled="auditBusy||discovering||exporting" @click="scanAudit(false)">{{locale==='en'?'Load all event types':'加载全部事件类型'}}</button>
        <button v-if="auditPage" type="button" data-testid="audit-export" :disabled="auditBusy||discovering||exporting" @click="scanAudit(true)">{{locale==='en'?'Export filtered metadata':'导出筛选摘要'}}</button>
        <button type="button" @click="resetAudit">{{t('paths.reset')}}</button>
      </div>
      <div v-if="auditPage" data-testid="audit-visible">
        <p v-if="auditPage.accessDetails">{{t('collaboration.accessObservations')}}: {{t('collaboration.accessObservationStates.'+auditPage.accessDetails.state)}} · {{t('collaboration.retention')}} {{auditPage.accessDetails.retentionMs}} ms</p>
        <p>{{t('collaboration.scanned')}} <span data-testid="audit-loaded">{{auditPage.scannedCount}}</span> / {{auditPage.pageLimit}}</p>
        <p v-if="!auditRows.some(visibleEvent)" role="status">{{t('paths.emptyEvents')}}</p>
        <section v-for="domain in ['access','execution','collaboration'] as const" :key="domain" v-show="auditPage[domain].some(visibleEvent)" class="audit-domain">
          <h4 class="sub-title">{{t('collaboration.auditDomains.'+domain)}}</h4>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{{t('paths.time')}}</th>
                  <th scope="col">{{t('paths.actor')}}</th>
                  <th scope="col">{{t('paths.object')}}</th>
                  <th scope="col">{{t('collaboration.action')}}</th>
                  <th scope="col">{{t('collaboration.currentRevision')}}</th>
                  <th scope="col">{{t('collaboration.details')}}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in auditPage[domain].filter(visibleEvent)" :key="row.id">
                  <td class="num"><time :datetime="row.time" :title="row.time">{{time(row.time)}}</time><br>#{{row.id}}</td>
                  <td>{{actorLabel(row.actorId)}}</td>
                  <td>{{describeObject(row.objectKind,row.objectId)}}</td>
                  <td>{{classification(row.action)}}</td>
                  <td class="num">{{row.revision??t('collaboration.notCollected')}}</td>
                  <td class="detail-cell">
                    <template v-if="'locations'in row">
                      <p>{{classification(row.summary)}} · {{t('collaboration.agent')}}: {{row.agentId??t('collaboration.notCollected')}}</p>
                      <span v-if="row.locations===null" class="muted">{{t('collaboration.notCollected')}}</span>
                      <span v-else-if="row.locations.length===0" class="muted">{{t('collaboration.noChangedLocations')}}</span>
                      <ul v-else class="location-list">
                        <li v-for="(location,index) in row.locations" :key="index"><code>{{escapedLocation(location)}}</code></li>
                      </ul>
                      <details>
                        <summary>{{t('collaboration.beforeAfter')}}</summary>
                        <dl class="kv">
                          <dt>{{t('collaboration.before')}}</dt>
                          <dd><code>{{row.beforeRevision??t('collaboration.notCollected')}}</code></dd>
                          <dt>{{t('collaboration.after')}}</dt>
                          <dd><code>{{row.afterRevision??t('collaboration.notCollected')}}</code></dd>
                        </dl>
                      </details>
                    </template>
                    <span v-else>{{row.reason===null?t('collaboration.notCollected'):classification(row.reason)}}</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <span v-if="auditPage.nextCursor && !auditRows.some(visibleEvent)" role="status">{{ t('collaboration.moreAvailable') }}</span>
        <button v-if="auditPage.nextCursor" :disabled="auditBusy||discovering||exporting" data-testid="audit-next" @click="readAudit(nextAuditCursor())">{{t('collaboration.nextPage')}}</button>
      </div>
      <details v-if="auditPage" class="raw-security-records" data-testid="audit-raw">
        <summary>{{t('collaboration.rawRecords')}}</summary>
        <pre>{{JSON.stringify(auditPage,null,2)}}</pre>
      </details>
    </section>

    <section v-if="deployment" class="section" data-testid="collaboration-deployment">
      <div class="section-head">
        <h3 class="section-title">{{t('collaboration.deploymentTitle')}}</h3>
        <span class="pill" :class="deployment.runtime.health==='unchecked'?'pill-warn':''">{{t(`collaboration.runtimeStates.${deployment.runtime.health}`)}}</span>
        <span class="pill">{{t('collaboration.expectedProtocol')}}: {{deployment.runtime.expectedProtocolVersion}}</span>
      </div>
      <p class="hint">{{t('collaboration.uncheckedHint')}}</p>
      <dl class="kv">
        <dt>{{t('collaboration.boundPort')}}</dt>
        <dd class="num">{{deployment.publicAccess.boundPort===null?t('collaboration.unbound'):deployment.publicAccess.boundPort}}</dd>
        <dt>{{t('collaboration.originConfigured')}}</dt>
        <dd>{{display(deployment.publicAccess.originConfigured)}}</dd>
        <dt>{{t('collaboration.savedOriginStatus')}}</dt>
        <dd>{{t('collaboration.originStatuses.'+deployment.publicAccess.originStatus)}}</dd>
        <dt>{{t('collaboration.savedManagementOriginStatus')}}</dt>
        <dd>{{t('collaboration.originStatuses.'+deployment.publicAccess.managementOriginStatus)}}</dd>
        <dt>{{t('collaboration.reconciled')}}</dt>
        <dd>{{display(deployment.publicAccess.startupReconciled)}}</dd>
      </dl>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{{t('collaboration.parameter')}}</th>
              <th scope="col">{{t('collaboration.local')}}</th>
              <th scope="col">{{t('collaboration.default')}}</th>
              <th scope="col">{{t('collaboration.range')}}</th>
              <th scope="col">{{t('collaboration.source')}}</th>
              <th scope="col">{{t('collaboration.effect')}}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="field in deployment.fields" :key="field.code">
              <th scope="row">{{coded('collaboration.deploymentFields.',field.code.replaceAll('.','_'))}}</th>
              <td class="mono">{{deploymentValue(field.code)}}</td>
              <td>{{display(field.defaultValue==='true'?true:field.defaultValue==='false'?false:field.defaultValue)}}</td>
              <td class="num muted range-cell">{{field.minimum}}–{{field.maximum}} {{coded('collaboration.deploymentUnits.',field.unit)}}<p class="constraint">{{coded('collaboration.deploymentConstraints.',field.constraint)}}</p></td>
              <td><span class="pill pill-warn">{{t('collaboration.sources.deployment')}}</span></td>
              <td class="muted">{{t('collaboration.restartRequired')}}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4 class="sub-title">{{t('collaboration.resourceMetadataTitle')}}</h4>
      <p class="hint">{{t('collaboration.resourceDefaultHint')}}</p>
      <p class="hint">{{t('collaboration.resourceCombinations.'+deployment.resourceConstraint)}}</p>
      <div class="table-scroll">
        <table class="resource-metadata">
          <thead>
            <tr>
              <th scope="col">{{t('collaboration.parameter')}}</th>
              <th scope="col">{{t('collaboration.default')}}</th>
              <th scope="col">{{t('collaboration.value')}}</th>
              <th scope="col">{{t('collaboration.range')}}</th>
              <th scope="col">{{t('collaboration.source')}}</th>
              <th scope="col">{{t('collaboration.effect')}}</th>
              <th scope="col">{{t('collaboration.permissionReason')}}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in deployment.resources" :key="row.code" :data-testid="`deployment-resource-${row.code}`">
              <th scope="row">{{row.code==='nodeCacheBytes'?t('collaboration.nodeCache'):coded('collaboration.resourceLabels.',row.code.replaceAll('.','_'))}}</th>
              <td class="num">{{display(row.defaultValue)}}<span v-if="row.defaultValue!==null"> {{coded('collaboration.units.',row.unit)}}</span></td>
              <td class="num">{{display(row.value)}}<span v-if="row.value!==null"> {{coded('collaboration.units.',row.unit)}}</span></td>
              <td class="num muted">{{row.minimum}}–{{row.maximum===null?t('collaboration.noStandaloneMaximum'):row.maximum}} {{coded('collaboration.units.',row.unit)}}</td>
              <td><span class="pill" :class="row.source==='deployment'?'pill-warn':''">{{t('collaboration.sources.'+row.source)}}</span></td>
              <td class="muted">{{t('collaboration.resourceEffects.'+row.effect)}}</td>
              <td class="constraint">{{t('collaboration.resourceConstraints.'+row.constraint)}}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.collaboration-view { min-width: 0; max-width: 100%; }
.head-text { min-width: 0; }
.target{color:var(--text-secondary);font-size:var(--font-size-sm);overflow-wrap:anywhere}
.section-nav { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 0 12px; border-bottom: 1px solid var(--divider); }
.section-nav a { padding: 4px 10px; border-radius: var(--radius-full); font-size: var(--font-size-sm); color: var(--text-muted); }
.section-nav a[aria-current],.section-nav a:hover { color: var(--accent); background: var(--accent-weak); }
.section { margin-top: 20px; scroll-margin-top: 16px; }
.section-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.section-title { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.sub-title { margin: 16px 0 6px; font-size: var(--font-size-md); font-weight: 600; }
.alert { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 12px; font-size: var(--font-size-md); }
.alert-icon { flex: none; margin-top: 3px; }
.hint { margin: 0 0 8px; }
.muted { color: var(--text-muted); }
.num { font-variant-numeric: tabular-nums; }
.mono { font-family: var(--font-mono); font-size: var(--font-size-sm); }
.notice { margin: 0 0 8px; }
.action-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.row-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.publication-list { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 6px; }
.publication-list > li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg);
}
.publication-list > li.is-selected { border-color: var(--accent-border); background: var(--accent-weak); box-shadow: inset 3px 0 0 var(--accent); }
.publication-pick { font-weight: 600; }
.publication-time { color: var(--text-muted); font-size: var(--font-size-sm); }
.publication-details { flex: 1 1 260px; margin: 0; border: 0; background: transparent; padding: 0; }
.publication-details > summary { font-size: var(--font-size-sm); }
.digest { display: block; margin: 6px 0; overflow-wrap: anywhere; }
.selected-panel { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--divider); }
.selected-panel > h4 { margin: 0 0 6px; font-size: var(--font-size-md); }
.reason { margin: 4px 0 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.grant-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px; margin: 12px 0; padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.field-label { font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.field.check { flex-direction: row; align-items: center; gap: 6px; }
.field input,
.field select { min-width: 160px; }
.filters { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr)); min-width:0; align-items:end; gap:12px; margin:12px 0; padding:12px; background:var(--subtle); }
.filters .field :is(input,select){min-width:0;width:100%;box-sizing:border-box;}
.one-time { margin: 12px 0; padding: 12px; border: 1px solid var(--warn-border); border-radius: var(--radius-md); background: var(--warn-weak); }
.one-time p { margin: 0 0 4px; }
.one-time-note { font-weight: 600; color: var(--warn); }
.secret { display: block; margin: 6px 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg); font-family: var(--font-mono); overflow-wrap: anywhere; }
.mock-section { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--divider); }
.meta-line { margin: 0 0 6px; font-variant-numeric: tabular-nums; }
.audit-domain { margin-top: 12px; }
.detail-cell { min-width: 240px; max-width: 420px; white-space: normal; }
.detail-cell p { margin: 0 0 4px; }
.location-list { margin: 0 0 6px; padding-left: 16px; }
.location-list code { overflow-wrap: anywhere; }
.raw-security-records pre { max-height: 400px; overflow: auto; }
.range-cell { white-space: normal; max-width: 320px; }
.constraint { margin: 4px 0 0; font-size: var(--font-size-sm); color: var(--text-muted); white-space: normal; }
.identity-details { margin-top: 12px; }
.lineage { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 4px; }
.lineage li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.table-scroll { max-width: 100%; overflow: auto; }
table { width: 100%; min-width: 900px; border-collapse: separate; border-spacing: 0; }
thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  height: 30px;
  padding: 0 12px;
  border-bottom: 1px solid var(--border);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  text-align: left;
  white-space: nowrap;
}
tbody th,
tbody td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--divider);
  text-align: left;
  vertical-align: top;
  white-space: nowrap;
}
tbody th[scope="row"] { font-weight: 600; }
tbody th[scope="row"] small { display: block; margin-top: 2px; font-weight: 400; color: var(--text-muted); }
tbody tr:hover > th,
tbody tr:hover > td { background: var(--hover); }
tbody tr:last-child > th,
tbody tr:last-child > td { border-bottom: 0; }
.resource-metadata { min-width: 1180px; }
.resource-metadata tbody td:nth-child(6) { white-space: normal; max-width: 220px; }
.resource-metadata .constraint { min-width: 260px; }
</style>
