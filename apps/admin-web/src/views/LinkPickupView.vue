<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,shallowRef,watch} from "vue";
import {useI18n} from "vue-i18n";
import {setAdminLocale} from "../i18n/index.js";
import type {CollaborationApi} from "../api/collaboration.js";

const props=defineProps<{api:CollaborationApi;scope:{workspaceId:string;projectId:string};grantId:string;userId?:string}>();
const {locale}=useI18n();
const en=computed(()=>locale.value==="en");
function switchLanguage(){setAdminLocale(locale,en.value?"zh-CN":"en");}
const text=(cn:string,english:string)=>en.value?english:cn;
const state=ref<"ready"|"busy"|"failed"|"received"|"cleared">("ready");
const grant=shallowRef<Awaited<ReturnType<CollaborationApi["pickup"]>>>();
const delivery=computed(()=>{
  const value=grant.value;
  if(!value?.key)return "";
  return value.purpose==="call"?value.key:value.publicUrl+"#key="+encodeURIComponent(value.key);
});
const copied=ref(false);
let generation=0;
function clear(){
  generation++;
  grant.value=undefined;
  copied.value=false;
  state.value="cleared";
}
function hidden(){if(document.visibilityState==="hidden"&&state.value!=="ready")clear();}
async function pickup(){
  if(!props.userId||state.value!=="ready")return;
  const version=++generation;
  state.value="busy";
  try{
    const value=await props.api.pickup(props.scope,props.grantId);
    if(version!==generation)return;
    if(value.id!==props.grantId||value.audience!=="external"||value.state!=="active"||!value.key||
      !(value.purpose==="call"?value.baseUrl:value.publicUrl))throw new Error("unavailable");
    grant.value=value;
    state.value="received";
  }catch{if(version===generation)state.value="failed";}
}
async function copy(){
  if(!delivery.value)return;
  const current=generation;
  try{await navigator.clipboard.writeText(delivery.value);if(current===generation)copied.value=true;}
  catch{copied.value=false;}
}
watch(()=>[props.userId,props.scope.workspaceId,props.scope.projectId,props.grantId],()=>{clear();state.value="ready";},{flush:"sync"});
onMounted(()=>{document.addEventListener("visibilitychange",hidden);window.addEventListener("pagehide",clear);});
onUnmounted(()=>{clear();document.removeEventListener("visibilitychange",hidden);window.removeEventListener("pagehide",clear);});
</script>
<template>
  <main>
    <header>
      <h1>{{text("领取外部分享链接","Collect an external link")}}</h1>
      <button type="button" @click="switchLanguage">{{en?'简体中文':'English'}}</button>
    </header>
    <p>{{text("项目","Project")}} {{scope.projectId}} · {{text("授权","Grant")}} {{grantId}}</p>
    <section v-if="state==='ready'||state==='busy'">
      <p>{{text("请由创建者在 5 分钟内领取一次。任何持有完整链接的人都可能访问该副本。请只发送给授权接收者。",
        "The creator can collect this link once within 5 minutes. Anyone with the full link may access this copy. Share it only with authorized recipients.")}}</p>
      <button type="button" class="primary" data-testid="pickup" :disabled="state==='busy'||!userId" @click="pickup">
        {{state==='busy'?text("正在领取","Collecting…"):text("领取一次性链接","Collect now")}}
      </button>
    </section>
    <section v-else-if="grant">
      <p>{{text("副本","Publication")}} {{grant.publicationId}} · {{text("版本","Version")}} {{grant.version}}</p>
      <p>{{text("到期时间","Expires")}} {{new Date(grant.expiresAt).toLocaleString(locale,{timeZoneName:"short"})}}</p>
      <p v-if="grant.baseUrl">{{text("共享 Mock 地址","Shared mock endpoint")}} <code>{{grant.baseUrl}}</code></p>
      <h2>{{grant.purpose==='call'?text("调用密钥","Call key"):text("完整链接","Full link")}}</h2>
      <code class="value">{{delivery}}</code>
      <p>{{text("离开或隐藏此页时清除显示。","The value will be cleared when you leave or hide this page.")}}</p>
      <button type="button" class="primary" @click="copy">{{copied?text("已复制","Copied"):text("复制","Copy")}}</button>
      <button type="button" @click="clear">{{text("立即清除","Clear now")}}</button>
    </section>
    <p v-else role="status">{{state==="cleared"?text("已清除显示。","Display cleared."):
      text("无法领取。请确认使用创建者账号、尚未领取且授权仍然有效。如需新链接，请在发布管理中轮换。","Unavailable. Check your account, grant status and pickup window. Rotate the link in publication management if needed.")}}</p>
  </main>
</template>
<style scoped>
main{max-width:42rem;margin:clamp(1rem,8vh,5rem) auto;padding:clamp(1rem,4vw,2.5rem);line-height:1.6;overflow-wrap:anywhere;color:#213447;background:#fff;border:1px solid #d6e1ec;border-radius:1rem}
header{display:flex;align-items:center;justify-content:space-between;gap:.7rem;flex-wrap:wrap}
h1{font-size:1.45rem;margin:0}h2{font-size:1.05rem}
.value{display:block;user-select:all;background:#f1f5fa;padding:.8rem;border-radius:.5rem}
button{font:inherit;padding:.4rem .8rem;border:1px solid #8ca1bb;color:#184275;background:white;border-radius:.4rem;cursor:pointer}
.primary{background:#174ba9;color:white;border-color:#174ba9;margin-right:.75rem}
button:disabled{opacity:.65;cursor:wait}
</style>
