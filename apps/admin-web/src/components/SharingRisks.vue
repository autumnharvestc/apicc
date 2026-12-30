<script setup lang="ts">
import {computed,onBeforeUnmount,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import type {CollaborationPublicationMetadata} from '@apitern/execution/client/collaboration';
import type {CollaborationApi,ManagementProject} from '../api/collaboration.js';
import {collectPages} from '../api/operations.js';

const props=defineProps<{api:CollaborationApi;workspaceId:string}>();
const {locale,t}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='zh-CN'?zh:en;
type Grant=Awaited<ReturnType<CollaborationApi['grants']>>['items'][number];
type Logs=Awaited<ReturnType<CollaborationApi['mockLogs']>>;
type Risk={
  key:string; project:ManagementProject; copy:CollaborationPublicationMetadata; grant?:Grant;
  permitted:boolean; selected:boolean; active?:number; logs?:Pick<Logs,'state'|'maxEntries'|'discarded'> & {hits:number;more:boolean};
  result?:'completed'|'unknown'|'denied'|'rejected';
};
const rows=ref<Risk[]>([]),query=ref(''),kinds=ref(''),page=ref(1),size=20;
const state=ref<'idle'|'loading'|'ready'|'failed'>('idle'),missing=ref(0),skipped=ref(0);
const review=ref(false),running=ref(false);
let generation=0;
function reset(){
  generation++;rows.value=[];query.value='';kinds.value='';page.value=1;review.value=false;
  missing.value=0;skipped.value=0;running.value=false;state.value='idle';
}
watch(()=>[props.workspaceId,props.api],reset,{flush:'sync'});
onBeforeUnmount(()=>generation++);
const filtered=computed(()=>{
  const q=query.value.trim().toLocaleLowerCase();
  return rows.value.filter(({project,copy,grant})=>
    (!kinds.value||copy.kind===kinds.value)&&
    [project.name,project.id,copy.title,copy.id,grant?.id,grant?.responsibleId??copy.createdBy].some(v=>v?.toLocaleLowerCase().includes(q)));
});
watch([query,kinds],()=>{page.value=1;for(const row of rows.value)row.selected=false;});
const visible=computed(()=>filtered.value.slice((page.value-1)*size,page.value*size));
const selected=computed(()=>rows.value.filter(r=>r.selected&&!r.result));
const keyFor=(kind:string)=>kind==='mock'?'mock.manage':'publication.manage';
async function scan(){
  if(running.value||state.value==='loading')return;
  const ticket=++generation,current=()=>ticket===generation;
  const {workspaceId,api}=props;
  state.value='loading';rows.value=[];page.value=1;missing.value=0;skipped.value=0;review.value=false;
  const collected:Risk[]=[];
  try{
    const projects=await api.directory(workspaceId);
    for(const project of projects){
      if(!current())return;
      if(!project.contentReadable){skipped.value++;continue;}
      const scope={workspaceId,projectId:project.id};
      try{
        const access=await api.access(scope);
        if(!current())return;
        if(!access.member||!access.accountEnabled||!access.effectiveRole){skipped.value++;continue;}
        const copies=await collectPages(current,cursor=>api.publications(scope,{cursor}),r=>r.id);
        for(const copy of copies){
          if(!current())return;
          const canManage=access.capabilities.includes(keyFor(copy.kind));
          const base={copy,project,selected:false};
          const row:Risk={...base,key:'mock-'+project.id+'-'+copy.id,permitted:canManage&&copy.kind==='mock'&&copy.enabled};
          collected.push(row);
          if(!canManage)continue;
          if(copy.kind==='mock'){
            try{
              const value=await api.publication(scope,copy.id);
              if(!current())return;
              if(value.id!==copy.id||value.revision!==copy.revision||!('activity' in value))throw Error();
              row.active=value.activity?.activeRequests;
              if(access.capabilities.includes('mock.logs.read')){
                const log=await api.mockLogs(scope,copy.id);
                if(!current())return;
                row.logs={state:log.state,maxEntries:log.maxEntries,discarded:log.discarded,
                  hits:log.items.filter(v=>v.publicationId===copy.id&&v.version===copy.version).length,more:!!log.nextCursor};
              }
            }catch{if(!current())return;missing.value++;}
          }
          try{
            const grants=await collectPages(current,cursor=>api.grants(scope,copy.id,{cursor}),g=>g.id);
            if(!current())return;
            for(const grant of grants){
              if(grant.publicationId!==copy.id||grant.version!==copy.version){missing.value++;continue;}
              collected.push({...base,grant,key:'grant-'+project.id+'-'+grant.id,permitted:grant.reason!=='revoked'});
            }
          }catch{if(!current())return;missing.value++;}
        }
      }catch{if(!current())return;missing.value++;}
    }
    if(!current())return;
    rows.value=collected;state.value='ready';
  }catch{if(current())state.value='failed';}
}
async function confirm(){
  if(!review.value||running.value)return;
  const ticket=generation,{api,workspaceId}=props;
  running.value=true;
  for(const row of selected.value){
    if(ticket!==generation)return;
    const {project,grant,copy}=row,scope={workspaceId,projectId:project.id};
    if(!row.permitted||row.result)continue;
    try{
      const access=await api.access(scope);
      if(ticket!==generation)return;
      if(!access.accountEnabled||!access.member||!access.effectiveRole||!access.capabilities.includes(keyFor(copy.kind))){
        row.result='denied';continue;
      }
      if(grant)await api.revokeGrant(scope,grant.id,grant.revision);
      else if(copy.kind==='mock'&&copy.enabled){
        const value=await api.setMockEnabled(scope,copy.id,false,copy.revision);
        if(value.id!==copy.id||value.enabled||value.version!==copy.version)throw Error();
        if('activity' in value)row.active=value.activity?.activeRequests;
      }else{row.result='rejected';continue;}
      row.result='completed';
    }catch(error){
      const status=(error as {status?:number})?.status;
      row.result=status===403?'denied':status&&status>=400&&status<500&&status!==408?'rejected':'unknown';
    }finally{row.selected=false;}
  }
  if(ticket===generation){running.value=false;review.value=false;}
}
const receipt=(r:Risk)=>r.result==='completed'?tr('已完成，刷新后核对','Completed. Refresh to verify'):
  r.result==='unknown'?tr('待核实，先查原记录','Unconfirmed. Check the original record'):
  r.result==='denied'?tr('无权限，未执行','Permission denied'):tr('服务拒绝，请刷新','Rejected. Refresh');
const label=(r:Risk)=>r.grant?tr('撤销授权','Revoke grant')+' #'+r.grant.id:tr('停用 Mock','Disable Mock');
const identity=(r:Risk)=>r.project.name+' #'+r.project.id+' / '+(r.copy.title||t('collaboration.states.'+r.copy.kind))+' #'+r.copy.id+' · v'+r.copy.version;
</script>

<template>
  <section class="risk section" data-testid="sharing-risks" @keydown.esc="!running&&(review=false)">
    <div class="controls">
      <h3>{{tr('跨项目分享与授权','Sharing across projects')}}</h3>
      <button data-testid="risk-scan" :disabled="review||running||state==='loading'" @click="scan">{{tr('读取可访问项目','Read accessible projects')}}</button>
    </div>
    <p v-if="state==='loading'" role="status">{{tr('正在核对项目权限与各页记录','Checking permissions and pages')}}</p>
    <p v-else-if="state==='failed'" role="alert">{{tr('无法读取项目目录，请核对权限并重试','Project list unavailable. Check access and retry.')}}</p>
    <template v-else-if="state==='ready'">
      <p>{{tr('无权读取的项目','Restricted projects')}} {{skipped}} · {{tr('未能核实的项目或记录','Unverified projects or records')}} {{missing}}</p>
      <div v-if="review" class="review">
        <h4>{{tr('核对处置范围','Review selected changes')}}</h4>
        <p>{{tr('撤销阻止新访问，已下载的文件无法收回。停用 Mock 阻止新调用，在途请求可能继续。','Revocation blocks new access. Downloaded files remain readable. Disabling Mock blocks new calls. In-flight calls may continue.')}}</p>
        <ol><li v-for="row in selected" :key="row.key">{{identity(row)}} · {{label(row)}} · {{tr('责任人','Owner')}} #{{row.grant?.responsibleId??row.copy.createdBy}}</li></ol>
        <button data-testid="risk-cancel" :disabled="running" @click="review=false">{{tr('取消','Cancel')}}</button>
        <button data-testid="risk-confirm" :disabled="running||!selected.length" @click="confirm">{{tr('确认所选处置','Confirm selected changes')}}</button>
      </div>
      <template v-else>
        <div class="controls">
          <label>{{tr('查找项目、标题、编号或责任人','Project, title, ID or owner')}} <input data-testid="risk-search" v-model="query" /></label>
          <select v-model="kinds" :aria-label="t('collaboration.copyFacts.kind')">
            <option value="">{{t('collaboration.copyFacts.all')}}</option>
            <option v-for="kind in ['document','report','debug-history','mock']" :key="kind" :value="kind">{{t('collaboration.states.'+kind)}}</option>
          </select>
          <button data-testid="risk-review" :disabled="!selected.length" @click="review=true">{{tr('核对所选','Review selected')}} ({{selected.length}})</button>
        </div>
        <p v-if="!filtered.length">{{tr('没有可显示的匹配记录','No matching records')}}</p>
        <ul>
          <li v-for="row in visible" :key="row.key">
            <strong>{{identity(row)}}</strong> · {{t('collaboration.states.'+row.copy.kind)}}
            <span>{{tr('责任人','Owner')}} #{{row.grant?.responsibleId??row.copy.createdBy}}</span>
            <template v-if="row.grant">
              <span>{{tr('授权','Grant')}} #{{row.grant.id}} · {{t('collaboration.states.'+row.grant.audience)}} · {{t('collaboration.states.'+row.grant.state)}}</span>
              <span>{{tr('到期','Expires')}} {{new Date(row.grant.expiresAt).toLocaleString(locale)}}</span>
            </template>
            <template v-else-if="row.copy.kind==='mock'">
              <span>{{row.copy.enabled?tr('已启用','Enabled'):tr('已停用','Disabled')}}</span>
              <span>{{tr('在途','In flight')}} {{row.active??'—'}}</span>
              <span v-if="row.logs">{{row.logs.state==='disabled'?tr('日志已关闭','Logs disabled'):row.logs.state==='observations-missing'?tr('部分观测缺失','Observations missing'):tr('有限记录','Bounded logs')}} · {{tr('最近记录','Recent entries')}} {{row.logs.hits}}{{row.logs.more?'+':''}} · {{tr('保留上限','Retention limit')}} {{row.logs.maxEntries}} · {{tr('已丢弃','Discarded')}} {{row.logs.discarded}}</span>
              <span v-else>{{tr('无权读取日志或读取失败','Logs restricted or unavailable')}}</span>
            </template>
            <strong v-if="row.result" role="status">{{receipt(row)}}</strong>
            <label v-else-if="row.permitted"><input :data-testid="'risk-'+row.key" type="checkbox" v-model="row.selected"/> {{label(row)}}</label>
            <small v-else>{{tr('仅供查看','Read only')}}</small>
          </li>
        </ul>
        <div v-if="filtered.length>size" class="controls">
          <button :disabled="page===1" @click="page--">{{tr('上一页','Previous')}}</button>
          <span>{{page}} / {{Math.ceil(filtered.length/size)}}</span>
          <button :disabled="page*size>=filtered.length" @click="page++">{{tr('下一页','Next')}}</button>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.risk { margin-block: 16px; overflow-wrap: anywhere; }
.controls, ul li { display:flex; gap:8px 16px; flex-wrap:wrap; align-items:center; }
.controls h3 { margin:0 auto 0 0; }
ul { padding:0; list-style:none; }
ul li { border-bottom:1px solid var(--divider); padding:12px 0; }
ul li label,ul li small { margin-left:auto; }
ul li span,small { color:var(--text-secondary); }
button, select, input:not([type=checkbox]) {
  max-width:100%; padding:6px 10px; border:1px solid var(--border); border-radius:var(--radius-md);
  background:var(--bg); font:inherit; color:inherit;
}
button { cursor:pointer; color:var(--accent); }
button:hover:not(:disabled) { background:var(--accent-weak); }
button:disabled { opacity:.6; cursor:default; }
.review button+button { margin-left:8px; background:var(--danger,#b91c1c); color:white; }
.review button+button:hover:not(:disabled) { background:#9f1239; }
ul li label { display:inline-flex; align-items:center; gap:6px; }
ul li { font-size:var(--font-size-sm); }
ul li strong { font-size:var(--font-size-md); }
.controls label { min-width:0; }
.review { padding:12px; border:1px solid var(--divider); }
.review ol { max-height:36vh; overflow:auto; }
</style>
