<script setup lang="ts">
import { computed } from "vue";
import { Button as AButton, Modal as AModal } from "ant-design-vue";
import { useI18n } from "vue-i18n";
import type { LocalWorkspaceFailureReason, WorkspaceObservationResult } from "../../../shared/workspace-refresh.js";
import type { WorkspaceObservedAssetChange } from "../../../shared/workspace-refresh.js";
import { CloudDownloadOutlined, ExclamationCircleOutlined } from "@ant-design/icons-vue";

const props = defineProps<{
  observation: WorkspaceObservationResult | null;
  preview: WorkspaceObservationResult | null;
  issue: LocalWorkspaceFailureReason | null;
  applyIssue: LocalWorkspaceFailureReason | null;
  applying: boolean;
  previewStale: boolean;
}>();
const emit = defineEmits<{ review: []; apply: []; close: [] }>();
const { t } = useI18n();
/** 纯展示：变更计数摘要；不改变观察结果、预览或应用时序。 */
const KIND_ORDER = ["added", "modified", "removed"] as const;
function changeSummary(change: { changes: WorkspaceObservedAssetChange[] }): Array<{ kind: WorkspaceObservedAssetChange["kind"]; count: number }> {
  return KIND_ORDER
    .map((kind) => ({ kind, count: change.changes.filter((item) => item.kind === kind).length }))
    .filter((entry) => entry.count > 0);
}
const totalChanges = computed(() => (props.preview?.changes ?? []).reduce((total, change) => total + change.changes.length, 0));
const notice = computed(() => {
  const changes = props.observation?.changes ?? [];
  const projects = changes.filter(change => change.project);
  if (changes.length === 1 && projects.length === 1) {
    const { name, groupName } = projects[0]!;
    return groupName ? t("diskUpdate.singleGroupedProject", { name, group: groupName }) : t("diskUpdate.singleProject", { name });
  }
  if (projects.length && projects.length === changes.length) return t("diskUpdate.multipleProjects", { count: projects.length });
  return t("diskUpdate.workspace");
});
</script>

<template>
  <div v-if="observation" class="disk-update" role="status" data-testid="workspace-disk-update">
    <CloudDownloadOutlined class="disk-update-icon" />
    <span class="disk-update-text">{{ notice }}</span>
    <a-button type="link" size="small" data-testid="workspace-disk-update-review" @click="emit('review')">{{ t('onlineProjectUpdate.review') }}</a-button>
  </div>
  <div v-if="issue" class="disk-update disk-issue" role="status" data-testid="workspace-disk-observation-issue">
    <ExclamationCircleOutlined class="disk-update-icon" />
    <span class="disk-update-text">{{ t(`diskRefresh.error.${issue}`) }}</span>
  </div>
  <a-modal v-if="preview" open :title="t('diskUpdate.title')" :mask-closable="!applying" :closable="!applying" :keyboard="!applying"
    @cancel="emit('close')">
    <p v-if="previewStale" role="status" class="du-alert tone-warn" data-testid="workspace-disk-update-stale">{{ t('diskUpdate.previewStale') }}</p>
    <p v-if="applyIssue" role="alert" class="du-alert tone-error">{{ t(`diskRefresh.error.${applyIssue}`) }}</p>
    <p v-if="!preview.changes.length" class="du-empty">{{ t('diskUpdate.noChanges') }}</p>
    <p v-else class="du-total">{{ t('onlineProjectUpdate.itemCount', { count: totalChanges }) }}</p>
    <div class="disk-change-list" data-testid="workspace-disk-update-preview">
      <section v-for="change in preview.changes" :key="change.project ? JSON.stringify(change.project) : 'workspace'" class="du-group">
        <header class="du-group-head">
          <span class="du-kind" :class="`kind-${change.kind}`">{{ t(`onlineProjectUpdate.kind.${change.kind}`) }}</span>
          <h3 class="du-group-name">{{ change.name }}</h3>
          <small v-if="change.groupName" class="du-group-parent">· {{ change.groupName }}</small>
          <span class="du-counts">
            <span v-for="entry in changeSummary(change)" :key="entry.kind" class="du-count" :class="`kind-${entry.kind}`">{{ t(`onlineProjectUpdate.kind.${entry.kind}`) }} {{ entry.count }}</span>
          </span>
        </header>
        <ul v-if="change.changes.length" class="du-list">
          <li v-for="asset in change.changes" :key="asset.id">
            <span class="du-kind" :class="`kind-${asset.kind}`">{{ t(`onlineProjectUpdate.kind.${asset.kind}`) }}</span>
            <span class="du-asset">{{ t(`onlineProjectUpdate.asset.${asset.asset}`) }}</span>
            <strong class="du-name">{{ asset.name }}</strong>
            <span v-if="asset.location" class="du-location">{{ asset.location }}</span>
          </li>
        </ul>
      </section>
    </div>
    <template #footer>
      <a-button :disabled="applying" @click="emit('close')">{{ t('onlineProjectUpdate.later') }}</a-button>
      <a-button type="primary" :loading="applying" :disabled="!preview.changes.length" data-testid="workspace-disk-update-apply" @click="emit('apply')">
        {{ t('diskUpdate.apply') }}
      </a-button>
    </template>
  </a-modal>
</template>

<style scoped>
.disk-update {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex-shrink: 0;
  padding: 6px 12px; background: var(--info-weak); color: var(--text);
  border-bottom: 1px solid var(--info-border); font-size: var(--font-size-sm); overflow-wrap: anywhere;
}
.disk-update.disk-issue { background: var(--fail-weak); border-bottom-color: var(--fail-border); }
.disk-update-icon { color: var(--info); }
.disk-issue .disk-update-icon { color: var(--fail); }
.disk-update-text { flex: 1 1 auto; min-width: 0; }

.du-alert { margin: 0 0 10px; padding: 8px 10px; border: 1px solid var(--border); border-radius: var(--radius-md); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.du-alert.tone-warn { background: var(--warn-weak); border-color: var(--warn-border); color: var(--warn); }
.du-alert.tone-error { background: var(--fail-weak); border-color: var(--fail-border); color: var(--fail); }
.du-empty { margin: 0; padding: 12px; border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-sm); }
.du-total { margin: 0 0 8px; color: var(--text-muted); font-size: var(--font-size-sm); font-variant-numeric: tabular-nums; }

.disk-change-list { max-height: min(50vh, 360px); overflow: auto; }
.du-group { padding: 8px 0; border-bottom: 1px solid var(--border); }
.du-group:last-child { border-bottom: 0; }
.du-group-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; overflow-wrap: anywhere; }
.du-group-name { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.du-group-parent { color: var(--text-muted); }
.du-counts { display: inline-flex; gap: 8px; flex-wrap: wrap; margin-inline-start: auto; }
.du-count { color: var(--text-muted); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums; }
.du-count.kind-added { color: var(--pass); }
.du-count.kind-modified { color: var(--info); }
.du-count.kind-removed { color: var(--fail); }

.du-kind {
  display: inline-flex; align-items: center; justify-content: center; min-width: 34px;
  padding: 0 6px; border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted);
  font-size: var(--font-size-xs); font-weight: 600; white-space: nowrap;
}
.du-kind.kind-added { background: var(--pass-weak); color: var(--pass); }
.du-kind.kind-modified { background: var(--info-weak); color: var(--info); }
.du-kind.kind-removed { background: var(--fail-weak); color: var(--fail); }

.du-list { list-style: none; margin: 4px 0 0; padding: 0; display: flex; flex-direction: column; }
.du-list li { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; min-height: 30px; padding: 4px 0; border-bottom: 1px solid var(--divider); overflow-wrap: anywhere; }
.du-list li:last-child { border-bottom: 0; }
.du-asset { min-width: 44px; color: var(--text-muted); font-size: var(--font-size-xs); }
.du-name { font-weight: 600; }
.du-location { color: var(--text-muted); font-family: var(--font-mono); font-size: var(--font-size-xs); }
</style>
