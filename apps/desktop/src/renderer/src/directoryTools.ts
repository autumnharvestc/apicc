import { directoryModuleLabel, distinguishDestinations } from "./directoryLabels.js";
import { directoryPreview, places, type DirectoryView } from "./directoryPreview.js";
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";
import { useProjectRefreshHelp } from "./projectRefreshHelp.js";
import { useI18n } from "vue-i18n";
import type { ApiAsset } from "@apitern/core";
import type { TreeNodeDTO } from "../../shared/tree-dto.js";
import type { DirectoryChange, DirectoryReceipt } from "../../shared/directoryChange.js";

export type DirectoryEntry = {
  key: string;
  id: string;
  path: string;
  parent: string;
  type: DirectoryChange["type"];
  label: string;
  title: string;
  fixed: boolean;
  node: TreeNodeDTO;
};
export type DirectoryBridge = {
  id: string;
  scope: string;
  revision: string;
  moveBlockers?: (type: string, ids: string[], parents?: string[], target?: string) => string[];
  reconcileDeletion?: () => Promise<void>;
  inspect: (project?: string) => Promise<DirectoryView>;
  apply: (
    change: DirectoryChange,
    stamp: string,
    project?: string,
    destination?: DirectoryView,
  ) => Promise<DirectoryReceipt>;
  seed: (
    source: DirectoryEntry,
    name: string,
    draft: ApiAsset | undefined,
    withCases: boolean,
    target: string,
  ) => Promise<void>;
  /** undefined means clean. null means an incomplete draft that cannot be copied. */
  draft: (node: TreeNodeDTO) => ApiAsset | null | undefined;
  projects?: { id: string; label: string; locations?: { value: string; label: string }[] }[];
};
type Mode = "order" | "copy" | "move";
type Sort = "manual" | "asc" | "desc";
type Entry = DirectoryEntry;
export function directoryEntries(root: TreeNodeDTO | null | undefined, id: string, markDefault?: (name: string) => string) {
  const modules = (root?.children ?? []).flatMap(n => n.kind === 'collection' ? [n.label] : []);
  const result: Entry[] = [];
  function walk(node: TreeNodeDTO, parent: string, prefix: string) {
    if (node.kind !== "collection" && node.kind !== "folder" && node.kind !== "api") return;
    const key = node.source === "local" ? node.id : node.id.split("/").at(node.kind === "api" ? -2 : -1)!;
    const path = node.kind === "collection" ? key : parent + "/" + key;
    const title = node.kind === "collection"
      ? directoryModuleLabel(node.label, !!node.isDefault, modules, markDefault)
      : prefix + " / " + node.label;
    result.push({
      key: node.key,
      id: key,
      type: node.kind,
      path,
      parent,
      label: node.label,
      title,
      node,
      fixed: node.kind === "collection" && !!node.isDefault,
    });
    for (const child of node.children ?? []) walk(child, path, title);
  }
  for (const child of root?.children ?? []) walk(child, id, "");
  return result;
}
export function useDirectoryTools(
  props: { tools?: DirectoryBridge; filter?: string; hidden?: boolean },
  root: () => TreeNodeDTO | null | undefined,
  writable: () => boolean,
) {
  const refreshHelp = useProjectRefreshHelp();
  const { locale, t } = useI18n(),
    markDefault = (name: string) => t("projectDirectory.defaultTarget", { name }),
    say = (zh: string, en: string) => (locale.value === "zh-CN" ? zh : en);
  const sort = ref<Sort>("manual"),
    busy = ref(false),
    error = ref(""),
    name = ref(""),
    target = ref(""),
    includeCases = ref(false);
  const entries = computed(() => directoryEntries(root(), props.tools?.id ?? "", markDefault));
  const rows = computed(() => new Map(entries.value.map((e) => [e.key, e])));
  const chosen = ref<string[]>([]),
    multi = ref(false);
  const state = shallowRef<{
    entry: Entry;
    mode: Mode;
    items: Entry[];
    stamp: string;
    hasDraft: boolean;
    before?: string | null;
  }>();
  const includeDependencies = ref(false),
    targetProject = ref(""),
    version = ref<"saved" | "draft">("saved");
  const copied = ref("");
  const undo = shallowRef<{ change: DirectoryChange; revision: string }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  onScopeDispose(() => clearTimeout(timer));
  const drag = shallowRef<Entry>(),
    hint = ref(""),
    zone = ref("");
  function stop() {
    drag.value = undefined;
    hint.value = "";
    zone.value = "";
  }
  function close() {
    if (!busy.value) {
      state.value = undefined;
      error.value = "";
      stop();
    }
  }
  function clear() {
    chosen.value = [];
    multi.value = false;
    stop();
  }
  function preference() {
    return "apicc.directory.sort." + props.tools?.scope;
  }
  function changeSort(key: string) {
    if (key === "asc" || key === "desc" || key === "manual") {
      sort.value = key;
      clear();
      try {
        localStorage.setItem(preference(), key);
      } catch {
        /* session only */
      }
    }
  }
  watch(
    () => props.tools?.scope,
    () => {
      clear();
      state.value = undefined;
      undo.value = undefined;
      copied.value = "";
      error.value = "";
      sort.value = "manual";
      try {
        const value = localStorage.getItem(preference());
        if (value === "asc" || value === "desc") sort.value = value;
      } catch {
        /* session only */
      }
    },
    { immediate: true },
  );
  watch(() => [props.filter, props.hidden], stop);
  const sortItems = computed(() => [
    { key: "manual", label: say("自定义顺序", "Custom order"), checked: sort.value === "manual" },
    { key: "asc", label: say("名称升序", "Name ascending"), checked: sort.value === "asc", testId: "directory-asc" },
    { key: "desc", label: say("名称降序", "Name descending"), checked: sort.value === "desc", testId: "directory-desc" },
    ...(writable()
      ? [
          {
            key: "multiple",
            label: multi.value ? say("结束多选", "End selection") : say("多选", "Select multiple"),
            divider: true,
          },
        ]
      : []),
  ]);
  function compare(a: TreeNodeDTO, b: TreeNodeDTO) {
    const weight = (n: TreeNodeDTO) => (n.kind === "collection" && n.isDefault ? 2 : n.kind === "api" ? 1 : 0);
    return (
      weight(a) - weight(b) ||
      a.label.localeCompare(b.label, locale.value, { numeric: true, sensitivity: "base" }) * (sort.value === "asc" ? 1 : -1)
    );
  }
  const manual = computed(
    () => !!props.tools && writable() && !busy.value && !props.filter?.trim() && sort.value === "manual",
  );
  const siblings = (e: Entry) => entries.value.filter((row) => row.type === e.type && row.parent === e.parent && !row.fixed);
  function selected(e: Entry) {
    return multi.value && chosen.value.includes(e.key)
      ? entries.value.filter((item) => chosen.value.includes(item.key) && item.type === e.type)
      : [e];
  }
  function eligible(e: Entry) {
    const first = rows.value.get(chosen.value[0] ?? "");
    return (
      !e.fixed &&
      (!first || first.type === e.type) &&
      !chosen.value.some((key) => {
        const parent = rows.value.get(key);
        return parent?.type === "folder" && e.path.startsWith(parent.path + "/");
      })
    );
  }
  function toggle(key: string) {
    const item = rows.value.get(key);
    if (!item || !eligible(item)) return;
    if (chosen.value.includes(key)) {
      chosen.value = chosen.value.filter((k) => k !== key);
      return;
    }
    chosen.value = [...chosen.value.filter((k) => !rows.value.get(k)?.path.startsWith(item.path + "/")), key];
  }
  const selection = computed(() => rows.value.get(chosen.value[0] ?? ""));
  function actions(node: TreeNodeDTO) {
    const e = rows.value.get(node.key);
    if (!props.tools || !e || !writable() || e.fixed) return [];
    const count = selected(e).length;
    const suffix = count > 1 ? " (" + count + ")" : "";
    return [
      ...(e.type !== "collection"
        ? [
            ...(count === 1 && e.type === "api"
              ? [{ key: "copy", label: say("复制", "Duplicate"), testId: "directory-copy" }]
              : []),
            { key: "copyTo", label: say("复制到…", "Copy to…") + suffix, testId: "directory-copy-to" },
            { key: "move", label: say("移动到…", "Move to…") + suffix, testId: "directory-move" },
          ]
        : []),
      {
        key: "order",
        label: say("调整顺序", "Reorder") + suffix,
        testId: "directory-order",
        disabled: !manual.value || selected(e).some((row) => row.parent !== e.parent),
      },
    ];
  }
  const loading = ref(false),
    sourceView = shallowRef<DirectoryView>(),
    targetView = shallowRef<DirectoryView>();
  watch([state, targetProject], async ([current, project], _, invalidate) => {
    let active = true;
    invalidate(() => {
      active = false;
    });
    sourceView.value = undefined;
    targetView.value = undefined;
    loading.value = false;
    const bridge = props.tools;
    if (!bridge || !current || current.mode === "order") return;
    loading.value = true;
    error.value = "";
    try {
      const [source, foreign] = await Promise.all([bridge.inspect(), project ? bridge.inspect(project) : undefined]);
      if (!active) return;
      if (source.revision !== current.stamp) throw Error("directory-target-changed");
      sourceView.value = source;
      targetView.value = foreign ?? source;
    } catch (reason) {
      if (active) error.value = describe(reason);
    } finally {
      if (active) loading.value = false;
    }
  });
  const copyDraft = computed(() => state.value?.hasDraft && version.value === "draft"
    ? props.tools?.draft(state.value.entry.node) : undefined);
  const copyInvalid = computed(() => state.value?.hasDraft && version.value === "draft" && !copyDraft.value
    ? describe("directory-incomplete") : "");
  watch(version, () => { error.value = ""; });
  const summary = computed(() => {
    if (copyInvalid.value || !state.value || !sourceView.value || !targetView.value) return;
    try {
      return directoryPreview(
        sourceView.value.project,
        targetView.value.project,
        state.value.items,
        target.value,
        copyDraft.value ?? undefined,
        state.value.mode === "copy",
        includeCases.value,
        name.value.trim(),
        say,
      );
    } catch {
      return;
    }
  });
  const mappingValues = ref<Record<string,string>>({});
  watch([state, targetProject, target, version, includeCases], () => {
    mappingValues.value = {};
    includeDependencies.value = false;
  }, { flush: "sync" });
  const choices = computed(() => {
    const project = targetView.value?.project;
    if (!targetProject.value || !project) return [];
    return (summary.value?.dependencies.choices ?? []).map(row => ({
      ...row, options: row.options.filter(opt => !row.fixed || opt.value === row.source),
    }));
  });
  const mappings = computed(() => choices.value.map(({ key, source, kind }) => ({
    source, kind, target: mappingValues.value[key] ?? "",
  })));
  const unresolved = computed(() => (summary.value?.dependencies.blocked ?? [])
    .filter(code => !choices.value.some(choice => choice.key === code))
    .map(code => code === "credential" ? say("需重新配置认证", "Credential required")
      : code === "file" ? say("引用了项目文件", "Project file reference") : code.startsWith("shadow · ") ? say("变量作用域冲突","Variable scope conflict") + code.slice(6) : code)
    .concat(choices.value.filter(({ key, options }) => mappingValues.value[key] &&
      !options.some(option => option.value === mappingValues.value[key]))
      .map(({ source }) => say("目标映射不可用，请重新选择", "Choose another destination") + " · " + source)));
  const collision = computed(() => mappings.value.some((row, i, all) => row.target &&
    all.some((item, j) => i !== j && item.kind === row.kind && item.target === row.target)));
  const moveBlockers = computed(() => state.value?.mode === "move"
    ? props.tools?.moveBlockers?.(state.value.entry.type, state.value.items.map(x => x.id),
      state.value.items.map(x => x.parent), target.value) ?? [] : []);
  const blocked = computed(
    () =>
      moveBlockers.value.length > 0 ||
      loading.value ||
      !summary.value ||
      summary.value.rows.some((row) => row.clash) ||
      unresolved.value.length > 0 || collision.value || mappings.value.some(row => !row.target) ||
      (!!summary.value.dependencies.required.length && !includeDependencies.value),
  );
  const destinations = computed(() => {
    const active = state.value;
    if (!active) return [];
    const project = props.tools?.projects?.find((item) => item.id === targetProject.value);
    if (project) return targetView.value ? places(targetView.value.project, markDefault) : [];
    return distinguishDestinations(entries.value
      .filter(
        (e) =>
          e.type !== "api" &&
          !active.items.some((child) => child.type === "folder" && (e.path + "/").startsWith(child.path + "/")),
      )
      .map((e) => ({
        value: e.path,
        label: e.title,
        disabled: active.mode === "move" && active.items.some((item) => e.path === item.parent),
      })), item => item.value);
  });
  function open(node: TreeNodeDTO, mode: Mode, destination?: string, before?: string | null, options = false) {
    const e = rows.value.get(node.key);
    if (!e || busy.value || !props.tools || !writable() || e.fixed || (mode === "order" && !manual.value)) return;
    const items = selected(e);
    if (mode === "order" && items.some((item) => item.parent !== e.parent)) return;
    const hasDraft = mode === "copy" && items.length === 1 && e.type === "api" && props.tools.draft(node) !== undefined;
    copied.value = "";
    state.value = { entry: e, mode, items, hasDraft, stamp: props.tools.revision, before };
    error.value = "";
    version.value = hasDraft ? "draft" : "saved";
    includeCases.value = false;
    includeDependencies.value = false;
    targetProject.value = "";
    target.value = destination ?? (mode === "copy" ? e.parent : "");
    const suffix = say(" - 副本", " - Copy"),
      base = e.label + suffix;
    name.value = base;
    const names = new Set(siblings(e).map((x) => x.label));
    for (let n = 2; names.has(name.value); n++) name.value = base + " " + n;
    if (!options && !hasDraft && mode === "copy" && items.length === 1 && e.type === "api") void seed();
  }
  function describe(reason: unknown) {
    const code = String(reason);
    if (/version_conflict|workspace revision conflict|revision_conflict/i.test(code))
      return say("项目已变化。", "Project changed. ") + refreshHelp(root()?.source === "online");
    if (code.includes("directory-name-conflict"))
      return say("目标已有同名项，请更名或更换位置", "A name already exists at the destination");
    if (code.includes("directory-sync-bound"))
      return say("来源受规范同步管理，无法安全移动", "This source is managed by specification sync");
    if (code.includes("directory-dependency"))
      return say("目标缺少可用依赖，请核对组件、凭据和数据集", "Check the destination components, credentials and datasets");
    if (code.includes("directory-local-plan"))
      return say("本地压测计划仍引用原模块，请先调整计划", "Update the local load plan before moving this target");
    if (code.includes("directory-incomplete"))
      return say("请检查草稿中无效的设计或用例 JSON、缺失的字段，或改用已保存版本",
        "Check the draft for invalid design or case JSON and missing fields, or use the saved version");
    if (code.includes("directory-draft"))
      return say("请先保存或关闭受影响的草稿", "Save or close the affected drafts first");
    return say(
      "目录已变化或写入失败，请检查权限和当前位置",
      "Directory changed or write failed. Check access and destination",
    );
  }
  async function submit(change: DirectoryChange, stamp: string, restore?: DirectoryChange, project?: string) {
    const bridge = props.tools;
    if (!bridge || !writable() || busy.value) return;
    const scope = bridge.scope;
    busy.value = true;
    error.value = "";
    try {
      if (bridge.revision !== stamp) throw Error("directory-target-changed");
      const receiptLabel = project && change.kind === "copy"
        ? [bridge.projects?.find(p => p.id === project)?.label, destinations.value.find(p => p.value === change.target)?.label].filter(Boolean).join(" / ")
        : "";
      await bridge.apply(change, stamp, project, targetView.value);
      if (props.tools?.scope !== scope) return;
      state.value = undefined;
      clear();
      undo.value = undefined;
      clearTimeout(timer);
      copied.value = receiptLabel;
      if (receiptLabel) timer = setTimeout(() => { copied.value = ""; }, 8000);
      if (restore) {
        undo.value = { change: restore, revision: props.tools.revision };
        timer = setTimeout(() => {
          undo.value = undefined;
        }, 8000);
      }
    } catch (reason) {
      if (props.tools?.scope === scope) error.value = describe(reason);
    } finally {
      busy.value = false;
    }
  }
  async function seed() {
    const current = state.value,
      bridge = props.tools;
    if (!current || !bridge || busy.value || !writable() || copyInvalid.value) return;
    busy.value = true;
    try {
      if (current.stamp !== bridge.revision) throw Error("directory-target-changed");
      await bridge.seed(
        current.entry,
        name.value.trim(),
        copyDraft.value ?? undefined,
        includeCases.value,
        target.value,
      );
      if (bridge.scope === props.tools?.scope) {
        state.value = undefined;
        clear();
      }
    } catch (reason) {
      if (bridge.scope === props.tools?.scope) error.value = describe(reason);
    } finally {
      busy.value = false;
    }
  }
  function confirm() {
    const current = state.value;
    if (blocked.value || !current || !target.value || current.entry.type === "collection") return;
    const { entry: e, mode, items, stamp } = current;
    if (mode === "copy" && items.length === 1 && e.type === "api" && !targetProject.value) return seed();
    const base = {
      type: current.entry.type,
      parent: e.parent,
      ids: items.map((x) => x.id),
      ...(items.some((x) => x.parent !== e.parent) ? { parents: items.map((x) => x.parent) } : {}),
      target: target.value,
    };
    if (mode === "copy")
      return submit(
        {
          ...base,
          kind: "copy",
          includeCases: includeCases.value,
          includeDependencies: includeDependencies.value,
          ...(mappings.value.length ? { mappings: mappings.value } : {}),
          suffix: locale.value === "zh-CN" ? " - 副本" : " - Copy",
          ...(items.length === 1 ? { name: name.value.trim() } : {}),
          ...(copyDraft.value ? { draft: copyDraft.value } : {}),
        },
        stamp,
        undefined,
        targetProject.value,
      );
    return submit({ ...base, kind: "move", before: current.before }, stamp);
  }
  function reorder(e: Entry, before: string | null, stamp: string) {
    if (!manual.value || selected(e).some((item) => item.parent !== e.parent)) return;
    const list = siblings(e).map((x) => x.id),
      ids = selected(e).map((x) => x.id);
    if (before && ids.includes(before)) return;
    const change = { kind: "order" as const, type: e.type, parent: e.parent, ids, before };
    return submit(change, stamp, { ...change, ids: list, before: null });
  }
  const buttons = computed(() => {
    const current = state.value;
    if (!current) return [];
    const list = siblings(current.entry),
      sel = new Set(current.items.map((x) => x.key));
    const first = list.findIndex((x) => sel.has(x.key)),
      last = list.length - 1 - [...list].reverse().findIndex((x) => sel.has(x.key));
    const prev = list[first - 1],
      next = list[last + 1];
    return [
      { label: say("移到顶部", "Move to top"), disabled: !prev, before: list[0]?.id ?? null },
      { label: say("上移", "Move up"), disabled: !prev, before: prev?.id ?? null },
      { label: say("下移", "Move down"), disabled: !next, before: list[last + 2]?.id ?? null },
      { label: say("移到底部", "Move to bottom"), disabled: !next, before: null },
    ];
  });
  function start(event: DragEvent, node: TreeNodeDTO) {
    const row = rows.value.get(node.key);
    if (!manual.value || !row || row.fixed) {
      event.preventDefault();
      return;
    }
    drag.value = row;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-apicc-directory", "move");
    }
  }
  function over(event: DragEvent, node: TreeNodeDTO, drop = false) {
    const from = drag.value,
      to = rows.value.get(node.key);
    hint.value = "";
    zone.value = "";
    if (
      !from ||
      !to ||
      !manual.value ||
      selected(from).some((e) => e.key === to.key || (e.type === "folder" && (to.path + "/").startsWith(e.path + "/")))
    )
      return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect(),
      ratio = (event.clientY - rect.top) / rect.height;
    const inside =
      from.type !== "collection" && to.type !== "api" && (from.type !== to.type || (ratio > 0.25 && ratio < 0.75));
    if ((!inside && (from.type !== to.type || to.fixed)) || (inside && to.path === from.parent)) return;
    event.preventDefault();
    hint.value = node.key;
    zone.value = inside ? "inside" : ratio > 0.5 ? "after" : "before";
    if (!drop) return;
    const list = siblings(to);
    const before = inside ? undefined : zone.value === "before" ? to.id : (list[list.indexOf(to) + 1]?.id ?? null);
    const dest = inside ? to.path : to.parent;
    stop();
    if (selected(from).some((item) => item.parent !== from.parent) && selected(from).some((item) => item.parent === dest))
      return;
    if (dest === from.parent) void reorder(from, before ?? null, props.tools!.revision);
    else open(from.node, "move", dest, before);
  }
  return {
    say,
    selection,
    clear,
    sort,
    sortItems,
    changeSort,
    compare,
    actions,
    open,
    state,
    close,
    selected,
    eligible,
    toggle,
    multi,
    chosen,
    rows,
    manual,
    busy,
    error,
    name,
    target,
    targetProject,
    version,
    includeCases,
    includeDependencies,
    choices, mappingValues, collision, unresolved,
    destinations,
    summary,
    copyInvalid,
    moveBlockers,
    loading,
    blocked,
    confirm,
    submit,
    reorder,
    undo,
    copied,
    buttons,
    start,
    stop,
    over,
    hint,
    zone,
  };
}
