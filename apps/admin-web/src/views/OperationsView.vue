<script setup lang="ts">
import {onBeforeUnmount,ref,shallowRef,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {RouterLink} from 'vue-router';
import {readableTime} from '../api/agents.js';
import type {AdminClient} from '../api/client.js';
import {createOperations,type Operations} from '../api/operations.js';
import AgentRecovery from '../components/AgentRecovery.vue';
import StressCapacityView from '../components/StressCapacityView.vue';

const props=defineProps<{client:AdminClient,workspaceId:string,projectId?:string}>();
const {t,te,locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='zh-CN'?zh:en;
const facts=shallowRef<Partial<Operations>>({});
const failed=ref<(keyof Operations)[]>([]);
const pending=ref(0);
let generation=0;
function refresh(){
  const id=++generation;
  const current=()=>generation===id;
  const api=createOperations(props.client,props.workspaceId,props.projectId,current);
  const keys:(keyof Operations)[]=props.projectId?['agents','schedules','synchronization','external','changes']:['projects','available'];
  facts.value={};
  failed.value=[];
  pending.value=keys.length;
  keys.forEach(async key=>{
    try{
      const result=await api[key]();
      if(current())facts.value={...facts.value,[key]:result};
    }catch{
      if(current())failed.value.push(key);
    }finally{
      if(current())pending.value--;
    }
  });
}
watch(()=>[props.client,props.workspaceId,props.projectId],refresh,{immediate:true});
onBeforeUnmount(()=>generation++);
function unavailable(key:keyof Operations){
  return failed.value.includes(key)
    ? tr('无法读取。请核对范围、权限或网络后刷新。','Unable to read. Check scope, permissions and connectivity, then refresh.')
    : tr('正在读取…','Loading…');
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
  return Number.isFinite(date.getTime())?date.toLocaleString(locale.value):'—';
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
        <button type="button" :disabled="!!pending" @click="refresh">{{pending?tr('刷新中…','Refreshing…'):tr('刷新','Refresh')}}</button>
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
      <p class="notice">{{tr('仅读取当前项目。定时任务、同步源、发布物及下属记录各取首批最多 5 项，授权事件取本页最近 5 项。空结果只代表本次样本。','Current project only. Samples include up to five schedules, sources, publications and child rows per list, and five recent access events from this page. Empty results apply only to this sample.')}}</p>
      <div class="panels">
        <section>
          <h3>{{tr('代理心跳与容量','Heartbeat and capacity')}}</h3>
          <p v-if="!facts.agents">{{unavailable('agents')}}</p>
          <p v-else-if="!facts.agents.agents.length">{{tr('项目没有可见代理','No visible agents in this project')}}</p>
          <article v-for="node in facts.agents?.agents" :key="node.id">
            <strong>{{node.name}} · #{{node.id}} · {{t('agents.availability.'+node.availability)}}</strong>
            <span v-if="facts.agents?.defaultAgentId===node.id"> · {{tr('默认','Default')}}</span>
            <p>{{tr('最近心跳','Last heartbeat')}} · {{node.lastSeenAt?readableTime(node.lastSeenAt):tr('未采集','Not reported')}}</p>
            <AgentRecovery :node="node"/>
            <details v-if="node.stressCapacity"><summary>{{tr('查看六项压测容量','Inspect six load-test limits')}}</summary><StressCapacityView :capacity="node.stressCapacity"/></details>
          </article>
          <RouterLink :to="workspace('workspace-org')">{{tr('项目代理与脚本授权','Project agents and script grants')}}</RouterLink>
        </section>
        <section>
          <h3>{{tr('定时任务与失败','Schedules and failures')}}</h3>
          <p v-if="!facts.schedules">{{unavailable('schedules')}}</p>
          <p v-else-if="!facts.schedules.rows.length">{{tr('本页没有任务','No schedules on this page')}}</p>
          <article v-for="row in facts.schedules?.rows" :key="row.id">
            <strong>{{row.name}} · #{{row.id}} · {{tr('责任人','Owner')}} #{{row.owner}}</strong>
            <p>{{tr('代理','Agent')}} #{{row.agent}} · {{row.enabled?tr('已启用','Enabled'):tr('已停用','Disabled')}}</p>
            <p v-if="row.paused||row.history?.paused||row.history?.status==='paused'">{{tr('已暂停','Paused')}} · {{scheduleReason(row.paused||row.history?.paused)}}</p>
            <p v-if="!row.history">{{tr('无法读取运行历史','Unable to read history')}}</p>
            <template v-else>
              <p v-if="!row.history.failures.length&&!row.history.windows.length">{{tr('本页未记录失败或错过的窗口','No recorded failures or missed windows on this page')}}</p>
              <p v-for="item in row.history.failures" :key="item.id">
                <strong>{{occurrenceLabel(item.state,item.execution.verdict)}}</strong> · {{time(item.plannedAtUtc)}} · {{tr('当次身份','Run identity')}} #{{item.subjectUserId}}
                <span v-if="item.jobId"> · {{tr('作业','Job')}} #{{item.jobId}}</span>
                <span v-if="item.reasonCode"> · {{scheduleReason(item.reasonCode)}}</span>
              </p>
              <p v-for="w in row.history.windows" :key="w.id">{{tr('错过窗口','Missed window')}} · {{time(w.fromUtc)}} – {{time(w.throughUtc)}} · {{scheduleReason(w.reasonCode)}}</p>
              <small v-if="row.history.more">{{tr('客户端中还有早期记录','Older entries are available in the client')}}</small>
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
            <p v-else-if="!facts.synchronization.rows.length">{{tr('无可见来源','No visible sources')}}</p>
            <article v-for="row in facts.synchronization.rows" :key="row.id">
              <strong>{{tr('来源','Source')}} · {{row.id}}</strong>
              <RouterLink :to="{...project('project-sync-access'),query:{sourceId:row.id}}">{{t('paths.viewSource')}}</RouterLink>
              <p v-if="row.current">{{tr('当前','Current')}} · {{t('syncStatus.states.'+row.current.state)}}</p>
              <p v-if="!row.attempt">{{tr('尚无检查记录','No check recorded')}}</p>
              <template v-else>
                <p>{{tr('最近尝试','Last attempt')}} · {{t('syncStatus.states.'+row.attempt.state)}} · {{time(row.attempt.createdAtMs)}}</p>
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
            <p>{{tr('已检查发布物','Publications checked')}} {{facts.external.rows.length}} · {{tr('无法读取','Unreadable')}} {{facts.external.missing}} · {{tr('外部活跃授权','Active external grants')}} {{facts.external.rows.reduce((n,r)=>n+r.grants.length,0)}}</p>
            <template v-for="pub in facts.external.rows" :key="pub.id">
              <article v-for="grant in pub.grants" :key="grant.id">
                <strong>{{tr('发布物','Publication')}} #{{pub.id}} · {{tr('授权','Grant')}} #{{grant.id}}</strong>
                <p>{{tr('责任人','Owner')}} #{{grant.owner}} · {{grant.purpose==='call'?tr('外部调用','External calls'):tr('外部查看','External views')}} · {{grant.download?tr('允许下载','Download allowed'):tr('禁止下载','Download disabled')}}</p>
                <p>{{tr('到期','Expires')}} · {{time(grant.expiry)}}</p>
              </article>
            </template>
            <p v-if="facts.external.more">{{tr('还有未检查的发布物或授权','More publications or grants remain unchecked')}}</p>
          </template>
          <RouterLink :to="project('project-collaboration')">{{tr('核对分享并轮换或撤销授权','Review sharing and rotate or revoke grants')}}</RouterLink>
        </section>
        <section>
          <h3>{{tr('最近授权变更','Recent access changes')}}</h3>
          <p v-if="!facts.changes">{{unavailable('changes')}}</p>
          <p v-else-if="!facts.changes.length">{{tr('本页无匹配事件','No matching events on this page')}}</p>
          <p v-for="row in facts.changes" :key="row.action+row.id">{{time(row.time)}} · {{changeLabel(row.action)}} · {{tr('对象','Object')}} {{row.objectId??'—'}} · {{tr('操作人','Actor')}} {{row.actorId??'—'}}</p>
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
summary{cursor:pointer}
</style>
