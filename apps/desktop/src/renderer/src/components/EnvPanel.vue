<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import type { KeyValuePair } from "@apitern/core";
import { LocalWorkspaceError } from "../../../shared/workspace-refresh.js";
import { baseUrlPayload, duplicateVariables, environmentDraftsFor, normalizedVariables, parameterPayload, paramsToRows, recordToRows, variablePayload,
  type EnvironmentDraft, type FailureStep, type ParamRow, type ProjectDraft, type SaveFeedback, type VarRow } from "../stores/environmentDrafts.js";
import { isRefreshableFailure, jsonCopy, type DiskDraftConflict } from "../stores/diskDrafts.js";
import { diskErrorMessage } from "../diskRefreshPresentation.js";
import { computed, nextTick, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Checkbox as ACheckbox, Input as AInput, Modal as AModal, Select as ASelect, Tooltip as ATooltip } from "ant-design-vue";
import { DeleteOutlined, EllipsisOutlined, EyeInvisibleOutlined, EyeOutlined, InboxOutlined, PlusOutlined } from "@ant-design/icons-vue";
import type { EnvironmentLocator, ProjectLocator } from "../../../shared/locations.js";
import type { EnvItem, useEnvsStore } from "../stores/envs.js";
import { invalidatePrivateInputs } from "../execution/privateRevision.js";
import { projectSessionKey } from "../stores/localIdentity.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import ActionMenu from "./ActionMenu.vue";
import CredentialEditor from "./CredentialEditor.vue";
import EmptyState from "./EmptyState.vue";
import ConfirmDialog from "./ConfirmDialog.vue";

const props = defineProps<{
  privateApi?:import("../../../shared/types.js").ApiccApi;
  privateIds?:string[];
  envs: ReturnType<typeof useEnvsStore>;
  workspace: ReturnType<typeof useWorkspaceStore>;
  projectLocator: ProjectLocator | null;
  reportError: (e: unknown) => void;
  refreshDisk?: () => Promise<void>;
  resolveDiskConflict?: (conflict: DiskDraftConflict, event: Event) => void;
  reviewMissingProject?: boolean;
  activeEnvironment?:import("../debugEnvironment.js").DebugEnvironmentSelection;
}>();
const { t, locale } = useI18n();

const pane = ref("gvars");
const clipped=ref("");
function checkClip(event:Event,id:string){
  const el=event.currentTarget as HTMLElement;
  clipped.value=el.scrollWidth>el.clientWidth?id:"";
}
const drafts = computed(() => environmentDraftsFor(props.envs));
const projectKey = computed(() => props.projectLocator ? projectSessionKey(props.workspace.root, props.projectLocator) : "");
const position = useWorkbenchPosition(() => projectKey.value);
const loadedKey = computed(() => props.envs.root !== null && props.envs.projectLocator
  ? projectSessionKey(props.envs.root, props.envs.projectLocator) : "");
const contextReady = computed(() => !!projectKey.value && (projectKey.value === loadedKey.value || props.reviewMissingProject));
const environmentReadOnly = computed(() => props.workspace.readOnly || !!props.reviewMissingProject);
const scope = computed(() => contextReady.value ? drafts.value.get(projectKey.value) : undefined);
const collections = computed(() => {
  if (props.reviewMissingProject) return scope.value?.previousModules ?? [];
  const project = props.projectLocator ? props.workspace.findProject(props.projectLocator) : null;
  return (project?.children ?? []).filter((node) => node.kind === "collection").map((node) => ({ id: node.id, name: node.label }));
});
const projectName = computed(() => props.projectLocator ? props.workspace.findProject(props.projectLocator)?.label : undefined);
const environmentList = computed(() => {
  if (!contextReady.value || !props.projectLocator) return [];
  const current = props.reviewMissingProject ? [] : props.envs.envs;
  const retained = [...(scope.value?.environments.entries() ?? [])].flatMap(([id, draft]) =>
    draft.feedback.conflict?.reason === "deleted" && !current.some((entry) => entry.id === id) ? [{
      id, name: draft.name, locator: { ...props.projectLocator!, environmentId: id },
      variables: draft.confirmedVariables, baseUrls: draft.confirmedBaseUrls,
    }] : []);
  return [...current, ...retained];
});
const currentEnvironment = computed(() => environmentList.value.find((env) => env.id === pane.value));
function moduleUrlSource(id: string) {
  const zh = locale.value === "zh-CN";
  if (environmentDraft.value?.baseUrls[id]?.trim()) return zh ? "本层设置" : "Explicit";
  let name = props.envs.envs.find(env => env.id === pane.value)?.extends;
  const seen = new Set<string>();
  while (name && !seen.has(name)) {
    seen.add(name);
    const parents = props.envs.envs.filter(env => env.name === name);
    if (parents.length !== 1) break;
    const parent = parents[0]!;
    if (parent.baseUrls[id] !== undefined) return (zh ? "继承自 " : "Inherited from ") + parent.name;
    name = parent.extends;
  }
  return zh ? "未设置" : "Not set";
}
const environmentDraft = computed(() => currentEnvironment.value ? scope.value?.environments.get(currentEnvironment.value.id) : undefined);
const moduleUrlConflict = computed(() => {
  const issue = environmentDraft.value?.feedback.conflict;
  return issue?.moduleUrlName ? issue : undefined;
});
const moduleUrlReview = ref<SaveFeedback["conflict"]>();
watch(moduleUrlConflict, () => { moduleUrlReview.value = undefined; });
function reloadModuleUrl() {
  const review = moduleUrlReview.value;
  moduleUrlReview.value = undefined;
  if (review && review === moduleUrlConflict.value && !environmentDraft.value?.feedback.pending) review.restore?.();
}
const variableRows = computed(() => environmentDraft.value?.rows ?? scope.value?.variableRows ?? []);
const duplicates = computed(() => pane.value === "gparams" ? new Map<number,number>() : duplicateVariables(variableRows.value));
function focusDuplicate(index: number) {
  const other = variableRows.value[duplicates.value.get(index)!];
  if (other) document.querySelector<HTMLInputElement>('[data-row-id="' + other.id + '"] input')?.focus();
}
function keepVariable(index: number) {
  if (environmentReadOnly.value) return;
  const rows = variableRows.value, selected = rows[index];
  for (let i = rows.length - 1; i >= 0; i--) {
    if (i !== index && rows[i].key.trim() === selected.key.trim()) rows.splice(i, 1);
  }
}
const variableTestPrefix = computed(() => environmentDraft.value ? "env-var" : "env-global-var");
const loadError = ref("");

const privateOpen=ref(false),privateInput=ref(""),privateId=ref("");
watch([projectKey,()=>JSON.stringify(props.privateIds)],()=>{privateInput.value=privateId.value="";});
const privateAllowed=computed(()=>!!privateInput.value.trim() && (!props.privateIds||props.privateIds.includes(privateInput.value.trim())));
const filter=ref("");
watch([pane,projectKey],()=>{filter.value="";revealedSecrets.value={};});
function matchFilter(...terms:string[]){return terms.join(" ").toLocaleLowerCase().includes(filter.value.trim().toLocaleLowerCase())}
const masks=computed(()=>scope.value?.masks??new Set<string>());
function maskKey(name:string){return name.trim()}
function markSecret(row:{key:string;id:string}){
  if(!scope.value)return;
  scope.value.masks??=new Set();
  const key=maskKey(row.key);
  if(masks.value.has(key))masks.value.delete(key);else masks.value.add(key);
  delete revealedSecrets.value[row.id];
}
// Preview saved values. Editing an environment does not change the execution selection.
const canPreview=computed(()=>!props.reviewMissingProject && loadedKey.value===projectKey.value && environmentDraft.value?.feedback.conflict?.reason!=="deleted");
const savedKeys=computed(()=>Object.keys(environmentDraft.value?.confirmedVariables??scope.value?.globals.variables??{}));
const privateTarget=computed(()=>canPreview.value && props.privateApi && props.projectLocator && (pane.value==="gvars"||environmentDraft.value)
  ? JSON.stringify([projectKey.value,pane.value,savedKeys.value]) : "");
const inherited=ref<Record<string,string[]>>({});
const privateNames=ref<string[]>([]),privateKey=ref(""),privateValue=ref(""),privateError=ref(false),privateBusy=ref(false);
let privateSequence=0;
function closePrivate(){
  privateValue.value=privateKey.value="";
  privateError.value=false;
}
function editPrivate(name:string){
  closePrivate();
  privateKey.value=name;
}
async function updatePrivate(action:"list"|"set"|"remove"){
  if(!privateTarget.value||!props.privateApi||!props.projectLocator||!props.workspace.root)return;
  if(action!=="list"&&(privateBusy.value||environmentReadOnly.value))return;
  const sequence=++privateSequence;
  const originalKey=projectKey.value;
  const target={locator:{...props.projectLocator},root:props.workspace.root,...(environmentDraft.value?{environmentId:pane.value}:{})};
  privateBusy.value=true;
  try{
    const names=await props.privateApi.privateVariables(action==="list"?{...target,action}:
      action==="set"?{...target,action,name:privateKey.value,value:privateValue.value}:{...target,action,name:privateKey.value});
    if(action!=="list")invalidatePrivateInputs(originalKey);
    if(sequence!==privateSequence)return;
    privateNames.value=names;
    if(environmentDraft.value){
      const chain=new Set<string>([""]);
      let parent=props.envs.envs.find(item=>item.id===pane.value)?.extends;
      while(parent){
        const matches=props.envs.envs.filter(e=>e.name===parent);
        if(matches.length!==1||chain.has(matches[0]!.id))break;
        chain.add(matches[0]!.id);parent=matches[0]!.extends;
      }
      const lists=await Promise.all([...chain].map(async id=>[id,await props.privateApi!.privateVariables({...target,environmentId:id||undefined,action:"list"})] as const));
      if(sequence!==privateSequence)return;
      inherited.value=Object.fromEntries(lists);
    }
    if(action!=="list")closePrivate();
  }catch{if(sequence===privateSequence)privateError.value=true}
  finally{if(sequence===privateSequence)privateBusy.value=false}
}
watch(privateTarget,()=>{
  ++privateSequence;inherited.value={};closePrivate();privateNames.value=[];privateBusy.value=false;
  void updatePrivate("list");
},{immediate:true,flush:"sync"});
function privateSource(id:string,name:string,source:string){
  const keys=(currentEnvironment.value?.id??"")===id?privateNames.value:inherited.value[id];
  return keys?.includes(name)?source+" · "+t("quality.localEnabled"):source;
}
const effective=computed(()=>{
  if(!canPreview.value)return {invalid:false,rows:[]};
  const env=props.envs.envs.find(e=>e.id===pane.value);
  const vars=new Map<string,{value:string;source:string;global?:string}>(),urls=new Map<string,{value:string;source:string}>();
  const globals=props.envs.globals.variables;
  const seen=new Set<string>();
  let parent=env;
  let invalid=false;
  while(parent){
    if(seen.has(parent.id)){invalid=true;break;}
    seen.add(parent.id);
    for(const [name,value] of Object.entries(parent.variables))
      if(!vars.has(name))vars.set(name,{value,source:privateSource(parent.id,name,parent.name),global:globals[name]});
    for(const [id,value] of Object.entries(parent.baseUrls))
      if(!urls.has(id))urls.set(id,{value,source:parent.name});
    const id:string|undefined=parent.extends;
    if(!id) break;
    const matches=props.envs.envs.filter(e=>e.name===id);
    parent=matches.length===1?matches[0]:undefined;
    if(!parent)invalid=true;
  }
  for(const [name,value] of Object.entries(globals))if(!vars.has(name))vars.set(name,{value,source:privateSource("",name,t("env.globalVars"))});
  const rows=[...Array.from(vars,([key,v])=>({key,...v})),...Array.from(urls,([id,v])=>({key:collections.value.find(m=>m.id===id)?.name??id,...v,global:undefined}))];
  return {invalid,rows:rows.filter(row=>matchFilter(row.key,row.source)).map(r=>({
    ...r,hidden:SECRET_KEY_PATTERN.test(r.key)||masks.value.has(maskKey(r.key)),
    missing:[...new Set(Array.from(r.value.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g),m=>m[1]!).filter(k=>!vars.has(k)&&k!=="baseUrl"))]
  }))};
});
/** 密钥类变量：默认掩码显示，可逐行显隐切换。 */
const SECRET_KEY_PATTERN = /token|secret|password|passwd|apikey|api[-_]?key|access[-_]?key|private[-_]?key|auth[-_]?key|signing[-_]?key|credential|signature|authorization/i;
const revealedSecrets = ref<Record<string, boolean>>({});

function isSecretRow(row: { id: string; key: string }): boolean {
  return !!scope.value?.cookieRows.some(c=>c.id===row.id) || SECRET_KEY_PATTERN.test(row.key ?? "") || masks.value.has(maskKey(row.key));
}

function secretInputType(row: { id: string; key: string }): "text" | "password" {
  return isSecretRow(row) && !revealedSecrets.value[row.id] ? "password" : "text";
}

function toggleSecret(id: string): void {
  revealedSecrets.value = { ...revealedSecrets.value, [id]: !revealedSecrets.value[id] };
}

function contextIsCurrent(root: string, locator: ProjectLocator): boolean {
  return projectSessionKey(root, locator) === projectKey.value && props.envs.isCurrentProject(root, locator)
    && !props.workspace.hasPendingOpen();
}

async function loadEnvs() {
  const key = projectKey.value;
  const locator = props.projectLocator ? { ...props.projectLocator } : null;
  loadError.value = "";
  if (!locator) return;
  try {
    await props.envs.load(locator);
  } catch (error) {
    if (key === projectKey.value) loadError.value = errorMessage(error);
  }
}

function sameRecord(left: Record<string, string>, right: Record<string, string>) {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && right[key] === left[key]);
}

function sameParams(left: KeyValuePair[], right: KeyValuePair[]) {
  return left.length === right.length && left.every((item, i) =>
    item.key === right[i]?.key && item.value === right[i]?.value && item.enabled === right[i]?.enabled);
}

function newFeedback(): SaveFeedback {
  return { pending: false, saved: false, error: null };
}

function syncDrafts() {
  if (!contextReady.value || props.reviewMissingProject) return;
  const key = projectKey.value;
  const globals = props.envs.globals;
  let projectDraft = drafts.value.get(key);
  if (!projectDraft) {
    drafts.value.set(key, {
      root: props.workspace.root,
      locator: { ...props.projectLocator! },
      globals,
      latestGlobals: globals,
      variableRows: recordToRows(globals.variables),
      queryRows: paramsToRows(globals.query),
      headerRows: paramsToRows(globals.headers),
      cookieRows:paramsToRows(globals.cookies),bodyRows:paramsToRows(globals.body),
      variableFeedback: newFeedback(),
      parameterFeedback: newFeedback(),
      environments: new Map(),
    });
    projectDraft = drafts.value.get(key)!;
  } else if (!projectDraft.variableFeedback.pending && !projectDraft.parameterFeedback.pending) {
    const previous = projectDraft.globals;
    if (!projectDraft.variableFeedback.conflict && !duplicateVariables(projectDraft.variableRows).size && sameRecord(variablePayload(projectDraft.variableRows), normalizedVariables(previous.variables)) && !sameRecord(globals.variables, previous.variables)) {
      projectDraft.variableRows = recordToRows(globals.variables);
    }
    if (!projectDraft.parameterFeedback.conflict && sameParams(parameterPayload(projectDraft.queryRows), parameterPayload(previous.query)) && !sameParams(globals.query, previous.query)) {
      projectDraft.queryRows = paramsToRows(globals.query);
    }
    if (!projectDraft.parameterFeedback.conflict && sameParams(parameterPayload(projectDraft.headerRows), parameterPayload(previous.headers)) && !sameParams(globals.headers, previous.headers)) {
      projectDraft.headerRows = paramsToRows(globals.headers);
    }
    if (!projectDraft.parameterFeedback.conflict){
      for(const [rows,key] of [["cookieRows","cookies"],["bodyRows","body"]] as const){
        if(sameParams(parameterPayload(projectDraft[rows]),parameterPayload(previous[key])) && !sameParams(globals[key],previous[key]))projectDraft[rows]=paramsToRows(globals[key]);
      }
    }
    projectDraft.latestGlobals = globals;
    projectDraft.globals = {
      ...globals,
      ...(projectDraft.variableFeedback.conflict ? { variables: previous.variables } : {}),
      ...(projectDraft.parameterFeedback.conflict ? { query: previous.query, headers: previous.headers,cookies:previous.cookies,body:previous.body } : {}),
    };
  }
  // Refresh clean fields from the loaded snapshot and preserve modified fields.
  // Pending writes establish their own baselines when their responses arrive.
  for (const env of props.envs.envs) {
    const existing = projectDraft.environments.get(env.id);
    if (existing) {
      if (existing.feedback.pending || existing.feedback.conflict) continue;
      existing.name = env.name;
      if (!duplicateVariables(existing.rows).size && sameRecord(variablePayload(existing.rows), normalizedVariables(existing.confirmedVariables)) && !sameRecord(env.variables, existing.confirmedVariables)) {
        existing.rows = recordToRows(env.variables);
      }
      if (sameRecord(baseUrlPayload(existing.baseUrls), baseUrlPayload(existing.confirmedBaseUrls)) && !sameRecord(env.baseUrls, existing.confirmedBaseUrls)) {
        existing.baseUrls = { ...env.baseUrls };
      }
      existing.confirmedVariables = { ...env.variables };
      existing.confirmedBaseUrls = { ...env.baseUrls };
      continue;
    }
    projectDraft.environments.set(env.id, {
      name: env.name,
      rows: recordToRows(env.variables),
      baseUrls: { ...env.baseUrls },
      confirmedVariables: { ...env.variables },
      confirmedBaseUrls: { ...env.baseUrls },
      feedback: newFeedback(),
    });
  }
  for (const id of projectDraft.environments.keys()) {
    if (!props.envs.envs.some((env) => env.id === id) && !projectDraft.environments.get(id)?.feedback.conflict) projectDraft.environments.delete(id);
  }
}

watch([projectKey, () => props.reviewMissingProject], () => {
  pane.value = "gvars";
  if (props.reviewMissingProject) {
    const draft = scope.value;
    if (draft?.variableFeedback.conflict) return;
    if (draft?.parameterFeedback.conflict) pane.value = "gparams";
    else pane.value = environmentList.value[0]?.id ?? "gvars";
    return;
  }
  void loadEnvs();
}, { immediate: true });
watch([contextReady, () => props.envs.loadedRevision], syncDrafts, { immediate: true });
watch([contextReady, () => props.envs.selectedEnvId, () => props.envs.loadedRevision, () => scope.value?.pane], ([ready, id]) => {
  if (!ready || props.reviewMissingProject) return;
  const saved = scope.value?.pane;
  // A store selection (e.g. a newly created environment) takes precedence over
  // the initial global page. Explicit navigation and per-project drafts still win.
  const requested = saved ?? (id || position.value.environmentPane);
  if (requested === "gparams" || requested === "gvars" || environmentList.value.some(env => env.id === requested)) pane.value = requested!;
  else {
    pane.value = "gvars";
    if (saved && scope.value) { scope.value.pane = "gvars"; loadError.value = t("workbenchPosition.unavailable"); }
  }
}, { immediate: true });

watch([pane,currentEnvironment,contextReady], () => {
  if (!contextReady.value) return;
  position.value.environmentPane = pane.value;
  position.value.environmentTitle = currentEnvironment.value?.name ?? t("nav." + pane.value);
}, { immediate: true });
function selectEnvironment(env: EnvItem) {
  pane.value = env.id;
  if (scope.value) scope.value.pane = env.id;
  if (!props.reviewMissingProject) props.envs.select(env.locator);
}

function selectGlobalPane(next: "gvars" | "gparams") {
  pane.value = next;
  if (scope.value) scope.value.pane = next;
  if (!props.reviewMissingProject) props.envs.select(null);
}

function resolveEnvironmentConflict(conflict: DiskDraftConflict, event: Event) {
  const oldPane = pane.value;
  const key = projectKey.value;
  props.resolveDiskConflict?.({ ...conflict, restore: () => {
    conflict.restore?.();
    if (conflict.reason === "deleted" && key === projectKey.value && oldPane === pane.value) selectGlobalPane("gvars");
  } }, event);
}

const activeDraft = computed(() => {
  const draft = scope.value;
  if (!draft) return null;
  if (pane.value === "gvars") return {
    feedback: draft.variableFeedback,
    dirty: duplicates.value.size > 0 || !sameRecord(variablePayload(draft.variableRows), normalizedVariables(draft.globals.variables)),
    title: t("env.globalVars"), saveLabel: t("env.saveVars"), testId: "env-global-vars-save", savedId: "env-global-vars-saved",
  };
  if (pane.value === "gparams") return {
    feedback: draft.parameterFeedback,
    dirty: !sameParams(parameterPayload(draft.queryRows), parameterPayload(draft.globals.query))
      || !sameParams(parameterPayload(draft.headerRows), parameterPayload(draft.globals.headers))
      || !sameParams(parameterPayload(draft.cookieRows), parameterPayload(draft.globals.cookies))
      || !sameParams(parameterPayload(draft.bodyRows), parameterPayload(draft.globals.body)),
    title: t("env.globalParams"), saveLabel: t("env.saveParams"), testId: "env-global-params-save", savedId: "env-global-params-saved",
  };
  const env = environmentDraft.value;
  return env && {
    feedback: env.feedback,
    dirty: duplicates.value.size > 0 || !sameRecord(variablePayload(env.rows), normalizedVariables(env.confirmedVariables))
      || !sameRecord(baseUrlPayload(env.baseUrls), baseUrlPayload(env.confirmedBaseUrls)),
    title: currentEnvironment.value!.name, saveLabel: t("env.saveEnvironment"), testId: "env-vars-save", savedId: "env-vars-saved",
  };
});
const globalsSaving = computed(() => !!(scope.value?.variableFeedback.pending || scope.value?.parameterFeedback.pending));
const diskPending = computed(() => props.workspace.hasPendingDiskRefresh?.() ?? false);
const saveDisabled = computed(() => duplicates.value.size > 0 || environmentReadOnly.value || diskPending.value || !!activeDraft.value?.feedback.pending || !!activeDraft.value?.feedback.conflict
  || ((pane.value === "gvars" || pane.value === "gparams") && globalsSaving.value));
const statusText = computed(() => {
  const draft = activeDraft.value;
  if (!draft) return "";
  if (environmentReadOnly.value) return t("workspace.readonlyBadge");
  if (draft.feedback.pending) return t("env.saving");
  if ((pane.value === "gvars" || pane.value === "gparams") && globalsSaving.value) return t("env.savingGlobals");
  if (draft.dirty) return t("env.unsaved");
  if (draft.feedback.error) return t("env.noChanges");
  return t(draft.feedback.saved ? "env.saved" : "env.noChanges");
});
const failureText = computed(() => {
  const failure = activeDraft.value?.feedback.error;
  if (!failure) return "";
  const keys = {
    globals: "env.saveFailed",
    variables: "env.saveVariablesFailed",
    baseUrls: "env.saveBaseUrlsFailed",
    interrupted: "env.baseUrlsPending",
  } as const;
  const typed = activeDraft.value?.feedback.failure;
  return t(keys[failure.step], { error: typed ? t(`diskRefresh.error.${typed.reason}`) : failure.message });
});

function errorMessage(error: unknown) {
  return diskErrorMessage(error, t);
}

const detail = ref<HTMLElement>();
watch([contextReady, () => position.value.environmentHeader], async ([ready, header]) => {
  if (!ready || !header || !scope.value || props.reviewMissingProject) return;
  const owner = position.value;
  pane.value = "gparams";
  scope.value.pane = "gparams";
  filter.value = "";
  await nextTick();
  if (position.value !== owner || owner.environmentHeader !== header) return;
  owner.environmentHeader = null;
  const row = scope.value?.headerRows[header.index];
  if (!row?.enabled || row.key.toLowerCase() !== header.key.toLowerCase()) return;
  const input = detail.value?.querySelectorAll<HTMLInputElement>('[data-testid="env-global-header-key"]')[header.index];
  input?.focus({ preventScroll: true });
  input?.scrollIntoView?.({ block: "nearest" });
}, { immediate: true, flush: "post" });
function addVariable(rows: VarRow[]) {
  filter.value="";
  const id = crypto.randomUUID();
  rows.push({ id, key: "", value: "" });
  void nextTick(() => detail.value?.querySelector<HTMLInputElement>(`[data-row-id="${id}"] input`)?.focus());
}

function addParameter(rows: ParamRow[]) {
  filter.value="";
  rows.push({ id: crypto.randomUUID(), key: "", value: "", enabled: true });
}

function beginSave(feedback: SaveFeedback) {
  feedback.pending = true;
  feedback.saved = false;
  feedback.error = null;
  feedback.failure = undefined;
}

async function saveGlobalDraft(root: string, locator: ProjectLocator, draft: ProjectDraft, variables: boolean) {
  if (globalsSaving.value || !contextIsCurrent(root, locator)) return;
  const feedback = variables ? draft.variableFeedback : draft.parameterFeedback;
  const baseline = jsonCopy(draft.latestGlobals);
  const section=(rows:ParamRow[],key:"query"|"headers"|"cookies"|"body")=>{
    const prepared=parameterPayload(rows);
    if (sameParams(prepared,parameterPayload(draft.globals[key])))return baseline[key];
    return rows.flatMap((row,index)=>{
      const existing=draft.globals[key][index];
      if(existing&&existing.key===row.key)return [{key:row.key,value:row.value,enabled:row.enabled}];
      return parameterPayload([row]);
    });
  };
  const payload = variables
    ? { ...baseline, variables: variablePayload(draft.variableRows) }
    : { ...baseline, query:section(draft.queryRows,"query"), headers:section(draft.headerRows,"headers"), cookies:section(draft.cookieRows,"cookies"), body:section(draft.bodyRows,"body") };
  beginSave(feedback);
  try {
    const confirmed = await props.envs.saveGlobals(locator, payload);
    draft.latestGlobals = confirmed;
    draft.globals = variables ? { ...draft.globals, variables: confirmed.variables } : { ...draft.globals, query: confirmed.query, headers: confirmed.headers,cookies:confirmed.cookies,body:confirmed.body };
    feedback.saved = true;
  } catch (error) {
    feedback.error = { step: "globals", message: errorMessage(error) };
    if (error instanceof LocalWorkspaceError) feedback.failure = error.failure;
  } finally {
    feedback.pending = false;
  }
}

async function saveEnvironmentDraft(root: string, locator: EnvironmentLocator, draft: EnvironmentDraft) {
  const feedback = draft.feedback;
  if (feedback.pending || !contextIsCurrent(root, locator)) return;
  const variables = variablePayload(draft.rows);
  const baseUrls = baseUrlPayload(draft.baseUrls);
  const retryBaseUrls = draft.pendingBaseUrls && sameRecord(variables, normalizedVariables(draft.confirmedVariables));
  beginSave(feedback);
  let step: FailureStep = "variables";
  try {
    if (!retryBaseUrls) {
      draft.confirmedVariables = await props.envs.saveVars(locator, variables);
      draft.pendingBaseUrls = true;
    }
    if (!contextIsCurrent(root, locator) || diskPending.value) {
      feedback.error = { step: "interrupted", message: "" };
      return;
    }
    step = "baseUrls";
    draft.confirmedBaseUrls = await props.envs.saveBaseUrls(locator, baseUrls);
    draft.pendingBaseUrls = false;
    feedback.saved = true;
  } catch (error) {
    feedback.error = { step, message: errorMessage(error) };
    if (error instanceof LocalWorkspaceError) feedback.failure = error.failure;
  } finally {
    feedback.pending = false;
  }
}

function saveCurrentPane() {
  const root = props.workspace.root;
  const locator = props.projectLocator ? { ...props.projectLocator } : null;
  const draft = scope.value;
  if (saveDisabled.value || !locator || !draft) return;
  if (pane.value === "gvars" || pane.value === "gparams") {
    void saveGlobalDraft(root, locator, draft, pane.value === "gvars");
  } else if (currentEnvironment.value && environmentDraft.value) {
    void saveEnvironmentDraft(root, { ...currentEnvironment.value.locator }, environmentDraft.value);
  }
}

const modal = ref<{ mode: "new" | "derive"; name: string; parentId: string | undefined; root: string; locator: ProjectLocator } | null>(null);
const createItems = computed(() => [
  { key: "new", label: t("env.newEnvironment"), testId: "env-new" },
  {
    key: "derive",
    label: environmentList.value.length ? t("env.derive") : t("env.deriveNeedsParent"),
    testId: "env-derive",
    disabled: !environmentList.value.length,
  },
]);

function closeCreateModal() {
  modal.value = null;
  void nextTick(() => nav.value?.querySelector<HTMLButtonElement>('[data-testid="env-create-menu"]')?.focus({ preventScroll: true }));
}

function openModal(mode: string) {
  if (!props.projectLocator || !contextIsCurrent(props.workspace.root, props.projectLocator) || environmentReadOnly.value) return;
  if (mode !== "new" && mode !== "derive") return;
  if (mode === "derive" && !environmentList.value.length) return;
  modal.value = {
    mode,
    name: "",
    parentId: mode === "derive" ? environmentList.value[0]?.id : undefined,
    root: props.workspace.root,
    locator: { ...props.projectLocator },
  };
}

async function confirmModal() {
  const target = modal.value;
  if (!target || environmentReadOnly.value || !contextIsCurrent(target.root, target.locator)) return;
  const name = target.name.trim();
  if (!name) return;
  const parent = target.mode === "derive" ? environmentList.value.find((env) => env.id === target.parentId) : undefined;
  if (target.mode === "derive" && !parent) return;
  closeCreateModal();
  try {
    const env = await props.envs.create({ locator: target.locator, name, extends: parent?.name });
    const created = environmentList.value.find(item => item.id === env.id);
    if (created && contextIsCurrent(target.root, target.locator)) selectEnvironment(created);
  } catch (error) {
    if (contextIsCurrent(target.root, target.locator)) props.reportError(error);
  }
}

const deleteTarget = ref<{ root: string; locator: EnvironmentLocator; name: string } | null>(null);
const nav = ref<HTMLElement>();
let deleteTrigger: HTMLElement | undefined;

function openDelete(env: EnvItem) {
  if (!contextIsCurrent(props.workspace.root, env.locator)
    || environmentReadOnly.value || scope.value?.environments.get(env.id)?.feedback.pending) return;
  deleteTrigger = nav.value?.querySelector<HTMLElement>(`[data-environment-menu="${env.id}"]`) ?? undefined;
  deleteTarget.value = { root: props.workspace.root, locator: { ...env.locator }, name: env.name };
}

function restoreDeleteFocus() {
  const trigger = deleteTrigger;
  deleteTrigger = undefined;
  void nextTick(() => {
    const target = trigger?.isConnected ? trigger : nav.value?.querySelector<HTMLElement>("[aria-current='page']");
    target?.focus({ preventScroll: true });
  });
}

function cancelDelete() {
  deleteTarget.value = null;
  restoreDeleteFocus();
}

async function onDeleteConfirm() {
  const target = deleteTarget.value;
  deleteTarget.value = null;
  if (!target || environmentReadOnly.value || !contextIsCurrent(target.root, target.locator)
    || !environmentList.value.some((env) => env.id === target.locator.environmentId)
    || scope.value?.environments.get(target.locator.environmentId)?.feedback.pending) {
    restoreDeleteFocus();
    return;
  }
  try {
    await props.envs.remove(target.locator, async () => true, () => contextIsCurrent(target.root, target.locator));
    if (contextIsCurrent(target.root, target.locator) && pane.value === target.locator.environmentId) pane.value = "gvars";
  } catch (error) {
    if (contextIsCurrent(target.root, target.locator)) props.reportError(error);
  } finally {
    if (contextIsCurrent(target.root, target.locator)) restoreDeleteFocus();
  }
}

const okButtonProps = computed(() => ({ "data-testid": "env-modal-confirm", disabled: environmentReadOnly.value }));
const cancelButtonProps: Record<string, unknown> = { "data-testid": "env-modal-cancel" };
function rowActions(env: EnvItem) {
  const pending = scope.value?.environments.get(env.id)?.feedback.pending;
  return [{ key: "delete", label: t(pending ? "env.deleteAfterSave" : "tree.delete"), testId: "env-delete", disabled: pending, danger: true }];
}
</script>

<template>
  <section class="env-panel" data-testid="env-panel">
    <EmptyState v-if="!projectLocator" :text="t('env.empty')" />
    <div v-else class="layout">
      <aside ref="nav" class="side" :aria-label="t('env.navigation')">
        <section class="side-group">
          <h2 class="side-title">{{ t("env.globalSection") }}</h2>
          <button type="button" class="side-item tab-item" :class="{ active: pane === 'gvars' }" :aria-current="pane === 'gvars' ? 'page' : undefined"
            data-testid="env-tab-globals-vars" @click="selectGlobalPane('gvars')">
            {{ t("env.globalVars") }}
          </button>
          <button type="button" class="side-item tab-item" :class="{ active: pane === 'gparams' }" :aria-current="pane === 'gparams' ? 'page' : undefined"
            data-testid="env-tab-globals-params" @click="selectGlobalPane('gparams')">
            {{ t("env.globalParams") }}
          </button>
        </section>
        <section class="side-group">
          <div class="side-head">
            <h2 class="side-title">{{ t("env.envSection") }}</h2>
            <ActionMenu test-id="env-create-menu" :label="t('env.createActions')" :items="createItems"
              :disabled="environmentReadOnly || !contextReady" @select="openModal">
              <PlusOutlined />
            </ActionMenu>
          </div>
          <div v-if="contextReady && !environmentList.length" class="side-empty">
            <InboxOutlined class="side-empty-icon" />
            <p>{{ t("env.noEnvironments") }}</p>
            <button type="button" class="side-empty-action" :disabled="environmentReadOnly || !contextReady"
              data-testid="env-empty-create" @click="openModal('new')">{{ t("env.newEnvironment") }}</button>
          </div>
          <div v-for="env in environmentList" :key="env.id" class="environment-row" :class="{ active: pane === env.id }">
            <a-tooltip :title="clipped===env.id?env.name:undefined" :trigger="['hover', 'focus']" placement="top">
              <button type="button" class="side-item env-item" :aria-current="pane === env.id ? 'page' : undefined"
                :data-testid="`env-item-${env.id}`" @mouseenter="checkClip($event,env.id)" @focus="checkClip($event,env.id)" @click="selectEnvironment(env)">{{ env.name }}</button>
            </a-tooltip>
            <small v-if="activeEnvironment?.value===env.id" class="current-environment">{{t("quality.activeEnv")}}</small>
            <ActionMenu class="environment-menu" :test-id="`env-more-${env.id}`" :data-environment-menu="env.id"
              :label="t('env.rowActions', { name: env.name })" :items="rowActions(env)" :disabled="environmentReadOnly"
              @select="openDelete(env)">
              <EllipsisOutlined />
            </ActionMenu>
          </div>
        </section>
      </aside>

      <div ref="detail" class="detail">
        <p v-if="loadError" class="failure" role="alert">{{ t("env.loadFailed", { error: loadError }) }}</p>
        <p v-else-if="!scope || !activeDraft" role="status">{{ t("env.loading") }}</p>
        <template v-else>
          <header class="pane-head">
            <p v-if="projectName" class="pane-context">{{ projectName }} / {{ t("nav.envs") }}</p>
            <div class="pane-summary">
              <h1 class="pane-title">{{ activeDraft.title }}</h1>
              <div class="pane-actions">
                <RevisionLink v-if="currentEnvironment" kind="environment" :asset-id="currentEnvironment.id" />
                <button v-if="currentEnvironment && activeEnvironment && activeEnvironment.value!==pane" data-testid="env-use" :disabled="!activeEnvironment.options.some(o=>o.key===pane)" @click="activeEnvironment.select(pane)">{{t('quality.useEnv')}}</button>
                <span
                  role="status" class="save-status"
                  :class="{ dirty: activeDraft.dirty, saved: activeDraft.feedback.saved && !activeDraft.dirty && !saveDisabled }"
                  :data-testid="activeDraft.feedback.saved && !activeDraft.dirty && !saveDisabled ? activeDraft.savedId : 'env-save-status'"
                >{{ statusText }}</span>
                <a-button size="small" type="primary" :data-testid="activeDraft.testId" :disabled="saveDisabled" @click="saveCurrentPane">
                  {{ activeDraft.saveLabel }}
                </a-button>
              </div>
            </div>
            <p v-if="failureText" class="failure" role="alert" data-testid="env-save-error">{{ failureText }}</p>
            <a-button v-if="activeDraft?.feedback.failure && refreshDisk && isRefreshableFailure(activeDraft.feedback.failure)"
              size="small" :disabled="diskPending" data-testid="env-refresh-disk" @click="refreshDisk">{{ t("diskRefresh.action") }}</a-button>
            <div v-if="moduleUrlConflict && activeDraft?.feedback.conflict === moduleUrlConflict" class="failure" role="alert" data-testid="env-disk-conflict">
              <span>{{ locale === 'zh-CN'
                ? '模块「' + moduleUrlConflict.moduleUrlName + '」已保存新地址，当前输入已保留。'
                : 'A new URL was saved for ' + moduleUrlConflict.moduleUrlName + '. Your input is retained.' }}</span>
              <a-button size="small" data-testid="env-reload-module-url" :disabled="activeDraft.feedback.pending" @click="moduleUrlReview = moduleUrlConflict">
                {{ locale === 'zh-CN' ? '载入已保存地址' : 'Load saved URL' }}
              </a-button>
            </div>
            <div v-else-if="activeDraft?.feedback.conflict" class="failure" role="alert" data-testid="env-disk-conflict">
              <span>{{ t(`diskRefresh.draft.${activeDraft.feedback.conflict.reason}`, { name: activeDraft.feedback.conflict.name }) }}</span>
              <a-button v-if="activeDraft.feedback.conflict.restore && resolveDiskConflict" size="small"
                @click="resolveEnvironmentConflict(activeDraft.feedback.conflict, $event)">{{ t(activeDraft.feedback.conflict.reason === "deleted" ? "diskRefresh.discardRemoved" : "diskRefresh.restore") }}</a-button>
            </div>
          </header>

          <div class="env-filter"><a-input type="search" allow-clear v-model:value="filter" :placeholder="t('quality.filterEnv')" :aria-label="t('quality.filterEnv')" data-testid="env-filter" /></div>
          <div v-if="pane === 'gparams'" data-testid="env-pane-globals-params" class="pane-body">
            <section v-for="section in [{ id: 'query', label: t('env.queryParams'), rows: scope.queryRows },
              { id: 'header', label: t('env.headerParams'), rows: scope.headerRows },
              {id:'cookie',label:'Cookie',rows:scope.cookieRows},{id:'body',label:t('quality.form'),rows:scope.bodyRows}]" :key="section.id" class="table-section">
              <div class="section-head">
                <h2 :id="`env-${section.id}-title`">{{ section.label }}</h2>
                <span class="section-count">{{ section.rows.filter(r=>r.enabled && r.key.trim()).length }} / {{ section.rows.length }}</span>
                <small>{{ t("quality.priority."+section.id) }}</small>
              </div>
              <div v-if="section.rows.length" class="table-scroll" role="region" :aria-labelledby="`env-${section.id}-title`" tabindex="0">
                <table class="config-table" :data-testid="`env-global-${section.id}-table`">
                  <thead>
                    <tr><th scope="col" class="enabled-cell">{{ t("env.enabled") }}</th><th scope="col" class="name-cell">{{ t("env.paramName") }}</th>
                      <th scope="col" class="value-cell">{{ t("env.varValue") }}</th><th scope="col" class="note-cell">{{ t("testing.description") }}</th>
                      <th scope="col" class="action-cell"><span class="visually-hidden">{{ t("env.actions") }}</span></th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="(row, index) in section.rows" v-show="!row.key || matchFilter(row.key,section.label)" :key="row.id" :data-row-id="row.id">
                      <td class="enabled-cell">
                        <a-checkbox v-model:checked="row.enabled" :aria-label="t('env.enabled')" :disabled="environmentReadOnly" :data-testid="`env-global-${section.id}-enabled`" />
                      </td>
                      <td class="key-cell">
                        <a-input v-model:value="row.key" :disabled="environmentReadOnly" :aria-label="t('env.paramName')"
                          :data-testid="`env-global-${section.id}-key`" :placeholder="t('env.paramName')" />
                      </td>
                      <td class="value-cell">
                        <div class="value-box">
                          <a-input v-model:value="row.value" :disabled="environmentReadOnly" :aria-label="t('env.varValue')"
                            :type="secretInputType(row)" :data-testid="`env-global-${section.id}-value`" :placeholder="t('env.varValue')" />
                          <button v-if="section.id!=='cookie' && row.key.trim() && !SECRET_KEY_PATTERN.test(row.key)" type="button" class="mask-key" @click="markSecret(row)" :aria-pressed="isSecretRow(row)" :title="t('quality.mask')" :aria-label="t('quality.mask')">•••</button>
                          <button v-if="isSecretRow(row)" type="button" class="secret-toggle"
                            :aria-label="revealedSecrets[row.id] ? t('env.concealSecret') : t('env.revealSecret')"
                            :title="revealedSecrets[row.id] ? t('env.concealSecret') : t('env.revealSecret')"
                            :data-testid="`env-global-${section.id}-secret-toggle`" @click="toggleSecret(row.id)">
                            <EyeInvisibleOutlined v-if="revealedSecrets[row.id]" /><EyeOutlined v-else />
                          </button>
                        </div>
                      </td>
                      <td class="note-cell">
                        <span v-if="!row.key.trim()" class="note-warn">{{ t("env.blankKeyHint") }}</span>
                        <span v-else-if="row.enabled" class="note">{{ t("desktopPresentation.enabled") }}</span>
                        <span v-else class="note-muted">{{ t("desktopPresentation.disabled") }}</span>
                      </td>
                      <td class="action-cell">
                        <a-button type="text" size="small" danger :disabled="environmentReadOnly" :data-testid="`env-global-${section.id}-delete`"
                          :aria-label="t('tree.delete')" :title="t('tree.delete')" @click="section.rows.splice(index, 1)"><DeleteOutlined /></a-button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="table-empty-state">
                <InboxOutlined class="empty-icon" />
                <p>{{ t("env.noParams") }}</p>
              </div>
              <button type="button" class="row-add" :disabled="environmentReadOnly" :data-testid="`env-global-${section.id}-add`"
                @click="addParameter(section.rows)">
                <PlusOutlined /> {{ t("env.addRow") }}
              </button>
            </section>
          </div>

          <div v-else class="pane-body" :data-testid="pane === 'gvars' ? 'env-pane-globals-vars' : 'env-pane-env'">
            <section v-if="canPreview && pane==='gvars' && privateApi && projectLocator" class="table-section">
              <button type="button" class="side-item tab-item" data-testid="env-private" :aria-expanded="privateOpen"
                @click="privateOpen=!privateOpen; privateId=privateInput=''">{{privateOpen?'▾':'▸'}} {{t("quality.private")}}</button>
              <div v-if="privateOpen" class="private-panel">
                <small>{{t(privateIds?"quality.privateOnline":"quality.privateLocal")}}</small>
                <form class="private-search" @submit.prevent="privateId=privateInput.trim()">
                  <select v-if="privateIds" v-model="privateInput" :disabled="!privateIds.length" data-testid="env-private-id" :aria-label="t('quality.privateId')" @change="privateId=''">
                    <option value="">{{t('quality.privateId')}}</option><option v-for="id in privateIds" :key="id" :value="id">{{id}}</option>
                  </select>
                  <a-input v-else v-model:value="privateInput" @input="privateId=''" data-testid="env-private-id" :aria-label="t('quality.privateId')" :placeholder="t('quality.privateId')" />
                  <a-button html-type="submit" :disabled="!privateAllowed" data-testid="env-private-open">{{t('quality.manageSecret')}}</a-button>
                </form>
                <CredentialEditor v-if="privateId && privateAllowed && privateId===privateInput.trim()" :key="privateId" :api="privateApi"
                  :locator="projectLocator" :context-key="projectKey" :local-reference="{id:privateId,policy:'test-auto'}" :read-only="environmentReadOnly"/>
              </div>
            </section>
            <details v-if="canPreview" class="table-section resolved" data-testid="env-effective">
              <summary>{{t("quality.effective")}} · {{effective.rows.length}}</summary>
              <p v-if="effective.invalid" role="alert">{{t("quality.badParent")}}</p>
              <table v-else class="config-table"><thead><tr><th>{{t("env.varName")}}</th><th>{{t("env.varValue")}}</th><th>{{t("quality.source")}}</th><th>{{t("env.globalVars")}}</th></tr></thead>
                <tbody><tr v-for="(item,index) in effective.rows" :key="index">
                <td>{{item.key}}</td><td>{{item.hidden?'••••':item.value}} <small v-if="!item.hidden && item.missing.length" class="failure">{{t("quality.unresolved")}} {{item.missing.join(", ")}}</small></td>
                <td>{{item.source}}</td><td>{{item.global===undefined?'—':item.hidden?'••••':item.global}}</td></tr></tbody></table>
            </details>
            <section v-if="environmentDraft" class="table-section">
              <div class="section-head"><h2 id="env-module-urls-title">{{ t("env.baseUrls") }}</h2></div>
              <div v-if="collections.length" class="table-scroll" role="region" aria-labelledby="env-module-urls-title" tabindex="0">
                <table class="config-table baseurl-table" data-testid="env-baseurls-table">
                  <thead><tr><th scope="col" class="name-cell">{{ t("env.module") }}</th><th scope="col">{{ t("env.baseUrl") }}</th></tr></thead>
                  <tbody>
                    <tr v-for="item in collections" v-show="matchFilter(item.name)" :key="item.id">
                      <th scope="row">
                        <a-tooltip :title="item.name" :trigger="['hover', 'focus']">
                          <span class="module-name" tabindex="0">{{ item.name }}</span>
                        </a-tooltip>
                      </th>
                      <td>
                        <a-input v-model:value="environmentDraft.baseUrls[item.id]" data-testid="env-baseurl-input"
                          :data-collection-id="item.id" :aria-label="t('env.moduleBaseUrl', { name: item.name })"
                          :placeholder="t('env.baseUrlPlaceholder')" :disabled="environmentReadOnly" />
                        <small>{{ moduleUrlSource(item.id) }}</small>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="table-empty-state">
                <InboxOutlined class="empty-icon" />
                <p>{{ t("env.noCollections") }}</p>
              </div>
            </section>
            <section class="table-section">
              <div class="section-head" v-if="environmentDraft || variableRows.length">
                <h2 id="env-variable-title">{{ t(environmentDraft ? "env.envVars" : "env.globalVars") }}</h2>
                <span class="section-count">{{ variableRows.length }}</span>
              </div>
              <div v-if="privateTarget && privateKey" class="private-row" data-testid="private-editor" @keydown.esc.stop="!privateBusy && closePrivate()">
                <strong>{{privateKey}}</strong>
                <input v-model="privateValue" data-testid="variable-private-value" type="password" autocomplete="new-password" :disabled="privateBusy" :placeholder="t('quality.localValue')" :aria-label="t('quality.localValue')"/>
                <a-button size="small" type="primary" data-testid="variable-private-save" :disabled="privateBusy||!privateValue.trim()||!savedKeys.includes(privateKey)" @click="updatePrivate('set')">{{t('common.save')}}</a-button>
                <a-button v-if="privateNames.includes(privateKey)" size="small" data-testid="variable-private-clear" :disabled="privateBusy" @click="updatePrivate('remove')">{{t('quality.clearLocal')}}</a-button>
                <a-button size="small" data-testid="variable-private-cancel" :disabled="privateBusy" @click="closePrivate">{{t('common.cancel')}}</a-button>
                <small>{{t('quality.sessionPrivate')}}</small>
              </div>
              <span v-if="privateError" role="alert">{{t('quality.privateInvalid')}}</span>
              <div v-if="privateNames.length" class="private-row" data-testid="private-active">
                <span>{{t('quality.localEnabled')}}</span>
                <button v-for="name in privateNames" :key="name" :disabled="privateBusy || environmentReadOnly" @click="editPrivate(name)">{{name}}</button>
                <small>{{t('quality.sessionPrivate')}}</small>
              </div>
              <div v-if="variableRows.length" class="table-scroll" role="region" aria-labelledby="env-variable-title" tabindex="0">
                <table class="config-table variable-table" :data-testid="`${variableTestPrefix}-table`">
                  <thead><tr><th scope="col" class="name-cell">{{ t("env.varName") }}</th><th scope="col" class="value-cell">{{ t("env.varValue") }}</th>
                    <th scope="col" class="note-cell">{{ t("testing.description") }}</th>
                    <th scope="col" class="action-cell"><span class="visually-hidden">{{ t("env.actions") }}</span></th></tr></thead>
                  <tbody>
                    <tr v-for="(row, index) in variableRows" v-show="!row.key || matchFilter(row.key) || duplicates.has(index)" :key="row.id" :data-row-id="row.id">
                      <td class="key-cell">
                        <a-input v-model:value="row.key" :aria-label="t('env.varName')" :disabled="environmentReadOnly"
                          :data-testid="`${variableTestPrefix}-key`" :placeholder="t('env.varName')" :aria-invalid="duplicates.has(index)" />
                        <div v-if="duplicates.has(index)" class="duplicate-key" role="alert">
                          <button type="button" @click="focusDuplicate(index)">{{ t('quality.duplicate',{row:duplicates.get(index)!+1}) }}</button>
                          <button type="button" :disabled="environmentReadOnly" @click="keepVariable(index)">{{ t('quality.keep') }}</button>
                        </div>
                      </td>
                      <td class="value-cell">
                        <div class="value-box">
                          <a-input v-model:value="row.value" :aria-label="t('env.varValue')" :disabled="environmentReadOnly"
                            :type="secretInputType(row)" :data-testid="`${variableTestPrefix}-value`" :placeholder="t('env.varValue')" />
                          <button v-if="row.key.trim() && !SECRET_KEY_PATTERN.test(row.key)" type="button" class="mask-key" @click="markSecret(row)" :aria-pressed="isSecretRow(row)" :title="t('quality.mask')" :aria-label="t('quality.mask')">•••</button>
                          <button v-if="isSecretRow(row)" type="button" class="secret-toggle"
                            :aria-label="revealedSecrets[row.id] ? t('env.concealSecret') : t('env.revealSecret')"
                            :title="revealedSecrets[row.id] ? t('env.concealSecret') : t('env.revealSecret')"
                            :data-testid="`${variableTestPrefix}-secret-toggle`" @click="toggleSecret(row.id)">
                            <EyeInvisibleOutlined v-if="revealedSecrets[row.id]" /><EyeOutlined v-else />
                          </button>
                        </div>
                      </td>
                      <td class="note-cell">
                        <span v-if="!row.key.trim()" class="note-warn">{{ t("env.blankKeyHint") }}</span>
                        <a-button v-else-if="privateTarget && savedKeys.includes(row.key.trim()) && !duplicates.has(index)" type="link" size="small" :disabled="privateBusy || environmentReadOnly" data-testid="variable-private-open" @click="editPrivate(row.key.trim())">{{ t(privateNames.includes(row.key.trim())?'quality.localEnabled':'quality.localValue') }}</a-button>
                        <span v-else-if="isSecretRow(row)" class="secret-badge">{{ t("testing.sensitive") }}</span>
                        <span v-else class="note-muted">—</span>
                      </td>
                      <td class="action-cell">
                        <a-button type="text" size="small" danger :disabled="environmentReadOnly" :data-testid="`${variableTestPrefix}-delete`"
                          :aria-label="t('tree.delete')" :title="t('tree.delete')" @click="variableRows.splice(index, 1)"><DeleteOutlined /></a-button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="table-empty-state">
                <InboxOutlined class="empty-icon" />
                <p>{{ t(environmentDraft ? "env.noVariables" : "env.noGlobalVariables") }}</p>
              </div>
              <button type="button" class="row-add" :disabled="environmentReadOnly" :data-testid="`${variableTestPrefix}-add`"
                @click="addVariable(variableRows)">
                <PlusOutlined /> {{ t("env.addRow") }}
              </button>
            </section>
          </div>
        </template>
      </div>
    </div>
    <a-modal
      v-if="modal" :open="true" :title="t(modal.mode === 'derive' ? 'env.derive' : 'env.newEnvironment')"
      :ok-text="t('common.confirm')" :cancel-text="t('common.cancel')" :ok-button-props="okButtonProps"
      :cancel-button-props="cancelButtonProps" :width="420" data-testid="env-modal"
      @ok="confirmModal" @cancel="closeCreateModal"
    >
      <a-input v-model:value="modal.name" data-testid="env-name-input" :placeholder="t('env.namePlaceholder')" :disabled="environmentReadOnly" />
      <a-select v-if="modal.mode === 'derive'" v-model:value="modal.parentId" class="parent-select"
        :options="environmentList.map((env) => ({ label: env.name, value: env.id }))"
        :placeholder="t('env.parent')" data-testid="env-parent-select" :disabled="environmentReadOnly" />
    </a-modal>
    <ConfirmDialog :open="!!moduleUrlReview" danger :title="locale === 'zh-CN' ? '载入已保存地址' : 'Load saved URL'"
      :confirm-text="t('common.reloadDiscard')" @confirm="reloadModuleUrl" @cancel="moduleUrlReview = undefined">
      {{ locale === 'zh-CN'
        ? '放弃当前环境下模块「' + moduleUrlReview?.moduleUrlName + '」的地址草稿？其他修改会保留。'
        : 'Discard the draft URL for ' + moduleUrlReview?.moduleUrlName + ' in this environment? Other edits will be kept.' }}
    </ConfirmDialog>
    <ConfirmDialog :open="deleteTarget !== null"
      danger :confirm-text="t('common.delete')" :title="t('env.deleteConfirm', { name: deleteTarget?.name ?? '' })"
      @confirm="onDeleteConfirm" @cancel="cancelDelete" />
  </section>
</template>

<style scoped>
.env-panel {
  padding: 12px;
  min-width: 0;
  height: 100%;
  box-sizing: border-box;
  font-size: var(--font-size-md);
  background: var(--workbench-background);
  container-type: inline-size;
}
.layout { display: flex; gap: 12px; height: 100%; min-height: 0; }
.side, .detail {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  overflow: auto;
}
.side {
  box-sizing: border-box;
  flex: 0 0 216px;
  padding: 10px 8px 12px;
}
.side-group + .side-group { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--divider); }
.side-title {
  margin: 0 0 6px;
  padding: 0 6px;
  font-size: var(--font-size-xs);
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: .02em;
}
.side-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; padding-inline: 6px; }
.side-head .side-title { margin: 0; }
.side-item {
  position: relative;
  display: block;
  width: 100%;
  min-width: 0;
  min-height: 30px;
  padding: 4px 8px 4px 14px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: var(--font-size-md);
  text-align: start;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.side-item:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.tab-item:hover { background: var(--hover); }
.tab-item.active {
  background: var(--accent-weak);
  color: var(--accent);
  font-weight: 600;
}
.tab-item.active::before,
.environment-row.active::before {
  content: "";
  position: absolute;
  left: 4px;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 16px;
  border-radius: 0 2px 2px 0;
  background: var(--accent);
}
.environment-row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  border-radius: var(--radius-sm);
}
.environment-row:hover { background: var(--hover); }
.environment-row.active { background: var(--accent-weak); }
.environment-row.active .env-item { color: var(--accent); font-weight: 600; }
.env-item { flex: 1; }
.environment-menu { opacity: 0; pointer-events: none; }
.environment-row:hover .environment-menu, .environment-row:focus-within .environment-menu,
.environment-menu[aria-expanded="true"] { opacity: 1; pointer-events: auto; }
@media (hover: none) { .environment-menu { opacity: 1; pointer-events: auto; } }
.side-empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  margin: 4px 2px 0;
  padding: 12px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}
.side-empty p { margin: 0; }
.side-empty-icon { font-size: 18px; color: var(--text-subtle); }
.side-empty-action {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 3px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  color: var(--accent);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: 500;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std);
}
.side-empty-action:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); }
.side-empty-action:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.side-empty-action:disabled { opacity: .5; cursor: not-allowed; }

.detail {
  flex: 1;
  min-height: 0;
  padding: 0 20px 20px;
}
.pane-head {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 14px 0 12px;
  border-bottom: 1px solid var(--divider);
  background: var(--bg);
}
.pane-context { margin: 0 0 4px; color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.pane-summary, .pane-actions, .section-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pane-summary { justify-content: space-between; }
.pane-title { margin: 0; font-size: var(--font-size-xl); font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
.pane-actions { margin-inline-start: auto; }
.save-status {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  white-space: nowrap;
}
.save-status.dirty { background: var(--warn-weak); color: var(--warn); }
.save-status.dirty::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}
.save-status.saved { background: var(--pass-weak); color: var(--pass); }
.failure { margin: 8px 0 0; color: var(--fail); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.pane-body { display: flex; flex-direction: column; gap: 20px; padding-top: 16px; }
.table-section { display: flex; flex-direction: column; }
.section-head { margin-bottom: 8px; }
.section-head h2 { margin: 0; font-weight: 600; font-size: var(--font-size-lg); }
.section-count { color: var(--text-muted); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; }
.table-scroll {
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--bg);
}
.table-scroll:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.config-table { width: 100%; min-width: 520px; table-layout: fixed; border-collapse: collapse; }
.config-table th, .config-table td { padding: 4px 10px; text-align: start; vertical-align: middle; }
.config-table thead th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--workbench-form-table-head);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  white-space: nowrap;
  border-bottom: 1px solid var(--border);
}
.config-table tbody tr + tr { border-top: 1px solid var(--divider); }
.config-table tbody tr:hover { background: var(--hover); }
.config-table tbody th { font-weight: 400; }
.config-table .name-cell { width: 28%; }
.config-table .enabled-cell { width: 56px; text-align: center; }
.config-table .value-cell { width: 30%; }
.config-table .note-cell { width: 22%; }
.config-table .action-cell { width: 44px; text-align: center; padding-inline: 4px; }
.variable-table .value-cell { width: auto; }
.variable-table .note-cell { width: 20%; }
.baseurl-table { min-width: 360px; }
.baseurl-table tbody tr { transition: background-color var(--dur-fast) var(--ease-std); }
.baseurl-table tbody tr:focus-within { background: var(--accent-weak); }
.baseurl-table tbody tr:focus-within > :first-child { box-shadow: inset 3px 0 var(--accent); }
.module-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.config-table :deep(.ant-input) { min-width: 0; width: 100%; }
.key-cell :deep(.ant-input), .value-cell :deep(.ant-input) {
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
}
.value-box { display: flex; align-items: center; gap: 4px; }
.value-box :deep(.ant-input), .value-box :deep(.ant-input-affix-wrapper) { flex: 1 1 auto; min-width: 0; }
.secret-toggle {
  flex: none;
  font: inherit;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.secret-toggle:hover { background: var(--hover); color: var(--accent); }
.secret-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.note-cell { color: var(--text-muted); font-size: var(--font-size-sm); }
.note { color: var(--text-muted); }
.note-muted { color: var(--text-subtle); }
.note-warn { color: var(--warn); }
.secret-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: var(--radius-full);
  background: var(--warn-weak);
  color: var(--warn);
  font-size: var(--font-size-xs);
  white-space: nowrap;
}
.table-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 22px 12px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: var(--subtle);
  color: var(--text-muted);
  text-align: center;
}
.table-empty-state p { margin: 0; }
.empty-icon { font-size: 20px; color: var(--text-subtle); }
.row-add {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 30px;
  margin-top: 8px;
  padding: 4px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: var(--font-size-sm);
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std);
}
.row-add:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.row-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.row-add:disabled { opacity: .5; cursor: not-allowed; }
.parent-select { margin-top: 8px; width: 100%; }
.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@container (max-width: 720px) {
  .layout { flex-direction: column; gap: 8px; }
  .side { flex: none; max-height: min(190px, 38vh); }
  .detail { padding-inline: 12px; }
}
@container (max-width: 460px) {
  .pane-actions { margin-inline-start: 0; }
  .config-table { min-width: 420px; }
}
.duplicate-key { display:flex; flex-wrap:wrap; gap:6px; }
.duplicate-key button { color:var(--danger,#bf302e); padding:2px; font-size:12px; border:none; background:none; cursor:pointer }
.key-cell :deep(input[aria-invalid=true]) { border-color:var(--danger,#bf302e) }
.private-panel{display:grid;gap:8px;padding:10px}.private-search{display:flex;gap:8px}.private-search select{min-width:0;flex:1}
 .env-filter{padding:8px 0 0;width:min(380px,100%)}.current-environment{font-size:11px;color:var(--accent);white-space:nowrap}.resolved summary{cursor:pointer;font-weight:600;padding:8px 0}.resolved td{overflow-wrap:anywhere}.mask-key{margin-inline-start:5px;background:transparent;color:var(--text-muted);border:none;cursor:pointer}.mask-key[aria-pressed=true]{color:var(--accent)}
.private-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-block:6px;overflow-wrap:anywhere}
.private-row input{min-width:100px;flex:1;border:1px solid var(--border);border-radius:5px;background:var(--control-bg);color:inherit;padding:5px}
.private-row small{width:100%;color:var(--text-secondary)}
.private-row button:not(.ant-btn){background:var(--accent-weak);color:var(--accent);border:none;border-radius:4px;padding:3px 6px;cursor:pointer}
</style>
