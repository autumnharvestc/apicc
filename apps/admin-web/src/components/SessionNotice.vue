<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { consumeMemberTarget, loginTarget } from '../router/memberPublication.js';
import type {SessionStore} from '../stores/session.js';
const props=defineProps<{session:SessionStore}>();
const router=useRouter();
const { t }=useI18n({useScope:'local',messages:{
 'zh-CN':{retry:'暂时无法验证会话，已暂停访问。',switched:'其他标签页已切换账号或退出。',localOnly:'已退出本浏览器，未能确认服务端会话已撤销。',signedOut:'已退出登录',check:'重新验证'},
 en:{retry:'Session verification failed. Access is paused.',switched:'The account changed or signed out in another tab.',localOnly:'Signed out here. Server revocation could not be confirmed.',signedOut:'Signed out',check:'Check session'}
}});
async function resume(){
 const from = router.currentRoute.value;
 await props.session.initialize();
 if (!props.session.isAuthenticated || from !== router.currentRoute.value) return;
 consumeMemberTarget();
 await router.replace(loginTarget(router, from.name === 'login' ? from.query.redirect : from.fullPath));
}
</script>
<template>
  <p v-if="session.notice" role="status" data-testid="session-notice">
    {{ t(session.notice) }}
    <button v-if="session.notice==='retry'||session.notice==='switched'" :disabled="session.status==='authenticating'" @click="resume">{{t('check')}}</button>
  </p>
</template>
