<script setup lang="ts">
import { computed, ref, reactive, onMounted, onBeforeUnmount, nextTick, watchEffect } from 'vue';
import type { PublicArtifactDto } from '@apitern/core/collaboration/shared';
import { publicSections, renderPublicArtifactHtml, type PublicLanguage } from '@apitern/core/collaboration/presentation';
import { readFragment, sectionFragment } from './fragment.js';
import { readPublic, type ReadResult } from './client.js';
import brandIcon from '../../brand/icon-64.png?inline';
// The public viewer cannot load images (default-src 'none'). Decode only the
// fixed asset shipped inside viewer.js, never an image from shared content.
const mark = ref<HTMLCanvasElement>();
async function paintMark() {
  if (!globalThis.createImageBitmap || !brandIcon.startsWith('data:image/png;base64,')) {
    mark.value?.setAttribute('hidden','');
    return;
  }
  const bytes = Uint8Array.from(atob(brandIcon.split(',')[1]), c => c.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
  try { mark.value?.getContext('2d')?.drawImage(image, 0, 0); }
  finally { image.close(); }
}
const props = defineProps<{ artifact?: PublicArtifactDto }>();
const loaded=ref<PublicArtifactDto>();
const artifact=computed(()=>props.artifact??loaded.value);
const version=ref('');
const downloadAllowed=ref(false);
const failure=ref<Extract<ReadResult,{ok:false}>>();
const pending=ref(false);
const copied=ref(false);
const copyFailed=ref(false);
let generation=0;
const language=ref<PublicLanguage>('zh-CN');
const viewerTitle=computed(()=>language.value==='en'?'ApiTern · Read-only publication':'ApiTern · 只读发布内容');
watchEffect(()=>{
  document.title=viewerTitle.value;
  document.documentElement.lang=language.value;
});
const search=ref('');
const searchInput=ref<HTMLInputElement>();
function clearSearch(){search.value='';searchInput.value?.focus();}
const visit=reactive(readFragment(location.hash));
// A separately supplied key must never enter section links, history or persisted state.
const keyDraft=ref('');
const invalidKey=ref(false);
const manualTarget=/^\/s\/[A-Za-z0-9_-]{22}\/?$/.test(location.pathname)?location.pathname:'';
let suppliedKey='';
function submitKey(){
  if(suspended||pending.value||visit.key||location.pathname!==manualTarget)return;
  const key=keyDraft.value.trim();
  keyDraft.value='';
  invalidKey.value=!/^[A-Za-z0-9_-]{43}$/.test(key);
  if(invalidKey.value)return;
  suppliedKey=key;
  void reload();
}
function leave(){
  history.replaceState(null,'',location.pathname);
  reopen();
}
const sections=computed(()=>artifact.value?publicSections(artifact.value,language.value):[]);
const hits=computed(()=>sections.value.filter(s=>[s.title,...s.blocks.map(b=>b.kind==='text'?b.text:b.kind==='code'?b.title+' '+b.text:b.headers.join(' ')+' '+b.rows.flat().join(' '))].join(' ').toLocaleLowerCase().includes(search.value.toLocaleLowerCase())));
const content = ref<HTMLElement>();
const directory = ref<HTMLElement>();
const anchors = new Map<number, { y:number; menu:number; query:string }>();
let index = 0;
function navigate(section: string) {
  const destination = sectionFragment(visit, section);
  if (location.hash !== destination) {
    anchors.set(index, { y: content.value?.scrollTop ?? 0, menu: directory.value?.scrollTop ?? 0, query: search.value });
    history.replaceState({ ...history.state, reader: index }, "", location.href);
    history.pushState({ reader: ++index }, "", destination);
    anchors.delete(index);
  }
  document.getElementById(section)?.scrollIntoView?.({block:'start'});
}
async function revisit(event: PopStateEvent) {
  const target = readFragment(location.hash);
  // A browser can reopen an identical fragment without reloading the document.
  // Only entries created by navigate() are internal section history.
  if (target.key !== visit.key || event.state?.reader === undefined) {
    if (!props.artifact) reopen();
    return;
  }
  anchors.set(index, { y:content.value?.scrollTop ?? 0, menu:directory.value?.scrollTop ?? 0, query:search.value });
  index = event.state?.reader ?? 0;
  const saved = anchors.get(index);
  if (saved) search.value = saved.query;
  else if (!hits.value.some(row => row.id === target.section)) search.value = "";
  await nextTick();
  if (saved && content.value && directory.value) {
    content.value.scrollTop = saved.y;
    directory.value.scrollTop = saved.menu;
  } else document.getElementById(target.section)?.scrollIntoView?.({block:"start"});
}
const errorMessage=computed(()=>{
  const en=language.value==='en';const reason=failure.value?.reason;
  const reasons:Record<string,[string,string]>={expired:['授权已到期','Access has expired'],revoked:['授权已撤销','Access was revoked'],responsibility_changed:['发布责任资格已变化','Publication responsibility changed'],policy_changed:['共享策略已变化','Sharing policy changed'],publication_disabled:['发布已停用','Publication was disabled']};
  if(reason&&reasons[reason])return reasons[reason][en?1:0];
  return failure.value?.code==='export_too_large'?(en?'Escaped offline file exceeds the generation limit':'离线文件超过生成上限'):failure.value?.code==='export_failed'?(en?'Offline file could not be generated':'离线文件无法生成'):failure.value?.code==='capacity'?(en?'Access capacity is full':'访问容量已满'):failure.value?.code==='service_unavailable'?(en?'Service is temporarily unavailable':'服务暂不可用'):(en?'Shared content is unavailable':'共享内容不可用');
});
async function reload(download=false) {
  keyDraft.value='';
  invalidKey.value=false;
  if(location.pathname!==manualTarget)suppliedKey='';
  const own=++generation; pending.value=true; loaded.value=undefined;downloadAllowed.value=false;failure.value=undefined;version.value='';copied.value=false;copyFailed.value=false;
  const result=await readPublic(location.origin,location.pathname.split('/')[2]??'',visit.key||suppliedKey,download);
  if(own!==generation)return;
  pending.value=false;
  if(!result.ok){suppliedKey='';failure.value=result;return;}
  loaded.value=result.artifact;version.value=result.version;downloadAllowed.value=result.downloadAllowed;
  if(download){
    try {
      const html=renderPublicArtifactHtml(result.artifact);
      const url=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
      try { const link=document.createElement('a');link.href=url;link.download='apitern-publication.html';link.click(); }
      finally { URL.revokeObjectURL(url); }
    } catch(error) {failure.value={ok:false,code:error instanceof Error&&error.message==='public-html-size-limit'?'export_too_large':'export_failed'};return;}
  }
  await nextTick();document.getElementById(readFragment(location.hash).section)?.scrollIntoView?.({block:'start'});
}
async function copy(text:string){copied.value=false;copyFailed.value=false;try{await navigator.clipboard.writeText(text);copied.value=true;}catch{copyFailed.value=true;}}
let suspended=false;
function clearLive() {
  ++generation;
  suppliedKey=keyDraft.value='';
  invalidKey.value=false;
  loaded.value=undefined;
  downloadAllowed.value=false;
  version.value='';
  search.value='';
  anchors.clear();
  index=0;
  pending.value=true;
  failure.value=undefined;
  copied.value=copyFailed.value=false;
}
function reopen() {
  clearLive();
  Object.assign(visit,readFragment(location.hash));
  if(!suspended)void reload();
}
function onFragment() {
  if(readFragment(location.hash).key!==visit.key)reopen();
}
function suspend() {
  suspended=true;
  clearLive();
}
function resume() {
  if(!suspended||document.visibilityState!=='visible')return;
  suspended=false;
  reopen();
}
function visibility() {
  if(document.visibilityState==='visible')resume();
  else suspend();
}
onMounted(()=>{
  void paintMark().catch(() => mark.value?.setAttribute('hidden',''));
  window.addEventListener("popstate",revisit);
  if(props.artifact)return;
  window.addEventListener('hashchange',onFragment);
  window.addEventListener('pagehide',suspend);
  window.addEventListener('pageshow',resume);
  document.addEventListener('visibilitychange',visibility);
  void reload();
});
onBeforeUnmount(()=>{
  clearLive();
  window.removeEventListener("popstate",revisit);
  window.removeEventListener('hashchange',onFragment);
  window.removeEventListener('pagehide',suspend);
  window.removeEventListener('pageshow',resume);
  document.removeEventListener('visibilitychange',visibility);
});
</script>
<template>
  <div class="reader">
    <header class="topbar">
      <div class="brand">
        <canvas ref="mark" class="brand-mark" aria-hidden="true" width="64" height="64"></canvas>
        <span class="brand-text">
          <strong>{{ viewerTitle }}</strong>
          <span class="brand-sub">{{ artifact ? artifact.title : (language==='en'?'Shared content':'共享内容') }}</span>
        </span>
      </div>
      <div class="topbar-actions">
        <div class="languages" role="group" :aria-label="language==='en'?'Language':'语言'">
          <button type="button" :aria-pressed="language==='zh-CN'" data-language="zh-CN" @click="language='zh-CN'">中文</button>
          <button type="button" :aria-pressed="language==='en'" data-language="en" @click="language='en'">English</button>
        </div>
        <button type="button" class="btn" data-action="refresh" @click="reload()">{{language==='en'?'Refresh':'刷新'}}</button>
        <button v-if="downloadAllowed" type="button" class="btn btn-primary" data-action="download" @click="reload(true)">{{language==='en'?'Download offline HTML':'下载离线 HTML'}}</button>
        <button v-if="!props.artifact" type="button" class="btn" data-action="leave" @click="leave">{{language==='en'?'Leave publication':'退出阅读'}}</button>
      </div>
    </header>
    <div class="body">
      <aside>
        <div class="tools">
          <label for="publication-search">{{ language==='en'?'Search':'搜索' }}</label>
          <span class="search-field">
            <input id="publication-search" ref="searchInput" v-model="search" type="search" :placeholder="language==='en'?'Search publication':'搜索发布内容'">
            <button v-if="search" type="button" data-action="clear-search" :aria-label="language==='en'?'Clear search':'清除搜索'" @click="clearSearch">×</button>
          </span>
        </div>
        <nav ref="directory" :aria-label="language==='en'?'Contents':'目录'">
          <a v-for="section in hits" :key="section.id" href="#" @click.prevent="navigate(section.id)">{{section.title}}</a>
          <p v-if="artifact && !hits.length" class="nav-empty">{{ language==='en'?'No matching sections':'没有匹配章节' }}</p>
        </nav>
      </aside>
      <main ref="content">
        <div class="main-inner">
          <p v-if="pending" class="notice" role="status">{{language==='en'?'Loading…':'正在读取…'}}</p>
          <div v-if="failure" class="notice notice-error" role="alert">
            <h2>{{errorMessage}}</h2>
            <p v-if="failure.code==='export_too_large'||failure.code==='export_failed'">{{language==='en'?'Freshly authorized facts are retained below. No file was downloaded. Contact the person who shared it to reduce the publication scope, or retry export in a supported browser.':'下方保留本次重新授权的发布事实，未下载文件。请联系分享者缩小发布范围，或在支持导出的浏览器中重试。'}}</p>
            <p v-else>{{failure.code==='capacity'||failure.code==='service_unavailable'?(language==='en'?'Retry later.':'请稍后重试。'):(language==='en'?'Contact the person who shared this link for a new authorized link.':'请联系分享者获取新的有效授权链接。')}}</p>
          </div>
          <form v-if="manualTarget && !props.artifact && !visit.key && failure && failure.code!=='share_inactive' && !artifact" class="notice access-form" autocomplete="off" @submit.prevent="submitKey">
            <label for="access-key">{{language==='en'?'Access key':'访问密钥'}}</label>
            <p>{{language==='en'?'Open the complete link, or enter the key provided separately. You will need to re-enter it if you leave this tab.':'可直接打开完整授权链接，或在这里输入分享者单独提供的密钥。切换标签页后需重新输入。'}}</p>
            <input id="access-key" v-model="keyDraft" type="password" autocomplete="off" spellcheck="false" :aria-invalid="invalidKey" @input="invalidKey=false">
            <p v-if="invalidKey" role="alert">{{language==='en'?'Enter the 43-character key only.':'请只输入 43 位访问密钥。'}}</p>
            <button class="btn btn-primary" type="submit">{{language==='en'?'Open publication':'打开共享内容'}}</button>
          </form>
          <p v-if="copied" class="toast" role="status">{{language==='en'?'Copied':'已复制'}}</p>
          <p v-if="copyFailed" class="toast toast-warn" role="status">{{language==='en'?'Copy is unavailable; select the snippet manually.':'复制不可用，请手动选择片段'}}</p>
          <template v-if="artifact">
            <div class="doc-head">
              <h1>{{artifact.title}}</h1>
              <p v-if="artifact.source.trust==='member-claim'">{{language==='en'?'This is a shared copy. Authorized project members can find the upload in the project’s publication details. Local files stay on the original device.':'此页仅展示共享副本。有权限的项目成员可在项目的发布详情中核对成员上传记录。本地原件保留在原设备。'}}</p>
              <div class="doc-meta">
                <span v-if="version" class="pill">{{language==='en'?'Publication version':'发布版本'}}: {{version}}</span>
                <span class="fingerprint">{{language==='en'?'Content fingerprint':'内容指纹'}}: <code>{{artifact.source.digest.slice(0,12)}}</code></span>
              </div>
              <details class="disclosure"><summary>{{language==='en'?'Full fingerprint':'完整指纹'}}</summary><code>{{artifact.source.digest}}</code></details>
            </div>
            <p v-if="search" class="hit-count" role="status">{{language==='en'?'Matching sections':'命中章节'}}: {{hits.length}}</p>
            <p v-if="search && !hits.length" data-testid="search-empty" class="empty-state">{{language==='en'?'No matching sections. Clear the search or try another keyword.':'没有匹配章节。请清除搜索或更换关键词。'}}</p>
            <section v-for="section in hits" :id="section.id" :key="section.id">
              <h2>{{section.title}}</h2>
              <template v-for="(block,index) in section.blocks" :key="index">
                <p v-if="block.kind==='text'">{{block.text}}</p>
                <div v-else-if="block.kind==='table'" class="table-scroll"><table><thead><tr><th v-for="(header,i) in block.headers" :key="i">{{header}}</th></tr></thead><tbody><tr v-for="(row,j) in block.rows" :key="j"><td v-for="(cell,k) in row" :key="k">{{cell}}</td></tr></tbody></table></div>
                <div v-else class="contract"><div class="contract-head"><h3>{{block.title}}</h3><button type="button" class="btn btn-ghost" data-action="copy" @click="copy(block.text)">{{language==='en'?'Copy snippet':'复制片段'}}</button></div><pre>{{block.text}}</pre></div>
              </template>
            </section>
            <details class="disclosure"><summary>{{language==='en'?'Raw safe data':'原始安全数据'}}</summary><pre>{{JSON.stringify(artifact,null,2)}}</pre></details>
          </template>
        </div>
      </main>
    </div>
  </div>
</template>
<style>
:root {
  color-scheme: light dark;
  --font-sans: "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, "PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
  --font-mono: "Cascadia Mono", "JetBrains Mono", "SF Mono", Consolas, "Liberation Mono", "Noto Sans Mono CJK SC", monospace;
  --canvas: #f7f8fa;
  --surface: #ffffff;
  --surface-sunken: #f7f8fa;
  --border: #e3e6ec;
  --border-strong: #cdd2db;
  --divider: #eff1f5;
  --text: #121821;
  --text-secondary: #4a5465;
  --text-muted: #667085;
  --text-subtle: #97a0b0;
  --accent: #4b55e6;
  --accent-hover: #3b42c2;
  --accent-weak: #eef1ff;
  --accent-border: #c8d0ff;
  --on-accent: #ffffff;
  --hover: rgb(18 24 33 / 4.5%);
  --active: rgb(18 24 33 / 8%);
  --focus-ring: rgb(75 85 230 / 20%);
  --pass: #0c8040;
  --pass-weak: #e8f7ee;
  --pass-border: #cfefdc;
  --warn: #c47a05;
  --warn-weak: #fef5e3;
  --warn-border: #fde7bd;
  --fail: #c9302f;
  --fail-weak: #fdeeed;
  --fail-border: #fbd9d7;
  --shadow-xs: 0 1px 2px rgb(18 24 33 / 5%);
  --shadow-sm: 0 1px 2px rgb(18 24 33 / 6%), 0 2px 6px rgb(18 24 33 / 4%);
  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --radius-full: 999px;
  --dur: 140ms;
  --ease: cubic-bezier(0.2, 0, 0, 1);
}

@media (prefers-color-scheme: dark) {
  :root {
    --canvas: #0a0e15;
    --surface: #121821;
    --surface-sunken: #0d121a;
    --border: #263041;
    --border-strong: #354156;
    --divider: #1d2634;
    --text: #e8ecf3;
    --text-secondary: #c2c9d6;
    --text-muted: #97a0b0;
    --text-subtle: #6b7586;
    --accent: #8290fb;
    --accent-hover: #a5b1fd;
    --accent-weak: rgb(99 112 246 / 16%);
    --accent-border: rgb(99 112 246 / 42%);
    --on-accent: #0b0f18;
    --hover: rgb(255 255 255 / 5%);
    --active: rgb(255 255 255 / 9%);
    --focus-ring: rgb(130 144 251 / 32%);
    --pass: #4cc38a;
    --pass-weak: rgb(18 161 80 / 16%);
    --pass-border: rgb(18 161 80 / 38%);
    --warn: #f7b955;
    --warn-weak: rgb(245 165 36 / 16%);
    --warn-border: rgb(245 165 36 / 38%);
    --fail: #ff8b8f;
    --fail-weak: rgb(229 72 77 / 16%);
    --fail-border: rgb(229 72 77 / 38%);
    --shadow-xs: 0 1px 2px rgb(0 0 0 / 30%);
    --shadow-sm: 0 1px 2px rgb(0 0 0 / 36%), 0 2px 6px rgb(0 0 0 / 24%);
  }
}

* { box-sizing: border-box; }
* { scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent; }
html, body { height: 100%; }
body {
  margin: 0;
  background: var(--canvas);
  color: var(--text);
  font-family: var(--font-sans);
  font-size: 14px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}
::selection { background: var(--accent-weak); color: var(--text); }
button, input { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

/* —— 外壳 —— */
.reader { display: grid; grid-template-rows: auto minmax(0, 1fr); height: 100dvh; }
.topbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 10px 20px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  box-shadow: var(--shadow-xs);
}
.brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
.brand-mark {
  width: 28px;
  height: 28px;
  flex: none;
}
.brand-text { display: grid; min-width: 0; }
.brand-text strong { font-size: 13px; font-weight: 600; }
.brand-sub { font-size: 12px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.topbar-actions { margin-left: auto; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }

.btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background var(--dur) var(--ease), border-color var(--dur) var(--ease), color var(--dur) var(--ease);
}
.btn:hover { background: var(--hover); }
.btn:active { background: var(--active); }
.btn-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
.btn-primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
.btn-primary:active { background: var(--accent-hover); }
.btn-ghost { height: 28px; padding: 0 10px; border-color: transparent; background: transparent; color: var(--text-secondary); }
.btn-ghost:hover { background: var(--hover); color: var(--text); }

.languages {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  background: var(--surface-sunken);
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
}
.languages button {
  height: 26px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.languages button:hover { color: var(--text); }
.languages button[aria-pressed="true"] { background: var(--surface); color: var(--accent); box-shadow: var(--shadow-xs); }

/* —— 目录与搜索 —— */
.body { display: grid; grid-template-columns: 272px minmax(0, 1fr); min-height: 0; }
aside {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: var(--surface);
  border-right: 1px solid var(--border);
}
.tools { flex: none; display: grid; gap: 8px; padding: 16px 16px 14px; border-bottom: 1px solid var(--divider); }
.tools label { font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--text-muted); }
.search-field { position: relative; display: block; }
.search-field input {
  width: 100%;
  height: 32px;
  padding: 0 30px 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  transition: border-color var(--dur) var(--ease), box-shadow var(--dur) var(--ease);
}
.search-field input::placeholder { color: var(--text-subtle); }
.search-field input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus-ring); outline: none; }
.search-field input::-webkit-search-cancel-button { display: none; }
.search-field button {
  position: absolute;
  right: 4px;
  top: 50%;
  transform: translateY(-50%);
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--text-muted);
  line-height: 1;
  cursor: pointer;
}
.search-field button:hover { background: var(--hover); color: var(--text); }
nav { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 10px 8px 16px; }
nav a {
  display: block;
  padding: 7px 10px;
  border-left: 2px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
  font-size: 13px;
  text-decoration: none;
  overflow-wrap: anywhere;
}
nav a:hover { background: var(--hover); color: var(--text); border-left-color: var(--accent-border); }
.nav-empty { margin: 8px 10px; color: var(--text-muted); font-size: 12px; }

/* —— 正文 —— */
main { min-width: 0; overflow: auto; padding: 28px clamp(20px, 4vw, 56px) 72px; }
@media (prefers-reduced-motion: no-preference) { main { scroll-behavior: smooth; } }
.main-inner { max-width: 920px; margin: 0 auto; display: grid; gap: 16px; }

.doc-head { display: grid; gap: 10px; }
h1 { margin: 0; font-size: 24px; font-weight: 600; line-height: 1.35; letter-spacing: -.01em; overflow-wrap: anywhere; }
.doc-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; color: var(--text-muted); font-size: 12px; }
.pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 12px;
}
.fingerprint { display: inline-flex; align-items: center; gap: 6px; }
.hit-count { margin: 0; color: var(--text-muted); font-size: 12px; }

section {
  display: grid;
  gap: 12px;
  padding: 20px 22px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-xs);
  scroll-margin-top: 24px;
}
section > h2 { margin: 0; padding-bottom: 10px; border-bottom: 1px solid var(--divider); font-size: 16px; font-weight: 600; line-height: 1.4; }
section p { margin: 0; color: var(--text-secondary); line-height: 1.7; overflow-wrap: anywhere; white-space: pre-wrap; }

.table-scroll { overflow: auto; max-height: 28rem; border: 1px solid var(--border); border-radius: var(--radius-md); }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th, td { padding: 9px 12px; border-bottom: 1px solid var(--divider); text-align: left; vertical-align: top; min-width: 7rem; max-width: 34rem; overflow-wrap: anywhere; }
thead th { position: sticky; top: 0; z-index: 1; background: var(--surface-sunken); color: var(--text-secondary); font-size: 12px; font-weight: 600; white-space: nowrap; }
tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: var(--hover); }
td { font-variant-numeric: tabular-nums; }

.contract { display: grid; gap: 8px; }
.contract-head { display: flex; align-items: center; gap: 8px; }
.contract h3 { margin: 0; font-size: 13px; font-weight: 600; color: var(--text-secondary); }
.contract .btn-ghost { margin-left: auto; }
pre {
  margin: 0;
  overflow: auto;
  max-height: 26rem;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface-sunken);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.55;
  white-space: pre;
  tab-size: 2;
}
code { font-family: var(--font-mono); font-size: 12.5px; overflow-wrap: anywhere; }
.fingerprint code { padding: 1px 6px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface-sunken); color: var(--text-secondary); }

/* —— 提示、错误与折叠区 —— */
.notice {
  display: grid;
  gap: 6px;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-left: 3px solid var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text-secondary);
}
.notice h2 { margin: 0; font-size: 15px; font-weight: 600; color: var(--text); }
.notice p { margin: 0; line-height: 1.7; }
.notice-error { border-color: var(--fail-border); border-left-color: var(--fail); background: var(--fail-weak); }
.notice-error h2 { color: var(--fail); }
.access-form { margin-top: 12px; align-items: flex-start; }
.access-form input { box-sizing: border-box; width: min(100%, 32rem); padding: 8px; border: 1px solid var(--border); border-radius: 6px; }
.access-form [role=alert] { color: var(--fail); }
.toast {
  justify-self: start;
  margin: 0;
  padding: 5px 12px;
  border: 1px solid var(--pass-border);
  border-radius: var(--radius-full);
  background: var(--pass-weak);
  color: var(--pass);
  font-size: 12px;
}
.toast-warn { border-color: var(--warn-border); background: var(--warn-weak); color: var(--warn); }
.empty-state {
  margin: 0;
  padding: 20px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text-muted);
  text-align: center;
}

details { border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface); overflow-wrap: anywhere; }
.doc-head > details { justify-self: start; }
details > summary {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-radius: var(--radius-md);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  list-style: none;
  cursor: pointer;
}
details > summary::-webkit-details-marker { display: none; }
details > summary::before { content: "▸"; color: var(--text-subtle); transition: transform var(--dur) var(--ease); }
details[open] > summary::before { transform: rotate(90deg); }
details > summary:hover { background: var(--hover); color: var(--text); }
details > code { display: block; padding: 10px 14px; border-top: 1px solid var(--divider); border-radius: 0 0 var(--radius-md) var(--radius-md); background: var(--surface-sunken); }
details > pre { border: 0; border-top: 1px solid var(--divider); border-radius: 0 0 var(--radius-md) var(--radius-md); max-height: 24rem; }

/* —— 窄屏与矮屏 —— */
@media (max-width: 900px) {
  .body { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
  aside { border-right: 0; border-bottom: 1px solid var(--border); max-height: 40vh; }
  nav { max-height: 22vh; }
  main { padding: 20px 16px 48px; }
}
@media (max-width: 600px) {
  .topbar { flex-wrap: wrap; padding: 10px 14px; }
  .topbar-actions { width: 100%; margin-left: 0; justify-content: flex-start; }
  section { padding: 16px; }
  h1 { font-size: 20px; }
}
@media (max-height: 400px) {
  .tools { padding: 10px 12px; }
  nav { padding: 6px 8px; }
}
</style>
