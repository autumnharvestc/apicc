<script setup lang="ts">
import { computed, nextTick, onDeactivated, onMounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { NetworkConfigurationSchema, NetworkProfileSchema, type NetworkConfiguration, type SecretRef } from "@apitern/core/schema";
import type { ApiccApi } from "../../../shared/types.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { NetworkProfilesResult } from "../../../shared/network.js";

const props = defineProps<{
  api: ApiccApi;
  locator: ProjectLocator;
  readOnly: boolean;open?:boolean;
  projectKey?:string;
}>();
const emit=defineEmits<{"network-state":[key:string,dirty:boolean,busy:boolean]}>();
const { t, locale } = useI18n();

const loaded = ref<NetworkProfilesResult>();
const profilesText = ref("[]");
const scopeId = ref("");
const selectionValue = ref("direct");
const selectedProfileId = ref("");
const secretRefId = ref("");
const loading = ref(false);
const saving = ref(false);
const importing = ref(false);
const savingFormSecret = ref(false);
const configurationMessage = ref("");
const secretMessage = ref("");
const formSecretMessage = ref("");
const profileMessage = ref("");

const profileForm = reactive({
  name: "",
  kind: "proxy" as "direct" | "proxy",
  proxyUrl: "http://127.0.0.1:8080",
  username: "",
  passwordRefId: "",
  password: "",
  targetOrigin: "",
  caCertificatePaths: "",
  clientCertificatePaths: "",
  clientPrivateKeyRefId: "",
  clientKeyPassphraseRefId: "",
  clientKeyPassphrase: "",
  targetVerify: true,
});

const defaults={ ...profileForm };
const editing=ref("");
const formDirty=computed(()=>Object.keys(defaults).some(k=>defaults[k as keyof typeof defaults]!==profileForm[k as keyof typeof defaults]));
const remembered=reactive(new Map<string,{kind:string;id:string}>());
const effectiveSelections=computed(()=>{
  const values=new Map(remembered);
  values.set(scopeId.value,{kind:selectionValue.value,id:selectedProfileId.value});
  const baseline=loaded.value?.configuration;
  const known=new Set(loaded.value?.environments.map(env=>env.id));
  const links=new Map(baseline?.environmentSelections.filter(r=>known.has(r.environmentId)).map(e=>[e.environmentId,e.selection]));
  let project=baseline?.projectSelection;
  for(const [key,row] of values){
    const selection=row.kind==="profile"?{kind:"profile" as const,profileId:row.id}:{kind:"direct" as const};
    if(!key)project=selection.kind==="direct"&&!baseline?.projectSelection?undefined:selection;
    else if(!known.has(key)||row.kind==="inherit")links.delete(key);
    else links.set(key,selection);
  }
  return {projectSelection:project,environmentSelections:Array.from(links,([environmentId,selection])=>({environmentId,selection}))};
});
function references(id:string){
  const e=effectiveSelections.value;
  const list=e.environmentSelections.filter(row=>row.selection.kind==="profile" && row.selection.profileId===id).map(row=>loaded.value?.environments.find(env=>env.id===row.environmentId)?.name??row.environmentId);
  if(e.projectSelection?.kind==="profile" && e.projectSelection.profileId===id){
    list.unshift(t("networkSettings.projectDefault"));
    for(const env of loaded.value?.environments??[])if(!e.environmentSelections.some(r=>r.environmentId===env.id))list.push(env.name);
  }
  for (const source of loaded.value?.syncReferences??[])if(source.profileId===id)list.push(t("quality.syncUse",{name:source.name}));
  return list;
}
function clearForm(){Object.assign(profileForm,defaults);editing.value="";profileMessage.value="";formSecretMessage.value="";}
function discard(){
  if(!loaded.value || saving.value)return;
  remembered.clear();profilesText.value=JSON.stringify(loaded.value.configuration.profiles,null,2);
  syncSelection(loaded.value.configuration,scopeId.value);clearForm();configurationMessage.value="";secretRefId.value="";void load();
}
function editProfile(id:string,copy=false){
  const p=profileSummary.value?.find(r=>r.id===id);
  if(!p || props.readOnly)return;
  const first=p.targetTlsBindings[0],tls=first?.tls;
  if((editing.value||formDirty.value) && !window.confirm(t("quality.replaceEdit")))return;
  clearForm();editing.value=id;
  Object.assign(profileForm,{kind:p.kind,name:p.name,...(p.kind==="proxy"?{proxyUrl:p.proxyUrl,username:p.username??"",passwordRefId:p.passwordRef?.id??""}:{}),
    targetOrigin:first?.origin??"",targetVerify:tls?.verify??true,caCertificatePaths:tls?.caCertificatePaths?.join("\n")??"",
    clientCertificatePaths:tls?.clientCertificatePaths?.join("\n")??"",clientPrivateKeyRefId:tls?.clientPrivateKeyRef?.id??"",clientKeyPassphraseRefId:tls?.clientKeyPassphraseRef?.id??""});
  if(copy){
    // Do not carry authentication or disabled verification into a new target.
    const copied={kind:p.kind,...(p.kind==="proxy"?{proxyUrl:p.proxyUrl}:{}),
      targetTlsBindings:p.targetTlsBindings.map(({origin,tls})=>({origin,tls:{verify:true,caCertificatePaths:tls.caCertificatePaths}})),id:"network-"+crypto.randomUUID(),name:p.name+" "+t("quality.copy")};
    profilesText.value=JSON.stringify([...profileSummary.value!,copied],null,2);
    clearForm();configurationMessage.value=t("quality.copySafe");return;
  }
  void nextTick(()=>document.querySelector<HTMLInputElement>('[data-testid="network-profile-name"]')?.focus());
}
function removeProfile(id:string){
  if(props.readOnly || !profileSummary.value || references(id).length || saving.value)return;
  if(editing.value===id)clearForm();
  profilesText.value=JSON.stringify(profileSummary.value.filter(p=>p.id!==id),null,2);
}
function candidate(){
  const base=loaded.value!.configuration;
  const value=NetworkConfigurationSchema.parse({...base,profiles:JSON.parse(profilesText.value),...effectiveSelections.value});
  for(const s of [value.projectSelection,...value.environmentSelections.map(r=>r.selection)])
    if(s?.kind==="profile" && !value.profiles.some(p=>p.id===s.profileId))throw Error(t("quality.invalidNetwork"));
  for(const p of base.profiles)if(!value.profiles.some(other=>other.id===p.id)&&references(p.id).length)throw Error(t("quality.invalidNetwork"));
  return value;
}
const checking=ref(false);
const checkedOk=ref("");
let checkEpoch=0;
async function checkNetwork(){
  if(!loaded.value||checking.value)return;
  const id=++checkEpoch;
  checking.value=true;
  try {
    const value=candidate();
    const selection=value.environmentSelections.find(r=>r.environmentId===scopeId.value)?.selection??value.projectSelection;
    const profile=selection?.kind==="profile"?value.profiles.find(p=>p.id===selection.profileId):undefined;
    const ok=await props.api.networkProfilesCheck({locator:{...props.locator},revision:loaded.value.revision,configuration:value,...(scopeId.value?{environmentId:scopeId.value}:{})});
    if(id!==checkEpoch)return;
    configurationMessage.value=ok?t("quality.networkOk",{name:profile?.name??t("networkSettings.directKind")}):t("quality.preflightFailed");
    checkedOk.value=ok?configurationMessage.value:"";
  }catch{if(id===checkEpoch)configurationMessage.value=t("quality.invalidNetwork");}
  finally{checking.value=false;}
}
const changedScopes=computed(()=>{
  const base=loaded.value?.configuration;if(!base)return [];
  const e=effectiveSelections.value;
  const list=JSON.stringify(base.projectSelection)===JSON.stringify(e.projectSelection)?[]:[t("networkSettings.projectDefault")];
  for(const env of loaded.value?.environments??[]){
    const select=(c:Pick<NetworkConfiguration,"environmentSelections"|"projectSelection">)=>{
      const selection=c.environmentSelections.find(item=>item.environmentId===env.id)?.selection;
      return [selection,selection??c.projectSelection];
    };
    if(JSON.stringify(select(e))!==JSON.stringify(select(base)))list.push(env.name);
  }
  if(base.environmentSelections.some(r=>!loaded.value?.environments.some(env=>env.id===r.environmentId)))list.push(t("quality.orphanScopes"));
  if(profilesText.value!==JSON.stringify(base.profiles,null,2)){
    list.push(t("quality.profiles"));
    for(const p of profileSummary.value??[])if(JSON.stringify(p)!==JSON.stringify(base.profiles.find(item=>item.id===p.id)))list.push(...references(p.id));
  }
  return [...new Set(list)];
});
watch(()=>[props.projectKey,!!changedScopes.value.length||formDirty.value||!!editing.value,saving.value||savingFormSecret.value||importing.value] as const,
  ([key,dirty,busy])=>{if(key)emit("network-state",key,dirty,busy)},{flush:"sync"});
watch(()=>props.open,open=>{
  if(!open)profileForm.password=profileForm.clientKeyPassphrase="";
  else if(!saving.value&&!loading.value)void load(true);
});
onDeactivated(()=>{profileForm.password=profileForm.clientKeyPassphrase="";});
const profiles = computed(() => {
  try {
    const value: unknown = JSON.parse(profilesText.value);
    return Array.isArray(value) ? value.filter((item): item is { id: string; name: string; kind?: string; targetTlsBindings?: unknown[]; proxyTLS?: { verify?: boolean } } =>
      typeof item === "object" && item !== null && typeof (item as { id?: unknown }).id === "string" && typeof (item as { name?: unknown }).name === "string") : [];
  } catch {
    return [];
  }
});

const profileSummary = computed(() => {
  try { const parsed = NetworkProfileSchema.array().safeParse(JSON.parse(profilesText.value)); return parsed.success ? parsed.data : undefined; }
  catch { return undefined; }
});

const verificationWarning = computed(() => {
  try {
    const value = JSON.parse(profilesText.value) as Array<{ proxyTLS?: { verify?: boolean }; targetTlsBindings?: Array<{ tls?: { verify?: boolean } }> }>;
    return value.some((profile) => profile.proxyTLS?.verify === false
      || profile.targetTlsBindings?.some((binding) => binding.tls?.verify === false));
  } catch {
    return false;
  }
});

const secretStatuses = computed(() => loaded.value?.secretStatuses ?? []);

/** 纯展示：状态消息的语义色调（成功 / 警告 / 失败），不改变任何消息内容或时序。 */
const configurationTone = computed(() => {
  if (!configurationMessage.value) return "";
  if (configurationMessage.value === t("networkSettings.configurationSavedStatusRefreshFailed")) return "warn";
  if (configurationMessage.value===checkedOk.value || configurationMessage.value===t("quality.copySafe")) return "ok";
  if (configurationMessage.value === t("networkSettings.configurationLoaded")
    || configurationMessage.value === t("networkSettings.configurationSaved")) return "ok";
  return "error";
});
const profileTone = computed(() => {
  if (!profileMessage.value) return "";
  return [t("networkSettings.profileAdded"),t("quality.updated")].includes(profileMessage.value) ? "ok" : "error";
});
const secretTone = computed(() => {
  if (!secretMessage.value) return "";
  if (secretMessage.value === t("networkSettings.secretSavedStatusRefreshFailed")) return "warn";
  return secretMessage.value === t("networkSettings.secretSaved") ? "ok" : "error";
});
const formSecretTone = computed(() => {
  if (!formSecretMessage.value) return "";
  return formSecretMessage.value === t("networkSettings.secretSaved") ? "ok" : "error";
});

function createSecretRef(id: string): SecretRef {
  return { id: id.trim(), policy: "test-auto" };
}

function pathLines(value: string): string[] {
  return value.split(/\r?\n/).map((path) => path.trim()).filter(Boolean);
}

async function saveFormSecret(refId: string, value: string, field: "password" | "passphrase"): Promise<void> {
  const id = refId.trim();
  if (!id || !value || props.readOnly || savingFormSecret.value) {
    formSecretMessage.value = t("networkSettings.secretNeedsRefAndValue");
    return;
  }
  savingFormSecret.value = true;
  formSecretMessage.value = "";
  try {
    const ref = createSecretRef(id);
    const result = await props.api.credentialPut({ locator: props.locator, ref, value });
    if (!result.ok) {
      formSecretMessage .value = result.error.message;
      return;
    }
    if (field === "password") profileForm.password = "";
    else profileForm.clientKeyPassphrase = "";
    formSecretMessage.value = t("networkSettings.secretSaved");
  } catch {
    formSecretMessage.value = t("networkSettings.secretSaveFailed");
  } finally {
    savingFormSecret.value = false;
  }
}

function addProfileFromForm(): void {
  profileMessage.value = "";
  try {
    const currentProfiles: unknown = JSON.parse(profilesText.value);
    if (!Array.isArray(currentProfiles)) throw new Error(t("networkSettings.profilesMustBeArray"));
    const original=profileSummary.value?.find(p=>p.id===editing.value);
    const previous=original?.targetTlsBindings[0];
    const origin = profileForm.targetOrigin.trim();
    const caCertificatePaths = pathLines(profileForm.caCertificatePaths);
    const clientCertificatePaths = pathLines(profileForm.clientCertificatePaths);
    const clientPrivateKeyRefId = profileForm.clientPrivateKeyRefId.trim();
    const clientKeyPassphraseRefId = profileForm.clientKeyPassphraseRefId.trim();
    const hasTargetTls = Boolean(origin || caCertificatePaths.length || clientCertificatePaths.length || clientPrivateKeyRefId || clientKeyPassphraseRefId);
    if (hasTargetTls && !origin) throw new Error(t("networkSettings.targetOriginRequired"));
    const originChanged=previous&&origin!==previous.origin;
    const proxyChanged=original?.kind==="proxy"&&profileForm.kind==="proxy"&&original.proxyUrl!==profileForm.proxyUrl.trim();
    if((originChanged&&previous.tls.clientPrivateKeyRef&&clientPrivateKeyRefId===previous.tls.clientPrivateKeyRef.id)||
        (proxyChanged&&original?.kind==="proxy"&&((original.passwordRef&&original.passwordRef.id===profileForm.passwordRefId.trim())||original.proxyTLS?.clientPrivateKeyRef))){
      throw Error(t("quality.newCredential"));
    }
    function preserve(id:string,prev?:SecretRef){return prev?.id===id?prev:createSecretRef(id)}
    const sameTls=previous&&!originChanged&&(previous.tls.verify??true)===profileForm.targetVerify&&
      (previous.tls.caCertificatePaths??[]).join("\n")===profileForm.caCertificatePaths&&
      (previous.tls.clientCertificatePaths??[]).join("\n")===profileForm.clientCertificatePaths&&
      (previous.tls.clientPrivateKeyRef?.id??"")===profileForm.clientPrivateKeyRefId&&
      (previous.tls.clientKeyPassphraseRef?.id??"")===profileForm.clientKeyPassphraseRefId;
    const targetTlsBindings = sameTls?[previous]:hasTargetTls ? [{
      origin,
      tls: {
        verify: profileForm.targetVerify,
        ...(caCertificatePaths.length ? { caCertificatePaths } : {}),
        ...(clientCertificatePaths.length ? { clientCertificatePaths } : {}),
        ...(clientPrivateKeyRefId ? { clientPrivateKeyRef: preserve(clientPrivateKeyRefId,previous?.tls.clientPrivateKeyRef) } : {}),
        ...(clientKeyPassphraseRefId ? { clientKeyPassphraseRef: preserve(clientKeyPassphraseRefId,previous?.tls.clientKeyPassphraseRef) } : {}),
      },
    }] : [];
    const randomId = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const baseProfile = {
      id: editing.value || `network-${randomId}`,
      name: profileForm.name.trim(),
      targetTlsBindings,
    };
    const rawProfile = profileForm.kind === "direct"
      ? { ...baseProfile, kind: "direct" }
      : {
        ...baseProfile,
        kind: "proxy",
        proxyUrl: profileForm.proxyUrl.trim(),
        ...(profileForm.username ? { username: profileForm.username } : {}),
        ...(profileForm.passwordRefId.trim() ? { passwordRef: preserve(profileForm.passwordRefId,original?.kind==="proxy"?original.passwordRef:undefined) } : {}),
      };
    if(editing.value && !original)throw Error(t("quality.invalidNetwork"));
    const existing=original?.targetTlsBindings.slice(1)??[];
    const profile=NetworkProfileSchema.parse({...rawProfile,...(original?.kind==="proxy"&&rawProfile.kind==="proxy"&&!proxyChanged?{proxyTLS:original.proxyTLS}:{}),targetTlsBindings:[...targetTlsBindings,...existing]});
    const configuration: NetworkConfiguration = NetworkConfigurationSchema.parse({
      ...(loaded.value?.configuration ?? { formatVersion: 1, environmentSelections: [] }),
      ...effectiveSelections.value,
      profiles: original ? currentProfiles.map(p=>p.id===original.id?profile:p) : [...currentProfiles,profile],
    });
    profilesText.value = JSON.stringify(configuration.profiles, null, 2);
    if(!original){selectedProfileId.value=profile.id;selectionValue.value="profile";}
    clearForm();
    profileMessage.value = t(original?"quality.updated":"networkSettings.profileAdded");
  } catch (error) {
    profileMessage.value = error instanceof Error ? error.message : t("networkSettings.profileCouldNotBeAdded");
  }
}

function usePrivateKeyRefForImport(): void {
  secretRefId.value = profileForm.clientPrivateKeyRefId.trim();
}

function syncSelection(configuration: NetworkConfiguration, targetScope: string): void {
  const selection = targetScope
    ? configuration.environmentSelections.find((entry) => entry.environmentId === targetScope)?.selection
    : configuration.projectSelection;
  if (targetScope && !selection) {
    selectionValue.value = "inherit";
    selectedProfileId.value = "";
  } else if (selection?.kind === "profile") {
    selectionValue.value = "profile";
    selectedProfileId.value = selection.profileId;
  } else {
    selectionValue.value = "direct";
    selectedProfileId.value = "";
  }
}

function isSameLocator(left: ProjectLocator, right: ProjectLocator): boolean {
  return left.workspaceId === right.workspaceId && left.groupId === right.groupId && left.projectId === right.projectId;
}

let epoch=0;
async function load(refresh=false): Promise<void> {
  const ticket=++epoch;
  loading.value = true;
  try {
    const result = await props.api.networkProfilesGet(props.locator);
    if(ticket!==epoch)return;
    if(refresh&&loaded.value&&(changedScopes.value.length||editing.value||formDirty.value)){
      loaded.value={...loaded.value,environments:result.environments,syncReferences:result.syncReferences,secretStatuses:result.secretStatuses};
      if(scopeId.value&&!result.environments.some(e=>e.id===scopeId.value))scopeId.value="";
      if(result.revision!==loaded.value.revision)configurationMessage.value=t("quality.networkChanged");
      return;
    }
    loaded.value = result;
    remembered.clear();
    if(scopeId.value&&!result.environments.some(e=>e.id===scopeId.value))scopeId.value="";
    remembered.clear();
    profilesText.value = JSON.stringify(result.configuration.profiles, null, 2);
    syncSelection(result.configuration, scopeId.value);
    configurationMessage.value = t("networkSettings.configurationLoaded");
  } catch (error) {
    if(ticket===epoch)configurationMessage.value = error instanceof Error ? error.message : t("networkSettings.configurationLoadFailed");
  } finally {
    if(ticket===epoch)loading.value = false;
  }
}

async function saveConfiguration(): Promise<void> {
  if (!loaded.value || props.readOnly || editing.value || formDirty.value || saving.value) return;
  const loadedAtStart = loaded.value;
  const locator = { ...props.locator };
  const isCurrentSave = (revision: string) => isSameLocator(props.locator, locator) && loaded.value?.revision === revision;
  saving.value = true;
  configurationMessage.value = "";
  try {
    const configuration=candidate();
    const result = await props.api.networkProfilesSave({ locator, revision: loadedAtStart.revision, configuration });
    if (!isCurrentSave(loadedAtStart.revision)) return;
    const saved: NetworkProfilesResult = { ...loadedAtStart, revision: result.revision, configuration };
    loaded.value = saved;remembered.clear();profilesText.value=JSON.stringify(saved.configuration.profiles,null,2);
    configurationMessage.value = t("networkSettings.configurationSaved");
    try {
      const refreshed = await props.api.networkProfilesGet(locator);
      if (isCurrentSave(saved.revision)) loaded.value = { ...saved, secretStatuses: refreshed.secretStatuses };
    } catch {
      if (isCurrentSave(saved.revision)) configurationMessage.value = t("networkSettings.configurationSavedStatusRefreshFailed");
    }
  } catch (error) {
    configurationMessage.value = error instanceof Error ? error.message : t("networkSettings.configurationSaveFailed");
  } finally {
    saving.value = false;
  }
}

async function importSecret(): Promise<void> {
  if (!secretRefId.value.trim() || props.readOnly) return;
  const locator = { ...props.locator };
  const isCurrentImport = () => isSameLocator(props.locator, locator);
  importing.value = true;
  secretMessage.value = "";
  try {
    const result = await props.api.networkSecretImport({ locator, ref: { id: secretRefId.value.trim(), policy: "test-auto" }, locale: locale.value === "zh-CN" ? "zh-CN" : "en" });
    if (!isCurrentImport()) return;
    secretMessage.value = result.outcome === "saved"
      ? t("networkSettings.secretSaved")
      : result.outcome === "cancelled" ? t("networkSettings.secretImportCancelled") : result.message;
    if (result.outcome === "saved") {
      try {
        const refreshed = await props.api.networkProfilesGet(locator);
        if (isCurrentImport() && loaded.value) loaded.value = { ...loaded.value, secretStatuses: refreshed.secretStatuses };
      } catch {
        if (isCurrentImport()) secretMessage.value = t("networkSettings.secretSavedStatusRefreshFailed");
      }
    }
  } catch {
    if (isCurrentImport()) secretMessage.value = t("networkSettings.secretImportFailed");
  } finally {
    importing.value = false;
  }
}

watch(scopeId,(value,old)=>{
  if(!loaded.value)return;
  remembered.set(old,{kind:selectionValue.value,id:selectedProfileId.value});
  const entry=remembered.get(value);
  if(entry){selectionValue.value=entry.kind;selectedProfileId.value=entry.id;}
  else syncSelection(loaded.value.configuration,value);
},{flush:"sync"});
watch([profilesText,selectionValue,selectedProfileId,scopeId],()=>{checkEpoch++;if(!saving.value&&!loading.value)configurationMessage.value=""},{flush:"sync"});
watch(() => [props.locator.workspaceId, props.locator.groupId, props.locator.projectId].join("/"), () => {
  loaded.value = undefined;remembered.clear();clearForm();profilesText.value="[]";
  scopeId.value = "";
  void load();
});
onMounted(() => { void load(); });
</script>

<template>
  <section class="network-settings" data-testid="network-settings">
    <header class="ns-head">
      <h3 class="ns-title">{{ t("networkSettings.title") }}</h3>
      <p class="ns-note">{{ t("networkSettings.note") }}</p>
    </header>

    <fieldset class="network-fields" :disabled="saving || loading || readOnly || !loaded">
    <section class="ns-card">
      <div class="ns-grid">
        <label class="ns-field">
          <span class="ns-label">{{ t("networkSettings.applyTo") }}</span>
          <select v-model="scopeId" data-testid="network-scope">
            <option value="">{{ t("networkSettings.projectDefault") }}</option>
            <option v-for="environment in loaded?.environments ?? []" :key="environment.id" :value="environment.id">{{ t("networkSettings.environmentOption", { name: environment.name }) }}</option>
          </select>
        </label>
        <label class="ns-field">
          <span class="ns-label">{{ t("networkSettings.selection") }}</span>
          <select v-model="selectionValue" data-testid="network-selection">
            <option v-if="scopeId" value="inherit">{{ t("networkSettings.inherit") }}</option>
            <option value="direct">{{ t("networkSettings.direct") }}</option>
            <option value="profile">{{ t("networkSettings.useProfile") }}</option>
          </select>
        </label>
        <label v-if="selectionValue === 'profile'" class="ns-field">
          <span class="ns-label">{{ t("networkSettings.profile") }}</span>
          <select v-model="selectedProfileId" data-testid="network-profile-select">
            <option v-for="profile in profiles" :key="profile.id" :value="profile.id">{{ profile.name }} ({{ profile.kind ?? t("networkSettings.profile") }})</option>
          </select>
        </label>
      </div>
    </section>

    <section class="ns-card">
      <h4 class="ns-card-title">{{ t('desktopPresentation.draftSummary') }}</h4>
      <div v-if="profileSummary" class="profile-summary" data-testid="network-profile-summary">
        <p v-if="!profileSummary.length" class="ns-empty">{{ t('desktopPresentation.empty') }}</p>
        <article v-for="profile in profileSummary" :key="profile.id" class="profile-card">
          <header class="profile-head">
            <span class="ns-badge" :class="profile.kind === 'direct' ? 'tone-neutral' : 'tone-accent'">{{ t(profile.kind === 'direct' ? 'networkSettings.directKind' : 'networkSettings.proxyKind') }}</span>
            <h5 class="profile-name">{{ profile.name }}</h5>
            <code class="profile-id">{{ profile.id }}</code>
          </header>
          <div class="ns-foot">
            <button class="ns-btn" data-testid="network-edit" @click="editProfile(profile.id)">{{t("quality.edit")}}</button>
            <button class="ns-btn" data-testid="network-copy" @click="editProfile(profile.id,true)">{{t("quality.copy")}}</button>
            <button class="ns-btn" data-testid="network-delete" :disabled="!!references(profile.id).length" @click="removeProfile(profile.id)">{{t("tree.delete")}}</button>
            <small>{{references(profile.id).join(" · ")}}</small>
          </div>
          <dl v-if="profile.kind === 'proxy'" class="ns-facts">
            <dt>{{ t('networkSettings.proxyUrl') }}</dt><dd class="mono">{{ profile.proxyUrl }}</dd>
            <dt>{{ t('networkSettings.proxyUsername') }}</dt><dd>{{ profile.username || '—' }}</dd>
            <dt>{{ t('networkSettings.proxyPasswordRef') }}</dt><dd class="mono">{{ profile.passwordRef?.id || '—' }}</dd>
            <dt>{{ t('desktopPresentation.proxyTls') }}</dt>
            <dd><span class="ns-badge" :class="profile.proxyTLS?.verify === false ? 'tone-warn' : 'tone-pass'">{{ t(profile.proxyTLS?.verify === false ? 'desktopPresentation.disabled' : 'desktopPresentation.enabled') }}</span></dd>
          </dl>
          <p v-if="!profile.targetTlsBindings.length" class="ns-hint">{{ t('desktopPresentation.defaultTls') }}</p>
          <div v-for="binding in profile.targetTlsBindings" :key="binding.origin" class="tls-binding">
            <div class="tls-head">
              <strong class="tls-origin">{{ t('desktopPresentation.targetTls') }} · {{ binding.origin }}</strong>
              <span class="ns-badge" :class="binding.tls.verify === false ? 'tone-warn' : 'tone-pass'">{{ t('desktopPresentation.tls') }}: {{ t(binding.tls.verify === false ? 'desktopPresentation.disabled' : 'desktopPresentation.enabled') }}</span>
            </div>
            <details><summary>{{ t('desktopPresentation.tlsDetails') }}</summary>
              <dl class="ns-facts">
                <dt>{{ t('networkSettings.caPaths') }}</dt><dd class="mono">{{ binding.tls.caCertificatePaths?.join(' · ') || t('desktopPresentation.noPaths') }}</dd>
                <dt>{{ t('networkSettings.clientCertificatePaths') }}</dt><dd class="mono">{{ binding.tls.clientCertificatePaths?.join(' · ') || t('desktopPresentation.noPaths') }}</dd>
                <dt>{{ t('networkSettings.privateKeyRef') }}</dt><dd class="mono">{{ binding.tls.clientPrivateKeyRef?.id || '—' }}</dd>
                <dt>{{ t('networkSettings.passphraseRef') }}</dt><dd class="mono">{{ binding.tls.clientKeyPassphraseRef?.id || '—' }}</dd>
              </dl>
            </details>
          </div>
        </article>
      </div>
      <p v-if="profileSummary === undefined" role="alert" class="ns-alert tone-error" data-testid="network-profile-invalid">{{ t('desktopPresentation.invalidProfiles') }}</p>
      <p v-if="verificationWarning" class="ns-alert tone-warn" role="alert" data-testid="network-verification-warning">
        {{ t("networkSettings.verificationWarning") }}
      </p>
    </section>

    <section class="ns-card">
      <h4 class="ns-card-title">{{ t("networkSettings.profileFormTitle") }}</h4>
      <div class="ns-grid">
        <label class="ns-field">
          <span class="ns-label">{{ t("networkSettings.profileName") }}</span>
          <input v-model="profileForm.name" autocomplete="off" data-testid="network-profile-name" />
        </label>
        <label class="ns-field">
          <span class="ns-label">{{ t("networkSettings.profileKind") }}</span>
          <select v-model="profileForm.kind" data-testid="network-profile-kind">
            <option value="direct">{{ t("networkSettings.directKind") }}</option>
            <option value="proxy">{{ t("networkSettings.proxyKind") }}</option>
          </select>
        </label>
      </div>

      <div v-if="profileForm.kind === 'proxy'" class="ns-group">
        <h5 class="ns-group-title">{{ t("networkSettings.proxyKind") }}</h5>
        <div class="ns-grid">
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.proxyUrl") }}</span>
            <input v-model="profileForm.proxyUrl" autocomplete="url" data-testid="network-proxy-url" placeholder="http://127.0.0.1:8080" />
          </label>
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.proxyUsername") }}</span>
            <input v-model="profileForm.username" autocomplete="username" data-testid="network-proxy-username" />
          </label>
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.proxyPasswordRef") }}</span>
            <input v-model="profileForm.passwordRefId" autocomplete="off" data-testid="network-proxy-password-ref" />
          </label>
        </div>
        <div class="ns-inline">
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.proxyPassword") }}</span>
            <input v-model="profileForm.password" type="password" autocomplete="new-password" data-testid="network-proxy-password" />
          </label>
          <button type="button" class="ns-btn" :disabled="savingFormSecret || readOnly || !profileForm.passwordRefId.trim() || !profileForm.password" data-testid="network-proxy-password-save" :aria-label="t('networkSettings.saveProxyPasswordLabel')" @click="saveFormSecret(profileForm.passwordRefId, profileForm.password, 'password')">
            {{ t("quality.writeSecret") }}
          </button>
        </div>
      </div>

      <div class="ns-group">
        <h5 class="ns-group-title">{{ t('desktopPresentation.targetTls') }}</h5>
        <label class="ns-field">
          <span class="ns-label">{{ t("networkSettings.targetOrigin") }}</span>
          <input v-model="profileForm.targetOrigin" autocomplete="url" data-testid="network-target-origin" placeholder="https://api.example.com" />
        </label>
        <div class="ns-grid">
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.caPaths") }}</span>
            <textarea v-model="profileForm.caCertificatePaths" rows="2" data-testid="network-ca-paths" spellcheck="false" />
          </label>
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.clientCertificatePaths") }}</span>
            <textarea v-model="profileForm.clientCertificatePaths" rows="2" data-testid="network-client-cert-paths" spellcheck="false" />
          </label>
        </div>
        <div class="ns-grid">
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.privateKeyRef") }}</span>
            <input v-model="profileForm.clientPrivateKeyRefId" autocomplete="off" data-testid="network-client-key-ref" />
          </label>
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.passphraseRef") }}</span>
            <input v-model="profileForm.clientKeyPassphraseRefId" autocomplete="off" data-testid="network-client-passphrase-ref" />
          </label>
        </div>
        <div class="ns-inline">
          <label class="ns-field">
            <span class="ns-label">{{ t("networkSettings.passphrase") }}</span>
            <input v-model="profileForm.clientKeyPassphrase" type="password" autocomplete="new-password" data-testid="network-client-passphrase" />
          </label>
          <button type="button" class="ns-btn" :disabled="savingFormSecret || readOnly || !profileForm.clientKeyPassphraseRefId.trim() || !profileForm.clientKeyPassphrase" data-testid="network-passphrase-save" :aria-label="t('networkSettings.savePassphraseLabel')" @click="saveFormSecret(profileForm.clientKeyPassphraseRefId, profileForm.clientKeyPassphrase, 'passphrase')">
            {{ t("quality.writeSecret") }}
          </button>
        </div>
        <div class="ns-inline">
          <button v-if="profileForm.clientPrivateKeyRefId.trim()" type="button" class="ns-btn" data-testid="network-private-key-ref-use" @click="usePrivateKeyRefForImport">
            {{ t("networkSettings.usePrivateKeyRefForImport") }}
          </button>
          <label class="ns-check">
            <input v-model="profileForm.targetVerify" type="checkbox" data-testid="network-target-verify" />
            <span>{{ t("networkSettings.verifyTargetTls") }}</span>
          </label>
        </div>
      </div>

      <div class="ns-foot">
        <button v-if="editing || formDirty" class="ns-btn" @click="clearForm">{{t("quality.cancel")}}</button>
        <button type="button" class="ns-btn primary" :disabled="readOnly || !profileForm.name.trim()" data-testid="network-profile-add" @click="addProfileFromForm">
          {{ editing?t("quality.apply"):t("networkSettings.addProfile") }}
        </button>
        <p role="status" class="ns-status" :class="profileTone && `tone-${profileTone}`" data-testid="network-profile-result">{{ profileMessage }}</p>
      </div>
      <p role="status" class="ns-status" :class="formSecretTone && `tone-${formSecretTone}`" data-testid="network-form-secret-result">{{ formSecretMessage }}</p>
    </section>

    <section class="ns-card">
      <h4 class="ns-card-title">{{ t("networkSettings.secretReferences") }}</h4>
      <ul v-if="secretStatuses.length" class="ns-list">
        <li v-for="entry in secretStatuses" :key="`${entry.ref.policy}:${entry.ref.id}`">
          <code class="mono">{{ entry.ref.id }}</code>
          <span class="ns-badge" :class="entry.status === 'available' ? 'tone-pass' : entry.status === 'missing' ? 'tone-neutral' : 'tone-fail'">{{ t(`contract.credentialStatus.${entry.status}`) }}</span>
        </li>
      </ul>
      <p v-else class="ns-empty">{{ t("networkSettings.noConfiguredSecrets") }}</p>
      <div class="ns-inline">
        <label class="ns-field">
          <span class="ns-label">{{ t("networkSettings.secretRefId") }}</span>
          <input v-model="secretRefId" autocomplete="off" data-testid="network-secret-ref" />
        </label>
        <button type="button" class="ns-btn primary" :disabled="!secretRefId.trim() || importing || readOnly" data-testid="network-secret-import" :aria-label="t('networkSettings.chooseSecretFileLabel')" @click="importSecret">
          {{ t("networkSettings.chooseSecretFile") }}
        </button>
      </div>
      <p role="status" class="ns-status" :class="secretTone && `tone-${secretTone}`" data-testid="network-secret-result">{{ secretMessage }}</p>
    </section>

    <details class="ns-advanced" data-testid="network-advanced"><summary>{{ t('desktopPresentation.advanced') }}</summary>
      <label class="ns-field">
        <span class="ns-label">{{ t("networkSettings.profilesAdvanced") }}</span>
        <textarea v-model="profilesText" rows="9" spellcheck="false" data-testid="network-profiles-json" />
      </label>
    </details>

    <small>{{ t("quality.localSecret") }}</small>
    </fieldset>
    <p v-if="changedScopes.length" role="status" data-testid="network-changes">{{t("testing.unsaved")}} · {{changedScopes.join("、")}}</p>
    <div class="ns-savebar">
      <button class="ns-btn" :disabled="loading||saving||checking||!loaded||!!editing||formDirty" data-testid="network-check" @click="checkNetwork">{{t("quality.check")}}</button>
      <button class="ns-btn" :disabled="loading||saving||!loaded" data-testid="network-discard" @click="discard">{{t("quality.cancel")}}</button>
      <button type="button" class="ns-btn primary" :disabled="loading || saving || readOnly || !loaded || !!editing || formDirty" data-testid="network-save" @click="saveConfiguration">
        {{ t("quality.save") }}
      </button>
      <p role="status" class="ns-status" :class="configurationTone && `tone-${configurationTone}`" data-testid="network-config-result">{{ configurationMessage }}</p>
    </div>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.network-settings { display: flex; flex-direction: column; gap: 12px; min-width: 0; color: var(--text); font-size: var(--font-size-md); }
.ns-head { display: flex; flex-direction: column; gap: 4px; }
.network-fields{padding:0;min-width:0;display:grid;gap:10px;border:none}.ns-title { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.ns-note { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); }

.network-settings .ns-card {
  display: flex; flex-direction: column; gap: 10px; min-width: 0; margin: 0;
  padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--bg); box-shadow: var(--shadow-xs);
}
.ns-card-title { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.ns-group { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 1px solid var(--divider); }
.ns-group-title { margin: 0; font-size: var(--font-size-xs); font-weight: 600; color: var(--text-muted); letter-spacing: .02em; }

.ns-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 10px 12px; }
.ns-inline { display: flex; align-items: flex-end; gap: 8px; flex-wrap: wrap; }
.ns-inline .ns-field { flex: 1 1 180px; min-width: 0; }
.ns-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ns-label { font-size: var(--font-size-sm); color: var(--text-muted); }
.network-settings .ns-field input, .network-settings .ns-field select, .network-settings .ns-field textarea { width: 100%; }
.network-settings .ns-field textarea { font-family: var(--font-mono); font-size: var(--font-size-sm); }
.ns-check { display: flex; align-items: center; gap: 6px; font-size: var(--font-size-sm); color: var(--text); cursor: pointer; }

.network-settings .ns-btn { align-self: flex-start; }
.network-settings .ns-btn.primary { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.network-settings .ns-btn.primary:hover:not(:disabled) { border-color: var(--accent-hover); background: var(--accent-hover); color: var(--on-accent); }

.ns-foot { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding-top: 10px; border-top: 1px solid var(--divider); }
.ns-savebar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }

.ns-status { margin: 0; font-size: var(--font-size-sm); color: var(--text-muted); overflow-wrap: anywhere; }
.ns-status:not(:empty)::before { content: ""; display: inline-block; width: 6px; height: 6px; margin-inline-end: 6px; border-radius: 50%; background: currentColor; vertical-align: middle; }
.ns-status.tone-ok { color: var(--pass); }
.ns-status.tone-warn { color: var(--warn); }
.ns-status.tone-error { color: var(--fail); }

.ns-alert { margin: 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-md); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.ns-alert.tone-error { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.ns-alert.tone-warn { background: var(--warn-weak); border-color: var(--warn-border); color: var(--warn); }

.ns-badge { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); white-space: nowrap; }
.ns-badge.tone-pass { background: var(--pass-weak); color: var(--pass); }
.ns-badge.tone-warn { background: var(--warn-weak); color: var(--warn); }
.ns-badge.tone-fail { background: var(--fail-weak); color: var(--fail); }
.ns-badge.tone-accent { background: var(--accent-weak); color: var(--accent); }

.ns-facts { display: grid; grid-template-columns: minmax(0, auto) minmax(0, 1fr); gap: 4px 12px; margin: 0; font-size: var(--font-size-sm); }
.ns-facts dt { color: var(--text-muted); }
.ns-facts dd { margin: 0; overflow-wrap: anywhere; }
.mono { font-family: var(--font-mono); font-size: var(--font-size-sm); }

.profile-summary { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.profile-card { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.profile-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.profile-name { margin: 0; font-size: var(--font-size-md); font-weight: 600; overflow-wrap: anywhere; }
.profile-id { color: var(--text-muted); font-family: var(--font-mono); font-size: var(--font-size-xs); overflow-wrap: anywhere; }
.tls-binding { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--divider); }
.tls-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; overflow-wrap: anywhere; }
.tls-origin { font-size: var(--font-size-sm); font-weight: 600; }
.ns-hint { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); }

.ns-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.ns-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 30px; padding: 4px 0; border-bottom: 1px solid var(--divider); overflow-wrap: anywhere; }
.ns-list li:last-child { border-bottom: 0; }
.ns-empty { margin: 0; padding: 10px 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-sm); }

.ns-advanced { padding: 2px 12px 10px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.ns-advanced summary { font-size: var(--font-size-sm); }
</style>
