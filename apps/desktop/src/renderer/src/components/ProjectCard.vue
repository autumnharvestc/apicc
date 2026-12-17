<script setup lang="ts">
import { computed, ref, useId } from "vue";
import { useI18n } from "vue-i18n";
import { Tooltip as ATooltip } from "ant-design-vue";
import { PushpinFilled, PushpinOutlined, CloseOutlined, EllipsisOutlined, FolderOpenOutlined } from "@ant-design/icons-vue";
import ActionMenu from "./ActionMenu.vue";

/**
 * 项目卡片（主页右栏网格；轨三）：字母头像 + 项目名 + 分组/接口数等次要信息 +
 * 悬停或键盘聚焦才显形的行内动作（固定 / 打开 / 更多）。
 * 点击卡片主体 = 打开项目；键盘经「项目名」按钮进入（整卡在 :focus-within 时给出焦点环）。
 * 头像与状态一律消费 theme.css 语义令牌（亮暗双主题成立），不写死颜色。
 */
const props = defineProps<{
  projectId: string;
  projectName: string;
  groupName?: string;
  opened?: boolean;
  pinned?: boolean;
  recent?: boolean;
  navigable?: boolean;
  active?: boolean;
  /** 纯展示卡片（终审 Important 1 ②主页在线项目卡片）：重命名/克隆/移动/删除是本地目录
   * 管理动作，在线项目无对应能力——隐藏全部行内动作，卡片点击=打开（成签）。 */
  plain?: boolean;
  /** 项目下的接口数量（展示层统计，来自工作区树）；缺省则不显示该行。 */
  apiCount?: number;
}>();
const emit = defineEmits<{
  (e: "open"): void;
  (e: "rename"): void;
  (e: "clone"): void;
  (e: "move"): void;
  (e: "remove"): void;
  (e: "pin"): void;
  (e: "forget"): void;
}>();
const { t } = useI18n();
const groupDescriptionId = useId();
const clipped=ref(false);
function checkName(event:Event){
  const label=(event.currentTarget as HTMLElement).querySelector("span");
  clipped.value=!!label && (label.scrollHeight>label.clientHeight||label.scrollWidth>label.clientWidth);
}
const actions = computed(() => [
  { key: "rename", label: t("home.renameProject"), testId: "project-menu-rename" },
  { key: "clone", label: t("home.cloneProject"), testId: "project-menu-clone" },
  { key: "move", label: t("home.moveProject"), testId: "project-menu-move" },
  { key: "remove", label: t("home.deleteProject"), testId: "project-menu-delete", danger: true },
]);

function onAction(key: string) {
  if (props.plain) return;
  if (key === "rename") emit("rename");
  if (key === "clone") emit("clone");
  if (key === "move") emit("move");
  if (key === "remove") emit("remove");
}

const avatarChar = computed(() => (props.projectName || "?").slice(0, 1).toUpperCase());
</script>

<template>
  <article
    class="project-card"
    :class="{ active }"
    :data-testid="`project-card-${projectId}`"
    @click="emit('open')"
  >
    <div class="card-top">
      <span class="avatar" aria-hidden="true">{{ avatarChar }}</span>
      <div class="card-head">
        <a-tooltip :title="clipped?projectName:undefined" :trigger="['hover', 'focus']">
          <button
            type="button"
            class="card-name" @mouseenter="checkName" @focus="checkName"
            :title="projectName"
            :aria-describedby="groupName ? groupDescriptionId : undefined"
            @click.stop="emit('open')"
          ><span>{{ projectName }}</span></button>
        </a-tooltip>
        <div v-if="groupName || apiCount !== undefined" class="card-meta">
          <a-tooltip v-if="groupName" :title="groupName" :trigger="['hover', 'focus']" placement="bottom">
            <span :id="groupDescriptionId" class="project-group" :title="groupName" tabindex="0">{{ groupName }}</span>
          </a-tooltip>
          <span v-if="apiCount !== undefined" class="card-count">{{ t("home.projectApiCount", { count: apiCount }) }}</span>
        </div>
      </div>
    </div>
    <div v-if="opened || !plain || navigable" class="card-foot" :class="{ 'has-actions': !plain }">
      <span v-if="opened" class="card-badge" :title="t('home.projectOpened')">{{ t("home.projectOpened") }}</span>
    </div>
    <slot name="tags" />
    <span v-if="!plain || navigable" class="card-actions" @click.stop>
      <button v-if="navigable" type="button" class="card-icon-btn" :class="{'pinned':pinned}" data-testid="home-pin" :aria-pressed="!!pinned"
        :aria-label="t(pinned?'quality.unpin':'quality.pin')" :title="t(pinned?'quality.unpin':'quality.pin')" @click="emit('pin')">
        <PushpinFilled v-if="pinned"/><PushpinOutlined v-else/>
      </button>
      <button v-if="recent" type="button" class="card-icon-btn" data-testid="home-forget"
        :aria-label="t('quality.forget')" :title="t('quality.forget')" @click="emit('forget')"><CloseOutlined/></button>
      <button
        type="button"
        class="card-icon-btn"
        :aria-label="t('home.openProject')"
        :title="t('home.openProject')"
        data-testid="project-card-open"
        @click="emit('open')"
      ><FolderOpenOutlined /></button>
      <ActionMenu v-if="!plain" test-id="project-card-more" :label="t('home.projectActions', { name: projectName })" :items="actions" @select="onAction">
        <EllipsisOutlined />
      </ActionMenu>

    </span>
  </article>
</template>

<style scoped>
.project-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  min-height: 108px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  text-align: start;
  transition: border-color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-base, 180ms) var(--ease-std, ease);
}
.project-card:hover {
  border-color: var(--accent-border);
  box-shadow: var(--shadow-sm);
}
.project-card:focus-within {
  border-color: var(--accent-border);
  box-shadow: var(--shadow-sm), 0 0 0 2px var(--focus-ring);
}
.project-card.active {
  border-color: var(--accent-border);
  box-shadow: var(--shadow-xs), inset 3px 0 0 var(--accent);
}
.project-card.active .card-name { color: var(--accent); }
.card-top {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-width: 0;
}
.avatar {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border: 1px solid var(--accent-border);
  border-radius: var(--radius-md, 8px);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: 14px;
  font-weight: 600;
}
.card-head {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.card-name {
  width: 100%;
  min-height: 20px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs, 4px);
  background: transparent;
  color: var(--text);
  font-family: inherit;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.35;
  text-align: start;
  cursor: pointer;
  transition: color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.card-name:hover { color: var(--accent); }
.card-name span {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.card-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.project-group,
.card-count {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-muted);
  font-size: 12px;
}
.card-count {
  flex: none;
  font-variant-numeric: tabular-nums;
}
.card-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 18px;
  margin-top: auto;
}
.card-foot.has-actions { padding-inline-end: 96px; }
.card-badge {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border: 1px solid var(--info-border);
  border-radius: var(--radius-full, 999px);
  background: var(--info-weak);
  color: var(--info);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
}
/* 行内动作：默认隐藏，悬停或键盘聚焦时出现 */
.card-actions {
  position: absolute;
  z-index: 1;
  inset-inline-end: 8px;
  bottom: 8px;
  display: flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-fast, 110ms) var(--ease-std, ease);
}
.project-card:hover .card-actions,
.project-card:focus-within .card-actions,
.card-actions:has([aria-expanded="true"]) {
  opacity: 1;
  pointer-events: auto;
}
.card-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.card-icon-btn:hover { background: var(--hover); color: var(--text); }
.card-icon-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.card-actions:has(.pinned){opacity:1;pointer-events:auto}
.card-icon-btn.pinned { color:var(--accent); }
.project-card:has([data-testid="home-forget"]) .card-foot { padding-inline-end:124px; }
.card-actions :deep(.menu-trigger) {
  width: 30px;
  height: 30px;
  padding: 0;
}
@media (hover: none) {
  .card-actions { opacity: 1; pointer-events: auto; }
}
@media (forced-colors: active) {
  .project-card.active { border: 1px solid Highlight; }
}
</style>
