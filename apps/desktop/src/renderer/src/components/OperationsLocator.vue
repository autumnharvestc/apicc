<script setup lang="ts">
import {nextTick,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
const props=defineProps<{scope:string;disabled:boolean;locate:(value:string)=>Promise<boolean>}>();
const {locale}=useI18n();
const tr=(zh:string,en:string)=>locale.value==='en'?en:zh;
const open=ref(false),value=ref(''),busy=ref(false),failed=ref(false),field=ref<HTMLInputElement>();
const trigger=ref<HTMLButtonElement>();
let generation=0;
watch(()=>props.scope,()=>{generation++;open.value=false;value.value='';busy.value=false;failed.value=false;},{flush:'sync'});
async function submit(){
  if(busy.value||props.disabled||!value.value.trim())return;
  const current=generation;
  busy.value=true;
  try{
    const result=await props.locate(value.value.trim());
    if(current===generation){failed.value=!result;if(result)open.value=false;}
  }catch{if(current===generation)failed.value=true;}
  finally{if(current===generation){busy.value=false;value.value='';}}
}
async function toggle(){
  open.value=!open.value;failed.value=false;value.value='';
  await nextTick();(open.value?field.value:trigger.value)?.focus();
}
</script>
<template>
  <div class="ops-locator" @keydown.esc.stop="!busy&&open&&toggle()">
    <button ref="trigger" type="button" data-testid="ops-toggle" :aria-expanded="open" :disabled="busy||(!open&&disabled)" @click="toggle">{{open?tr('取消','Cancel'):tr('定位','Locate')}}</button>
    <template v-if="open">
      <input ref="field" v-model="value" autocomplete="off" maxlength="2048" data-testid="ops-location" :disabled="busy" :aria-label="tr('管理台定位','Admin location')" :placeholder="tr('粘贴管理台定位','Paste an admin location')" @keydown.enter.prevent="submit">
      <button type="button" :disabled="busy||disabled||!value.trim()" data-testid="ops-open" @click="submit">{{tr('查看','View')}}</button>
      <span v-if="failed" role="alert">{{tr('定位已失效，请核对项目、权限和修订后重新选择。','Unavailable. Check project, access and revision before retrying.')}}</span>
    </template>
  </div>
</template>
<style scoped src="../styles/online-controls.css"></style>
<style scoped>
.ops-locator{display:flex;gap:6px;align-items:center;flex-wrap:wrap;min-width:0}
.ops-locator input{flex:1 1 100px;min-width:0;width:100%;max-width:100%}
.ops-locator span{overflow-wrap:anywhere;color:var(--danger,#b42318)}
</style>
