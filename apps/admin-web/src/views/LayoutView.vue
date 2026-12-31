<script setup lang="ts">
import ProjectContext from "../components/ProjectContext.vue";
import type { OrgStore } from "../stores/org.js";
import { provideAccessGuard } from "../composables/accessGuard.js";
/**
 * 布局壳（front-rebuild 重做表现层）：左侧导航（工作区 / 工作区设置 / 平台三组）+ 顶栏
 * （当前工作区上下文、语言、当前用户、登出）+ 内容区。
 * 入口可见性规则保持不变：成员/项目 ACL 等管理入口仅当前选中工作区 myRole ∈ {OWNER, ADMIN}
 * 且详情已拉取时可见（防闪烁，裁定 A/C）；组织管理入口所有成员可读（页面内操作再按角色显隐）；
 * 用户管理等平台入口仅 session.role === SUPERADMIN 可见。
 * 工作区上下文：路由参数驱动的选中（watch :id → workspaces.select）+ 列表行点选（不换页）。
 * 组件内零工厂调用：session/workspaces 经路由 props 注入。
 */
import { computed, h, watch, ref } from "vue";
import brandIcon from "../../../brand/icon-64.png";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { Button as AButton, Layout as ALayout, Menu as AMenu, MenuItem as AMenuItem, MenuItemGroup as AMenuItemGroup } from "ant-design-vue";
import {
  ApartmentOutlined,
  AppstoreOutlined,
  BellOutlined,
  ClusterOutlined,
  ControlOutlined,
  FolderOutlined,
  SafetyCertificateOutlined,
  ScheduleOutlined,
  ShareAltOutlined,
  SyncOutlined,
  TeamOutlined,
  UserOutlined,
} from "@ant-design/icons-vue";
import type { SessionStore } from "../stores/session.js";
import type { WorkspacesStore } from "../stores/workspaces.js";
import { setAdminLocale } from "../i18n/index.js";

const ALayoutSider = ALayout.Sider;
const ALayoutHeader = ALayout.Header;
const ALayoutContent = ALayout.Content;

const props = defineProps<{ session: SessionStore; org: OrgStore; workspaces: WorkspacesStore }>();
const { t, te, locale } = useI18n({ useScope: "global" });
const route = useRoute();
const router = useRouter();
watch(()=>props.workspaces.current?.id,ws=>{
  if(ws&&props.session.user)localStorage.setItem('apicc.admin.workspace.'+props.session.user.id,ws);
});
const menuOpen=ref(false);
const toggle=ref<HTMLButtonElement>();
watch(()=>route.fullPath,()=>{menuOpen.value=false});
function closeMenu(){menuOpen.value=false;toggle.value?.focus()}
const selectedKeys = computed(() => {
  const page = String(route.name ?? "");
  const menu: Record<string, string> = {
    "workspace-members": "members",
    "workspace-acl": "acl",
    "workspace-org": "org",
    "workspace-agents": "workspace-agents",
    "workspace-schedule-policy": "schedule-policy",
    "project-schedule-policy": "schedule-policy",
    "project-schedule-grants": "org",
    "project-automation": "org",
    "workspace-operations":"operations",
    "project-operations":"operations",
    "workspace-ai-policy":"ai-policy",
    "project-ai-policy":"ai-policy",
    "workspace-sync-policy": "sync-access",
    "project-sync-policy": "sync-access",
    "workspace-sync-access": "sync-access",
    "project-sync-access": "sync-access",
    "workspace-notification-channels": "notification-channels",
    "workspace-collaboration": "collaboration-workspace",
    "project-collaboration": "collaboration-workspace",
    "platform-collaboration": "collaboration-platform",
  };
  return [menu[page] ?? page];
});

/** 管理入口可见性：选中工作区详情已拉取且 myRole ∈ {OWNER, ADMIN}（裁定 A；D6 后端 403 为准）。 */
const manageVisible = computed(() => {
  const current = props.workspaces.current;
  return current !== null && (current.myRole === "OWNER" || current.myRole === "ADMIN");
});

/** 角色显示名：复用 adminRoles.*，缺键回退原枚举（与各业务视图同口径）。 */
const roleLabel = (role: string): string => (te(`adminRoles.${role}`) ? t(`adminRoles.${role}`) : role);

/** 顶栏头像首字（纯展示，不参与任何判定）。 */
const userInitial = computed(() => {
  const name = props.session.user?.displayName ?? "";
  return name.trim().charAt(0).toUpperCase() || "?";
});

const iconWorkspaces = h(AppstoreOutlined);
const iconMembers = h(TeamOutlined);
const iconAcl = h(SafetyCertificateOutlined);
const iconOrg = h(ApartmentOutlined);
const iconUsers = h(UserOutlined);
const iconAgents = h(ClusterOutlined);
const iconSchedule = h(ScheduleOutlined);
const iconSync = h(SyncOutlined);
const iconSyncAccess = h(FolderOutlined);
const iconChannels = h(BellOutlined);
const iconScheduler = h(ControlOutlined);
const iconCollaboration = h(ShareAltOutlined);

// 路由参数驱动的选中：直达 /workspaces/:id/members|acl 时按 :id 拉详情（菜单显隐随之更新）。
watch(
  () => route.params.id,
  (id) => {
    if (typeof id === "string" && id !== "" && props.workspaces.current?.id !== id) {
      void props.workspaces.select(id);
    }
  },
  { immediate: true },
);

function goWorkspaces(): void {
  void router.push({ name: "workspaces" });
}

function goMembers(): void {
  const current = props.workspaces.current;
  if (current) void router.push(`/workspaces/${encodeURIComponent(current.id)}/members`);
}

function goAcl(): void {
  const current = props.workspaces.current;
  if (current) void router.push(`/workspaces/${encodeURIComponent(current.id)}/acl`);
}

/** 组织管理（任务 6）：所有成员可读（页面内操作按钮按 myRole ADMIN+ 显隐）。 */
function goOrg(): void {
  const current = props.workspaces.current;
  if (current) void router.push(`/workspaces/${encodeURIComponent(current.id)}/org`);
}

function goUsers(): void {
  void router.push({ name: "users" });
}

const allowLogout = provideAccessGuard();
async function onLogout(): Promise<void> {
  if (!await allowLogout()) return;
  await props.session.logout();
  await router.push({ name: "login" });
}

function onLocaleChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  if (value === "zh-CN" || value === "en") setAdminLocale(locale, value);
}
</script>

<template>
  <a-layout class="layout" data-testid="layout-view" @keydown.esc="menuOpen && closeMenu()">
    <button class="mobile-nav" ref="toggle" :aria-expanded="menuOpen" aria-controls="admin-sidebar" @click="menuOpen=!menuOpen">
      <span aria-hidden="true">{{ menuOpen ? '×' : '☰' }}</span>
      <img :src="brandIcon" width="24" height="24" alt="" /> {{ t("app.title") }}
    </button>
    <a-layout-sider theme="light" id="admin-sidebar" class="sider" :class="{'mobile-open':menuOpen}" :width="232">
      <div class="brand" data-testid="layout-brand">
        <img :src="brandIcon" width="26" height="26" alt="" />
        <span class="brand-name">{{ t("app.title") }}</span>
      </div>
      <a-menu mode="inline" :selected-keys="selectedKeys" data-testid="layout-menu">
        <a-menu-item-group :title="t('nav.groupWorkspace')">
          <a-menu-item key="workspaces" data-testid="menu-workspaces" :icon="iconWorkspaces" @click="goWorkspaces">
            {{ t("nav.workspaces") }}
          </a-menu-item>
          <a-menu-item v-if="manageVisible" key="members" data-testid="menu-members" :icon="iconMembers" @click="goMembers">
            {{ t("nav.members") }}
          </a-menu-item>
          <a-menu-item v-if="manageVisible" key="acl" data-testid="menu-acl" :icon="iconAcl" @click="goAcl">
            {{ t("nav.acl") }}
          </a-menu-item>
          <a-menu-item v-if="workspaces.current !== null" key="org" data-testid="menu-org" :icon="iconOrg" @click="goOrg">
            {{ t("nav.org") }}
          </a-menu-item>
        </a-menu-item-group>
        <a-menu-item-group v-if="manageVisible" :title="t('nav.groupSettings')">
          <a-menu-item key="workspace-agents" data-testid="menu-workspace-agents" :icon="iconAgents" @click="router.push({ name: 'workspace-agents', params: { id: workspaces.current!.id } })">
            {{ t("agents.workspaceTitle") }}
          </a-menu-item>
          <a-menu-item key="schedule-policy" data-testid="menu-schedule-policy" :icon="iconSchedule" @click="router.push(`/workspaces/${encodeURIComponent(workspaces.current!.id)}/schedule-policy`)">
            {{ t("scheduling.policyTitle") }}
          </a-menu-item>
          <a-menu-item key="operations" data-testid="menu-operations" :icon="iconAgents" @click="router.push({name:'workspace-operations',params:{id:workspaces.current!.id}})">{{t('team.operations')}}</a-menu-item>
          <a-menu-item key="ai-policy" data-testid="menu-ai-policy" :icon="iconSync" @click="router.push({name:'workspace-ai-policy',params:{id:workspaces.current!.id}})">{{t('scope.ai')}}</a-menu-item>
          <a-menu-item key="sync-access" data-testid="menu-sync-access" :icon="iconSyncAccess" @click="router.push({ name: 'workspace-sync-access', params: { id: workspaces.current!.id } })">
            {{ t("sync.accessTitle") }}
          </a-menu-item>
          <a-menu-item key="notification-channels" data-testid="menu-notification-channels" :icon="iconChannels" @click="router.push({ name: 'workspace-notification-channels', params: { id: workspaces.current!.id } })">
            {{ t("scheduling.channelsTitle") }}
          </a-menu-item>
          <a-menu-item key="collaboration-workspace" data-testid="menu-collaboration-workspace" :icon="iconCollaboration" @click="router.push({ name: 'workspace-collaboration', params: { id: workspaces.current!.id } })">
            {{ t("collaboration.policyTitle") }}
          </a-menu-item>
        </a-menu-item-group>
        <a-menu-item-group v-if="session.role === 'SUPERADMIN'" :title="t('nav.groupPlatform')">
          <a-menu-item key="users" data-testid="menu-users" :icon="iconUsers" @click="goUsers">
            {{ t("nav.users") }}
          </a-menu-item>
          <a-menu-item key="agents" data-testid="menu-agents" :icon="iconAgents" @click="router.push({ name: 'agents' })">
            {{ t("agents.title") }}
          </a-menu-item>
          <a-menu-item key="scheduler-control" data-testid="menu-scheduler-control" :icon="iconScheduler" @click="router.push({ name: 'scheduler-control' })">
            {{ t("scheduling.controlTitle") }}
          </a-menu-item>
          <a-menu-item key="collaboration-platform" data-testid="menu-collaboration-platform" :icon="iconCollaboration" @click="router.push({ name: 'platform-collaboration' })">
            {{ t("collaboration.deploymentTitle") }}
          </a-menu-item>
        </a-menu-item-group>
      </a-menu>
    </a-layout-sider>
    <a-layout>
      <a-layout-header class="header" data-testid="layout-header">
        <div class="context">
          <template v-if="workspaces.current">
            <span class="context-label">{{ t("nav.currentWorkspace") }}</span>
            <span class="context-name" :title="workspaces.current.name">{{ workspaces.current.name }}</span>
            <span class="pill pill-accent">{{ roleLabel(workspaces.current.myRole) }}</span>
          </template>
          <span v-else class="context-empty">{{ t("nav.noWorkspace") }}</span>
        </div>
        <div class="header-tools">
          <label class="locale-control">
            <span class="locale-label">{{ t("nav.language") }}</span>
            <select :value="locale" :aria-label="t('nav.language')" data-testid="layout-locale" @change="onLocaleChange">
              <option value="zh-CN">{{ t("nav.languageChinese") }}</option>
              <option value="en">{{ t("nav.languageEnglish") }}</option>
            </select>
          </label>
          <span class="user-chip">
            <span class="user-avatar" aria-hidden="true">{{ userInitial }}</span>
            <span class="user" data-testid="layout-user" :title="session.user?.displayName">{{ session.user?.displayName }}</span>
          </span>
          <a-button data-testid="menu-security" @click="router.push({name:'security'})">{{ t("identity.title") }}</a-button>
          <a-button data-testid="layout-logout" @click="onLogout">{{ t("nav.logout") }}</a-button>
        </div>
      </a-layout-header>
      <a-layout-content class="content">
        <div v-if="route.query.from==='desktop' && route.params.id" class="desktop-source" data-testid="desktop-policy-origin">
          <span>{{ locale.startsWith('zh') ? '来自桌面客户端' : 'Opened from desktop' }}</span>
          <span>{{ locale.startsWith('zh') ? '工作区' : 'Workspace' }} #{{route.params.id}}</span>
          <span v-if="route.params.projectId">{{ locale.startsWith('zh') ? '项目' : 'Project' }} #{{route.params.projectId}}</span>
          <span>{{ locale.startsWith('zh') ? '完成后请切回桌面客户端，刷新策略。' : 'Return to the desktop app and refresh the policy when done.' }}</span>
        </div>
        <ProjectContext :org="org" :workspace="workspaces.current?.id===route.params.id?workspaces.current?.name:undefined" :user="session.user?.id">
          <router-view/>
        </ProjectContext>
      </a-layout-content>
    </a-layout>
  </a-layout>
</template>

<style scoped>
.desktop-source {display:flex;flex-wrap:wrap;gap:4px 16px;overflow-wrap:anywhere;margin-bottom:14px;color:#485568;font-size:13px}
.layout {
  min-height: 100vh;
  min-width: 0;
}

.layout > :deep(.ant-layout) {
  min-width: 0;
}

.sider {
  background: var(--bg);
  border-right: 1px solid var(--border);
  position: sticky;
  top: 0;
  height: 100dvh;
  overflow-y: auto;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 56px;
  box-sizing: border-box;
  padding: 12px 16px;
  border-bottom: 1px solid var(--divider);
  font-weight: 600;
  font-size: var(--font-size-lg);
  color: var(--text);
}

.brand-name {
  min-width: 0;
  text-wrap: balance;
  line-height: 1.25;
}

.sider :deep(.ant-menu) {
  padding: 8px;
  border-inline-end: 0;
  background: transparent;
}

.sider :deep(.ant-menu-item-group-title) {
  padding: 12px 12px 4px;
  font-size: var(--font-size-xs);
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--text-subtle);
}

.sider :deep(.ant-menu-inline .ant-menu-item) {
  height: auto;
  min-height: 34px;
  line-height: 20px;
  margin: 2px 0;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  color: var(--text-secondary);
}

.sider :deep(.ant-menu-inline .ant-menu-item .ant-menu-title-content) {
  line-height: 20px;
}

.sider :deep(.ant-menu-item:hover) {
  background: var(--hover);
  color: var(--text);
}

.sider :deep(.ant-menu-item-selected) {
  background: var(--accent-weak);
  color: var(--accent);
  font-weight: 600;
}

.sider :deep(.ant-menu-item-selected::after) {
  display: none;
}

.sider :deep(.ant-menu-item-selected::before) {
  content: "";
  position: absolute;
  inset-inline-start: 0;
  top: 7px;
  bottom: 7px;
  width: 3px;
  border-radius: var(--radius-full);
  background: var(--accent);
}

.sider :deep(.ant-menu-title-content) {
  white-space: normal;
  overflow-wrap: anywhere;
}

.sider :deep(.ant-menu-item:focus-visible) {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}

.header {
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  height: 56px;
  line-height: normal;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 24px;
  position: sticky;
  top: 0;
  z-index: 10;
}

.context {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.context-label {
  flex: none;
  font-size: var(--font-size-sm);
  color: var(--text-muted);
}

.context-name {
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.context-empty {
  font-size: var(--font-size-sm);
  color: var(--text-subtle);
}

.pill {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  flex: none;
  border: 1px solid var(--accent-border);
  border-radius: var(--radius-full);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--font-size-xs);
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.header-tools {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
}

.locale-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--font-size-md);
}

.locale-control select {
  height: var(--control-height);
  border: 1px solid var(--border);
  border-radius: var(--control-radius);
  padding: 0 8px;
  background: var(--control-bg);
  color: inherit;
  font: inherit;
}

.user-chip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.user-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex: none;
  border-radius: var(--radius-full);
  background: var(--accent-weak);
  color: var(--accent);
  font-size: var(--font-size-sm);
  font-weight: 600;
}

.user {
  font-size: var(--font-size-md);
  min-width: 0;
  max-width: 40vw;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.content {
  padding: 24px;
  min-width: 0;
  overflow: hidden;
}

@media (max-width: 900px) {
  .content {
    padding: 16px;
  }

  .header {
    padding: 0 16px;
  }
}

.mobile-nav{display:none}
@media (max-width: 780px) {
  .layout { flex-direction:column; width:100% }
  .layout > :deep(.ant-layout) {width:100%}
  .mobile-nav{display:flex;align-items:center;gap:10px;padding:10px 16px;width:100%;background:var(--bg);color:inherit;border:0;border-bottom:1px solid var(--border);font-weight:600}
  .sider {
    display:none;
    position:static;
    width:100% !important;
    max-width:100% !important;
    min-width:0 !important;
    height:auto;
    max-height:55dvh;
    overflow-y:auto;
    flex:none !important;
  }
  .sider.mobile-open {display:block}
  .sider .brand {display:none}
  .header-tools,.context{flex:1 1 100%;min-width:0;flex-wrap:wrap;gap:8px}
  .context:empty{display:none}
  .content :deep(.page-head),.content :deep(.page-actions){flex-wrap:wrap}
  .content :deep(.admin-page){min-width:0;overflow-x:auto}
  .brand {
    font-size: var(--font-size-md);
    padding: 12px;
  }

  .content {
    padding: 10px;
  }

  .header {
    padding: 8px 10px;
    min-height: 56px;
    height: auto;
    flex-wrap: wrap;
    gap: 6px;
  }

  .locale-control {
    gap: 4px;
  }

  .locale-label,
  .context-label {
    display: none;
  }

  .user {
    max-width: 100px;
  }
}
</style>
