<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Alert as AAlert, Button as AButton, Modal as AModal, Typography as ATypography } from "ant-design-vue";
import { WORKSPACE_FILE_PATHS } from "@apitern/core/schema";
import type { ApiccApi } from "../../../shared/types.js";
import type { MigrationFileAction } from "../../../shared/online/types.js";
import type { createOnlineStore } from "../stores/online.js";

const ATypographyParagraph = ATypography.Paragraph;

/**
 * 在线工作区迁移向导（M3-B 任务 3，简报裁定 D）：
 * - 拉取到本地：wsPickDirectory 选目录 → store.migratePull（hash 比对跳过同内容 → 分批
 *   ≤200 取内容/落盘 → 新拉/更新/跳过计数 + 明细）。
 * - 推送到在线：选本地目录 → store.migratePush（新文件 baseVersion=0、变更带服务端 version
 *   走 batch、同 hash 跳过——从不盲目覆盖；冲突默认跳过并列出）→ 推送后树自动刷新。
 * - 进度按批次回传（store.migrationProgress），迁移中单活动（按钮禁用 + 防二次启动）。
 * store/api 经 props 注入（组合根一次装配；组件内零工厂调用）。
 *
 * 表现层（front-rebuild）：两个方向各一张分组卡片（标题 + 一句话说明 + 动作），
 * 结果以可扫读的计数胶囊 + 逐文件动作明细呈现（不堆 JSON），页脚只保留关闭。
 */
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
  api: ApiccApi;
  reportError: (e: unknown) => void;
  canMigrate?: () => boolean;
}>();
const { t } = useI18n();
const choosingDirectory = ref(false);
const migrationError = ref("");
let migrationAttempt = 0;
watch(() => [props.online.migrateDialogOpen, props.online.activeBaseUrl, props.online.activeWorkspaceId] as const, () => {
  migrationAttempt++;
  choosingDirectory.value = false;
  migrationError.value = "";
}, { flush: "sync" });

const result = computed(() => props.online.migrationResult);


/** 计数胶囊：按方向只展示相关计数（标签复用 online.action.*）。 */
const resultCounts = computed(() => {
  const r = result.value;
  if (!r) return [];
  const counts = r.direction === "pull"
    ? [
      { key: "pulled", label: t("online.action.pulled"), value: r.pulled },
      { key: "updated", label: t("online.action.updated"), value: r.updated },
      { key: "skipped", label: t("online.action.skipped"), value: r.skipped },
      { key: "failed", label: t("online.action.failed"), value: r.failed },
    ]
    : [
      { key: "pushed", label: t("online.action.pushed"), value: r.pushed },
      { key: "conflicts", label: t("online.action.conflict"), value: r.conflicts },
      { key: "skipped", label: t("online.action.skipped"), value: r.skipped },
      { key: "failed", label: t("online.action.failed"), value: r.failed },
    ];
  return counts;
});

/** 结果总体结论色：失败优先，其次冲突，其余为通过。 */
const resultTone = computed(() => {
  const r = result.value;
  if (!r) return "pill-info";
  if (r.failed > 0) return "pill-fail";
  if (r.conflicts > 0) return "pill-warn";
  return "pill-pass";
});

function actionText(action: MigrationFileAction): string {
  return t(`online.action.${action}`);
}

/** 逐文件动作徽标色调：跳过为中性、冲突为警告、失败/非法/无权限为失败。 */
function actionTone(action: MigrationFileAction): string {
  if (action === "pulled" || action === "pushed" || action === "updated") return "pill-pass";
  if (action === "conflict") return "pill-warn";
  if (action === "forbidden" || action === "invalid" || action === "failed") return "pill-fail";
  return "pill-info";
}

async function runMigrate(direction: "pull" | "push") {
  if (choosingDirectory.value || (props.canMigrate && !props.canMigrate())) return;
  const attempt = ++migrationAttempt;
  migrationError.value = "";
  choosingDirectory.value = true;
  let dir: string;
  try {
    dir = await props.api.wsPickDirectory();
  } catch (e) {
    if (attempt === migrationAttempt) props.reportError(e);
    return;
  } finally {
    if (attempt === migrationAttempt) choosingDirectory.value = false;
  }
  if (!dir || attempt !== migrationAttempt) return;
  if (props.canMigrate && !props.canMigrate()) return;
  try {
    if (direction === "pull") await props.online.migratePull(dir);
    else await props.online.migratePush(dir);
    if (attempt === migrationAttempt && props.online.error) {
      const message = props.online.error;
      migrationError.value = WORKSPACE_FILE_PATHS.every(path => message.includes(path))
        ? "diskRefresh.error.workspace-config-conflict" : "online.migrateFailed";
    }
  } catch (e) {
    props.reportError(e);
  }
}
</script>

<template>
  <a-modal
    v-if="online.migrateDialogOpen"
    :open="online.migrateDialogOpen"
    :title="t('online.migrateTitle')"
    :width="600"
    data-testid="online-migrate-dialog"
    @cancel="online.migrateDialogOpen = false"
  >
    <div class="migrate-body" data-testid="migrate-body">
      <a-alert v-if="migrationError" type="error" show-icon role="alert" data-testid="migrate-error" :message="t(migrationError)" />
      <!-- 拉取到本地 -->
      <section class="migrate-card">
        <div class="migrate-card-head">
          <span class="migrate-card-title">{{ t("online.migratePullTitle") }}</span>
        </div>
        <a-typography-paragraph class="migrate-desc">{{ t("online.migratePullDesc") }}</a-typography-paragraph>
        <a-button
          type="primary"
          data-testid="migrate-pull-btn"
          :disabled="online.migrating || choosingDirectory"
          @click="runMigrate('pull')"
        >
          {{ t("online.migratePick") }}
        </a-button>
      </section>

      <!-- 推送到在线 -->
      <section class="migrate-card">
        <div class="migrate-card-head">
          <span class="migrate-card-title">{{ t("online.migratePushTitle") }}</span>
        </div>
        <a-typography-paragraph class="migrate-desc">{{ t("online.migratePushDesc") }}</a-typography-paragraph>
        <a-button
          data-testid="migrate-push-btn"
          :disabled="online.migrating || choosingDirectory"
          @click="runMigrate('push')"
        >
          {{ t("online.migratePushPick") }}
        </a-button>
      </section>

      <!-- 进度（按批次）与结果清单 -->
      <div v-if="online.migrating" class="progress" data-testid="migrate-progress" role="status">
        <span class="spinner" aria-hidden="true" />
        <span>{{ t("online.migrating") }}</span>
        <span class="mono progress-count">{{ online.migrationProgress }}</span>
      </div>
      <template v-if="result">
        <section class="migrate-result" data-testid="migrate-result">
          <div class="result-head">
            <span class="pill" :class="resultTone">{{ result.direction === "pull" ? t("online.migratePullTitle") : t("online.migratePushTitle") }}</span>
          </div>
          <div class="result-counts">
            <div v-for="count in resultCounts" :key="count.key" class="count-chip" :class="'count-' + count.key">
              <span class="count-value num">{{ count.value }}</span>
              <span class="count-label">{{ count.label }}</span>
            </div>
          </div>
        </section>
        <div class="detail">
          <div class="detail-title">{{ t("online.resultDetail") }}</div>
          <ul class="detail-list" data-testid="migrate-result-list">
            <li v-for="(entry, index) in result.details" :key="`${entry.path}:${index}`">
              <span class="pill detail-action" :class="actionTone(entry.action)">{{ actionText(entry.action) }}</span>
              <span class="detail-path mono">{{ entry.path }}</span>
              <!-- 退化/冲突注记：孤儿退化按实体路径落盘、同名项目冲突后行者计 failed 时标注 -->
              <span v-if="entry.note" class="detail-note">{{ entry.note }}</span>
            </li>
          </ul>
        </div>
        <div class="hint" data-testid="migrate-done-hint">{{ t("online.migrateDoneHint") }}</div>
      </template>
    </div>
    <template #footer>
      <a-button data-testid="migrate-close" @click="online.migrateDialogOpen = false">{{ t("common.close") }}</a-button>
    </template>
  </a-modal>
</template>

<style scoped>
.migrate-body { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.migrate-card { display: flex; flex-direction: column; gap: 8px; align-items: flex-start; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.migrate-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; }
.migrate-card-title { font-size: var(--font-size-lg); font-weight: 600; color: var(--text); }
.migrate-desc { margin: 0; color: var(--text-secondary); font-size: var(--font-size-sm); line-height: 1.6; }
.progress { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid var(--accent-border); border-radius: var(--radius-sm); background: var(--accent-weak); color: var(--text); font-size: var(--font-size-sm); }
.spinner { width: 12px; height: 12px; flex: none; border: 2px solid var(--accent-border); border-top-color: var(--accent); border-radius: var(--radius-full); animation: migrate-spin 700ms linear infinite; }
@keyframes migrate-spin { to { transform: rotate(360deg); } }
.progress-count { font-family: var(--font-mono); font-weight: 600; }
.migrate-result { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
.result-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.result-counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(96px, 1fr)); gap: 8px; }
.count-chip { display: flex; flex-direction: column; gap: 2px; padding: 6px 10px; border-radius: var(--radius-sm); background: var(--subtle); }
.count-value { font-size: var(--font-size-xl); font-weight: 600; line-height: 1.2; }
.count-label { font-size: var(--font-size-xs); color: var(--text-muted); }
.count-failed .count-value { color: var(--fail); }
.count-conflicts .count-value { color: var(--warn); }
.detail { display: flex; flex-direction: column; gap: 6px; }
.detail-title { font-size: var(--font-size-xs); font-weight: 600; letter-spacing: .02em; color: var(--text-muted); }
.detail-list { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; max-height: 220px; overflow: auto; list-style: none; }
.detail-list li { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; padding: 4px 6px; border-radius: var(--radius-xs); }
.detail-list li:nth-child(odd) { background: var(--subtle); }
.detail-action { flex: none; }
.detail-path { min-width: 0; overflow-wrap: anywhere; font-size: var(--font-size-sm); }
.detail-note { flex: 1 0 100%; color: var(--text-muted); font-size: var(--font-size-xs); }
.hint { color: var(--text-muted); font-size: var(--font-size-sm); }
.pill { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; line-height: 1; white-space: nowrap; }
.pill-pass { color: var(--pass); background: var(--pass-weak); border-color: var(--pass-border); }
.pill-fail { color: var(--fail); background: var(--fail-weak); border-color: var(--fail-border); }
.pill-warn { color: var(--warn); background: var(--warn-weak); border-color: var(--warn-border); }
.pill-info { color: var(--info); background: var(--info-weak); border-color: var(--info-border); }
.pill-accent { color: var(--accent); background: var(--accent-weak); border-color: var(--accent-border); }
</style>
