<script setup lang="ts">
/**
 * 布局壳（M4-A 任务 3，任务 5/6 增补）：a-layout 侧栏（a-menu——工作区项常显；组织管理入口仅
 * 当前选中工作区已拉取详情时可见（所有成员可读，页面内操作按钮再按 myRole ADMIN+ 显隐，任务 6）；
 * 成员/项目 ACL 管理入口仅 myRole ∈ {OWNER, ADMIN} 可见，按 workspaces.current 动态，详情未拉取
 * 时隐藏防闪烁，裁定 C；「用户管理」入口仅 session.role === SUPERADMIN 可见——role 由 /me/login
 * 写入会话 store，规格 2026-09-08 §6）+ 顶栏（当前用户 displayName + 登出）。子路由挂内容区。
 * 工作区上下文：路由参数驱动的选中（watch :id → workspaces.select）+ 列表行点选（不换页，
 * 选中后菜单按角色出现）。组件内零工厂调用：session/workspaces 经路由 props 注入。
 */
import { computed, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter } from "vue-router";
import { Button as AButton, Layout as ALayout, Menu as AMenu, MenuItem as AMenuItem } from "ant-design-vue";
import type { SessionStore } from "../stores/session.js";
import type { WorkspacesStore } from "../stores/workspaces.js";
import { setAdminLocale } from "../i18n/index.js";

const ALayoutSider = ALayout.Sider;
const ALayoutHeader = ALayout.Header;
const ALayoutContent = ALayout.Content;

const props = defineProps<{ session: SessionStore; workspaces: WorkspacesStore }>();
const { t, locale } = useI18n({ useScope: "global" });
const route = useRoute();
const router = useRouter();
const selectedKeys=computed(()=>{
  const page=String(route.name??'');
  const menu:Record<string,string>={
    'workspace-members':'members','workspace-acl':'acl','workspace-org':'org',
    'workspace-agents':'workspace-agents','workspace-schedule-policy':'schedule-policy','project-schedule-policy':'schedule-policy','project-schedule-grants':'org',
    'workspace-sync-policy':'sync-policy','project-sync-policy':'sync-policy','workspace-sync-access':'sync-access','project-sync-access':'sync-access',
    'workspace-notification-channels':'notification-channels','workspace-collaboration':'collaboration-workspace','project-collaboration':'collaboration-workspace','platform-collaboration':'collaboration-platform',
  };
  return [menu[page]??page];
});

/** 管理入口可见性：选中工作区详情已拉取且 myRole ∈ {OWNER, ADMIN}（裁定 A；D6 后端 403 为准）。 */
const manageVisible = computed(() => {
  const current = props.workspaces.current;
  return current !== null && (current.myRole === "OWNER" || current.myRole === "ADMIN");
});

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

async function onLogout(): Promise<void> {
  await props.session.logout();
  await router.push({ name: "login" });
}

function onLocaleChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value;
  if (value === "zh-CN" || value === "en") setAdminLocale(locale, value);
}
</script>

<template>
  <a-layout class="layout" data-testid="layout-view">
    <a-layout-sider theme="light" class="sider">
      <div class="brand" data-testid="layout-brand">{{ t("app.title") }}</div>
      <a-menu mode="inline" :selected-keys="selectedKeys" data-testid="layout-menu">
        <a-menu-item key="workspaces" data-testid="menu-workspaces" @click="goWorkspaces">
          {{ t("nav.workspaces") }}
        </a-menu-item>
        <a-menu-item v-if="manageVisible" key="members" data-testid="menu-members" @click="goMembers">
          {{ t("nav.members") }}
        </a-menu-item>
        <a-menu-item v-if="manageVisible" key="acl" data-testid="menu-acl" @click="goAcl">
          {{ t("nav.acl") }}
        </a-menu-item>
        <a-menu-item v-if="workspaces.current !== null" key="org" data-testid="menu-org" @click="goOrg">
          {{ t("nav.org") }}
        </a-menu-item>
        <a-menu-item v-if="session.role === 'SUPERADMIN'" key="users" data-testid="menu-users" @click="goUsers">
          {{ t("nav.users") }}
        </a-menu-item>
        <a-menu-item v-if="session.role === 'SUPERADMIN'" key="agents" data-testid="menu-agents" @click="router.push({name:'agents'})">{{ t('agents.title') }}</a-menu-item>
        <a-menu-item v-if="manageVisible" key="workspace-agents" data-testid="menu-workspace-agents" @click="router.push({name:'workspace-agents',params:{id:workspaces.current!.id}})">{{ t('agents.workspaceTitle') }}</a-menu-item>
        <a-menu-item v-if="manageVisible" key="schedule-policy" data-testid="menu-schedule-policy" @click="router.push(`/workspaces/${encodeURIComponent(workspaces.current!.id)}/schedule-policy`)">{{ t('scheduling.policyTitle') }}</a-menu-item>
        <a-menu-item v-if="manageVisible" key="sync-policy" data-testid="menu-sync-policy" @click="router.push({name:'workspace-sync-policy',params:{id:workspaces.current!.id}})">{{t('sync.policyTitle')}}</a-menu-item>
        <a-menu-item v-if="manageVisible" key="sync-access" data-testid="menu-sync-access" @click="router.push({name:'workspace-sync-access',params:{id:workspaces.current!.id}})">{{t('sync.accessTitle')}}</a-menu-item>
        <a-menu-item v-if="manageVisible" key="notification-channels" data-testid="menu-notification-channels" @click="router.push({name:'workspace-notification-channels',params:{id:workspaces.current!.id}})">{{t('scheduling.channelsTitle')}}</a-menu-item>
        <a-menu-item v-if="session.role==='SUPERADMIN'" key="scheduler-control" data-testid="menu-scheduler-control" @click="router.push({name:'scheduler-control'})">{{t('scheduling.controlTitle')}}</a-menu-item>
        <a-menu-item v-if="manageVisible" key="collaboration-workspace" data-testid="menu-collaboration-workspace" @click="router.push({name:'workspace-collaboration',params:{id:workspaces.current!.id}})">{{t('collaboration.policyTitle')}}</a-menu-item>
        <a-menu-item v-if="session.role==='SUPERADMIN'" key="collaboration-platform" data-testid="menu-collaboration-platform" @click="router.push({name:'platform-collaboration'})">{{t('collaboration.deploymentTitle')}}</a-menu-item>
      </a-menu>
    </a-layout-sider>
    <a-layout>
      <a-layout-header class="header" data-testid="layout-header">
        <label class="locale-control">
          <span>{{ t("nav.language") }}</span>
          <select :value="locale" :aria-label="t('nav.language')" data-testid="layout-locale" @change="onLocaleChange">
            <option value="zh-CN">{{ t("nav.languageChinese") }}</option>
            <option value="en">{{ t("nav.languageEnglish") }}</option>
          </select>
        </label>
        <span class="user" data-testid="layout-user" :title="session.user?.displayName">{{ session.user?.displayName }}</span>
        <a-button data-testid="layout-logout" @click="onLogout">{{ t("nav.logout") }}</a-button>
      </a-layout-header>
      <a-layout-content class="content">
        <router-view />
      </a-layout-content>
    </a-layout>
  </a-layout>
</template>

<style scoped>
.layout {
  min-height: 100vh;
  min-width: 0;
}
.layout > :deep(.ant-layout){min-width:0}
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
  min-height: 56px;
  box-sizing: border-box;
  padding: 12px 20px;
  border-bottom: 1px solid var(--border);
  font-weight: 700;
  font-size: 17px;
  color: var(--text);
}
.sider :deep(.ant-menu) { padding: 10px 6px; border-inline-end: 0; }
.sider :deep(.ant-menu-item) { height: auto; min-height: 40px; line-height: 20px; padding-block: 10px; }
.sider :deep(.ant-menu-title-content) { white-space: normal; overflow-wrap: anywhere; }
.sider :deep(.ant-menu-item:focus-visible) { outline: 2px solid var(--accent); outline-offset: -2px; }
.header {
  background: var(--bg);
  border-bottom: 1px solid var(--border);
  height: 56px;
  line-height: normal;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 0 24px;
}
.user {
  font-size: 13px;
  min-width:0;
  max-width:40vw;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}
.locale-control {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
}
.locale-control select {
  height: 32px;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0 8px;
  background: var(--bg);
  color: inherit;
}
.content {
  padding: 24px;
  min-width:0;
  overflow:hidden;
}
</style>

<style scoped>
@media(max-width:900px){.content{padding:16px}.header{padding:0 16px}}
@media(max-width:600px){.sider{width:164px!important;min-width:164px!important;max-width:164px!important;flex-basis:164px!important}.brand{font-size:15px;padding:12px}.content{padding:10px}.header{padding:8px 10px;min-height:56px;height:auto;flex-wrap:wrap;gap:6px}.locale-control{gap:4px}.locale-control>span{display:none}.user{max-width:100px}}
</style>
