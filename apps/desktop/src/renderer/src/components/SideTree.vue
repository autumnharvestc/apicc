<script setup lang="ts">
import { useDirectoryTools, type DirectoryBridge } from "../directoryTools.js";
import { reactive, ref, computed, watch, nextTick } from "vue";
import { useI18n } from "vue-i18n";
import { Modal as AModal, Select as ASelect, Input as AInput, Checkbox as ACheckbox, Button as AButton, Tree as ATree, Tooltip as ATooltip } from "ant-design-vue";
import { SortAscendingOutlined, AppstoreOutlined, DeleteOutlined, EditOutlined, FolderOutlined, MoreOutlined, PlusOutlined, ProjectOutlined } from "@ant-design/icons-vue";
import { sanitizeNodeName } from "@apitern/core/node-name";
import type { WorkflowImpactEntryDTO } from "../../../shared/types.js";
import type { ApiccApi, NodeCreateInput, NodeCreatedDTO } from "../../../shared/types.js";
import type { ApiLocator, ApiParentLocator, FolderLocator, NodeLocator, ProjectLocator, WorkflowLocator } from "../../../shared/locations.js";
import { localTreeNodeKey, type LocalTreeNodeDTO, type OnlineTreeNodeDTO, type TreeNodeDTO } from "../../../shared/tree-dto.js";
import type { useWorkspaceStore } from "../stores/workspace.js";
import type { useTreeStore } from "../stores/tree.js";
import type { useWorkflowDesignStore } from "../stores/workflowDesign.js";
import type { useModuleMemoryStore } from "../stores/moduleMemory.js";
import EmptyState from "./EmptyState.vue";
import ConfirmDialog from "./ConfirmDialog.vue";
import ActionMenu from "./ActionMenu.vue";

/**
 * 左侧树：递归结构按 DTO 固定深度展开（分组→项目→集合→[文件夹→]接口；project 末尾
 * 另有由 workflows 摘要合成的工作流叶子，M2-B 收口）。
 * store 经 props 注入（组合根一次装配；组件内部禁止重复调用 store 工厂）。
 * reportError 为组合根注入的最小错误反馈通道（宽审查 I1）：对话框链路的
 * Promise 拒绝统一转报，不再作为未处理 rejection 静默吞没。
 * 选中接口 emit select(kind,id)；创建/重命名复用 ConfirmDialog 输入，删除先经确认。
 * antd 4 落地：树体为 a-tree（受控 expandedKeys/selectedKeys，treeData 由 DTO 构造，
 * key=id、title=label，原始 DTO 挂在节点 dto 字段——#title slot 作用域展开树节点
 * 数据，可直接解构 dto）。折叠/展开钮、动作钮保留在 title slot 内（hover 显隐不变）；
 * a-tree 自带 switcher 缩进箭头经 :deep 样式隐藏，避免与自带折叠钮重复。
 * 在线模式（M3-B 任务 3，裁定 A/E）：treeRoot 注入在线树视图（缺省回退本地工作区树）；
 * readonly=true 时隐藏全部新建/重命名/删除入口（VIEWER 只读装饰），只读配置叶（kind=file）
 * 渲染为无动作叶子，emptyText 注入在线空态文案。本地模式行为不变（不传新 props）。
 */
const props = defineProps<{
  tools?: DirectoryBridge;
  api: ApiccApi;
  workspace: ReturnType<typeof useWorkspaceStore>;
  tree: ReturnType<typeof useTreeStore>;
  /** 工作流设计器会话（审查 I2）：重命名命中设计器正开的流时强制卸载，防缓冲持旧名回滚改名 */
  workflowDesign: ReturnType<typeof useWorkflowDesignStore>;
  reportError: (e: unknown) => void;
  /** 在线树视图（任务 3）：传入即以它为数据源（本地模式不传/undefined → 本地工作区树）。 */
  treeRoot?: TreeNodeDTO | null;
  /** 在线只读装饰：隐藏新建/动作钮，file 叶无动作。 */
  readonly?: boolean;
  /** 空态文案覆写（在线模式给「没有可见内容」文案）。 */
  emptyText?: string;
  moduleMemory?: ReturnType<typeof useModuleMemoryStore>;
  /** 前端搜索过滤（M8）：按节点 label 不区分大小写过滤；命中节点保留其完整子树，
   * 容器自身未命中但有命中后代时保留为路径；过滤激活时可见容器全部自动展开。 */
  filter?: string;
  /** 活动项目（M9-C 层级调整）：本地模式传入即把树作用域化至该项目子树
   * （工作区顶层即项目；分组层在主页管理）。空/未选 = 空态提示选择项目。 */
  activeProjectLocator?: ProjectLocator | null;
  showCreateInHeader?: boolean;
  importTargetKey?: string;
  compact?: boolean;
  hidden?: boolean;
  scopeKey?: string;
  projectDrafts?: boolean;
  onlineProject?: OnlineTreeNodeDTO | null;
  onlineWritable?: boolean;
  onlineExpanded?: string[];
  onlineSelectedKey?: string;
  responseRows?:(node:TreeNodeDTO)=>import("../../../shared/tree-dto.js").ResponseSummary[]|undefined;
  activeResponse?:string;
}>();
const emit = defineEmits<{
  response:[node:TreeNodeDTO,id:string];
  select: [node: TreeNodeDTO | NodeCreatedDTO]; "import-interfaces": [targetKey: string];
  "new-interface": [parent: ApiParentLocator | null];
  "container-settings": [node: TreeNodeDTO];
  "project-renamed": [root: string, locator: ProjectLocator, name: string];
  "project-deleted": [root: string, locator: ProjectLocator];
  "share-document": [node: OnlineTreeNodeDTO];
  "online-directory-action": [action: string, node: OnlineTreeNodeDTO];
  "online-expanded": [keys: string[]];
}>();
const { t } = useI18n();

// nodeRename/nodeDelete 频道接受的节点 kind（api 树节点；不含 root/workflow）。
// 折叠集合：默认读取上次会话（M11 侧栏状态重启保留），展开节点时递归展开其后代容器，
// 一次点击即可从分组直达接口；变化即落 localStorage（应用本地，不进工作区文件）。
const expanded = ref(new Set<string>(props.moduleMemory?.apiTree.expanded ?? []));
const isReadOnly = computed(() => !!props.readonly || (props.treeRoot === undefined && props.workspace.readOnly));
const selectedKeys = ref<string[]>([]);
const expandedResponses = ref(new Set<string>());
watch(()=>props.scopeKey,()=>expandedResponses.value.clear());
function responsesFor(node:TreeNodeDTO) {
  return node.kind==="api" ? props.responseRows?.(node) ?? node.responseSummaries ?? [] : [];
}
function responseToggle(node:TreeNodeDTO) {
  const open=expandedResponses.value;
  if(open.has(node.key))open.delete(node.key);else open.add(node.key);
}
const directory = ref<HTMLElement>();
let returnFocus: HTMLElement | null = null;
watch(() => props.tree.selected?.key ?? null, (key) => { selectedKeys.value = key ? [key] : []; }, { immediate: true });
watch(() => props.moduleMemory?.apiTree.expanded, (keys) => {
  if (!props.treeRoot && props.activeProjectLocator) expanded.value = new Set(keys ?? []);
}, { deep: true, immediate: true });
watch(() => props.onlineExpanded, (keys) => { if (keys) expanded.value = new Set(keys); }, { immediate: true });

function descendantContainerIds(node: TreeNodeDTO): string[] {
  const ids: string[] = [];
  for (const child of node.children ?? []) {
    // api 与 workflow 均为叶子（workflow 由 project.workflows 摘要合成，不入 children）
    if (child.kind !== "api" && child.kind !== "workflow" && child.kind !== "file") ids.push(child.key);
    ids.push(...descendantContainerIds(child));
  }
  return ids;
}

function toggle(node: TreeNodeDTO, opening = !expanded.value.has(node.key)) {
  const next = new Set(expanded.value);
  if (!opening) {
    next.delete(node.key);
  } else {
    next.add(node.key);
    for (const id of descendantContainerIds(node)) next.add(id);
  }
  expanded.value = next;
  if (node.source === "online" && props.onlineProject) emit("online-expanded", [...next]);
  if (props.treeRoot === undefined && props.activeProjectLocator && props.moduleMemory) {
    props.moduleMemory.apiTree.expanded = [...next];
    props.moduleMemory.touch();
  }
}
function expandTreeNode(_keys: (string | number)[], event: { node: object; expanded: boolean }) {
  const node = event.node as { dto?: TreeNodeDTO };
  if (node.dto) toggle(node.dto, event.expanded);
}

// —— a-tree 数据面：受控 keys + 由 DTO 构造的 treeData（key=id，dto 字段携带原节点） ——
interface TreeDataNode {
  key: string;
  title: string;
  isLeaf: boolean;
  dto: TreeNodeDTO;
  children?: TreeDataNode[];
}
const expandedKeys = computed(() => Array.from(expanded.value));
// 数据源（任务 3）：显式传入 treeRoot（undefined = 本地模式回退本地工作区树；null = 无树）。
// M9-C 作用域化：本地模式且完整 activeProjectLocator 命中时，根 = 该项目节点（顶层即项目；
// 分组层不进侧树，在主页管理）。在线模式不受影响。
const activeProjectNode = computed<TreeNodeDTO | null>(() => {
  if (props.treeRoot !== undefined || !props.activeProjectLocator) return null;
  return props.workspace.findProject(props.activeProjectLocator);
});
const scoped = computed(() => !!props.onlineProject || (props.treeRoot === undefined && activeProjectNode.value !== null));
const rootNode = computed<TreeNodeDTO | null>(() => {
  if (props.onlineProject) return props.onlineProject;
  if (props.treeRoot !== undefined) return props.treeRoot;
  if (activeProjectNode.value) return activeProjectNode.value;
  return props.workspace.tree;
});
// 空态判定：在线模式只看注入的树视图；本地模式保留原语义 + 作用域开启但未选项目时空态提示
const isEmpty = computed(() => {
  if (props.treeRoot !== undefined) return !props.treeRoot;
  if (!props.workspace.opened || !props.workspace.tree) return true;
  if (props.activeProjectLocator != null && !activeProjectNode.value) return true;
  return false;
});
const emptyText = computed(() => props.emptyText ?? t("tree.empty"));
const ops = reactive(useDirectoryTools(props, () => rootNode.value, () => props.onlineProject ? !!props.onlineWritable : !isReadOnly.value));
const directoryListOpen = ref(false);
watch(() => ops.state, () => { directoryListOpen.value=false; });
function directoryDropdown(open:boolean) { directoryListOpen.value=open; }
// The select can emit "closed" during its key handler, before the same Escape
// bubbles to the modal. Keep that event with the select, even for an empty list.
const dropdownEscapes = new WeakSet<KeyboardEvent>();
function rememberDropdownEscape(event:KeyboardEvent) {
  if (event.key !== "Escape" || !(event.target instanceof Element)) return;
  if (directoryListOpen.value || event.target.closest('.ant-select-open,[aria-expanded="true"]')) dropdownEscapes.add(event);
}
function finishDropdownEscape(event:KeyboardEvent) {
  if (dropdownEscapes.has(event)) event.stopPropagation();
}
const treeData = computed<TreeDataNode[]>(() => {
  const mapNodes = (nodes?: TreeNodeDTO[]): TreeDataNode[] =>
    (nodes ?? []).filter((node): boolean => node.kind !== "file").sort((a,b) => ops.sort==="manual" ? 0 : ops.compare(a,b)).map((n) => {
      // M2-B 收口：project 节点在 children 尾部追加工作流叶子（由 workflows 摘要合成，
      // 状态随 DTO 带给色点渲染；树 refresh 后重算，重命名/删除自动反映）。
      const children =
        n.source === "local" && n.kind === "project"
          ? [
              ...mapNodes(n.children),
              ...(n.workflows ?? []).map((w) => ({
                key: w.key,
                title: w.name,
                isLeaf: true,
                dto: { source: "local" as const, kind: "workflow" as const, id: w.id, key: w.key, locator: { ...w.locator }, label: w.name, status: w.status },
                children: [],
              })),
            ]
          : mapNodes(n.children);
      return {
        key: n.key,
        title: n.label,
        // file 叶（在线只读配置）与 api/workflow 同为叶子
        isLeaf: n.kind === "api" || n.kind === "workflow" || n.kind === "file",
        dto: n,
        children,
      };
    });
  const all = scoped.value && rootNode.value
    ? mapNodes([rootNode.value])[0]?.children ?? [] : mapNodes(rootNode.value?.children);
  // 搜索过滤（M8）：label 不区分大小写；命中保留完整子树，未命中但有命中后代则保留为路径
  const kw = props.filter?.trim().toLowerCase();
  if (!kw) return all;
  const prune = (nodes: TreeDataNode[]): TreeDataNode[] =>
    nodes.flatMap((n) => {
      const self = n.title.toLowerCase().includes(kw);
      const children = prune(n.children ?? []);
      if (!self && children.length === 0) return [];
      return [{ ...n, children: self ? (n.children ?? []) : children }];
    });
  return prune(all);
});
// 展开集合持久化（M11）：序列化比对避免同值重写
watch(
  () => JSON.stringify([...expanded.value].sort()),
  () => {
    if (props.treeRoot === undefined && props.activeProjectLocator && props.moduleMemory) {
      props.moduleMemory.apiTree.expanded = [...expanded.value];
      props.moduleMemory.touch();
    }
  },
);

// 过滤激活时可见容器全部展开（否则命中叶子的祖先链处于折叠态，过滤结果不可见）
const effectiveExpandedKeys = computed(() => {
  const keys = new Set(expanded.value);
  // 搜索过滤激活：可见容器全部自动展开（否则命中叶子的祖先链折叠，结果不可见）
  if (!props.filter?.trim()) return Array.from(keys);
  const collect = (nodes: TreeDataNode[]) => {
    for (const n of nodes) {
      if (!n.isLeaf) {
        keys.add(n.key);
        collect(n.children ?? []);
      }
    }
  };
  collect(treeData.value);
  return Array.from(keys);
});
// 节点 label 是否处于过滤命中（过滤激活且当前节点被剪枝掉 → 空态提示「无匹配」）
const filterNoMatch = computed(
  () => !!props.filter?.trim() && treeData.value.length === 0,
);
const createTarget = computed(() => isReadOnly.value || (props.scopeKey !== undefined && !activeProjectNode.value)
  ? null : activeProjectNode.value ?? rootNode.value);
const onlineCreateContainer = computed(() => {
  function find(node: OnlineTreeNodeDTO): OnlineTreeNodeDTO | undefined {
    if (node.key === props.onlineSelectedKey && (node.kind === "collection" || node.kind === "folder")) return node;
    for (const child of node.children ?? []) { const match = find(child); if (match) return match; }
  }
  return props.onlineProject ? find(props.onlineProject) : undefined;
});
const createItems = computed(() => [
  ...(props.onlineProject && props.onlineWritable ? [
    { key: "collection", label: t("tree.newCollection"), testId: "new-collection" },
    { key: "api", label: t("tree.newApi"), testId: "new-api" },
    ...(onlineCreateContainer.value ? [{ key: "folder", label: t("tree.newFolder"), testId: "new-folder" }] : []),
  ] : []),
  ...(createTarget.value ? nodeCreateItems(createTarget.value) : []),
  ...(activeProjectNode.value ? [{ key: "api", label: t("tree.newApi"), testId: "new-api" }] : []),
  ...(createTarget.value && props.importTargetKey
    ? [{ key: "import", label: t("projectTools.importInterfaces"), testId: "directory-import-interfaces" }] : []),
]);
const projectManageItems = computed(() => [
  { key: "rename", label: t("tree.renameTooltip"), testId: "directory-project-rename" },
  { key: "delete", label: t("tree.deleteTooltip"), testId: "directory-project-delete", divider: true, danger: true },
]);
function reveal(locator: ApiLocator | FolderLocator) {
  const keys = new Set(expanded.value);
  const project = activeProjectNode.value;
  if (!project || project.source !== "local" || project.kind !== "project") return;
  let parent = project.children.find((node) => node.kind === "collection" && node.locator.collectionId === locator.collectionId);
  if (!parent) return;
  keys.add(parent.key);
  for (const id of locator.folderIds) {
    parent = parent.children?.find((node) => node.kind === "folder" && node.id === id);
    if (!parent) return;
    keys.add(parent.key);
  }
  expanded.value = keys;
  if (props.moduleMemory) {
    props.moduleMemory.apiTree.expanded = [...keys];
    props.moduleMemory.touch();
  }
  scrollToDirectoryNode("apiId" in locator
    ? localTreeNodeKey({ source: "local", kind: "api", locator })
    : parent.key);
}

function revealOnline(path: string) {
  const visit = (node: OnlineTreeNodeDTO): string[] | undefined => {
    if (node.id === path && (node.kind === "api" || node.kind === "collection" || node.kind === "folder")) return [node.key];
    for (const child of node.children ?? []) {
      const chain = visit(child);
      if (chain) return [node.key, ...chain];
    }
  };
  const chain = props.onlineProject && visit(props.onlineProject);
  if (!chain) return;
  expanded.value = new Set([...expanded.value, ...chain]);
  emit("online-expanded", [...expanded.value]);
  scrollToDirectoryNode(chain.at(-1)!);
}

function scrollToDirectoryNode(key: string) {
  if (props.hidden) return;
  const generation = scopeGeneration;
  void nextTick(() => {
    const selected = props.onlineProject ? props.onlineSelectedKey : props.tree.selected?.key;
    if (generation !== scopeGeneration || props.hidden || selected !== key) return;
    const scroller = directory.value?.querySelector<HTMLElement>(".directory-tree");
    const row = [...(scroller?.querySelectorAll<HTMLElement>("[data-directory-node]") ?? [])]
      .find((element) => element.dataset.directoryNode === key);
    if (!scroller || !row) return;
    const visible = scroller.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    if (bounds.top < visible.top) scroller.scrollTop += bounds.top - visible.top;
    else if (bounds.bottom > visible.bottom) scroller.scrollTop += bounds.bottom - visible.bottom;
  });
}
defineExpose({ reveal, revealOnline });
let openedImportTarget: string | undefined;

function selectDirectoryAction(action: string) {
  if (props.hidden) return;
  if (props.onlineProject) {
    if (props.onlineWritable && (action === "api" || action === "collection")) emit("online-directory-action", action, props.onlineProject);
    else if (props.onlineWritable && action === "folder" && onlineCreateContainer.value) emit("online-directory-action", action, onlineCreateContainer.value);
    return;
  }
  if (!createTarget.value) return;
  if (action === "import") {
    if (openedImportTarget && openedImportTarget === props.importTargetKey) emit("import-interfaces", openedImportTarget);
    return;
  }
  if (action === "api" && activeProjectNode.value) { emit("new-interface", null); return; }
  runNodeAction(createTarget.value, action);
}

function selectNode(node: TreeNodeDTO) {
  selectedKeys.value = [node.key];
  if (node.source === "local") {
    props.tree.select(node);
    props.moduleMemory?.rememberDirectorySelection(props.workspace.root, node);
  }
  emit("select", node);
}
function selectTreeNode(_keys: (string | number)[], event: { node: object }) {
  const node = event.node as { dto?: TreeNodeDTO };
  if (node.dto) selectNode(node.dto);
}

function nodeCreateItems(node: TreeNodeDTO) {
  const kinds: CreateKind[] = node.kind === "root" ? ["group"] : node.kind === "group" ? ["project"]
    : node.kind === "project" ? ["collection"] : node.kind === "collection" || node.kind === "folder" ? ["api", "folder"] : [];
  const titles = { group: "tree.newGroup", project: "tree.newProject", collection: "tree.newCollection", folder: "tree.newFolder", api: "tree.newApi" };
  return kinds.map((kind) => ({ key: kind, label: t(titles[kind]), testId: `new-${kind}` }));
}

function rowMenuItems(node: TreeNodeDTO) {
  const container = node.kind === "collection" || node.kind === "folder";
  const writable = node.source === "online" ? props.onlineWritable : !isReadOnly.value;
  const settings = container ? [{ key: "manage", testId: "container-manage", divider: !!writable,
    label: node.kind === "folder" ? ops.say("文件夹设置", "Folder settings") : ops.say("模块设置", "Module settings") }] : [];
  if (!writable) return settings;
  if (node.source === "online") {
    if (!props.onlineWritable || !["collection", "folder", "api"].includes(node.kind)) return [];
    return [
      ...(node.kind !== "api" ? [
        { key: "api", label: t("tree.newApi"), testId: "new-api" },
        { key: "folder", label: t("tree.newFolder"), testId: "new-folder" },
      ] : []),
      { key: "share", label: t("collaboration.shareDocument"), testId: "node-share" },
      ...settings,
      { key: "rename", label: t("tree.renameTooltip"), testId: "node-rename", divider: container },
      ...ops.actions(node),
      { key: "delete", label: t("tree.deleteTooltip"), testId: "node-delete", danger: true },
    ];
  }
  return [
    ...nodeCreateItems(node),
    ...settings,
    ...(container || node.kind === "project" || props.compact || props.tools && node.kind==="api" ? [
      { key: "rename", label: t("tree.renameTooltip"), testId: "node-rename", divider: container },
      ...ops.actions(node),
      { key: "delete", label: t("tree.deleteTooltip"), testId: "node-delete", divider: !container, danger: true },
    ] : []),
  ];
}

function duplicateFocused(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.shiftKey || event.repeat || props.hidden ||
      !props.tools || ops.state || ops.busy || ops.multi || document.querySelector('[role="dialog"]:not([aria-hidden=true])')) return;
  const focus = event.target;
  if (!(focus instanceof HTMLElement) || focus.closest('input,textarea,select,[contenteditable],.action-rail')) return;
  const key = focus.closest<HTMLElement>('[data-directory-node]')?.dataset.directoryNode ??
    (focus === directory.value ? props.onlineSelectedKey ?? selectedKeys.value[0] : undefined);
  const entry = key ? ops.rows.get(key) : undefined;
  if (!entry || entry.type !== "api" || !ops.actions(entry.node).some(item => item.key === "copy")) return;
  event.preventDefault();
  event.stopPropagation();
  ops.open(entry.node, "copy");
}

function runNodeAction(node: TreeNodeDTO | null, action: string) {
  if (!node || props.hidden) return;
  if (action === "manage" && (node.kind === "folder" || node.kind === "collection")) return emit("container-settings", node);
  if (action==="copyTo") return ops.open(node,"copy",undefined,undefined,true);
  if (action==="order"||action==="copy"||action==="move") return ops.open(node,action);
  if (node.source === "online") {
    if (action === "share" && props.onlineWritable) return emit("share-document", node);
    if (props.onlineWritable && rowMenuItems(node).some(item => item.key === action)) emit("online-directory-action", action, node);
    return;
  }
  if (isReadOnly.value) return;
  if (action === "rename") node.kind === "workflow" ? startWorkflowRename(node) : startRename(node);
  else if (action === "delete") node.kind === "workflow" ? startWorkflowDelete(node) : startDelete(node);
  else if (action === "group") startCreateGroup();
  else if (action === "api" && scoped.value && node.source === "local" && (node.kind === "folder" || node.kind === "collection")) {
    emit("new-interface", node.kind === "folder" ? { ...node.locator, folderIds: [...node.locator.folderIds] } : { ...node.locator });
  } else if (action === "project" || action === "collection" || action === "api" || action === "folder") startCreate(node, action);
}

function rememberActionFocus() {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
}

function restoreActionFocus() {
  const origin = returnFocus;
  returnFocus = null;
  void nextTick(() => {
    const target = !props.hidden && origin?.isConnected ? origin
      : props.hidden ? document.querySelector<HTMLElement>('[data-testid="rail-directory"]')
        : directory.value?.querySelector<HTMLElement>(".node.selected .row-title, .node .row-title") ?? directory.value;
    target?.focus({ preventScroll: true });
  });
}

let scopeGeneration = 0;
watch(() => props.scopeKey, () => {
  scopeGeneration += 1;
  dialog.value = { ...dialog.value, open: false };
  returnFocus = null;
});

// —— 对话框（创建/重命名/删除共用一个 ConfirmDialog 实例） ——
interface DialogState {
  action?: "delete" | "rename";
  open: boolean;
  title: string;
  placeholder?: string;
  initialValue?: string;
  /** 任务 6：删除影响命中清单（可选——openDialog 兜底空数组，非删除对话框无此键）。 */
  impact?: WorkflowImpactEntryDTO[];
  projectDelete?: boolean;
  run: (value: string | null) => Promise<void> | void;
}
const dialog = ref<DialogState>({ open: false, title: "", impact: [], run: () => {} });

function openDialog(state: Omit<DialogState, "open">) {
  rememberActionFocus();
  // impact 默认空数组（创建/重命名不传即无影响清单）；state 显式携带时覆盖。
  dialog.value = { impact: [], open: true, ...state };
}

function closeDialog() {
  dialog.value = { ...dialog.value, open: false };
  restoreActionFocus();
}

async function onDialogConfirm(value: string | null) {
  const run = dialog.value.run;
  const generation = scopeGeneration;
  dialog.value = { ...dialog.value, open: false };
  // 宽审查 I1：先关对话框再执行 run；run 的拒绝统一转报组合根错误展示条，
  // 不再是未处理的 rejection。创建/重命名/删除链路共用此收口点。
  try {
    await run(value);
  } catch (e) {
    props.reportError(e);
  } finally {
    if (generation === scopeGeneration && !dialog.value.open) restoreActionFocus();
  }
}

type CreateKind = "group" | "project" | "collection" | "folder" | "api";

/** 根层新建分组：空工作区没有可悬停的节点，这是分组创建的唯一入口。 */
function startCreateGroup() {
  if (isReadOnly.value) return;
  const root = props.workspace.root;
  const rootNode = props.workspace.tree;
  openDialog({
    title: t("tree.newGroup"),
    placeholder: t("tree.namePlaceholder"),
    run: async (value) => {
      if (!value) return;
      if (!root || !rootNode || root !== props.workspace.root || rootNode !== props.workspace.tree) return;
      const node = await props.tree.createNode({ kind: "group", parent: { ...rootNode.locator }, name: value });
      if (props.workspace.root === root) emit("select", node);
    },
  });
}

function startCreate(parent: TreeNodeDTO, kind: CreateKind) {
  if (isReadOnly.value) return;
  const root = props.workspace.root;
  const generation = scopeGeneration;
  const titleKey = { group: "tree.newGroup", project: "tree.newProject", collection: "tree.newCollection", folder: "tree.newFolder", api: "tree.newApi" }[kind];
  openDialog({
    title: t(titleKey),
    placeholder: t("tree.namePlaceholder"),
    run: async (value) => {
      if (!value) return;
      if (root !== props.workspace.root || generation !== scopeGeneration || parent.source !== "local") return;
      const input = createInput(parent, kind, value);
      if (!input) throw new Error(`不支持在 ${parent.kind} 下创建 ${kind}`);
      const current = () => props.workspace.root === root && generation === scopeGeneration;
      const node = await props.tree.createNode(input, current);
      if (current()) {
        props.moduleMemory?.rememberDirectorySelection(root, node);
        emit("select", node);
      }
    },
  });
}

function createInput(parent: Extract<TreeNodeDTO, { source: "local" }>, kind: CreateKind, name: string): NodeCreateInput | null {
  if (kind === "project" && parent.kind === "group") return { kind, parent: { ...parent.locator }, name };
  if (kind === "collection" && parent.kind === "project") return { kind, parent: { ...parent.locator }, name };
  if (kind === "folder" && parent.kind === "collection") return { kind, parent: { ...parent.locator }, name };
  if (kind === "folder" && parent.kind === "folder") return { kind, parent: { ...parent.locator, folderIds: [...parent.locator.folderIds] }, name };
  if (kind === "api" && parent.kind === "collection") return { kind, parent: { ...parent.locator }, api: { name, protocol: "http", method: "GET", baseUrl: "", path: "/" } };
  if (kind === "api" && parent.kind === "folder") return { kind, parent: { ...parent.locator, folderIds: [...parent.locator.folderIds] }, api: { name, protocol: "http", method: "GET", baseUrl: "", path: "/" } };
  return null;
}

function startRename(node: TreeNodeDTO) {
  if (isReadOnly.value) return;
  if (node.source !== "local" || node.kind === "root" || node.kind === "workflow") return;
  const root = props.workspace.root;
  const generation = scopeGeneration;
  openDialog({
    action: "rename",
    title: t("tree.rename"),
    placeholder: t("tree.namePlaceholder"),
    initialValue: node.label,
    run: async (value) => {
      if (!value) return;
      if (root !== props.workspace.root || generation !== scopeGeneration) return;
      if (node.kind !== "project") return props.tree.renameNode(locatorForNode(node), value);
      const name = sanitizeNodeName(value);
      await props.api.nodeRename({ kind: "project", locator: node.locator }, name);
      emit("project-renamed", root, node.locator, name);
      await refreshCommittedDirectory(root, generation);
    },
  });
}

/**
 * 删除（任务 6 影响提醒）：接口类节点删除前置 api.wfImpact(完整 ApiLocator) 反查——
 * 命中时确认对话框内列出「工作流名（状态）— 节点 label」清单（impact-list），
 * 确认才删、取消不删；未命中维持原确认流程（无额外影响清单）。
 * M2-B 简化（控制者裁定）：树 DTO 无用例节点（用例删除在 CasePanel 编辑缓冲内、
 * 随接口保存持久化），故仅 kind=api 查 apiId；folder/集合/项目删除的级联影响提醒
 * 延后，目前仅弹常规确认。反查失败经 reportError 上报并中止删除流程。
 */
async function startDelete(node: TreeNodeDTO) {
  if (isReadOnly.value) return;
  if (node.source !== "local" || node.kind === "root" || node.kind === "workflow") return;
  const root = props.workspace.root;
  const generation = scopeGeneration;
  const target = locatorForNode(node);
  let impact: WorkflowImpactEntryDTO[] = [];
  if (target.kind === "api") {
    try {
      impact = await props.api.wfImpact({ ...target.locator });
    } catch (e) {
      props.reportError(e);
      return;
    }
    if (props.workspace.root !== root || generation !== scopeGeneration) return;
  }
  openDialog({
    action: "delete",
    title: t("tree.deleteConfirm", { name: node.label }),
    impact,
    projectDelete: node.kind === "project",
    run: async () => {
      if (props.workspace.root !== root || generation !== scopeGeneration) return;
      if (node.kind !== "project") {
        const tools=props.tools;
        const containsRequests=["api","folder","collection"].includes(node.kind);
        if (containsRequests) {
          const blockers=tools?.moveBlockers?.(node.kind,[node.id]) ?? [];
          if (blockers.length) {
            props.reportError(ops.say("请先停止相关运行并保存或放弃修改","Stop active requests and save or discard changes")+" · "+blockers.join("、"));
            return;
          }
        }
        await props.tree.deleteNode(target,async()=>true,containsRequests ? tools?.reconcileDeletion : undefined);
        return;
      }
      await props.api.nodeDelete({ kind: "project", locator: node.locator });
      emit("project-deleted", root, node.locator);
      await refreshCommittedDirectory(root, generation);
    },
  });
}

async function refreshCommittedDirectory(root: string, generation: number, feedback = "projectDirectory.projectRefreshFailed") {
  if (props.workspace.root !== root) return;
  try { await props.workspace.refresh(); }
  catch { if (props.workspace.root === root && generation === scopeGeneration) props.reportError(t(feedback)); }
}

// —— 工作流动作（M2-B 收口）：走 wf:rename / wf:delete 专用频道（不经 node:rename 的
// kind 路由——工作流是 project 内的命名目录，重命名需旧目录清理语义），其余链路
// （ConfirmDialog 复用、拒绝经 reportError、refresh 换新树）与既有动作钮同构。重命名
// 后的 status 恒不变（生命周期只经 wf:set-status）；重命名命中设计器正开的流时强制
// unload 会话（审查 I2）。删除暂不清 workflowDesign 会话态（设计器打开中的工作流被
// 侧树删除属边缘路径）——并入 M2-C 跟进：树摘要/wfList/设计器三方同步协议 + dirty 确认。
function startWorkflowRename(node: TreeNodeDTO) {
  if (isReadOnly.value) return;
  if (node.source !== "local" || node.kind !== "workflow") return;
  const root = props.workspace.root;
  const generation = scopeGeneration;
  openDialog({
    action: "rename",
    title: t("tree.rename"),
    placeholder: t("tree.namePlaceholder"),
    initialValue: node.label,
    run: async (value) => {
      if (!value) return;
      if (props.workspace.root !== root || generation !== scopeGeneration) return;
      const locator = { ...node.locator };
      const saved = await props.api.wfRename(locator, value);
      if (props.workspace.root !== root) return;
      if (ownsWorkflow(root, locator) && props.workflowDesign.workflow) {
        if (props.workflowDesign.dirty || props.workflowDesign.saving) {
          props.workflowDesign.workflow = { ...props.workflowDesign.workflow, name: saved.name };
          props.workflowDesign.snapshot = JSON.stringify({ ...JSON.parse(props.workflowDesign.snapshot), name: saved.name });
        } else props.workflowDesign.unload();
      }
      await refreshCommittedDirectory(root, generation, "projectDirectory.workflowRefreshFailed");
    },
  });
}

function startWorkflowDelete(node: TreeNodeDTO) {
  if (isReadOnly.value) return;
  if (node.source !== "local" || node.kind !== "workflow") return;
  const root = props.workspace.root;
  const protectedDraft = () => props.workflowDesign.hasWorkflowDraft(root, node.locator);
  if (protectedDraft()) return props.reportError(t("wf.manage.resolveDraft", { name: node.label }));
  const generation = scopeGeneration;
  openDialog({
    action: "delete",
    title: t("wf.deleteConfirm", { name: node.label }),
    run: async () => {
      if (props.workspace.root !== root || generation !== scopeGeneration) return;
      if (protectedDraft()) throw new Error(t("wf.manage.resolveDraft", { name: node.label }));
      // 已在对话框确认：放行回调恒真。
      await props.api.wfDelete({ ...node.locator });
      if (props.workspace.root !== root) return;
      if (props.tree.selected?.key === node.key) props.tree.selected = null;
      if (ownsWorkflow(root, node.locator) && !props.workflowDesign.dirty && !props.workflowDesign.saving) props.workflowDesign.unload();
      await refreshCommittedDirectory(root, generation, "projectDirectory.workflowRefreshFailed");
    },
  });
}

function ownsWorkflow(root: string, locator: WorkflowLocator): boolean {
  const current = props.workflowDesign.locator;
  return props.workflowDesign.root === root && !!current && current.workspaceId === locator.workspaceId
    && current.groupId === locator.groupId && current.projectId === locator.projectId && current.workflowId === locator.workflowId;
}

function locatorForNode(node: Extract<LocalTreeNodeDTO, { kind: "group" | "project" | "collection" | "folder" | "api" }>): NodeLocator {
  switch (node.kind) {
    case "group": return { kind: "group", locator: { ...node.locator } };
    case "project": return { kind: "project", locator: { ...node.locator } };
    case "collection": return { kind: "collection", locator: { ...node.locator } };
    case "folder": return { kind: "folder", locator: { ...node.locator, folderIds: [...node.locator.folderIds] } };
    case "api": return { kind: "api", locator: { ...node.locator, folderIds: [...node.locator.folderIds] } };
  }
}
</script>

<template>
  <aside ref="directory" class="side" :class="{ compact }" tabindex="-1" data-testid="side-tree" @keydown.ctrl.d="duplicateFocused">
    <div v-if="showCreateInHeader" class="directory-header">
      <div class="directory-heading">
        <span class="sider-title" data-testid="sider-title">{{ t("workbench.directory") }}</span>
        <div class="directory-actions">
          <ActionMenu v-if="tools" test-id="directory-sort" :label="ops.say('目录排序和多选','Sort and select')" :items="ops.sortItems"
            :hidden="hidden" @select="key=>key==='multiple' ? (ops.chosen=[],ops.multi=!ops.multi) : ops.changeSort(key)"><SortAscendingOutlined /></ActionMenu>
          <ActionMenu v-if="(onlineProject || createTarget) && createItems.length" :key="JSON.stringify([scopeKey, (onlineProject ?? createTarget)?.key])"
            test-id="directory-create" :label="t('workbench.createIn', { name: (onlineProject ?? createTarget)?.label })" :items="createItems"
            :hidden="hidden" @opened="openedImportTarget = importTargetKey" @select="selectDirectoryAction"><PlusOutlined /></ActionMenu>
          <ActionMenu v-if="activeProjectNode && !isReadOnly" :key="`project:${scopeKey}`"
            test-id="directory-project-more" :label="t('projectDirectory.projectActions', { name: activeProjectNode.label })"
            :items="projectManageItems" :hidden="hidden" @select="runNodeAction(activeProjectNode, $event)"><MoreOutlined /></ActionMenu>
        </div>
      </div>
      <slot name="search" />
    </div>
    <div v-if="ops.multi" class="directory-selection" data-testid="directory-selection">
      <span>{{ ops.say("已选","Selected") }} {{ ops.chosen.length }}</span>
      <ActionMenu v-if="ops.selection" test-id="directory-batch" :label="ops.say('批量操作','Batch actions')"
        :items="ops.actions(ops.selection.node)" @select="runNodeAction(ops.selection?.node ?? null, $event)" />
      <a-button type="link" size="small" @click="ops.clear">{{ ops.say("取消","Cancel") }}</a-button>
    </div>
    <div class="directory-tree">
      <EmptyState v-if="isEmpty || !rootNode" :text="emptyText" />
      <EmptyState v-else-if="filterNoMatch" :text="t('tree.noMatch')" />
      <EmptyState v-else-if="scoped && !treeData.length" :text="onlineProject ? t(onlineWritable ? 'onlineDirectory.empty' : 'onlineDirectory.emptyReadOnly') : t('projectDirectory.empty')" />
      <template v-else>
        <div v-if="!scoped" class="root-row">
          <span class="root-label" :title="rootNode.label">{{ rootNode.label }}</span>
          <a-button v-if="!showCreateInHeader && !isReadOnly" size="small" data-testid="new-group" @click="startCreateGroup">{{ t("tree.newGroup") }}</a-button>
        </div>
        <a-tree :key="scopeKey ?? rootNode.key" class="tree" :tree-data="treeData" :expanded-keys="effectiveExpandedKeys" :selected-keys="onlineProject ? [onlineSelectedKey ?? ''] : selectedKeys" :virtual="false" block-node @select="selectTreeNode" @expand="expandTreeNode">
          <template #title="{ dto }">
            <div class="node" :class="{ selected: onlineProject ? onlineSelectedKey === dto.key : selectedKeys.includes(dto.key) }"
              :data-directory-node="dto.key" :data-drop="ops.hint===dto.key?ops.zone:undefined"
              :draggable="ops.manual && ops.rows.has(dto.key) && !ops.rows.get(dto.key)?.fixed"
              @dragstart="ops.start($event,dto)" @dragover="ops.over($event,dto)" @dragend="ops.stop" @drop="ops.over($event,dto,true)" @keydown.esc="ops.stop"
              :data-testid="dto.kind === 'api' ? 'tree-api-row' : dto.kind === 'workflow' ? 'tree-workflow-row' : dto.kind === 'file' ? 'tree-file-row' : dto.kind === 'collection' || dto.kind === 'folder' ? 'tree-container-row' : undefined">
              <input v-if="ops.multi && ops.rows.has(dto.key)" type="checkbox" :checked="ops.chosen.includes(dto.key)" :disabled="!ops.eligible(ops.rows.get(dto.key)!)"
                :aria-label="dto.label" @click.stop @change="ops.toggle(dto.key)"/>
              <button v-if="dto.kind !== 'api' && dto.kind !== 'file' && dto.kind !== 'workflow'"
                type="button" class="toggle" data-testid="tree-group-toggle" :aria-expanded="effectiveExpandedKeys.includes(dto.key)"
                :title="t('workbench.toggleNode', { name: dto.label })" :aria-label="t('workbench.toggleNode', { name: dto.label })" @click.stop="toggle(dto)">
                {{ effectiveExpandedKeys.includes(dto.key) ? "▾" : "▸" }}
              </button>
              <button v-else-if="responsesFor(dto).length" type="button" class="toggle" data-testid="tree-response-toggle"
                :aria-expanded="expandedResponses.has(dto.key)" :aria-label="t('requestWorkbench.responseContract')+' · '+dto.label"
                @keydown.stop @click.stop="responseToggle(dto)">{{expandedResponses.has(dto.key)?'▾':'▸'}}</button>
              <span v-else class="toggle-spacer" aria-hidden="true"></span>
              <AppstoreOutlined v-if="dto.kind === 'collection'" class="kind-icon mod" />
              <FolderOutlined v-else-if="dto.kind === 'folder'" class="kind-icon" />
              <ProjectOutlined v-else-if="dto.kind === 'project'" class="kind-icon" />
              <a-tooltip :title="dto.label" :trigger="['focus']" placement="right">
                <button type="button" class="row-title"
                :data-testid="dto.kind === 'api' ? 'tree-api' : dto.kind === 'workflow' ? 'tree-workflow' : dto.kind === 'file' ? 'tree-file' : undefined"
                :data-node-id="dto.id" :data-status="dto.kind === 'workflow' ? dto.status : undefined" :title="dto.label"
                :aria-label="dto.kind === 'workflow' ? dto.label + ' · ' + t(`wf.status.${dto.status}`) : undefined"
                  @click.stop="selectNode(dto)" @keydown.enter.stop @keydown.space.stop>
                  <span v-if="dto.kind === 'api' && dto.method" class="method" :class="`m-${dto.method.toLowerCase()}`">{{ dto.method }}</span>
                  <span v-if="dto.kind === 'workflow'" class="wf-dot" :class="`wf-dot-${dto.status}`" :title="t(`wf.status.${dto.status}`)"></span>
                  <span :class="dto.kind === 'api' ? 'api-name' : 'label'" :title="dto.label">{{ dto.label }}</span>
                </button>
              </a-tooltip>
              <span v-if="dto.kind === 'collection' && dto.isDefault" class="default-marker"
                :title="t('projectDirectory.defaultHint')" data-testid="tree-default-collection">{{ t("projectDirectory.defaultLabel") }}</span>
              <span v-if="rowMenuItems(dto).length || (dto.source === 'local' && !isReadOnly)" class="action-rail" @click.stop @keydown.stop>
                <ActionMenu v-if="rowMenuItems(dto).length" class="icon-action more-trigger"
                  test-id="tree-more" :label="t('projectDirectory.rowActions', { name: dto.label })" :items="rowMenuItems(dto)"
                  :hidden="hidden"
                  @select="runNodeAction(dto, $event)">
                  <MoreOutlined />
                </ActionMenu>
                <template v-if="dto.source === 'local' && !compact && !(tools && dto.kind==='api') && dto.kind !== 'collection' && dto.kind !== 'folder' && dto.kind !== 'project'">
                  <button type="button" class="icon-action" data-testid="node-rename" :aria-label="t('tree.renameTooltip')" :title="t('tree.renameTooltip')" @click.stop="runNodeAction(dto, 'rename')"><EditOutlined /></button>
                  <button type="button" class="icon-action danger" data-testid="node-delete" :aria-label="t('tree.deleteTooltip')" :title="t('tree.deleteTooltip')" @click.stop="runNodeAction(dto, 'delete')"><DeleteOutlined /></button>
                </template>
              </span>
            </div>
            <div v-if="expandedResponses.has(dto.key) && responsesFor(dto).length" class="response-rows" @click.stop @keydown.stop>
              <button type="button" v-for="row in responsesFor(dto)" :key="row.key" data-testid="tree-response"
                :class="{active:row.key===activeResponse && (onlineProject ? onlineSelectedKey === dto.key : selectedKeys.includes(dto.key))}"
                :title="row.description" @click.stop="emit('response',dto,row.key)">
                <b>{{row.status||'—'}}</b><span>{{row.missing?t('workbenchPosition.unavailable'):row.description}}</span>
              </button>
            </div>
          </template>
        </a-tree>
      </template>
    </div>
    <ConfirmDialog
      :open="dialog.open"
      :danger="dialog.action === 'delete'" :confirm-text="t(dialog.action === 'delete' ? 'common.delete' : dialog.action === 'rename' ? 'common.save' : 'common.create')"
      :title="dialog.title"
      :input-placeholder="dialog.placeholder"
      :initial-value="dialog.initialValue"
      @confirm="onDialogConfirm"
      @cancel="closeDialog"
    >
      <!-- 任务 6：删除影响清单（命中时才渲染）——工作流名（状态）— 节点 label -->
      <template v-if="dialog.impact?.length">
        <p class="impact-warning" data-testid="impact-warning">{{ t("tree.impactWarning") }}</p>
        <ul class="impact-list" data-testid="impact-list">
          <li v-for="entry in dialog.impact" :key="`${entry.workflowId}:${entry.nodeId}`">
            {{ entry.workflowName }}（{{ t(`wf.status.${entry.status}`) }}）— {{ entry.nodeLabel ?? entry.nodeId }}
          </li>
        </ul>
      </template>
      <p v-if="dialog.projectDelete && projectDrafts" class="impact-warning">{{ t("projectDirectory.deleteProjectDrafts") }}</p>
    </ConfirmDialog>
    <a-modal v-if="ops.state" open :title="ops.state.mode === 'order' ? ops.say('调整顺序','Reorder') : ops.state.mode === 'copy' ? ops.say('复制','Duplicate') : ops.say('移动到','Move to')"
      :mask-closable="false" :keyboard="!directoryListOpen" :closable="!ops.busy" @cancel="ops.close">
      <div class="directory-form" @keydown.capture="rememberDropdownEscape" @keydown="finishDropdownEscape">
        <strong>{{ ops.state.entry.title }}{{ ops.state.items.length > 1 ? ' × ' + ops.state.items.length : '' }}</strong>
        <div v-if="ops.state.mode==='order'" class="directory-sort" data-testid="directory-arrange">
          <a-button v-for="button in ops.buttons" :key="button.label" :disabled="button.disabled || ops.busy" @click="ops.reorder(ops.state.entry,button.before,ops.state.stamp)">{{ button.label }}</a-button>
        </div>
        <template v-else>
          <template v-if="ops.state.mode==='copy'">
            <label v-if="ops.state.hasDraft">{{ ops.say('复制来源','Source') }}
              <a-select v-model:value="ops.version" data-testid="directory-copy-source" @dropdown-visible-change="directoryDropdown" :options="[{value:'draft',label:ops.say('当前草稿','Current draft')},{value:'saved',label:ops.say('已保存版本','Saved version')}]"/>
            </label>
            <div v-if="ops.copyInvalid" role="alert" data-testid="directory-copy-invalid">{{ ops.copyInvalid }}</div>
            <label v-if="ops.state.items.length===1">{{ ops.say('名称','Name') }}
              <a-input v-model:value="ops.name" data-testid="directory-name" :maxlength="256"/>
            </label>
            <label v-if="tools?.projects?.length">{{ ops.say('目标项目','Project') }}
              <a-select v-model:value="ops.targetProject" data-testid="directory-copy-project" @dropdown-visible-change="directoryDropdown" show-search option-filter-prop="label" :options="[{value:'',label:ops.say('当前项目','This project')},...tools.projects.map(p=>({value:p.id,label:p.label}))]" @change="ops.target=''"/>
            </label>
          </template>
          <label>{{ ops.say('目标位置','Destination') }}
            <a-select v-model:value="ops.target" @dropdown-visible-change="directoryDropdown" show-search option-filter-prop="label" :options="ops.destinations" data-testid="directory-destination"/>
          </label>
          <div v-if="ops.loading" role="status">{{ops.say("加载中…","Loading…")}}</div>
          <div v-else-if="ops.summary" class="directory-impact" data-testid="directory-impact">
            <div v-if="ops.summary.rows.length>1" class="directory-review">
              <div v-for="row in ops.summary.rows" :key="row.source" :title="row.source">{{ row.source }} → {{row.label}}</div>
            </div>
            <span v-if="ops.summary.rows.some(row=>row.clash)" role="alert">{{ ops.say("目标已有同名项，请更名或更换位置","Name already used at destination") }}</span>
            <span v-if="ops.state.mode === 'copy' && ops.summary.folders">{{ops.say("文件夹","Folders")}} {{ops.summary.folders}} · {{ops.say("包含空目录、目录设置和前后置操作","Includes empty folders, folder settings and pre- and post-operations")}}</span>
            <span v-if="ops.summary.folders||ops.summary.rows.length>1">{{ops.say("接口","Endpoints")}} {{ops.summary.apis}} · {{ops.state.mode === "copy" ? ops.say("携带用例","Cases included") : ops.say("用例","Cases")}} {{ops.summary.cases}}</span>
            <span v-if="ops.summary.changed.length">{{ops.say("继承变化","Inheritance changes")}} · {{ops.summary.changed.join(" · ")}}</span>
            <span v-if="ops.summary.dependencies.required.length">{{ops.say("新建依赖","Dependencies")}} · {{ops.summary.dependencies.required.join(" · ")}}</span>
            <span v-if="ops.summary.dependencies.caseInputs?.length" role="status">
              {{ ops.say("用例运行时提供，普通调试不会带入，请先检查目标项目变量", "Case inputs are absent from regular debug requests. Check the destination project variables") }}
              · {{ ops.summary.dependencies.caseInputs.join(", ") }}
            </span>
            <span v-if="ops.choices.some(choice => choice.kind === 'variable')">
              {{ ops.say("缺少可用变量时，取消复制，在目标项目的「环境 → 全局变量」中补齐并保存，再回来复制。", "For missing inputs, cancel, save the variables under Environments → Global variables in the destination project, then copy again.") }}
            </span>
            <label v-for="choice in ops.choices" :key="choice.key" class="directory-mapping">
              <span>{{ choice.kind === 'variable' ? ops.say('项目变量','Project variable') : ops.say('用例环境','Case environment') }} · {{ choice.source }}</span>
              <a-select v-if="choice.options.length" v-model:value="ops.mappingValues[choice.key]" @dropdown-visible-change="directoryDropdown"
                :aria-label="choice.source" :options="choice.options" show-search option-filter-prop="label" allow-clear
                :placeholder="ops.say('选择目标','Select destination')" data-testid="directory-mapping"/>
              <span v-else role="alert">{{ ops.say('目标项目没有可选项','No matching options in the destination') }}</span>
            </label>
            <span v-if="ops.collision" role="alert">{{ ops.say('每个来源需选择不同目标','Choose a distinct target for each source') }}</span>
            <span v-if="ops.unresolved.length" role="alert">{{ops.say("需先处理","Resolve first")}} · {{ops.unresolved.join(" · ")}}</span>
          </div>
          <a-checkbox v-if="ops.targetProject && ops.summary?.dependencies.required.length" v-model:checked="ops.includeDependencies">{{ops.say('复制引用的组件、模型和数据集','Copy referenced components, models and datasets')}}</a-checkbox>
          <a-checkbox v-if="ops.state.mode==='copy'" v-model:checked="ops.includeCases">{{ ops.say('包含测试用例','Include test cases') }}</a-checkbox>
        </template>
        <div v-if="ops.moveBlockers.length" role="alert" data-testid="directory-move-drafts">
          {{ ops.say("请先停止相关运行并保存或放弃修改", "Stop active requests and save or discard changes") }} · {{ ops.moveBlockers.join("、") }}
        </div>
        <div role="alert" v-if="ops.error && ops.error !== ops.copyInvalid">{{ ops.error }}</div>
      </div>
      <template #footer>
        <a-button data-testid="directory-close" :disabled="ops.busy" @click="ops.close">{{ ops.say('取消','Cancel') }}</a-button>
        <a-button v-if="ops.state.mode!=='order'" type="primary" data-testid="directory-submit" :loading="ops.busy" :disabled="ops.blocked || !ops.target || (ops.state.mode==='copy' && ops.state.items.length===1 && !ops.name.trim())" @click="ops.confirm">
          {{ ops.state.mode==='copy'?ops.say('复制','Duplicate'):ops.say('移动','Move') }}</a-button>
      </template>
    </a-modal>
    <div v-if="!ops.state && (ops.undo || ops.error || ops.copied)" class="directory-notice" role="status">
      {{ ops.error || (ops.copied ? ops.say('已复制到 ','Copied to ') + ops.copied : ops.say('顺序已更新','Order updated')) }}
      <a-button v-if="ops.undo" type="link" size="small" :disabled="ops.busy" @click="ops.submit(ops.undo.change,ops.undo.revision)">{{ ops.say('撤销','Undo') }}</a-button>
      <button type="button" :aria-label="ops.say('关闭','Close')" @click="ops.undo=undefined;ops.error='';ops.copied=''">×</button>
    </div>
  </aside>
</template>

<style scoped>
.side {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  font-size: var(--font-size-md);
  color: var(--text);
}

/* —— 头部：分组标签 + 动作 —— */
.directory-header { flex: none; padding: 8px 8px 4px; }
.directory-heading { display: flex; align-items: center; justify-content: space-between; gap: 4px; min-height: 32px; padding: 0 4px; }
.directory-actions { display: flex; align-items: center; gap: 2px; }
.sider-title {
  font-size: var(--font-size-xs);
  font-weight: 600;
  letter-spacing: .04em;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.directory-selection { display:flex; align-items:center; padding:2px 10px; gap:6px; }
.directory-selection span:first-child { margin-inline-end:auto; }
.directory-tree { flex: 1; min-height: 0; overflow: auto; padding: 2px 6px 12px; }

/* —— 根行（工作区名） —— */
.root-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 6px;
  margin-bottom: 2px;
  border-radius: var(--radius-sm);
}
.root-label {
  flex: 1;
  min-width: 0;
  font-size: var(--font-size-sm);
  font-weight: 600;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* —— antd 树容器去皮：只留行本身，层级用细竖线提示 —— */
.side :deep(.ant-tree) { background: transparent; color: var(--text); font-size: var(--font-size-md); }
.side :deep(.ant-tree-switcher) { display: none; }
.side :deep(.ant-tree-indent) {
  display: flex;
  flex: 0 0 auto;
  align-self: stretch;
  max-width: 96px;
  overflow: hidden;
}
.side :deep(.ant-tree-indent-unit) { width: 12px; align-self: stretch; position: relative; }
.side :deep(.ant-tree-indent-unit::before) {
  content: "";
  position: absolute;
  left: 5px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--divider);
}
.side :deep(.ant-tree-treenode) { padding: 0; margin-bottom: 1px; }
.side :deep(.ant-tree-node-content-wrapper) { flex: 1; min-width: 0; padding: 0; border-radius: var(--radius-sm); }
.side :deep(.ant-tree-node-content-wrapper:hover),
.side :deep(.ant-tree-node-content-wrapper.ant-tree-node-selected) { background: transparent; }
.side :deep(.ant-tree-block-node) { width: 100%; }
.side.compact :deep(.ant-tree-indent) { max-width: 72px; }
.side.compact :deep(.ant-tree-indent-unit) { width: 10px; }
.side.compact :deep(.ant-tree-indent-unit::before) { left: 4px; }

/* —— 行 —— */
.node {
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  height: 30px;
  min-width: 0;
  padding: 0 4px;
  box-sizing: border-box;
  border-radius: var(--radius-sm);
  transition: background-color var(--dur-fast) var(--ease-std);
}
.node:hover, .node:focus-within { background: var(--hover); }
.response-rows{margin:1px 0 4px 12px;border-inline-start:1px solid var(--divider);padding-inline-start:5px}
.response-rows button{background:transparent;border:0;color:var(--text-muted);display:flex;gap:7px;align-items:center;text-align:start;border-radius:5px;padding:3px 6px;line-height:21px;width:100%;cursor:pointer;font:inherit}
.response-rows button.active,.response-rows button:hover{background:var(--workbench-directory-selected);color:var(--accent)}
.response-rows span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.response-rows b{font:600 11px var(--font-mono)}
.node.selected { background: var(--workbench-directory-selected); }
.node.selected::before {
  content: "";
  position: absolute;
  left: 0;
  top: 6px;
  bottom: 6px;
  width: 3px;
  border-radius: 0 2px 2px 0;
  background: var(--accent);
}

.toggle, .row-title, .icon-action {
  border: 0;
  background: none;
  color: inherit;
  cursor: pointer;
  font: inherit;
  padding: 0;
}

/* 折叠钮：字形保留给测试与读屏，视觉用 CSS 画的箭头并带旋转过渡 */
.toggle, .toggle-spacer {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex: 0 0 18px;
  border-radius: var(--radius-xs);
}
.toggle {
  position: relative;
  font-size: 0;
  color: var(--text-subtle);
  transition: color var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std);
}
.toggle::after {
  content: "";
  width: 6px;
  height: 6px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: translate(-1px, -1px) rotate(-45deg);
  transition: transform var(--dur-fast) var(--ease-std);
}
.toggle[aria-expanded="true"]::after { transform: translate(-1px, 1px) rotate(45deg); }
.toggle:hover { color: var(--text); background: var(--active); }

.row-title {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  flex: 1 1 auto;
  min-width: 0;
  text-align: start;
  border-radius: var(--radius-xs);
  color: var(--text);
}
.row-title:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.node.selected .row-title { color: var(--accent); }
.label, .api-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.kind-icon { flex: none; font-size: 13px; color: var(--text-subtle); }
.kind-icon.mod { color: var(--accent); }
.default-marker {
  flex: none;
  border-radius: var(--radius-full);
  padding: 1px 6px;
  border: 1px solid var(--border);
  background: var(--subtle);
  color: var(--text-muted);
  font-size: 10px;
  line-height: 1.4;
  white-space: nowrap;
}

/* —— 行内动作：悬停/聚焦才出现 —— */
.action-rail { display: flex; flex: none; align-items: center; gap: 1px; }
.action-rail > .icon-action, .action-rail :deep(.menu-trigger.icon-action) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 24px;
  width: 24px;
  min-width: 0;
  height: 24px;
  min-height: 0;
  color: var(--text-muted);
  border-radius: var(--radius-xs);
  font-size: 13px;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dur-fast) var(--ease-std), background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.node.selected .icon-action,
.node:hover .icon-action,
.node:focus-within .icon-action,
.icon-action[aria-expanded="true"],
.node :deep(.menu-trigger.more-trigger) { opacity: 1; pointer-events: auto; }
.icon-action:hover, .icon-action:focus-visible { background: var(--active); color: var(--text); }
.icon-action.danger { color: var(--fail); }
.icon-action.danger:hover, .icon-action.danger:focus-visible { background: var(--fail-weak); color: var(--fail); }
@media (hover: none) { .icon-action { opacity: 1; pointer-events: auto; } }
@media (forced-colors: active) { .node.selected { outline: 1px solid Highlight; outline-offset: -1px; } }

/* —— 方法徽标：等宽 + 固定最小宽度，接口名成一列 —— */
.method {
  flex: 0 0 auto;
  min-width: 34px;
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: .02em;
  color: var(--text-muted);
}
.method.m-get { color: var(--workbench-method-get); }
.method.m-post { color: var(--workbench-method-post); }
.method.m-put { color: var(--workbench-method-put); }
.method.m-patch { color: var(--workbench-method-patch); }
.method.m-delete { color: var(--workbench-method-delete); }
.method.m-head,
.method.m-options { color: var(--text-muted); }

/* —— 工作流状态色点：draft 灰 / published 蓝 / enabled 绿 —— */
.wf-dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}
.wf-dot-draft { background: var(--text-subtle); }
.wf-dot-published { background: var(--info); }
.wf-dot-enabled { background: var(--pass); }

/* —— 删除影响清单（ConfirmDialog 默认插槽内容，随 SideTree 作用域编译） —— */
.impact-warning {
  margin: 0 0 6px;
  padding: 8px 10px;
  border: 1px solid var(--fail-border);
  border-radius: var(--radius-sm);
  background: var(--fail-weak);
  color: var(--fail);
  font-size: var(--font-size-sm);
  line-height: 1.5;
}
.impact-list {
  margin: 0;
  padding: 8px 12px 8px 28px;
  max-height: 180px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--subtle);
  color: var(--text-secondary);
  font-size: var(--font-size-sm);
  line-height: 1.7;
}
.node[data-drop="inside"] { background:var(--primary-soft,#deeaff);outline:1px solid var(--primary,#3456ef) }
.node[data-drop="before"] {box-shadow: inset 0 2px #3456ef}
.node[data-drop="after"] {box-shadow: inset 0 -2px #3456ef}
.directory-impact {display:grid;gap:6px;color:var(--text-secondary,#506484)}
.directory-review{max-height:130px;overflow:auto}
.directory-mapping { display:grid; gap:4px; min-width:0; margin-top:6px }
.directory-form,.directory-form > label:not(.ant-checkbox-wrapper) {display:grid;gap:10px;min-width:0;overflow-wrap:anywhere}
.directory-form > label:not(.ant-checkbox-wrapper) {gap:4px}
.directory-form > .ant-checkbox-wrapper {display:flex;align-items:center;margin-inline-start:0}
.directory-form [role=alert]{color:var(--danger,#be2525)}
.directory-sort,.directory-notice{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.directory-notice{padding:8px;overflow-wrap:anywhere;max-height:9em;overflow:auto}
.directory-notice button:last-child{margin-inline-start:auto;background:transparent;border:none;cursor:pointer}
</style>
