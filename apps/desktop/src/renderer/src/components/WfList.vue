<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button as AButton, Input as AInput, Modal as AModal } from "ant-design-vue";
import { DownOutlined, EllipsisOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons-vue";
import type { ProjectLocator, WorkflowLocator } from "../../../shared/locations.js";
import type { WorkflowSummary } from "../../../shared/types.js";
import type { useWfListStore } from "../stores/wfList.js";
import type { WorkbenchPosition } from "../stores/workbenchPosition.js";
import { sameProjectLocator } from "../wf/wfBindings.js";
import ActionMenu from "./ActionMenu.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import EmptyState from "./EmptyState.vue";
import WfUsageList from "./WfUsageList.vue";

const props = defineProps<{
  wfList: ReturnType<typeof useWfListStore>;
  position: WorkbenchPosition;
  root: string;
  project: ProjectLocator | null;
  readOnly: boolean;
  unavailable: boolean;
  epoch: number;
  hasDraft: (locator: WorkflowLocator) => boolean;
  reportError: (e: unknown) => void;
}>();
const emit = defineEmits<{
  select: [locator: WorkflowLocator, node?: string];
  usage: [kind: "suite" | "stress", id: string, source: string, index?: number | string, phase?: string];
}>();
const { t } = useI18n();
const scroller = ref<HTMLElement>();
const items = computed(() => props.wfList.items);
const visible = computed(() => {
  const query = props.position.workflowSearch.trim().toLowerCase();
  return query ? items.value.filter(w => w.name.toLowerCase().includes(query)) : items.value;
});
const ready = computed(() => props.wfList.root === props.root && sameProjectLocator(props.wfList.projectLocator, props.project));
const busy = ref(false);
// The stress editor can request the blank dialog while the first list read is still pending.
const createDisabled = computed(() => !ready.value || props.readOnly || busy.value);
const disabled = computed(() => createDisabled.value || props.wfList.refreshing);
const actions = computed(() => [
  { key: "rename", label: t("wf.manage.rename"), testId: "wf-rename" },
  { key: "copy", label: t("wf.manage.copy"), testId: "wf-copy" },
  { key: "delete", label: t("wf.delete"), testId: "wf-item-delete", divider: true, danger: true },
]);

// List data can arrive after the view is restored. Do not replace the saved offset with a loading frame.
watch([scroller, items, () => props.position.workflowListScroll], () => {
  const top = props.position.workflowListScroll;
  if (scroller.value && items.value.length && scroller.value.scrollTop !== top) scroller.value.scrollTop = top;
}, { flush: "post" });
function rememberScroll() {
  if (scroller.value && items.value.length) props.position.workflowListScroll = scroller.value.scrollTop;
}
function expanded(item: WorkflowSummary) {
  return !!item.consumers?.length && props.position.workflowUsages === item.id;
}
function toggle(item: WorkflowSummary) {
  props.position.workflowUsages = expanded(item) ? "" : item.id;
}

type Editor = { kind: "create" } | { kind: "rename" | "copy"; item: WorkflowSummary };
const editor = shallowRef<Editor>();
const name = ref("");
const nameField = ref<{ focus(options: { cursor: "all" }): void }>();
const okProps = computed(() => ({ "data-testid": "wf-new-create", disabled: disabled.value || !name.value.trim() }));
const cancelProps = computed(() => ({ "data-testid": "wf-name-cancel", disabled: busy.value }));
const deleteTarget = shallowRef<WorkflowSummary>();
const blocked = shallowRef<{ item: WorkflowSummary; draft: boolean }>();
let mounted = true;
onBeforeUnmount(() => { mounted = false; });
watch(() => props.wfList.loadEpoch, () => {
  deleteTarget.value = undefined;
  blocked.value = undefined;
}, { flush: "sync" });
watch(() => props.readOnly, () => {
  editor.value = undefined;
  deleteTarget.value = undefined;
});

async function edit(state: Editor) {
  if (state.kind === "create" ? createDisabled.value : disabled.value) return;
  name.value = state.kind === "create" ? "" : state.item.name + (state.kind === "copy" ? " (2)" : "");
  editor.value = state;
  await nextTick();
  nameField.value?.focus({ cursor: "all" });
}
function remove(item: WorkflowSummary) {
  if (props.hasDraft(item.locator)) {
    blocked.value = { item, draft: true };
  } else if (item.consumers?.length) {
    props.position.workflowUsages = item.id;
    blocked.value = { item, draft: false };
  } else {
    deleteTarget.value = item;
  }
}
function choose(key: string, item: WorkflowSummary) {
  if (disabled.value) return;
  if (key === "delete") remove(item);
  else if (key === "rename" || key === "copy") void edit({ kind: key, item });
}
function current(item: WorkflowSummary) {
  const found = items.value.find(w => w.id === item.id);
  if (!found || found.name !== item.name || !sameProjectLocator(found.locator, item.locator)) {
    props.reportError(t("workbenchPosition.unavailable"));
    return;
  }
  return found;
}

async function submit() {
  const action = editor.value, value = name.value.trim(), project = props.project, epoch = props.epoch;
  if (!action || !value || !project || disabled.value) return;
  busy.value = true;
  try {
    if (action.kind === "create") {
      const created = await props.wfList.create(value, project);
      if (!mounted || props.epoch !== epoch || !ready.value) return;
      emit("select", { ...project, workflowId: created.id });
    } else {
      const item = current(action.item);
      if (!item) return;
      if (action.kind === "rename") await props.wfList.rename(item, value);
      else await props.wfList.copy(item, value);
    }
    editor.value = undefined;
  } catch (e) {
    if (mounted) props.reportError(e);
  } finally {
    busy.value = false;
  }
}
async function confirmDelete() {
  const target = deleteTarget.value;
  deleteTarget.value = undefined;
  if (!target || disabled.value) return;
  const item = current(target);
  if (!item) return;
  if (props.hasDraft(item.locator) || item.consumers?.length) return remove(item);
  busy.value = true;
  try {
    await props.wfList.remove(item.locator, async () => true);
  } catch (e) {
    if (mounted) props.reportError(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="wf-list" data-testid="wf-empty">
    <p v-if="unavailable" role="status" class="issue">{{ t("workbenchPosition.unavailable") }}</p>
    <header>
      <h2>{{ t("wf.manage.workflow") }}<span class="total" data-testid="wf-count">{{ visible.length }}</span></h2>
      <div class="tools">
        <label class="search">
          <SearchOutlined aria-hidden="true" />
          <input v-model="position.workflowSearch" type="search" data-testid="wf-search"
            :aria-label="t('wf.manage.search')" :placeholder="t('wf.manage.search')" />
        </label>
        <button class="create" type="button" data-testid="wf-open-create" :disabled="createDisabled" @click="edit({ kind: 'create' })">
          <PlusOutlined aria-hidden="true" />{{ t("wf.create") }}
        </button>
      </div>
    </header>
    <div class="table" ref="scroller" @scroll="rememberScroll">
      <div class="row heading">
        <span>{{ t("wf.namePlaceholder") }}</span>
        <span class="status-title">{{ t("wf.manage.status") }}</span>
        <span>{{ t("wf.manage.usage") }}</span>
      </div>
      <EmptyState v-if="!visible.length" :text="t(items.length ? 'wf.manage.none' : 'wf.listEmpty')" />
      <section v-for="item in visible" :key="item.id" :class="{ expanded: expanded(item) }" :aria-label="item.name">
        <div class="row">
          <button class="name" type="button" data-testid="wf-list-item" :data-id="item.id" :title="item.name"
            @click="emit('select', item.locator)">
            <svg class="flow-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"
              stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="7" y="2" width="6" height="5" rx="1.2"/><rect x="1.5" y="13" width="6" height="5" rx="1.2"/>
              <rect x="12.5" y="13" width="6" height="5" rx="1.2"/><path d="M10 7v3m-5.5 3v-3h11v3"/>
            </svg>
            <span>{{ item.name }}</span>
          </button>
          <span class="status" :class="item.status">{{ t('wf.status.' + item.status) }}</span>
          <button v-if="item.consumers?.length" type="button" class="usage" data-testid="wf-usage" :data-id="item.id"
            :aria-expanded="expanded(item)" :aria-label="item.name + ' · ' + t('wf.manage.usage') + ' · ' + t('wf.manage.resources', item.consumers.length)"
            @click="toggle(item)">
            {{ t("wf.manage.resources", item.consumers.length) }}<DownOutlined aria-hidden="true" />
          </button>
          <span v-else class="none">—</span>
          <ActionMenu class="more" :test-id="'wf-more-' + item.id" :disabled="disabled"
            :label="t('wf.manage.actions', { name: item.name })" :items="actions" @select="choose($event,item)">
            <EllipsisOutlined aria-hidden="true" />
          </ActionMenu>
        </div>
        <WfUsageList v-if="expanded(item)" :item="item" @select="(locator,node) => emit('select',locator,node)"
          @usage="(kind,id,source,index,phase) => emit('usage',kind,id,source,index,phase)" />
      </section>
    </div>

    <AModal v-if="editor" open :title="t('wf.manage.' + editor.kind + 'Title')" :width="380"
      :ok-text="t(editor.kind === 'rename' ? 'wf.save' : 'wf.create')" :cancel-text="t('common.cancel')"
      :ok-button-props="okProps" :cancel-button-props="cancelProps"
      :confirm-loading="busy" :closable="!busy" :mask-closable="false" :keyboard="!busy"
      @cancel="editor = undefined" @ok="submit">
      <AInput ref="nameField" v-model:value="name" data-testid="wf-new-name" :disabled="busy"
        :placeholder="t('wf.namePlaceholder')" :aria-label="t('wf.namePlaceholder')" @press-enter="submit" />
    </AModal>
    <ConfirmDialog :open="!!deleteTarget" danger :confirm-text="t('common.delete')"
      :title="t('wf.deleteConfirm', { name: deleteTarget?.name ?? '' })"
      @confirm="confirmDelete" @cancel="deleteTarget = undefined" />
    <AModal v-if="blocked" open :title="t(blocked.draft ? 'wf.manage.unsaved' : 'wf.manage.blocked')" :width="380" @cancel="blocked = undefined">
      <p class="blocked">{{ t(blocked.draft ? "wf.manage.resolveDraft" : "wf.manage.unlink", { name: blocked.item.name }) }}</p>
      <template #footer>
        <AButton data-testid="wf-blocked-close" @click="blocked = undefined">{{ t('common.close') }}</AButton>
        <AButton v-if="blocked.draft" type="primary" data-testid="wf-resume" @click="emit('select', blocked.item.locator); blocked = undefined">
          {{ t("wf.manage.resume") }}
        </AButton>
      </template>
    </AModal>
  </div>
</template>

<style scoped>
.wf-list {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  margin-inline: auto;
  padding: 24px;
  min-height: 0;
  width: min(100%, 1060px);
  font-size: 14px;
  line-height: 1.5;
  --row-line: color-mix(in srgb, var(--border) 72%, var(--bg));
  --icon: color-mix(in srgb, var(--text-muted) 68%, var(--accent-border));
}
header, h2, .tools, .search, .create, .name, .usage, .status { display: flex; align-items: center; }
header { justify-content: space-between; gap: 16px; margin-bottom: 16px; }
h2 { font-size: 21px; line-height: 1.35; font-weight: 650; gap: 10px; margin: 0; }
.total {
  background: color-mix(in srgb, var(--border) 68%, var(--subtle));
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 600;
  min-width: 23px;
  text-align: center;
  padding: 1px 7px;
  border-radius: 7px;
  line-height: 19px;
}
.issue { margin: 0 0 10px; color: var(--fail); }
.blocked { overflow-wrap: anywhere; }
.tools { gap: 10px; }
.search {
  height: 34px;
  gap: 8px;
  color: var(--text-muted);
  font-size: 16px;
  background: var(--bg);
  border: 1px solid var(--border);
  padding: 0 11px;
  border-radius: 7px;
}
.search input {
  border: none;
  padding: 0;
  background: transparent;
  min-width: 0;
  color: var(--text);
  width: 202px;
  font: inherit;
  font-size: 13px;
  outline: none;
}
.search input::placeholder { color: var(--text-subtle); }
.search:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-weak); }
button:where(.create, .name, .usage) {
  color: inherit;
  font: inherit;
  cursor: pointer;
  background: none;
  padding: 0;
  border: 0;
  border-radius: 6px;
}
button:where(.create, .name, .usage):focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
button.create {
  background: var(--accent);
  color: var(--neutral-0);
  gap: 6px;
  padding: 0 15px;
  height: 34px;
  font-weight: 500;
  border-radius: 7px;
  box-shadow: var(--shadow-xs);
  white-space: nowrap;
}
.create:disabled { opacity: .5; cursor: not-allowed; }
button.create:hover:not(:disabled) { background: var(--accent-hover); }
.table {
  overflow: auto;
  min-height: 0;
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  border: 1px solid var(--border);
  border-radius: 12px;
  scroll-padding-top: 38px;
}
.row {
  display: grid;
  grid-template-columns: minmax(0,1fr) min(15cqi,158px) min(17cqi,172px) 40px;
  padding: 0 12px 0 20px;
  align-items: center;
  min-height: 46px;
}
.heading {
  position: sticky;
  top: 0;
  z-index: 1;
  min-height: 37px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-muted);
  background: var(--subtle);
  border-bottom: 1px solid var(--row-line);
}
.heading span + span, .none, .status, .usage, .more { justify-self: center; }
section { position: relative; }
section:not(.expanded) + section:not(.expanded)::before {
  position: absolute;
  content: "";
  background: var(--row-line);
  height: 1px;
  inset: 0 20px auto;
}
section:not(.expanded) > .row:hover { background: var(--hover); }
.expanded {
  background: color-mix(in srgb, var(--accent-weak) 48%, var(--bg));
  box-shadow: inset 0 -1px var(--row-line);
}
.expanded > .row { position: relative; background: var(--accent-weak); }
.expanded > .row::before {
  content: "";
  position: absolute;
  inset: 10px auto 10px 0;
  width: 3px;
  background: var(--accent);
  border-radius: 0 3px 3px 0;
}
button.name {
  min-width: 0;
  align-self: stretch;
  text-align: left;
  margin-right: 10px;
  gap: 11px;
  font-weight: 500;
}
.flow-icon { width: 17px; height: 17px; color: var(--icon); flex: none; }
.name span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
button.name:hover, .name:hover svg, .expanded .name, .expanded .name svg { color: var(--accent); }
.status {
  gap: 6px;
  font-size: 12px;
  line-height: 21px;
  border-radius: 6px;
  padding: 0 9px;
  color: var(--text-muted);
  background: var(--subtle);
  white-space: nowrap;
}
.status::before { content: ""; border-radius: 50%; width: 6px; height: 6px; background: currentColor; }
.status.enabled { color: var(--pass); background: var(--pass-weak); }
.status.published { color: var(--info); background: var(--info-weak); }
button.usage {
  justify-content: center;
  gap: 6px;
  padding: 0 8px;
  color: color-mix(in srgb, var(--accent) 65%, var(--text-muted));
  min-height: 28px;
  font-size: 13px;
  line-height: 1;
  white-space: nowrap;
}
button.usage:hover, .row .more:hover { background: var(--accent-weak); color: var(--accent); }
.usage .anticon { font-size: 10px; color: var(--icon); }
.expanded .usage { color: var(--accent); }
.expanded .usage .anticon { transform: rotate(180deg); color: inherit; }
.none { color: var(--text-subtle); }
.row .more { width: 30px; height: 30px; font-size: 18px; color: var(--text-subtle); }
@container (max-width: 720px) {
  .wf-list { padding: 14px; }
  header { align-items: start; flex-direction: column; gap: 12px; margin-bottom: 12px; }
  .tools { width: 100%; }
  .search { min-width: 0; flex: 1; }
  .search input { width: 100%; }
  .row { grid-template-columns: minmax(0,1fr) 86px 100px 30px; padding: 0 8px 0 14px; }
  .flow-icon { display: none; }
  button.usage { gap: 3px; padding: 0 3px; }
  button.name { font-size: 13px; }
}
@container (max-width: 480px) {
  .row { grid-template-columns: minmax(0,1fr) 98px 30px; min-height: 58px; }
  .heading { min-height: 35px; }
  .status { grid-column: 1; grid-row: 2; font-size: 11px; padding: 0 5px; justify-self: start; margin-bottom: 6px; line-height: 18px; }
  button.name { min-height: 30px; padding-top: 6px; }
  .usage, .none, .more { grid-row: 1/3; }
  .status-title { display: none; }
}
</style>
