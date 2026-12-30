import { computed, nextTick, provide, reactive, ref, shallowRef, watch, type ComputedRef, type InjectionKey } from "vue";
import { useI18n } from "vue-i18n";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import { sanitizeNodeName } from "@apitern/core/node-name";
import type { ApiRequest, ContainerPreviewRow, ContractProject } from "@apitern/core/schema";
import { readContainerValue, ContainerValueSchema, validModuleUrl, type ContainerValue } from "../../../shared/containerSettings.js";
import { duplicateVariables, recordToRows, variablePayload, type VarRow } from "./environmentDrafts.js";
import type { WorkbenchPosition } from "./workbenchPosition.js";
import type { Place } from "./navigation.js";

export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export function authSelection(request: ApiRequest, inheritable: boolean) {
  if (request.auth.kind === "none" && inheritable && !request.disableInheritedAuth) return "inherit";
  return request.auth.kind === "componentRef" ? "component:" + request.auth.componentId : request.auth.kind;
}
export function commonOverrides(request: ApiRequest) {
  const { disableInheritedAuth, ignorePathPrefix, appendQueryKeys, requestSettings } = request;
  return plain({ disableInheritedAuth, ignorePathPrefix, appendQueryKeys, requestSettings });
}
export type SettingsSnapshot = { project: ContractProject; revision: string };
type Context = {
  owner: string; revision: string; writable: boolean; environmentId?: string;
  read: () => Promise<SettingsSnapshot>;
  write: (path: string, value: ContainerValue, current: SettingsSnapshot) => Promise<void>;
  environment: (id: string, header?: NonNullable<WorkbenchPosition["environmentHeader"]>) => void;
};
export const sections = ["info", "urls", "variables", "parameters", "auth", "pre", "post", "request"] as const;
export type Section = typeof sections[number];
export function sectionFor(kind: ContainerPreviewRow["kind"]): Section {
  switch (kind) {
    case "query": case "headers": return "parameters";
    case "requestSettings": return "request";
    case "preOperations": return "pre";
    case "postOperations": return "post";
    case "baseUrl": return "urls";
    case "auth": return "auth";
    default: return "info";
  }
}
export type SettingsTab = {
  owner: string; path: string; section: Section; label: string; field?: string;
  value: ContainerValue; rows: VarRow[];
  initial: string; baseline: string; saving: boolean; error: string; conflict: boolean; saved: boolean;
};
function state(tab: Pick<SettingsTab, "value" | "rows">) { return JSON.stringify([tab.value, tab.rows]); }
export function dirty(tab: SettingsTab) { return tab.initial !== state(tab); }
export function settingsValue(tab: SettingsTab): ContainerValue {
  const value = plain(tab.value);
  if (value.variables) value.variables = variablePayload(tab.rows);
  if (value.baseUrls) {
    const original = (JSON.parse(tab.initial)[0] as ContainerValue).baseUrls;
    for (const [id, url] of Object.entries(value.baseUrls)) {
      if (url === original?.[id]) continue;
      if (!url.trim()) delete value.baseUrls[id];
      else value.baseUrls[id] = url.trim();
    }
  }
  for (const key of ["headers", "query"] as const) if (!value.settings[key]?.length) delete value.settings[key];
  if (!Object.keys(value.settings.requestSettings ?? {}).length) delete value.settings.requestSettings;
  return value;
}
function baseline(project: ContractProject, path: string, value: ContainerValue) {
  return JSON.stringify([project.id, path, value, value.baseUrls && project.environments.map(env => [env.id, env.name, env.extends])]);
}
function reset(tab: SettingsTab, project: ContractProject, value: ContainerValue) {
  tab.value = plain(value);
  tab.rows = recordToRows(value.variables ?? {});
  tab.label = value.name;
  tab.baseline = baseline(project, tab.path, value);
  tab.initial = state(tab);
  tab.conflict = tab.saved = false;
  tab.error = "";
}
export function createContainerTabs() {
  const tabs = reactive(new Map<string, SettingsTab>());
  const list = (owner?: string) => [...tabs.values()].filter(tab => tab.owner === owner);
  return {
    tabs, list, dirty: (owner?: string) => list(owner).some(dirty),
    saving: (owner?: string) => list(owner).some(tab => tab.saving),
    clear(owner?: string) { for (const [id, tab] of tabs) if (tab.owner === owner) tabs.delete(id); },
  };
}
const tabId = (owner: string, path: string) => JSON.stringify([owner, path]);
export const settingsKey: InjectionKey<ReturnType<typeof useContainerSettings>> = Symbol("containerSettings");

export function useContainerSettings(store: ReturnType<typeof createContainerTabs>, position: ComputedRef<WorkbenchPosition>,
  context: ComputedRef<Context | null>, unavailable: () => void) {
  const { locale } = useI18n();
  const say = (cn: string, en: string) => locale.value === "zh-CN" ? cn : en;
  const owner = computed(() => context.value?.owner);
  const list = computed(() => store.list(owner.value));
  const active = computed(() => list.value.find(item => item.path === position.value.containerPath));
  const snapshot = shallowRef<SettingsSnapshot>();
  const loading = ref(false), failed = ref(false);
  const origin = new WeakMap<SettingsTab, HTMLElement>();
  const pendingClose = shallowRef<{ tab: SettingsTab; version: string; trigger: Element | null }>();
  const kindLabel = (tab: SettingsTab) => tab.path.includes("/") ? say("文件夹设置", "Folder settings") : say("模块设置", "Module settings");
  const title = (tab: SettingsTab) => tab.label + " · " + kindLabel(tab);
  const place = (tab: SettingsTab): Place => ({ view: "api", pane: "container", id: tab.path, title: title(tab), settingsSection: tab.section });
  const writable = computed(() => !!context.value?.writable);
  const environmentId = computed(() => context.value?.environmentId);
  const project = computed(() => snapshot.value?.project);
  let epoch = 0;
  function accept(current: SettingsSnapshot) {
    snapshot.value = current;
    for (const tab of list.value) {
      if (tab.saving) continue;
      try {
        const value = readContainerValue(current.project, tab.path);
        const changed = baseline(current.project, tab.path, value) !== tab.baseline;
        if (changed && !dirty(tab)) reset(tab, current.project, value);
        else tab.conflict = changed;
      } catch { tab.conflict = true; }
    }
  }
  async function reload() {
    const ctx = context.value;
    if (!ctx) return;
    const ticket = ++epoch;
    loading.value = true;
    failed.value = false;
    try {
      const current = await ctx.read();
      if (ticket !== epoch || ctx.owner !== owner.value) return;
      accept(current);
      return current;
    } catch {
      if (ticket === epoch) { failed.value = true; snapshot.value = undefined; }
    } finally { if (ticket === epoch) loading.value = false; }
  }
  watch([owner, () => context.value?.revision, () => position.value.view, active], () => { pendingClose.value = undefined; }, { flush: "sync" });
  watch([owner, () => context.value?.revision, () => position.value.view], ([key], [previous]) => {
    if (key !== previous) {
      ++epoch;
      snapshot.value = undefined;
      loading.value = failed.value = false;
    }
    if (key && position.value.view === "api" && (list.value.length || snapshot.value)) void reload();
  }, { flush: "sync" });
  function focus(tab: SettingsTab) {
    void nextTick(() => {
      if (active.value !== tab) return;
      const panel = document.querySelector<HTMLElement>('[data-testid="container-panel"]');
      const field = tab.field && Array.from(panel?.querySelectorAll<HTMLElement>("[data-source-field]") ?? []).find(el => el.dataset.sourceField === tab.field);
      const target = field || panel?.querySelector<HTMLElement>('[aria-pressed="true"]');
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    });
  }
  async function open(path: string, section?: string, field?: string, valid = () => true) {
    const key = owner.value;
    if (!key) return false;
    const id = tabId(key, path), source = document.activeElement;
    let tab = store.tabs.get(id);
    const current = await reload();
    if (!valid() || key !== owner.value || !current) return false;
    if (!tab) {
      try {
        const value = readContainerValue(current.project, path);
        tab = reactive({ owner: key, path, label: value.name, value: plain(value), rows: [], section: "info",
          baseline: "", initial: "", error: "", saving: false, saved: false, conflict: false }) as SettingsTab;
        reset(tab, current.project, value);
        store.tabs.set(id, tab);
        if (source instanceof HTMLElement) origin.set(tab, source);
      } catch { return false; }
    } else if (store.tabs.get(id) !== tab || (tab.conflict && !dirty(tab))) return false;
    if (section && sections.includes(section as Section)) tab.section = section as Section;
    tab.field = field;
    position.value.containerPath = path;
    position.value.view = "api";
    focus(tab);
    return true;
  }
  function close(tab: SettingsTab, discard = false) {
    const id = tabId(tab.owner, tab.path);
    if (tab.saving || tab.owner !== owner.value || store.tabs.get(id) !== tab) return;
    if (!discard && dirty(tab)) {
      pendingClose.value = { tab, version: state(tab), trigger: document.activeElement };
      return;
    }
    const foreground = active.value === tab;
    store.tabs.delete(id);
    if (foreground) {
      position.value.containerPath = "";
      void nextTick(() => {
        const trigger = origin.get(tab);
        if (tab.owner === owner.value && !active.value) (trigger?.isConnected && !trigger.closest('[style*="display: none"]') ? trigger :
          document.querySelector<HTMLElement>('.request-tabs:not([style*="display: none"]) [aria-selected="true"], [data-testid="rail-directory"], [data-testid="directory-create"]'))?.focus();
      });
    } else if (active.value) focus(active.value);
  }
  function finishClose(discard: boolean) {
    const intent = pendingClose.value;
    pendingClose.value = undefined;
    if (!intent || intent.tab.owner !== owner.value) return;
    if (discard && intent.version === state(intent.tab)) close(intent.tab, true);
    else if (intent.trigger instanceof HTMLElement) {
      const trigger = intent.trigger;
      void nextTick(() => { if (trigger.isConnected && owner.value === intent.tab.owner) trigger.focus(); });
    }
  }
  async function save(tab: SettingsTab) {
    const ctx = context.value;
    if (!ctx?.writable || tab !== active.value || loading.value || failed.value || tab.saving || tab.conflict) return;
    tab.error = ""; tab.saved = false;
    const invalid = (section: Section, field: string, message: string) => {
      tab.section = section; tab.field = field; tab.error = message; focus(tab);
    };
    if (!tab.value.name.trim()) return invalid("info", "name", say("请填写名称", "Enter a name"));
    const duplicates = duplicateVariables(tab.rows);
    const row = tab.rows.findIndex((item, index) => !item.key.trim() || duplicates.has(index));
    if (row !== -1) return invalid("variables", "variables:" + row, duplicates.has(row)
      ? say("变量名重复，第 " + (row + 1) + "、" + (duplicates.get(row)! + 1) + " 行", "Duplicate variable in rows " + (row + 1) + " and " + (duplicates.get(row)! + 1))
      : say("请填写变量名", "Enter a variable name"));
    const value = settingsValue(tab);
    const original = (JSON.parse(tab.initial)[0] as ContainerValue).baseUrls;
    for (const [id, url] of Object.entries(value.baseUrls ?? {})) {
      if (url !== original?.[id] && !validModuleUrl(url))
        return invalid("urls", "baseUrl:" + id, say("请填写不含凭据、查询参数或片段的有效 Base URL。", "Enter a valid Base URL without credentials, query parameters or a fragment."));
    }
    const auth = value.settings.auth;
    const reference = auth?.kind === "bearer" ? auth.token : auth?.kind === "basic" ? auth.password : auth?.kind === "apikey" ? auth.value : null;
    if (reference && (!reference.id.trim() || !reference.policy.trim()))
      return invalid("auth", "reference", say("凭据引用和策略不能为空", "A credential reference and policy are required"));
    if (auth?.kind === "apikey" && !auth.name.trim())
      return invalid("auth", "apiKey", say("请填写 API Key 名称", "Enter the API key name"));
    for (const kind of ["headers", "query"] as const) {
      const index = value.settings[kind]?.findIndex(item => !item.key.trim() || /[\r\n]/.test(item.key)) ?? -1;
      if (index >= 0) return invalid("parameters", kind + ":" + index, say("请填写有效参数名", "Enter a valid parameter name"));
    }
    const checked = ContainerValueSchema.safeParse(value);
    if (!checked.success) {
      const [, key, name] = checked.error.issues[0]!.path;
      const section = sectionFor(key as ContainerPreviewRow["kind"]);
      return invalid(section, name === undefined ? String(key) : String(key) + ":" + String(name), say("请检查设置项的格式和范围", "Check the format and range of this setting"));
    }
    tab.saving = true;
    try {
      const latest = await ctx.read();
      if (ctx.owner !== owner.value || !writable.value || tab.owner !== ctx.owner) throw Error("container-conflict");
      if (auth?.kind === "componentRef" && !latest.project.components.some(item => item.kind === "auth" && item.id === auth.componentId)) {
        return invalid("auth", "auth", say("认证组件已不可用，请重新选择", "This authentication component is unavailable. Choose another."));
      }
      const current = readContainerValue(latest.project, tab.path);
      if (baseline(latest.project, tab.path, current) !== tab.baseline) {
        tab.conflict = true;
        return;
      }
      await ctx.write(tab.path, checked.data, latest);
      if (owner.value !== ctx.owner) return;
      const result = await ctx.read();
      if (owner.value !== ctx.owner) return;
      const saved = readContainerValue(result.project, tab.path);
      const expectedName = checked.data.name === current.name ? current.name : sanitizeNodeName(checked.data.name);
      if (!sameProjectSaveValue(saved, { ...checked.data, name: expectedName })) throw Error("container-conflict");
      accept(result);
      reset(tab, result.project, saved);
      tab.saved = true;
    } catch (error) {
      if (/container-credential/.test(String(error))) tab.error = say("请使用凭据引用，勿将已知密钥写入共享设置。", "Use a credential reference. Known secrets cannot be saved in shared settings.");
      else if (/container-env-draft/.test(String(error))) tab.error = say("环境页有未保存的地址，请先处理该草稿。", "Resolve the unsaved URL on the Environments page first.");
      else if (/conflict|version|stale|changed|revision|directory-target/.test(String(error))) tab.conflict = true;
      else tab.error = say("保存失败，请检查权限和连接。已保留输入。", "Save failed. Check permissions and connectivity. Your draft is retained.");
    } finally { tab.saving = false; }
  }
  function visit(path: string, section?: string, field?: string) {
    void open(path, section, field).then(ok => { if (!ok) unavailable(); });
  }
  const manager = { list, active, title, kindLabel, place, open, close, finishClose, pendingClose, save, visit, reload, project, loading, failed, writable, environmentId,
    environment: (id: string, header?: NonNullable<WorkbenchPosition["environmentHeader"]>) => context.value?.environment(id, header) };
  provide(settingsKey, manager);
  return manager;
}
