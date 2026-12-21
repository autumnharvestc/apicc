<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { AdminApiError } from "../api/client.js";
import type { MemberExecution } from "../api/memberExecution.js";

const props = defineProps<{
  workspaceId:string; userId:string; projectId:string; locked?:boolean; revision?:number;
  projects:readonly { id:string; name:string }[];
  read:(workspace:string,project:string,user:string)=>Promise<MemberExecution>;
}>();
const {t} = useI18n({useScope:"local", messages:{
  "zh-CN":{
    current:"当前执行权限",title:"项目执行权限", project:"选择项目", reload:"刷新", busy:"正在核对已保存的权限…",
    denied:"仅同时具有工作区和有效项目管理权的人员可查看。", failure:"无法读取，请刷新后重试。",
    task:"任务执行",schedule:"定时任务",edit:"脚本编辑", yes:"允许",no:"不可编辑",
    grant:"请项目管理员授予调度权限", unavailable:"需先获得执行权限", scheduleLink:"调度授权",
    nodes:"项目代理",empty:"尚无已授权并关联的代理，请工作区管理员核对分配，再由项目管理员关联。",
    agentLink:"代理分配", config:"项目执行设置", owner:"请项目管理员核对脚本批准，代理策略与心跳由平台管理员维护。",
    role:"项目角色",none:"无访问权限", saved:"按已保存权限核对", policy:"请工作区或项目管理员检查执行授权",
    reasons:{"pending-confirmation":"成员重新加入后，需管理员确认原项目覆盖","explicit-none":"项目拒绝访问，请工作区管理员检查项目覆盖","account-unavailable":"账号不可用，请平台管理员核对",
      "directory-policy":"组织策略限制，请联系身份管理员","role-floor":"执行至少需要项目编辑者，请工作区管理员调整角色",
      "explicit-deny":"成员被显式拒绝，请管理员核对工作区及项目的成员授权",
      "workspace-default":"工作区默认拒绝，请工作区管理员调整","project-default":"项目默认拒绝，请项目管理员调整"},
    availability:{available:"在线",revoked:"已撤销","not-accepting":"暂停接单",disconnected:"未连接","runtime-missing":"尚未登记运行时",stale:"心跳超时"},
    approval:{blocked:"代理禁止脚本",missing:"未批准脚本",versions:"按脚本版本批准，执行时复核",project:"已信任项目脚本"}
  },
  en:{
    current:"Current execution access",title:"Project execution access",project:"Select project",reload:"Refresh",busy:"Checking saved access…",
    denied:"Both workspace and effective project administrator access are required.",failure:"Could not load access. Refresh to retry.",
    task:"Tasks",schedule:"Schedules",edit:"Script editing",yes:"Allowed",no:"Editing denied",
    grant:"Ask a project admin for a scheduling grant",unavailable:"Task execution required",scheduleLink:"Scheduling grants",
    nodes:"Project agents",empty:"No authorized agent linked. Ask a workspace admin to allocate one and a project admin to link it.",
    agentLink:"Agent allocation",config:"Project execution settings",owner:"Project admins approve scripts. Platform admins manage agent policy and connectivity.",
    role:"Project role",none:"No access",saved:"Saved permissions",policy:"Ask a workspace or project admin to check permission to execute.",
    reasons:{"pending-confirmation":"Ask an admin to confirm the previous project override after rejoining.","explicit-none":"Project access denied. Ask a workspace admin to check the project override.",
      "account-unavailable":"Account unavailable. Contact a platform admin.","directory-policy":"Restricted by directory policy. Contact an identity admin.",
      "role-floor":"Project editor access required. Contact a workspace admin.",
      "explicit-deny":"Explicit denial. Ask an admin to check workspace and project member grants.",
      "workspace-default":"Denied by workspace default. Contact a workspace admin.","project-default":"Denied by project default. Contact a project admin."},
    availability:{available:"Online",revoked:"Revoked","not-accepting":"Paused",disconnected:"Disconnected","runtime-missing":"Runtime missing",stale:"Stale heartbeat"},
    approval:{blocked:"Scripts disabled by agent",missing:"No script approval",versions:"Specific script versions, checked at run time",project:"Project scripts trusted"}
  }
}});
const open = ref(false), selected = ref(props.projectId);
const project = computed(()=>props.projects.find(p=>p.id===selected.value)?.id);
const result=ref<MemberExecution>(), error=ref(""), loading=ref(false);
let generation=0;
async function refresh() {
  const ticket=++generation;
  result.value=undefined; error.value=""; loading.value=false;
  if(!open.value || !project.value) return;
  loading.value=true;
  try {
    const data=await props.read(props.workspaceId,project.value,props.userId);
    if(ticket===generation) result.value=data;
  } catch(e) {
    if(ticket===generation) error.value=e instanceof AdminApiError && e.status===403?"denied":"failure";
  } finally { if(ticket===generation) loading.value=false; }
}
onBeforeUnmount(()=>{generation++;});
watch(()=>props.projectId,id=>{selected.value=id;},{flush:'sync'});
watch([open,project,()=>props.workspaceId,()=>props.userId,()=>props.revision],refresh);
const {t:global}=useI18n({useScope:"global"});
const denial=computed(()=>{
  const reason=result.value?.reason;
  return reason && ["pending-confirmation","explicit-none","account-unavailable","directory-policy","role-floor","explicit-deny","workspace-default","project-default"].includes(reason)
    ? t("reasons."+reason) : t("policy");
});
</script>

<template>
  <details :open="open" class="execution-check" data-testid="member-execution">
    <summary @click.prevent="open=!open">{{t(locked?"current":"title")}}</summary>
    <template v-if="open">
      <div class="tools">
        <select v-if="!locked" v-model="selected" :aria-label="t('project')">
          <option value="">{{t("project")}}</option>
          <option v-for="item in projects" :key="item.id" :value="item.id">{{item.name}}</option>
        </select>
        <button v-if="project" type="button" data-testid="access-refresh" :disabled="loading" @click="refresh">{{t("reload")}}</button>
      </div>
      <span v-if="loading || error" role="status">{{ t(loading?'busy':error) }}</span>
      <template v-if="result && project">
        <dl :aria-label="t('saved')">
          <dt>{{t("role")}}</dt><dd>{{result.role?global("adminRoles."+result.role):t("none")}}</dd>
          <dt>{{t("task")}}</dt><dd>{{result.task?t("yes"):denial}}</dd>
          <dt>{{t("schedule")}}</dt><dd>{{result.schedule?t("yes"):t(result.task?"grant":"unavailable")}}</dd>
          <dt>{{t("edit")}}</dt><dd>{{t(result.editScripts?"yes":"no")}}</dd>
          <template v-if="result.task">
            <dt>{{t("nodes")}}</dt>
            <dd><div v-for="(agent,index) in result.agents" :key="index">{{agent.name}} · {{t("availability."+agent.availability)}} · {{t("approval."+agent.approval)}}</div>
              <small>{{t(result.agents.length?"owner":"empty")}}</small>
            </dd>
          </template>
        </dl>
        <div class="tools">
          <RouterLink :to="{name:'workspace-org',params:{id:workspaceId},query:{section:'execution',projectId:project}}">{{t("config")}}</RouterLink>
          <RouterLink :to="{name:'workspace-agents',params:{id:workspaceId}}">{{t("agentLink")}}</RouterLink>
          <RouterLink :to="{name:'project-schedule-grants',params:{id:workspaceId,projectId:project}}">{{t("scheduleLink")}}</RouterLink>
        </div>
      </template>
    </template>
  </details>
</template>

<style scoped>
.execution-check{padding:10px 0;line-height:1.6;overflow-wrap:anywhere}
summary{cursor:pointer;font-weight:600}
.tools{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;margin-block:8px}
select,button{max-width:100%;min-height:32px;border:1px solid var(--border-strong);border-radius:var(--radius-sm);padding:4px 10px;background:var(--bg);color:inherit;cursor:pointer}
select{flex:1 1 145px;min-width:0}
button:disabled{cursor:default;color:var(--text-muted)}
dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:5px 14px;margin:10px 0}
dd{margin:0}dt,small{color:var(--text-secondary,inherit)}
@media(max-width:480px){dl{display:block}dd{margin-bottom:5px}}
</style>
