<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import { computed, inject, watch } from "vue";
import { Button as AButton } from "ant-design-vue";
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined, SettingOutlined } from "@ant-design/icons-vue";
import { useProjectRefreshHelp } from "../projectRefreshHelp.js";
import { useI18n } from "vue-i18n";
import { previewContainerSettings, type ContainerSettings, type ContractCollection, type ContractFolder, type Operation } from "@apitern/core/schema";
import { dirty, sections, settingsKey, settingsValue, type SettingsTab } from "../stores/containerSettings.js";
import { duplicateVariables } from "../stores/environmentDrafts.js";
import RequestSettingFields from "./RequestSettingFields.vue";
import EffectiveSettings from "./EffectiveSettings.vue";

const props = defineProps<{ tab: SettingsTab; online: boolean }>();
const { t, locale } = useI18n();
const say = (cn: string, en: string) => locale.value === "zh-CN" ? cn : en;
const refreshHelp = useProjectRefreshHelp();
const conflictHelp = computed(() => refreshHelp(props.online));
const sensitive = (key: string) => /token|secret|password|passwd|api[-_]?key|credential|authorization|cookie|private[-_]?key/i.test(key);
const controls = inject(settingsKey)!;
const { writable, project, loading, failed } = controls;
const disabled = computed(() => !writable.value || loading.value || failed.value || props.tab.saving);
const module = computed(() => !props.tab.path.includes("/"));
const value = computed(() => props.tab.value);
const settings = computed(() => value.value.settings);
const duplicates = computed(() => duplicateVariables(props.tab.rows));
const links = computed(() => sections.filter(section => module.value || section !== "urls" && section !== "variables"));
const labels = computed(() => ({
  info: say("基本信息", "General"), urls: say("服务地址", "Service URLs"), variables: say("变量", "Variables"),
  parameters: say("公共参数", "Shared parameters"), auth: t("editor.auth"),
  pre: t("container.preOperations"), post: t("container.postOperations"), request: say("请求设置", "Request settings"),
}));
const preview = computed(() => {
  if (!project.value || props.tab.conflict) return;
  const [collectionId, ...folderIds] = props.tab.path.split("/");
  // Keep draft previews scoped to the active branch. A project can contain thousands of unrelated request bodies.
  const draft = settingsValue(props.tab);
  const branch = <T extends ContractCollection | ContractFolder>(node: T, depth: number): T => ({
    ...node, ...(depth === folderIds.length ? { name: draft.name, settings: draft.settings,
      preOperations: draft.preOperations, postOperations: draft.postOperations } : {}),
    apis: [], folders: node.folders.filter(item => item.id === folderIds[depth]).map(item => branch(item, depth + 1)),
  });
  const candidate = { ...project.value,
    collections: project.value.collections.filter(item => item.id === collectionId).map(module => branch(module, 0)),
    environments: project.value.environments.map(env => {
      if (!draft.baseUrls) return env;
      const explicit = draft.baseUrls[env.id];
      return { ...env, baseUrls: explicit === undefined ? {} : { [collectionId!]: explicit } };
    }),
  };
  try {
    const input = { project: candidate, collectionId: collectionId!, folderIds };
    return { rows: previewContainerSettings({ ...input, environmentId: controls.environmentId.value }),
      urls: props.tab.section === "urls" ? candidate.environments.map(env => ({ ...env,
        row: previewContainerSettings({ ...input, environmentId: env.id }).find(row => row.kind === "baseUrl")! })) : [] };
  } catch { return; }
});
const prefix = computed(() => settings.value.pathPrefix === undefined ? "inherit" : settings.value.pathPrefix === "" ? "clear" : "append");
function setPrefix(event: Event) {
  const mode = (event.target as HTMLSelectElement).value;
  if (mode === "inherit") delete settings.value.pathPrefix;
  else settings.value.pathPrefix = mode === "clear" ? "" : "/";
}
const auth = computed(() => settings.value.auth);
const reference = computed(() => {
  const current = auth.value;
  return current?.kind === "basic" ? current.password : current?.kind === "bearer" ? current.token : current?.kind === "apikey" ? current.value : null;
});
function selectAuth(event: Event) {
  const kind = (event.target as HTMLSelectElement).value;
  const ref = { id: crypto.randomUUID(), policy: "test-auto" };
  if (kind === "inherit") delete settings.value.auth;
  else if (kind === "none") settings.value.auth = { kind };
  else if (kind === "basic") settings.value.auth = { kind, username: "", password: ref };
  else if (kind === "apikey") settings.value.auth = { kind, name: "", value: ref, placement: "header" };
  else if (kind === "bearer") settings.value.auth = { kind, token: ref };
  else if (kind.startsWith("component:")) settings.value.auth = { kind: "componentRef", componentId: kind.slice(10), expectedKind: "auth" };
}
const operations = computed(() => props.tab.section === "pre" ? value.value.preOperations : value.value.postOperations);
function addOperation() {
  operations.value.push({ id: crypto.randomUUID(), type: "script", content: "" });
}
function addVariable() { props.tab.rows.push({ id: crypto.randomUUID(), key: "", value: "" }); }
function move(list: Operation[] | NonNullable<ContainerSettings["query"]>, index: number, delta: number) {
  const entries: (Operation | NonNullable<ContainerSettings["query"]>[number])[] = list;
  entries.splice(index + delta, 0, ...entries.splice(index, 1));
}
function editMode(item: NonNullable<ContainerSettings["query"]>[number], event: Event) {
  const mode = (event.target as HTMLSelectElement).value;
  item.enabled = mode !== "disable";
  if (mode === "append") item.append = true;
  else delete item.append;
}
const parameterKinds = ["headers", "query"] as const;
function addParam(kind: typeof parameterKinds[number]) {
  (settings.value[kind] ??= []).push({ key: "", value: "", enabled: true });
}
watch(() => [props.tab.value, props.tab.rows], () => {
  if (!props.tab.saving) { props.tab.error = ""; props.tab.saved = false; }
}, { deep: true, flush: "sync" });
</script>

<template>
  <section class="container-panel" data-testid="container-panel" @keydown.ctrl.s.prevent="!disabled && controls.save(tab)" @keydown.meta.s.prevent="!disabled && controls.save(tab)">
    <header>
      <SettingOutlined />
      <h2 :title="controls.title(tab)"><span>{{ tab.label }}</span> · {{ controls.kindLabel(tab) }}</h2>
      <span v-if="!writable" class="status">{{ t('online.readonlyBadge') }}</span>
      <span v-else-if="tab.saved && !dirty(tab)" role="status" data-testid="container-saved">{{ t('container.saved') }}</span>
      <RevisionLink :kind="module?'module':'folder'" :asset-id="tab.path.split('/').at(-1)"  />
      <a-button type="primary" size="small" data-testid="container-save" :loading="tab.saving" :disabled="disabled || tab.conflict || !dirty(tab)" @click="controls.save(tab)">
        {{ tab.saving ? say('保存中…','Saving…') : t('common.save') }}
      </a-button>
    </header>
    <nav :aria-label="controls.title(tab)">
      <button v-for="section in links" :key="section" type="button" :data-container-section="section"
        :aria-pressed="tab.section === section" @click="tab.section = section">{{ labels[section] }}</button>
    </nav>
    <div class="settings-content">
      <div v-if="tab.error || tab.conflict || failed" class="alert" role="alert" data-testid="container-error">
        <template v-if="failed">{{ say('读取失败，已暂停保存。','Loading failed. Saving is suspended.') }}</template>
        <template v-else-if="tab.conflict">
          {{ say('设置已变更或目标已移除。已保留草稿。','Settings changed or the target was removed. Your draft is retained.') }}
          {{ conflictHelp }}
          {{ say('如需载入最新设置，请先记下要保留的修改，再放弃草稿并重新打开仍存在的目标。','To load the latest settings, note any edits you want to keep, then discard the draft and reopen the item if it still exists.') }}
        </template>
        <template v-else>{{ tab.error }}</template>
        <a-button v-if="failed" size="small" @click="controls.reload()">{{ say('重试','Retry') }}</a-button>
        <a-button v-if="tab.conflict" size="small" danger @click="controls.close(tab)">{{ t('common.discardClose') }}</a-button>
      </div>
      <fieldset :disabled="disabled">
        <template v-if="tab.section === 'info'">
          <label>{{ say('名称','Name') }}
            <input v-model="value.name" data-testid="container-name" data-source-field="name" />
          </label>
          <label>{{ say('描述','Description') }}
            <textarea v-model="value.description" rows="3" data-testid="container-description" />
          </label>
          <label>{{ say('公共路径前缀','Path prefix') }}
            <select :value="prefix" @change="setPrefix" data-testid="container-prefix-mode" data-source-field="pathPrefix">
              <option value="inherit">{{ say('继承上级','Inherit') }}</option>
              <option value="append">{{ say('追加路径段','Append a path segment') }}</option>
              <option value="clear">{{ say('清除上级前缀','Clear inherited prefix') }}</option>
            </select>
          </label>
          <input v-if="prefix === 'append'" v-model="settings.pathPrefix" data-testid="container-prefix" :aria-label="say('路径段','Path segment')" placeholder="/v1" />
        </template>
        <template v-else-if="tab.section === 'urls' && value.baseUrls">
          <label v-for="env in preview?.urls" :key="env.id">{{ env.name }}
            <input v-model="value.baseUrls[env.id]" :data-source-field="'baseUrl:' + env.id" :data-environment="env.id" data-testid="container-base-url" :placeholder="env.row.value || 'https://'" />
            <small>{{ env.row.source.id === env.id ? say('本层设置','Explicit') : env.row.source.kind === 'environment' ? say('继承自 ','Inherited from ') + env.row.source.name : say('未设置','Not set') }}</small>
          </label>
          <span v-if="!project?.environments.length">{{ say('尚无环境，请在环境页新建。','Create an environment on the Environments page.') }}</span>
        </template>
        <template v-else-if="tab.section === 'variables'">
          <div v-for="(row, index) in tab.rows" :key="row.id" class="pair">
            <input v-model="row.key" :data-source-field="'variables:' + index" :aria-invalid="duplicates.has(index)" :aria-label="t('env.varName')" :placeholder="t('env.varName')" data-testid="container-var-key" />
            <input v-model="row.value" :type="sensitive(row.key) ? 'password' : 'text'" autocomplete="off" :aria-label="t('env.varValue')" :placeholder="t('env.varValue')" data-testid="container-var-value" />
            <button type="button" class="remove" data-testid="container-var-delete" :aria-label="t('desktopPresentation.deleteVariable', {index:index+1})" @click="tab.rows.splice(index,1)"><DeleteOutlined /></button>
          </div>
          <button type="button" class="add" data-testid="container-var-add" @click="addVariable"><PlusOutlined /> {{ t('env.addVar') }}</button>
        </template>
        <template v-else-if="tab.section === 'parameters'">
          <div v-for="kind in parameterKinds" :key="kind" class="group">
            <h3>{{ kind === 'headers' ? say('公共请求头','Shared headers') : say('公共查询参数','Shared query parameters') }}</h3>
            <div v-for="(item, index) in settings[kind]" :key="index" class="pair">
              <input v-model="item.key" :data-source-field="kind + ':' + index" :data-testid="'container-' + kind + '-key'" :placeholder="say('参数名','Name')" :aria-label="say('参数名','Name')" />
              <input v-model="item.value" :type="sensitive(item.key) ? 'password' : 'text'" autocomplete="off" :disabled="!item.enabled" :data-testid="'container-' + kind + '-value'" :placeholder="say('值','Value')" :aria-label="say('参数值','Value')" />
              <select :aria-label="say('生效方式','Mode')" :value="!item.enabled ? 'disable' : 'append' in item && item.append ? 'append' : 'replace'" @change="editMode(item,$event)">
                <option value="replace">{{ say('设置或覆盖','Set or replace') }}</option>
                <option v-if="kind==='query'" value="append">{{ say('追加','Append') }}</option>
                <option value="disable">{{ say('禁用','Disable') }}</option>
              </select>
              <div class="tools">
                <template v-if="kind === 'query'">
                  <button type="button" :disabled="index===0" :aria-label="say('上移','Up')" @click="move(settings.query!,index,-1)"><ArrowUpOutlined /></button>
                  <button type="button" :disabled="index===settings.query!.length-1" :aria-label="say('下移','Down')" @click="move(settings.query!,index,1)"><ArrowDownOutlined /></button>
                </template>
                <button type="button" class="remove" :aria-label="say('删除并恢复继承','Remove to inherit')" @click="settings[kind]!.splice(index,1)"><DeleteOutlined /></button>
              </div>
            </div>
            <button type="button" class="add" :data-testid="'container-' + kind + '-add'" @click="addParam(kind)"><PlusOutlined /> {{ kind === 'headers' ? say('添加请求头','Add header') : say('添加查询参数','Add query parameter') }}</button>
          </div>
        </template>
        <template v-else-if="tab.section === 'auth'">
          <label>{{ t('design.authKind') }}
            <select data-testid="container-auth" data-source-field="auth" :value="auth?.kind === 'componentRef' ? 'component:' + auth.componentId : auth?.kind ?? 'inherit'" @change="selectAuth">
              <option value="inherit">{{ say('继承上级','Inherit') }}</option>
              <option value="none">{{ say('无需认证','No authentication') }}</option>
              <option v-for="kind in ['basic','bearer','apikey']" :key="kind" :value="kind">{{ t('contract.auth.' + kind) }}</option>
              <option v-for="item in project?.components.filter(item => item.kind === 'auth')" :key="item.id" :value="'component:' + item.id">{{ item.name }}</option>
            </select>
          </label>
          <label v-if="auth?.kind === 'basic'">{{ t('contract.username') }}<input v-model="auth.username" /></label>
          <template v-if="auth?.kind === 'apikey'">
            <label>{{ t('contract.apiKeyName') }}<input v-model="auth.name" data-source-field="apiKey" /></label>
            <label>{{ t('design.apiKeyPlacement') }}<select v-model="auth.placement"><option value="header">{{ t('contract.location.header') }}</option><option value="query">{{ t('contract.location.query') }}</option></select></label>
          </template>
          <template v-if="reference">
            <label>{{ t('design.secretReference') }}<input v-model="reference.id" data-source-field="reference" autocomplete="off" data-testid="container-reference" /></label>
            <label>{{ t('design.secretPolicy') }}<input v-model="reference.policy" /></label>
            <small>{{ say('仅填写凭据引用，密钥在凭据管理中配置。','Use a reference only. Store the secret in credential management.') }}</small>
          </template>
        </template>
        <template v-else-if="tab.section === 'pre' || tab.section === 'post'">
          <div v-for="(op,index) in operations" :key="op.id" class="script" data-testid="container-op-row">
            <header>{{ say('脚本','Script') }} {{ index+1 }}
              <button type="button" :disabled="index===0" :aria-label="t('testPresentation.operationUp',{index:index+1})" @click="move(operations,index,-1)"><ArrowUpOutlined /></button>
              <button type="button" :disabled="index===operations.length-1" :aria-label="t('testPresentation.operationDown',{index:index+1})" @click="move(operations,index,1)"><ArrowDownOutlined /></button>
              <button type="button" class="remove" :aria-label="t('testPresentation.operationDelete',{index:index+1})" @click="operations.splice(index,1)"><DeleteOutlined /></button>
            </header>
            <textarea v-model="op.content" :aria-label="t('testPresentation.operationContent',{index:index+1})" rows="5" data-testid="container-op-content" :data-source-field="op.id" spellcheck="false" />
          </div>
          <button type="button" class="add" :data-testid="'container-' + tab.section + '-add'" @click="addOperation"><PlusOutlined /> {{ t('container.addOperation') }}</button>
        </template>
        <RequestSettingFields v-else-if="tab.section === 'request'" :target="settings" :parent-path="tab.path.split('/').slice(0, -1).join('/')" :rows="preview?.rows ?? []" />
      </fieldset>
      <EffectiveSettings v-if="preview && tab.section !== 'urls' && tab.section !== 'variables'"
        :path="tab.path" :rows="preview.rows" :section="tab.section" :settings="settings" :disabled="disabled" />
    </div>
  </section>
</template>

<style scoped>
.container-panel { container-type: inline-size; color: var(--text); font-size: 13px; background: var(--bg); }
header { display: flex; align-items: center; gap: 8px; }
.container-panel > header { padding: 16px 20px 8px; }
h2,h3 { color: var(--text); font-weight: 600; margin: 0; }
h2 { display: flex; align-items: baseline; gap: 5px; flex: 1; min-width: 0; font-size: 16px; white-space: nowrap; }
h2 span { overflow: hidden; text-overflow: ellipsis; }
h3 { font-size: 13px; }
.status,small { color: var(--text-muted); font-size: 12px; }
[role=status] { color: var(--pass); }
nav { display: flex; flex-wrap: wrap; padding: 0 12px; border-bottom: 1px solid var(--border); }
button { background: transparent; cursor: pointer; color: var(--text-muted); font: inherit; border: 0; border-radius: var(--radius-sm); padding: 6px 8px; }
nav button { padding: 9px 10px; border-radius: 0; border-bottom: 2px solid transparent; }
nav button[aria-pressed=true] { border-color: var(--accent); color: var(--accent); font-weight: 600; }
button:hover:not(:disabled) { background: var(--hover); }
button:disabled, fieldset:disabled button { opacity:.45; cursor: default; }
.settings-content { width: 100%; max-width: 1080px; box-sizing: border-box; margin: 0 auto; padding: 20px; }
fieldset,.group,label { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; border: 0; margin: 0; padding: 0; }
label { gap: 6px; font-weight: 500; overflow-wrap: anywhere; }
input,textarea,select { box-sizing: border-box; width: 100%; min-width: 0; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); font: inherit; font-weight: 400; color: var(--text); background: var(--bg); padding: 6px 9px; }
input:focus,textarea:focus,select:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
textarea { resize: vertical; }
.script textarea { font: 13px/1.6 var(--font-mono); }
.script header button:first-of-type { margin-left: auto; }
.pair { display: flex; align-items: center; gap: 8px; min-width: 0; flex-wrap: wrap; }
.pair input { flex: 1 1 120px; }
.pair select { flex: 0 1 138px; }
.tools { display: flex; margin-left: auto; }
.add { justify-self: start; border: 1px dashed var(--border-strong); color: var(--accent); }
.remove,.alert { color: var(--fail); }
.alert { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-bottom: 14px; }
[aria-invalid=true] { border-color:var(--fail); }
@container (max-width:560px) { .settings-content { padding: 12px; } nav button { padding: 7px; } .pair { border-bottom: 1px solid var(--border); padding-bottom: 10px; } }
</style>
