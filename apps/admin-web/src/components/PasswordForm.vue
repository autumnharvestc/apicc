<script setup lang="ts">
import { ref } from "vue";
import { useI18n } from "vue-i18n";
import { Button, InputPassword } from "ant-design-vue";
import type { AdminClient } from "../api/client.js";
import { validNewPassword } from "../api/password.js";

const props=defineProps<{client:AdminClient;username:string;oldPassword?:string;activation?:boolean}>();
const emit=defineEmits<{changed:[];cancel:[]}>();
const {t}=useI18n();
const current=ref(props.oldPassword??"");
const replacement=ref("");
const busy=ref(false);
const error=ref("");

async function apply() {
  if (busy.value) return;
  if (!current.value || (!props.activation && !props.username.trim())) { error.value=t("identity.required"); return; }
  if (!validNewPassword(replacement.value)) { error.value=t("identity.passwordPolicy"); return; }
  if (!props.activation && current.value===replacement.value) { error.value=t("identity.reuse"); return; }
  busy.value=true;
  error.value="";
  try {
    const body=props.activation?{code:current.value.trim(),newPassword:replacement.value}:
      {username:props.username.trim(),password:current.value,newPassword:replacement.value};
    await props.client.request({method:"POST",path:props.activation?"/auth/activate":"/auth/password",anonymous:true,body});
    current.value="";
    replacement.value="";
    emit("changed");
  } catch {
    error.value=t(props.activation?"identity.codeFailed":"identity.changeFailed");
  } finally {
    busy.value=false;
  }
}
</script>

<template>
  <form class="credential" @submit.prevent="apply">
    <p>{{ t(activation?"identity.recoveryHelp":"identity.changeHelp") }}</p>
    <label>{{ t(activation?"identity.code":"identity.currentPassword") }}
      <InputPassword v-model:value="current" :autocomplete="activation?'one-time-code':'current-password'" :disabled="busy" data-testid="password-current" />
    </label>
    <label>{{ t("identity.newPassword") }}
      <InputPassword v-model:value="replacement" autocomplete="new-password" :disabled="busy" data-testid="password-new" />
    </label>
    <p v-if="error" role="alert">{{error}}</p>
    <div>
      <Button type="primary" html-type="submit" :loading="busy" data-testid="password-apply">{{t(activation?"identity.activate":"identity.change")}}</Button>
      <Button :disabled="busy" @click="emit('cancel')">{{t("common.cancel")}}</Button>
    </div>
  </form>
</template>
<style scoped>
.credential{display:grid;gap:12px;max-width:420px;padding-block:6px}
.credential p{margin:0;color:var(--text-secondary)}
.credential [role="alert"]{color:var(--fail,#ab332e)}
.credential label{display:grid;gap:5px}
.credential div{display:flex;gap:10px;flex-wrap:wrap}
</style>
