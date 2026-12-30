<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons-vue";
import type { ApiRequest, SecretRef } from "@apitern/core";
import type { ApiccApi } from "../../../shared/types.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import { projectAssetError } from "../i18n/projectAssetErrors.js";

const props = withDefaults(defineProps<{
  api: Pick<ApiccApi, "credentialStatus" | "credentialPut" | "credentialRemove">;
  projectCredential?: { refId: string; status: string; version: string };
  usage?: string[];
  locator: ProjectLocator;
  auth?: ApiRequest["auth"];
  localReference?: SecretRef;
  contextKey?: string;
  managedState?: "managed" | "unmanaged" | "unknown";
  readOnly?: boolean;
  manageOpen?: boolean;
  statusOnly?: boolean;
  statusRevision?: number;
}>(), { manageOpen: true });
const emit = defineEmits<{ changed: [] }>();
const { t, locale } = useI18n();
const value = ref("");
const status = ref("");
const error = ref("");
const saving = ref(false);
const expectedVersion = ref<string>();
const conflict = ref(false);
const needsStatus = ref(false);
const mutationFeedback = ref<"" | "saved" | "removed">("");
/** 凭据值默认掩码；显隐切换只影响本地输入框，不改变凭据内容。 */
const revealed = ref(false);
let contextEpoch = 0;
let statusEpoch = 0;
const credentialDisabled = computed(() => props.readOnly || saving.value || conflict.value || needsStatus.value || props.managedState === "managed" || props.managedState === "unknown");

const refValue = computed<SecretRef | null>(() => {
  if (props.projectCredential) return { id: props.projectCredential.refId, policy: "test-auto" };
  if(props.localReference)return props.localReference;
  const auth = props.auth;
  if(!auth)return null;
  if (auth.kind === "bearer") return auth.token;
  if (auth.kind === "basic") return auth.password;
  if (auth.kind === "apikey") return auth.value;
  return null;
});
const contextToken = computed(() => JSON.stringify({
  contextKey: props.contextKey ?? "",
  locator: props.locator,
  ref: refValue.value,
}));

interface CapturedContext {
  epoch: number;
  token: string;
  api: typeof props.api;
  locator: ProjectLocator;
  ref: SecretRef | null;
}

function captureContext(): CapturedContext {
  return {
    epoch: contextEpoch,
    token: contextToken.value,
    api: props.api,
    locator: { ...props.locator },
    ref: refValue.value ? { ...refValue.value } : null,
  };
}

function isCurrent(context: CapturedContext): boolean {
  return context.epoch === contextEpoch && context.token === contextToken.value && context.api === props.api;
}

async function refreshStatus(context: CapturedContext) {
  if (!isCurrent(context)) return;
  const operation = ++statusEpoch;
  status.value = "";
  if (!context.ref) return;
  needsStatus.value = true;
  error.value = "";
  try {
    const result = await context.api.credentialStatus({ locator: context.locator, ref: context.ref });
    if (!isCurrent(context) || operation !== statusEpoch) return;
    if (result.ok) {
      status.value = result.status;
      expectedVersion.value = result.version;
      conflict.value = false;
      needsStatus.value = false;
    }
    else error.value = projectAssetError(result.error, "credentialStatus", locale.value, t);
  } catch (cause) {
    if (isCurrent(context) && operation === statusEpoch) error.value = projectAssetError(cause, "credentialStatus", locale.value, t);
  }
}

watch([contextToken, () => props.api], () => {
  contextEpoch += 1;
  value.value = "";
  error.value = "";
  status.value = "";
  saving.value = false;
  mutationFeedback.value = "";
  revealed.value = false;
  expectedVersion.value = props.projectCredential?.version;
  conflict.value = false;
  needsStatus.value = false;
  if (props.projectCredential) {
    status.value = props.projectCredential.status;
    return;
  }
  void refreshStatus(captureContext());
}, { immediate: true });
watch(() => props.statusRevision, () => {
  if (!props.statusOnly) return;
  error.value = "";
  void refreshStatus(captureContext());
});
onBeforeUnmount(() => { contextEpoch += 1; value.value = ""; });
defineExpose({ dirty: computed(() => !!value.value), saving });

function rejectConflict() {
  conflict.value = true;
  value.value = "";
  revealed.value = false;
  error.value = t("onlineMaterials.conflict");
}
function approveProjectWrite(id: string, remove: boolean) {
  const version = expectedVersion.value;
  if (!version || version === "0") return !remove || !version;
  return window.confirm(t(remove ? "onlineMaterials.confirmRemove" : "onlineMaterials.confirmReplace", { id, version }));
}

async function saveCredential() {
  const context = captureContext();
  const submittedValue = value.value;
  if (!context.ref || !submittedValue || credentialDisabled.value) return;
  if (!approveProjectWrite(context.ref.id, false)) return;
  saving.value = true;
  error.value = "";
  mutationFeedback.value = "";
  try {
    const result = await context.api.credentialPut({ locator: context.locator, ref: context.ref, value: submittedValue, ...(expectedVersion.value && { expectedVersion: expectedVersion.value }) });
    if (!isCurrent(context)) return;
    if (!result.ok) {
      if (result.error.code === "CREDENTIAL_VERSION_CONFLICT" && expectedVersion.value) return rejectConflict();
      error.value = projectAssetError(result.error, "credentialSave", locale.value, t);
      return;
    }
    mutationFeedback.value = "saved";
    value.value = "";
    revealed.value = false;
    emit("changed");
    await refreshStatus(context);
  } catch (cause) {
    if (isCurrent(context)) error.value = projectAssetError(cause, "credentialSave", locale.value, t);
  } finally {
    if (isCurrent(context)) saving.value = false;
  }
}

async function removeCredential() {
  const context = captureContext();
  if (!context.ref || credentialDisabled.value) return;
  if (!approveProjectWrite(context.ref.id, true)) return;
  if(props.localReference&&!window.confirm(t("quality.removeSecret",{name:context.ref.id})))return;
  saving.value = true;
  error.value = "";
  mutationFeedback.value = "";
  try {
    const result = await context.api.credentialRemove({ locator: context.locator, ref: context.ref, ...(expectedVersion.value && { expectedVersion: expectedVersion.value }) });
    if (!isCurrent(context)) return;
    if (!result.ok && result.error.code === "CREDENTIAL_VERSION_CONFLICT" && expectedVersion.value) return rejectConflict();
    if (!result.ok) error.value = projectAssetError(result.error, "credentialRemove", locale.value, t);
    else {
      mutationFeedback.value = "removed";
      emit("changed");
      await refreshStatus(context);
    }
  } catch (cause) {
    if (isCurrent(context)) error.value = projectAssetError(cause, "credentialRemove", locale.value, t);
  } finally {
    if (isCurrent(context)) saving.value = false;
  }
}
</script>

<template>
  <section class="credentials" data-testid="credential-editor">
    <template v-if="refValue">
      <div class="credential-notes">
        <p v-if="projectCredential || expectedVersion && status === 'unavailable'" class="credential-note" role="note">
          {{ t(status === "unavailable" ? "onlineMaterials.serverKeyUnavailable" : "onlineMaterials.serverKey") }}
        </p>
        <p v-if="!statusOnly" class="credential-warning" role="note" data-testid="credential-warning">{{ t('contract.credentialWarning') }}</p>
        <p v-if="managedState === 'managed'" role="note" class="credential-note" data-testid="credential-oauth-managed">{{ t('contract.credentialOAuthManaged') }}</p>
        <p v-else-if="managedState === 'unknown'" role="status" class="credential-note" data-testid="credential-oauth-unknown">{{ t('contract.credentialOAuthUnknown') }}</p>
      </div>
      <p v-if="status" class="credential-state" data-testid="credential-status">{{ t(`contract.credentialStatus.${status}`) }}
        <span v-if="expectedVersion"> · {{ expectedVersion === "0" ? t("onlineMaterials.create") : t("onlineMaterials.version", { version: expectedVersion }) }}</span>
      </p>
      <p v-if="expectedVersion && usage" class="credential-note">{{ t("onlineMaterials.usage") }} · {{ usage.join("、") || t("onlineMaterials.noKnownUse") }}</p>
      <button v-if="(conflict || needsStatus && error) && !statusOnly" type="button" class="ghost" data-testid="credential-reload" :disabled="saving" @click="refreshStatus(captureContext())">{{ t("onlineMaterials.reload") }}</button>
      <template v-if="manageOpen && !statusOnly">
        <div class="credential-field">
          <label class="field">
            <span class="field-label">{{ t('contract.credentialValue') }}</span>
            <span class="value-row">
              <input v-model="value" :type="revealed ? 'text' : 'password'" autocomplete="new-password"
                data-testid="credential-value" :disabled="credentialDisabled" />
              <button type="button" class="icon-button" :disabled="credentialDisabled" data-testid="credential-toggle"
                :aria-label="revealed ? t('contract.credentialConceal') : t('contract.credentialReveal')"
                :title="revealed ? t('contract.credentialConceal') : t('contract.credentialReveal')" @click="revealed = !revealed">
                <EyeInvisibleOutlined v-if="revealed" /><EyeOutlined v-else />
              </button>
            </span>
          </label>
          <p v-if="error" class="credential-error" role="alert" data-testid="credential-error">{{ error }}</p>
          <div class="field-actions">
            <button type="button" class="primary" data-testid="credential-save" :disabled="credentialDisabled || !value" @click="saveCredential">{{ t('contract.credentialSave') }}</button>
            <span v-if="mutationFeedback === 'saved'" class="feedback feedback-ok" data-testid="credential-saved">{{ t('contract.credentialSaved') }}</span>
            <span v-else-if="mutationFeedback === 'removed'" class="feedback" data-testid="credential-removed">{{ t('contract.credentialRemoved') }}</span>
          </div>
        </div>
        <div class="credential-field credential-danger">
          <span class="field-label">{{ t('contract.credentialRemove') }}</span>
          <div class="field-actions">
            <button type="button" class="danger" data-testid="credential-remove" :disabled="credentialDisabled || !!expectedVersion && status === 'missing'" @click="removeCredential" :aria-label="t('contract.credentialRemove')">{{ t('common.delete') }}</button>
          </div>
          <p class="credential-remove-impact" role="note" data-testid="credential-remove-impact">{{ t('contract.credentialRemoveImpact') }}</p>
        </div>
      </template>
      <p v-else-if="error" class="credential-error" role="alert" data-testid="credential-error">{{ error }}</p>
    </template>
    <span v-else-if="!statusOnly" class="credential-placeholder">{{ t('contract.credentialSelectAuth') }}</span>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.credentials {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  font-size: var(--font-size-md);
}
.credential-notes { display: flex; flex-direction: column; gap: 6px; }
.credential-warning {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--warn-border);
  border-radius: var(--radius-md);
  background: var(--warn-weak);
  color: var(--text);
  font-weight: 600;
  line-height: 1.6;
}
.credential-note {
  margin: 0;
  padding: 8px 10px;
  border: 1px solid var(--info-border);
  border-radius: var(--radius-md);
  background: var(--info-weak);
  color: var(--text);
  line-height: 1.6;
}
.credential-state {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  margin: 0;
  padding: 2px 9px;
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: var(--font-size-sm);
}
.credential-field { display: flex; flex-direction: column; gap: 6px; }
.credential-field + .credential-field { padding-top: 10px; border-top: 1px solid var(--divider); }
.field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.field-label {
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
}
.value-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.credentials .value-row input { flex: 1 1 auto; min-width: 0; font-family: var(--font-mono); font-size: var(--font-size-sm); }
.credentials .icon-button {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.credentials .icon-button:hover:not(:disabled) { border-color: var(--border); background: var(--hover); color: var(--accent); }
.credentials .icon-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.credentials .icon-button:disabled { opacity: .5; cursor: not-allowed; }
.field-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.credentials .primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
  font-weight: 500;
}
.credentials .primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); color: var(--on-accent); }
.credentials .danger { color: var(--fail); border-color: var(--fail-border); }
.credentials .danger:hover:not(:disabled) { background: var(--fail-weak); border-color: var(--fail); color: var(--fail); }
.credential-error {
  margin: 0;
  padding: 6px 9px;
  border: 1px solid var(--fail-border);
  border-radius: var(--radius-sm);
  background: var(--fail-weak);
  color: var(--fail);
  font-size: var(--font-size-sm);
  overflow-wrap: anywhere;
}
.credential-remove-impact {
  margin: 0;
  color: var(--text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.6;
}
.feedback { color: var(--text-muted); font-size: var(--font-size-sm); }
.feedback-ok { color: var(--pass); }
.credential-placeholder { color: var(--text-muted); font-size: var(--font-size-sm); }
</style>
