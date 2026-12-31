<script setup lang="ts">
import { inject, reactive, ref, watch, computed, onBeforeUnmount } from 'vue';
import { useI18n } from 'vue-i18n';
import { SyncSourceSchema, type SyncSource } from '@apitern/core/sync/shared';
import { SyncNetworkCredentialSchema } from '@apitern/execution/contract';
import { CredentialMutationResultSchema, CredentialStatusResultSchema } from '../../../../shared/credentials.js';
import type { ApiccApi } from '../../../../shared/types.js';
import type { SyncScope, SyncMaterialStatus } from '../../../../shared/synchronization.js';
import type { SyncSourceDraft } from '../../stores/synchronization.js';
import { readableReason } from './presentation.js';
const props = defineProps<{ draft?: SyncSourceDraft; sessionEpoch?: number; source: SyncSource | null; modules: { id: string; name: string }[]; scope: SyncScope; beginLocalWrite?: (scope: Extract<SyncScope, { kind: 'local' }>) => () => void; materials: SyncMaterialStatus[]; api?: ApiccApi; contractProjectId?: string; disabled?: boolean; savingSource?: boolean; canReadMaterials?: boolean; canManageMaterials?: boolean }>();
const emit = defineEmits<{ draft: [value: SyncSourceDraft]; busy: [value: boolean]; save: [source: SyncSource, expectedRevision: string]; materialSaved: []; cancel: [] }>();
const { t, te, locale } = useI18n();
const form = reactive({ alias: '', kind: 'url' as SyncSource['kind'], moduleId: '', url: '', repositoryUrl: '', ref: 'main', filePath: 'openapi.yaml', authRef: '', networkProfileRef: '', privateKeyRef: '', knownHostsRef: '', passphraseRef: '' });
const error = ref(''), savingMaterial = ref(false), materialFeedback = ref(''), headerName = ref('Authorization'), materialValue = ref(''), purpose = ref<'authRef' | 'privateKeyRef' | 'knownHostsRef' | 'passphraseRef' | 'networkProfileRef'>('authRef');
const tlsDraft = () => ({ caPem: '', clientCertPem: '', clientKeyPem: '', clientKeyPassphrase: '' });
const manageNetwork = inject<(id:string)=>void>("manageLocalNetwork");
const network = reactive({ kind: 'direct' as 'direct' | 'proxy', name: '', proxyUrl: '', username: '', password: '', targetOrigin: '', target: tlsDraft(), proxy: tlsDraft() });
const clearNetworkSecrets = () => { network.password = ''; network.target.clientKeyPem = ''; network.target.clientKeyPassphrase = ''; network.proxy.clientKeyPem = ''; network.proxy.clientKeyPassphrase = ''; };
let epoch = 0;
let newSourceId = crypto.randomUUID();
onBeforeUnmount(() => { epoch++; materialValue.value = ''; clearNetworkSecrets(); });
const revision = ref('0');
watch([() => props.source?.id, () => props.scope], () => { epoch++; newSourceId = crypto.randomUUID(); error.value = ''; materialValue.value = ''; clearNetworkSecrets(); materialFeedback.value = ''; const source = props.source;
  revision.value = props.draft?.revision ?? source?.revision ?? '0';
  Object.assign(form, props.draft ?? { alias: source?.alias ?? '', kind: source?.kind ?? 'url', moduleId: source?.moduleId ?? props.modules[0]?.id ?? '', url: source?.kind === 'url' ? source.url : '', repositoryUrl: source && source.kind !== 'url' ? source.repositoryUrl : '', ref: source && source.kind !== 'url' ? source.ref : 'main', filePath: source && source.kind !== 'url' ? source.filePath : 'openapi.yaml', authRef: source && source.kind !== 'git-ssh' ? source.authRef ?? '' : '', networkProfileRef: source?.networkProfileRef ?? '', privateKeyRef: source?.kind === 'git-ssh' ? source.privateKeyRef : '', knownHostsRef: source?.kind === 'git-ssh' ? source.knownHostsRef : '', passphraseRef: source?.kind === 'git-ssh' ? source.passphraseRef ?? '' : '' });
}, { immediate: true });
watch(form, () => emit('draft', { ...form, revision: revision.value }), { flush: 'sync' });
watch(savingMaterial, value => emit('busy', value), { flush: 'sync' });
watch(() => props.sessionEpoch, () => { epoch++; savingMaterial.value = false; materialValue.value = ''; clearNetworkSecrets(); });
const stale = computed(() => revision.value !== (props.source?.revision ?? '0'));
const acceptPause = ref(false);
watch([form, () => props.sessionEpoch, () => props.source?.revision], () => { acceptPause.value = false; }, { flush: 'sync' });
const blocked = computed(() => !!props.disabled || !!props.savingSource || savingMaterial.value || stale.value);
watch(() => form.kind, kind => { purpose.value = kind === 'git-ssh' ? 'privateKeyRef' : 'authRef'; materialValue.value = ''; }, { immediate: true });
const materialRef = computed(() => form[purpose.value]);
const pinned = ref('0'), conflict = ref(false), removed = ref(false);
watch([materialRef, purpose, () => props.scope, () => props.source?.id], () => {
  const selected = props.materials.find(item => item.refId === materialRef.value);
  pinned.value = selected?.version ?? '0';
  removed.value = selected?.status === 'missing';
  conflict.value = false;
  materialValue.value = '';
  clearNetworkSecrets();
}, { immediate: true });
async function reloadMaterial() {
  if (!props.api || props.scope.kind !== 'online' || !props.contractProjectId || !materialRef.value || savingMaterial.value) return;
  const token = epoch, ref = { id: materialRef.value, policy: 'test-auto' as const };
  savingMaterial.value = true;
  try {
    const result = CredentialStatusResultSchema.parse(await props.api.onlineExecution({ operation: 'credential', action: 'status', context: props.scope.context, ref, storage: 'project', contractProjectId: props.contractProjectId }));
    if (token !== epoch || materialRef.value !== ref.id) return;
    if (!result.ok || !result.version) throw Error('SYNC_MATERIAL_INVALID');
    pinned.value = result.version;
    removed.value = result.status === 'missing';
    conflict.value = false;
    error.value = '';
  } catch { if (token === epoch) error.value = t('onlineMaterials.conflict'); }
  finally { if (token === epoch) savingMaterial.value = false; }
}
function status(refId: string, network = false) { if (props.canReadMaterials === false) return t('onlineMaterials.noAccess'); if (!refId) return t('sync.noMaterials'); const found = props.materials.find(m => m.refId === refId && (props.scope.kind === 'online' || m.kind === (network ? 'network-profile' : 'credential'))); return `${t('sync.' + (found?.status ?? 'missing'))}${found?.version ? ' · ' + t('sync.revision') + ' ' + found.version : ''}`; }
function statusTone(refId: string, network = false) { if (props.canReadMaterials === false || !refId) return 'is-muted'; const found = props.materials.find(m => m.refId === refId && (props.scope.kind === 'online' || m.kind === (network ? 'network-profile' : 'credential'))); return found?.status === 'available' ? 'is-pass' : found?.status === 'registered' ? 'is-info' : found?.status === 'missing' ? 'is-fail' : 'is-warn'; }
function save() {
  if (blocked.value || props.source?.schedule.enabled && !acceptPause.value) return;
  const source = props.source, expected = source?.revision ?? '0', base = { formatVersion: 1, id: source?.id ?? newSourceId, revision: (BigInt(expected) + 1n).toString(), moduleId: form.moduleId, ...(form.alias.trim() ? { alias: form.alias.trim() } : {}), ...(source?.paused ? { paused: true } : {}), ...(form.networkProfileRef ? { networkProfileRef: form.networkProfileRef } : {}), schedule: { enabled: false, rule: source?.schedule.rule ?? { kind: 'cron', expression: '0 0 * * * *', timeZone: 'UTC', dstOverlap: 'first' } } };
  const parsed = SyncSourceSchema.safeParse(form.kind === 'url' ? { ...base, kind: form.kind, url: form.url, ...(form.authRef ? { authRef: form.authRef } : {}) } : form.kind === 'git-https' ? { ...base, kind: form.kind, repositoryUrl: form.repositoryUrl, ref: form.ref, filePath: form.filePath, ...(form.authRef ? { authRef: form.authRef } : {}) } : { ...base, kind: form.kind, repositoryUrl: form.repositoryUrl, ref: form.ref, filePath: form.filePath, privateKeyRef: form.privateKeyRef, knownHostsRef: form.knownHostsRef, ...(form.passphraseRef ? { passphraseRef: form.passphraseRef } : {}) });
  if (!parsed.success) { error.value = t('sync.unknownReason') + ' · ' + parsed.error.issues.map(i => i.path.join('.')).join(', '); return; } error.value = ''; emit('save', parsed.data, expected);
}
function saveNetworkMaterial() {
  const tls = (draft: ReturnType<typeof tlsDraft>) => ({ caPems: draft.caPem ? [draft.caPem] : [], clientCertPems: draft.clientCertPem ? [draft.clientCertPem] : [], ...(draft.clientKeyPem ? { clientKeyPem: draft.clientKeyPem } : {}), ...(draft.clientKeyPassphrase ? { clientKeyPassphrase: draft.clientKeyPassphrase } : {}) });
  const base = { name: network.name, targetTlsBindings: network.targetOrigin || Object.values(network.target).some(Boolean) ? [{ origin: network.targetOrigin, tls: tls(network.target) }] : [] };
  const result = SyncNetworkCredentialSchema.safeParse({ formatVersion: 1, kind: 'network-profile', profile: network.kind === 'direct' ? { ...base, kind: 'direct' } : { ...base, kind: 'proxy', proxyUrl: network.proxyUrl, ...(network.username ? { username: network.username } : {}), ...(network.password ? { password: network.password } : {}), proxyTLS: tls(network.proxy) } });
  clearNetworkSecrets(); if (!result.success) { error.value = readableReason('SYNC_MATERIAL_INVALID', t, te, locale.value); return; }
  return saveMaterial(false, JSON.stringify(result.data));
}
async function saveMaterial(importFile = false, networkValue?: string, remove = false) {
  if (savingMaterial.value || conflict.value || remove && (pinned.value === '0' || removed.value || props.scope.kind !== 'online')) return;
  const expectedVersion = pinned.value;
  if (props.scope.kind === 'online' && expectedVersion !== '0' && !window.confirm(t(remove ? 'onlineMaterials.confirmRemove' : 'onlineMaterials.confirmReplace', { id: materialRef.value, version: expectedVersion }))) return;
  if (!props.api || !props.canManageMaterials || !materialRef.value) return; const token = epoch, scope = props.scope, ref = { id: materialRef.value, policy: 'test-auto' as const }; savingMaterial.value = true; error.value = ''; materialFeedback.value = '';
  const value = networkValue ?? (purpose.value === 'authRef' ? JSON.stringify({ formatVersion: 1, kind: 'http-headers', headers: [{ name: headerName.value, value: materialValue.value }] }) : materialValue.value);
  materialValue.value = '';
  const finish = scope.kind === 'local' ? props.beginLocalWrite?.(scope) : undefined;
  try {
    if (scope.kind === 'local') {
      if (importFile) { const result = await props.api.networkSecretImport({ locator: scope.locator, ref, locale: locale.value === 'en' ? 'en' : 'zh-CN' }); if (result.outcome !== 'saved') throw Error('SYNC_MATERIAL_INVALID'); }
      else { const result = await props.api.credentialPut({ locator: scope.locator, ref, value }); if (!result.ok) throw Error(result.error.code); }
    } else {
      if (!props.contractProjectId) throw Error('SYNC_CONTEXT_CHANGED');
      const result = CredentialMutationResultSchema.parse(await props.api.onlineExecution({ operation: 'credential', action: remove ? 'remove' : 'put', context: scope.context, ref, storage: 'project', contractProjectId: props.contractProjectId, expectedVersion, ...(remove ? {} : { value }) }));
      if (token !== epoch || materialRef.value !== ref.id) return;
      if (!result.ok) {
        if (result.error.code !== 'CREDENTIAL_VERSION_CONFLICT') throw Error('SYNC_MATERIAL_INVALID');
        conflict.value = true;
        error.value = t('onlineMaterials.conflict');
        return;
      }
      pinned.value = String(BigInt(expectedVersion) + 1n);
      removed.value = remove;
    }
    if (token === epoch) { materialFeedback.value = t(remove ? 'onlineMaterials.removed' : 'sync.materialSaved'); emit('materialSaved'); }
  } catch (cause) { if (token === epoch) error.value = readableReason(cause instanceof Error ? cause.message : 'SYNC_MATERIAL_INVALID', t, te, locale.value); }
  finally {
    finish?.();
    if (token === epoch) savingMaterial.value = false;
  }
}
</script>
<template>
  <section class="sync-source-form">
    <div class="sync-form-head">
      <h3>{{ source ? t('sync.editSource') : t('sync.newSource') }}</h3>
      <button type="button" data-testid="sync-source-cancel" :disabled="savingMaterial || savingSource" @click="emit('cancel')">{{ draft ? (locale === 'en' ? 'Discard source edits' : '放弃来源修改') : t('common.cancel') }}</button>
    </div>
    <p class="sync-note">{{ t(scope.kind==='online' ? 'sync.onlineReferences' : 'sync.referencesOnly') }}</p>
    <p v-if="stale" class="sync-alert" role="alert">{{ locale === 'en' ? 'The source has changed. Compare your draft before discarding it and reopening the source.' : '来源已更新。请先核对草稿，放弃修改后重新打开来源。' }}</p>
    <p v-if="materialFeedback" role="status" class="sync-note">{{ materialFeedback }} · {{ locale === 'en' ? 'Source edits are separate. Discarding them will not undo the material change.' : '来源需单独保存。放弃来源修改不会撤销已保存的材料变更。' }}</p>
    <p v-if="source?.schedule.enabled" class="sync-reason">{{ locale === 'en' ? 'Saving this source pauses scheduled checks. Reauthorize the edited source to resume.' : '保存来源将暂停定时检查。修改后需重新授权才能恢复。' }}</p>
    <form @submit.prevent="save">
      <fieldset :disabled="blocked">
        <div class="sync-field-group">
          <h4 class="sync-group-title">{{ t('sync.sources') }}</h4>
          <div class="sync-field-grid">
            <label class="sync-field">{{ t('sync.sourceType') }}<select v-model="form.kind"><option value="url">URL</option><option value="git-https">Git HTTPS</option><option value="git-ssh">Git SSH</option></select></label>
            <label class="sync-field">{{ t('sync.module') }}<select v-model="form.moduleId" :disabled="!!source"><option v-for="module in modules" :key="module.id" :value="module.id">{{ module.name }}</option></select></label>
            <label class="sync-field">{{ locale === 'en' ? 'Alias' : '来源别名' }}<input v-model="form.alias" maxlength="128" data-testid="sync-alias" /></label>
            <label v-if="form.kind === 'url'" class="sync-field sync-field-wide">{{ t('sync.url') }}<input v-model="form.url" type="url" required /></label>
            <template v-else>
              <label class="sync-field sync-field-wide">{{ t('sync.repository') }}<input v-model="form.repositoryUrl" required /></label>
              <label class="sync-field">{{ t('sync.gitRef') }}<input v-model="form.ref" required /></label>
              <label class="sync-field">{{ t('sync.filePath') }}<input v-model="form.filePath" required /></label>
            </template>
          </div>
        </div>
        <div class="sync-field-group">
          <h4 class="sync-group-title">{{ t('sync.materials') }}</h4>
          <div class="sync-field-grid">
            <div class="sync-field-with-status">
              <label class="sync-field">{{ t('sync.networkRef') }}<input v-model="form.networkProfileRef" :placeholder="t('sync.direct')" /></label>
              <button v-if="scope.kind==='local' && manageNetwork" data-testid="sync-project-network" type="button" class="ghost-button"
                @click="manageNetwork(form.networkProfileRef?.trim() ?? '')">{{ t("workbench.projectNetwork") }}</button>
              <p v-if="form.networkProfileRef" class="sync-material-status"><span class="sync-pill" :class="statusTone(form.networkProfileRef, true)">{{ status(form.networkProfileRef, true) }}</span></p>
            </div>
            <template v-if="form.kind !== 'git-ssh'">
              <div class="sync-field-with-status">
                <label class="sync-field">{{ t('sync.authRef') }}<input v-model="form.authRef" data-testid="sync-auth-ref" /></label>
                <p class="sync-material-status"><span class="sync-pill" :class="statusTone(form.authRef)">{{ status(form.authRef) }}</span></p>
              </div>
            </template>
            <template v-else>
              <div class="sync-field-with-status">
                <label class="sync-field">{{ t('sync.privateKeyRef') }}<input v-model="form.privateKeyRef" required /></label>
                <p class="sync-material-status"><span class="sync-pill" :class="statusTone(form.privateKeyRef)">{{ status(form.privateKeyRef) }}</span></p>
              </div>
              <div class="sync-field-with-status">
                <label class="sync-field">{{ t('sync.knownHostsRef') }}<input v-model="form.knownHostsRef" required /></label>
                <p class="sync-material-status"><span class="sync-pill" :class="statusTone(form.knownHostsRef)">{{ status(form.knownHostsRef) }}</span></p>
              </div>
              <div class="sync-field-with-status">
                <label class="sync-field">{{ t('sync.passphraseRef') }}<input v-model="form.passphraseRef" /></label>
                <p v-if="form.passphraseRef" class="sync-material-status"><span class="sync-pill" :class="statusTone(form.passphraseRef)">{{ status(form.passphraseRef) }}</span></p>
              </div>
            </template>
          </div>
        </div>
        <label v-if="source?.schedule.enabled" class="sync-confirm"><input v-model="acceptPause" type="checkbox" data-testid="sync-pause-accept" />{{ locale === 'en' ? 'Pause this schedule when saving the source' : '同意保存来源时暂停此计划' }}</label>
        <div class="sync-form-actions"><button type="submit" :disabled="source?.schedule.enabled && !acceptPause" class="is-primary">{{ t('sync.save') }}</button></div>
      </fieldset>
    </form>
    <details v-if="api && canManageMaterials" class="sync-material-setup"><summary>{{ t('sync.materialSetup') }}</summary><p class="sync-note">{{ t('sync.materialEditPermission') }}</p>
      <label class="sync-field">{{ t('sync.materialPurpose') }}<select v-model="purpose" @change="materialValue = ''"><option v-if="form.kind !== 'git-ssh'" value="authRef">{{ t('sync.authRef') }}</option><template v-else><option value="privateKeyRef">{{ t('sync.privateKeyRef') }}</option><option value="knownHostsRef">{{ t('sync.knownHostsRef') }}</option><option value="passphraseRef">{{ t('sync.passphraseRef') }}</option></template><option v-if="scope.kind === 'online'" value="networkProfileRef">{{ t('sync.networkMaterial') }}</option></select></label>
      <p class="sync-note sync-mono">{{ materialRef || t('sync.missing') }}</p>
      <p v-if="scope.kind === 'online' && materialRef" class="sync-note">{{ pinned === '0' ? t('onlineMaterials.create') : t('onlineMaterials.version', { version: pinned }) }}</p>
      <button v-if="conflict" type="button" data-testid="sync-material-reload" :disabled="savingMaterial" @click="reloadMaterial">{{ t('onlineMaterials.reload') }}</button>
      <fieldset :disabled="conflict || savingMaterial">
      <section v-if="purpose === 'networkProfileRef' && scope.kind === 'online'" class="sync-network-material">
        <div class="sync-field-grid">
          <label class="sync-field">{{ t('sync.networkKind') }}<select v-model="network.kind" data-testid="sync-network-kind"><option value="direct">{{ t('sync.networkDirect') }}</option><option value="proxy">{{ t('sync.networkProxy') }}</option></select></label>
          <label class="sync-field">{{ t('sync.networkName') }}<input v-model="network.name" data-testid="sync-network-name" /></label>
          <label class="sync-field sync-field-wide">{{ t('sync.networkOrigin') }}<input v-model="network.targetOrigin" data-testid="sync-network-origin" placeholder="https://api.example.com" /></label>
          <label class="sync-field sync-field-wide">{{ t('sync.networkCa') }}<textarea v-model="network.target.caPem" data-testid="sync-network-ca" /></label>
          <label class="sync-field sync-field-wide">{{ t('sync.networkClientCert') }}<textarea v-model="network.target.clientCertPem" data-testid="sync-network-client-cert" /></label>
          <label class="sync-field sync-field-wide">{{ t('sync.networkClientKey') }}<textarea v-model="network.target.clientKeyPem" data-testid="sync-network-client-key" autocomplete="off" /></label>
          <label class="sync-field">{{ t('sync.networkClientPassphrase') }}<input v-model="network.target.clientKeyPassphrase" type="password" autocomplete="new-password" /></label>
          <template v-if="network.kind === 'proxy'"><label class="sync-field sync-field-wide">{{ t('sync.networkProxyUrl') }}<input v-model="network.proxyUrl" data-testid="sync-network-proxy-url" /></label><label class="sync-field">{{ t('sync.networkProxyUser') }}<input v-model="network.username" data-testid="sync-network-proxy-user" /></label><label class="sync-field">{{ t('sync.networkProxyPassword') }}<input v-model="network.password" type="password" data-testid="sync-network-proxy-password" autocomplete="new-password" /></label><label class="sync-field sync-field-wide">{{ t('sync.networkProxyCa') }}<textarea v-model="network.proxy.caPem" data-testid="sync-network-proxy-ca" /></label><label class="sync-field sync-field-wide">{{ t('sync.networkClientCert') }}<textarea v-model="network.proxy.clientCertPem" /></label><label class="sync-field sync-field-wide">{{ t('sync.networkClientKey') }}<textarea v-model="network.proxy.clientKeyPem" autocomplete="off" /></label><label class="sync-field">{{ t('sync.networkClientPassphrase') }}<input v-model="network.proxy.clientKeyPassphrase" type="password" autocomplete="new-password" /></label></template>
        </div>
        <div class="sync-form-actions"><button type="button" data-testid="sync-network-save" :disabled="!canManageMaterials || !materialRef || savingMaterial" @click="saveNetworkMaterial">{{ t('sync.saveMaterial') }}</button></div>
      </section>
      <template v-else-if="scope.kind === 'local' && (purpose === 'privateKeyRef' || purpose === 'knownHostsRef')"><div class="sync-form-actions"><button type="button" :disabled="!canManageMaterials || !materialRef || savingMaterial" @click="saveMaterial(true)">{{ t('sync.importMaterial') }}</button></div></template>
      <template v-else><div class="sync-field-grid"><label v-if="purpose === 'authRef'" class="sync-field">{{ t('sync.headerName') }}<input v-model="headerName" /></label><label class="sync-field sync-field-wide">{{ purpose === 'authRef' ? t('sync.headerValue') : t('sync.materialValue') }}<textarea v-if="purpose === 'knownHostsRef' || purpose === 'privateKeyRef'" v-model="materialValue" autocomplete="off" /><input v-else v-model="materialValue" type="password" autocomplete="new-password" /></label></div><div class="sync-form-actions"><button type="button" :disabled="!canManageMaterials || !materialRef || !materialValue || savingMaterial" @click="saveMaterial()">{{ t('sync.saveMaterial') }}</button></div></template>
      <button v-if="scope.kind === 'online' && pinned !== '0' && !removed && canManageMaterials" type="button" data-testid="sync-material-delete" @click="saveMaterial(false, undefined, true)">{{ t('contract.credentialRemove') }}</button>
      </fieldset>

    </details>
    <p v-if="error" class="sync-alert" role="alert">{{ error }}</p>
  </section>
</template>
