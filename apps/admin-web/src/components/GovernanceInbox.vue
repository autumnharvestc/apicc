<script setup lang="ts">
import {onMounted,ref} from "vue";
import {Button} from "ant-design-vue";
import {useI18n} from "vue-i18n";
import {z} from "zod";
import type {AdminClient} from "../api/client.js";
import {identityTime} from "../api/identity.js";
import {transitionMessages} from "../i18n/transition.js";
import ConfirmChange from "./ConfirmChange.vue";

const props=defineProps<{client:AdminClient}>();
const emit=defineEmits<{revoked:[]}>();
const {t,locale}=useI18n({messages:transitionMessages});
const notice=z.object({id:z.string(),action:z.string(),actor:z.string(),target:z.string(),successor:z.string().nullable(),
  approver:z.string(),workspaceId:z.string(),role:z.string(),state:z.string(),expiresAt:z.string(),canDecide:z.boolean()});
type Notice=z.infer<typeof notice>;
const notices=ref<Notice[]>([]),busy=ref(false),failed=ref(false);
const pending=ref<{item:Notice;approve:boolean}>();
const path="/governance/requests";
async function load(){
  if(busy.value)return;
  busy.value=true;failed.value=false;
  try{
    const schema=z.array(notice);
    notices.value=schema.parse(await props.client.request({method:"GET",path,schema}));
  }catch{failed.value=true;}
  finally{busy.value=false;}
}
onMounted(load);
async function decide(){
  const change=pending.value;
  pending.value=undefined;
  if(!change || busy.value)return;
  busy.value=true;failed.value=false;
  try{
    await props.client.request({method:"POST",path:path+"/"+encodeURIComponent(change.item.id)+"/decision",body:{approve:change.approve}});
    if(change.approve && change.item.action==="platform"){emit("revoked");return;}
    busy.value=false;
    await load();
  }catch{failed.value=true;}
  finally{busy.value=false;}
}
</script>
<template>
  <section>
    <header><h2>{{t("inbox")}}</h2><Button :loading="busy" @click="load">{{t("refresh")}}</Button></header>
    <p v-if="failed" role="alert">{{t("failed")}}</p>
    <p v-else-if="!busy && !notices.length">{{t("none")}}</p>
    <article v-for="row in notices" :key="row.id">
      <strong>{{t(row.action)}} · {{row.target}}</strong>
      <span v-if="row.successor"> → {{row.successor}}</span>
      <p v-if="row.workspaceId!=='0'">{{t("workspace")}} #{{row.workspaceId}} <span v-if="row.role"> · {{t(row.role)}}</span></p>
      <p>{{t("actor")}} {{row.actor}} · {{t("approver")}} {{row.approver}} · {{t(row.state==="pending"?"waiting":row.state)}}</p>
      <p v-if="row.state==='pending' || row.state==='approved'">{{t("deadline")}} {{identityTime(row.expiresAt,locale)}}</p>
      <template v-if="row.canDecide">
        <p v-if="row.action==='platform'">{{t("platformHelp")}}</p>
        <p v-if="row.action==='owner'">{{t("transferHelp")}}</p>
        <div><Button danger :disabled="busy" @click="pending={item:row,approve:false}">{{t("reject")}}</Button>
          <Button type="primary" :disabled="busy" :data-testid="'approve-'+row.id" @click="pending={item:row,approve:true}">{{t("approve")}}</Button>
        </div>
      </template>
    </article>
    <ConfirmChange v-if="pending" test-id="governance-decision" :action="t(pending.approve?'approve':'reject')"
      :prompt="t('decisions',{decision:t(pending.approve?'approve':'reject'),target:pending.item.target,operation:t(pending.item.action)})"
      @cancel="pending=undefined" @confirm="decide" />
  </section>
</template>
<style scoped>
header,article div{display:flex;align-items:center;gap:10px;justify-content:space-between}
article div{justify-content:flex-end}
article{border:1px solid var(--border,#ddd);border-radius:10px;padding:14px 18px;margin-top:12px}
p{margin:5px 0;color:var(--text-secondary)}
h2{font-size:17px;font-weight:600;margin:0}
[role=alert]{color:var(--fail,#a00)}
</style>
