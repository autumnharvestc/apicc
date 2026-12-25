<script setup lang="ts">
import ConfirmChange from "../components/ConfirmChange.vue";
import ProtocolMarket from "../components/ProtocolMarket.vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ExclamationCircleOutlined, LoadingOutlined } from "@ant-design/icons-vue";
import { defaultProjectPolicy, displayValue, wireValue, fieldUnit, readableTime, validationMessage, type PolicyPatch, type ScriptGrant } from "../api/agents.js";
import type { AgentsStore } from "../stores/agents.js";
import StressCapacityView from '../components/StressCapacityView.vue';
import AgentRecovery from '../components/AgentRecovery.vue';
const props=defineProps<{ agents: AgentsStore; workspaceId: string; projectId: string; agentId?: string }>();
const {t}=useI18n();
const associated = ref<string[]>([]), defaultAgent = ref(""), choice = ref(""), scriptAgent = ref("");
const policyDraft=ref<Record<string,string|number>>({});
const queueNever=ref(false);
const scope = ref<"script-version"|"project">("script-version"), scripts=ref<ScriptGrant["scripts"]>([]), risk=ref(false), localError=ref("");
const fields=Object.keys(defaultProjectPolicy) as (keyof typeof defaultProjectPolicy)[];
const canManage=computed(()=>props.agents.project?.canManageScripts===true);
const locked=computed(()=>!canManage.value||props.agents.busy||props.agents.conflict);
const scriptNode=computed(()=>props.agents.project?.agents.find(n=>n.id===scriptAgent.value));
const requestedAgentError=computed(()=>props.agentId&&props.agents.project&&!props.agents.project.agents.some(n=>n.id===props.agentId)?t("agents.requestedAgentUnavailable"):"");
/** 单一错误区文案（纯展示）：store 错误、本地校验、指定代理不可用、校验问题与冲突合并，不新增判定。 */
const alertMessages=computed(()=>{const list:string[]=[];if(props.agents.error)list.push(props.agents.error);if(localError.value)list.push(localError.value);if(requestedAgentError.value)list.push(requestedAgentError.value);for(const issue of props.agents.validationIssues)list.push(validationMessage(issue,t));if(props.agents.conflict)list.push(t("agents.conflict"));return list;});
/** 来源胶囊色（纯展示）：项目 / 工作区 / 代理 / 部署 / 默认分别取色。 */
function sourceClass(source:string){return source==="project"?"pill-accent":source==="workspace"?"pill-info":source==="deployment"?"pill-warn":"";}
/** 在线状态胶囊色（纯展示）。 */
function availabilityClass(state:string){return state==="available"?"pill-pass":state==="revoked"||state==="runtime-missing"?"pill-fail":state==="not-accepting"||state==="stale"||state==="disconnected"?"pill-warn":"";}
watch(()=>[props.workspaceId,props.projectId] as const,([ws,p])=>{scriptAgent.value="";choice.value="";policyDraft.value={};localError.value="";void props.agents.loadProject(ws,p);},{immediate:true});
watch(()=>props.agents.settings,s=>{associated.value=[...(s?.agentIds??[])];defaultAgent.value=s?.defaultAgentId??"";policyDraft.value={};queueNever.value=false;},{immediate:true});
watch(()=>[props.agents.project,props.agentId] as const,([project,requested],previous)=>{
  if(!project)return;
  if(requested&&!project.agents.some(n=>n.id===requested)){scriptAgent.value="";return;}
  const currentValid=project.agents.some(n=>n.id===scriptAgent.value);
  const target=requested&&(requested!==previous?.[1]||!currentValid)?requested:currentValid?scriptAgent.value:project.defaultAgentId??project.agents[0]?.id??"";
  if(target!==scriptAgent.value)scriptAgent.value=target;
  else if(target&&canManage.value)void props.agents.loadGrant(props.workspaceId,props.projectId,target);
},{immediate:true});
watch(scriptAgent,id=>{risk.value=false;localError.value="";if(id&&canManage.value)void props.agents.loadGrant(props.workspaceId,props.projectId,id);});
watch(()=>props.agents.grant,g=>{scope.value=g?.scope??"script-version";scripts.value=g?.scripts.map(s=>({...s}))??[];risk.value=false;},{immediate:true});
watch(scope,()=>{risk.value=false;});
function addAgent(){if(choice.value&&!associated.value.includes(choice.value))associated.value.push(choice.value);choice.value="";}
function removeAgent(id:string){associated.value=associated.value.filter(a=>a!==id);if(defaultAgent.value===id)defaultAgent.value="";}
async function saveProject(){
  if(locked.value)return;
  // A selected candidate can be associated in the same save, without an extra confirmation step.
  if(choice.value)addAgent();
  const policy:Record<string,unknown>={};for(const [key,value] of Object.entries(policyDraft.value))if(value!=="")policy[key]=wireValue(key,value);
  if(queueNever.value)policy.queueTimeoutMs=null;
  await props.agents.saveProject(props.workspaceId,props.projectId,{agentIds:associated.value,defaultAgentId:defaultAgent.value||null,policy:policy as PolicyPatch});
}
const revoking = ref(false);
watch([scriptAgent, () => props.agents.grant, () => props.workspaceId, () => props.projectId, locked], () => {
  revoking.value = false;
}, { flush: "sync" });
async function saveGrant(revoke=false){
  if(revoke && !revoking.value)return;
  revoking.value=false;
  if(locked.value||!scriptAgent.value)return;
  localError.value="";
  if(!revoke&&scope.value==="project"&&!risk.value){localError.value=t("agents.trustConfirmation");return;}
  if(!revoke&&scope.value==="script-version"&&scripts.value.some(s=>!s.scriptId.trim()||!/^[a-f0-9]{64}$/.test(s.contentHash))){localError.value=t("agents.invalidScriptVersion");return;}
  await props.agents.saveGrant(props.workspaceId,props.projectId,scriptAgent.value,revoke?"script-version":scope.value,revoke||scope.value==="project"?[]:scripts.value,!revoke&&risk.value);
}
function agentName(id:string){return props.agents.candidates.find(n=>n.id===id)?.name??props.agents.project?.agents.find(n=>n.id===id)?.name??id;}
</script>
<template>
  <section class="admin-page project-agents" data-testid="project-agents-view">
    <ConfirmChange v-if="revoking" test-id="script-revoke" :action="t('agents.revokeApproval')"
      :prompt="t('confirmChange.scripts', { project: projectId, agent: agentName(scriptAgent) + ' · ' + scriptAgent })"
      @cancel="revoking=false" @confirm="saveGrant(true)" />
    <header class="page-head">
      <div class="head-text">
        <h2 class="page-title">{{t('agents.projectTitle')}} · <span class="mono">{{projectId}}</span></h2>
        <p class="page-sub">{{t('agents.scopeHint')}}</p>
      </div>
      <div class="page-actions">
        <span v-if="agents.loading" class="pill"><LoadingOutlined /> {{t('agents.allocationLoading')}}</span>
        <button @click="agents.loadProject(workspaceId,projectId)">{{t('agents.reload')}}</button>
      </div>
    </header>

    <!-- 单一错误区：store 错误、本地校验、指定代理不可用、校验问题与冲突合并呈现（只保留一个 role="alert"） -->
    <div v-if="alertMessages.length" class="alert" role="alert">
      <ExclamationCircleOutlined class="alert-icon" />
      <ul class="alert-list"><li v-for="(message,index) in alertMessages" :key="index">{{message}}</li></ul>
    </div>

    <p v-if="!agents.project&&!agents.loading" class="empty-line">{{t('agents.projectUnavailable')}}</p>

    <template v-if="agents.project&&agents.settings">
      <p v-if="!canManage" class="notice">{{t('agents.projectReadOnly')}}</p>

      <form class="project-form" @submit.prevent="saveProject">
        <section class="section">
          <div class="section-head">
            <h3 class="section-title">{{t('agents.associatedRuntime')}}</h3>
            <span class="pill">{{t('agents.savedVersion')}}: {{agents.settings.configVersion}}</span>
            <span class="pill">{{t('agents.policyVersion')}}: {{agents.settings.policyVersion}}</span>
          </div>
          <div v-if="canManage" class="toolbar">
            <label class="field">
              <span class="field-label">{{t('agents.allocatedCandidates')}}</span>
              <select data-testid="project-agent-choice" v-model="choice" :disabled="locked">
                <option value="">{{t('agents.choose')}}</option>
                <option v-for="node in agents.candidates.filter(n=>!associated.includes(n.id))" :key="node.id" :value="node.id">{{node.name}} · {{node.id}}</option>
              </select>
            </label>
            <button type="button" :disabled="locked||!choice" @click="addAgent">{{t('agents.associate')}}</button>
          </div>
          <ul class="associated-list">
            <li v-for="id in associated" :key="id">
              <span class="associated-name">{{agentName(id)}}</span>
              <span class="mono muted">{{id}}</span>
              <span v-if="defaultAgent===id" class="pill pill-accent">{{t('agents.defaultAgent')}}</span>
              <button v-if="canManage" type="button" class="row-action" :disabled="locked" @click="removeAgent(id)">{{t('agents.removeAssociation')}}</button>
            </li>
          </ul>
          <label class="field">
            <span class="field-label">{{t('agents.defaultAgent')}}</span>
            <select v-model="defaultAgent" :disabled="locked">
              <option value="">{{t('agents.noDefault')}}</option>
              <option v-for="id in associated" :key="id" :value="id">{{agentName(id)}} · {{id}}</option>
            </select>
          </label>
        </section>

        <section class="section">
          <h3 class="section-title">{{t('agents.projectPolicy')}}</h3>
          <p class="hint">{{t('agents.inheritHint')}}</p>
          <p class="hint">{{t('agents.stressBudgetHint')}}</p>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">{{t('agents.field')}}</th>
                  <th scope="col">{{t('agents.default')}}</th>
                  <th scope="col">{{t('agents.workspaceExplicit')}}</th>
                  <th scope="col">{{t('agents.projectExplicit')}}</th>
                  <th scope="col">{{t('agents.effective')}}</th>
                  <th scope="col">{{t('agents.source')}}</th>
                  <th v-if="canManage" scope="col">{{t('agents.override')}}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="key in fields" :key="key">
                  <th scope="row"><span class="field-name">{{t(`agents.fields.${key}`)}}</span><small class="field-unit">{{t(`agents.units.${fieldUnit(key)}`)}}</small></th>
                  <td class="num">{{displayValue(key,defaultProjectPolicy[key])}}</td>
                  <td class="num muted">{{displayValue(key,agents.settings.explicit.workspace[key])}}</td>
                  <td class="num muted">{{displayValue(key,agents.settings.explicit.project[key])}}</td>
                  <td class="num strong">{{displayValue(key,agents.settings.policy[key])}}</td>
                  <td><span class="pill" :class="sourceClass(agents.settings.sources[`policy.${key}`]??'default')">{{t(`agents.sources.${agents.settings.sources[`policy.${key}`]??'default'}`)}}</span></td>
                  <td v-if="canManage">
                    <input type="number" step="any" :value="policyDraft[key]" @input="policyDraft[key]=($event.target as HTMLInputElement).value" :aria-label="t(`agents.fields.${key}`)" :disabled="locked" />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="hint">{{t('agents.savedVersion')}}: {{agents.settings.configVersion}} · {{t('agents.policyVersion')}}: {{agents.settings.policyVersion}}</p>
          <label v-if="canManage" class="field check"><input type="checkbox" v-model="queueNever" :disabled="locked" /><span class="field-label">{{t('agents.queueNever')}}</span></label>
          <p class="hint">{{t('agents.retentionHint')}}</p>
          <ul v-if="agents.settings.restrictions.length" class="restriction-list">
            <li v-for="r in agents.settings.restrictions" :key="r.field">
              <span class="pill pill-warn">{{t(`agents.fields.${r.field.split('.').pop()}`)}}</span>
              <span class="num">{{displayValue(r.field.split('.').pop()!,r.effectiveValue)}}</span>
              <span class="muted">{{t('agents.restrictedBy')}} {{t(`agents.fields.${r.reason.split('.').pop()}`)}}</span>
            </li>
          </ul>
          <div class="action-bar">
            <button v-if="canManage" class="primary-action" data-testid="project-agents-save" :disabled="locked">{{t('agents.saveProject')}}</button>
          </div>
        </section>
      </form>

      <section class="section">
        <h3 class="section-title">{{t('agents.associatedRuntime')}}</h3>
        <p class="hint">{{t('agents.applicationHint')}}</p>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">{{t('agents.agent')}}</th>
                <th scope="col">{{t('agents.state')}}</th>
                <th scope="col">{{t('agents.lastSeen')}}</th>
                <th scope="col">{{t('agents.configuration')}}</th>
                <th scope="col">{{t('agents.scripts')}}</th>
                <th scope="col">{{t('agents.runtimeIdentity')}}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="n in agents.project.agents" :key="n.id">
                <th scope="row">
                  <span class="field-name">{{n.name}}</span>
                  <small class="mono muted">{{n.id}}</small>
                  <small class="num muted">{{t('agents.fields.maxQueuedJobs')}}: {{n.policy.maxQueuedJobs}} {{t('agents.units.count')}}</small>
                  <small class="num muted">{{t('agents.policyVersion')}}: {{n.policyVersion}}</small>
                </th>
                <td><span class="pill" :class="availabilityClass(n.availability)">{{t(`agents.availability.${n.availability}`)}}</span></td>
                <td class="num">{{readableTime(n.lastSeenAt)}}</td>
                <td class="config-cell">
                  <span class="pill" :class="n.configuration.status==='applied'?'pill-pass':n.configuration.status==='pending'?'pill-warn':'pill-fail'">{{t(`agents.application.${n.configuration.status}`)}}</span>
                  <span class="num">{{t('agents.savedVersion')}} {{n.configuration.configVersion}} / {{t('agents.appliedVersion')}} {{n.configuration.appliedConfigVersion}}</span>
                  <span class="muted">{{t('agents.pending')}}: {{n.configuration.pendingFields.map(k=>t(`agents.fields.${k}`)).join('、')||t('agents.none')}}</span>
                  <span class="muted">{{t('agents.restart')}}: {{n.configuration.restartRequiredFields.map(k=>t(`agents.fields.${k}`)).join('、')||t('agents.none')}}</span>
                </td>
                <td class="config-cell">
                  <span class="pill" :class="n.scriptsAllowed?'pill-pass':'pill-fail'">{{t(n.scriptsAllowed?'agents.scriptModes.trusted-core':'agents.scriptModes.deny')}}</span>
                  <span class="muted">{{t(n.scriptGrant.scope==='project'?'agents.wholeProjectTrust':n.scriptGrant.scripts.length?'agents.versionApproval':'agents.noApproval')}} · {{t('agents.approvalVersion')}} {{n.scriptGrant.version}}</span>
                </td>
                <td v-if="n.runtime" class="runtime-cell">
                  <span class="mono">Node {{n.runtime.nodeVersion}} / V8 {{n.runtime.v8Version}}</span>
                  <details>
                    <summary>Core {{n.runtime.coreBuildId.slice(0,12)}} · {{t('agents.details')}}</summary>
                    <dl class="kv">
                      <dt>Core</dt>
                      <dd><code>{{n.runtime.coreBuildId}}</code></dd>
                      <dt>{{t('agents.scriptApi')}}</dt>
                      <dd><code>{{n.runtime.scriptApiId}}</code></dd>
                      <dt>{{t('agents.compatibility')}}</dt>
                      <dd><code>{{n.runtime.runtimeCompatibilityId}}</code></dd>
                      <dt>{{t('agents.capabilities')}}</dt>
                      <dd>{{n.runtime.capabilities.join(', ')}}</dd>
                    </dl>
                  </details>
                </td>
                <td v-else class="muted">{{t('agents.availability.runtime-missing')}}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-for="node in agents.project.agents" :key="node.id" class="section capacity-section">
        <h4 class="sub-title">{{node.name}} · {{ t('agents.availability.'+node.availability) }}</h4>
        <AgentRecovery :node="node" />
        <StressCapacityView v-if="node.stressCapacity" :capacity="node.stressCapacity" />
      </section>

      <ProtocolMarket v-if="canManage" :key="workspaceId+'-'+projectId" :workspace="workspaceId" :project="projectId"
        :request="agents.protocols" :nodes="agents.project.agents" />
      <section v-if="canManage" class="scripts" data-testid="project-script-management">
        <h3 class="section-title">{{t('agents.scriptApprovals')}}</h3>
        <p class="hint">{{t('agents.scriptRecordsHint')}}</p>
        <p class="hint">{{t('agents.trustedRisk')}}</p>
        <label class="field">
          <span class="field-label">{{t('agents.agent')}}</span>
          <select v-model="scriptAgent" data-testid="script-agent">
            <option value="">{{t('agents.choose')}}</option>
            <option v-for="n in agents.project.agents" :key="n.id" :value="n.id">{{n.name}} · {{n.id}}</option>
          </select>
        </label>
        <template v-if="agents.grant&&agents.grant.agentId===scriptAgent">
          <p class="hint">{{t('agents.approvalVersion')}}: {{agents.grant.version}} · {{t('agents.grantedBy')}}: {{agents.grant.version==='0'?'—':agents.grant.grantedByUserId}}</p>
          <p class="hint">{{t('agents.actualPermissionHint')}}</p>
          <p v-if="scriptNode&&!scriptNode.scriptsAllowed" class="notice">{{t('agents.nodeScriptsDenied')}}</p>
          <form @submit.prevent="saveGrant()">
            <label class="field">
              <span class="field-label">{{t('agents.approvalScope')}}</span>
              <select v-model="scope" data-testid="script-scope" :disabled="locked">
                <option value="script-version">{{t('agents.versionApproval')}}</option>
                <option value="project">{{t('agents.wholeProjectTrust')}}</option>
              </select>
            </label>
            <template v-if="scope==='script-version'">
              <div class="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{{t('agents.scriptId')}}</th>
                      <th scope="col">{{t('agents.contentHash')}}</th>
                      <th scope="col">{{t('agents.actions')}}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(s,index) in scripts" :key="index">
                      <td><input required maxlength="512" v-model="s.scriptId" :aria-label="t('agents.scriptId')" :disabled="locked" /></td>
                      <td>
                        <input required pattern="[a-f0-9]{64}" v-model="s.contentHash" :aria-label="t('agents.contentHash')" :disabled="locked" />
                        <details v-if="s.contentHash"><summary>{{s.contentHash.slice(0,12)}} · {{t('agents.fullFingerprint')}}</summary><span class="hash">{{s.contentHash}}</span></details>
                      </td>
                      <td><button type="button" :disabled="locked" @click="scripts.splice(index,1)">{{t('agents.remove')}}</button></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <button type="button" :disabled="locked" @click="scripts.push({scriptId:'',contentHash:''})">{{t('agents.addScriptVersion')}}</button>
            </template>
            <label v-else class="risk"><input type="checkbox" v-model="risk" data-testid="script-risk" :disabled="locked" /><span>{{t('agents.trustConfirmation')}}</span></label>
            <div class="action-bar">
              <button data-testid="script-save" :disabled="locked||(scope==='project'&&!risk)">{{t('agents.saveApproval')}}</button>
              <button type="button" class="danger-action" data-testid="script-revoke" :disabled="locked" @click="revoking=true">{{t('agents.revokeApproval')}}</button>
            </div>
          </form>
        </template>
      </section>
    </template>
  </section>
</template>

<style scoped src="../styles/admin-controls.css"></style>

<style scoped>
.project-agents { min-width: 0; max-width: 1500px; }
.head-text { min-width: 0; }
.mono { font-family: var(--font-mono); font-size: var(--font-size-sm); }
.muted { color: var(--text-muted); }
.num { font-variant-numeric: tabular-nums; }
.strong { font-weight: 600; }
.hint { margin: 0 0 8px; }
.alert { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 12px; }
.alert-icon { flex: none; margin-top: 3px; }
.alert-list { margin: 0; padding-left: 18px; display: grid; gap: 4px; }
.notice { margin: 0 0 12px; }
.empty-line { margin: 0 0 12px; font-size: var(--font-size-sm); color: var(--text-muted); }
.section { margin-top: 20px; }
.section-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.section-title { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.sub-title { margin: 0 0 6px; font-size: var(--font-size-md); font-weight: 600; }
.toolbar { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; margin-bottom: 10px; }
.field { display: flex; flex-direction: column; gap: 4px; min-width: 0; margin: 8px 0; }
.field.check { flex-direction: row; align-items: center; gap: 6px; }
.field-label { font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.field select { min-width: 220px; max-width: 100%; }
.associated-list { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 4px; }
.associated-list > li {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--subtle);
}
.associated-name { font-weight: 600; }
.row-action { height: 26px; min-height: 26px; padding: 0 8px; font-size: var(--font-size-sm); color: var(--text-secondary); }
.restriction-list { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; }
.restriction-list > li { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.action-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }
.config-cell,
.runtime-cell { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 200px; max-width: 320px; white-space: normal; overflow-wrap: anywhere; }
.hash { display: block; overflow-wrap: anywhere; white-space: normal; max-width: 600px; font-family: var(--font-mono); font-size: var(--font-size-sm); }
.capacity-section { margin-top: 12px; }
.scripts { margin-top: 24px; padding: 16px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.risk { display: flex; align-items: flex-start; gap: 8px; margin: 12px 0; padding: 12px; border: 1px solid var(--warn-border); border-radius: var(--radius-sm); background: var(--warn-weak); }
.table-scroll { max-width: 100%; max-height: 55vh; overflow: auto; margin: 8px 0; }
table { width: 100%; min-width: 850px; border-collapse: separate; border-spacing: 0; }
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
tbody th[scope="row"] small { display: block; margin-top: 2px; font-weight: 400; }
tbody tr:hover > th,
tbody tr:hover > td { background: var(--hover); }
tbody tr:last-child > th,
tbody tr:last-child > td { border-bottom: 0; }
.field-name { display: block; }
.field-unit { display: block; margin-top: 2px; font-weight: 400; font-size: var(--font-size-xs); color: var(--text-muted); }
td input { width: 150px; height: 26px; min-height: 26px; padding: 2px 8px; font-size: var(--font-size-sm); }
.scripts td:nth-child(2) input { width: 400px; max-width: 100%; }
</style>
