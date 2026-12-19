<script setup lang="ts">
import { Drawer as ADrawer, Button as AButton } from "ant-design-vue";
import { computed, onUnmounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { z } from "zod";
import type { AdminClient } from "../api/client.js";
import { createCollaborationApi } from "../api/collaboration.js";
import { identityTime } from "../api/identity.js";
import { AdminRoleSchema } from "../api/contract.js";

const props=defineProps<{client:AdminClient; user:{id:string;username:string}}>();
const emit=defineEmits<{ close:[] }>();
const {t,locale,te}=useI18n();
const api=createCollaborationApi(props.client);
const assignment=z.object({workspaceId:z.string(),name:z.string(),role:AdminRoleSchema.nullable()});
const event=z.object({time:z.string(),actor:z.string().nullable(),person:z.string().nullable(),
  workspace:z.string().nullable(),project:z.string().nullable(),agent:z.string().nullable(),
  action:z.string(),method:z.string(),result:z.string()});
const roles=['VIEWER','EDITOR','ADMIN'] as const;
const search=ref(''), project=ref(''), agent=ref(''), person=ref(''), audit=ref(false);
const rows=ref<z.infer<typeof assignment>[]>([]), events=ref<z.infer<typeof event>[]>([]);
const selected=ref<Awaited<ReturnType<typeof api.adminWorkspaceRole>>>();
const role=ref<typeof roles[number]>('VIEWER');
const message=ref(''), busy=ref(false), saving=ref(false);
const offset=ref(0);
const pageSize=computed(()=>audit.value?200:100);
const count=computed(()=>audit.value?events.value.length:rows.value.length);
const visibleEvents=computed(()=>events.value.slice(0,pageSize.value));
let seq=0;
onUnmounted(()=>{seq++});
function label(code:string){
  const key=code.replaceAll('.','_');
  return te('governance.'+key)?t('governance.'+key):te('team.'+key)?t('team.'+key):t('governance.other')+' · '+code;
}
watch([person,project,agent,search],()=>{
  seq++;busy.value=false;offset.value=0;rows.value=[];events.value=[];selected.value=undefined;message.value='';
},{flush:'sync'});
async function load(start=0){
  if(saving.value)return;
  const current=++seq;
  offset.value=start;
  busy.value=true;message.value='';rows.value=[];events.value=[];selected.value=undefined;
  try{
    if(audit.value){
      const list=await props.client.request({method:'GET',path:'/admin/governance-events',
        schema:z.array(event), query:{person:person.value.trim(),project:project.value.trim(),agent:agent.value.trim(),offset:String(start)}});
      if(current===seq)events.value=z.array(event).parse(list);
    }else{
      const list=await props.client.request({method:'GET',path:'/admin/users/'+encodeURIComponent(props.user.id)+'/assignments',
        schema:z.array(assignment),query:{search:search.value.trim(),offset:String(start)}});
      if(current===seq)rows.value=z.array(assignment).parse(list);
    }
  }catch{if(current===seq)message.value='loadError'}
  finally{if(current===seq)busy.value=false}
}
watch(()=>props.user.id,id=>{person.value=id;search.value=project.value=agent.value='';audit.value=false;void load()},{immediate:true});
async function choose(workspaceId:string){
  if(saving.value)return;
  const current=++seq;
  busy.value=true;message.value='';selected.value=undefined;
  try{
    const item=await api.adminWorkspaceRole(props.user.id,workspaceId);
    if(current!==seq||item.workspaceId!==workspaceId||item.userId!==props.user.id)return;
    selected.value=item;
    role.value=item.role&&item.role!=='OWNER'?item.role:'VIEWER';
  }catch{if(current===seq)message.value='loadError'}
  finally{if(current===seq)busy.value=false}
}
async function save(){
  const item=selected.value;
  if(!item||busy.value||saving.value||item.role==='OWNER'||item.role===role.value)return;
  saving.value=true;message.value='';
  try{
    await props.client.adminSetWorkspaceRole(item.userId,item.workspaceId,role.value,item.revision);
    saving.value=false;await load(offset.value);
    if(!message.value)message.value='saved';
  }catch(e){
    const code=(e as {code?:string}).code;
    message.value=code==='approval_required'?'approval':(e as {status?:number}).status===409?'conflict':'saveError';
    selected.value=undefined;
  }finally{saving.value=false}
}
function download(){
  const lines=[['UTC','Actor','Subject','Workspace','Project','Agent','Action','Method','Result'],
    ...visibleEvents.value.map(e=>[e.time,e.actor,e.person,e.workspace,e.project,e.agent,e.action,e.method,e.result])];
  const content=lines.map(row=>row.map(value=>'"'+(value??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob(['\uFEFF',content],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='governance.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
</script>
<template>
  <a-drawer open :title="user.username" width="min(94vw,660px)" :closable="!saving" :keyboard="!saving" :mask-closable="!saving" @close="!saving&&emit('close')">
    <div class="bar">
      <a-button v-for="tab in [false,true]" :key="String(tab)" :data-testid="tab?'directory-audit':'directory-assign'" :disabled="saving" :type="audit===tab?'primary':'default'" @click="audit=tab;load()">{{t(tab?'governance.audit':'governance.assign')}}</a-button>
    </div>
    <form class="bar" @submit.prevent="load()">
      <template v-if="audit">
        <label>{{t('governance.person')}}<input v-model="person" data-testid="directory-person" inputmode="numeric"/></label>
        <label>{{t('governance.project')}}<input v-model="project" inputmode="numeric"/></label>
        <label>{{t('governance.agent')}}<input v-model="agent" inputmode="numeric"/></label>
      </template>
      <input v-else v-model="search" maxlength="128" :disabled="saving" :placeholder="t('governance.find')" :aria-label="t('governance.find')"/>
      <a-button html-type="submit" :disabled="saving" :loading="busy">{{t('governance.query')}}</a-button>
      <a-button v-if="audit" data-testid="directory-export" :disabled="!events.length" @click="download">{{t('governance.export')}}</a-button>
    </form>
    <div v-if="offset>0 || count>pageSize" class="bar">
      <a-button data-testid="directory-previous" :disabled="!offset||busy||saving" @click="load(offset-pageSize)">{{t('team.previous')}}</a-button>
      <span v-if="count" role="status">{{t('governance.range',{first:offset+1,last:offset+Math.min(count,pageSize)})}}</span>
      <a-button data-testid="directory-next" :disabled="count<=pageSize||busy||saving" @click="load(offset+pageSize)">{{t('team.next')}}</a-button>
    </div>
    <p v-if="message" role="status">{{label(message)}}</p>
    <section v-if="audit" data-testid="directory-events">
      <article v-for="(e,i) in visibleEvents" :key="i">
        <strong>{{label(e.action)}}</strong> · {{label(e.method)}} · {{e.result==='conflict'?t('team.conflict'):label(e.result)}}
        <div>{{identityTime(e.time,locale)}} · {{t('governance.actor')}} {{e.actor||(e.action==='agent.enrolled'?t('governance.agent')+' '+e.agent:'—')}} → {{e.person||'—'}}</div>
        <span v-if="e.workspace">{{t('nav.workspaces')}} {{e.workspace}} </span>
        <span v-if="e.project">{{t('governance.project')}} {{e.project}} </span>
        <span v-if="e.agent">{{t('governance.agent')}} {{e.agent}}</span>
        <details><summary>{{t('governance.code')}}</summary>{{e.action}} · {{e.method}} · {{e.result}}</details>
      </article>
    </section>
    <section v-else>
      <article v-for="item in rows.slice(0,pageSize)" :key="item.workspaceId">
        <button class="pick" :disabled="saving" :data-testid="'assign-workspace-'+item.workspaceId" @click="choose(item.workspaceId)">
          <strong>{{item.name}} · {{item.workspaceId}}</strong><span>{{label(item.role??'outside')}}</span>
        </button>
        <div v-if="selected?.workspaceId===item.workspaceId" class="bar">
          {{label(selected.role??'outside')}}
          <template v-if="selected.role!=='OWNER'">
            → <select v-model="role" :disabled="saving" :aria-label="t('governance.assign')" data-testid="assignment-role">
              <option v-for="r in roles" :key="r" :value="r">{{label(r)}}</option>
            </select>
            <a-button data-testid="assignment-save" type="primary" :loading="saving" :disabled="role===selected.role" @click="save">{{t('governance.save')}}</a-button>
          </template>
          <a-button :disabled="saving" @click="selected=undefined">{{t('governance.cancel')}}</a-button>
        </div>
      </article>
    </section>
    <p v-if="!busy && !message && !(audit?events.length:rows.length)">{{t(audit?'governance.empty':'governance.noAssignment')}}</p>
  </a-drawer>
</template>
<style scoped>
.bar,.pick {display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:12px 0}
.pick{width:100%;justify-content:space-between;border:0;background:transparent;text-align:left;color:inherit;cursor:pointer}
.pick:hover{color:var(--accent)}
article{padding:8px 4px;border-top:1px solid var(--divider);overflow-wrap:anywhere}
input,select {display:block;max-width:100%;padding:6px;border:1px solid var(--divider);border-radius:6px;background:var(--bg);color:inherit}
label{max-width:150px}
</style>
