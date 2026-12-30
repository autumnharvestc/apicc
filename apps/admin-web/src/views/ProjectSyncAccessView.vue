<script setup lang="ts">
import {ref,computed,watch,onBeforeUnmount,inject} from 'vue';
import {routeLocationKey,routerKey} from 'vue-router';
import {accessPath} from '../api/collaboration.js';
import {usePolicyTarget} from '../composables/policyTarget.js';
import AccessGuard from '../components/AccessGuard.vue';
import PolicyLink from '../components/PolicyLink.vue';
import { projectAccess, projectRights } from '../composables/projectRights.js';
import {useI18n} from 'vue-i18n';
import type {SyncSource,SyncCheckLookup} from '@apitern/execution/contract';
import type {AdminClient} from '../api/client.js';
import {createCollaborationApi,type AccessScope,type AccessPolicy,type CapabilityMode,type ManagementProject} from '../api/collaboration.js';
import {createSynchronizationApi} from '../api/synchronization.js';
import {LoadingOutlined,ReloadOutlined} from '@ant-design/icons-vue';
import CollaborationAccessTable from '../components/CollaborationAccessTable.vue';
const props=defineProps<{client:AdminClient;workspaceId:string;projectId?:string}>();
const {t,te}=useI18n();const sync=createSynchronizationApi(props.client),api=createCollaborationApi(props.client);
const finiteCodes=['sync.manage','sync.check','sync.apply'] as const;
const context = inject(projectAccess, null);
const rights = computed(() => projectRights(access.value));
const access=ref<Awaited<ReturnType<typeof api.access>>|null>(null),policy=ref<AccessPolicy|null>(null),directory=ref<ManagementProject[]>([]);
const sources=ref<SyncSource[]>([]),materials=ref<Awaited<ReturnType<typeof sync.materials>>>([]),checks=ref<Record<string,SyncCheckLookup>>({});
const audit=ref<Awaited<ReturnType<typeof api.audit>>|null>(null),draft=ref<Record<string,CapabilityMode>>({});
const errors=ref<Record<string,string>>({}),busy=ref(false),conflict=ref(false),uncertain=ref(false);let generation=0,auditGeneration=0;
const policyLoading=ref(false),policyNeedsReload=ref(false);let policyReadSequence=0;
const scope=():AccessScope=>({workspaceId:props.workspaceId,...(props.projectId?{projectId:props.projectId}:{})});
const target=usePolicyTarget(scope);
const route=inject(routeLocationKey,null), router=inject(routerKey,null);
const localSource=ref(''), sourcesReady=ref(false), checking=ref(new Set<string>());
const requestedSource=computed(()=>route?(typeof route.query.sourceId==='string'?route.query.sourceId:''):localSource.value);
const selectedSource=computed(()=>sources.value.find(source=>source.id===requestedSource.value));
const attempt=computed(()=>selectedSource.value?checks.value[selectedSource.value.id]?.latestAttempt:null);
const recovery=ref<HTMLElement>();
watch([requestedSource,selectedSource,sourcesReady],()=>{
  if(!requestedSource.value||!sourcesReady.value)return;
  recovery.value?.focus({preventScroll:true});
  recovery.value?.scrollIntoView?.({block:'nearest'});
},{flush:'post'});
function chooseSource(sourceId:string){
  if(route&&router)void router.replace({path:route.path,query:{...route.query,sourceId:sourceId||undefined}});
  else localSource.value=sourceId;
}
function discardChanges(){draft.value={};}
const readable=computed(()=>access.value?.accountEnabled===true&&access.value.member&&access.value.effectiveRole!==null);
const rows=computed(()=>policy.value?.capabilities.filter(row=>finiteCodes.some(code=>code===row.code))??[]);
const auditRows=computed(()=>audit.value?.execution.filter(row=>row.action.startsWith('sync.'))??[]);
const selectedProject=computed(()=>directory.value.find(p=>p.id===props.projectId));
const base=computed(()=>`/workspaces/${encodeURIComponent(props.workspaceId)}`);
function errorCode(e:unknown){return typeof e==='object'&&e!==null&&'code'in e?String(e.code):'other';}
function errorLabel(code:string){return te(`sync.errors.${code}`)?t(`sync.errors.${code}`):code==='access_revision_conflict'?t('syncStatus.conflict'):t('sync.errors.other');}
function reason(code:string|null|undefined){if(!code)return t('syncStatus.notCollected');const key=`syncStatus.reasons.${code}`;return `${te(key)?t(key):t('syncStatus.otherReason')} (${code})`;}
function time(value:string|number|null){return value===null?t('syncStatus.notCollected'):new Date(value).toISOString().replace('T',' ').replace('Z',' UTC');}
function action(code:string){const key=`syncStatus.actions.${code.replaceAll('.','_')}`;return te(key)?t(key):`${t('syncStatus.otherAction')} (${code})`;}
function references(source:SyncSource){return ['authRef','privateKeyRef','knownHostsRef','passphraseRef','networkProfileRef'].flatMap(field=>{const value=Reflect.get(source,field);return typeof value==='string'?[`${t(`syncStatus.materialRoles.${field}`)}: ${value}`]:[];});}
async function readAudit(cursor?:string){
  if(!readable.value||!access.value?.capabilities.includes('audit.read'))return;
  const g=generation,a=++auditGeneration,s=scope();try{const value=await api.audit(s,{limit:50,...(cursor?{cursor}:{})});if(g===generation&&a===auditGeneration){audit.value=value;delete errors.value.audit;}}catch(e){if(g===generation&&a===auditGeneration)errors.value.audit=errorCode(e);}
}
function invalidatePolicy(){policyReadSequence++;policy.value=null;policyNeedsReload.value=true;}
async function loadPolicy(){invalidatePolicy();const g=generation,s=scope(),sequence=policyReadSequence;policyLoading.value=true;try{const value=await api.accessPolicy(s);if(g!==generation||sequence!==policyReadSequence)return;policy.value=value;conflict.value=false;uncertain.value=false;policyNeedsReload.value=false;delete errors.value.access;}catch(e){if(g===generation&&sequence===policyReadSequence)errors.value.access=errorCode(e);}finally{if(g===generation&&sequence===policyReadSequence)policyLoading.value=false;}}
async function savePolicy(){
  if(!policy.value||busy.value||policyLoading.value||conflict.value||uncertain.value||Object.keys(draft.value).length===0)return;
  const g=generation,s=scope(),patch={...draft.value};busy.value=true;delete errors.value.access;
  try{const value=await api.putAccessPolicy(s,{expectedRevision:policy.value.revision,defaults:patch});if(g!==generation)return;policy.value=value;draft.value={};if(s.projectId){access.value=null;try{const current=await api.access(s);if(g===generation)access.value=current;}catch(e){if(g===generation)errors.value.content=errorCode(e);}}}
  catch(e){if(g!==generation)return;const code=errorCode(e);errors.value.access=code;conflict.value=code==='access_revision_conflict';uncertain.value=!['access_revision_conflict','forbidden','unauthorized','validation_failed','project_forbidden'].includes(code);if(['forbidden','project_forbidden','unauthorized'].includes(code))invalidatePolicy();}
  finally{if(g===generation)busy.value=false;}
}
async function loadContent(g:number,s:AccessScope){
  const safe=async<T>(key:string,read:()=>Promise<T>,assign:(value:T)=>void|Promise<void>)=>{try{const value=await read();if(g===generation)await assign(value);}catch(e){if(g===generation)errors.value[key]=errorCode(e);}};
  await Promise.all([
    safe('materials',()=>sync.materials(s),value=>{materials.value=value;}),
    safe('sources',()=>sync.sources(s),async(value:SyncSource[])=>{
      sources.value=value;sourcesReady.value=true;
      await Promise.all(value.map(source=>readChecks(source.id)));
    }),
    readAudit(),
  ]);
}
async function readChecks(id:string){
  if(!readable.value||checking.value.has(id)||!sources.value.some(source=>source.id===id))return;
  const g=generation,key='check-'+id;
  checking.value.add(id);
  try{
    const result=await sync.checks(scope(),id);
    if(g!==generation)return;
    if(result.sourceId!==id||[result.current,result.latestAttempt,result.latestSuccess].some(row=>row&&row.sourceId!==id))throw Error('source mismatch');
    checks.value[id]=result;
    delete errors.value[key];
  }catch(e){
    if(g!==generation)return;
    delete checks.value[id];
    errors.value[key]=errorCode(e);
  }finally{if(g===generation)checking.value.delete(id);}
}
async function load(){
  checking.value.clear();sourcesReady.value=false;localSource.value='';
  const g=generation,s=scope();
  if (s.projectId) {
    try {
      const value=context?.value ?? await api.access(s);
      if(g!==generation)return;
      access.value=value;
    } catch(e) {
      if(g===generation)errors.value.content=errorCode(e);
      return;
    }
  }
  if(!s.projectId || rights.value.manage)void loadPolicy();
  if(!s.projectId || rights.value.workspaceAdmin) {
    void (async()=>{try{const value=await api.directory(s.workspaceId);if(g===generation)directory.value=value;}catch(e){if(g===generation)errors.value.directory=errorCode(e);}})();
  }
  if(!s.projectId)return;
  if(!readable.value){errors.value.content='contentUnreadable';return;}
  await loadContent(g,s);
}
watch(()=>[props.workspaceId,props.projectId],()=>{generation++;auditGeneration++;access.value=null;policy.value=null;directory.value=[];sources.value=[];materials.value=[];checks.value={};audit.value=null;draft.value={};errors.value={};busy.value=false;conflict.value=false;uncertain.value=false;policyLoading.value=false;policyNeedsReload.value=false;void load();},{immediate:true,flush:'sync'});
onBeforeUnmount(()=>{generation++;auditGeneration++;});
/** 检查状态胶囊色（纯展示）：成功 / 失败 / 进行中分别用通过、失败、警示色。 */
function checkStateClass(state:string){return state==='succeeded'?'pill-pass':state==='failed'||state==='lost'||state==='cancelled'?'pill-fail':state==='queued'||state==='running'||state==='waiting'||state==='cancelling'?'pill-warn':'';}
</script>
<template>
  <AccessGuard :subject="target" :dirty="!!Object.keys(draft).length" :busy="busy||policyLoading" :save="savePolicy" :discard="discardChanges"/>
  <section class="admin-page sync-access" data-testid="project-sync-access-view">
    <header class="page-head">
      <div class="head-text">
        <h2 class="page-title">{{t('sync.accessTitle')}}</h2>
        <h3 v-if="selectedProject" class="project-name" :title="selectedProject.name">{{selectedProject.name}}</h3>
        <p class="page-sub">{{t('sync.clientEditor')}}</p>
      </div>
      <div class="page-actions">
        <span v-if="policy" class="pill">{{t('sync.version')}} {{policy.revision}}</span>
        <span v-if="policyLoading" class="pill"><LoadingOutlined /> {{t('sync.loading')}}</span>
      </div>
    </header>

    <p v-for="(code,section) in errors" :key="section" class="alert" role="alert">{{t('syncStatus.sections.'+(String(section).startsWith('check-')?'checks':section))}}: {{errorLabel(code)}} ({{code}})</p>

    <nav class="section-nav">
      <PolicyLink v-if="projectId ? readable && access?.capabilities.includes('sync.manage') : !!policy" data-testid="sync-policy-link" :to="accessPath(scope())+'/sync-policy'">{{t('sync.policyTitle')}}</PolicyLink>
      <template v-if="policy">
        <PolicyLink v-if="!projectId || rights.workspaceAdmin" :to="`${base}/${projectId?'acl?projectId='+encodeURIComponent(projectId):'members'}`">{{t('syncStatus.memberAccess')}}</PolicyLink>
        <span class="nav-role">{{t('syncStatus.currentRole')}}: {{access?.effectiveRole?t('scheduling.roles.'+access.effectiveRole):t('syncStatus.notApplicable')}}</span>
      </template>
    </nav>

    <section v-if="readable && requestedSource && sourcesReady" ref="recovery" tabindex="-1" class="recovery" data-testid="sync-source-recovery">
      <template v-if="selectedSource">
        <h3 class="section-title">{{t('paths.desktop')}}</h3>
        <p>{{target}} · {{t('syncStatus.sourceTypes.'+selectedSource.kind)}} · {{t('sync.version')}} {{selectedSource.revision}}</p>
        <p>{{t('syncStatus.sourceIdentity')}} · <code>{{selectedSource.id}}</code></p>
        <p v-if="errors['check-'+selectedSource.id]" role="alert">{{errorLabel(errors['check-'+selectedSource.id])}}</p>
        <p v-else-if="attempt">
          {{t('syncStatus.checkKinds.latestAttempt')}} · {{t('syncStatus.states.'+attempt.state)}} · {{time(attempt.createdAtMs)}}
          <span v-if="attempt.reasonCode"> · {{reason(attempt.reasonCode)}}</span>
          <span v-if="attempt.detailCode"> · {{reason(attempt.detailCode)}}</span>
        </p>
        <p v-else-if="!checking.has(selectedSource.id)">{{t('syncStatus.noCheck.latestAttempt')}}</p>
        <ol>
          <li>{{t('paths.locate')}}</li>
          <li>{{t(access?.capabilities.includes('sync.check')?'paths.retry':'paths.noCheck')}}</li>
          <li>{{t(access?.capabilities.includes('sync.apply')?'paths.apply':'paths.noApply')}}</li>
        </ol>
        <button type="button" data-testid="sync-refresh-source" :disabled="checking.has(selectedSource.id)" @click="readChecks(selectedSource.id)">{{t('paths.refreshSource')}}</button>
      </template>
      <p v-else role="status">{{t('paths.missingSource')}}</p>
      <button type="button" data-testid="sync-leave-source" @click="chooseSource('')">{{t('paths.leaveSource')}}</button>
    </section>
    <section v-if="directory.length && !projectId" class="section">
      <h3 class="section-title">{{t('syncStatus.directory')}}</h3>
      <p class="hint">{{t('syncStatus.directoryHint')}}</p>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">{{t('syncStatus.project')}}</th>
              <th scope="col">{{t('syncStatus.contentAccess')}}</th>
              <th scope="col">{{t('syncStatus.open')}}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="project in directory" :key="project.id">
              <th scope="row" class="long-name" :title="project.name">{{project.name}}</th>
              <td><span class="pill" :class="project.contentReadable?'pill-pass':'pill-warn'">{{t(project.contentReadable?'syncStatus.readable':'syncStatus.unreadable')}}</span></td>
              <td><PolicyLink :to="`${base}/projects/${encodeURIComponent(project.id)}/sync-access`">{{t('sync.accessTitle')}}</PolicyLink></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="policy" class="section">
      <h3 class="section-title">{{t('syncStatus.defaults')}}</h3>
      <p class="hint">{{t('sync.version')}} {{policy.revision}} · {{t('syncStatus.defaultsHint')}}</p>
      <CollaborationAccessTable :rows="rows" :scope="scope()" :saving="busy" :draft="draft" :defaults="policy.defaults" :disabled="busy||policyLoading||conflict||uncertain" @save="savePolicy" @cancel="discardChanges" />
      <p v-if="uncertain" class="notice" role="status">{{t('syncStatus.unknownAccess')}}</p>
    </section>
    <div v-if="conflict||uncertain||policyNeedsReload" class="action-bar">
      <button type="button" data-testid="sync-access-reload" :disabled="busy||policyLoading" @click="loadPolicy"><ReloadOutlined /> {{t('sync.reload')}}</button>
    </div>

    <template v-if="readable">
      <section class="section">
        <h3 class="section-title">{{t('syncStatus.materials')}}</h3>
        <p class="hint">{{t('syncStatus.trustHint')}}</p>
        <dl class="kv">
          <dt>{{t('syncStatus.handshake')}}</dt>
          <dd class="muted">{{t('syncStatus.notCollected')}}</dd>
          <dt>{{t('syncStatus.hostTrust')}}</dt>
          <dd class="muted">{{t('syncStatus.notCollected')}}</dd>
        </dl>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{{t('syncStatus.reference')}}</th>
                <th scope="col">{{t('sync.version')}}</th>
                <th scope="col">{{t('syncStatus.materialStatus')}}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="material in materials" :key="material.refId">
                <th scope="row" class="mono">{{material.refId}}</th>
                <td class="num">{{material.version}}</td>
                <td><span class="pill" :class="material.status==='available'?'pill-pass':'pill-fail'">{{t(`syncStatus.materialStates.${material.status}`)}}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!materials.length&&!errors.materials" class="empty-line">{{t('syncStatus.noMaterials')}}</p>
      </section>

      <section class="section">
        <h3 class="section-title">{{t('syncStatus.sources')}}</h3>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{{t('syncStatus.sourceIdentity')}}</th>
                <th scope="col">{{t('syncStatus.sourceType')}}</th>
                <th scope="col">{{t('sync.version')}}</th>
                <th scope="col">{{t('syncStatus.references')}}</th>
                <th scope="col">{{t('syncStatus.open')}}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="source in sources" :key="source.id">
                <th scope="row"><code :title="source.id">{{source.id.slice(0,8)}}…</code><details><summary>{{t('syncStatus.fullIdentity')}}</summary><code>{{source.id}}</code></details></th>
                <td><span class="pill">{{t(`syncStatus.sourceTypes.${source.kind}`)}}</span></td>
                <td class="num">{{source.revision}}</td>
                <td>
                  <ul v-if="references(source).length" class="ref-list"><li v-for="ref in references(source)" :key="ref">{{ref}}</li></ul>
                  <span v-else class="muted">{{t('syncStatus.noReferences')}}</span>
                </td>
                <td><button type="button" :data-testid="'sync-source-'+source.id" @click="chooseSource(source.id)">{{t('paths.viewSource')}}</button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-if="!sources.length&&!errors.sources" class="empty-line">{{t('syncStatus.noSources')}}</p>
      </section>

      <section class="section">
        <h3 class="section-title">{{t('syncStatus.checks')}}</h3>
        <p class="hint">{{t('syncStatus.checkHint')}}</p>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{{t('syncStatus.sourceIdentity')}}</th>
                <th scope="col">{{t('syncStatus.checkKind')}}</th>
                <th scope="col">{{t('syncStatus.state')}}</th>
                <th scope="col">{{t('syncStatus.created')}}</th>
                <th scope="col">{{t('syncStatus.completed')}}</th>
                <th scope="col">{{t('syncStatus.reason')}}</th>
              </tr>
            </thead>
            <tbody>
              <template v-for="source in sources" :key="source.id">
                <tr v-for="kind in (['current','latestAttempt','latestSuccess'] as const)" :key="kind">
                  <th scope="row"><button type="button" :title="source.id" :aria-label="t('paths.viewSource')+' '+source.id" @click="chooseSource(source.id)">{{source.id.slice(0,8)}}…</button></th>
                  <td>{{t(`syncStatus.checkKinds.${kind}`)}}</td>
                  <template v-if="checks[source.id]?.[kind]">
                    <td><span class="pill" :class="checkStateClass(checks[source.id]![kind]!.state)">{{t(`syncStatus.states.${checks[source.id]![kind]!.state}`)}}</span></td>
                    <td class="num">{{time(checks[source.id]![kind]!.createdAtMs)}}</td>
                    <td class="num">{{time(checks[source.id]![kind]!.completedAtMs)}}</td>
                    <td class="reason-cell">{{reason(checks[source.id]![kind]!.reasonCode)}}<p v-if="checks[source.id]![kind]!.detailCode" class="detail-reason">{{reason(checks[source.id]![kind]!.detailCode)}}</p></td>
                  </template>
                  <td v-else colspan="4" class="muted">{{!checks[source.id]?t('syncStatus.notCollected'):t(`syncStatus.noCheck.${kind}`)}}</td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </section>

      <section class="section">
        <h3 class="section-title">{{t('syncStatus.audit')}}</h3>
        <template v-if="audit">
          <p class="hint">{{t('syncStatus.auditHint',{scanned:audit.scannedCount,limit:audit.pageLimit})}}</p>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{{t('syncStatus.created')}}</th>
                  <th scope="col">{{t('syncStatus.actor')}}</th>
                  <th scope="col">{{t('syncStatus.action')}}</th>
                  <th scope="col">{{t('syncStatus.project')}}</th>
                  <th scope="col">{{t('sync.version')}}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="event in auditRows" :key="event.id">
                  <td class="num">{{time(event.time)}}</td>
                  <td class="mono">{{event.actorId??t('syncStatus.notCollected')}}</td>
                  <td>{{action(event.action)}}</td>
                  <td class="mono">{{event.objectId??t('syncStatus.notCollected')}}</td>
                  <td class="num">{{event.revision??t('syncStatus.notCollected')}}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-if="!auditRows.length" class="empty-line">{{t('syncStatus.noAudit')}}</p>
          <button v-if="audit.nextCursor" type="button" @click="readAudit(audit.nextCursor)">{{t('syncStatus.nextPage')}}</button>
        </template>
        <p v-else-if="!access?.capabilities.includes('audit.read')" class="empty-line">{{t('syncStatus.auditDenied')}}</p>
      </section>
    </template>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.sync-access { min-width: 0; max-width: 100%; }
.recovery{margin-top:16px;padding:16px;background:var(--accent-weak);border:1px solid var(--accent-border);border-radius:var(--radius-md);overflow-wrap:anywhere}
.recovery ol{padding-inline-start:24px}
.recovery code{user-select:all}
.recovery button{margin:4px 8px 0 0;max-width:100%;height:auto;white-space:normal}
.head-text { min-width: 0; }
.project-name { margin: 4px 0 0; max-width: 100%; font-size: var(--font-size-md); font-weight: 600; overflow-wrap: anywhere; }
.section-nav { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; padding: 0 0 12px; border-bottom: 1px solid var(--divider); }
.section-nav a { padding: 4px 10px; border-radius: var(--radius-full); font-size: var(--font-size-sm); }
.nav-role { font-size: var(--font-size-sm); color: var(--text-secondary); }
.section { margin-top: 20px; }
.section-title { margin: 0 0 6px; font-size: var(--font-size-lg); font-weight: 600; }
.hint { margin: 0 0 8px; }
.muted { color: var(--text-muted); }
.num { font-variant-numeric: tabular-nums; }
.mono { font-family: var(--font-mono); font-size: var(--font-size-sm); }
.alert { margin: 0 0 10px; }
.notice { margin: 8px 0 0; }
.action-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.empty-line { margin: 8px 0 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.long-name { min-width: 240px; max-width: 500px; overflow-wrap: anywhere; white-space: normal; }
.reason-cell { min-width: 220px; max-width: 420px; white-space: normal; overflow-wrap: anywhere; }
.detail-reason { margin: 4px 0 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.ref-list { margin: 0; padding-left: 18px; }
.table-scroll { max-width: 100%; max-height: 55vh; overflow: auto; }
table { width: 100%; min-width: 650px; border-collapse: separate; border-spacing: 0; }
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
tbody tr:hover > th,
tbody tr:hover > td { background: var(--hover); }
tbody tr:last-child > th,
tbody tr:last-child > td { border-bottom: 0; }
</style>
