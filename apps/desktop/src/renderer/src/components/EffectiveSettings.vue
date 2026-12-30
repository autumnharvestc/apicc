<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { previewContainerSettings, type ApiRequest, type ContainerPreviewRow, type ContainerSettings,
  type ContractCollection, type ContractFolder, type ParameterBinding, type RequestSettingsOverride } from "@apitern/core/schema";
import { locateContainer } from "../../../shared/directoryChange.js";
import { sectionFor, settingsKey, type Section } from "../stores/containerSettings.js";
import RequestSettingFields from "./RequestSettingFields.vue";

const props = defineProps<{
  apiId?: string; request?: ApiRequest; environmentId?: string; invocation?: RequestSettingsOverride;
  rows?: ContainerPreviewRow[]; path?: string; settings?: ContainerSettings; section?: Section; disabled?: boolean;
}>();
const controls = inject(settingsKey)!;
const { t, locale } = useI18n();
const say = (cn: string, en: string) => locale.value === "zh-CN" ? cn : en;
const { project, loading, failed } = controls;
watch(() => props.apiId, id => { if (id) void controls.reload(); }, { immediate: true });
const path = computed(() => {
  if (props.path) return props.path;
  const matches: string[] = [];
  function visit(entry: ContractCollection | ContractFolder, branch: string) {
    if (entry.apis.some(item => item.contract.id === props.apiId)) matches.push(branch);
    for (const folder of entry.folders) visit(folder, branch + "/" + folder.id);
  }
  for (const module of project.value?.collections ?? []) visit(module, module.id);
  return matches.length === 1 ? matches[0]! : "";
});
const rows = computed(() => {
  if (props.rows) return props.rows.filter(row => row.kind === "baseUrl" ? props.section === "info" : sectionFor(row.kind) === props.section);
  if (!project.value || !path.value || !props.request) return [];
  const [collectionId, ...folderIds] = path.value.split("/");
  try {
    return previewContainerSettings({
      project: project.value, collectionId: collectionId!, folderIds, environmentId: props.environmentId ?? controls.environmentId.value,
      apiId: props.apiId, request: props.request,
    });
  } catch { return []; }
});
const names = computed(() => ({
  baseUrl: "Base URL", headers: say("请求头","Header"), query: say("查询参数","Query"),
  auth: t("editor.auth"), pathPrefix: say("路径前缀","Path prefix"), path: say("路径","Path"),
  requestSettings: say("请求设置","Request setting"), preOperations: t("container.preOperations"), postOperations: t("container.postOperations"),
}));
const sources = computed(() => ({
  project: say("项目","Project"), module: say("模块","Module"), folder: say("文件夹","Folder"), api: say("接口","API"),
  case: say("用例","Case"), default: say("默认","Default"), environment: say("环境","Environment"),
}));
type Row = ContainerPreviewRow;
function own(row: Row) {
  return props.request ? row.source.kind === "api" : row.source.id === path.value.split("/").at(-1);
}
function label(row: Row, index: number) {
  if (row.kind === "requestSettings") return t("debugLoop." + row.key);
  if (row.kind === "preOperations" || row.kind === "postOperations")
    return names.value[row.kind] + " · " + rows.value.slice(0, index + 1).filter(other => other.kind === row.kind).length;
  return names.value[row.kind];
}
function invoked(row: Row) {
  return row.kind === "requestSettings" ? props.invocation?.[row.key as keyof RequestSettingsOverride] : undefined;
}
function display(row: Row) {
  if (row.disabled && row.kind !== "auth") return "—";
  if (row.kind === "auth") return row.value === "none" ? say("无需认证","No authentication") : t("contract.auth." + row.value);
  if (row.kind === "preOperations" || row.kind === "postOperations") return say("脚本","Script");
  if (row.kind === "requestSettings" && row.key === "followRedirects") return (invoked(row) ?? row.value === "true") ? say("开启","On") : say("关闭","Off");
  if (row.value === "[REDACTED]") return "••••••";
  if (!row.value) return row.kind === "baseUrl" ? say("未设置","Not set") : say("空值","Empty");
  return String(invoked(row) ?? row.value);
}
function state(row: Row) {
  if (row.generated) return say("认证生成","From authentication");
  if (row.disabled) return say("已禁用","Disabled");
  if (row.overridden) return say("已覆盖","Override");
  if (own(row)) return say("本层设置","Explicit");
  return row.source.kind === "default" ? "" : say("继承","Inherited");
}
function headerOrigin(row: Row) {
  if (row.kind !== "headers" || row.generated || !project.value || !["project", "module", "folder"].includes(row.source.kind)) return;
  const ids = path.value.split("/"), end = ids.indexOf(row.source.id);
  const global = row.source.kind === "project";
  if (!global && end < 0) return;
  const params = global ? project.value.globals.headers
    : locateContainer(project.value, ids.slice(0, end + 1).join("/")).settings?.headers ?? [];
  // Globals skip disabled rows. In a container the last row may deliberately suppress inheritance.
  const matches = params.flatMap((item, i) => match(row, item.key) ? [i] : []);
  const index = matches.filter(i => !global || params[i]!.enabled).at(-1);
  return index === undefined ? undefined : { index, key: row.key, duplicate: matches.length > 1, global };
}
function sourceLabel(row: Row) {
  const origin = headerOrigin(row);
  const order = origin?.duplicate && (origin.global
    ? say("同名取最后一个启用行","Last enabled row wins")
    : say("同名取最后一行，禁用也覆盖","Last row wins, including disabled rows"));
  return [sources.value[row.source.kind], row.source.name, order].filter(Boolean).join(" · ");
}
function isParam(row: Row) { return (row.kind === "headers" || row.kind === "query") && !row.generated; }
// Appended values share a visible inherited group. Replaced groups expose only the override marker.
const inheritedQueries = computed(() => new Set(rows.value
  .filter(row => row.kind === "query" && !row.generated && !own(row)).map(row => row.key)));
function canRestore(row: Row) {
  if (!own(row) || protectedParameter(row)) return false;
  if (isParam(row)) return row.overridden || row.kind === "query" && inheritedQueries.value.has(row.key);
  return row.kind === "auth" || row.kind === "pathPrefix" && Boolean(props.request);
}
function match(row: Row, key: string) { return row.kind === "headers" ? key.toLowerCase() === row.key.toLowerCase() : key === row.key; }
function jump(row: Row) {
  if (!project.value || own(row)) return;
  if (row.source.kind === "project" || row.source.kind === "environment") return controls.environment(row.source.kind === "project" ? "gparams" : row.source.id, headerOrigin(row));
  const ids = path.value.split("/");
  const end = ids.indexOf(row.source.id);
  if (end < 0) return;
  const target = ids.slice(0, end + 1).join("/");
  const kind = row.generated ? "auth" : row.kind;
  let field = row.generated ? "auth" : row.key;
  if (kind === "requestSettings") field = kind + ":" + field;
  if (kind === "headers") {
    const origin = headerOrigin(row);
    if (origin) field = kind + ":" + origin.index;
  } else if (kind === "query") {
    const params = locateContainer(project.value, target).settings?.[kind] ?? [];
    const occurrences = rows.value.slice(0, rows.value.indexOf(row)).filter(item =>
      item.source.id === row.source.id && item.kind === kind && item.key === row.key).length;
    const index = params.flatMap((item,i) => item.key === row.key ? [i] : [])[occurrences];
    if (index !== undefined) field = kind + ":" + index;
  }
  controls.visit(target, sectionFor(kind), field);
}
function nameOf(binding: ParameterBinding) {
  if (binding.kind === "inline") return binding.name;
  const item = project.value?.components.find(item => item.kind === "parameter" && item.id === binding.componentId);
  return item?.kind === "parameter" ? item.definition.name : "";
}
// Override and restore operate on whole same-name groups. A single explicit contract binding protects every row in its group.
function isSimpleOverride(binding: ParameterBinding) {
  return binding.kind === "inline" && binding.inheritedOverride === true && !binding.required && binding.description === "" &&
    binding.schema.kind === "scalar" && binding.schema.type === "string" &&
    Object.keys(binding.schema).every(key => key === "kind" || key === "type");
}
const protectedKeys = computed(() => {
  const keys = { headers: new Set<string>(), query: new Set<string>() };
  for (const kind of ["headers", "query"] as const) {
    for (const binding of props.request?.[kind] ?? []) {
      if (isSimpleOverride(binding)) continue;
      const key = nameOf(binding);
      keys[kind].add(kind === "headers" ? key.toLowerCase() : key);
    }
  }
  return keys;
});
function protectedParameter(row: Row) {
  if (row.generated) return false;
  if (row.kind === "headers") return protectedKeys.value.headers.has(row.key.toLowerCase());
  return row.kind === "query" && protectedKeys.value.query.has(row.key);
}
const edit = ref<{ row: Row; value: string; append: boolean }>();
watch([path, () => props.section, () => props.request, project], () => { edit.value = undefined; });
function change(row: Row, action: "disable" | "restore" | "set" | "append", value = "") {
  if (props.disabled || protectedParameter(row)) return;
  const { request, settings } = props;
  const { kind, key } = row;
  if (kind === "auth") {
    if (request) {
      request.auth = { kind: "none" };
      if (action === "disable") request.disableInheritedAuth = true;
      else delete request.disableInheritedAuth;
    } else if (settings) {
      if (action === "disable") settings.auth = { kind: "none" };
      else delete settings.auth;
    }
  } else if (kind === "pathPrefix" && request) {
    if (action === "disable") request.ignorePathPrefix = true;
    else delete request.ignorePathPrefix;
  } else if ((kind === "headers" || kind === "query") && !row.generated) {
    const enabled = action !== "disable";
    if (request) {
      const target = request[kind];
      if (action !== "append") {
        for (let index = target.length - 1; index >= 0; index--) if (match(row, nameOf(target[index]!))) target.splice(index, 1);
      }
      if (kind === "query") {
        const keys = new Set(request.appendQueryKeys);
        if (action === "append") keys.add(key);
        else keys.delete(key);
        if (keys.size) request.appendQueryKeys = [...keys];
        else delete request.appendQueryKeys;
      }
      if (action !== "restore") target.push({ id: crypto.randomUUID(), kind: "inline", inheritedOverride: true, name: key,
        required: false, schema: { kind: "scalar", type: "string" }, description: "", value, enabled });
    } else if (settings) {
      const target = settings[kind] ?? [];
      if (action !== "append") {
        for (let index = target.length - 1; index >= 0; index--) if (match(row, target[index]!.key)) target.splice(index, 1);
      }
      if (action !== "restore") target.push({ key, value, enabled, ...(action === "append" ? { append: true } : {}) });
      if (target.length) settings[kind] = target;
      else delete settings[kind];
    }
  }
  edit.value = undefined;
}
</script>

<template>
  <section class="effective" data-testid="effective-settings">
    <h3>{{ say('生效预览','Effective settings') }}</h3>
    <p v-if="request" class="hint">{{ say('模板值和脚本结果在执行时确定。','Templates and scripts are evaluated at runtime.') }}</p>
    <p v-if="loading" role="status">{{ say('读取中…','Loading…') }}</p>
    <p v-else-if="failed || (!rows.length && request)" role="alert">{{ t('workbenchPosition.unavailable') }}
      <button @click="controls.reload()">{{ say('重试','Retry') }}</button>
    </p>
    <p v-else-if="!rows.length" class="hint">{{ say('未设置','Not set') }}</p>
    <div v-else class="table">
      <div v-for="(row,index) in rows" :key="index" class="row" data-testid="effective-row">
        <div class="entry">
          <span>{{ label(row,index) }}</span>
          <strong v-if="row.kind==='headers' || row.kind==='query'">{{ row.key }}</strong>
        </div>
        <div class="value">{{ display(row) }}</div>
        <div class="origin">
          <small v-if="invoked(row)!==undefined">{{ say('本次调试覆盖','Debug override') }}</small>
          <small v-else>{{ state(row) }}</small>
          <button v-if="!own(row) && ['project','environment','module','folder'].includes(row.source.kind)"
            type="button" data-testid="effective-source" @click="jump(row)">{{ sourceLabel(row) }}</button>
          <span v-else>{{ sourceLabel(row) }}</span>
        </div>
        <div v-if="!disabled" class="actions">
          <small v-if="protectedParameter(row) && (row.overridden || row.kind === 'query' && inheritedQueries.has(row.key))" data-testid="effective-protected">
            {{ say('契约参数，请在参数编辑器修改','Contract parameter. Edit it in the parameter editor.') }}
          </small>
          <template v-if="!own(row) && isParam(row) && !protectedParameter(row)">
            <button type="button" data-testid="effective-override" @click="edit={row,value:'',append:false}">{{ say('覆盖','Override') }}</button>
            <button v-if="row.kind==='query'" type="button" data-testid="effective-append" @click="edit={row,value:'',append:true}">{{ say('追加','Append') }}</button>
          </template>
          <button v-if="!own(row) && !row.disabled && !protectedParameter(row) && (isParam(row) || row.kind==='auth' && row.value!=='none' || row.kind==='pathPrefix' && request)"
            type="button" data-testid="effective-disable" @click="change(row,'disable')">{{ say('禁用','Disable') }}</button>
          <button v-if="canRestore(row)"
            type="button" data-testid="effective-restore" @click="change(row,'restore')">{{ say('恢复继承','Restore inheritance') }}</button>
        </div>
        <div v-if="edit && !protectedParameter(row) && edit.row.kind === row.kind && edit.row.key === row.key && edit.row.source.id === row.source.id && rows.indexOf(row) === rows.findIndex(other => other.kind===row.kind && other.key===row.key && other.source.id===row.source.id)" class="override">
          <input v-model="edit.value" data-testid="effective-value" :aria-label="row.key" :placeholder="row.key" @keydown.esc="edit=undefined" />
          <button type="button" :disabled="disabled" @click="change(row,edit.append?'append':'set',edit.value)">{{ say('应用','Apply') }}</button>
          <button type="button" @click="edit=undefined">{{ t('common.cancel') }}</button>
        </div>
      </div>
    </div>
    <details v-if="request && rows.length">
      <summary>{{ say('调整接口请求设置','Edit request settings') }}</summary>
      <RequestSettingFields :target="request" :parent-path="path" :rows="rows" :disabled="disabled" />
    </details>
  </section>
</template>

<style scoped>
.effective { container-type: inline-size; width: 100%; box-sizing: border-box; font-size: 12px; color: var(--text); margin-top: 20px; min-width: 0; overflow-wrap: anywhere; }
h3 { font-size: 13px; margin: 0 0 10px; color: var(--text); }
.hint,.origin,.entry span,.actions small { color: var(--text-muted); }
.hint { margin: 0 0 8px; }
.table { border: 1px solid var(--border); border-radius: var(--radius-md); }
.row { display: grid; grid-template-columns: minmax(110px,1fr) minmax(120px,1.2fr) minmax(110px,1fr) minmax(110px,0.8fr); align-items: center; gap: 6px 12px; padding: 9px 12px; }
.row > * { min-width: 0; }
.row + .row { border-top: 1px solid var(--border); }
.entry,.origin { display: grid; justify-items: start; gap: 3px; }
.entry strong,.value { font-family: var(--font-mono); white-space: pre-wrap; }
.origin small { font-size: 11px; }
button { border: none; background: transparent; color: var(--accent); cursor: pointer; font: inherit; padding: 2px 0; text-align: left; overflow-wrap: anywhere; }
button:hover { text-decoration: underline; }
.actions,.override { display: flex; flex-wrap: wrap; gap: 4px 12px; justify-content: flex-end; }
.override { grid-column: 1/-1; }
input { flex: 1; min-width: 70px; border: 1px solid var(--border-strong); border-radius: var(--radius-sm); background: var(--bg); color: var(--text); padding: 5px; }
summary { margin: 16px 0; cursor: pointer; }
@container (max-width: 640px) { .row { grid-template-columns: 1fr 1fr; } .origin { display:flex; gap: 6px; flex-wrap: wrap; align-items: center; } }
@container (max-width: 360px) { .row { grid-template-columns: 1fr; } .actions { justify-content: flex-start; } }
</style>
