<script setup lang="ts">
import {onBeforeUnmount,ref} from "vue";
import {useI18n} from "vue-i18n";
import {Button,Input,InputPassword} from "ant-design-vue";
const props=defineProps<{
  start:(password:string,otp?:string)=>Promise<string>;
  confirm:(code:string)=>Promise<void>;
  cancel:()=>Promise<void>;
}>();
const emit=defineEmits<{close:[]}>();
const {t,locale}=useI18n();
const busy=ref(false),password=ref(""),current=ref(""),code=ref(""),secret=ref(""),failed=ref(false);
let alive=true;
function clear(){secret.value=code.value=password.value=current.value="";}
async function apply(){
  if(busy.value)return;
  busy.value=true;failed.value=false;
  try {
    if(!secret.value){
      const value=await props.start(password.value,current.value||undefined);
      if(!alive){await props.cancel();return;}
      clear();secret.value=value;
    }else{
      await props.confirm(code.value);
      clear();emit("close");
    }
  }catch{failed.value=true;}
  finally{busy.value=false;}
}
function exit(){
  if(secret.value)void props.cancel().catch(()=>undefined);
  clear();emit("close");
}
onBeforeUnmount(()=>{
  alive=false;
  if(secret.value && !busy.value)void props.cancel().catch(()=>undefined);
  clear();
});
</script>
<template>
  <form class="factor" data-testid="factor-panel" @submit.prevent="apply">
    <strong>{{locale.startsWith('zh')?'绑定或更换验证器':'Set up or replace an authenticator'}}</strong>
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
      <Button :disabled="busy" @click="exit">{{t('common.cancel')}}</Button>
    </div>
  </form>
</template>
<style scoped>
.factor,.factor label{display:grid;gap:8px;max-width:390px}
.factor{padding:12px 0}
.factor code{overflow-wrap:anywhere;user-select:all}
.factor [role=alert]{color:var(--fail,#a23330)}
.factor button+button{margin-left:8px}
</style>
