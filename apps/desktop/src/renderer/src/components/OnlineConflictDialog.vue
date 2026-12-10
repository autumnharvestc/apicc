<script setup lang="ts">
import { useI18n } from "vue-i18n";
import { Button as AButton, Modal as AModal, Typography as ATypography } from "ant-design-vue";
import type { createOnlineStore } from "../stores/online.js";

const ATypographyText = ATypography.Text;
const ATypographyParagraph = ATypography.Paragraph;

/**
 * 在线推送冲突对话框（M3-B 任务 3，简报裁定 C）：putFile 409 → 冲突态入 store →
 * 本对话框呈现服务端当前版本/hash，两选项：
 * - 「拉取覆盖我的」→ getFiles 重取并重新渲染（对话框选择即丢弃本地编辑的确认）；
 * - 「放弃」→ 仅清冲突态，本地编辑缓冲保留（可继续修改或再推）。
 * a-modal 传送门渲染于 body（测试经 body 作用域查询，先例同 ConfirmDialog）。
 *
 * 表现层（front-rebuild）：标题 + 一句话说明 + 左右对照卡片（本地 / 服务器），
 * 页脚唯一主按钮为「拉取覆盖我的」；「放弃」按危险操作使用 --fail 系，并在正文写明两者后果。
 */
const props = defineProps<{
  online: ReturnType<typeof createOnlineStore>;
}>();
const { t } = useI18n();

/** 本地缓冲的基线版本（与服务器当前版本对照；无缓冲时按未采集展示）。 */
function localVersion(): number | null {
  const workspaceId = props.online.activeWorkspaceId;
  const path = props.online.editorPath;
  if (!workspaceId || !path) return null;
  return props.online.sessions[workspaceId]?.buffers[path]?.version ?? null;
}

async function onPullOverwrite() {
  await props.online.conflictPullOverwrite();
}

function onDiscard() {
  props.online.conflictDiscard();
}
</script>

<template>
  <a-modal
    v-if="online.conflict"
    :open="true"
    :title="t('online.conflictTitle')"
    :width="560"
    :closable="false"
    :keyboard="false"
    :mask-closable="false"
    data-testid="online-conflict-dialog"

  >
    <div class="conflict-body">
      <a-typography-paragraph class="conflict-lead" data-testid="online-conflict-text">
        {{ t("online.conflictText", { version: online.conflict.currentVersion }) }}
      </a-typography-paragraph>

      <div class="conflict-compare">
        <section class="compare-card">
          <div class="compare-head">
            <span class="compare-label">{{ t("online.conflictLocalTitle") }}</span>
            <span class="pill pill-info">{{ t("online.exitHasDraft") }}</span>
          </div>
          <dl class="compare-facts">
            <div class="compare-fact">
              <dt>{{ t("onlineExecution.version") }}</dt>
              <dd class="num mono">{{ localVersion() ?? t("onlineExecution.notCollected") }}</dd>
            </div>
          </dl>
        </section>

        <section class="compare-card compare-server">
          <div class="compare-head">
            <span class="compare-label">{{ t("online.conflictServerTitle") }}</span>
            <span class="pill pill-warn">{{ t("online.conflictTitle") }}</span>
          </div>
          <dl class="compare-facts">
            <div class="compare-fact">
              <dt>{{ t("onlineExecution.version") }}</dt>
              <dd class="num mono">{{ online.conflict.currentVersion }}</dd>
            </div>
            <div class="compare-fact">
              <dt>{{ t("online.conflictHashLabel") }}</dt>
              <dd class="mono compare-hash" data-testid="online-conflict-hash">{{ online.conflict.currentHash ?? t("onlineExecution.notCollected") }}</dd>
            </div>
          </dl>
        </section>
      </div>

      <p class="conflict-consequence">{{ t("online.conflictConsequence") }}</p>
    </div>
    <template #footer>
      <a-button danger data-testid="online-conflict-discard" @click="onDiscard">{{ t("online.conflictDiscard") }}</a-button>
      <a-button type="primary" data-testid="online-conflict-pull" @click="onPullOverwrite">
        {{ t("online.conflictPull") }}
      </a-button>
    </template>
  </a-modal>
</template>

<style scoped>
.conflict-body { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.conflict-lead { margin: 0; color: var(--text-secondary); font-size: var(--font-size-md); line-height: 1.6; }
.conflict-compare { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
.compare-card { display: flex; flex-direction: column; gap: 8px; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--subtle); }
.compare-server { border-color: var(--warn-border); background: var(--warn-weak); }
.compare-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.compare-label { font-size: var(--font-size-xs); font-weight: 600; letter-spacing: .02em; color: var(--text-muted); }
.compare-facts { display: flex; flex-direction: column; gap: 6px; margin: 0; }
.compare-fact { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.compare-fact dt { flex: none; font-size: var(--font-size-sm); color: var(--text-muted); }
.compare-fact dd { margin: 0; min-width: 0; overflow-wrap: anywhere; font-size: var(--font-size-md); }
.compare-hash { font-size: var(--font-size-sm); }
.conflict-consequence { margin: 0; padding: 8px 10px; border-left: 3px solid var(--fail); border-radius: var(--radius-sm); background: var(--fail-weak); color: var(--text); font-size: var(--font-size-sm); line-height: 1.6; }
.pill { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--bg); color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; line-height: 1; white-space: nowrap; }
.pill-info { color: var(--info); background: var(--info-weak); border-color: var(--info-border); }
.pill-warn { color: var(--warn); background: var(--warn-weak); border-color: var(--warn-border); }
@media (max-width: 520px) { .conflict-compare { grid-template-columns: minmax(0, 1fr); } }
</style>
