<script setup lang="ts">
import AiDatasetSource from "./ai/AiDatasetSource.vue";
import { CloseOutlined, DatabaseOutlined, DeploymentUnitOutlined, DownOutlined, FileTextOutlined, PlusOutlined, SearchOutlined } from "@ant-design/icons-vue";
import { computed, ref, watch, nextTick } from "vue";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import type { TestingPane } from "../../../shared/testing.js";
import type { TestingStore } from "../stores/testing.js";
import { useI18n } from "vue-i18n";
import { Button as AButton, Tooltip as ATooltip } from "ant-design-vue";
import type { useWorkspaceStore } from "../stores/workspace.js";
import type { ApiLocator, ProjectLocator, WorkflowLocator } from "../../../shared/locations.js";
import { localTreeNodeKey } from "../../../shared/tree-dto.js";
import type { LocalTreeNodeDTO } from "../../../shared/tree-dto.js";

/**
 * 测试模块左侧目录栏：单接口用例 / 场景用例 / 数据集 / 套件的清单。
 * 选中状态（pane/apiId）由 moduleMemory store 经 props 持久——与接口模块的树互不干扰（M11 澄清③）。
 * 栏体为白底目录面（--workbench-directory）+ 右侧 1px 分隔；行高 30px，选中态为强调底 + 左侧强调条。
 */
const props = defineProps<{
  workspace: ReturnType<typeof useWorkspaceStore>;
  activeProjectLocator: ProjectLocator | null;
  activeApiLocator: ApiLocator | null;
  reveal?: number;
  apiAvailable?: (locator: ApiLocator) => boolean;
  pane: TestingPane;
  testing?: TestingStore;
  scenarios: Array<{ status?: string; id: string; name: string; locator: WorkflowLocator }>;
  reportError: (e: unknown) => void;
}>();
const emit = defineEmits<{

  "pick-api": [locator: ApiLocator, hit?: {caseId:string;scope:string}];
  "run-workflow": [locator: WorkflowLocator];
  "open-workflow": [locator: WorkflowLocator];
  "stress-workflow": [locator: WorkflowLocator];
}>();
const { t } = useI18n();
const position = useWorkbenchPosition();
const search = computed({ get: () => position.value.testSearch[props.pane], set: text => { position.value.testSearch[props.pane] = text; } });
const list = ref<HTMLElement>();
const revealed = ref<ApiLocator | null>(props.reveal ? props.activeApiLocator : null);
watch(search, () => { revealed.value = null; });
watch(() => [props.pane, props.activeApiLocator, props.reveal] as const, ([pane, target, seq], [oldPane, previous, oldSeq]) => {
  if (pane !== "api-cases" || !target || (seq === oldSeq && oldPane === pane && sameApi(previous, target))) return;
  revealed.value = target;
  void nextTick(() => list.value?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: "nearest" }));
});
const searchInput = ref<HTMLInputElement | null>(null);
function clearSearch() { search.value = ""; searchInput.value?.focus(); }
const visibleScenarios = computed(() => props.scenarios.filter(item => matches(item.name)));
function dirtyLabel(kind:"suite"|"dataset",id:string){
  const s=props.testing;
  return s && ((s.dirty && s[kind]?.id===id) || s.otherDrafts?.().some(d=>d.kind===kind && d.asset.id===id)) ? " · "+t("testing.unsaved") : "";
}
const assetRows = computed(() => props.pane === "datasets"
  ? (props.testing?.view?.datasets ?? []).map(item => ({ id: item.id, name: item.name, summary: t("testAssets.rowCount", { rows: t('quality.datasetRows', item.rows.length), columns: t('quality.datasetColumns', item.columns.length) })+dirtyLabel("dataset",item.id) }))
  : (props.testing?.view?.suites ?? []).map(item => ({ id: item.id, name: item.name, summary: (item.selection.kind==="explicit"?t("quality.entries",{n:item.selection.entries.length}):t("testing.query")) + (props.testing?.lastVerdict?.(item.id) ? " · "+t("executionLabels."+props.testing.lastVerdict(item.id)) : "") + dirtyLabel("suite",item.id) })));
const filteredAssets = computed(() => assetRows.value.filter(item => matches(item.name)));
/* 仅当前项目的资产可列出：切换项目后旧清单不残留 */
const visibleAssets = computed(() => testingCurrent.value ? filteredAssets.value : []);
const selectedId = computed(() => props.pane === "datasets" ? props.testing?.dataset?.id : props.testing?.suite?.id);
const query = computed(() => search.value.trim().toLocaleLowerCase());
const matches = (name: string) => name.toLocaleLowerCase().includes(query.value);
const testingCurrent = computed(() => {
  const actual = props.testing?.view?.context.project; const selected = props.activeProjectLocator;
  return props.testing?.current && actual && selected && actual.workspaceId === selected.workspaceId && actual.groupId === selected.groupId && actual.projectId === selected.projectId;
});

type Hit={name:string;caseId:string;scope:string;rows?:number|"file"};
function caseHits(locator:ApiLocator):Hit[]{
  if(!query.value || !testingCurrent.value) return [];
  return (props.testing?.view?.cases ?? []).filter(item=>sameApi(item.locator,locator)).flatMap(item=>
    (item.variants ?? []).filter(v=>matches(v.name) || (v.tags??item.tags).some(matches) || matches(v.method??"") || matches(v.path??"")).map(v=>({
      caseId:item.caseId,name:v.name,scope:v.scope,rows:v.dataRows
    })));
}
const modules = computed(() => {
  const project = props.activeProjectLocator ? props.workspace.findProject(props.activeProjectLocator) : null;
  return (project?.children ?? []).filter((node) => node.kind === "collection").map((module) => {
    const apis: Array<{ hits:Hit[]; key: string; label: string; path: string; method?: string; locator: ApiLocator }> = [];
    const visit = (node: LocalTreeNodeDTO, folders: string[]) => {
      if (node.kind === "api" && props.apiAvailable?.(node.locator) !== false) {
        const path = [...folders, node.label].join(" / ");
        const hits=caseHits(node.locator);
        if (hits.length || matches(node.method??"") || matches(path) || matches(module.label) || sameApi(revealed.value, node.locator)) apis.push({
          hits, key: node.key, label: node.label, path, method: node.method ?? (node.protocol === "websocket" ? "WS" : undefined),
          locator: { ...node.locator, folderIds: [...node.locator.folderIds] },
        });
      }
      const childrenPath = node.kind === "folder" ? [...folders, node.label] : folders;
      for (const child of node.children ?? []) visit(child, childrenPath);
    };
    visit(module, []);
    return { key: module.key, label: module.label, apis };
  }).filter((module) => module.apis.length);
});

const isAssetPane = computed(() => props.pane === "datasets" || props.pane === "suites");
const titleKey = computed(() => props.pane === "api-cases" ? "nav.api" : props.pane === "datasets" ? "testing.datasets" : props.pane === "suites" ? "testing.suites" : "quality.scenario");
const placeholderKey = computed(() => props.pane === "api-cases" ? "quality.search" : props.pane === "suites" ? "testAssets.searchSuites" : props.pane === "datasets" ? "testAssets.searchDatasets" : "testing.search");
const visibleCount = computed(() => props.pane === "api-cases"
  ? modules.value.reduce((total, module) => total + module.apis.length, 0)
  : props.pane === "scenario" ? visibleScenarios.value.length : visibleAssets.value.length);
const loading = computed(() => isAssetPane.value && !!props.testing?.busy && !props.testing?.view);

function sameApi(left: ApiLocator | null, right: ApiLocator): boolean {
  return !!left && localTreeNodeKey({ source: "local", kind: "api", locator: left }) === localTreeNodeKey({ source: "local", kind: "api", locator: right });
}

async function editAsset(action: () => unknown | Promise<unknown>) { try { await action(); } catch (error) { props.reportError(error); } }
</script>

<template>
  <aside class="test-side" data-testid="test-sidebar">
    <div class="side-head">
      <div class="side-heading">
        <h2 class="side-label">{{ t(titleKey) }}</h2>
        <span class="side-count" data-testid="test-side-count">{{ visibleCount }}</span>
      </div>
      <AiDatasetSource v-if="pane==='datasets' && testingCurrent && !testing?.readOnly" compact :disabled="testing?.busy" />
      <button v-if="isAssetPane" class="new-asset" type="button" :disabled="!testingCurrent || testing?.readOnly"
        @click="editAsset(() => pane === 'datasets' ? testing?.newDataset(t('testing.newDataset')) : testing?.newSuite(t('testing.newSuite')))"><PlusOutlined /> {{ t('testPresentation.newAsset') }}</button>
    </div>
    <div class="side-tools"><div class="search-field">
      <SearchOutlined class="search-icon" />
      <input ref="searchInput" v-model="search" :placeholder="t(placeholderKey)" :aria-label="t('testing.search')" />
      <button type="button" class="search-clear" data-testid="test-search-clear" :style="{ visibility: search ? 'visible' : 'hidden' }" :aria-label="t('testPresentation.clearSearch')" :title="t('testPresentation.clearSearch')" @click="clearSearch"><CloseOutlined /></button>
    </div></div>

    <div ref="list" class="test-list" data-testid="test-navigation-list">
      <template v-if="pane === 'api-cases'">
        <div v-for="module in modules" :key="module.key" class="group-block">
          <div class="group-name"><DownOutlined class="group-caret" /><span class="group-label">{{ module.label }}</span><span class="group-count">{{ module.apis.length }}</span></div>
          <template v-for="a in module.apis" :key="a.key"><a-tooltip :title="`${module.label} / ${a.path}`" :trigger="['hover', 'focus']" placement="right">
            <button type="button" class="api-item api-detail" :class="{ active: sameApi(activeApiLocator, a.locator) }"
              :title="`${module.label} / ${a.path}`"
              :aria-current="sameApi(activeApiLocator, a.locator) ? 'true' : undefined"
              :data-testid="`test-api-${encodeURIComponent(a.key)}`" @click="emit('pick-api', a.locator)">
              <span v-if="a.method" class="method" :data-method="a.method">{{ a.method }}</span>
              <span class="api-name">{{ a.label }}</span>
            </button>
          </a-tooltip>
          <button v-for="hit in a.hits" type="button" class="matched-case" :key="hit.caseId+hit.scope" :title="hit.name" data-testid="case-hit"
            @click="emit('pick-api',a.locator,{caseId:hit.caseId,scope:hit.scope})">
            <strong>{{hit.name}}</strong> · {{hit.scope==='base'?t('testWorkbench.baseCase'):hit.scope}}
            <small v-if="hit.rows"> · {{hit.rows==='file'? t('quality.file') : t('quality.rows',{n:hit.rows})}}</small>
          </button></template>
        </div>
        <span v-if="!modules.length" class="muted" data-testid="test-no-apis">{{ query ? t('testPresentation.noMatches') : t("test.noApis") }}</span>
      </template>

      <template v-else-if="pane === 'scenario'">
        <div v-for="w in visibleScenarios" :key="JSON.stringify(w.locator)" class="scenario-row" :data-testid="`test-scenario-${encodeURIComponent(JSON.stringify(w.locator))}`">
          <a-tooltip :title="w.name" :trigger="['hover', 'focus']" placement="topLeft">
            <button type="button" @click="emit('open-workflow', w.locator)" class="scenario-name" :title="w.name"><DeploymentUnitOutlined class="scenario-icon" /><span class="scenario-text">{{ w.name }}</span></button>
          </a-tooltip>
          <a-tooltip :title="t('stress.workbench.title')">
            <a-button size="small" type="text" class="row-action" data-testid="test-scenario-stress" :disabled="w.status === 'draft'" @click.stop="emit('stress-workflow', w.locator)">{{ t("case.stress") }}</a-button>
          </a-tooltip>
          <a-button size="small" type="text" class="row-action" :data-testid="`test-scenario-run-${encodeURIComponent(JSON.stringify(w.locator))}`" @click="emit('run-workflow', w.locator)">
            {{ t("case.run") }}
          </a-button>
        </div>
        <span v-if="visibleScenarios.length === 0" class="muted" data-testid="test-no-scenarios">{{ search ? t('testPresentation.noMatches') : t("test.noScenarios") }}</span>
      </template>

      <template v-else-if="isAssetPane">
        <div v-if="loading" class="asset-skeleton" data-testid="test-assets-loading">
          <div v-for="row in 4" :key="row" class="skeleton-line" :data-width="row % 2 ? '55%' : '80%'" />
        </div>
        <template v-else-if="testingCurrent && testing">
          <button v-for="item in visibleAssets" :key="item.id" type="button" :title="item.name" class="api-item asset-entry"
            :class="{active: selectedId === item.id}" :aria-current="selectedId === item.id ? 'true' : undefined" :data-asset-id="item.id"
            @click="editAsset(() => testing!.select(pane === 'datasets' ? 'dataset' : 'suite', item.id))">
            <span class="asset-icon"><DatabaseOutlined v-if="pane === 'datasets'" /><FileTextOutlined v-else /></span>
            <span class="asset-name">{{ item.name }}</span>
            <span v-if="item.summary" class="asset-meta">{{ item.summary }}</span>
          </button>
        </template>
        <span v-if="!loading && !visibleAssets.length" class="muted">{{ t(search ? 'testPresentation.noMatches' : 'testPresentation.emptyAssets') }}</span>
      </template>
    </div>
  </aside>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.matched-case{width:100%;display:block;padding:4px 8px 6px 30px;text-align:start;background:none;border:0;cursor:pointer;color:var(--text-secondary);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.matched-case strong{color:var(--accent);font-weight:500}
.matched-case:hover{background:var(--hover)}
</style>
<style scoped>
/* 目录栏：白底 + 右侧分隔；标题行（11px 分组标签 + 计数）与工具条各占一行。 */
.test-side {
  box-sizing: border-box; min-width: 0; min-height: 0; overflow: hidden;
  display: flex; flex-direction: column;
  background: var(--workbench-directory);
  border-right: 1px solid var(--border);
}
.side-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 10px 6px; }
.side-heading { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
.side-label { margin: 0; font-size: var(--font-size-xs); font-weight: 600; letter-spacing: .02em; color: var(--text-muted); }
.side-count { font-size: var(--font-size-xs); font-weight: 500; font-variant-numeric: tabular-nums; color: var(--text-muted); background: var(--subtle); border-radius: var(--radius-full); padding: 0 7px; line-height: 1.7; }
.test-side .new-asset {
  display: inline-flex; align-items: center; gap: 3px;
  height: 24px; min-height: 24px; padding: 0 8px;
  font-size: var(--font-size-sm); font-weight: 500;
  color: var(--accent); background: transparent; border: 1px solid transparent; border-radius: var(--radius-sm); box-shadow: none;
  transition: background var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.test-side .new-asset:hover:not(:disabled) { background: var(--accent-weak); border-color: var(--accent-border); color: var(--accent); }
.side-tools { flex: none; padding: 0 10px 8px; }
.search-field { position: relative; display: flex; align-items: center; }
.search-field .search-icon { position: absolute; inset-inline-start: 8px; font-size: 12px; color: var(--text-subtle); pointer-events: none; }
.test-side .search-field input:not(.ant-input) { width: 100%; padding-inline-start: 26px; padding-inline-end: 26px; font-size: var(--font-size-sm); }
.search-field .search-clear {
  position: absolute; inset-inline-end: 1px; top: 1px; bottom: 1px;
  display: inline-flex; align-items: center; justify-content: center;
  width: 24px; min-height: 0; padding: 0;
  border: 0; border-radius: var(--radius-sm); background: transparent; box-shadow: none; color: var(--text-muted); font-size: 10px;
}
.search-field .search-clear:hover:not(:disabled) { background: var(--hover); border-color: transparent; color: var(--text); }
.test-list { flex: 1; min-height: 0; overflow: auto; padding: 2px 6px 10px; scrollbar-color: var(--text-subtle) transparent; }
.group-block { margin: 0 0 4px; }
.group-block + .group-block { border-top: 1px solid var(--divider); padding-top: 4px; }
.group-name { display: flex; align-items: center; gap: 5px; padding: 5px 6px; color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; }
.group-caret { flex: none; font-size: 9px; color: var(--text-subtle); }
.group-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.group-count { flex: none; font-variant-numeric: tabular-nums; font-weight: 500; color: var(--text-subtle); }
.test-side .api-item {
  display: flex; align-items: center; gap: 6px;
  width: 100%; height: 30px; min-height: 30px; padding: 0 8px 0 5px;
  border: 0; border-inline-start: 3px solid transparent;
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: transparent; box-shadow: none;
  color: var(--text); font-size: var(--font-size-md); text-align: start;
  overflow: hidden; cursor: pointer;
  transition: background var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.test-side .api-item:hover:not(:disabled) { background: var(--hover); border-color: transparent; color: var(--text); }
.test-side .api-item.active { background: var(--accent-weak); border-inline-start-color: var(--accent); color: var(--accent); font-weight: 600; }
.test-side .api-item.active:hover:not(:disabled) { background: var(--accent-weak); border-inline-start-color: var(--accent); color: var(--accent); }
.api-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.method {
  flex: none; min-width: 38px; padding: 0 4px;
  border: 1px solid color-mix(in srgb, currentColor 32%, transparent);
  border-radius: var(--radius-xs);
  background: color-mix(in srgb, currentColor 10%, transparent);
  text-align: center; font-family: var(--font-mono); font-size: 10.5px; font-weight: 600; line-height: 16px;
  color: var(--text-muted);
}
.method[data-method="GET"] { color: var(--workbench-method-get); }
.method[data-method="POST"] { color: var(--workbench-method-post); }
.method[data-method="PUT"] { color: var(--workbench-method-put); }
.method[data-method="PATCH"] { color: var(--workbench-method-patch); }
.method[data-method="DELETE"] { color: var(--workbench-method-delete); }
.asset-icon { flex: none; display: inline-flex; font-size: 13px; color: var(--text-subtle); }
.test-side .asset-entry.active .asset-icon { color: var(--accent); }
.test-side .api-item.asset-entry { height:auto; min-height:38px; padding-block:4px; display:grid; grid-template-columns:auto minmax(0,1fr); gap:2px 6px; }
.asset-entry .asset-icon { grid-row:span 2; }
.asset-entry .asset-meta { grid-column:2; max-width:100%; white-space:normal; overflow-wrap:anywhere; }
.asset-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.asset-meta { flex: none; max-width: 46%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-muted); font-size: var(--font-size-xs); font-variant-numeric: tabular-nums; }
.scenario-row { display: flex; align-items: center; gap: 4px; min-height: 30px; padding: 0 4px 0 5px; border-inline-start: 3px solid transparent; border-radius: 0 var(--radius-sm) var(--radius-sm) 0; }
.scenario-row:hover { background: var(--hover); }
.scenario-name { flex: 1 1 auto; display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--font-size-md); }
.scenario-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button.scenario-name { padding: 0; border: none; background: none; cursor: pointer; text-align: start; font: inherit; }
button.scenario-name:hover { color: var(--accent); }
.scenario-icon { flex: none; font-size: 13px; color: var(--text-subtle); }
/* 行内动作：默认隐藏，行悬停或键盘聚焦时出现 */
.test-side .scenario-row .row-action { opacity: 0; pointer-events: none; transition: opacity var(--dur-fast) var(--ease-std); }
.test-side .scenario-row:hover .row-action, .test-side .scenario-row:focus-within .row-action { opacity: 1; pointer-events: auto; }
.test-side .muted { display: block; color: var(--text-muted); font-size: var(--font-size-sm); line-height: 1.6; padding: 14px 8px; text-align: center; }
.test-side .asset-skeleton { display: flex; flex-direction: column; gap: 8px; padding: 8px 6px; }
.test-side .asset-skeleton .skeleton-line { height: 11px; border-radius: var(--radius-xs); background: var(--subtle); animation: side-fade 1.2s var(--ease-std, ease) infinite; }
@keyframes side-fade { 0%, 100% { opacity: 1; } 50% { opacity: .45; } }
@media (prefers-reduced-motion: reduce) { .test-side .asset-skeleton .skeleton-line { animation: none; } }
@media (hover: none) { .test-side .scenario-row .row-action { opacity: 1; pointer-events: auto; } }
</style>
