// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import { createI18nInstance } from "../../src/renderer/src/i18n/index.js";
import { diskErrorMessage, removalErrorMessage } from "../../src/renderer/src/diskRefreshPresentation.js";
import { useDirectoryTools, type DirectoryBridge } from "../../src/renderer/src/directoryTools.js";

describe("directory write recovery", () => {
  it("D-04 translates recognized local deletion errors and preserves complete caller text", () => {
    const { i18n } = createI18nInstance();
    const t = (key: string) => i18n.global.t(key);
    const names = "支付, 回归 · A / {B}、test: 2";
    const problem = new Error("Error invoking remote method 'api:save': Error: 以下压测计划仍引用待删除的接口或用例，请先处理引用：" + names);
    const library = new Error("Error invoking remote method 'case:delete': Error: 无法核对本地压测计划，请检查计划库后重试。");
    i18n.global.locale.value = "zh-CN";
    expect(diskErrorMessage(problem, t)).toBe("该项目项仍被使用，请先处理下列引用。 压测计划 · " + names);
    expect(diskErrorMessage(library, t)).toBe("无法核对本地压测计划，请检查计划库后重试。");
    i18n.global.locale.value = "en";
    expect(diskErrorMessage(problem, t)).toBe("This item is still in use. Resolve these references first. Stress plan · " + names);
    expect(diskErrorMessage(library, t)).toBe("Could not check local stress plans. Check the plan library and try again.");
    for (const kind of ["folder", "collection"]) {
      expect(removalErrorMessage(`Cannot delete referenced ${kind}; suite callers remain: ${names}`, t)).toContain("Test suite · " + names);
    }
    expect(removalErrorMessage("Error invoking remote method 'online:execution': Error: Cannot delete referenced API/case; suite callers remain: A", t)).toBeUndefined();
    expect(diskErrorMessage(new Error("directory-target-changed"), t)).toBe("directory-target-changed");
  });

  it.each([
    ["local", "WorkspaceStorageError: Workspace revision conflict", "从磁盘刷新"],
    ["online", "Error invoking remote method 'online:execution': Error: version_conflict", "应用更新"],
    ["local", "directory-draft", "请先保存或关闭受影响的草稿"],
    ["online", "directory-name-conflict", "目标已有同名项"],
  ] as const)("gives an actionable next step for %s %s", async (source, reason, expected) => {
    const { i18n } = createI18nInstance();
    i18n.global.locale.value = "zh-CN";
    const apply = vi.fn().mockRejectedValue(new Error(reason));
    const tools: DirectoryBridge = {
      id: "project", revision: "old", scope: "a", inspect: vi.fn(), apply, seed: vi.fn(), draft: vi.fn(),
    };
    const wrapper = mount(defineComponent({
      setup() {
        const ops = useDirectoryTools({ tools }, () => source === "online"
          ? { source, kind: "project", key: "p", id: "project", label: "Project" }
          : null, () => true);
        return { reorder: () => ops.submit({ kind: "order", type: "api", parent: "module", ids: ["api"], before: null }, "old"), error: ops.error };
      },
      template: "<p>{{ error }}</p>",
    }), { global: { plugins: [i18n] } });
    try {
      await wrapper.vm.reorder();
      expect(apply).toHaveBeenCalledTimes(1);
      expect(wrapper.text()).toContain(expected);
      expect(wrapper.text()).not.toContain(reason);
    } finally { wrapper.unmount(); }
  });
});
