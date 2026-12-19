<script setup lang="ts">
import {inject,onBeforeUnmount,ref,watch} from 'vue';
import {matchedRouteKey,onBeforeRouteLeave,onBeforeRouteUpdate} from 'vue-router';
import {Modal as AModal,Button as AButton} from 'ant-design-vue';
import {useI18n} from 'vue-i18n';
import {registerAccessGuard} from '../composables/accessGuard.js';
const props=defineProps<{dirty:boolean;busy:boolean;subject:string;save:()=>Promise<void>;discard:()=>void}>();
const {t}=useI18n({useScope:'local',messages:{
 'zh-CN':{title:'权限修改尚未保存',save:'保存',discard:'放弃修改',cancel:'取消',saving:'正在保存，请稍后再切换'},
 en:{title:'Unsaved permission changes',save:'Save',discard:'Discard changes',cancel:'Cancel',saving:'Saving changes. Please wait.'}
}});
const open=ref(false),blocked=ref(false),writing=ref(false);
let resolve:((ok:boolean)=>void)|undefined;
function finish(ok:boolean) {
 const notify=resolve;
 resolve=undefined;
 open.value=false;
 notify?.(ok);
}
function check(){
 if(props.busy||writing.value){blocked.value=true;return false;}
 if(!props.dirty)return true;
 if(resolve)return false;
 open.value=true;
 return new Promise<boolean>(done=>{resolve=done});
}
async function decide(save:boolean){
 if(props.busy||writing.value||!resolve)return;
 if(!save){ props.discard();finish(true);return; }
 const original=resolve;
 writing.value=true;
 try{await props.save();}
 finally{
   writing.value=false;
   if(original===resolve)finish(!props.dirty);
 }
}
watch(()=>props.busy,busy=>{if(!busy)blocked.value=false});
watch(()=>props.subject,()=>finish(false),{flush:'sync'});
registerAccessGuard(check);
if(inject(matchedRouteKey,undefined)?.value){
 onBeforeRouteLeave(to=>to.name==='login'||check());
 onBeforeRouteUpdate((to,from)=>to.path===from.path||check());
}
function unload(event:BeforeUnloadEvent){
 if(props.busy||props.dirty){event.preventDefault();event.returnValue=''}
}
window.addEventListener('beforeunload',unload);
onBeforeUnmount(()=>{finish(false);window.removeEventListener('beforeunload',unload)});
defineExpose({check});
</script>
<template>
 <p v-if="blocked && busy" role="status">{{ t('saving') }}</p>
 <a-modal :open="open" :title="t('title')" :closable="!writing" :keyboard="!writing" :mask-closable="false" :destroy-on-close="true" @cancel="finish(false)">
   <strong>{{subject}}</strong>
   <template #footer>
     <a-button data-testid="leave-cancel" :disabled="writing" @click="finish(false)">{{ t('cancel') }}</a-button>
     <a-button danger data-testid="leave-discard" :disabled="writing" @click="decide(false)">{{ t('discard') }}</a-button>
     <a-button type="primary" data-testid="leave-save" :loading="writing" @click="decide(true)">{{ t('save') }}</a-button>
   </template>
 </a-modal>
</template>
