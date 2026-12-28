<script setup lang="ts">
/**
 * 代理节点视图（front-rebuild 表现层重做）：页面骨架 = 标题 + 范围说明 + 重新加载 → 错误/校验/冲突
 * 三条既有 alert 通道 → 平台分支（节点清单 + 搜索筛选 + 节点详情：可用状态胶囊、应用状态、部署上限、
 * 运行身份折叠区、配置表、授权与登记）或工作区分支（分配代理 + 工作区执行策略表）。业务行为与请求契约
 * 不变：草稿、锁定条件、保存/撤销时序、错误与校验文案通道全部沿用既有 store 与 api 辅助。
 */
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { defaultAgentConfig, defaultPolicyConfig, displayValue, wireValue, fieldUnit, readableTime, validationMessage, type AgentImpact, type AgentPatch, type PolicyPatch } from "../api/agents.js";
import type { AgentsStore } from "../stores/agents.js";
import { useAdminFormNavigation } from "../composables/adminFormNavigation.js";
import StressCapacityView from '../components/StressCapacityView.vue';
import { CloseCircleOutlined, InboxOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons-vue";
const props = defineProps<{ agents: AgentsStore; platform: boolean; workspaceId?: string }>();
const { t,locale } = useI18n();
const tr=(zh:string,en:string)=>locale.value==='zh-CN'?zh:en;
const draft = ref<Record<string,string|number>>({}), policyDraft = ref<Record<string,string|number>>({});
const nodeName = ref(""), accepting = ref(true), queue = ref(100), createName = ref("");
const grantIds = ref<string[]>([]), allocationAgent = ref(""), allocationIds = ref<string[]>([]);
const revokeConfirmed = ref(false);
const rotationConfirmed = ref(false);
const impact=ref<AgentImpact>(), impactPending=ref(false), impactFailed=ref(false);
const isolationConfirmed=ref(false);
const draining=computed(()=>!!impact.value && (impact.value.inFlight>0 || impact.value.pendingReports>0));
const canRetire=computed(()=>!!impact.value && !!props.agents.node && !locked.value &&
  (draining.value ? isolationConfirmed.value : !props.agents.node.revoked));
const affectedWorkspaces = computed(()=>(impact.value?.workspaceIds ?? props.agents.workspaceIds).map(id=>{
  const name=props.agents.directory.find(row=>row.id===id)?.name;
  return name ? name+' · '+id : '#'+id;
}));
let impactRead=0;
function clearImpact(){
  impactRead++;
  rotationConfirmed.value=revokeConfirmed.value=isolationConfirmed.value=false;
  impact.value=undefined;
  impactFailed.value=impactPending.value=false;
}
onBeforeUnmount(clearImpact);
async function inspectImpact(){
  const node=props.agents.node;
  if (!node || locked.value || impactPending.value) return;
  clearImpact();
  const ticket=impactRead;
  impactPending.value=true;
  try {
    const result=await props.agents.readImpact(node.id);
    if(ticket===impactRead && props.agents.node===node) impact.value=result;
  } catch { if(ticket===impactRead) impactFailed.value=true; }
  finally { if(ticket===impactRead) impactPending.value=false; }
}
async function changeIdentity(action:'issue'|'revoke'){
  const node=props.agents.node;
  if (!node || !impact.value || locked.value || (action==='issue' ? node.revoked || !rotationConfirmed.value : !canRetire.value || !revokeConfirmed.value) || !mayLeave()) return;
  const isolation=draining.value && isolationConfirmed.value ? impact.value : undefined;
  clearImpact();
  props.agents.enrollment=null;
  if(action==='issue') await props.agents.issueEnrollment(node.id);
  else await props.agents.revoke(node.id,isolation);
}
const queueNever=ref(false);
const agentFields = Object.keys(defaultAgentConfig) as (keyof typeof defaultAgentConfig)[];
const policyFields = Object.keys(defaultPolicyConfig) as (keyof typeof defaultPolicyConfig)[];
const locked = computed(()=>!props.platform || props.agents.busy || props.agents.conflict);
const allocationLocked=computed(()=>props.agents.busy||props.agents.conflict||props.agents.allocationStatus!=="ready"||props.agents.allocationWorkspaceId!==props.workspaceId||props.agents.allocationAgentId!==allocationAgent.value);

// —— 筛选（纯展示层：不发请求、不改 store；空值时清除按钮禁用）——
const nodeKeyword = ref(""), projectKeyword = ref("");
const nodeFiltering = computed(()=>nodeKeyword.value.trim()!=="");
const projectFiltering = computed(()=>projectKeyword.value.trim()!=="");
const visibleNodes = computed(()=>{const q=nodeKeyword.value.trim().toLowerCase();if(q==="")return props.agents.nodes;return props.agents.nodes.filter(n=>n.name.toLowerCase().includes(q)||n.id.toLowerCase().includes(q));});
const visibleProjects = computed(()=>{const q=projectKeyword.value.trim().toLowerCase();if(q==="")return props.agents.projects;return props.agents.projects.filter(p=>p.name.toLowerCase().includes(q)||p.id.toLowerCase().includes(q));});
const { mayLeave } = useAdminFormNavigation({
  busy: () => props.agents.busy,
  dirty: () => {
    const node = props.agents.node;
    return !!node && props.platform && (
      nodeName.value !== node.name || accepting.value !== node.acceptingJobs || queue.value !== node.agentPolicy.maxQueuedJobs
      || agentFields.some(key => String(draft.value[key]) !== String(displayValue(key, node.config[key])))
      || grantIds.value.length !== props.agents.workspaceIds.length
      || props.agents.workspaceIds.some(id => !grantIds.value.includes(id))
    );
  },
  message: key => t(key),
});
function selectNode(id: string) {
  if (!props.platform || props.agents.node?.id === id || !mayLeave()) return;
  void props.agents.selectNode(id);
}
function clearNodeFilter(){nodeKeyword.value="";}
function clearProjectFilter(){projectKeyword.value="";}

watch(()=>props.agents.node, node=>{
  draft.value = node ? Object.fromEntries(Object.entries(node.config).map(([k,v])=>[k,displayValue(k,v)])) : {};
  nodeName.value=node?.name??""; accepting.value=node?.acceptingJobs??true;queue.value=node?.agentPolicy.maxQueuedJobs??100;revokeConfirmed.value=false;
},{immediate:true});
watch(()=>props.agents.workspaceIds,ids=>{grantIds.value=[...ids];},{immediate:true});
watch(()=>[props.agents.node,props.agents.workspaceIds],clearImpact,{flush:"sync"});
watch(()=>props.agents.allocation,ids=>{allocationIds.value=[...ids];},{immediate:true});
watch(()=>props.agents.workspace,()=>{policyDraft.value={};queueNever.value=false;});
watch(()=>[props.platform,props.workspaceId] as const,([platform,ws])=>{
  if(ws){allocationAgent.value="";void props.agents.loadWorkspace(ws);}
  else if(platform){void props.agents.refreshNodes();void props.agents.loadDirectory();}
},{immediate:true});
watch(allocationAgent,id=>{if(id&&props.workspaceId)void props.agents.loadAllocation(props.workspaceId,id);});
type SaveSection = "node" | "policy" | "allocation" | "grants";
const savingSection = ref<SaveSection | null>(null);
async function saveSection(section: SaveSection, submit: () => Promise<unknown>) {
  if (savingSection.value || props.agents.busy || props.agents.conflict) return;
  savingSection.value = section;
  try { await submit(); }
  finally { savingSection.value = null; }
}
async function saveNode(){
  const node=props.agents.node;if(!node||locked.value)return;
  const config: Record<string,unknown>={};
  for(const key of agentFields){if(String(draft.value[key])===String(displayValue(key,node.config[key])))continue;const value=key==="scriptMode"?draft.value[key]:wireValue(key,draft.value[key]??"");if(value!==node.config[key])config[key]=value;}
  await props.agents.saveNode(node.id,config as AgentPatch,{name:nodeName.value,acceptingJobs:accepting.value,expectedPolicyVersion:node.agentPolicy.version,policy:{maxQueuedJobs:queue.value}});
}
async function saveWorkspace(){
  if(!props.workspaceId)return;
  const patch:Record<string,unknown>={};for(const [key,value] of Object.entries(policyDraft.value))if(value!=="")patch[key]=wireValue(key,value);
  if(queueNever.value)patch.queueTimeoutMs=null;
  await props.agents.saveWorkspace(props.workspaceId,patch as PolicyPatch);
}
function nodeEffective(key:keyof typeof defaultAgentConfig){return props.agents.node?.restrictions.find(r=>r.field===`agent.${key}`)?.effectiveValue??props.agents.node?.config[key];}
function refresh(){
  if(!mayLeave())return;
  if(props.workspaceId){void props.agents.loadWorkspace(props.workspaceId);allocationAgent.value="";}
  else if(props.agents.node)void props.agents.selectNode(props.agents.node.id);
  else void props.agents.refreshNodes();
}
/** 可用状态胶囊色调（纯展示；判定仍用原枚举）。 */
function availabilityTone(value:string){return value==="available"?"pill-pass":value==="revoked"?"pill-fail":value==="runtime-missing"?"pill-warn":"pill-info";}
function applicationTone(value:string){return value==="applied"?"pill-pass":value==="pending"?"pill-warn":"pill-fail";}
</script>
<template>
  <section class="admin-page agents-view" data-testid="agents-view">
    <div class="page-head">
      <div class="page-head-text">
        <h2 class="page-title">{{ t(workspaceId ? "agents.workspaceTitle" : "agents.title") }}</h2>
        <p class="page-sub">{{ t("agents.scopeHint") }}</p>
      </div>
      <div class="page-actions">
        <button type="button" class="reload-action" @click="refresh">
          <ReloadOutlined />
          <span>{{ t("agents.reload") }}</span>
        </button>
      </div>
    </div>

    <p v-if="agents.error" class="page-alert" role="alert">{{ agents.error }}</p>
    <ul v-if="agents.validationIssues.length" class="page-alert issue-list" role="alert"><li v-for="(issue,index) in agents.validationIssues" :key="index">{{validationMessage(issue,t)}}</li></ul>
    <p v-if="agents.conflict" class="page-alert" role="alert">{{ t("agents.conflict") }}</p>

    <template v-if="workspaceId">
      <section class="section">
        <div class="section-head">
          <h3 class="section-title">{{ t("agents.allocations") }}</h3>
        </div>
        <label class="form-field alloc-select">
          <span class="form-label">{{ t("agents.agent") }}</span>
          <select v-model="allocationAgent"><option value="">{{ t("agents.choose") }}</option><option v-for="n in agents.available" :key="n.id" :value="n.id">{{ n.name }} · {{ n.id }}</option></select>
        </label>
        <div v-if="allocationAgent" class="alloc-body">
          <p v-if="agents.allocationStatus==='loading'" class="hint" role="status">{{t('agents.allocationLoading')}}</p>
          <p v-if="agents.allocationStatus==='failed'" class="form-error">{{t('agents.allocationFailed')}} <button type="button" @click="agents.loadAllocation(workspaceId,allocationAgent)">{{t('agents.reload')}}</button></p>
          <div class="filter-bar">
            <label class="filter-search">
              <SearchOutlined class="filter-icon" aria-hidden="true" />
              <input v-model="projectKeyword" :placeholder="t('agents.searchPlaceholder')" :aria-label="t('agents.searchPlaceholder')" data-testid="agents-project-search" />
            </label>
            <button type="button" class="filter-clear" :disabled="!projectFiltering" data-testid="agents-project-filter-clear" @click="clearProjectFilter">
              <CloseCircleOutlined />
              <span>{{ t("agents.clearSearch") }}</span>
            </button>
            <span class="filter-count num">{{ t("agents.resultCount", { shown: visibleProjects.length, total: agents.projects.length }) }}</span>
          </div>
          <div class="checks">
            <label v-for="p in visibleProjects" :key="p.id"><input type="checkbox" v-model="allocationIds" :value="p.id" :disabled="allocationLocked" />{{ p.name }} · {{ p.id }}</label>
            <p v-if="!visibleProjects.length" class="empty-inline">{{ projectFiltering ? t("agents.noResults") : t("agents.choose") }}</p>
          </div>
          <button data-testid="agent-save-allocation" :aria-label="t('agents.saveAllocationLabel')" :aria-busy="savingSection === 'allocation'" class="primary-action" :disabled="allocationLocked" @click="saveSection('allocation', () => agents.allocate(workspaceId!,allocationAgent,allocationIds))">{{ t(savingSection === 'allocation' ? "common.saving" : "agents.saveAllocation") }}</button>
        </div>
      </section>

      <section class="section">
        <div class="section-head">
          <h3 class="section-title">{{ t("agents.workspacePolicy") }}</h3>
        </div>
        <p class="hint">{{ t("agents.inheritHint") }}</p>
        <p class="hint">{{ t('agents.stressBudgetHint') }}</p>
        <form v-if="agents.workspace" class="policy-form" @submit.prevent="saveSection('policy', saveWorkspace)">
          <div class="table-scroll"><table><thead><tr><th>{{ t("agents.field") }}</th><th>{{ t("agents.default") }}</th><th>{{ t("agents.effective") }}</th><th>{{ t("agents.source") }}</th><th>{{ t("agents.override") }}</th></tr></thead>
            <tbody><tr v-for="key in policyFields" :key="key"><th scope="row">{{ t(`agents.fields.${key}`) }} ({{ t(`agents.units.${fieldUnit(key)}`) }})</th><td>{{ displayValue(key,defaultPolicyConfig[key]) }}</td><td>{{ displayValue(key,agents.workspace.policy[key]) }}</td><td>{{ t(`agents.sources.${agents.workspace.sources[`policy.${key}`]??'default'}`) }}</td><td><input type="number" step="any" :value="policyDraft[key]" @input="policyDraft[key]=($event.target as HTMLInputElement).value" :aria-label="t(`agents.fields.${key}`)" :disabled="agents.busy||agents.conflict" /></td></tr></tbody></table></div>
          <p class="version-line num">{{ t("agents.savedVersion") }}: {{ agents.workspace.configVersion }} · {{ t("agents.policyVersion") }}: {{ agents.workspace.policyVersion }}</p>
          <label class="switch"><input type="checkbox" v-model="queueNever" :disabled="agents.busy||agents.conflict" /><span>{{t('agents.queueNever')}}</span></label>
          <p class="hint">{{t('agents.retentionHint')}}</p>
          <div class="form-actions"><button data-testid="agent-save-policy" :aria-label="t('agents.savePolicyLabel')" :aria-busy="savingSection === 'policy'" class="primary-action" :disabled="agents.busy||agents.conflict">{{ t(savingSection === 'policy' ? "common.saving" : "agents.savePolicy") }}</button></div>
        </form>
        <p v-else-if="!agents.error" class="loading-line" role="status">{{ t("agents.loading") }}</p>
      </section>
    </template>

    <template v-else>
      <form v-if="platform" class="toolbar create-node" @submit.prevent="mayLeave() && agents.createNode(createName)">
        <label class="form-field create-field"><span class="form-label">{{ t("agents.name") }}</span><input required maxlength="128" v-model="createName" /></label>
        <button :disabled="agents.busy">{{ t("agents.create") }}</button>
      </form>
      <div class="node-layout">
        <nav class="node-nav" :aria-label="t('agents.title')">
          <label class="filter-search node-filter">
            <SearchOutlined class="filter-icon" aria-hidden="true" />
            <input v-model="nodeKeyword" :placeholder="t('agents.searchPlaceholder')" :aria-label="t('agents.searchPlaceholder')" data-testid="agents-node-search" />
          </label>
          <button v-for="n in visibleNodes" :key="n.id" class="node-item" :aria-pressed="agents.node?.id===n.id" :title="n.name" :disabled="agents.busy" @click="selectNode(n.id)">
            <span class="node-item-name">{{ n.name }}</span>
            <span class="node-item-id mono">{{ n.id }}</span>
            <span v-if="n.revoked" class="pill pill-fail">{{ t("agents.availability.revoked") }}</span>
          </button>
          <p v-if="agents.loading && !agents.nodes.length" class="empty-inline" role="status">{{ t("agents.loading") }}</p>
          <p v-else-if="!visibleNodes.length" class="empty-inline">{{ nodeFiltering ? t("agents.noResults") : t("agents.choose") }}</p>
        </nav>
        <div v-if="agents.node" class="node-detail">
          <div class="node-head">
            <h3 class="section-title">{{ agents.node.name }}</h3>
            <span class="pill" :class="availabilityTone(agents.node.availability)">{{ t(`agents.availability.${agents.node.availability}`) }}</span>
            <span class="pill" :class="applicationTone(agents.node.status)">{{ t(`agents.application.${agents.node.status}`) }}</span>
            <span class="hint">{{ t("agents.lastSeen") }}: {{ readableTime(agents.node.lastSeenAt) }}</span>
          </div>
          <StressCapacityView v-if="agents.node.stressCapacity" :capacity="agents.node.stressCapacity" />
          <p data-testid="agent-application" class="application-line num">{{ t(`agents.application.${agents.node.status}`) }} · {{ t("agents.savedVersion") }}: {{ agents.node.configVersion }} · {{ t("agents.appliedVersion") }}: {{ agents.node.appliedConfigVersion }}<span v-if="agents.node.runtime"> · {{ t("agents.runtimeAppliedVersion") }}: {{ agents.node.runtime.configuration.appliedConfigVersion }}</span></p>
          <p class="hint">{{ t("agents.pending") }}: {{ agents.node.pendingFields.map(k=>t(`agents.fields.${k}`)).join('、')||t('agents.none') }} · {{ t("agents.restart") }}: {{ agents.node.restartRequiredFields.map(k=>t(`agents.fields.${k}`)).join('、')||t('agents.none') }}</p>
          <p class="hint">{{ t("agents.applicationHint") }}</p>
          <p class="hint num">{{t('agents.deploymentCeiling')}}: {{agents.node.deployment.maxAgentConcurrentJobs}} · {{t('agents.externalMemory')}}: {{agents.node.deployment.agentMemoryLimitBytes===null?t('agents.notConfigured'):displayValue('agentMemoryLimitBytes',agents.node.deployment.agentMemoryLimitBytes)+' MiB'}} · {{t('agents.externalCpu')}}: {{agents.node.deployment.agentCpuLimit??t('agents.notConfigured')}}</p>
          <div v-if="agents.node.runtime" class="runtime">
            <p>Node {{ agents.node.runtime.nodeVersion }} · V8 {{ agents.node.runtime.v8Version }} · {{ t("agents.protocol") }} {{ agents.node.runtime.protocolVersion }}</p>
            <p>{{ t("agents.capabilities") }}: {{ agents.node.runtime.capabilities.join(', ') }}</p>
            <details><summary>{{ t("agents.runtimeIdentity") }} · Core {{ agents.node.runtime.coreBuildId.slice(0,12) }}</summary><dl class="kv"><dt>Core</dt><dd class="mono">{{ agents.node.runtime.coreBuildId }}</dd><dt>{{ t("agents.scriptApi") }}</dt><dd class="mono">{{ agents.node.runtime.scriptApiId }}</dd><dt>{{ t("agents.compatibility") }}</dt><dd class="mono">{{ agents.node.runtime.runtimeCompatibilityId }}</dd></dl></details>
          </div>
          <form class="node-form" @submit.prevent="saveSection('node', saveNode)">
            <div class="node-form-head">
              <label class="form-field node-name-field"><span class="form-label">{{ t("agents.name") }}</span><input v-model="nodeName" :disabled="locked" required maxlength="128" /></label>
              <label class="switch"><input type="checkbox" v-model="accepting" :disabled="locked" /><span>{{ t("agents.accepting") }}</span></label>
            </div>
            <p v-if="!platform" class="notice-readonly">{{ t("agents.platformOnly") }}</p>
            <p class="hint">{{ t('agents.stressBudgetHint') }}</p>
            <div class="table-scroll"><table><thead><tr><th>{{ t("agents.field") }}</th><th>{{ t("agents.default") }}</th><th>{{ t("agents.effective") }}</th><th>{{ t("agents.source") }}</th><th>{{ t("agents.edit") }}</th></tr></thead>
              <tbody><tr v-for="key in agentFields" :key="key"><th scope="row">{{ t(`agents.fields.${key}`) }} {{key==='scriptMode'?'':`(${t(`agents.units.${fieldUnit(key)}`)})`}}</th><td>{{ key==='scriptMode'?t(`agents.scriptModes.${defaultAgentConfig[key]}`):displayValue(key,defaultAgentConfig[key]) }}</td><td>{{ key==='scriptMode'?t(`agents.scriptModes.${agents.node.config[key]}`):displayValue(key,nodeEffective(key)) }}</td><td>{{ t(`agents.sources.${agents.node.sources[key]??'default'}`) }}</td><td>
<select v-if="key==='scriptMode'" v-model="draft[key]" :disabled="locked" :aria-label="t(`agents.fields.${key}`)"><option value="deny">{{ t('agents.scriptModes.deny') }}</option><option value="trusted-core">{{ t('agents.scriptModes.trusted-core') }}</option></select>
                <input v-else type="number" step="any" required :value="draft[key]" @input="draft[key]=($event.target as HTMLInputElement).value" :disabled="locked" :aria-label="t(`agents.fields.${key}`)" :data-testid="key==='maxConcurrentJobs'?'agent-concurrency':undefined" />
              </td></tr></tbody></table></div>
            <label class="form-field queue-field"><span class="form-label">{{ t("agents.agentQueue") }} ({{ t('agents.units.count') }})</span><input type="number" min="1" step="1" required v-model.number="queue" :disabled="locked" /></label>
            <p class="hint">{{ t("agents.trustedRisk") }}</p>
            <ul v-if="agents.node.restrictions.length" class="restrictions"><li v-for="r in agents.node.restrictions" :key="r.field">{{ t(`agents.fields.${r.field.split('.').pop()}`) }}: {{ displayValue(r.field.split('.').pop()!,r.effectiveValue) }} · {{ t("agents.restrictedBy") }} {{ t(`agents.fields.${r.reason.split('.').pop()}`) }}</li></ul>
            <div class="form-actions"><button class="primary-action" data-testid="agent-save" :aria-label="t('agents.saveNodeLabel')" :aria-busy="savingSection === 'node'" :disabled="locked">{{ t(savingSection === 'node' ? "common.saving" : "agents.save") }}</button></div>
          </form>
          <template v-if="platform">
            <section class="section">
              <div class="section-head"><h3 class="section-title">{{ t("agents.workspaceGrants") }}</h3></div>
              <p class="hint">{{ t("agents.grantsHint") }}</p>
              <div class="checks"><label v-for="w in agents.directory" :key="w.id"><input type="checkbox" v-model="grantIds" :value="w.id" :disabled="agents.busy" />{{ w.name }} · {{ w.id }}</label></div>
              <div class="form-actions"><button data-testid="agent-save-grants" :aria-label="t('agents.saveGrantsLabel')" :aria-busy="savingSection === 'grants'" :disabled="agents.busy||agents.conflict" @click="saveSection('grants', () => agents.saveGrants(agents.node!.id,grantIds))">{{ t(savingSection === 'grants' ? "common.saving" : "agents.saveGrants") }}</button></div>
            </section>
            <section class="section">
              <div class="section-head"><h3 class="section-title">{{ t("agents.registration") }}</h3></div>
              <div data-testid="agent-impact" class="identity-impact">
                <strong>{{ agents.node.name }} · #{{ agents.node.id }} · {{ affectedWorkspaces.length }} {{ tr('个已授权工作区','authorized workspaces') }}</strong>
                <p v-if="affectedWorkspaces.length">{{ affectedWorkspaces.join(' · ') }}</p>
                <button type="button" data-testid="agent-check-impact" :disabled="locked||impactPending" @click="inspectImpact">
                  {{ impactPending ? tr("正在核对…","Checking…") : impact ? tr("刷新影响","Refresh impact") : tr("核对影响","Check impact") }}
                </button>
                <span v-if="impactFailed" role="alert">{{tr("无法核对，请重试。","Check failed. Retry.")}}</span>
                <template v-if="impact">
                  <div class="impact-counts" role="status">
                    <span>{{tr("关联项目","Linked projects")}} {{impact.associated}}</span>
                    <span>{{tr("作为默认代理","Project defaults")}} {{impact.defaults}}</span>
                    <span>{{tr("计划","Schedules")}} {{impact.schedules}} · {{tr("启用","Enabled")}} {{impact.enabled}}</span>
                    <span>{{tr("在途（含排队）","In flight incl. queued")}} {{impact.inFlight}}</span>
                    <span>{{tr("已结束待归档","Ended, awaiting archive")}} {{impact.pendingReports}}</span>
                  </div>
                  <p v-if="impact.unknown" role="status">{{tr("全平台无法判断代理归属的计划","Schedules with unknown agent across the platform")}} {{impact.unknown}}</p>
                  <p>{{tr("以上为本次核对结果。迁移前请暂停接单并联系项目负责人。","Snapshot only. Pause new jobs and contact project owners before migration.")}}</p>
                  <p v-if="draining" role="alert">{{tr("请保持原代理在线，处理队列并等待报告上传，再刷新影响。仍有在途或待归档项时，新登记码无法兑换。","Keep the current agent online, resolve the queue and wait for uploads, then refresh. Enrollment is blocked until both counts reach zero.")}}</p>
                </template>
                <p>{{ tr('用新码登记后，旧身份将失效。请核对新心跳和脚本授权后再接单。退役将撤销节点身份，依赖它的计划可能无法执行。','Enrolling with the new code replaces the old identity. Verify heartbeat and script grants before resuming. Retirement revokes this identity and can interrupt dependent schedules.') }}</p>
              </div>
              <label class="switch"><input type="checkbox" data-testid="agent-rotation-confirm" v-model="rotationConfirmed" :disabled="!impact||locked||agents.node.revoked" /><span>{{ tr('我已核对影响，确认签发新登记码','I have reviewed the impact and want to issue a new enrollment code') }}</span></label>
              <div class="form-actions"><button data-testid="agent-issue" :disabled="!impact||!rotationConfirmed||locked||agents.node.revoked" @click="changeIdentity('issue')">{{ t("agents.issueEnrollment") }}</button></div>
              <div v-if="agents.enrollment" class="enrollment"><p class="hint">{{ t("agents.enrollmentHint") }} · {{ t("agents.expires") }} {{ readableTime(agents.enrollment.expiresAt) }}</p><output class="token mono">{{ agents.enrollment.enrollmentToken }}</output><button type="button" @click="agents.enrollment=null">{{ t('agents.hideEnrollment') }}</button></div>
              <label v-if="draining" class="switch"><input type="checkbox" data-testid="agent-isolated" v-model="isolationConfirmed" :disabled="locked" />
                <span>{{tr("仅限紧急处置。我已在主机上隔离节点并停止全部执行进程，确认终止在途任务、放弃未上传报告。操作不可撤销。","Emergency only. I isolated this host and stopped every execution process. End active jobs and discard pending uploads. This is irreversible.")}}</span>
              </label>
              <label class="switch"><input type="checkbox" data-testid="agent-revoke-confirm" v-model="revokeConfirmed" :disabled="!impact||locked||(agents.node.revoked&&!draining)" /><span>{{ t("agents.revokeConfirm") }}</span></label>
              <div class="form-actions"><button class="danger-action" data-testid="agent-retire" :disabled="!revokeConfirmed||!canRetire" @click="changeIdentity('revoke')">{{ draining ? tr("紧急终止并撤权","Stop jobs and revoke") : t("agents.revoke") }}</button></div>
            </section>
          </template>
        </div>
        <p v-else class="empty-state node-empty"><InboxOutlined class="empty-icon" aria-hidden="true" /><span class="empty-title">{{ t("agents.choose") }}</span></p>
      </div>
    </template>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.agents-view {
  max-width: 1500px;
  min-width: 0;
}
.identity-impact { overflow-wrap:anywhere; line-height:1.6; margin-bottom:12px; }
.impact-counts { display:flex; flex-wrap:wrap; gap:4px 16px; margin-top:8px; font-variant-numeric:tabular-nums; }
.identity-impact p { margin:4px 0; }

.page-head-text {
  min-width: 0;
}

.page-alert {
  margin: 0 0 12px;
}

.issue-list {
  padding-left: 28px;
}

.reload-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.hint {
  margin: 0 0 6px;
}

.filter-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 0;
}

.filter-search {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: min(320px, 100%);
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  background: var(--control-bg);
  transition: border-color var(--dur-fast) var(--ease-std);
}

.filter-search:focus-within {
  border-color: var(--accent);
}

.filter-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
}

.filter-search input:not([class*="ant-"]) {
  min-height: 30px;
  padding: 0;
  border: 0;
}

.filter-search input:not([class*="ant-"]):hover {
  border: 0;
}

.filter-search input:focus-visible {
  outline: none;
}

.filter-icon {
  color: var(--text-subtle);
}

.filter-clear {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.filter-count {
  margin-left: auto;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}

.alloc-select {
  max-width: 420px;
}

.alloc-body {
  margin-top: 12px;
}

.checks {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 260px;
  overflow: auto;
  padding: 8px 12px;
  background: var(--subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}

.checks label {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
}

.empty-inline {
  margin: 0;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}

.loading-line {
  margin: 8px 0;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}

.create-node {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.create-field {
  min-width: 220px;
}

.node-layout {
  display: grid;
  grid-template-columns: minmax(200px, 260px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
  margin-top: 12px;
}

.node-nav {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 70vh;
  overflow: auto;
  padding: 10px;
  background: var(--subtle);
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
}

.node-filter {
  width: 100%;
  margin-bottom: 4px;
}

.node-item {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-height: 30px;
  padding: 4px 8px;
  border: 1px solid transparent;
  border-left: 3px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  text-align: left;
  overflow-wrap: anywhere;
}

.node-item:not(:disabled):hover {
  border-color: transparent;
  background: var(--hover);
  color: var(--text);
}

.node-item[aria-pressed="true"] {
  background: var(--accent-weak);
  border-left-color: var(--accent);
  color: var(--accent);
  font-weight: 600;
}

.node-item-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node-item-id {
  color: var(--text-muted);
  font-size: var(--font-size-xs);
}

.node-detail {
  min-width: 0;
}

.node-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 10px;
}

.application-line {
  margin: 0 0 6px;
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.runtime {
  margin: 12px 0;
  padding: 12px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
}

.runtime p {
  margin: 0 0 6px;
}

.node-form,
.policy-form {
  margin: 16px 0;
  padding: 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg);
}

.node-form-head {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 12px;
}

.node-name-field {
  min-width: 240px;
}

.queue-field {
  max-width: 260px;
  margin-top: 12px;
}

.notice-readonly {
  margin: 0 0 8px;
  padding: 8px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.switch {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.table-scroll {
  max-height: 55vh;
  overflow: auto;
  margin: 12px 0;
}

.table-scroll table {
  min-width: 790px;
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.table-scroll th,
.table-scroll td {
  padding: 5px 12px;
  text-align: left;
  border-bottom: 1px solid var(--divider);
  white-space: nowrap;
  vertical-align: middle;
}

.table-scroll thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
}

.table-scroll tbody tr:hover > :is(th, td) {
  background: var(--hover);
}

.table-scroll td input {
  width: 140px;
}

.version-line {
  margin: 0 0 8px;
  font-size: var(--font-size-sm);
  color: var(--text-secondary);
}

.restrictions {
  margin: 0 0 12px;
  padding-left: 18px;
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
}

.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.enrollment {
  margin: 12px 0;
}

.token {
  display: block;
  margin: 8px 0;
  padding: 10px 12px;
  border: 1px solid var(--warn-border);
  border-radius: var(--radius-sm);
  background: var(--warn-weak);
  overflow-wrap: anywhere;
}

.node-empty {
  margin: 0;
}

.empty-icon {
  font-size: 22px;
  color: var(--text-subtle);
}

@media (max-width: 850px) {
  .node-layout {
    grid-template-columns: 1fr;
  }

  .node-nav {
    max-height: 200px;
  }
}
</style>
