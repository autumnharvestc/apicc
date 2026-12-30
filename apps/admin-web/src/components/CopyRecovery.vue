<script setup lang="ts">
import {computed,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
const props=defineProps<{base:string;workspace:string;project:string;kind:'schedule'|'sync';parts:string[]}>();
const {locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='en'?en:zh;
const value=computed(()=>{
  const base=new URL(props.base,window.location.origin);
  if(!['https:','http:'].includes(base.protocol)||base.username||base.password||base.search||base.hash)return '';
  const path=[props.workspace,props.project,props.kind,...props.parts];
  if(path.some(part=>!/^[a-zA-Z0-9-]{1,64}$/.test(part)))return '';
  base.hash='apitern-recovery/1/'+path.join('/');
  return base.href;
});
const copied=ref(false),fallback=ref(false);
watch(value,()=>{copied.value=false;fallback.value=false;});
async function copy(){
  const text=value.value;if(!text)return;
  try { await navigator.clipboard.writeText(text);if(text===value.value)copied.value=true; }
  catch { if(text===value.value)fallback.value=true; }
}
</script>
<template>
  <div v-if="value" class="handoff">
    <button type="button" data-testid="copy-recovery" @click="copy">{{tr('复制客户端定位','Copy desktop location')}}</button>
    <span v-if="copied||fallback" role="status">{{kind==='schedule'?tr('粘贴到客户端的「运行 → 定时任务 → 定位」','Paste under Run → Schedules → Locate'):tr('粘贴到客户端的「规范同步 → 定位」','Paste under Specification sync → Locate')}}</span>
    <input v-if="fallback" readonly :value="value" :aria-label="tr('客户端定位','Desktop location')" @focus="($event.target as HTMLInputElement).select()">
  </div>
</template>
<style scoped>.handoff{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.handoff input{max-width:100%;flex:1 0 180px}button{padding:3px 8px;border:1px solid var(--border);border-radius:4px;background:var(--bg);color:inherit;cursor:pointer}</style>
