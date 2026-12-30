<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal } from "ant-design-vue";
import { MaterialRefSchema, ProjectRelativePathSchema } from "@apitern/execution/contract";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import type { createOnlineProjectAdapter } from "../../stores/onlineProjectAdapter.js";
import ProjectCredentials from "./ProjectCredentials.vue";
import { attachmentUsage } from "./materialUsage.js";

const props = defineProps<{ execution: OnlineExecutionStore; adapter: ReturnType<typeof createOnlineProjectAdapter>; readOnly: boolean }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
const meta = computed(() => props.execution.materialMetadata);
const files = computed(() => meta.value?.attachments ?? []);
type Attachment = (typeof files.value)[number];
type Selection = Pick<Attachment,"refId"|"version"|"hash">;
type Mode = "default"|"bound";
type Operation = { action:"remove"|"replace"|"details"; file:Attachment }
  | { action:"unbind"|"bindDefault"; path:string; file:Selection; scope:Mode; expectedVersion:string };
const mode = ref<Mode>("bound");
const bindings = computed(() => mode.value === "default" ? meta.value?.defaults?.attachmentPaths ?? {} : props.execution.materials.attachmentPaths);
const reference = ref(""), path = ref(""), choice = ref(""), kind = ref<Attachment["kind"]>("file");
const notice = ref(""), error = ref(""), busy = ref(false), stale = ref(false);
const credentials = ref<InstanceType<typeof ProjectCredentials>>();
const pending = shallowRef<Operation>();
const staged = shallowRef<{file: File; refId:string; kind:Attachment["kind"]; prior?:Attachment}>();
watch(meta, current => {
  if (!current?.capabilities?.includes("material.read")) {
    pending.value = undefined;
    staged.value = undefined;
    notice.value = "";
    reference.value = path.value = choice.value = "";
  }
}, { flush: "sync" });
const container = ref<HTMLElement>(), impact = ref<HTMLElement>(), pathField = ref<HTMLInputElement>();
const allowed = (name:string) => !!meta.value?.capabilities?.includes(name);
const editable = computed(() => !props.readOnly && allowed("attachment.manage"));
const canBind = computed(() => !props.readOnly && (mode.value === "bound" ? allowed("task.execute") : editable.value));
const validPath = computed(() => path.value !== "__proto__" && ProjectRelativePathSchema.safeParse(path.value).success);
const validRef = computed(() => MaterialRefSchema.safeParse(reference.value).success);
const uses = computed(() => attachmentUsage(props.execution.project));
const locked = computed(() => busy.value || !!credentials.value?.saving);
const fileById = (refId:string) => files.value.find(file => file.refId === refId);
const typeLabel = (value:Attachment["kind"]) => t(value === "file" ? "onlineExecution.file" : "onlineExecution.networkPublic");
function reason(binding:Selection) {
  const file = fileById(binding.refId);
  return !file ? t("onlineMaterials.missing") : file.version !== binding.version || file.hash !== binding.hash ? t("onlineMaterials.stale") : "";
}
const locations = computed(() => {
  const refId = pending.value?.file.refId;
  const rows: {label:string; path:string; file:Selection; scope?:Mode}[] = [];
  function collect(label:string, paths:Record<string,Selection> = {}, scope?:Mode) {
    for (const [path,file] of Object.entries(paths)) if (file.refId === refId) rows.push({ label, path, file, scope });
  }
  collect(t("onlineMaterials.bound"), props.execution.materials.attachmentPaths, "bound");
  collect(t("onlineMaterials.default"), meta.value?.defaults?.attachmentPaths, "default");
  for (const task of meta.value?.uses ?? []) collect(t("onlineMaterials." + task.kind) + " " + task.id, task.attachmentPaths);
  for (const run of props.execution.submissions) if (run.result?.attachmentPaths)
    collect(t("onlineMaterials.local") + " " + run.runId.slice(0,8),run.result.attachmentPaths);
  return rows;
});
let mounted = true;
let previous:HTMLElement | null = null;
function show(item:Operation) {
  previous = document.activeElement as HTMLElement | null;
  pending.value = item;
  void nextTick(() => impact.value?.focus());
}
function cancelReview() {
  pending.value = undefined;
  void nextTick(() => { if (mounted && previous?.isConnected) previous.focus(); });
}
function focusRow(id:string) {
  void nextTick(() => {
    if (!mounted) return;
    const target = Array.from(container.value?.querySelectorAll<HTMLElement>("[data-file]") ?? []).find(row => row.dataset.file === id);
    target?.focus();
    target?.scrollIntoView?.({block:"nearest"});
  });
}
function locate(value: string, id:string, scope:Mode = "bound") {
  pending.value=undefined;
  mode.value=scope; path.value=value; choice.value=fileById(id)?.refId ?? "";
  void nextTick(() => pathField.value?.focus());
}
function close() {
  if (locked.value) return;
  if (pending.value) { cancelReview(); return; }
  if (credentials.value?.back()) return;
  if (staged.value && !window.confirm(t("onlineMaterials.discard"))) return;
  emit("close");
  void nextTick(() => document.querySelector<HTMLElement>('[data-testid="project-tools"]')?.focus());
}
function escape(event:KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing) return;
  event.stopPropagation(); event.preventDefault(); close();
}
onMounted(() => { document.addEventListener("keydown",escape,true); void refresh(); });
onBeforeUnmount(() => { mounted=false; document.removeEventListener("keydown",escape,true); });
async function perform(task:() => Promise<void>, action?:string) {
  if (busy.value) return;
  notice.value=""; error.value=""; busy.value=true;
  try {
    await task();
    if (action && mounted) notice.value=t("onlineMaterials.done",{action:t("onlineMaterials." + action)});
  } catch (cause) {
    const collision = /attachment_(version_conflict|bindings_conflict|missing)/.test(String(cause));
    stale.value=true;
    error.value=t(collision ? "onlineMaterials.broken" : /attachment_size_limit/.test(String(cause)) ? "onlineMaterials.over" : "onlineMaterials.error");
  } finally { busy.value=false; }
}
function refresh() {
  return perform(async () => {
    await props.execution.reloadMaterials(true);
    if (stale.value || !editable.value) staged.value=undefined;
    stale.value=false;
  });
}
function selectFile(event:Event) {
  const input=event.target as HTMLInputElement, file=input.files?.[0];
  input.value="";
  if (!file || !validRef.value || !editable.value) return;
  error.value=""; notice.value="";
  if (file.size > (props.execution.agents?.policy.singleAttachmentBytes ?? 0)) { error.value=t("onlineMaterials.over"); return; }
  staged.value={ file, refId:reference.value, kind:kind.value, prior:fileById(reference.value) };
}
function upload() {
  const selected=staged.value;
  if (!selected || !editable.value || stale.value) return;
  void perform(async () => {
    const contentBase64 = await new Promise<string>((resolve,reject) => {
      const reader=new FileReader();
      reader.onerror=() => reject(new Error("attachment-read-failed"));
      reader.onload=() => resolve(String(reader.result).split(",",2)[1] ?? "");
      reader.readAsDataURL(selected.file);
    });
    if (!mounted || !editable.value || selected !== staged.value) return;
    await props.execution.uploadAttachment({ refId:selected.refId, kind:selected.kind, fileName:selected.file.name,
      expectedVersion:selected.prior?.version ?? "0", contentBase64 });
    choice.value=selected.refId; staged.value=undefined; reference.value="";
    focusRow(selected.refId);
  },selected.prior ? "replace" : "upload");
}
function bind() {
  const file=fileById(choice.value);
  if (!canBind.value || !validPath.value || !file) return;
  if (mode.value === "bound") props.execution.bindAttachment(path.value,file.refId);
  else show({ action:"bindDefault", scope:mode.value, path:path.value, file, expectedVersion:meta.value?.defaults?.version ?? "0" });
}
function confirm() {
  const item=pending.value;
  if (!item || busy.value || stale.value) return;
  pending.value=undefined;
  if (item.action === "replace") { upload(); return; }
  if (item.action === "remove" && editable.value) {
    void perform(() => props.execution.removeAttachment(item.file.refId,item.file.version),"remove");
  } else if ("scope" in item && canBind.value) {
    if (item.scope === "bound") { props.execution.unbindAttachment(item.path); return; }
    const paths={ ...meta.value?.defaults?.attachmentPaths };
    const {refId,version,hash}=item.file;
    if (item.action === "unbind") delete paths[item.path];
    else paths[item.path]={refId,version,hash};
    void perform(() => props.execution.saveAttachmentBindings(paths,item.expectedVersion),item.action);
  }
}
</script>

<template>
  <a-modal open :footer="null" :width="940" :keyboard="false" :mask-closable="false" :closable="!locked"
    :title="t('onlineExecution.panes.materials') + ' · ' + (execution.project?.name ?? '')" @cancel="close">
    <section ref="container" class="materials" :aria-busy="locked">
      <header class="bar">
        <span class="muted">{{ t('onlineExecution.attachmentHint') }}</span>
        <button type="button" class="ghost" :disabled="locked || !!pending" @click="refresh">{{ t('projectWorkbench.materialsRefresh') }}</button>
      </header>
      <div v-if="error" role="alert">{{ error }}</div><div v-if="notice" role="status">{{ notice }}</div>
      <p v-if="!allowed('material.read') && !busy && !error">{{ t('onlineMaterials.noAccess') }}</p>
      <template v-if="allowed('material.read')">
        <section v-if="pending" ref="impact" tabindex="-1" data-testid="material-impact">
          <h3>{{ t("onlineMaterials." + pending.action) }} · {{ pending.file.refId }} · {{ t('onlineExecution.version') }} {{ pending.file.version }}</h3>
          <p v-if="'path' in pending">{{ t("onlineMaterials." + pending.scope) }} · {{ pending.path }}</p>
          <p v-if="pending.action === 'replace' && staged">{{ staged.file.name }} · {{ staged.file.size }} B</p>
          <p v-if="pending.action === 'unbind'">{{ t("onlineMaterials.unbindAdvice") }}</p>
          <p v-else-if="pending.action === 'bindDefault'">{{ t("onlineMaterials.shared") }}</p>
          <p v-else>{{ t("onlineMaterials.advice") }}</p>
          <p class="muted">{{ t("onlineMaterials.limited") }}</p>
          <p v-if="!meta?.uses || uses.unresolved.size" role="alert">{{ t("onlineMaterials.unknown") }} {{ [...uses.unresolved].join(" · ") }}</p>
          <p v-else-if="!locations.length">{{ t("onlineMaterials.unused") }}</p>
          <ul>
            <li v-for="(row,index) in locations" :key="index">
              <strong>{{ row.label }}</strong> · {{ row.path }} · {{ t('onlineExecution.version') }} {{ row.file.version }}
              <button v-if="row.scope" class="ghost" type="button" @click="locate(row.path,row.file.refId,row.scope)">{{ t("onlineMaterials.locate") }}</button>
              <div>SHA-256 · {{ row.file.hash }}</div>
              <div v-if="row.scope" class="muted">{{ [...(uses.paths.get(row.path) ?? [])].join(" · ") }}</div>
            </li>
          </ul>
          <footer class="actions">
            <button type="button" data-testid="material-impact-cancel" class="ghost" @click="cancelReview">{{ t(pending.action === 'details' ? 'onlineMaterials.back' : 'onlineMaterials.cancel') }}</button>
            <button v-if="pending.action !== 'details'" type="button" data-testid="material-confirm" class="primary" :disabled="locked || stale" @click="confirm">{{ t('onlineMaterials.confirm',{action:t('onlineMaterials.' + pending.action)}) }}</button>
          </footer>
        </section>
        <div v-show="!pending" class="materials-sections">
          <ProjectCredentials ref="credentials" :execution="execution" :adapter="adapter" :read-only="readOnly || !allowed('credential.manage')" @changed="refresh" />
          <p v-if="!allowed('credential.manage')" class="muted">{{ t('onlineMaterials.noCredentialEdit') }}</p>
          <section>
            <h3>{{ t('onlineMaterials.files') }}</h3>
            <p v-if="!editable" class="muted">{{ t('onlineMaterials.noFileEdit') }}</p>
            <fieldset v-show="!staged" class="controls" :disabled="!!staged || locked || stale">
              <label>{{ t('onlineExecution.attachmentRef') }}<input v-model.trim="reference" data-testid="material-ref" :disabled="!editable" :title="t('onlineMaterials.refHint')" /></label>
              <label>{{ t('projectWorkbench.attachmentKind') }}<select v-model="kind" :disabled="!editable">
                <option value="file">{{ t('onlineExecution.file') }}</option><option value="network-public">{{ t('onlineExecution.networkPublic') }}</option>
              </select></label>
              <label>{{ t('onlineMaterials.fileName') }}<input type="file" :disabled="!editable || !validRef" @change="selectFile" /></label>
            </fieldset>
            <p v-if="reference && !validRef" role="alert">{{ t('onlineMaterials.refHint') }}</p>
            <div v-if="staged" class="actions staged" data-testid="material-staged">
              <strong>{{ t('onlineMaterials.stage') }}</strong>
              {{ staged.file.name }} · {{ staged.refId }} · {{ typeLabel(staged.kind) }} · {{ staged.file.size }} B
              <button type="button" data-testid="material-cancel-upload" class="ghost" :disabled="locked" @click="staged=undefined">{{ t('onlineMaterials.cancel') }}</button>
              <button type="button" data-testid="material-upload" class="primary" :disabled="locked || stale || !editable" @click="staged.prior ? show({action:'replace',file:staged.prior}) : upload()">{{ t(staged.prior ? 'onlineMaterials.replace' : 'onlineMaterials.upload') }}</button>
            </div>
            <p v-if="!files.length" class="muted">{{ t('onlineMaterials.noFiles') }}</p>
            <table v-else>
              <thead><tr>
                <th>{{ t('onlineMaterials.fileName') }} / {{ t('onlineMaterials.reference') }}</th><th>{{ t('projectWorkbench.attachmentKind') }}</th>
                <th>{{ t('onlineMaterials.size') }}</th><th>{{ t('onlineExecution.version') }}</th><th></th>
              </tr></thead>
              <tbody><tr v-for="file in files" :key="file.refId" :data-file="file.refId" data-testid="material-file" tabindex="-1">
                <td>{{ file.fileName ?? file.refId }}<div v-if="file.fileName" class="muted">{{ file.refId }}</div></td>
                <td>{{ typeLabel(file.kind) }}</td><td>{{ file.size }} B</td><td>{{ file.version }}</td>
                <td><div class="actions">
                  <button class="ghost" type="button" data-testid="material-details" :disabled="locked" @click="show({action:'details',file})">{{ t('onlineMaterials.details') }}</button>
                  <button class="ghost" type="button" data-testid="material-delete" :disabled="locked || !editable || stale" @click="show({action:'remove',file})">{{ t('onlineMaterials.remove') }}</button>
                </div></td>
              </tr></tbody>
            </table>
          </section>
          <section>
            <h3>{{ t("onlineMaterials.bindings") }}</h3>
            <div class="actions">
              <label v-for="value in (['bound','default'] as const)" :key="value"><input v-model="mode" type="radio" name="binding-scope" :value="value" :data-testid="'material-scope-'+value" /> {{ t('onlineMaterials.'+value) }}</label>
              <button v-if="execution.temporaryBindings" class="ghost" type="button" @click="execution.resetAttachmentPaths()">{{ t('onlineMaterials.restore') }}</button>
            </div>
            <p class="muted">{{ t(mode === "bound" ? "onlineMaterials.once" : "onlineMaterials.shared") }}</p>
            <p v-if="mode === 'default' && execution.temporaryBindings">{{ t('onlineMaterials.runNotice') }}</p>
            <div class="controls">
              <label>{{ t('onlineExecution.attachmentPath') }}<input ref="pathField" v-model="path" data-testid="material-path" :disabled="!canBind" /></label>
              <label>{{ t('onlineExecution.attachmentRef') }}<select v-model="choice" data-testid="material-choice" :disabled="!canBind">
                <option value="">—</option><option v-for="file in files" :key="file.refId" :value="file.refId">{{ file.refId }} · {{ file.version }}</option>
              </select></label>
              <button type="button" class="primary" data-testid="material-bind" :disabled="!canBind || !validPath || !fileById(choice) || stale || locked" @click="bind">{{ t(mode === "bound" ? "onlineExecution.bindAttachment" : "onlineMaterials.bindDefault") }}</button>
            </div>
            <p v-if="path && !validPath" role="alert">{{ t('onlineMaterials.invalid') }}</p>
            <p v-if="!Object.keys(bindings).length" class="muted">{{ t('onlineMaterials.noPath') }}</p>
            <div v-for="(file,key) in bindings" :key="key" class="bar binding" data-testid="material-bound">
              <div><strong>{{ key }}</strong> → {{ file.refId }} · {{ t('onlineExecution.version') }} {{ file.version }}
                <p v-if="reason(file)" role="alert">{{ reason(file) }}</p>
              </div>
              <div class="actions">
                <button type="button" class="ghost" @click="locate(key,file.refId,mode)">{{ t('onlineMaterials.edit') }}</button>
                <button type="button" class="ghost" data-testid="material-unbind" :disabled="!canBind || stale || locked" @click="show({action:'unbind',path:key,file,scope:mode,expectedVersion:meta?.defaults?.version ?? '0'})">{{ t('onlineMaterials.unbind') }}</button>
              </div>
            </div>
          </section>
        </div>
      </template>
    </section>
  </a-modal>
</template>

<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.materials { max-height: min(68vh,calc(100vh - 190px)); overflow-y:auto; overflow-wrap:anywhere; padding-inline-end:8px; scroll-padding:62px 0 12px; }
header,footer { position:sticky; background:var(--panel,#fff); z-index:2; padding-block:8px; }
header { top:0; border-bottom:1px solid var(--border); }
footer { bottom:0; justify-content:flex-end; }
.bar,.actions { display:flex; align-items:center; gap:8px; }
.bar { justify-content:space-between; }
.actions { flex-wrap:wrap; }
button, th, td:nth-child(3) { white-space:nowrap; }
.materials-sections > section { padding-block:10px; border-bottom:1px solid var(--border); }
.primary:not(:disabled) { background:var(--accent); color:var(--on-accent); border-color:transparent; }
.primary:not(:disabled):hover { background:var(--accent-hover); }
h3 { margin:4px 0 8px; font-size:var(--font-size-md); }
.muted,p { margin:6px 0; font-size:var(--font-size-sm); }
.muted { color:var(--text-muted); }
[role=alert] { color:var(--fail); }
.controls { display:grid; grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(155px,1fr); gap:12px; padding:0; border:none; margin:8px 0; align-items:end; min-width:0; }
.controls label { display:grid; gap:4px; min-width:0; }
.controls input,.controls select { width:100%; min-width:0; }
table { width:100%; }
td,th,li,.binding { border-bottom:1px solid var(--border); text-align:left; padding:7px; }
td:first-child { width:44%; }
tr:focus,.staged { background:var(--accent-weak); }
.staged { padding:8px; border-radius:var(--radius-sm); }
@media (max-width:770px) {
  .controls { grid-template-columns:1fr; }
  td:first-child { width:auto; }
  .bar,.actions { flex-wrap:wrap; }
  th { white-space:normal; }
}
</style>
