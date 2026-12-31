<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { ApiccApi } from "../../../shared/types.js";
import type { ProjectLocator } from "../../../shared/locations.js";
import type { ProjectTab, TabsStore } from "../stores/tabs.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import ActionMenu from "./ActionMenu.vue";
import ConfirmDialog from "./ConfirmDialog.vue";

const props = defineProps<{
  workspace: ReturnType<typeof useWorkspaceStore>;
  tabs: TabsStore;
  api: Pick<ApiccApi,"mockGet"|"nodeDelete"|"nodeRename">;
  impact: (locator: ProjectLocator) => { drafts: string[]; saving: boolean; running: boolean };
  reportError: (error: unknown) => void;
}>();
const emit = defineEmits<{
  renamed: [root:string, locator: ProjectLocator, name:string];
  deleted: [root:string, locator: ProjectLocator];
}>();
const { t } = useI18n();
const menu = ref<InstanceType<typeof ActionMenu>>();
const target = shallowRef<{ tab: ProjectTab; name:string; locator:ProjectLocator; root:string; revision:string; workspaceName:string; groupName:string }>();
const action = ref("");
const error = ref("");
const busy = ref(false);
const mock = ref<"pending" | "active" | "idle" | "unknown">("idle");
const current = computed(() => {
  const row = target.value, ws = props.workspace;
  return !!row && props.tabs.tabs.includes(row.tab) && ws.root === row.root && ws.revision === row.revision &&
    ws.findProject(row.locator)?.label === row.name && !ws.hasPendingOpen() && !ws.hasPendingDiskRefresh() &&
    !props.tabs.isTabOffline(row.tab.tabId);
});
const impact = computed(() => target.value && current.value ? props.impact(target.value.locator) : null);
const blocked = computed(() => !current.value || props.workspace.readOnly || !impact.value || impact.value.saving ||
  (action.value === "delete" && (impact.value.running || !!impact.value.drafts.length || mock.value !== "idle")));
const items = computed(() => [
  { key: "rename", testId: "tab-project-rename", label: t("home.renameProject"), disabled: !current.value || props.workspace.readOnly },
  { key: "delete", testId: "tab-project-delete", label: t("home.deleteProject"), disabled: !current.value || props.workspace.readOnly, danger: true, divider: true },
]);
watch(current, value => { if (!value) menu.value?.close(false); });
function show(tab:ProjectTab, event: MouseEvent | KeyboardEvent) {
  if (!("projectLocator" in tab) || !event.currentTarget || busy.value || action.value) return;
  event.preventDefault();
  const root = tab.workspaceRef.dir, ws = props.workspace;
  const node = root === ws.root ? ws.findProject(tab.projectLocator) : null;
  const group = node && ws.tree?.children.find(row => row.kind === "group" && row.locator.workspaceId === node.locator.workspaceId &&
    row.locator.groupId === node.locator.groupId);
  if (!node || !group || !ws.tree || props.tabs.isTabOffline(tab.tabId)) { props.reportError(t("quality.projectChanged")); return; }
  target.value = { tab, root, locator: {...tab.projectLocator}, revision:ws.revision, name:node.label,
    workspaceName: ws.tree.label, groupName: group.label };
  const point = event instanceof MouseEvent ? event : undefined;
  menu.value?.showAt(event.currentTarget as HTMLElement, point?.clientX, point?.clientY);
}
defineExpose({ show });
let check = 0;
async function select(key: string) {
  const row = target.value;
  if (!row || !current.value || props.workspace.readOnly || action.value) return;
  action.value = key;
  error.value = "";
  if (key !== "delete") return;
  mock.value = "pending";
  const token = ++check;
  try {
    const result = await props.api.mockGet({...row.locator});
    if (token === check) mock.value = result.status === "stopped" ? "idle" : "active";
  } catch { if (token === check) mock.value = "unknown"; }
}
function close() {
  check++;
  action.value = "";
  target.value = undefined;
}
async function confirm(value: string | null) {
  const row = target.value;
  if (!row || !action.value || blocked.value || busy.value) return;
  busy.value = true;
  error.value = "";
  const { root, locator } = row;
  try {
    if (action.value === "delete") {
      await props.api.nodeDelete({kind:"project", locator});
      emit("deleted",root,locator);
    } else {
      const name = value?.trim();
      if (!name) { error.value = t("tree.namePlaceholder"); return; }
      await props.api.nodeRename({kind:"project", locator},name);
      emit("renamed",root,locator,name);
    }
    close();
    if (props.workspace.root === root) {
      try { await props.workspace.refresh(); }
      catch { if (props.workspace.root === root) props.reportError(t("projectDirectory.projectRefreshFailed")); }
    }
  } catch (cause) { error.value = cause instanceof Error ? cause.message : String(cause); }
  finally { busy.value = false; }
}
</script>

<template>
  <ActionMenu contextual ref="menu" :items="items" test-id="tab-project-actions"
    :label="t('projectDirectory.projectActions',{name:target?.name})" @select="select" />
  <ConfirmDialog :open="!!action" :busy="busy" :confirm-disabled="blocked" :danger="action==='delete'"
    :title="t(action==='delete'?'home.deleteProject':'home.renameProject')"
    :confirm-text="t(action==='delete'?'common.delete':'common.save')"
    :input-placeholder="action==='rename'?t('tree.namePlaceholder'):undefined"
    :initial-value="target?.name" :error="error"
    @cancel="!busy && close()" @confirm="confirm">
    <strong>{{ target?.name }}</strong>
    <p v-if="action==='delete' && target">{{ target.workspaceName }} / {{ target.groupName }}</p>
    <p v-if="!current" role="alert">{{ t("quality.projectChanged") }}</p>
    <p v-else-if="workspace.readOnly">{{ t("workspace.readonlyBadge") }}</p>
    <p v-else-if="impact?.saving">{{ t("quality.saving") }}</p>
    <template v-if="action==='delete' && impact">
      <p>{{ t("home.deleteProjectHint") }}</p>
      <p v-if="mock!=='idle'" role="status">{{ t("quality.mock."+mock) }}</p>
      <p>{{ t("quality.impactDrafts") }} · {{ impact.drafts.join("、") || t("quality.none") }}</p>
      <p>{{ t("quality.impactRunning") }} · {{ t(impact.running ? "quality.busy" : "quality.none") }}</p>
      <button v-if="blocked && target && !busy" type="button" @click="tabs.activateTab(target.tab.tabId); close()">{{ t("quality.reviewProject") }}</button>
    </template>
  </ConfirmDialog>
</template>
