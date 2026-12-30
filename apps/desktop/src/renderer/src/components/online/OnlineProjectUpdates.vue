<script setup lang="ts">
import { computed, watch } from "vue";
import { Button as AButton, Modal as AModal } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import {
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloudSyncOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
} from "@ant-design/icons-vue";
import { redactAiText, safeAiValue } from "@apitern/core/ai/contract-view";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import type { OnlineExecutionStore } from "../../stores/onlineExecution.js";
import DraftConflictReview from "../DraftConflictReview.vue";

const props = defineProps<{ subject?: string; execution: Pick<OnlineExecutionStore, "hasProjectUpdates" | "updatePreview" | "openUpdatePreview"
  | "closeUpdatePreview" | "applyUpdatePreview" | "saveFeedback" | "verifyAssetSave" | "dismissSaveFeedback" | "projectReadIssue" | "view" | "checkForUpdates"> }>();
const { t, te } = useI18n();
const feedback = computed(() => props.execution.saveFeedback);
const conflict = computed(() => feedback.value?.conflict);
const details = computed(() => feedback.value?.details);
const safeTextFields = new Set(["name", "description", "method", "protocol", "path", "baseUrl", "documentation"]);
const parameterFields = new Set(["pathParams", "query", "headers", "cookies"]);
const valueColumns = ["baseline", "submitted", "current"] as const;
type Parameter = { id: string; name: string; value: string; enabled: boolean };

function isParameter(value: unknown): value is Parameter {
  return !!value && typeof value === "object" && "id" in value && typeof value.id === "string"
    && "name" in value && typeof value.name === "string" && "value" in value && typeof value.value === "string"
    && "enabled" in value && typeof value.enabled === "boolean";
}

const changedParameters = computed(() => {
  if (!conflict.value?.field || !parameterFields.has(conflict.value.field) || !details.value) return null;
  const versions = valueColumns.map(column => {
    const value = details.value?.[column];
    return new Map((Array.isArray(value) ? value.filter(isParameter) : []).map(row => [row.id, row]));
  });
  const ids = [...new Set(versions.flatMap(rows => [...rows.keys()]))];
  const changed = ids.filter(id => !versions.slice(1).every(rows => sameProjectSaveValue(versions[0]?.get(id), rows.get(id))));
  return versions.map(rows => changed.flatMap(id => {
    const row = rows.get(id);
    return row ? [{ ...row, name: redactAiText(row.name), value: conflict.value?.field === "cookies" ? "[REDACTED]" : String(safeAiValue(row.value, row.name)) }] : [];
  }));
});

const conflictField = computed(() => {
  const field = conflict.value?.field;
  const fieldKey = `onlineProjectUpdate.field.${field}`;
  return t(field && te(fieldKey) ? fieldKey : `onlineProjectUpdate.area.${conflict.value?.area ?? "api"}`);
});

function describeValue(value: unknown) {
  if (value === undefined || value === null) return t("onlineProjectUpdate.noValue");
  if (value === "") return t("onlineProjectUpdate.emptyValue");
  if (Array.isArray(value)) return t("onlineProjectUpdate.itemCount", { count: value.length });
  if (conflict.value?.field && safeTextFields.has(conflict.value.field) && typeof value === "string") return redactAiText(value);
  return t("onlineProjectUpdate.editorValue");
}

/** 保存结论的语义色：成功 / 失败 / 需要注意 / 进行中。 */
const feedbackTone = computed<"pass" | "fail" | "warn" | "info">(() => {
  const key = String(feedback.value?.disposition ?? feedback.value?.status ?? "");
  if (key === "rejected") return "fail";
  if (feedback.value?.retryKind) return "warn";
  if (["saved", "written", "converged", "recovered"].includes(key)) return "pass";
  if (key === "conflict" || key === "unknown" || key === "superseded") return "warn";
  return "info";
});
watch(() => props.subject, () => {
  if (feedbackTone.value === "pass") props.execution.dismissSaveFeedback();
});
let saving: { target: string; subject?: string } | undefined;
watch(feedback, (item, _, cleanup) => {
  if (item?.status === "saving") saving = { target: item.target, subject: props.subject };
  if (!item || feedbackTone.value !== "pass") return;
  if (saving && item.target === saving.target && saving.subject !== props.subject) {
    saving = undefined;
    props.execution.dismissSaveFeedback();
    return;
  }
  saving = undefined;
  const timer = setTimeout(() => {
    if (feedback.value === item && feedbackTone.value === "pass") props.execution.dismissSaveFeedback();
  }, 3600);
  cleanup(() => clearTimeout(timer));
}, { immediate: true, flush: "sync" });
const feedbackIcon = computed(() => feedbackTone.value === "pass" ? CheckCircleOutlined
  : feedbackTone.value === "fail" ? CloseCircleOutlined
    : feedbackTone.value === "warn" ? ExclamationCircleOutlined : InfoCircleOutlined);
const changeTone = (kind: string) => kind === "added" ? "pass" : kind === "removed" ? "fail" : "info";
</script>

<template>
  <div v-if="execution.hasProjectUpdates || feedback || execution.projectReadIssue" class="project-updates">
    <div v-if="execution.projectReadIssue === 'execution-requires-https'" class="update-line" data-tone="warn" role="status">
      <ExclamationCircleOutlined class="update-icon" aria-hidden="true" />
      <span class="update-text">{{ t('onlineProjectUpdate.httpLimits') }}</span>
    </div>
    <div v-if="execution.projectReadIssue === 'online-project-content-unavailable'" class="update-line" data-tone="warn" role="status" data-testid="online-update-unreadable">
      <ExclamationCircleOutlined class="update-icon" aria-hidden="true" />
      <span class="update-text">{{ t(execution.view?.project ? 'onlineProjectUpdate.contentUnavailable' : 'onlineProjectUpdate.initialContentUnavailable') }}</span>
      <a-button size="small" type="link" data-testid="online-update-retry" @click="execution.checkForUpdates()">{{ t('projectTools.retry') }}</a-button>
    </div>
    <div v-if="execution.hasProjectUpdates" class="update-line" data-tone="info" role="status" data-testid="online-project-updates">
      <CloudSyncOutlined class="update-icon" aria-hidden="true" />
      <span class="update-text">{{ t("onlineProjectUpdate.available") }}</span>
      <a-button size="small" type="link" class="update-action" data-testid="online-update-review" @click="execution.openUpdatePreview()">{{ t("onlineProjectUpdate.review") }}</a-button>
    </div>
    <div v-if="feedback" class="update-line" :data-tone="feedbackTone" :role="feedback.status === 'conflict' || feedback.status === 'rejected' ? 'alert' : 'status'" data-testid="online-asset-save-feedback">
      <component :is="feedbackIcon" class="update-icon" aria-hidden="true" />
      <span class="update-text">
        <span class="update-title">{{ t(`onlineProjectUpdate.save.${feedback.disposition ?? feedback.status}`, { name: feedback.target }) }}</span>
        <span v-if="feedback.references?.length" class="update-detail">
          {{ t("onlineDirectory.errors.referenced") }}
          <span v-for="reference in feedback.references" :key="reference.kind+reference.id" class="update-detail">
            {{ t("onlineDirectory.referenceKinds." + reference.kind) }} · {{ reference.name }}
          </span>
        </span>
        <span v-else-if="conflict" class="update-detail">{{ t(`onlineProjectUpdate.conflict.${conflict.reason}`, { field: conflictField }) }}</span>
        <span v-else-if="feedback.reason" class="update-detail">{{ t(`onlineProjectUpdate.rejected.${feedback.reason}`) }}</span>
        <span v-if="feedback.retryKind" class="update-detail">{{ t(`onlineProjectUpdate.retry.${feedback.retryKind}`) }}</span>
      </span>
      <a-button v-if="feedback.status === 'unknown'" size="small" class="update-action" data-testid="online-verify-save" @click="execution.verifyAssetSave()">{{ t("onlineProjectUpdate.verify") }}</a-button>
      <a-button v-else-if="feedback.status !== 'saving'" size="small" type="text" class="update-action" @click="execution.dismissSaveFeedback()">{{ t("onlineProjectUpdate.dismiss") }}</a-button>
      <DraftConflictReview v-if="feedback.review" :review="feedback.review" />
      <details v-if="conflict?.reason === 'same-field' && details" class="save-details">
        <summary>{{ t("onlineProjectUpdate.compare") }}</summary>
        <div class="compare-grid">
          <section v-for="(column, index) in valueColumns" :key="column" class="compare-cell">
            <span class="section-title">{{ t(`onlineProjectUpdate.${column}`) }}</span>
            <ul v-if="changedParameters?.[index]?.length" class="parameter-list">
              <li v-for="row in changedParameters[index]" :key="row.id">
                <strong class="mono">{{ row.name }}</strong>
                <span class="parameter-value">{{ row.enabled ? '' : t('onlineProjectUpdate.disabled') }}{{ row.value || t('onlineProjectUpdate.emptyValue') }}</span>
              </li>
            </ul>
            <p v-else class="muted compare-empty">{{ changedParameters ? t('onlineProjectUpdate.noValue') : describeValue(details[column]) }}</p>
          </section>
        </div>
      </details>
    </div>
  </div>
  <a-modal v-if="execution.updatePreview" open :title="t('onlineProjectUpdate.title')"
    data-testid="online-update-preview" @cancel="execution.closeUpdatePreview()">
    <template #footer>
      <a-button @click="execution.closeUpdatePreview()">{{ t('onlineProjectUpdate.later') }}</a-button>
      <a-button type="primary" data-testid="online-update-apply" @click="execution.applyUpdatePreview()">{{ t('onlineProjectUpdate.apply') }}</a-button>
    </template>
    <ul class="update-list" :aria-label="t('onlineProjectUpdate.title')">
      <li v-for="change in execution.updatePreview.changes" :key="change.id">
        <span class="pill" :class="'pill-' + changeTone(change.kind)">{{ t(`onlineProjectUpdate.kind.${change.kind}`) }}</span>
        <span class="change-body">
          <strong>{{ change.name }}</strong>
          <small>{{ t(`onlineProjectUpdate.asset.${change.asset}`) }}<template v-if="change.location"> · {{ change.location }}</template></small>
        </span>
      </li>
    </ul>
  </a-modal>
</template>

<style scoped src="../../styles/online-controls.css"></style>
<style scoped>
.project-updates { flex-shrink: 0; display: flex; flex-direction: column; gap: 1px; background: var(--border); border-bottom: 1px solid var(--border); }
.update-line { display: flex; align-items: center; gap: 6px 10px; flex-wrap: wrap; padding: 8px 12px; background: var(--bg); color: var(--text); overflow-wrap: anywhere; }
.update-line[data-tone="info"] { box-shadow: inset 3px 0 var(--info); }
.update-line[data-tone="warn"] { box-shadow: inset 3px 0 var(--warn); }
.update-line[data-tone="fail"] { box-shadow: inset 3px 0 var(--fail); }
.update-line[data-tone="pass"] { box-shadow: inset 3px 0 var(--pass); }
.update-icon { flex: none; font-size: 14px; color: var(--text-muted); }
.update-line[data-tone="info"] .update-icon { color: var(--info); }
.update-line[data-tone="warn"] .update-icon { color: var(--warn); }
.update-line[data-tone="fail"] .update-icon { color: var(--fail); }
.update-line[data-tone="pass"] .update-icon { color: var(--pass); }
.update-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 240px; font-size: var(--font-size-md); }
.update-title { font-weight: 600; }
.update-detail { color: var(--text-muted); font-size: var(--font-size-sm); }
.update-action { flex: none; margin-inline-start: auto; }
.save-details { width: 100%; margin-top: 4px; border-top: 1px solid var(--divider); padding-top: 6px; }
.save-details summary { cursor: pointer; color: var(--text-muted); font-size: var(--font-size-sm); }
.compare-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 8px 16px; margin-top: 8px; }
.compare-cell { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--subtle); }
.compare-cell .section-title { margin: 0; }
.compare-empty { margin: 0; font-size: var(--font-size-sm); }
.parameter-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 4px; }
.parameter-list li { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.parameter-value { color: var(--text-muted); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.update-list { list-style: none; padding: 0; margin: 0; max-height: min(50vh, 360px); overflow: auto; }
.update-list li { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: start; gap: 12px; border-bottom: 1px solid var(--divider); padding: 8px 0; overflow-wrap: anywhere; }
.update-list li:last-child { border-bottom: 0; }
.update-list li:hover { background: var(--hover); }
.update-list .pill { margin-top: 1px; }
.change-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.change-body strong { font-weight: 600; }
.update-list small { color: var(--text-muted); font-size: var(--font-size-sm); }
.update-line :deep(.ant-btn) { min-height: 24px; height: 24px; padding: 0 8px; font-size: var(--font-size-sm); border-radius: var(--radius-sm); }
.update-line :deep(.ant-btn-link), .update-line :deep(.ant-btn-text) { border-color: transparent; background: transparent; box-shadow: none; color: var(--accent); }
.update-line :deep(.ant-btn-link:hover:not(:disabled)), .update-line :deep(.ant-btn-text:hover:not(:disabled)) { border-color: transparent; background: var(--accent-weak); color: var(--accent); }
</style>
