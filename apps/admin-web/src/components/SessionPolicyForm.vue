<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { Button } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import { z } from "zod";
import { AdminApiError, type AdminClient } from "../api/client.js";
import ConfirmChange from "./ConfirmChange.vue";

const props=defineProps<{client:AdminClient}>();
const emit=defineEmits<{applied:[]}>();
const {t}=useI18n();
const path="/admin/session-policy";
const minute=z.number().int().positive();
const limits=z.object({accessMinutes:minute,idleMinutes:minute,maxMinutes:minute});
const schema=z.object({revision:z.number().int().nonnegative(),allowRemember:z.boolean(),
  remembered:limits,temporary:limits,web:limits});
const ceiling=z.object({allowRemember:z.boolean(),maxMinutes:minute,idleMinutes:minute});
type Policy=z.infer<typeof schema>;
const modes=["remembered","temporary","web"] as const;
const fields=["accessMinutes","idleMinutes","maxMinutes"] as const;
const constraints=ref<z.infer<typeof ceiling>>();
const saved=ref<Policy>();
const draft=ref<Policy>();
const busy=ref<"load"|"save">();
const failure=ref<"failed"|"conflict"|"forbidden"|"unknown">();
const applied=ref(false);
const pending=ref<{owner:string;revision:number}>();
const dirty=computed(()=>saved.value && draft.value &&
  (saved.value.allowRemember!==draft.value.allowRemember ||
  modes.some(mode=>fields.some(key=>draft.value![mode][key]!==saved.value![mode][key]))));
function max(mode:typeof modes[number],field:typeof fields[number]){
  const hard=constraints.value?.maxMinutes??129600;
  if(field==="maxMinutes")return hard;
  return Math.min(hard,Number(draft.value?.[mode].maxMinutes)||hard,
    field==="accessMinutes"?1440:constraints.value?.idleMinutes??129600);
}
function invalid(mode:typeof modes[number],field:typeof fields[number]){
  const value=draft.value?.[mode][field];
  return !value || !Number.isInteger(value) || value<1 || value>max(mode,field);
}
const valid=computed(()=>modes.every(mode=>fields.every(field=>!invalid(mode,field))));
function duration(minutes:number) {
  if(minutes%1440===0)return t("identity.days",{count:minutes/1440});
  if(minutes%60===0)return t("identity.hours",{count:minutes/60});
  return t("identity.minutes",{count:minutes});
}
function reset(){
  draft.value=saved.value && schema.parse(saved.value);
  applied.value=false;
  pending.value=undefined;
}
async function readPolicy(){
  const result=await props.client.request({method:"GET",path,schema});
  saved.value=schema.parse(result);
  reset();
}
async function load(){
  if(busy.value)return;
  busy.value="load";failure.value=undefined;applied.value=false;
  try{
    constraints.value=ceiling.parse(await props.client.request({method:"GET",path:path+"/limits",schema:ceiling}));
    await readPolicy();
  }catch(error){
    failure.value=error instanceof AdminApiError && error.status===403?"forbidden":"failed";
    saved.value=draft.value=undefined;
  }finally{busy.value=undefined;}
}
function submit(){
  if(!draft.value || !valid.value || !dirty.value || !props.client.token || busy.value || pending.value || failure.value)return;
  if(saved.value?.allowRemember && !draft.value.allowRemember){
    pending.value={owner:props.client.token,revision:draft.value.revision};
  }else void save();
}
async function save(){
  const answer=pending.value;
  pending.value=undefined;
  if(busy.value || !draft.value || !dirty.value || !valid.value ||
      (answer && (answer.owner!==props.client.token || answer.revision!==draft.value.revision)))return;
  busy.value="save";failure.value=undefined;applied.value=false;
  try{
    const response=schema.parse(await props.client.request({method:"PUT",path,body:schema.parse(draft.value),schema}));
    await readPolicy();
    if(saved.value?.revision===response.revision){
      applied.value=true;
      emit("applied");
    }
    else failure.value="conflict";
  }catch(error){
    failure.value=error instanceof AdminApiError && error.status===403?"forbidden":
      error instanceof AdminApiError && error.status===409?"conflict":"unknown";
    if(failure.value==="forbidden")saved.value=draft.value=undefined;
  }finally{busy.value=undefined;}
}
onMounted(load);
</script>

<template>
  <section class="policy" data-testid="session-policy">
    <div class="bar">
      <h2>{{ t("sessionPolicy.title") }}</h2>
      <Button v-if="failure" :loading="busy==='load'" :disabled="!!busy" @click="load">{{t("identity.refresh")}}</Button>
    </div>
    <p v-if="failure" role="alert">{{ t("sessionPolicy."+failure) }}</p>
    <form v-if="draft && constraints" data-testid="session-policy-form" @submit.prevent="submit" @input="applied=false">
      <p class="muted">{{ t("sessionPolicy.effect") }}</p>
      <label class="allow">
        <input v-model="draft.allowRemember" type="checkbox" data-testid="session-policy-remember"
          :disabled="!!busy || !constraints.allowRemember || !!pending">
        {{ t("sessionPolicy.allowRemember") }}
      </label>
      <p v-if="!constraints.allowRemember">{{t("sessionPolicy.enforced")}}</p>
      <div class="modes">
        <fieldset v-for="mode in modes" :key="mode" :disabled="!!busy || !!pending">
          <legend>{{ t("sessionPolicy."+mode) }}</legend>
          <label v-for="field in fields" :key="field">
            <span>{{ t("sessionPolicy."+field) }}</span>
            <input v-model.number="draft[mode][field]" type="number" min="1" step="1" required
              :max="max(mode,field)" :aria-invalid="invalid(mode,field)" :data-testid="mode+'-'+field"
              :aria-label="t('sessionPolicy.'+mode)+' · '+t('sessionPolicy.'+field)">
            <small :class="{invalid:invalid(mode,field)}">{{invalid(mode,field)
              ? t("sessionPolicy.range",{max:max(mode,field)}) : duration(draft[mode][field])}}</small>
          </label>
        </fieldset>
      </div>
      <div class="buttons">
        <Button type="primary" html-type="submit" data-testid="session-policy-save" :aria-label="t('sessionPolicy.save')"
          :loading="busy==='save'" :disabled="!dirty || !valid || !!busy || !!pending || !!failure">
          {{t("governance.save")}}
        </Button>
        <Button data-testid="session-policy-cancel" :disabled="!dirty || !!busy || !!pending" @click="reset">{{t("common.cancel")}}</Button>
        <span v-if="applied" role="status">{{t("sessionPolicy.saved")}}</span>
      </div>
    </form>
    <ConfirmChange v-if="pending" test-id="disable-remember" :action="t('sessionPolicy.disable')"
      :prompt="t('sessionPolicy.disableHelp')" @confirm="save" @cancel="pending=undefined" />
  </section>
</template>

<style scoped>
.policy{min-width:0;border-top:1px solid var(--border,#d5d9e2);padding-top:18px}
h2{font-size:17px;margin:0;font-weight:600}
.bar,.buttons,.allow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.bar{justify-content:space-between}
.muted,.policy small{color:var(--text-muted,#536477)}
.muted{line-height:1.6;margin:8px 0 12px}
.modes{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(225px,100%),1fr));gap:12px;margin:16px 0}
fieldset{display:grid;gap:12px;border:1px solid var(--border,#d5d9e2);border-radius:10px;min-width:0;padding:12px 14px;margin:0}
legend{font-size:14px;font-weight:600;padding-inline:5px;width:auto;margin:0;border:0}
fieldset label{display:grid;grid-template-columns:minmax(0,1fr) 82px;align-items:center;column-gap:8px;font-size:13px}
input[type=number]{width:100%;border:1px solid var(--border,#c0c8d4);border-radius:6px;background:inherit;color:inherit;text-align:right;padding:4px}
small{grid-column:1/-1;text-align:right;font-size:12px;margin-top:2px}
.policy .invalid,.policy [role=alert]{color:var(--fail,#ab332e)}
input[aria-invalid=true]{border-color:var(--fail,#ab332e)}
</style>
