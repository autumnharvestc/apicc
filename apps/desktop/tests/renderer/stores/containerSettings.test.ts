// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { computed, defineComponent, h, ref } from "vue";
import { mount } from "@vue/test-utils";
import { ContractWorkspaceSchema } from "@apitern/core/schema";
import { workspaceFixture } from "../../../../../packages/core/tests/helpers/contractFixtures.js";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createContainerTabs, dirty, useContainerSettings, type SettingsSnapshot } from "../../../src/renderer/src/stores/containerSettings.js";
import { newWorkbenchPosition } from "../../../src/renderer/src/stores/workbenchPosition.js";

function setup() {
  const project = ContractWorkspaceSchema.parse(workspaceFixture()).groups[0]!.projects[0]!;
  const path = project.collections[0]!.id;
  const snapshot = { project, revision: "1" };
  const owner = ref("first"), writable = ref(true);
  const read = vi.fn(async (): Promise<SettingsSnapshot> => snapshot);
  const write = vi.fn(async () => {});
  const position = newWorkbenchPosition();
  let settings!: ReturnType<typeof useContainerSettings>;
  const panel = mount(defineComponent({
    setup() {
      settings = useContainerSettings(createContainerTabs(), computed(() => position),
        computed(() => ({ owner: owner.value, revision: "1", writable: writable.value, read, write, environment: () => {} })), vi.fn());
      return () => h("div");
    },
  }), { global: { plugins: [createI18nInstance().i18n] } });
  return { settings, owner, writable, read, write, snapshot, path, panel };
}

function pauseRead() {
  let resolve!: (snapshot: SettingsSnapshot) => void;
  const pending = new Promise<SettingsSnapshot>(complete => { resolve = complete; });
  return { resolve, pending };
}

describe("container settings shared by local and online projects", () => {
  it("blocks saves while a refresh is pending or failed and ignores a late response after switching project", async () => {
    const { settings, read, write, owner, snapshot, path, panel } = setup();
    try {
      expect(await settings.open(path)).toBe(true);
      const first = settings.active.value!;
      first.value.description = "only in first";
      const gate = pauseRead();
      read.mockReturnValueOnce(gate.pending);
      const late = settings.reload();
      await settings.save(first);
      expect(write).not.toHaveBeenCalled();
      owner.value = "other";
      const other = structuredClone(snapshot);
      other.project.collections[0]!.description = "other project";
      read.mockResolvedValue(other);
      expect(await settings.open(path)).toBe(true);
      const second = settings.active.value!;
      gate.resolve(snapshot);
      await late;
      expect(second.value.description).toBe("other project");
      expect(settings.project.value?.collections[0]!.description).toBe("other project");
      expect(first.value.description).toBe("only in first");
      read.mockRejectedValueOnce(Error("offline"));
      await settings.reload();
      expect(settings.failed.value).toBe(true);
      await settings.save(second);
      expect(write).not.toHaveBeenCalled();
    } finally { panel.unmount(); }
  });

  it("rechecks permission before writing and never uses old close confirmation on a changed draft", async () => {
    const { settings, read, write, writable, snapshot, path, panel } = setup();
    try {
      expect(await settings.open(path)).toBe(true);
      const tab = settings.active.value!;
      tab.value.description = "original draft";
      settings.close(tab);
      expect(settings.pendingClose.value?.tab).toBe(tab);
      tab.value.description = "changed after opening";
      settings.finishClose(true);
      expect(settings.active.value).toBe(tab);
      const gate = pauseRead();
      read.mockReturnValueOnce(gate.pending);
      const first = settings.save(tab);
      await settings.save(tab);
      expect(read).toHaveBeenCalledTimes(2);
      expect(tab.saving).toBe(true);
      writable.value = false;
      gate.resolve(snapshot);
      await first;
      expect(write).not.toHaveBeenCalled();
      expect(tab.saving).toBe(false);
      expect(dirty(tab)).toBe(true);
      expect(tab.value.description).toBe("changed after opening");
    } finally { panel.unmount(); }
  });
});
