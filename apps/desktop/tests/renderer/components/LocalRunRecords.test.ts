// @vitest-environment jsdom
import { computed } from "vue";
import { newWorkbenchPosition, workbenchPositionKey } from "../../../src/renderer/src/stores/workbenchPosition.js";
import { expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { compareStressReports, computeReport } from "@apitern/core";
import { stressV2Report } from "../../helpers/stressV2.js";
import LocalRunRecords from "../../../src/renderer/src/components/LocalRunRecords.vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";

function localRefreshProbe(attachTo?: HTMLElement, lang: "zh-CN" | "en" = "zh-CN") {
  const project = { workspaceId: "w", groupId: "g", projectId: "p" };
  const original = { kind: "collection", file: "saved.json", collectionName: "Original",
    startedAt: "2030-01-01T08:11:22.345Z", total: 1, passed: 1, failed: 0, archiveProject: project,
    projectId: project.projectId, archiveDigest: "a".repeat(64), claimDigest: "b".repeat(64) };
  const replacement = { ...original, collectionName: "Another result", archiveDigest: "c".repeat(64), claimDigest: "d".repeat(64) };
  const readArchiveList = vi.fn(async () => [original]);
  const readArchive = vi.fn(async () => ({ ...original, cases: [] as never[] }));
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = lang;
  const position = newWorkbenchPosition();
  const view = mount(LocalRunRecords, { attachTo, props: { project, workspace: { root: "/fixture" } as never,
    run: { readArchiveList, readArchive } as never, reportError: vi.fn() },
    global: { plugins: [i18n], provide: { [workbenchPositionKey as symbol]: computed(() => position) } } });
  const search = (value: string) => view.get('[data-testid="record-search"]').setValue(value);
  const pick = () => view.get('[data-file="saved.json"] .record-link').trigger("click");
  const refresh = () => view.get('.record-list .record-tools button').trigger("click");
  return { view, readArchiveList, readArchive, original, replacement, search, pick, refresh, position, i18n };
}

it("uses the whole local list for empty results and keeps launch, refresh and reset usable", async () => {
  const { view, readArchiveList, search, refresh, readArchive } = localRefreshProbe(document.body);
  try {
    await flushPromises();
    await search("no such task");
    expect(view.text()).toContain("没有匹配项");
    expect(view.text()).not.toContain("选择一条任务");
    expect(view.get(".records-layout").classes()).toContain("list-only");
    expect(view.get(".record-detail").isVisible()).toBe(false);
    await view.get(".filters button:last-of-type").trigger("click");
    expect(view.get(".record-link").text()).toBe("Original");
    expect(view.get(".record-detail").text()).toContain("选择一条任务");
    expect(view.get(".records-layout").classes()).not.toContain("list-only");
    readArchiveList.mockResolvedValueOnce([]);
    await refresh(); await flushPromises();
    expect(view.get(".record-list").text()).toContain("当前项目还没有任务记录");
    expect(view.text()).not.toContain("选择一条任务");
    expect(view.get(".records-layout").classes()).toContain("list-only");
    await view.get(".record-primary").trigger("click");
    expect(view.emitted("launch")).toEqual([[]]);
    await refresh(); await flushPromises();
    expect(view.get(".record-detail").isVisible()).toBe(true);
    expect(readArchive).not.toHaveBeenCalled();
  } finally { view.unmount(); }
});

it.each([
  ["zh-CN", "无法读取运行记录目录。请检查目录及读取权限后刷新。"],
  ["en", "Cannot read the run history folder. Check the folder and its permissions, then refresh."],
] as const)("shows a localized archive directory error and allows recovery (%s)", async (locale, hint) => {
  const { view, readArchiveList, refresh, i18n } = localRefreshProbe(document.body, locale);
  try {
    await flushPromises();
    readArchiveList.mockRejectedValueOnce(new Error("Error invoking remote method 'runs:list': Error: archive-list-unavailable"));
    await refresh(); await flushPromises();
    expect(view.get('.record-list [role="alert"]').text()).toBe(hint);
    const calls = readArchiveList.mock.calls.length;
    i18n.global.locale.value = locale === "en" ? "zh-CN" : "en";
    await flushPromises();
    expect(view.get('.record-list [role="alert"]').text()).toBe(locale === "en"
      ? "无法读取运行记录目录。请检查目录及读取权限后刷新。"
      : "Cannot read the run history folder. Check the folder and its permissions, then refresh.");
    expect(readArchiveList).toHaveBeenCalledTimes(calls);
    expect(view.find(".record-primary").exists()).toBe(false);
    readArchiveList.mockResolvedValueOnce([]);
    await refresh(); await flushPromises();
    expect(view.find('.record-list [role="alert"]').exists()).toBe(false);
    expect(view.get(".record-primary").isVisible()).toBe(true);
  } finally { view.unmount(); }
});

it("shows local list errors instead of an empty project and keeps the pending task visible", async () => {
  const { view, readArchiveList, refresh, position } = localRefreshProbe(document.body);
  try {
    await flushPromises();
    readArchiveList.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("Error invoking remote method 'runs:list': Error: private-detail"));
    await refresh(); await flushPromises();
    await refresh(); await flushPromises();
    expect(view.get('.record-list [role="alert"]').text()).toBe("读取任务记录失败，请刷新重试。");
    expect(view.text()).not.toContain("private-detail");
    expect(view.text()).not.toContain("还没有任务记录");
    expect(view.text()).not.toContain("选择一条任务");
    expect(view.find(".record-primary").exists()).toBe(false);
    readArchiveList.mockResolvedValueOnce([]);
    await refresh(); await flushPromises();
    expect(view.find('[role="alert"]').exists()).toBe(false);
    position.pendingLocalLaunch = { kind: "module", id: "job", name: "Current task", token: "id", started: Date.now(), stopping: false };
    await flushPromises();
    expect(view.get(".record-detail h2").text()).toBe("Current task");
    expect(view.get(".record-detail").isVisible()).toBe(true);
    expect(view.get(".records-layout").classes()).not.toContain("list-only");
    expect(view.find(".record-empty").exists()).toBe(false);
  } finally { view.unmount(); }
});

it.each(["matching", "empty"])("withholds an unverified upload count when the archive inventory fails (%s)", async prior => {
  const { view, readArchiveList, refresh, search, original } = localRefreshProbe();
  try {
    await flushPromises();
    if (prior === "empty") { readArchiveList.mockResolvedValueOnce([]); await refresh(); await flushPromises(); }
    await search("apicc-run:" + original.claimDigest);
    expect(view.text()).toContain(prior === "empty" ? "0 条匹配记录" : "1 条匹配记录");
    readArchiveList.mockRejectedValueOnce(new Error("无法核对归档"));
    await refresh(); await flushPromises();
    expect(view.get('.record-list [role="alert"]').text()).toBe("读取任务记录失败，请刷新重试。");
    expect(view.text()).not.toContain("无法核对归档");
    expect(view.text()).not.toContain("条匹配记录");
    expect(view.text()).not.toContain("还没有任务记录");
    expect(view.find('[data-file="saved.json"]').exists()).toBe(false);
    await refresh(); await flushPromises();
    expect(view.find(".record-issue").exists()).toBe(false);
    expect(view.text()).toContain("1 条匹配记录");
    expect(view.get('[data-file="saved.json"]').text()).toContain("Original");
  } finally { view.unmount(); }
});

it("keeps a failed archive inventory separate from a late detail failure and closing the detail", async () => {
  const { view, readArchiveList, readArchive, refresh, pick } = localRefreshProbe();
  try {
    await flushPromises();
    let fail!: () => void;
    readArchiveList.mockImplementationOnce(() => new Promise((_, reject) => { fail = () => reject(new Error("归档目录不可用")); }));
    await refresh();
    readArchive.mockRejectedValueOnce(new Error("单条归档不可读"));
    await pick(); await flushPromises();
    fail(); await flushPromises();
    expect(view.get(".record-detail .record-issue").text()).toBe("单条归档不可读");
    expect(view.get(".record-list .record-issue").text()).toBe("读取任务记录失败，请刷新重试。");
    await view.get(".record-back").trigger("click");
    expect(view.text()).not.toContain("单条归档不可读");
    expect(view.get(".record-list .record-issue").text()).toBe("读取任务记录失败，请刷新重试。");
    await pick(); await flushPromises();
    expect(view.get(".record-list .record-issue").text()).toBe("读取任务记录失败，请刷新重试。");
    await refresh(); await flushPromises();
    expect(view.find(".record-issue").exists()).toBe(false);
  } finally { view.unmount(); }
});

it("opens and returns from pending details in narrow layouts and drops the inspection on completion or replacement", async () => {
  const { view, position, pick, readArchive } = localRefreshProbe(document.body);
  try {
    await flushPromises();
    const pending = { kind: "module" as const, id: "job", name: "Pending", token: "t1", started: Date.now(), stopping: false };
    position.pendingLocalLaunch = pending;
    await flushPromises();
    const layout = view.get(".records-layout");
    const inspect = () => view.get('[data-testid="pending-record"] .record-link').trigger("click");
    expect(layout.classes()).not.toContain("inspecting");
    await inspect();
    expect(layout.classes()).toContain("inspecting");
    expect(view.get(".record-detail h2").text()).toBe("Pending");
    expect(view.get(".record-back").text()).toBe("返回列表");
    await view.get(".record-back").trigger("click"); await flushPromises();
    expect(layout.classes()).not.toContain("inspecting");
    expect(document.activeElement).toBe(view.get('[data-testid="pending-record"] .record-link').element);
    await pick(); await flushPromises();
    await inspect();
    expect(position.localRecord).toBeNull();
    expect(view.get(".record-detail h2").text()).toBe("Pending");
    position.pendingLocalLaunch = { ...pending, stopping: true };
    await flushPromises();
    expect(layout.classes()).toContain("inspecting");
    position.pendingLocalLaunch = { ...pending, token: "t2", name: "New task" };
    await flushPromises();
    expect(layout.classes()).not.toContain("inspecting");
    await inspect();
    position.pendingLocalLaunch = null; await flushPromises();
    expect(layout.classes()).not.toContain("inspecting");
    expect(view.find(".record-back").exists()).toBe(false);
    expect(readArchive).toHaveBeenCalledTimes(1);
  } finally { view.unmount(); }
});

it("does not call a failed local case index empty and retries alongside the archives", async () => {
  const project = { workspaceId: "w", groupId: "g", projectId: "p" };
  const { i18n } = createI18nInstance();
  i18n.global.locale.value = "zh-CN";
  const reportError = vi.fn();
  const run = { readArchiveList: async () => [], readCaseRuns: vi.fn(async () => []).mockRejectedValueOnce(new Error("用例索引失败")) };
  const view = mount(LocalRunRecords, { props: { project, workspace: { root: "/fixture" } as never,
    run: run as never, reportError }, global: { plugins: [i18n] } });
  try {
    await flushPromises();
    expect(reportError).not.toHaveBeenCalled();
    expect(view.get(".record-list [role=alert]").text()).toBe("读取用例记录失败，请刷新重试。");
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(view.get(".record-list [role=alert]").text()).toBe("Could not load case records. Refresh to try again.");
    i18n.global.locale.value = "zh-CN";
    await flushPromises();
    expect(view.text()).not.toContain("还没有任务记录");
    expect(view.text()).not.toContain("选择一条任务");
    await view.get(".record-tools button").trigger("click"); await flushPromises();
    expect(view.get(".record-primary").text()).toBe("发起任务");
  } finally { view.unmount(); }
});

it("keeps a selected legacy detail when the current project has no listed tasks", async () => {
  const { view, readArchiveList, refresh, original } = localRefreshProbe(document.body);
  try {
    await flushPromises();
    const { archiveProject, ...legacy } = original;
    readArchiveList.mockResolvedValueOnce([legacy] as typeof original[]);
    await refresh(); await flushPromises();
    await view.get(".legacy-row").trigger("click"); await flushPromises();
    expect(view.get(".record-detail").isVisible()).toBe(true);
    expect(view.get(".record-detail h2").text()).toBe("Original");
    expect(view.text()).not.toContain("还没有任务记录");
    expect(view.get(".records-layout").classes()).not.toContain("list-only");
  } finally { view.unmount(); }
});

it.each(["missing", "same path", "other project", "same path without a filter"])(
  "CO-06 reports a lost local selection on refresh without reopening it (%s)", async reason => {
    const { view, readArchiveList, readArchive, original, replacement, search, pick, refresh, position } = localRefreshProbe();
    try {
      await flushPromises();
      if (reason !== "same path without a filter") await search("apicc-run:" + original.claimDigest);
      await pick(); await flushPromises();
      expect(view.get(".record-detail h2").text()).toBe("Original");
      expect(view.find('[data-testid="record-share"]').exists()).toBe(true);
      readArchiveList.mockResolvedValueOnce(reason === "missing" ? [] : reason === "other project"
        ? [{ ...original, archiveProject: { ...original.archiveProject, groupId: "elsewhere" } }] : [replacement]);
      await refresh(); await flushPromises();
      expect(view.findAll(".record-issue")).toHaveLength(1);
      expect(view.get('.record-list [role="alert"]').text()).toBe("关联记录已不可用，或当前成员无权查看。");
      expect(position.localRecord).toBeNull();
      expect(view.find('[data-file][aria-current="true"]').exists()).toBe(false);
      expect(view.find(".record-detail h2").exists()).toBe(false);
      expect(view.find('[data-testid="record-share"]').exists()).toBe(false);
      expect(view.emitted("collaboration")).toBeUndefined();
      expect(view.emitted("launch")).toBeUndefined();
      await refresh(); await flushPromises();
      expect(view.find(".record-issue").exists()).toBe(false);
      expect(view.find(".record-detail h2").exists()).toBe(false);
      expect(readArchive).toHaveBeenCalledTimes(1);
      await pick(); await flushPromises();
      expect(readArchive).toHaveBeenLastCalledWith(original.file, { scope: original.archiveProject, digest: original.archiveDigest });
      expect(view.get(".record-detail h2").text()).toBe("Original");
    } finally { view.unmount(); }
  });

it("CO-06 clears an intentional filter change without a missing-record alert or late reopen", async () => {
  const { view, readArchiveList, readArchive, search, pick, refresh, position } = localRefreshProbe();
  try {
    await flushPromises(); await pick(); await flushPromises();
    let release!: () => void;
    readArchiveList.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve([]); }));
    await refresh();
    await search("not a match");
    expect(position.localRecord).toBeNull();
    release(); await flushPromises(); await search(""); await refresh(); await flushPromises();
    expect(view.find(".record-issue").exists()).toBe(false);
    expect(view.find(".record-detail h2").exists()).toBe(false);
    expect(readArchive).toHaveBeenCalledTimes(1);
  } finally { view.unmount(); }
});

it("CO-06 discards a late detail after its file disappears and stays quiet without a selection", async () => {
  const { view, readArchiveList, readArchive, original, pick, refresh } = localRefreshProbe();
  try {
    await flushPromises(); await refresh(); await flushPromises();
    expect(view.find(".record-issue").exists()).toBe(false);
    let release!: () => void;
    readArchive.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ ...original, cases: [] }); }));
    await pick();
    readArchiveList.mockResolvedValueOnce([]);
    await refresh(); await flushPromises();
    release(); await flushPromises();
    expect(view.get('.record-list .record-issue').text()).toContain("关联记录已不可用");
    expect(view.find(".report-heading").exists()).toBe(false);
    expect(view.find('[data-testid="record-share"]').exists()).toBe(false);
    expect(readArchive).toHaveBeenCalledTimes(1);
  } finally { view.unmount(); }
});

it("CO-06 does not highlight a replacement or warn after returning to the list", async () => {
  const { view, readArchiveList, readArchive, replacement, pick, refresh, position } = localRefreshProbe();
  try {
    await flushPromises(); await pick(); await flushPromises();
    await view.get(".record-detail .record-heading .record-back").trigger("click");
    expect(position.localRecord).toBeNull();
    readArchiveList.mockResolvedValueOnce([replacement]);
    await refresh(); await flushPromises();
    expect(view.get('[data-file="saved.json"]').attributes("aria-current")).toBe("false");
    expect(view.find(".record-issue").exists()).toBe(false);
    expect(view.find(".record-detail h2").exists()).toBe(false);
    expect(readArchive).toHaveBeenCalledTimes(1);
  } finally { view.unmount(); }
});

it("CO-06 leaves a newer selection alone when an earlier list refresh finishes", async () => {
  const { view, readArchiveList, readArchive, original, replacement, pick, refresh, position } = localRefreshProbe();
  try {
    const other = { ...replacement, file: "other.json" };
    await flushPromises();
    readArchiveList.mockResolvedValueOnce([original, other]);
    await refresh(); await flushPromises(); await pick(); await flushPromises();
    let release!: () => void;
    readArchiveList.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve([other]); }));
    await refresh();
    readArchive.mockResolvedValueOnce({ ...other, cases: [] });
    await view.get('[data-file="other.json"] .record-link').trigger("click"); await flushPromises();
    release(); await flushPromises();
    expect(position.localRecord).toEqual({ file: other.file, digest: other.archiveDigest, legacy: false });
    expect(view.get(".record-detail h2").text()).toBe(other.collectionName);
    expect(view.find(".record-issue").exists()).toBe(false);
    expect(readArchive).toHaveBeenCalledTimes(2);
  } finally { view.unmount(); }
});

it.each(["empty", "old selection", "manual choice", "filter", "project", "detail pending"])(
  "CO-06 preserves only the current navigation when a task completes during a lookup (%s)", async scenario => {
    const { view, readArchiveList, readArchive, original, replacement, refresh, search, position } = localRefreshProbe();
    try {
      const other = { ...replacement, file: "other.json" };
      const pickOther = async () => {
        readArchive.mockResolvedValueOnce({ ...other, cases: [] });
        await view.get('[data-file="other.json"] .record-link').trigger("click"); await flushPromises();
      };
      await flushPromises();
      position.pendingLocalLaunch = { kind: "module", id: "job", name: "Pending", token: "id", started: Date.now(), stopping: false };
      readArchiveList.mockResolvedValue([original, other]);
      await refresh(); await flushPromises();
      if (scenario === "old selection") await pickOther();
      readArchive.mockClear(); readArchiveList.mockClear();
      let release!: () => void;
      const waiting = new Promise<void>(resolve => { release = resolve; });
      if (scenario === "detail pending") readArchive.mockImplementationOnce(async () => { await waiting; return { ...original, cases: [] }; });
      else readArchiveList.mockImplementationOnce(async () => { await waiting; return []; });
      await view.setProps({ file: original.file }); await flushPromises();
      expect(readArchiveList).toHaveBeenCalledTimes(1);
      if (scenario === "manual choice") await pickOther();
      if (scenario === "filter") await search("Original");
      if (scenario === "project") {
        const project = { ...original.archiveProject, projectId: "elsewhere" };
        readArchiveList.mockResolvedValue([{ ...original, archiveProject: project, projectId: project.projectId }]);
        await view.setProps({ project }); await flushPromises();
      }
      position.pendingLocalLaunch = null;
      await flushPromises();
      expect(readArchiveList).toHaveBeenCalledTimes(scenario === "project" ? 3 : 2);
      release(); await flushPromises();
      expect(view.emitted("opened")).toHaveLength(1);
      expect(view.find(".record-issue").exists()).toBe(false);
      if (scenario === "filter" || scenario === "project") {
        expect(readArchive).not.toHaveBeenCalled();
        expect(position.localRecord).toBeNull();
        expect(view.find(".record-detail h2").exists()).toBe(false);
        if (scenario === "filter") expect(position.recordQuery).toBe("Original");
      } else {
        const expected = scenario === "manual choice" ? other : original;
        expect(readArchive).toHaveBeenCalledTimes(1);
        expect(readArchive).toHaveBeenCalledWith(expected.file, { scope: expected.archiveProject, digest: expected.archiveDigest });
        expect(position.localRecord).toEqual({ file: expected.file, digest: expected.archiveDigest, legacy: false });
        expect(view.get(".record-detail h2").text()).toBe(expected.collectionName);
      }
    } finally { view.unmount(); }
  });

it.each(["apitern-run:", "apicc-run:"])("CO-06 limits a pasted member upload fingerprint to verified records in the current project (%s)", async prefix => {
  const project={workspaceId:"w",groupId:"g",projectId:"p"},claimDigest="a".repeat(64),archiveDigest="b".repeat(64);
  const summary={kind:"collection",file:"exact.json",collectionName:"Same name",startedAt:"2030-01-01T08:11:22.345Z",
    total:1,passed:1,failed:0,archiveProject:project,archiveDigest,projectId:"p",claimDigest};
  const readArchive=vi.fn(async()=>({...summary,cases:[]}));
  const rows=[summary,{...summary,file:"other.json",archiveProject:{...project,groupId:"other"}},
    {...summary,file:"same-name.json",collectionName:prefix+claimDigest,claimDigest:"c".repeat(64)},
    {...summary,file:"corrupt.json",collectionName:prefix+"bad",claimDigest:"bad"}];
  const {i18n}=createI18nInstance();
  const view=mount(LocalRunRecords,{props:{project,workspace:{root:"/fixture"} as never,run:{readArchiveList:async()=>rows,readArchive} as never,reportError:vi.fn()},global:{plugins:[i18n]}});
  try{
    await flushPromises();
    const search = view.get('[data-testid=record-search]');
    for (const invalid of ["", "bad", claimDigest.slice(1), claimDigest+"0", claimDigest+" extra"]) {
      await search.setValue(prefix+invalid);
      expect(view.findAll("[data-file]")).toHaveLength(0);
    }
    expect(readArchive).not.toHaveBeenCalled();
    await search.setValue("  "+(prefix+claimDigest).toUpperCase()+"  ");
    expect(view.findAll("[data-file]").map(row=>row.attributes("data-file"))).toEqual(["exact.json"]);
    await search.setValue(prefix+claimDigest);
    expect(view.findAll("[data-file]").map(row=>row.attributes("data-file"))).toEqual(["exact.json"]);
    await view.get('[data-file="exact.json"]').trigger("click");await flushPromises();
    expect(readArchive).toHaveBeenCalledWith("exact.json",{scope:project,digest:archiveDigest});
  }finally{view.unmount();}
});

it("shows the recorded environment name, readable duration and task refresh action", async () => {
  const project = { workspaceId:"w", groupId:"g", projectId:"p" };
  const summary = {kind:"collection",file:"suite.json", collectionName:"Daily checks", startedAt:"2030-01-01T08:11:22.345Z", total:1,passed:1,failed:0,archiveProject:project, archiveDigest:"a".repeat(64), projectId:"p"};
  const selectAssertionObservation=vi.fn();
  const locator={collectionId:"c",folderIds:["f"],apiId:"a",caseId:"k",scope:"base"};
  const readArchive = vi.fn(async () => ({...summary, envName:"QA environment",definitionRevision:"b".repeat(64), executionIdentity:{environmentId:"saved-environment-id"}, cases:[
    {locator,apiName:"Accounts",caseName:"Check",passed:true,durationMs:687.1129000001,assertions:[],
      evidence:{identity:{projectId:"p",definitionRevision:summary.archiveDigest,locator},state:"collected",response:{status:200}}}]}));
  const { i18n } = createI18nInstance(); i18n.global.locale.value="zh-CN";
  const view = mount(LocalRunRecords, { props:{project,ai:{selectAssertionObservation} as never,workspace:{root:"/fixture"} as never, run:{readArchiveList:async()=>[summary],readArchive} as never, reportError:vi.fn()},global:{plugins:[i18n]} });
  await flushPromises(); await view.get('[data-file="suite.json"]').trigger("click"); await flushPromises();
  const revision = vi.fn();
  window.addEventListener("apicc:revision", revision, { once:true });
  await view.get('[data-testid="run-revision"]').trigger("click");
  expect(revision.mock.calls[0]![0].detail).toEqual({hash:"b".repeat(64)});
  await view.get('[data-testid="run-current"]').trigger("click");
  expect(view.emitted("locate-evidence")?.[0]).toEqual([expect.objectContaining({projectId:"p", locator:expect.objectContaining({apiId:"a",caseId:"k"})})]);
  await view.get('[data-testid="ai-select-observation"]').trigger("click");
  expect(view.emitted("locate-evidence")?.[1]).toEqual([expect.objectContaining({projectId:"p",locator})]);
  expect(selectAssertionObservation).toHaveBeenCalledWith(expect.objectContaining({
    target:{...project,collectionId:"c",folderIds:["f"],apiId:"a",caseId:"k",scope:"base"},
    basis:{kind:"observation",report:{kind:"run",file:"suite.json"},caseIndex:0}
  }));
  expect(readArchive).toHaveBeenCalledWith("suite.json",{scope:project,digest:"a".repeat(64)});
  expect(view.text()).toContain("刷新任务"); expect(view.text()).toContain("QA environment"); expect(view.text()).toContain("687.11 ms");
  expect(view.text()).not.toContain("saved-environment-id"); expect(view.text()).not.toContain("刷新通知");
  view.unmount();
});

it("shows the failed workflow node and distinguishes a current environment name from a recorded name", async () => {
  const project = {workspaceId:"w",groupId:"g",projectId:"p"};
  const summary = {kind:"workflow",file:"night.json",collectionName:"Night regression",startedAt:"2030-01-01T08:11:22Z",projectId:"p",archiveProject:project,archiveDigest:"a".repeat(64),logicalVerdict:"failed"};
  const report = {...summary,cases:[],executionIdentity:{environmentId:"env-at-run"},workflow:{entries:[{label:"故意失败的断言",nodeKind:"assert",failureKind:"assertion",error:"Workflow assertion failed"}]}};
  const workspace = {root:"/fixture",tree:{children:[{children:[{kind:"project",locator:project,envs:[{id:"env-at-run",name:"集成环境"}]}]}]}};
  const {i18n} = createI18nInstance(); i18n.global.locale.value = 'zh-CN';
  const view = mount(LocalRunRecords,{props:{project,workspace:workspace as never,run:{readArchiveList:async()=>[summary],readArchive:async()=>report} as never,reportError:vi.fn()},global:{plugins:[i18n]}});
  try {
    await flushPromises(); await view.get('[data-file="night.json"]').trigger("click"); await flushPromises();
    expect(view.get('.record-failure').text()).toBe("故意失败的断言 · 工作流断言失败");
    expect(view.get('.record-facts dd').text()).toBe("集成环境（当前名称）");
    expect(view.get('.record-detail details').text()).toContain("Workflow assertion failed");
  } finally { view.unmount(); }
});

it("does not reopen a replacement with the same legacy filename and no digest", async () => {
  const position = newWorkbenchPosition(), project = { workspaceId: "a", groupId: "b", projectId: "c" };
  position.localRecord = { file: "daily.json", legacy: true };
  const row = { kind: "collection", file: "daily.json", collectionName: "Replacement", total: 0, failed: 0, passed: 0, startedAt: "2030-01-01T00:00:00Z" };
  const readArchive = vi.fn(), run = { readArchiveList: async () => [row], readArchive };
  const { i18n } = createI18nInstance();
  const view = mount(LocalRunRecords, { props: { project, workspace: { root: "/test" } as never, run: run as never, reportError: vi.fn() },
    global: { plugins: [i18n], provide: { [workbenchPositionKey as symbol]: computed(() => position) } } });
  await flushPromises();
  expect(position.localRecord).toBeNull();
  expect(readArchive).not.toHaveBeenCalled();
  expect(view.get('[role="alert"]').text()).toBeTruthy();
  view.unmount();
});

it("keeps pins for another run and analyzes only one report for an incompatible baseline", async () => {
  const project = { workspaceId:"w",groupId:"g",projectId:"p" };
  const rows = ["a.json","b.json","c.json"].map(file => ({kind:"stress",startedAt:"2030-01-01T08:11:22.345Z",totalRequests:1,ok:1,failed:0,rps:1,archiveProject:project,projectId:"p",file}));
  const report = (file:string) => ({ ...stressV2Report(), runId: file[0]!, projectId: "p", environmentFingerprint: (file === "b.json" ? "b" : "a").repeat(64) });
  const compareArchivedStress = vi.fn(async (_scope:unknown, base:string, candidate:string) =>
    compareStressReports(report(base), report(candidate), { base:{file:base,location:"local"},candidate:{file:candidate,location:"local"} }));
  const exportArchivedStress = vi.fn(), prepareReportAnalysis = vi.fn();
  const run = {readArchiveList:async()=>rows, readArchive:async (file:string)=>({kind:"stress",report:report(file)}),compareArchivedStress,exportArchivedStress};
  const {i18n} = createI18nInstance(); i18n.global.locale.value="zh-CN";
  const view = mount(LocalRunRecords,{props:{run:run as never,workspace:{root:"root"} as never,ai:{prepareReportAnalysis} as never,project,reportError:vi.fn()},global:{plugins:[i18n]}});
  const open = async (file:string) => { await view.get('[data-file="'+file+'"]').trigger("click"); await flushPromises(); };
  await flushPromises(); await open("a.json");
  const action = (key:string) => view.findAll("button").find(item=>item.text()===i18n.global.t(key))!.trigger("click");
  await action("stressPresentation.pin"); await flushPromises();
  expect(compareArchivedStress).not.toHaveBeenCalled();
  expect(view.get('[data-testid="stress-baseline-pinned"]').text()).toContain("另一次");
  await action("stressPresentation.export");
  expect(exportArchivedStress).toHaveBeenCalledWith(project,"a.json",undefined);
  await open("b.json");
  expect(view.get('[data-testid="record-comparison"] [data-metric="errorRate"]').text()).toContain("不可计算");
  await view.get('[data-testid="ai-analyze-report"]').trigger("click");
  expect(prepareReportAnalysis.mock.calls.at(-1)![0].baseline).toBeUndefined();
  await open("c.json");
  await view.get('[data-testid="ai-analyze-report"]').trigger("click");
  expect(prepareReportAnalysis.mock.calls.at(-1)![0].baseline).toEqual({kind:"stress",file:"a.json"});
  await open("a.json");
  expect(view.find('[data-testid="record-comparison"]').exists()).toBe(false);
  expect(compareArchivedStress).toHaveBeenCalledTimes(2);
  view.unmount();
});

it("separates unowned archives, opens the exact saved file, and publishes only the selected verified result", async () => {
  const project = { workspaceId:"w",groupId:"g",projectId:"p" };
  const base = {kind:"stress",startedAt:"2030-01-01T08:11:22.345Z",totalRequests:0,ok:0,failed:0,rps:0};
  const rows = [{...base,archiveProject:project,projectId:"p",file:"first.json",planName:"两轮订单链路",targetLabel:"下单"},{...base,archiveProject:project,projectId:"p",file:"second.json"},
    {...base,projectId:"p",file:"ambiguous.json"},{...base,file:"legacy.json"},
    {...base,archiveProject:{...project,groupId:"other"},projectId:"p",file:"other.json"}];
  const readArchive = vi.fn(async () => ({kind:"stress",report:{...computeReport([],{concurrency:1,startedAt:0,finishedAt:0}),projectId:"p"}}));
  const run = { readArchiveList:vi.fn(async()=>rows), readArchive, running:false };
  const workspace = { root:"test-root",tree:{children:["g","other"].map(groupId=>({kind:"group",children:[{kind:"project",locator:{...project,groupId}}]}))} };
  const {i18n} = createI18nInstance(); i18n.global.locale.value="zh-CN";
  const view = mount(LocalRunRecords,{props:{run:run as any,workspace:workspace as any,project,reportError:vi.fn()},global:{plugins:[i18n],stubs:{StressReportView:true}}});
  await flushPromises();
  expect(view.find('[data-file="other.json"]').exists()).toBe(false);
  expect(view.get(".record-list details").attributes("open")).toBeUndefined();
  expect(view.get(".record-list details").text()).toContain("ambiguous.json");
  expect(view.get(".record-list details").text()).toContain("legacy.json");
  await view.get('[data-testid="record-search"]').setValue('两轮订单链路');
  expect(view.get('[data-file="first.json"]').text()).toContain("两轮订单链路");
  await view.get('[data-file="first.json"]').trigger("click");await flushPromises();
  expect(view.get(".record-elapsed").text()).not.toContain("未记录");
  await view.get('[data-testid="record-search"]').setValue('missing');
  expect(view.find('.record-elapsed').exists()).toBe(false);
  await view.get('[data-testid="record-search"]').setValue('');
  await view.get('[data-file="second.json"]').trigger("click");await flushPromises();
  const publish=()=>view.findAll("button").find(button=>button.text()==="发布到项目…");
  expect(publish()).toBeDefined(); await publish()!.trigger("click");
  expect(view.emitted("collaboration")).toEqual([[{kind:"stress",file:"second.json",project}]]);
  expect(readArchive.mock.calls).toEqual([["first.json",{scope:project}],["second.json",{scope:project}]]);
  await view.findAll("button").find(button=>button.text()==="返回列表")!.trigger("click");
  expect(view.get('[data-file="second.json"]').attributes("aria-current")).toBe("true");
  await view.get('[data-file="legacy.json"]').trigger("click");await flushPromises();
  expect(view.text()).toContain("无法确认这份报告所属的项目");expect(publish()).toBeUndefined();
  view.unmount();
});

it("separates interrupted requests from assertion failures and offers a clear close action",async()=>{
  const project={workspaceId:"w",groupId:"g",projectId:"p"};
  const summary={kind:"collection",file:"stop.json",collectionName:"Run",startedAt:"2026-12-17T11:00:00Z",projectId:"p",archiveProject:project,archiveDigest:"a".repeat(64),logicalVerdict:"aborted"};
  const common={passed:false,durationMs:42,caseName:"test",assertions:[]};
  const report={...summary,collectionId:"c",total:2,failed:2,passed:0,moduleStopped:true,moduleScope:{total:2,started:2},cases:[
    {...common,apiName:"A",failureKind:"assertion",error:"Assertion failed"},
    {...common,apiName:"B",failureKind:"aborted",error:"This operation was aborted"}]};
  const {i18n}=createI18nInstance(); i18n.global.locale.value="zh-CN";
  const view=mount(LocalRunRecords,{props:{project,workspace:{root:"/fixture"} as never,run:{readArchiveList:async()=>[summary],readArchive:async()=>report} as never,reportError:vi.fn()},global:{plugins:[i18n]}});
  try {
    await flushPromises();await view.get('[data-file="stop.json"]').trigger("click");await flushPromises();
    await view.get(".report-heading button").trigger("click");
    expect(view.get(".report-heading button").text()).toBe("收起报告");
    expect(view.get('[data-testid="run-logical-summary"]').text()).toMatch(/失败 1.*已停止 1/);
    expect(view.findAll(".failure-item")).toHaveLength(1);
    expect(view.findAll(".case-entry")[1]!.text()).toContain("已停止");
    expect(view.text()).not.toContain("This operation was aborted");
    expect(view.text().match(/已开始 2 个用例/g)).toHaveLength(1);
  } finally {view.unmount();}
});

it("U-05 distinguishes all rows and individual rows before opening a case record", async () => {
  const project = {workspaceId:"w",groupId:"g",projectId:"p"};
  const rows = [undefined,0,1].map((rowIndex, index) => ({
    historyId:"history-" + index, createdAt:"2030-01-01T08:11:22.345Z", result:"passed",
    apiName:"Products", caseName:"Lookup", rowIndex,
  }));
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  const run = { readArchiveList:async () => [], readCaseRuns:async () => rows };
  const view = mount(LocalRunRecords, {props:{project,workspace:{root:"/fixture"} as never,run:run as never,reportError:vi.fn()},global:{plugins:[i18n]}});
  try {
    await flushPromises();
    const links = view.findAll('[data-testid="case-run-record"]');
    expect(links.map(link=>link.text())).toEqual(["Products / Lookup · 全部行", "Products / Lookup · 仅第 1 行", "Products / Lookup · 仅第 2 行"]);
    expect(view.emitted("open-debug-record")).toBeUndefined();
    await links[2]!.trigger("click");
    expect(view.emitted("open-debug-record")).toEqual([["history-2"]]);
  } finally { view.unmount(); }
});

it("uses one confirmation for a suite row and reopens the trusted rerun by file and digest", async () => {
  const project = { workspaceId: "w", groupId: "g", projectId: "p" };
  const summary = { kind: "suite", file: "suite.json", collectionName: "Rows", startedAt: "2030-01-01T08:11:22Z",
    total: 1, passed: 0, failed: 1, archiveProject: project, archiveDigest: "a".repeat(64), projectId: "p" };
  const next = { ...summary, kind: "collection", file: "row.json", archiveDigest: "b".repeat(64) };
  const identity = { projectId: "p", definitionRevision: "a".repeat(64), suiteRunId: "run", entryId: "entry", rowIndex: 1,
    locator: { collectionId: "c", folderIds: [], apiId: "a", caseId: "test", scope: "base" } };
  const readArchive = vi.fn(async () => ({ ...summary, definitionRevision: identity.definitionRevision, cases: [{
    apiName: "Orders", caseName: "Beta", passed: false, durationMs: 1, assertions: [], evidence: {
      state: "collected", identity, bodyUnavailable: true, scriptDiagnostics: "not-collected", truncated: false,
    },
  }] }));
  const inspectEvidence = vi.fn(async () => ({ available: true, changed: false, previewDigest:"a".repeat(64) }));
  const rerunEvidence = vi.fn(async () => ({ archiveFile: next.file }));
  const run = { readArchiveList: async () => [summary, next], readArchive, inspectEvidence, rerunEvidence };
  const consent = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const { i18n } = createI18nInstance(); i18n.global.locale.value = "zh-CN";
  const view = mount(LocalRunRecords, { props: { project, workspace: { root: "/fixture" } as never, run: run as never,
    reportError: vi.fn() }, global: { plugins: [i18n] } });
  try {
    await flushPromises();
    await view.get('[data-file="suite.json"]').trigger("click");
    await flushPromises();
    await view.get('[data-testid="evidence-rerun"]').trigger("click");
    expect(consent).toHaveBeenCalledOnce();
    expect(consent.mock.calls[0]![0]).toContain("第 2 行");
    expect(rerunEvidence).not.toHaveBeenCalled();
    await view.get('[data-testid="evidence-rerun"]').trigger("click");
    await flushPromises();
    expect(consent).toHaveBeenCalledTimes(2);
    expect(rerunEvidence).toHaveBeenCalledExactlyOnceWith(identity, { root: "/fixture", project }, "a".repeat(64));
    await view.get('[data-testid="record-rerun-open"]').trigger("click");
    await flushPromises();
    expect(readArchive).toHaveBeenLastCalledWith(next.file, { scope: project, digest: next.archiveDigest });
  } finally { consent.mockRestore(); view.unmount(); }
});
