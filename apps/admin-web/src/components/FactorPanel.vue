<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from "vue";
import {useI18n} from "vue-i18n";
import {Button,Input,InputPassword} from "ant-design-vue";
const props=defineProps<{
  start:(password:string,otp?:string)=>Promise<{secret:string;attemptId:string}>;
  confirm:(code:string,attemptId:string)=>Promise<void>;
  cancel:(attemptId:string)=>Promise<void>;
  pending:()=>Promise<string>;
}>();
const emit=defineEmits<{close:[]}>();
const {t,locale}=useI18n();
const busy=ref(false),password=ref(""),current=ref(""),code=ref(""),secret=ref(""),failed=ref(false);
let alive=true;
function clear(){secret.value=code.value=password.value=current.value="";}
const attempt=ref("");
const state=ref<"checking"|"ready"|"unknown"|"pending"|"cleared">("checking");
async function check(afterCancel=false){
  if(busy.value)return;
  busy.value=true;state.value="checking";
  try{
    const current=await props.pending();
    if(!alive)return;
    attempt.value=current;
    state.value=current?"pending":afterCancel?"cleared":"ready";
  }catch{state.value="unknown";}
  finally{busy.value=false;}
}
onMounted(()=>check());
async function apply(){
  if(busy.value || (state.value!=="ready" && state.value!=="cleared"))return;
  busy.value=true;failed.value=false;
  try {
    if(!secret.value){
      const value=await props.start(password.value,current.value||undefined);
      if(!alive){await props.cancel(value.attemptId);return;}
      clear();state.value="ready";secret.value=value.secret;attempt.value=value.attemptId;
    }else{
      await props.confirm(code.value,attempt.value);
      clear();emit("close");
    }
  }catch{
    failed.value=true;
    if(!secret.value && alive){busy.value=false;await check();}
  }finally{busy.value=false;}
}
async function exit(){
  if(busy.value)return;
  clear();failed.value=false;
  if(!attempt.value){emit("close");return;}
  busy.value=true;state.value="checking";
  try{await props.cancel(attempt.value);}
  catch{ /* Only a fresh status can establish whether the request took effect. */ }
  finally{busy.value=false;}
  if(alive)await check(true);
}
onBeforeUnmount(()=>{
  alive=false;
  if(secret.value && !busy.value)void props.cancel(attempt.value).catch(()=>undefined);
  clear();
});
</script>
<template>
  <form class="factor" data-testid="factor-panel" @submit.prevent="apply">
    <strong>{{locale.startsWith('zh')?'绑定或更换验证器':'Set up or replace an authenticator'}}</strong>
    <span v-if="state==='checking'" role="status">{{locale.startsWith('zh')?'正在核对待绑定状态…':'Checking pending setup…'}}</span>
    <div v-else-if="state==='pending' || state==='unknown'">
      <p role="alert" v-if="state==='unknown'">{{locale.startsWith('zh')?'无法核对绑定状态，请检查连接后重新核对。':'Setup status could not be checked. Check the connection and try again.'}}</p>
      <p role="alert" v-else>{{locale.startsWith('zh')?'当前会话仍有待绑定操作。请取消或等待五分钟后重新核对。':'A setup is still pending in this session. Cancel it or check again in five minutes.'}}</p>
      <Button data-testid="factor-check" :disabled="busy" @click="check(true)">{{locale.startsWith('zh')?'重新核对':'Check again'}}</Button>
      <Button v-if="state==='pending'" data-testid="factor-cancel" :disabled="busy" @click="exit">{{t('common.cancel')}}</Button>
    </div>
    <template v-else>
    <span v-if="state==='cleared'" role="status">{{locale.startsWith('zh')?'已核实当前会话没有待绑定操作，可以重新开始。':'No setup is pending in this session. You can start again.'}}</span>
    <template v-if="!secret">
      <label>{{t('identity.currentPassword')}}<InputPassword v-model:value="password" autocomplete="current-password" data-testid="factor-password" /></label>
      <label>{{locale.startsWith('zh')?'原动态验证码（更换时填写）':'Current code (for replacement)'}}
        <Input v-model:value="current" inputmode="numeric" :maxlength="6" autocomplete="one-time-code" data-testid="factor-current"/>
      </label>
    </template>
    <template v-else>
      <span>{{locale.startsWith('zh')?'在验证器中手动输入密钥':'Enter this setup key in your authenticator'}}</span>
      <code data-testid="factor-key">{{secret}}</code>
      <label>{{locale.startsWith('zh')?'新动态验证码':'New verification code'}}
        <Input v-model:value="code" inputmode="numeric" :maxlength="6" autocomplete="one-time-code" data-testid="factor-code"/>
      </label>
      <span>{{locale.startsWith('zh')?'确认后，所有设备需重新登录。':'Confirmation signs out all devices.'}}</span>
    </template>
    <div v-if="failed" role="alert">{{locale.startsWith('zh')?'验证失败，请检查密码及动态验证码。':'Check your password and verification code.'}}</div>
    <div>
      <Button type="primary" html-type="submit" :loading="busy" :disabled="secret?code.length!==6:!password" data-testid="factor-apply">
        {{secret?(locale.startsWith('zh')?'确认绑定':'Confirm'):(locale.startsWith('zh')?'下一步':'Next')}}
      </Button>
      <Button data-testid="factor-cancel" :disabled="busy" @click="exit">{{t('common.cancel')}}</Button>
    </div>
    </template>
  </form>
</template>
<style scoped>
.factor,.factor label{display:grid;gap:8px;max-width:390px}
.factor{padding:12px 0}
.factor code{overflow-wrap:anywhere;user-select:all}
.factor [role=alert]{color:var(--fail,#a23330)}
.factor button+button{margin-left:8px}
</style>
