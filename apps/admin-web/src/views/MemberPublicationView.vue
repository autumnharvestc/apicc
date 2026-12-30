<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { memberPublicationPath, type CollaborationPublication } from '@apitern/execution/client/collaboration';
import { setAdminLocale } from '../i18n/index.js';
import type { CollaborationApi } from '../api/collaboration.js';
import PublicationOrigin from '../components/PublicationOrigin.vue';
import PublicationContent from '../components/PublicationContent.vue';

const props = defineProps<{
  api: CollaborationApi; scope: {workspaceId: string; projectId: string}; publicationId: string; userId?: string; grantId?:string;
}>();
const { t, locale } = useI18n();
function switchLanguage() { setAdminLocale(locale, locale.value === 'en' ? 'zh-CN' : 'en'); }
function launch(target:"copy"|"current") {
  if(props.grantId)return;
  const snapshot=copy.value;
  if(!snapshot||!props.userId||!/^[1-9][0-9]{0,18}$/.test(props.userId) || !/^[0-9a-f]{64}$/.test(snapshot.digest))return;
  const {workspaceId,projectId}=props.scope;
  return `apitern://member/${target}/${workspaceId}/${projectId}/${snapshot.id}/${props.userId}/${snapshot.digest}?server=${encodeURIComponent(window.location.origin)}`;
}
const copy = shallowRef<CollaborationPublication>();
const state = ref('loading');
let generation = 0;
async function load() {
  const current = ++generation;
  copy.value = undefined;
  state.value = 'loading';
  if (!props.userId) { state.value = 'denied'; return; }
  try {
    memberPublicationPath(props.scope.workspaceId, props.scope.projectId, props.publicationId);
    const result = props.grantId ? await props.api.recipientCopy(props.scope,props.publicationId,props.grantId)
      : await props.api.publication(props.scope, props.publicationId);
    if (current !== generation) return;
    if (result.id !== props.publicationId || !('artifact' in result) || result.kind === 'mock') {
      state.value = 'unavailable'; return;
    }
    copy.value = result;
  } catch (error) {
    if (current !== generation) return;
    const status = (error as {status?:number})?.status;
    state.value = status === 403 || status === 401 ? 'denied' : 'unavailable';
  }
}
watch(() => [props.userId, props.scope.workspaceId, props.scope.projectId, props.publicationId, props.grantId], load, { immediate: true, flush: 'sync' });
function onVisible() {
  if (document.visibilityState === 'visible') void load();
  else { ++generation; copy.value = undefined; state.value = 'loading'; }
}
onMounted(() => document.addEventListener('visibilitychange', onVisible));
onUnmounted(() => { ++generation; document.removeEventListener('visibilitychange', onVisible); });
</script>
<template>
  <main class="member-reader">
    <header>
      <h1>{{ t('collaboration.reader.title') }}</h1>
      <button type="button" @click="switchLanguage">{{ locale === 'en' ? '简体中文' : 'English' }}</button>
    </header>
    <template v-if="copy && 'artifact' in copy">
      <p>{{ t(copy.kind === 'document' ? 'collaboration.reader.version' : 'collaboration.copyFacts.report', { id: copy.id, version: copy.version, revision: copy.source.revision }) }}</p>
      <nav v-if="launch('copy')" class="member-launch">
        <a data-testid="member-desktop-copy" :href="launch('copy')">{{locale==='en'?'Open copy in desktop':'在客户端查看副本'}}</a>
        <a v-if="copy.source.kind==='document'" data-testid="member-desktop-current" :href="launch('current')">{{locale==='en'?'Locate current APIs':'在客户端定位当前接口'}}</a>
      </nav>
      <details v-if="launch('copy')" class="desktop-fallback" data-testid="desktop-link-help">
        <summary>{{ locale==='en' ? 'Desktop did not open?' : '客户端没有打开？' }}</summary>
        <p>{{ locale==='en'
          ? 'You can keep reading here. To open the same item in the desktop app, copy a link below. Sign in to the same server and project with this account, press Ctrl+K and choose Open member link.'
          : '可以继续在这里阅读。若要在客户端打开，复制下方链接，用同一账号连接同一服务器和项目，按 Ctrl+K 选择“打开成员链接”。' }}</p>
        <label>{{ locale==='en' ? 'Published copy' : '发布副本' }}
          <input readonly :value="launch('copy')" @focus="($event.target as HTMLInputElement).select()" />
        </label>
        <label v-if="copy.source.kind==='document'">{{ locale==='en' ? 'Current APIs' : '当前接口' }}
          <input readonly :value="launch('current')" @focus="($event.target as HTMLInputElement).select()" />
        </label>
      </details>
      <PublicationOrigin v-if="!grantId" :api="api" :scope="scope" :copy="copy" />
      <PublicationContent :artifact="copy.artifact" />
    </template>
    <div v-else role="status">
      <p>{{ t('collaboration.reader.' + state) }}</p>
      <button v-if="state !== 'loading'" type="button" @click="load">{{ t('collaboration.reader.retry') }}</button>
    </div>
  </main>
</template>
<style scoped>
.member-launch{display:flex;gap:1rem;flex-wrap:wrap;margin:.75rem 0}
.member-launch a{color:#244ebc;text-underline-offset:.2em}
.desktop-fallback{margin:.75rem 0;color:#3b4e66}
.desktop-fallback summary{cursor:pointer}
.desktop-fallback label{display:grid;gap:.25rem;margin-top:.5rem}
.desktop-fallback input{width:100%;min-width:0;box-sizing:border-box;padding:.5rem;user-select:all}
.member-reader{margin:0 auto;padding:clamp(1rem,4vw,3rem);max-width:74rem;line-height:1.6;background:white;color:#22324a;overflow-wrap:anywhere}
header{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap}
h1{font-size:1.1rem;color:#3d526e;margin:0}
button{padding:.35rem .75rem;border:1px solid #9eafc2;border-radius:.4rem;color:#1755b0;background:white;cursor:pointer}
</style>
