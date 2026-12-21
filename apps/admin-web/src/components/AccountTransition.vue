<script setup lang="ts">
import { ref,computed,onMounted,watch } from "vue";
import { Button,Drawer } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import { z } from "zod";
import type { AdminClient } from "../api/client.js";
import type { AdminAccount } from "../api/contract.js";
import {transitionMessages} from "../i18n/transition.js";
import ConfirmChange from "./ConfirmChange.vue";

const props=defineProps<{client:AdminClient;user:AdminAccount;actor:string}>();
const recipients=ref<AdminAccount[]>([]);
const emit=defineEmits<{close:[];changed:[]}>();
const {t}=useI18n({messages:transitionMessages});
const item=z.object({kind:z.enum(["owner","member","credential","schedule","script","share","delegate"]),
  workspaceId:z.string(),projectId:z.string(),objectId:z.string(),amount:z.number()});
const schema=z.object({revision:z.number(),departed:z.boolean(),approvalRequired:z.boolean(),items:z.array(item),pending:z.array(item),
  workspaces:z.array(z.object({id:z.string(),name:z.string(),candidates:z.array(z.string())}))});
const preview=ref<z.infer<typeof schema>>();
const busy=ref(false),departing=ref(false),message=ref(""),error=ref("");
const action=ref(""),workspace=ref(""),successor=ref(""),approver=ref(""),role=ref("VIEWER");
const endpoint="/admin/users/"+encodeURIComponent(props.user.id);
const ownerSpaces=computed(()=>new Set(preview.value?.items.filter(row=>row.kind==="owner").map(row=>row.workspaceId)));
const spaces=computed(()=>preview.value?.workspaces.filter(ws=>ownerSpaces.value.has(ws.id)===(action.value==="owner"))??[]);
const workspaceName=(id:string)=>preview.value?.workspaces.find(ws=>ws.id===id)?.name??"#"+id;
const actions=computed(()=>{
  const list:string[]=[];
  if(ownerSpaces.value.size)list.push("owner");
  if(props.actor===props.user.id && props.user.role==="SUPERADMIN")list.push("platform");
  if(preview.value?.approvalRequired && !props.user.disabled)list.push("activation","password-reset","workspace-role");
  if(preview.value?.approvalRequired && !props.user.disabled && props.user.role==="USER")list.push("mfa-reset");
  return list;
});
const transfer=computed(()=>action.value==="owner" || action.value==="platform");
const scoped=computed(()=>action.value==="owner" || action.value==="workspace-role");
const peers=computed(()=>recipients.value.filter(row=>row.role==="SUPERADMIN" && !row.disabled && row.id!==props.actor));
const candidates=computed(()=>recipients.value.filter(row=>{
  if(row.disabled || row.id===props.user.id)return false;
  if(action.value==="platform")return row.role==="USER";
  return (!props.user.disabled || row.id!==props.actor) && spaces.value.find(ws=>ws.id===workspace.value)?.candidates.includes(row.id);
}));
const ready=computed(()=>!busy.value && preview.value && !!action.value && (!scoped.value || !!workspace.value)
    && !!(transfer.value?successor.value:approver.value));

watch(action,()=>{workspace.value=spaces.value[0]?.id??"";successor.value="";approver.value="";message.value="";});
watch(workspace,()=>{successor.value="";});
async function load(){
  if(busy.value)return;
  busy.value=true;message.value=error.value="";preview.value=undefined;
  try {
    preview.value=schema.parse(await props.client.request({method:"GET",path:endpoint+"/transition",schema}));
    if(preview.value.revision!==props.user.revision){preview.value=undefined;error.value=t("failed");return;}
    // Eligibility spans the whole platform and must not depend on the table's filters or page.
    if(actions.value.length) recipients.value=await props.client.adminListUsers();
    action.value=actions.value[0]??"";
  }catch{preview.value=undefined;error.value=t("failed");}
  finally{busy.value=false;}
}
onMounted(load);
async function propose(){
  if(!ready.value)return;
  busy.value=true;message.value=error.value="";
  try{
    const body={action:action.value,targetId:props.user.id,expectedRevision:props.user.revision,
      ...(scoped.value?{workspaceId:workspace.value}:{}),...(action.value==="workspace-role"?{role:role.value}:{}),
      ...(transfer.value?{successorId:successor.value}:{approverId:approver.value})};
    await props.client.request({method:"POST",path:"/governance/requests",body,schema:z.object({id:z.string()})});
    message.value=t("submitted");successor.value=approver.value="";
  }catch{error.value=t("failed");}
  finally{busy.value=false;}
}
async function depart(){
  departing.value=false;
  if(busy.value || preview.value?.revision!==props.user.revision)return;
  busy.value=true;message.value=error.value="";
  try{
    await props.client.request({method:"POST",path:endpoint+"/depart",body:{expectedRevision:props.user.revision}});
    emit("changed");emit("close");
  }catch{error.value=t("failed");}
  finally{busy.value=false;}
}
</script>

<template>
  <Drawer open :width="590" :title="t('title')+' · '+user.username" @close="emit('close')">
    <section class="handoff">
      <p v-if="busy && !preview" role="status">{{t("loading")}}</p>
      <template v-if="preview">
        <p>{{t("stopHelp")}}</p>
        <section v-for="group in [{rows:preview.items,title:'inventory',labels:'actions'},{rows:preview.pending,title:'pending',labels:'settled'}]" :key="group.title">
          <h3>{{t(group.title)}}</h3>
          <p v-if="!group.rows.length">{{t("none")}}</p>
          <article v-for="row in group.rows" :key="[row.workspaceId,row.projectId,row.kind,row.objectId].join('-')">
            <div><strong>{{t(row.kind)}}</strong> · {{workspaceName(row.workspaceId)}}
              <span v-if="row.projectId!=='0'"> · {{t("project")}} #{{row.projectId}}</span>
              <span v-if="row.objectId!=='0'"> · {{t("object")}} {{row.objectId}}</span>
              <span v-if="row.amount>1"> · {{t("count",{n:row.amount})}}</span>
            </div>
            <span>{{t(group.labels+"."+row.kind)}}</span>
          </article>
        </section>
        <Button v-if="user.role!=='SUPERADMIN' && actor!==user.id && !preview.departed" :disabled="busy" danger @click="departing=true">{{t("depart")}}</Button>
        <p>{{t(preview.approvalRequired?"second":"single")}}</p>
        <p v-if="busy && !action" role="status">{{t("loading")}}</p>
        <template v-else-if="actions.length">
          <label>{{t("operation")}}<select v-model="action" :disabled="busy" data-testid="transition-action"><option v-for="key in actions" :key="key" :value="key">{{t(key)}}</option></select></label>
          <label v-if="scoped">{{t("workspace")}}<select v-model="workspace" :disabled="busy">
            <option v-for="ws in spaces" :key="ws.id" :value="ws.id">{{ws.name}} · {{ws.id}}</option></select></label>
          <label v-if="action==='workspace-role'">{{t("role")}}<select v-model="role" :disabled="busy">
            <option v-for="r in ['VIEWER','EDITOR','ADMIN']" :key="r" :value="r">{{t(r)}}</option></select></label>
          <template v-if="transfer">
            <p>{{t(action==="platform"?"platformHelp":"transferHelp")}}</p>
            <label>{{t("successor")}}<select v-model="successor" :disabled="busy" data-testid="successor">
              <option value="" disabled>{{t("choose")}}</option>
              <option v-for="candidate in candidates" :key="candidate.id" :value="candidate.id">{{candidate.displayName}} · {{candidate.username}}</option>
            </select></label>
            <p v-if="!candidates.length">{{t("noRecipient")}}</p>
          </template>
          <label v-else>{{t("approver")}}<select v-model="approver" :disabled="busy" data-testid="transition-approver">
            <option value="" disabled>{{t("choose")}}</option>
            <option v-for="peer in peers" :key="peer.id" :value="peer.id">{{peer.displayName}} · {{peer.username}}</option>
          </select></label>
          <Button type="primary" :loading="busy" :disabled="!ready" data-testid="propose" @click="propose">{{t("propose")}}</Button>
        </template>
      </template>
      <p v-if="message" role="status">{{message}}</p>
      <p v-if="error" role="alert">{{error}}</p>
      <ConfirmChange v-if="departing" test-id="depart" :action="t('depart')" :prompt="t('confirmDepart',{user:user.username})"
        @cancel="departing=false" @confirm="depart" />
    </section>
  </Drawer>
</template>

<style scoped>
.handoff{display:grid;gap:16px;overflow-wrap:anywhere}
.handoff p{margin:0;line-height:1.6;color:var(--text-secondary)}
.handoff article{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;padding-block:10px;border-block-end:1px solid var(--border,#ddd)}
.handoff article>span{color:var(--text-secondary)}
.handoff label{display:grid;gap:5px}
.handoff select{padding:8px;border:1px solid var(--border,#ccc);background:var(--surface,#fff);color:inherit;border-radius:6px;max-width:100%}
.handoff [role=alert]{color:var(--fail,#a00)}
</style>
