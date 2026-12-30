<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref,shallowRef,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {RouterLink} from 'vue-router';
import {describeGrantDownload} from '@apitern/execution/client/collaboration';
import {localTime} from '../composables/metadataFilters.js';
import {AdminApiError,AdminProtocolError,type AdminClient} from '../api/client.js';
import {createOperations,retryDelivery,type Delivery,type Operations} from '../api/operations.js';
import MemberExecutionAccess from '../components/MemberExecutionAccess.vue';
import {readExecutionAccess} from '../api/memberExecution.js';
import CopyRecovery from '../components/CopyRecovery.vue';
import AgentRecovery from '../components/AgentRecovery.vue';
import StressCapacityView from '../components/StressCapacityView.vue';

const props=defineProps<{client:AdminClient,workspaceId:string,projectId?:string}>();
const {t,te,locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='zh-CN'?zh:en;
const facts=shallowRef<Partial<Operations>>({});
const failed=ref<Partial<Record<keyof Operations,number>>>({});
const sessionLost=ref(false);
const pending=ref(0);
const query=ref(''),issuesOnly=ref(false),page=ref(1);
const access=(ws:string,project:string,user:string)=>readExecutionAccess(props.client,ws,project,user);
function match(...values:unknown[]){
  const q=query.value.trim().toLowerCase();
  return !q||values.some(v=>v!=null&&String(v).toLowerCase().includes(q));
}
const schedules=computed(()=>facts.value.schedules?.rows.filter(r=>
  (!issuesOnly.value||!r.history||r.paused||r.history.paused||r.history.status==='paused'||r.history.failures.length||r.history.windows.length)
  &&(match(r.name,r.id,r.owner,r.agent,r.paused)||r.history?.failures.some(f=>match(f.id,f.subjectUserId,f.jobId,f.reasonCode)))));
const sources=computed(()=>facts.value.synchronization?.rows.filter(s=>
  (!issuesOnly.value||s.faults.length||s.attempt?.state==='failed'||s.attempt?.state==='lost')
  &&(match(s.id,s.revision,s.kind,s.attempt?.reasonCode,s.attempt?.checkId)||s.faults.some(f=>match(f.id,f.revision)))));
const changes=computed(()=>facts.value.changes?.filter(r=>match(r.id,r.domain,r.action,changeLabel(r.action),r.objectId,r.objectKind,r.actorId)));
const deliveries=computed(()=>facts.value.deliveries?.filter(r=>match(r.id,r.eventId,r.channelId)));
const size=20;
watch(query,()=>page.value=1);
watch(()=>[props.client,props.workspaceId,props.projectId],()=>{query.value='';issuesOnly.value=false;page.value=1;});
const retry=ref<Delivery>(),sending=ref(false),receipt=ref(''),locked=new Set<string>();
async function confirmRetry(){
  const item=retry.value,id=generation;
  if(!props.projectId||!item||sending.value||locked.has(item.id))return;
  locked.add(item.id);sending.value=true;receipt.value='';
  try{
    const result=await retryDelivery(props.client,props.workspaceId,props.projectId,item);
    if(id===generation)receipt.value=tr('已重新排队，投递 #','Requeued delivery #')+result.id+tr('，事件 #',' · Event #')+result.eventId;
  }catch{
    if(id===generation)receipt.value=tr('未确认投递状态，请刷新核对原记录。','Unconfirmed. Refresh to check the original delivery.');
  }finally{
    if(id===generation){sending.value=false;retry.value=undefined;}
  }
}
let generation=0;
function refresh(){
  const id=++generation;
  locked.clear();sending.value=false;retry.value=undefined;receipt.value='';
  const current=()=>generation===id;
  const api=createOperations(props.client,props.workspaceId,props.projectId,current);
  const keys:(keyof Operations)[]=props.projectId?['agents','schedules','synchronization','external','changes','deliveries']:['projects','available'];
  facts.value={};
  failed.value={};
  sessionLost.value=false;
  pending.value=keys.length;
  keys.forEach(async key=>{
    try{
      const result=await api[key]();
      if(current())facts.value={...facts.value,[key]:result};
    }catch(error){
      if(!current())return;
      const status=error instanceof AdminApiError || error instanceof AdminProtocolError ? error.status : -1;
      if(status===401){
        generation++;
        facts.value={};pending.value=0;sessionLost.value=true;
        retry.value=undefined;sending.value=false;receipt.value='';
      }else failed.value[key]=status;
    }finally{
      if(current())pending.value--;
    }
  });
}
watch(()=>[props.client,props.workspaceId,props.projectId],refresh,{immediate:true});
function visibilityChanged(){
  if(document.visibilityState==='visible')refresh();
  else {generation++;facts.value={};retry.value=undefined;receipt.value='';}
}
onMounted(()=>document.addEventListener('visibilitychange',visibilityChanged));
onBeforeUnmount(()=>{generation++;document.removeEventListener('visibilitychange',visibilityChanged);});
function unavailable(key:keyof Operations){
  if(sessionLost.value)return tr('登录已失效，请重新登录。','Session expired. Sign in again.');
  switch(failed.value[key]){
    case undefined:return tr('正在读取…','Loading…');
    case 403:return tr('无法读取。当前账号无权读取此板块，请联系项目或工作区管理员。','Access denied. Contact the project or workspace administrator.');
    case 0:return tr('连接失败，请检查网络后刷新重试。','Connection failed. Check your network and refresh to retry.');
    default:return tr('读取失败，请核对范围或服务状态后刷新重试。','Read failed. Check the scope or service status and refresh to retry.');
  }
}
const workspace=(name:string)=>({name,params:{id:props.workspaceId}});
const project=(name:string,projectId=props.projectId)=>({name,params:{id:props.workspaceId,projectId}});
function reason(code?:string|null){
  if(!code)return tr('未提供原因','No reason reported');
  const key='syncStatus.reasons.'+code;
  return (te(key)?t(key):tr('原因代码','Reason code'))+' ('+code+')';
}
function syncAdvice(code?:string|null){
  if(code?.startsWith('material')||code==='authorization-changed')return tr('检查凭据引用、权限与到期时间。','Check credentials, permissions and expiration.');
  if(code==='source-read-failed'||code==='deadline-exceeded')return tr('核对网络、源地址与超时。','Check network access, source location and timeout.');
  return tr('核对来源修订、策略和运行环境。','Review the source revision, policy and runtime.');
}
function scheduleReason(code?:string|null){
  if(!code)return tr('没有提供原因','No reason was reported');
  const reasons:Record<string,string>={
    'schedule-subject-unauthorized':tr('执行身份失去授权，请复核项目权限并重新授权','Run identity lost authorization. Review project permissions and reauthorize.'),
    'schedule-subject-unavailable':tr('执行身份不可用，请确认账户和项目成员资格','Run identity unavailable. Check account and membership.'),
    'schedule-policy-conflict':tr('策略与计划不兼容，请核对项目限额','Policy conflict. Check project limits.'),
    'schedule-grant-ineligible':tr('执行身份不满足调度授权条件','Run identity is ineligible for scheduling access.'),
    'schedule-overlap-skipped':tr('上一次执行未结束，已跳过重叠触发','Overlapping trigger skipped while a prior run was active.'),
    'schedule-queue-expired':tr('排队已超时，请核对代理容量','Queue expired. Check agent capacity.'),
    'schedule-capacity':tr('调度容量不足','Scheduling capacity exhausted.'),
    'schedule-evaluation-limit':tr('已达到调度评估上限','Schedule evaluation limit reached.'),
    'schedule-catchup-gap':tr('超出可补跑窗口','Outside the catch-up window.'),
    'schedule-misfire-skipped':tr('已按错过触发策略跳过','Skipped by the misfire policy.'),
    'schedule-interval-too-short':tr('执行间隔低于策略下限','Interval below policy minimum.'),
    'dst-gap-skipped':tr('已跳过夏令时缺失时段','Skipped a daylight saving time gap.'),
    'agent-configuration-pending':tr('等待代理应用配置','Waiting for agent configuration.'),
    'notification-channel-unavailable':tr('通知渠道不可用，请核对并试发','Notification channel unavailable. Review and test it.')
  };
  return (reasons[code]??tr('请在客户端核实此原因','Verify this reason in the desktop client.'))+' ('+code+')';
}
function occurrenceLabel(state:string,verdict?:string|null){
  const labels:Record<string,string>={
    failed:tr('执行失败','Execution failed'),cancelled:tr('已取消','Cancelled'),'timed-out':tr('执行超时','Timed out'),
    interrupted:tr('已中断','Interrupted'),rejected:tr('已拒绝','Rejected'),skipped:tr('已跳过','Skipped'),expired:tr('已过期','Expired')
  };
  return labels[verdict??state]??tr('请检查运行记录','Review execution history');
}
function changeLabel(code:string){
  const key='collaboration.classifications.'+code;
  return te(key)?t(key):tr('授权相关事件','Access event')+' ('+code+')';
}
function time(value:number|string){
  const date=new Date(value);
  return Number.isFinite(date.getTime())?localTime(value,locale.value):'—';
}
</script>
<template>
  <main class="admin-page operations" data-testid="operations">
    <div class="page-head">
      <div>
        <h2 class="page-title">{{tr('运维总览','Operations')}}</h2>
        <p class="page-sub">{{tr('工作区','Workspace')}} #{{workspaceId}} <template v-if="projectId"> · {{tr('项目','Project')}} #{{projectId}}</template></p>
      </div>
      <div class="buttons">
        <button type="button" data-testid="operations-refresh" :disabled="!!pending||sending" @click="refresh">{{pending?tr('刷新中…','Refreshing…'):tr('刷新','Refresh')}}</button>
        <RouterLink :to="workspace(projectId?'workspace-operations':'workspace-org')">{{projectId?tr('返回工作区总览','Back to workspace'):tr('返回组织管理','Back to organization')}}</RouterLink>
      </div>
    </div>
    <template v-if="!projectId">
      <section>
        <h3>{{tr('选择项目排查','Inspect a project')}}</h3>
        <p>{{tr('选择后读取该项目的心跳、调度、同步、外部分享和授权变更。','Choose a project to inspect heartbeats, schedules, synchronization, external sharing and access changes.')}}</p>
        <p v-if="!facts.projects">{{unavailable('projects')}}</p>
        <p v-else-if="!facts.projects.length">{{tr('没有可见项目','No visible projects')}}</p>
        <div v-else class="buttons">
          <RouterLink v-for="row in facts.projects" :key="row.id" :to="project('project-operations',row.id)">{{row.name}} · #{{row.id}}</RouterLink>
        </div>
      </section>
      <section>
        <h3>{{tr('工作区代理','Workspace agents')}}</h3>
        <p v-if="!facts.available">{{unavailable('available')}}</p>
        <template v-else>
          <p>{{tr('已分配','Assigned')}} {{facts.available.length}} · {{tr('接单开关已开启','Accepting jobs')}} {{facts.available.filter(a=>a.acceptingJobs&&!a.revoked).length}}</p>
          <p v-for="row in facts.available" :key="row.id">{{row.name}} · #{{row.id}} · {{row.revoked?tr('已退役','Retired'):row.acceptingJobs?tr('允许接单','Accepting jobs'):tr('暂停接单','Paused')}}</p>
          <p>{{tr('接单开关不能证明代理在线。请在项目中核对心跳和容量。','Check heartbeat and capacity in a project before assigning jobs.')}}</p>
        </template>
        <div class="buttons"><RouterLink :to="workspace('workspace-agents')">{{tr('代理分配','Agent allocation')}}</RouterLink><RouterLink :to="workspace('workspace-notification-channels')">{{tr('通知渠道与试发','Notification channels and tests')}}</RouterLink></div>
      </section>
    </template>
    <template v-else>
      <div class="buttons notice">
        <input v-model="query" type="search" :placeholder="tr('搜索名称、编号或事件','Search name, ID or event')" :aria-label="tr('搜索运维记录','Search operations')">
        <label><input v-model="issuesOnly" type="checkbox"> {{tr('仅显示有异常的计划和来源','Only schedules and sources with issues')}}</label>
      </div>
      <div class="panels">
        <section>
          <h3>{{tr('代理心跳与容量','Heartbeat and capacity')}}</h3>
          <p v-if="!facts.agents">{{unavailable('agents')}}</p>
          <p v-else-if="!facts.agents.agents.length">{{tr('项目没有可见代理','No visible agents in this project')}}</p>
          <article v-for="node in facts.agents?.agents" :key="node.id">
            <strong>{{node.name}} · #{{node.id}} · {{t('agents.availability.'+node.availability)}}</strong>
            <span v-if="facts.agents?.defaultAgentId===node.id"> · {{tr('默认','Default')}}</span>
            <p>{{tr('最近心跳','Last heartbeat')}} · <time v-if="node.lastSeenAt" :title="node.lastSeenAt" :datetime="node.lastSeenAt">{{time(node.lastSeenAt)}}</time><template v-else>{{tr('未采集','Not reported')}}</template></p>
            <AgentRecovery :node="node"/>
            <details v-if="node.stressCapacity"><summary>{{tr('查看六项压测容量','Inspect six load-test limits')}}</summary><StressCapacityView :capacity="node.stressCapacity"/></details>
          </article>
          <RouterLink :to="workspace('workspace-org')">{{tr('项目代理与脚本授权','Project agents and script grants')}}</RouterLink>
        </section>
        <section>
          <h3>{{tr('定时任务与失败','Schedules and failures')}}</h3>
          <p>{{tr('这里只列定时任务。普通在线执行请在客户端的运行记录中查看。','Schedules only. For other online runs, open run records in the desktop client.')}}</p>
          <p v-if="!facts.schedules">{{unavailable('schedules')}}</p>
          <p v-else-if="!facts.schedules.rows.length">{{tr('尚无定时任务','No schedules yet')}}</p>
          <p v-else-if="!schedules?.length">{{tr('无匹配计划','No matching schedules')}}</p>
          <p v-if="facts.schedules">{{tr('匹配计划','Matching schedules')}} {{schedules?.length}} · {{tr('历史读取不全','History incomplete')}} {{facts.schedules.missing}}</p>
          <article v-for="row in schedules" :key="row.id">
            <strong>{{row.name}} · #{{row.id}} · {{tr('责任人','Owner')}} #{{row.owner}}</strong>
            <p>{{tr('代理','Agent')}} #{{row.agent}} · {{row.enabled?tr('已启用','Enabled'):tr('已停用','Disabled')}}</p>
            <p v-if="row.paused||row.history?.paused||row.history?.status==='paused'">{{tr('已暂停','Paused')}} · {{scheduleReason(row.paused||row.history?.paused)}}</p>
            <p v-if="!row.history">{{tr('无法读取运行历史','Unable to read history')}}</p>
            <template v-else>
              <p v-if="!row.history.failures.length&&!row.history.windows.length">{{tr('未记录失败或错过的窗口','No recorded failures or missed windows')}}</p>
              <div v-for="item in row.history.failures" class="failure" :key="item.id">
                <strong>{{occurrenceLabel(item.state,item.execution.verdict)}}</strong> · {{tr('触发','Occurrence')}} #{{item.id}}
                · <time :title="item.plannedAtUtc" :datetime="item.plannedAtUtc">{{time(item.plannedAtUtc)}}</time> · {{tr('当次身份','Run identity')}} #{{item.subjectUserId}}
                <span v-if="item.jobId"> · {{tr('作业','Job')}} #{{item.jobId}}</span>
                <span v-if="item.reasonCode"> · {{scheduleReason(item.reasonCode)}}</span>
                <CopyRecovery :base="client.baseUrl" :workspace="workspaceId" :project="projectId" kind="schedule"
                  :parts="[row.id,row.version,item.id,item.revision,item.subjectUserId]" />
                <MemberExecutionAccess :key="item.subjectUserId" :workspace-id="workspaceId" :project-id="projectId" :user-id="item.subjectUserId"
                  :projects="[{id:projectId,name:tr('当前项目','Current project')+' #'+projectId}]" :read="access" locked />
              </div>
              <p v-for="w in row.history.windows" :key="w.id">{{tr('错过窗口','Missed window')}} #{{w.id}} · <time :title="w.fromUtc">{{time(w.fromUtc)}}</time> – <time :title="w.throughUtc">{{time(w.throughUtc)}}</time> · {{scheduleReason(w.reasonCode)}}</p>
            </template>
          </article>
          <p>{{tr('请责任人在客户端的定时任务中按名称和编号定位计划，核对失败记录、身份、执行快照和代理，修复后按原权限重新授权或启用。先确认是否已执行，避免重复请求。','In the desktop client, locate the schedule by name and ID. Have the owner review history, identity, snapshot and agent, then reauthorize or enable as permitted. Check for prior execution to avoid duplicate requests.')}}</p>
          <div class="buttons"><RouterLink :to="project('project-schedule-grants')">{{tr('调度授权','Schedule access')}}</RouterLink><RouterLink :to="project('project-schedule-policy')">{{tr('调度策略','Scheduling policy')}}</RouterLink><RouterLink :to="workspace('workspace-notification-channels')">{{tr('试发通知','Test notifications')}}</RouterLink></div>
        </section>
        <section>
          <h3>{{tr('同步异常与恢复','Sync failures and recovery')}}</h3>
          <p v-if="!facts.synchronization">{{unavailable('synchronization')}}</p>
          <template v-else>
            <p v-if="facts.synchronization.missing">{{tr('无法读取的来源','Unreadable sources')}} · {{facts.synchronization.missing}}</p>
            <p v-else-if="!facts.synchronization.rows.length">{{tr('尚无同步来源','No sync sources yet')}}</p>
            <p v-else-if="!sources?.length">{{tr('无匹配来源','No matching sources')}}</p>
            <p>{{tr('匹配来源','Matching sources')}} {{sources?.length}}</p>
            <article v-for="row in sources" :key="row.id">
              <strong>{{tr('来源','Source')}} · {{row.id}}</strong>
              <RouterLink :to="{...project('project-sync-access'),query:{sourceId:row.id}}">{{t('paths.viewSource')}}</RouterLink>
              <p>{{tr('当前修订','Current revision')}} {{row.revision}}</p>
              <details v-if="row.faults.length">
                <summary>{{tr('异常记录','Failure history')}} · {{row.faults.length}}</summary>
                <div v-for="fault in row.faults" :key="fault.id"><p><time :title="String(fault.createdAtMs)">{{time(fault.createdAtMs)}}</time> · {{tr('修订','Revision')}} {{fault.revision}} · {{t('syncStatus.states.'+fault.state)}} · {{fault.id}}</p>
                  <CopyRecovery :base="client.baseUrl" :workspace="workspaceId" :project="projectId" kind="sync" :parts="[row.id,fault.revision,fault.id]" />
                </div>
              </details>
              <p v-if="row.current">{{tr('当前','Current')}} · {{t('syncStatus.states.'+row.current.state)}}</p>
              <p v-if="!row.attempt">{{tr('尚无检查记录','No check recorded')}}</p>
              <template v-else>
                <p>{{tr('最近尝试','Last attempt')}} · {{t('syncStatus.states.'+row.attempt.state)}} · <time :title="String(row.attempt.createdAtMs)">{{time(row.attempt.createdAtMs)}}</time> · #{{row.attempt.checkId}}</p>
                <p v-if="row.attempt.state==='failed'||row.attempt.state==='lost'">{{reason(row.attempt.reasonCode)}} {{row.attempt.detailCode?reason(row.attempt.detailCode):''}} · {{syncAdvice(row.attempt.reasonCode)}}</p>
              </template>
            </article>
          </template>
          <p>{{tr('在客户端找到同一项目和来源，确认没有在途检查后重新检查，审阅差异再应用，最后刷新本页。','Open the same project and source in the desktop client. Wait for pending checks, run a new check, review differences before applying, then refresh here.')}}</p>
          <div class="buttons"><RouterLink :to="project('project-sync-access')">{{tr('检查与凭据状态','Checks and credentials')}}</RouterLink></div>
        </section>
        <section>
          <h3>{{tr('外部分享风险','External sharing risks')}}</h3>
          <p v-if="!facts.external">{{unavailable('external')}}</p>
          <template v-else>
            <p v-if="query.trim() && !facts.external.rows.some(pub=>pub.grants.some(g=>match(pub.id,g.id,g.owner)))" role="status">
              {{tr('未找到匹配的外部授权','No matching external grants')}}
            </p>
            <p v-if="facts.external.limited" role="status">{{tr('仅显示当前账号可管理的分享类型。','Only sharing types this account may manage are shown.')}}</p>
            <p>{{tr('已检查发布物','Publications checked')}} {{facts.external.rows.length}} · {{tr('无法读取','Unreadable')}} {{facts.external.missing}} · {{tr('外部活跃授权','Active external grants')}} {{facts.external.rows.reduce((n,r)=>n+r.grants.length,0)}}</p>
            <template v-for="pub in facts.external.rows" :key="pub.id">
              <article v-for="grant in pub.grants.filter(g=>match(pub.id,g.id,g.owner))" :key="grant.id">
                <strong>{{tr('发布物','Publication')}} #{{pub.id}} · {{tr('授权','Grant')}} #{{grant.id}}</strong>
                <p>{{tr('责任人','Owner')}} #{{grant.owner}} · {{grant.purpose==='call'?tr('外部调用','External calls'):tr('外部查看','External views')}}</p>
                <p v-if="grant.purpose==='view'">{{describeGrantDownload(grant.download,locale.startsWith('en'))}}
                  <span v-if="grant.download.source"> · {{t('collaboration.sources.'+grant.download.source)}}</span>
                </p>
                <p>{{tr('到期','Expires')}} · <time :title="String(grant.expiry)">{{time(grant.expiry)}}</time></p>
              </article>
            </template>
          </template>
          <RouterLink :to="project('project-collaboration')">{{tr('核对分享并轮换或撤销授权','Review sharing and rotate or revoke grants')}}</RouterLink>
        </section>
        <section>
          <h3>{{tr('通知投递异常','Delivery failures')}}</h3>
          <p v-if="!facts.deliveries">{{unavailable('deliveries')}}</p>
          <p v-else-if="!facts.deliveries.length">{{tr('无异常投递','No delivery failures')}}</p>
          <p v-else-if="!deliveries?.length">{{tr('无匹配投递','No matching deliveries')}}</p>
          <article v-for="item in deliveries" :key="item.id">
            <strong>{{tr('投递','Delivery')}} #{{item.id}} · {{tr('事件','Event')}} #{{item.eventId}}</strong>
            <p>{{tr('渠道','Channel')}} #{{item.channelId}} · {{tr('版本','Version')}} {{item.version}} · {{tr('已尝试','Attempts')}} {{item.attempts}} <span v-if="item.status"> · HTTP {{item.status}}</span></p>
            <p>{{tr('截止','Deadline')}} <time :title="item.deadline" :datetime="item.deadline">{{time(item.deadline)}}</time></p>
            <button v-if="item.retryable" :disabled="!!retry||sending||locked.has(item.id)" data-testid="delivery-review" @click="retry=item;receipt=''">{{tr('重试原投递','Retry delivery')}}</button>
            <small v-else>{{tr('无法安全重试，请核对送达状态、渠道与剩余额度。','Verify delivery, channel and remaining budget before recovery.')}}</small>
          </article>
          <div v-if="retry" role="group" @keydown.esc="!sending&&(retry=undefined)">
            <p>{{tr('将原事件','Resend event')}} #{{retry.eventId}} {{tr('向原渠道','to original channel')}} #{{retry.channelId}} · {{tr('仅发送一次。请先核实未送达，避免重复处理。','Send once. Verify non-delivery to avoid duplicate processing.')}}</p>
            <div class="buttons">
              <button :disabled="sending" data-testid="delivery-cancel" @click="retry=undefined">{{tr('取消','Cancel')}}</button>
              <button :disabled="sending" data-testid="delivery-confirm" @click="confirmRetry">{{tr('确认重试','Confirm retry')}}</button>
            </div>
          </div>
          <p role="status">{{receipt}}</p>
        </section>
        <section>
          <h3>{{tr('最近授权变更','Recent access changes')}}</h3>
          <p v-if="!facts.changes">{{unavailable('changes')}}</p>
          <p v-else-if="!facts.changes.length">{{tr('尚无授权变更记录','No access changes recorded')}}</p>
          <p v-else-if="!changes?.length">{{tr('无匹配事件','No matching events')}}</p>
          <p v-for="row in changes?.slice(0,size*page)" :key="row.domain+row.id"><time :title="row.time" :datetime="row.time">{{time(row.time)}}</time> · {{changeLabel(row.action)}} · {{tr('事件','Event')}} {{t('collaboration.auditDomains.'+row.domain)}} #{{row.id}} · {{tr('对象','Object')}} {{row.objectKind}} {{row.objectId??'—'}} · {{tr('操作人','Actor')}} {{row.actorId??'—'}}
            <RouterLink :to="{...project('project-collaboration'),hash:'#audit',query:{event:row.action,object:row.objectKind&&row.objectId?row.objectKind+':'+row.objectId:undefined}}"
              target="_blank" rel="noopener">{{tr('查看审计','View audit')}}</RouterLink>
          </p>
          <button v-if="changes && changes.length>page*size" type="button" @click="page++">{{tr('显示更多','Show more')}}</button>
          <RouterLink :to="project('project-collaboration')">{{tr('查看完整审计','Inspect audit details')}}</RouterLink>
        </section>
      </div>
    </template>
  </main>
</template>
<style scoped src="../styles/admin-controls.css"></style>
<style scoped>
.operations{max-width:1500px;overflow-wrap:anywhere;line-height:1.6}
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:16px;align-items:start}
section{min-width:0;border:1px solid var(--border,#d8dee7);padding:16px;border-radius:8px}
.operations>section{margin-block:12px}
article{margin:10px 0;padding:8px 0;border-top:1px solid var(--border,#d8dee7)}
h3{margin:0 0 8px}
p{margin:6px 0}
.notice{margin:0 0 14px}
.buttons{display:flex;gap:10px 16px;align-items:center;flex-wrap:wrap}
.failure{border-inline-start:2px solid var(--border,#d8dee7);padding:4px 10px;margin:8px 0}
summary{cursor:pointer}
</style>
