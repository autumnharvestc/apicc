<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {createHomeNavigation, type HomeMode, type HomeNavigation, type HomeSource} from "../stores/homeNavigation.js";
import { useI18n } from "vue-i18n";
import { Button as AButton, Input as AInput, Modal as AModal, Select as ASelect, Tag as ATag, Tooltip as ATooltip } from "ant-design-vue";
import {
  AppstoreOutlined,
  CloudServerOutlined,
  DownOutlined,
  EllipsisOutlined,
  FolderOpenOutlined,
  LinkOutlined,
  PlusOutlined,
  SearchOutlined,
} from "@ant-design/icons-vue";
import type { ApiccApi } from "../../../shared/types.js";
import type { OnlineWorkspaceSummary } from "../../../shared/online/contract.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import type { useTreeStore } from "../stores/tree.js";
import type { createOnlineStore } from "../stores/online.js";
import type { useImportWizardStore } from "../stores/importW.js";
import type { PluginsStore } from "../stores/plugins.js";
import type { GroupLocator, ProjectLocator } from "../../../shared/locations.js";
import type { LocalGroupTreeNodeDTO, LocalProjectTreeNodeDTO, LocalTreeNodeDTO } from "../../../shared/tree-dto.js";
import { projectSessionKey } from "../stores/localIdentity.js";
import ConfirmDialog from "./ConfirmDialog.vue";
import ConnectionPanel from "./ConnectionPanel.vue";
import ProjectCard from "./ProjectCard.vue";
import ImportWizard from "./ImportWizard.vue";
import ActionMenu from "./ActionMenu.vue";
import { onlineSessionErrorKey } from "../i18n/index.js";
import { connectionMessages } from "../i18n/connectionMessages.js";
import type { OnlineWorkspaceAction, OnlineWorkspaceActionTarget } from "../onlineWorkspaceActions.js";

const props = defineProps<{
  api: ApiccApi;
  workspace: ReturnType<typeof useWorkspaceStore>;
  tree: ReturnType<typeof useTreeStore>;
  online: ReturnType<typeof createOnlineStore>;
  importW: ReturnType<typeof useImportWizardStore>;
  plugins: PluginsStore;
  reportError: (e: unknown) => void;
  /** 打开项目回调：组合根成签并激活（不变量 1）+ 切接口模块。 */
  openProject: (locator: ProjectLocator) => void;
  openLocalWorkspace?: (root: string, isCurrent?: () => boolean) => Promise<void>;
  refreshLocalWorkspace?: () => Promise<void>;
  /** 打开在线工作区回调（计划 C 终审 Important 1 ①，open-project 同款组合根模式）：组合根
   * 打开驻留会话并切接口模块——纯在线用户（无本地工作区）从主页打开在线工作区后由此离开
   * 主页（否则侧栏 v-show 与 ModuleRail v-if 双双隐藏，在线树/成签入口不可达）。 */
  openOnlineWorkspace: (ws: OnlineWorkspaceSummary) => void;
  /** 在线项目卡片成签回调（终审 Important 1 ②）：组合根直连 tabs.openProjectTab
   * （online 分支 workspaceRef），纯在线用户在主页即可点项目成签。 */
  openOnlineProject: (projectId: string) => void;
  navigation?: HomeNavigation;
  returnServer?:string;
  openOnlineKeys?: ReadonlySet<string>;
  projectImpact?:(locator: ProjectLocator)=>{drafts:string[];running:boolean;saving:boolean};
  afterDeletion?:(root:string,locator:ProjectLocator)=>Promise<void>;
  openLocalProjectKeys?: ReadonlySet<string>;
  /** 活跃在线项目 id（终审 Important 1 ②）：活跃签为在线签时的 projectId——卡片高亮。 */
  activeOnlineProjectId?: string | null;
  activeOnlineWorkspaceTarget?: OnlineWorkspaceActionTarget | null;
  retainedOnlineWorkspaceTarget?: OnlineWorkspaceActionTarget | null;
}>();
const emit = defineEmits<{ "project-renamed": [root:string, locator:ProjectLocator, name:string]; "online-workspace-action": [action: OnlineWorkspaceAction, target: OnlineWorkspaceActionTarget] }>();
const { t } = useI18n();
const {t:serverLabel}=useI18n({useScope:"local",messages:connectionMessages});
const serverActivity=inject<(url:string|null)=>void>("serverActivity");

// —— 左栏选中态：本地全部 / 某分组 / 某服务器 / 连接管理 ——
const navigation=props.navigation??createHomeNavigation();
const localScope=computed(()=>JSON.stringify(["local",props.workspace.root,props.workspace.tree?.locator.workspaceId]));
function localSelection(): HomeSource {
  const group=navigation.groups.get(localScope.value);
  return group?{kind:"group",locator:group}:{kind:"local"};
}
const selection=ref<HomeSource>(props.returnServer?{kind:"server",baseUrl:props.returnServer}:localSelection());
const main=ref<HTMLElement>();
const projectFilter=ref("");
const mode=ref<HomeMode>("all");
const modes:HomeMode[]=["all","pinned","recent"];
const focusProject=ref("");
const loadingServer=ref("");
const openingWorkspace=ref("");

function focusSearch(){main.value?.querySelector<HTMLInputElement>('[data-testid="home-project-search"], [data-testid="home-online-search"]')?.focus()}
/** 本地目录选择器在途（展示层 loading 反馈，防重复触发；不改业务时序）。 */
const localBusy = ref(false);
let dialogTrigger: HTMLElement | null = null;
let mounted = true, contextEpoch = 0, focusEpoch = 0, pickerEpoch = 0;
function captureContext() {
  const epoch = contextEpoch, root = props.workspace.root, workspaceId = props.workspace.tree?.locator.workspaceId;
  return () => mounted && contextEpoch === epoch && props.workspace.root === root && props.workspace.tree?.locator.workspaceId === workspaceId;
}
type DialogOperation = { busy: boolean; current: () => boolean };
const operation = (): DialogOperation => ({ busy: false, current: captureContext() });
onBeforeUnmount(() => { mounted = false; contextEpoch++; pickerEpoch++; focusEpoch++; });

function rememberDialogTrigger(active = document.activeElement) {
  focusEpoch++;
  dialogTrigger = active instanceof HTMLElement && active.matches(".home-view button") ? active : null;
}

function restoreDialogFocus() {
  const trigger = dialogTrigger, epoch = focusEpoch;
  dialogTrigger = null;
  if (!trigger) return;
  void nextTick(() => {
    if (!mounted || epoch !== focusEpoch || dialog.value.open || newProjectOpen.value || moveOpen.value || wsDialogOpen.value) return;
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
    else focusSearch();
  });
}

function clearProjectFilter() {
  projectFilter.value = "";
  void nextTick(() => focusSearch());
}

interface GroupView {
  id: string;
  locator: GroupLocator;
  name: string;
  projects: Array<{ id: string; name: string; locator: ProjectLocator; apiCount: number }>;
}

/** 项目下的接口数量（纯展示统计，来自工作区树；卡片上的次要信息）。 */
function countApis(nodes: LocalTreeNodeDTO[] | undefined): number {
  if (!nodes?.length) return 0;
  return nodes.reduce((total, node) => total + (node.kind === "api" ? 1 : countApis(node.children)), 0);
}

const groups = computed<GroupView[]>(() =>
  (props.workspace.tree?.children ?? []).filter((node): node is LocalGroupTreeNodeDTO => node.kind === "group").map((g) => ({
    id: g.id,
    locator: { ...g.locator },
    name: g.label,
    projects: (g.children ?? []).filter((node): node is LocalProjectTreeNodeDTO => node.kind === "project")
      .map((p) => ({ id: p.id, name: p.label, locator: { ...p.locator }, apiCount: countApis(p.children) })),
  })),
);
/** 全部项目合计（侧栏「全部项目」计数）。 */
const totalProjectCount = computed(() => groups.value.reduce((total, group) => total + group.projects.length, 0));
const defaultGroupLocator = computed(() => groups.value.find((g) => g.name === "默认分组")?.locator ?? groups.value[0]?.locator ?? null);

function sameGroup(left: GroupLocator, right: GroupLocator) {
  return left.workspaceId === right.workspaceId && left.groupId === right.groupId;
}

const selectedGroup = computed(() => {
  const sel = selection.value;
  return sel.kind === "group" ? groups.value.find((group) => sameGroup(group.locator, sel.locator)) ?? null : null;
});
const allProjectsSelected = computed(() => selection.value.kind === "local" || (selection.value.kind === "group" && !selectedGroup.value));
const projectQuery = computed(() => projectFilter.value.trim().toLocaleLowerCase());

/** 在分组浏览中输入名称，也能查找本地工作区的所有项目。 */
const browserScope=computed(()=>{
  const source=selection.value;
  if(source.kind==="server")return JSON.stringify(["online",source.baseUrl,props.online.activeBaseUrl===source.baseUrl?props.online.user?.id:null,
    props.activeOnlineWorkspaceTarget?.baseUrl===source.baseUrl?props.activeOnlineWorkspaceTarget.workspaceId:""]);
  return source.kind==="connections"?"connections":localScope.value;
});
const positionId=computed(()=>JSON.stringify([browserScope.value,selection.value.kind==="group"?selection.value.locator.groupId:""]));
const marks=computed(()=>navigation.get(browserScope.value));
function rememberPosition(id=positionId.value){
  if(!main.value)return;
  navigation.positions.set(id,{mode:mode.value,query:projectFilter.value,top:main.value.scrollTop,focus:focusProject.value});
}
function restorePosition(id:string){
  const saved=navigation.positions.get(id);
  mode.value=saved?.mode??"all";projectFilter.value=saved?.query??"";focusProject.value=saved?.focus??"";
  void nextTick(()=>{
    const area=main.value;
    if(!area||id!==positionId.value)return;
    area.scrollTop=saved?.top??0;
    if(!saved?.focus)return;
    const target=Array.from(area.querySelectorAll<HTMLElement>("[data-home-key]")).find(item=>item.dataset.homeKey===saved.focus);
    const title=target?.querySelector<HTMLElement>(".card-name");
    title?.focus({preventScroll:true});
    if(!title&&saved.focus)focusSearch();
  });
}
onMounted(()=>{
  restorePosition(positionId.value);
  // A tab may have changed the active server between home navigation and this mount.
  // Restore the already verified owner only. Re-activation belongs to explicit selection.
  if(selectedBaseUrl.value && canBrowseServer.value)void enterServer(selectedBaseUrl.value,false,true);
});
onBeforeUnmount(()=>{rememberPosition();serverActivity?.(null);});
watch(positionId,(id,previous)=>{rememberPosition(previous);restorePosition(id)},{flush:"sync"});
function changeMode(next:HomeMode){mode.value=next;focusProject.value="";if(main.value)main.value.scrollTop=0;}
function applyMode<T extends {key:string}>(projects:T[]){
  if(mode.value==="all")return projects;
  const order=mode.value==="recent"?marks.value.recent:marks.value.pins;
  const byKey=new Map(projects.map(project=>[project.key,project]));
  return order.flatMap(id=>byKey.has(id)?[byKey.get(id)!]:[]);
}
function openCard(key:string,open:()=>void) {
  focusProject.value=key;
  if(!props.navigation)navigation.update(browserScope.value,"open",key);
  open();
}
function forget(key:string){navigation.update(browserScope.value,"forget",key)}
function pin(key:string){navigation.update(browserScope.value,"pin",key)}
const onlineAvailable=computed(()=>props.online.projects.filter(p=>p.myRole!=="NONE"));
const visibleOnline=computed(()=>applyMode(onlineAvailable.value
  .filter(p=>p.name.toLocaleLowerCase().includes(projectQuery.value))
  .map(p=>({...p,key:p.id}))));
const visibleProjects = computed(() => {
  const query = projectQuery.value;
  const scope = !query && selectedGroup.value ? [selectedGroup.value] : groups.value;
  return applyMode(scope.flatMap((group) => group.projects
    .filter((project) => !query || project.name.toLocaleLowerCase().includes(query))
    .map((project) => ({
      ...project,
      groupName: group.name,
      key: projectSessionKey(props.workspace.root, project.locator),
    }))));
});

const selectedBaseUrl = computed(() => (selection.value.kind === "server" ? selection.value.baseUrl : ""));

watch([() => props.workspace.root, () => props.workspace.tree?.locator.workspaceId], () => {
  contextEpoch++; pickerEpoch++; focusEpoch++;
  localBusy.value = false;
  if (selection.value.kind === "group" || selection.value.kind==="local")selection.value=localSelection();
  dialog.value.open = false; newProjectOpen.value = false; moveOpen.value = false; wsDialogOpen.value = false;
}, { flush: "sync" });

function selectLocal() {
  navigation.groups.delete(localScope.value);
  selection.value = { kind: "local" };
}
function selectGroup(locator: GroupLocator) {
  navigation.groups.set(localScope.value,{...locator});
  selection.value = { kind: "group", locator: { ...locator } };
}
function selectServer(baseUrl: string) {
  void enterServer(baseUrl);
}
function selectConnections() {
  selection.value = { kind: "connections" };
}
defineExpose({ selectConnections, selectServer });

// —— 命名对话框（M10 澄清①）：创建分组 / 重命名分组 / 删除分组 / 新建项目 / 重命名项目 / 删除项目 共用 ——
type DialogKind =
  | "create-group" | "create-project" | "rename-group" | "delete-group"
  | "rename-project" | "delete-project";
const dialog = ref<{
  open: boolean;
  busy: boolean;
  current: () => boolean;
  kind: DialogKind;
  groupLocator: GroupLocator | null;
  projectLocator: ProjectLocator | null;
  projectRevision?: string;
  name: string;
  error: string;
}>({ open: false, busy: false, current: () => false, kind: "create-group", groupLocator: null, projectLocator: null, name: "", error: "" });

function openCreateGroup() {
  rememberDialogTrigger();
  dialog.value = { open: true, ...operation(), kind: "create-group", groupLocator: null, projectLocator: null, name: "", error: "" };
}
function openCreateProject(groupLocator: GroupLocator) {
  dialog.value = { open: true, ...operation(), kind: "create-project", groupLocator: { ...groupLocator }, projectLocator: null, name: "", error: "" };
}
function openRenameGroup(g: GroupView) {
  dialog.value = { open: true, ...operation(), kind: "rename-group", groupLocator: { ...g.locator }, projectLocator: null, name: g.name, error: "" };
}
function openDeleteGroup(g: GroupView) {
  dialog.value = { open: true, ...operation(), kind: "delete-group", groupLocator: { ...g.locator }, projectLocator: null, name: g.name, error: "" };
}

function groupActions(group: GroupView) {
  const nonempty = group.projects.length > 0;
  return [
    { key: "rename", label: t("tree.rename"), testId: "home-rename-group" },
    {
      key: "delete",
      label: nonempty ? t("home.deleteNonemptyGroup", { reason: t("home.groupNotEmpty") }) : t("tree.delete"),
      testId: "home-delete-group",
      disabled: nonempty,
      danger: true,
    },
  ];
}

function onGroupAction(action: string, group: GroupView) {
  if (props.workspace.readOnly) return;
  rememberDialogTrigger();
  if (action === "rename") openRenameGroup(group);
  if (action === "delete" && group.projects.length === 0) openDeleteGroup(group);
}

function openRenameProject(p: { name: string; locator: ProjectLocator }) {
  rememberDialogTrigger();
  dialog.value = { open: true, ...operation(), kind: "rename-project", groupLocator: null,
    projectLocator: { ...p.locator }, projectRevision: props.workspace.revision, name: p.name, error: "" };
}
function renameIssue(target: typeof dialog.value) {
  if (target.kind !== "rename-project" || !target.open) return "";
  const ws = props.workspace, locator = target.projectLocator;
  if (!locator || !target.current() || ws.hasPendingOpen() || ws.hasPendingDiskRefresh() ||
      ws.revision !== target.projectRevision || ws.findProject(locator)?.label !== target.name) return t("quality.projectChanged");
  if (ws.readOnly) return t("workspace.readonlyBadge");
  return props.projectImpact?.(locator).saving ? t("quality.saving") : "";
}
const renameWarning = computed(() => renameIssue(dialog.value));
// A project operation belongs to one directory revision. Moving a project changes
// its locator and must meet the same preconditions as removing the old locator.
const mockCheck=ref<"idle"|"pending"|"active"|"unknown">("idle");
let inspection=0;
const revision=ref("");
const currentProject=ref("");
function currentIdentity(locator:ProjectLocator){
  const project=groups.value.find(g=>sameGroup(g.locator,locator))?.projects.find(p=>p.id===locator.projectId);
  return project?JSON.stringify([localScope.value,locator.groupId,project.id,project.name]):"";
}
function inspectProject(locator:ProjectLocator){
  const token=++inspection;
  revision.value=props.workspace.revision;
  currentProject.value=currentIdentity(locator);
  mockCheck.value="idle";
  if(!props.openLocalProjectKeys?.has(projectSessionKey(props.workspace.root,locator)))return;
  mockCheck.value="pending";
  void props.api.mockGet({...locator}).then(status=>{
    if(token===inspection)mockCheck.value=status.status==="stopped"?"idle":"active";
  },()=>{if(token===inspection)mockCheck.value="unknown"});
}
const affectedLocator=computed(()=>moveOpen.value?moveProjectLocator.value:dialog.value.kind==="delete-project"?dialog.value.projectLocator:null);
const projectChanged=computed(()=>{
  const locator=affectedLocator.value;
  return !!locator&&(props.workspace.hasPendingOpen()||props.workspace.hasPendingDiskRefresh()||revision.value!==props.workspace.revision||
    !currentProject.value||currentIdentity(locator)!==currentProject.value);
});
const deleteImpact=computed(()=>{
  const d=dialog.value;
  return (d.open||moveOpen.value)&&affectedLocator.value?props.projectImpact?.(affectedLocator.value):undefined;
});
const deletionBlocked=computed(()=>!!(projectChanged.value||mockCheck.value!=="idle"||deleteImpact.value?.drafts.length||deleteImpact.value?.running||deleteImpact.value?.saving));
function returnToProject(){
  const target=affectedLocator.value;
  if(!target||dialog.value.busy||moveOperation.value?.busy)return;
  if(moveOpen.value)closeMoveDialog();else closeDialog();
  props.openProject({...target});
}
function openDeleteProject(p: { name: string; locator: ProjectLocator }) {
  rememberDialogTrigger();
  inspectProject(p.locator);
  dialog.value = { open: true, ...operation(), kind: "delete-project", groupLocator: null, projectLocator: { ...p.locator }, name: p.name, error: "" };
}
function closeDialog() {
  inspection++;
  mockCheck.value = "idle";
  dialog.value.open = false;
  restoreDialogFocus();
}

async function onDialogConfirm(name: string | null) {
  const active = dialog.value;
  if (!active.open || active.busy || !active.current()) return;
  const current = () => dialog.value === active && active.open && active.current();
  if (props.workspace.readOnly) { active.error = t("workspace.readonlyBadge"); return; }
  const groupLocator = active.groupLocator ? { ...active.groupLocator } : null;
  const projectLocator = active.projectLocator ? { ...active.projectLocator } : null;
  const kind = active.kind, value = (name ?? "").trim();
  active.busy = true; active.error = "";
  try {
    if (kind === "create-group") {
      const root = props.workspace.tree; if (!root) return;
      await props.tree.createNode({ kind: "group", parent: { ...root.locator }, name: value }, current);
    } else if (kind === "create-project") {
      if (!groupLocator) return;
      const node = await props.tree.createNode({ kind: "project", parent: groupLocator, name: value }, current);
      if (node.kind !== "project") throw new Error("创建项目返回了非项目节点");
      if (!current()) return;
      closeDialog(); props.openProject(node.locator); return;
    } else {
      if (kind === "delete-group") {
        if (!groupLocator) return;
        const group = groups.value.find(item => sameGroup(item.locator, groupLocator));
        if (group && group.projects.length > 0) { active.error = t("home.groupNotEmpty"); return; }
        await props.api.nodeDelete({ kind: "group", locator: groupLocator });
      } else if (kind === "rename-group") {
        if (!groupLocator) return; await props.api.nodeRename({ kind: "group", locator: groupLocator }, value);
      } else if (kind === "rename-project") {
        if (!projectLocator || renameIssue(active)) return;
        if (!value) { active.error = t("tree.namePlaceholder"); return; }
        const root = props.workspace.root;
        await props.api.nodeRename({ kind: "project", locator: projectLocator }, value);
        // The write has succeeded. A later read failure must not offer to submit it again.
        if (current()) closeDialog();
        if (!active.current()) return;
        if (props.workspace.revision === active.projectRevision && props.workspace.findProject(projectLocator)?.label === active.name) {
          emit("project-renamed", root, projectLocator, value);
        }
        try { await props.workspace.refresh(); }
        catch { if (active.current()) props.reportError(t("projectDirectory.projectRefreshFailed")); }
        return;
      } else if (kind === "delete-project") {
        if (!projectLocator||deletionBlocked.value) return;
        const root=props.workspace.root, scope=localScope.value;
        await props.api.nodeDelete({ kind: "project", locator: projectLocator });
        navigation.update(scope,"delete",projectSessionKey(root,projectLocator));
        if(current())closeDialog();
        await releaseProject(root,projectLocator);
        return;
      }
      if (active.current()) await props.workspace.refresh();
      if (current() && kind === "delete-group" && groupLocator && selection.value.kind === "group" && sameGroup(selection.value.locator, groupLocator)) selectLocal();
    }
    if (current()) closeDialog();
  } catch (error) { if (current()) active.error = error instanceof Error ? error.message : String(error); }
  finally { active.busy = false; }
}

const dialogTitle = computed(() => {
  const k = dialog.value.kind;
  if (k === "create-group") return t("home.newGroup");
  if (k === "create-project") return t("home.newProject");
  if (k === "rename-group") return t("tree.rename");
  if (k === "rename-project") return t("home.renameProject");
  if (k === "delete-project") return t("home.deleteProject");
  return t("tree.delete");
});

// —— 工具栏「新建项目」（带分组选择器，默认「默认分组」） ——
const newProjectOpen = ref(false);
const newProjectName = ref("");
const newProjectGroupId = ref<string | undefined>(undefined);
const newProjectError = ref("");
const newProjectOperation = ref<DialogOperation | null>(null);

function openNewProject() {
  rememberDialogTrigger(); newProjectOperation.value = operation();
  const locator = selectedGroup.value?.locator ?? defaultGroupLocator.value;
  newProjectGroupId.value = locator ? JSON.stringify(locator) : undefined;
  newProjectName.value = "";
  newProjectError.value = "";
  newProjectOpen.value = true;
}

function closeNewProject() { newProjectOpen.value = false; restoreDialogFocus(); }
async function createProjectConfirm() {
  const active = newProjectOperation.value;
  if (!active || active.busy || !newProjectOpen.value || !active.current()) return;
  const current = () => newProjectOperation.value === active && newProjectOpen.value && active.current();
  if (props.workspace.readOnly) { newProjectError.value = t("workspace.readonlyBadge"); return; }
  const groupValue = newProjectGroupId.value, name = newProjectName.value.trim();
  if (!groupValue) { newProjectError.value = t("home.targetGroup"); return; }
  active.busy = true; newProjectError.value = "";
  try {
    const groupLocator = JSON.parse(groupValue) as GroupLocator;
    const node = await props.tree.createNode({ kind: "project", parent: groupLocator, name }, current);
    if (node.kind !== "project") throw new Error("创建项目返回了非项目节点");
    if (!current()) return;
    closeNewProject(); props.openProject(node.locator);
  } catch (error) { if (current()) newProjectError.value = error instanceof Error ? error.message : String(error); }
  finally { active.busy = false; }
}

const newProjectGroupOptions = computed(() => groups.value.map((g) => ({ label: g.name, value: JSON.stringify(g.locator) })));

// —— 项目卡片动作：克隆 / 移动 / 删除（同名放开：克隆与重命名都可直接落） ——
const moveOpen = ref(false);
const moveProjectLocator = ref<ProjectLocator | null>(null);
const moveProjectName = ref("");
const moveTargetGroupValue = ref<string | undefined>(undefined);
const moveOperation = ref<DialogOperation | null>(null), moveError = ref("");

async function releaseProject(root:string,locator:ProjectLocator){
  try{ await props.afterDeletion?.(root,locator); }catch(e){props.reportError(e)}
  if(props.workspace.root===root){
    try{await props.workspace.refresh();}catch(e){props.reportError(e)}
  }
}
function openMoveProject(p: { name: string; locator: ProjectLocator }) {
  rememberDialogTrigger(); moveOperation.value = operation(); moveError.value = "";
  inspectProject(p.locator);
  moveProjectLocator.value = { ...p.locator };
  moveProjectName.value = p.name;
  const sourceGroup = groups.value.find((g) => sameGroup(g.locator, p.locator));
  moveTargetGroupValue.value = sourceGroup ? JSON.stringify(sourceGroup.locator)
    : defaultGroupLocator.value ? JSON.stringify(defaultGroupLocator.value) : undefined;
  moveOpen.value = true;
}

function closeMoveDialog() {
  inspection++;
  mockCheck.value = "idle";
  moveOpen.value = false;
  restoreDialogFocus();
}

async function moveConfirm() {
  const active = moveOperation.value;
  if (!active || active.busy || !moveOpen.value || !active.current()) return;
  const current = () => moveOperation.value === active && moveOpen.value && active.current();
  if (props.workspace.readOnly) { moveError.value = t("workspace.readonlyBadge"); return; }
  if (deletionBlocked.value || !moveProjectLocator.value || !moveTargetGroupValue.value) return;
  const locator = { ...moveProjectLocator.value }, target = JSON.parse(moveTargetGroupValue.value) as GroupLocator;
  active.busy = true; moveError.value = "";
  try {
    const scope=localScope.value,root=props.workspace.root;
    await props.api.projectMove(locator, target);
    navigation.update(scope,"move",projectSessionKey(root,locator),projectSessionKey(root,{...locator,...target}));
    if (current()) closeMoveDialog();
    if(!sameGroup(locator,target))await releaseProject(root,locator);
    else if(active.current())await props.workspace.refresh();
  } catch (error) { if (current()) moveError.value = error instanceof Error ? error.message : String(error); }
  finally { active.busy = false; }
}

const pendingClones = new Set<string>();
async function cloneProject(p: { locator: ProjectLocator }) {
  if (props.workspace.readOnly) {
    props.reportError(new Error(t("workspace.readonlyBadge")));
    return;
  }
  const current = captureContext(), locator = { ...p.locator }, key = projectSessionKey(props.workspace.root, locator);
  if (pendingClones.has(key)) return;
  pendingClones.add(key);
  try {
    await props.api.projectClone(locator);
    if (current()) await props.workspace.refresh();
  } catch (error) { if (current()) props.reportError(error); }
  finally { pendingClones.delete(key); }
}

const moveGroupOptions = computed(() => groups.value.map((g) => ({ label: g.name, value: JSON.stringify(g.locator) })));

// —— 导入项目向导（project 模式） ——
const importOpen = ref(false);
function openImportProject() {
  importOpen.value = true;
}

// —— 远程服务器 ——
const remoteProfiles = computed(() => {
  const profiles = props.online.profiles;
  const baseUrl = props.retainedOnlineWorkspaceTarget?.baseUrl;
  return baseUrl && !profiles.some((profile) => profile.baseUrl === baseUrl) ? [...profiles, { baseUrl, name: "" }] : profiles;
});
const retrySession = computed(() => props.online.activeBaseUrl === selectedBaseUrl.value && props.online.resumeRetry);
const serverConnected = computed(() => props.online.loggedIn && props.online.activeBaseUrl === selectedBaseUrl.value);
const browserOwner=computed(()=>serverConnected.value && props.online.user?.id
  ? JSON.stringify([selectedBaseUrl.value,props.online.user.id]):"");
const expanded=ref(""),verified=ref(""),entering=ref("");
const accessibleWorkspaces=computed(()=>verified.value && verified.value===browserOwner.value
  ? props.online.workspaces.filter(ws=>!!ws.myRole && ["OWNER","ADMIN","EDITOR","VIEWER"].includes(ws.myRole)) : []);
function activeWorkspace(id:string){
  const target=props.activeOnlineWorkspaceTarget;
  return !!target && target.baseUrl===selectedBaseUrl.value && target.workspaceId===id && props.online.activeWorkspace?.id===id &&
    (!target.ownerId || target.ownerId===props.online.user?.id);
}
function expandedWorkspace(id:string){return expanded.value===id && activeWorkspace(id) && !serverError.value;}
let epoch=0;
type Entry={id:number;url:string;origin:HomeSource;trigger:HTMLElement|null};
let pendingEntry:Entry|undefined;
watch([selectedBaseUrl,()=>selection.value.kind],([url])=>{
  ++epoch;
  pendingEntry=undefined;
  verified.value=expanded.value=entering.value=loadingServer.value=openingWorkspace.value="";
  serverActivity?.(url||null);
},{immediate:true,flush:"sync"});
watch(browserOwner,()=>{
  verified.value=expanded.value=openingWorkspace.value=loadingServer.value="";
},{flush:"sync"});
watch(()=>props.online.profiles.map(row=>row.baseUrl),urls=>{
  for(const key of navigation.lastWorkspace.keys()){
    let server;
    try{[server]=JSON.parse(key);}catch{continue;}
    if(!urls.includes(server))navigation.rememberWorkspace(key);
  }
});
function openAccount(baseUrl:string){
  if(props.online.loggedIn && props.online.activeBaseUrl===baseUrl &&
     onlineSessionErrorKey(props.online.error)!=="online.sessionErrors.online-not-signed-in"){
    props.online.openConnectionAccount(baseUrl);
    return;
  }
  void enterServer(baseUrl,true);
}

async function enterServer(url:string,account=false,returning=false){
  if(entering.value===url || loadingServer.value===url || pendingEntry?.url===url)return;
  if(!account && url===selectedBaseUrl.value && canBrowseServer.value && !serverError.value &&
     !!verified.value && verified.value===browserOwner.value)return;
  const origin=selection.value;
  const trigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
  if(!account)selection.value={kind:"server",baseUrl:url};
  if(!props.online.profiles.some(row=>row.baseUrl===url))return;
  const entry={id:++epoch,url,origin,trigger};
  entering.value=url;
  pendingEntry=undefined;
  try{
    const ready=await props.online.ensureServer(url);
    if(!mounted || entry.id!==epoch || props.online.activeBaseUrl!==url)return;
    if(!ready){
      if(props.online.resumeRetry){
        if(account)selection.value={kind:"server",baseUrl:url};
        return;
      }
      // Merely returning home after a cancelled/locked task must leave a way out.
      if(returning)return;
      pendingEntry=entry;
      props.online.openConnectionAccount(url,true);
      return;
    }
    if(account){props.online.openConnectionAccount(url,true);return;}
    await refreshOnline(false,returning);
  }catch(e){if(mounted && entry.id===epoch)props.reportError(e);}
  finally{if(entry.id===epoch)entering.value="";}
}

watch(()=>[props.online.loggedIn,props.online.dialogOpen,props.online.activeBaseUrl] as const,([loggedIn,open,url],[wasLoggedIn,,previousUrl])=>{
  // Signing out inside Account leaves the same dialog open for a fresh login.
  // Closing an unchanged account must not reload or move the workspace list.
  if(!pendingEntry && wasLoggedIn && !loggedIn && open && url && url===previousUrl &&
     (selectedBaseUrl.value===url || selection.value.kind==="connections")){
    pendingEntry={id:++epoch,url,origin:selection.value,trigger:null};
    entering.value="";
    return;
  }
  const entry=pendingEntry;
  if(!entry || entry.id!==epoch || props.online.dialogOpen)return;
  pendingEntry=undefined;
  if(props.online.activeBaseUrl!==entry.url)return;
  if(props.online.loggedIn){
    selection.value={kind:"server",baseUrl:entry.url};
    void refreshOnline();
  }else{
    selection.value=entry.origin;
    void nextTick(()=>{
      if(entry.trigger?.isConnected)entry.trigger.focus({preventScroll:true});
      else Array.from(main.value?.querySelectorAll<HTMLElement>(".conn-row")??[])
        .find(row=>row.dataset.testid==="connection-"+entry.url)?.querySelector<HTMLElement>(".conn-primary")?.focus({preventScroll:true});
    });
  }
});
const serverError = computed(() => {
  if (props.online.activeBaseUrl !== selectedBaseUrl.value || !props.online.error) return null;
  const key = onlineSessionErrorKey(props.online.error);
  return key ? t(key) : props.online.error;
});
const serverNeedsReconnect = computed(() => props.online.activeBaseUrl === selectedBaseUrl.value
  && onlineSessionErrorKey(props.online.error) === "online.sessionErrors.online-not-signed-in");
const canBrowseServer = computed(() => serverConnected.value && !serverNeedsReconnect.value);
/** 该服务器正在验活（展示层加载态，避免对着空白页猜）。 */
const serverRestoring = computed(() => (props.online.restoring && props.online.activeBaseUrl === selectedBaseUrl.value) ||
  !!selectedBaseUrl.value && entering.value===selectedBaseUrl.value && !serverConnected.value);
const retainedWorkspace = computed(() => {
  const target = props.retainedOnlineWorkspaceTarget;
  if(!target || target.baseUrl!==selectedBaseUrl.value ||
     (serverConnected.value && target.ownerId && target.ownerId!==props.online.user?.id))return null;
  const ws=props.online.sessionFor(target)?.workspace;
  if (!ws) return null;
  return serverConnected.value ? ws : {...ws,name:t("tabs.protectedWorkspace")};
});
const showRetainedWorkspace = computed(() => retainedWorkspace.value
  && (!canBrowseServer.value || !accessibleWorkspaces.value.some((workspace) => workspace.id === retainedWorkspace.value?.id)));
const workspaceExit = computed(() => ({ key: "exit", label: t("online.exitOnline"), testId: "online-exit", disabled: props.online.migrating }));
const workspaceActions = computed(() => [
  { key: "migrate", label: t("online.migrate"), testId: "online-migrate", disabled: props.online.migrating },
  workspaceExit.value,
]);

function requestWorkspaceAction(action: string, workspaceId: string) {
  const target = action === "migrate" ? props.activeOnlineWorkspaceTarget : props.retainedOnlineWorkspaceTarget;
  if ((action === "migrate" || action === "exit") && target?.baseUrl === selectedBaseUrl.value && target.workspaceId === workspaceId) {
    emit("online-workspace-action", action, target);
  }
}

async function refreshOnline(refreshProjects=false,returning=false) {
  const url=selectedBaseUrl.value,owner=browserOwner.value,generation=epoch;
  if(!url || !owner || loadingServer.value===url || openingWorkspace.value)return;
  const current=()=>mounted && generation===epoch && browserOwner.value===owner;
  try {
    loadingServer.value=url;
    await props.online.refreshWorkspaces();
    if(!current())return;
    if(serverError.value || !canBrowseServer.value){verified.value=expanded.value="";return;}
    verified.value=owner;
    const rows=accessibleWorkspaces.value;
    const previous=navigation.lastWorkspace.get(owner);
    const active=rows.find(ws=>activeWorkspace(ws.id));
    const target=rows.length===1?rows[0]:returning && active?active:rows.find(ws=>ws.id===previous);
    if(!target){
      expanded.value="";
      if(previous)navigation.rememberWorkspace(owner);
      return;
    }
    if(active?.id===target.id){
      expanded.value=target.id;
      navigation.rememberWorkspace(owner,target.id);
      if(refreshProjects || !returning)await props.online.refreshTreeView(true);
    }else await openRemote(target);
    if(current() && !serverError.value)restorePosition(positionId.value);
  } catch (e) {
    if(current())props.reportError(e);
  } finally {if(current())loadingServer.value="";}
}

/** 打开在线工作区（终审 Important 1 ①）：经组合根回调——组合根打开驻留会话并切接口模块
 * （视图态在组合根手里），失败由组合根上屏错误通道；组件内零 store 写、零工厂调用。 */
async function openRemote(ws: OnlineWorkspaceSummary) {
  if(openingWorkspace.value || !canBrowseServer.value || !accessibleWorkspaces.value.some(row=>row.id===ws.id))return;
  if(expandedWorkspace(ws.id)){expanded.value="";return;}
  const owner=browserOwner.value,generation=epoch;
  const current=()=>mounted && owner===browserOwner.value && generation===epoch;
  expanded.value="";
  openingWorkspace.value=ws.id;
  try{
    await props.openOnlineWorkspace(ws);
    await nextTick();
    if(current() && activeWorkspace(ws.id) && !serverError.value){
      expanded.value=ws.id;
      navigation.rememberWorkspace(owner,ws.id);
    }
  }catch(e){if(current())props.reportError(e);}
  finally{if(current())openingWorkspace.value="";}
}

// —— 本地目录 打开/新建（计划 C 任务 2：裁定 E 互斥退役——本地打开不退在线，并存驻留） ——
const wsDialogOpen = ref(false);
const pendingRoot = ref("");
const wsOperation = ref<DialogOperation | null>(null), wsError = ref("");
const localWorkspaceActions = computed(() => [
  { key: "open", label: t("home.openWorkspace"), testId: "home-open-dir" },
  ...(props.workspace.opened && props.refreshLocalWorkspace ? [{
    key: "refresh", label: t("diskRefresh.action"), testId: "home-refresh-disk", disabled: props.workspace.hasPendingDiskRefresh(),
  }] : []),
  { key: "create", label: t("home.newDir"), testId: "home-new-dir" },
]);

function onLocalWorkspaceAction(action: string) {
  if (action === "open") void openLocalDir();
  if (action === "refresh") void props.refreshLocalWorkspace?.();
  if (action === "create") void startCreateLocal();
}

async function openLocalDir() {
  const current = captureContext(), request = ++pickerEpoch, source = selection.value;
  localBusy.value = true;
  try {
    const dir = await props.api.wsPickDirectory();
    const stillSelected = () => current() && request === pickerEpoch && selection.value === source;
    if (!dir || !stillSelected()) return;
    if (props.openLocalWorkspace) await props.openLocalWorkspace(dir, stillSelected);
    else await props.workspace.open(dir, stillSelected);
    // An explicit directory open overrides the previous server, but never a newer user selection.
    if (mounted && selection.value === source && props.workspace.opened) selection.value = localSelection();
  } catch (error) { if (current() && request === pickerEpoch) props.reportError(error); }
  finally { if (request === pickerEpoch) localBusy.value = false; }
}

async function startCreateLocal() {
  const current = captureContext(), request = ++pickerEpoch, source = selection.value, trigger = document.activeElement;
  localBusy.value = true;
  try {
    const dir = await props.api.wsPickDirectory();
    if (!dir || !current() || request !== pickerEpoch || source !== selection.value) return;
    rememberDialogTrigger(trigger); pendingRoot.value = dir; wsOperation.value = operation(); wsError.value = ""; wsDialogOpen.value = true;
  } catch (error) { if (current() && request === pickerEpoch) props.reportError(error); }
  finally { if (request === pickerEpoch) localBusy.value = false; }
}

function closeCreateWorkspace() { wsDialogOpen.value = false; restoreDialogFocus(); }
async function onCreateWsConfirm(name: string | null) {
  const active = wsOperation.value;
  if (!name || !active || active.busy || !wsDialogOpen.value || !active.current()) return;
  const current = () => wsOperation.value === active && wsDialogOpen.value && active.current();
  const root = pendingRoot.value, source = selection.value; active.busy = true; wsError.value = "";
  try {
    await props.workspace.create(root, name);
    if (mounted && selection.value === source && props.workspace.opened) selection.value = localSelection();
    if (current()) closeCreateWorkspace();
  } catch (error) { if (current()) wsError.value = error instanceof Error ? error.message : String(error); }
  finally { active.busy = false; }
}

</script>

<template>
  <section class="home-view" data-testid="home-view">
    <!-- 左栏：落点选择 -->
    <aside class="home-side" data-testid="home-sidebar">
      <div class="side-section">
        <div class="side-heading">
          <h2 class="side-title local-title">
            <FolderOpenOutlined class="side-title-icon" />
            <span>{{ t("home.localWorkspace") }}</span>
          </h2>
          <ActionMenu
            v-if="workspace.opened"
            test-id="home-workspace-more"
            :label="t('home.localWorkspaceActions')"
            :items="localWorkspaceActions"
            @select="onLocalWorkspaceAction"
          >
            <EllipsisOutlined />
          </ActionMenu>
        </div>
        <p v-if="workspace.opened" class="side-path" :title="workspace.root">{{ workspace.root }}</p>
        <button
          v-if="workspace.opened"
          type="button"
          class="side-item side-select"
          :class="{ active: allProjectsSelected }"
          :aria-current="allProjectsSelected ? 'page' : undefined"
          data-testid="home-side-local"
          @click="selectLocal"
        >
          <AppstoreOutlined class="side-item-icon" />
          <span class="side-name">{{ t("home.allProjects") }}</span>
          <span class="side-count">{{ totalProjectCount }}</span>
        </button>
        <div v-else class="side-entry-actions">
          <a-button size="small" type="primary" :loading="localBusy" data-testid="home-open-dir" @click="openLocalDir">{{ t("home.openWorkspace") }}</a-button>
          <a-button size="small" :loading="localBusy" data-testid="home-new-dir" @click="startCreateLocal">{{ t("home.newDir") }}</a-button>
        </div>
      </div>

      <div v-if="workspace.opened" class="side-section">
        <div class="side-heading">
          <h2 class="side-title side-label">
            <AppstoreOutlined class="side-title-icon" />
            <span>{{ t("home.groups") }}</span>
            <span class="side-count">{{ groups.length }}</span>
          </h2>
          <button
            type="button"
            class="side-add"
            data-testid="home-new-group"
            :aria-label="t('home.newGroup')"
            :title="t('home.newGroup')"
            :disabled="workspace.readOnly"
            @click="openCreateGroup"
          >
            <PlusOutlined />
          </button>
        </div>
        <div v-for="g in groups" :key="g.id" class="side-group-item" :class="{ active: selectedGroup === g }">
          <div class="side-item group-row" data-testid="home-side-group">
            <a-tooltip :title="g.name" :trigger="['hover', 'focus']" placement="right">
              <button type="button" class="side-name group-select" :aria-current="selectedGroup === g ? 'page' : undefined" @click="selectGroup(g.locator)">{{ g.name }}</button>
            </a-tooltip>
            <ActionMenu
              class="group-actions"
              test-id="home-group-more"
              :label="t('home.groupActions', { name: g.name })"
              :items="groupActions(g)"
              :disabled="workspace.readOnly"
              @select="onGroupAction($event, g)"
            >
              <EllipsisOutlined />
            </ActionMenu>
          </div>
          <span class="side-count side-count-tail">{{ g.projects.length }}</span>
        </div>
      </div>

      <div class="side-section" data-testid="home-side-servers">
        <div class="side-heading">
          <h2 class="side-title side-label">
            <CloudServerOutlined class="side-title-icon" />
            <span>{{ t("home.servers") }}</span>
            <span class="side-count">{{ remoteProfiles.length }}</span>
          </h2>
        </div>
        <a-tooltip
          v-for="s in remoteProfiles"
          :key="s.baseUrl"
          :title="s.name || s.baseUrl"
          :trigger="['hover', 'focus']"
          placement="right"
        >
          <button
            type="button"
            class="side-item side-select server-select"
            :class="{ active: selectedBaseUrl === s.baseUrl }"
            :aria-current="selectedBaseUrl === s.baseUrl ? 'page' : undefined"
            :data-testid="`home-side-server-${s.baseUrl}`"
            @click="selectServer(s.baseUrl)"
          >
            <span class="side-name">{{ s.name || s.baseUrl }}</span>
            <span v-if="online.loggedIn && online.activeBaseUrl === s.baseUrl && !online.error" class="side-status">{{ t("home.active") }}</span>
          </button>
        </a-tooltip>
        <div v-if="remoteProfiles.length === 0" class="side-empty" data-testid="home-servers-empty">{{ t("home.noServers") }}</div>
      </div>

      <div class="side-bottom">
        <button
          type="button"
          class="side-item side-select side-entry"
          :class="{ active: selection.kind === 'connections' }"
          :aria-current="selection.kind === 'connections' ? 'page' : undefined"
          data-testid="home-manage-connections"
          @click="selectConnections"
        >
          <LinkOutlined class="side-item-icon" />
          <span class="side-name">{{ t("home.connections") }}</span>
        </button>
      </div>
    </aside>

    <!-- 右栏：内容视图 -->
    <div ref="main" class="home-main" data-testid="home-content">
      <!-- 连接管理 -->
      <ConnectionPanel
        v-if="selection.kind === 'connections'"
        :online="online"
        :open-account="openAccount"
        @browse="selectServer"
      />

      <!-- 仅已核实的服务及账号可以查看工作区和项目。 -->
      <template v-else-if="selection.kind === 'server'">
        <div class="content-head">
          <span class="content-title" data-testid="home-server-title">
            {{ remoteProfiles.find((s) => s.baseUrl === selectedBaseUrl)?.name || selectedBaseUrl }}
          </span>
          <span v-if="serverRestoring" class="content-status is-info">{{ t("home.connectionStatusConnecting") }}</span>
          <span v-else-if="canBrowseServer && !serverError" class="content-status is-pass">{{ t("home.active") }}</span>
          <a-button v-if="serverConnected && !serverNeedsReconnect" size="small" data-testid="home-server-account"
            :aria-label="serverLabel('account',{name:online.user?.displayName})" @click="openAccount(selectedBaseUrl)">
            {{ online.user?.displayName || online.user?.username }}
          </a-button>
        </div>
        <p v-if="serverError" class="error server-error" role="alert">{{ serverError }}</p>
        <div v-if="showRetainedWorkspace && retainedWorkspace" class="ws-row" data-testid="retained-online-workspace">
          <a-tooltip :title="retainedWorkspace.name" :trigger="['hover', 'focus']">
            <span class="ws-name retained-ws-name" tabindex="0" :title="retainedWorkspace.name">{{ retainedWorkspace.name }}</span>
          </a-tooltip>
          <ActionMenu
            test-id="workspace-actions"
            :label="t('home.workspaceActions')"
            :items="[workspaceExit]"
            @select="requestWorkspaceAction($event, retainedWorkspace.id)"
          >
            {{ t("home.workspaceActions") }} <DownOutlined />
          </ActionMenu>
        </div>
        <template v-if="canBrowseServer">
          <div class="content-toolbar">
            <span class="muted">{{ serverLabel("workspace") }}</span>
            <span class="spacer"></span>
            <a-button size="small" data-testid="home-refresh-online" :disabled="!!openingWorkspace" :loading="loadingServer===selectedBaseUrl" @click="refreshOnline(true)">{{ t("home.refresh") }}</a-button>
          </div>
          <p v-if="loadingServer===selectedBaseUrl && !openingWorkspace" role="status" class="muted">{{t("quality.loadingProjects")}}</p>
          <div class="ws-list" data-testid="home-ws-list">
            <template v-for="w in accessibleWorkspaces" :key="w.id">
              <div class="ws-row">
                <a-tooltip :title="w.name" :trigger="['hover', 'focus']">
                  <button type="button" class="ws-name ws-select" :aria-expanded="expandedWorkspace(w.id)"
                    :disabled="!!openingWorkspace || !!loadingServer" :title="w.name" :data-testid="`home-ws-${w.id}`" @click="openRemote(w)">
                    <DownOutlined class="ws-arrow" aria-hidden="true"/>
                    <strong>{{w.name}}</strong>
                    <span class="ws-role">{{serverLabel("roles."+w.myRole)}}</span>
                    <span class="ws-state">{{serverLabel(expandedWorkspace(w.id)?"expanded":"expand")}}</span>
                  </button>
                </a-tooltip>
                <ActionMenu
                  v-if="activeWorkspace(w.id)"
                  test-id="workspace-actions"
                  :label="t('home.workspaceActions')"
                  :items="workspaceActions"
                  @select="requestWorkspaceAction($event, w.id)"
                >
                  {{ t("home.workspaceActions") }} <DownOutlined />
                </ActionMenu>
              </div>
              <p v-if="openingWorkspace===w.id" class="muted" role="status">{{t("quality.loadingProjects")}}</p>
              <section v-else-if="expandedWorkspace(w.id) && !loadingServer"
                class="online-projects" :aria-label="w.name">
                <div class="project-filter">
                  <div class="filter-input">
                    <SearchOutlined class="filter-icon" aria-hidden="true"/>
                    <a-input v-model:value="projectFilter" data-testid="home-online-search"
                      :placeholder="t('quality.findOnline')" :aria-label="t('quality.findOnline')" />
                  </div>
                  <a-button v-if="projectFilter" size="small" data-testid="home-clear-project-search" @click="clearProjectFilter">{{t("home.clearProjectSearch")}}</a-button>
                  <nav class="home-modes" :aria-label="t('quality.filterProjects')">
            <button v-for="item in modes" :key="item" :data-testid="'home-mode-'+item" type="button" :aria-pressed="mode===item" @click="changeMode(item)">{{t("quality.homeMode."+item)}}</button>
          </nav>
                </div>
                <div v-if="visibleOnline.length" class="ws-projects" :data-testid="'home-ws-projects-'+w.id">
                  <ProjectCard v-for="p in visibleOnline" :key="p.key" :project-id="p.id" :project-name="p.name"
                    :active="p.id===activeOnlineProjectId" :opened="openOnlineKeys?.has(p.id)" navigable :data-home-key="p.key" :pinned="marks.pins.includes(p.key)" :recent="mode==='recent'" @forget="forget(p.key)" @pin="pin(p.key)" plain
                    @open="openCard(p.key,()=>openOnlineProject(p.id))"/>
                </div>
                <div v-else-if="onlineAvailable.length||(!loadingServer&&!serverError)" class="ws-empty" role="status" data-testid="home-no-online-match">
                  <span v-if="!onlineAvailable.length">{{ t(online.projects.length?'quality.denied':'quality.noOnline') }}</span>
                  <span v-else>{{t(projectQuery?'home.noMatchingProjects':'quality.noMarked')}}</span>
                  <a-button v-if="mode!=='all'" size="small" @click="changeMode('all')">{{t('home.allProjects')}}</a-button>
                  <a-button v-if="!onlineAvailable.length" size="small" @click="refreshOnline(true)">{{t("home.refresh")}}</a-button>
                </div>
              </section>
            </template>
            <div v-if="!accessibleWorkspaces.length && !loadingServer && !serverError && verified" class="ws-empty">
              <CloudServerOutlined class="ws-empty-icon" aria-hidden="true" />
              <span class="muted">{{ serverLabel("none") }}</span>
            </div>
          </div>
        </template>
        <div v-else-if="!serverRestoring" class="empty-block" data-testid="home-empty-login">
          <CloudServerOutlined class="empty-icon" aria-hidden="true" />
          <p class="empty-text">{{ retrySession ? t("online.resumeUnavailable") : serverLabel("signInToBrowse") }}</p>
          <a-button
            v-if="online.profiles.some((profile) => profile.baseUrl === selectedBaseUrl)"
            size="small"
            type="primary"
            data-testid="home-server-login"
            @click="selectServer(selectedBaseUrl)"
          >
            {{ t(retrySession ? "online.retrySession" : "home.connectionLogin") }}
          </a-button>
          <a-button v-else size="small" type="primary" data-testid="home-empty-login-action" @click="selectConnections">
            {{ t("home.connections") }}
          </a-button>
        </div>
      </template>

      <!-- 本地视图：项目卡片网格 -->
      <template v-else>
        <div class="content-head local-content-head">
          <h1 class="content-title" data-testid="home-content-title">
            {{ projectQuery ? t("home.searchResults") : selectedGroup?.name ?? t("home.allProjects") }}
          </h1>
          <a-tag v-if="workspace.opened && workspace.readOnly">{{ t("workspace.readonlyBadge") }}</a-tag>
          <div class="project-tools">
            <a-button size="small" data-testid="home-import-project" :disabled="!workspace.opened || workspace.readOnly" @click="openImportProject">
              {{ t("home.importProject") }}
            </a-button>
            <a-button size="small" type="primary" data-testid="home-new-project-top" :disabled="!workspace.opened || workspace.readOnly" @click="openNewProject">
              {{ t("home.newProject") }}
            </a-button>
          </div>
        </div>
        <div v-if="workspace.opened" class="project-filter">
          <label class="filter-label" for="home-project-search">{{ t("home.findProject") }}</label>
          <div class="filter-input">
            <SearchOutlined class="filter-icon" aria-hidden="true" />
            <a-input
              id="home-project-search"
              v-model:value="projectFilter"
              data-testid="home-project-search"
              :placeholder="t('home.findProjectHint')"
            />
          </div>
          <a-button v-if="projectFilter" size="small" data-testid="home-clear-project-search" @click="clearProjectFilter">
            {{ t("home.clearProjectSearch") }}
          </a-button>
          <nav class="home-modes" :aria-label="t('quality.filterProjects')">
            <button v-for="item in modes" :key="item" :data-testid="'home-mode-'+item" type="button" :aria-pressed="mode===item" @click="changeMode(item)">{{t("quality.homeMode."+item)}}</button>
          </nav>
        </div>
        <p v-if="projectQuery" class="search-result-count" role="status" data-testid="home-search-count">
          {{ t("home.searchResultCount", visibleProjects.length) }}
        </p>
        <div v-if="!workspace.opened && workspace.hasPendingOpen()" class="skeleton-grid" role="status" data-testid="home-projects-loading">
          <span v-for="n in 4" :key="n" class="skeleton-card"></span>
        </div>
        <div v-else-if="!workspace.opened" class="empty-block" data-testid="home-empty-local">
          <FolderOpenOutlined class="empty-icon" aria-hidden="true" />
          <p class="empty-text">{{ t("home.localEmpty") }}</p>
          <a-button type="primary" data-testid="home-empty-open" @click="openLocalDir">{{ t("home.openWorkspace") }}</a-button>
        </div>
        <div v-else-if="visibleProjects.length === 0" class="empty-block" data-testid="home-empty-projects">
          <SearchOutlined v-if="projectQuery" class="empty-icon" aria-hidden="true" />
          <AppstoreOutlined v-else class="empty-icon" aria-hidden="true" />
          <p class="empty-text">{{ t(projectQuery ? 'home.noMatchingProjects' : mode!=='all'?'quality.noMarked': selectedGroup ? 'home.noProjects' : 'home.noWorkspaceProjects') }}</p>
          <a-button v-if="mode!=='all'" @click="changeMode('all')">{{t("home.allProjects")}}</a-button>
          <a-button v-else-if="!projectQuery" type="primary" data-testid="home-empty-new" :disabled="workspace.readOnly" @click="openNewProject">{{ t("home.newProject") }}</a-button>
        </div>
        <div v-else class="project-grid" data-testid="home-project-grid">
          <ProjectCard
            v-for="p in visibleProjects"
            :key="p.key"
            :project-id="p.id"
            :project-name="p.name"
            :group-name="p.groupName"
            :api-count="p.apiCount"
            :opened="openLocalProjectKeys?.has(p.key)"
            :plain="workspace.readOnly"
            navigable :data-home-key="p.key" :pinned="marks.pins.includes(p.key)" :recent="mode==='recent'" @forget="forget(p.key)" @pin="pin(p.key)"
            @open="openCard(p.key,()=>openProject(p.locator))"
            @rename="openRenameProject(p)"
            @clone="cloneProject(p)"
            @move="openMoveProject(p)"
            @remove="openDeleteProject(p)"
          />
        </div>
      </template>
    </div>

    <!-- 导入项目向导（project 模式，弹窗承载） -->
    <a-modal
      v-if="importOpen"
      :open="importOpen"
      :title="t('home.importProjectTitle')"
      :width="560"
      :footer="null"
      data-testid="home-import-modal"
      @cancel="importOpen = false"
    >
      <ImportWizard
        v-if="importOpen"
        mode="project"
        :groups="groups.map((g) => ({ locator: g.locator, label: g.name }))"
        :default-group-locator="defaultGroupLocator"
        :import-w="importW"
        :plugins="plugins"
        :report-error="reportError"
        @close="importOpen = false"
      />
    </a-modal>

    <!-- 工具栏新建项目（带分组选择器） -->
    <a-modal
      v-if="newProjectOpen"
      :open="newProjectOpen"
      :title="t('home.newProject')"
      :width="420"
      data-testid="home-project-dialog"
      @cancel="closeNewProject"
    >
      <div class="dialog-body">
        <label class="field">
          <span class="field-label">{{ t("home.targetGroup") }}</span>
          <a-select
            v-model:value="newProjectGroupId"
            :disabled="newProjectOperation?.busy"
            class="control"
            :options="newProjectGroupOptions"
            data-testid="home-project-dialog-group"
          />
        </label>
        <label class="field">
          <span class="field-label">{{ t("home.projectName") }}</span>
          <a-input v-model:value="newProjectName" :disabled="newProjectOperation?.busy" data-testid="home-project-dialog-name" />
        </label>
        <p v-if="newProjectOperation?.busy" role="status">{{ t("home.operationContinues") }}</p>
        <div v-if="newProjectError" class="error" data-testid="home-project-dialog-error">{{ newProjectError }}</div>
      </div>
      <template #footer>
        <a-button data-testid="home-project-dialog-cancel" @click="closeNewProject">{{ t(newProjectOperation?.busy ? "common.close" : "common.cancel") }}</a-button>
        <a-button type="primary" :loading="newProjectOperation?.busy" :disabled="newProjectOperation?.busy" data-testid="home-project-dialog-confirm" @click="createProjectConfirm">{{ t("common.confirm") }}</a-button>
      </template>
    </a-modal>

    <!-- 移动项目（换分组） -->
    <a-modal
      v-if="moveOpen"
      :open="moveOpen"
      :title="t('home.moveToGroup')"
      :width="420"
      data-testid="home-move-dialog"
      @cancel="closeMoveDialog"
    >
      <div class="dialog-body">
        <div class="field">
          <span class="field-label">{{ t("home.projectName") }}</span>
          <span class="dialog-name">{{ moveProjectName }}</span>
        </div>
        <label class="field">
          <span class="field-label">{{ t("home.targetGroup") }}</span>
          <a-select
            v-model:value="moveTargetGroupValue"
            :disabled="moveOperation?.busy"
            class="control"
            :options="moveGroupOptions"
            data-testid="home-move-dialog-group"
          />
        </label>
      </div>
      <div v-if="deletionBlocked" class="muted" data-testid="home-move-impact">
        <span v-if="projectChanged">{{t("quality.projectChanged")}}</span>
        <span v-else>{{t("quality.resolveFirst")}} {{deleteImpact?.drafts.join("、")}} {{mockCheck==='idle'?'':t('quality.mock.'+mockCheck)}}</span>
        <a-button v-if="!projectChanged" size="small" @click="returnToProject">{{t("quality.reviewProject")}}</a-button>
      </div>
      <p v-if="moveOperation?.busy" role="status">{{ t("home.operationContinues") }}</p><p v-if="moveError" class="error" data-testid="home-move-dialog-error">{{ moveError }}</p>
      <template #footer>
        <a-button data-testid="home-move-dialog-cancel" @click="closeMoveDialog">{{ t(moveOperation?.busy ? "common.close" : "common.cancel") }}</a-button>
        <a-button type="primary" :loading="moveOperation?.busy" :disabled="moveOperation?.busy || deletionBlocked" data-testid="home-move-dialog-confirm" @click="moveConfirm">{{ t("common.confirm") }}</a-button>
      </template>
    </a-modal>

    <!-- 分组/项目命名与删除确认（M10：错误显示在对话框内） -->
    <ConfirmDialog
      :open="dialog.open" :confirm-disabled="!!renameWarning || (dialog.kind === 'delete-project' && deletionBlocked)"
      :danger="dialog.kind.startsWith('delete-')" :confirm-text="t(dialog.kind.startsWith('delete-') ? 'common.delete' : dialog.kind.startsWith('rename-') ? 'common.save' : 'common.create')"
      :busy="dialog.busy"
      :busy-message="t('home.operationContinues')"
      :title="dialogTitle"
      :input-placeholder="dialog.kind === 'delete-group' || dialog.kind === 'delete-project' ? undefined : t('tree.namePlaceholder')"
      :initial-value="dialog.kind === 'rename-group' || dialog.kind === 'rename-project' ? dialog.name : undefined"
      :error="dialog.error"
      @confirm="onDialogConfirm"
      @cancel="closeDialog"
    >
      <p v-if="renameWarning" role="alert">{{ renameWarning }}</p>
      <p v-if="dialog.kind === 'delete-group' || dialog.kind === 'delete-project'" class="dialog-name">{{ dialog.name }}</p>
      <p v-if="dialog.kind === 'delete-group'" class="muted">{{ t("home.deleteGroupHint") }}</p>
      <div v-if="dialog.kind === 'delete-project'" data-testid="home-delete-impact">
        <div>{{workspace.tree?.label}} / {{groups.find(g=>g.locator.groupId===dialog.groupLocator?.groupId || g.locator.groupId===dialog.projectLocator?.groupId)?.name}}</div>
        <p class="muted">{{t("home.deleteProjectHint")}}</p>
        <template v-if="deleteImpact">
          <p v-if="projectChanged" role="alert">{{t("quality.projectChanged")}}</p>
          <p v-if="mockCheck!=='idle'" role="status">{{t("quality.mock."+mockCheck)}}</p>
          <p>{{t("quality.impactDrafts")}} · {{deleteImpact.drafts.join("、")||t("quality.none")}}</p>
          <p>{{t("quality.impactRunning")}} · {{t(deleteImpact.running||mockCheck==='active'?"quality.busy":"quality.none")}}</p>
          <p v-if="deleteImpact.saving">{{t("quality.saving")}}</p>
          <a-button v-if="deletionBlocked && !projectChanged" data-testid="home-return-project" @click="returnToProject">{{t("quality.reviewProject")}}</a-button>
        </template>
      </div>
    </ConfirmDialog>

    <!-- 新建本地目录 -->
    <ConfirmDialog
      :open="wsDialogOpen"
      :confirm-text="t('common.create')"
      :busy="wsOperation?.busy"
      :busy-message="t('home.operationContinues')"
      :error="wsError"
      :title="t('app.newWorkspace')"
      :input-placeholder="t('app.workspaceName')"
      @confirm="onCreateWsConfirm"
      @cancel="closeCreateWorkspace"
    />
  </section>
</template>

<style scoped>
/* —— 主页画布：灰底（--panel）+ 白卡片（--bg + 1px 描边 + --radius-lg + --shadow-xs） —— */
.home-view {
  display: flex;
  gap: 12px;
  height: 100%;
  box-sizing: border-box;
  padding: 12px;
  background: var(--panel);
  overflow: hidden;
}

/* 左栏：落点/工作区导航（白卡片） */
.home-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: none;
  width: 224px;
  box-sizing: border-box;
  padding: 12px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  overflow: auto;
}
.side-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.side-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-height: 26px;
  padding-inline: 4px 2px;
}
.side-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  min-width: 0;
  font-weight: 600;
  font-size: 15px;
  color: var(--text);
  overflow-wrap: anywhere;
}
.side-label {
  font-size: 11px;
  color: var(--text-muted);
}
.side-title-icon {
  font-size: 12px;
  color: var(--text-subtle);
}
.local-title .side-title-icon {
  font-size: 14px;
  color: var(--accent);
}
.side-count {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 16px;
  padding: 0 5px;
  border-radius: var(--radius-full, 999px);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}
.side-count-tail {
  margin-inline-start: 2px;
}
.side-path {
  margin: 0 4px 4px;
  color: var(--text-muted);
  font-family: var(--font-mono, monospace);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.side-add {
  flex: 0 0 26px;
  width: 26px;
  height: 26px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: var(--radius-sm, 6px);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.side-add:hover:not(:disabled) { background: var(--hover); color: var(--text); }
.side-add:disabled { opacity: 0.5; cursor: not-allowed; }
.side-add:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

/* 导航项：默认 / 悬停 / 选中（--accent-weak 底 + --accent 字 + 左侧 3px 强调条） */
.side-item,
.side-group-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  box-sizing: border-box;
  min-width: 0;
  border-radius: var(--radius-sm, 6px);
  font-size: 13px;
}
.side-item {
  width: 100%;
  padding: 0 6px;
}
.side-group-item {
  width: 100%;
}
.side-item:hover,
.side-group-item:hover { background: var(--hover); }
.side-item.active,
.side-group-item.active {
  background: var(--accent-weak);
  color: var(--accent);
  font-weight: 600;
}
.side-item.active::before,
.side-group-item.active::before {
  content: "";
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 16px;
  border-radius: 0 3px 3px 0;
  background: var(--accent);
}
.side-select {
  border: 0;
  background: transparent;
  color: inherit;
  font-family: inherit;
  text-align: start;
  cursor: pointer;
  transition: background var(--dur-fast, 110ms) var(--ease-std, ease), color var(--dur-fast, 110ms) var(--ease-std, ease);
}
.side-select:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.side-item-icon {
  flex: none;
  font-size: 12px;
  color: var(--text-subtle);
}
.side-item.active .side-item-icon,
.side-group-item.active .side-item-icon { color: var(--accent); }
.side-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.side-group-item > .side-item {
  flex: 1;
  min-width: 0;
  background: transparent;
}
.side-group-item > .side-item:hover { background: transparent; }
.group-row { padding-inline-start: 8px; }
.group-select {
  flex: 1;
  min-width: 0;
  min-height: 26px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-xs, 4px);
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: inherit;
  font-weight: inherit;
  text-align: start;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.group-select:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.group-actions {
  opacity: 0;
  pointer-events: none;
}
.group-row:hover .group-actions,
.group-row:focus-within .group-actions,
.group-actions[aria-expanded="true"] {
  opacity: 1;
  pointer-events: auto;
}
@media (hover: none) { .group-actions { opacity: 1; pointer-events: auto; } }
.side-status {
  flex: none;
  display: inline-flex;
  align-items: center;
  height: 16px;
  padding: 0 6px;
  border: 1px solid var(--pass-border);
  border-radius: var(--radius-full, 999px);
  background: var(--pass-weak);
  color: var(--pass);
  font-size: 10px;
  line-height: 1;
}
.side-empty {
  padding: 4px 6px 4px 16px;
  color: var(--text-muted);
  font-size: 12px;
}
.side-entry-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px 4px;
}
.side-entry-actions :deep(.ant-btn) {
  max-width: 100%;
  height: auto;
  white-space: normal;
}
.side-bottom {
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px solid var(--divider);
}

/* 右栏：内容画布（灰底，卡片白底） */
.home-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 2px;
  overflow: auto;
}
.content-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--divider);
}
.content-title {
  margin: 0;
  min-width: 0;
  font-weight: 600;
  font-size: 18px;
  color: var(--text);
  overflow-wrap: anywhere;
}
.local-content-head .content-title { flex: 1 1 auto; }
.content-status {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-full, 999px);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 11px;
  line-height: 1;
}
.content-status.is-pass { border-color: var(--pass-border); background: var(--pass-weak); color: var(--pass); }
.content-status.is-info { border-color: var(--info-border); background: var(--info-weak); color: var(--info); }
.project-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-inline-start: auto;
}
.content-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.spacer { flex: 1; }

/* 搜索：即时反馈 */
.online-projects{padding:8px 0 12px 12px;min-width:0}
.home-modes{display:flex;align-items:center;gap:2px;flex-wrap:wrap;background:var(--subtle);border-radius:var(--radius-md);padding:3px}
.home-modes button{display:inline-flex;align-items:center;border:0;color:var(--text-muted);background:none;border-radius:var(--radius-sm);padding:4px 10px;font:inherit;font-size:12px;cursor:pointer}
.home-modes button[aria-pressed=true]{color:var(--accent);background:var(--bg);box-shadow:var(--shadow-xs);font-weight:600}
.home-modes button:hover{color:var(--accent)}
.ws-name[aria-expanded=true]{color:var(--accent)}
.project-filter {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.filter-label {
  color: var(--text-muted);
  font-size: 12px;
}
.filter-input {
  flex:0 1 280px;
  min-width:0;
  position: relative;
  display: flex;
}
.filter-icon {
  z-index:1;
  position: absolute;
  left: 8px;
  top: 50%;
  transform: translateY(-50%);
  color: var(--text-subtle);
  font-size: 12px;
  pointer-events: none;
}
.filter-input :deep(.ant-input) {
  width: 100%;
  height: 30px;
  padding-inline-start: 26px;
}
.filter-input :deep(.ant-input::placeholder) { color: var(--text-muted); }
.search-result-count {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

/* 项目网格 */
.project-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 12px;
  align-content: start;
}

/* 服务器视图：团队空间行（白卡片） */
.ws-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ws-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  box-shadow: var(--shadow-xs);
  color: var(--text);
  font-size: 13px;
  text-align: start;
  transition: border-color var(--dur-fast, 110ms) var(--ease-std, ease), box-shadow var(--dur-base, 180ms) var(--ease-std, ease);
}
.ws-row:hover {
  border-color: var(--accent-border);
  box-shadow: var(--shadow-sm);
}
.ws-row:focus-within {
  border-color: var(--accent-border);
  box-shadow: var(--shadow-sm), 0 0 0 2px var(--focus-ring);
}
.ws-name {
  flex: 1;
  min-width: 0;
  min-height: 28px;
  padding: 4px 6px;
  border: 0;
  border-radius: var(--radius-xs, 4px);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.ws-name:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.ws-row:has(.ws-select){padding:0 8px 0 0}
.ws-select{display:flex;align-items:center;gap:10px;min-height:44px;padding:8px 12px}
.ws-select strong{overflow:hidden;text-overflow:ellipsis;font-weight:600;min-width:0}
.ws-arrow{font-size:11px;color:var(--text-muted)}
.ws-select[aria-expanded=false] .ws-arrow{transform:rotate(-90deg)}
.ws-role{font-size:12px;color:var(--text-muted);background:var(--subtle);border-radius:5px;padding:2px 7px}
.ws-state{margin-inline-start:auto;font-size:12px;color:var(--accent)}
.ws-select:disabled{opacity:.65;cursor:progress}
.retained-ws-name { cursor: default; }
.ws-empty {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 12px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
}
.ws-empty-icon {
  font-size: 16px;
  color: var(--text-subtle);
}
.ws-projects {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 10px;
  padding: 8px 0 4px;
}

/* 空态：图标 + 一句说明 + 指向本页真实入口的主操作 */
.empty-block {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 32px 16px;
  border: 1px dashed var(--border-strong);
  border-radius: var(--radius-lg, 12px);
  background: var(--bg);
  text-align: center;
}
.empty-icon {
  font-size: 26px;
  color: var(--text-subtle);
}
.empty-text {
  margin: 0;
  max-width: 460px;
  color: var(--text-muted);
  font-size: 13px;
}

/* 加载骨架：不让用户对着空白页猜 */
.skeleton-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
  gap: 12px;
}
.skeleton-card {
  height: 108px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg, 12px);
  background: linear-gradient(90deg, var(--subtle) 25%, var(--bg) 37%, var(--subtle) 63%);
  background-size: 400% 100%;
  animation: home-skeleton 1.4s ease infinite;
}
@keyframes home-skeleton {
  0% { background-position: 100% 50%; }
  100% { background-position: 0 50%; }
}

/* 对话框内表单 */
.dialog-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.field {
  display: flex;
  align-items: center;
  gap: 8px;
}
.field-label {
  min-width: 72px;
  color: var(--text-muted);
  font-size: 12px;
}
.dialog-name { overflow-wrap: anywhere; }
.control { flex: 1; }
.error {
  color: var(--fail);
  font-size: 12px;
}
.muted {
  color: var(--text-muted);
  font-size: 12px;
}
.server-error { margin: 0; overflow-wrap: anywhere; }

/* 窄窗口：退化为上下布局 */
@media (max-width: 860px) {
  .home-view {
    flex-direction: column;
    padding: 8px;
    gap: 8px;
    overflow: auto;
  }
  .home-side {
    width: 100%;
    max-height: 220px;
  }
  .home-main { padding: 0; }
}
@media (max-width: 759px) {
  .home-side { padding: 8px 6px; }
  .side-item,
  .side-group-item { min-height: 30px; }
  .server-select { flex-wrap: wrap; gap: 0; padding-block: 4px; }
  .server-select .side-name { flex-basis: 100%; }
  .side-bottom :deep(.ant-btn) { white-space: normal; height: auto; padding-inline: 4px; }
  .ws-row { flex-wrap: wrap; }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton-card { animation: none; }
}
</style>
