// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent } from "vue";
import { createI18nInstance } from "../../src/renderer/src/i18n/index.js";
import { useDirectoryTools, type DirectoryBridge } from "../../src/renderer/src/directoryTools.js";

describe("directory write recovery", () => {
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
