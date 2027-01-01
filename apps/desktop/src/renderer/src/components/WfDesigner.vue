<script setup lang="ts">
import RevisionLink from "./RevisionLink.vue";
import { useWorkbenchPosition } from "../stores/workbenchPosition.js";
import { retainReport, recallReport } from "../stores/navigationReports.js";
import { computed, ref, shallowRef, toRaw, watch, nextTick, onMounted, onBeforeUnmount, provide } from "vue";
import { useI18n } from "vue-i18n";
import {
  BaseEdge,
  VueFlow,
  getBezierPath,
  type Connection, type VueFlowStore,
  type EdgeChange,
  type EdgeMouseEvent,
  type NodeChange,
  type NodeDragEvent,
  type NodeMouseEvent,
} from "@vue-flow/core";
import {
  Alert as AAlert,
  Button as AButton,
  Select as ASelect,
} from "ant-design-vue";
import { CopyOutlined, EditOutlined, ArrowLeftOutlined, DeleteOutlined, DeploymentUnitOutlined, PlusOutlined } from "@ant-design/icons-vue";
import type { EvidenceIdentity, JsonValue, NodeState, WorkflowNode, WorkflowStatus, WorkflowV2 } from "@apitern/core";
import { JsonValueSchema } from "@apitern/core/schema";
import type { ProjectLocator, WorkflowLocator } from "../../../shared/locations.js";
import type { TestingAssets } from "../../../shared/testing.js";
import { useCaseDrafts, workflowCaseTargets, type WorkflowRunChoice } from "../execution/savedCaseGuard.js";
import SuiteSavedVersion from "./SuiteSavedVersion.vue";
import type { useWorkflowDesignStore } from "../stores/workflowDesign.js";
import type { useWfListStore } from "../stores/wfList.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import { apiCaseKey, apiLocatorKey, sameProjectLocator, type WfBindIndex } from "../wf/wfBindings.js";
import AiDraftPlans from "./ai/AiDraftPlans.vue";
import AiModelPlan from "./ai/AiModelPlan.vue";
import { workflowChoices } from "../ai/draftPlans.js";
import {
  applyEdgeAdd,
  applyEdgeRemove,
  applyEdgePort,
  createDesignerNode,
  applyNodeMove,
  applyNodeUpdate,
  nodeStatesFromRunResult,
  toFlowElements,
  type WfNodePatch,
} from "../wf/wfCanvas.js";
import WfList from "./WfList.vue";
import WfInput from "./WfInput.vue";
import { selectEffectiveCases } from "@apitern/core/domain/execution-selection";
import { workflowReport } from "../wf/workflowReport.js";
import { variablesInScope, latestPreview, maskedSample, variableChoices, inputIssue, type NamedInputs , sampleMatchesContext} from "../wf/inputs.js";
import {layoutSteps,placeStep,removal,type Placement} from "../wf/steps.js";
import { UndoOutlined, RedoOutlined, AimOutlined, PartitionOutlined } from "@ant-design/icons-vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import WfNode from "./WfNode.vue";
import WfPropertyPanel from "./WfPropertyPanel.vue";
import WfResultDrawer from "./WfResultDrawer.vue";
import "@vue-flow/core/dist/style.css";
import "@vue-flow/core/dist/theme-default.css";

/**
 * 工作流设计器视图（M2-B 任务 4）：三区装配——顶栏（列表入口/新建/加节点/保存）+
 * 中央 Vue Flow 画布（受控 :nodes/:edges，经 wfCanvas 变换回写 store）+ 右侧属性面板。
 * auto-pan 裁定（收口包任务 3，2A 任务 7 遗留观感项）：auto-pan-on-connect 关闭——
 * 连边拖拽时视口不自动平移，小画布场景下平移干扰大于收益。
 * 组件内零 store 工厂调用（组合根 App.vue 一次创建经 props 下发）；bindIndex（绑定
 * 级联 + 名称索引）由组合根按当前项目树构造后传入。
 * 工作流列表的筛选、引用展开与管理入口由 WfList 承载。本组件负责打开和定位画布。
 * 编辑即整体替换缓冲（store.update），dirty 由快照比对派生；拖拽落点经 applyNodeMove
 * 以新建 position 对象写回（任务 3 交接：阻断 Vue Flow 原地改写共享引用）。
 * 生命周期（任务 5）：顶栏按钮组 发布/启用/解除启用——可用性随 status 派生（draft→发布、
 * published→启用、enabled→解除启用），dirty 时全组禁用（防 setStatus 成功返回覆盖编辑
 * 缓冲）并以原生 title 提示先保存（与 dirty 圆点同款；禁用态原生 tooltip 仍可见）；
 * 在途迁移经 pendingAction 全组禁用、动作钮 loading。启用校验未过：store.validationErrors
 * 渲染为 a-alert 错误列表（可关闭）。
 * 运行接线（任务 7）：顶栏 运行环境 a-select（选项 = 当前项目树 envs，按名称引用、
 * 首项「无环境」= 不传 envName，先例同 RunView）+「运行」按钮 → design.run(envName?)，
 * loading=design.running（历史落盘由 wf:run 主进程自动完成，UI 不重复写）；运行完成
 * runResult → toFlowElements(workflow, { nodeStates }) 重算画布节点着色 class
 * （nodeStates 由 nodeResults 经 nodeStatesFromRunResult 映射；不触碰 position），
 * 且结果抽屉自动打开（顶栏「结果」按钮可重开）；链路拒绝统一 reportError。
 */
const props = defineProps<{
  workflowDesign: ReturnType<typeof useWorkflowDesignStore>;
  wfList: ReturnType<typeof useWfListStore>;
  workspace: ReturnType<typeof useWorkspaceStore>;
  projectLocator: ProjectLocator | null;
  bindIndex: WfBindIndex | null;
  environmentChains?:import("../../../shared/testing.js").TestingEnvironment[];
  reportError: (e: unknown) => void;
  ai?: import('../stores/ai.js').AiStore;
  projectEnvironment?: import("../debugEnvironment.js").DebugEnvironmentSelection;
  externalRunIssue?: string;
  externalState?: {analysis?: import("./WfResultDrawer.vue").OnlineWorkflowAnalysis;matchesContext?:boolean;runId:string;pending:boolean;canStop:boolean;error:string;location?:string;stopStatus?:string;uncertain?:boolean;result:import("@apitern/core").WorkflowRunResult|null};
  externalScope?: string;
  externalStop?: ()=>Promise<void>;
  externalCatalog?: TestingAssets | null;
  externalEnvironmentId?: string;
  externalRun?: (workflow: import("@apitern/core").Workflow, inputs?: Readonly<Record<string, JsonValue>>, captured?: (id:string) => void,
    choice?: WorkflowRunChoice) => Promise<void>;
}>();
const { t } = useI18n();
import type { LocalRunRecordTarget } from "../execution/localLaunch.js";
import { launchError, useLaunchMessages } from "../execution/launchMessages.js";
const emit = defineEmits<{ "usage":[kind:"suite"|"stress", id:string, source:string, index?:number|string, phase?:string]; "online-record":[id:string]; "locate-evidence": [identity: EvidenceIdentity, project: ProjectLocator, root: string, done?: (ok:boolean)=>void]; "stress-workflow": [locator: WorkflowLocator]; "open-run-record": [target: LocalRunRecordTarget] }>();
const launchLabel = useLaunchMessages();

const design = computed(() => props.workflowDesign);
provide("wf-property-drafts", computed(() => design.value.propertyDrafts));
const propertyPanel = ref<HTMLElement>();
async function returnToProperty(key: string) {
  const draft = design.value.propertyDrafts[key];
  if (!draft) return;
  if (draft.nodeId) reveal(draft.nodeId, true);
  else clearSelection();
  await nextTick();
  const input = Array.from(propertyPanel.value?.querySelectorAll<HTMLInputElement>("[data-wf-property]") ?? [])
    .find(element => element.dataset.wfProperty === key);
  if (!input) return;
  for (let el = input.parentElement; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true;
  }
  input.focus();
}
function dropProperty(key: string) {
  const draft = design.value.propertyDrafts[key];
  if (draft && !props.workspace.readOnly && window.confirm(t("wf.control.discardInput"))
    && design.value.propertyDrafts[key] === draft) delete design.value.propertyDrafts[key];
}
const wf = computed(() => props.workflowDesign.workflow);
const designProjectLocator = computed<ProjectLocator | null>(() => {
  const locator = props.workflowDesign.locator;
  return locator ? { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId } : null;
});
const designBindIndex = computed(() => {
  const index = props.bindIndex;
  return index && sameProjectLocator(index.projectLocator, designProjectLocator.value) ? index : null;
});
const sequenceChoices = computed(() => workflowChoices(designBindIndex.value));
const record = computed<LocalRunRecordTarget | undefined>(() => {
  const id = design.value.runResult?.archiveFile, root = design.value.root, project = designProjectLocator.value;
  if (!props.externalRun && id && root && project && root === props.workspace.root && sameProjectLocator(project, props.projectLocator)) {
    return { root, project, kind: "archive", id };
  }
});
const workflowOptions = computed(() => {
  const project = designProjectLocator.value;
  if (!project) return [];
  return props.wfList.root === design.value.root && sameProjectLocator(props.wfList.projectLocator, project)
    ? props.wfList.items : props.workspace.findProject(project)?.workflows ?? [];
});

const remote = computed(() => design.value.onlineConflictSource);
const differences = computed(() => {
  if (!remote.value || !wf.value) return [];
  const other = remote.value;
  const rows: string[] = [];
  for (const node of wf.value.nodes) {
    const match = other.nodes.find(n => n.id === node.id);
    if (JSON.stringify(node) === JSON.stringify(match)) continue;
    const keys = new Set([...Object.keys(node), ...Object.keys(match ?? {})]);
    const changes = Array.from(keys).filter(k => JSON.stringify(Reflect.get(node, k)) !== JSON.stringify(Reflect.get(match ?? {}, k)));
    rows.push((node.label || t('wf.control.kinds.'+node.kind)) + ' · ' + (match ? changes.map(change => t('wf.manage.'+(['delayMs','apiId','caseId','label','position','policy'].includes(change) ? change : 'properties'))).join(', ') : t('wf.manage.localOnly')));
  }
  for (const node of other.nodes) if (!wf.value.nodes.some(n => n.id === node.id)) rows.push((node.label || t('wf.control.kinds.'+node.kind)) + ' · ' + t('wf.manage.remoteOnly'));
  for (const key of ['edges','limits','inputs','outputs','status','name'] as const)
    if (JSON.stringify(wf.value[key]) !== JSON.stringify(other[key])) rows.push(t('wf.manage.'+key));
  return rows;
});
watch(() => [props.workspace.root, props.projectLocator?.projectId], () => {
  onDiscardCancel();
});
const workbench = useWorkbenchPosition();
const managing = ref(false);
async function saveCopy() {
  const flow = wf.value, target = designProjectLocator.value, epoch = design.value.loadEpoch;
  if (!flow || !target || props.workspace.readOnly || managing.value || design.value.invalidProperties) return;
  managing.value = true;
  try {
    const created = await props.wfList.create(flow.name + " (2)", target, flow);
    if (design.value.loadEpoch === epoch && wf.value === flow) await selectWorkflow({ ...target, workflowId: created.id });
  } catch (e) { props.reportError(e); }
  finally { managing.value = false; }
}

async function selectWorkflow(locator: WorkflowLocator, node?:string) {
  const root = props.workspace.root;
  const projectLocator = { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId };
  if (props.wfList.root !== root || !sameProjectLocator(props.wfList.projectLocator, projectLocator)
    || !sameProjectLocator(props.projectLocator, projectLocator)) return;
  try {
    const active = () => mounted && props.workspace.root === root && sameProjectLocator(props.projectLocator, projectLocator);
    if (!await props.workflowDesign.visit(root, { ...locator }, active, node)) return;
    if (props.workspace.root !== root || props.workflowDesign.root !== root
      || JSON.stringify(props.workflowDesign.locator) !== JSON.stringify(locator)) return;
    clearSelection();
    if (node) reveal(node,true);
  } catch (e) {
    props.reportError(e);
  }
}

function openReference(workflowId: string) {
  const locator = design.value.locator;
  if (!locator) return;
  const fixed = { ...locator, workflowId };
  if (workflowId === locator.workflowId) { clearSelection(); return; }
  void selectWorkflow(fixed);
}

async function save() {
  try {
    await props.workflowDesign.save();
    if (props.projectLocator) await props.wfList.load(props.workspace.root, props.projectLocator);
  } catch (e) {
    props.reportError(e);
  }
}

// —— 生命周期迁移（M2-B 任务 5）：意图 → 目标状态映射（解除启用 = 回 published） ——
type LifecycleAction = "publish" | "enable" | "retract";
const ACTION_TARGET: Record<LifecycleAction, WorkflowStatus> = {
  publish: "published",
  enable: "enabled",
  retract: "published",
};
/** 在途迁移守卫：全组禁用防重复提交，动作钮单独 loading。 */
const pendingAction = ref<LifecycleAction | null>(null);
async function changeStatus(action: LifecycleAction) {
  if (pendingAction.value || props.workspace.readOnly) return;
  pendingAction.value = action;
  try {
    await props.workflowDesign.setStatus(ACTION_TARGET[action]);
    if (props.projectLocator) await props.wfList.load(props.workspace.root, props.projectLocator);
  } catch (e) {
    props.reportError(e);
  } finally {
    pendingAction.value = null;
  }
}

// —— 画布选中态（属性面板上下文） ——
const selectedNodeId = computed({ get: () => design.value.selectedNode, set: value => { design.value.selectedNode = value; } });
const selectedEdgeId = computed({ get: () => design.value.selectedEdge, set: value => { design.value.selectedEdge = value; } });
function clearSelection() {
  extra.value=[];
  selectedNodeId.value = null;
  selectedEdgeId.value = null;
}

// —— 运行接线（任务 7）：环境选择 + wf:run + 结果抽屉开关 ——
// 环境按名称引用（wf:run 入参 envName），首项「无环境」= 不传 envName（先例同 RunView）；
// 选项 = 当前完整项目定位下的 environments，不按裸 projectId 首匹配。
const runEnv = ref("");
const effectiveEnvironment = computed(() => {
  const project = props.projectEnvironment;
  if (!project) return { name: runEnv.value || undefined, problem: "" };
  if (!project.value) return { name: undefined, problem: "" };
  const selected = project.options.find(option => option.key === project.value);
  if (!selected) return { name: undefined, problem: t("environmentShortcut.unavailable") };
  if (project.options.some(option => option.name === selected.name && option.key !== selected.key)) return { name: undefined, problem: t("projectWorkbench.environmentNameAmbiguous") };
  return { name: selected.name, problem: "" };
});
const projectEnvs = computed<Array<{ id: string; name: string }>>(() => {
  return props.projectLocator ? props.workspace.findProject(props.projectLocator)?.envs ?? [] : [];
});
const runEnvOptions = computed(() => [
  { label: t("wf.envNone"), value: "" },
  ...projectEnvs.value.map((e) => ({ label: e.name, value: e.name })),
]);

/** 结果抽屉开关：运行完成自动打开（裁定）；顶栏「结果」按钮重开；关闭由抽屉 emit。 */

const resultOpen = ref(false);
const locateIssue = ref("");
const revisionNotice = ref(false);
const locating = ref(false);
let focusTarget: string | undefined;
function afterDrawer(open:boolean) {
  if (!open && focusTarget && selectedNodeId.value===focusTarget) reveal(focusTarget,true);
  focusTarget=undefined;
}
const returning = ref<{ result: import("@apitern/core").WorkflowRunResult; root:string; project:ProjectLocator; location?:string; online?:import("./WfResultDrawer.vue").OnlineWorkflowAnalysis }>();
const resultLocation = computed(()=>props.externalRun ? props.externalState?.location : t("onlineExecution.local"));
const returnVisit = computed(()=>{
  const item = returning.value;
  return item && design.value.root===item.root && sameProjectLocator(designProjectLocator.value,item.project) ? item : null;
});
const showReturn = ref(false);
let reportChoice=0;
const reviewingReturn=()=>showReturn.value && resultOpen.value && !!returnVisit.value;
// A recalled result may belong to another visit. Never substitute the most recent receipt.
const onlineAnalysis = computed(() => showReturn.value ? returnVisit.value?.online : props.externalRun && props.externalState?.result === visibleResult.value
  ? props.externalState?.analysis : undefined);
const displayed = computed(()=>showReturn.value && returnVisit.value ? returnVisit.value.result : visibleResult.value);
function restoreReport() {
  const key = workbench.value.workflowReport;
  if (!key) { resultOpen.value = false; return; }
  const saved = recallReport(workbench.value, key);
  const root = design.value.root, project = designProjectLocator.value;
  if (saved && root && project && saved.result.workflowId === design.value.workflowId) {
    returning.value = { ...saved, root, project: { ...project } };
    openReport(true);
  }
}
onMounted(restoreReport);
watch(() => workbench.value.workflowReport, (key, old) => {
  if (key !== old && (!resultOpen.value || !key)) restoreReport();
}, { flush: "post" });
function closeReport(jumped = false) {
  ++reportChoice;
  receive=undefined;
  resultOpen.value = false;
  workbench.value.reportJump = jumped;
  workbench.value.workflowReport = "";
}
function openReport(previous=false) {
  ++reportChoice;
  receive=undefined;
  showReturn.value=previous;
  locateIssue.value="";
  resultOpen.value=true;
}
const running=computed(()=>{
  if(props.externalRun)return !!props.externalState?.pending;
  const run=design.value.activeRun, loc=design.value.locator;
  return !!(design.value.running && run && loc && run.epoch===design.value.loadEpoch && run.root===design.value.root
    && sameProjectLocator(run.locator,loc) && run.locator.workflowId===loc.workflowId);
});
const busy=computed(()=>running.value||design.value.running);
const visibleResult=computed(()=>design.value.diskConflict || design.value.dirty ? null :
  props.externalRun?props.externalState?.result??null:design.value.runResult);
const progressLabel=computed(()=>{
  const progress=design.value.progress;
  const current=wf.value?.nodes.find(n=>n.id===progress?.nodeId);
  if(!progress||design.value.dirty||design.value.diskConflict)return t('wf.canvas.working');
  return [current?.label|| (current && t('wf.control.kinds.'+current.kind)),t("wf.canvas.done",{n:progress.completed})].filter(Boolean).join(' · ');
});
watch([resultOpen, displayed], ([open, result]) => {
  if (open && result && !showReturn.value && workbench.value.view === "wf")
    workbench.value.workflowReport = retainReport(workbench.value, { result, location:resultLocation.value, online:onlineAnalysis.value });
}, { flush:"post" });
watch(visibleResult,(current,old)=>{
  // The completed task remains in history. It cannot replace a report the user recalled.
  if(reviewingReturn()){receive=undefined;return;}
  if(!current && !showReturn.value)resultOpen.value=false;
  if(current && current!==old) { returning.value=undefined; showReturn.value=false; locateIssue.value=""; }
  if(current && props.externalRun && current!==old && receive && receive===props.externalState?.runId && !inBatch.value){
    resultOpen.value=true;
    receive=undefined;
  }
});

const runInputs = ref<Record<string, JsonValue>>({});
const inputErrors = ref<Record<string, string>>({});
function definedRunInputs<T>(values: Record<string, T>): Record<string, T> {
  const definitions = wf.value?.inputs;
  return Object.fromEntries(Object.entries(values).filter(([name]) => definitions && Object.hasOwn(definitions, name)));
}
function syncRunInputDefinitions() {
  runInputs.value = definedRunInputs(runInputs.value);
  inputErrors.value = definedRunInputs(inputErrors.value);
}
watch(
  () => Object.keys(wf.value?.inputs ?? {}),
  syncRunInputDefinitions,
  { flush: "sync" },
);
type Entry = NamedInputs & {status?:string;record?:string};
const sessionKey=computed(()=>JSON.stringify([design.value.root,design.value.locator]));
const savedSets=computed<Entry[]>({
  get:()=>design.value.inputSets[sessionKey.value]??[],
  set:value=>{design.value.inputSets[sessionKey.value]=value;}
});
const entryName=ref("");
const inputRevision=ref(0);
const inBatch=ref(false);
const batchEpoch=ref(-1);
const ownedBatch=computed(()=>inBatch.value&&batchEpoch.value===design.value.loadEpoch);
let cancelled=false;
const requestInputIssue=computed(()=>wf.value&&inputIssue(wf.value,runInputs.value));
const inputsOpen=ref(false);
watch([requestInputIssue,sessionKey,()=>design.value.loadEpoch],([issue])=>{
  if(issue)inputsOpen.value=true;
},{immediate:true});
const blockedSet=computed(()=>savedSets.value.find(row=>wf.value && inputIssue(wf.value,row.values)));
const caseSource = computed(() => design.value.caseSource());
const localCatalog = shallowRef<TestingAssets>();
const loadingCatalog = ref(false), reloadCatalog = ref(0), savedOnly = ref(false);
watch([sessionKey, () => design.value.snapshot, () => design.value.loadEpoch, () => design.value.diskEpoch,
  () => props.workspace.revision, () => props.externalRun, reloadCatalog], async (_, __, onCleanup) => {
  localCatalog.value = undefined;
  loadingCatalog.value = false;
  const root = design.value.root, project = designProjectLocator.value;
  if (!caseSource.value || props.externalRun || !root || !project || !wf.value || wf.value.status === "draft") return;
  let current = true;
  onCleanup(() => { current = false; });
  loadingCatalog.value = true;
  try {
    const catalog = await design.value.readRunCatalog(root, project);
    if (current) localCatalog.value = catalog;
  } catch (error) { if (current) props.reportError(error); }
  finally { if (current) loadingCatalog.value = false; }
}, { immediate: true });
const catalog = computed(() => props.externalRun ? props.externalCatalog : localCatalog.value);
const selectedEnvironment = computed(() => props.externalRun ? props.externalEnvironmentId
  : props.projectEnvironment ? props.projectEnvironment.value ?? undefined
  : catalog.value?.environments.find(env => env.name === runEnv.value)?.id);
const caseTargets = computed(() => {
  const view = catalog.value;
  if (!view || !wf.value || view.context.root !== design.value.root || !sameProjectLocator(view.context.project, designProjectLocator.value)) return;
  return workflowCaseTargets(view, wf.value.id, selectedEnvironment.value);
});
let caseGeneration = 0;
function invalidateChoice() { caseGeneration++; savedOnly.value = false; }
const caseDrafts = useCaseDrafts(savedOnly, () => {
  const source = caseSource.value, targets = caseTargets.value;
  if (source && targets && catalog.value) return { editor: source.editor, cases: source.cases, targets, context: catalog.value.context };
}, invalidateChoice);
watch([sessionKey, selectedEnvironment, () => props.externalScope, () => design.value.dirty, () => design.value.loadEpoch,
  () => JSON.stringify([runInputs.value, inputErrors.value, savedSets.value.map(row => [row.name, row.values])])],
  invalidateChoice, { flush: "sync" });
const caseIssue = computed(() => {
  if (!caseSource.value || !wf.value || wf.value.status === "draft") return "";
  if (loadingCatalog.value) return launchLabel("loading");
  if (!catalog.value) return launchLabel("target-unavailable");
  return caseTargets.value ? "" : launchLabel("workflow-cases-unavailable");
});
const blockedCases = computed(() => !!caseIssue.value || !!caseDrafts.value.length && !savedOnly.value);
function takeChoice(): WorkflowRunChoice | undefined {
  const choice = catalog.value && { catalog: catalog.value, environmentId: selectedEnvironment.value,
    savedOnly: savedOnly.value, externalScope: props.externalScope };
  savedOnly.value = false;
  return choice ?? undefined;
}
function reportRunFailure(error: unknown) {
  if (!props.externalRun && String(error).includes("run-launch-preview-changed")) reloadCatalog.value++;
  props.reportError(String(error).includes("run-launch-") ? new Error(launchError(error, launchLabel)) : error);
}
function remember() {
  const name=entryName.value.trim();
  if(!name||!wf.value||requestInputIssue.value||Object.keys(inputErrors.value).length)return;
  const row={name,values:JSON.parse(JSON.stringify(definedRunInputs(runInputs.value)))};
  savedSets.value=[...savedSets.value.filter(e=>e.name!==name),row];
  entryName.value="";
}
function applySet(row:Entry) {
  inputRevision.value++;
  entryName.value=row.name;
  runInputs.value=JSON.parse(JSON.stringify(row.values));
  inputErrors.value={};
}
let receive:string|undefined;
async function runExternal(inputs: Record<string,JsonValue>,batch:Entry | false,active:()=>boolean, selection?: WorkflowRunChoice) {
  const previous=props.externalState?.runId, choice=reportChoice;
  if(!wf.value||!props.externalRun)return;
  const submitted = props.externalRun(wf.value, inputs, batch ? id => { batch.record=id; } : undefined, selection);
  await nextTick();
  const id=(batch && batch.record) || props.externalState?.runId;
  if (batch && id && id!==previous) batch.record=id;
  await submitted;
  await nextTick();
  if(!id||id===previous||id!==props.externalState?.runId)return;
  if(batch && props.externalState.result)return props.externalState.result;
  if(!active())return;
  if(!batch){
    if(choice!==reportChoice || reviewingReturn())return;
    receive=id;
    if(props.externalState.result){resultOpen.value=true;receive=undefined;}
    return;
  }
  while (props.externalState?.runId===id && active() && !cancelled) {
    const state=props.externalState;
    if(state.result)return state.result;
    if(state.error||(!state.pending && !state.result))return;
    await new Promise(resolve=>setTimeout(resolve,220));
  }
}
let mounted=true;
onBeforeUnmount(()=>{mounted=false;cancelled=true;});
async function runSets() {
  if(inBatch.value||busy.value||!wf.value||!savedSets.value.length||blockedSet.value||blockedCases.value||design.value.dirty||
    wf.value.status==="draft"||design.value.saving||design.value.diskConflict||effectiveEnvironment.value.problem||props.externalRunIssue)return;
  const key=sessionKey.value;
  const generation=design.value.loadEpoch;
  const version=design.value.snapshot;
  const env=effectiveEnvironment.value.name;
  const config=props.externalScope;
  const choice = takeChoice(), generationAtStart = caseGeneration, workflow = wf.value;
  const active=()=>mounted&&sessionKey.value===key&&generation===design.value.loadEpoch&&version===design.value.snapshot&&
    !design.value.dirty&&!design.value.diskConflict&&effectiveEnvironment.value.name===env&&config===props.externalScope;
  savedSets.value=savedSets.value.map(row=>({name:row.name,values:row.values,status:"pending"}));
  batchEpoch.value=design.value.loadEpoch;inBatch.value=true;cancelled=false;receive=undefined;
  const rows=savedSets.value;
  const external=!!props.externalRun;
  try{
    for(const row of rows){
      if(!active()||cancelled||caseGeneration!==generationAtStart)break;
      row.status="running";
      try{
        const result = external ? await runExternal(row.values, row, active, choice)
          : await design.value.run(env, row.values, choice && { ...choice, workflow });
        // Leaving the editor stops the next group. The captured row still owns
        // the real receipt, even when it no longer owns the visible result drawer.
        if(result){
          if(!external && "archiveFile" in result && typeof result.archiveFile==="string")row.record=result.archiveFile;
          row.status=result.verdict??(result.failed?"failed":"passed");
        }else if(!external || !row.record || active() && !props.externalState?.pending && row.status==="running")row.status="incomplete";
        if(!result || result.verdict==="aborted" || !active() || cancelled)break;
      }catch(error){if(row.status==="running")row.status="incomplete";if(active())reportRunFailure(error);break;}
    }
  }finally{
    for(const row of rows)if(row.status==="pending")row.status="cancelled";
    inBatch.value=false;
  }
}
function inspectSet(row:Entry) {
  if(!row.record)return;
  if(props.externalRun)emit('online-record',row.record);
  else if(design.value.root && design.value.root===props.workspace.root && designProjectLocator.value &&
      sameProjectLocator(designProjectLocator.value,props.projectLocator)) {
    emit("open-run-record",{root:design.value.root,project:designProjectLocator.value,kind:"archive",id:row.record});
  }
}

function setRunInput(name: string, text:string) {
  try {
    const entries = Object.entries(runInputs.value).filter(([key]) => key !== name);
    runInputs.value = Object.fromEntries(text === "" ? entries : [...entries, [name, JsonValueSchema.parse(JSON.parse(text))]]);
    delete inputErrors.value[name];
  } catch { inputErrors.value = Object.fromEntries([...Object.entries(inputErrors.value).filter(([key]) => key !== name), [name, t('wf.control.invalidJson')]]); }
}

// 切流或同 locator 重载均开启新编辑会话，不保留上次运行输入或校验错误。
// （残留失效环境名会被主进程「未找到环境」显式拒绝）。编辑不改 workflowId，不重置。
watch(
  () => JSON.stringify([design.value.root, design.value.locator, design.value.loadEpoch]),
  () => {
    receive=undefined;
    entryName.value="";
    inputRevision.value++;
    runEnv.value = "";
    if (!locating.value) {
      resultOpen.value = false;
      returning.value=undefined;
      showReturn.value=false;
      revisionNotice.value=false;
    }
    runInputs.value = {};
    inputErrors.value = {};
  },
  { flush: "sync" },
);

/** 顶栏「运行」：design.run 门控 draft/在途（store 内），链路拒绝统一转报错误通道。 */
async function onRun() {
  if (design.value.diskConflict || design.value.dirty || design.value.saving || inBatch.value || requestInputIssue.value) return;
  syncRunInputDefinitions();
  if (props.externalRunIssue || blockedCases.value || busy.value || Object.keys(inputErrors.value).length || effectiveEnvironment.value.problem) return;
  const selection = takeChoice();
  if (!props.externalRun) design.value.runResult = null;
  const targetLocator = design.value.locator ? { ...design.value.locator } : null;
  const targetRoot = design.value.root;
  const targetGeneration = design.value.loadEpoch;
  const choice=reportChoice;
  try {
    if (props.externalRun && wf.value) {
      await runExternal(definedRunInputs(runInputs.value), false, ()=>mounted && design.value.loadEpoch===targetGeneration, selection);
      return;
    }
    await design.value.run(effectiveEnvironment.value.name, definedRunInputs(runInputs.value),
      selection && wf.value ? { ...selection, workflow: wf.value } : undefined);
  } catch (e) {
    if (design.value.loadEpoch === targetGeneration && design.value.root === targetRoot) reportRunFailure(e);
    return;
  }
  // 运行完成自动打开结果抽屉；切流守卫同 store（await 期间换流，旧流结果不弹）。
  if (mounted && choice===reportChoice && !reviewingReturn() && !design.value.dirty && design.value.runResult && targetLocator && targetRoot
    && props.workspace.root === targetRoot && design.value.root === targetRoot
    && sameProjectLocator(props.projectLocator, targetLocator)
    && design.value.loadEpoch === targetGeneration
    && JSON.stringify(design.value.locator) === JSON.stringify(targetLocator)) resultOpen.value = true;
}
async function stop() { cancelled=true;try { if(props.externalStop)await props.externalStop();else await design.value.cancel(); } catch (error) { props.reportError(error); } }
function workflowChange(value: WorkflowV2) { if (!props.workspace.readOnly) design.value.update(value); }
function edgePort(port?: "true" | "false") {
  if (!props.workspace.readOnly && wf.value && selectedEdgeId.value) design.value.update(applyEdgePort(wf.value, selectedEdgeId.value, port));
}
const bindingIssue = ref(false);
let visitEpoch = 0;
function visitBinding() {
  const epoch = ++visitEpoch;
  bindingIssue.value = false;
  const project = designProjectLocator.value, root = design.value.root, target = boundCase.value;
  if (!target || !project || !root || project.projectId !== target.projectId || root !== props.workspace.root) {
    bindingIssue.value = true;
    return;
  }
  emit("locate-evidence", target, { ...project }, root, ok => {
    if (mounted && epoch === visitEpoch) bindingIssue.value = !ok;
  });
}
async function locate(identity: EvidenceIdentity) {
  const project = designProjectLocator.value, root = design.value.root, result = displayed.value;
  if (!result || !project || !root || project.projectId!==identity.projectId || root!==props.workspace.root) {
    locateIssue.value=t("wf.report.missing"); return;
  }
  const origin = {result,root,project:{...project},online:onlineAnalysis.value,location:showReturn.value ? returnVisit.value?.location : resultLocation.value};
  const done = (ok:boolean) => {
    if (!ok) {
      locateIssue.value=t("wf.report.missing");
      if (displayed.value === result) resultOpen.value=true;
      return;
    }
    returning.value=origin;
    closeReport(true);
  };
  if (identity.locator) {
    emit("locate-evidence",identity,{...project},root,done);
    return;
  }
  const id = identity.workflowId ?? identity.invocationPath?.at(-1)?.workflowId;
  const nodeId = identity.nodeId;
  if (!id || !nodeId || !design.value.locator || design.value.dirty || design.value.diskConflict) return done(false);
  if (locating.value) return;
  const target = {...design.value.locator,workflowId:id}, epoch=design.value.loadEpoch;
  locating.value=true;
  try {
    const current=await design.value.inspectNode(target,nodeId);
    if (!resultOpen.value || displayed.value!==result || root!==design.value.root || epoch!==design.value.loadEpoch) return;
    if (!current || design.value.dirty || design.value.diskConflict) return done(false);
    revisionNotice.value=!!(identity.definitionRevision && current.definitionRevision && identity.definitionRevision!==current.definitionRevision);
    if (id !== design.value.workflowId) {
      returning.value=origin;
      showReturn.value=true;
      await selectWorkflow(target);
      await nextTick();
    }
    if (root!==design.value.root || id!==design.value.workflowId || !wf.value?.nodes.some(node=>node.id===nodeId)) return done(false);
    focusTarget=nodeId;
    done(true);
    reveal(nodeId,true);
  } catch { done(false); }
  finally { locating.value=false; }
}


// —— 工作流列表入口：进入视图/切换项目时拉取（选中与新建即 load 进设计器） ——
// 换项目时先卸载旧项目已载工作流（审查修复：画布不得残留 A 流而绑 B 的索引），
// dirty 时经确认对话框放行；列表拉取不受确认结果影响（树选中项已在新项目）。
const confirmOpen = ref(false);
let pendingAfterUnload: (() => void) | null = null;
function requestUnload(proceed: () => void) {
  const design = props.workflowDesign;
  if (!design.workflow) {
    proceed();
    return;
  }
  if (!design.dirty) {
    design.unload();
    clearSelection();
    proceed();
    return;
  }
  pendingAfterUnload = proceed;
  confirmOpen.value = true;
}
function onDiscardConfirm() {
  props.workflowDesign.unload();
  clearSelection();
  confirmOpen.value = false;
  pendingAfterUnload?.();
  pendingAfterUnload = null;
}
function onDiscardCancel() {
  confirmOpen.value = false;
  pendingAfterUnload = null;
}
/** 顶栏「返回列表」：卸载当前编辑会话回到空态列表（入口常驻可达）。 */
function backToList() {
  if (props.workflowDesign.shelve()) clearSelection();
}

watch(
  () => JSON.stringify([props.workspace.root, props.projectLocator]),
  (key, oldKey) => {
    if (oldKey !== undefined && key !== oldKey && props.workflowDesign.locator
      && !sameProjectLocator(props.workflowDesign.locator, props.projectLocator)) requestUnload(() => {});
    // Local plan sidecars can change in the test view without a project revision change.
    if (props.projectLocator && (!props.externalRun || props.wfList.root !== props.workspace.root
      || !sameProjectLocator(props.wfList.projectLocator, props.projectLocator))) {
      const root = props.workspace.root;
      const locator = { ...props.projectLocator };
      props.wfList.load(root, locator).catch((e) => {
        if (props.workspace.root === root && sameProjectLocator(props.projectLocator, locator)) props.reportError(e);
      });
    }
  },
  { immediate: true },
);

// —— Workflow ↔ Vue Flow 元素（数据源唯一为 store 缓冲，经 wfCanvas 纯变换） ——
// 运行着色（任务 7）：runResult.nodeResults → nodeStates（nodeId→state）注入 stateClass
// （colorForState：passed 绿/failed 红/skipped 灰/noop 蓝）；纯重算不触碰 position。
const nodeStates = computed<Map<string, NodeState> | undefined>(() =>
  visibleResult.value ? nodeStatesFromRunResult(visibleResult.value) : undefined,
);
const flowNodes = computed(() => {
  const w = wf.value;
  if (!w) return [];
  const index = designBindIndex.value;
  const { nodes } = toFlowElements(w, {
    apiIds: index?.apiIds ?? new Set<string>(),
    nodeStates: nodeStates.value,
  });
  const stopped = new Set(visibleResult.value?.nodeResults.filter(row => row.primaryError?.cause === "user-abort").map(row => row.nodeId));
  // 名称预注入契约：画布节点不做查找，apiName/caseName 在此解析进 data；
  // selected 仅为画布选中反馈（与属性面板同一 store 选中态，不改任何数据）。
  return nodes.map((n) => ({
    ...n,
    selected: n.id === selectedNodeId.value || extra.value.includes(n.id),
    data: {
      ...n.data,
      stopped: stopped.has(n.id),
      apiName: (() => {
        if (n.data.node.kind !== "request" && n.data.node.kind !== "noop") return undefined;
        const apiId = n.data.node.apiId;
        const candidates = apiId ? index?.apiLocatorsById.get(apiId) : undefined;
        const locator = candidates?.length === 1 ? candidates[0] : undefined;
        return locator && index ? index.apiNames.get(apiLocatorKey(locator)) : undefined;
      })(),
      caseName: (() => {
        if (n.data.node.kind !== "request" && n.data.node.kind !== "noop") return undefined;
        const apiId = n.data.node.apiId;
        const caseId = n.data.node.caseId;
        const candidates = apiId ? index?.apiLocatorsById.get(apiId) : undefined;
        const locator = candidates?.length === 1 ? candidates[0] : undefined;
        return locator && caseId && index ? index.caseNames.get(apiCaseKey(locator, caseId)) : undefined;
      })(),
    },
  }));
});

/** 条件摘要（画布边标签）：截断 24 字符（规格 §4）。 */

const flowEdges = computed(() => {
  const w = wf.value;
  if (!w) return [];
  return toFlowElements(w).edges.map((e) => ({
    ...e,
    label: e.data.edge.port === "true" ? t("wf.control.truePort") : e.data.edge.port === "false" ? t("wf.control.falsePort") : "",
    selected: e.id === selectedEdgeId.value,
    class: edgeIssueIds.value.has(e.id) ? "wf-edge-issue" : undefined,
  }));
});

const selectedNodeData = computed(() =>
  selectedNodeId.value ? (flowNodes.value.find((n) => n.id === selectedNodeId.value)?.data ?? null) : null,
);
function resolveCase(apiId:string,caseId:string) {
  const index=designBindIndex.value;
  const candidates=index?.apiLocatorsById.get(apiId);
  if(!index||candidates?.length!==1)return;
  const locator=candidates[0]!;
  const variants=index.caseMeta?.get(apiCaseKey(locator,caseId));
  if(!variants?.length || effectiveEnvironment.value.problem)return;
  const env=effectiveEnvironment.value.name;
  const chain=env?props.environmentChains?.find(e=>e.name===env && (!props.projectEnvironment || e.id===props.projectEnvironment.value))?.chain:[];
  if(!chain)return;
  const item=selectEffectiveCases(variants.map(v=>({...v,id:caseId})),chain)[0];
  if(item && variants.filter(v=>v.scope===item.scope).length!==1)return;
  if(item)return {locator,item};
}
provide('wf-choices',computed(()=>wf.value?variableChoices(wf.value,selectedNodeId.value,(api,caseId)=>resolveCase(api,caseId)?.item.names??[]):[]));
const variableSteps=computed(()=>{
  const current=visibleResult.value;
  if(!current || current.workflowId!==wf.value?.id || busy.value || effectiveEnvironment.value.problem)return [];
  if(!sampleMatchesContext({environment:effectiveEnvironment.value.name??"",snapshot:current.environmentName,
    sameLocation:!props.externalRun || props.externalState?.matchesContext===true}))return [];
  return workflowReport(current).steps;
});
function nodeTitle(id:string){
  const pos=wf.value?.nodes.findIndex(n=>n.id===id)??-1;
  const n=wf.value?.nodes[pos];
  return n ? "#"+(pos+1)+" "+(n.label||t("wf.control.kinds."+n.kind)) : "";
}
const variableLinks=computed(()=>{
  const flow=wf.value;
  if(!flow)return [];
  return variablesInScope(flow,selectedNodeId.value,(api,id)=>resolveCase(api,id)?.item).map(item=>{
    const step=variableSteps.value.find(s=>s.node.nodeId===item.owner);
    const row=step?.rows.at(-1);
    const owner=flow.nodes.find(n=>n.id===item.owner);
    const scope=owner?.kind==="request" && owner.apiId && owner.caseId ? resolveCase(owner.apiId,owner.caseId)?.item.scope : undefined;
    const source=row?.evidence?.identity?.locator;
    const sample=step?.node.state!=="passed" ? undefined : step.node.kind==="assign" ? maskedSample(step.node.facts?.assignments?.find(a=>a.name===item.name)?.value)
      : owner?.kind==="request" && source && scope && source.apiId===owner.apiId && source.caseId===owner.caseId &&
        scope===source.scope && row?.passed && !row.skipped && (row.attempt??1)===(step?.node.attempts?.at(-1)?.attempt??row.attempt??1)
        ? latestPreview(item.name,row.evidence?.extractions) : undefined;
    return {...item,sample};
  });
});
const boundCase = computed(() => {
  // A restored selection exists before the canvas and multi-select state are mounted.
  const node = wf.value?.nodes.find(item => item.id === selectedNodeId.value);
  if(node?.kind!=="request"||!node.apiId||!node.caseId)return;
  const found=resolveCase(node.apiId,node.caseId);
  if(!found)return;
  const {collectionId,folderIds,apiId,projectId}=found.locator;
  return {projectId,definitionRevision:"",locator:{collectionId,folderIds:[...folderIds],apiId,caseId:node.caseId,scope:found.item.scope}};
});
watch([selectedNodeId, boundCase], () => {
  ++visitEpoch;
  bindingIssue.value = false;
});
const selectedReferences = computed(() => {
  const node = selectedNodeData.value?.node;
  if (!node) return [];
  return [...('workflowId' in node ? [node.workflowId] : []), ...(node.kind === 'parallel' ? node.branches.map(branch => branch.workflowId) : []),
    ...(node.policy?.onError ? [node.policy.onError.workflowId] : []), ...(node.policy?.finally ? [node.policy.finally.workflowId] : [])];
});
// Local draft hints are advisory. Authoritative closure/preparation validation remains in Core.
const draftFindings = computed(() => {
  const workflow = wf.value;
  if (!workflow) return [];
  const findings: Array<{ nodeId?: string; field: string; message: string }> = [];
  const add = (nodeId: string | undefined, field: string, key: string) => findings.push({ nodeId, field, message: t(`wf.control.${key}`) });
  const entries = workflow.nodes.filter(node => !workflow.edges.some(edge => edge.to === node.id));
  if (entries.length !== 1) add(undefined, 'nodes', 'entryCount');
  for (const node of workflow.nodes) {
    const edges = workflow.edges.filter(edge => edge.from === node.id);
    if (node.kind === 'request') {
      const candidates = node.apiId && designBindIndex.value?.apiLocatorsById.get(node.apiId);
      const locator = candidates && candidates.length === 1 && candidates[0];
      const key = !node.apiId || !node.caseId ? 'binding'
        : designBindIndex.value && (!locator || !designBindIndex.value.caseNames.has(apiCaseKey(locator, node.caseId))) ? 'missing' : '';
      if (key) findings.push({ nodeId: node.id, field: 'caseId', message: t('wf.checks.' + key) });
    }
    if (node.kind === 'condition') {
      if (edges.some(edge => !edge.port) || new Set(edges.map(edge => edge.port)).size !== edges.length) add(node.id, 'edges.port', 'conditionPorts');
    } else if (edges.length > 1) add(node.id, 'edges', 'fanOut');
    if (workflow.nodes.length > 1 && !workflow.edges.some(edge => edge.to === node.id || edge.from === node.id)) add(node.id, 'edges', 'graphIncomplete');
    const calls = node.kind === 'parallel' ? node.branches : 'workflowId' in node ? [node] : [];
    const targets = new Set<string>();
    calls.forEach((call, index) => {
      const field = node.kind === 'parallel' ? `branches[${index}]` : '';
      if (!workflowOptions.value.some(item => item.id === call.workflowId)) add(node.id, `${field}.workflowId`, 'missingReference');
      const local = new Set<string>();
      for (const target of Object.values(call.outputs)) {
        if (local.has(target) || (node.kind === 'parallel' && node.join === 'all' && targets.has(target))) add(node.id, `${field}.outputs`, 'outputConflict');
        local.add(target); targets.add(target);
      }
    });
  }
  return findings;
});
/** 画布连线错误态（纯展示）：复用草稿诊断里指向出边的结论，标红该节点的出边。 */
const edgeIssueIds = computed(() => {
  const ids = new Set<string>();
  const workflow = wf.value;
  if (!workflow) return ids;
  for (const finding of draftFindings.value) {
    if (!finding.nodeId || !finding.field.startsWith('edges')) continue;
    for (const edge of workflow.edges) if (edge.from === finding.nodeId) ids.add(edge.id);
  }
  return ids;
});
const selectedEdgeData = computed(() =>
  selectedEdgeId.value ? (flowEdges.value.find((e) => e.id === selectedEdgeId.value)?.data ?? null) : null,
);

// —— 画布事件 → wfCanvas 变换 → store 缓冲 ——
type Kind = WorkflowNode["kind"];
const canvas = ref<HTMLElement>();
const palette = ref<HTMLElement>();
const searchBox = ref<HTMLInputElement>();
let flow: VueFlowStore | undefined;
const menu = ref<{x:number;y:number;where:Placement;context?:string}>();
const query=ref("");
const extra=ref<string[]>([]);
const pendingDelete=ref<{ids:string[];count:number;original: string}>();
const groups: {key:string;items:Kind[]}[]=[
  {key:"basic",items:["request","assign","assert","delay"]},
  {key:"flow",items:["condition","subflow","loop","parallel"]},
  {key:"other",items:["noop"]},
];
const options = computed(()=>groups.map(g=>({...g,items:g.items.filter(k=>
  (t("wf.control.kinds."+k)+" "+k).toLowerCase().includes(query.value.trim().toLowerCase()))})).filter(g=>g.items.length));
const editable=computed(()=>!inBatch.value && !props.workspace.readOnly && !design.value.saving && !!wf.value);
function pickFirst(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.repeat) return;
  const kind = options.value[0]?.items[0];
  if (!kind) return;
  event.preventDefault();
  addNode(kind);
}
function hide() {menu.value=undefined; query.value="";}
function outside(e:Event) {if (menu.value && !palette.value?.contains(e.target as Node)) hide();}
onMounted(()=>{document.addEventListener("pointerdown",outside,true);});
onBeforeUnmount(()=>{document.removeEventListener("pointerdown",outside,true);});
watch(()=>[design.value.loadEpoch, design.value.workflowId, props.workspace.readOnly],()=>{hide();extra.value=[];pendingDelete.value=undefined;});
function openMenu(e:MouseEvent|TouchEvent, where:Placement={}, context?:string) {
  e.preventDefault();
  if (!editable.value) return;
  const p="touches" in e ? e.changedTouches[0] : e;
  if(!p) return;
  menu.value={x:Math.max(4,Math.min(window.innerWidth-234,p.clientX)),y:Math.max(4,Math.min(window.innerHeight-(context?172:458),p.clientY+6)),where,context};
  void nextTick(()=>{searchBox.value?.focus();});
}
function pick(id:string) {
  selectedNodeId.value=id;
  selectedEdgeId.value=null;
  extra.value=[];
  canvas.value?.focus({preventScroll:true});
}
function onNodeClick({node,event}: NodeMouseEvent) {
  const previous=[...extra.value,...(selectedNodeId.value?[selectedNodeId.value]:[])];
  pick(node.id);
  if (event && (event.shiftKey||event.ctrlKey||event.metaKey)) extra.value=previous.filter(id=>id!==node.id);
}
function onEdgeClick({edge}: EdgeMouseEvent) {
  selectedEdgeId.value=edge.id; selectedNodeId.value=null; extra.value=[];
  canvas.value?.focus({preventScroll:true});
}
function contextNode({node,event}:NodeMouseEvent){pick(node.id);openMenu(event,{},node.id);}
function point(e:MouseEvent|TouchEvent){
  const pos="touches" in e?e.changedTouches[0]:e;
  const rect=canvas.value?.getBoundingClientRect();
  return rect && pos ? flow?.project({x:pos.clientX-rect.left,y:pos.clientY-rect.top}) : undefined;
}
let dragging:Placement|undefined;
function dragBegin(event: {nodeId?:string|null;handleType?:string|null;handleId?:string|null}) {
  dragging = event.nodeId && event.handleType==="source" ? {source:event.nodeId,port:event.handleId==="true"||event.handleId==="false"?event.handleId:undefined} : undefined;
}
function dragEnd(e?:MouseEvent|TouchEvent){
  const drop=dragging; dragging=undefined;
  if (drop && e && e.target instanceof Element && e.target.classList.contains("vue-flow__pane") && !occupied(drop))
    openMenu(e,{...drop,point:point(e)});
}
function occupied(where:Placement){return wf.value?.edges.some(edge=>edge.from===where.source && edge.port===where.port);}
function append(e:MouseEvent,source:string,port?:"true"|"false") {
  const next=wf.value?.edges.find(edge=>edge.from===source && edge.port===port);
  openMenu(e,{source,port,edge:next?.id});
}
function reveal(id:string,center=false) {
  pick(id);
  void nextTick(()=>requestAnimationFrame(()=>{
    const n=flow?.findNode(id);
    if(!n||selectedNodeId.value!==id||!canvas.value) return;
    const {x,y,zoom}=flow!.getViewport();
    const left=x+n.position.x*zoom, top=y+n.position.y*zoom;
    if(center || left<0 || top<0 || left+246*zoom>canvas.value.clientWidth || top+135*zoom>canvas.value.clientHeight)
      void flow?.setCenter(n.position.x+112,n.position.y+55,{zoom,duration:160});
  }));
}
function addNode(kind:Kind, copy?:WorkflowNode) {
  const w=wf.value, target=menu.value?.where??{};
  hide();
  if (!w||!editable.value) return;
  const created=createDesignerNode(kind,workflowOptions.value.find(item=>item.id!==w.id)?.id ?? w.id);
  const label=t("wf.control.kinds."+kind);
  const node=copy?{...JSON.parse(JSON.stringify(copy)),id:created.id,label:(copy.label||label)+" · "+t('wf.canvas.copy')}:{...created,label};
  try {
    const next=placeStep(w,node,target);
    if(next===w)return;
    design.value.update(next);
    reveal(node.id);
  }catch(error){props.reportError(error);}
}
function duplicate() {
  const selected=selectedNodeData.value?.node;
  if(selected) addNode(selected.kind,selected);
}
function renameNode() {
  hide();
  void nextTick(()=>canvas.value?.parentElement?.querySelector<HTMLInputElement>('[data-testid="wf-node-label"]')?.select());
}
function adoptWorkflow(next: import("@apitern/core").Workflow) {
  if (!wf.value || !editable.value || design.value.invalidProperties) return;
  const old = new Set(wf.value.nodes.map(node => node.id));
  const added = next.nodes.find(node => !old.has(node.id) && node.kind === "request");
  design.value.update(next);
  if (added) void nextTick(() => reveal(added.id));
}
function travel(forward=false) {
  hide();
  if (!editable.value || design.value.invalidProperties) return;
  design.value.travel(forward);
  extra.value=[];
  canvas.value?.focus({preventScroll:true});
}
function fit(){void flow?.fitView({padding:0.15,maxZoom:1.1,duration:180});}
function arrange(){
  if(!wf.value||!editable.value)return;
  design.value.update(layoutSteps(wf.value));
  void nextTick(fit);
}
function pendingNodeInput(ids: string[]) {
  return Object.keys(design.value.propertyDrafts).find(key => {
    const nodeId = design.value.propertyDrafts[key]?.nodeId;
    return !!nodeId && ids.includes(nodeId);
  });
}
const removalBlocked = computed(() => !!selectedNodeId.value && !!pendingNodeInput([...extra.value, selectedNodeId.value]));
function protectNodeInputs(ids:string[]) {
  const key = pendingNodeInput(ids);
  if (!key) return false;
  void returnToProperty(key);
  return true;
}
function removeNodes(ids:string[]){
  hide();
  if(!editable.value||!wf.value||!ids.length||protectNodeInputs(ids))return;
  const result=removal(wf.value,ids);
  if(result.complex)pendingDelete.value={ids,count:result.affected,original:JSON.stringify(wf.value)};
  else {design.value.update(result.next);clearSelection();}
}
function confirmRemove(){
  const target=pendingDelete.value;
  pendingDelete.value=undefined;
  if (!editable.value || !target || !wf.value || JSON.stringify(wf.value)!==target.original || protectNodeInputs(target.ids))return;
  design.value.update(removal(wf.value,target.ids).next);
  clearSelection();
}
function removeSelectedNode(){
  if(selectedNodeId.value)removeNodes([...extra.value,selectedNodeId.value]);
}
function canvasKey(e:KeyboardEvent){
  if(e.target instanceof Element && e.target.closest('input,textarea,select,button,[contenteditable=true]'))return;
  if(e.key==="Escape"){hide();clearSelection();return;}
  if(!editable.value||pendingDelete.value)return;
  const key=e.key.toLowerCase();
  const modifier=e.metaKey||e.ctrlKey;
  if (flow && (key==="delete"||key==="backspace"||modifier&&key==="d")) {
    // Tab + Space, rectangle selection and pointer clicks all use Vue Flow's active selection.
    const nodes=flow.getSelectedNodes.value.map(n=>n.id);
    const edges=flow.getSelectedEdges.value.map(e=>e.id);
    if(!nodes.length&&!edges.length)return;
    if(modifier && key==="d"){
      if(nodes.length!==1)return;
      pick(nodes[0]!);duplicate();
    } else if(nodes.length)removeNodes(nodes);
    else if(wf.value){
      const selected=new Set(edges);
      design.value.update({...wf.value,edges:wf.value.edges.filter(edge=>!selected.has(edge.id))});
      clearSelection();
    }
    e.preventDefault();e.stopPropagation();return;
  }
  if(modifier && (key==="z"||key==="y")) travel(key==="y"||e.shiftKey);
  else if(modifier && key==="d")duplicate();
  else if(key==="delete"||key==="backspace"){
    if(selectedEdgeId.value&&wf.value){design.value.update(applyEdgeRemove(wf.value,selectedEdgeId.value));clearSelection();}
    else removeSelectedNode();
  } else return;
  e.preventDefault(); e.stopPropagation();
}
function onNodeChange(patch: WfNodePatch) {
  if (props.workspace.readOnly) return;
  const w = wf.value;
  if (!w || !selectedNodeId.value) return;
  design.value.update(applyNodeUpdate(w, selectedNodeId.value, patch));
}

function onConnect({ source, target, sourceHandle }: Connection) {
  dragging=undefined;
  if (props.workspace.readOnly) return;
  const w = wf.value;
  if (!w || !source || !target) return;
  // 自环/重复边拒绝在数据层（错误文案统一），此处仅转报
  try {
    design.value.update(applyEdgeAdd(w, { source, target, ...(sourceHandle === "true" || sourceHandle === "false" ? { port: sourceHandle } : {}) }));
  } catch (e) {
    props.reportError(e);
  }
}

/** 拖拽落点写回：以新建 position 对象替换（浅共享交接，见 applyNodeMove 注释）。 */
function onNodeDragStop({ node, nodes }: NodeDragEvent) {
  if (props.workspace.readOnly) return;
  const w = wf.value;
  if (!w) return;
  design.value.update((nodes?.length ? nodes : [node]).reduce<WorkflowV2>((flow,n)=>applyNodeMove(flow,n.id,{...n.position}),w));
}

/** 画布键盘删除（remove 变更）与属性面板删除同一变换；position/select 等变更不回写。 */
function onNodesChange(changes: NodeChange[]) {
  if (props.workspace.readOnly) return;
  const w = wf.value;
  if (!w) return;
  const removed=changes.flatMap(change=>change.type==="remove"?[change.id]:[]);
  if(removed.length){removeNodes(removed);return;}
  let next=w;
  for (const change of changes) if(change.type==="position" && change.dragging===false && change.position)
    next=applyNodeMove(next,change.id,{...change.position});
  if(next!==w)design.value.update(next);
}

function onEdgesChange(changes: EdgeChange[]) {
  if (props.workspace.readOnly) return;
  const w = wf.value;
  if (!w) return;
  let next = w;
  for (const c of changes) {
    if (c.type === "remove") next = applyEdgeRemove(next, c.id);
  }
  if (next !== w) {
    if (selectedEdgeId.value && !next.edges.some((e) => e.id === selectedEdgeId.value)) selectedEdgeId.value = null;
    design.value.update(next);
  }
}

/** 画布边路径（#edge-wfEdge 插槽）：默认贝塞尔 + 条件摘要标签 + 方向箭头。 */
function edgeGeom(p: { sourceX: number; sourceY: number; targetX: number; targetY: number }) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX: p.sourceX,
    sourceY: p.sourceY,
    targetX: p.targetX,
    targetY: p.targetY,
  });
  return { path, labelX, labelY };
}

/** 生命周期组锁：dirty（防 setStatus 成功覆盖编辑缓冲）/保存或在途迁移时全组禁用。 */
const lifecycleLocked = computed(
  () => !!design.value.diskConflict || design.value.dirty || design.value.saving || pendingAction.value !== null,
);
/** dirty 提示（原生 title，禁用态仍可见）；非 dirty 不出提示。 */
const dirtyHint = computed(() => (design.value.dirty ? t("wf.dirtySaveFirst") : undefined));
</script>

<template>
  <div class="wf-designer" data-testid="wf-designer">
    <div v-if="design.running && !running" class="wf-inflight" data-testid="wf-background-run">
      <span class="wf-inflight-text">{{ design.activeRun?.name || design.activeRun?.locator.workflowId }} · {{ t(design.stopping ? 'wf.control.stopping' : 'wf.run') }}</span>
      <button type="button" class="wf-ghost" :disabled="design.stopping" @click="stop">{{ t('wf.control.stop') }}</button>
    </div>
    <WfList
      v-if="!wf"
      :key="JSON.stringify([workspace.root, projectLocator])"
      :wf-list="wfList" :position="workbench" :root="workspace.root" :project="projectLocator"
      :has-draft="locator => design.hasWorkflowDraft(workspace.root, locator)"
      :read-only="workspace.readOnly" :epoch="design.loadEpoch" :report-error="reportError"
      :unavailable="design.positionUnavailable"
      @select="selectWorkflow"
      @usage="(kind, id, source, index, phase) => emit('usage', kind, id, source, index, phase)"
    />

    <template v-else>
      <!-- 顶栏：名称 + 状态 + 未保存 + 返回列表 + 节点操作 + 保存 + 生命周期 + 运行门控 -->
      <div class="wf-topbar" data-testid="wf-topbar">
        <div class="wf-identity">
          <button type="button" class="wf-back" data-testid="wf-back-to-list" @click="backToList">
            <ArrowLeftOutlined aria-hidden="true" />
            {{ t("wf.backToList") }}
          </button>
          <span class="wf-title" data-testid="wf-title" :title="wf.name">{{ wf.name }}</span>
          <RevisionLink kind="workflow" :asset-id="wf.id" />
          <span class="pill" :class="'is-' + wf.status" data-testid="wf-status">{{ t(`wf.status.${wf.status}`) }}</span>
          <span v-if="design.dirty" class="pill is-warn" data-testid="wf-dirty" :title="t('wf.unsaved')">{{ t("wf.unsaved") }}</span>
          <span v-if="workspace.readOnly" class="pill is-warn">{{ t("workspace.readonlyBadge") }}</span>
        </div>
        <div class="wf-actions">
          <div class="wf-group">
            <a-button size="small" data-testid="wf-add-node" :disabled="!editable" @click="openMenu($event)"><PlusOutlined /> {{ t('wf.control.addNode') }}</a-button>
            <AiModelPlan v-if="ai?.planContext" :ai="ai" :project="externalRun ? undefined : designProjectLocator"
              :workflow="wf" :targets="sequenceChoices" :disabled="!editable || design.invalidProperties"
              :environment-id="effectiveEnvironment.name" :location-key="externalScope" @workflow="adoptWorkflow" />
            <AiDraftPlans :workflow="wf" :targets="sequenceChoices" :disabled="!editable" @workflow="flow => editable && design.update(flow)" />
            <a-button type="text" size="small" data-testid="wf-undo" :aria-label="t('wf.canvas.undo')" :title="t('wf.canvas.undo')+' (Ctrl+Z)'" :disabled="!editable || design.invalidProperties || !design.past.length" @click="travel()"><UndoOutlined /></a-button>
            <a-button type="text" size="small" data-testid="wf-redo" :aria-label="t('wf.canvas.redo')" :title="t('wf.canvas.redo')+' (Ctrl+Y)'" :disabled="!editable || design.invalidProperties || !design.future.length" @click="travel(true)"><RedoOutlined /></a-button>
          </div>
          <span class="wf-sep" aria-hidden="true"></span>
          <div class="wf-group">
            <a-button size="small" :type="design.dirty?'primary':'default'" data-testid="wf-save" :loading="design.saving"
              :disabled="!design.dirty || design.invalidProperties || workspace.readOnly || workspace.hasPendingDiskRefresh?.() || !!design.diskConflict" @click="save">
              {{ t("wf.save") }}
            </a-button>
          </div>
          <span class="wf-sep" aria-hidden="true"></span>
          <!-- 生命周期组：可用性随 status；dirty/在途时全组禁用（title 仅 dirty 时提示先保存） -->
          <div class="wf-group">
            <a-button
              size="small"
              v-show="wf.status === 'draft'" data-testid="wf-publish"
              :disabled="workspace.readOnly || lifecycleLocked || wf.status !== 'draft'"
              :loading="pendingAction === 'publish'"
              :title="dirtyHint"
              @click="changeStatus('publish')"
            >
              {{ t("wf.publish") }}
            </a-button>
            <a-button
              size="small"
              v-show="wf.status === 'published'" data-testid="wf-enable"
              :disabled="workspace.readOnly || lifecycleLocked || wf.status !== 'published'"
              :loading="pendingAction === 'enable'"
              :title="dirtyHint"
              @click="changeStatus('enable')"
            >
              {{ t("wf.enable") }}
            </a-button>
            <a-button
              size="small"
              v-show="wf.status === 'enabled'" data-testid="wf-retract"
              :disabled="workspace.readOnly || lifecycleLocked || wf.status !== 'enabled'"
              :loading="pendingAction === 'retract'"
              :title="dirtyHint"
              @click="changeStatus('retract')"
            >
              {{ t("wf.retract") }}
            </a-button>
          </div>
          <span class="wf-sep" aria-hidden="true"></span>
          <!-- 运行接线（任务 7）：draft 禁用并提示先发布；环境按名称引用（首项=不传 envName） -->
          <div class="wf-group">
            <a-select
              v-if="!externalRun && !projectEnvironment"
              v-model:value="runEnv"
              class="wf-run-env"
              size="small"
              :options="runEnvOptions"
              data-testid="wf-run-env"
            />

            <a-button
              size="small"
              data-testid="wf-run"
              :disabled="blockedCases || !!externalRunIssue || !!effectiveEnvironment.problem || wf.status === 'draft' || !!design.diskConflict || design.dirty || design.saving || busy || inBatch || !!requestInputIssue || Object.keys(inputErrors).length > 0"
              :loading="running"
              :title="wf.status === 'draft' ? t('wf.runDraftDisabled') : undefined"
              @click="onRun"
            >
              {{ t("wf.run") }}
            </a-button>
            <span v-if="running" role="status" data-testid="wf-progress">{{ progressLabel }}</span>
            <a-button v-if="running||ownedBatch" size="small" data-testid="wf-stop" :disabled="design.stopping || (externalState && !externalState.canStop)" @click="stop">{{ t(design.stopping ? 'wf.control.stopping' : 'wf.control.stop') }}</a-button>
            <a-button size="small" data-testid="wf-stress" :disabled="wf.status === 'draft' || !!design.diskConflict || design.dirty || design.saving || !design.locator || !!draftFindings.length" @click="design.locator && emit('stress-workflow', { ...design.locator })">{{ t('case.stress') }}</a-button>
            <!-- 「结果」：运行结果就绪后可打开结果抽屉（运行完成亦会自动打开） -->
            <a-button v-if="visibleResult || !externalState?.stopStatus"
              size="small"
              data-testid="wf-results"
              :disabled="!visibleResult"
              @click="openReport()"
            >
              {{ t("wf.results") }}
            </a-button>
            <a-button v-if="externalState" size="small" data-testid="wf-open-record" @click="emit('online-record',externalState.runId)">{{launchLabel("inspect")}}</a-button>
            <a-button v-if="record" size="small" data-testid="wf-open-record" @click="emit('open-run-record', record)">{{ launchLabel("inspect") }}</a-button>
          </div>
        </div>
        <p v-if="revisionNotice && !resultOpen" role="status" class="wf-issue-bar">{{ t("wf.report.changed") }}</p>
        <p v-if="externalState?.stopStatus && !visibleResult" role="status" class="wf-issue-bar" data-testid="wf-stop-receipt">
          {{ t(externalState.stopStatus === 'stopping' ? 'wf.control.stopping' : 'wf.report.' + externalState.stopStatus) }}
          <span v-if="externalState.uncertain"> · {{ t('onlineExecution.states.uncertain') }}</span>
        </p>
        <p v-else-if="externalState?.error" role="alert" class="wf-issue wf-issue-bar">{{externalState.error}}</p>
        <p v-if="externalRunIssue || effectiveEnvironment.problem || caseIssue" role="status" class="wf-issue wf-issue-bar">
          {{ externalRunIssue || effectiveEnvironment.problem || caseIssue }}
          <button type="button" v-if="caseIssue && !loadingCatalog && !externalRun && !catalog" @click="reloadCatalog++">{{ t("quality.scope") }}</button>
        </p>
      </div>
      <SuiteSavedVersion v-if="caseDrafts.length && catalog" v-model="savedOnly" :affected="caseDrafts" source="workflow"
        :revision="catalog.context.revision" :disabled="busy || inBatch || design.dirty || design.saving || !!externalRunIssue || !!design.diskConflict" />
      <details v-if="Object.keys(wf.inputs).length" :open="inputsOpen" @toggle="inputsOpen=($event.target as HTMLDetailsElement).open" class="wf-run-inputs" data-testid="wf-run-inputs">
        <summary>{{ t('wf.control.runInputs') }}</summary>
        <div class="wf-run-input-grid">
          <label v-for="(definition, name) in wf.inputs" :key="name" class="wf-run-input"><span>{{name}}<span v-if="definition.required && definition.default === undefined" class="wf-required"> *</span> · {{t(Object.hasOwn(runInputs,name)?'wf.entry.value':definition.default!==undefined?'wf.entry.fallback':'wf.entry.empty')}}</span>
            <WfInput :key="inputRevision" :name="name" :raw="Object.hasOwn(runInputs,name)?JSON.stringify(runInputs[name]):undefined"
              :placeholder="definition.default===undefined ? name : JSON.stringify(definition.default)" :disabled="running||inBatch" :invalid="Object.hasOwn(inputErrors,name)"
              @change="setRunInput(name,$event)" />
            <span v-if="Object.hasOwn(inputErrors,name)" role="alert" class="wf-run-input-error">{{inputErrors[name]}}</span>
          </label>
        </div>
        <div class="wf-presets">
          <small>{{t("wf.entry.session")}}</small>
          <input v-model="entryName" :placeholder="t('wf.entry.preset')" data-testid="wf-set-name" maxlength="60" />
          <a-button size="small" data-testid="wf-remember" @click="remember" :disabled="inBatch||busy||!entryName.trim()||!!requestInputIssue||!!Object.keys(inputErrors).length">{{t(savedSets.some(s=>s.name===entryName.trim())?'wf.entry.replace':'wf.entry.save')}}</a-button>
          <a-button v-if="savedSets.length" size="small" data-testid="wf-run-sets" @click="runSets" :disabled="blockedCases||inBatch||busy||!!blockedSet||wf.status==='draft'||design.dirty||design.saving||!!design.diskConflict||!!effectiveEnvironment.problem||!!externalRunIssue">{{t('wf.entry.runAll',{n:savedSets.length})}}</a-button>
          <span role="alert" v-if="blockedSet">{{blockedSet.name}} · {{t('wf.entry.invalid')}}</span>
          <span v-else-if="requestInputIssue">{{t('wf.entry.required',{name:requestInputIssue})}}</span>
          <div v-for="row in savedSets" :key="row.name" class="set-row">
            <a-button size="small" :disabled="inBatch||running" @click="applySet(row)">{{row.name}}</a-button>
            <button v-if="row.status" class="wf-action" :disabled="!row.record" @click="inspectSet(row)">{{ t('wf.setState.'+row.status) }}</button>
            <a-button size="small" type="text" :aria-label="t('common.delete')" :disabled="inBatch" @click="savedSets=savedSets.filter(s=>s!==row)"><DeleteOutlined /></a-button>
          </div>
        </div>
      </details>
      <div v-if="externalRun && design.diskConflict" class="wf-conflict" role="alert">
        <strong>{{ t('wf.manage.' + design.diskConflict.reason) }}</strong>
        <span v-if="remote">{{ t('wf.manage.summary',{name:remote.name,n:remote.nodes.length,e:remote.edges.length}) }}</span>
        <details v-if="differences.length"><summary>{{ t("wf.manage.compare") }}</summary><ul><li v-for="(diff,index) in differences" :key="index">{{ diff }}</li></ul></details>
        <a-button :disabled="workspace.readOnly || managing || design.invalidProperties" @click="saveCopy">{{ t('wf.manage.keep') }}</a-button>
        <a-button :disabled="managing" @click="requestUnload(() => {})">{{ t('wf.manage.discard') }}</a-button>
      </div>
      <div v-if="design.invalidProperties" class="wf-draft-findings" data-testid="wf-property-errors">
        <strong>{{ t('wf.control.correctInputs') }}</strong>
        <ul><li v-for="(draft, key) in design.propertyDrafts" :key="key">
          <button type="button" class="wf-finding-node" data-testid="wf-property-return" @click="returnToProperty(key)">
            {{ draft.nodeId ? nodeTitle(draft.nodeId) : wf.name }} · {{ t('wf.control.' + draft.field) }}
          </button>
          <span v-if="draft.message" data-testid="wf-field-error" role="alert">{{ draft.message }}</span>
          <button v-if="!workspace.readOnly" type="button" class="wf-ghost" @click="dropProperty(key)">{{ t('wf.control.resetInput') }}</button>
        </li></ul>
      </div>
      <details v-if="draftFindings.length" class="wf-draft-findings" data-testid="wf-draft-findings"><summary>{{ t('wf.control.findings') }} · {{ draftFindings.length }}</summary><ul><li v-for="(finding, index) in draftFindings" :key="index"><button v-if="finding.nodeId" type="button" class="wf-finding-node" @click="selectedNodeId = finding.nodeId; selectedEdgeId = null">{{ finding.nodeId }}</button><span class="wf-finding-field">{{ finding.field }}</span><span>{{ finding.message }}</span></li></ul></details>

      <!-- 启用校验错误（set-status 返回 errors 非空）：逐条展示，可关闭（store.dismissValidation） -->
      <a-alert
        v-if="design.validationErrors.length > 0"
        class="wf-errors"
        type="error"
        show-icon
        data-testid="wf-errors"
        @close="design.dismissValidation()"
      >
        <template #message>
          <span class="wf-errors-title">{{ t("wf.enableValidationFailed") }}</span>
          <ul class="wf-error-list">
            <li v-for="(err, index) in design.validationErrors" :key="index" data-testid="wf-error-item">{{ err }}</li>
          </ul>
        </template>
        <template #closeText><span data-testid="wf-errors-close">{{ t("common.close") }}</span></template>
      </a-alert>

      <div class="wf-body">
        <!-- 中央画布（受控）：数据层唯一来源为 store 缓冲 -->
        <div ref="canvas" class="wf-canvas-wrap" tabindex="0" data-testid="wf-canvas" @keydown="canvasKey">
          <div class="canvas-tools">
            <a-button size="small" :title="t('wf.canvas.fit')" :aria-label="t('wf.canvas.fit')" @click="fit"><AimOutlined /></a-button>
            <a-button size="small" :title="t('wf.canvas.arrange')" :aria-label="t('wf.canvas.arrange')" data-testid="wf-layout" :disabled="!editable || !wf.nodes.length" @click="arrange"><PartitionOutlined /></a-button>
          </div>
          <VueFlow
            :key="JSON.stringify([design.root, design.locator])"
            :default-viewport="design.viewport" @viewport-change-end="design.viewport = $event"
            :nodes="flowNodes"
            :edges="flowEdges"
            :auto-pan-on-connect="false"
            :nodes-draggable="!workspace.readOnly"
            :nodes-connectable="!workspace.readOnly"
            :delete-key-code="null"
            @init="(instance:VueFlowStore)=>flow=instance"
            @node-context-menu="contextNode"
            @pane-context-menu="openMenu($event,{point:point($event)})"
            @connect-start="dragBegin" @connect-end="dragEnd"
            @node-click="onNodeClick"
            @edge-click="onEdgeClick"
            @pane-click="clearSelection"
            @connect="onConnect"
            @node-drag-stop="onNodeDragStop"
            @nodes-change="onNodesChange"
            @edges-change="onEdgesChange"
          >
            <template #node-wf="nodeProps">
              <div class="step-host" :class="{active:nodeProps.selected}">
                <WfNode :data="nodeProps.data" />
                <div v-if="editable" class="step-quick nodrag nopan">
                  <button type="button" :title="t('wf.canvas.duplicate')" @click.stop="pick(nodeProps.id);duplicate()"><CopyOutlined /></button>
                  <button type="button" :disabled="!!pendingNodeInput([nodeProps.id])" :title="t('wf.deleteNode')" @click.stop="removeNodes([nodeProps.id])"><DeleteOutlined /></button>
                </div>
                <template v-if="editable">
                  <button v-for="port in (nodeProps.data.node.kind==='condition'?['true','false'] as const:[undefined])" :key="port"
                    type="button" class="step-add nodrag nopan" data-testid="wf-append" :style="{left:port==='true'?'30%':port?'70%':'50%'}"
                    :title="t(occupied({source:nodeProps.id,port})?'wf.canvas.insert':'wf.canvas.append')"
                    @click.stop="append($event,nodeProps.id,port)"><PlusOutlined /></button>
                </template>
              </div>
            </template>
            <template #edge-wfEdge="edgeProps">
              <defs>
                <marker :id="'wf-arrow-' + edgeProps.id" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" class="wf-edge-arrow" />
                </marker>
              </defs>
              <BaseEdge
                :id="edgeProps.id"
                :path="edgeGeom(edgeProps).path"
                :label-x="edgeGeom(edgeProps).labelX"
                :label-y="edgeGeom(edgeProps).labelY"
                :label="edgeProps.label"
                :marker-end="'url(#wf-arrow-' + edgeProps.id + ')'"
                label-show-bg
              />
              <foreignObject v-if="editable" class="edge-insert" width="26" height="26" :x="edgeGeom(edgeProps).labelX-13" :y="edgeGeom(edgeProps).labelY-13">
                <button type="button" class="nodrag nopan" data-testid="wf-insert" :title="t('wf.canvas.insert')" @click.stop="openMenu($event,{edge:edgeProps.id})"><PlusOutlined /></button>
              </foreignObject>
            </template>
          </VueFlow>
          <div v-if="flowNodes.length === 0" class="wf-canvas-empty" data-testid="wf-canvas-empty">
            <DeploymentUnitOutlined class="wf-canvas-empty-icon" aria-hidden="true" />
            <p>{{ t("wf.canvasEmpty") }}</p>
            <button v-if="!workspace.readOnly" type="button" class="wf-canvas-empty-action" @click="openMenu($event)">
              <PlusOutlined aria-hidden="true" />
              {{ t('wf.control.addNode') }}
            </button>
          </div>
        </div>

        <!-- 右侧属性面板（310px） -->
        <aside ref="propertyPanel" class="wf-panel" data-testid="wf-panel">
          <div v-if="bindingIssue" role="alert" class="binding-issue">{{ t("nav.bindingMissing") }}</div>
          <details v-if="variableLinks.length" class="variable-links" data-testid="wf-variable-links">
            <summary>{{t("quality.variableLinks")}} · {{variableLinks.length}}</summary>
            <article v-for="item in variableLinks" :key="JSON.stringify([item.owner,item.name])">
              <strong>{{item.name}}</strong> · {{item.owner?t("quality.inRun"):t("quality.flowInput")}}
              <button v-if="item.owner" class="wf-ghost" @click="reveal(item.owner,true)">{{nodeTitle(item.owner)}}</button>
              <div v-if="item.owner" data-testid="wf-sample">{{item.sample?t('quality.nearest')+' · '+item.sample:t('quality.noSample')}}</div>
              <div :title="t('quality.staticOnly')">{{item.uses.length||item.exported?t('quality.uses'):t('quality.noUses')}}
                <button v-for="id in item.uses" :key="id" class="wf-ghost" data-testid="wf-variable-use" @click="reveal(id,true)">{{nodeTitle(id)}}</button>
                <span v-if="item.exported"> · {{t('quality.flowOutput')}}</span>
              </div>
            </article>
          </details>
          <div class="wf-property-interaction" :inert="workspace.readOnly" :aria-disabled="workspace.readOnly">
            <WfPropertyPanel
              :remove-blocked="removalBlocked"
              :can-visit="!workspace.readOnly && !!boundCase" @visit="visitBinding"
              :node-data="selectedNodeData"
              :edge-data="selectedEdgeData"
              :bind-options="designBindIndex?.options ?? []"
              :workflow="wf"
              :workflows="workflowOptions"
              @node-change="onNodeChange"
              @remove-node="removeSelectedNode"
              @workflow-change="workflowChange"
              @edge-port="edgePort"
              @navigate="openReference"
            />
          </div>
          <button v-if="workspace.readOnly && boundCase" type="button" class="wf-ghost" data-testid="wf-visit" @click="visitBinding">{{ t('wf.entry.view') }}</button>
          <div v-if="workspace.readOnly && selectedReferences.length" class="wf-readonly-references"><button v-for="(id, index) in selectedReferences" :key="index" type="button" class="wf-ghost" @click="openReference(id)">{{ t('wf.control.openReference') }} · {{ workflowOptions.find(item => item.id === id)?.name ?? id }}</button></div>
        </aside>
      </div>

      <!-- 运行结果抽屉（任务 7）：纯展示，开关状态在本组件（运行完成自动打开） -->
      <WfResultDrawer :view-scope="workbench" :ai="!externalRun || onlineAnalysis ? ai : undefined" :online-analysis="onlineAnalysis" :open="resultOpen" :result="displayed" :location="showReturn && returnVisit ? returnVisit.location : resultLocation" :issue="locateIssue" @after-open="afterDrawer" :project-locator="designProjectLocator" @close="closeReport()" @locate="locate" />
    </template>

    <ConfirmDialog :open="!!pendingDelete" danger :title="t('wf.canvas.confirm',{n:pendingDelete?.ids.length,m:pendingDelete?.count})" :confirm-text="t('wf.deleteNode')" @confirm="confirmRemove" @cancel="pendingDelete=undefined" />
    <div ref="palette" v-if="menu" class="wf-palette" :style="{top:menu.y+'px',left:menu.x+'px'}" @keydown.esc.stop="hide();canvas?.focus()">
      <template v-if="menu.context">
        <button @click="renameNode"><EditOutlined /> {{ t('wf.canvas.rename') }}</button>
        <button @click="duplicate"><CopyOutlined /> {{ t('wf.canvas.duplicate') }}</button>
        <button :disabled="removalBlocked" @click="removeSelectedNode"><DeleteOutlined /> {{ t('wf.deleteNode') }}</button>
      </template>
      <template v-else>
        <input ref="searchBox" v-model="query" :placeholder="t('wf.canvas.search')" @keydown.enter="pickFirst" />
        <section v-for="group in options" :key="group.key">
          <small>{{t('wf.canvas.'+group.key)}}</small>
          <button v-for="kind in group.items" :key="kind" :data-testid="'wf-pick-'+kind" @click="addNode(kind)"><PlusOutlined /> {{ t('wf.control.kinds.'+kind) }}</button>
        </section>
        <small v-if="!options.length">{{t('wf.canvas.empty')}}</small>
      </template>
    </div>
    <!-- 离开确认（返回列表/换项目遇 dirty）：确认丢弃后卸载编辑会话 -->
    <ConfirmDialog :open="confirmOpen"
      danger :confirm-text="t('common.discardChanges')" :title="t('wf.discardConfirm')" @confirm="onDiscardConfirm" @cancel="onDiscardCancel" />

  </div>
</template>

<style scoped src="../styles/editor-controls.css"></style>
<style scoped>
.binding-issue { color: var(--danger, #c9302f); padding: 8px 12px; }
.wf-palette {position:fixed; z-index:1050; width:222px; padding:8px; border:1px solid var(--border); border-radius:10px; background:var(--bg);box-shadow:0 8px 28px #15234224;max-height:min(448px,88vh);overflow:auto;}
.wf-palette input{box-sizing:border-box;width:100%;padding:6px 9px;border-radius:6px;background:transparent;color:inherit;border:1px solid var(--border)}
.wf-palette small{display:block;color:var(--text-subtle);margin:7px 8px 2px}
.wf-palette button,.step-quick button,.step-add,.edge-insert button{cursor:pointer;color:inherit;background:var(--bg);border:0;border-radius:6px;}
.wf-palette button{display:flex;align-items:center;gap:9px;width:100%;padding:6px 8px;}
.wf-palette button:hover,.wf-palette button:focus-visible,.step-quick button:hover,.step-add:hover,.edge-insert button:hover{background:var(--accent-weak);color:var(--accent);}
.wf-palette button .anticon{color:var(--accent);}
.canvas-tools{position:absolute;bottom:12px;left:12px;z-index:4;display:flex;gap:4px}
.step-host{position:relative;}
.step-quick,.step-add,.edge-insert{visibility:hidden;}
.step-host:hover :is(.step-quick,.step-add),.step-host.active :is(.step-quick,.step-add),.step-host:focus-within :is(.step-quick,.step-add),:deep(.vue-flow__edge:hover) .edge-insert,:deep(.vue-flow__edge.selected) .edge-insert{visibility:visible;}
.step-quick{position:absolute;right:2px;top:-26px;background:var(--bg);border:1px solid var(--border);border-radius:7px;display:flex;}
.step-quick button{padding:4px 7px;}
.step-quick button:last-child:hover{color:var(--fail)}
.step-host button.step-add,.edge-insert button{min-width:24px;width:24px;min-height:24px;height:24px;line-height:1;display:grid;place-items:center;color:var(--accent);border:1px solid var(--accent);border-radius:50%;padding:0}
.step-add{position:absolute;bottom:-33px;transform:translateX(-50%);}
.step-add:before{content:"";position:absolute;bottom:22px;height:9px;width:32px;pointer-events:none;}
.wf-canvas-wrap:focus{outline:none}
</style>
<style scoped>
.wf-designer { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; container-type: inline-size; background: var(--workbench-background); color: var(--text); font-size: 13px; }
.pill {
  display: inline-flex;
  align-items: center;
  flex: none;
  padding: 1px 9px;
  border-radius: var(--radius-full);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 600;
  line-height: 18px;
  white-space: nowrap;
}
.pill.is-published { background: var(--info-weak); color: var(--info); }
.pill.is-enabled { background: var(--pass-weak); color: var(--pass); }
.pill.is-warn { background: var(--warn-weak); color: var(--warn); }
.wf-inflight {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
  padding: 8px 16px;
  border-bottom: 1px solid var(--info-border);
  background: var(--info-weak);
  overflow-wrap: anywhere;
}
.wf-inflight-text { font-size: 12px; }
.wf-issue { margin: 0; color: var(--fail); font-size: 12px; overflow-wrap: anywhere; }
.wf-issue-bar { flex: 1 0 100%; }
.wf-hint { color: var(--text-muted); font-size: 12px; overflow-wrap: anywhere; }
.wf-conflict { display:flex; flex-wrap:wrap; gap:10px; padding:8px; align-items:center; background:var(--accent-weak); }
.wf-topbar {
  display: flex;
  align-items: center;
  gap: 8px 12px;
  flex-wrap: wrap;
  flex-shrink: 0;
  max-height: 36vh;
  overflow: auto;
  box-sizing: border-box;
  padding: 8px 12px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}
.wf-identity { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 0 1 auto; }
.wf-title { font-weight: 600; font-size: 15px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wf-designer .wf-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  box-shadow: none;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.wf-designer .wf-back:hover:not(:disabled) { background: var(--hover); color: var(--text); }
.wf-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-inline-start: auto; min-width: 0; max-width: 100%; }
.wf-group { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.wf-sep { flex: none; width: 1px; align-self: stretch; min-height: 18px; background: var(--divider); }
.wf-kind-select { width: auto; min-width: 96px; }
.wf-run-env { width: 140px; }
.wf-presets,.set-row{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.wf-presets input{width:125px;padding:4px 7px;border:1px solid var(--border);border-radius:5px;background:var(--bg);color:inherit}
.set-row{background:var(--panel);border-radius:5px}
.wf-run-inputs { flex-shrink: 0; max-height: 28vh; overflow: auto; padding: 6px 12px; border-bottom: 1px solid var(--divider); background: var(--subtle); }
.wf-run-input-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 8px 12px; padding: 6px 0 2px; }
.wf-run-input { display: flex; flex-direction: column; gap: 4px; min-width: 0; font-size: 12px; overflow-wrap: anywhere; }
.wf-required { color: var(--fail); }
.wf-run-input-error { color: var(--fail); font-size: 12px; }
.wf-draft-findings { flex-shrink: 0; max-height: 16vh; overflow: auto; padding: 6px 12px; border-bottom: 1px solid var(--divider); font-size: 12px; overflow-wrap: anywhere; }
.wf-draft-findings ul { margin: 6px 0 2px; padding-left: 18px; }
.wf-draft-findings li { margin: 2px 0; line-height: 1.6; }
.wf-designer .wf-finding-node {
  min-height: 22px;
  margin-inline-end: 6px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius-xs);
  background: var(--bg);
  box-shadow: none;
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 11px;
  cursor: pointer;
}
.wf-finding-field { margin-inline-end: 6px; color: var(--text-subtle); font-family: var(--font-mono); font-size: 11px; }
.wf-errors { flex: none; max-height: 20vh; overflow: auto; margin: 8px 12px 0; }
.wf-errors-title { font-weight: 600; }
.wf-error-list { margin: 4px 0 0; padding-left: 18px; }
.wf-error-list li { overflow-wrap: anywhere; }
.wf-body { display: flex; flex: 1; min-height: 0; min-width: 0; }
.wf-canvas-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  background-color: var(--panel);
  background-image: radial-gradient(var(--border) 1px, transparent 1px);
  background-size: 20px 20px;
}
.wf-canvas-wrap :deep(.vue-flow) { width: 100%; height: 100%; }
.wf-canvas-wrap :deep(.vue-flow__node:hover .wf-node) { border-color: var(--border-strong); box-shadow: var(--shadow-sm); }
.wf-canvas-wrap :deep(.vue-flow__node.selected .wf-node) { border-color: var(--accent); box-shadow: 0 0 0 3px var(--focus-ring), var(--shadow-sm); }
.wf-canvas-wrap :deep(.vue-flow__node:focus-visible .wf-node) { outline: 2px solid var(--accent); outline-offset: 2px; }
.wf-canvas-wrap :deep(.vue-flow__edge-path) { stroke: var(--border-strong); stroke-width: 1.5px; transition: stroke var(--dur-fast) var(--ease-std); }
.wf-canvas-wrap :deep(.vue-flow__edge:hover .vue-flow__edge-path),
.wf-canvas-wrap :deep(.vue-flow__edge.selected .vue-flow__edge-path) { stroke: var(--accent); stroke-width: 2px; }
.wf-canvas-wrap :deep(.vue-flow__edge.wf-edge-issue .vue-flow__edge-path) { stroke: var(--fail); stroke-dasharray: 5 4; }
.wf-canvas-wrap :deep(.wf-edge-arrow) { fill: var(--border-strong); transition: fill var(--dur-fast) var(--ease-std); }
.wf-canvas-wrap :deep(.vue-flow__edge:hover .wf-edge-arrow),
.wf-canvas-wrap :deep(.vue-flow__edge.selected .wf-edge-arrow) { fill: var(--accent); }
.wf-canvas-wrap :deep(.vue-flow__edge.wf-edge-issue .wf-edge-arrow) { fill: var(--fail); }
.wf-canvas-wrap :deep(.vue-flow__connection-path) { stroke: var(--accent); stroke-width: 1.5px; stroke-dasharray: 4 4; }
.wf-canvas-wrap :deep(.vue-flow__edge-textbg) { fill: var(--bg); stroke: var(--border); }
.wf-canvas-wrap :deep(.vue-flow__edge-text) { fill: var(--text-muted); font-size: 11px; }
.wf-canvas-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px;
  color: var(--text-muted);
  pointer-events: none;
}
.wf-canvas-empty p { margin: 0; font-size: 13px; }
.wf-canvas-empty-icon { color: var(--text-subtle); font-size: 24px; }
.wf-designer .wf-canvas-empty-action {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 4px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  color: var(--accent);
  font-size: 12px;
  pointer-events: auto;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std);
}
.wf-designer .wf-canvas-empty-action:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); }
.wf-panel { width: 310px; flex: 0 0 310px; min-width: 0; border-left: 1px solid var(--border); overflow: auto; background: var(--bg); }
.variable-links {padding:10px 14px;border-bottom:1px solid var(--border);overflow-wrap:anywhere;font-size:12px}
.variable-links summary {cursor:pointer;color:var(--accent)}
.variable-links article {padding:7px 0;line-height:1.8}
.variable-links article + article {border-top:1px solid var(--border)}
.variable-links button {max-width:100%;white-space:normal;text-align:left}
.wf-property-interaction { width: 100%; }
.wf-readonly-references { display: flex; flex-direction: column; gap: 8px; padding: 12px; border-top: 1px solid var(--divider); }
.wf-designer .wf-ghost {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 28px;
  padding: 2px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
  box-shadow: none;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  transition: border-color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.wf-designer .wf-ghost:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
@container (max-width: 760px) { .wf-body { flex-direction: column; overflow: auto; } .wf-canvas-wrap { flex: 1 0 240px; min-height: 240px; } .wf-panel { width: auto; flex: 0 0 auto; overflow: visible; border-left: 0; border-top: 1px solid var(--border); } .wf-actions { margin-inline-start: 0; } }
</style>
