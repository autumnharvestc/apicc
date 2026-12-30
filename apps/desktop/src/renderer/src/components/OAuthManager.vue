<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiRequest, SecretRef } from "@apitern/core";
import type { OAuthProfile, OAuthProfileSummary, OAuthPublicResult } from "@apitern/core/schema";
import type { ApiccApi } from "../../../shared/types.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { OAuthAuthorizationSessionView, OAuthProfileMutationResult } from "../../../shared/oauth.js";
import { EyeInvisibleOutlined, EyeOutlined, ReloadOutlined } from "@ant-design/icons-vue";

type ManagedState = "managed" | "unmanaged" | "unknown";
type OAuthFlow = OAuthProfile["flow"];
type OAuthClientAuthentication = OAuthProfile["clientAuthentication"];

const props = defineProps<{
  api: ApiccApi;
  locator: ProjectLocator;
  contextKey: string;
  environmentId?: string;
  auth: ApiRequest["auth"];
  readOnly?: boolean;
}>();
const emit = defineEmits<{
  "update:auth": [auth: ApiRequest["auth"]];
  "managed-state": [state: ManagedState];
}>();
const { t, te } = useI18n();

interface ProfileForm {
  profileId: string;
  flow: OAuthFlow;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  clientId: string;
  clientAuthentication: OAuthClientAuthentication;
  scope: string;
  bearerRefId: string;
  clientSecretRefId: string;
  refreshTokenRefId: string;
}

interface CapturedContext {
  epoch: number;
  token: string;
  api: ApiccApi;
  locator: ProjectLocator;
  environmentId?: string;
}

function scopedInput<T extends object>(context: CapturedContext, extra: T): {
  locator: ProjectLocator;
  environmentId?: string;
} & T {
  return {
    locator: { ...context.locator },
    ...(context.environmentId ? { environmentId: context.environmentId } : {}),
    ...extra,
  };
}

function randomId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function secretRef(id = randomId()): SecretRef {
  return { id, policy: "test-auto" };
}

function newForm(): ProfileForm {
  return {
    profileId: `oauth-${randomId()}`,
    flow: "client_credentials",
    authorizationEndpoint: "",
    tokenEndpoint: "",
    clientId: "",
    clientAuthentication: "client_secret_post",
    scope: "",
    bearerRefId: randomId(),
    clientSecretRefId: randomId(),
    refreshTokenRefId: randomId(),
  };
}

const profiles = ref<OAuthProfileSummary[]>([]);
const revision = ref("");
const snapshotStatus = ref<"loading" | "available" | "unavailable">("loading");
const selectedProfileId = ref("");
const form = reactive<ProfileForm>(newForm());
const clientSecretValue = ref("");
const refreshTokenValue = ref("");
const formBusy = ref(false);
const actionBusy = ref(false);
const errorMessage = ref("");
const actionResult = ref<OAuthPublicResult | null>(null);
const actionResultKind = ref<"profile" | "oauth">("oauth");
const session = ref<OAuthAuthorizationSessionView | null>(null);
const contextToken = computed(() => JSON.stringify({
  contextKey: props.contextKey,
  locator: props.locator,
  environmentId: props.environmentId ?? null,
  bearer: props.auth.kind === "bearer" ? props.auth.token : null,
}));
const selectedProfile = computed(() => profiles.value.find((item) => item.profile.profileId === selectedProfileId.value) ?? null);
const hasSelectedProfile = computed(() => selectedProfile.value !== null);
const isNewProfile = computed(() => !hasSelectedProfile.value);
const managed = computed(() => {
  const auth = props.auth;
  return auth.kind === "bearer" && profiles.value.some((item) =>
    item.profile.bearerRef.id === auth.token.id && item.profile.bearerRef.policy === auth.token.policy);
});
const managedState = computed<ManagedState>(() => snapshotStatus.value === "available"
  ? managed.value ? "managed" : "unmanaged"
  : "unknown");
const expiryText = computed(() => selectedProfile.value?.expiresAt === undefined
  ? t("oauth.expiryUnknown")
  : new Date(selectedProfile.value.expiresAt).toLocaleString());
const actionResultText = computed(() => {
  const result = actionResult.value;
  if (!result) return "";
  if (actionResultKind.value === "profile" && result.status === "success") return t("oauth.result.profileSaved");
  if (result.status === "partial_success" && result.errorCode === "OAUTH_REFRESH_TOKEN_SAVE_FAILED") {
    return t("oauth.result.refreshTokenSaveFailed");
  }
  if (result.status === "partial_success" && result.errorCode === "OAUTH_ACCESS_TOKEN_SAVE_FAILED") {
    return t("oauth.result.accessTokenSaveFailed");
  }
  if (result.status === "reauthorization_required") return t("oauth.result.reauthorizationRequired");
  if (result.status === "failed") return t("oauth.result.failed", { code: result.errorCode ?? "" });
  if (result.status === "partial_success") return t("oauth.result.partial");
  return result.expiresAt === undefined
    ? t("oauth.result.successExpiryUnknown")
    : t("oauth.result.success", { expiry: new Date(result.expiresAt).toLocaleString() });
});
const sessionStatusText = computed(() => session.value ? t(`oauth.session.${session.value.status}`) : "");

/** 纯展示：状态色调、到期判定、密钥显隐。不改变任何请求、时序或错误通道。 */
const statusTone = computed(() => {
  const status = selectedProfile.value?.status;
  if (status === "connected") return "tone-pass";
  if (status === "unconfigured") return "tone-neutral";
  if (status === "failed") return "tone-fail";
  return "tone-warn";
});
const snapshotTone = computed(() => snapshotStatus.value === "available" ? "tone-pass"
  : snapshotStatus.value === "loading" ? "tone-neutral" : "tone-fail");
const isExpired = computed(() => {
  const expiresAt = selectedProfile.value?.expiresAt;
  return expiresAt !== undefined && new Date(expiresAt).getTime() <= Date.now();
});
/** 到期徽标文案：主会话写入 oauth.status.expired 后显示；未写入时不显示占位键名。 */
const expiredLabel = computed(() => (te("oauth.status.expired") ? t("oauth.status.expired") : ""));
const flowLabel = computed(() => {
  const flow = selectedProfile.value?.profile.flow;
  return flow === "client_credentials" ? t("oauth.flowClientCredentials")
    : flow === "authorization_code" ? t("oauth.flowAuthorizationCode")
      : flow === "refresh_token" ? t("oauth.flowRefreshToken") : "";
});
const clientSecretInputId = `oauth-client-secret-${randomId()}`;
const refreshTokenInputId = `oauth-refresh-token-${randomId()}`;
const revealedSecrets = ref<Record<string, boolean>>({});
function toggleSecret(id: string): void {
  revealedSecrets.value = { ...revealedSecrets.value, [id]: !revealedSecrets.value[id] };
}
function secretInputType(id: string): "text" | "password" {
  return revealedSecrets.value[id] ? "text" : "password";
}

let contextEpoch = 0;
let profileSelectionEpoch = 0;
let componentAlive = true;
let activeSessionApi: ApiccApi | null = null;

function captureContext(): CapturedContext {
  return {
    epoch: contextEpoch,
    token: contextToken.value,
    api: props.api,
    locator: { ...props.locator },
    ...(props.environmentId ? { environmentId: props.environmentId } : {}),
  };
}

function isCurrent(context: CapturedContext): boolean {
  return componentAlive && context.epoch === contextEpoch && context.token === contextToken.value && context.api === props.api;
}

function isCurrentOperation(context: CapturedContext, selectionEpoch: number, selectedId: string): boolean {
  return isCurrent(context)
    && selectionEpoch === profileSelectionEpoch
    && selectedProfileId.value === selectedId;
}

function cancelPendingSession(pending: OAuthAuthorizationSessionView | null, api: ApiccApi | null): void {
  if (!pending || pending.status !== "pending" || !api) return;
  void api.oauthAuthorizeCancel({ sessionId: pending.sessionId }).catch(() => undefined);
}

function profileFormFrom(profile: OAuthProfile): void {
  form.profileId = profile.profileId;
  form.flow = profile.flow;
  form.authorizationEndpoint = profile.authorizationEndpoint ?? "";
  form.tokenEndpoint = profile.tokenEndpoint;
  form.clientId = profile.clientId;
  form.clientAuthentication = profile.clientAuthentication;
  form.scope = profile.scope ?? "";
  form.bearerRefId = profile.bearerRef.id;
  form.clientSecretRefId = profile.clientSecretRef?.id ?? randomId();
  form.refreshTokenRefId = profile.refreshTokenRef?.id ?? randomId();
  revealedSecrets.value = {};
  clientSecretValue.value = "";
  refreshTokenValue.value = "";
}

function selectProfile(profileId: string): void {
  cancelPendingSession(session.value, activeSessionApi);
  revealedSecrets.value = {};
  profileSelectionEpoch += 1;
  formBusy.value = false;
  actionBusy.value = false;
  selectedProfileId.value = profileId;
  errorMessage.value = "";
  actionResult.value = null;
  session.value = null;
  activeSessionApi = null;
  if (!profileId) {
    Object.assign(form, newForm());
    clientSecretValue.value = "";
    refreshTokenValue.value = "";
    return;
  }
  const found = profiles.value.find((item) => item.profile.profileId === profileId);
  if (found) profileFormFrom(found.profile);
}

function selectInitialProfile(): void {
  const bearer = props.auth.kind === "bearer" ? props.auth.token : null;
  const linked = bearer && profiles.value.find((item) => item.profile.bearerRef.id === bearer.id && item.profile.bearerRef.policy === bearer.policy);
  const next = linked ?? profiles.value[0];
  selectProfile(next?.profile.profileId ?? "");
}

function applyProfileSnapshot(nextRevision: string, nextProfiles: OAuthProfileSummary[]): void {
  profiles.value = nextProfiles.map((item) => ({ ...item, profile: { ...item.profile } }));
  revision.value = nextRevision;
  snapshotStatus.value = "available";
  if (selectedProfileId.value && profiles.value.some((item) => item.profile.profileId === selectedProfileId.value)) return;
  selectInitialProfile();
}

async function loadProfiles(context = captureContext()): Promise<void> {
  if (!isCurrent(context)) return;
  snapshotStatus.value = "loading";
  try {
    const result = await context.api.oauthProfilesGet(scopedInput(context, {}));
    if (!isCurrent(context)) return;
    applyProfileSnapshot(result.revision, result.profiles);
  } catch {
    if (isCurrent(context)) snapshotStatus.value = "unavailable";
  }
}

function applyMutationResult(result: OAuthProfileMutationResult, kind: "profile" | "oauth" = "oauth"): void {
  actionResult.value = result.result;
  actionResultKind.value = kind;
  if (result.profileSnapshot.status === "available") {
    applyProfileSnapshot(result.profileSnapshot.revision, result.profileSnapshot.profiles);
  } else {
    snapshotStatus.value = "unavailable";
  }
}

async function saveProfile(): Promise<void> {
  const context = captureContext();
  const selectionEpoch = profileSelectionEpoch;
  const selectedId = selectedProfileId.value;
  if (props.readOnly || formBusy.value || snapshotStatus.value !== "available") return;
  const profileId = form.profileId.trim();
  const tokenEndpoint = form.tokenEndpoint.trim();
  const clientId = form.clientId.trim();
  if (!profileId || !tokenEndpoint || !clientId || (form.flow === "authorization_code" && !form.authorizationEndpoint.trim())) {
    errorMessage.value = t("oauth.result.requiredFields");
    return;
  }
  if (form.flow === "client_credentials" && form.clientAuthentication === "none") {
    errorMessage.value = t("oauth.result.clientSecretRequired");
    return;
  }
  if (isNewProfile.value && form.clientAuthentication !== "none" && !clientSecretValue.value) {
    errorMessage.value = t("oauth.result.clientSecretRequired");
    return;
  }
  if (isNewProfile.value && form.flow === "refresh_token" && !refreshTokenValue.value) {
    errorMessage.value = t("oauth.result.refreshTokenRequired");
    return;
  }
  const bearerRef = selectedProfile.value?.profile.bearerRef ?? secretRef(form.bearerRefId);
  const clientSecretRef = form.clientAuthentication === "none"
    ? undefined
    : clientSecretValue.value && selectedProfile.value?.profile.clientSecretRef?.id === form.clientSecretRefId
      ? secretRef()
      : selectedProfile.value?.profile.clientSecretRef?.id === form.clientSecretRefId
        ? selectedProfile.value.profile.clientSecretRef
        : secretRef(form.clientSecretRefId);
  const refreshTokenRef = form.flow === "client_credentials"
    ? undefined
    : refreshTokenValue.value && selectedProfile.value?.profile.refreshTokenRef?.id === form.refreshTokenRefId
      ? secretRef()
      : selectedProfile.value?.profile.refreshTokenRef?.id === form.refreshTokenRefId
        ? selectedProfile.value.profile.refreshTokenRef
        : secretRef(form.refreshTokenRefId);
  if (clientSecretRef) form.clientSecretRefId = clientSecretRef.id;
  if (refreshTokenRef) form.refreshTokenRefId = refreshTokenRef.id;
  const profile: OAuthProfile = {
    profileId,
    flow: form.flow,
    tokenEndpoint,
    clientId,
    clientAuthentication: form.clientAuthentication,
    bearerRef,
    ...(context.environmentId ? { environmentId: context.environmentId } : {}),
    ...(form.scope.trim() ? { scope: form.scope.trim() } : {}),
    ...(form.flow === "authorization_code" ? { authorizationEndpoint: form.authorizationEndpoint.trim() } : {}),
    ...(clientSecretRef ? { clientSecretRef } : {}),
    ...(refreshTokenRef ? { refreshTokenRef } : {}),
  };

  formBusy.value = true;
  errorMessage.value = "";
  actionResult.value = null;
  let secretSaved = false;
  try {
    for (const [secretRefValue, secretValue, clearValue] of [
      [clientSecretRef, clientSecretValue.value, () => { clientSecretValue.value = ""; }],
      [refreshTokenRef, refreshTokenValue.value, () => { refreshTokenValue.value = ""; }],
    ] as const) {
      if (!secretRefValue || !secretValue) continue;
      const stored = await context.api.credentialPut({ locator: context.locator, ref: secretRefValue, value: secretValue });
      if (!isCurrentOperation(context, selectionEpoch, selectedId)) return;
      if (!stored.ok) {
        errorMessage.value = stored.error.message;
        return;
      }
      secretSaved = true;
      revealedSecrets.value = {};
      clearValue();
    }
    const saved = await context.api.oauthProfileSave(scopedInput(context, {
      profile,
      ...(revision.value ? { expectedRevision: revision.value } : {}),
    }));
    if (!isCurrentOperation(context, selectionEpoch, selectedId)) return;
    applyMutationResult(saved, "profile");
    if (saved.result.status === "success" || saved.result.status === "partial_success") {
      emit("update:auth", { kind: "bearer", token: { ...profile.bearerRef } });
    } else if (saved.result.status === "failed") {
      errorMessage.value = secretSaved ? t("oauth.result.secretSavedProfileFailed") : t("oauth.result.failed", { code: saved.result.errorCode ?? "" });
    }
  } catch {
    if (isCurrentOperation(context, selectionEpoch, selectedId)) errorMessage.value = secretSaved ? t("oauth.result.secretSavedProfileFailed") : t("oauth.result.operationFailed");
  } finally {
    if (isCurrentOperation(context, selectionEpoch, selectedId)) formBusy.value = false;
  }
}

async function runProfileAction(action: "acquire" | "refresh" | "unlink"): Promise<void> {
  const context = captureContext();
  const profileId = selectedProfile.value?.profile.profileId;
  const selectionEpoch = profileSelectionEpoch;
  if (!profileId || props.readOnly || actionBusy.value || snapshotStatus.value !== "available") return;
  actionBusy.value = true;
  errorMessage.value = "";
  try {
    const input = scopedInput(context, {
      profileId,
      ...(action === "unlink" && revision.value ? { expectedRevision: revision.value } : {}),
    });
    const result = action === "acquire"
      ? await context.api.oauthProfileAcquire(input)
      : action === "refresh"
        ? await context.api.oauthProfileRefresh(input)
        : await context.api.oauthProfileUnlink(input);
    if (!isCurrentOperation(context, selectionEpoch, profileId)) return;
    applyMutationResult(result);
  } catch {
    if (isCurrentOperation(context, selectionEpoch, profileId)) errorMessage.value = t("oauth.result.operationFailed");
  } finally {
    if (isCurrentOperation(context, selectionEpoch, profileId)) actionBusy.value = false;
  }
}

async function waitForAuthorization(context: CapturedContext, selectionEpoch: number, profileId: string, sessionId: string): Promise<void> {
  try {
    const completed = await context.api.oauthAuthorizeWait({ sessionId });
    if (!isCurrentOperation(context, selectionEpoch, profileId) || !completed || session.value?.sessionId !== sessionId || session.value.status !== "pending") return;
    session.value = completed;
    if (completed.operationResult) actionResult.value = completed.operationResult;
    if (completed.status === "success") await loadProfiles(context);
  } catch {
    if (isCurrentOperation(context, selectionEpoch, profileId) && session.value?.sessionId === sessionId && session.value.status === "pending") {
      errorMessage.value = t("oauth.result.operationFailed");
    }
  }
}

async function beginAuthorization(): Promise<void> {
  const context = captureContext();
  const profileId = selectedProfile.value?.profile.profileId;
  const selectionEpoch = profileSelectionEpoch;
  if (!profileId || props.readOnly || actionBusy.value || selectedProfile.value?.profile.flow !== "authorization_code") return;
  actionBusy.value = true;
  errorMessage.value = "";
  try {
    const started = await context.api.oauthAuthorizeBegin(scopedInput(context, { profileId }));
    if (!isCurrentOperation(context, selectionEpoch, profileId)) {
      cancelPendingSession(started, context.api);
      return;
    }
    session.value = started;
    activeSessionApi = context.api;
    if (started.operationResult) actionResult.value = started.operationResult;
    if (started.status === "pending") void waitForAuthorization(context, selectionEpoch, profileId, started.sessionId);
    else if (started.status === "success") await loadProfiles(context);
  } catch {
    if (isCurrentOperation(context, selectionEpoch, profileId)) errorMessage.value = t("oauth.result.operationFailed");
  } finally {
    if (isCurrentOperation(context, selectionEpoch, profileId)) actionBusy.value = false;
  }
}

async function cancelAuthorization(): Promise<void> {
  const context = captureContext();
  const pending = session.value;
  const selectionEpoch = profileSelectionEpoch;
  if (!pending || pending.status !== "pending" || actionBusy.value) return;
  actionBusy.value = true;
  try {
    const completed = await context.api.oauthAuthorizeCancel({ sessionId: pending.sessionId });
    if (!isCurrentOperation(context, selectionEpoch, pending.profileId) || session.value?.sessionId !== pending.sessionId) return;
    if (completed) session.value = completed;
  } catch {
    if (isCurrentOperation(context, selectionEpoch, pending.profileId)) errorMessage.value = t("oauth.result.operationFailed");
  } finally {
    if (isCurrentOperation(context, selectionEpoch, pending.profileId)) actionBusy.value = false;
  }
}

async function cancelForPreviousContext(): Promise<void> {
  cancelPendingSession(session.value, activeSessionApi);
}

watch(contextToken, () => {
  void cancelForPreviousContext();
  contextEpoch += 1;
  revealedSecrets.value = {};
  profileSelectionEpoch += 1;
  profiles.value = [];
  revision.value = "";
  snapshotStatus.value = "loading";
  selectedProfileId.value = "";
  Object.assign(form, newForm());
  clientSecretValue.value = "";
  refreshTokenValue.value = "";
  formBusy.value = false;
  actionBusy.value = false;
  actionResult.value = null;
  session.value = null;
  activeSessionApi = null;
  errorMessage.value = "";
  void loadProfiles(captureContext());
}, { immediate: true });

watch(managedState, (state) => emit("managed-state", state), { immediate: true });
watch(() => [props.auth, profiles.value, snapshotStatus.value] as const, () => emit("managed-state", managedState.value), { deep: true });

onBeforeUnmount(() => {
  void cancelForPreviousContext();
  componentAlive = false;
  contextEpoch += 1;
  revealedSecrets.value = {};
  profileSelectionEpoch += 1;
  session.value = null;
  activeSessionApi = null;
});
</script>

<template>
  <section class="oauth-manager" data-testid="oauth-manager">
    <header class="oauth-head">
      <div class="oauth-head-text">
        <h3 class="oauth-title">{{ t("oauth.title") }}</h3>
        <p class="oauth-note">{{ t("oauth.note") }}</p>
      </div>
      <button type="button" class="oauth-btn" data-testid="oauth-reload" :disabled="snapshotStatus === 'loading'" @click="loadProfiles()">
        <ReloadOutlined :spin="snapshotStatus === 'loading'" /> {{ t("oauth.reload") }}
      </button>
    </header>

    <p class="oauth-snapshot" :class="snapshotTone" role="status" data-testid="oauth-snapshot-status">{{ t(`oauth.snapshot.${snapshotStatus}`) }}</p>

    <div class="oauth-profile-bar">
      <label class="oauth-field oauth-picker">
        <span class="oauth-label">{{ t("oauth.profile") }}</span>
        <select data-testid="oauth-profile-select" :value="selectedProfileId" @change="selectProfile(($event.target as HTMLSelectElement).value)">
          <option value="">{{ t("oauth.newProfile") }}</option>
          <option v-for="item in profiles" :key="item.profile.profileId" :value="item.profile.profileId">{{ item.profile.profileId }}</option>
        </select>
      </label>
      <template v-if="selectedProfile">
        <span class="oauth-badge" :class="statusTone" role="status" data-testid="oauth-profile-status">{{ t(`oauth.status.${selectedProfile.status}`) }}</span>
        <span v-if="isExpired && expiredLabel" class="oauth-badge tone-warn">{{ expiredLabel }}</span>
        <span class="oauth-fact" :class="isExpired ? 'tone-warn' : ''" data-testid="oauth-profile-expiry">{{ t("oauth.expiresAt", { expiry: expiryText }) }}</span>
      </template>
      <p v-else-if="snapshotStatus === 'available'" class="oauth-empty" data-testid="oauth-no-profiles">{{ t("oauth.noProfiles") }}</p>
    </div>

    <dl v-if="selectedProfile" class="oauth-facts">
      <div class="oauth-fact-row"><dt>{{ t("oauth.profileId") }}</dt><dd class="mono">{{ selectedProfile.profile.profileId }}</dd></div>
      <div class="oauth-fact-row"><dt>{{ t("oauth.clientId") }}</dt><dd class="mono">{{ selectedProfile.profile.clientId }}</dd></div>
      <div class="oauth-fact-row"><dt>{{ t("oauth.flow") }}</dt><dd>{{ flowLabel }}</dd></div>
      <div class="oauth-fact-row"><dt>{{ t("oauth.scope") }}</dt><dd class="mono">{{ selectedProfile.profile.scope || '—' }}</dd></div>
    </dl>

    <form class="oauth-form" data-testid="oauth-profile-form" @submit.prevent="saveProfile">
      <label class="oauth-field"><span class="oauth-label">{{ t("oauth.profileId") }}</span><input v-model="form.profileId" data-testid="oauth-profile-id" :disabled="props.readOnly || formBusy || hasSelectedProfile" autocomplete="off" /></label>
      <label class="oauth-field">
        <span class="oauth-label">{{ t("oauth.flow") }}</span>
        <select v-model="form.flow" data-testid="oauth-flow" :disabled="props.readOnly || formBusy">
          <option value="client_credentials">{{ t("oauth.flowClientCredentials") }}</option>
          <option value="authorization_code">{{ t("oauth.flowAuthorizationCode") }}</option>
          <option value="refresh_token">{{ t("oauth.flowRefreshToken") }}</option>
        </select>
      </label>
      <label v-if="form.flow === 'authorization_code'" class="oauth-field"><span class="oauth-label">{{ t("oauth.authorizationEndpoint") }}</span><input v-model="form.authorizationEndpoint" data-testid="oauth-authorization-endpoint" autocomplete="url" :disabled="props.readOnly || formBusy" /></label>
      <label class="oauth-field"><span class="oauth-label">{{ t("oauth.tokenEndpoint") }}</span><input v-model="form.tokenEndpoint" data-testid="oauth-token-endpoint" autocomplete="url" :disabled="props.readOnly || formBusy" /></label>
      <label class="oauth-field"><span class="oauth-label">{{ t("oauth.clientId") }}</span><input v-model="form.clientId" data-testid="oauth-client-id" autocomplete="off" :disabled="props.readOnly || formBusy" /></label>
      <label class="oauth-field">
        <span class="oauth-label">{{ t("oauth.clientAuthentication") }}</span>
        <select v-model="form.clientAuthentication" data-testid="oauth-client-authentication" :disabled="props.readOnly || formBusy">
          <option value="none">{{ t("oauth.clientAuthenticationNone") }}</option>
          <option value="client_secret_basic">{{ t("oauth.clientAuthenticationBasic") }}</option>
          <option value="client_secret_post">{{ t("oauth.clientAuthenticationPost") }}</option>
        </select>
      </label>
      <div v-if="form.clientAuthentication !== 'none'" class="oauth-field">
        <label class="oauth-label" :for="clientSecretInputId">{{ t("oauth.clientSecret") }}</label>
        <div class="oauth-secret">
          <input :id="clientSecretInputId" v-model="clientSecretValue" :type="secretInputType('clientSecret')" autocomplete="new-password" data-testid="oauth-client-secret" :disabled="props.readOnly || formBusy" />
          <button type="button" class="oauth-secret-toggle" :aria-label="revealedSecrets.clientSecret ? t('env.concealSecret') : t('env.revealSecret')" :title="revealedSecrets.clientSecret ? t('env.concealSecret') : t('env.revealSecret')" @click="toggleSecret('clientSecret')">
            <EyeInvisibleOutlined v-if="revealedSecrets.clientSecret" /><EyeOutlined v-else />
          </button>
        </div>
      </div>
      <div v-if="form.flow !== 'client_credentials'" class="oauth-field">
        <label class="oauth-label" :for="refreshTokenInputId">{{ t("oauth.initialRefreshToken") }}</label>
        <div class="oauth-secret">
          <input :id="refreshTokenInputId" v-model="refreshTokenValue" :type="secretInputType('refreshToken')" autocomplete="new-password" data-testid="oauth-refresh-token" :disabled="props.readOnly || formBusy" />
          <button type="button" class="oauth-secret-toggle" :aria-label="revealedSecrets.refreshToken ? t('env.concealSecret') : t('env.revealSecret')" :title="revealedSecrets.refreshToken ? t('env.concealSecret') : t('env.revealSecret')" @click="toggleSecret('refreshToken')">
            <EyeInvisibleOutlined v-if="revealedSecrets.refreshToken" /><EyeOutlined v-else />
          </button>
        </div>
      </div>
      <label class="oauth-field"><span class="oauth-label">{{ t("oauth.scope") }}</span><input v-model="form.scope" data-testid="oauth-scope" autocomplete="off" :disabled="props.readOnly || formBusy" /></label>
      <p class="oauth-refs" data-testid="oauth-refs">
        {{ t("oauth.bearerReference", { ref: form.bearerRefId }) }}
        <span v-if="form.clientAuthentication !== 'none'"> · {{ t("oauth.clientSecretReference", { ref: form.clientSecretRefId }) }}</span>
        <span v-if="form.flow !== 'client_credentials'"> · {{ t("oauth.refreshTokenReference", { ref: form.refreshTokenRefId }) }}</span>
      </p>
      <div class="oauth-form-foot">
        <button type="submit" class="oauth-btn primary" data-testid="oauth-save" :disabled="props.readOnly || formBusy || snapshotStatus !== 'available'">{{ t("oauth.saveProfile") }}</button>
      </div>
    </form>

    <div class="oauth-actions">
      <button v-if="selectedProfile?.profile.flow === 'client_credentials'" type="button" class="oauth-btn primary" data-testid="oauth-acquire" :disabled="props.readOnly || actionBusy || snapshotStatus !== 'available'" @click="runProfileAction('acquire')">{{ t("oauth.getToken") }}</button>
      <button v-if="selectedProfile?.profile.flow === 'authorization_code'" type="button" class="oauth-btn primary" data-testid="oauth-authorize" :disabled="props.readOnly || actionBusy" @click="beginAuthorization">{{ t("oauth.authorize") }}</button>
      <button v-if="selectedProfile?.profile.refreshTokenRef" type="button" class="oauth-btn" data-testid="oauth-refresh" :disabled="props.readOnly || actionBusy || snapshotStatus !== 'available'" @click="runProfileAction('refresh')">{{ t("oauth.refresh") }}</button>
      <button v-if="selectedProfile" type="button" class="oauth-btn danger" data-testid="oauth-unlink" :disabled="props.readOnly || actionBusy || snapshotStatus !== 'available'" @click="runProfileAction('unlink')">{{ t("oauth.unlink") }}</button>
      <button v-if="session?.status === 'pending'" type="button" class="oauth-btn" data-testid="oauth-cancel" :disabled="actionBusy" @click="cancelAuthorization">{{ t("oauth.cancel") }}</button>
    </div>

    <p v-if="session" role="status" class="oauth-status" data-testid="oauth-session-status">{{ sessionStatusText }}</p>
    <p v-if="actionResult" role="status" class="oauth-status" data-testid="oauth-action-result">{{ actionResultText }}</p>
    <p v-if="errorMessage" role="alert" class="oauth-alert" data-testid="oauth-error">{{ errorMessage }}</p>
  </section>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.oauth-manager {
  display: flex; flex-direction: column; gap: 12px; min-width: 0; margin-top: 12px;
  padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--bg); box-shadow: var(--shadow-xs); color: var(--text); font-size: var(--font-size-md);
}
.oauth-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.oauth-head-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.oauth-title { margin: 0; font-size: var(--font-size-lg); font-weight: 600; }
.oauth-note { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }

.oauth-snapshot { margin: 0; font-size: var(--font-size-sm); color: var(--text-muted); }
.oauth-snapshot::before { content: ""; display: inline-block; width: 6px; height: 6px; margin-inline-end: 6px; border-radius: 50%; background: currentColor; vertical-align: middle; }
.oauth-snapshot.tone-pass { color: var(--pass); }
.oauth-snapshot.tone-fail { color: var(--fail); }

.oauth-profile-bar { display: flex; align-items: flex-end; gap: 10px; flex-wrap: wrap; }
.oauth-picker { flex: 1 1 200px; min-width: 0; }
.oauth-empty { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); }
.oauth-fact { color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.oauth-fact.tone-warn { color: var(--warn); }

.oauth-badge { display: inline-flex; align-items: center; padding: 1px 9px; border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); white-space: nowrap; }
.oauth-badge.tone-pass { background: var(--pass-weak); color: var(--pass); }
.oauth-badge.tone-warn { background: var(--warn-weak); color: var(--warn); }
.oauth-badge.tone-fail { background: var(--fail-weak); color: var(--fail); }

.oauth-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 180px), 1fr)); gap: 8px 12px; margin: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.oauth-fact-row { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.oauth-facts dt { color: var(--text-muted); font-size: var(--font-size-xs); }
.oauth-facts dd { margin: 0; overflow-wrap: anywhere; }
.mono { font-family: var(--font-mono); font-size: var(--font-size-sm); }

.oauth-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 10px 12px; align-items: end; }
.oauth-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.oauth-label { font-size: var(--font-size-sm); color: var(--text-muted); }
.oauth-form input, .oauth-form select { width: 100%; }
.oauth-secret { display: flex; align-items: center; gap: 4px; min-width: 0; }
.oauth-secret input { flex: 1 1 auto; min-width: 0; }
.oauth-manager .oauth-secret-toggle {
  flex: none; display: inline-flex; align-items: center; justify-content: center;
  width: 30px; height: 30px; padding: 0; border: 1px solid transparent; border-radius: var(--radius-xs);
  background: transparent; color: var(--text-muted); cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.oauth-manager .oauth-secret-toggle:hover { background: var(--hover); color: var(--accent); }
.oauth-manager .oauth-secret-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.oauth-refs { grid-column: 1 / -1; margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.oauth-form-foot { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.oauth-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding-top: 10px; border-top: 1px solid var(--divider); }

.oauth-manager .oauth-btn.primary { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.oauth-manager .oauth-btn.primary:hover:not(:disabled) { border-color: var(--accent-hover); background: var(--accent-hover); color: var(--on-accent); }
.oauth-manager .oauth-btn.danger { color: var(--fail); border-color: var(--fail-border); }
.oauth-manager .oauth-btn.danger:hover:not(:disabled) { background: var(--fail-weak); border-color: var(--fail); color: var(--fail); }

.oauth-status { margin: 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); color: var(--text-secondary); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.oauth-alert { margin: 0; padding: 8px 10px; border: 1px solid var(--fail-border); border-radius: var(--radius-md); background: var(--fail-weak); color: var(--fail); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
</style>
