<script setup lang="ts">
import {computed,ref} from "vue";
import {useI18n} from "vue-i18n";
import {protocolDescription,type ProtocolReviewAction,type ProtocolView,type protocolReview} from "../api/protocolMarket.js";
const props=defineProps<{workspace:string;project:string;nodes:{name:string;id:string}[];request:ReturnType<typeof protocolReview>}>();
const {t,locale}=useI18n();
const msg=(key:string)=>t("protocolMarket."+key);
const opened=ref(false),busy=ref(false),failed=ref(false),source=ref(""),offline=ref(false);
const input=ref<HTMLInputElement>(), view=ref<ProtocolView>(), selected=ref<Record<string,string>>({});
const fileName=ref("");
function selectedFile(){fileName.value=input.value?.files?.[0]?.name??"";}
const pending=ref<{action:ProtocolReviewAction;digest:string;agentId?:string}>();
const describe=(payload:string)=>protocolDescription.parse(JSON.parse(payload));
const entries=computed(()=>view.value?.items.map(item=>({...item,...describe(item.payload)}))??[]);
const nodeName=(id:string)=>props.nodes.find(node=>node.id===id)?.name??id;
const release=(digest:string)=>entries.value.find(item=>item.digest===digest);
const label=(digest:string)=>{
  const item=release(digest);
  return item?item.id+" · "+item.version:digest.slice(0,12);
};
async function load(change?:Record<string,unknown>) {
  if(busy.value)return;
  busy.value=true;failed.value=false;pending.value=undefined;
  try {
    const result=await props.request(props.workspace,props.project,change);
    for(const item of result.items)describe(item.payload);
    view.value=result;
    selected.value={};
    if(change?.action==="publish"){
      source.value="";offline.value=false;fileName.value="";
      if(input.value)input.value.value="";
    }
  }catch{failed.value=true;}
  finally{busy.value=false;}
}
function toggle(){
  opened.value=!opened.value;pending.value=undefined;
  if(opened.value)void load();
}
async function submit() {
  const file=input.value?.files?.[0];
  if(!file || file.size>32768 || !source.value.trim()){failed.value=true;return;}
  try {
    const payload=await file.text();describe(payload);
    await load({revision:view.value?.revision,action:"publish",payload,source:source.value.trim(),allowOffline:offline.value});
  }catch{failed.value=true;}
}
function confirm() {
  if(pending.value && view.value)void load({...pending.value,revision:view.value.revision});
}
</script>
<template>
  <details class="protocol-market" :open="opened">
    <summary @click.prevent="toggle">{{msg('title')}}</summary>
    <div v-if="opened" class="stack">
      <div class="controls"><p>{{msg('scope')}}</p><button :disabled="busy" @click="load()">{{msg('refresh')}}</button></div>
      <p v-if="busy" role="status">{{msg('busy')}}</p>
      <p v-if="failed" role="alert">{{msg('failed')}}</p>
      <template v-if="view">
        <form class="controls" @submit.prevent="submit">
          <input ref="input" type="file" accept=".json" hidden :aria-label="msg('file')" @change="selectedFile"/>
          <button type="button" @click="input?.click()">{{msg('file')}}</button><span v-if="fileName">{{fileName}}</span>
          <label>{{msg('source')}}<input v-model="source" maxlength="180" required /></label>
          <label><input v-model="offline" type="checkbox"/> {{msg('offline')}}</label>
          <button :disabled="busy||!!pending||!fileName||!source.trim()">{{msg('publish')}}</button>
        </form>
        <p v-if="!entries.length">{{msg('empty')}}</p>
        <article v-for="item in entries" :key="item.digest" class="stack">
          <div class="controls"><strong>{{item.name}}</strong><span>{{label(item.digest)}}</span><b>{{msg(item.status)}}</b></div>
          <p>{{item.source}} · {{item.format}} · {{msg(item.allowOffline?'offline':'onlyOnline')}}</p>
          <p>{{msg('actions')}} · {{item.operations.join(" / ")}}</p>
          <ul v-if="item.fields.length">
            <li v-for="field in item.fields" :key="field.id">
              {{field.name}} ({{field.id}}) · {{msg(field.kind)}} · {{msg(field.required?'required':'optional')}}
              <span v-if="field.options"> · {{field.options.join(" / ")}}</span>
            </li>
          </ul>
          <details><summary>{{msg('digest')}} · {{item.digest.slice(0,12)}}</summary><code>{{item.digest}}</code></details>
          <p>{{msg('deployed')}} · {{item.agents.map(nodeName).join(", ")||msg('none')}}</p>
          <p v-if="item.status==='withdrawn'">{{msg('withdrawHint')}}</p>
          <div v-else-if="pending?.digest===item.digest" class="stack confirmation">
            <strong>{{msg(pending.action)}} · {{label(item.digest)}} <span v-if="pending.agentId"> · {{nodeName(pending.agentId)}}</span></strong>
            <p>{{msg(pending.action==='approve'?'scopeHint':pending.action==='withdraw'?'withdrawHint':'nodeHint')}}</p>
            <p v-if="pending.action==='approve'&&item.allowOffline">{{msg("offlineHint")}}</p>
            <div class="controls">
              <button data-testid="cancel" @click="pending=undefined">{{msg("cancel")}}</button>
              <button data-testid="confirm" :disabled="busy" @click="confirm">{{msg("confirm")}}</button>
            </div>
          </div>
          <div v-else class="controls">
            <button v-if="item.status==='pending'" data-testid="approve" :disabled="busy||!!pending" @click="pending={action:'approve',digest:item.digest}">{{msg("approve")}}</button>
            <template v-else>
              <select v-model="selected[item.digest]" :aria-label="msg('node')">
                <option :value="undefined">{{msg("node")}}</option>
                <option v-for="node in nodes" :key="node.id" :value="node.id">{{node.name}}</option>
              </select>
              <button data-testid="deploy" :disabled="busy||!!pending||!selected[item.digest]"
                @click="pending={action:item.agents.includes(selected[item.digest]!)?'remove':'deploy',digest:item.digest,agentId:selected[item.digest]}">
                {{msg(item.agents.includes(selected[item.digest]!)?'remove':'deploy')}}
              </button>
            </template>
            <button :disabled="busy||!!pending" @click="pending={action:'withdraw',digest:item.digest}">{{msg("withdraw")}}</button>
          </div>
        </article>
        <details v-if="view.events.length">
          <summary>{{msg("events")}}</summary>
          <ol><li v-for="event in view.events" :key="event.at+event.digest">
            {{new Date(event.at).toLocaleString(locale)}} · {{msg("actor")}} {{event.actor}} · {{msg(event.action)}} · {{label(event.digest)}} <span v-if="event.agent"> · {{nodeName(event.agent)}}</span>
          </li></ol>
        </details>
      </template>
    </div>
  </details>
</template>
<style scoped src="../styles/admin-controls.css"></style>
<style scoped>
.protocol-market{margin-block:16px;max-width:100%;min-width:0;color:var(--text);overflow-wrap:anywhere}
summary{cursor:pointer;font-weight:600;padding-block:8px}
.stack{display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
article,.confirmation{border:1px solid var(--divider);border-radius:8px;padding:14px}
.confirmation{background:var(--hover)}
.controls{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
form.controls{align-items:end}
label{display:flex;gap:6px;flex-wrap:wrap;align-items:center;min-width:0}
input,button,select{max-width:100%;box-sizing:border-box;min-width:0}
p,ol,ul{margin:0;line-height:1.55}
ol,ul{padding-inline-start:18px}
</style>
